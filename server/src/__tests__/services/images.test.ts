import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb, initDb } from '../../db/index.js';
import { encrypt } from '../../lib/crypto.js';
import {
  getDefaultImageModel,
  resolveImageChain,
  runImageGeneration,
} from '../../services/images.js';

const realFetch = globalThis.fetch;

function addKey(platform: string, raw: string) {
  const { encrypted, iv, authTag } = encrypt(raw);
  getDb().prepare(`
    INSERT INTO api_keys (platform, label, encrypted_key, iv, auth_tag, status, enabled)
    VALUES (?, 'test', ?, ?, ?, 'healthy', 1)
  `).run(platform, encrypted, iv, authTag);
}

describe('images service', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    initDb(':memory:');
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.restoreAllMocks();
  });

  it('seeds free Pollinations and Cloudflare models with flux as default', () => {
    const rows = getDb().prepare('SELECT platform, model_id FROM image_models').all() as {
      platform: string;
      model_id: string;
    }[];
    expect(rows).toContainEqual({ platform: 'pollinations', model_id: 'flux' });
    expect(rows).toContainEqual({ platform: 'cloudflare', model_id: '@cf/black-forest-labs/flux-2-klein-4b' });
    expect(getDefaultImageModel()).toBe('flux');
    expect(resolveImageChain('auto')[0].model_id).toBe('flux');
  });

  it('calls Pollinations with a server-side key and normalizes binary image output', async () => {
    addKey('pollinations', 'sk_test');
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const fetchMock = vi.fn(async () => new Response(bytes, {
      status: 200,
      headers: { 'Content-Type': 'image/jpeg' },
    }));
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await runImageGeneration('flux', 'cat in space', {
      width: 512,
      height: 512,
      seed: 7,
    });

    expect(result).toMatchObject({
      platform: 'pollinations',
      modelId: 'flux',
      mimeType: 'image/jpeg',
      base64: Buffer.from(bytes).toString('base64'),
    });
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain('gen.pollinations.ai/image/cat%20in%20space');
    expect(url).toContain('width=512');
    expect(url).toContain('seed=7');
    expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toMatchObject({
      Authorization: 'Bearer sk_test',
    });
  });

  it('rejects Pollinations generation when no provider key is configured', async () => {
    await expect(
      runImageGeneration('flux', 'cat', { width: 512, height: 512 }),
    ).rejects.toMatchObject({ status: 503 });
  });

  it('fails over from Pollinations errors to Cloudflare and normalizes JSON base64', async () => {
    addKey('pollinations', 'sk_test');
    addKey('cloudflare', 'acct:test-token');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('busy', { status: 429 }))
      .mockResolvedValueOnce(new Response('busy', { status: 429 }))
      .mockResolvedValueOnce(new Response('busy', { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        result: { image: 'data:image/png;base64,AQID' },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await runImageGeneration('auto', 'mountain', { width: 1024, height: 1024 });
    expect(result.platform).toBe('cloudflare');
    expect(result.base64).toBe('AQID');
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('uses multipart form data for FLUX.2 Klein', async () => {
    addKey('cloudflare', 'acct:test-token');
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      result: { image: 'AQID' },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    globalThis.fetch = fetchMock as typeof fetch;

    await runImageGeneration('@cf/black-forest-labs/flux-2-klein-4b', 'forest', {
      width: 512,
      height: 512,
    });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined();
  });

  it("logs attempts with request_type='image'", async () => {
    addKey('pollinations', 'sk_test');
    globalThis.fetch = vi.fn(async () => new Response(new Uint8Array([1]), {
      status: 200,
      headers: { 'Content-Type': 'image/png' },
    })) as typeof fetch;

    await runImageGeneration('flux', 'test', { width: 512, height: 512 });
    const row = getDb().prepare(
      "SELECT status, request_type FROM requests WHERE request_type = 'image'",
    ).get();
    expect(row).toEqual({ status: 'success', request_type: 'image' });
  });

  it('rejects unknown models', async () => {
    await expect(
      runImageGeneration('not-a-model', 'test', { width: 512, height: 512 }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
