import { getDb } from '../db/index.js';
import { emailService } from './email.js';

const COOLDOWN_MS = 5 * 60 * 1000;
let lastSentAt = 0;
let queued: NodeJS.Timeout | null = null;

async function sendNow(): Promise<void> {
  queued = null;
  const db = getDb();
  const { c: count } = db.prepare("SELECT COUNT(*) AS c FROM users WHERE status = 'pending'").get() as { c: number };
  if (count === 0) return;
  lastSentAt = Date.now();

  const admins = db.prepare("SELECT email FROM users WHERE role = 'admin' AND disabled = 0").all() as { email: string }[];
  const domain = process.env.PUBLIC_DOMAIN?.trim();
  const base = process.env.PUBLIC_URL?.trim().replace(/\/$/, '') || (domain ? `https://${domain}` : '');
  const where = base ? `${base}/settings?tab=dashboard` : 'Settings > User Management';
  // Sign-up names and emails are untrusted, so the message carries only a count.
  const text = `${count} account${count === 1 ? ' is' : 's are'} waiting for your approval in RizoticLLM.\n\nReview: ${where}`;
  const html = `<p>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n\n/, '</p><p>')}</p>`;
  for (const { email } of admins) {
    await emailService.sendMail(email, 'RizoticLLM: new sign-up waiting for approval', text, html);
  }
}

/**
 * Email the admins that someone is waiting for approval. Does nothing without
 * SMTP. Sign-up is public, so bursts are grouped into one email per 5 minutes.
 */
export function notifyAdminsOfSignup(): void {
  if (!emailService.isEnabled() || queued) return;
  const wait = Math.max(0, lastSentAt + COOLDOWN_MS - Date.now());
  queued = setTimeout(() => {
    sendNow().catch(err => console.error('[signup-notice] failed:', err));
  }, wait);
  queued.unref();
}
