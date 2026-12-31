import { useState } from 'react'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface CreatedUser {
  userId: number
  email: string
  token: string
}

export function AddUserDialog({ onClose, onCreated }: {
  onClose: () => void
  onCreated: (user: CreatedUser) => void
}) {
  const [form, setForm] = useState({
    name: '', email: '', mobile: '', password: '',
    rpm_limit: '60', rpd_limit: '1000', monthly_token_budget: '1000000',
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const data = await apiFetch<{ user: { id: number; email: string }; personal_token: string }>(
        '/api/admin/users',
        {
          method: 'POST',
          body: JSON.stringify({
            name: form.name,
            email: form.email,
            mobile: form.mobile.trim() || undefined,
            password: form.password,
            rpm_limit: Number(form.rpm_limit),
            rpd_limit: Number(form.rpd_limit),
            monthly_token_budget: Number(form.monthly_token_budget),
          }),
        },
      )
      onCreated({ userId: data.user.id, email: data.user.email, token: data.personal_token })
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  function field(key: keyof typeof form, label: string, props: React.ComponentProps<typeof Input> = {}) {
    return (
      <div className="space-y-1.5">
        <Label className="text-xs" htmlFor={`add-user-${key}`}>{label}</Label>
        <Input
          id={`add-user-${key}`}
          value={form[key]}
          onChange={e => setForm(v => ({ ...v, [key]: e.target.value }))}
          required
          {...props}
        />
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => !busy && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-user-title"
        className="bg-card border rounded-3xl p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <h3 id="add-user-title" className="text-base font-semibold mb-1">Add user</h3>
        <p className="text-xs text-muted-foreground mb-4">
          The account is approved right away. Give the user this email and password to sign in.
        </p>
        <form onSubmit={submit} className="space-y-3">
          {field('name', 'Full name', { autoFocus: true, maxLength: 120, autoComplete: 'off' })}
          {field('email', 'Email', { type: 'email', autoComplete: 'off' })}
          {field('mobile', 'Mobile number (optional)', { type: 'tel', required: false, minLength: 6, maxLength: 30, autoComplete: 'off' })}
          {field('password', 'Password', { type: 'password', minLength: 8, maxLength: 200, autoComplete: 'new-password', placeholder: 'at least 8 characters' })}
          <div className="grid grid-cols-3 gap-2">
            {field('rpm_limit', 'RPM', { type: 'number', min: -1, step: 1 })}
            {field('rpd_limit', 'RPD', { type: 'number', min: -1, step: 1 })}
            {field('monthly_token_budget', 'Month tokens', { type: 'number', min: -1, step: 1 })}
          </div>
          <p className="text-[11px] text-muted-foreground">Use -1 for unlimited.</p>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create user'}</Button>
          </div>
        </form>
      </div>
    </div>
  )
}
