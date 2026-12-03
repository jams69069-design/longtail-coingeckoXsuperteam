import assert from 'node:assert/strict'
import test from 'node:test'

import { boundedPoint, reconstructWeek } from './reconstruct.ts'
import { etInstant } from './session.ts'

test('a print outside the window is dropped', () => {
  const closeAt = etInstant(2026, 11, 20, 16, 0)
  const prices: [number, number][] = [[closeAt - 40 * 60 * 60 * 1000, 10]]
  assert.equal(boundedPoint(prices, closeAt, 'before', closeAt - 30 * 60 * 60 * 1000, closeAt), null)
})

test('reconstructWeek reads close, the last print before Monday, and the open', () => {
  const closeAt = etInstant(2026, 11, 20, 16, 0)
  const monday = etInstant(2026, 11, 23, 9, 30)
  const hour = 60 * 60 * 1000
  const prices: [number, number][] = [
    [closeAt - hour, 100],
    [closeAt + 2 * hour, 110],
    [monday - hour, 120],
    [monday + hour, 90],
  ]
  const week = reconstructWeek(prices, closeAt, monday)
  assert.ok(week)
  assert.equal(week.sessionClose, 100)
  assert.equal(week.weekendImplied, 120)
  assert.equal(week.mondayOpen, 90)
  assert.equal(week.check, -25)
})
