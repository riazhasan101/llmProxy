import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAllPlatforms } from '@/lib/gateways'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/page-header'
import { AccountSecurityCard } from '@/components/account-security-card'
import { Copy, Check, Shield, Clock, XCircle, Eye, EyeOff, Plus, Trash2 } from 'lucide-react'

interface UserStatus {
  user: {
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
  usage: {
    today: { requests: number; tokens: number }
    month: { tokens: number }
  }
}

interface ProviderKeyRow {
  id: number
  platform: string
  label: string
  maskedKey: string
  status: string
  enabled: boolean
  paused: boolean
  source: 'byok' | 'assigned'
  createdAt: string
}

const BASE_BYOK_PLATFORMS = [
  { value: 'google', label: 'Google AI Studio' },
  { value: 'groq', label: 'Groq' },
  { value: 'cerebras', label: 'Cerebras' },
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'github', label: 'GitHub Models' },
  { value: 'mistral', label: 'Mistral' },
  { value: 'nvidia', label: 'NVIDIA NIM' },
  { value: 'cohere', label: 'Cohere' },
  { value: 'sambanova', label: 'SambaNova' },
  { value: 'huggingface', label: 'HuggingFace' },
  { value: 'ollama', label: 'Ollama Cloud' },
  { value: 'zhipu', label: 'Zhipu AI' },
  { value: 'opencode', label: 'OpenCode Zen' },
]

/** Which Settings section this component renders (no nested duplicate tabs). */
export type AccountSection = 'dashboard' | 'keys' | 'models'

export default function AccountPage({
  embedded = false,
  section = 'dashboard',
}: {
  embedded?: boolean
  section?: AccountSection
}) {
  const BYOK_PLATFORMS = useAllPlatforms(BASE_BYOK_PLATFORMS)
  const queryClient = useQueryClient()
  const [copied, setCopied] = useState<'key' | 'url' | null>(null)
  const [showFullKey, setShowFullKey] = useState(false)
  const [byokForm, setByokForm] = useState({ platform: '', key: '', label: '' })
  const [byokError, setByokError] = useState('')

  const { data: userInfo } = useQuery<UserStatus>({
    queryKey: ['user/me'],
    queryFn: () => apiFetch('/api/user/me'),
  })

  const { data: keyData } = useQuery<{ apiKey: string; hasKey: boolean; baseUrl: string }>({
    queryKey: ['user/api-key', showFullKey],
    queryFn: () => apiFetch(`/api/user/api-key?reveal=${showFullKey ? 'true' : 'false'}`),
    enabled: section === 'keys',
  })

  const { data: poolStatus } = useQuery<{ poolEnabled: boolean; platforms: string[]; useOwnKeys?: boolean }>({
    queryKey: ['user/pool-status'],
    queryFn: () => apiFetch('/api/user/pool-status'),
    enabled: section === 'keys' || section === 'models',
  })

  const useOwnKeys = (userInfo?.user?.use_own_keys ?? 0) === 1

  const { data: providerKeys, refetch: refetchProviderKeys } = useQuery<{ keys: ProviderKeyRow[] }>({
    queryKey: ['user/provider-keys'],
    queryFn: () => apiFetch('/api/user/provider-keys'),
    enabled: section === 'keys' && !!userInfo && useOwnKeys,
  })

  const { data: models } = useQuery<{ models: { platform: string; model_id: string; display_name: string; size_label: string }[] }>({
    queryKey: ['user/models'],
    queryFn: () => apiFetch('/api/user/models'),
    enabled: section === 'models',
  })

  const addByok = useMutation({
    mutationFn: (body: { platform: string; key?: string; label?: string }) =>
      apiFetch('/api/user/provider-keys', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      setByokForm({ platform: '', key: '', label: '' })
      setByokError('')
      refetchProviderKeys()
      queryClient.invalidateQueries({ queryKey: ['user/models'] })
      queryClient.invalidateQueries({ queryKey: ['user/pool-status'] })
    },
    onError: (err: Error) => setByokError(err.message),
  })

  const deleteByok = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/user/provider-keys/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      refetchProviderKeys()
      queryClient.invalidateQueries({ queryKey: ['user/models'] })
    },
  })

  async function copyText(text: string, kind: 'key' | 'url') {
    await navigator.clipboard.writeText(text)
    setCopied(kind)
    setTimeout(() => setCopied(null), 2000)
  }

  const user = userInfo?.user
  if (!user) return null

  const statusConfig: Record<string, { icon: typeof Clock; label: string; color: string }> = {
    pending: { icon: Clock, label: 'Pending Approval', color: 'text-yellow-600 bg-yellow-50 dark:bg-yellow-900/20' },
    approved: { icon: Shield, label: 'Approved', color: 'text-green-600 bg-green-50 dark:bg-green-900/20' },
    declined: { icon: XCircle, label: 'Declined', color: 'text-red-600 bg-red-50 dark:bg-red-900/20' },
  }

  const effectiveStatus = user.role === 'admin' ? 'approved' : user.status
  const status = statusConfig[effectiveStatus] ?? statusConfig.pending
  const StatusIcon = status.icon
  const baseUrl = keyData?.baseUrl || `${window.location.origin}/v1`
  const displayKey = showFullKey && keyData?.apiKey ? keyData.apiKey : (keyData?.hasKey ? '•••••••••••••••' : 'Not issued yet')
  const isUser = user.role !== 'admin'

  return (
    <div className={embedded ? '' : 'min-h-screen'}>
      {!embedded && (
        <PageHeader
          title={section === 'dashboard' ? 'My Accounts' : section === 'keys' ? 'API Keys' : 'Models'}
          description={
            section === 'dashboard'
              ? 'Your profile and usage summary.'
              : section === 'keys'
                ? 'Personal API key for chat and agents — plus optional BYOK.'
                : 'Models from the shared pool and your own keys.'
          }
        />
      )}

      <div className={`space-y-4 ${embedded ? '' : 'max-w-2xl mx-auto'}`}>
        {section === 'dashboard' && <AccountSecurityCard currentEmail={user.email} />}

        {section === 'dashboard' && (
          <div className="rounded-3xl border bg-card p-6">
            <div className="mb-4">
              <p className="text-sm font-medium">{user.name || user.email}</p>
              <p className="text-xs text-muted-foreground">{user.email}</p>
              {user.mobile && <p className="text-[11px] text-muted-foreground">{user.mobile}</p>}
              <div className={`inline-flex items-center gap-1.5 mt-2 text-[11px] px-2 py-0.5 rounded-full font-medium ${status.color}`}>
                <StatusIcon className="size-3" />
                {status.label}
              </div>
              {effectiveStatus === 'pending' && (
                <p className="text-xs text-muted-foreground mt-3">
                  Wait for Approval — once an administrator approves you, you can use the shared pool (and optional BYOK) with your personal API key.
                </p>
              )}
            </div>

            {user.role !== 'admin' && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                <div className="rounded-xl bg-muted/40 p-3">
                  <p className="text-[10px] text-muted-foreground">Today req</p>
                  <p className="text-sm font-medium">{userInfo?.usage.today.requests ?? 0}</p>
                </div>
                <div className="rounded-xl bg-muted/40 p-3">
                  <p className="text-[10px] text-muted-foreground">Today tokens</p>
                  <p className="text-sm font-medium">{(userInfo?.usage.today.tokens ?? 0).toLocaleString()}</p>
                </div>
                <div className="rounded-xl bg-muted/40 p-3">
                  <p className="text-[10px] text-muted-foreground">Month tokens</p>
                  <p className="text-sm font-medium">{(user.tokens_used_month ?? 0).toLocaleString()}</p>
                </div>
                <div className="rounded-xl bg-muted/40 p-3">
                  <p className="text-[10px] text-muted-foreground">Budget</p>
                  <p className="text-sm font-medium">
                    {user.monthly_token_budget < 0
                      ? 'Unlimited'
                      : user.monthly_token_budget.toLocaleString()}
                  </p>
                </div>
              </div>
            )}

            {user.role === 'admin' && (
              <div className="rounded-xl bg-muted/40 p-3 mt-3">
                <p className="text-xs text-muted-foreground">
                  Admin: <strong className="text-foreground">no RPM / RPD / token limits</strong>.
                  Put provider keys in the <strong className="text-foreground">API Keys</strong> tab as a shared pool.
                  Optionally assign private extras under User Management, or let users add BYOK.
                </p>
              </div>
            )}
          </div>
        )}

        {section === 'keys' && effectiveStatus === 'approved' && !user.disabled && (
          <>
            <div className="rounded-3xl border bg-card p-6 space-y-5">
              <div>
                <h3 className="text-sm font-medium mb-1">Base URL</h3>
                <p className="text-xs text-muted-foreground mb-2">
                  Use this OpenAI-compatible endpoint in Cline, Continue, Cursor, or any OpenAI SDK.
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 text-xs font-mono bg-muted px-3 py-2 rounded-lg truncate select-all">
                    {baseUrl}
                  </code>
                  <Button size="sm" variant="outline" className="shrink-0" onClick={() => copyText(baseUrl, 'url')}>
                    {copied === 'url' ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                  </Button>
                </div>
              </div>

              <div>
                <h3 className="text-sm font-medium mb-1">Your Personal API Key</h3>
                <p className="text-xs text-muted-foreground mb-2">
                  Pass as <code className="bg-muted px-1 rounded">Authorization: Bearer …</code>. Keep it secret — it is unique to your account.
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 text-xs font-mono bg-muted px-3 py-2 rounded-lg truncate select-all">
                    {displayKey}
                  </code>
                  <Button size="sm" variant="outline" className="shrink-0" onClick={() => setShowFullKey(!showFullKey)}>
                    {showFullKey ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="shrink-0"
                    disabled={!showFullKey || !keyData?.apiKey}
                    onClick={() => keyData?.apiKey && copyText(keyData.apiKey, 'key')}
                  >
                    {copied === 'key' ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                  </Button>
                </div>
              </div>

              {isUser && (
                <div className="rounded-xl bg-muted/40 p-3 text-xs text-muted-foreground space-y-1">
                  {useOwnKeys ? (
                    <>
                      <p className="font-medium text-foreground">Own keys mode</p>
                      <p>
                        Your account uses only provider keys assigned to you or that you add below.
                        Limits: RPM {userInfo?.user.rpm_limit ?? '—'} · RPD {userInfo?.user.rpd_limit ?? '—'} · monthly tokens{' '}
                        {(userInfo?.user.monthly_token_budget ?? 0) < 0 ? '∞' : (userInfo?.user.monthly_token_budget ?? 0).toLocaleString()}.
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="font-medium text-foreground">Shared admin pool</p>
                      {poolStatus?.poolEnabled ? (
                        <p>
                          You use admin pool keys for:{' '}
                          <strong className="text-foreground">{poolStatus.platforms.join(', ')}</strong>.
                          Usage stays within your account limits (RPM / RPD / monthly tokens).
                        </p>
                      ) : (
                        <p>No shared pool yet — ask an admin to add provider keys, or ask them to enable Own keys for your account.</p>
                      )}
                    </>
                  )}
                </div>
              )}

              <div className="rounded-xl bg-muted/40 p-3 text-xs text-muted-foreground space-y-1">
                <p className="font-medium text-foreground">Agent setup (example)</p>
                <p>Base URL: <code className="font-mono">{baseUrl}</code></p>
                <p>API Key: your personal key above</p>
                <p>Model: <code className="font-mono">auto</code> (or any model under Models)</p>
              </div>
            </div>

            {isUser && useOwnKeys && (
              <div className="rounded-3xl border bg-card p-6 space-y-4">
                <div>
                  <h3 className="text-sm font-medium mb-1">My provider keys (BYOK)</h3>
                  <p className="text-xs text-muted-foreground">
                    Add your own free-tier keys. Admin-assigned keys also appear here. Shared admin pool is off for your account.
                  </p>
                </div>

                <div className="flex flex-wrap gap-2 items-end">
                  <div className="space-y-1">
                    <p className="text-[10px] text-muted-foreground">Platform</p>
                    <select
                      className="h-9 rounded-md border bg-background px-2 text-xs min-w-[160px]"
                      value={byokForm.platform}
                      onChange={e => setByokForm(f => ({ ...f, platform: e.target.value }))}
                    >
                      <option value="">Select…</option>
                      {BYOK_PLATFORMS.map(p => (
                        <option key={p.value} value={p.value}>{p.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1 flex-1 min-w-[180px]">
                    <p className="text-[10px] text-muted-foreground">API key</p>
                    <Input
                      type="password"
                      className="h-9 text-xs font-mono"
                      value={byokForm.key}
                      onChange={e => setByokForm(f => ({ ...f, key: e.target.value }))}
                      placeholder="paste your key"
                    />
                  </div>
                  <div className="space-y-1">
                    <p className="text-[10px] text-muted-foreground">Label</p>
                    <Input
                      className="h-9 text-xs w-[120px]"
                      value={byokForm.label}
                      onChange={e => setByokForm(f => ({ ...f, label: e.target.value }))}
                      placeholder="optional"
                    />
                  </div>
                  <Button
                    size="sm"
                    disabled={!byokForm.platform || !byokForm.key.trim() || addByok.isPending}
                    onClick={() => addByok.mutate({
                      platform: byokForm.platform,
                      key: byokForm.key.trim(),
                      label: byokForm.label.trim() || undefined,
                    })}
                  >
                    <Plus className="size-3.5 mr-1" />
                    {addByok.isPending ? 'Adding…' : 'Add'}
                  </Button>
                </div>
                {byokError && <p className="text-xs text-destructive">{byokError}</p>}

                <div className="space-y-2">
                  {(providerKeys?.keys ?? []).length === 0 ? (
                    <p className="text-xs text-muted-foreground text-center py-4">No personal provider keys yet.</p>
                  ) : (
                    providerKeys!.keys.map(k => (
                      <div key={k.id} className="flex items-center gap-2 rounded-xl bg-muted/40 px-3 py-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium truncate">{k.platform}{k.label ? ` · ${k.label}` : ''}</p>
                          <p className="text-[11px] text-muted-foreground font-mono">{k.maskedKey}</p>
                        </div>
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground shrink-0">
                          {k.source === 'byok' ? 'BYOK' : 'Assigned'}
                        </span>
                        {k.source === 'byok' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 w-8 p-0 text-destructive"
                            disabled={deleteByok.isPending}
                            onClick={() => {
                              if (confirm('Delete this provider key?')) deleteByok.mutate(k.id)
                            }}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {section === 'keys' && (effectiveStatus !== 'approved' || user.disabled) && (
          <p className="text-sm text-muted-foreground text-center py-8">
            API keys are available after your account is approved and active.
          </p>
        )}

        {section === 'models' && effectiveStatus === 'approved' && !user.disabled && (
          <div className="rounded-3xl border bg-card p-6">
            <h3 className="text-sm font-medium mb-1">Available Models</h3>
            <p className="text-xs text-muted-foreground mb-3">
              {useOwnKeys
                ? 'From your own assigned / BYOK provider keys.'
                : `From the shared admin pool${poolStatus?.poolEnabled ? ` (${poolStatus.platforms.join(', ')})` : ''}.`}
            </p>
            <div className="space-y-2">
              {models?.models?.length ? models.models.map(m => (
                <div key={`${m.platform}-${m.model_id}`} className="flex items-center justify-between rounded-xl bg-muted/50 px-3 py-2">
                  <div>
                    <p className="text-sm font-medium">{m.display_name}</p>
                    <p className="text-xs text-muted-foreground">{m.platform} · {m.model_id}</p>
                  </div>
                  <span className="text-[11px] px-2 py-0.5 rounded-full font-medium bg-muted text-muted-foreground">
                    {m.size_label}
                  </span>
                </div>
              )) : (
                <p className="text-sm text-muted-foreground text-center py-4">
                  No models yet. Wait for the admin pool, or add a BYOK provider key under API Keys.
                </p>
              )}
            </div>
          </div>
        )}

        {section === 'models' && (effectiveStatus !== 'approved' || user.disabled) && (
          <p className="text-sm text-muted-foreground text-center py-8">
            Models are available after your account is approved and active.
          </p>
        )}
      </div>
    </div>
  )
}
