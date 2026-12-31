import type { Request, Response, NextFunction } from 'express';

export function errorHandler(err: Error, _req: Request, res: Response, next: NextFunction) {
  console.error('[Error]', err.message);

  if (res.headersSent) return next(err);

  const status = (err as any).status ?? 500;
  res.status(status).json({
    error: {
      // Internal failures can carry SQL, paths or upstream details: log only.
      message: status >= 500 ? 'Internal server error' : err.message,
      type: status >= 500 ? 'server_error' : err.name ?? 'invalid_request_error',
    },
  });
}

