import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import QRCode from 'qrcode'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ShieldCheck, Smartphone, MailCheck, Copy, Check } from 'lucide-react'

interface Security {
  totpEnabled: boolean
  email2fa: boolean
  smtpConfigured: boolean
  recoveryCodesLeft: number
  googleLinked: boolean
  googleConfigured: boolean
}

type Msg = { kind: 'ok' | 'err'; text: string } | null

function Note({ msg }: { msg: Msg }) {
  if (!msg) return null
  return <p className={`text-xs ${msg.kind === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive'}`}>{msg.text}</p>
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="space-y-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4">
      <p className="text-xs font-medium">Save these recovery codes now</p>
      <p className="text-[11px] text-muted-foreground">
        Each code signs you in once if you lose your phone. They won't be shown again.
      </p>
      <div className="grid grid-cols-2 gap-1 font-mono text-xs">
        {codes.map(c => <span key={c}>{c}</span>)}
      </div>
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="outline" className="gap-1"
          onClick={() => { navigator.clipboard?.writeText(codes.join('\n')); setCopied(true) }}>
          {copied ? <Check className="size-3" /> : <Copy className="size-3" />} {copied ? 'Copied' : 'Copy'}
        </Button>
        <Button type="button" size="sm" onClick={onDone}>I saved them</Button>
      </div>
    </div>
  )
}

export function TwoFactorSection() {
  const queryClient = useQueryClient()
  const { data: sec, refetch } = useQuery<Security>({ queryKey: ['auth-security'], queryFn: () => apiFetch('/api/auth/security') })

  // authenticator setup
  const [password, setPassword] = useState('')
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null)
  const [qr, setQr] = useState('')
  const [code, setCode] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [totpMsg, setTotpMsg] = useState<Msg>(null)

  // email codes
  const [emailPassword, setEmailPassword] = useState('')
  const [emailCode, setEmailCode] = useState('')
  const [emailCodeSent, setEmailCodeSent] = useState(false)
  const [emailMsg, setEmailMsg] = useState<Msg>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!setup) return
    let live = true
    QRCode.toDataURL(setup.otpauthUrl, { margin: 1, width: 180 })
      .then(url => { if (live) setQr(url) })
      .catch(() => { if (live) setQr('') })
    return () => { live = false }
  }, [setup])

  async function run<T>(fn: () => Promise<T>, onErr: (m: string) => void): Promise<T | undefined> {
    setBusy(true)
    try {
      return await fn()
    } catch (err) {
      onErr((err as Error).message)
      return undefined
    } finally {
      setBusy(false)
    }
  }

  const refresh = () => { refetch(); queryClient.invalidateQueries({ queryKey: ['auth-status'] }) }

  if (!sec) return null

  return (
    <div className="space-y-5 border-t pt-5">
      <p className="flex items-center gap-1.5 text-xs font-medium"><ShieldCheck className="size-3.5" /> Two-step verification</p>

      {/* ---------- Authenticator app ---------- */}
      <div className="space-y-2">
        <p className="flex items-center gap-1.5 text-xs"><Smartphone className="size-3.5" /> Authenticator app
          <span className={`ml-1 rounded-full px-2 py-0.5 text-[10px] ${sec.totpEnabled ? 'bg-emerald-500/15 text-emerald-600' : 'bg-muted text-muted-foreground'}`}>
            {sec.totpEnabled ? 'On' : 'Off'}
          </span>
        </p>

        {codes && <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />}

        {!sec.totpEnabled && !setup && (
          <div className="space-y-2">
            <p className="text-[11px] text-muted-foreground">Use Google Authenticator, Microsoft Authenticator or Authy. Confirm your password to start.</p>
            <Input type="password" autoComplete="current-password" placeholder="Current password" value={password}
              onChange={e => setPassword(e.target.value)} />
            <Button size="sm" disabled={busy || !password} onClick={() => run(async () => {
              setTotpMsg(null)
              setSetup(await apiFetch('/api/auth/2fa/totp/setup', { method: 'POST', body: JSON.stringify({ currentPassword: password }) }))
              setPassword('')
            }, m => setTotpMsg({ kind: 'err', text: m }))}>Set up authenticator</Button>
          </div>
        )}

        {setup && (
          <div className="space-y-2">
            <p className="text-[11px] text-muted-foreground">1. Scan this QR code in your app (or type the key). 2. Enter the 6-digit code it shows.</p>
            {setup && qr && <img src={qr} alt="Authenticator QR code" className="rounded-lg border bg-white p-1" width={180} height={180} />}
            <code className="block break-all rounded-lg bg-muted px-2 py-1.5 text-[11px]">{setup.secret}</code>
            <Input inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code" value={code}
              onChange={e => setCode(e.target.value)} />
            <div className="flex gap-2">
              <Button size="sm" disabled={busy || code.length < 6} onClick={() => run(async () => {
                const r = await apiFetch<{ recoveryCodes: string[] }>('/api/auth/2fa/totp/enable', { method: 'POST', body: JSON.stringify({ code }) })
                setCodes(r.recoveryCodes)
                setSetup(null)
                setCode('')
                setTotpMsg({ kind: 'ok', text: 'Authenticator app is on. You will be asked for a code at sign-in.' })
                refresh()
              }, m => setTotpMsg({ kind: 'err', text: m }))}>Turn on</Button>
              <Button size="sm" variant="outline" onClick={() => { setSetup(null); setCode('') }}>Cancel</Button>
            </div>
          </div>
        )}

        {sec.totpEnabled && (
          <div className="space-y-2">
            <p className="text-[11px] text-muted-foreground">{sec.recoveryCodesLeft} recovery codes left.</p>
            <Input type="password" autoComplete="current-password" placeholder="Current password" value={password}
              onChange={e => setPassword(e.target.value)} />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={busy || !password} onClick={() => run(async () => {
                const r = await apiFetch<{ recoveryCodes: string[] }>('/api/auth/2fa/recovery/regenerate', { method: 'POST', body: JSON.stringify({ currentPassword: password }) })
                setCodes(r.recoveryCodes)
                setPassword('')
                refresh()
              }, m => setTotpMsg({ kind: 'err', text: m }))}>New recovery codes</Button>
              <Button size="sm" variant="outline" className="text-destructive" disabled={busy || !password} onClick={() => run(async () => {
                await apiFetch('/api/auth/2fa/totp/disable', { method: 'POST', body: JSON.stringify({ currentPassword: password }) })
                setPassword('')
                setTotpMsg({ kind: 'ok', text: 'Authenticator app turned off.' })
                refresh()
              }, m => setTotpMsg({ kind: 'err', text: m }))}>Turn off</Button>
            </div>
          </div>
        )}
        <Note msg={totpMsg} />
      </div>

      {/* ---------- Email codes ---------- */}
      <div className="space-y-2">
        <p className="flex items-center gap-1.5 text-xs"><MailCheck className="size-3.5" /> Email codes
          <span className={`ml-1 rounded-full px-2 py-0.5 text-[10px] ${sec.email2fa ? 'bg-emerald-500/15 text-emerald-600' : 'bg-muted text-muted-foreground'}`}>
            {sec.email2fa ? 'On' : 'Off'}
          </span>
        </p>
        {!sec.smtpConfigured ? (
          <p className="text-[11px] text-muted-foreground">
            Needs email (SMTP) settings on the server: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM in .env.
          </p>
        ) : sec.email2fa ? (
          <div className="space-y-2">
            <Input type="password" autoComplete="current-password" placeholder="Current password" value={emailPassword}
              onChange={e => setEmailPassword(e.target.value)} />
            <Button size="sm" variant="outline" className="text-destructive" disabled={busy || !emailPassword} onClick={() => run(async () => {
              await apiFetch('/api/auth/2fa/email', { method: 'POST', body: JSON.stringify({ currentPassword: emailPassword, enabled: false }) })
              setEmailPassword('')
              setEmailMsg({ kind: 'ok', text: 'Email codes turned off.' })
              refresh()
            }, m => setEmailMsg({ kind: 'err', text: m }))}>Turn off</Button>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-[11px] text-muted-foreground">Get a sign-in code by email. We'll send a test code first to make sure it arrives.</p>
            {!emailCodeSent ? (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => run(async () => {
                await apiFetch('/api/auth/2fa/email/send-code', { method: 'POST', body: '{}' })
                setEmailCodeSent(true)
                setEmailMsg({ kind: 'ok', text: 'Code sent — check your inbox.' })
              }, m => setEmailMsg({ kind: 'err', text: m }))}>Send test code</Button>
            ) : (
              <>
                <Input inputMode="numeric" autoComplete="one-time-code" placeholder="Code from email" value={emailCode}
                  onChange={e => setEmailCode(e.target.value)} />
                <Input type="password" autoComplete="current-password" placeholder="Current password" value={emailPassword}
                  onChange={e => setEmailPassword(e.target.value)} />
                <Button size="sm" disabled={busy || !emailCode || !emailPassword} onClick={() => run(async () => {
                  await apiFetch('/api/auth/2fa/email', { method: 'POST', body: JSON.stringify({ currentPassword: emailPassword, enabled: true, code: emailCode }) })
                  setEmailCode('')
                  setEmailPassword('')
                  setEmailCodeSent(false)
                  setEmailMsg({ kind: 'ok', text: 'Email codes are on.' })
                  refresh()
                }, m => setEmailMsg({ kind: 'err', text: m }))}>Turn on</Button>
              </>
            )}
          </div>
        )}
        <Note msg={emailMsg} />
      </div>

      {/* ---------- Google ---------- */}
      <div className="space-y-1">
        <p className="text-xs">Google sign-in</p>
        <p className="text-[11px] text-muted-foreground">
          {!sec.googleConfigured
            ? 'Not set up on the server yet (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET in .env).'
            : sec.googleLinked
              ? 'Linked — you can use "Continue with Google" on the sign-in page. Two-step verification still applies.'
              : 'Available — use "Continue with Google" on the sign-in page with this email to link it.'}
        </p>
      </div>
    </div>
  )
}
