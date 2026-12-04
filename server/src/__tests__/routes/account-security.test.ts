import { describe, it, expect, beforeAll } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../../app.js';
import { initDb } from '../../db/index.js';

async function call(app: Express, method: string, path: string, body?: any, token?: string) {
  const server = app.listen(0);
  const addr = server.address() as any;
  const res = await fetch(`http://127.0.0.1:${addr.port}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  server.close();
  return { status: res.status, body: data };
}

describe('Admin account security', () => {
  let app: Express;
  let token: string;

  beforeAll(async () => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    initDb(':memory:');
    app = createApp();
    const setup = await call(app, 'POST', '/api/auth/setup', { email: 'admin@example.com', password: 'original-pass' });
    token = setup.body.token;
  });

  it('no longer lets anyone reset a password without proof of ownership', async () => {
    const r = await call(app, 'POST', '/api/auth/reset-password', { email: 'admin@example.com', newPassword: 'hijacked!!' });
    expect(r.status).toBe(400); // an emailed code is now required
    const guess = await call(app, 'POST', '/api/auth/reset-password', { email: 'admin@example.com', code: '000000', newPassword: 'hijacked!!' });
    expect(guess.status).toBe(400);
    expect((await call(app, 'POST', '/api/auth/login', { email: 'admin@example.com', password: 'hijacked!!' })).status).toBe(401);
    expect((await call(app, 'POST', '/api/auth/login', { email: 'admin@example.com', password: 'original-pass' })).status).toBe(200);
  });

  it('requires a session and the current password to change the password', async () => {
    expect((await call(app, 'POST', '/api/auth/change-password', { currentPassword: 'original-pass', newPassword: 'brand-new-pass' })).status).toBe(401);
    const wrong = await call(app, 'POST', '/api/auth/change-password', { currentPassword: 'nope', newPassword: 'brand-new-pass' }, token);
    expect(wrong.status).toBe(400);
    expect((await call(app, 'POST', '/api/auth/change-password', { currentPassword: 'original-pass', newPassword: 'short' }, token)).status).toBe(400);
  });

  it('changes the password, keeps this session and signs out the others', async () => {
    const other = (await call(app, 'POST', '/api/auth/login', { email: 'admin@example.com', password: 'original-pass' })).body.token;
    const ok = await call(app, 'POST', '/api/auth/change-password', { currentPassword: 'original-pass', newPassword: 'brand-new-pass' }, token);
    expect(ok.status).toBe(200);
    expect((await call(app, 'GET', '/api/auth/status', undefined, token)).body.authenticated).toBe(true);
    expect((await call(app, 'GET', '/api/auth/status', undefined, other)).body.authenticated).toBe(false);
    expect((await call(app, 'POST', '/api/auth/login', { email: 'admin@example.com', password: 'original-pass' })).status).toBe(401);
    expect((await call(app, 'POST', '/api/auth/login', { email: 'admin@example.com', password: 'brand-new-pass' })).status).toBe(200);
  });

  it('changes the login email with the current password', async () => {
    expect((await call(app, 'POST', '/api/auth/change-email', { currentPassword: 'wrong', newEmail: 'me@rizotic.com' }, token)).status).toBe(400);
    const ok = await call(app, 'POST', '/api/auth/change-email', { currentPassword: 'brand-new-pass', newEmail: 'Me@Rizotic.com' }, token);
    expect(ok.status).toBe(200);
    expect(ok.body.email).toBe('me@rizotic.com');
    expect((await call(app, 'POST', '/api/auth/login', { email: 'me@rizotic.com', password: 'brand-new-pass' })).status).toBe(200);
    expect((await call(app, 'POST', '/api/auth/login', { email: 'admin@example.com', password: 'brand-new-pass' })).status).toBe(401);
  });

  it('refuses an email that another account already uses', async () => {
    await call(app, 'POST', '/api/auth/signup', { email: 'someone@else.com', password: 'whatever123', name: 'S', mobile: '01700000000' });
    const r = await call(app, 'POST', '/api/auth/change-email', { currentPassword: 'brand-new-pass', newEmail: 'someone@else.com' }, token);
    expect([409, 200]).toContain(r.status);
    if (r.status === 200) throw new Error('email collision was allowed');
  });
});
