import { useState } from 'react'
// @ts-ignore
import { useQuery, useQueryClient } from '@tanstack/react-query'
// @ts-ignore
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
// @ts-ignore
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PageHeader } from '@/components/page-header'
// @ts-ignore
import { Eye, EyeOff, Copy, Check, RefreshCw } from 'lucide-react'

interface ApiKeyData {
  apiKey: string
}

interface HealthData {
  platforms: Array<{
    platform: string
    totalKeys: number
    healthyKeys: number
    rateLimitedKeys: number
    invalidKeys: number
  }>
  keys: Array<{ id: number; platform: string; status: string; lastCheckedAt: string | null }>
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

interface TokenUsageData {
  totalBudget: number
  totalUsed: number
  models: { displayName: string; platform: string; budget: number }[]
}

export default function SettingsPage() {
  const queryClient = useQueryClient()
  const [copied, setCopied] = useState(false)
  const [showKey, setShowKey] = useState(false)

  const { data: keyData } = useQuery<ApiKeyData>({
    queryKey: ['unified-key'],
    queryFn: () => apiFetch('/api/settings/api-key'),
  })

  const { data: healthData } = useQuery<HealthData>({
    queryKey: ['health'],
    queryFn: () => apiFetch('/api/health'),
    refetchInterval: 30000,
  })

  const { data: fallbackEntries = [] } = useQuery<FallbackEntry[]>({
    queryKey: ['fallback'],
    queryFn: () => apiFetch('/api/fallback'),
  })

  const { data: tokenUsage } = useQuery<TokenUsageData>({
    queryKey: ['fallback', 'token-usage'],
    queryFn: () => apiFetch('/api/fallback/token-usage'),
  })

  const selectedModels = fallbackEntries.filter(e => e.enabled && e.keyCount > 0)
  const disabledPlatforms = fallbackEntries
    .filter(e => !e.enabled || e.keyCount === 0)
    .map(e => e.platform)

  const apiKey = keyData?.apiKey ?? ''
  const masked = apiKey ? apiKey.slice(0, 13) + '•'.repeat(32) : '…'

  function copyKey() {
    navigator.clipboard.writeText(apiKey)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const configuredCount = new Set(fallbackEntries.filter(e => e.keyCount > 0).map(e => e.platform)).size
  const healthyKeys = healthData?.keys.filter(k => k.status === 'healthy').length ?? 0
  const totalKeys = healthData?.keys.length ?? 0

  return (
    <div>
      <PageHeader
        title="Settings"
        description="Manage your API keys, models, and view analytics."
      />

      <Tabs defaultValue="api-key" className="space-y-6">
        <TabsList>
          <TabsTrigger value="api-key">API Key</TabsTrigger>
          <TabsTrigger value="models">Models</TabsTrigger>
          <TabsTrigger value="analytics">Analytics</TabsTrigger>
        </TabsList>

        <TabsContent value="api-key" className="space-y-6">
          <section className="rounded-3xl border bg-card p-6">
            <h2 className="text-sm font-medium mb-2">Your unified API key</h2>
            <p className="text-xs text-muted-foreground mb-4">
              Use this as your OpenAI api_key; it authenticates requests to this proxy.
            </p>

            <div className="flex items-center gap-2">
              <code className="flex-1 font-mono text-xs bg-muted px-3 py-2 rounded-lg select-all truncate tabular-nums">
                {showKey ? apiKey : masked}
              </code>
              <Button variant="outline" size="sm" onClick={() => setShowKey(!showKey)}>
                {showKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </Button>
              <Button variant="outline" size="sm" onClick={copyKey}>
                {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              </Button>
              <Button variant="outline" size="sm" onClick={() => apiFetch('/api/settings/api-key/regenerate', { method: 'POST' }).then(() => queryClient.invalidateQueries({ queryKey: ['unified-key'] }))}>
                <RefreshCw className="size-4" />
              </Button>
            </div>

            <div className="mt-6 grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="rounded-xl border bg-background p-4">
                <p className="text-xs text-muted-foreground mb-1">Total keys</p>
                <p className="text-2xl font-semibold tabular-nums">{totalKeys}</p>
              </div>
              <div className="rounded-xl border bg-background p-4">
                <p className="text-xs text-muted-foreground mb-1">Healthy</p>
                <p className="text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">{healthyKeys}</p>
              </div>
              <div className="rounded-xl border bg-background p-4">
                <p className="text-xs text-muted-foreground mb-1">Configured platforms</p>
                <p className="text-2xl font-semibold tabular-nums">{configuredCount}</p>
              </div>
              <div className="rounded-xl border bg-background p-4">
                <p className="text-xs text-muted-foreground mb-1">Active models</p>
                <p className="text-2xl font-semibold tabular-nums">{selectedModels.length}</p>
              </div>
            </div>
          </section>
        </TabsContent>

        <TabsContent value="models" className="space-y-6">
          <section className="rounded-3xl border bg-card p-6">
            <h2 className="text-sm font-medium mb-4">Model configuration</h2>

            <div className="space-y-3">
              <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Active models</h3>
              {selectedModels.length === 0 ? (
                <p className="text-xs text-muted-foreground">No models configured.</p>
              ) : (
                <div className="space-y-2">
                  {selectedModels.map(m => (
                    <div key={m.modelDbId} className="flex items-center justify-between rounded-lg border bg-background px-4 py-3">
                      <div>
                        <p className="text-sm font-medium">{m.displayName}</p>
                        <p className="text-xs text-muted-foreground">{m.platform} · {m.modelId}</p>
                      </div>
                      <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">Enabled</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {disabledPlatforms.length > 0 && (
              <div className="mt-6 space-y-3">
                <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Disabled / missing keys</h3>
                <div className="space-y-2">
                  {disabledPlatforms.map(p => (
                    <div key={p} className="flex items-center justify-between rounded-lg border bg-background px-4 py-3 opacity-60">
                      <p className="text-sm">{p}</p>
                      <span className="text-xs text-muted-foreground">No key or disabled</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </TabsContent>

        <TabsContent value="analytics" className="space-y-6">
          <section className="rounded-3xl border bg-card p-6">
            <h2 className="text-sm font-medium mb-4">Usage analytics</h2>

            {tokenUsage && tokenUsage.totalBudget > 0 ? (
              <>
                <div className="flex items-baseline justify-between mb-3">
                  <p className="text-xs text-muted-foreground">
                    <span className="text-foreground font-medium">
                      {Math.round(((tokenUsage.totalBudget - tokenUsage.totalUsed) / tokenUsage.totalBudget) * 100)}%
                    </span> remaining
                  </p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {(tokenUsage.totalBudget - tokenUsage.totalUsed).toLocaleString()} of {tokenUsage.totalBudget.toLocaleString()} tokens
                  </p>
                </div>

                <div className="h-3 rounded-full overflow-hidden bg-muted mb-6">
                  <div
                    className="h-full bg-foreground/30"
                    style={{ width: `${(tokenUsage.totalUsed / tokenUsage.totalBudget) * 100}%` }}
                  />
                </div>

                <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-3">Per-model budget</h3>
                <div className="space-y-2">
                  {tokenUsage.models.map((m, i) => {
                    const remaining = m.budget - (tokenUsage.totalUsed * (m.budget / tokenUsage.totalBudget))
                    const pct = tokenUsage.totalBudget > 0 ? (remaining / tokenUsage.totalBudget) * 100 : 0
                    return (
                      <div key={i} className="flex items-center gap-3">
                        <div className="flex-1">
                          <p className="text-xs font-medium">{m.displayName}</p>
                          <p className="text-[11px] text-muted-foreground">{m.platform}</p>
                        </div>
                        <div className="w-32 h-2 rounded-full bg-muted overflow-hidden">
                          <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="text-xs text-muted-foreground tabular-nums w-16 text-right">
                          {remaining.toLocaleString()}
                        </span>
                      </div>
                    )
                  })}
                </div>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">No usage data available yet.</p>
            )}
          </section>
        </TabsContent>
      </Tabs>
    </div>
  )
}