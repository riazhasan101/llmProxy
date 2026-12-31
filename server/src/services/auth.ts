import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { hashPassword, verifyPassword } from '../lib/password.js';

// Dashboard authentication: email + password accounts with opaque session
// tokens. Distinct from the unified API key, which authenticates the /v1 proxy
// for apps — this gates the /api/* admin surface for the human operator (#35).

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface SessionUser {
  userId: number;
  email: string;
}

export interface CreateUserProfile {
  name?: string;
  mobile?: string;
}

function sha256(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Digits-only mobile for blocklist matching (ignores spaces, dashes, +). */
export function normalizeMobile(mobile: string | null | undefined): string | null {
  if (!mobile) return null;
  const digits = mobile.replace(/\D/g, '');
  return digits.length >= 6 ? digits : null;
}

export function userCount(): number {
  const row = getDb().prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number };
  return row.c;
}

export function getUserStatus(email: string): { status: string; email: string; disabled: number } | null {
  const db = getDb();
  const row = db.prepare('SELECT status, email, COALESCE(disabled, 0) AS disabled FROM users WHERE email = ?').get(normalizeEmail(email)) as { status: string; email: string; disabled: number } | undefined;
  return row ?? null;
}

export interface BlockMatch {
  id: number;
  email: string | null;
  mobile: string | null;
}

/** True if this email or mobile is on the permanent blocklist. */
export function findBlockedIdentity(email?: string | null, mobile?: string | null): BlockMatch | null {
  const db = getDb();
  const normalizedEmail = email ? normalizeEmail(email) : null;
  const mobileNorm = normalizeMobile(mobile);

  if (normalizedEmail) {
    const byEmail = db.prepare(
      'SELECT id, email, mobile FROM blocked_identities WHERE email = ? LIMIT 1',
    ).get(normalizedEmail) as BlockMatch | undefined;
    if (byEmail) return byEmail;
  }
  if (mobileNorm) {
    const byMobile = db.prepare(
      'SELECT id, email, mobile FROM blocked_identities WHERE mobile_normalized = ? LIMIT 1',
    ).get(mobileNorm) as BlockMatch | undefined;
    if (byMobile) return byMobile;
  }
  return null;
}

export function assertNotBlocked(email: string, mobile?: string | null): void {
  if (findBlockedIdentity(email, mobile)) {
    const err = new Error(
      'This email or mobile number is permanently blocked and cannot register.',
    ) as Error & { code: string };
    err.code = 'identity_blocked';
    throw err;
  }
}

/**
 * Permanently block an email and/or mobile so they cannot sign up again.
 * At least one of email or mobile must be provided.
 */
export function blockIdentity(opts: {
  email?: string | null;
  mobile?: string | null;
  reason?: string | null;
  blockedBy?: number | null;
}): number {
  const email = opts.email ? normalizeEmail(opts.email) : null;
  const mobileRaw = opts.mobile?.trim() || null;
  const mobileNorm = normalizeMobile(mobileRaw);
  if (!email && !mobileNorm) {
    const err = new Error('email or mobile is required to block') as Error & { code: string };
    err.code = 'invalid_block';
    throw err;
  }

  // Avoid duplicate rows for the same email/mobile.
  const existing = findBlockedIdentity(email, mobileRaw);
  if (existing) return existing.id;

  const result = getDb().prepare(`
    INSERT INTO blocked_identities (email, mobile, mobile_normalized, reason, blocked_by)
    VALUES (?, ?, ?, ?, ?)
  `).run(email, mobileRaw, mobileNorm, opts.reason ?? null, opts.blockedBy ?? null);

  return Number(result.lastInsertRowid);
}

/** Create a user. Throws { code: 'email_taken' | 'identity_blocked' } on conflict. */
export function createUser(
  email: string,
  password: string,
  status: 'approved' | 'pending' = 'approved',
  profile: CreateUserProfile = {},
): SessionUser {
  const db = getDb();
  const normalized = normalizeEmail(email);
  const mobile = profile.mobile?.trim() || null;

  assertNotBlocked(normalized, mobile);

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normalized);
  if (existing) {
    const err = new Error('An account with that email already exists') as any;
    err.code = 'email_taken';
    throw err;
  }

  const isFirstUser = userCount() === 0;
  const role = isFirstUser ? 'admin' : 'user';
  const rpm = isFirstUser ? -1 : 60;
  const rpd = isFirstUser ? -1 : 1000;
  const budget = isFirstUser ? -1 : 1000000;
  const finalStatus = isFirstUser ? 'approved' : status;

  // Only mint a personal API token once the account is approved.
  const personalToken = finalStatus === 'approved'
    ? `rizoticllm-${crypto.randomBytes(24).toString('hex')}`
    : null;

  const result = db.prepare(`
    INSERT INTO users (email, password_hash, personal_token, status, role, name, mobile, rpm_limit, rpd_limit, monthly_token_budget)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    normalized,
    hashPassword(password),
    personalToken,
    finalStatus,
    role,
    profile.name?.trim() || null,
    mobile,
    rpm,
    rpd,
    budget,
  );

  return { userId: Number(result.lastInsertRowid), email: normalized };
}

// Reset a user's password. Throws if user not found.
export function resetPassword(email: string, newPassword: string): void {
  const db = getDb();
  const normalized = normalizeEmail(email);
  const user = db.prepare('SELECT id FROM users WHERE email = ?').get(normalized);
  if (!user) {
    const err = new Error('User not found') as any;
    err.code = 'user_not_found';
    throw err;
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE email = ?')
    .run(hashPassword(newPassword), normalized);
}

/** Drop every session of a user except (optionally) the one still in use. */
export function revokeOtherSessions(userId: number, keepToken?: string | null): void {
  const db = getDb();
  if (keepToken) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, sha256(keepToken));
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }
}

/**
 * Change a logged-in user's password. Requires the current password so a
 * stolen/left-open session can't silently lock the owner out. Signs out all
 * other sessions.
 */
export function changePassword(userId: number, currentPassword: string, newPassword: string, keepToken?: string | null): void {
  const db = getDb();
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as { password_hash: string } | undefined;
  if (!row || !verifyPassword(currentPassword, row.password_hash)) {
    const err = new Error('Current password is incorrect') as any;
    err.code = 'bad_password';
    throw err;
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), userId);
  revokeOtherSessions(userId, keepToken);
}

/** Change a logged-in user's login email (current password required). */
export function changeEmail(userId: number, currentPassword: string, newEmail: string): string {
  const db = getDb();
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as { password_hash: string } | undefined;
  if (!row || !verifyPassword(currentPassword, row.password_hash)) {
    const err = new Error('Current password is incorrect') as any;
    err.code = 'bad_password';
    throw err;
  }
  const normalized = normalizeEmail(newEmail);
  const taken = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(normalized, userId);
  if (taken) {
    const err = new Error('That email is already used by another account') as any;
    err.code = 'email_taken';
    throw err;
  }
  db.prepare('UPDATE users SET email = ? WHERE id = ?').run(normalized, userId);
  return normalized;
}

/** Resolve a personal API token to the owning user, or null. */
export function resolvePersonalToken(token: string): SessionUser | null {
  const db = getDb();
  const row = db.prepare('SELECT id, email FROM users WHERE personal_token = ?').get(token) as { id: number; email: string } | undefined;
  if (!row) return null;
  return { userId: row.id, email: row.email };
}

export function generatePersonalToken(userId: number): string {
  const db = getDb();
  const token = `rizoticllm-${crypto.randomBytes(24).toString('hex')}`;
  db.prepare('UPDATE users SET personal_token = ? WHERE id = ?').run(token, userId);
  return token;
}

let decoyHash: string | undefined;

/** Verify credentials. Returns the user on success, null on failure. */
export function verifyCredentials(email: string, password: string): SessionUser | null {
  const db = getDb();
  const row = db.prepare('SELECT id, email, password_hash FROM users WHERE email = ?')
    .get(normalizeEmail(email)) as { id: number; email: string; password_hash: string } | undefined;
  if (!row) {
    // Spend the same time as a real check, so timing doesn't reveal accounts.
    verifyPassword(password, (decoyHash ??= hashPassword(crypto.randomBytes(16).toString('hex'))));
    return null;
  }
  if (!verifyPassword(password, row.password_hash)) return null;
  return { userId: row.id, email: row.email };
}

/** Mint a session and return the raw token (only the hash is persisted). */
export function createSession(userId: number): string {
  const token = crypto.randomBytes(32).toString('hex');
  getDb().prepare('INSERT INTO sessions (token_hash, user_id, expires_at_ms) VALUES (?, ?, ?)')
    .run(sha256(token), userId, Date.now() + SESSION_TTL_MS);
  return token;
}

/**
 * Resolve a session token to its user, or null if missing/expired. Also null
 * once the account is disabled or no longer approved, so an admin's decision
 * takes effect at once instead of when the 30-day session runs out.
 */
export function validateSession(token: string | undefined | null): SessionUser | null {
  if (!token) return null;
  const db = getDb();
  const row = db.prepare(`
    SELECT s.user_id, s.expires_at_ms, u.email, u.role, u.status, u.disabled
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(sha256(token)) as
    | { user_id: number; expires_at_ms: number; email: string; role: string; status: string; disabled: number | null }
    | undefined;
  if (!row) return null;
  if (row.expires_at_ms < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
    return null;
  }
  if (row.disabled || (row.role !== 'admin' && row.status !== 'approved')) return null;
  return { userId: row.user_id, email: row.email };
}

export function deleteSession(token: string | undefined | null): void {
  if (!token) return;
  getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}
