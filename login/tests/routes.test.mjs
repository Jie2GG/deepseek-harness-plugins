/** The sign-in routes: which status a request earns, and where a success is sent. */
import assert from 'node:assert/strict'
import test from 'node:test'

import { isPageNavigation, loginTarget, makeLoginHandler, makeLogoutHandler, nextTarget, registerLoginRoutes, safeNext, upToMount } from '../lib/routes.js'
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
    config: { sessionLifetimeHours: 12, maxSessions: 4, maxFailures: 3, failureWindowSeconds: 60, minLoginIntervalMs: 0, redirectUnauthenticated: true, claimRoot: false, firstRunSetup: false, enabled: true, bootstrap: { username: '', passwordRef: '' } },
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
    admit: () => ({ rejection: 401 }),
    listenerOrigin: () => HOST,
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
  assert.match(
    html.seen.body,
    /This host received: Host=127\.0\.0\.1:3080 · listening=127\.0\.0\.1:3080 \(http\)/u,
    'the document names what the Host saw, so a reader can report a forbidden in one line',
  )
  assert.equal(/cookie=/iu.test(html.seen.body), false, 'and it echoes headers, never a cookie or a secret')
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

test('an empty host with the window switched off refuses instead of inviting', async () => {
  const world = deps({ store: { async count() { return 0 }, async authenticate() { return undefined } } })
  const out = response()
  await makeLoginHandler(world.deps)(request({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form({ username: 'admin', password: 'long enough!' }) }), out)
  assert.equal(out.seen.status, 403)
  assert.match(out.seen.body, /does not accept self-service setup/u)
  assert.match(out.seen.body, /No account is stored/u, 'and the page still says the host is empty')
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

/**
 * Register the routes against a scope narrow enough to hold the two things the
 * middleware needs — the route table and the event handlers — so the challenge itself is
 * testable without a Harness runtime.
 * @param overrides - route deps to replace, most often the configuration.
 * @returns the registered routes, the event handlers, and the entries collected.
 */
function registered(overrides = {}) {
  const handlers = new Map()
  const routes = []
  const world = deps(overrides)
  const ctx = {
    webServer: {
      register: route => {
        routes.push(route)
        return () => undefined
      },
    },
    effect: setup => {
      const disposer = typeof setup === 'function' ? setup() : undefined
      return typeof disposer === 'function' ? disposer : () => undefined
    },
    on: (event, handler) => {
      handlers.set(event, handler)
      return () => undefined
    },
  }
  registerLoginRoutes(ctx, world.deps)
  return { handlers, routes, world }
}

/**
 * Run one request through the registered challenge.
 * @param handlers - the event handlers a scope recorded.
 * @param options - method, path, and headers to present.
 * @returns what the challenge decided: a status, or a delegation to the next owner.
 */
async function challenge(handlers, { method = 'GET', path = '/', headers = { accept: 'text/html' } } = {}) {
  const middleware = handlers.get('webserver/request')
  assert.ok(middleware, 'the challenge is registered')
  const out = response()
  let delegated = false
  await middleware(request({ method, url: path, headers }), out, async () => {
    delegated = true
  })
  return { status: out.seen.status, location: out.seen.headers.location ?? '', body: out.seen.body ?? '', delegated }
}

test('an outside visitor arriving at the root is sent to the login page', async () => {
  const { handlers } = registered({ config: { ...deps().deps.config, claimRoot: true } })
  const answer = await challenge(handlers, { path: '/' })
  assert.deepEqual(answer, { status: 302, location: 'login', body: '', delegated: false })
})

test('the root is left alone when the plugin is not claiming it, which is the switch back', async () => {
  const { handlers } = registered()
  const answer = await challenge(handlers, { path: '/' })
  assert.equal(answer.delegated, true, 'the mounted token-and-pairing document keeps its page')
  assert.equal(answer.status, 0)
})

test('a launch-token exchange and a QR or token page request are never hijacked', async () => {
  const { handlers } = registered({ config: { ...deps().deps.config, claimRoot: true } })
  assert.equal((await challenge(handlers, { path: '/?token=sometoken' })).delegated, true)
  assert.equal((await challenge(handlers, { path: '/?login=qr' })).delegated, true)
  assert.equal((await challenge(handlers, { path: '/?login=token' })).delegated, true, 'the way back from the login page has to stay open')
})

test('a browser that already holds any credential reaches the application, not the form', async () => {
  const { handlers } = registered({
    config: { ...deps().deps.config, claimRoot: true },
    admit: () => ({ peer: { id: 'someone' } }),
  })
  assert.equal((await challenge(handlers, { path: '/' })).delegated, true)
  assert.equal((await challenge(handlers, { path: '/session/0123456789abcdef' })).delegated, true)
})

test('a page path is carried into the form so the reader lands where they were going', async () => {
  const { handlers } = registered({ config: { ...deps().deps.config, claimRoot: true } })
  const answer = await challenge(handlers, { path: '/session/0123456789abcdef?tab=files' })
  assert.equal(answer.status, 302)
  assert.equal(
    answer.location,
    '../../login?next=session%2F0123456789abcdef%3Ftab%3Dfiles',
    'the Location climbs out of the path the reader asked for, or the browser would resolve it to /session/login and never reach the form',
  )
})

test('a landing on a path this host does not serve is not dressed up as a successful login', async () => {
  const answers = new Map([['/session/0123456789abcdef', 404], ['/export/log.jsonl', 200]])
  const logged = []
  const probe = {
    readResource: async (request) => new Response(null, { status: answers.get(new URL(request.url).pathname) ?? 404 }),
    log: message => logged.push(message),
  }
  const world = deps(probe)
  const out = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    url: '/login?next=session%2F0123456789abcdef',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ username: 'admin', password: 'long enough!' }),
  }), out)
  assert.equal(out.seen.status, 303)
  assert.equal(out.seen.headers.location, './', 'a 404 route would read as a failed login, so the session lands on the shell instead')
  assert.equal(logged.length, 1)
  assert.match(logged[0], /is not served by this host/u)

  const kept = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    url: '/login?next=export%2Flog.jsonl',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ username: 'admin', password: 'long enough!' }),
  }), kept)
  assert.equal(kept.seen.headers.location, './export/log.jsonl', 'a path the host does serve is honoured exactly')

  // A reader who is already signed in is held to the same rule, so a stale bookmark cannot
  // send them to a 404 either.
  const signedIn = deps({ ...probe, authenticate: () => ({ peer: { id: 'a-peer' } }), admit: () => ({ peer: { id: 'a-peer' } }) })
  const revisit = response()
  await makeLoginHandler(signedIn.deps)(request({ url: '/login?next=session%2F0123456789abcdef' }), revisit)
  assert.equal(revisit.seen.status, 303)
  assert.equal(revisit.seen.headers.location, './')
})

test('a landing probe that cannot run keeps the path the reader asked for', async () => {
  const logged = []
  const world = deps({
    readResource: async () => {
      throw new Error('EIO')
    },
    log: message => logged.push(message),
  })
  const out = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    url: '/login?next=session%2F0123456789abcdef',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ username: 'admin', password: 'long enough!' }),
  }), out)
  assert.equal(out.seen.headers.location, './session/0123456789abcdef', 'an unknown answer is not a reason to detour')
  assert.equal(logged.length, 1)
  assert.match(logged[0], /could not probe/u)
})

test('without a resource reader the carried path is kept, which is the pre-existing contract', async () => {
  const world = deps()
  const out = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    url: '/login?next=session%2F0123456789abcdef',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ username: 'admin', password: 'long enough!' }),
  }), out)
  assert.equal(out.seen.headers.location, './session/0123456789abcdef')
})

test('the climb ends at the mount root from any depth, which is what stops the redirect loop', () => {
  assert.equal(upToMount('/'), '')
  assert.equal(upToMount('/login'), '../')
  assert.equal(upToMount('/session/0123456789abcdef'), '../../')
  assert.equal(upToMount('/a/b/c/d'), '../../../../')
  assert.equal(loginTarget('/'), 'login')
  assert.equal(loginTarget('/session/0123456789abcdef'), '../../login')
  // The regression this guards: a bounce spelled ./login answered at a deep path sends the
  // browser to <deep>/login, which is itself a page path, so the challenge bounces again —
  // and the reader sees "too many redirects" instead of a sign-in form.
  assert.notEqual(loginTarget('/session/0123456789abcdef'), './login')
})

test('a verifier failure is answered by the Host, not by a form that cannot fix it', async () => {
  const { handlers } = registered({ admit: () => ({ rejection: 503 }) })
  assert.equal((await challenge(handlers, { path: '/session/abc' })).delegated, true)
})

test('an address the host will not answer is told so, instead of being bounced into a 403 it cannot read', async () => {
  const logged = []
  const { handlers } = registered({
    config: { ...deps().deps.config, claimRoot: true },
    admit: () => ({ rejection: 403 }),
    log: message => logged.push(message),
  })
  const answer = await challenge(handlers, { path: '/' })
  assert.equal(answer.status, 403, 'the status stays the fence’s — this is a clearer answer, not a softer one')
  assert.equal(answer.delegated, false)
  assert.match(answer.body ?? '', /not accepted by the host/u)
  assert.match(answer.body ?? '', /--trusted-host/u)
  assert.match(answer.body ?? '', /127\.0\.0\.1:3080/u, 'and it names the address this listener does answer')
  assert.equal(logged.length, 1)
  assert.match(logged[0], /Host=127\.0\.0\.1:3080/u)
})

test('a refused sign-in submit is answered in words, not with the bare word forbidden', async () => {
  const refusedEvents = []
  const logged = []
  const { handlers } = registered({
    admit: () => ({ rejection: 403 }),
    refused: event => refusedEvents.push(event),
    log: message => logged.push(message),
  })
  const answer = await challenge(handlers, {
    method: 'POST',
    path: '/login',
    headers: {
      accept: 'text/html',
      'content-type': 'application/x-www-form-urlencoded',
      origin: 'http://dsh.internal:3080',
      'sec-fetch-site': 'same-origin',
    },
  })
  assert.equal(answer.status, 403)
  assert.equal(answer.delegated, false, 'the reader who just pressed 登录 gets an explanation, not one word')
  assert.match(answer.body ?? '', /not accepted by the host/u)
  assert.match(answer.body ?? '', /POST \/login/u, 'and it says which request was refused')
  assert.match(answer.body ?? '', /Origin:\s*http:\/\/dsh\.internal:3080/u)
  assert.match(answer.body ?? '', /Sec-Fetch-Site:\s*same-origin/u)
  assert.deepEqual(refusedEvents, [{
    at: refusedEvents[0]?.at,
    method: 'POST',
    path: '/login',
    host: HOST,
    origin: 'http://dsh.internal:3080',
    secFetchSite: 'same-origin',
    listener: HOST,
  }], 'the settings page is shown the same facts, with no credential among them')
  assert.match(JSON.stringify(refusedEvents), /"host":"/u)
  assert.equal(JSON.stringify(refusedEvents).includes('password'), false)
  assert.equal(logged.length, 1)
  assert.match(logged[0], /refused POST \/login with 403/u)
})

test('a refused submit that carries no credentials is left to its route when the fence is not the answer', async () => {
  const { handlers } = registered({ admit: () => ({ rejection: 401 }) })
  const answer = await challenge(handlers, {
    method: 'POST',
    path: '/login',
    headers: { accept: 'text/html', 'content-type': 'application/x-www-form-urlencoded' },
  })
  assert.equal(answer.delegated, true, 'a plain "no credential yet" is the form’s own business, not the challenge’s')
})

test('a refused submit from a non-browser caller keeps the one-word answer', async () => {
  const { handlers } = registered({ admit: () => ({ rejection: 403 }) })
  const apiish = await challenge(handlers, {
    method: 'POST',
    path: '/login',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
  })
  assert.equal(apiish.delegated, true, 'an API caller is not the reader this document is for')
})

test('the explanation is for a reader, not for every caller', async () => {
  const { handlers } = registered({ admit: () => ({ rejection: 403 }) })
  assert.equal((await challenge(handlers, { path: '/', headers: { accept: 'application/json' } })).delegated, true, 'an API caller keeps the one-word answer')
  assert.equal((await challenge(handlers, { method: 'POST', path: '/', headers: { accept: 'text/html' } })).delegated, true, 'and so does anything that is not a page fetch')
})

test('with a bind that has no URL spelling, the fence answers alone', async () => {
  const { handlers } = registered({ admit: () => ({ rejection: 403 }), listenerOrigin: () => null })
  assert.equal((await challenge(handlers, { path: '/' })).delegated, true)
})

test('the challenge leaves methods, API calls, and non-HTML callers alone', async () => {
  const { handlers } = registered({ config: { ...deps().deps.config, claimRoot: true } })
  assert.equal((await challenge(handlers, { method: 'POST', path: '/' })).delegated, true)
  assert.equal((await challenge(handlers, { path: '/api/remote.mux' })).delegated, true)
  assert.equal((await challenge(handlers, { path: '/', headers: { accept: 'application/json' } })).delegated, true)
})

test('switching the challenge off registers no middleware at all', () => {
  const { handlers, routes } = registered({ config: { ...deps().deps.config, redirectUnauthenticated: false } })
  assert.equal(handlers.has('webserver/request'), false)
  assert.deepEqual(routes.map(route => route.path), ['/login', '/logout'], 'the routes themselves stay')
})

test('the login page is advertised as a startup entry without competing for the browser', () => {
  const { handlers } = registered()
  const entries = []
  handlers.get('webserver/entry-url')('http://10.100.1.2:3080/', entries)
  assert.deepEqual(entries, [{ label: 'login', url: 'http://10.100.1.2:3080/login', open: false }])
})

test('the first-run window turns an empty host into a setup form that creates the account', async () => {
  const created = []
  const store = {
    async count() {
      return 0
    },
    async authenticate() {
      throw new Error('a sign-in against an empty host should not reach verification')
    },
    async add(username, password) {
      created.push({ username, password })
      return { username: String(username).trim().toLowerCase(), createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }
    },
  }
  const logged = []
  const world = deps({
    config: { ...deps().deps.config, firstRunSetup: true },
    store,
    log: message => logged.push(message),
  })
  const page = response()
  await makeLoginHandler(world.deps)(request(), page)
  assert.equal(page.seen.status, 200)
  assert.match(page.seen.body, /Set the first account/u)
  assert.match(page.seen.body, /name="confirm"/u)
  assert.match(page.seen.body, /holds the first account/u)
  assert.equal(page.seen.body.includes('autocomplete="new-password"'), true, 'a setup form asks for a new password, not a current one')

  const out = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    url: '/login?next=session/12',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ username: 'Ops', password: 'first-secret!', confirm: 'first-secret!', next: 'workspaces' }),
  }), out)
  assert.deepEqual(created, [{ username: 'Ops', password: 'first-secret!' }], 'the values reach the store as typed, which normalizes them')
  assert.equal(out.seen.status, 303)
  assert.equal(out.seen.headers.location, './session/12', 'a query next outranks the form field')
  assert.match(String(out.seen.headers['set-cookie']), /^dsh-login-/u)
  assert.equal(world.calls.created.length, 1, 'and the reader is signed in by the same answer')
  assert.equal(logged.length, 1)
  assert.match(logged[0], /first account “ops”/u)
})

test('a setup form that loses the race to another visitor is refused as a conflict', async () => {
  let accounts = 0
  const world = deps({
    config: { ...deps().deps.config, firstRunSetup: true },
    store: {
      async count() {
        return accounts
      },
      async add() {
        // The other visitor's write landed first, and the list is no longer empty by the
        // time this answer is rendered.
        accounts = 1
        throw new LoginError('exists', 'The account “admin” already exists.', { field: 'username' })
      },
    },
  })
  const out = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ username: 'admin', password: 'first-secret!', confirm: 'first-secret!' }),
  }), out)
  assert.equal(out.seen.status, 409)
  assert.match(out.seen.body, /created by someone else just now/u)
  assert.match(out.seen.body, /name="password"/u, 'the answer is the ordinary sign-in page, because there is now an account to try')
  assert.equal(out.seen.body.includes('name="confirm"'), false, 'and the window is visibly closed')
})

test('the two passwords a setup form asks for must agree before anything is written', async () => {
  let added = 0
  const world = deps({
    config: { ...deps().deps.config, firstRunSetup: true },
    store: {
      async count() {
        return 0
      },
      async add() {
        added += 1
        return { username: 'admin', createdAt: 'now', updatedAt: 'now' }
      },
    },
  })
  const out = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ username: 'admin', password: 'first-secret!', confirm: 'typed-it-again' }),
  }), out)
  assert.equal(out.seen.status, 401)
  assert.match(out.seen.body, /do not match/u)
  assert.match(out.seen.body, /id="confirm"[^>]*aria-invalid="true"/u)
  assert.equal(added, 0, 'and nothing was created')
})

test('the setup window still pays the failure limit, so a scanner cannot hammer an empty host', async () => {
  const world = deps({
    config: { ...deps().deps.config, firstRunSetup: true },
    limiter: { state: () => ({ failures: 3, retryAfterMs: 20_000 }), record: () => ({ failures: 4, retryAfterMs: 20_000 }), clear() {} },
    store: {
      async count() {
        return 0
      },
      async add() {
        throw new Error('must not be reached while the account is held')
      },
    },
  })
  const out = response()
  await makeLoginHandler(world.deps)(request({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ username: 'admin', password: 'a', confirm: 'a' }),
  }), out)
  assert.equal(out.seen.status, 429)
  assert.equal(out.seen.headers['retry-after'], '20')
})
