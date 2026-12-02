import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { getDb, getSetting, setSetting } from '../db/index.js';
import { getProvider } from '../providers/index.js';

// FreeLLMAPI public catalog sync.
//
// FreeLLMAPI (github.com/tashfeenahmed/freellmapi, MIT) publishes a signed,
// monthly-refreshed catalog of ~500 free chat models across ~60 providers —
// the "≈10B free tokens/month" figure. This pulls that catalog, verifies its
// Ed25519 signature against FreeLLMAPI's pinned public key, and ADDS models for
// every platform RizoticLLM has a provider for.
//
// Safety rules (user data is never touched):
//   • api_keys is never read or written — existing keys stay exactly as they are.
//   • Rows that already exist (seeded by RizoticLLM or added by the admin) are
//     never modified. Only rows this sync inserted (tracked in
//     free_catalog_models) are updated on later syncs.
//   • A catalog model the admin disabled is never re-enabled.
//   • Models that vanish from the catalog are disabled, not deleted, so
//     request history and fallback order survive.
//   • New models join the END of the fallback chain, below the curated ones.

const DEFAULT_BASE_URL = 'https://api.freellmapi.co';
const PINNED_PUBKEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAq9yv4+3EeyMHKsfVYBhkcz1lYgIXSUeHNnN6tNgYX3k=
-----END PUBLIC KEY-----
`;
const SYNC_INTERVAL_MS = 12 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 30_000;

export const SETTING_VERSION = 'free_catalog_version';
export const SETTING_SYNCED_AT = 'free_catalog_synced_at';
export const SETTING_LAST_RESULT = 'free_catalog_last_result';

export interface FreeCatalogModel {
  platform: string;
  modelId: string;
  displayName?: string;
  intelligenceRank?: number;
  speedRank?: number;
  sizeLabel?: string;
  limits?: { rpm?: number | null; rpd?: number | null; tpm?: number | null; tpd?: number | null };
  monthlyTokenBudget?: string;
  contextWindow?: number | null;
  enabled?: boolean;
  supportsVision?: boolean;
  supportsTools?: boolean;
  modality?: string;
}

export interface FreeCatalog {
  version: string;
  tier?: string;
  models: FreeCatalogModel[];
}

export interface ApplyResult {
  version: string;
  inserted: number;
  updated: number;
  disabled: number;
  skippedExisting: number;
  skippedUnknownPlatform: number;
}

export function freeCatalogSyncEnabled(): boolean {
  const v = process.env.FREE_CATALOG_SYNC?.trim().toLowerCase();
  return !(v === '0' || v === 'false' || v === 'off');
}

function baseUrl(): string {
  return (process.env.CATALOG_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, '');
}

function publicKey(): crypto.KeyObject {
  const pem = process.env.CATALOG_PUBKEY ? process.env.CATALOG_PUBKEY.replace(/\\n/g, '\n') : PINNED_PUBKEY;
  return crypto.createPublicKey({ key: pem, format: 'pem' });
}

/** Verify + parse a raw catalog body. Throws on any signature or shape problem. */
export function verifyFreeCatalog(bytes: Buffer, signatureB64: string | null): FreeCatalog {
  if (!signatureB64) throw new Error('catalog response has no x-catalog-signature header');
  const ok = crypto.verify(null, bytes, publicKey(), Buffer.from(signatureB64, 'base64'));
  if (!ok) throw new Error('catalog signature verification failed — discarding');
  const parsed = JSON.parse(bytes.toString('utf8')) as Partial<FreeCatalog>;
  if (!parsed || typeof parsed.version !== 'string' || !Array.isArray(parsed.models)) {
    throw new Error('catalog has an unexpected shape');
  }
  return parsed as FreeCatalog;
}

function ensureTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS free_catalog_models (
      model_db_id INTEGER PRIMARY KEY REFERENCES models(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      model_id TEXT NOT NULL,
      added_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
}

const int = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null;

const SIZE_LABELS = new Set(['Frontier', 'Large', 'Medium', 'Small']);

/** Apply a verified catalog. Pure DB work — safe to call from tests. */
export function applyFreeCatalog(db: Database.Database, catalog: FreeCatalog): ApplyResult {
  ensureTable(db);
  const result: ApplyResult = {
    version: catalog.version, inserted: 0, updated: 0, disabled: 0, skippedExisting: 0, skippedUnknownPlatform: 0,
  };

  const findModel = db.prepare('SELECT id FROM models WHERE platform = ? AND model_id = ?');
  const isOwned = db.prepare('SELECT 1 FROM free_catalog_models WHERE model_db_id = ?');
  const insertModel = db.prepare(`
    INSERT INTO models (platform, model_id, display_name, intelligence_rank, speed_rank, size_label,
                        rpm_limit, rpd_limit, tpm_limit, tpd_limit, monthly_token_budget, context_window,
                        enabled, supports_vision, supports_tools)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const own = db.prepare('INSERT OR IGNORE INTO free_catalog_models (model_db_id, platform, model_id) VALUES (?, ?, ?)');
  const updateOwned = db.prepare(`
    UPDATE models SET display_name = ?, intelligence_rank = ?, speed_rank = ?, size_label = ?,
      rpm_limit = ?, rpd_limit = ?, tpm_limit = ?, tpd_limit = ?, monthly_token_budget = ?,
      context_window = ?, supports_vision = ?, supports_tools = ?,
      enabled = CASE WHEN ? = 0 THEN 0 ELSE enabled END
    WHERE id = ?
  `);

  const seen = new Set<number>();

  const apply = db.transaction(() => {
    for (const m of catalog.models) {
      if (!m || typeof m.platform !== 'string' || typeof m.modelId !== 'string') continue;
      if (m.modality && m.modality !== 'text') continue;
      if (m.platform === 'custom' || !getProvider(m.platform as any)) {
        result.skippedUnknownPlatform++;
        continue;
      }

      const fields = [
        (m.displayName || m.modelId).slice(0, 200),
        int(m.intelligenceRank) ?? 500,
        int(m.speedRank) ?? 6,
        SIZE_LABELS.has(m.sizeLabel ?? '') ? m.sizeLabel! : 'Medium',
        int(m.limits?.rpm), int(m.limits?.rpd), int(m.limits?.tpm), int(m.limits?.tpd),
        (m.monthlyTokenBudget ?? '').slice(0, 60),
        int(m.contextWindow),
        m.supportsVision ? 1 : 0,
        m.supportsTools ? 1 : 0,
      ] as const;

      const existing = findModel.get(m.platform, m.modelId) as { id: number } | undefined;
      if (!existing) {
        const info = insertModel.run(m.platform, m.modelId, fields[0], fields[1], fields[2], fields[3],
          fields[4], fields[5], fields[6], fields[7], fields[8], fields[9],
          m.enabled === false ? 0 : 1, fields[10], fields[11]);
        const id = Number(info.lastInsertRowid);
        own.run(id, m.platform, m.modelId);
        seen.add(id);
        result.inserted++;
      } else if (isOwned.get(existing.id)) {
        updateOwned.run(...fields, m.enabled === false ? 0 : 1, existing.id);
        seen.add(existing.id);
        result.updated++;
      } else {
        result.skippedExisting++; // RizoticLLM-seeded or admin row: leave alone
      }
    }

    // Catalog-owned models that are gone upstream: disable, keep history.
    const owned = db.prepare('SELECT model_db_id FROM free_catalog_models').all() as { model_db_id: number }[];
    const disable = db.prepare('UPDATE models SET enabled = 0 WHERE id = ? AND enabled = 1');
    for (const { model_db_id } of owned) {
      if (!seen.has(model_db_id) && disable.run(model_db_id).changes > 0) result.disabled++;
    }

    // New models join the end of the fallback chain.
    const missing = db.prepare(`
      SELECT m.id FROM models m
      LEFT JOIN fallback_config f ON f.model_db_id = m.id
      WHERE f.id IS NULL
      ORDER BY m.intelligence_rank ASC, m.id ASC
    `).all() as { id: number }[];
    if (missing.length > 0) {
      const max = (db.prepare('SELECT COALESCE(MAX(priority), 0) AS mx FROM fallback_config').get() as { mx: number }).mx;
      const add = db.prepare('INSERT INTO fallback_config (model_db_id, priority, enabled) VALUES (?, ?, 1)');
      missing.forEach((row, i) => add.run(row.id, max + i + 1));
    }
  });
  apply();
  return result;
}

let inFlight: Promise<ApplyResult> | null = null;

/** Fetch, verify and apply the public catalog. Concurrent callers share one run. */
export function syncFreeCatalog(): Promise<ApplyResult> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(`${baseUrl()}/v1/latest`, {
        signal: ctrl.signal,
        headers: { 'User-Agent': 'RizoticLLM catalog-sync' },
      });
      if (!res.ok) throw new Error(`catalog fetch failed: HTTP ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      const catalog = verifyFreeCatalog(bytes, res.headers.get('x-catalog-signature'));
      const db = getDb();
      const result = applyFreeCatalog(db, catalog);
      setSetting(SETTING_VERSION, catalog.version);
      setSetting(SETTING_SYNCED_AT, new Date().toISOString());
      setSetting(SETTING_LAST_RESULT, JSON.stringify(result));
      console.log(`[free-catalog] v${catalog.version}: +${result.inserted} new, ${result.updated} updated, `
        + `${result.disabled} disabled, ${result.skippedUnknownPlatform} unsupported-platform rows skipped`);
      return result;
    } finally {
      clearTimeout(timer);
      inFlight = null;
    }
  })();
  return inFlight;
}

export function getFreeCatalogStatus() {
  const db = getDb();
  ensureTable(db);
  const counts = db.prepare(`
    SELECT COUNT(*) AS total, COALESCE(SUM(m.enabled), 0) AS enabled
    FROM free_catalog_models f JOIN models m ON m.id = f.model_db_id
  `).get() as { total: number; enabled: number };
  const last = getSetting(SETTING_LAST_RESULT);
  return {
    enabled: freeCatalogSyncEnabled(),
    source: baseUrl(),
    version: getSetting(SETTING_VERSION) ?? null,
    syncedAt: getSetting(SETTING_SYNCED_AT) ?? null,
    lastResult: last ? JSON.parse(last) : null,
    models: counts,
  };
}

let timer: NodeJS.Timeout | null = null;

/** Sync shortly after boot, then every 12h. No-op when FREE_CATALOG_SYNC=0. */
export function startFreeCatalogSync(): void {
  if (!freeCatalogSyncEnabled() || timer) return;
  const run = () => syncFreeCatalog().catch(err =>
    console.warn(`[free-catalog] sync skipped: ${err?.message ?? err}`));
  setTimeout(run, 15_000).unref();
  timer = setInterval(run, SYNC_INTERVAL_MS);
  timer.unref();
}
