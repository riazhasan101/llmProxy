import crypto from 'crypto';
import type Database from 'better-sqlite3';

export function migrateUserPersonalToken(db: Database.Database): void {
  const columns = db.prepare('PRAGMA table_info(users)').all() as { name: string }[];
  const names = new Set(columns.map(c => c.name));
  if (!names.has('personal_token')) {
    db.prepare('ALTER TABLE users ADD COLUMN personal_token TEXT UNIQUE').run();
    db.prepare('CREATE INDEX IF NOT EXISTS idx_users_personal_token ON users(personal_token)').run();
  }

  // Ensure every approved/admin account has a usable personal token for chat + agents.
  const missing = db.prepare(`
    SELECT id FROM users
    WHERE personal_token IS NULL
      AND (role = 'admin' OR status = 'approved')
  `).all() as { id: number }[];

  const update = db.prepare('UPDATE users SET personal_token = ? WHERE id = ?');
  for (const row of missing) {
    update.run(`rizoticllm-${crypto.randomBytes(24).toString('hex')}`, row.id);
  }
}
