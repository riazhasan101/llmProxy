import { Router } from 'express';
import type { Platform } from '@rizoticllm/shared/types.js';
import { CATALOG_GATEWAYS, GATEWAY_PLATFORMS } from '../providers/gateways.js';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { validateSession } from '../services/auth.js';
import { resolveProvider } from '../providers/index.js';
import { encrypt, decrypt, maskKey } from '../lib/crypto.js';
import { userKeysClause, userKeysParams } from '../lib/key-access.js';

export const userRouter = Router();

function getCurrentUser(req: Request): { userId: number; email: string } | null {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '')
    ?? (req.headers['x-dashboard-token'] as string | undefined);
  if (!token) return null;
  return validateSession(token) ?? null;
}

// Free gateways from the FreeLLMAPI catalog, for the dashboard provider pickers.
userRouter.get('/gateways', (_req: Request, res: Response) => {
  res.json(Object.entries(CATALOG_GATEWAYS).map(([value, g]) => ({
    value,
    label: g.keyless ? `${g.name} (no key needed)` : `${g.name} (free key)`,
    url: g.url,
    keyless: g.keyless === true,
  })));
});

userRouter.get('/me', (req: Request, res: Response) => {
  const user = getCurrentUser(req);
  if (!user) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const db = getDb();
  const userData = db.prepare(`
    SELECT id, email, name, mobile, role, status, rpm_limit, rpd_limit, monthly_token_budget,
           tokens_used_today, tokens_used_month, disabled, use_own_keys,
           last_reset_date, last_month_reset, created_at
    FROM users WHERE id = ?
  `).get(user.userId) as Record<string, unknown> | undefined;

  // Admin is always unlimited — normalize in the API so UI never shows caps.
  if (userData && userData.role === 'admin') {
    userData.rpm_limit = -1;
    userData.rpd_limit = -1;
    userData.monthly_token_budget = -1;
    userData.status = 'approved';
    userData.disabled = 0;
  }

  const todayUsage = db.prepare(`
    SELECT COUNT(*) as requests, COALESCE(SUM(input_tokens + output_tokens), 0) as tokens
    FROM requests
    WHERE (user_id = ? OR (user_id IS NULL AND key_id IN (SELECT id FROM api_keys WHERE user_id = ?)))
      AND date(created_at) = date('now')
  `).get(user.userId, user.userId) as { requests: number; tokens: number };

  const monthUsage = db.prepare(`
    SELECT COALESCE(SUM(input_tokens + output_tokens), 0) as tokens
    FROM requests
    WHERE (user_id = ? OR (user_id IS NULL AND key_id IN (SELECT id FROM api_keys WHERE user_id = ?)))
      AND strftime('%Y-%m', created_at) = strftime('%Y-%m', 'now')
  `).get(user.userId, user.userId) as { tokens: number };

  res.json({
    user: userData,
    usage: {
      today: { requests: todayUsage.requests, tokens: todayUsage.tokens },
      month: { tokens: monthUsage.tokens },
    },
  });
});

/** Return the user's personal API token (not the shared unified key). */
userRouter.get('/api-key', (req: Request, res: Response) => {
  const user = getCurrentUser(req);
  if (!user) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const db = getDb();
  const reveal = req.query.reveal === 'true';
  const row = db.prepare(`
    SELECT personal_token, status, role, disabled FROM users WHERE id = ?
  `).get(user.userId) as {
    personal_token: string | null;
    status: string;
    role: string;
    disabled: number;
  } | undefined;

  if (!row) {
    res.status(404).json({ error: { message: 'User not found' } });
    return;
  }

  if (row.role !== 'admin' && row.status !== 'approved') {
    res.status(403).json({ error: { message: 'Account not approved yet', type: 'account_pending' } });
    return;
  }

  if (row.disabled) {
    res.status(403).json({ error: { message: 'Account disabled', type: 'account_disabled' } });
    return;
  }

  const apiKey = row.personal_token ?? '';
  if (!apiKey) {
    res.json({ apiKey: '', hasKey: false, baseUrl: proxyBaseUrl(req) });
    return;
  }

  if (reveal) {
    res.json({ apiKey, hasKey: true, baseUrl: proxyBaseUrl(req) });
  } else {
    const masked = apiKey.slice(0, 13) + '•'.repeat(32);
    res.json({ apiKey: masked, hasKey: true, baseUrl: proxyBaseUrl(req) });
  }
});

function proxyBaseUrl(req: Request): string {
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3005';
  return `${proto}://${host}/v1`;
}

userRouter.get('/analytics', (req: Request, res: Response) => {
  const user = getCurrentUser(req);
  if (!user) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const db = getDb();

  const todayUsage = db.prepare(`
    SELECT COUNT(*) as requests, COALESCE(SUM(input_tokens + output_tokens), 0) as tokens
    FROM requests
    WHERE (user_id = ? OR (user_id IS NULL AND key_id IN (SELECT id FROM api_keys WHERE user_id = ?)))
      AND date(created_at) = date('now')
  `).get(user.userId, user.userId) as { requests: number; tokens: number };

  const todayByModel = db.prepare(`
    SELECT r.platform, r.model_id, COUNT(*) as count,
           COALESCE(SUM(r.input_tokens + r.output_tokens), 0) as tokens
    FROM requests r
    WHERE (r.user_id = ? OR (r.user_id IS NULL AND r.key_id IN (SELECT id FROM api_keys WHERE user_id = ?)))
      AND date(r.created_at) = date('now')
    GROUP BY r.platform, r.model_id
    ORDER BY tokens DESC
  `).all(user.userId, user.userId) as { platform: string; model_id: string; count: number; tokens: number }[];

  const monthUsage = db.prepare(`
    SELECT COALESCE(SUM(input_tokens + output_tokens), 0) as tokens
    FROM requests
    WHERE (user_id = ? OR (user_id IS NULL AND key_id IN (SELECT id FROM api_keys WHERE user_id = ?)))
      AND strftime('%Y-%m', created_at) = strftime('%Y-%m', 'now')
  `).get(user.userId, user.userId) as { tokens: number };

  res.json({
    today: {
      requests: todayUsage.requests,
      tokens: todayUsage.tokens,
      byModel: todayByModel,
    },
    month: {
      tokens: monthUsage.tokens,
    },
  });
});

userRouter.get('/models', (req: Request, res: Response) => {
  const user = getCurrentUser(req);
  if (!user) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const db = getDb();

  const me = db.prepare('SELECT role, use_own_keys FROM users WHERE id = ?').get(user.userId) as
    | { role: string; use_own_keys: number }
    | undefined;
  const isAdmin = me?.role === 'admin';
  const useOwn = (me?.use_own_keys ?? 0) === 1;
  const keyClause = userKeysClause(useOwn);
  const keyParams = userKeysParams(useOwn, user.userId);

  const models = isAdmin
    ? db.prepare(`
        SELECT DISTINCT platform, model_id, display_name, size_label
        FROM models
        WHERE enabled = 1
        ORDER BY display_name
      `).all()
    : db.prepare(`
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
      `).all(...keyParams, ...keyParams);

  res.json({ models });
});

// ── BYOK: user-owned provider keys (optional extras beyond the shared pool) ──

const BYOK_PLATFORMS = [
  'google', 'groq', 'cerebras', 'sambanova', 'nvidia', 'mistral',
  'openrouter', 'github', 'cohere', 'cloudflare', 'zhipu', 'ollama',
  'kilo', 'pollinations', 'llm7', 'huggingface', 'opencode',
  ...GATEWAY_PLATFORMS,
] as [string, ...string[]];

function assertApprovedUser(userId: number): { ok: true } | { ok: false; status: number; message: string; type: string } {
  const row = getDb().prepare('SELECT role, status, disabled FROM users WHERE id = ?').get(userId) as
    | { role: string; status: string; disabled: number }
    | undefined;
  if (!row) return { ok: false, status: 404, message: 'User not found', type: 'not_found' };
  if (row.disabled) return { ok: false, status: 403, message: 'Account disabled', type: 'account_disabled' };
  if (row.role !== 'admin' && row.status !== 'approved') {
    return { ok: false, status: 403, message: 'Account not approved yet', type: 'account_pending' };
  }
  return { ok: true };
}

userRouter.get('/provider-keys', (req: Request, res: Response) => {
  const user = getCurrentUser(req);
  if (!user) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const gate = assertApprovedUser(user.userId);
  if (!gate.ok) return res.status(gate.status).json({ error: { message: gate.message, type: gate.type } });

  const rows = getDb().prepare(`
    SELECT id, platform, label, encrypted_key, iv, auth_tag, status, enabled, paused, created_at, created_by
    FROM api_keys
    WHERE user_id = ? AND is_pool = 0
    ORDER BY created_at DESC
  `).all(user.userId) as any[];

  res.json({
    keys: rows.map(row => {
      let masked = '****';
      try {
        masked = maskKey(decrypt(row.encrypted_key, row.iv, row.auth_tag));
      } catch { /* keep **** */ }
      return {
        id: row.id,
        platform: row.platform,
        label: row.label,
        maskedKey: masked,
        status: row.status,
        enabled: row.enabled === 1,
        paused: row.paused === 1,
        source: row.created_by === user.userId ? 'byok' : 'assigned',
        createdAt: row.created_at,
      };
    }),
  });
});

userRouter.get('/pool-status', (req: Request, res: Response) => {
  const user = getCurrentUser(req);
  if (!user) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const db = getDb();
  const me = db.prepare('SELECT use_own_keys FROM users WHERE id = ?').get(user.userId) as
    | { use_own_keys: number }
    | undefined;
  const platforms = db.prepare(`
    SELECT DISTINCT platform FROM api_keys
    WHERE is_pool = 1 AND enabled = 1 AND paused = 0
    ORDER BY platform
  `).all() as { platform: string }[];

  res.json({
    poolEnabled: platforms.length > 0,
    platforms: platforms.map(p => p.platform),
    useOwnKeys: (me?.use_own_keys ?? 0) === 1,
  });
});

userRouter.post('/provider-keys', (req: Request, res: Response) => {
  const user = getCurrentUser(req);
  if (!user) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const gate = assertApprovedUser(user.userId);
  if (!gate.ok) return res.status(gate.status).json({ error: { message: gate.message, type: gate.type } });

  const mode = getDb().prepare('SELECT use_own_keys FROM users WHERE id = ?').get(user.userId) as
    | { use_own_keys: number }
    | undefined;
  if ((mode?.use_own_keys ?? 0) !== 1) {
    return res.status(403).json({
      error: {
        message: 'Own provider keys are disabled for your account. You are using shared admin keys. Ask an administrator to enable Own keys.',
        type: 'own_keys_disabled',
      },
    });
  }
  const schema = z.object({
    platform: z.enum(BYOK_PLATFORMS),
    key: z.string().optional(),
    label: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { message: parsed.error.errors.map(e => e.message).join(', ') } });
    return;
  }

  const { platform, label } = parsed.data;
  const isKeyless = resolveProvider(platform as Platform)?.keyless === true;
  const rawKey = parsed.data.key?.trim() ?? '';
  if (!isKeyless && !rawKey) {
    res.status(400).json({ error: { message: 'key is required' } });
    return;
  }

  const keyToStore = isKeyless ? (rawKey || 'no-key') : rawKey;
  const { encrypted, iv, authTag } = encrypt(keyToStore);
  const result = getDb().prepare(`
    INSERT INTO api_keys (platform, label, encrypted_key, iv, auth_tag, status, enabled, user_id, created_by, is_pool)
    VALUES (?, ?, ?, ?, ?, 'unknown', 1, ?, ?, 0)
  `).run(platform, label ?? '', encrypted, iv, authTag, user.userId, user.userId);

  res.status(201).json({
    id: result.lastInsertRowid,
    platform,
    label: label ?? '',
    maskedKey: maskKey(keyToStore),
    status: 'unknown',
    enabled: true,
    paused: false,
    source: 'byok',
  });
});

userRouter.delete('/provider-keys/:id', (req: Request, res: Response) => {
  const user = getCurrentUser(req);
  if (!user) return res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });

  const id = parseInt(String(req.params.id), 10);
  if (isNaN(id)) {
    res.status(400).json({ error: { message: 'Invalid key ID' } });
    return;
  }

  // Users may only delete their own BYOK keys (created_by = self), not admin-assigned ones.
  const result = getDb().prepare(`
    DELETE FROM api_keys
    WHERE id = ? AND user_id = ? AND is_pool = 0 AND created_by = ?
  `).run(id, user.userId, user.userId);

  if (result.changes === 0) {
    res.status(404).json({
      error: { message: 'Key not found, or it was assigned by an admin (ask admin to remove it).' },
    });
    return;
  }

  res.json({ success: true });
});
