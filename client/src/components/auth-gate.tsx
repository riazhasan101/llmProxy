import { useEffect, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch, setToken, UNAUTHORIZED_EVENT } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface AuthStatus {
  needsSetup: boolean
  authenticated: boolean
  email: string | null
}

interface AuthResponse {
  token?: string
  email?: string
  message?: string
  pending?: boolean
  error?: { message: string; type: string }
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm">{children}</div>
    </div>
  )
}

function AuthForm({ mode, onAuthed }: { mode: 'setup' | 'login' | 'signup'; onAuthed: () => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [mobile, setMobile] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [busy, setBusy] = useState(false)

  const isSetup = mode === 'setup'
  const [isSignup, setIsSignup] = useState(mode === 'signup')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setSuccess('')
    try {
      const endpoint = isSetup ? '/api/auth/setup' : isSignup ? '/api/auth/signup' : '/api/auth/login'
      const body = isSignup
        ? { email, password, name, mobile }
        : { email, password }

      const res = await apiFetch<AuthResponse>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      })

      if (res.pending || (!res.token && res.message)) {
        setSuccess(res.message || 'Wait for Approval. Your account is pending administrator review.')
        setPassword('')
        return
      }

      if (res.token) {
        setToken(res.token)
        onAuthed()
      }
    } catch (err) {
      const msg = (err as Error).message
      setError(msg)
      if (/pending|Wait for Approval/i.test(msg)) {
        setSuccess(msg)
        setError('')
      }
    } finally {
      setBusy(false)
    }
  }

  if (success) {
    return (
      <Centered>
        <div className="mb-6 flex items-center gap-2">
          <span className="inline-block size-2 rounded-full bg-foreground" />
          <span className="font-semibold tracking-tight text-sm">RizoticLLM</span>
        </div>
        <div className="rounded-3xl border bg-card p-6 text-center space-y-3">
          <h1 className="text-base font-medium">Wait for Approval</h1>
          <p className="text-xs text-muted-foreground leading-relaxed">{success}</p>
          <p className="text-xs text-muted-foreground">
            An administrator will review your registration and assign API access. You can sign in after approval.
          </p>
          <Button
            className="w-full mt-2"
            variant="outline"
            onClick={() => {
              setSuccess('')
              setIsSignup(false)
              setName('')
              setMobile('')
            }}
          >
            Back to sign in
          </Button>
        </div>
      </Centered>
    )
  }

  return (
    <Centered>
      <div className="mb-6 flex items-center gap-2">
        <span className="inline-block size-2 rounded-full bg-foreground" />
        <span className="font-semibold tracking-tight text-sm">RizoticLLM</span>
      </div>
      <div className="rounded-3xl border bg-card p-6">
        <h1 className="text-base font-medium">{isSetup ? 'Create admin account' : isSignup ? 'Sign up' : 'Sign in'}</h1>
        <p className="text-xs text-muted-foreground mt-1 mb-4">
          {isSetup
            ? 'Set the email and password for the administrator account.'
            : isSignup
              ? 'Register with your name, email, and mobile. Access starts after admin approval.'
              : 'Sign in to your approved account.'}
        </p>
        <form onSubmit={submit} className="space-y-3">
          {isSignup && (
            <>
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="auth-name">Full name</Label>
                <Input
                  id="auth-name"
                  type="text"
                  autoComplete="name"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="Your name"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="auth-mobile">Mobile number</Label>
                <Input
                  id="auth-mobile"
                  type="tel"
                  autoComplete="tel"
                  value={mobile}
                  onChange={e => setMobile(e.target.value)}
                  placeholder="+8801XXXXXXXXX"
                  required
                />
              </div>
            </>
          )}
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="auth-email">Email</Label>
            <Input
              id="auth-email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="you@example.com"
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="auth-password">Password</Label>
            <Input
              id="auth-password"
              type="password"
              autoComplete={isSetup || isSignup ? 'new-password' : 'current-password'}
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder={isSetup || isSignup ? 'at least 8 characters' : 'your password'}
              required
            />
          </div>
          {error && <p className="text-destructive text-xs">{error}</p>}
          <Button
            type="submit"
            className="w-full"
            disabled={
              busy ||
              !email ||
              !password ||
              (isSignup && (!name.trim() || !mobile.trim()))
            }
          >
            {busy
              ? (isSetup ? 'Creating…' : isSignup ? 'Signing up…' : 'Signing in…')
              : isSetup ? 'Create account' : isSignup ? 'Sign up' : 'Sign in'}
          </Button>
          {!isSetup && (
            <>
              <button
                type="button"
                className="w-full text-[11px] text-muted-foreground hover:text-foreground mt-2"
                onClick={() => {
                  setIsSignup(!isSignup)
                  setError('')
                  setSuccess('')
                }}
              >
                {isSignup ? 'Already have an account? Sign in' : "Don't have an account? Sign up"}
              </button>
              {!isSignup && (
                <button
                  type="button"
                  className="mt-2 w-full text-sm text-muted-foreground hover:text-foreground"
                  onClick={async () => {
                    const emailPrompt = window.prompt('Enter your email for password reset:')
                    if (!emailPrompt) return
                    const newPass = window.prompt('Enter new password (min 8 chars):')
                    if (!newPass) return
                    try {
                      await apiFetch('/api/auth/reset-password', {
                        method: 'POST',
                        body: JSON.stringify({ email: emailPrompt, newPassword: newPass }),
                      })
                      alert('Password reset successful. You can now log in.')
                    } catch (e) {
                      alert('Password reset failed: ' + (e as Error).message)
                    }
                  }}
                >
                  Forgot password?
                </button>
              )}
            </>
          )}
        </form>
      </div>
    </Centered>
  )
}

export function AuthGate({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const { data, isLoading, isError, refetch } = useQuery<AuthStatus>({
    queryKey: ['auth-status'],
    queryFn: () => apiFetch('/api/auth/status'),
    retry: false,
  })

  useEffect(() => {
    const handler = () => { refetch() }
    window.addEventListener(UNAUTHORIZED_EVENT, handler)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, handler)
  }, [refetch])

  function onAuthed() {
    queryClient.invalidateQueries()
    refetch()
  }

  if (isLoading) return <Centered><p className="text-sm text-muted-foreground text-center">Loading…</p></Centered>
  if (isError || !data) {
    return (
      <Centered>
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">
          Can't reach the server. Make sure the backend is running (<code className="font-mono">npm run dev</code>).
        </div>
      </Centered>
    )
  }

  if (data.needsSetup) return <AuthForm mode="setup" onAuthed={onAuthed} />
  if (!data.authenticated) return <AuthForm mode="login" onAuthed={onAuthed} />

  return <>{children}</>
}
