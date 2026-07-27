import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthGate } from '@/components/auth-gate'
import ChatPage from '@/pages/ChatPage'
import SettingsPage from '@/pages/SettingsPage'

const queryClient = new QueryClient()

const isDesktopApp = typeof window !== 'undefined' && (window as any).__FREEAPI_DESKTOP__ === true

if (isDesktopApp) {
  document.documentElement.classList.add('desktop')
}

/** Old standalone routes → Settings tabs */
function RedirectToSettingsTab({ tab, sub }: { tab: string; sub?: string }) {
  const location = useLocation()
  const qs = new URLSearchParams()
  qs.set('tab', tab)
  if (sub) qs.set('sub', sub)
  return <Navigate to={`/settings?${qs.toString()}${location.hash}`} replace />
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <AuthGate>
          <div className={`min-h-screen ${isDesktopApp ? 'desktop-backdrop' : 'bg-background'}`}>
            <div className="w-full">
              <Routes>
                <Route path="/" element={<ChatPage />} />
                <Route path="/chat" element={<ChatPage />} />
                <Route path="/settings" element={<SettingsPage />} />

                {/* Everything else lives under Settings tabs */}
                <Route path="/users" element={<RedirectToSettingsTab tab="dashboard" />} />
                <Route path="/keys" element={<RedirectToSettingsTab tab="keys" />} />
                <Route path="/analytics" element={<RedirectToSettingsTab tab="analytics" />} />
                <Route path="/account" element={<RedirectToSettingsTab tab="dashboard" />} />
                <Route path="/account/*" element={<RedirectToSettingsTab tab="dashboard" />} />
                <Route path="/models" element={<RedirectToSettingsTab tab="models" />} />
                <Route path="/models/chat" element={<RedirectToSettingsTab tab="models" />} />
                <Route path="/models/embeddings" element={<RedirectToSettingsTab tab="models" sub="embeddings" />} />
                <Route path="/models/*" element={<RedirectToSettingsTab tab="models" />} />
                <Route path="/playground" element={<Navigate to="/chat" replace />} />
                <Route path="/test" element={<Navigate to="/chat" replace />} />
                <Route path="/health" element={<RedirectToSettingsTab tab="dashboard" />} />
              </Routes>
            </div>
          </div>
        </AuthGate>
      </BrowserRouter>
    </QueryClientProvider>
  )
}

export default App
