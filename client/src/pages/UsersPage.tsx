import { useState, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useAllPlatforms } from '@/lib/gateways'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { PageHeader } from '@/components/page-header'
import {
  Users, Search, Check, AlertTriangle, Shield, ShieldOff, Key, Copy, CheckCheck,
  ChevronDown, ChevronUp, KeyRound, BarChart3, Settings, Plus, Pause, Play, Trash2, ExternalLink, Grid3X3, Ban,
} from 'lucide-react'
import AnalyticsPage from '@/pages/AnalyticsPage'
import { AddUserDialog } from '@/components/add-user-dialog'

interface UserData {
  id: number
  email: string
  name: string | null
  mobile: string | null
  role: string
  status: string
  rpm_limit: number
  rpd_limit: number
  monthly_token_budget: number
  tokens_used_today: number
  tokens_used_month: number
  disabled: number
  use_own_keys: number
  created_at: string
}

interface ApiKeyData {
  id: number
  userId: number
  platform: string
  label: string
  maskedKey: string
  status: string
  enabled: boolean
  paused: boolean
  createdAt: string
}

interface ModelData {
  platform: string
  model_id: string
  display_name: string
  size_label: string
}

interface DraftKey {
  platform: string
  key: string
  label: string
}

interface BlockedIdentity {
  id: number
  email: string | null
  mobile: string | null
  reason: string | null
  created_at: string
}

const BASE_PLATFORMS: { value: string; label: string; url: string; keyless?: boolean }[] = [
  { value: 'google', label: 'Google AI Studio', url: 'https://aistudio.google.com/apikey' },
  { value: 'groq', label: 'Groq', url: 'https://console.groq.com/keys' },
  { value: 'cerebras', label: 'Cerebras', url: 'https://cloud.cerebras.ai' },
  { value: 'sambanova', label: 'SambaNova', url: 'https://cloud.sambanova.ai' },
  { value: 'nvidia', label: 'NVIDIA NIM', url: 'https://build.nvidia.com/settings/api-keys' },
  { value: 'mistral', label: 'Mistral', url: 'https://console.mistral.ai/api-keys/' },
  { value: 'openrouter', label: 'OpenRouter', url: 'https://openrouter.ai/keys' },
  { value: 'github', label: 'GitHub Models', url: 'https://github.com/settings/tokens' },
  { value: 'cohere', label: 'Cohere', url: 'https://dashboard.cohere.com/api-keys' },
  { value: 'cloudflare', label: 'Cloudflare Workers AI', url: 'https://dash.cloudflare.com' },
  { value: 'zhipu', label: 'Zhipu AI (Z.ai)', url: 'https://z.ai/manage-apikey/apikey-list' },
  { value: 'ollama', label: 'Ollama Cloud', url: 'https://ollama.com/settings/keys' },
  { value: 'kilo', label: 'Kilo Gateway (no key)', url: 'https://app.kilo.ai', keyless: true },
  { value: 'pollinations', label: 'Pollinations', url: 'https://pollinations.ai', keyless: true },
  { value: 'llm7', label: 'LLM7', url: 'https://llm7.io', keyless: true },
  { value: 'huggingface', label: 'HuggingFace Router', url: 'https://huggingface.co/settings/tokens' },
  { value: 'opencode', label: 'OpenCode Zen', url: 'https://opencode.ai/auth' },
]

export default function UsersPage({ embedded = false }: { embedded?: boolean }) {
  const PLATFORMS = useAllPlatforms(BASE_PLATFORMS)
  const [isAdmin, setIsAdmin] = useState(false)
  const [search, setSearch] = useState('')
  const [editingUser, setEditingUser] = useState<number | null>(null)
  const [editValues, setEditValues] = useState<{ rpm_limit: number; rpd_limit: number; monthly_token_budget: number }>({
    rpm_limit: 60, rpd_limit: 1000, monthly_token_budget: 1000000,
  })
  const [tokenModal, setTokenModal] = useState<{ userId: number; email: string; token: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [expandedUsers, setExpandedUsers] = useState<Set<number>>(new Set())
  const [userDetailTab, setUserDetailTab] = useState<Record<number, 'keys' | 'models' | 'analytics'>>({})
  const [userModels, setUserModels] = useState<Record<number, ModelData[]>>({})
  const [showAddKey, setShowAddKey] = useState<number | null>(null)
  const [newKeyForm, setNewKeyForm] = useState({ platform: '', key: '', label: '' })
  const [busy, setBusy] = useState(false)

  // Approval wizard (admin-only): assign keys for this user's email, set limits, then approve
  const [approveUser, setApproveUser] = useState<UserData | null>(null)
  const [approveLimits, setApproveLimits] = useState({ rpm_limit: 60, rpd_limit: 1000, monthly_token_budget: 1000000 })
  const [draftKeys, setDraftKeys] = useState<DraftKey[]>([])
  const [draftForm, setDraftForm] = useState({ platform: '', key: '', label: '' })
  const [approveError, setApproveError] = useState('')
  const [addUserOpen, setAddUserOpen] = useState(false)

  const { data: userInfo } = useQuery<{ user: { email: string; role: string } }>({
    queryKey: ['user/me'],
    queryFn: () => apiFetch('/api/user/me'),
  })

  const { data: usersData, refetch: refetchUsers } = useQuery<{ users: UserData[] }>({
    queryKey: ['admin/users'],
    queryFn: () => apiFetch('/api/admin/users'),
    enabled: isAdmin,
  })

  const { data: keysData, refetch: refetchKeys } = useQuery<ApiKeyData[]>({
    queryKey: ['admin/keys'],
    queryFn: () => apiFetch('/api/user-keys'),
    enabled: isAdmin,
  })

  const { data: blockedData, refetch: refetchBlocked } = useQuery<{ blocked: BlockedIdentity[] }>({
    queryKey: ['admin/blocked'],
    queryFn: () => apiFetch('/api/admin/blocked'),
    enabled: isAdmin,
  })

  useEffect(() => {
    if (userInfo?.user) setIsAdmin(userInfo.user.role === 'admin')
  }, [userInfo])

  async function toggleUserDisabled(userId: number, current: number) {
    await apiFetch(`/api/admin/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ disabled: current ? 0 : 1 }),
    })
    refetchUsers()
  }

  async function toggleOwnKeys(userId: number, enabled: boolean) {
    await apiFetch(`/api/admin/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ use_own_keys: enabled ? 1 : 0 }),
    })
    refetchUsers()
  }

  async function updateUserLimits(userId: number) {
    setBusy(true)
    try {
      await apiFetch(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify(editValues),
      })
      setEditingUser(null)
      refetchUsers()
    } finally {
      setBusy(false)
    }
  }

  function openApproveWizard(user: UserData) {
    setApproveUser(user)
    setApproveLimits({
      rpm_limit: user.rpm_limit || 60,
      rpd_limit: user.rpd_limit || 1000,
      monthly_token_budget: user.monthly_token_budget || 1000000,
    })
    setDraftKeys([])
    setDraftForm({ platform: '', key: '', label: '' })
    setApproveError('')
  }

  function addDraftKey() {
    const meta = PLATFORMS.find(p => p.value === draftForm.platform)
    if (!draftForm.platform) return
    if (!meta?.keyless && !draftForm.key.trim()) return
    setDraftKeys(prev => [...prev, {
      platform: draftForm.platform,
      key: draftForm.key.trim(),
      label: draftForm.label.trim(),
    }])
    setDraftForm({ platform: '', key: '', label: '' })
  }

  async function submitApproval() {
    if (!approveUser) return
    setBusy(true)
    setApproveError('')
    try {
      // 1) Save limits
      await apiFetch(`/api/admin/users/${approveUser.id}`, {
        method: 'PATCH',
        body: JSON.stringify(approveLimits),
      })

      // 2) Assign provider keys collected for this user's email
      for (const dk of draftKeys) {
        const meta = PLATFORMS.find(p => p.value === dk.platform)
        await apiFetch('/api/user-keys', {
          method: 'POST',
          body: JSON.stringify({
            userId: Number(approveUser.id),
            platform: dk.platform,
            key: meta?.keyless ? undefined : dk.key,
            label: dk.label || undefined,
          }),
        })
      }

      // 3) Approve + mint personal token
      const data = await apiFetch<{ personal_token?: string; user?: { email: string } }>(
        `/api/admin/users/${approveUser.id}/approve`,
        { method: 'POST' },
      )

      setApproveUser(null)
      if (data.personal_token) {
        setTokenModal({
          userId: approveUser.id,
          email: data.user?.email ?? approveUser.email,
          token: data.personal_token,
        })
      }
      refetchUsers()
      refetchKeys()
    } catch (err) {
      setApproveError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function declineUser(userId: number) {
    await apiFetch(`/api/admin/users/${userId}/decline`, { method: 'POST' })
    refetchUsers()
  }

  async function deleteUser(user: UserData) {
    const ok = confirm(
      `Delete ${user.email}?\n\nTheir account and assigned provider keys will be removed. They CAN sign up again with the same email.`,
    )
    if (!ok) return
    setBusy(true)
    try {
      await apiFetch(`/api/admin/users/${user.id}`, { method: 'DELETE' })
      refetchUsers()
      refetchKeys()
    } finally {
      setBusy(false)
    }
  }

  async function blockUserPermanently(user: UserData) {
    const ok = confirm(
      `Permanently block ${user.email}${user.mobile ? ` / ${user.mobile}` : ''}?\n\n` +
      `Their account will be deleted and they CANNOT sign up again with this email or mobile number.`,
    )
    if (!ok) return
    setBusy(true)
    try {
      await apiFetch(`/api/admin/users/${user.id}/block`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Permanently blocked by administrator' }),
      })
      refetchUsers()
      refetchKeys()
      refetchBlocked()
    } finally {
      setBusy(false)
    }
  }

  async function unblockIdentity(id: number, label: string) {
    const ok = confirm(`Unblock ${label}? They will be able to sign up again.`)
    if (!ok) return
    await apiFetch(`/api/admin/blocked/${id}`, { method: 'DELETE' })
    refetchBlocked()
  }

  async function regenerateToken(userId: number, email: string) {
    const data = await apiFetch<{ personal_token?: string }>(
      `/api/admin/users/${userId}/regenerate-token`,
      { method: 'POST' },
    )
    if (data.personal_token) setTokenModal({ userId, email, token: data.personal_token })
  }

  function startEditing(user: UserData) {
    setEditingUser(user.id)
    setEditValues({
      rpm_limit: user.rpm_limit,
      rpd_limit: user.rpd_limit,
      monthly_token_budget: user.monthly_token_budget,
    })
  }

  async function copyToken(token: string) {
    try {
      await navigator.clipboard.writeText(token)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      const input = document.getElementById('personal-token-input') as HTMLInputElement
      if (input) {
        input.select()
        document.execCommand('copy')
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      }
    }
  }

  async function toggleUserExpanded(userId: number) {
    const next = new Set(expandedUsers)
    if (next.has(userId)) {
      next.delete(userId)
    } else {
      next.add(userId)
      try {
        const data: { models?: ModelData[] } = await apiFetch(`/api/user-keys/user/${userId}/models`)
        setUserModels(prev => ({ ...prev, [userId]: data.models || [] }))
      } catch {
        setUserModels(prev => ({ ...prev, [userId]: [] }))
      }
    }
    setExpandedUsers(next)
  }

  async function addKey(userId: number) {
    const platformMeta = PLATFORMS.find(p => p.value === newKeyForm.platform)
    if (!newKeyForm.platform) return
    if (!platformMeta?.keyless && !newKeyForm.key.trim()) return

    setBusy(true)
    try {
      await apiFetch('/api/user-keys', {
        method: 'POST',
        body: JSON.stringify({
          userId: Number(userId),
          platform: newKeyForm.platform,
          key: newKeyForm.key || undefined,
          label: newKeyForm.label || undefined,
        }),
      })
      setShowAddKey(null)
      setNewKeyForm({ platform: '', key: '', label: '' })
      refetchKeys()
      if (expandedUsers.has(userId)) {
        const data: { models?: ModelData[] } = await apiFetch(`/api/user-keys/user/${userId}/models`)
        setUserModels(prev => ({ ...prev, [userId]: data.models || [] }))
      }
    } finally {
      setBusy(false)
    }
  }

  async function toggleKeyPaused(keyId: number, current: boolean) {
    await apiFetch(`/api/user-keys/${keyId}/pause`, {
      method: 'PATCH',
      body: JSON.stringify({ paused: !current }),
    })
    refetchKeys()
  }

  async function deleteKey(keyId: number) {
    if (!confirm('Delete this provider API key for the user?')) return
    await apiFetch(`/api/user-keys/${keyId}`, { method: 'DELETE' })
    refetchKeys()
  }

  const filteredUsers = (usersData?.users ?? []).filter(u => {
    const q = search.toLowerCase()
    return (
      u.email.toLowerCase().includes(q) ||
      (u.name ?? '').toLowerCase().includes(q) ||
      (u.mobile ?? '').toLowerCase().includes(q)
    )
  })

  if (!isAdmin) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="text-center">
          <AlertTriangle className="size-8 mx-auto mb-3 text-destructive" />
          <p className="text-sm font-medium">Access denied</p>
          <p className="text-xs text-muted-foreground mt-1">Admin privileges required.</p>
        </div>
      </div>
    )
  }

  const getUserKeys = (userId: number) =>
    keysData?.filter(k => Number(k.userId) === Number(userId)) || []
  const selectedPlatform = PLATFORMS.find(p => p.value === newKeyForm.platform)
  const draftPlatform = PLATFORMS.find(p => p.value === draftForm.platform)

  return (
    <div className={embedded ? '' : 'min-h-screen'}>
      {!embedded && (
        <PageHeader
          title="User Management"
          description="Approve registrations, assign provider API keys, and set per-user limits."
        />
      )}
      {embedded && (
        <p className="text-sm text-muted-foreground mb-4">
          Approve pending users. Shared pool keys (API Keys tab) work for everyone after approval.
          Optionally assign private extras, or let users add BYOK.
        </p>
      )}

      <div className="mb-4 flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <Input
            placeholder="Search by name, email, or mobile..."
            className="pl-9"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        <Button onClick={() => setAddUserOpen(true)}>
          <Plus className="size-4 mr-1" /> Add user
        </Button>
      </div>

      <div className="space-y-3">
        {filteredUsers.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-8">No users found.</p>
        ) : (
          filteredUsers.map(u => {
            const isExpanded = expandedUsers.has(u.id)
            const userKeys = getUserKeys(u.id)

            return (
              <div key={u.id} className={`rounded-3xl border bg-card p-5 ${u.disabled ? 'opacity-60' : ''}`}>
                <div className="flex items-start justify-between mb-4 gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="size-9 rounded-full bg-muted flex items-center justify-center shrink-0">
                      <Users className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{u.name || u.email}</p>
                      <p className="text-xs text-muted-foreground truncate">{u.email}</p>
                      {u.mobile && <p className="text-[11px] text-muted-foreground">{u.mobile}</p>}
                      <div className="flex items-center gap-2 mt-1 flex-wrap">
                        <span className="text-[11px] px-2 py-0.5 rounded-full font-medium bg-muted text-muted-foreground">
                          {u.role}
                        </span>
                        {u.status === 'pending' && (
                          <span className="text-[11px] px-2 py-0.5 rounded-full font-medium bg-yellow-100 text-yellow-700">
                            Pending Approval
                          </span>
                        )}
                        {u.status === 'declined' && (
                          <span className="text-[11px] px-2 py-0.5 rounded-full font-medium bg-red-100 text-red-700">
                            Declined
                          </span>
                        )}
                        {u.disabled ? (
                          <span className="text-[11px] text-destructive">Disabled</span>
                        ) : u.status === 'approved' && (
                          <span className="text-[11px] text-green-600">Active</span>
                        )}
                        {u.status === 'approved' && (
                          <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${
                            u.use_own_keys
                              ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                              : 'bg-muted text-muted-foreground'
                          }`}>
                            {u.use_own_keys ? 'Own keys' : 'Admin pool'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-2 flex-wrap justify-end items-center">
                    {u.status === 'approved' && (
                      <label className="flex items-center gap-2 text-xs text-muted-foreground px-2 py-1 rounded-lg border bg-background">
                        <span className="whitespace-nowrap" title="ON = user's own provider keys only. OFF = shared admin pool keys.">
                          Own keys
                        </span>
                        <Switch
                          size="sm"
                          checked={!!u.use_own_keys}
                          onCheckedChange={(c) => toggleOwnKeys(u.id, !!c)}
                        />
                      </label>
                    )}
                    {u.status === 'pending' && (
                      <>
                        <Button size="sm" className="bg-green-600 hover:bg-green-700" disabled={busy} onClick={() => openApproveWizard(u)}>
                          <Check className="size-3.5 mr-1" /> Setup & Approve
                        </Button>
                        <Button size="sm" variant="outline" className="border-red-300 text-red-600" onClick={() => declineUser(u.id)}>
                          Decline
                        </Button>
                      </>
                    )}
                    {u.status === 'approved' && (
                      <Button size="sm" variant="outline" onClick={() => regenerateToken(u.id, u.email)}>
                        <Key className="size-3.5 mr-1" /> Token
                      </Button>
                    )}
                    <Button size="sm" variant={u.disabled ? 'default' : 'outline'} onClick={() => toggleUserDisabled(u.id, u.disabled)}>
                      {u.disabled ? <><ShieldOff className="size-3.5 mr-1" /> Enable</> : <><Shield className="size-3.5 mr-1" /> Disable</>}
                    </Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => deleteUser(u)}>
                      <Trash2 className="size-3.5 mr-1" /> Delete
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="border-red-300 text-red-600"
                      disabled={busy}
                      onClick={() => blockUserPermanently(u)}
                    >
                      <Ban className="size-3.5 mr-1" /> Block
                    </Button>
                    {editingUser === u.id ? (
                      <Button size="sm" disabled={busy} onClick={() => updateUserLimits(u.id)}>
                        <Check className="size-3.5 mr-1" /> Save limits
                      </Button>
                    ) : (
                      <Button size="sm" variant="outline" onClick={() => startEditing(u)}>
                        Edit limits
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => toggleUserExpanded(u.id)}>
                      {isExpanded ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
                    </Button>
                  </div>
                </div>

                {editingUser === u.id && (
                  <div className="mb-4 grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-2xl border bg-muted/30 p-3">
                    <div>
                      <p className="text-[11px] text-muted-foreground mb-1">RPM (-1 = unlimited)</p>
                      <Input type="number" value={editValues.rpm_limit} onChange={e => setEditValues(v => ({ ...v, rpm_limit: Number(e.target.value) }))} />
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground mb-1">RPD (-1 = unlimited)</p>
                      <Input type="number" value={editValues.rpd_limit} onChange={e => setEditValues(v => ({ ...v, rpd_limit: Number(e.target.value) }))} />
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground mb-1">Monthly token budget (-1 = unlimited)</p>
                      <Input type="number" value={editValues.monthly_token_budget} onChange={e => setEditValues(v => ({ ...v, monthly_token_budget: Number(e.target.value) }))} />
                    </div>
                  </div>
                )}

                {isExpanded && (
                  <div className="mt-4 border-t pt-4 space-y-4">
                    <div className="flex flex-wrap gap-2">
                      {([
                        { id: 'keys' as const, label: 'Provider Keys', icon: Key },
                        { id: 'models' as const, label: 'Models', icon: Grid3X3 },
                        { id: 'analytics' as const, label: 'Analytics', icon: BarChart3 },
                      ]).map(t => {
                        const Icon = t.icon
                        const active = (userDetailTab[u.id] ?? 'keys') === t.id
                        return (
                          <Button
                            key={t.id}
                            size="sm"
                            variant={active ? 'default' : 'outline'}
                            className="gap-2"
                            onClick={() => setUserDetailTab(prev => ({ ...prev, [u.id]: t.id }))}
                          >
                            <Icon className="size-3.5" />
                            {t.label}
                          </Button>
                        )
                      })}
                    </div>

                    <p className="text-[11px] text-muted-foreground">
                      Admin-only workspace for <strong className="text-foreground">{u.email}</strong> — same layout as platform Provider Keys / Models / Analytics, scoped to this user.
                    </p>

                    {(userDetailTab[u.id] ?? 'keys') === 'keys' && (
                      <section className="rounded-2xl border bg-card p-4 space-y-4">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-medium flex items-center gap-2">
                              <KeyRound className="size-4" /> Provider Keys
                            </h3>
                            <p className="text-xs text-muted-foreground mt-0.5">
                              Collect optional private keys for this user (extras beyond the shared pool). Sign up on providers with <strong>{u.email}</strong> only if you want exclusive keys.
                            </p>
                          </div>
                          <Button size="sm" variant="outline" onClick={() => setShowAddKey(showAddKey === u.id ? null : u.id)}>
                            <Plus className="size-3.5 mr-1" /> Add key
                          </Button>
                        </div>

                        {showAddKey === u.id && (
                          <div className="rounded-xl border bg-muted/30 p-3 space-y-2">
                            <KeyForm
                              platforms={PLATFORMS}
                              form={newKeyForm}
                              setForm={setNewKeyForm}
                              selected={selectedPlatform}
                              userEmail={u.email}
                              onCancel={() => setShowAddKey(null)}
                              onSave={() => addKey(u.id)}
                              busy={busy}
                            />
                          </div>
                        )}

                        <div className="space-y-2">
                          {userKeys.length === 0 ? (
                            <p className="text-xs text-muted-foreground text-center py-6">No provider keys yet — add keys like on the Provider Keys page.</p>
                          ) : (
                            userKeys.map(k => (
                              <div key={k.id} className="flex items-center justify-between text-sm p-3 rounded-xl border bg-background gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="font-medium">{k.platform}</span>
                                    {k.label && <span className="text-xs text-muted-foreground">{k.label}</span>}
                                    {k.paused && <span className="text-[10px] text-amber-600">Paused</span>}
                                    {!k.enabled && <span className="text-[10px] text-destructive">Disabled</span>}
                                  </div>
                                  <p className="text-xs text-muted-foreground font-mono truncate mt-0.5">{k.maskedKey}</p>
                                </div>
                                <div className="flex gap-0.5 shrink-0">
                                  <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => toggleKeyPaused(k.id, k.paused)}>
                                    {k.paused ? <Play className="size-3.5 text-green-600" /> : <Pause className="size-3.5" />}
                                  </Button>
                                  <Button size="sm" variant="ghost" className="h-8 w-8 p-0 text-destructive" onClick={() => deleteKey(k.id)}>
                                    <Trash2 className="size-3.5" />
                                  </Button>
                                </div>
                              </div>
                            ))
                          )}
                        </div>

                        <div className="rounded-xl border bg-muted/30 p-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                          <div>
                            <p className="text-muted-foreground">RPM</p>
                            <p className="font-medium tabular-nums">{u.rpm_limit < 0 ? 'Unlimited' : u.rpm_limit}</p>
                          </div>
                          <div>
                            <p className="text-muted-foreground">RPD</p>
                            <p className="font-medium tabular-nums">{u.rpd_limit < 0 ? 'Unlimited' : u.rpd_limit}</p>
                          </div>
                          <div>
                            <p className="text-muted-foreground">Month budget</p>
                            <p className="font-medium tabular-nums">{u.monthly_token_budget < 0 ? 'Unlimited' : u.monthly_token_budget.toLocaleString()}</p>
                          </div>
                          <div>
                            <p className="text-muted-foreground">Used (today / month)</p>
                            <p className="font-medium tabular-nums">{u.tokens_used_today.toLocaleString()} / {u.tokens_used_month.toLocaleString()}</p>
                          </div>
                        </div>
                      </section>
                    )}

                    {(userDetailTab[u.id] ?? 'keys') === 'models' && (
                      <section className="rounded-2xl border bg-card p-4 space-y-3">
                        <div>
                          <h3 className="text-sm font-medium flex items-center gap-2">
                            <Settings className="size-4" /> Models
                          </h3>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            Models unlocked by this user's provider keys (same idea as the Models page, scoped to {u.email}).
                          </p>
                        </div>
                        <div className="space-y-2 max-h-[420px] overflow-y-auto">
                          {!userModels[u.id] ? (
                            <p className="text-xs text-muted-foreground text-center py-6">Loading models...</p>
                          ) : userModels[u.id].length === 0 ? (
                            <p className="text-xs text-muted-foreground text-center py-6">No models — assign Provider Keys first.</p>
                          ) : (
                            userModels[u.id].map((m, idx) => (
                              <div key={idx} className="flex items-center justify-between gap-3 p-3 rounded-xl border bg-background text-sm">
                                <div className="min-w-0">
                                  <p className="font-medium truncate">{m.display_name || m.model_id}</p>
                                  <p className="text-xs text-muted-foreground font-mono truncate">{m.model_id}</p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="text-[11px] text-muted-foreground">{m.platform}</span>
                                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-muted text-muted-foreground">{m.size_label}</span>
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </section>
                    )}

                    {(userDetailTab[u.id] ?? 'keys') === 'analytics' && (
                      <section className="rounded-2xl border bg-card p-4">
                        <AnalyticsPage
                          embedded
                          userId={u.id}
                          label={`Analytics for ${u.email} — same charts as platform Analytics.`}
                        />
                      </section>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-3 text-xs text-muted-foreground mt-3 flex-wrap">
                  <span>RPM: {u.rpm_limit < 0 ? '∞' : u.rpm_limit}</span>
                  <span>RPD: {u.rpd_limit < 0 ? '∞' : u.rpd_limit}</span>
                  <span>Keys: {u.use_own_keys ? 'Own only' : 'Admin pool'}</span>
                  <span className="ml-auto">Created: {u.created_at?.slice(0, 10)}</span>
                </div>
              </div>
            )
          })
        )}
      </div>

      <div className="mt-8 pt-6 border-t space-y-3">
        <div>
          <h3 className="text-sm font-medium flex items-center gap-2">
            <Ban className="size-4" /> Permanently blocked
          </h3>
          <p className="text-xs text-muted-foreground mt-1">
            These emails/mobiles cannot sign up again. Unblock to allow a new registration.
          </p>
        </div>
        {(blockedData?.blocked ?? []).length === 0 ? (
          <p className="text-xs text-muted-foreground py-2">No permanently blocked identities.</p>
        ) : (
          (blockedData?.blocked ?? []).map(b => {
            const label = [b.email, b.mobile].filter(Boolean).join(' · ') || `Block #${b.id}`
            return (
              <div key={b.id} className="rounded-2xl border bg-card px-4 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">{label}</p>
                  {b.reason && <p className="text-[11px] text-muted-foreground truncate">{b.reason}</p>}
                  <p className="text-[10px] text-muted-foreground">{b.created_at}</p>
                </div>
                <Button size="sm" variant="outline" onClick={() => unblockIdentity(b.id, label)}>
                  Unblock
                </Button>
              </div>
            )
          })
        )}
      </div>

      {addUserOpen && (
        <AddUserDialog
          onClose={() => setAddUserOpen(false)}
          onCreated={created => {
            setAddUserOpen(false)
            setTokenModal(created)
            refetchUsers()
          }}
        />
      )}

      {/* Approval wizard: keys + limits for this user's email */}
      {approveUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => !busy && setApproveUser(null)}>
          <div className="bg-card border rounded-3xl p-6 max-w-xl w-full max-h-[90vh] overflow-y-auto shadow-2xl" onClick={e => e.stopPropagation()}>
            <h3 className="text-base font-semibold mb-1">Setup & Approve User</h3>
            <p className="text-xs text-muted-foreground mb-4">
              Collect free API keys using <strong className="text-foreground">{approveUser.email}</strong>
              {approveUser.name ? ` (${approveUser.name})` : ''}, optionally assign private keys (for Own keys mode),
              set limits, then approve. Default mode is Admin pool — flip Own keys after approval if needed.
            </p>

            <div className="rounded-2xl border bg-muted/30 p-3 mb-4 space-y-2">
              <p className="text-xs font-medium">Limits</p>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <p className="text-[10px] text-muted-foreground mb-1">RPM</p>
                  <Input type="number" className="h-8 text-xs" value={approveLimits.rpm_limit} onChange={e => setApproveLimits(v => ({ ...v, rpm_limit: Number(e.target.value) }))} />
                </div>
                <div>
                  <p className="text-[10px] text-muted-foreground mb-1">RPD</p>
                  <Input type="number" className="h-8 text-xs" value={approveLimits.rpd_limit} onChange={e => setApproveLimits(v => ({ ...v, rpd_limit: Number(e.target.value) }))} />
                </div>
                <div>
                  <p className="text-[10px] text-muted-foreground mb-1">Month tokens</p>
                  <Input type="number" className="h-8 text-xs" value={approveLimits.monthly_token_budget} onChange={e => setApproveLimits(v => ({ ...v, monthly_token_budget: Number(e.target.value) }))} />
                </div>
              </div>
              <p className="text-[10px] text-muted-foreground">Use -1 for unlimited.</p>
            </div>

            <div className="rounded-2xl border bg-muted/30 p-3 mb-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium">Provider API keys for this user</p>
                <span className="text-[10px] text-muted-foreground">{draftKeys.length} queued</span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Same options as admin Provider Keys. Sign up on each provider with <strong>{approveUser.email}</strong>, then paste the key here. Users cannot see or edit these keys.
              </p>

              <KeyForm
                platforms={PLATFORMS}
                form={draftForm}
                setForm={setDraftForm}
                selected={draftPlatform}
                userEmail={approveUser.email}
                onCancel={() => setDraftForm({ platform: '', key: '', label: '' })}
                onSave={addDraftKey}
                busy={false}
                saveLabel="Queue key"
              />

              {draftKeys.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {draftKeys.map((dk, i) => (
                    <div key={i} className="flex items-center justify-between text-xs rounded-lg bg-background px-2 py-1.5">
                      <span className="font-medium">{dk.platform}</span>
                      <span className="text-muted-foreground font-mono truncate mx-2">{dk.key ? `${dk.key.slice(0, 8)}…` : '(keyless)'}</span>
                      <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-destructive" onClick={() => setDraftKeys(prev => prev.filter((_, j) => j !== i))}>
                        <Trash2 className="size-3" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {approveError && <p className="text-xs text-destructive mb-3">{approveError}</p>}

            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setApproveUser(null)}>Cancel</Button>
              <Button size="sm" className="bg-green-600 hover:bg-green-700" disabled={busy} onClick={submitApproval}>
                {busy ? 'Saving…' : 'Approve & issue token'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {tokenModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => { setTokenModal(null); setCopied(false) }}>
          <div className="bg-card border rounded-3xl p-6 max-w-lg w-full mx-4 shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 mb-4">
              <div className="size-10 rounded-full bg-primary/10 flex items-center justify-center">
                <Key className="size-5 text-primary" />
              </div>
              <div>
                <h3 className="text-base font-semibold">Personal API Token</h3>
                <p className="text-xs text-muted-foreground">For user: {tokenModal.email}</p>
              </div>
            </div>
            <p className="text-xs text-muted-foreground mb-2">
              User can find this under Settings → API Access for chat and agents (Cline, etc.).
            </p>
            <div className="flex gap-2 mb-4">
              <Input id="personal-token-input" value={tokenModal.token} readOnly className="font-mono text-xs flex-1" />
              <Button size="sm" variant="outline" onClick={() => copyToken(tokenModal.token)}>
                {copied ? <CheckCheck className="size-3.5" /> : <Copy className="size-3.5" />}
              </Button>
            </div>
            <div className="flex justify-end">
              <Button size="sm" variant="outline" onClick={() => { setTokenModal(null); setCopied(false) }}>Close</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function KeyForm({
  platforms,
  form,
  setForm,
  selected,
  userEmail,
  onCancel,
  onSave,
  busy,
  saveLabel = 'Save key',
}: {
  platforms: typeof BASE_PLATFORMS
  form: { platform: string; key: string; label: string }
  setForm: (fn: (v: { platform: string; key: string; label: string }) => { platform: string; key: string; label: string }) => void
  selected?: (typeof BASE_PLATFORMS)[number]
  userEmail: string
  onCancel: () => void
  onSave: () => void
  busy: boolean
  saveLabel?: string
}) {
  return (
    <div className="space-y-2">
      <select
        className="w-full h-8 text-xs rounded border bg-background px-2"
        value={form.platform}
        onChange={e => setForm(v => ({ ...v, platform: e.target.value }))}
      >
        <option value="">Select platform...</option>
        {platforms.map(p => (
          <option key={p.value} value={p.value}>{p.label}</option>
        ))}
      </select>
      {selected?.url && (
        <a
          href={selected.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:underline"
        >
          Get API key for {userEmail} <ExternalLink className="size-3" />
        </a>
      )}
      <Input
        className="h-8 text-xs"
        placeholder="Label (optional)"
        value={form.label}
        onChange={e => setForm(v => ({ ...v, label: e.target.value }))}
      />
      {!selected?.keyless && (
        <Input
          className="h-8 text-xs font-mono"
          type="password"
          placeholder="Paste API key here..."
          value={form.key}
          onChange={e => setForm(v => ({ ...v, key: e.target.value }))}
        />
      )}
      <div className="flex gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button
          size="sm"
          disabled={busy || !form.platform || (!selected?.keyless && !form.key.trim())}
          onClick={onSave}
        >
          {saveLabel}
        </Button>
      </div>
    </div>
  )
}
