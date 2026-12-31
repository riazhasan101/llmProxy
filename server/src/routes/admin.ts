import { Router } from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { validateSession, generatePersonalToken, blockIdentity, createUser, revokeOtherSessions } from '../services/auth.js';
import { emailService } from '../services/email.js';
import { requireAdmin } from '../middleware/requireAdmin.js';
import { userUpdateSchema } from '../lib/user-update.js';

export const adminRouter = Router();

// All admin routes require admin role (requireAuth already ran in app.ts).
adminRouter.use(requireAdmin);

function getCurrentUser(req: Request): { userId: number; email: string } | null {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '')
    ?? (req.headers['x-dashboard-token'] as string | undefined);
  if (!token) return null;
  return validateSession(token) ?? null;
}

function loadNonAdminUser(id: string | number) {
  return getDb().prepare(`
    SELECT id, email, name, mobile, role, status, disabled
    FROM users WHERE id = ? AND role != 'admin'
  `).get(id) as
    | { id: number; email: string; name: string | null; mobile: string | null; role: string; status: string; disabled: number }
    | undefined;
}

function paramId(value: string | string[] | undefined): string | null {
  if (typeof value === 'string' && value.length > 0) return value;
  if (Array.isArray(value) && typeof value[0] === 'string' && value[0].length > 0) return value[0];
  return null;
}

/** Delete user account + sessions + their provider keys. Email/mobile free for re-signup. */
function deleteUserAccount(userId: number): void {
  const db = getDb();
  const remove = db.transaction(() => {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM api_keys WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM users WHERE id = ? AND role != ?').run(userId, 'admin');
  });
  remove();
}

adminRouter.get('/users', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const db = getDb();
  const users = db.prepare(`
    SELECT id, email, name, mobile, role, status, rpm_limit, rpd_limit, monthly_token_budget,
           tokens_used_today, tokens_used_month, disabled, use_own_keys,
           last_reset_date, last_month_reset, created_at
    FROM users
    WHERE role != 'admin'
    ORDER BY
      CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
      created_at ASC
  `).all();

  res.json({ users });
});

const limitSchema = z.number().int().min(-1, 'Limits must be -1 (unlimited) or higher');

const createUserSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  email: z.string().trim().email('A valid email is required'),
  mobile: z.string().trim().max(30).optional()
    .refine(m => !m || m.length >= 6, 'Mobile number must be at least 6 characters'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
  rpm_limit: limitSchema.default(60),
  rpd_limit: limitSchema.default(1000),
  monthly_token_budget: limitSchema.default(1000000),
});

/** Create an account directly. It is approved at once, so the user can sign in. */
adminRouter.post('/users', (req: Request, res: Response) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { message: parsed.error.errors.map(e => e.message).join(', ') } });
    return;
  }
  const { name, email, mobile, password, rpm_limit, rpd_limit, monthly_token_budget } = parsed.data;

  try {
    const db = getDb();
    const user = db.transaction(() => {
      const { userId } = createUser(email, password, 'approved', { name, mobile });
      db.prepare('UPDATE users SET rpm_limit = ?, rpd_limit = ?, monthly_token_budget = ? WHERE id = ?')
        .run(rpm_limit, rpd_limit, monthly_token_budget, userId);
      return db.prepare(`
        SELECT id, email, name, mobile, role, status, rpm_limit, rpd_limit, monthly_token_budget, personal_token
        FROM users WHERE id = ?
      `).get(userId) as { personal_token: string } & Record<string, unknown>;
    })();
    const { personal_token, ...publicUser } = user;
    res.status(201).json({ user: publicUser, personal_token });
  } catch (err: any) {
    if (err.code === 'email_taken') {
      res.status(409).json({ error: { message: err.message, type: 'email_taken' } });
    } else if (err.code === 'identity_blocked') {
      res.status(403).json({
        error: {
          message: 'This email or mobile number is permanently blocked. Unblock it first, then create the user.',
          type: 'identity_blocked',
        },
      });
    } else {
      console.error('[admin] create user failed:', err);
      res.status(500).json({ error: { message: 'Could not create the user' } });
    }
  }
});

adminRouter.get('/blocked', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const rows = getDb().prepare(`
    SELECT id, email, mobile, reason, created_at
    FROM blocked_identities
    ORDER BY created_at DESC
  `).all();

  res.json({ blocked: rows });
});

adminRouter.delete('/blocked/:id', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const id = parseInt(req.params.id as string, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: { message: 'Invalid block ID' } });
    return;
  }

  const result = getDb().prepare('DELETE FROM blocked_identities WHERE id = ?').run(id);
  if (result.changes === 0) {
    res.status(404).json({ error: { message: 'Blocked identity not found' } });
    return;
  }

  res.json({ success: true, message: 'Identity unblocked — they can sign up again.' });
});

adminRouter.delete('/users/:id', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const id = paramId(req.params.id);
  if (!id) {
    res.status(400).json({ error: { message: 'Invalid user ID' } });
    return;
  }

  const user = loadNonAdminUser(id);
  if (!user) {
    res.status(404).json({ error: { message: 'User not found' } });
    return;
  }

  deleteUserAccount(user.id);

  res.json({
    success: true,
    message: `User ${user.email} deleted. They can sign up again with the same email.`,
    email: user.email,
  });
});

adminRouter.post('/users/:id/block', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const id = paramId(req.params.id);
  if (!id) {
    res.status(400).json({ error: { message: 'Invalid user ID' } });
    return;
  }

  const user = loadNonAdminUser(id);
  if (!user) {
    res.status(404).json({ error: { message: 'User not found' } });
    return;
  }

  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : null;

  const blockId = blockIdentity({
    email: user.email,
    mobile: user.mobile,
    reason: reason || 'Permanently blocked by administrator',
    blockedBy: admin.userId,
  });

  deleteUserAccount(user.id);

  res.json({
    success: true,
    blockId,
    message: `Permanently blocked ${user.email}${user.mobile ? ` / ${user.mobile}` : ''}. They cannot sign up with this email or mobile again.`,
    email: user.email,
    mobile: user.mobile,
  });
});

adminRouter.patch('/users/:id', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const db = getDb();
  const { id } = req.params;
  const parsed = userUpdateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({ error: { message: parsed.error.errors.map(e => `${e.path.join('.')}: ${e.message}`).join(', ') } });
  }
  const changes = parsed.data;
  // Keys come from the schema, so they are safe to use as column names.
  const fields = Object.keys(changes) as (keyof typeof changes)[];
  if (fields.length === 0) return res.status(400).json({ error: { message: 'No valid fields to update' } });

  // An admin can't remove their own access, so one working admin always remains.
  if (Number(id) === admin.userId
    && ((changes.role && changes.role !== 'admin') || changes.disabled === 1 || (changes.status && changes.status !== 'approved'))) {
    return res.status(400).json({ error: { message: 'You cannot demote or disable your own account' } });
  }

  const result = db.prepare(`UPDATE users SET ${fields.map(f => `${f} = ?`).join(', ')} WHERE id = ?`)
    .run(...fields.map(f => changes[f]), id);
  if (result.changes === 0) return res.status(404).json({ error: { message: 'User not found' } });
  if (changes.disabled === 1 || (changes.status && changes.status !== 'approved')) revokeOtherSessions(Number(id));

  const updated = db.prepare(`
    SELECT id, email, name, mobile, role, rpm_limit, rpd_limit, monthly_token_budget,
           tokens_used_today, tokens_used_month, disabled, status, use_own_keys
    FROM users WHERE id = ?
  `).get(id);

  res.json({ user: updated });
});

adminRouter.post('/users/:id/approve', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const db = getDb();
  const { id } = req.params;

  const existing = db.prepare('SELECT id, email, status FROM users WHERE id = ?').get(id) as
    | { id: number; email: string; status: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: { message: 'User not found' } });
    return;
  }

  db.prepare(`UPDATE users SET status = 'approved', disabled = 0 WHERE id = ?`).run(id);

  const personalToken = generatePersonalToken(Number(id));

  const updated = db.prepare(`
    SELECT id, email, name, mobile, role, status, personal_token
    FROM users WHERE id = ?
  `).get(id) as { id: number; email: string; name: string | null; role: string; status: string; personal_token: string };

  if (updated?.email && personalToken) {
    emailService.sendApiKeyEmail(updated.email, personalToken, updated.name || updated.email.split('@')[0])
      .then(sent => {
        if (sent) console.log(`[Admin] API key email sent to ${updated.email}`);
        else console.log(`[Admin] API key for ${updated.email} was not emailed; it is shown in the dashboard`);
      })
      .catch(err => console.error(`[Admin] Failed to send email to ${updated.email}:`, err));
  }

  res.json({
    user: updated,
    message: 'User approved successfully. Personal token (API key) generated.',
    personal_token: personalToken,
  });
});

adminRouter.post('/users/:id/regenerate-token', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const db = getDb();
  const { id } = req.params;

  const user = db.prepare('SELECT id, email, name, status FROM users WHERE id = ?').get(id) as
    | { id: number; email: string; name: string | null; status: string }
    | undefined;
  if (!user) {
    res.status(404).json({ error: { message: 'User not found' } });
    return;
  }
  if (user.status !== 'approved') {
    res.status(400).json({ error: { message: 'User must be approved before generating a token' } });
    return;
  }

  const personalToken = generatePersonalToken(Number(id));

  if (user.email && personalToken) {
    emailService.sendKeyRegeneratedEmail(user.email, personalToken, user.name || user.email.split('@')[0])
      .then(sent => {
        if (sent) console.log(`[Admin] New API key email sent to ${user.email}`);
      })
      .catch(err => console.error(`[Admin] Failed to send new key email to ${user.email}:`, err));
  }

  res.json({
    message: 'Personal token (API key) regenerated successfully.',
    personal_token: personalToken,
    userId: user.id,
    email: user.email,
  });
});

adminRouter.post('/users/:id/decline', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const db = getDb();
  const { id } = req.params;

  if (Number(id) === admin.userId) {
    res.status(400).json({ error: { message: 'You cannot decline your own account' } });
    return;
  }
  db.prepare(`UPDATE users SET status = 'declined' WHERE id = ?`).run(id);
  revokeOtherSessions(Number(id));

  const updated = db.prepare(`
    SELECT id, email, name, mobile, role, status
    FROM users WHERE id = ?
  `).get(id);

  res.json({
    user: updated,
    message: 'User declined successfully.',
  });
});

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
    },
  });
});
