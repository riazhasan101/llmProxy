import { describe, it, expect, beforeAll } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../../app.js';
import { initDb } from '../../db/index.js';
import { blockIdentity } from '../../services/auth.js';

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

describe('Admin creates a user', () => {
  let app: Express;
  let admin: string;
  const valid = { name: 'New User', email: 'New@Example.com', password: 'first-pass-1' };

  beforeAll(async () => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    initDb(':memory:');
    app = createApp();
    admin = (await call(app, 'POST', '/api/auth/setup', { email: 'admin@example.com', password: 'original-pass' })).body.token;
  });

  it('creates an approved user who can sign in and appears in the list', async () => {
    const r = await call(app, 'POST', '/api/admin/users', { ...valid, rpm_limit: 5, monthly_token_budget: -1 }, admin);
    expect(r.status).toBe(201);
    expect(r.body.personal_token).toMatch(/^rizoticllm-/);
    expect(r.body.user).toMatchObject({
      email: 'new@example.com', role: 'user', status: 'approved',
      rpm_limit: 5, rpd_limit: 1000, monthly_token_budget: -1,
    });
    expect((await call(app, 'POST', '/api/auth/login', { email: 'new@example.com', password: valid.password })).status).toBe(200);
    const list = await call(app, 'GET', '/api/admin/users', undefined, admin);
    expect(list.body.users.map((u: any) => u.email)).toContain('new@example.com');
  });

  it('refuses a duplicate email, a blocked email and invalid input', async () => {
    expect((await call(app, 'POST', '/api/admin/users', valid, admin)).status).toBe(409);
    blockIdentity({ email: 'blocked@example.com' });
    expect((await call(app, 'POST', '/api/admin/users', { ...valid, email: 'blocked@example.com' }, admin)).status).toBe(403);
    for (const bad of [{ email: 'nope' }, { password: 'short' }, { name: ' ' }, { mobile: '123' }, { rpm_limit: -2 }]) {
      const r = await call(app, 'POST', '/api/admin/users', { ...valid, email: 'other@example.com', ...bad }, admin);
      expect(r.status).toBe(400);
    }
  });

  it('is closed to visitors and to normal users', async () => {
    const other = { ...valid, email: 'other@example.com' };
    expect((await call(app, 'POST', '/api/admin/users', other)).status).toBe(401);
    const user = (await call(app, 'POST', '/api/auth/login', { email: 'new@example.com', password: valid.password })).body.token;
    expect((await call(app, 'POST', '/api/admin/users', other, user)).status).toBe(403);
  });
});
