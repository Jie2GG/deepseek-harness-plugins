/** The sign-in routes: which status a request earns, and where a success is sent. */
import assert from 'node:assert/strict'
import test from 'node:test'

import { isPageNavigation, makeLoginHandler, makeLogoutHandler, nextTarget, safeNext } from '../lib/routes.js'
import { LoginError } from '../lib/types.js'

const SECRET = Buffer.alloc(32, 3)
const HOST = '127.0.0.1:3080'

/** A node:http request the routes can read, including an async body. */
function request({ method = 'GET', url = '/login', headers = {}, body = '' } = {}) {
  const chunks = body === '' ? [] : [Buffer.from(body, 'utf8')]
  return {
    method,
    url,
    socket: { destroyed: false },
    headers: { host: HOST, ...headers },
    [Symbol.asyncIterator]: async function* iterate() {
      for (const chunk of chunks) yield chunk
    },
  }
}

/** A ServerResponse that records what a handler decided. */
function response() {
  const seen = { status: 0, headers: {}, body: undefined, ended: false }
  return {
    seen,
    writeHead(status, headers) {
      seen.status = status
      seen.headers = Object.fromEntries(Object.entries(headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]))
      return this
    },
    end(body) {
      seen.body = body
      seen.ended = true
      return this
    },
  }
}

/** A form body the way a browser sends one. */
function form(fields) {
  return new URLSearchParams(fields).toString()
}

/** The deps the routes need, with every collaborator replaced by a spy. */
function deps(overrides = {}) {
  const calls = { created: [], revoked: [], pruned: 0 }
  const peers = new Map()
  const base = {
    config: { sessionLifetimeHours: 12, maxSessions: 4, maxFailures: 3, failureWindowSeconds: 60, minLoginIntervalMs: 0, redirectUnauthenticated: true, claimRoot: false, enabled: true, bootstrap: { username: '', passwordRef: '' } },
    store: {
      async count() {
        return 1
      },
      async authenticate(username, password) {
        // The real store normalizes and bounds both fields before it looks anything up.
        if (String(username).trim() === '') throw new LoginError('bad-input', 'A username is required.', { field: 'username' })
        if (String(password) === '') throw new LoginError('bad-input', 'A password is required.', { field: 'password' })
        return username.trim().toLowerCase() === 'admin' && password === 'long enough!'
          ? { username: 'admin' }
          : undefined
      },
    },
    sessions: {
      size: 0,
      async create(username, now) {
        const index = calls.created.length + 1
        const peer = { id: `peer-${String(index)}`, signal: new AbortController().signal }
        peers.set(`sid-${String(index)}`, peer)
        const session = { sid: `sid-${String(index)}`, username, expiresAt: now + 12 * 60 * 60 * 1000, peer }
        calls.created.push(session)
        return { session, evicted: [] }
      },
      sidOfPeer: peerId => [...peers.entries()].find(([, peer]) => peer.id === peerId)?.[0],
      async revoke(sid) {
        calls.revoked.push(sid)
        return true
      },
      views: () => [],
    },
    limiter: {
      state: () => ({ failures: 0, retryAfterMs: 0 }),
      record: () => ({ failures: 1, retryAfterMs: 0 }),
      clear() {},
    },
    pacer: { async wait() {} },
    secret: SECRET,
    secure: () => false,
    authenticate: () => ({ rejection: 401 }),
    otherMethodsAtRoot: () => true,
    calls,
  }
  const merged = { ...base, ...overrides }
  return { deps: merged, calls, response: undefined }
}

test('safeNext keeps the reader inside this mount, and refuses everything that could leave it', () => {
  assert.equal(safeNext(undefined), '')
  assert.equal(safeNext(''), '')
  assert.equal(safeNext('/'), '')
  assert.equal(safeNext('session/12'), 'session/12')
  assert.equal(safeNext('session/12?tab=files'), 'session/12?tab=files')
  assert.equal(safeNext('workspaces/one/two'), 'workspaces/one/two')
  for (const hostile of [
    '//evil.example',
    '///evil.example',
    'https://evil.example/path',
    'http://localhost:1/',
    '/session/12',
    'session//12',
    '../outside',
    'session/../outside',
    './session',
    '\\\\evil.example',
    'session/12#top?x',
    'a?b?c',
    'a?x=<script>',
    'x'.repeat(600),
    7,
    null,
  ]) {
    assert.equal(safeNext(hostile), '', String(hostile))
  }
  assert.equal(nextTarget(''), './')
  assert.equal(nextTarget('session/12'), './session/12')
})

test('the challenge only stands in front of a page, never in front of a route that answers anonymously', () => {
  assert.equal(isPageNavigation('/'), true, 'the root is a page; whether to claim it is configuration')
  assert.equal(isPageNavigation('/session/0123456789abcdef'), true)
  assert.equal(isPageNavigation('/workspaces'), true)
  assert.equal(isPageNavigation('/settings'), true)
  for (const ownedByOthers of ['/login', '/logout', '/connect', '/pairing/', '/api/remote.mux', '/api/login/rpc']) {
    assert.equal(isPageNavigation(ownedByOthers), false, ownedByOthers)
  }
  for (const asset of ['/plugins/@jie2gg/dsh-plugin-login/client.js', '/assets/app-abc123.js', '/index.html', '/favicon.ico', '/session/log.ndjson']) {
    assert.equal(isPageNavigation(asset), false, 'a dotted last segment is a file')
  }
})

test('an unauthenticated GET renders the form, and a signed-in one is sent on its way', async () => {
  const world = deps()
  const html = response()
  await makeLoginHandler(world.deps)(request(), html)
  assert.equal(html.seen.status, 200)
  assert.match(html.seen.body, /name="password"/u)
  assert.equal(html.seen.headers['cache-control'], 'no-store')
  assert.equal(html.seen.headers['content-security-policy'].includes("form-action 'self'"), true)

  const signedIn = response()
  await makeLoginHandler(world.deps)(request({ url: '/login?next=session/12' }), signedIn) // still 401 from the provider above
  assert.equal(signedIn.seen.status, 200)

  const withPeer = deps({ authenticate: () => ({ peer: { id: 'someone-elses' } }) })
  const redirect = response()
  await makeLoginHandler(withPeer.deps)(request({ url: '/login?next=session/12' }), redirect)
  assert.equal(redirect.seen.status, 303)
  assert.equal(redirect.seen.headers.location, './session/12')
})

test('a HEAD answers the headers with no body, and a PUT is refused with the methods named', async () => {
  const world = deps()
  const head = response()
  await makeLoginHandler(world.deps)(request({ method: 'HEAD' }), head)
  assert.equal(head.seen.status, 200)
  assert.equal(head.seen.body, undefined)

  const put = response()
  await makeLoginHandler(world.deps)(request({ method: 'PUT' }), put)
  assert.equal(put.seen.status, 405)
  assert.equal(put.seen.headers.allow, 'GET, HEAD, POST')
})

test('the right password mints a session and a cookie, then leaves on a 303 with a clean URL', async () => {
  const world = deps()
  const out = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    url: '/login',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ username: ' Admin ', password: 'long enough!', next: 'session/12' }),
  }), out)
  assert.equal(out.seen.status, 303)
  assert.equal(out.seen.headers.location, './session/12')
  assert.equal(world.calls.created.length, 1)
  const session = world.calls.created[0]
  assert.equal(session.username, 'admin')
  const cookie = String(out.seen.headers['set-cookie'])
  assert.match(cookie, /^dsh-login-/u)
  assert.match(cookie, /HttpOnly; SameSite=Strict/u)
  assert.match(cookie, /Max-Age=43200/u)
  assert.equal(cookie.includes('Secure'), false, 'a plain HTTP listener cannot promise Secure')
  assert.match(cookie, /^dsh-login-[A-Za-z0-9_-]{43}=v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43};/u, 'the value is version, body, and signature')
  assert.equal(String(out.seen.headers.location).includes('sid-1'), false, 'the credential never appears in a URL')
  assert.equal(out.seen.headers['content-type'] ?? '', '', 'a redirect carries no document')
})

test('over TLS the same cookie is marked Secure', async () => {
  const world = deps({ secure: () => true })
  const out = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', host: 'app.example' },
    body: form({ username: 'admin', password: 'long enough!' }),
  }), out)
  assert.match(String(out.seen.headers['set-cookie']), /Secure$/u)
  assert.equal(out.seen.headers.location, './')
})

test('a wrong password answers 401, mints nothing, and never says which half was wrong', async () => {
  const world = deps()
  const out = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ username: 'admin', password: 'wrong password' }),
  }), out)
  assert.equal(out.seen.status, 401)
  assert.equal(out.seen.headers['set-cookie'], undefined)
  assert.equal(world.calls.created.length, 0)
  assert.match(out.seen.body, /do not match/u)
  assert.equal(out.seen.body.includes('wrong password'), false, 'the submitted secret is not echoed back')
  assert.equal(out.seen.body.includes('session/12'), false)
})

test('an empty or oversized form is a 400, and the wrong content type is a 400 with a plain answer', async () => {
  const world = deps()
  const empty = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ username: '', password: '' }),
  }), empty)
  assert.equal(empty.seen.status, 401, 'a missing value is checked the same way as a wrong one')
  assert.match(empty.seen.body, /Enter both/u)

  const oversized = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ username: 'admin', password: `${'long enough!'}${'x'.repeat(70 * 1024)}` }),
  }), oversized)
  assert.equal(oversized.seen.status, 400)

  const json = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'long enough!' }),
  }), json)
  assert.equal(json.seen.status, 400)
  assert.equal(json.seen.headers['content-type'], 'text/plain; charset=utf-8')
  assert.equal(json.seen.body.includes('{'), false)
})

test('a held account answers 429 with the wait named, before any password is checked', async () => {
  const world = deps({ limiter: { state: () => ({ failures: 3, retryAfterMs: 45_000 }), record: () => ({ failures: 4, retryAfterMs: 45_000 }), clear() {} } })
  const out = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ username: 'admin', password: 'long enough!' }),
  }), out)
  assert.equal(out.seen.status, 429)
  assert.equal(out.seen.headers['retry-after'], '45')
  assert.match(out.seen.body, /45 seconds/u)
  assert.equal(world.calls.created.length, 0, 'the correct password is not enough to walk past the limit')
})

test('a failure that lands the account in the window switches the answer to 429', async () => {
  const world = deps({ limiter: { state: () => ({ failures: 2, retryAfterMs: 0 }), record: () => ({ failures: 3, retryAfterMs: 30_000 }), clear() {} } })
  const out = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ username: 'admin', password: 'wrong password' }),
  }), out)
  assert.equal(out.seen.status, 429)
  assert.equal(out.seen.headers['retry-after'], '30')
})

test('a request with no usable Host header cannot be given a cookie', async () => {
  const world = deps()
  const out = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', host: undefined },
    body: form({ username: 'admin', password: 'long enough!' }),
  }), out)
  assert.equal(out.seen.status, 400)
  assert.match(out.seen.body, /Host header/u)
})

test('an unreadable store answers 500 with copy that does not blame the reader', async () => {
  const world = deps({
    store: {
      async count() {
        return 1
      },
      async authenticate() {
        throw new Error('EACCES')
      },
    },
  })
  const out = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ username: 'admin', password: 'long enough!' }),
  }), out)
  assert.equal(out.seen.status, 500)
  assert.match(out.seen.body, /could not check the password just now/iu)
  assert.equal(out.seen.body.includes('EACCES'), false)
})

test('a host with no stored account says so instead of pretending the form could work', async () => {
  const world = deps({ store: { async count() { return 0 }, async authenticate() { return undefined } } })
  const out = response()
  await makeLoginHandler(world.deps)(request({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form({ username: 'admin', password: 'long enough!' }) }), out)
  assert.equal(out.seen.status, 401)
  assert.match(out.seen.body, /No account is stored/u)
})

test('sign-out retires this browser’s session and clears the credentials it presented', async () => {
  const world = deps()
  const out = response()
  const created = await world.deps.sessions.create('admin', Date.now())
  const cookies = [
    'dsh-login-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=signed',
    'dsh-auth-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=token',
    'theme=dark',
  ].join('; ')
  await makeLogoutHandler(world.deps)(
    request({ method: 'GET', url: '/logout', headers: { cookie: cookies } }),
    out,
    created.session.peer,
  )
  assert.equal(out.seen.status, 303)
  assert.equal(out.seen.headers.location, './login?out=1')
  assert.deepEqual(world.calls.revoked, [created.session.sid])
  const written = Array.isArray(out.seen.headers['set-cookie']) ? out.seen.headers['set-cookie'] : [out.seen.headers['set-cookie']]
  assert.equal(written.length, 2, 'only the credentials this browser actually carries')
  assert.ok(written.every(cookie => String(cookie).includes('=; Max-Age=0')), 'each one is cleared, not replaced')
  assert.ok(written.some(cookie => String(cookie).startsWith('dsh-auth-BBBB')))
  assert.ok(written.some(cookie => String(cookie).startsWith('dsh-login-AAAA')))
  assert.equal(written.some(cookie => String(cookie).startsWith('theme')), false, 'an unrelated cookie is none of our business')
})

test('sign-out from a session this plugin did not mint still clears the browser’s copies', async () => {
  const world = deps()
  const out = response()
  await makeLogoutHandler(world.deps)(request({ url: '/logout', headers: { cookie: 'dsh-auth-CCCC=signed' } }), out, { id: 'a-token-peer' })
  assert.equal(out.seen.status, 303)
  assert.deepEqual(world.calls.revoked, [])
  assert.match(String(out.seen.headers['set-cookie']), /^dsh-auth-CCCC=; Max-Age=0/u)
})

test('a logout with no cookies still answers a redirect rather than an error', async () => {
  const world = deps()
  const out = response()
  await makeLogoutHandler(world.deps)(request({ url: '/logout' }), out, undefined)
  assert.equal(out.seen.status, 303)
  assert.equal(out.seen.headers['set-cookie'], undefined)
})
