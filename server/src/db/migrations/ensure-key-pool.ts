import type Database from 'better-sqlite3';

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return Array.isArray(rows) && rows.some(c => c.name === column);
}

/**
 * Pool keys (is_pool=1) are usable by every approved user.
 * Assigned/BYOK keys stay user-scoped (user_id = that user, is_pool=0).
 * requests.user_id attributes usage to the calling account (incl. pool traffic).
 */
export function ensureKeyPool(db: Database.Database): void {
  const addedPoolCol = !hasColumn(db, 'api_keys', 'is_pool');
  if (addedPoolCol) {
    db.exec('ALTER TABLE api_keys ADD COLUMN is_pool INTEGER NOT NULL DEFAULT 0');

    const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")
      .get() as { id: number } | undefined;
    if (admin) {
      // One-time: existing admin Keys-page credentials become the shared pool.
      db.prepare(`
        UPDATE api_keys SET is_pool = 1
        WHERE user_id IS NULL OR user_id = ?
      `).run(admin.id);
      db.prepare(`
        UPDATE api_keys SET is_pool = 0
        WHERE user_id IS NOT NULL AND user_id != ?
      `).run(admin.id);
    }
  }

  if (!hasColumn(db, 'requests', 'user_id')) {
    db.exec('ALTER TABLE requests ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE SET NULL');
    db.exec('CREATE INDEX IF NOT EXISTS idx_requests_user ON requests(user_id)');
  }

  db.exec('CREATE INDEX IF NOT EXISTS idx_api_keys_pool ON api_keys(is_pool)');
}
