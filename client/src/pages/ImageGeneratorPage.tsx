import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, Image as ImageIcon, RefreshCw } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { PageHeader } from '@/components/page-header'

interface ImageModel {
  id: string
  displayName: string
  platform: string
  available: boolean
}

interface ImageModelsResponse {
  defaultModel: string
  models: ImageModel[]
}

interface GenerationResponse {
  created: number
  image: { base64: string; mimeType: string }
  provider: string
  model: string
}

interface GeneratedImage {
  dataUrl: string
  prompt: string
  provider: string
  model: string
  created: number
}

export default function ImageGeneratorPage() {
  const navigate = useNavigate()
  const [prompt, setPrompt] = useState('')
  const [model, setModel] = useState('auto')
  const [size, setSize] = useState('1024x1024')
  const [seed, setSeed] = useState('')
  const [result, setResult] = useState<GeneratedImage | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const { data, isLoading: modelsLoading } = useQuery<ImageModelsResponse>({
    queryKey: ['image-generation-models'],
    queryFn: () => apiFetch('/api/images/generations/models'),
  })

  const availableModels = useMemo(() => data?.models.filter(item => item.available) ?? [], [data])

  async function generate() {
    const cleanPrompt = prompt.trim()
    if (!cleanPrompt || loading) return
    setLoading(true)
    setError('')
    try {
      const response = await apiFetch<GenerationResponse>('/api/images/generations', {
        method: 'POST',
        body: JSON.stringify({
          prompt: cleanPrompt,
          model,
          size,
          ...(seed.trim() ? { seed: Number(seed) } : {}),
        }),
      })
      setResult({
        dataUrl: `data:${response.image.mimeType};base64,${response.image.base64}`,
        prompt: cleanPrompt,
        provider: response.provider,
        model: response.model,
        created: response.created,
      })
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Image generation failed')
    } finally {
      setLoading(false)
    }
  }

  function download() {
    if (!result) return
    const link = document.createElement('a')
    link.href = result.dataUrl
    link.download = `rizoticllm-${result.created}.png`
    link.click()
  }

  return (
    <div className="min-h-screen px-4 pb-10 pt-4 md:px-6">
      <div className="mx-auto max-w-6xl">
        <PageHeader
          title="Image Generator"
          description="Generate and download real images using the models configured on this server."
          actions={
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => navigate('/chat')}>Chat</Button>
              <Button variant="outline" size="sm" onClick={() => navigate('/settings')}>Settings</Button>
            </div>
          }
        />

        <div className="grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
          <section className="h-fit space-y-5 rounded-3xl border bg-card p-5">
            <div className="space-y-2">
              <Label htmlFor="image-prompt">Prompt</Label>
              <Textarea
                id="image-prompt"
                value={prompt}
                onChange={event => setPrompt(event.target.value)}
                placeholder="A watercolor illustration of a Bengal tiger beside a river at sunrise"
                className="min-h-32 resize-y"
              />
            </div>

            <div className="space-y-2">
              <Label>Model</Label>
              <Select value={model} onValueChange={value => setModel(value ?? 'auto')}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Auto (recommended)</SelectItem>
                  {data?.models.map(item => (
                    <SelectItem key={`${item.platform}:${item.id}`} value={item.id} disabled={!item.available}>
                      {item.displayName} · {item.platform}{item.available ? '' : ' (no key)'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Size</Label>
                <Select value={size} onValueChange={value => setSize(value ?? '1024x1024')}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="512x512">512 × 512</SelectItem>
                    <SelectItem value="1024x1024">1024 × 1024</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="image-seed">Seed (optional)</Label>
                <Input
                  id="image-seed"
                  type="number"
                  min="0"
                  max="2147483647"
                  value={seed}
                  onChange={event => setSeed(event.target.value)}
                  placeholder="Random"
                />
              </div>
            </div>

            <Button className="w-full gap-2" onClick={generate} disabled={loading || !prompt.trim() || modelsLoading || availableModels.length === 0}>
              <ImageIcon className="size-4" />
              {loading ? 'Generating…' : 'Generate image'}
            </Button>

            {availableModels.length === 0 && !modelsLoading && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                No image provider key is available for your account. Add a Pollinations or Cloudflare key in Settings.
              </p>
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <p className="text-xs leading-relaxed text-muted-foreground">
              Dashboard generation uses your signed-in session. External clients use the same existing unified or personal proxy token at <code>/v1/images/generations</code>; images do not create or expose another secret.
            </p>
          </section>

          <section className="flex min-h-[480px] items-center justify-center overflow-hidden rounded-3xl border bg-muted/30 p-4 md:p-6">
            {result ? (
              <div className="w-full space-y-4">
                <img
                  src={result.dataUrl}
                  alt={`Generated image: ${result.prompt}`}
                  className="mx-auto max-h-[70vh] w-auto max-w-full rounded-2xl object-contain shadow-sm"
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-muted-foreground">
                    Routed via <span className="font-medium text-foreground">{result.provider}</span> · <span className="font-mono">{result.model}</span>
                  </p>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" className="gap-2" onClick={generate} disabled={loading}>
                      <RefreshCw className="size-3.5" /> Regenerate
                    </Button>
                    <Button size="sm" className="gap-2" onClick={download}>
                      <Download className="size-3.5" /> Download
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="max-w-sm text-center text-muted-foreground">
                <ImageIcon className="mx-auto mb-3 size-10 opacity-50" />
                <p className="text-sm">Your generated image will appear here.</p>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
