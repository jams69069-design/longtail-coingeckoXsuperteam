import assert from 'node:assert/strict'
import test from 'node:test'

import { judgeTags } from './community.ts'

test('a small sample stays neutral', () => {
  const { mood } = judgeTags(5, 1, 2)
  assert.equal(mood.verdict, 'neutral')
  assert.equal(mood.index, 50)
})

test('a wide bullish gap is fomo', () => {
  const { mood } = judgeTags(16, 5, 9)
  assert.equal(mood.verdict, 'fomo')
  assert.ok(mood.index > 50)
})

test('a wide bearish gap is fud', () => {
  const { mood } = judgeTags(4, 14, 6)
  assert.equal(mood.verdict, 'fud')
  assert.ok(mood.index < 50)
})

test('untagged posts do not close a gap of five', () => {
  const { mood } = judgeTags(10, 5, 20)
  assert.equal(mood.verdict, 'neutral')
  assert.equal(mood.index, 50)
})
