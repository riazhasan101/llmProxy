import { useSyncExternalStore } from 'react'

interface InstallPromptEvent extends Event {
  prompt: () => Promise<unknown>
}

let promptEvent: InstallPromptEvent | null = null
const listeners = new Set<() => void>()
function set(event: InstallPromptEvent | null) {
  promptEvent = event
  listeners.forEach(l => l())
}

// The browser fires this once, often before React has mounted.
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault()
  set(e as InstallPromptEvent)
})
window.addEventListener('appinstalled', () => set(null))

const isInstalled = () =>
  window.matchMedia('(display-mode: standalone)').matches
  || (navigator as Navigator & { standalone?: boolean }).standalone === true

const isPhone = () => /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

/** Offer to install, or null when it is installed or the browser can't. */
export function useInstallApp(): (() => void) | null {
  const event = useSyncExternalStore(
    cb => { listeners.add(cb); return () => { listeners.delete(cb) } },
    () => promptEvent,
  )
  if (isInstalled()) return null
  if (event) return () => { void event.prompt(); set(null) }
  if (!isPhone()) return null
  return () => alert(
    /Android/i.test(navigator.userAgent)
      ? 'Open the browser menu (⋮) and tap "Install app" or "Add to Home screen".'
      : 'In Safari, tap the Share button, then "Add to Home Screen".',
  )
}
