import { describe, it, expect } from 'vitest';
import { withFirstAnswerDeadline } from '../../lib/first-answer.js';
import { firstAnswerDeadlineMs, isRetryableError, isTimeoutError } from '../../routes/proxy.js';
import { thinkingConfigFor } from '../../providers/google.js';

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

async function collect(steps: Array<[number, string]>, ms: number): Promise<string[]> {
  async function* upstream() {
    for (const [delay, text] of steps) { await wait(delay); yield text; }
  }
  const got: string[] = [];
  for await (const t of withFirstAnswerDeadline(upstream(), ms, () => got.some(g => g !== 'role'))) got.push(t);
  return got;
}

describe('first-answer deadline', () => {
  it('gives up on a stream that never starts, as a retryable timeout', async () => {
    const err = await collect([[400, 'late']], 50).catch(e => e);
    expect(isTimeoutError(err)).toBe(true);
    expect(isRetryableError(err)).toBe(true);
  });

  it('does not count role or reasoning chunks as an answer', async () => {
    await expect(collect([[1, 'role'], [1, 'role'], [400, 'late']], 80)).rejects.toThrow('timeout');
  });

  it('lets a stream that has started take its time', async () => {
    expect(await collect([[1, 'a'], [200, 'b'], [1, 'c']], 100)).toEqual(['a', 'b', 'c']);
  });

  it('passes upstream errors through', async () => {
    async function* bad(): AsyncGenerator<string> { throw new Error('API error 429'); }
    await expect((async () => { for await (const _ of withFirstAnswerDeadline(bad(), 1000, () => false)); })()).rejects.toThrow('429');
  });

  it('allows more time for images and long input', () => {
    expect(firstAnswerDeadlineMs(50, false)).toBe(10_000);
    expect(firstAnswerDeadlineMs(50, true)).toBeGreaterThan(10_000);
    expect(firstAnswerDeadlineMs(20_000, false)).toBe(20_000);
  });
});

describe('Gemini thinking level', () => {
  it('is lowered only for quick requests on models that accept it', () => {
    for (const m of ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3-flash-preview', 'gemini-flash-latest']) {
      expect(thinkingConfigFor(m, true)).toEqual({ thinkingLevel: 'low' });
      expect(thinkingConfigFor(m, false)).toBeUndefined();
    }
    for (const m of ['gemini-2.5-flash', 'gemini-3.1-flash-lite', 'gemini-robotics-er-2-preview', 'gemma-4-31b-it']) {
      expect(thinkingConfigFor(m, true)).toBeUndefined();
    }
  });
});
