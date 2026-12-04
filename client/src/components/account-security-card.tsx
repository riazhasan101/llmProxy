import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { KeyRound, Mail } from 'lucide-react'

type Msg = { kind: 'ok' | 'err'; text: string } | null

function Feedback({ msg }: { msg: Msg }) {
  if (!msg) return null
  return (
    <p role="status" className={`text-xs ${msg.kind === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive'}`}>
      {msg.text}
    </p>
  )
}

// Inputs are uncontrolled and read from the form on submit: browser/password-
// manager autofill often fills fields without firing React's onChange, which
// left state-driven "disabled" buttons stuck greyed out. Buttons are only
// disabled while a request is in flight.
const field = (form: HTMLFormElement, name: string) =>
  String(new FormData(form).get(name) ?? '').trim()

/** Change login email and password (current password always required). */
export function AccountSecurityCard({ currentEmail }: { currentEmail: string }) {
  const queryClient = useQueryClient()
  const [emailMsg, setEmailMsg] = useState<Msg>(null)
  const [emailBusy, setEmailBusy] = useState(false)
  const [pwMsg, setPwMsg] = useState<Msg>(null)
  const [pwBusy, setPwBusy] = useState(false)

  async function submitEmail(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const newEmail = field(form, 'newEmail')
    const currentPassword = String(new FormData(form).get('currentPassword') ?? '')
    setEmailMsg(null)
    if (!newEmail || !currentPassword) {
      setEmailMsg({ kind: 'err', text: 'Enter the new email and your current password.' })
      return
    }
    setEmailBusy(true)
    try {
      const r = await apiFetch<{ email: string }>('/api/auth/change-email', {
        method: 'POST',
        body: JSON.stringify({ newEmail, currentPassword }),
      })
      setEmailMsg({ kind: 'ok', text: `Login email changed to ${r.email}. Use it next time you sign in.` })
      form.reset()
      queryClient.invalidateQueries()
    } catch (err) {
      setEmailMsg({ kind: 'err', text: (err as Error).message })
    } finally {
      setEmailBusy(false)
    }
  }

  async function submitPassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const fd = new FormData(form)
    const currentPassword = String(fd.get('currentPassword') ?? '')
    const newPassword = String(fd.get('newPassword') ?? '')
    const confirmPassword = String(fd.get('confirmPassword') ?? '')
    setPwMsg(null)
    if (!currentPassword) {
      setPwMsg({ kind: 'err', text: 'Enter your current password.' })
      return
    }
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
      form.reset()
    } catch (err) {
      setPwMsg({ kind: 'err', text: (err as Error).message })
    } finally {
      setPwBusy(false)
    }
  }

  return (
    <div id="security" className="rounded-3xl border bg-card p-6 space-y-6">
      <div>
        <p className="text-sm font-medium">Login & security</p>
        <p className="text-xs text-muted-foreground">Signed in as {currentEmail}</p>
      </div>

      <form onSubmit={submitPassword} className="space-y-2" noValidate>
        <p className="flex items-center gap-1.5 text-xs font-medium"><KeyRound className="size-3.5" /> Change password</p>
        <input type="text" name="username" autoComplete="username" defaultValue={currentEmail} hidden readOnly />
        <Input name="currentPassword" type="password" autoComplete="current-password" placeholder="Current password" />
        <Input name="newPassword" type="password" autoComplete="new-password" placeholder="New password (min 8 characters)" />
        <Input name="confirmPassword" type="password" autoComplete="new-password" placeholder="Confirm new password" />
        <Feedback msg={pwMsg} />
        <Button type="submit" size="sm" disabled={pwBusy}>
          {pwBusy ? 'Saving…' : 'Change password'}
        </Button>
      </form>

      <form onSubmit={submitEmail} className="space-y-2" noValidate>
        <p className="flex items-center gap-1.5 text-xs font-medium"><Mail className="size-3.5" /> Change email</p>
        <Input name="newEmail" type="email" autoComplete="off" placeholder="New email" />
        <Input name="currentPassword" type="password" autoComplete="current-password" placeholder="Current password" />
        <Feedback msg={emailMsg} />
        <Button type="submit" size="sm" disabled={emailBusy}>
          {emailBusy ? 'Saving…' : 'Change email'}
        </Button>
      </form>
    </div>
  )
}
