import assert from 'node:assert/strict'
import { test } from 'node:test'

import { apiUrl, normalizeBaseUrl } from './config.ts'

test('base URL is trimmed and loses trailing slashes', () => {
  assert.equal(normalizeBaseUrl(' https://api.example.org/ '), 'https://api.example.org')
  assert.equal(normalizeBaseUrl('https://example.org/api//'), 'https://example.org/api')
  assert.equal(normalizeBaseUrl('http://10.0.2.2:8787'), 'http://10.0.2.2:8787')
})

test('missing or unsafe base URLs are rejected', () => {
  assert.equal(normalizeBaseUrl(undefined), null)
  assert.equal(normalizeBaseUrl(''), null)
  assert.equal(normalizeBaseUrl('not a url'), null)
  assert.equal(normalizeBaseUrl('ftp://example.org'), null)
  assert.equal(normalizeBaseUrl('https://example.org/?x_cg_pro_api_key=abc'), null)
  assert.equal(normalizeBaseUrl('https://user:pass@example.org'), null)
})

test('apiUrl joins base and path', () => {
  assert.equal(
    apiUrl('https://example.org/api', '/screener?universe=all'),
    'https://example.org/api/screener?universe=all',
  )
  assert.equal(apiUrl('https://example.org', 'desk'), 'https://example.org/desk')
})
