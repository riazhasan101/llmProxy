import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { initDb, getDb } from '../../db/index.js';
import {
  checkUserBudget,
  checkUserRateLimits,
  checkUserLimits,
  type ProxyAuthUser,
} from '../../lib/proxy-auth.js';

function user(partial: Partial<ProxyAuthUser> & Pick<ProxyAuthUser, 'userId'>): ProxyAuthUser {
  return {
    email: 'u@example.com',
    role: 'user',
    status: 'approved',
    disabled: 0,
    rpm_limit: -1,
    rpd_limit: -1,
    monthly_token_budget: -1,
    tokens_used_today: 0,
    tokens_used_month: 0,
    use_own_keys: 0,
    ...partial,
  };
}

describe('checkUserLimits', () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    initDb(':memory:');
  });

  afterEach(() => {
    delete process.env.ENCRYPTION_KEY;
  });

  it('skips all limits for admins', () => {
    const u = user({ userId: 1, role: 'admin', rpm_limit: 1, rpd_limit: 1, monthly_token_budget: 1, tokens_used_month: 999 });
    expect(checkUserLimits(u)).toBeNull();
  });

  it('enforces monthly token budget', () => {
    const u = user({ userId: 2, monthly_token_budget: 100, tokens_used_month: 100 });
    expect(checkUserBudget(u)).toMatch(/Monthly token budget/);
    expect(checkUserLimits(u)).toMatch(/Monthly token budget/);
  });

  it('enforces RPM from requests table', () => {
    const db = getDb();
    db.prepare(`
      INSERT INTO users (email, password_hash, role, status, rpm_limit, rpd_limit, monthly_token_budget, use_own_keys)
      VALUES ('rpm@example.com', 'x', 'user', 'approved', 2, -1, -1, 0)
    `).run();
    const row = db.prepare("SELECT id FROM users WHERE email = 'rpm@example.com'").get() as { id: number };

    db.prepare(`
      INSERT INTO requests (platform, model_id, key_id, status, input_tokens, output_tokens, latency_ms, user_id, created_at)
      VALUES ('groq', 'm', 1, 'success', 1, 1, 10, ?, datetime('now'))
    `).run(row.id);
    db.prepare(`
      INSERT INTO requests (platform, model_id, key_id, status, input_tokens, output_tokens, latency_ms, user_id, created_at)
      VALUES ('groq', 'm', 1, 'success', 1, 1, 10, ?, datetime('now'))
    `).run(row.id);

    const u = user({ userId: row.id, rpm_limit: 2 });
    expect(checkUserRateLimits(u)).toMatch(/per minute/);
  });

  it('enforces RPD from requests table', () => {
    const db = getDb();
    db.prepare(`
      INSERT INTO users (email, password_hash, role, status, rpm_limit, rpd_limit, monthly_token_budget, use_own_keys)
      VALUES ('rpd@example.com', 'x', 'user', 'approved', -1, 1, -1, 0)
    `).run();
    const row = db.prepare("SELECT id FROM users WHERE email = 'rpd@example.com'").get() as { id: number };

    db.prepare(`
      INSERT INTO requests (platform, model_id, key_id, status, input_tokens, output_tokens, latency_ms, user_id, created_at)
      VALUES ('groq', 'm', 1, 'success', 1, 1, 10, ?, datetime('now'))
    `).run(row.id);

    const u = user({ userId: row.id, rpd_limit: 1 });
    expect(checkUserRateLimits(u)).toMatch(/per day/);
  });

  it('allows traffic under limits', () => {
    const u = user({ userId: 99, rpm_limit: 60, rpd_limit: 1000, monthly_token_budget: 1_000_000, tokens_used_month: 10 });
    expect(checkUserLimits(u)).toBeNull();
  });
});
