import assert from 'node:assert/strict'
import { test } from 'node:test'

import { gapOf, readIssuers } from './gap.ts'
import {
  deskSession,
  etDate,
  etInstant,
  etParts,
  inRegularSession,
  isClosed,
  lastSessionClose,
  nearest,
} from './session.ts'

test('09:30 ET is 14:30 UTC in EST and 13:30 UTC after the spring-forward', () => {
  assert.equal(etInstant(2026, 3, 7, 9, 30), Date.UTC(2026, 2, 7, 14, 30))
  assert.equal(etInstant(2026, 3, 8, 9, 30), Date.UTC(2026, 2, 8, 13, 30))
  assert.equal(etParts(etInstant(2026, 3, 7, 16, 0)).hour, '16')
  assert.equal(etParts(etInstant(2026, 3, 9, 9, 30)).hour, '09')
})

test('27 nov 2026 12:00 ET is in session, 13:00 ET is the close, 14:00 ET is outside', () => {
  assert.equal(inRegularSession(etInstant(2026, 11, 27, 12, 0)), true)
  assert.equal(lastSessionClose(etInstant(2026, 11, 27, 13, 0)), etInstant(2026, 11, 27, 13, 0))
  assert.equal(inRegularSession(etInstant(2026, 11, 27, 13, 0)), false)
  assert.equal(inRegularSession(etInstant(2026, 11, 27, 14, 0)), false)
  assert.equal(lastSessionClose(etInstant(2026, 11, 27, 14, 0)), etInstant(2026, 11, 27, 13, 0))
})

test('26 nov 2026 has no close', () => {
  const noon = etInstant(2026, 11, 26, 12, 0)
  assert.equal(isClosed(noon), true)
  assert.notEqual(etDate(lastSessionClose(etInstant(2026, 11, 26, 17, 0))), '2026-11-26')
})

test('4 dic 2026 16:00 ET is the close used across that weekend', () => {
  const friday = etInstant(2026, 12, 4, 16, 0)
  assert.equal(lastSessionClose(friday), friday)
  assert.equal(lastSessionClose(etInstant(2026, 12, 5, 12, 0)), friday)
  assert.equal(lastSessionClose(etInstant(2026, 12, 6, 12, 0)), friday)
  assert.equal(isClosed(etInstant(2026, 12, 5, 12, 0)), true)
  assert.equal(isClosed(etInstant(2026, 12, 6, 12, 0)), true)
  assert.equal(deskSession(etInstant(2026, 12, 5, 12, 0)), 'weekend')
  assert.equal(deskSession(etInstant(2026, 12, 6, 12, 0)), 'weekend')
  assert.equal(inRegularSession(etInstant(2026, 12, 4, 13, 0)), true)
  assert.equal(inRegularSession(etInstant(2026, 12, 4, 16, 0)), false)
})

test('nearest does not invent a point and a missing close has no gap', () => {
  assert.equal(nearest([[10, 1], [20, 2]], 9, 'before'), null)
  assert.equal(nearest([], 20, 'after'), null)
  assert.equal(gapOf(3, null), null)
  assert.equal(gapOf(null, 3), null)
})

test('issuers stay empty when nobody passes the unit filter', () => {
  const got = readIssuers(
    [{ id: 'a', name: 'Gram', issuer_details: { name: 'Gram' } }],
    [{ id: 'a', current_price: 100 }],
    10,
  )
  assert.deepEqual(got.issuers, [])
  assert.equal(got.paritySpan, null)
})
