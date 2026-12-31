import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../../app.js';
import { getDb, initDb } from '../../db/index.js';
import { encrypt } from '../../lib/crypto.js';
import { createSession, createUser } from '../../services/auth.js';

const realFetch = globalThis.fetch;
let app: Express;
let token: string;

async function request(path: string, body?: unknown, sessionToken = token) {
  const server = app.listen(0);
  const address = server.address() as { port: number };
  const response = await realFetch(`http://127.0.0.1:${address.port}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json() as any;
  server.close();
  return { status: response.status, body: json, headers: response.headers };
}

describe('dashboard image generation', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    process.env.PROXY_RATE_LIMIT_RPM = '0';
    initDb(':memory:');
    const admin = createUser('admin@example.com', 'supersecret');
    token = createSession(admin.userId);
    const key = encrypt('sk_pollinations_test');
    getDb().prepare(`
      INSERT INTO api_keys
        (platform, label, encrypted_key, iv, auth_tag, status, enabled, is_pool)
      VALUES ('pollinations', 'test', ?, ?, ?, 'healthy', 1, 1)
    `).run(key.encrypted, key.iv, key.authTag);
    app = createApp();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.restoreAllMocks();
  });

  it('requires a dashboard session', async () => {
    const result = await request('/api/images/generations/models', undefined, '');
    expect(result.status).toBe(401);
  });

  it('lists models available through server-side provider credentials', async () => {
    const result = await request('/api/images/generations/models');
    expect(result.status).toBe(200);
    expect(result.body.models).toContainEqual(expect.objectContaining({
      id: 'flux',
      platform: 'pollinations',
      available: true,
    }));
  });

  it('validates requests and returns image data with routing metadata', async () => {
    const invalid = await request('/api/images/generations', { prompt: '', size: '2048x2048' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.type).toBe('invalid_request_error');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith('http://127.0.0.1:')) return realFetch(input, init);
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer sk_pollinations_test');
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    });

    const result = await request('/api/images/generations', {
      prompt: 'a blue circle',
      model: 'auto',
      size: '512x512',
      seed: 3,
    });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      image: { base64: 'AQID', mimeType: 'image/png' },
      provider: 'pollinations',
      model: 'flux',
    });
    expect(result.headers.get('x-routed-via')).toBe('pollinations/flux');
    expect(getDb().prepare(
      "SELECT user_id, request_type FROM requests WHERE request_type = 'image'",
    ).get()).toEqual({ user_id: 1, request_type: 'image' });
  });

  it('enforces account status for signed-in users', async () => {
    const pending = createUser('pending@example.com', 'supersecret', 'pending');
    const pendingToken = createSession(pending.userId);
    const result = await request('/api/images/generations/models', undefined, pendingToken);
    expect(result.status).toBe(401);
    expect(result.body.error.type).toBe('authentication_error');
  });
});
