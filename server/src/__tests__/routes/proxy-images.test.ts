import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../../app.js';
import { getDb, getUnifiedApiKey, initDb } from '../../db/index.js';
import { encrypt } from '../../lib/crypto.js';

const realFetch = globalThis.fetch;
let app: Express;

async function request(body: unknown, authenticated = true) {
  const server = app.listen(0);
  const address = server.address() as { port: number };
  const response = await realFetch(`http://127.0.0.1:${address.port}/v1/images/generations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(authenticated ? { Authorization: `Bearer ${getUnifiedApiKey()}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const json = await response.json() as any;
  server.close();
  return { status: response.status, body: json, headers: response.headers };
}

describe('POST /v1/images/generations', () => {
  beforeAll(() => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    process.env.PROXY_RATE_LIMIT_RPM = '0';
    initDb(':memory:');
    const key = encrypt('sk_test');
    getDb().prepare(`
      INSERT INTO api_keys (platform, label, encrypted_key, iv, auth_tag, status, enabled)
      VALUES ('pollinations', 'test', ?, ?, ?, 'healthy', 1)
    `).run(key.encrypted, key.iv, key.authTag);
    app = createApp();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.restoreAllMocks();
  });

  it('requires proxy authentication', async () => {
    const result = await request({ prompt: 'cat' }, false);
    expect(result.status).toBe(401);
  });

  it('rejects n greater than one and unsupported sizes', async () => {
    const multiple = await request({ prompt: 'cat', n: 2 });
    expect(multiple.status).toBe(400);
    expect(multiple.body.error.type).toBe('invalid_request_error');

    const badSize = await request({ prompt: 'cat', size: '2048x2048' });
    expect(badSize.status).toBe(400);
  });

  it('returns an OpenAI-compatible b64_json response', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith('http://127.0.0.1:')) return realFetch(input, init);
      if (url.startsWith('https://gen.pollinations.ai/image/')) {
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      throw new Error(`unexpected URL ${url}`);
    });

    const result = await request({
      model: 'auto',
      prompt: 'a small lighthouse',
      size: '512x512',
      response_format: 'b64_json',
    });
    expect(result.status).toBe(200);
    expect(result.body.data).toEqual([{ b64_json: 'AQID' }]);
    expect(result.body.provider).toBe('pollinations');
    expect(result.headers.get('x-routed-via')).toContain('pollinations/flux');
  });

  it('supports URL responses as data URLs', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith('http://127.0.0.1:')) return realFetch(input, init);
      return new Response(new Uint8Array([1]), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    });

    const result = await request({ prompt: 'cat', response_format: 'url' });
    expect(result.status).toBe(200);
    expect(result.body.data[0].url).toBe('data:image/jpeg;base64,AQ==');
  });
});
