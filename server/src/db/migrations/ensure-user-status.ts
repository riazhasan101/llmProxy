import type Database from 'better-sqlite3';

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return Array.isArray(rows) && rows.some(c => c.name === column);
}

/**
 * Approval status for multi-tenant signup.
 * - New signups stay `pending` until an admin approves them.
 * - Admins are always forced to `approved`.
 * - Legacy one-time: users who already had a session before the status column
 *   existed were approved once; we do NOT auto-approve every row with a
 *   personal_token (that broke the pending flow because createUser always
 *   minted a token).
 */
export function ensureUserStatus(db: Database.Database): void {
  if (!hasColumn(db, 'users', 'status')) {
    db.exec("ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'declined'))");
    // First boot after adding the column: approve existing accounts so they
    // are not locked out. New pending signups created after this migration
    // keep status='pending'.
    db.exec("UPDATE users SET status = 'approved'");
  }

  // Admins must never be stuck in pending/declined.
  db.exec("UPDATE users SET status = 'approved' WHERE role = 'admin' AND status != 'approved'");
}
