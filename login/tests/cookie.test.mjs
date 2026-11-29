/** The session cookie: signature, authority binding, lifetime, and its attributes. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

import {
  COOKIE_PREFIX,
  COOKIE_VERSION,
  cookieName,
  expireCookieHeader,
  readCookie,
  requestAuthority,
  sessionCookieHeader,
  signSessionCookie,
  verifySessionCookie,
} from '../lib/cookie.js'
import { encodeBase64Url } from '../lib/base64url.js'

const SECRET = Buffer.alloc(32, 7)
const OTHER_SECRET = Buffer.alloc(32, 9)
const NOW = 1_800_000_000_000
const LIFETIME = 12 * 60 * 60 * 1000

/** A payload that is valid at {@link NOW}. */
function payload(overrides = {}) {
  return { v: COOKIE_VERSION, authority: '127.0.0.1:3080', sid: 'abcdefghij0123456789ab', iat: NOW, exp: NOW + LIFETIME, ...overrides }
}

/** A node:http-shaped header record. */
function headersFor(entries) {
  return Object.fromEntries(entries)
}

test('an authority is spelled per the transport, and HTTPS cannot accept an HTTP audience', () => {
  assert.equal(requestAuthority(headersFor([['host', '127.0.0.1:3080']]), false), '127.0.0.1:3080')
  assert.equal(requestAuthority(headersFor([['host', 'app.example']]), true), 'https://app.example')
  assert.equal(requestAuthority(headersFor([['host', 'app.example:443']]), true), 'https://app.example', 'the scheme default port normalizes away')
  assert.equal(requestAuthority(headersFor([['host', 'app.example:8443']]), true), 'https://app.example:8443')
  assert.equal(requestAuthority(headersFor([]), false), undefined, 'no Host, no audience')
  assert.equal(requestAuthority(headersFor([['host', 'not a host !!']]), false), undefined)
})

test('a cookie name is a function of the authority only, so sign-out can name it without the key', () => {
  const name = cookieName('127.0.0.1:3080')
  assert.equal(name, cookieName('127.0.0.1:3080'))
  assert.notEqual(name, cookieName('127.0.0.1:3081'))
  assert.ok(name.startsWith(COOKIE_PREFIX), 'the prefix is this plugin’s own, not the token provider’s')
  assert.equal(name.slice(COOKIE_PREFIX.length), encodeBase64Url(createHash('sha256').update('127.0.0.1:3080').digest()))
})

test('a signed cookie verifies, and any edit to it stops verifying', () => {
  const value = signSessionCookie(payload(), SECRET)
  assert.equal(value.startsWith(`v${String(COOKIE_VERSION)}.`), true)
  const verified = verifySessionCookie(value, SECRET, '127.0.0.1:3080', NOW + 1000)
  assert.deepEqual(verified, payload())

  const [version, body, signature] = value.split('.')
  assert.equal(verifySessionCookie(`v9.${body}.${signature}`, SECRET, '127.0.0.1:3080', NOW), undefined, 'a version this plugin did not write')
  assert.equal(verifySessionCookie(`${version}.${body}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`, SECRET, '127.0.0.1:3080', NOW), undefined, 'a foreign signature')
  assert.equal(verifySessionCookie(`${version}.${body}x.${signature}`, SECRET, '127.0.0.1:3080', NOW), undefined, 'a truncated signature')
  assert.equal(verifySessionCookie(`${version}.${body.slice(0, -2)}aa.${signature}`, SECRET, '127.0.0.1:3080', NOW), undefined, 'an edited body')
  assert.equal(verifySessionCookie(`${version}.${body}`, SECRET, '127.0.0.1:3080', NOW), undefined, 'a missing signature')
  assert.equal(verifySessionCookie('nonsense', SECRET, '127.0.0.1:3080', NOW), undefined)
})

test('a key rotation invalidates every cookie the previous key minted', () => {
  const value = signSessionCookie(payload(), SECRET)
  assert.equal(verifySessionCookie(value, OTHER_SECRET, '127.0.0.1:3080', NOW), undefined)
})

test('a cookie signed for one authority is refused on another, including a sibling port', () => {
  const value = signSessionCookie(payload(), SECRET)
  assert.equal(verifySessionCookie(value, SECRET, '127.0.0.1:3081', NOW)?.authority, undefined)
  assert.equal(verifySessionCookie(signSessionCookie(payload({ authority: 'https://app.example' }), SECRET), SECRET, 'https://app.example', NOW) !== undefined, true)
})

test('the lifetime is absolute: it is expired at its end, never renewed, and never accepted from the future', () => {
  const value = signSessionCookie(payload(), SECRET)
  assert.notEqual(verifySessionCookie(value, SECRET, '127.0.0.1:3080', NOW + LIFETIME - 1), undefined)
  assert.equal(verifySessionCookie(value, SECRET, '127.0.0.1:3080', NOW + LIFETIME), undefined)
  assert.equal(verifySessionCookie(value, SECRET, '127.0.0.1:3080', NOW + LIFETIME + 1000), undefined)
  assert.equal(verifySessionCookie(signSessionCookie(payload({ iat: NOW + 5000 }), SECRET), SECRET, '127.0.0.1:3080', NOW), undefined, 'issued in the future')
  assert.equal(verifySessionCookie(signSessionCookie(payload({ exp: NOW - 1 }), SECRET), SECRET, '127.0.0.1:3080', NOW), undefined, 'expiring before it was issued')
})

test('a payload the writer did not produce is refused rather than trusted', () => {
  const forge = (object) => {
    const body = encodeBase64Url(Buffer.from(JSON.stringify(object), 'utf8'))
    return `v${String(COOKIE_VERSION)}.${body}.x`
  }
  assert.equal(verifySessionCookie(forge({ v: 1, authority: '127.0.0.1:3080', sid: '', iat: NOW, exp: NOW + 1 }), SECRET, '127.0.0.1:3080', NOW), undefined, 'an empty session id')
  const onlyBody = signSessionCookie(payload(), SECRET).split('.').slice(0, 2).join('.')
  assert.equal(verifySessionCookie(onlyBody, SECRET, '127.0.0.1:3080', NOW), undefined, 'a body alone')
})

test('only the exact cookie name is read, and the first pair of that name wins', () => {
  const name = cookieName('127.0.0.1:3080')
  const other = cookieName('127.0.0.1:3081')
  const headers = headersFor([['cookie', ` ${name}=first; ${other}=other; ${name}=second`]])
  assert.equal(readCookie(headers, name), 'first')
  assert.equal(readCookie(headers, other), 'other')
  assert.equal(readCookie(headers, 'dsh-login-missing'), undefined)
  assert.equal(readCookie(headersFor([]), name), undefined)
})

test('the minted cookie is HttpOnly, Strict, path-wide, and Secure only over TLS', () => {
  const minted = sessionCookieHeader('dsh-login-x', 'v1.a.b', NOW + LIFETIME, LIFETIME / 1000, false)
  assert.match(minted, /^dsh-login-x=v1\.a\.b; Max-Age=43200; Path=\/; Expires=/u)
  assert.match(minted, /HttpOnly; SameSite=Strict$/u)
  assert.equal(minted.includes('Secure'), false, 'a plain HTTP listener must not mark it Secure')
  assert.match(sessionCookieHeader('dsh-login-x', 'v1.a.b', NOW + LIFETIME, 43200, true), /Secure$/u)
  assert.equal(expireCookieHeader('dsh-login-x', true), 'dsh-login-x=; Max-Age=0; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Strict; Secure')
})
