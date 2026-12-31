import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { KeyRound, Lock, Mail, Eye, EyeOff } from 'lucide-react'
import { Disclosure } from '@/components/disclosure'
import { TwoFactorSection } from '@/components/two-factor-section'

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
  const [showPw, setShowPw] = useState(false)
  // Read straight from the elements (not FormData/state) so values typed,
  // pasted or inserted by any password manager are always what we send.
  const curRef = useRef<HTMLInputElement>(null)
  const newRef = useRef<HTMLInputElement>(null)
  const confRef = useRef<HTMLInputElement>(null)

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
    const currentPassword = curRef.current?.value ?? ''
    const newPassword = newRef.current?.value ?? ''
    const confirmPassword = confRef.current?.value ?? ''
    setPwMsg(null)
    if (!currentPassword) {
      setPwMsg({ kind: 'err', text: 'Enter your current password.' })
      return
    }
    if (newPassword.length < 8) {
      setPwMsg({
        kind: 'err',
        text: newPassword.length === 0
          ? 'The "New password" box is empty — type the new password there (tick "Show passwords" to check).'
          : `New password is ${newPassword.length} characters — it needs at least 8.`,
      })
      return
    }
    if (newPassword !== confirmPassword) {
      setPwMsg({ kind: 'err', text: 'New password and confirmation do not match (tick "Show passwords" to compare).' })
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
    <Disclosure
      id="security"
      className="rounded-3xl border bg-card px-6 py-2"
      icon={<Lock className="size-4 shrink-0" />}
      title="Login & security"
      hint={`Signed in as ${currentEmail}`}
    >
      <div className="divide-y border-t">
      <Disclosure icon={<KeyRound className="size-4 shrink-0" />} title="Change password">
      <form onSubmit={submitPassword} className="space-y-2" noValidate>
        <input type="text" name="username" autoComplete="username" defaultValue={currentEmail} hidden readOnly />
        <Input ref={curRef} name="currentPassword" type={showPw ? 'text' : 'password'} autoComplete="current-password" placeholder="Current password" />
        <Input ref={newRef} name="newPassword" type={showPw ? 'text' : 'password'} autoComplete="new-password" placeholder="New password (min 8 characters)" />
        <Input ref={confRef} name="confirmPassword" type={showPw ? 'text' : 'password'} autoComplete="new-password" placeholder="Confirm new password" />
        <button type="button" onClick={() => setShowPw(v => !v)}
          className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground">
          {showPw ? <EyeOff className="size-3" /> : <Eye className="size-3" />} {showPw ? 'Hide passwords' : 'Show passwords'}
        </button>
        <Feedback msg={pwMsg} />
        <Button type="submit" size="sm" disabled={pwBusy}>
          {pwBusy ? 'Saving…' : 'Change password'}
        </Button>
      </form>
      </Disclosure>

      <Disclosure icon={<Mail className="size-4 shrink-0" />} title="Change email">
      <form onSubmit={submitEmail} className="space-y-2" noValidate>
        <Input name="newEmail" type="email" autoComplete="off" placeholder="New email" />
        <Input name="currentPassword" type="password" autoComplete="current-password" placeholder="Current password" />
        <Feedback msg={emailMsg} />
        <Button type="submit" size="sm" disabled={emailBusy}>
          {emailBusy ? 'Saving…' : 'Change email'}
        </Button>
      </form>
      </Disclosure>

      <TwoFactorSection />
      </div>
    </Disclosure>
  )
}
