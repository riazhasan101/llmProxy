import { Router } from 'express';
import type { Request, Response } from 'express';
import { getDb } from '../db/index.js';
import { validateSession } from '../services/auth.js';

export const userRouter = Router();

function getCurrentUser(req: Request): { userId: number; email: string } | null {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '')
    ?? (req.headers['x-dashboard-token'] as string | undefined);
  if (!token) return null;
  return validateSession(token) ?? null;
}

// GET /api/user/me - get current user info including usage
userRouter.get('/me', (req: Request, res: Response) => {
  const user = getCurrentUser(req);
  if (!user) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const db = getDb();
  const userData = db.prepare(`
    SELECT id, email, role, rpm_limit, rpd_limit, monthly_token_budget,
           tokens_used_today, tokens_used_month, disabled,
           last_reset_date, last_month_reset, created_at
    FROM users WHERE id = ?
  `).get(user.userId);

  const todayUsage = db.prepare(`
    SELECT COUNT(*) as requests, COALESCE(SUM(input_tokens + output_tokens), 0) as tokens
    FROM requests
    WHERE key_id IN (SELECT id FROM api_keys WHERE user_id = ?)
      AND date(created_at) = date('now')
  `).get(user.userId) as { requests: number; tokens: number };

  const monthUsage = db.prepare(`
    SELECT COALESCE(SUM(input_tokens + output_tokens), 0) as tokens
    FROM requests
    WHERE key_id IN (SELECT id FROM api_keys WHERE user_id = ?)
      AND strftime('%Y-%m', created_at) = strftime('%Y-%m', 'now')
  `).get(user.userId) as { tokens: number };

  res.json({
    user: userData,
    usage: {
      today: { requests: todayUsage.requests, tokens: todayUsage.tokens },
      month: { tokens: monthUsage.tokens },
    }
  });
});

// GET /api/user/api-key - get user's own API key
userRouter.get('/api-key', (req: Request, res: Response) => {
  const user = getCurrentUser(req);
  if (!user) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const db = getDb();
  const keyRow = db.prepare(`
    SELECT s.value as apiKey FROM settings s WHERE s.key = 'unified_api_key'
  `).get() as { apiKey: string } | undefined;

  const masked = keyRow ? keyRow.apiKey.slice(0, 13) + '•'.repeat(32) : '';

  res.json({ apiKey: keyRow ? masked : '', hasKey: !!keyRow });
});