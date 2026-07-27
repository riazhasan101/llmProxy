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
}

export interface ProxyAuthResult {
  /** Unified key or admin → all provider keys. Regular user → only their keys. */
  scopeUserId: number | null;
  user: ProxyAuthUser | null;
  isAdmin: boolean;
}

function extractApiToken(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (auth?.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  const xKey = req.headers['x-api-key'];
  if (typeof xKey === 'string' && xKey.trim()) return xKey.trim();
  return undefined;
}

function loadUser(userId: number): ProxyAuthUser | null {
  const row = getDb().prepare(`
    SELECT id, email, role, status, disabled,
           rpm_limit, rpd_limit, monthly_token_budget,
           tokens_used_today, tokens_used_month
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
  };
}

/**
 * Authenticate a /v1 request via unified API key or personal token.
 * Returns null when the token is missing/invalid.
 * Throws { status, message, type } when the user exists but cannot use the API.
 */
export function authenticateProxyRequest(req: Request): ProxyAuthResult | null {
  const token = extractApiToken(req);
  if (!token) return null;

  const unifiedKey = getUnifiedApiKey();
  if (unifiedKey && timingSafeStringEqual(token, unifiedKey)) {
    return { scopeUserId: null, user: null, isAdmin: true };
  }

  const session = resolvePersonalToken(token);
  if (!session) return null;

  const user = loadUser(session.userId);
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
  if (budget != null && budget >= 0 && user.tokens_used_month >= budget) {
    return 'Monthly token budget exceeded. Contact an administrator.';
  }
  return null;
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
