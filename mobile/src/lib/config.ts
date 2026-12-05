// The API base URL comes from the build environment (EXPO_PUBLIC_API_URL), never from source.
// It must point at a public api-rs deployment; no CoinGecko key is ever sent from the app.

export function normalizeBaseUrl(raw: string | null | undefined): string | null {
  const value = raw?.trim()
  if (!value) return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.search || url.hash || url.username || url.password) return null
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
}

export function apiUrl(base: string, path: string): string {
  return `${base}${path.startsWith('/') ? path : `/${path}`}`
}

// Expo inlines EXPO_PUBLIC_* at build time only with this exact dotted access.
export const API_BASE_URL = normalizeBaseUrl(process.env.EXPO_PUBLIC_API_URL)
// social accepts POST /calls. It is a different origin from the GET-only web proxy.
export const SOCIAL_BASE_URL = normalizeBaseUrl(process.env.EXPO_PUBLIC_SOCIAL_URL)
