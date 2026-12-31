import { useMemo, useEffect } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Key, LayoutDashboard, BarChart3, Grid3X3 } from 'lucide-react'
import UsersPage from '@/pages/UsersPage'
import KeysPage from '@/pages/KeysPage'
import AnalyticsPage from '@/pages/AnalyticsPage'
import FallbackPage from '@/pages/FallbackPage'
import EmbeddingsPage from '@/pages/EmbeddingsPage'
import ImagesPage from '@/pages/ImagesPage'
import AccountPage from '@/pages/AccountPage'

type Tab = 'dashboard' | 'keys' | 'models' | 'analytics'

const TABS: { id: Tab; label: string; icon: typeof Key }[] = [
  { id: 'dashboard', label: 'My Accounts', icon: LayoutDashboard },
  { id: 'keys', label: 'API Keys', icon: Key },
  { id: 'models', label: 'Models', icon: Grid3X3 },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
]

/** Opened from the sign-up notice: bring User Management into view. */
function scrollIfLinked(el: HTMLElement | null) {
  if (el && window.location.hash === '#user-management') el.scrollIntoView()
}

export default function SettingsPage() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()

  const { data: userInfo } = useQuery<{ user: { role: string } }>({
    queryKey: ['user/me'],
    queryFn: () => apiFetch('/api/user/me'),
  })

  const isAdmin = userInfo?.user?.role === 'admin'
  const rawTab = params.get('tab') || 'dashboard'
  // Legacy redirects from old tab names
  const normalized =
    rawTab === 'account' || rawTab === 'users' ? 'dashboard'
      : rawTab === 'keys' || rawTab === 'models' || rawTab === 'analytics' || rawTab === 'dashboard'
        ? rawTab
        : 'dashboard'

  const requestedModelsSub = params.get('sub')
  const modelsSub = requestedModelsSub === 'embeddings' || requestedModelsSub === 'images'
    ? requestedModelsSub
    : 'chat'

  const activeTab: Tab = useMemo(() => {
    if (TABS.some(t => t.id === normalized)) return normalized as Tab
    return 'dashboard'
  }, [normalized])

  useEffect(() => {
    if (!userInfo) return
    if (params.get('tab') !== activeTab) {
      const next = new URLSearchParams(params)
      next.set('tab', activeTab)
      if (activeTab !== 'models') next.delete('sub')
      setParams(next, { replace: true })
    }
  }, [userInfo, activeTab, params, setParams])

  function setTab(id: string) {
    const next = new URLSearchParams()
    next.set('tab', id)
    setParams(next)
  }

  return (
    <div className="min-h-screen pb-10 px-4 md:px-6 pt-4 max-w-6xl mx-auto">
      <PageHeader
        title="Settings"
        description={
          isAdmin
            ? 'My Accounts (with User Management), API Keys (admin only), Models, and Analytics. Assign provider keys to each user under User Management — not the API Keys tab.'
            : 'My Accounts, API Keys, Models, and Analytics.'
        }
        actions={
          <Button variant="outline" size="sm" onClick={() => navigate('/chat')}>
            Back to chat
          </Button>
        }
      />

      <div className="flex flex-wrap gap-2 mb-6">
        {TABS.map(tab => {
          const Icon = tab.icon
          return (
            <Button
              key={tab.id}
              size="sm"
              variant={activeTab === tab.id ? 'default' : 'outline'}
              className="gap-2"
              onClick={() => setTab(tab.id)}
            >
              <Icon className="size-3.5" />
              {tab.label}
            </Button>
          )
        })}
      </div>

      <div className="settings-panel rounded-3xl border bg-card/30 p-4 md:p-6 space-y-6">
        {activeTab === 'dashboard' && (
          <>
            <AccountPage embedded section="dashboard" />
            {isAdmin && (
              <div id="user-management" ref={scrollIfLinked} className="pt-2 border-t">
                <h2 className="text-sm font-medium mb-1">User Management</h2>
                <p className="text-xs text-muted-foreground mb-4">
                  Approve users and assign provider keys for their email (admin only).
                </p>
                <UsersPage embedded />
              </div>
            )}
          </>
        )}

        {activeTab === 'keys' && (
          isAdmin
            ? <KeysPage embedded />
            : <AccountPage embedded section="keys" />
        )}

        {activeTab === 'models' && (
          isAdmin
            ? (modelsSub === 'embeddings'
                ? <EmbeddingsPage embedded />
                : modelsSub === 'images'
                  ? <ImagesPage embedded />
                  : <FallbackPage embedded />)
            : <AccountPage embedded section="models" />
        )}

        {activeTab === 'analytics' && (
          <AnalyticsPage
            embedded
            userId={isAdmin ? undefined : 'me'}
            label={
              isAdmin
                ? 'Platform-wide analytics.'
                : 'Your usage analytics — same charts as admin Analytics, scoped to your account only.'
            }
          />
        )}
      </div>
    </div>
  )
}
