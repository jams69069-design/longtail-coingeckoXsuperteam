import { useQuery } from '@tanstack/react-query'

import type { SessionDeskResponse, ScreenerResponse, TapeBody, Universe } from '@/lib/api-types'
import { API_BASE_URL, apiUrl } from '@/lib/config'

export class ApiConfigError extends Error {}

export async function fetchJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  if (!API_BASE_URL) throw new ApiConfigError('API URL is not configured. Set EXPO_PUBLIC_API_URL and rebuild.')
  // GET only, no credentials: the CoinGecko key stays in api-rs.
  const response = await fetch(apiUrl(API_BASE_URL, path), { headers: { accept: 'application/json' }, signal })
  const body = (await response.json().catch(() => null)) as (T & { message?: string }) | null
  if (!response.ok || body == null) {
    throw new Error(body?.message || `The API answered ${response.status}.`)
  }
  return body
}

export function useScreener(universe: Universe = 'all') {
  return useQuery({
    queryKey: ['screener', universe],
    queryFn: ({ signal }) => fetchJson<ScreenerResponse>(`/screener?universe=${universe}`, signal),
    staleTime: 60_000,
  })
}

export function useTape(path: string | null) {
  return useQuery({
    queryKey: ['tape', path],
    queryFn: ({ signal }) => fetchJson<TapeBody>(path as string, signal),
    enabled: path != null,
    staleTime: 3 * 60_000,
  })
}

/** Session desk for one RWA: NYSE close, Solana pool reserve, trades, issuers. */
export function useSessionDesk(id: string | null) {
  return useQuery({
    queryKey: ['session-desk', id],
    queryFn: ({ signal }) => fetchJson<SessionDeskResponse>(`/weekend?ids=${encodeURIComponent(id as string)}`, signal),
    enabled: id != null,
    staleTime: 60_000,
  })
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'The API did not answer.'
}
