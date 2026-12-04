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
} from '../services/auth.js';

export const authRouter = Router();

const credentialsSchema = z.object({
  email: z.string().email('A valid email is required'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

const signupSchema = credentialsSchema.extend({
  name: z.string().min(1, 'Name is required').max(120),
  mobile: z.string().min(6, 'Mobile number is required').max(30),
});

const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const attempts = new Map<string, { count: number; lockedUntil: number }>();

function isLockedOut(email: string): boolean {
  const a = attempts.get(email.toLowerCase());
  return !!a && a.lockedUntil > Date.now();
}
function recordFailure(email: string): void {
  const key = email.toLowerCase();
  const a = attempts.get(key) ?? { count: 0, lockedUntil: 0 };
  a.count++;
  if (a.count >= MAX_ATTEMPTS) {
    a.lockedUntil = Date.now() + LOCKOUT_MS;
    a.count = 0;
  }
  attempts.set(key, a);
}
function clearFailures(email: string): void {
  attempts.delete(email.toLowerCase());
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

// Public password reset used to let ANYONE set a new password for any email
// (incl. the admin) with no proof of ownership. It is disabled: change the
// password while logged in, or reset it on the server with
//   docker compose exec rizoticllm node server/dist/scripts/reset-password.js <email>
authRouter.post('/reset-password', (_req: Request, res: Response) => {
  res.status(403).json({
    error: {
      message: 'Password reset by email is disabled for security. Ask the administrator to reset it, '
        + 'or (admin) run on the server: docker compose exec rizoticllm node server/dist/scripts/reset-password.js <email>',
      type: 'reset_disabled',
    },
  });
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
  if (isLockedOut(session.email)) {
    res.status(429).json({ error: { message: 'Too many failed attempts. Try again later.', type: 'rate_limit_error' } });
    return;
  }
  try {
    changePassword(session.userId, parsed.data.currentPassword, parsed.data.newPassword, token);
    clearFailures(session.email);
    res.json({ success: true });
  } catch (err: any) {
    if (err.code === 'bad_password') {
      recordFailure(session.email);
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
  if (isLockedOut(session.email)) {
    res.status(429).json({ error: { message: 'Too many failed attempts. Try again later.', type: 'rate_limit_error' } });
    return;
  }
  try {
    const email = changeEmail(session.userId, parsed.data.currentPassword, parsed.data.newEmail);
    clearFailures(session.email);
    res.json({ success: true, email });
  } catch (err: any) {
    if (err.code === 'bad_password') {
      recordFailure(session.email);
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

authRouter.post('/login', (req: Request, res: Response) => {
  const parsed = credentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: { message: parsed.error.errors.map(e => e.message).join(', ') } });
    return;
  }
  const { email, password } = parsed.data;

  if (isLockedOut(email)) {
    res.status(429).json({ error: { message: 'Too many failed attempts. Try again later.', type: 'rate_limit_error' } });
    return;
  }

  const user = verifyCredentials(email, password);
  if (!user) {
    recordFailure(email);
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

  clearFailures(email);
  const token = createSession(user.userId);
  res.json({ token, email: user.email });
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
