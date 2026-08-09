import { getDb, getSetting } from '../db/index.js';
import { decrypt } from '../lib/crypto.js';
import { userKeysClause, userKeysParams } from '../lib/key-access.js';

export interface ImageModelRow {
  id: number;
  platform: string;
  model_id: string;
  display_name: string;
  priority: number;
  enabled: number;
  quota_label: string;
}

export interface ImageGenerationOptions {
  width: number;
  height: number;
  seed?: number;
}

export interface ImageGenerationResult {
  created: number;
  platform: string;
  modelId: string;
  base64: string;
  mimeType: string;
}

export interface ImageAccessContext {
  billingUserId?: number | null;
  scopeUserId?: number | null;
  useOwnKeys?: boolean;
}

export class ImagesError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function listImageModels(): ImageModelRow[] {
  return getDb().prepare(
    'SELECT * FROM image_models ORDER BY priority, id',
  ).all() as ImageModelRow[];
}

export function getDefaultImageModel(): string {
  return getSetting('images_default_model') ?? 'flux';
}

const DEFAULT_ALIASES = new Set(['auto', 'dall-e-2', 'dall-e-3', 'gpt-image-1']);

export function resolveImageChain(model: string | undefined): ImageModelRow[] {
  const requested = model?.trim();
  const all = listImageModels().filter(row => row.enabled === 1);
  if (!requested || DEFAULT_ALIASES.has(requested)) {
    const defaultModel = getDefaultImageModel();
    return [...all].sort((a, b) => {
      const aDefault = a.model_id === defaultModel ? 0 : 1;
      const bDefault = b.model_id === defaultModel ? 0 : 1;
      return aDefault - bDefault || a.priority - b.priority;
    });
  }
  return all.filter(row => row.model_id === requested);
}

function getPlatformKey(platform: string, access: ImageAccessContext): string | null {
  const scoped = access.scopeUserId != null;
  const clause = scoped ? ` AND ${userKeysClause(access.useOwnKeys === true)}` : '';
  const params = scoped
    ? [platform, ...userKeysParams(access.useOwnKeys === true, access.scopeUserId!)]
    : [platform];
  const row = getDb().prepare(`
    SELECT encrypted_key, iv, auth_tag FROM api_keys
    WHERE platform = ? AND enabled = 1 AND paused = 0
      AND status IN ('healthy', 'unknown')${clause}
    ORDER BY id LIMIT 1
  `).get(...params) as { encrypted_key: string; iv: string; auth_tag: string } | undefined;
  if (!row) return null;
  try {
    return decrypt(row.encrypted_key, row.iv, row.auth_tag);
  } catch {
    return null;
  }
}

const FETCH_TIMEOUT_MS = 120_000;

async function responseToImage(res: Response): Promise<{ base64: string; mimeType: string }> {
  if (!res.ok) {
    throw new ImagesError(`upstream ${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
  }

  const contentType = res.headers.get('content-type')?.split(';')[0] ?? '';
  if (contentType.startsWith('image/')) {
    return {
      base64: Buffer.from(await res.arrayBuffer()).toString('base64'),
      mimeType: contentType,
    };
  }

  const payload = await res.json() as {
    image?: string;
    result?: { image?: string };
    data?: Array<{ b64_json?: string }>;
  };
  const encoded = payload.image ?? payload.result?.image ?? payload.data?.[0]?.b64_json;
  if (!encoded) throw new ImagesError('upstream returned no image data', 502);
  const match = encoded.match(/^data:([^;]+);base64,(.+)$/s);
  return {
    base64: match?.[2] ?? encoded,
    mimeType: match?.[1] ?? 'image/png',
  };
}

async function callPollinations(
  row: ImageModelRow,
  prompt: string,
  options: ImageGenerationOptions,
  access: ImageAccessContext,
): Promise<{ base64: string; mimeType: string }> {
  const params = new URLSearchParams({
    model: row.model_id,
    width: String(options.width),
    height: String(options.height),
    enhance: 'false',
  });
  if (options.seed != null) params.set('seed', String(options.seed));
  const key = getPlatformKey('pollinations', access);
  if (!key || key === 'keyless') {
    throw new ImagesError('no usable Pollinations API key (generation now requires authentication)', 503);
  }
  const headers: Record<string, string> = {};
  headers.Authorization = `Bearer ${key}`;
  const res = await fetch(
    `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}?${params}`,
    { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) },
  );
  return responseToImage(res);
}

async function callCloudflare(
  row: ImageModelRow,
  prompt: string,
  options: ImageGenerationOptions,
  access: ImageAccessContext,
): Promise<{ base64: string; mimeType: string }> {
  const key = getPlatformKey('cloudflare', access);
  if (!key) throw new ImagesError('no usable Cloudflare key', 503);
  const sep = key.indexOf(':');
  if (sep === -1) throw new ImagesError('cloudflare key is not in account_id:token form', 500);
  const accountId = key.slice(0, sep);
  const token = key.slice(sep + 1);
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${row.model_id}`;

  let body: string | FormData;
  let headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (row.model_id.includes('flux-2-')) {
    const form = new FormData();
    form.set('prompt', prompt);
    form.set('width', String(options.width));
    form.set('height', String(options.height));
    if (options.seed != null) form.set('seed', String(options.seed));
    body = form;
  } else {
    headers = { ...headers, 'Content-Type': 'application/json' };
    body = JSON.stringify({ prompt, width: options.width, height: options.height, seed: options.seed });
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  return responseToImage(res);
}

function logImageRequest(
  row: ImageModelRow,
  status: 'success' | 'error',
  latencyMs: number,
  error: string | null,
  billingUserId: number | null,
): void {
  try {
    getDb().prepare(`
      INSERT INTO requests
        (platform, model_id, key_id, status, input_tokens, output_tokens, latency_ms, error, request_type, user_id)
      VALUES (?, ?, NULL, ?, 0, 0, ?, ?, 'image', ?)
    `).run(row.platform, row.model_id, status, latencyMs, error, billingUserId);
  } catch (e) {
    console.error('Failed to log image request:', e);
  }
}

export async function runImageGeneration(
  model: string | undefined,
  prompt: string,
  options: ImageGenerationOptions,
  access: ImageAccessContext = {},
): Promise<ImageGenerationResult> {
  const chain = resolveImageChain(model);
  if (chain.length === 0) {
    const requested = model?.trim();
    if (requested && !DEFAULT_ALIASES.has(requested)) {
      throw new ImagesError(`Unknown or disabled image model '${requested}'.`, 400);
    }
    throw new ImagesError('No enabled image generation models.', 503);
  }

  let lastError: ImagesError | null = null;
  for (const row of chain) {
    const started = Date.now();
    try {
      const image = row.platform === 'pollinations'
        ? await callPollinations(row, prompt, options, access)
        : row.platform === 'cloudflare'
          ? await callCloudflare(row, prompt, options, access)
          : (() => { throw new ImagesError(`no image adapter for platform '${row.platform}'`, 500); })();
      logImageRequest(row, 'success', Date.now() - started, null, access.billingUserId ?? null);
      return {
        created: Math.floor(Date.now() / 1000),
        platform: row.platform,
        modelId: row.model_id,
        ...image,
      };
    } catch (err: unknown) {
      const current = err instanceof ImagesError
        ? err
        : new ImagesError(err instanceof Error ? err.message : String(err), 502);
      logImageRequest(row, 'error', Date.now() - started, current.message.slice(0, 300), access.billingUserId ?? null);
      lastError = current;
    }
  }

  throw new ImagesError(
    `All image providers failed${lastError ? ` (last: ${lastError.message.slice(0, 160)})` : ' (no usable keys)'}.`,
    lastError?.status === 429 ? 429 : lastError?.status === 503 ? 503 : 502,
  );
}
