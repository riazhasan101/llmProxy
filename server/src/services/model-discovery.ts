import type Database from 'better-sqlite3';
import { getDb, setSetting, getSetting } from '../db/index.js';
import { getProvider } from '../providers/index.js';
import { OpenAICompatProvider } from '../providers/openai-compat.js';
import { decrypt } from '../lib/crypto.js';

// Free-model auto-discovery.
//
// The curated seeds and the FreeLLMAPI catalog only list models someone has
// hand-checked. Several providers, though, make their WHOLE catalog free on the
// free tier (Groq, Cerebras, Mistral "Experiment", SambaNova, NVIDIA NIM,
// GitHub Models), and aggregators tag free routes (OpenRouter/Kilo/Routeway
// ":free", or $0 pricing). For every platform the admin has an enabled key for,
// this lists the provider's live models and ADDS the free chat ones.
//
// Same safety rules as the catalog sync: api_keys are only read (to call
// /models), existing rows are never modified, admin disables stick, models
// that disappear upstream are disabled (not deleted), and discoveries go to
// the END of the fallback chain so curated models are always tried first.

type Rule = {
  /** Keep only models matching this test (after the global non-chat filter). */
  free: (m: RawModel) => boolean;
  /** Custom listing URL (GitHub publishes its catalog elsewhere). */
  listUrl?: string;
  max: number;
};

interface RawModel {
  id: string;
  [k: string]: unknown;
}

const ALL = () => true;
const FREE_SUFFIX = (m: RawModel) => m.id.endsWith(':free');
const ZERO_PRICED = (m: RawModel) => {
  const p = m.pricing as { prompt?: string; completion?: string } | undefined;
  return FREE_SUFFIX(m) || (p != null && Number(p.prompt) === 0 && Number(p.completion) === 0);
};

export const DISCOVERY_RULES: Record<string, Rule> = {
  groq: { free: ALL, max: 40 },
  cerebras: { free: ALL, max: 20 },
  mistral: { free: ALL, max: 40 },
  sambanova: { free: ALL, max: 30 },
  nvidia: { free: ALL, max: 80 },
  github: { free: ALL, listUrl: 'https://models.github.ai/catalog/models', max: 60 },
  openrouter: { free: ZERO_PRICED, max: 80 },
  kilo: { free: FREE_SUFFIX, max: 40 },
  routeway: { free: FREE_SUFFIX, max: 40 },
  bazaarlink: { free: FREE_SUFFIX, max: 40 },
};

// Embeddings, speech, image, safety/guard and rerankers are not chat models.
const NON_CHAT = /(embed|whisper|tts|speech|audio|transcri|guard|safety|moderation|rerank|retriev|reward|dall-?e|flux|stable-diffusion|sdxl|image-gen|imagen|ocr|parse|clip\b|bge-|e5-|nv-embed|playai|orpheus|deplot|kosmos|vila|neva|paligemma|-base$|nemoretriever|cosmos|riva|canary|parakeet|fuyu)/i;

function sizeLabel(id: string): string {
  const m = id.toLowerCase().match(/(\d+(?:\.\d+)?)b\b/g);
  if (!m) return 'Medium';
  const b = Math.max(...m.map(x => parseFloat(x)));
  if (b >= 200) return 'Frontier';
  if (b >= 60) return 'Large';
  if (b >= 15) return 'Medium';
  return 'Small';
}

function prettyName(id: string): string {
  const tail = id.split('/').pop() ?? id;
  return tail.replace(/:free$/, ' (free)').replace(/[-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).slice(0, 120);
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : null;
}

function capabilities(m: RawModel): { vision: number; tools: number; context: number | null } {
  const caps = m.capabilities as Record<string, unknown> | string[] | undefined;
  const params = m.supported_parameters as string[] | undefined;
  const arch = m.architecture as { input_modalities?: string[] } | undefined;
  const inputs = (m.supported_input_modalities as string[] | undefined) ?? arch?.input_modalities ?? [];
  const capList = Array.isArray(caps) ? caps : [];
  const capObj = !Array.isArray(caps) && caps ? caps : {};
  const tools = params?.includes('tools') || capObj.function_calling === true
    || capList.some(c => /tool|function/i.test(String(c)));
  const vision = inputs.includes('image') || capObj.vision === true;
  const limits = m.limits as { max_input_tokens?: number } | undefined;
  const context = num(m.context_length) ?? num(m.context_window) ?? num(m.max_context_length) ?? num(limits?.max_input_tokens);
  return { vision: vision ? 1 : 0, tools: tools ? 1 : 0, context };
}

/** Normalize a /models payload ({data:[…]}, bare array, or {models:[…]}). */
export function extractModels(payload: unknown): RawModel[] {
  const arr = Array.isArray(payload) ? payload
    : Array.isArray((payload as any)?.data) ? (payload as any).data
    : Array.isArray((payload as any)?.models) ? (payload as any).models : [];
  return arr.filter((m: any) => m && typeof m.id === 'string' && m.id.length > 0);
}

export function selectFreeChatModels(platform: string, payload: unknown): RawModel[] {
  const rule = DISCOVERY_RULES[platform];
  if (!rule) return [];
  return extractModels(payload)
    .filter(m => !NON_CHAT.test(m.id) && m.type !== 'embedding' && m.object !== 'embedding')
    .filter(m => (m as any).active !== false)
    .filter(rule.free)
    .slice(0, rule.max);
}

function ensureTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS discovered_models (
      model_db_id INTEGER PRIMARY KEY REFERENCES models(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      model_id TEXT NOT NULL,
      added_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
}

export interface DiscoveryResult { platform: string; listed: number; inserted: number; disabled: number; error?: string }

/** Pure DB step: add `models` for `platform`, disable vanished discoveries. */
export function applyDiscovered(db: Database.Database, platform: string, models: RawModel[]): DiscoveryResult {
  ensureTable(db);
  const result: DiscoveryResult = { platform, listed: models.length, inserted: 0, disabled: 0 };
  const find = db.prepare('SELECT id FROM models WHERE platform = ? AND model_id = ?');
  const insert = db.prepare(`
    INSERT INTO models (platform, model_id, display_name, intelligence_rank, speed_rank, size_label,
                        monthly_token_budget, context_window, enabled, supports_vision, supports_tools)
    VALUES (?, ?, ?, ?, 6, ?, 'discovered', ?, 1, ?, ?)
  `);
  const own = db.prepare('INSERT OR IGNORE INTO discovered_models (model_db_id, platform, model_id) VALUES (?, ?, ?)');

  db.transaction(() => {
    const live = new Set(models.map(m => m.id));
    for (const m of models) {
      if (find.get(platform, m.id)) continue; // curated / catalog / admin row wins
      const c = capabilities(m);
      const info = insert.run(platform, m.id, prettyName(m.id), 700, sizeLabel(m.id), c.context, c.vision, c.tools);
      own.run(Number(info.lastInsertRowid), platform, m.id);
      result.inserted++;
    }
    // Only disable when the listing looked healthy, so a flaky empty response
    // can't switch off everything we found earlier.
    if (models.length > 0) {
      const owned = db.prepare('SELECT model_db_id, model_id FROM discovered_models WHERE platform = ?')
        .all(platform) as { model_db_id: number; model_id: string }[];
      const disable = db.prepare('UPDATE models SET enabled = 0 WHERE id = ? AND enabled = 1');
      for (const o of owned) if (!live.has(o.model_id) && disable.run(o.model_db_id).changes) result.disabled++;
    }
    const missing = db.prepare(`
      SELECT m.id FROM models m LEFT JOIN fallback_config f ON f.model_db_id = m.id
      WHERE f.id IS NULL ORDER BY m.intelligence_rank, m.id
    `).all() as { id: number }[];
    if (missing.length) {
      const max = (db.prepare('SELECT COALESCE(MAX(priority), 0) AS mx FROM fallback_config').get() as { mx: number }).mx;
      const add = db.prepare('INSERT INTO fallback_config (model_db_id, priority, enabled) VALUES (?, ?, 1)');
      missing.forEach((r, i) => add.run(r.id, max + i + 1));
    }
  })();
  return result;
}

async function listFor(platform: string, apiKey: string): Promise<unknown> {
  const rule = DISCOVERY_RULES[platform];
  if (rule.listUrl) {
    const res = await fetch(rule.listUrl, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }
  const provider = getProvider(platform as any);
  if (!(provider instanceof OpenAICompatProvider)) throw new Error('provider cannot list models');
  return provider.listModels(apiKey);
}

let inFlight: Promise<DiscoveryResult[]> | null = null;

export function discoverFreeModels(): Promise<DiscoveryResult[]> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const db = getDb();
    const results: DiscoveryResult[] = [];
    for (const platform of Object.keys(DISCOVERY_RULES)) {
      if (!getProvider(platform as any)) continue;
      const key = db.prepare(`
        SELECT encrypted_key, iv, auth_tag FROM api_keys
        WHERE platform = ? AND enabled = 1 AND COALESCE(paused, 0) = 0
        ORDER BY CASE status WHEN 'healthy' THEN 0 ELSE 1 END, id LIMIT 1
      `).get(platform) as { encrypted_key: string; iv: string; auth_tag: string } | undefined;
      if (!key) continue; // no key → nothing could route there anyway
      try {
        const apiKey = decrypt(key.encrypted_key, key.iv, key.auth_tag);
        const models = selectFreeChatModels(platform, await listFor(platform, apiKey));
        results.push(applyDiscovered(db, platform, models));
      } catch (err: any) {
        results.push({ platform, listed: 0, inserted: 0, disabled: 0, error: String(err?.message ?? err).slice(0, 200) });
      }
    }
    setSetting('model_discovery_last', JSON.stringify({ at: new Date().toISOString(), results }));
    const added = results.reduce((n, r) => n + r.inserted, 0);
    console.log(`[discovery] ${added} new free models across ${results.length} platforms`);
    return results;
  })().finally(() => { inFlight = null; });
  return inFlight;
}

export function getDiscoveryStatus() {
  const db = getDb();
  ensureTable(db);
  const rows = db.prepare(`
    SELECT d.platform, COUNT(*) AS total, COALESCE(SUM(m.enabled), 0) AS enabled
    FROM discovered_models d JOIN models m ON m.id = d.model_db_id GROUP BY d.platform
  `).all();
  const last = getSetting('model_discovery_last');
  return { platforms: rows, last: last ? JSON.parse(last) : null };
}

let timer: NodeJS.Timeout | null = null;

/** Run ~1 min after boot (after the catalog sync), then daily. MODEL_DISCOVERY=0 disables. */
export function startModelDiscovery(): void {
  const v = process.env.MODEL_DISCOVERY?.trim().toLowerCase();
  if (v === '0' || v === 'false' || v === 'off' || timer) return;
  const run = () => discoverFreeModels().catch(err => console.warn(`[discovery] skipped: ${err?.message ?? err}`));
  setTimeout(run, 60_000).unref();
  timer = setInterval(run, 24 * 60 * 60 * 1000);
  timer.unref();
}
