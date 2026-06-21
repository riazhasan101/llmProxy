import { useState, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/page-header'
import { Eye, EyeOff, Copy, Check, Users, BarChart3, Settings, Key, Plus, Pause, Play, Trash2 } from 'lucide-react'
import { useNavigate } from 'react-router-dom'

interface UserData {
  id: number
  email: string
  role: string
  rpm_limit: number
  rpd_limit: number
  monthly_token_budget: number
  tokens_used_today: number
  tokens_used_month: number
  disabled: number
  created_at: string
}

interface ApiKeyData {
  id: number
  platform: string
  label: string
  maskedKey: string
  userId: number
  userEmail: string
  status: string
  enabled: boolean
  paused: boolean
  createdAt: string
}

interface UnifiedKeyData {
  apiKey: string
}

interface FallbackEntry {
  modelDbId: number
  priority: number
  enabled: boolean
  platform: string
  modelId: string
  displayName: string
  keyCount: number
}

export default function SettingsPage() {
  const navigate = useNavigate()
  const [copied, setCopied] = useState(false)
  const [showKey, setShowKey] = useState(false)
  const [currentUser, setCurrentUser] = useState<UserData | null>(null)
  const [isAdmin, setIsAdmin] = useState(false)
  const [showAddKey, setShowAddKey] = useState<number | null>(null)
  const [newKeyForm, setNewKeyForm] = useState({ platform: '', key: '', label: '' })

  const { data: keyData } = useQuery<UnifiedKeyData>({
    queryKey: ['unified-key'],
    queryFn: () => apiFetch('/api/settings/api-key'),
  })

  const { data: userInfo } = useQuery<{ user: UserData; usage: { today: { requests: number; tokens: number }; month: { tokens: number } } }>({
    queryKey: ['user/me'],
    queryFn: () => apiFetch('/api/user/me'),
  })

  const { data: usersData, refetch: refetchUsers } = useQuery<{ users: UserData[] }>({
    queryKey: ['admin/users'],
    queryFn: () => apiFetch('/api/user-keys/users'),
    enabled: isAdmin,
  })

  const { data: keysData, refetch: refetchKeys } = useQuery<ApiKeyData[]>({
    queryKey: ['admin/keys'],
    queryFn: () => apiFetch('/api/user-keys'),
    enabled: isAdmin,
  })

  const { data: fallbackEntries = [] } = useQuery<FallbackEntry[]>({
    queryKey: ['fallback'],
    queryFn: () => apiFetch('/api/fallback'),
  })

  useEffect(() => {
    if (userInfo?.user) {
      setCurrentUser(userInfo.user)
      setIsAdmin(userInfo.user.role === 'admin')
    }
  }, [userInfo])

  const apiKey = keyData?.apiKey ?? ''
  const masked = apiKey ? apiKey.slice(0, 13) + '\u2022'.repeat(32) : '\u2026'
  const selectedModels = fallbackEntries.filter(e => e.enabled && e.keyCount > 0)

  function copyKey(): void {
    navigator.clipboard.writeText(apiKey)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const todayTokens = userInfo?.usage?.today?.tokens ?? 0
  const monthTokens = userInfo?.usage?.month?.tokens ?? 0
  const budget = currentUser?.monthly_token_budget ?? 1000000
  const rpmLimit = currentUser?.rpm_limit ?? 60
  const rpdLimit = currentUser?.rpd_limit ?? 1000
  const todayRequests = userInfo?.usage?.today?.requests ?? 0

  async function toggleKeyPaused(keyId: number, current: boolean) {
    await apiFetch(`/api/user-keys/${keyId}/pause`, {
      method: 'PATCH',
      body: JSON.stringify({ paused: !current }),
    })
    refetchKeys()
  }

  async function deleteKey(keyId: number) {
    if (confirm('Delete this API key?')) {
      await apiFetch(`/api/user-keys/${keyId}`, { method: 'DELETE' })
      refetchKeys()
    }
  }

  async function addKey(userId: number) {
    await apiFetch('/api/user-keys', {
      method: 'POST',
      body: JSON.stringify({
        userId,
        platform: newKeyForm.platform,
        key: newKeyForm.key,
        label: newKeyForm.label,
      }),
    })
    setShowAddKey(null)
    setNewKeyForm({ platform: '', key: '', label: '' })
    refetchKeys()
  }

  async function toggleUserDisabled(userId: number, current: number) {
    await apiFetch(`/api/user-keys/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ disabled: current ? 0 : 1 }),
    })
    refetchUsers()
  }

  return (
    <div className="min-h-screen">
      <PageHeader
        title="Settings"
        description="Manage your account, models, and analytics."
      />

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {/* API Keys Block */}
        <div className="rounded-3xl border bg-card p-6">
          <div className="flex items-center gap-2 mb-4">
            <Key className="size-4" />
            <h2 className="text-sm font-medium">API Keys</h2>
          </div>
          <p className="text-xs text-muted-foreground mb-4">
            Unified API key for all providers.
          </p>
          <div className="flex items-center gap-2 mb-3">
            <code className="flex-1 font-mono text-sm bg-muted px-3 py-2 rounded-lg select-all truncate tabular-nums border">
              {showKey ? apiKey : masked}
            </code>
            <Button variant="outline" size="sm" onClick={() => setShowKey(!showKey)}>
              {showKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </Button>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" className="gap-2" onClick={copyKey}>
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
            <Button size="sm" variant="outline" className="gap-2" onClick={() => navigate('/keys')}>
              Manage keys
            </Button>
          </div>
        </div>

        {/* Usage & Limits Block */}
        <div className="rounded-3xl border bg-card p-6">
          <div className="flex items-center gap-2 mb-4">
            <BarChart3 className="size-4" />
            <h2 className="text-sm font-medium">Usage & Limits</h2>
          </div>
          <div className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Today requests</span>
              <span className="font-medium">{todayRequests}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Today tokens</span>
              <span className="font-medium">{todayTokens}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Month tokens</span>
              <span className="font-medium">{monthTokens}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Monthly budget</span>
              <span className="font-medium">{budget.toLocaleString()}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">RPM limit</span>
              <span className="font-medium">{rpmLimit}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">RPD limit</span>
              <span className="font-medium">{rpdLimit}</span>
            </div>
          </div>
          <Button size="sm" variant="outline" className="mt-4 w-full" onClick={() => navigate('/analytics')}>
            View analytics
          </Button>
        </div>

        {/* Models Block */}
        <div className="rounded-3xl border bg-card p-6">
          <div className="flex items-center gap-2 mb-4">
            <Settings className="size-4" />
            <h2 className="text-sm font-medium">Models</h2>
          </div>
          <p className="text-xs text-muted-foreground mb-4">
            {selectedModels.length} active model{selectedModels.length === 1 ? '' : 's'}
          </p>
          <div className="space-y-2 mb-4">
            {selectedModels.slice(0, 5).map(m => (
              <div key={m.modelDbId} className="flex items-center justify-between text-sm">
                <span className="truncate">{m.displayName}</span>
                <span className="text-xs text-muted-foreground">{m.platform}</span>
              </div>
            ))}
            {selectedModels.length === 0 && (
              <p className="text-xs text-muted-foreground">No active models.</p>
            )}
          </div>
          <Button size="sm" variant="outline" className="w-full" onClick={() => navigate('/models/chat')}>
            Manage models
          </Button>
        </div>

        {/* User Management Block */}
        {isAdmin && (
          <div className="rounded-3xl border bg-card p-6 xl:col-span-2">
            <div className="flex items-center gap-2 mb-4">
              <Users className="size-4" />
              <h2 className="text-sm font-medium">User Management</h2>
            </div>

            <div className="space-y-3 max-h-[400px] overflow-y-auto">
              {usersData?.users?.map(u => (
                <div key={u.id} className={`rounded-xl border bg-muted/30 p-3 ${u.disabled ? 'opacity-50' : ''}`}>
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm font-medium truncate">{u.email}</span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded ${u.role === 'admin' ? 'bg-amber-100 text-amber-700' : 'bg-muted text-muted-foreground'}`}>
                        {u.role}
                      </span>
                    </div>
                    <div className="flex gap-1 shrink-0">
                      <Button 
                        size="sm" 
                        variant="ghost" 
                        onClick={() => setShowAddKey(showAddKey === u.id ? null : u.id)}
                        className="h-7 w-7 p-0"
                      >
                        <Plus className="size-3.5" />
                      </Button>
                      <Button 
                        size="sm" 
                        variant="ghost" 
                        onClick={() => toggleUserDisabled(u.id, u.disabled)}
                        className="h-7 w-7 p-0"
                      >
                        {u.disabled ? <Play className="size-3.5 text-green-600" /> : <Pause className="size-3.5 text-orange-600" />}
                      </Button>
                    </div>
                  </div>

                  {showAddKey === u.id && (
                    <div className="mb-2 p-2 rounded-lg bg-background/80 space-y-2">
                      <select
                        className="w-full h-7 text-xs rounded border bg-background px-2"
                        value={newKeyForm.platform}
                        onChange={e => setNewKeyForm(v => ({ ...v, platform: e.target.value }))}
                      >
                        <option value="">Select platform...</option>
                        <option value="google">Google</option>
                        <option value="openrouter">OpenRouter</option>
                        <option value="github">GitHub</option>
                        <option value="groq">Groq</option>
                        <option value="cerebras">Cerebras</option>
                        <option value="sambanova">SambaNova</option>
                        <option value="nvidia">NVIDIA</option>
                        <option value="mistral">Mistral</option>
                        <option value="cohere">Cohere</option>
                        <option value="cloudflare">Cloudflare</option>
                        <option value="ollama">Ollama</option>
                        <option value="huggingface">HuggingFace</option>
                        <option value="custom">Custom</option>
                      </select>
                      <Input
                        className="h-7 text-xs"
                        placeholder="Label (optional)"
                        value={newKeyForm.label}
                        onChange={e => setNewKeyForm(v => ({ ...v, label: e.target.value }))}
                      />
                      <Input
                        className="h-7 text-xs font-mono"
                        type="password"
                        placeholder="Paste API key here..."
                        value={newKeyForm.key}
                        onChange={e => setNewKeyForm(v => ({ ...v, key: e.target.value }))}
                      />
                      <div className="flex gap-2">
                        <Button size="sm" variant="ghost" onClick={() => setShowAddKey(null)} className="h-6 text-xs">Cancel</Button>
                        <Button size="sm" onClick={() => addKey(u.id)} disabled={!newKeyForm.platform || !newKeyForm.key} className="h-6 text-xs">
                          Add Key
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-1">
                    {keysData?.filter((k: any) => k.userId === u.id).map((k: any) => (
                      <div key={k.id} className={`flex items-center justify-between text-xs p-1.5 rounded bg-background/50 ${k.paused ? 'opacity-40' : ''}`}>
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span className="font-medium shrink-0">{k.platform}</span>
                          <span className="text-muted-foreground truncate font-mono text-[10px]">{k.maskedKey}</span>
                        </div>
                        <div className="flex gap-0.5 shrink-0">
                          <Button 
                            size="sm" 
                            variant="ghost" 
                            onClick={() => toggleKeyPaused(k.id, k.paused)}
                            className="h-6 w-6 p-0"
                            title={k.paused ? 'Resume' : 'Pause'}
                          >
                            {k.paused ? <Play className="size-3 text-green-600" /> : <Pause className="size-3" />}
                          </Button>
                          <Button 
                            size="sm" 
                            variant="ghost" 
                            onClick={() => deleteKey(k.id)}
                            className="h-6 w-6 p-0 text-destructive"
                            title="Delete"
                          >
                            <Trash2 className="size-3" />
                          </Button>
                        </div>
                      </div>
                    ))}
                    {keysData?.filter((k: any) => k.userId === u.id).length === 0 && (
                      <p className="text-[10px] text-muted-foreground italic py-1">No API keys configured</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Admin Analytics Block */}
        {isAdmin && (
          <div className="rounded-3xl border bg-card p-6">
            <div className="flex items-center gap-2 mb-4">
              <BarChart3 className="size-4" />
              <h2 className="text-sm font-medium">Admin: Analytics</h2>
            </div>
            <p className="text-xs text-muted-foreground mb-4">
              Platform usage and token consumption.
            </p>
            <Button size="sm" variant="outline" className="w-full" onClick={() => navigate('/analytics')}>
              Open analytics
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}