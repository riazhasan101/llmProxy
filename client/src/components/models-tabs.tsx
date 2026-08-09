import { useSearchParams } from 'react-router-dom'

/** Chat | Embeddings | Images switcher — stays inside Settings. */
export function ModelsTabs() {
  const [params, setParams] = useSearchParams()
  const requested = params.get('sub')
  const sub = requested === 'embeddings' || requested === 'images' ? requested : 'chat'

  const tab = (active: boolean) =>
    `px-3 py-1.5 text-xs rounded-lg transition-colors ${
      active ? 'bg-foreground text-background font-medium' : 'text-muted-foreground hover:text-foreground hover:bg-muted'
    }`

  function go(next: 'chat' | 'embeddings' | 'images') {
    const nextParams = new URLSearchParams(params)
    nextParams.set('tab', 'models')
    if (next !== 'chat') nextParams.set('sub', next)
    else nextParams.delete('sub')
    setParams(nextParams)
  }

  return (
    <div className="inline-flex gap-1 rounded-xl border p-1">
      <button type="button" className={tab(sub === 'chat')} onClick={() => go('chat')}>
        Chat models
      </button>
      <button type="button" className={tab(sub === 'embeddings')} onClick={() => go('embeddings')}>
        Embeddings
      </button>
      <button type="button" className={tab(sub === 'images')} onClick={() => go('images')}>
        Images
      </button>
    </div>
  )
}
