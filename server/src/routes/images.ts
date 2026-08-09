import { Router } from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { getDb, setSetting } from '../db/index.js';
import { ImagesError, getDefaultImageModel, listImageModels, runImageGeneration } from '../services/images.js';
import { checkUserLimits, loadProxyAuthUser } from '../lib/proxy-auth.js';
import { userKeysClause, userKeysParams } from '../lib/key-access.js';

export const imagesRouter = Router();
export const dashboardImageGenerationRouter = Router();

type DashboardRequest = Request & { user?: { userId: number; email: string } };

const generationSchema = z.object({
  prompt: z.string().trim().min(1).max(10_000),
  model: z.string().trim().min(1).optional(),
  size: z.enum(['512x512', '1024x1024']).default('1024x1024'),
  seed: z.number().int().min(0).max(2_147_483_647).optional(),
});

function dashboardImageAccess(req: DashboardRequest) {
  const session = req.user;
  const user = session ? loadProxyAuthUser(session.userId) : null;
  if (!user) throw Object.assign(new Error('Authentication required'), { status: 401, type: 'authentication_error' });
  if (user.disabled) throw Object.assign(new Error('Account disabled'), { status: 403, type: 'account_disabled' });
  if (user.role !== 'admin' && user.status !== 'approved') {
    throw Object.assign(new Error('Account pending approval'), { status: 403, type: 'account_pending' });
  }
  return {
    user,
    access: {
      billingUserId: user.userId,
      scopeUserId: user.role === 'admin' ? null : user.userId,
      useOwnKeys: user.use_own_keys === 1,
    },
  };
}

function hasProviderKey(platform: string, scopeUserId: number | null, useOwnKeys: boolean): boolean {
  const scoped = scopeUserId != null;
  const clause = scoped ? ` AND ${userKeysClause(useOwnKeys)}` : '';
  const params = scoped
    ? [platform, ...userKeysParams(useOwnKeys, scopeUserId)]
    : [platform];
  return Boolean(getDb().prepare(`
    SELECT 1 FROM api_keys
    WHERE platform = ? AND enabled = 1 AND paused = 0
      AND status IN ('healthy', 'unknown')${clause}
    LIMIT 1
  `).get(...params));
}

dashboardImageGenerationRouter.get('/models', (req: DashboardRequest, res: Response) => {
  try {
    const { access } = dashboardImageAccess(req);
    res.json({
      defaultModel: getDefaultImageModel(),
      models: listImageModels()
        .filter(row => row.enabled === 1)
        .map(row => ({
          id: row.model_id,
          displayName: row.display_name,
          platform: row.platform,
          available: hasProviderKey(row.platform, access.scopeUserId, access.useOwnKeys),
        })),
    });
  } catch (err: any) {
    res.status(err.status ?? 500).json({ error: { message: err.message, type: err.type ?? 'server_error' } });
  }
});

dashboardImageGenerationRouter.post('/', async (req: DashboardRequest, res: Response) => {
  let auth;
  try {
    auth = dashboardImageAccess(req);
  } catch (err: any) {
    res.status(err.status ?? 500).json({ error: { message: err.message, type: err.type ?? 'server_error' } });
    return;
  }

  const limitError = checkUserLimits(auth.user);
  if (limitError) {
    res.status(429).json({ error: { message: limitError, type: 'rate_limit_error' } });
    return;
  }

  const parsed = generationSchema.safeParse(req.body);
  if (!parsed.success) {
    const detail = parsed.error.errors.map(issue => `${issue.path.join('.') || 'body'}: ${issue.message}`).join(', ');
    res.status(400).json({ error: { message: `Invalid image request: ${detail}`, type: 'invalid_request_error' } });
    return;
  }

  const [width, height] = parsed.data.size.split('x').map(Number);
  try {
    const result = await runImageGeneration(
      parsed.data.model,
      parsed.data.prompt,
      { width, height, seed: parsed.data.seed },
      auth.access,
    );
    res.setHeader('X-Routed-Via', `${result.platform}/${result.modelId}`);
    res.json({
      created: result.created,
      image: { base64: result.base64, mimeType: result.mimeType },
      provider: result.platform,
      model: result.modelId,
    });
  } catch (err: unknown) {
    const error = err instanceof ImagesError ? err : new ImagesError('unknown image generation error', 502);
    const type = error.status === 400
      ? 'invalid_request_error'
      : error.status === 429
        ? 'rate_limit_error'
        : 'server_error';
    res.status(error.status).json({ error: { message: `image generation error: ${error.message}`, type } });
  }
});

imagesRouter.get('/', (_req: Request, res: Response) => {
  const keyCounts = new Map(
    (getDb().prepare(
      "SELECT platform, COUNT(*) AS n FROM api_keys WHERE enabled = 1 AND status IN ('healthy', 'unknown') GROUP BY platform",
    ).all() as { platform: string; n: number }[]).map(row => [row.platform, row.n]),
  );

  res.json({
    defaultModel: getDefaultImageModel(),
    models: listImageModels().map(row => ({
      id: row.id,
      platform: row.platform,
      modelId: row.model_id,
      displayName: row.display_name,
      priority: row.priority,
      enabled: row.enabled === 1,
      quotaLabel: row.quota_label,
      keyCount: row.platform === 'pollinations' ? Math.max(1, keyCounts.get(row.platform) ?? 0) : keyCounts.get(row.platform) ?? 0,
      keyless: false,
    })),
  });
});

const updateSchema = z.object({
  defaultModel: z.string().optional(),
  models: z.array(z.object({
    id: z.number(),
    priority: z.number(),
    enabled: z.boolean(),
  })).optional(),
});

imagesRouter.put('/', (req: Request, res: Response) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { message: 'Invalid request body' } });
    return;
  }

  const db = getDb();
  if (parsed.data.defaultModel) {
    const exists = db.prepare('SELECT 1 FROM image_models WHERE model_id = ?').get(parsed.data.defaultModel);
    if (!exists) {
      res.status(400).json({ error: { message: `Unknown image model '${parsed.data.defaultModel}'` } });
      return;
    }
    setSetting('images_default_model', parsed.data.defaultModel);
  }

  if (parsed.data.models) {
    const update = db.prepare('UPDATE image_models SET priority = ?, enabled = ? WHERE id = ?');
    const apply = db.transaction((rows: { id: number; priority: number; enabled: boolean }[]) => {
      for (const row of rows) update.run(row.priority, row.enabled ? 1 : 0, row.id);
    });
    apply(parsed.data.models);
  }

  res.json({ success: true });
});
