import React, { useState, useRef, useEffect, useCallback, type FC, type CSSProperties } from 'react'
import { Menu, Plus, MessageSquare, Trash2, Settings, ChevronLeft, LogOut, User, Users } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Markdown } from '@/components/markdown'
import { useNavigate } from 'react-router-dom'

interface ChatMeta {
  platform?: string
  model?: string
  latency?: number
  fallbackAttempts?: number
}

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  meta?: ChatMeta
}

interface ChatSession {
  id: string
  title: string
  messages: ChatMessage[]
  createdAt: number
}

interface FallbackEntry {
  modelDbId: number
  priority: number
  enabled: boolean
  platform: string
  modelId: string
  displayName: string
  sizeLabel: string
  keyCount: number
}

const SESSION_STORAGE_KEY = 'chatgpt_sessions'

function loadSessions(): ChatSession[] {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY)
    return raw ? (JSON.parse(raw) as ChatSession[]) : []
  } catch {
    return []
  }
}

function persistSessions(sessions: ChatSession[]) {
  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(sessions))
}

const ChatPage: FC = () => {
  const navigate = useNavigate()
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true)
  const [sessions, setSessions] = useState<ChatSession[]>(loadSessions)
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() => {
    const s = loadSessions()
    return s.length > 0 ? s[0].id : null
  })
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState<string>('')
  const [loading, setLoading] = useState<boolean>(false)
  const [selectedModel, setSelectedModel] = useState<string>('auto')
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const { data: keyData } = useQuery<{ apiKey: string }>({
    queryKey: ['unified-key'],
    queryFn: () => apiFetch('/api/settings/api-key'),
  })

  const { data: userInfo } = useQuery<{ user: { email: string; role: string } }>({
    queryKey: ['user/me'],
    queryFn: () => apiFetch('/api/user/me'),
  })

  const { data: fallbackEntries = [] } = useQuery<FallbackEntry[]>({
    queryKey: ['fallback'],
    queryFn: () => apiFetch('/api/fallback'),
  })

  const availableModels = fallbackEntries.filter(e => e.keyCount > 0 && e.enabled)

  useEffect(() => {
    persistSessions(sessions)
  }, [sessions])

  const switchToSession = useCallback((sessionId: string) => {
    setSessions((prev: ChatSession[]) => {
      const session = prev.find((s: ChatSession) => s.id === sessionId)
      if (session) {
        setActiveSessionId(sessionId)
        setMessages(session.messages)
      }
      return prev
    })
  }, [])

  const startNewChat = useCallback(() => {
    const id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`

    const newSession: ChatSession = {
      id,
      title: 'New chat',
      messages: [],
      createdAt: Date.now(),
    }
    setSessions((prev: ChatSession[]) => [newSession, ...prev])
    setActiveSessionId(id)
    setMessages([])
    setTimeout(() => inputRef.current?.focus(), 0)
  }, [])

  const deleteSession = useCallback((e: React.MouseEvent, sessionId: string) => {
    e.stopPropagation()
    setSessions((prev: ChatSession[]) => {
      const next: ChatSession[] = prev.filter((s: ChatSession) => s.id !== sessionId)
      if (activeSessionId === sessionId) {
        const fallback: ChatSession | undefined = next[0]
        setActiveSessionId(fallback ? fallback.id : null)
        setMessages(fallback ? fallback.messages : [])
      }
      return next
    })
  }, [activeSessionId])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  useEffect(() => {
    if (!activeSessionId) return
    setSessions((prev: ChatSession[]) => prev.map((s: ChatSession) => {
      if (s.id !== activeSessionId) return s
      const updated: ChatSession = { ...s, messages }
      if (messages.length === 1 && messages[0].role === 'user' && s.title === 'New chat') {
        const slice = messages[0].content.slice(0, 40)
        updated.title = slice.length < 40 ? slice : slice + '\u2026'
      }
      return updated
    }))
  }, [messages, activeSessionId])

  const send = async () => {
    const text = input.trim()
    if (!text || loading) return

    let sid: string | null = activeSessionId
    if (!sid) {
      const id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`
      const ns: ChatSession = { id, title: 'New chat', messages: [], createdAt: Date.now() }
      setSessions((prev: ChatSession[]) => [ns, ...prev])
      setActiveSessionId(id)
      sid = id
    }

    const userMsg: ChatMessage = { role: 'user', content: text }
    const next: ChatMessage[] = [...messages, userMsg]
    setMessages(next)
    setInput('')
    setLoading(true)
    setTimeout(() => inputRef.current?.focus(), 0)

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      const ak = keyData?.apiKey
      if (ak) headers['Authorization'] = `Bearer ${ak}`

      const body: Record<string, unknown> = {
        messages: next.map((m: ChatMessage) => ({ role: m.role, content: m.content })),
      }
      if (selectedModel !== 'auto') body.model = selectedModel

      const base = import.meta.env.BASE_URL.replace(/\/$/, '')
      const start = performance.now()
      const res = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body) })
      const latency = Math.round(performance.now() - start)
      const routedVia = res.headers.get('X-Routed-Via')
      const fallbackAttempts = res.headers.get('X-Fallback-Attempts')

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: { message: `HTTP ${res.status}` } }))
        setMessages([...next, { role: 'assistant', content: `Error: ${err.error?.message ?? 'Unknown error'}` }])
        return
      }

      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[]
        _routed_via?: { platform: string; model: string }
      }
      const content = data.choices?.[0]?.message?.content ?? JSON.stringify(data, null, 2)
      const via = data._routed_via ?? (typeof routedVia === 'string' ? {
        platform: routedVia.split('/')[0],
        model: routedVia.split('/').slice(1).join('/'),
      } : undefined)

      const assistant: ChatMessage = {
        role: 'assistant',
        content,
        meta: {
          platform: via?.platform,
          model: via?.model,
          latency,
          fallbackAttempts: fallbackAttempts ? parseInt(fallbackAttempts, 10) : undefined,
        },
      }
      setMessages([...next, assistant])
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown error'
      setMessages([...next, { role: 'assistant', content: `Error: ${msg}` }])
    } finally {
      setLoading(false)
      setTimeout(() => inputRef.current?.focus(), 0)
    }
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      send()
    }
  }

  const activeModelLabel =
    selectedModel === 'auto'
      ? 'Auto (fallback chain)'
      : (availableModels.find((m: FallbackEntry) => m.modelId === selectedModel)?.displayName ?? selectedModel)

  const textareaStyle: CSSProperties = { height: 'auto', overflow: 'hidden' }

  return (
    <div className="flex min-h-[calc(100vh-1rem)]">
      <div className={`flex flex-col border-r bg-background transition-all duration-200 ${sidebarOpen ? 'w-[260px]' : 'w-0'} overflow-hidden`}>
        {sidebarOpen && (
          <>
            <div className="p-3">
              <Button variant="outline" className="w-full justify-start gap-2" onClick={startNewChat}>
                <Plus className="size-4" />
                New chat
              </Button>
            </div>

            <div className="flex-1 overflow-y-auto px-2">
              {sessions.length === 0 ? (
                <p className="text-xs text-muted-foreground px-2 py-4 text-center">No conversations yet</p>
              ) : (
                <div className="space-y-0.5">
                  {sessions.map((s: ChatSession) => (
                    <button
                      key={s.id}
                      onClick={() => switchToSession(s.id)}
                      className={`w-full flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm transition-colors group ${
                        activeSessionId === s.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                      }`}
                    >
                      <MessageSquare className="size-3.5 flex-shrink-0 opacity-60" />
                      <span className="flex-1 truncate text-left">{s.title}</span>
                      <button
                        onClick={(e) => deleteSession(e, s.id)}
                        className="opacity-0 group-hover:opacity-100 p-1 hover:text-destructive transition-opacity"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="border-t p-2 space-y-1">
              <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground truncate">
                <User className="size-3.5 flex-shrink-0" />
                <span className="truncate">{userInfo?.user?.email ?? 'Loading...'}</span>
              </div>
              <Button variant="ghost" className="w-full justify-start gap-2 text-sm" onClick={() => navigate('/settings')}>
                <Settings className="size-4" />
                Settings
              </Button>
              {userInfo?.user?.role === 'admin' && (
                <Button variant="ghost" className="w-full justify-start gap-2 text-sm" onClick={() => navigate('/users')}>
                  <Users className="size-4" />
                  Users Panel
                </Button>
              )}
              <Button variant="ghost" className="w-full justify-start gap-2 text-sm text-destructive hover:text-destructive" onClick={() => { apiFetch('/api/auth/logout', { method: 'POST' }).then(() => window.location.reload()) }}>
                <LogOut className="size-4" />
                Sign out
              </Button>
            </div>
          </>
        )}
      </div>

      <div className="flex-1 flex flex-col min-w-0">
        <div className="flex items-center gap-3 px-4 h-14 border-b">
          <Button variant="ghost" size="icon" onClick={() => setSidebarOpen((o: boolean) => !o)} aria-label={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}>
            {sidebarOpen ? <ChevronLeft className="size-5" /> : <Menu className="size-5" />}
          </Button>

          <Select value={selectedModel} onValueChange={(v) => setSelectedModel(v ?? 'auto')}>
            <SelectTrigger className="w-[220px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">Auto (fallback chain)</SelectItem>
              {availableModels.map((m: FallbackEntry) => (
                <SelectItem key={m.modelDbId} value={m.modelId}>
                  <span className="flex items-center gap-2">
                    <span>{m.displayName}</span>
                    <span className="text-xs text-muted-foreground">{m.platform}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <span className="text-xs text-muted-foreground ml-auto hidden sm:inline">
            Using <span className="text-foreground font-medium">{activeModelLabel}</span>
          </span>
        </div>

        <div className="flex-1 overflow-y-auto">
          <div className="max-w-3xl mx-auto px-4 py-6 space-y-6">
            {messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-[60vh] text-center">
                <div className="space-y-3 max-w-sm">
                  <p className="text-2xl font-semibold tracking-tight">How can I help you today?</p>
                  <p className="text-sm text-muted-foreground">Send a message to start a conversation.</p>
                </div>
              </div>
            ) : (
              <>
                {messages.map((msg: ChatMessage, i: number) => (
                  <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-[85%] rounded-2xl px-5 py-3.5 text-sm leading-relaxed ${
                        msg.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted'
                      }`}
                    >
                      {msg.role === 'assistant' ? <Markdown>{msg.content}</Markdown> : <div className="whitespace-pre-wrap">{msg.content}</div>}
                      {msg.meta && (
                        <div className="flex items-center gap-2 mt-2 flex-wrap text-[11px] opacity-70 tabular-nums">
                          {msg.meta.platform && <span>{msg.meta.platform}</span>}
                          {msg.meta.model && <span className="font-mono">· {msg.meta.model}</span>}
                          {msg.meta.latency != null && <span>· {msg.meta.latency} ms</span>}
                          {msg.meta.fallbackAttempts != null && msg.meta.fallbackAttempts > 0 && (
                            <span>· {msg.meta.fallbackAttempts} fallback{msg.meta.fallbackAttempts > 1 ? 's' : ''}</span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                {loading && (
                  <div className="flex justify-start">
                    <div className="bg-muted rounded-2xl px-5 py-4">
                      <div className="flex gap-1.5">
                        <span className="size-2 rounded-full bg-muted-foreground/50 animate-bounce" style={{ animationDelay: '0ms' }} />
                        <span className="size-2 rounded-full bg-muted-foreground/50 animate-bounce" style={{ animationDelay: '150ms' }} />
                        <span className="size-2 rounded-full bg-muted-foreground/50 animate-bounce" style={{ animationDelay: '300ms' }} />
                      </div>
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </>
            )}
          </div>
        </div>

        <div className="border-t bg-background/50 px-4 py-4">
          <div className="max-w-3xl mx-auto">
            <div className="flex gap-2 items-end bg-background border rounded-2xl px-4 py-3 shadow-sm">
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder="Message ChatGPT..."
                rows={1}
                className="flex-1 resize-none bg-transparent text-sm focus:outline-none placeholder:text-muted-foreground min-h-[24px] max-h-[160px]"
                style={textareaStyle}
                onInput={(e) => {
                  const el = e.target as HTMLTextAreaElement
                  el.style.height = 'auto'
                  el.style.height = `${Math.min(el.scrollHeight, 160)}px`
                }}
              />
              <Button onClick={send} disabled={loading || !input.trim()} size="sm" className="rounded-xl">
                {loading ? '...' : 'Send'}
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground text-center mt-2">ChatGPT clone. Responses are routed through the proxy.</p>
          </div>
        </div>
      </div>
    </div>
  )
}

export default ChatPage