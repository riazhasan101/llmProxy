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

/** Read (and immediately clear) auth results from `/#token=…`, `/#mfa=…`, … */
export function consumeAuthHash(): HashAuth {
  if (typeof window === 'undefined' || !window.location.hash) return {}
  const p = new URLSearchParams(window.location.hash.slice(1))
  if (!p.has('token') && !p.has('mfa') && !p.has('auth_error') && !p.has('auth_pending')) return {}
  window.history.replaceState(null, '', window.location.pathname + window.location.search)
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

