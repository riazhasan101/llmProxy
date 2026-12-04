import crypto from 'crypto';
import type { Request } from 'express';

// "Sign in with Google" — OAuth 2.0 authorization-code flow (server side).
// Configure in .env:
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
//   PUBLIC_URL=https://llm.rizotic.com   (redirect URI base; must match the
//   "Authorized redirect URI" https://llm.rizotic.com/api/auth/google/callback)
// The id_token comes straight from Google's token endpoint over TLS in
// exchange for our client secret, so per OIDC §3.1.3.7 its claims can be
// trusted without fetching JWKS; we still check iss/aud/exp/email_verified.

export function googleConfigured(): boolean {
  return !!(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
}

export function publicBaseUrl(req: Request): string {
  const explicit = process.env.PUBLIC_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  const domain = process.env.PUBLIC_DOMAIN?.trim();
  if (domain && domain !== 'none' && domain !== 'off') return `https://${domain}`;
  return `${req.protocol}://${req.get('host')}`;
}

export const redirectUri = (req: Request) => `${publicBaseUrl(req)}/api/auth/google/callback`;

const STATE_TTL_MS = 10 * 60 * 1000;
const states = new Map<string, number>();

export function newState(): string {
  const now = Date.now();
  for (const [k, exp] of states) if (exp < now) states.delete(k);
  const s = crypto.randomBytes(24).toString('base64url');
  states.set(s, now + STATE_TTL_MS);
  return s;
}

/** One-time: a state can be consumed once. */
export function consumeState(state: string | undefined): boolean {
  if (!state) return false;
  const exp = states.get(state);
  states.delete(state);
  return !!exp && exp > Date.now();
}

export function authUrl(req: Request, state: string): string {
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!.trim(),
    redirect_uri: redirectUri(req),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
    access_type: 'online',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

export interface GoogleIdentity { sub: string; email: string; name?: string }

export function parseIdToken(idToken: string, clientId: string, now = Date.now()): GoogleIdentity {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('malformed id_token');
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  if (claims.iss !== 'https://accounts.google.com' && claims.iss !== 'accounts.google.com') throw new Error('bad issuer');
  if (claims.aud !== clientId) throw new Error('bad audience');
  if (typeof claims.exp !== 'number' || claims.exp * 1000 < now) throw new Error('id_token expired');
  if (claims.email_verified !== true || typeof claims.email !== 'string') throw new Error('Google email is not verified');
  return { sub: String(claims.sub), email: claims.email.toLowerCase(), name: claims.name };
}

export async function exchangeCode(req: Request, code: string): Promise<GoogleIdentity> {
  const clientId = process.env.GOOGLE_CLIENT_ID!.trim();
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!.trim(),
      redirect_uri: redirectUri(req),
      grant_type: 'authorization_code',
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Google token exchange failed (HTTP ${res.status})`);
  const body = await res.json() as { id_token?: string };
  if (!body.id_token) throw new Error('Google returned no id_token');
  return parseIdToken(body.id_token, clientId);
}

export function readCookie(req: Request, name: string): string | undefined {
  const raw = req.headers.cookie ?? '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

/** Test helper. */
export function _resetStates(): void {
  states.clear();
}
