import assert from 'node:assert/strict'
import test from 'node:test'

import { median } from './book.ts'

test('median uses the middle of an odd list and the mean of the two middle values', () => {
  assert.equal(median([3, 1, 2]), 2)
  assert.equal(median([1, 3]), 2)
  assert.equal(median([]), null)
})
