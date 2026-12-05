import assert from 'node:assert/strict'
import { test } from 'node:test'

import { CACHE_MAX_AGE_MS, createApiCache, createInFlight, updatedAgo, type KeyValueStore } from './api-cache.ts'

function memoryStore(): KeyValueStore & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map,
    getString: (key) => map.get(key),
    set: (key, value) => void map.set(key, value),
    remove: (key) => map.delete(key),
  }
}

test('a written body is read back from memory and survives a restart through the store', () => {
  let clock = 1_000_000
  const store = memoryStore()
  const first = createApiCache({ store, now: () => clock })
  assert.equal(first.read('/screener?universe=all'), undefined)
  first.write('/screener?universe=all', { rows: [1, 2] })

  clock += 5_000
  assert.deepEqual(first.read('/screener?universe=all'), { savedAt: 1_000_000, data: { rows: [1, 2] } })

  // New process: empty memory, same persisted store.
  const second = createApiCache({ store, now: () => clock })
  assert.deepEqual(second.read('/screener?universe=all'), { savedAt: 1_000_000, data: { rows: [1, 2] } })
})

test('entries past the max age, from another version, or corrupt are not served', () => {
  let clock = 0
  const store = memoryStore()
  const cache = createApiCache({ store, now: () => clock })
  cache.write('/weekend', { assets: [] })
  clock = CACHE_MAX_AGE_MS + 1
  assert.equal(cache.read('/weekend'), undefined)
  assert.equal(store.map.size, 0, 'expired entries are removed from the store')

  clock = 0
  createApiCache({ store, version: 'v0', now: () => clock }).write('/weekend', { assets: [] })
  assert.equal(createApiCache({ store, version: 'v1', now: () => clock }).read('/weekend'), undefined)

  store.map.set('api-cache:v1:/tape', '{not json')
  assert.equal(cache.read('/tape'), undefined)
  store.map.set('api-cache:v1:/tape', JSON.stringify({ savedAt: 'yesterday', data: {} }))
  assert.equal(cache.read('/tape'), undefined)
  store.map.set('api-cache:v1:/tape', JSON.stringify({ savedAt: 0, data: null }))
  assert.equal(cache.read('/tape'), undefined)
})

test('a throwing store degrades to memory only', () => {
  const store: KeyValueStore = {
    getString: () => {
      throw new Error('locked')
    },
    set: () => {
      throw new Error('full')
    },
    remove: () => {
      throw new Error('locked')
    },
  }
  const cache = createApiCache({ store, now: () => 10 })
  assert.equal(cache.read('/screener'), undefined)
  cache.write('/screener', { rows: [] })
  assert.deepEqual(cache.read('/screener'), { savedAt: 10, data: { rows: [] } })
})

test('concurrent calls for the same key share one request; the slot frees when it settles', async () => {
  const inFlight = createInFlight()
  let calls = 0
  let release: (value: string) => void = () => {}
  const fn = () => {
    calls += 1
    return new Promise<string>((resolve) => {
      release = resolve
    })
  }
  const a = inFlight.run('/screener', fn)
  const b = inFlight.run('/screener', fn)
  const other = inFlight.run('/weekend', async () => 'w')
  assert.equal(calls, 1)
  assert.equal(a, b)
  release('body')
  assert.equal(await a, 'body')
  assert.equal(await b, 'body')
  assert.equal(await other, 'w')
  assert.equal(inFlight.size(), 0)

  await inFlight.run('/screener', async () => {
    calls += 1
    return 'again'
  })
  assert.equal(calls, 2)
})

test('a failed request frees its slot so a retry fetches again', async () => {
  const inFlight = createInFlight()
  await assert.rejects(
    inFlight.run('/tape', async () => {
      throw new Error('502')
    }),
  )
  assert.equal(inFlight.size(), 0)
  assert.equal(await inFlight.run('/tape', async () => 'ok'), 'ok')
})

test('updated label', () => {
  const now = Date.UTC(2026, 11, 5, 12)
  assert.equal(updatedAgo(null, now), null)
  assert.equal(updatedAgo(0, now), null)
  assert.equal(updatedAgo(now - 5_000, now), 'Updated just now')
  assert.equal(updatedAgo(now + 5_000, now), 'Updated just now')
  assert.equal(updatedAgo(now - 4 * 60_000, now), 'Updated 4 min ago')
  assert.equal(updatedAgo(now - 3 * 3_600_000, now), 'Updated 3 h ago')
  assert.equal(updatedAgo(now - 72 * 3_600_000, now), 'Updated 3 d ago')
})
