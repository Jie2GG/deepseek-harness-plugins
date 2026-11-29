/** Password digests and the two validation gates, including what a damaged record does. */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_SCRYPT_PARAMS,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  hashPassword,
  normalizeUsername,
  validatePassword,
  verifyPassword,
} from '../lib/password.js'
import { decodeBase64Url } from '../lib/base64url.js'

test('a username normalizes to one spelling, and a form of it still matches', () => {
  assert.equal(normalizeUsername('  Admin '), 'admin')
  assert.equal(normalizeUsername('Ops@Example.COM'), 'ops@example.com')
  assert.equal(normalizeUsername('a.b_c-d'), 'a.b_c-d')
})

test('a username outside the grammar is refused with the field named', () => {
  for (const candidate of ['', '   ', 'a', 'two words', 'naïve', 'x'.repeat(65), undefined, 7]) {
    assert.throws(() => normalizeUsername(candidate), (error) => {
      assert.equal(error.code, 'bad-input')
      assert.equal(error.field, 'username')
      return true
    }, String(candidate))
  }
})

test('a password keeps its spaces and is bounded by length alone', () => {
  const padded = `${'x'.repeat(MIN_PASSWORD_LENGTH)} `
  assert.equal(validatePassword(padded), padded)
  assert.throws(() => validatePassword('short'), (error) => {
    assert.equal(error.field, 'password')
    return true
  })
  assert.throws(() => validatePassword('y'.repeat(MAX_PASSWORD_LENGTH + 1)), error => error.code === 'bad-input')
  assert.throws(() => validatePassword(''), error => error.code === 'bad-input')
})

test('a digest verifies against its own password and against nothing else', async () => {
  const stored = await hashPassword('correct horse battery staple')
  const account = { username: 'admin', ...stored }
  assert.equal(await verifyPassword('correct horse battery staple', account), true)
  assert.equal(await verifyPassword('Correct horse battery staple', account), false)
  assert.equal(await verifyPassword('correct horse battery stapl', account), false)
  assert.equal(stored.hash.length > 40, true, 'a 64-byte digest travels in its base64url form')
  assert.equal(decodeBase64Url(stored.salt)?.byteLength, 16, 'and the salt is 16 random bytes')
})

test('two accounts with the same password get different digests, because each draws its own salt', async () => {
  const first = await hashPassword('shared secret!')
  const second = await hashPassword('shared secret!')
  assert.notEqual(first.salt, second.salt)
  assert.notEqual(first.hash, second.hash)
  assert.equal(await verifyPassword('shared secret!', { username: 'a', ...first }), true)
  assert.equal(await verifyPassword('shared secret!', { username: 'b', ...second }), true)
})

test('verification re-derives with the recorded cost, so a raised default strands no account', async () => {
  const cheap = { N: 2, r: 1, p: 1, keylen: 32 }
  const stored = await hashPassword('legacy cost!', cheap)
  const account = { username: 'legacy', ...stored }
  assert.deepEqual(account.params, cheap)
  assert.equal(await verifyPassword('legacy cost!', account), true)
  assert.notDeepEqual((await hashPassword('legacy cost!')).params, cheap, 'and a new account still gets the current default')
  assert.deepEqual((await hashPassword('legacy cost!')).params, DEFAULT_SCRYPT_PARAMS)
})

test('a damaged digest answers false rather than throwing', async () => {
  const stored = await hashPassword('some password')
  const account = { username: 'admin', ...stored }
  assert.equal(await verifyPassword('some password', { ...account, salt: 'not base64url!!' }), false)
  assert.equal(await verifyPassword('some password', { ...account, hash: 'A' }), false)
  assert.equal(await verifyPassword('some password', { ...account, params: { ...account.params, keylen: 8 } }), false)
  assert.equal(await verifyPassword('some password', { ...account, params: { N: 3, r: 1, p: 1, keylen: 64 } }), false)
})
