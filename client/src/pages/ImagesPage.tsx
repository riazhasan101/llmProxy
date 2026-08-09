import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { Link } from 'react-router-dom'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { PageHeader } from '@/components/page-header'
import { FloatingBar } from '@/components/floating-bar'
import { ModelsTabs } from '@/components/models-tabs'

interface ImageModel {
  id: number
  platform: string
  modelId: string
  displayName: string
  priority: number
  enabled: boolean
  quotaLabel: string
  keyCount: number
  keyless: boolean
}

interface ImagesData {
  defaultModel: string
  models: ImageModel[]
}

export default function ImagesPage({ embedded = false }: { embedded?: boolean }) {
  const queryClient = useQueryClient()
  const [localModels, setLocalModels] = useState<ImageModel[] | null>(null)
  const [localDefault, setLocalDefault] = useState<string | null>(null)
  const { data, isLoading } = useQuery<ImagesData>({
    queryKey: ['images'],
    queryFn: () => apiFetch('/api/images'),
  })

  const saveMutation = useMutation({
    mutationFn: (body: { defaultModel?: string; models?: { id: number; priority: number; enabled: boolean }[] }) =>
      apiFetch('/api/images', { method: 'PUT', body: JSON.stringify(body) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['images'] })
      setLocalModels(null)
      setLocalDefault(null)
    },
  })

  const models = localModels ?? data?.models ?? []
  const defaultModel = localDefault ?? data?.defaultModel ?? ''
  const hasChanges = localModels !== null || localDefault !== null

  function updateModel(id: number, patch: Partial<ImageModel>) {
    setLocalModels(models.map(model => model.id === id ? { ...model, ...patch } : model))
  }

  function moveModel(index: number, direction: -1 | 1) {
    const next = [...models]
    const target = index + direction
    if (target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target], next[index]]
    setLocalModels(next.map((model, i) => ({ ...model, priority: i + 1 })))
  }

  function save() {
    saveMutation.mutate({
      ...(localDefault !== null ? { defaultModel: localDefault } : {}),
      ...(localModels !== null
        ? { models: models.map(model => ({ id: model.id, priority: model.priority, enabled: model.enabled })) }
        : {}),
    })
  }

  return (
    <div>
      {!embedded && (
        <PageHeader
          title="Models"
          description="Configure free text-to-image routing and failover."
          divider={false}
          actions={<ModelsTabs />}
        />
      )}
      {embedded && (
        <div className="flex items-center justify-between mb-4 gap-3 flex-wrap">
          <p className="text-sm text-muted-foreground">Image generation routing (admin only).</p>
          <ModelsTabs />
        </div>
      )}

      <p className="mb-5 text-xs text-muted-foreground">
        <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono">POST /v1/images/generations</code>{' '}
        accepts OpenAI-compatible requests using the same existing unified or personal proxy token—there is no separate image token. Use <code className="font-mono">model: "auto"</code> to try enabled models in order.{' '}
        <Link to="/images" className="underline underline-offset-2">Open Image Generator</Link>.
      </p>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="divide-y">
          {models.map((model, index) => {
            const unavailable = !model.keyless && model.keyCount === 0
            return (
              <div key={model.id} className={`flex items-center gap-3 py-3 ${model.enabled ? '' : 'opacity-50'}`}>
                <span className="w-5 text-center font-mono text-xs text-muted-foreground">{index + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{model.displayName}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">{model.modelId}</span>
                    {model.modelId === defaultModel ? (
                      <span className="text-[10px] rounded-full px-1.5 py-0.5 bg-foreground text-background">Default · auto</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setLocalDefault(model.modelId)}
                        className="text-[11px] text-muted-foreground hover:text-foreground underline decoration-dotted underline-offset-2"
                      >
                        Make default
                      </button>
                    )}
                    {unavailable && (
                      <span className="text-[10px] text-amber-700 dark:text-amber-400">no key</span>
                    )}
                  </div>
                  <div className="text-[11px] text-muted-foreground/70">{model.platform} · {model.quotaLabel}</div>
                </div>
                <div className="flex gap-0.5">
                  <button type="button" onClick={() => moveModel(index, -1)} disabled={index === 0} aria-label="Move up" className="rounded-md p-1 text-muted-foreground hover:text-foreground disabled:opacity-25">
                    <ArrowUp className="size-3.5" />
                  </button>
                  <button type="button" onClick={() => moveModel(index, 1)} disabled={index === models.length - 1} aria-label="Move down" className="rounded-md p-1 text-muted-foreground hover:text-foreground disabled:opacity-25">
                    <ArrowDown className="size-3.5" />
                  </button>
                </div>
                <Switch checked={model.enabled} onCheckedChange={checked => updateModel(model.id, { enabled: checked })} />
              </div>
            )
          })}
        </div>
      )}

      <FloatingBar show={hasChanges}>
        <span className="text-xs text-muted-foreground">Unsaved changes</span>
        <Button variant="outline" size="sm" onClick={() => { setLocalModels(null); setLocalDefault(null) }}>Discard</Button>
        <Button size="sm" onClick={save} disabled={saveMutation.isPending}>
          {saveMutation.isPending ? 'Saving…' : 'Save changes'}
        </Button>
      </FloatingBar>
    </div>
  )
}
