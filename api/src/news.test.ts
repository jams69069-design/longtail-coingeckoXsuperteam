import assert from 'node:assert/strict'
import test from 'node:test'

import { judgeHeadlines } from './news.ts'

test('one headline does not move the mood', () => {
  const mood = judgeHeadlines(['Nvidia shares surge after a record high'])
  assert.equal(mood.verdict, 'neutral')
  assert.equal(mood.index, 50)
  assert.equal(mood.up, 1)
})

test('two one-sided headlines make fomo', () => {
  const mood = judgeHeadlines(['Chip rally continues', 'Nvidia soars on a dividend plan'])
  assert.equal(mood.verdict, 'fomo')
  assert.equal(mood.index, 80)
  assert.ok(mood.words.includes('rally'))
  assert.ok(mood.words.includes('soars'))
})

test('two fear headlines make fud', () => {
  const mood = judgeHeadlines(['Exchange hacked overnight', 'Regulator opens an investigation'])
  assert.equal(mood.verdict, 'fud')
  assert.equal(mood.index, 20)
  assert.equal(mood.down, 2)
})

test('a headline that says both is mixed and stays neutral', () => {
  const mood = judgeHeadlines(['Rally fades as the lawsuit lands', 'Another quiet day'])
  assert.equal(mood.verdict, 'neutral')
  assert.equal(mood.up, 0)
  assert.equal(mood.down, 0)
})

test('no headlines stay at the middle', () => {
  const mood = judgeHeadlines([])
  assert.equal(mood.verdict, 'neutral')
  assert.equal(mood.index, 50)
  assert.equal(mood.total, 0)
})
