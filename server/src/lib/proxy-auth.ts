import crypto from 'crypto';
import type { Request } from 'express';
import { getUnifiedApiKey, getDb } from '../db/index.js';
import { resolvePersonalToken } from '../services/auth.js';

function timingSafeStringEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface ProxyAuthUser {
  userId: number;
  email: string;
  role: string;
  status: string;
  disabled: number;
  rpm_limit: number;
  rpd_limit: number;
  monthly_token_budget: number;
  tokens_used_today: number;
  tokens_used_month: number;
  /** YYYY-MM the monthly counter belongs to; an older month counts as zero. */
  last_month_reset?: string | null;
  /** 1 = own assigned/BYOK keys only; 0 = shared admin pool only. */
  use_own_keys: number;
}

export interface ProxyAuthResult {
  /** Unified key or admin → all provider keys. Regular user → scoped by use_own_keys. */
  scopeUserId: number | null;
  user: ProxyAuthUser | null;
  isAdmin: boolean;
}

function cleanToken(raw: unknown): string | undefined {
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (typeof v !== 'string') return undefined;
  // Tolerate copy/paste damage: surrounding whitespace, quotes, a doubled
  // "Bearer " prefix, or a trailing newline from an env file.
  let t = v.trim().replace(/^bearer\s+/i, '').trim().replace(/^["'`]+|["'`]+$/g, '').trim();
  if (!t || t.toLowerCase() === 'undefined' || t.toLowerCase() === 'null') return undefined;
  t = t.split(/\s+/)[0];
  return t || undefined;
}

/**
 * Every place a client might put the key, in priority order. SDKs differ:
 * OpenAI → `Authorization: Bearer`, Anthropic → `x-api-key`,
 * Google GenAI → `x-goog-api-key` / `?key=`, Azure-style → `api-key`.
 * Some tools send TWO of these (e.g. a stale OPENAI_API_KEY bearer plus the
 * real key in x-api-key), so callers must try all candidates, not just the first.
 */
export function extractApiTokenCandidates(req: Request): string[] {
  const out: string[] = [];
  const push = (raw: unknown) => {
    const t = cleanToken(raw);
    if (t && !out.includes(t)) out.push(t);
  };
  push(req.headers.authorization);
  push(req.headers['x-api-key']);
  push(req.headers['x-goog-api-key']);
  push(req.headers['api-key']);
  const q = (req.query ?? {}) as Record<string, unknown>;
  push(q.key);
  push(q.api_key);
  return out;
}

function extractApiToken(req: Request): string | undefined {
  return extractApiTokenCandidates(req)[0];
}

export function loadProxyAuthUser(userId: number): ProxyAuthUser | null {
  const row = getDb().prepare(`
    SELECT id, email, role, status, disabled,
           rpm_limit, rpd_limit, monthly_token_budget,
           tokens_used_today, tokens_used_month, last_month_reset, use_own_keys
    FROM users WHERE id = ?
  `).get(userId) as (Omit<ProxyAuthUser, 'userId'> & { id: number }) | undefined;
  if (!row) return null;
  return {
    userId: row.id,
    email: row.email,
    role: row.role,
    status: row.status,
    disabled: row.disabled,
    rpm_limit: row.rpm_limit,
    rpd_limit: row.rpd_limit,
    monthly_token_budget: row.monthly_token_budget,
    tokens_used_today: row.tokens_used_today,
    tokens_used_month: row.tokens_used_month,
    last_month_reset: row.last_month_reset,
    use_own_keys: row.use_own_keys ?? 0,
  };
}

/**
 * Authenticate a /v1 request via unified API key or personal token.
 * Returns null when the token is missing/invalid.
 * Throws { status, message, type } when the user exists but cannot use the API.
 */
export function authenticateProxyRequest(req: Request): ProxyAuthResult | null {
  const candidates = extractApiTokenCandidates(req);
  if (candidates.length === 0) return null;

  const unifiedKey = getUnifiedApiKey();
  if (unifiedKey && candidates.some(t => timingSafeStringEqual(t, unifiedKey))) {
    return { scopeUserId: null, user: null, isAdmin: true };
  }

  let session: ReturnType<typeof resolvePersonalToken> = null;
  for (const t of candidates) {
    session = resolvePersonalToken(t);
    if (session) break;
  }
  if (!session) return null;

  const user = loadProxyAuthUser(session.userId);
  if (!user) return null;

  if (user.disabled) {
    const err = new Error('Account disabled') as Error & { status: number; type: string };
    err.status = 403;
    err.type = 'account_disabled';
    throw err;
  }

  if (user.role !== 'admin' && user.status !== 'approved') {
    const err = new Error(
      user.status === 'pending'
        ? 'Account pending approval'
        : 'Account has been declined',
    ) as Error & { status: number; type: string };
    err.status = 403;
    err.type = user.status === 'pending' ? 'account_pending' : 'account_declined';
    throw err;
  }

  const isAdmin = user.role === 'admin';
  return {
    scopeUserId: isAdmin ? null : user.userId,
    user,
    isAdmin,
  };
}

/** -1 (or null) means unlimited. Admins are always unlimited. */
export function checkUserBudget(user: ProxyAuthUser | null): string | null {
  if (!user || user.role === 'admin') return null;

  const budget = user.monthly_token_budget;
  // The counter is only reset by a successful request, so a user who used up
  // last month's budget would otherwise stay blocked for good.
  const stale = user.last_month_reset != null && user.last_month_reset !== new Date().toISOString().slice(0, 7);
  const used = stale ? 0 : user.tokens_used_month;
  if (budget != null && budget >= 0 && used >= budget) {
    return 'Monthly token budget exceeded. Contact an administrator.';
  }
  return null;
}

/**
 * Enforce per-user RPM (requests in last 60s) and RPD (requests today UTC date).
 * Counts rows in `requests` attributed to this user. Admins / -1 = unlimited.
 */
export function checkUserRateLimits(user: ProxyAuthUser | null): string | null {
  if (!user || user.role === 'admin') return null;

  const db = getDb();
  const rpm = user.rpm_limit;
  if (rpm != null && rpm >= 0) {
    const row = db.prepare(`
      SELECT COUNT(*) AS c FROM requests
      WHERE user_id = ?
        AND created_at >= datetime('now', '-60 seconds')
    `).get(user.userId) as { c: number };
    if (row.c >= rpm) {
      return `User rate limit exceeded: ${rpm} requests per minute. Contact an administrator.`;
    }
  }

  const rpd = user.rpd_limit;
  if (rpd != null && rpd >= 0) {
    const row = db.prepare(`
      SELECT COUNT(*) AS c FROM requests
      WHERE user_id = ?
        AND date(created_at) = date('now')
    `).get(user.userId) as { c: number };
    if (row.c >= rpd) {
      return `User rate limit exceeded: ${rpd} requests per day. Contact an administrator.`;
    }
  }

  return null;
}

/** Monthly budget + RPM/RPD in one call. */
export function checkUserLimits(user: ProxyAuthUser | null): string | null {
  return checkUserBudget(user) ?? checkUserRateLimits(user);
}

export function incrementUserTokenUsage(userId: number, tokens: number): void {
  if (tokens <= 0) return;
  const db = getDb();
  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 7);

  const row = db.prepare('SELECT last_reset_date, last_month_reset FROM users WHERE id = ?')
    .get(userId) as { last_reset_date: string | null; last_month_reset: string | null } | undefined;
  if (!row) return;

  if (row.last_reset_date !== today) {
    db.prepare(`UPDATE users SET tokens_used_today = 0, last_reset_date = ? WHERE id = ?`).run(today, userId);
  }
  if (row.last_month_reset !== month) {
    db.prepare(`UPDATE users SET tokens_used_month = 0, last_month_reset = ? WHERE id = ?`).run(month, userId);
  }

  db.prepare(`
    UPDATE users SET
      tokens_used_today = tokens_used_today + ?,
      tokens_used_month = tokens_used_month + ?
    WHERE id = ?
  `).run(tokens, tokens, userId);
}

export { extractApiToken };
