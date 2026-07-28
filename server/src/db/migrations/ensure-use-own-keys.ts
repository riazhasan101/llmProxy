import type Database from 'better-sqlite3';

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return Array.isArray(rows) && rows.some(c => c.name === column);
}

/**
 * use_own_keys=1 → route only that user's assigned/BYOK keys.
 * use_own_keys=0 → route only the shared admin pool (default).
 */
export function ensureUseOwnKeys(db: Database.Database): void {
  if (!hasColumn(db, 'users', 'use_own_keys')) {
    db.exec('ALTER TABLE users ADD COLUMN use_own_keys INTEGER NOT NULL DEFAULT 0');
  }
}
