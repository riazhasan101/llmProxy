// Server-side password reset (replaces the old unauthenticated web reset).
// Run on the host, inside the container:
//   docker compose exec rizoticllm node server/dist/scripts/reset-password.js admin@example.com
// It prints a new random password (or uses NEW_PASSWORD if set) and signs the
// user out everywhere. Only someone with shell access to the server can run it.
import crypto from 'crypto';
import { initDb, getDb } from '../db/index.js';
import { resetPassword, revokeOtherSessions } from '../services/auth.js';

const email = process.argv[2];
if (!email) {
  console.error('Usage: node server/dist/scripts/reset-password.js <email>');
  process.exit(1);
}
const newPassword = process.env.NEW_PASSWORD || crypto.randomBytes(12).toString('base64url');
if (newPassword.length < 8) {
  console.error('NEW_PASSWORD must be at least 8 characters');
  process.exit(1);
}
initDb();
try {
  resetPassword(email, newPassword);
  const row = getDb().prepare('SELECT id FROM users WHERE email = ?').get(email.trim().toLowerCase()) as { id: number };
  revokeOtherSessions(row.id);
  console.log(`Password reset for ${email}.`);
  if (!process.env.NEW_PASSWORD) console.log(`New password: ${newPassword}`);
  console.log('All existing sessions were signed out. Change it from Account → Security after logging in.');
} catch (err: any) {
  console.error(err?.code === 'user_not_found' ? `No user with email ${email}` : `Failed: ${err?.message ?? err}`);
  process.exit(1);
}
