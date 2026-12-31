import { Router } from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  userCount,
  createUser,
  verifyCredentials,
  createSession,
  validateSession,
  deleteSession,
  getUserStatus,
  changePassword,
  changeEmail,
  resetPassword,
  revokeOtherSessions,
} from '../services/auth.js';
import { getDb } from '../db/index.js';
import {
  mfaMethods, issueLoginTicket, peekTicket, redeemTicket, sendEmailCode, verifyEmailCode,
  beginTotpSetup, confirmTotpSetup, disableTotp, verifyTotp, useRecoveryCode, regenerateRecoveryCodes,
  setEmail2fa, securityStatus, smtpConfigured, type MfaMethod,
} from '../services/mfa.js';
import { AttemptLimiter } from '../lib/attempt-limiter.js';
import { notifyAdminsOfSignup } from '../services/signup-notice.js';
import crypto from 'crypto';
import {
  googleConfigured, newState, consumeState, authUrl, exchangeCode, readCookie, publicBaseUrl,
} from '../services/google-auth.js';

export const authRouter = Router();

const credentialsSchema = z.object({
  email: z.string().email('A valid email is required'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
});

const signupSchema = credentialsSchema.extend({
  name: z.string().min(1, 'Name is required').max(120),
  mobile: z.string().min(6, 'Mobile number is required').max(30),
});

const LOCKOUT_MS = 15 * 60 * 1000;
// Five tries per account from one address. Locking the account itself that
// early would let anyone who knows an email keep its owner out, so the
// account-wide lock is much higher and only stops guessing from many addresses.
const failuresByClient = new AttemptLimiter(5, LOCKOUT_MS);
const failuresByAccount = new AttemptLimiter(100, LOCKOUT_MS);

const clientKey = (req: Request, email: string) => `${req.ip ?? 'unknown'}|${email.toLowerCase()}`;

function isLockedOut(req: Request, email: string): boolean {
  return failuresByClient.isLocked(clientKey(req, email)) || failuresByAccount.isLocked(email.toLowerCase());
}
function recordFailure(req: Request, email: string): void {
  failuresByClient.fail(clientKey(req, email));
  failuresByAccount.fail(email.toLowerCase());
}
function clearFailures(req: Request, email: string): void {
  failuresByClient.clear(clientKey(req, email));
  failuresByAccount.clear(email.toLowerCase());
}

function bearer(req: Request): string | undefined {
  return req.headers.authorization?.replace(/^Bearer\s+/i, '')
    ?? (req.headers['x-dashboard-token'] as string | undefined);
}

authRouter.get('/status', (req: Request, res: Response) => {
  const session = validateSession(bearer(req));
  res.json({
    needsSetup: userCount() === 0,
    authenticated: !!session,
    email: session?.email ?? null,
    providers: { google: googleConfigured(), emailCodes: smtpConfigured() },
  });
});

authRouter.post('/setup', (req: Request, res: Response) => {
  if (userCount() > 0) {
    res.status(409).json({ error: { message: 'Setup already completed. Use login instead.', type: 'setup_complete' } });
    return;
  }
  const parsed = credentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { message: parsed.error.errors.map(e => e.message).join(', ') } });
    return;
  }
  const user = createUser(parsed.data.email, parsed.data.password, 'approved', {
    name: 'Admin',
  });
  const token = createSession(user.userId);
  res.status(201).json({ token, email: user.email });
});

authRouter.post('/signup', (req: Request, res: Response) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { message: parsed.error.errors.map((e: any) => e.message).join(', ') } });
    return;
  }
  try {
    const user = createUser(parsed.data.email, parsed.data.password, 'pending', {
      name: parsed.data.name,
      mobile: parsed.data.mobile,
    });
    notifyAdminsOfSignup();
    res.status(201).json({
      email: user.email,
      pending: true,
      message: 'Wait for Approval. Your account has been created and is pending administrator review. You will be able to sign in once approved.',
    });
  } catch (err: any) {
    if (err.code === 'email_taken') {
      res.status(409).json({ error: { message: 'An account with that email already exists', type: 'email_taken' } });
    } else if (err.code === 'identity_blocked') {
      res.status(403).json({
        error: {
          message: 'This email or mobile number is permanently blocked and cannot register.',
          type: 'identity_blocked',
        },
      });
    } else {
      console.error('[auth] signup failed:', err);
      res.status(500).json({ error: { message: 'Signup failed' } });
    }
  }
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(200),
});

authRouter.post('/change-password', (req: Request, res: Response) => {
  const token = bearer(req);
  const session = validateSession(token);
  if (!session) {
    res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });
    return;
  }
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { message: parsed.error.errors.map(e => e.message).join(', ') } });
    return;
  }
  if (isLockedOut(req, session.email)) {
    res.status(429).json({ error: { message: 'Too many failed attempts. Try again later.', type: 'rate_limit_error' } });
    return;
  }
  try {
    changePassword(session.userId, parsed.data.currentPassword, parsed.data.newPassword, token);
    clearFailures(req, session.email);
    res.json({ success: true });
  } catch (err: any) {
    if (err.code === 'bad_password') {
      recordFailure(req, session.email);
      res.status(400).json({ error: { message: err.message, type: 'bad_password' } });
      return;
    }
    res.status(500).json({ error: { message: 'Could not change password' } });
  }
});

const changeEmailSchema = z.object({
  currentPassword: z.string().min(1),
  newEmail: z.string().email('Enter a valid email address'),
});

authRouter.post('/change-email', (req: Request, res: Response) => {
  const session = validateSession(bearer(req));
  if (!session) {
    res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });
    return;
  }
  const parsed = changeEmailSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { message: parsed.error.errors.map(e => e.message).join(', ') } });
    return;
  }
  if (isLockedOut(req, session.email)) {
    res.status(429).json({ error: { message: 'Too many failed attempts. Try again later.', type: 'rate_limit_error' } });
    return;
  }
  try {
    const email = changeEmail(session.userId, parsed.data.currentPassword, parsed.data.newEmail);
    clearFailures(req, session.email);
    res.json({ success: true, email });
  } catch (err: any) {
    if (err.code === 'bad_password') {
      recordFailure(req, session.email);
      res.status(400).json({ error: { message: err.message, type: 'bad_password' } });
      return;
    }
    if (err.code === 'email_taken') {
      res.status(409).json({ error: { message: err.message, type: 'email_taken' } });
      return;
    }
    res.status(500).json({ error: { message: 'Could not change email' } });
  }
});

authRouter.post('/login', async (req: Request, res: Response) => {
  const parsed = credentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { message: parsed.error.errors.map(e => e.message).join(', ') } });
    return;
  }
  const { email, password } = parsed.data;

  if (isLockedOut(req, email)) {
    res.status(429).json({ error: { message: 'Too many failed attempts. Try again later.', type: 'rate_limit_error' } });
    return;
  }

  const user = verifyCredentials(email, password);
  if (!user) {
    recordFailure(req, email);
    res.status(401).json({ error: { message: 'Invalid email or password', type: 'authentication_error' } });
    return;
  }

  const userStatus = getUserStatus(email);
  if (userStatus && userStatus.status === 'pending') {
    res.status(403).json({
      error: {
        message: 'Wait for Approval. Your account is pending administrator review.',
        type: 'account_pending',
      },
    });
    return;
  }

  if (userStatus && userStatus.status === 'declined') {
    res.status(403).json({
      error: {
        message: 'Your account has been declined. Please contact the administrator.',
        type: 'account_declined',
      },
    });
    return;
  }

  if (userStatus?.disabled) {
    res.status(403).json({
      error: { message: 'Your account is disabled. Please contact the administrator.', type: 'account_disabled' },
    });
    return;
  }

  clearFailures(req, email);
  const methods = mfaMethods(user.userId);
  if (methods.length > 0) {
    const ticket = issueLoginTicket(user.userId);
    // Email-only 2FA: send the code right away so the user has it.
    let emailSent = false;
    if (methods.length === 1 && methods[0] === 'email') {
      emailSent = (await sendEmailCode(user.userId, 'login')) === 'sent';
    }
    res.json({ mfaRequired: true, ticket, methods, emailSent, email: user.email });
    return;
  }
  const token = createSession(user.userId);
  res.json({ token, email: user.email });
});

// ---- second factor --------------------------------------------------------

const mfaSchema = z.object({
  ticket: z.string().min(10),
  method: z.enum(['totp', 'recovery', 'email']),
  code: z.string().min(4).max(20),
});

authRouter.post('/login/mfa', (req: Request, res: Response) => {
  const parsed = mfaSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { message: 'Enter the code' } });
    return;
  }
  const result = redeemTicket(parsed.data.ticket, parsed.data.method as MfaMethod, parsed.data.code);
  if (result === 'locked') {
    res.status(429).json({ error: { message: 'Too many wrong codes. Try again in 15 minutes.', type: 'rate_limit_error' } });
    return;
  }
  if (result === 'expired') {
    res.status(401).json({ error: { message: 'This sign-in expired. Start again with your password.', type: 'mfa_expired' } });
    return;
  }
  if (result === 'invalid') {
    res.status(401).json({ error: { message: 'That code is not valid', type: 'mfa_invalid' } });
    return;
  }
  const email = (getDb().prepare('SELECT email FROM users WHERE id = ?').get(result) as { email: string }).email;
  res.json({ token: createSession(result), email });
});

authRouter.post('/login/mfa/email', async (req: Request, res: Response) => {
  const userId = peekTicket(req.body?.ticket);
  if (userId === null) {
    res.status(401).json({ error: { message: 'This sign-in expired. Start again with your password.', type: 'mfa_expired' } });
    return;
  }
  if (!mfaMethods(userId).includes('email')) {
    res.status(400).json({ error: { message: 'Email codes are not enabled for this account' } });
    return;
  }
  const r = await sendEmailCode(userId, 'login');
  if (r === 'throttled') {
    res.status(429).json({ error: { message: 'A code was just sent. Wait a minute before asking again.' } });
    return;
  }
  if (r === 'failed') {
    res.status(502).json({ error: { message: 'Could not send the email. Use your authenticator app or a recovery code.' } });
    return;
  }
  res.json({ success: true });
});

// ---- forgot password (emailed code) ---------------------------------------

const forgotLimiter = new Map<string, number>();

authRouter.post('/forgot-password', async (req: Request, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!smtpConfigured()) {
    res.status(503).json({
      error: {
        message: 'Email is not configured on this server, so password reset by email is unavailable. '
          + 'Ask the administrator (server command: docker compose exec rizoticllm node server/dist/scripts/reset-password.js <email>).',
        type: 'smtp_disabled',
      },
    });
    return;
  }
  // Same answer whether or not the account exists (no account enumeration).
  const generic = { success: true, message: 'If that account exists, a reset code was sent to it.' };
  const last = forgotLimiter.get(email) ?? 0;
  if (!email || Date.now() - last < 45_000) {
    res.json(generic);
    return;
  }
  if (forgotLimiter.size >= 10_000) {
    for (const [k, at] of forgotLimiter) if (Date.now() - at >= 45_000) forgotLimiter.delete(k);
  }
  forgotLimiter.set(email, Date.now());
  const user = getDb().prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: number } | undefined;
  if (user) await sendEmailCode(user.id, 'reset');
  res.json(generic);
});

const resetSchema = z.object({
  email: z.string().email(),
  code: z.string().min(6).max(10),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(200),
  // Required when the account has an authenticator app: email alone must not
  // be enough to take over a 2FA-protected account.
  totpCode: z.string().optional(),
});

authRouter.post('/reset-password', (req: Request, res: Response) => {
  const parsed = resetSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { message: parsed.error.errors.map(e => e.message).join(', ') } });
    return;
  }
  const { email, code, newPassword, totpCode } = parsed.data;
  const normalized = email.trim().toLowerCase();
  if (isLockedOut(req, normalized)) {
    res.status(429).json({ error: { message: 'Too many failed attempts. Try again later.', type: 'rate_limit_error' } });
    return;
  }
  const user = getDb().prepare('SELECT id, totp_enabled FROM users WHERE email = ?').get(normalized) as { id: number; totp_enabled: number } | undefined;
  const bad = () => {
    recordFailure(req, normalized);
    res.status(400).json({ error: { message: 'The code is invalid or expired', type: 'reset_invalid' } });
  };
  if (!user) return bad();
  if (user.totp_enabled) {
    if (!totpCode) {
      res.status(400).json({ error: { message: 'This account uses an authenticator app — enter its 6-digit code (or a recovery code) too.', type: 'totp_required' } });
      return;
    }
    if (!verifyTotp(user.id, totpCode) && !useRecoveryCode(user.id, totpCode)) return bad();
  }
  if (!verifyEmailCode(user.id, 'reset', code)) return bad();
  resetPassword(normalized, newPassword);
  revokeOtherSessions(user.id);
  clearFailures(req, normalized);
  res.json({ success: true });
});

authRouter.post('/logout', (req: Request, res: Response) => {
  deleteSession(bearer(req));
  res.json({ success: true });
});

authRouter.get('/me', (req: Request, res: Response) => {
  const session = validateSession(bearer(req));
  if (!session) {
    res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });
    return;
  }
  res.json({ email: session.email });
});

// ---- security settings (logged-in) ----------------------------------------

function sessionOr401(req: Request, res: Response) {
  const session = validateSession(bearer(req));
  if (!session) {
    res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });
    return null;
  }
  return session;
}

/** Re-check the password for sensitive changes (counts toward lockout). */
function passwordOk(req: Request, email: string, password: unknown, res: Response): boolean {
  if (isLockedOut(req, email)) {
    res.status(429).json({ error: { message: 'Too many failed attempts. Try again later.', type: 'rate_limit_error' } });
    return false;
  }
  if (typeof password !== 'string' || !verifyCredentials(email, password)) {
    recordFailure(req, email);
    res.status(400).json({ error: { message: 'Current password is incorrect', type: 'bad_password' } });
    return false;
  }
  clearFailures(req, email);
  return true;
}

authRouter.get('/security', (req: Request, res: Response) => {
  const s = sessionOr401(req, res);
  if (!s) return;
  res.json({ ...securityStatus(s.userId), googleConfigured: googleConfigured() });
});

authRouter.post('/2fa/totp/setup', (req: Request, res: Response) => {
  const s = sessionOr401(req, res);
  if (!s || !passwordOk(req, s.email, req.body?.currentPassword, res)) return;
  res.json(beginTotpSetup(s.userId));
});

authRouter.post('/2fa/totp/enable', (req: Request, res: Response) => {
  const s = sessionOr401(req, res);
  if (!s) return;
  const codes = confirmTotpSetup(s.userId, String(req.body?.code ?? ''));
  if (!codes) {
    res.status(400).json({ error: { message: 'That code did not match. Check the time on your phone and try the newest code.' } });
    return;
  }
  res.json({ success: true, recoveryCodes: codes });
});

authRouter.post('/2fa/totp/disable', (req: Request, res: Response) => {
  const s = sessionOr401(req, res);
  if (!s || !passwordOk(req, s.email, req.body?.currentPassword, res)) return;
  disableTotp(s.userId);
  res.json({ success: true });
});

authRouter.post('/2fa/recovery/regenerate', (req: Request, res: Response) => {
  const s = sessionOr401(req, res);
  if (!s || !passwordOk(req, s.email, req.body?.currentPassword, res)) return;
  if (!securityStatus(s.userId).totpEnabled) {
    res.status(400).json({ error: { message: 'Turn on the authenticator app first' } });
    return;
  }
  res.json({ recoveryCodes: regenerateRecoveryCodes(s.userId) });
});

// Turning email codes on proves the mailbox works: send a code, then confirm.
authRouter.post('/2fa/email/send-code', async (req: Request, res: Response) => {
  const s = sessionOr401(req, res);
  if (!s) return;
  if (!smtpConfigured()) {
    res.status(503).json({ error: { message: 'Email (SMTP) is not configured on this server', type: 'smtp_disabled' } });
    return;
  }
  const r = await sendEmailCode(s.userId, 'verify');
  if (r !== 'sent') {
    res.status(r === 'throttled' ? 429 : 502).json({ error: { message: r === 'throttled' ? 'Wait a minute before asking again.' : 'Could not send the email' } });
    return;
  }
  res.json({ success: true });
});

authRouter.post('/2fa/email', (req: Request, res: Response) => {
  const s = sessionOr401(req, res);
  if (!s || !passwordOk(req, s.email, req.body?.currentPassword, res)) return;
  const enabled = req.body?.enabled === true;
  if (enabled) {
    if (!smtpConfigured()) {
      res.status(503).json({ error: { message: 'Email (SMTP) is not configured on this server', type: 'smtp_disabled' } });
      return;
    }
    if (!verifyEmailCode(s.userId, 'verify', String(req.body?.code ?? ''))) {
      res.status(400).json({ error: { message: 'The email code is invalid or expired' } });
      return;
    }
  }
  setEmail2fa(s.userId, enabled);
  res.json({ success: true, email2fa: enabled });
});

// ---- Sign in with Google ----------------------------------------------------

const GSTATE_COOKIE = 'rz_gstate';

function finish(res: Response, params: Record<string, string>): void {
  // Hand the result to the SPA in the URL fragment (never sent to servers or
  // logged); the dashboard reads it and immediately clears it.
  res.redirect(302, `/#${new URLSearchParams(params)}`);
}

authRouter.get('/google/start', (req: Request, res: Response) => {
  if (!googleConfigured()) {
    finish(res, { auth_error: 'Google sign-in is not configured on this server' });
    return;
  }
  const state = newState();
  const secure = publicBaseUrl(req).startsWith('https://');
  res.setHeader('Set-Cookie',
    `${GSTATE_COOKIE}=${state}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=600${secure ? '; Secure' : ''}`);
  res.redirect(302, authUrl(req, state));
});

authRouter.get('/google/callback', async (req: Request, res: Response) => {
  const state = typeof req.query.state === 'string' ? req.query.state : undefined;
  const code = typeof req.query.code === 'string' ? req.query.code : undefined;
  res.setHeader('Set-Cookie', `${GSTATE_COOKIE}=; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=0`);

  if (!googleConfigured()) return finish(res, { auth_error: 'Google sign-in is not configured' });
  if (req.query.error) return finish(res, { auth_error: 'Google sign-in was cancelled' });
  // State must match BOTH the server copy and this browser's cookie (CSRF /
  // login-fixation protection).
  if (!state || readCookie(req, GSTATE_COOKIE) !== state || !consumeState(state) || !code) {
    return finish(res, { auth_error: 'Sign-in link expired. Please try again.' });
  }

  let identity;
  try {
    identity = await exchangeCode(req, code);
  } catch (err: any) {
    console.warn('[auth] Google sign-in failed:', err?.message ?? err);
    return finish(res, { auth_error: 'Google sign-in failed. Please try again.' });
  }

  type Row = { id: number; email: string; google_sub: string | null };
  const db = getDb();
  let user: Row | undefined = db.prepare('SELECT id, email, google_sub FROM users WHERE google_sub = ?').get(identity.sub) as Row | undefined;
  if (!user) {
    user = db.prepare('SELECT id, email, google_sub FROM users WHERE email = ?').get(identity.email) as Row | undefined;
    if (user && user.google_sub && user.google_sub !== identity.sub) {
      return finish(res, { auth_error: 'This email is linked to a different Google account.' });
    }
    if (user) db.prepare('UPDATE users SET google_sub = ? WHERE id = ?').run(identity.sub, user.id);
  }

  if (!user) {
    // New person: same rule as email sign-up — account waits for admin approval.
    try {
      const created = createUser(identity.email, crypto.randomBytes(24).toString('base64url'), 'pending', {
        name: identity.name ?? identity.email.split('@')[0],
      });
      db.prepare('UPDATE users SET google_sub = ? WHERE id = ?').run(identity.sub, created.userId);
      notifyAdminsOfSignup();
    } catch (err: any) {
      if (err?.code === 'identity_blocked') return finish(res, { auth_error: 'This account is blocked.' });
      return finish(res, { auth_error: 'Could not create the account.' });
    }
    return finish(res, { auth_pending: 'Wait for Approval. Your account was created with Google and is pending administrator review.' });
  }

  const status = getUserStatus(user.email);
  if (status?.status === 'pending') return finish(res, { auth_pending: 'Wait for Approval. Your account is pending administrator review.' });
  if (status?.status === 'declined') return finish(res, { auth_error: 'Your account has been declined. Please contact the administrator.' });
  if (status?.disabled) return finish(res, { auth_error: 'Your account is disabled. Please contact the administrator.' });

  // Google proves the email, not the second factor: 2FA still applies.
  const methods = mfaMethods(user.id);
  if (methods.length > 0) {
    const ticket = issueLoginTicket(user.id);
    if (methods.length === 1 && methods[0] === 'email') await sendEmailCode(user.id, 'login');
    return finish(res, { mfa: ticket, methods: methods.join(','), email: user.email });
  }
  finish(res, { token: createSession(user.id) });
});
