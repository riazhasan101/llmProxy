import { Router } from 'express';
import type { Request, Response } from 'express';
import { getUnifiedApiKey, regenerateUnifiedKey } from '../db/index.js';
import { getFreeCatalogStatus, syncFreeCatalog } from '../services/free-catalog.js';
import { discoverFreeModels, getDiscoveryStatus } from '../services/model-discovery.js';

export const settingsRouter = Router();

// Get the unified API key
settingsRouter.get('/api-key', (_req: Request, res: Response) => {
  res.json({ apiKey: getUnifiedApiKey() });
});

// Regenerate the unified API key
settingsRouter.post('/api-key/regenerate', (_req: Request, res: Response) => {
  const newKey = regenerateUnifiedKey();
  res.json({ apiKey: newKey });
});


// FreeLLMAPI public catalog (~500 free models across ~60 providers).
settingsRouter.get('/free-catalog', (_req: Request, res: Response) => {
  res.json(getFreeCatalogStatus());
});

settingsRouter.post('/free-catalog/sync', async (_req: Request, res: Response) => {
  try {
    const result = await syncFreeCatalog();
    res.json({ ok: true, result, status: getFreeCatalogStatus() });
  } catch (err: any) {
    res.status(502).json({ error: { message: `catalog sync failed: ${err?.message ?? err}`, type: 'catalog_sync_error' } });
  }
});

// Free-model auto-discovery (lists each keyed provider's live /models).
settingsRouter.get('/model-discovery', (_req: Request, res: Response) => {
  res.json(getDiscoveryStatus());
});

settingsRouter.post('/model-discovery/run', async (_req: Request, res: Response) => {
  const results = await discoverFreeModels();
  res.json({ ok: true, results, status: getDiscoveryStatus() });
});
