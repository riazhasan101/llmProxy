import { Router } from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { getDb, setSetting } from '../db/index.js';
import { getDefaultImageModel, listImageModels } from '../services/images.js';

export const imagesRouter = Router();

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
      keyless: row.platform === 'pollinations',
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
