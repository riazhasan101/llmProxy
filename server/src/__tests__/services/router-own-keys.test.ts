import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { initDb, getDb } from '../../db/index.js';
import { encrypt } from '../../lib/crypto.js';
import { routeRequest } from '../../services/router.js';

describe('routeRequest key scoping by use_own_keys', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    initDb(':memory:');
    const db = getDb();

    // Minimal chain: one groq model enabled in fallback
    const model = db.prepare(`
      SELECT id FROM models WHERE platform = 'groq' AND enabled = 1 LIMIT 1
    `).get() as { id: number } | undefined;
    if (!model) throw new Error('no groq model seeded');
    db.prepare(`DELETE FROM fallback_config`).run();
    db.prepare(`
      INSERT INTO fallback_config (model_db_id, priority, enabled) VALUES (?, 1, 1)
    `).run(model.id);

    db.prepare(`
      INSERT INTO users (email, password_hash, role, status, use_own_keys, rpm_limit, rpd_limit, monthly_token_budget)
      VALUES ('scoped@example.com', 'x', 'user', 'approved', 0, -1, -1, -1)
    `).run();
  });

  afterEach(() => {
    delete process.env.ENCRYPTION_KEY;
  });

  function userId(): number {
    return (getDb().prepare("SELECT id FROM users WHERE email = 'scoped@example.com'").get() as { id: number }).id;
  }

  function insertKey(opts: { userId: number | null; isPool: number; label: string }) {
    const { encrypted, iv, authTag } = encrypt(`secret-${opts.label}`);
    getDb().prepare(`
      INSERT INTO api_keys (platform, label, encrypted_key, iv, auth_tag, status, enabled, paused, user_id, is_pool)
      VALUES ('groq', ?, ?, ?, ?, 'healthy', 1, 0, ?, ?)
    `).run(opts.label, encrypted, iv, authTag, opts.userId, opts.isPool);
  }

  it('pool mode (use_own_keys=0) only uses is_pool keys', () => {
    const uid = userId();
    insertKey({ userId: uid, isPool: 0, label: 'own' });
    insertKey({ userId: 1, isPool: 1, label: 'pool' });

    getDb().prepare('UPDATE users SET use_own_keys = 0 WHERE id = ?').run(uid);
    const route = routeRequest(100, undefined, undefined, false, false, uid, false);
    expect(route.platform).toBe('groq');
    expect(route.apiKey).toBe('secret-pool');
  });

  it('own mode (use_own_keys=1) only uses that user keys', () => {
    const uid = userId();
    insertKey({ userId: uid, isPool: 0, label: 'own' });
    insertKey({ userId: 1, isPool: 1, label: 'pool' });

    getDb().prepare('UPDATE users SET use_own_keys = 1 WHERE id = ?').run(uid);
    const route = routeRequest(100, undefined, undefined, false, false, uid, true);
    expect(route.platform).toBe('groq');
    expect(route.apiKey).toBe('secret-own');
  });
});
