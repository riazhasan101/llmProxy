import { FileText, Image as ImageIcon, X } from 'lucide-react'
import type { Attachment } from '@/lib/attachments'

/** Files on a message, or waiting in the composer (then each can be removed). */
export function ChatAttachments({ items, onRemove }: { items: Attachment[]; onRemove?: (index: number) => void }) {
  if (items.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((a, i) => (
        <div key={i} className="relative">
          {a.kind === 'image' && a.dataUrl ? (
            <img
              src={a.dataUrl}
              alt={a.name}
              className={onRemove ? 'size-16 rounded-lg border object-cover' : 'max-h-64 max-w-full rounded-lg object-contain'}
            />
          ) : (
            <div className="flex h-10 max-w-[220px] items-center gap-2 rounded-lg border border-current/20 px-3 text-xs">
              {a.kind === 'image' ? <ImageIcon className="size-4 shrink-0" /> : <FileText className="size-4 shrink-0" />}
              <span className="truncate" title={a.name}>{a.name}</span>
            </div>
          )}
          {onRemove && (
            <button
              type="button"
              onClick={() => onRemove(i)}
              aria-label={`Remove ${a.name}`}
              className="absolute -right-2 -top-2 rounded-full border bg-background p-1 text-foreground shadow-sm"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
