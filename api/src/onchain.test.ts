import assert from 'node:assert/strict'
import { test } from 'node:test'

import { liquidityRatio, readPool, readTrades } from './onchain.ts'
import { etInstant } from './session.ts'

test('pool pick uses the largest numeric reserve_in_usd', () => {
  const got = readPool({
    data: [
      { attributes: { address: 'small', reserve_in_usd: '10' } },
      { attributes: { address: 'big', reserve_in_usd: '40.5' } },
    ],
  })
  assert.deepEqual(got, { address: 'big', reserveUsd: 40.5 })
})

test('an empty pool list is not a reserve', () => {
  assert.deepEqual(readPool({ data: [] }), { address: null, reserveUsd: null })
})

test('a pool body without the reserve keys stops', () => {
  assert.deepEqual(readPool({ data: [{ attributes: { liquidity: 1 } }] }), { stop: true })
  assert.deepEqual(readPool({ pools: [] }), { stop: true })
})

test('liquidity ratio needs two positive reserves', () => {
  assert.equal(liquidityRatio(50, 25), 2)
  assert.equal(liquidityRatio(50, null), null)
  assert.equal(liquidityRatio(0, 25), null)
})

test('trades stay null unless the sample crosses the close', () => {
  const close = etInstant(2026, 12, 4, 16, 0)
  const onlyAfter = {
    data: [{ attributes: { block_timestamp: new Date(etInstant(2026, 12, 5, 12, 0)).toISOString() } }],
  }
  assert.deepEqual(readTrades(onlyAfter, close), { offHours: null, session: null, partial: true })

  const crossed = {
    data: [
      { attributes: { block_timestamp: new Date(etInstant(2026, 12, 4, 10, 0)).toISOString() } },
      { attributes: { block_timestamp: new Date(etInstant(2026, 12, 4, 18, 0)).toISOString() } },
      { attributes: { block_timestamp: new Date(etInstant(2026, 12, 5, 12, 0)).toISOString() } },
      { attributes: { block_timestamp: new Date(etInstant(2026, 12, 7, 10, 0)).toISOString() } },
    ],
  }
  assert.deepEqual(readTrades(crossed, close), { offHours: 2, session: 1, partial: false })
  assert.deepEqual(readTrades(crossed, close, false), { offHours: null, session: null, partial: true })
})
