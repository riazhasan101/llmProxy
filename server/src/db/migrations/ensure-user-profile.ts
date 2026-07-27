import type Database from 'better-sqlite3';

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return Array.isArray(rows) && rows.some(c => c.name === column);
}

/** Add display name + mobile for registration / admin user management. */
export function ensureUserProfile(db: Database.Database): void {
  if (!hasColumn(db, 'users', 'name')) {
    db.exec('ALTER TABLE users ADD COLUMN name TEXT');
  }
  if (!hasColumn(db, 'users', 'mobile')) {
    db.exec('ALTER TABLE users ADD COLUMN mobile TEXT');
  }
}
