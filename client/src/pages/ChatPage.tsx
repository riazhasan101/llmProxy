import React, { useState, useRef, useEffect, useCallback, type FC, type CSSProperties } from 'react'
import { Menu, Plus, MessageSquare, Trash2, Settings, ChevronLeft, LogOut, User, Image as ImageIcon, Download, Smartphone } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { readChatStream } from '@/lib/chat-stream'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Markdown } from '@/components/markdown'
import { useNavigate } from 'react-router-dom'
import { isImageGenerationIntent } from '@/lib/image-intent'
import { useInstallApp } from '@/lib/install-app'
import { Paperclip } from 'lucide-react'
import { ChatAttachments } from '@/components/chat-attachments'
import { ACCEPTED_FILES, AttachmentError, MAX_ATTACHMENTS, readAttachment, toApiMessages, type Attachment } from '@/lib/attachments'

const isWide = () => window.matchMedia('(min-width: 768px)').matches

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
  attachments?: Attachment[]
  image?: {
    dataUrl: string
    prompt: string
    created: number
  }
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

const SESSION_STORAGE_PREFIX = 'rizoticllm_chat_sessions_u'
const LEGACY_SESSION_STORAGE_PREFIXES = [
  'reziticllm_chat_sessions_u',
  'forgeroute_chat_sessions_u',
  'llmproxy_chat_sessions_u',
]

function sessionStorageKey(userId: number | string | null | undefined): string {
  return `${SESSION_STORAGE_PREFIX}${userId ?? 'anon'}`
}

function loadSessions(userId: number | string | null | undefined): ChatSession[] {
  try {
    const key = sessionStorageKey(userId)
    const raw = localStorage.getItem(key)
    if (raw) return JSON.parse(raw) as ChatSession[]
    const suffix = `${userId ?? 'anon'}`
    for (const prefix of LEGACY_SESSION_STORAGE_PREFIXES) {
      const legacyKey = `${prefix}${suffix}`
      const legacy = localStorage.getItem(legacyKey)
      if (legacy) {
        localStorage.setItem(key, legacy)
        for (const p of LEGACY_SESSION_STORAGE_PREFIXES) {
          localStorage.removeItem(`${p}${suffix}`)
        }
        return JSON.parse(legacy) as ChatSession[]
      }
    }
    return []
  } catch {
    return []
  }
}

function persistSessions(userId: number | string | null | undefined, sessions: ChatSession[]) {
  if (userId == null) return
  // Base64 images can be several megabytes. Keep them in current React state,
  // but never fill localStorage or replay them into a later text-model request.
  const textOnly = sessions.map(session => ({
    ...session,
    messages: session.messages.map(({ image: _image, ...message }): ChatMessage => ({
      ...message,
      attachments: message.attachments?.map(a => (a.kind === 'image' ? { ...a, dataUrl: '' } : a)),
    })),
  }))
  try {
    localStorage.setItem(sessionStorageKey(userId), JSON.stringify(textOnly))
  } catch {
    // Storage is full: keep the conversations and drop the text of attached files.
    const slim = textOnly.map(session => ({
      ...session,
      messages: session.messages.map(m => ({
        ...m,
        attachments: m.attachments?.map(a => (a.kind === 'text' ? { ...a, text: '[no longer stored]' } : a)),
      })),
    }))
    try { localStorage.setItem(sessionStorageKey(userId), JSON.stringify(slim)) } catch { /* history stays in memory */ }
  }
}

const ChatPage: FC = () => {
  const navigate = useNavigate()
  const installApp = useInstallApp()
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(isWide)
  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [sessionsReady, setSessionsReady] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState<string>('')
  const [loading, setLoading] = useState<boolean>(false)
  const [selectedModel, setSelectedModel] = useState<string>('auto')
  const [composerMode, setComposerMode] = useState<'text' | 'image'>('text')
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [reading, setReading] = useState<boolean>(false)
  const [attachError, setAttachError] = useState<string>('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const activeSessionRef = useRef<string | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const { data: userInfo } = useQuery<{ user: { id: number; email: string; role: string } }>({
    queryKey: ['user/me'],
    queryFn: () => apiFetch('/api/user/me'),
  })

  const userId = userInfo?.user?.id
  const isAdmin = userInfo?.user?.role === 'admin'

  const { data: keyData } = useQuery<{ apiKey: string; hasKey: boolean }>({
    queryKey: ['user/api-key-chat'],
    queryFn: () => apiFetch('/api/user/api-key?reveal=true'),
    enabled: !!userId,
  })

  // Admin fallback: if personal token missing, use the unified platform key
  const { data: unifiedKeyData } = useQuery<{ apiKey: string }>({
    queryKey: ['unified-key'],
    queryFn: () => apiFetch('/api/settings/api-key'),
    enabled: isAdmin && !!userId && !keyData?.apiKey,
  })

  const chatApiKey = keyData?.apiKey || (isAdmin ? unifiedKeyData?.apiKey : undefined)

  const { data: fallbackEntries = [] } = useQuery<FallbackEntry[]>({
    queryKey: ['fallback'],
    queryFn: () => apiFetch('/api/fallback'),
    enabled: isAdmin,
  })

  const { data: userModels } = useQuery<{ models: { platform: string; model_id: string; display_name: string; size_label: string }[] }>({
    queryKey: ['user/models'],
    queryFn: () => apiFetch('/api/user/models'),
    enabled: !!userId && !isAdmin,
  })

  const availableModels = isAdmin
    ? fallbackEntries.filter(e => e.keyCount > 0 && e.enabled).map(e => ({
        modelId: e.modelId,
        displayName: e.displayName,
        platform: e.platform,
        key: String(e.modelDbId),
      }))
    : (userModels?.models ?? []).map(m => ({
        modelId: m.model_id,
        displayName: m.display_name,
        platform: m.platform,
        key: `${m.platform}:${m.model_id}`,
      }))

  // Load this user's private chat history when identity is known
  useEffect(() => {
    if (userId == null) return
    const loaded = loadSessions(userId)
    setSessions(loaded)
    if (loaded.length > 0) {
      setActiveSessionId(loaded[0].id)
      setMessages(loaded[0].messages)
    } else {
      setActiveSessionId(null)
      setMessages([])
    }
    setSessionsReady(true)
  }, [userId])

  useEffect(() => {
    if (!sessionsReady || userId == null) return
    persistSessions(userId, sessions)
  }, [sessions, userId, sessionsReady])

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
    if (isWide()) setTimeout(() => inputRef.current?.focus(), 0)
    else setSidebarOpen(false)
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
  }, [messages.length])

  // While an answer is being written, follow it only if the reader is still at
  // the bottom, so scrolling up to reread isn't undone.
  useEffect(() => {
    const end = messagesEndRef.current
    if (end && end.getBoundingClientRect().top < window.innerHeight + 120) end.scrollIntoView()
  }, [messages])

  useEffect(() => {
    activeSessionRef.current = activeSessionId
  }, [activeSessionId])

  useEffect(() => {
    if (!activeSessionId) return
    setSessions((prev: ChatSession[]) => prev.map((s: ChatSession) => {
      if (s.id !== activeSessionId) return s
      const updated: ChatSession = { ...s, messages }
      if (messages.length === 1 && messages[0].role === 'user' && s.title === 'New chat') {
        const slice = (messages[0].content || messages[0].attachments?.[0]?.name || '').slice(0, 40)
        updated.title = slice.length < 40 ? slice : slice + '\u2026'
      }
      return updated
    }))
  }, [messages, activeSessionId])

  const addFiles = async (files: File[]) => {
    if (files.length === 0 || reading) return
    setReading(true)
    setAttachError('')
    const added: Attachment[] = []
    const errors: string[] = []
    for (const file of files) {
      try {
        added.push(...await readAttachment(file))
      } catch (err) {
        errors.push(err instanceof AttachmentError ? err.message : `${file.name}: this file couldn't be read.`)
      }
    }
    const room = MAX_ATTACHMENTS - attachments.length
    if (added.length > room) errors.push(`You can attach up to ${MAX_ATTACHMENTS} files or pages at a time.`)
    setAttachments(prev => [...prev, ...added].slice(0, MAX_ATTACHMENTS))
    setAttachError(errors.join(' '))
    setReading(false)
  }

  const send = async () => {
    const text = input.trim()
    if ((!text && attachments.length === 0) || loading || reading) return

    let sid: string | null = activeSessionId
    if (!sid) {
      const id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`
      const ns: ChatSession = { id, title: 'New chat', messages: [], createdAt: Date.now() }
      setSessions((prev: ChatSession[]) => [ns, ...prev])
      setActiveSessionId(id)
      activeSessionRef.current = id
      sid = id
    }
    const chatId = sid
    // The reader may open another chat while this one is being answered.
    const showMessages = (list: ChatMessage[]) => {
      if (activeSessionRef.current === chatId) setMessages(list)
      else setSessions(prev => prev.map(s => (s.id === chatId ? { ...s, messages: list } : s)))
    }

    const userMsg: ChatMessage = { role: 'user', content: text, ...(attachments.length ? { attachments } : {}) }
    const next: ChatMessage[] = [...messages, userMsg]
    setMessages(next)
    setInput('')
    setAttachments([])
    setAttachError('')
    setLoading(true)
    setTimeout(() => inputRef.current?.focus(), 0)

    try {
      // A question about an attached picture is chat, not a request for a new one.
      const generateImage = attachments.length === 0 && (composerMode === 'image' || isImageGenerationIntent(text))
      if (generateImage) {
        const start = performance.now()
        const response = await apiFetch<{
          created: number
          image: { base64: string; mimeType: string }
          provider: string
          model: string
        }>('/api/images/generations', {
          method: 'POST',
          body: JSON.stringify({ prompt: text, model: 'auto', size: '1024x1024' }),
        })
        const assistant: ChatMessage = {
          role: 'assistant',
          content: `Generated image for: ${text}`,
          image: {
            dataUrl: `data:${response.image.mimeType};base64,${response.image.base64}`,
            prompt: text,
            created: response.created,
          },
          meta: {
            platform: response.provider,
            model: response.model,
            latency: Math.round(performance.now() - start),
          },
        }
        showMessages([...next, assistant])
        return
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      const ak = chatApiKey
      if (ak) headers['Authorization'] = `Bearer ${ak}`
      else {
        showMessages([...next, { role: 'assistant', content: 'Error: No personal API key yet. Wait for admin approval, or open My Account.' }])
        return
      }

      const body: Record<string, unknown> = {
        // Deliberately only send text. Generated data URLs never enter LLM
        // context on follow-up turns.
        messages: toApiMessages(next),
        stream: true,
      }
      if (selectedModel !== 'auto') body.model = selectedModel

      const base = import.meta.env.BASE_URL.replace(/\/$/, '')
      const start = performance.now()
      const res = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body) })
      const routedVia = res.headers.get('X-Routed-Via')
      const fallbackAttempts = res.headers.get('X-Fallback-Attempts')

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: { message: `HTTP ${res.status}` } }))
        showMessages([...next, { role: 'assistant', content: `Error: ${err.error?.message ?? 'Unknown error'}` }])
        return
      }

      const meta: ChatMeta = {
        platform: routedVia?.split('/')[0],
        model: routedVia?.split('/').slice(1).join('/'),
        fallbackAttempts: fallbackAttempts ? parseInt(fallbackAttempts, 10) : undefined,
      }
      let lastPaint = 0
      const answer = await readChatStream(res, textSoFar => {
        if (performance.now() - lastPaint < 100) return
        lastPaint = performance.now()
        showMessages([...next, { role: 'assistant', content: textSoFar, meta }])
      })
      showMessages([...next, {
        role: 'assistant',
        content: answer || 'Error: The model sent an empty answer. Please try again.',
        meta: { ...meta, latency: Math.round(performance.now() - start) },
      }])
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown error'
      showMessages([...next, { role: 'assistant', content: `Error: ${msg}` }])
    } finally {
      setLoading(false)
      if (isWide()) setTimeout(() => inputRef.current?.focus(), 0)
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
      : (availableModels.find(m => m.modelId === selectedModel)?.displayName ?? selectedModel)

  const textareaStyle: CSSProperties = { height: 'auto', overflow: 'hidden' }

  return (
    <div className="flex h-dvh max-h-dvh overflow-hidden">
      {/* On a phone the sidebar slides over the chat; tapping outside closes it. */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 bg-black/50 md:hidden" onClick={() => setSidebarOpen(false)} />
      )}
      <div className={`fixed inset-y-0 left-0 z-50 flex h-full min-h-0 shrink-0 flex-col bg-background transition-all duration-200 md:static md:z-auto ${sidebarOpen ? 'w-[280px] border-r md:w-[260px]' : 'w-0'} overflow-hidden`}>
        {sidebarOpen && (
          <>
            <div className="shrink-0 p-3">
              <Button variant="outline" className="w-full justify-start gap-2" onClick={startNewChat}>
                <Plus className="size-4" />
                New chat
              </Button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2">
              {sessions.length === 0 ? (
                <p className="text-xs text-muted-foreground px-2 py-4 text-center">No conversations yet</p>
              ) : (
                <div className="space-y-0.5">
                  {sessions.map((s: ChatSession) => (
                    <button
                      key={s.id}
                      onClick={() => { switchToSession(s.id); if (!isWide()) setSidebarOpen(false) }}
                      className={`w-full flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm transition-colors group ${
                        activeSessionId === s.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                      }`}
                    >
                      <MessageSquare className="size-3.5 flex-shrink-0 opacity-60" />
                      <span className="flex-1 truncate text-left">{s.title}</span>
                      <button
                        onClick={(e) => deleteSession(e, s.id)}
                        aria-label="Delete chat"
                        className="opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 p-1 hover:text-destructive transition-opacity"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="shrink-0 border-t p-2 space-y-1">
              <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground truncate">
                <User className="size-3.5 flex-shrink-0" />
                <span className="truncate">{userInfo?.user?.email ?? 'Loading...'}</span>
              </div>
              <Button variant="ghost" className="w-full justify-start gap-2 text-sm" onClick={() => navigate('/settings')}>
                <Settings className="size-4" />
                Settings
              </Button>
              <Button variant="ghost" className="w-full justify-start gap-2 text-sm" onClick={() => navigate('/images')}>
                <ImageIcon className="size-4" />
                Image Generator
              </Button>
              {installApp && (
                <Button variant="ghost" className="w-full justify-start gap-2 text-sm" onClick={installApp}>
                  <Smartphone className="size-4" />
                  Install app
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

      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex h-14 shrink-0 items-center gap-3 border-b px-4">
          <Button variant="ghost" size="icon" onClick={() => setSidebarOpen((o: boolean) => !o)} aria-label={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}>
            {sidebarOpen ? <ChevronLeft className="size-5" /> : <Menu className="size-5" />}
          </Button>

          <Select value={selectedModel} onValueChange={(v) => setSelectedModel(v ?? 'auto')}>
            <SelectTrigger className="w-[220px] min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">Auto (fallback chain)</SelectItem>
              {availableModels.map((m) => (
                <SelectItem key={m.key} value={m.modelId}>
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

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
            {messages.length === 0 ? (
              <div className="flex min-h-full flex-col items-center justify-center py-24 text-center">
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
                      {msg.role === 'assistant' ? <Markdown>{msg.content}</Markdown> : (
                        <div className="space-y-2">
                          <ChatAttachments items={msg.attachments ?? []} />
                          {msg.content && <div className="whitespace-pre-wrap">{msg.content}</div>}
                        </div>
                      )}
                      {msg.image && (
                        <div className="mt-3 space-y-2">
                          <img
                            src={msg.image.dataUrl}
                            alt={`Generated image: ${msg.image.prompt}`}
                            className="max-h-[60vh] w-auto max-w-full rounded-xl object-contain"
                          />
                          <Button
                            variant="outline"
                            size="sm"
                            className="gap-2"
                            onClick={() => {
                              const link = document.createElement('a')
                              link.href = msg.image!.dataUrl
                              link.download = `rizoticllm-${msg.image!.created}.png`
                              link.click()
                            }}
                          >
                            <Download className="size-3.5" /> Download
                          </Button>
                        </div>
                      )}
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
                {loading && messages[messages.length - 1]?.role === 'user' && (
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

        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); void addFiles(Array.from(e.dataTransfer.files)) }}
          className="shrink-0 border-t bg-background/80 px-4 py-4 backdrop-blur supports-[backdrop-filter]:bg-background/70">
          <div className="mx-auto max-w-3xl">
            {(attachments.length > 0 || reading) && (
              <div className="mb-3 flex items-center gap-3">
                <ChatAttachments items={attachments} onRemove={(i) => setAttachments(prev => prev.filter((_, n) => n !== i))} />
                {reading && <span className="text-xs text-muted-foreground">Reading file…</span>}
              </div>
            )}
            {attachError && <p role="alert" className="mb-2 text-xs text-destructive">{attachError}</p>}
            <div className="flex items-end gap-2 rounded-2xl border bg-background px-4 py-3 shadow-sm">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPTED_FILES}
                className="hidden"
                onChange={(e) => {
                  void addFiles(Array.from(e.target.files ?? []))
                  e.target.value = '' // lets the same file be picked again
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="shrink-0 rounded-xl"
                disabled={reading}
                onClick={() => fileInputRef.current?.click()}
                aria-label="Attach files or images"
                title="Attach files or images"
              >
                <Paperclip className="size-4" />
              </Button>
              <Button
                type="button"
                variant={composerMode === 'image' ? 'default' : 'ghost'}
                size="sm"
                className="shrink-0 gap-1.5 rounded-xl"
                aria-pressed={composerMode === 'image'}
                onClick={() => setComposerMode(mode => mode === 'image' ? 'text' : 'image')}
                title="Explicitly generate a real image"
              >
                <ImageIcon className="size-4" />
                <span className="hidden sm:inline">Image</span>
              </Button>
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={onKeyDown}
                onPaste={(e) => {
                  const files = Array.from(e.clipboardData.files)
                  if (files.length === 0) return
                  e.preventDefault()
                  void addFiles(files)
                }}
                placeholder={composerMode === 'image' ? 'Describe the image to generate…' : 'Message…'}
                rows={1}
                className="min-h-[24px] max-h-[160px] flex-1 resize-none min-w-0 overflow-y-auto bg-transparent text-base md:text-sm focus:outline-none placeholder:text-muted-foreground"
                style={textareaStyle}
                onInput={(e) => {
                  const el = e.target as HTMLTextAreaElement
                  el.style.height = 'auto'
                  el.style.height = `${Math.min(el.scrollHeight, 160)}px`
                  el.style.overflow = el.scrollHeight > 160 ? 'auto' : 'hidden'
                }}
              />
              <Button onClick={send} disabled={loading || reading || (!input.trim() && attachments.length === 0)} size="sm" className="rounded-xl">
                {loading ? '...' : 'Send'}
              </Button>
            </div>
            <p className="mt-2 text-center text-[11px] text-muted-foreground">
              {composerMode === 'image'
                ? 'Image mode is on. The next prompt generates a real image.'
                : 'Clear image requests generate real images automatically, or choose Image mode.'}
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}

export default ChatPage