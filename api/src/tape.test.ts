import assert from 'node:assert/strict'
import test from 'node:test'

import { closedMonths, closedWeeks } from './tape.ts'
import type { Candle } from './rule.ts'

const DAY = 86_400

function day(t: number, c: number): Candle {
  return { t, o: c, h: c + 2, l: c - 2, c, v: 1 }
}

test('a week keeps the first open, the last close, and drops the open week', () => {
  const monday = Date.UTC(2026, 10, 2) / 1000
  const days = Array.from({ length: 10 }, (_, i) => day(monday + i * DAY, 10 + i))
  const now = (monday + 8 * DAY) * 1000
  const weeks = closedWeeks(days, now)
  assert.equal(weeks.length, 1)
  assert.equal(weeks[0].o, 10)
  assert.equal(weeks[0].c, 16)
  assert.equal(weeks[0].h, 18)
  assert.equal(weeks[0].l, 8)
  assert.equal(weeks[0].v, 7)
})

test('a month rolls the daily candles and drops the open month', () => {
  const november = Date.UTC(2026, 10, 1) / 1000
  const days = [day(november, 5), day(november + 10 * DAY, 8), day(Date.UTC(2026, 11, 2) / 1000, 12)]
  const now = Date.UTC(2026, 11, 3)
  const months = closedMonths(days, now)
  assert.equal(months.length, 1)
  assert.equal(months[0].o, 5)
  assert.equal(months[0].c, 8)
  assert.equal(months[0].v, 2)
})
