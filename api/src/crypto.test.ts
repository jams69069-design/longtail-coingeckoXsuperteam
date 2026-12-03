import assert from 'node:assert/strict'
import test from 'node:test'

import { closedCandles, readOhlcvList } from './crypto.ts'

test('ohlcv rows come out oldest first and the open hour is dropped', () => {
  const now = 1_700_000_000_000
  const hour = 3_600
  const open = Math.floor(now / 1000) - 10
  const body = {
    data: {
      attributes: {
        ohlcv_list: [
          [open, 3, 4, 2, 3.5, 9],
          [open - hour, 2, 3, 1, 2.5, 8],
          [open - hour * 2, 1, 2, 0.5, 1.5, 7],
        ],
      },
    },
  }
  const closed = closedCandles(readOhlcvList(body), now)
  assert.deepEqual(closed.map((candle) => candle.t), [open - hour * 2, open - hour])
  assert.equal(closed[0].c, 1.5)
})

test('a pool response without ohlcv_list throws', () => {
  assert.throws(() => readOhlcvList({ data: { attributes: {} } }), /ohlcv_list/)
})
