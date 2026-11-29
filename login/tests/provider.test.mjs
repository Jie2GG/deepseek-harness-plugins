/** What the verifier answers, and what it deliberately leaves to the other providers. */
import assert from 'node:assert/strict'
import test from 'node:test'

import { createSessionProvider } from '../lib/provider.js'
import { COOKIE_PREFIX, cookieName, signSessionCookie } from '../lib/cookie.js'
import { SessionTable } from '../lib/sessions.js'

const SECRET = Buffer.alloc(32, 11)
const OTHER = Buffer.alloc(32, 12)
const LIFETIME = 1000

/** A world with a real table and one signed-in browser. */
async function world(options = {}) {
  const created = []
  let next = 0
  const sessions = new SessionTable({
    lifetimeMs: options.lifetime ?? LIFETIME,
    maxSessions: options.maxSessions ?? 4,
    createPeer: () => {
      const controller = new AbortController()
      const peer = { id: `peer-${String(next)}`, signal: controller.signal, async dispose() { controller.abort() } }
      next += 1
      created.push(peer)
      return peer
    },
  })
  const { session } = await sessions.create('admin', options.issuedAt ?? Date.now())
  let prunes = 0
  const provider = createSessionProvider({
    secret: options.secret ?? SECRET,
    sessions,
    secure: () => options.secure === true,
    prune: () => {
      prunes += 1
    },
  })
  return { sessions, session, created, provider, pruned: () => prunes }
}

/** A node:http-shaped request carrying one cookie string. */
function carrying(authority, cookie) {
  const host = authority.startsWith('https://') ? authority.slice('https://'.length) : authority
  return { headers: { host, ...(cookie === undefined ? {} : { cookie }) } }
}

/** A signed cookie for one session. */
function minted(authority, sid, secret = SECRET, iat = Date.now(), exp = iat + LIFETIME) {
  return signSessionCookie({ v: 1, authority, sid, iat, exp }, secret)
}

test('a live session cookie of this authority authenticates as its own Peer', async () => {
  const now = Date.now()
  const world1 = await world({ issuedAt: now, secret: SECRET })
  const authority = '127.0.0.1:3080'
  const value = minted(authority, world1.session.sid, SECRET, now, now + LIFETIME)
  const admitted = world1.provider.authenticate(carrying(authority, `${cookieName(authority)}=${value}`))
  assert.equal(admitted, world1.session.peer)
  assert.equal(world1.pruned(), 0, 'a good cookie asks for nothing else')
})

test('a stale, foreign, or damaged cookie is simply not ours, and the chain moves on', async () => {
  const now = Date.now()
  const world1 = await world({ issuedAt: now })
  const authority = '127.0.0.1:3080'
  const name = cookieName(authority)
  const good = minted(authority, world1.session.sid, SECRET, now, now + LIFETIME)

  assert.equal(world1.provider.authenticate(carrying('127.0.0.1:3081', `${name}=x`)), undefined, 'another port')
  assert.equal(world1.provider.authenticate(carrying(authority, `${cookieName('127.0.0.1:3081')}=${minted('127.0.0.1:3081', world1.session.sid, SECRET, now, now + LIFETIME)}`)), undefined, 'a cookie minted for another authority')
  assert.equal(world1.provider.authenticate(carrying(authority, `dsh-auth-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=${good}`)), undefined, "the token provider's cookie is not ours to read")
  assert.equal(world1.provider.authenticate(carrying(authority, `theme=dark; ${name}=${minted(authority, 'sid-nobody-has', SECRET, now, now + LIFETIME)}`)), undefined, 'a well-signed cookie for an unknown session')
  assert.equal(world1.provider.authenticate(carrying(authority, `${name}=${minted(authority, world1.session.sid, OTHER, now, now + LIFETIME)}`)), undefined, 'a cookie from another Harness home’s key')
  assert.equal(world1.provider.authenticate(carrying(authority, `${name}=v1.nonsense.notasignature`)), undefined)
  assert.equal(world1.provider.authenticate(carrying(authority, undefined)), undefined, 'a first visit')
  assert.equal(world1.provider.authenticate({ headers: { cookie: `${name}=${good}` } }), undefined, 'no Host header, so no audience to bind to')
})

test('signing out ends the session for the next request, even though the cookie still verifies', async () => {
  const now = Date.now()
  const world1 = await world({ issuedAt: now })
  const authority = '127.0.0.1:3080'
  const value = minted(authority, world1.session.sid, SECRET, now, now + LIFETIME)
  const headers = carrying(authority, `${cookieName(authority)}=${value}`)
  assert.equal(world1.provider.authenticate(headers), world1.session.peer)
  await world1.sessions.revoke(world1.session.sid)
  assert.equal(world1.provider.authenticate(headers), undefined, 'a revoked session is not resurrected by a valid signature')
})

test('a cookie that has run out retires its session and prunes the table', async () => {
  const world1 = await world()
  const authority = '127.0.0.1:3080'
  const spent = minted(authority, world1.session.sid, SECRET, 1000, 2000)
  assert.equal(world1.provider.authenticate(carrying(authority, `${cookieName(authority)}=${spent}`)), undefined, 'expiry is answered before the table is consulted')
  assert.equal(world1.pruned(), 1, 'and a spent cookie is the moment a quiet table gets cleaned')
  const unknown = minted(authority, 'sid-nobody-has', SECRET, 1000, 4_000_000_000)
  assert.equal(world1.provider.authenticate(carrying(authority, `${cookieName(authority)}=${unknown}`)), undefined)
  assert.equal(world1.pruned(), 2, 'a session that is no longer live prunes too')
  assert.equal(world1.sessions.size, 1, 'the sweep is the plugin’s call, not a timer this provider renews')
})

test('a listener only accepts the cookie its own transport minted, in either direction', async () => {
  const now = Date.now()
  const tlsName = cookieName('https://127.0.0.1:3080')
  const httpName = cookieName('127.0.0.1:3080')

  const tls = await world({ issuedAt: now, secure: true })
  assert.equal(tls.provider.authenticate(carrying('https://127.0.0.1:3080', `${tlsName}=${minted('https://127.0.0.1:3080', tls.session.sid, SECRET, now, now + LIFETIME)}`)), tls.session.peer)
  assert.equal(tls.provider.authenticate(carrying('https://127.0.0.1:3080', `${httpName}=${minted('127.0.0.1:3080', tls.session.sid, SECRET, now, now + LIFETIME)}`)), undefined, 'the HTTP spelling is a different audience under a different name')

  const plain = await world({ issuedAt: now, secure: false })
  assert.equal(plain.provider.authenticate(carrying('127.0.0.1:3080', `${httpName}=${minted('127.0.0.1:3080', plain.session.sid, SECRET, now, now + LIFETIME)}`)), plain.session.peer)
  assert.equal(plain.provider.authenticate(carrying('127.0.0.1:3080', `${tlsName}=${minted('https://127.0.0.1:3080', plain.session.sid, SECRET, now, now + LIFETIME)}`)), undefined, 'and a TLS cookie is no use to a plain listener either')
})

test('the cookie name this plugin owns is distinguishable from the token provider’s by prefix alone', () => {
  const name = cookieName('127.0.0.1:3080')
  assert.equal(name.startsWith(COOKIE_PREFIX), true)
  assert.equal(name.startsWith('dsh-auth-'), false, 'so the token provider’s cleanup pass cannot reach it')
})
