import { useQuery } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router-dom'
import { UserPlus } from 'lucide-react'
import { apiFetch } from '@/lib/api'

/** Tells an admin, on every page, that new sign-ups are waiting for approval. */
export function SignupNotice() {
  const location = useLocation()
  const { data: me } = useQuery<{ user: { role: string } }>({
    queryKey: ['user/me'],
    queryFn: () => apiFetch('/api/user/me'),
  })
  // Same key as User Management, so its list refreshes with the notice.
  const { data } = useQuery<{ users: { status: string }[] }>({
    queryKey: ['admin/users'],
    queryFn: () => apiFetch('/api/admin/users'),
    enabled: me?.user?.role === 'admin',
    refetchInterval: 30_000,
  })

  const count = data?.users.filter(u => u.status === 'pending').length ?? 0
  if (me?.user?.role !== 'admin' || count === 0) return null

  const onUserManagement = location.pathname === '/settings'
    && (new URLSearchParams(location.search).get('tab') ?? 'dashboard') === 'dashboard'
  if (onUserManagement) return null

  return (
    <Link
      to="/settings?tab=dashboard#user-management"
      role="status"
      className="fixed top-16 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full border bg-card px-4 py-2 text-xs font-medium shadow-lg hover:bg-muted"
    >
      <UserPlus className="size-3.5" />
      {count === 1 ? '1 new sign-up waiting' : `${count} new sign-ups waiting`}
      <span className="underline underline-offset-2">Review</span>
    </Link>
  )
}
