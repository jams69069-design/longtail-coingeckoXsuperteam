import assert from 'node:assert/strict'
import { test } from 'node:test'

import { hashWeekend, memoFor } from './freeze.ts'

test('two objects with the same keys in different order hash the same', () => {
  const closeAt = '2026-12-04T21:00:00.000Z'
  const left = hashWeekend(closeAt, [
    {
      id: 'a',
      ticker: 'AAA',
      name: 'A',
      kind: 'Stock',
      solanaMint: 'mint',
      sessionClose: 1,
      closeAt,
      priceNow: 2,
      gap: 100,
      pool: { address: 'pool', reserveUsd: 5, reserveAtClose: 4, liquidityRatio: 1.25 },
      trades: { offHours: 1, session: 2, partial: false },
      issuers: [],
      paritySpan: null,
      spark: [],
      image: null,
      api: { chart: 'https://example.test/chart', pools: null, trades: null },
    },
  ])
  const right = hashWeekend(closeAt, [
    {
      api: { trades: null, pools: null, chart: 'https://example.test/chart' },
      paritySpan: null,
      spark: [],
      image: null,
      issuers: [],
      trades: { partial: false, session: 2, offHours: 1 },
      pool: { liquidityRatio: 1.25, reserveAtClose: 4, reserveUsd: 5, address: 'pool' },
      gap: 100,
      priceNow: 2,
      closeAt,
      sessionClose: 1,
      solanaMint: 'mint',
      kind: 'Stock',
      name: 'A',
      ticker: 'AAA',
      id: 'a',
    },
  ])
  assert.equal(left, right)
  assert.equal(memoFor(left), `247macro:${left}`)
  assert.match(memoFor(left), /^247macro:[0-9a-f]{64}$/)
})
