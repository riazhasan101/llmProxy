import type Database from 'better-sqlite3';

/**
 * Permanent signup blocklist: email and/or mobile that must not register again.
 * Survives user deletion so "Block permanently" outlives the account row.
 */
export function ensureBlockedIdentities(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS blocked_identities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT,
      mobile TEXT,
      mobile_normalized TEXT,
      reason TEXT,
      blocked_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK (email IS NOT NULL OR mobile_normalized IS NOT NULL)
    );
    CREATE INDEX IF NOT EXISTS idx_blocked_email ON blocked_identities(email);
    CREATE INDEX IF NOT EXISTS idx_blocked_mobile ON blocked_identities(mobile_normalized);
  `);
}
