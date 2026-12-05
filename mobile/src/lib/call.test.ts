import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  draftCall,
  fetchCall,
  isDevnetRpc,
  memoForTerms,
  randomNonce,
  readStoredCall,
  resultLabel,
  shownPrice,
  sideLabel,
  signedPayload,
  submitCall,
  termsJson,
  waitForConfirmation,
  whenText,
  SocialError,
} from './call.ts'
import { EMPTY } from './format.ts'
import { canonical } from './verify.ts'

const at = Date.parse('2026-12-05T18:00:00.000Z')
const termsText =
  '{"asset":"bitcoin","at":"2026-12-05T18:00:00.000Z","expiresAt":"2026-12-05T19:00:00.000Z","price":106.2,"side":"long"}'
const memo = '247macro:v1:9c80662957cbbfad11ee5e41c82e284a5941e78806a365f1aeab9d3ffc2573e0'

test('a missing price is not sealed and does not become 0', () => {
  for (const price of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, 0, -1]) {
    assert.equal(draftCall({ asset: 'bitcoin', side: 'long', price, nowMs: at }), null)
  }
  assert.equal(shownPrice(null), EMPTY)
  assert.equal(shownPrice(undefined), EMPTY)
  assert.equal(shownPrice(0), EMPTY)
  assert.equal(shownPrice(Number.NaN), EMPTY)
  assert.match(shownPrice(106.2), /106/)
})

test('the sealed terms hash matches the Rust vector', async () => {
  const terms = draftCall({ asset: 'bitcoin', side: 'long', price: 106.2, nowMs: at })
  assert.ok(terms)
  assert.equal(terms.expiresAt, '2026-12-05T19:00:00.000Z')
  assert.equal(canonical(termsJson(terms)), termsText)
  assert.equal(await memoForTerms(terms), memo)
})

test('the signed payload keeps the nonce and the expiry', () => {
  const terms = draftCall({ asset: 'bitcoin', side: 'wait', price: 1.5, nowMs: at })
  assert.ok(terms)
  const payload = signedPayload(terms, {
    nonce: '0123456789abcdef0123456789abcdef',
    exp: 1764950700,
    tx: 'sig',
  })
  assert.equal(
    canonical(payload),
    '{"asset":"bitcoin","at":"2026-12-05T18:00:00.000Z","exp":1764950700,"expiresAt":"2026-12-05T19:00:00.000Z","nonce":"0123456789abcdef0123456789abcdef","price":1.5,"side":"wait","tx":"sig","v":1}',
  )
})

test('a signed rwa payload names the kind and leaves the memo terms alone', () => {
  const terms = draftCall({ asset: 'nvidia-2', side: 'long', price: 106.2, nowMs: at })
  assert.ok(terms)
  const payload = signedPayload(terms, {
    nonce: '0123456789abcdef0123456789abcdef',
    exp: 1764950700,
    tx: 'sig',
    kind: 'rwa',
  })
  assert.equal(
    canonical(payload),
    '{"asset":"nvidia-2","at":"2026-12-05T18:00:00.000Z","exp":1764950700,"expiresAt":"2026-12-05T19:00:00.000Z","kind":"rwa","nonce":"0123456789abcdef0123456789abcdef","price":106.2,"side":"long","tx":"sig","v":1}',
  )
  assert.equal(canonical(termsJson(terms)), canonical({
    asset: 'nvidia-2',
    at: terms.at,
    expiresAt: terms.expiresAt,
    price: 106.2,
    side: 'long',
  }))
})

test('labels stay empty when the value is missing', () => {
  assert.equal(sideLabel('long'), 'Long')
  assert.equal(resultLabel('win'), 'Win')
  assert.equal(resultLabel('loss'), 'Loss')
  assert.equal(resultLabel('flat'), 'Flat')
  assert.equal(resultLabel(null), EMPTY)
  assert.equal(sideLabel('nope'), EMPTY)
  assert.equal(whenText(null), EMPTY)
  assert.equal(whenText('not-a-date'), EMPTY)
  assert.match(whenText('2026-12-05T19:00:00.000Z'), /2026/)
  assert.match(whenText('2026-12-05T19:00:00.000Z'), /UTC/)
})

test('only an https devnet RPC is accepted', () => {
  assert.equal(isDevnetRpc('https://api.devnet.solana.com'), true)
  assert.equal(isDevnetRpc('https://api.mainnet-beta.solana.com'), false)
  assert.equal(isDevnetRpc('https://rpc.example.com'), false)
  assert.equal(isDevnetRpc('http://api.devnet.solana.com'), false)
})

test('a nonce is 32 hex characters', () => {
  const a = randomNonce()
  const b = randomNonce()
  assert.match(a, /^[0-9a-f]{32}$/)
  assert.notEqual(a, b)
})

test('a stored call with no price renders empty, never 0', () => {
  const base = {
    id: 'ab'.repeat(16),
    address: 'Wallet',
    asset: 'bitcoin',
    side: 'short',
    at: '2026-12-05T18:00:00.000Z',
    expiresAt: '2026-12-05T19:00:00.000Z',
    tx: 'sig',
    memo,
    cluster: 'devnet',
    paper: true,
  }
  assert.equal(readStoredCall({ ...base, price: null }).price, null)
  assert.equal(readStoredCall({ ...base, price: 0 }).price, null)
  assert.equal(readStoredCall({ ...base }).price, null)
  assert.equal(shownPrice(readStoredCall({ ...base, price: null }).price), EMPTY)
  assert.equal(readStoredCall({ ...base, price: 106.2 }).price, 106.2)
  assert.equal(readStoredCall({ ...base, price: 106.2 }).result, null)
  assert.equal(readStoredCall({ ...base, price: 106.2 }).resolvePrice, null)
  assert.equal(readStoredCall({ ...base, price: 106.2 }).resolveProxy, false)
  const resolved = readStoredCall({
    ...base,
    price: 100,
    result: 'win',
    resolvePrice: 110,
    resolveProxy: true,
    kind: 'rwa',
  })
  assert.equal(resolved.result, 'win')
  assert.equal(resolved.resolvePrice, 110)
  assert.equal(resolved.kind, 'rwa')
  assert.equal(resolved.resolveProxy, true)
  assert.equal(shownPrice(readStoredCall({ ...base, price: 100, result: 'loss', resolvePrice: 0 }).resolvePrice), EMPTY)
  assert.equal(shownPrice(readStoredCall({ ...base, price: 100, result: 'flat', resolvePrice: null }).resolvePrice), EMPTY)
  assert.throws(() => readStoredCall({ ...base, cluster: 'mainnet', price: 1 }), /could not be read/)
  assert.throws(() => readStoredCall({ ...base, price: 1, result: 'draw' }), /could not be read/)
})

test('submit and fetch read the stored call, and the server message is kept', async () => {
  const stored = {
    id: 'cd'.repeat(16),
    address: 'Wallet',
    asset: 'bitcoin',
    side: 'long',
    price: 106.2,
    at: '2026-12-05T18:00:00.000Z',
    expiresAt: '2026-12-05T19:00:00.000Z',
    tx: 'sig',
    memo,
    cluster: 'devnet',
    paper: true,
  }
  let posted = ''
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    posted = String(init?.body ?? '')
    const ok = !String(url).includes('/missing')
    return new Response(JSON.stringify(ok ? { call: stored } : { message: 'The memo is missing.' }), {
      status: ok ? 201 : 400,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  const call = await submitCall('http://social.test', { payload: { asset: 'bitcoin' } }, fetchImpl)
  assert.equal(call.id, stored.id)
  assert.match(posted, /bitcoin/)
  await assert.rejects(() => submitCall('http://social.test/missing', {}, fetchImpl), (error: unknown) => {
    assert.ok(error instanceof SocialError)
    assert.equal(error.status, 400)
    assert.equal(error.message, 'The memo is missing.')
    return true
  })
  const got = await fetchCall('http://social.test', stored.id, (async () =>
    new Response(JSON.stringify(stored), { status: 200 })) as typeof fetch)
  assert.equal(got.expiresAt, stored.expiresAt)
  assert.equal(got.price, 106.2)
})

test('confirmation waits until devnet says confirmed', async () => {
  const bodies = [{ result: { value: [null] } }, { result: { value: [{ err: null, confirmationStatus: 'confirmed' }] } }]
  let calls = 0
  const fetchImpl = (async () =>
    new Response(JSON.stringify(bodies[calls++] ?? bodies[1]), { status: 200 })) as typeof fetch
  await waitForConfirmation({
    rpcUrl: 'https://api.devnet.solana.com',
    signature: 'sig',
    fetchImpl,
    sleep: async () => {},
  })
  assert.equal(calls, 2)
})
