import { useQuery } from '@tanstack/react-query'
import { createMMKV } from 'react-native-mmkv'

import { createApiCache, createInFlight } from '@/lib/api-cache'
import type { SessionAsset, SessionDeskResponse, ScreenerResponse, TapeBody, Universe } from '@/lib/api-types'
import { API_BASE_URL, apiUrl } from '@/lib/config'

export class ApiConfigError extends Error {}

// Last good bodies, persisted across launches: a screen opens on them at once and refreshes in the background.
const apiCache = createApiCache({ store: createMMKV({ id: 'api-cache' }) })
// One request per URL at a time, whichever screen or query asks for it.
const inFlight = createInFlight()

export async function fetchJson<T>(path: string): Promise<T> {
  if (!API_BASE_URL) throw new ApiConfigError('API URL is not configured. Set EXPO_PUBLIC_API_URL and rebuild.')
  const url = apiUrl(API_BASE_URL, path)
  // GET only, no credentials: the CoinGecko key stays in api-rs. The platform fetch keeps one pooled,
  // keep-alive connection per host (no `Connection: close`), so the TLS handshake is paid once, not per call.
  // No AbortSignal: the request is shared, so one unmounting screen must not cancel it for the others.
  return inFlight.run(url, async () => {
    const response = await fetch(url, { headers: { accept: 'application/json' } })
    const body = (await response.json().catch(() => null)) as (T & { message?: string }) | null
    if (!response.ok || body == null) {
      throw new Error(body?.message || `The API answered ${response.status}.`)
    }
    return body as T
  })
}

/**
 * GET `path` with stale-while-revalidate: the last saved body (memory, then MMKV) renders at once with its real
 * save time, and React Query refetches it in the background once older than `staleTime`.
 */
function useCachedGet<T>(path: string | null, staleTime: number) {
  return useQuery({
    queryKey: ['api', path],
    queryFn: async () => {
      const body = await fetchJson<T>(path as string)
      apiCache.write(path as string, body)
      return body
    },
    enabled: path != null,
    staleTime,
    initialData: () => (path == null ? undefined : apiCache.read<T>(path)?.data),
    initialDataUpdatedAt: () => (path == null ? undefined : apiCache.read<T>(path)?.savedAt),
  })
}

export function useScreener(universe: Universe = 'all') {
  return useCachedGet<ScreenerResponse>(`/screener?universe=${universe}`, 60_000)
}

export function useTape(path: string | null) {
  return useCachedGet<TapeBody>(path, 3 * 60_000)
}

/**
 * Session desk for one RWA: NYSE close, Solana pool reserve, trades, issuers. Read from the default `/weekend`
 * body, which api-rs keeps warm and every RWA detail shares; `/weekend?ids=` only when the asset is not in it.
 */
export function useSessionAsset(id: string | null) {
  const all = useCachedGet<SessionDeskResponse>(id == null ? null : '/weekend', 60_000)
  const fromAll = all.data?.assets?.find((a) => a.id === id) ?? null
  const needOne = id != null && all.isSuccess && fromAll == null
  const one = useCachedGet<SessionDeskResponse>(needOne ? `/weekend?ids=${encodeURIComponent(id)}` : null, 60_000)
  const asset: SessionAsset | null = fromAll ?? one.data?.assets?.find((a) => a.id === id) ?? null
  const active = needOne ? one : all
  return {
    asset,
    isPending: all.isPending || (needOne && one.isPending),
    isError: all.isError || (needOne && one.isError),
    error: all.error ?? one.error,
    refetch: () => void active.refetch(),
  }
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'The API did not answer.'
}
