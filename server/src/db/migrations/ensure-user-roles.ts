import { getDb } from '../index.js';

function hasColumn(db: ReturnType<typeof getDb>, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  return Array.isArray(rows) && rows.some(c => c.name === column)
}

export function ensureUserRoles(db: ReturnType<typeof getDb>): void {
  const addColumns = [
    ['role', "TEXT NOT NULL DEFAULT 'user'"],
    ['rpm_limit', 'INTEGER DEFAULT 60'],
    ['rpd_limit', 'INTEGER DEFAULT 1000'],
    ['monthly_token_budget', 'INTEGER DEFAULT 1000000'],
    ['tokens_used_today', 'INTEGER DEFAULT 0'],
    ['tokens_used_month', 'INTEGER DEFAULT 0'],
    ['disabled', "INTEGER NOT NULL DEFAULT 0"],
    ['last_reset_date', 'TEXT'],
    ['last_month_reset', 'TEXT'],
  ]

  for (const [name, type] of addColumns) {
    if (!hasColumn(db, 'users', name)) {
      db.exec(`ALTER TABLE users ADD COLUMN ${name} ${type};`)
    }
  }

  db.exec(`UPDATE users SET role = 'admin' WHERE id = 1;`)
  // Admin: unlimited quotas (-1 = no cap)
  db.exec(`
    UPDATE users SET
      rpm_limit = -1,
      rpd_limit = -1,
      monthly_token_budget = -1,
      status = 'approved',
      disabled = 0
    WHERE role = 'admin'
  `)
}
