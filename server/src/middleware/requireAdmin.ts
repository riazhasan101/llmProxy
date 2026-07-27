import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/index.js';

/** Require an authenticated dashboard session belonging to an admin user. */
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const session = (req as Request & { user?: { userId: number; email: string } }).user;
  if (!session) {
    res.status(401).json({ error: { message: 'Authentication required', type: 'authentication_error' } });
    return;
  }

  const row = getDb().prepare('SELECT role FROM users WHERE id = ?').get(session.userId) as { role: string } | undefined;
  if (!row || row.role !== 'admin') {
    res.status(403).json({ error: { message: 'Admin privileges required', type: 'permission_error' } });
    return;
  }

  next();
}
