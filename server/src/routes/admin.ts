import { Router } from 'express';
import type { Request, Response } from 'express';
import { getDb } from '../db/index.js';
import { validateSession } from '../services/auth.js';

export const adminRouter = Router();

function getCurrentUser(req: Request): { userId: number; email: string } | null {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '')
    ?? (req.headers['x-dashboard-token'] as string | undefined);
  if (!token) return null;
  return validateSession(token) ?? null;
}

// GET /api/admin/users - list all users (admin only)
adminRouter.get('/users', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const db = getDb();
  const users = db.prepare(`
    SELECT id, email, role, rpm_limit, rpd_limit, monthly_token_budget,
           tokens_used_today, tokens_used_month, disabled,
           last_reset_date, last_month_reset, created_at
    FROM users
    ORDER BY created_at ASC
  `).all();

  res.json({ users });
});

// PATCH /api/admin/users/:id - update user limits/role/disabled (admin only)
adminRouter.patch('/users/:id', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const db = getDb();
  const { id } = req.params;
  const updates: string[] = [];
  const values: any[] = [];

  const allowedFields = ['role', 'rpm_limit', 'rpd_limit', 'monthly_token_budget', 'disabled'];
  for (const [key, value] of Object.entries(req.body)) {
    if (allowedFields.includes(key)) {
      updates.push(`${key} = ?`);
      values.push(value);
    }
  }

  if (updates.length === 0) return res.status(400).json({ error: { message: 'No valid fields to update' } });

  values.push(id);
  db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...values);

  const updated = db.prepare(`
    SELECT id, email, role, rpm_limit, rpd_limit, monthly_token_budget,
           tokens_used_today, tokens_used_month, disabled
    FROM users WHERE id = ?
  `).get(id);

  res.json({ user: updated });
});

// GET /api/admin/usage - aggregate usage across all users
adminRouter.get('/usage', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const db = getDb();
  const totalRequests = db.prepare(`
    SELECT COUNT(*) as count, SUM(input_tokens + output_tokens) as totalTokens
    FROM requests
    WHERE date(created_at) = date('now')
  `).get() as { count: number; totalTokens: number | null };

  const byModel = db.prepare(`
    SELECT platform, model_id, COUNT(*) as count, SUM(input_tokens + output_tokens) as tokens
    FROM requests
    WHERE date(created_at) = date('now')
    GROUP BY platform, model_id
    ORDER BY tokens DESC
  `).all();

  res.json({
    today: {
      requests: totalRequests.count,
      tokens: totalRequests.totalTokens ?? 0,
      byModel: byModel,
    }
  });
});