import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { GoogleProvider } from '../../providers/google.js';
import {
  SKIP_THOUGHT_SIGNATURE,
  _clearThoughtSignatureCache,
  modelRequiresThoughtSignatures,
} from '../../lib/thought-signatures.js';

const okText = (parts: any[]) => ({
  ok: true,
  json: () => Promise.resolve({
    candidates: [{ content: { parts }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
  }),
}) as any;

function sentBody(spy: ReturnType<typeof vi.spyOn>, call = 0): any {
  return JSON.parse((spy.mock.calls[call][1] as any).body);
}

const tools = [{ type: 'function' as const, function: { name: 'get_weather', parameters: { type: 'object', properties: {} } } }];

describe('Gemini thought signatures survive clients that drop them', () => {
  let provider: GoogleProvider;
  beforeEach(() => { provider = new GoogleProvider(); _clearThoughtSignatureCache(); });
  afterEach(() => vi.restoreAllMocks());

  it('replays the cached signature when the client omits thought_signature', async () => {
    const spy = vi.spyOn(global, 'fetch')
      .mockResolvedValueOnce(okText([{ functionCall: { name: 'get_weather', args: { city: 'Dhaka' } }, thoughtSignature: 'SIG-123' }]))
      .mockResolvedValueOnce(okText([{ text: 'It is sunny.' }]));

    const first = await provider.chatCompletion('k', [{ role: 'user', content: 'weather?' }], 'gemini-3-flash-preview', { tools });
    const call = first.choices[0].message.tool_calls![0];

    // A typical OpenAI client strips unknown fields before replaying history.
    const { thought_signature: _dropped, ...stripped } = call as any;
    await provider.chatCompletion('k', [
      { role: 'user', content: 'weather?' },
      { role: 'assistant', content: null, tool_calls: [stripped] },
      { role: 'tool', tool_call_id: call.id, content: '{"temp":30}' },
    ], 'gemini-3-flash-preview', { tools });

    const modelTurn = sentBody(spy, 1).contents.find((c: any) => c.role === 'model');
    expect(modelTurn.parts[0].thoughtSignature).toBe('SIG-123');
  });

  it('uses the skip sentinel for unknown calls (e.g. produced by another provider)', async () => {
    const spy = vi.spyOn(global, 'fetch').mockResolvedValueOnce(okText([{ text: 'ok' }]));
    await provider.chatCompletion('k', [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: null, tool_calls: [
        { id: 'call_from_groq_1', type: 'function', function: { name: 'get_weather', arguments: '{}' } },
        { id: 'call_from_groq_2', type: 'function', function: { name: 'get_weather', arguments: '{}' } },
      ] },
      { role: 'tool', tool_call_id: 'call_from_groq_1', content: '{}' },
      { role: 'tool', tool_call_id: 'call_from_groq_2', content: '{}' },
    ], 'gemini-2.5-pro', { tools });

    const parts = sentBody(spy).contents.find((c: any) => c.role === 'model').parts;
    expect(parts[0].thoughtSignature).toBe(SKIP_THOUGHT_SIGNATURE);
    expect(parts[1].thoughtSignature).toBeUndefined(); // only the first call of a step needs it
  });

  it('leaves non-thinking models untouched', async () => {
    const spy = vi.spyOn(global, 'fetch').mockResolvedValueOnce(okText([{ text: 'ok' }]));
    await provider.chatCompletion('k', [
      { role: 'user', content: 'go' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_weather', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: '{}' },
    ], 'gemini-2.0-flash', { tools });
    const parts = sentBody(spy).contents.find((c: any) => c.role === 'model').parts;
    expect('thoughtSignature' in parts[0]).toBe(false);
  });

  it('classifies models', () => {
    expect(modelRequiresThoughtSignatures('gemini-3-pro-preview')).toBe(true);
    expect(modelRequiresThoughtSignatures('gemini-2.5-flash')).toBe(true);
    expect(modelRequiresThoughtSignatures('gemini-flash-latest')).toBe(true);
    expect(modelRequiresThoughtSignatures('gemini-2.0-flash')).toBe(false);
    expect(modelRequiresThoughtSignatures('gemma-3-27b-it')).toBe(false);
  });

  it('mints unique ids for Gemini calls that have none', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValueOnce(okText([
      { functionCall: { name: 'get_weather', args: {} } },
      { functionCall: { name: 'get_weather', args: {} } },
    ]));
    const res = await provider.chatCompletion('k', [{ role: 'user', content: 'x' }], 'gemini-2.5-flash', { tools });
    const ids = res.choices[0].message.tool_calls!.map(c => c.id);
    expect(new Set(ids).size).toBe(2);
  });
});
