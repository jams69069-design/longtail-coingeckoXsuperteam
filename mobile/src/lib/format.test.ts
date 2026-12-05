import assert from 'node:assert/strict'
import { test } from 'node:test'

import { EMPTY, compactUsd, count, plain, reserveUsd, shortAddress, signed, usd } from './format.ts'

test('missing numbers render as empty, never as 0', () => {
  for (const n of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(signed(n), EMPTY)
    assert.equal(plain(n), EMPTY)
    assert.equal(usd(n), EMPTY)
    assert.equal(compactUsd(n), EMPTY)
    assert.equal(reserveUsd(n), EMPTY)
    assert.equal(count(n), EMPTY)
  }
})

test('a real zero still renders as zero where zero is meaningful', () => {
  assert.equal(signed(0), '0.00%')
  assert.equal(plain(0), '0.00')
  assert.equal(usd(0), '$0.00')
  assert.equal(count(0), '0')
})

test('reserves of zero or less mean no pool data', () => {
  assert.equal(reserveUsd(0), EMPTY)
  assert.equal(reserveUsd(-5), EMPTY)
  assert.equal(reserveUsd(1_250_000), '$1.3M')
})

test('signed adds the plus sign and suffix', () => {
  assert.equal(signed(1.234), '+1.23%')
  assert.equal(signed(-0.5, 1), '-0.5%')
  assert.equal(signed(2, 0, 'x'), '+2x')
})

test('usd uses four decimals below one dollar', () => {
  assert.equal(usd(0.12345), '$0.1235')
  assert.equal(usd(1234.5), '$1,234.50')
})

test('compactUsd scales', () => {
  assert.equal(compactUsd(2.5e12), '$2.50T')
  assert.equal(compactUsd(3.21e9), '$3.21B')
  assert.equal(compactUsd(4500), '$4.5K')
  assert.equal(compactUsd(12), '$12.00')
})

test('shortAddress', () => {
  assert.equal(shortAddress('So11111111111111111111111111111111111111112'), 'So11…1112')
  assert.equal(shortAddress('abc'), 'abc')
  assert.equal(shortAddress(null), EMPTY)
})
