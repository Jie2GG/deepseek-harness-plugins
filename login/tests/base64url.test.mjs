/** The credential alphabet: round trip, canonical spelling, and randomness. */
import assert from 'node:assert/strict'
import test from 'node:test'

import { decodeBase64Url, encodeBase64Url, randomToken } from '../lib/base64url.js'

test('encodes and decodes every byte value back to itself', () => {
  const bytes = new Uint8Array(256).map((_value, index) => index)
  const encoded = encodeBase64Url(bytes)
  assert.equal(/[+/=]/u.test(encoded), false, 'the alphabet carries no padding or standard-base64 characters')
  assert.deepEqual([...(decodeBase64Url(encoded) ?? new Uint8Array())], [...bytes])
})

test('refuses a spelling that is not canonical base64url', () => {
  assert.equal(decodeBase64Url('AAAA='), undefined, 'padded')
  assert.equal(decodeBase64Url('A+A='), undefined, 'standard alphabet')
  assert.equal(decodeBase64Url('_-9'), undefined, 'set bits where a canonical encoding has none')
  assert.equal(decodeBase64Url('_-8')?.byteLength, 2, 'the canonical spelling of the same two bytes is accepted')
  assert.equal(decodeBase64Url('A'), undefined, 'a length no byte sequence produces')
  assert.equal(decodeBase64Url('a b'), undefined, 'a space')
  assert.equal(decodeBase64Url('!!!!'), undefined, 'outside the alphabet')
})

test('a re-encoded value is byte-identical, so a signature cannot drift', () => {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const token = randomToken(16)
    const decoded = decodeBase64Url(token)
    assert.ok(decoded)
    assert.equal(decoded.byteLength, 16)
    assert.equal(encodeBase64Url(decoded), token)
  }
})

test('two minted tokens differ, which is what makes a session id unguessable', () => {
  assert.notEqual(randomToken(16), randomToken(16))
  assert.equal(randomToken(32).length, 43, 'a 32-byte token is the 43-character form the token provider uses')
})
