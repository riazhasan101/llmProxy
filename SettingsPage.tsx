import { useState, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/page-header'
import { Eye, EyeOff, Copy, Check, Users, BarChart3, Settings, Key } from 'lucide-react'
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
}

interface ApiKeyData {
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

interface UserListItem {
  id: number
  email: string
  role: string
  disabled: number
}

export default function SettingsPage() {
  const navigate = useNavigate()
  const [copied, setCopied] = useState(false)
  const [showKey, setShowKey] = useState(false)
  const [currentUser, setCurrentUser] = useState<UserData | null>(null)
  const [isAdmin, setIsAdmin] = useState(false)

  const { data: keyData } = useQuery<ApiKeyData>({
    queryKey: ['unified-key'],
    queryFn: () => apiFetch('/api/settings/api-key'),
  })

  const { data: userInfo } = useQuery<{ user: UserData; usage: { today: { requests: number; tokens: number }; month: { tokens: number } } }>({
    queryKey: ['user/me'],
    queryFn: () => apiFetch('/api/user/me'),
  })

  const { data: usersData } = useQuery<{ users: UserListItem[] }>({
    queryKey: ['admin/users'],
    queryFn: () => apiFetch('/api/admin/users'),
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

        {/* Admin Users Block */}
        {isAdmin && (
          <div className="rounded-3xl border bg-card p-6">
            <div className="flex items-center gap-2 mb-4">
              <Users className="size-4" />
              <h2 className="text-sm font-medium">Admin: Users</h2>
            </div>
            <p className="text-xs text-muted-foreground mb-4">
              {usersData?.users?.length ?? 0} registered user{(usersData?.users?.length ?? 0) === 1 ? '' : 's'}
            </p>
            <div className="space-y-2 mb-4">
              {(usersData?.users ?? []).slice(0, 5).map(u => (
                <div key={u.id} className="flex items-center justify-between text-sm">
                  <span className="truncate">{u.email}</span>
                  <span className={`text-xs ${u.disabled ? 'text-destructive' : 'text-green-600'}`}>
                    {u.disabled ? 'Disabled' : u.role}
                  </span>
                </div>
              ))}
            </div>
            <Button size="sm" variant="outline" className="w-full" onClick={() => navigate('/users')}>
              Manage users
            </Button>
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