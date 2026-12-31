import { useState } from 'react'
import { apiFetch, setToken } from '@/lib/api'
import { markGoogleSignIn, type MfaChallenge, type MfaMethod } from '@/lib/auth-hash'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const METHOD_LABEL: Record<MfaMethod, string> = {
  totp: 'Authenticator app',
  email: 'Email code',
  recovery: 'Recovery code',
}

export function MfaStep({ challenge, onAuthed, onCancel }: {
  challenge: MfaChallenge
  onAuthed: () => void
  onCancel: () => void
}) {
  const [method, setMethod] = useState<MfaMethod>(challenge.methods[0])
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState(challenge.emailSent ? `We emailed a 6-digit code to ${challenge.email ?? 'your inbox'}.` : '')
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const r = await apiFetch<{ token: string }>('/api/auth/login/mfa', {
        method: 'POST',
        body: JSON.stringify({ ticket: challenge.ticket, method, code }),
      })
      setToken(r.token)
      onAuthed()
    } catch (err) {
      const msg = (err as Error).message
      setError(msg)
      if (/expired/i.test(msg)) setTimeout(onCancel, 1500)
    } finally {
      setBusy(false)
    }
  }

  async function sendEmail() {
    setError('')
    setInfo('')
    try {
      await apiFetch('/api/auth/login/mfa/email', { method: 'POST', body: JSON.stringify({ ticket: challenge.ticket }) })
      setMethod('email')
      setInfo(`We emailed a 6-digit code to ${challenge.email ?? 'your inbox'}.`)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <div>
        <h1 className="text-base font-medium">Two-step verification</h1>
        <p className="text-xs text-muted-foreground mt-1">
          {method === 'totp' && 'Enter the 6-digit code from your authenticator app.'}
          {method === 'email' && 'Enter the 6-digit code we emailed you.'}
          {method === 'recovery' && 'Enter one of your recovery codes (each works once).'}
        </p>
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs" htmlFor="mfa-code">{METHOD_LABEL[method]}</Label>
        <Input
          id="mfa-code"
          autoFocus
          inputMode={method === 'recovery' ? 'text' : 'numeric'}
          autoComplete="one-time-code"
          value={code}
          onChange={e => setCode(e.target.value)}
          placeholder={method === 'recovery' ? 'xxxx-xxxx' : '123456'}
          required
        />
      </div>
      {info && <p className="text-xs text-muted-foreground">{info}</p>}
      {error && <p className="text-destructive text-xs">{error}</p>}
      <Button type="submit" className="w-full" disabled={busy || !code}>{busy ? 'Checking…' : 'Verify'}</Button>
      <div className="flex flex-wrap gap-x-3 gap-y-1 justify-center text-[11px] text-muted-foreground">
        {challenge.methods.filter(m => m !== method).map(m => (
          <button key={m} type="button" className="hover:text-foreground"
            onClick={() => { setCode(''); setError(''); if (m === 'email') sendEmail(); else setMethod(m) }}>
            {m === 'email' ? 'Email me a code' : `Use ${METHOD_LABEL[m].toLowerCase()}`}
          </button>
        ))}
        {method === 'email' && (
          <button type="button" className="hover:text-foreground" onClick={sendEmail}>Resend email</button>
        )}
        <button type="button" className="hover:text-foreground" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}

export function ForgotPassword({ emailCodes, onBack }: { emailCodes: boolean; onBack: () => void }) {
  const [stage, setStage] = useState<'ask' | 'reset' | 'done'>('ask')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [needTotp, setNeedTotp] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (!emailCodes) {
    return (
      <div className="space-y-3">
        <h1 className="text-base font-medium">Reset password</h1>
        <p className="text-xs text-muted-foreground leading-relaxed">
          Email isn't set up on this server, so resets go through the administrator. Admin: on the server run
        </p>
        <code className="block rounded-lg bg-muted px-2 py-1.5 text-[11px] break-all">
          docker compose exec rizoticllm node server/dist/scripts/reset-password.js you@example.com
        </code>
        <Button variant="outline" className="w-full" onClick={onBack}>Back to sign in</Button>
      </div>
    )
  }

  async function ask(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await apiFetch('/api/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) })
      setStage('reset')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function reset(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await apiFetch('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ email, code, newPassword, ...(totpCode ? { totpCode } : {}) }),
      })
      setStage('done')
    } catch (err) {
      const msg = (err as Error).message
      if (/authenticator/i.test(msg)) setNeedTotp(true)
      setError(msg)
    } finally {
      setBusy(false)
    }
  }

  if (stage === 'done') {
    return (
      <div className="space-y-3 text-center">
        <h1 className="text-base font-medium">Password changed</h1>
        <p className="text-xs text-muted-foreground">You can sign in with the new password. Other devices were signed out.</p>
        <Button className="w-full" onClick={onBack}>Back to sign in</Button>
      </div>
    )
  }

  return (
    <form onSubmit={stage === 'ask' ? ask : reset} className="space-y-3">
      <div>
        <h1 className="text-base font-medium">Reset password</h1>
        <p className="text-xs text-muted-foreground mt-1">
          {stage === 'ask' ? "We'll email you a 6-digit code." : 'If that account exists, we emailed it a code. Enter it with your new password.'}
        </p>
      </div>
      <Input type="email" autoComplete="username" placeholder="you@example.com" value={email}
        onChange={e => setEmail(e.target.value)} required disabled={stage === 'reset'} />
      {stage === 'reset' && (
        <>
          <Input inputMode="numeric" autoComplete="one-time-code" placeholder="Code from email" value={code}
            onChange={e => setCode(e.target.value)} required />
          <Input type="password" autoComplete="new-password" placeholder="New password (min 8 characters)" value={newPassword}
            onChange={e => setNewPassword(e.target.value)} required />
          {needTotp && (
            <Input autoComplete="one-time-code" placeholder="Authenticator code or recovery code" value={totpCode}
              onChange={e => setTotpCode(e.target.value)} required />
          )}
        </>
      )}
      {error && <p className="text-destructive text-xs">{error}</p>}
      <Button type="submit" className="w-full" disabled={busy}>
        {busy ? 'Please wait…' : stage === 'ask' ? 'Send code' : 'Set new password'}
      </Button>
      <button type="button" className="w-full text-[11px] text-muted-foreground hover:text-foreground" onClick={onBack}>
        Back to sign in
      </button>
    </form>
  )
}

export function GoogleButton() {
  return (
    <a href={`${import.meta.env.BASE_URL.replace(/\/$/, '')}/api/auth/google/start`} className="block" onClick={markGoogleSignIn}>
      <Button type="button" variant="outline" className="w-full gap-2">
        <svg viewBox="0 0 48 48" className="size-4" aria-hidden="true">
          <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
          <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
          <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
          <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
        </svg>
        Continue with Google
      </Button>
    </a>
  )
}
