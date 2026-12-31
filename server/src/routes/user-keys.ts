import { Router } from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { resolveProvider } from '../providers/index.js';
import { encrypt, decrypt, maskKey } from '../lib/crypto.js';
import { validateSession, revokeOtherSessions } from '../services/auth.js';
import { requireAdmin } from '../middleware/requireAdmin.js';
import { userUpdateSchema } from '../lib/user-update.js';
import { userKeysClause, userKeysParams } from '../lib/key-access.js';

export const userKeysRouter = Router();

const PLATFORMS = [
  'google', 'groq', 'cerebras', 'sambanova', 'nvidia', 'mistral',
  'openrouter', 'github', 'cohere', 'cloudflare', 'zhipu', 'ollama',
  'kilo', 'pollinations', 'llm7', 'huggingface', 'opencode', 'custom',
] as const;

userKeysRouter.use(requireAdmin);

function getCurrentUser(req: Request): { userId: number; email: string } | null {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '')
    ?? (req.headers['x-dashboard-token'] as string | undefined);
  if (!token) return null;
  return validateSession(token) ?? null;
}

userKeysRouter.get('/users', (req: Request, res: Response) => {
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

userKeysRouter.get('/', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const db = getDb();
  const rows = db.prepare(`
    SELECT ak.*, u.email as userEmail
    FROM api_keys ak
    LEFT JOIN users u ON ak.user_id = u.id
    ORDER BY ak.created_at DESC
  `).all() as any[];

  const keys = rows.map(row => {
    let maskedKey = '****';
    try {
      const realKey = decrypt(row.encrypted_key, row.iv, row.auth_tag);
      maskedKey = maskKey(realKey);
    } catch {
      maskedKey = '[decrypt failed]';
    }
    return {
      id: row.id,
      platform: row.platform,
      label: row.label,
      maskedKey,
      userId: row.user_id,
      userEmail: row.userEmail ?? '',
      status: row.status,
      enabled: row.enabled === 1,
      paused: row.paused === 1,
      createdAt: row.created_at,
    };
  });

  res.json(keys);
});

userKeysRouter.post('/', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const schema = z.object({
    // Coerce so string IDs from JSON still bind to the target user, not the admin.
    userId: z.coerce.number().int().positive(),
    platform: z.enum(PLATFORMS),
    key: z.string().optional(),
    label: z.string().optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { message: parsed.error.errors.map(e => e.message).join(', ') } });
    return;
  }

  const targetUserId = parsed.data.userId;
  const { platform, label } = parsed.data;
  const isKeyless = resolveProvider(platform)?.keyless === true;
  const rawKey = parsed.data.key?.trim() ?? '';

  if (!isKeyless && !rawKey) {
    res.status(400).json({ error: { message: 'key is required' } });
    return;
  }

  const keyToStore = isKeyless ? (rawKey || 'no-key') : rawKey;
  const db = getDb();

  const user = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(targetUserId) as
    | { id: number; email: string; role: string }
    | undefined;
  if (!user) {
    res.status(404).json({ error: { message: 'User not found' } });
    return;
  }
  if (user.role === 'admin') {
    res.status(400).json({
      error: {
        message: 'Assign provider keys to regular users via User Management. Admin keys go under Settings → API Keys.',
      },
    });
    return;
  }

  const { encrypted, iv, authTag } = encrypt(keyToStore);
  // user_id = the target user (not the admin). created_by = which admin added it.
  // Assigned keys are private (is_pool = 0) — extras beyond the shared pool.
  const result = db.prepare(`
    INSERT INTO api_keys (platform, label, encrypted_key, iv, auth_tag, status, enabled, user_id, created_by, is_pool)
    VALUES (?, ?, ?, ?, ?, 'unknown', 1, ?, ?, 0)
  `).run(platform, label ?? '', encrypted, iv, authTag, targetUserId, admin.userId);

  res.status(201).json({
    id: result.lastInsertRowid,
    platform,
    label: label ?? '',
    maskedKey: maskKey(keyToStore),
    userId: targetUserId,
    userEmail: user.email,
    status: 'unknown',
    enabled: true,
    paused: false,
  });
});

userKeysRouter.patch('/:id/pause', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const id = parseInt(req.params.id as string, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: { message: 'Invalid key ID' } });
    return;
  }

  const { paused } = req.body;
  if (typeof paused !== 'boolean') {
    res.status(400).json({ error: { message: 'paused must be a boolean' } });
    return;
  }

  const db = getDb();
  db.prepare('UPDATE api_keys SET paused = ? WHERE id = ?').run(paused ? 1 : 0, id);

  res.json({ success: true, paused });
});

userKeysRouter.delete('/:id', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const id = parseInt(req.params.id as string, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: { message: 'Invalid key ID' } });
    return;
  }

  const db = getDb();
  const result = db.prepare('DELETE FROM api_keys WHERE id = ?').run(id);

  if (result.changes === 0) {
    res.status(404).json({ error: { message: 'Key not found' } });
    return;
  }

  res.json({ success: true });
});

userKeysRouter.get('/user/:userId/models', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const userId = parseInt(req.params.userId as string, 10);
  if (isNaN(userId)) {
    res.status(400).json({ error: { message: 'Invalid user ID' } });
    return;
  }

  const db = getDb();
  const mode = db.prepare('SELECT use_own_keys FROM users WHERE id = ?').get(userId) as
    | { use_own_keys: number }
    | undefined;
  const useOwn = (mode?.use_own_keys ?? 0) === 1;
  const keyClause = userKeysClause(useOwn);
  const keyParams = userKeysParams(useOwn, userId);

  const models = db.prepare(`
    SELECT DISTINCT m.platform, m.model_id, m.display_name, m.size_label
    FROM models m
    WHERE m.enabled = 1
      AND (
        m.platform IN (
          SELECT DISTINCT platform FROM api_keys
          WHERE ${keyClause} AND enabled = 1 AND paused = 0
        )
        OR m.key_id IN (
          SELECT id FROM api_keys
          WHERE ${keyClause} AND enabled = 1 AND paused = 0
        )
      )
    ORDER BY m.display_name
  `).all(...keyParams, ...keyParams) as { platform: string; model_id: string; display_name: string; size_label: string }[];

  res.json({ models });
});

userKeysRouter.patch('/users/:id', (req: Request, res: Response) => {
  const admin = getCurrentUser(req);
  if (!admin) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const id = parseInt(req.params.id as string, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: { message: 'Invalid user ID' } });
    return;
  }

  const parsed = userUpdateSchema
    .pick({ disabled: true, rpm_limit: true, rpd_limit: true, monthly_token_budget: true, use_own_keys: true })
    .safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: { message: parsed.error.errors.map(e => `${e.path.join('.')}: ${e.message}`).join(', ') } });
    return;
  }
  const changes = parsed.data;
  const fields = Object.keys(changes) as (keyof typeof changes)[];
  if (fields.length === 0) {
    res.status(400).json({ error: { message: 'No valid fields to update' } });
    return;
  }
  if (id === admin.userId && changes.disabled === 1) {
    res.status(400).json({ error: { message: 'You cannot disable your own account' } });
    return;
  }

  const db = getDb();
  db.prepare(`UPDATE users SET ${fields.map(f => `${f} = ?`).join(', ')} WHERE id = ?`)
    .run(...fields.map(f => changes[f]), id);
  if (changes.disabled === 1) revokeOtherSessions(id);

  const updated = db.prepare(`
    SELECT id, email, name, mobile, role, disabled, rpm_limit, rpd_limit, monthly_token_budget, use_own_keys, status
    FROM users WHERE id = ?
  `).get(id);

  res.json({ user: updated });
});
