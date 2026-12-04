import { describe, it, expect, beforeAll, vi } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../../app.js';
import { initDb } from '../../db/index.js';
import { totpAt, base32Encode, base32Decode, matchTotp } from '../../services/mfa.js';
import { emailService } from '../../services/email.js';
import { parseIdToken } from '../../services/google-auth.js';

async function call(app: Express, method: string, path: string, body?: any, token?: string, headers: Record<string, string> = {}) {
  const server = app.listen(0);
  const addr = server.address() as any;
  const res = await fetch(`http://127.0.0.1:${addr.port}${path}`, {
    method,
    redirect: 'manual',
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

const nowCode = (secret: string, offsetSteps = 0) => totpAt(secret, Math.floor(Date.now() / 30000) + offsetSteps);

describe('TOTP primitives', () => {
  it('matches the RFC 6238 SHA-1 test vector', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    // T = 59s → step 1 → 94287082 (8 digits) → 287082 (6 digits)
    expect(totpAt(secret, 1)).toBe('287082');
    expect(base32Decode(secret).toString()).toBe('12345678901234567890');
    expect(matchTotp(secret, '287082', 59_000)).toBe(1);
    expect(matchTotp(secret, '000000', 59_000)).toBeNull();
  });
});

describe('2FA login flows', () => {
  let app: Express;
  let token: string;
  let secret: string;
  let recovery: string[];
  const sent: { to: string; subject: string }[] = [];

  beforeAll(async () => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    initDb(':memory:');
    app = createApp();
    vi.spyOn(emailService, 'isEnabled').mockReturnValue(true);
    vi.spyOn(emailService, 'sendMail').mockImplementation(async (to, subject) => { sent.push({ to, subject }); return true; });
    token = (await call(app, 'POST', '/api/auth/setup', { email: 'admin@example.com', password: 'pass-one-1' })).body.token;
  });

  const lastEmailCode = () => sent[sent.length - 1].subject.match(/(\d{6})/)![1];

  it('reports providers and security status', async () => {
    const st = await call(app, 'GET', '/api/auth/status');
    expect(st.body.providers).toEqual({ google: false, emailCodes: true });
    const sec = await call(app, 'GET', '/api/auth/security', undefined, token);
    expect(sec.body).toMatchObject({ totpEnabled: false, email2fa: false });
  });

  it('sets up an authenticator app (password + code required)', async () => {
    expect((await call(app, 'POST', '/api/auth/2fa/totp/setup', { currentPassword: 'wrong' }, token)).status).toBe(400);
    const setup = await call(app, 'POST', '/api/auth/2fa/totp/setup', { currentPassword: 'pass-one-1' }, token);
    expect(setup.body.otpauthUrl).toMatch(/^otpauth:\/\/totp\/RizoticLLM%3Aadmin%40example\.com\?secret=/);
    secret = setup.body.secret;
    expect((await call(app, 'POST', '/api/auth/2fa/totp/enable', { code: '000000' }, token)).status).toBe(400);
    const en = await call(app, 'POST', '/api/auth/2fa/totp/enable', { code: nowCode(secret, -1) }, token);
    expect(en.status).toBe(200);
    recovery = en.body.recoveryCodes;
    expect(recovery).toHaveLength(10);
  });

  it('requires the second factor at login', async () => {
    const step1 = await call(app, 'POST', '/api/auth/login', { email: 'admin@example.com', password: 'pass-one-1' });
    expect(step1.body).toMatchObject({ mfaRequired: true, methods: ['totp', 'recovery'] });
    expect(step1.body.token).toBeUndefined();

    expect((await call(app, 'POST', '/api/auth/login/mfa', { ticket: step1.body.ticket, method: 'totp', code: '123456' })).status).toBe(401);
    // the step used during enable can't be replayed
    expect((await call(app, 'POST', '/api/auth/login/mfa', { ticket: step1.body.ticket, method: 'totp', code: nowCode(secret, -1) })).status).toBe(401);
    const ok = await call(app, 'POST', '/api/auth/login/mfa', { ticket: step1.body.ticket, method: 'totp', code: nowCode(secret) });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTruthy();
    // ticket is single-use
    expect((await call(app, 'POST', '/api/auth/login/mfa', { ticket: step1.body.ticket, method: 'totp', code: nowCode(secret, 1) })).status).toBe(401);
  });

  it('accepts each recovery code once', async () => {
    const t1 = (await call(app, 'POST', '/api/auth/login', { email: 'admin@example.com', password: 'pass-one-1' })).body.ticket;
    expect((await call(app, 'POST', '/api/auth/login/mfa', { ticket: t1, method: 'recovery', code: recovery[0].toUpperCase() })).status).toBe(200);
    const t2 = (await call(app, 'POST', '/api/auth/login', { email: 'admin@example.com', password: 'pass-one-1' })).body.ticket;
    expect((await call(app, 'POST', '/api/auth/login/mfa', { ticket: t2, method: 'recovery', code: recovery[0] })).status).toBe(401);
    expect((await call(app, 'GET', '/api/auth/security', undefined, token)).body.recoveryCodesLeft).toBe(9);
  });

  it('turns on email codes only after proving the mailbox', async () => {
    expect((await call(app, 'POST', '/api/auth/2fa/email', { currentPassword: 'pass-one-1', enabled: true, code: '111111' }, token)).status).toBe(400);
    expect((await call(app, 'POST', '/api/auth/2fa/email/send-code', {}, token)).status).toBe(200);
    const on = await call(app, 'POST', '/api/auth/2fa/email', { currentPassword: 'pass-one-1', enabled: true, code: lastEmailCode() }, token);
    expect(on.body.email2fa).toBe(true);

    const step1 = await call(app, 'POST', '/api/auth/login', { email: 'admin@example.com', password: 'pass-one-1' });
    expect(step1.body.methods).toEqual(['totp', 'recovery', 'email']);
    expect((await call(app, 'POST', '/api/auth/login/mfa/email', { ticket: step1.body.ticket })).status).toBe(200);
    const ok = await call(app, 'POST', '/api/auth/login/mfa', { ticket: step1.body.ticket, method: 'email', code: lastEmailCode() });
    expect(ok.status).toBe(200);
  });

  it('resets a forgotten password with an emailed code (+ authenticator when enabled)', async () => {
    const before = sent.length;
    const f = await call(app, 'POST', '/api/auth/forgot-password', { email: 'admin@example.com' });
    expect(f.status).toBe(200);
    expect(sent.length).toBe(before + 1);
    // unknown email gets the same answer and no mail
    expect((await call(app, 'POST', '/api/auth/forgot-password', { email: 'ghost@example.com' })).body.success).toBe(true);
    expect(sent.length).toBe(before + 1);

    const code = lastEmailCode();
    const noTotp = await call(app, 'POST', '/api/auth/reset-password', { email: 'admin@example.com', code, newPassword: 'pass-two-2' });
    expect(noTotp.body.error.type).toBe('totp_required');
    const ok = await call(app, 'POST', '/api/auth/reset-password', { email: 'admin@example.com', code, newPassword: 'pass-two-2', totpCode: recovery[1] });
    expect(ok.status).toBe(200);
    expect((await call(app, 'GET', '/api/auth/status', undefined, token)).body.authenticated).toBe(false); // old sessions revoked
    expect((await call(app, 'POST', '/api/auth/login', { email: 'admin@example.com', password: 'pass-two-2' })).body.mfaRequired).toBe(true);
  });

  it('disables the authenticator with the password', async () => {
    const t = (await call(app, 'POST', '/api/auth/login', { email: 'admin@example.com', password: 'pass-two-2' })).body.ticket;
    token = (await call(app, 'POST', '/api/auth/login/mfa', { ticket: t, method: 'recovery', code: recovery[2] })).body.token;
    expect((await call(app, 'POST', '/api/auth/2fa/totp/disable', { currentPassword: 'pass-two-2' }, token)).status).toBe(200);
    expect((await call(app, 'POST', '/api/auth/2fa/email', { currentPassword: 'pass-two-2', enabled: false }, token)).status).toBe(200);
    const plain = await call(app, 'POST', '/api/auth/login', { email: 'admin@example.com', password: 'pass-two-2' });
    expect(plain.body.token).toBeTruthy();
  });
});

describe('Google sign-in', () => {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const tok = (claims: object) => `${b64({ alg: 'RS256' })}.${b64(claims)}.sig`;
  const good = { iss: 'https://accounts.google.com', aud: 'cid', exp: Math.floor(Date.now() / 1000) + 600, email: 'A@B.com', email_verified: true, sub: '42' };

  it('validates id_token claims', () => {
    expect(parseIdToken(tok(good), 'cid')).toEqual({ sub: '42', email: 'a@b.com', name: undefined });
    expect(() => parseIdToken(tok({ ...good, aud: 'other' }), 'cid')).toThrow(/audience/);
    expect(() => parseIdToken(tok({ ...good, email_verified: false }), 'cid')).toThrow(/verified/);
    expect(() => parseIdToken(tok({ ...good, exp: 1 }), 'cid')).toThrow(/expired/);
    expect(() => parseIdToken(tok({ ...good, iss: 'evil' }), 'cid')).toThrow(/issuer/);
  });

  it('rejects a callback whose state was not issued to this browser', async () => {
    process.env.GOOGLE_CLIENT_ID = 'cid';
    process.env.GOOGLE_CLIENT_SECRET = 'secret';
    try {
      initDb(':memory:');
      const app = createApp();
      const start = await call(app, 'GET', '/api/auth/google/start');
      expect(start.status).toBe(302);
      expect(start.headers.get('location')).toMatch(/^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);
      const state = new URL(start.headers.get('location')!).searchParams.get('state')!;
      const forged = await call(app, 'GET', `/api/auth/google/callback?state=${state}&code=x`); // no cookie
      expect(forged.status).toBe(302);
      expect(forged.headers.get('location')).toMatch(/^\/#auth_error=/);
    } finally {
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;
    }
  });
});
