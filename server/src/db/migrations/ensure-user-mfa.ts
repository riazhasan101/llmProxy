import type Database from 'better-sqlite3';

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return rows.some(c => c.name === column);
}

/** Columns/tables for 2FA (TOTP + email OTP), recovery codes and Google sign-in. */
export function ensureUserMfa(db: Database.Database): void {
  const cols: [string, string][] = [
    ['totp_secret', 'TEXT'],          // encrypted JSON {encrypted,iv,authTag}
    ['totp_pending_secret', 'TEXT'],  // encrypted, during setup only
    ['totp_enabled', 'INTEGER NOT NULL DEFAULT 0'],
    ['totp_last_step', 'INTEGER'],    // replay protection
    ['recovery_codes', 'TEXT'],       // JSON array of sha256 hashes
    ['email_2fa', 'INTEGER NOT NULL DEFAULT 0'],
    ['google_sub', 'TEXT'],
  ];
  for (const [name, type] of cols) {
    if (!hasColumn(db, 'users', name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${type}`);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS auth_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      purpose TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_auth_codes_user ON auth_codes(user_id, purpose);
  `);
}
