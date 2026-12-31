import type { ReactNode } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthGate } from '@/components/auth-gate'
import { SignupNotice } from '@/components/signup-notice'
import ChatPage from '@/pages/ChatPage'
import SettingsPage from '@/pages/SettingsPage'
import ImageGeneratorPage from '@/pages/ImageGeneratorPage'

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

function AppShell({ children }: { children: ReactNode }) {
  const location = useLocation()
  const isChat = location.pathname === '/' || location.pathname === '/chat'
  return (
    <div
      className={`${isDesktopApp ? 'desktop-backdrop' : 'bg-background'} ${
        isChat ? 'h-dvh overflow-hidden' : 'min-h-screen'
      }`}
    >
      <div className={isChat ? 'h-full w-full' : 'w-full'}>{children}</div>
    </div>
  )
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <AuthGate>
          <AppShell>
            <SignupNotice />
            <Routes>
              <Route path="/" element={<ChatPage />} />
              <Route path="/chat" element={<ChatPage />} />
              <Route path="/images" element={<ImageGeneratorPage />} />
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
              <Route path="/models/images" element={<RedirectToSettingsTab tab="models" sub="images" />} />
              <Route path="/models/*" element={<RedirectToSettingsTab tab="models" />} />
              <Route path="/playground" element={<Navigate to="/chat" replace />} />
              <Route path="/test" element={<Navigate to="/chat" replace />} />
              <Route path="/health" element={<RedirectToSettingsTab tab="dashboard" />} />
            </Routes>
          </AppShell>
        </AuthGate>
      </BrowserRouter>
    </QueryClientProvider>
  )
}

export default App
