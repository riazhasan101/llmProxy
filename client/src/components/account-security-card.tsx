import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { KeyRound, Mail } from 'lucide-react'
import { TwoFactorSection } from '@/components/two-factor-section'

type Msg = { kind: 'ok' | 'err'; text: string } | null

function Feedback({ msg }: { msg: Msg }) {
  if (!msg) return null
  return (
    <p className={`text-xs ${msg.kind === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive'}`}>
      {msg.text}
    </p>
  )
}

/** Change login email and password (current password always required). */
export function AccountSecurityCard({ currentEmail }: { currentEmail: string }) {
  const queryClient = useQueryClient()

  const [newEmail, setNewEmail] = useState('')
  const [emailPassword, setEmailPassword] = useState('')
  const [emailMsg, setEmailMsg] = useState<Msg>(null)
  const [emailBusy, setEmailBusy] = useState(false)

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [pwMsg, setPwMsg] = useState<Msg>(null)
  const [pwBusy, setPwBusy] = useState(false)

  async function submitEmail(e: React.FormEvent) {
    e.preventDefault()
    setEmailMsg(null)
    setEmailBusy(true)
    try {
      const r = await apiFetch<{ email: string }>('/api/auth/change-email', {
        method: 'POST',
        body: JSON.stringify({ newEmail, currentPassword: emailPassword }),
      })
      setEmailMsg({ kind: 'ok', text: `Login email changed to ${r.email}. Use it next time you sign in.` })
      setNewEmail('')
      setEmailPassword('')
      queryClient.invalidateQueries()
    } catch (err) {
      setEmailMsg({ kind: 'err', text: (err as Error).message })
    } finally {
      setEmailBusy(false)
    }
  }

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault()
    setPwMsg(null)
    if (newPassword.length < 8) {
      setPwMsg({ kind: 'err', text: 'New password must be at least 8 characters.' })
      return
    }
    if (newPassword !== confirmPassword) {
      setPwMsg({ kind: 'err', text: 'New passwords do not match.' })
      return
    }
    setPwBusy(true)
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      })
      setPwMsg({ kind: 'ok', text: 'Password changed. Other devices have been signed out.' })
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (err) {
      setPwMsg({ kind: 'err', text: (err as Error).message })
    } finally {
      setPwBusy(false)
    }
  }

  return (
    <div className="rounded-3xl border bg-card p-6 space-y-6">
      <div>
        <p className="text-sm font-medium">Login & security</p>
        <p className="text-xs text-muted-foreground">Signed in as {currentEmail}</p>
      </div>

      <form onSubmit={submitEmail} className="space-y-2">
        <p className="flex items-center gap-1.5 text-xs font-medium"><Mail className="size-3.5" /> Change email</p>
        <Input type="email" autoComplete="email" placeholder="New email" value={newEmail}
          onChange={e => setNewEmail(e.target.value)} required />
        <Input type="password" autoComplete="current-password" placeholder="Current password" value={emailPassword}
          onChange={e => setEmailPassword(e.target.value)} required />
        <Feedback msg={emailMsg} />
        <Button type="submit" size="sm" disabled={emailBusy || !newEmail || !emailPassword}>
          {emailBusy ? 'Saving…' : 'Change email'}
        </Button>
      </form>

      <form onSubmit={submitPassword} className="space-y-2">
        <p className="flex items-center gap-1.5 text-xs font-medium"><KeyRound className="size-3.5" /> Change password</p>
        <Input type="password" autoComplete="current-password" placeholder="Current password" value={currentPassword}
          onChange={e => setCurrentPassword(e.target.value)} required />
        <Input type="password" autoComplete="new-password" placeholder="New password (min 8 characters)" value={newPassword}
          onChange={e => setNewPassword(e.target.value)} required />
        <Input type="password" autoComplete="new-password" placeholder="Confirm new password" value={confirmPassword}
          onChange={e => setConfirmPassword(e.target.value)} required />
        <Feedback msg={pwMsg} />
        <Button type="submit" size="sm" disabled={pwBusy || !currentPassword || !newPassword}>
          {pwBusy ? 'Saving…' : 'Change password'}
        </Button>
      </form>

      <TwoFactorSection />
    </div>
  )
}
