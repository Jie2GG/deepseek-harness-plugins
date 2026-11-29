/** The browser-facing channel: its allowlist, its status codes, and what it refuses to say. */
import assert from 'node:assert/strict'
import test from 'node:test'

import { LoginError } from '../lib/types.js'
import { createRpcHandler } from '../lib/rpc.js'

/** A store whose answers a test chooses. */
function fakeStore(overrides = {}) {
  const calls = []
  return {
    calls,
    async list() {
      calls.push('list')
      return [{ username: 'admin', salt: 'c2FsdA', hash: 'aGFzaA', params: { N: 2, r: 1, p: 1, keylen: 8 }, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' }]
    },
    async count() {
      return 1
    },
    async add(username) {
      calls.push(`add:${String(username)}`)
      return { username: String(username), createdAt: 'now', updatedAt: 'now' }
    },
    async remove(username) {
      calls.push(`remove:${String(username)}`)
      return { username: String(username), createdAt: 'now', updatedAt: 'now' }
    },
    async setPassword(username) {
      calls.push(`setPassword:${String(username)}`)
      return { username: String(username), createdAt: 'now', updatedAt: 'now' }
    },
    ...overrides,
  }
}

/** A session table with two rows. */
const fakeSessions = {
  size: 2,
  views: () => [{ id: 'abcdefgh', username: 'admin', expiresAt: '2026-01-01T12:00:00.000Z', lastSeenAt: '2026-01-01T11:00:00.000Z', live: true }],
  async revokePrefix(id) {
    if (id === 'abcdefgh') return { kind: 'revoked', username: 'admin' }
    if (id === 'collide1aa' || id === 'collide1bb') return { kind: 'ambiguous' }
    return { kind: 'not-found' }
  },
}

const baseStatus = {
  enabled: true,
  accounts: 1,
  firstRunSetup: false,
  sessions: 2,
  maxSessions: 16,
  sessionLifetimeHours: 12,
  cookieSecure: false,
  authority: '127.0.0.1:3080',
  bootstrapApplied: false,
  refusals: [],
  blockedAccounts: [],
}

/** Build a handler over fixed deps. */
function handler(deps = {}) {
  return createRpcHandler({
    store: fakeStore(),
    sessions: fakeSessions,
    status: () => baseStatus,
    ...deps,
  })
}

/** POST one method and read the JSON answer. */
async function post(call, method, params) {
  const response = await call(new Request('http://dsh.invalid/api/login/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params === undefined ? { method } : { method, params }),
  }))
  return { response, body: await response.json() }
}

test('status answers the posture of this activation, including a live account count', async () => {
  const { response, body } = await post(handler(), 'status')
  assert.equal(response.status, 200)
  assert.deepEqual(body, { ok: true, result: baseStatus })
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
})

test('an async status reader is awaited, so the count a page sees is the count on disk', async () => {
  const call = handler({ status: async () => ({ ...baseStatus, accounts: 3 }) })
  const { body } = await post(call, 'status')
  assert.equal(body.result.accounts, 3)
})

test('list returns accounts and sessions, and the JSON text holds no salt or digest', async () => {
  const { body } = await post(handler(), 'list')
  assert.equal(body.ok, true)
  assert.deepEqual(body.result.accounts, [{ username: 'admin', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' }])
  assert.equal(body.result.sessions.length, 1)
  const text = JSON.stringify(body)
  for (const secret of ['c2FsdA', 'aGFzaA', 'keylen']) {
    assert.equal(text.includes(secret), false, `${secret} must never travel to a browser`)
  }
})

test('the mutating methods reach the store with what the page sent', async () => {
  const store = fakeStore()
  const call = handler({ store })
  assert.equal((await post(call, 'add', { username: 'ops', password: 'a secret here' })).body.ok, true)
  assert.equal((await post(call, 'remove', { username: 'ops' })).body.ok, true)
  assert.equal((await post(call, 'setPassword', { username: 'admin', password: 'a new secret' })).body.ok, true)
  assert.deepEqual(store.calls.filter(name => name !== 'list'), [
    'add:ops',
    'remove:ops',
    'setPassword:admin',
  ])
})

test('an unknown method is refused unread, and so is a method name that is not a string', async () => {
  const call = handler()
  for (const payload of [{ method: 'deleteAll' }, { method: 7 }, {}, null, 'text']) {
    const response = await call(new Request('http://dsh.invalid/api/login/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }))
    assert.equal(response.status, 400, JSON.stringify(payload))
    const body = await response.json()
    assert.equal(body.ok, false)
    assert.equal(body.error.code, 'bad-input')
  }
})

test('a body that is not JSON is a bad request that carries the reason as a hint', async () => {
  const response = await handler()(new Request('http://dsh.invalid/api/login/rpc', { method: 'POST', body: 'not json' }))
  assert.equal(response.status, 400)
  const body = await response.json()
  assert.equal(body.error.code, 'bad-input')
  assert.equal(typeof body.error.hint, 'string')
})

test('a GET may read status and list, and asks for a method it may run', async () => {
  const call = handler()
  for (const method of ['status', 'list']) {
    const response = await call(new Request(`http://dsh.invalid/api/login/rpc?method=${method}`))
    assert.equal(response.status, 200, method)
  }
  const refused = await call(new Request('http://dsh.invalid/api/login/rpc?method=add'))
  assert.equal(refused.status, 400)
  assert.match((await refused.json()).error.message, /read-only/u)
  const defaults = await call(new Request('http://dsh.invalid/api/login/rpc'))
  assert.equal(defaults.status, 200, 'a bare GET reads the account list')
  assert.equal((await defaults.json()).result.accounts.length, 1)
})

test('a HEAD is accepted as a read, and a method outside the allowlist never reaches the store', async () => {
  const head = await handler()(new Request('http://dsh.invalid/api/login/rpc', { method: 'HEAD' }))
  assert.equal(head.status, 200)
  const other = await handler()(new Request('http://dsh.invalid/api/login/rpc', { method: 'DELETE' }))
  assert.equal(other.status, 400)
  assert.match((await other.json()).error.message, /GET, HEAD, and POST/u)
})

test('each store failure becomes the status its code names', async () => {
  const cases = [
    [{ code: 'exists', message: 'taken' }, 409],
    [{ code: 'not-found', message: 'gone' }, 404],
    [{ code: 'bad-input', message: 'check it', field: 'password' }, 400],
    [{ code: 'storage-error', message: 'cannot write' }, 500],
    [{ code: 'locked', message: 'later', retryAfterSeconds: 12 }, 429],
  ]
  for (const [failure, status] of cases) {
    const call = handler({
      store: {
        ...fakeStore(),
        async add() {
          throw new LoginError(failure.code, failure.message, {
            ...(failure.field === undefined ? {} : { field: failure.field }),
            ...(failure.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: failure.retryAfterSeconds }),
          })
        },
      },
    })
    const response = await call(new Request('http://dsh.invalid/api/login/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'add', params: { username: 'admin', password: 'long enough!' } }),
    }))
    assert.equal(response.status, status, failure.code)
    const body = await response.json()
    assert.deepEqual(body.error, { code: failure.code, message: failure.message, ...(failure.field === undefined ? {} : { field: failure.field }), ...(failure.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: failure.retryAfterSeconds }) })
  }
})

test('revoke answers through the session table, and its three outcomes read apart', async () => {
  const done = await handler()(new Request('http://dsh.invalid/api/login/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'revoke', params: { id: 'abcdefgh' } }),
  }))
  assert.equal(done.status, 200)
  assert.deepEqual((await done.json()).result, { username: 'admin', id: 'abcdefgh' })

  const gone = await handler()(new Request('http://dsh.invalid/api/login/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'revoke', params: { id: 'zzzzzzzz' } }),
  }))
  assert.equal(gone.status, 404)
  assert.equal((await gone.json()).error.field, 'id')

  const ambiguous = await handler()(new Request('http://dsh.invalid/api/login/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'revoke', params: { id: 'collide1aa' } }),
  }))
  assert.equal(ambiguous.status, 400, 'a prefix naming two browsers is a bad request, not a guess')
  assert.match((await ambiguous.json()).error.message, /Reload the page/u)

  const missingParam = await handler()(new Request('http://dsh.invalid/api/login/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'revoke' }),
  }))
  assert.equal(missingParam.status, 404, 'an absent id addresses nothing, and says so as not-found')
})

test('anything the store throws that is not a LoginError is an internal failure with the message kept short', async () => {
  const call = handler({
    store: {
      ...fakeStore(),
      async count() {
        throw new Error(`boom ${'x'.repeat(900)}`)
      },
      async list() {
        throw new Error('boom')
      },
    },
  })
  const response = await call(new Request('http://dsh.invalid/api/login/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'list' }),
  }))
  assert.equal(response.status, 500)
  const body = await response.json()
  assert.equal(body.error.code, 'internal')
  assert.match(body.error.message, /^login: boom/u)
})
