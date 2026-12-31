import { setToken } from '@/lib/api'

export type MfaMethod = 'totp' | 'recovery' | 'email'

export interface MfaChallenge {
  ticket: string
  methods: MfaMethod[]
  email?: string
  emailSent?: boolean
}

/** Result handed back by the server's Google callback in the URL fragment. */
export interface HashAuth {
  mfa?: MfaChallenge
  error?: string
  pending?: string
}

const GOOGLE_PENDING_KEY = 'rizoticllm_google_signin'

/** Remember that this tab started a Google sign-in. */
export function markGoogleSignIn(): void {
  try { sessionStorage.setItem(GOOGLE_PENDING_KEY, '1') } catch { /* ignore */ }
}

function takeGoogleSignIn(): boolean {
  try {
    const started = sessionStorage.getItem(GOOGLE_PENDING_KEY) === '1'
    sessionStorage.removeItem(GOOGLE_PENDING_KEY)
    return started
  } catch {
    return false
  }
}

/** Read (and immediately clear) auth results from `/#token=…`, `/#mfa=…`, … */
export function consumeAuthHash(): HashAuth {
  if (typeof window === 'undefined' || !window.location.hash) return {}
  const p = new URLSearchParams(window.location.hash.slice(1))
  if (!p.has('token') && !p.has('mfa') && !p.has('auth_error') && !p.has('auth_pending')) return {}
  window.history.replaceState(null, '', window.location.pathname + window.location.search)
  // Only accept a sign-in this tab asked for. Otherwise a crafted link could
  // sign the visitor in to somebody else's account.
  if (!takeGoogleSignIn()) return {}
  const token = p.get('token')
  if (token) setToken(token)
  const mfa = p.get('mfa')
  return {
    mfa: mfa ? {
      ticket: mfa,
      methods: (p.get('methods') ?? 'totp').split(',') as MfaMethod[],
      email: p.get('email') ?? undefined,
      emailSent: (p.get('methods') ?? '') === 'email',
    } : undefined,
    error: p.get('auth_error') ?? undefined,
    pending: p.get('auth_pending') ?? undefined,
  }
}

