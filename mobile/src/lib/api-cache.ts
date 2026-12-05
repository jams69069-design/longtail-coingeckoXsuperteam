// Stale-while-revalidate cache for API bodies: memory first, then a persisted key-value store (MMKV in the
// app, a Map in tests). The screen renders the last saved body at once and refreshes it in the background.
// Pure logic: no React, no network.

export type CacheEntry<T> = { savedAt: number; data: T }

/** The subset of MMKV the cache needs. */
export interface KeyValueStore {
  getString(key: string): string | undefined
  set(key: string, value: string): void
  remove(key: string): boolean | void
}

export interface ApiCacheOptions {
  store: KeyValueStore
  /** Bumped when a body shape changes, so old entries are ignored instead of misread. */
  version?: string
  /** Entries older than this are dropped on read. */
  maxAgeMs?: number
  now?: () => number
}

export const CACHE_VERSION = 'v1'
export const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

function isEntry(value: unknown): value is CacheEntry<unknown> {
  if (!value || typeof value !== 'object') return false
  const entry = value as { savedAt?: unknown; data?: unknown }
  return typeof entry.savedAt === 'number' && Number.isFinite(entry.savedAt) && entry.data != null
}

export function createApiCache({
  store,
  version = CACHE_VERSION,
  maxAgeMs = CACHE_MAX_AGE_MS,
  now = Date.now,
}: ApiCacheOptions) {
  const memory = new Map<string, CacheEntry<unknown>>()
  const storageKey = (key: string) => `api-cache:${version}:${key}`

  function fresh(entry: CacheEntry<unknown>): boolean {
    const age = now() - entry.savedAt
    return age >= 0 && age <= maxAgeMs
  }

  function drop(key: string) {
    memory.delete(key)
    try {
      store.remove(storageKey(key))
    } catch {
      // A broken store only costs the instant render.
    }
  }

  function read<T>(key: string): CacheEntry<T> | undefined {
    const hot = memory.get(key)
    if (hot) {
      if (fresh(hot)) return hot as CacheEntry<T>
      drop(key)
      return undefined
    }
    let raw: string | undefined
    try {
      raw = store.getString(storageKey(key))
    } catch {
      return undefined
    }
    if (!raw) return undefined
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      drop(key)
      return undefined
    }
    if (!isEntry(parsed) || !fresh(parsed)) {
      drop(key)
      return undefined
    }
    memory.set(key, parsed)
    return parsed as CacheEntry<T>
  }

  function write<T>(key: string, data: T, savedAt: number = now()): CacheEntry<T> {
    const entry: CacheEntry<T> = { savedAt, data }
    memory.set(key, entry)
    try {
      store.set(storageKey(key), JSON.stringify(entry))
    } catch {
      // Memory still holds it for this session.
    }
    return entry
  }

  return { read, write, drop }
}

export type ApiCache = ReturnType<typeof createApiCache>

/**
 * Shares one in-flight promise per key: a second caller for the same URL waits on the first request instead of
 * opening another. The slot is freed when the request settles, so a later call fetches again.
 */
export function createInFlight() {
  const pending = new Map<string, Promise<unknown>>()
  function run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = pending.get(key)
    if (existing) return existing as Promise<T>
    const promise = fn().finally(() => {
      if (pending.get(key) === promise) pending.delete(key)
    })
    pending.set(key, promise)
    return promise
  }
  return { run, size: () => pending.size }
}

/** "Updated just now", "Updated 4 min ago", "Updated 2 h ago", "Updated 3 d ago". */
export function updatedAgo(savedAt: number | null | undefined, now: number): string | null {
  if (savedAt == null || !Number.isFinite(savedAt) || savedAt <= 0) return null
  const seconds = Math.max(0, Math.floor((now - savedAt) / 1000))
  if (seconds < 60) return 'Updated just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `Updated ${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `Updated ${hours} h ago`
  return `Updated ${Math.floor(hours / 24)} d ago`
}
