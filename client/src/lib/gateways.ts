import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'

export interface PlatformOption {
  value: string
  label: string
  url: string
  keyless?: boolean
}

/**
 * Free OpenAI-compatible gateways added from the FreeLLMAPI catalog. The server
 * owns the list (server/src/providers/gateways.ts) so the dashboard never
 * drifts from what the backend can actually route to.
 */
export function useGatewayPlatforms(): PlatformOption[] {
  const { data } = useQuery<PlatformOption[]>({
    queryKey: ['gateway-platforms'],
    queryFn: () => apiFetch('/api/user/gateways'),
    staleTime: 60 * 60 * 1000,
  })
  return data ?? []
}

/** Base list + gateways, de-duplicated by value. */
export function useAllPlatforms<T extends { value: string; label: string }>(base: T[]): T[] {
  const gateways = useGatewayPlatforms()
  const seen = new Set(base.map(p => p.value))
  return [...base, ...(gateways.filter(g => !seen.has(g.value)) as unknown as T[])]
}
