import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'

import { canonical, memoFor, sha256Hex, sha256Plain, type Json } from './verify.ts'

// Same value and hash as `cross_language_vector` in api-rs/src/canon.rs.
const vector: Json = {
  z: [0.1 + 0.2, 1e-7, 123456789.5, 1e21, -0, 5, 1.5e300],
  a: { 'é': 'ñ\n"', b: null, c: true },
  m: 100,
}

test('canonical form matches the Rust side', () => {
  assert.equal(
    canonical(vector),
    '{"a":{"b":null,"c":true,"é":"ñ\\n\\""},"m":100,"z":[0.30000000000000004,1e-7,123456789.5,1e+21,0,5,1.5e+300]}',
  )
})

test('hash of the canonical form matches the Rust side', async () => {
  const hash = '82e315208d8d8757d235cf53f4432b7051788bd7da5f13a06a2fb14a72d90d1d'
  assert.equal(await sha256Hex(canonical(vector)), hash)
  assert.equal(sha256Plain(new TextEncoder().encode(canonical(vector))), hash)
  assert.equal(memoFor(hash), `247macro:v1:${hash}`)
})

test('plain sha256 agrees with the known vectors, including block boundaries', () => {
  const enc = (s: string) => new TextEncoder().encode(s)
  assert.equal(sha256Plain(enc('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  assert.equal(sha256Plain(enc('')), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  assert.equal(
    sha256Plain(enc('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')),
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
  )
  for (const n of [55, 56, 63, 64, 65, 119, 120]) {
    const bytes = new Uint8Array(n).fill(97)
    assert.equal(sha256Plain(bytes), createHash('sha256').update(bytes).digest('hex'))
  }
})
