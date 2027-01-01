import { describe, it, expect, beforeAll } from 'vitest';
import { initDb, getDb } from '../../db/index.js';
import { applyFailoverPenalty, isModelGoneError } from '../../routes/proxy.js';
import { isOnCooldown } from '../../services/ratelimit.js';
import { estimatePromptTokens } from '../../lib/token-estimate.js';

describe('prompt token estimate', () => {
  it('counts tool definitions and tool calls, not just message text', () => {
    const messages = [
      { role: 'system', content: 'x'.repeat(4000) },
      { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'f', arguments: 'y'.repeat(3000) } }] },
    ];
    const tools = Array.from({ length: 20 }, (_, i) => ({ type: 'function', function: { name: `tool_${i}`, description: 'd'.repeat(400), parameters: { type: 'object' } } }));
    const old = Math.ceil(4000 / 4);
    const est = estimatePromptTokens(messages, tools);
    expect(est).toBeGreaterThan(old * 3);
    expect(estimatePromptTokens([{ role: 'user', content: 'hi' }])).toBeGreaterThan(0);
  });
});

describe('failover penalties', () => {
  beforeAll(() => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    initDb(':memory:');
  });

  it('recognises provider retirement messages', () => {
    expect(isModelGoneError(new Error('Ollama Cloud API error 410: glm-4.7 was retired on July 15, 2026.'))).toBe(true);
    expect(isModelGoneError(new Error('Google API error 404: This model models/gemini-2.5-flash is no longer available to new users.'))).toBe(true);
    expect(isModelGoneError(new Error('SambaNova API error 410: The requested model (X) is not available on SambaNova Cloud.'))).toBe(true);
    expect(isModelGoneError(new Error('Groq API error 429: Rate limit reached'))).toBe(false);
  });

  it('switches off only the one model when it leaves the free plan', () => {
    const db = getDb();
    const [m, other] = db.prepare("SELECT id, model_id FROM models WHERE platform='cohere' AND enabled=1").all() as any[];
    applyFailoverPenalty(new Error("Inferbase API error 402: Free plan limit: the 10-day trial on Inferbase's own models has ended."), { platform: 'cohere', modelId: m.model_id, keyId: 5, modelDbId: m.id });
    expect((db.prepare('SELECT enabled FROM models WHERE id=?').get(m.id) as any).enabled).toBe(0);
    expect(isOnCooldown('cohere', other.model_id, 5)).toBe(false);
    expect(isModelGoneError(new Error('OpenRouter API error 404: This model is unavailable for free. The paid version is available now'))).toBe(true);
  });

  it('disables a retired model permanently', () => {
    const db = getDb();
    const m = db.prepare("SELECT id, model_id FROM models WHERE platform='groq' AND enabled=1 LIMIT 1").get() as any;
    applyFailoverPenalty(new Error('Groq API error 410: model was retired'), { platform: 'groq', modelId: m.model_id, keyId: 1, modelDbId: m.id });
    expect((db.prepare('SELECT enabled FROM models WHERE id=?').get(m.id) as any).enabled).toBe(0);
  });

  it('cools down every model on a key that is out of credit', () => {
    const db = getDb();
    const models = db.prepare("SELECT id, model_id FROM models WHERE platform='mistral' AND enabled=1").all() as any[];
    expect(models.length).toBeGreaterThan(1);
    applyFailoverPenalty(new Error('Mistral API error 402: Payment Required'), { platform: 'mistral', modelId: models[0].model_id, keyId: 77, modelDbId: models[0].id });
    for (const m of models) expect(isOnCooldown('mistral', m.model_id, 77)).toBe(true);
    expect(isOnCooldown('mistral', models[1].model_id, 78)).toBe(false); // other keys unaffected
    expect((db.prepare('SELECT enabled FROM models WHERE id=?').get(models[0].id) as any).enabled).toBe(1); // not retired
  });

  it('rests a whole provider after it hangs, but only the one model on a gateway', () => {
    const db = getDb();
    for (const [platform, whole] of [['google', true], ['openrouter', false]] as const) {
      const [m, other] = db.prepare('SELECT id, model_id FROM models WHERE platform=? AND enabled=1').all(platform) as any[];
      applyFailoverPenalty(new Error('no answer within 10000ms (timeout)'), { platform, modelId: m.model_id, keyId: 91, modelDbId: m.id });
      expect(isOnCooldown(platform, m.model_id, 91)).toBe(true);
      expect(isOnCooldown(platform, other.model_id, 91)).toBe(whole);
    }
  });
});
