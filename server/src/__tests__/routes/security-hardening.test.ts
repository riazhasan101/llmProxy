import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../../app.js';
import { getDb, initDb } from '../../db/index.js';
import { createSession, createUser } from '../../services/auth.js';
import { _resetTickets, beginTotpSetup, confirmTotpSetup, totpAt } from '../../services/mfa.js';
import { checkUserBudget, loadProxyAuthUser } from '../../lib/proxy-auth.js';
import { encrypt } from '../../lib/crypto.js';

async function call(app: Express, method: string, path: string, body?: any, token?: string, headers: Record<string, string> = {}) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const { port } = server.address() as any;
  const res = await realFetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  server.close();
  return { status: res.status, body: data, headers: res.headers };
}
const realFetch = globalThis.fetch;

describe('security hardening', () => {
  let app: Express;
  let admin: string;
  let adminId: number;
  let userId: number;
  let user: string;

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    initDb(':memory:');
    _resetTickets();
    app = createApp();
    adminId = createUser('admin@example.com', 'admin-pass-1').userId;
    admin = createSession(adminId);
    userId = createUser('user@example.com', 'user-pass-1').userId;
    user = createSession(userId);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('ends dashboard access as soon as an account is disabled or declined', async () => {
    expect((await call(app, 'GET', '/api/user/me', undefined, user)).status).toBe(200);
    getDb().prepare('UPDATE users SET disabled = 1 WHERE id = ?').run(userId);
    expect((await call(app, 'GET', '/api/user/me', undefined, user)).status).toBe(401);
    expect((await call(app, 'POST', '/api/auth/login', { email: 'user@example.com', password: 'user-pass-1' })).status).toBe(403);

    getDb().prepare('UPDATE users SET disabled = 0 WHERE id = ?').run(userId);
    expect((await call(app, 'POST', `/api/admin/users/${userId}/decline`, {}, admin)).status).toBe(200);
    expect(getDb().prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(userId)).toEqual({ c: 0 });
  });

  it('limits second-factor guessing across login tickets', async () => {
    const { secret } = beginTotpSetup(userId);
    confirmTotpSetup(userId, totpAt(secret, Math.floor(Date.now() / 30000)));
    const good = totpAt(secret, Math.floor(Date.now() / 30000) + 1);
    const wrong = good === '000000' ? '000001' : '000000';
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const { body } = await call(app, 'POST', '/api/auth/login', { email: 'user@example.com', password: 'user-pass-1' });
      statuses.push((await call(app, 'POST', '/api/auth/login/mfa', { ticket: body.ticket, method: 'recovery', code: wrong })).status);
    }
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(statuses[10]).toBe(429);
  });

  it('locks out the guessing address without locking the owner out', async () => {
    const attacker = { 'X-Forwarded-For': '198.51.100.7' };
    const owner = { 'X-Forwarded-For': '198.51.100.8' };
    for (let i = 0; i < 5; i++) {
      await call(app, 'POST', '/api/auth/login', { email: 'user@example.com', password: 'wrong-pass-1' }, undefined, attacker);
    }
    const right = { email: 'user@example.com', password: 'user-pass-1' };
    expect((await call(app, 'POST', '/api/auth/login', right, undefined, attacker)).status).toBe(429);
    expect((await call(app, 'POST', '/api/auth/login', right, undefined, owner)).status).toBe(200);
  });

  it('rate limits auth calls and sign-ups per IP', async () => {
    vi.stubEnv('SIGNUP_RATE_LIMIT_PER_HOUR', '2');
    vi.stubEnv('AUTH_RATE_LIMIT_RPM', '4');
    const limited = createApp();
    const signup = (n: number) => call(limited, 'POST', '/api/auth/signup', { name: 'N', mobile: `017000000${n}`, email: `n${n}@example.com`, password: 'long-pass-1' });
    expect([(await signup(1)).status, (await signup(2)).status, (await signup(3)).status]).toEqual([201, 201, 429]);
    await call(limited, 'POST', '/api/auth/logout', {});
    expect((await call(limited, 'POST', '/api/auth/logout', {})).status).toBe(429);
    expect((await call(limited, 'GET', '/api/auth/status')).status).toBe(200);
  });

  it('validates admin edits and keeps the acting admin in place', async () => {
    const patch = (id: number, body: any) => call(app, 'PATCH', `/api/admin/users/${id}`, body, admin);
    for (const bad of [{ role: 'root' }, { status: 'x' }, { rpm_limit: 'many' }, { rpd_limit: -5 }, { disabled: 7 }, { nope: 1 }]) {
      expect((await patch(userId, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await patch(adminId, { role: 'user' })).status).toBe(400);
    expect((await patch(adminId, { disabled: 1 })).status).toBe(400);
    expect((await call(app, 'POST', `/api/admin/users/${adminId}/decline`, {}, admin)).status).toBe(400);
    expect((await patch(userId, { disabled: 1, rpm_limit: 5 })).body.user).toMatchObject({ disabled: 1, rpm_limit: 5 });
  });

  it('does not write API keys to the log when a user is approved', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { body } = await call(app, 'POST', `/api/admin/users/${userId}/approve`, {}, admin);
    await new Promise(r => setTimeout(r, 20));
    expect(body.personal_token).toMatch(/^rizoticllm-/);
    expect(JSON.stringify(log.mock.calls)).not.toContain(body.personal_token);
  });

  it('applies user limits, key scope and usage accounting to embeddings', async () => {
    const { encrypted, iv, authTag } = encrypt('nvidia-pool-key');
    getDb().prepare(`INSERT INTO api_keys (platform, label, encrypted_key, iv, auth_tag, status, enabled, user_id, is_pool)
      VALUES ('nvidia', '', ?, ?, ?, 'healthy', 1, ?, 1)`).run(encrypted, iv, authTag, adminId);
    const upstream = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(
      JSON.stringify({ data: [{ index: 0, embedding: [1, 2] }], usage: { prompt_tokens: 7 } }), { status: 200 }));
    const key = (getDb().prepare('SELECT personal_token AS t FROM users WHERE id = ?').get(userId) as { t: string }).t;
    const embed = () => call(app, 'POST', '/v1/embeddings', { model: 'llama-nemotron-embed-vl-1b-v2', input: 'hi' }, key);

    expect((await embed()).status).toBe(200);
    expect(getDb().prepare('SELECT tokens_used_month AS t FROM users WHERE id = ?').get(userId)).toEqual({ t: 7 });

    getDb().prepare('UPDATE users SET use_own_keys = 1 WHERE id = ?').run(userId);
    expect((await embed()).status).toBe(502); // the pool key is out of this user's scope
    expect(upstream).toHaveBeenCalledTimes(1);

    getDb().prepare('UPDATE users SET use_own_keys = 0, monthly_token_budget = 5 WHERE id = ?').run(userId);
    expect((await embed()).status).toBe(429);
  });

  it('frees a user who spent last month\'s budget once the month changes', () => {
    const month = new Date().toISOString().slice(0, 7);
    const set = getDb().prepare('UPDATE users SET monthly_token_budget = 5, tokens_used_month = 9, last_month_reset = ? WHERE id = ?');
    set.run(month, userId);
    expect(checkUserBudget(loadProxyAuthUser(userId))).toMatch(/budget exceeded/);
    set.run('2020-01', userId);
    expect(checkUserBudget(loadProxyAuthUser(userId))).toBeNull();
  });

  it('sends a CSP without unsafe scripts and hides internal error details', async () => {
    const r = await call(app, 'GET', '/api/ping');
    const csp = r.headers.get('content-security-policy')!;
    expect(csp).toMatch(/script-src 'self'(;| 'sha256-)/);
    expect(csp.match(/script-src[^;]*/)![0]).not.toContain('unsafe');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    getDb().exec('DROP TABLE requests');
    const broken = await call(app, 'GET', '/api/admin/usage', undefined, admin);
    expect(broken).toMatchObject({ status: 500, body: { error: { message: 'Internal server error' } } });
  });
});
