import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { encrypt, decrypt } from '../lib/crypto.js';
import { emailService } from './email.js';
import { AttemptLimiter } from '../lib/attempt-limiter.js';

// Second-factor building blocks: TOTP (RFC 6238, authenticator apps),
// one-time recovery codes, emailed one-time codes, and short-lived "login
// tickets" that bridge the password step and the second-factor step.
// No third-party dependency: TOTP is a few lines over HMAC-SHA1.

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

// ---------------------------------------------------------------- TOTP ----

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function totpAt(secretB32: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', base32Decode(secretB32)).update(counter).digest();
  const off = h[h.length - 1] & 0xf;
  const n = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(n % 1_000_000).padStart(6, '0');
}

const currentStep = (now = Date.now()) => Math.floor(now / 1000 / 30);

/** Returns the matched time step (±1 for clock drift) or null. */
export function matchTotp(secretB32: string, code: string, now = Date.now()): number | null {
  const c = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const step = currentStep(now);
  for (const s of [step, step - 1, step + 1]) {
    const expected = totpAt(secretB32, s);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c))) return s;
  }
  return null;
}

const seal = (plain: string) => JSON.stringify(encrypt(plain));
const unseal = (sealed: string) => {
  const { encrypted, iv, authTag } = JSON.parse(sealed);
  return decrypt(encrypted, iv, authTag);
};

interface MfaRow {
  id: number;
  email: string;
  totp_secret: string | null;
  totp_pending_secret: string | null;
  totp_enabled: number;
  totp_last_step: number | null;
  recovery_codes: string | null;
  email_2fa: number;
}

function row(userId: number): MfaRow {
  return getDb().prepare(`
    SELECT id, email, totp_secret, totp_pending_secret, totp_enabled, totp_last_step, recovery_codes, email_2fa
    FROM users WHERE id = ?`).get(userId) as MfaRow;
}

/** Start TOTP setup: a fresh secret held as "pending" until confirmed. */
export function beginTotpSetup(userId: number, issuer = 'RizoticLLM'): { secret: string; otpauthUrl: string } {
  const secret = base32Encode(crypto.randomBytes(20));
  const r = row(userId);
  getDb().prepare('UPDATE users SET totp_pending_secret = ? WHERE id = ?').run(seal(secret), userId);
  const label = encodeURIComponent(`${issuer}:${r.email}`);
  const otpauthUrl = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
  return { secret, otpauthUrl };
}

/** Confirm setup with a code from the app. Returns fresh recovery codes. */
export function confirmTotpSetup(userId: number, code: string): string[] | null {
  const r = row(userId);
  if (!r.totp_pending_secret) return null;
  const secret = unseal(r.totp_pending_secret);
  const step = matchTotp(secret, code);
  if (step === null) return null;
  const codes = newRecoveryCodes();
  getDb().prepare(`
    UPDATE users SET totp_secret = ?, totp_pending_secret = NULL, totp_enabled = 1,
      totp_last_step = ?, recovery_codes = ? WHERE id = ?`)
    .run(seal(secret), step, JSON.stringify(codes.map(sha256)), userId);
  return codes;
}

export function disableTotp(userId: number): void {
  getDb().prepare(`
    UPDATE users SET totp_secret = NULL, totp_pending_secret = NULL, totp_enabled = 0,
      totp_last_step = NULL, recovery_codes = NULL WHERE id = ?`).run(userId);
}

/** Verify an authenticator code, rejecting reuse of an already-used step. */
export function verifyTotp(userId: number, code: string): boolean {
  const r = row(userId);
  if (!r.totp_enabled || !r.totp_secret) return false;
  const step = matchTotp(unseal(r.totp_secret), code);
  if (step === null || (r.totp_last_step != null && step <= r.totp_last_step)) return false;
  getDb().prepare('UPDATE users SET totp_last_step = ? WHERE id = ?').run(step, userId);
  return true;
}

// ------------------------------------------------------ recovery codes ----

function newRecoveryCodes(): string[] {
  return Array.from({ length: 10 }, () => {
    const s = base32Encode(crypto.randomBytes(5)).slice(0, 8).toLowerCase();
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  });
}

const normalizeRecovery = (c: string) => c.trim().toLowerCase().replace(/[^a-z2-7]/g, '').replace(/^(.{4})/, '$1-');

export function regenerateRecoveryCodes(userId: number): string[] {
  const codes = newRecoveryCodes();
  getDb().prepare('UPDATE users SET recovery_codes = ? WHERE id = ?').run(JSON.stringify(codes.map(sha256)), userId);
  return codes;
}

/** Single use: a matched code is removed. */
export function useRecoveryCode(userId: number, code: string): boolean {
  const r = row(userId);
  if (!r.recovery_codes) return false;
  const hashes = JSON.parse(r.recovery_codes) as string[];
  const h = sha256(normalizeRecovery(code));
  const i = hashes.indexOf(h);
  if (i < 0) return false;
  hashes.splice(i, 1);
  getDb().prepare('UPDATE users SET recovery_codes = ? WHERE id = ?').run(JSON.stringify(hashes), userId);
  return true;
}

// --------------------------------------------------------- email codes ----

export type CodePurpose = 'login' | 'reset' | 'verify';
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_MAX_ATTEMPTS = 5;
const RESEND_GAP_MS = 45 * 1000;

export function smtpConfigured(): boolean {
  return emailService.isEnabled();
}

/**
 * Email a 6-digit code. Returns 'sent', 'throttled' (asked again too soon)
 * or 'failed'. Previous codes for the same purpose are invalidated.
 */
export async function sendEmailCode(userId: number, purpose: CodePurpose): Promise<'sent' | 'throttled' | 'failed'> {
  const db = getDb();
  const last = db.prepare('SELECT created_at FROM auth_codes WHERE user_id = ? AND purpose = ? ORDER BY id DESC LIMIT 1')
    .get(userId, purpose) as { created_at: number } | undefined;
  if (last && Date.now() - last.created_at < RESEND_GAP_MS) return 'throttled';

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  db.prepare('DELETE FROM auth_codes WHERE user_id = ? AND purpose = ?').run(userId, purpose);
  db.prepare('INSERT INTO auth_codes (user_id, purpose, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(userId, purpose, sha256(`${userId}:${purpose}:${code}`), Date.now() + CODE_TTL_MS, Date.now());

  const to = row(userId).email;
  const what = purpose === 'reset' ? 'reset your password' : purpose === 'verify' ? 'turn on email codes' : 'sign in';
  const ok = await emailService.sendMail(
    to,
    `RizoticLLM code: ${code}`,
    `Your RizoticLLM code to ${what} is ${code}.\n\nIt expires in 10 minutes. If you didn't ask for it, ignore this email and consider changing your password.`,
    `<p>Your RizoticLLM code to ${what} is</p><p style="font-size:28px;font-weight:600;letter-spacing:4px">${code}</p><p>It expires in 10 minutes. If you didn't ask for it, ignore this email and consider changing your password.</p>`,
  );
  return ok ? 'sent' : 'failed';
}

export function verifyEmailCode(userId: number, purpose: CodePurpose, code: string): boolean {
  const db = getDb();
  const rec = db.prepare('SELECT id, code_hash, expires_at, attempts FROM auth_codes WHERE user_id = ? AND purpose = ? ORDER BY id DESC LIMIT 1')
    .get(userId, purpose) as { id: number; code_hash: string; expires_at: number; attempts: number } | undefined;
  if (!rec || rec.expires_at < Date.now() || rec.attempts >= CODE_MAX_ATTEMPTS) return false;
  const c = code.replace(/\s/g, '');
  if (sha256(`${userId}:${purpose}:${c}`) !== rec.code_hash) {
    db.prepare('UPDATE auth_codes SET attempts = attempts + 1 WHERE id = ?').run(rec.id);
    return false;
  }
  db.prepare('DELETE FROM auth_codes WHERE id = ?').run(rec.id);
  return true;
}

export function setEmail2fa(userId: number, enabled: boolean): void {
  getDb().prepare('UPDATE users SET email_2fa = ? WHERE id = ?').run(enabled ? 1 : 0, userId);
}

// ------------------------------------------------------- login tickets ----

export type MfaMethod = 'totp' | 'recovery' | 'email';

/** Which second factors a user must/can present. Empty → no 2FA. */
export function mfaMethods(userId: number): MfaMethod[] {
  const r = row(userId);
  const m: MfaMethod[] = [];
  if (r.totp_enabled) m.push('totp', 'recovery');
  if (r.email_2fa && smtpConfigured()) m.push('email');
  return m;
}

const TICKET_TTL_MS = 5 * 60 * 1000;
const TICKET_MAX_ATTEMPTS = 6;
const tickets = new Map<string, { userId: number; expires: number; attempts: number }>();

export function issueLoginTicket(userId: number): string {
  const now = Date.now();
  for (const [k, v] of tickets) if (v.expires < now) tickets.delete(k);
  const t = crypto.randomBytes(24).toString('base64url');
  tickets.set(t, { userId, expires: now + TICKET_TTL_MS, attempts: 0 });
  return t;
}

export function peekTicket(ticket: string | undefined): number | null {
  if (!ticket) return null;
  const t = tickets.get(ticket);
  if (!t || t.expires < Date.now() || t.attempts >= TICKET_MAX_ATTEMPTS) return null;
  return t.userId;
}

// Per account, across tickets: whoever knows the password can ask for a new
// ticket at will, so the per-ticket limit alone doesn't stop code guessing.
const mfaFailures = new AttemptLimiter(10, 15 * 60 * 1000);

/** Check a second factor for a ticket. On success the ticket is consumed. */
export function redeemTicket(ticket: string, method: MfaMethod, code: string): number | 'invalid' | 'expired' | 'locked' {
  const t = tickets.get(ticket);
  if (!t || t.expires < Date.now() || t.attempts >= TICKET_MAX_ATTEMPTS) {
    tickets.delete(ticket);
    return 'expired';
  }
  const limiterKey = String(t.userId);
  if (mfaFailures.isLocked(limiterKey)) return 'locked';
  const allowed = mfaMethods(t.userId);
  const ok = allowed.includes(method) && (
    method === 'totp' ? verifyTotp(t.userId, code)
      : method === 'recovery' ? useRecoveryCode(t.userId, code)
        : verifyEmailCode(t.userId, 'login', code)
  );
  if (!ok) {
    t.attempts++;
    mfaFailures.fail(limiterKey);
    return 'invalid';
  }
  mfaFailures.clear(limiterKey);
  tickets.delete(ticket);
  return t.userId;
}

export function securityStatus(userId: number) {
  const r = row(userId);
  const left = r.recovery_codes ? (JSON.parse(r.recovery_codes) as string[]).length : 0;
  const google = getDb().prepare('SELECT google_sub FROM users WHERE id = ?').get(userId) as { google_sub: string | null };
  return {
    totpEnabled: r.totp_enabled === 1,
    email2fa: r.email_2fa === 1,
    smtpConfigured: smtpConfigured(),
    recoveryCodesLeft: left,
    googleLinked: !!google.google_sub,
  };
}

/** Test helper. */
export function _resetTickets(): void {
  tickets.clear();
  mfaFailures.reset();
}
