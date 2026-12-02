import { coinGeckoKey, coinGeckoPlan } from './env.ts'

type CacheEntry = { at: number; body: unknown }

const cache = new Map<string, CacheEntry>()

export class CoinGeckoError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export type CapturedEndpoint = {
  path: string
  ok: boolean
  cached: boolean
  at: string
  status?: number
  body?: unknown
  error?: string
}

let capture: CapturedEndpoint[] | null = null

export function beginCapture() {
  capture = []
}

export function endCapture() {
  const rows = capture ?? []
  capture = null
  return rows
}

function note(entry: CapturedEndpoint) {
  capture?.push(entry)
}

export function coinGeckoOrigin() {
  return coinGeckoPlan() === 'demo' ? 'https://api.coingecko.com/api/v3' : 'https://pro-api.coingecko.com/api/v3'
}

export async function cg<T>(path: string, ttlMs = 90_000): Promise<T> {
  const hit = cache.get(path)
  if (hit && Date.now() - hit.at < ttlMs) {
    note({ path, ok: true, cached: true, at: new Date().toISOString(), body: hit.body })
    return hit.body as T
  }
  const key = coinGeckoKey()
  const header = coinGeckoPlan() === 'demo' ? 'x-cg-demo-api-key' : 'x-cg-pro-api-key'
  try {
    const response = await fetch(`${coinGeckoOrigin()}${path}`, {
      headers: { accept: 'application/json', [header]: key },
    })
    if (!response.ok) {
      const text = (await response.text()).slice(0, 220)
      note({ path, ok: false, cached: false, at: new Date().toISOString(), status: response.status, error: text })
      throw new CoinGeckoError(response.status, `CoinGecko respondió ${response.status} en ${path.split('?')[0]}. ${text}`)
    }
    const body = (await response.json()) as T
    cache.set(path, { at: Date.now(), body })
    note({ path, ok: true, cached: false, at: new Date().toISOString(), status: response.status, body })
    return body
  } catch (error) {
    if (error instanceof CoinGeckoError) throw error
    const message = error instanceof Error ? error.message : 'request failed'
    note({ path, ok: false, cached: false, at: new Date().toISOString(), error: message })
    throw error
  }
}

export async function mapPool<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let cursor = 0
  async function worker() {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      out[index] = await run(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()))
  return out
}
