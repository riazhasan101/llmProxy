import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'path';
import { fileURLToPath } from 'url';
import { keysRouter } from './routes/keys.js';
import { modelsRouter } from './routes/models.js';
import { proxyRouter } from './routes/proxy.js';
import { responsesRouter } from './routes/responses.js';
import { fallbackRouter } from './routes/fallback.js';
import { embeddingsRouter } from './routes/embeddings.js';
import { dashboardImageGenerationRouter, imagesRouter } from './routes/images.js';
import { analyticsRouter } from './routes/analytics.js';
import { healthRouter } from './routes/health.js';
import { settingsRouter } from './routes/settings.js';
import { authRouter } from './routes/auth.js';
import { adminRouter } from './routes/admin.js';
import { userRouter } from './routes/user.js';
import { userKeysRouter } from './routes/user-keys.js';
import { requireAuth } from './middleware/requireAuth.js';
import { requireAdmin } from './middleware/requireAdmin.js';
import { createAuthRateLimiter, createProxyRateLimiter, createSignupRateLimiter } from './middleware/rateLimit.js';
import { errorHandler } from './middleware/errorHandler.js';
import { inlineScriptHashes } from './lib/csp.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const DEFAULT_DASHBOARD_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://[::1]:5173',
];

function getAllowedCorsOrigins() {
  const configuredOrigins = (process.env.DASHBOARD_ORIGINS ?? '')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);

  return new Set([...DEFAULT_DASHBOARD_ORIGINS, ...configuredOrigins]);
}

export function parseTrustProxy(raw: string | undefined): boolean | number | string {
  const v = raw?.trim();
  if (!v) return 'loopback, linklocal, uniquelocal';
  if (v === 'false' || v === '0') return false;
  if (v === 'true') return true;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}

export function createApp() {
  const app = express();
  const allowedCorsOrigins = getAllowedCorsOrigins();

  // Behind a reverse proxy (Caddy/nginx in front of https://llm.rizotic.com)
  // every request would otherwise appear to come from the proxy's IP, so the
  // per-IP rate limiter would lump all users together. By default trust
  // X-Forwarded-For only from loopback/private hops (a Docker-network proxy);
  // a client hitting the public port directly can't spoof it. Override with
  // TRUST_PROXY (express syntax: "false", a hop count, or a CIDR list).
  app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));

  // CLIENT_DIST lets embedders relocate the built dashboard (e.g. the desktop
  // app ships it in extraResources, where the __dirname-relative path can't
  // reach).
  const clientDist = process.env.CLIENT_DIST
    ? path.resolve(process.env.CLIENT_DIST)
    : path.resolve(__dirname, '../../client/dist');

  // The dashboard keeps its session token in localStorage, so a script
  // injection would leak it: only our own bundle and the hashed inline theme
  // script may run. Inline styles stay allowed for the UI library. HSTS is set
  // by the HTTPS reverse proxy; this server also runs over plain HTTP on a LAN,
  // which is why upgrade-insecure-requests is off too.
  app.use(helmet({
    hsts: false,
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", ...inlineScriptHashes(path.join(clientDist, 'index.html'))],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
      },
    },
  }));
  app.use(cors({
    origin(origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) {
      callback(null, !origin || allowedCorsOrigins.has(origin));
    },
  }));

  // Per-IP limits run before body parsing, so a flood is turned away without
  // buffering up to 10mb per request.
  app.use('/v1', createProxyRateLimiter());
  const authLimiter = createAuthRateLimiter();
  app.use('/api/auth', (req, res, next) => (req.method === 'POST' ? authLimiter(req, res, next) : next()));
  app.post('/api/auth/signup', createSignupRateLimiter());
  app.use('/api/auth', express.json({ limit: '32kb' }));

  // 10mb: code agents (OpenCode, AionUI, Qwen Code) ship very large system
  // prompts + tool schemas + repo context; 1mb cut their sessions off
  // mid-conversation with an opaque 413. (#200)
  app.use(express.json({ limit: '10mb' }));

  // Dashboard auth (#35): /api/auth/{status,setup,login} bootstrap without a
  // session; everything else under /api/* requires a logged-in dashboard user.
  // The /v1 proxy keeps its own unified-API-key auth and is NOT gated here.
  app.use('/api/auth', authRouter);

  // API routes — dashboard session required; platform admin surfaces are admin-only.
  app.use('/api/keys', requireAuth, requireAdmin, keysRouter);
  app.use('/api/models', requireAuth, requireAdmin, modelsRouter);
  app.use('/api/fallback', requireAuth, requireAdmin, fallbackRouter);
  app.use('/api/embeddings', requireAuth, requireAdmin, embeddingsRouter);
  // User-facing generation uses the dashboard session. Provider credentials
  // remain server-side; only catalog administration is admin-only.
  app.use('/api/images/generations', requireAuth, dashboardImageGenerationRouter);
  app.use('/api/images', requireAuth, requireAdmin, imagesRouter);
  app.use('/api/analytics', requireAuth, analyticsRouter);
  app.use('/api/health', requireAuth, requireAdmin, healthRouter);
  app.use('/api/settings', requireAuth, requireAdmin, settingsRouter);
  app.use('/api/admin', requireAuth, adminRouter);
  app.use('/api/user', requireAuth, userRouter);
  app.use('/api/user-keys', requireAuth, userKeysRouter);

  // OpenAI-compatible proxy. Its per-IP rate limiter (#35 item #6) is mounted
  // above, before body parsing. Tune via PROXY_RATE_LIMIT_RPM; 0 disables it.
  app.use('/v1', proxyRouter);
  // OpenAI Responses API shim (Codex CLI requires wire_api="responses"; see #96)
  app.use('/v1', responsesRouter);

  // Health check
  app.get('/api/ping', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // Error handler (for API routes)
  app.use(errorHandler);

  // Serve client static files (after API error handler).
  app.use(express.static(clientDist));
  // Dot-folders are skipped above; Android reads /.well-known/assetlinks.json
  // to trust the app in android/.
  app.use('/.well-known', express.static(path.join(clientDist, '.well-known')));
  // SPA fallback — serve index.html for non-API routes
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/v1/')) {
      next();
      return;
    }
    res.sendFile(path.join(clientDist, 'index.html'));
  });

  return app;
}

