import { getDb } from '../index.js';

export function migrateUserApiKeys(db: ReturnType<typeof getDb>): void {
  const columns = db.prepare('PRAGMA table_info(api_keys)').all() as { name: string }[];
  const names = new Set(columns.map(c => c.name));

  if (!names.has('user_id')) {
    db.prepare('ALTER TABLE api_keys ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE').run();
  }
  if (!names.has('paused')) {
    db.prepare("ALTER TABLE api_keys ADD COLUMN paused INTEGER NOT NULL DEFAULT 0").run();
  }
  if (!names.has('created_by')) {
    db.prepare("ALTER TABLE api_keys ADD COLUMN created_by INTEGER REFERENCES users(id) ON DELETE SET NULL").run();
  }

  // Legacy platform keys had user_id NULL and showed up mixed with user keys on
  // the admin API Keys page. Claim them for the first admin so ownership is clear.
  const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")
    .get() as { id: number } | undefined;
  if (admin) {
    db.prepare('UPDATE api_keys SET user_id = ? WHERE user_id IS NULL').run(admin.id);
  }
}