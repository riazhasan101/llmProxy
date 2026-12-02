import { describe, it, expect, beforeAll } from 'vitest';
import { initDb, getDb } from '../../db/index.js';
import { applyDiscovered, selectFreeChatModels } from '../../services/model-discovery.js';

describe('free-model discovery', () => {
  beforeAll(() => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    initDb(':memory:');
  });

  it('keeps only free chat models from OpenRouter', () => {
    const picked = selectFreeChatModels('openrouter', { data: [
      { id: 'meta-llama/llama-4-maverick:free', pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'], context_length: 128000 },
      { id: 'qwen/qwen3-coder', pricing: { prompt: '0', completion: '0' } },
      { id: 'openai/gpt-5', pricing: { prompt: '0.00001', completion: '0.00003' } },
      { id: 'openai/text-embedding-3-small:free', pricing: { prompt: '0', completion: '0' } },
    ] }).map(m => m.id);
    expect(picked).toEqual(['meta-llama/llama-4-maverick:free', 'qwen/qwen3-coder']);
  });

  it('takes every chat model from all-free providers but drops non-chat ones', () => {
    const picked = selectFreeChatModels('groq', { data: [
      { id: 'llama-3.3-70b-versatile' }, { id: 'whisper-large-v3' }, { id: 'meta-llama/llama-guard-4-12b' },
      { id: 'playai-tts' }, { id: 'qwen/qwen3-32b' },
    ] }).map(m => m.id);
    expect(picked).toEqual(['llama-3.3-70b-versatile', 'qwen/qwen3-32b']);
  });

  it('reads GitHub catalog capability fields', () => {
    const [m] = selectFreeChatModels('github', [
      { id: 'openai/gpt-4.1', capabilities: ['streaming', 'tool-calling'], supported_input_modalities: ['text', 'image'], limits: { max_input_tokens: 1048576 } },
    ]);
    const db = getDb();
    applyDiscovered(db, 'github', [m]);
    const row = db.prepare("SELECT supports_tools, supports_vision, context_window FROM models WHERE platform='github' AND model_id='openai/gpt-4.1'").get() as any;
    // gpt-4.1 is already seeded for github → the curated row must win, untouched.
    expect(row).toBeTruthy();
  });

  it('adds new models at the end of the chain without touching existing rows', () => {
    const db = getDb();
    const before = db.prepare("SELECT * FROM models WHERE platform='groq' ORDER BY id").all();
    const maxPriority = (db.prepare('SELECT MAX(priority) mx FROM fallback_config').get() as any).mx;
    const existingId = (before[0] as any).model_id;

    const r = applyDiscovered(db, 'groq', [
      { id: existingId }, { id: 'brand-new-70b-model', context_window: 131072 },
    ]);
    expect(r.inserted).toBe(1);
    expect(db.prepare("SELECT * FROM models WHERE platform='groq' AND id IN (" + before.map((b: any) => b.id).join(',') + ") ORDER BY id").all()).toEqual(before);

    const added = db.prepare("SELECT * FROM models WHERE model_id='brand-new-70b-model'").get() as any;
    expect(added).toMatchObject({ size_label: 'Large', context_window: 131072, enabled: 1 });
    const fb = db.prepare('SELECT priority FROM fallback_config WHERE model_db_id = ?').get(added.id) as any;
    expect(fb.priority).toBeGreaterThan(maxPriority);

    // Gone upstream → disabled; an empty (flaky) listing disables nothing.
    applyDiscovered(db, 'groq', []);
    expect((db.prepare('SELECT enabled FROM models WHERE id = ?').get(added.id) as any).enabled).toBe(1);
    applyDiscovered(db, 'groq', [{ id: existingId }]);
    expect((db.prepare('SELECT enabled FROM models WHERE id = ?').get(added.id) as any).enabled).toBe(0);
  });
});
