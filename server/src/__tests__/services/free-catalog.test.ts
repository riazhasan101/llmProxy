import crypto from 'crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { initDb, getDb } from '../../db/index.js';
import { encrypt } from '../../lib/crypto.js';
import { applyFreeCatalog, verifyFreeCatalog, type FreeCatalog } from '../../services/free-catalog.js';
import { getProvider } from '../../providers/index.js';

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const sign = (buf: Buffer) => crypto.sign(null, buf, privateKey).toString('base64');

const catalog = (models: FreeCatalog['models'], version = '2026.12.02'): FreeCatalog => ({ version, tier: 'monthly', models });

describe('FreeLLMAPI catalog sync', () => {
  const prevKey = process.env.CATALOG_PUBKEY;

  beforeAll(() => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    process.env.CATALOG_PUBKEY = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    initDb(':memory:');
  });
  afterAll(() => {
    if (prevKey === undefined) delete process.env.CATALOG_PUBKEY; else process.env.CATALOG_PUBKEY = prevKey;
  });

  it('verifies the Ed25519 signature and rejects tampering', () => {
    const bytes = Buffer.from(JSON.stringify(catalog([])));
    expect(verifyFreeCatalog(bytes, sign(bytes)).version).toBe('2026.12.02');
    const tampered = Buffer.from(bytes.toString().replace('2026', '2027'));
    expect(() => verifyFreeCatalog(tampered, sign(bytes))).toThrow(/signature/);
    expect(() => verifyFreeCatalog(bytes, null)).toThrow(/signature/);
  });

  it('registers the new gateways as providers', () => {
    for (const p of ['electronhub', 'routeway', 'ovh', 'inferbase']) expect(getProvider(p as any)).toBeTruthy();
    expect(getProvider('ovh' as any)!.keyless).toBe(true);
  });

  it('adds models without touching existing keys or curated models', () => {
    const db = getDb();
    const enc = encrypt('gsk_existing_key');
    db.prepare('INSERT INTO api_keys (platform, label, encrypted_key, iv, auth_tag) VALUES (?, ?, ?, ?, ?)')
      .run('groq', 'my key', enc.encrypted, enc.iv, enc.authTag);
    const keysBefore = db.prepare('SELECT * FROM api_keys ORDER BY id').all();
    const seeded = db.prepare("SELECT * FROM models WHERE platform='google' AND model_id='gemini-2.5-flash'").get() as any;
    const maxPriority = (db.prepare('SELECT MAX(priority) mx FROM fallback_config').get() as any).mx;

    const r = applyFreeCatalog(db, catalog([
      { platform: 'electronhub', modelId: 'gpt-free-1', displayName: 'GPT Free', intelligenceRank: 50, sizeLabel: 'Large',
        limits: { rpm: 10, rpd: 100, tpm: null, tpd: null }, contextWindow: 128000, enabled: true, supportsTools: true },
      { platform: 'google', modelId: 'gemini-2.5-flash', displayName: 'HIJACK', limits: { rpm: 1 } },
      { platform: 'not-a-provider', modelId: 'x' },
      { platform: 'cloudflare', modelId: 'img', modality: 'image' },
    ]));

    expect(r).toMatchObject({ inserted: 1, skippedExisting: 1, skippedUnknownPlatform: 1 });
    expect(db.prepare('SELECT * FROM api_keys ORDER BY id').all()).toEqual(keysBefore);
    expect(db.prepare("SELECT * FROM models WHERE platform='google' AND model_id='gemini-2.5-flash'").get()).toEqual(seeded);

    const added = db.prepare("SELECT * FROM models WHERE platform='electronhub' AND model_id='gpt-free-1'").get() as any;
    expect(added).toMatchObject({ display_name: 'GPT Free', rpm_limit: 10, rpd_limit: 100, supports_tools: 1, enabled: 1 });
    const fb = db.prepare('SELECT priority FROM fallback_config WHERE model_db_id = ?').get(added.id) as any;
    expect(fb.priority).toBeGreaterThan(maxPriority);
  });

  it('updates its own rows, respects admin disables, and disables vanished models', () => {
    const db = getDb();
    applyFreeCatalog(db, catalog([
      { platform: 'routeway', modelId: 'keep-me', limits: { rpm: 5 } },
      { platform: 'routeway', modelId: 'goes-away' },
    ]));
    db.prepare("UPDATE models SET enabled = 0 WHERE platform='routeway' AND model_id='keep-me'").run();

    const r = applyFreeCatalog(db, catalog([
      { platform: 'routeway', modelId: 'keep-me', limits: { rpm: 20 }, enabled: true },
    ], '2027.01.01'));

    const keep = db.prepare("SELECT enabled, rpm_limit FROM models WHERE platform='routeway' AND model_id='keep-me'").get() as any;
    expect(keep).toEqual({ enabled: 0, rpm_limit: 20 }); // metadata tracks catalog, admin disable sticks
    const gone = db.prepare("SELECT enabled FROM models WHERE platform='routeway' AND model_id='goes-away'").get() as any;
    expect(gone.enabled).toBe(0);
    expect(r.disabled).toBeGreaterThanOrEqual(1);
  });
});
