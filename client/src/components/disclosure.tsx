import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

/** A titled section that stays closed until clicked. Its contents stay mounted. */
export function Disclosure({ icon, title, hint, badge, id, className = '', children }: {
  icon?: ReactNode
  title: string
  hint?: string
  badge?: ReactNode
  id?: string
  className?: string
  children: ReactNode
}) {
  return (
    <details id={id} className={`disclosure ${className}`}>
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg py-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        {icon}
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{title}</span>
          {hint && <span className="block truncate text-xs text-muted-foreground">{hint}</span>}
        </span>
        {badge}
        <ChevronDown className="disclosure-arrow size-4 shrink-0 text-muted-foreground transition-transform" />
      </summary>
      <div className="pb-4 pt-1">{children}</div>
    </details>
  )
}
