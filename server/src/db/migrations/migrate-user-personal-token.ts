import type Database from 'better-sqlite3';

export function migrateUserPersonalToken(db: Database.Database): void {
  const columns = db.prepare('PRAGMA table_info(users)').all() as { name: string }[];
  const names = new Set(columns.map(c => c.name));
  if (!names.has('personal_token')) {
    db.prepare('ALTER TABLE users ADD COLUMN personal_token TEXT UNIQUE').run();
    db.prepare('CREATE INDEX IF NOT EXISTS idx_users_personal_token ON users(personal_token)').run();
  }
}