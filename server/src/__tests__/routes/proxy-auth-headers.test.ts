import { describe, it, expect, beforeAll } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../../app.js';
import { initDb, getUnifiedApiKey } from '../../db/index.js';
import { describeExhaustedError, isUpstreamAuthError, isRetryableError } from '../../routes/proxy.js';

async function get(app: Express, path: string, headers: Record<string, string> = {}) {
  const server = app.listen(0);
  const addr = server.address() as any;
  const res = await fetch(`http://127.0.0.1:${addr.port}${path}`, { headers });
  const body = await res.json().catch(() => null);
  server.close();
  return { status: res.status, body };
}

describe('Unified key is accepted wherever a client puts it', () => {
  let app: Express;
  let key: string;

  beforeAll(() => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    initDb(':memory:');
    app = createApp();
    key = getUnifiedApiKey();
  });

  it.each([
    ['Authorization Bearer', () => ({ Authorization: `Bearer ${key}` })],
    ['lowercase bearer + spaces', () => ({ Authorization: `bearer   ${key}  ` })],
    ['raw Authorization (no Bearer)', () => ({ Authorization: key })],
    ['quoted key', () => ({ Authorization: `Bearer "${key}"` })],
    ['x-api-key (Anthropic SDKs)', () => ({ 'x-api-key': key })],
    ['x-goog-api-key (Google SDKs)', () => ({ 'x-goog-api-key': key })],
    ['api-key (Azure-style)', () => ({ 'api-key': key })],
    ['stale bearer + real x-api-key', () => ({ Authorization: 'Bearer sk-old-openai-key', 'x-api-key': key })],
  ])('accepts %s', async (_label, h) => {
    const { status } = await get(app, '/v1/models', h());
    expect(status).toBe(200);
  });

  it('accepts ?key= query param', async () => {
    const { status } = await get(app, `/v1/models?key=${key}`);
    expect(status).toBe(200);
  });

  it('still rejects a wrong key', async () => {
    const { status } = await get(app, '/v1/models', { Authorization: 'Bearer nope', 'x-api-key': 'also-nope' });
    expect(status).toBe(401);
  });
});

describe('Upstream provider key failures are not blamed on the caller', () => {
  it('classifies provider auth errors', () => {
    expect(isUpstreamAuthError(new Error('Groq API error 401: Invalid API Key'))).toBe(true);
    expect(isUpstreamAuthError(new Error('Google API error 400: API key not valid. Please pass a valid API key.'))).toBe(true);
    expect(isUpstreamAuthError(new Error('Groq API error 429: rate limit'))).toBe(false);
    expect(isRetryableError(new Error('Groq API error 401: Invalid API Key'))).toBe(true);
  });

  it('says the RizoticLLM key is fine when the last failure was a provider key', () => {
    const msg = describeExhaustedError(20, new Error('Groq API error 401: Invalid API Key'));
    expect(msg).toMatch(/Your RizoticLLM key is valid/);
  });
});
