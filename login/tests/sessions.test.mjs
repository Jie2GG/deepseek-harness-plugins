/** The live session table: ownership, expiry, eviction, and what retirement does to a Peer. */
import assert from 'node:assert/strict'
import test from 'node:test'

import { SessionTable } from '../lib/sessions.js'

const LIFETIME = 1000

/**
 * A Peer factory that records what it handed out and what was retired.
 * @returns the factory plus its two logs.
 */
function harness() {
  const created = []
  const disposed = []
  let next = 0
  const createPeer = () => {
    const controller = new AbortController()
    const id = `peer-${String(next)}`
    next += 1
    const peer = {
      id,
      signal: controller.signal,
      async dispose() {
        if (controller.signal.aborted) return
        disposed.push(id)
        controller.abort()
      },
    }
    created.push(peer)
    return peer
  }
  return { created, disposed, createPeer }
}

/** Let the table's fire-and-forget revocations settle. */
async function settle() {
  await new Promise(resolve => {
    setTimeout(resolve, 0)
  })
}

test('a created session resolves, speaks as its Peer, and expires exactly at its deadline', async () => {
  const world = harness()
  const sessions = new SessionTable({ lifetimeMs: LIFETIME, maxSessions: 4, createPeer: world.createPeer })
  const { session, evicted } = await sessions.create('admin', 1000)
  assert.deepEqual(evicted, [])
  assert.equal(session.username, 'admin')
  assert.equal(session.expiresAt, 1000 + LIFETIME)
  assert.equal(sessions.size, 1)
  assert.equal(sessions.resolve(session.sid, 1999), session)
  assert.equal(sessions.resolve(session.sid, 2000), undefined, 'expired at the boundary')
  await settle()
  assert.deepEqual(world.disposed, [session.peer.id], 'an expired session releases its Peer, which ends its streams')
  assert.equal(sessions.size, 0)
  assert.equal(sessions.resolve(session.sid, 2100), undefined)
})

test('an unknown session id and an already-aborted Peer both answer undefined', async () => {
  const world = harness()
  const sessions = new SessionTable({ lifetimeMs: LIFETIME, maxSessions: 4, createPeer: world.createPeer })
  assert.equal(sessions.resolve('nope', 1000), undefined)
  const { session } = await sessions.create('admin', 1000)
  await session.peer.dispose()
  assert.equal(sessions.resolve(session.sid, 1001), undefined, 'a Peer the carrier ended is not a live session')
})

test('resolving marks a session used, which is what decides who gives way', async () => {
  const world = harness()
  const sessions = new SessionTable({ lifetimeMs: 10_000, maxSessions: 3, createPeer: world.createPeer })
  const first = (await sessions.create('a', 1000)).session
  const second = (await sessions.create('b', 1001)).session
  const third = (await sessions.create('c', 1002)).session
  assert.equal(sessions.resolve(first.sid, 1003), first)
  const { session: fourth, evicted } = await sessions.create('d', 1004)
  assert.deepEqual(evicted, [{ username: 'b', sid: second.sid.slice(0, 8) }], 'the least recently used gives way, not the oldest signed in')
  assert.equal(sessions.size, 3)
  assert.notEqual(fourth.sid, first.sid)
  assert.equal(sessions.resolve(second.sid, 1005), undefined)
})

test('a session id is never reused by an eviction inside one creation, and a revoked id maps to no Peer', async () => {
  const world = harness()
  const sessions = new SessionTable({ lifetimeMs: 10_000, maxSessions: 1, createPeer: world.createPeer })
  const first = (await sessions.create('a', 1000)).session
  const second = (await sessions.create('b', 1001)).session
  assert.notEqual(first.sid, second.sid)
  assert.equal(sessions.sidOfPeer(first.peer.id), undefined, 'the evicted Peer no longer names a session')
  assert.equal(sessions.sidOfPeer(second.peer.id), second.sid)
  assert.equal(await sessions.revoke(second.sid), true)
  assert.equal(await sessions.revoke(second.sid), false, 'a second revoke is a no-op, not an error')
  assert.deepEqual(world.disposed, [first.peer.id, second.peer.id])
  assert.equal(sessions.sidOfPeer(second.peer.id), undefined)
})

test('views are ordered by expiry, carry a truncated id, and say whether the Peer is answering', async () => {
  const world = harness()
  const sessions = new SessionTable({ lifetimeMs: 5000, maxSessions: 4, createPeer: world.createPeer })
  const early = (await sessions.create('ops', 1000)).session
  const late = (await sessions.create('admin', 1000)).session
  const views = sessions.views(1100)
  assert.equal(views.length, 2)
  assert.deepEqual(views.map(view => view.id), [early.sid.slice(0, 8), late.sid.slice(0, 8)])
  assert.equal(views[0].username, 'ops')
  assert.equal(views[0].live, true)
  assert.equal(new Date(views[0].expiresAt).getTime(), 6000)
  await early.peer.dispose()
  assert.equal(sessions.views(1100)[0].live, false, 'an ended Peer reads as idle rather than as a session')
})

test('prune retires only what has run out, and disposeAll empties the table', async () => {
  const world = harness()
  const sessions = new SessionTable({ lifetimeMs: 100, maxSessions: 4, createPeer: world.createPeer })
  const first = (await sessions.create('a', 1000)).session
  const second = (await sessions.create('b', 1200)).session
  assert.equal(await sessions.prune(1150), 1)
  assert.equal(sessions.resolve(second.sid, 1150), second)
  assert.equal(sessions.size, 1)
  assert.deepEqual(world.disposed, [first.peer.id])
  await sessions.disposeAll()
  assert.equal(sessions.size, 0)
  assert.deepEqual(world.disposed, [first.peer.id, second.peer.id])
  await sessions.disposeAll()
  assert.equal(world.disposed.length, 2, 'disposing twice is harmless')
})

test('every session belongs to one account name, and no two share an id', async () => {
  const world = harness()
  const sessions = new SessionTable({ lifetimeMs: 10_000, maxSessions: 64, createPeer: world.createPeer })
  const created = await Promise.all(Array.from({ length: 30 }, (_value, index) => sessions.create(`user-${String(index)}`, 1000)))
  assert.equal(new Set(created.map(entry => entry.session.sid)).size, 30)
  assert.equal(sessions.size, 30)
  assert.equal(created[0].session.username, 'user-0')
})

test('a page retires a session by the identifier prefix it was shown', async () => {
  const world = harness()
  const ids = ['showcase01', 'sharedpref01', 'sharedpref02', 'lonely0001']
  let index = 0
  const sessions = new SessionTable({
    lifetimeMs: 10_000,
    maxSessions: 8,
    createPeer: world.createPeer,
    mintSid: () => (index < ids.length ? ids[index++] : `other-${String(index++)}`),
  })
  const shown = (await sessions.create('admin', 1000)).session
  assert.equal(shown.sid, 'showcase01')
  assert.deepEqual(await sessions.revokePrefix('showcase'), { kind: 'revoked', username: 'admin' })
  assert.deepEqual(world.disposed, [shown.peer.id], 'the Peer goes with the row')
  assert.equal(sessions.sidOfPeer(shown.peer.id), undefined)
  assert.deepEqual(await sessions.revokePrefix('showcase'), { kind: 'not-found' }, 'a second click on the same row finds nothing left')

  const one = (await sessions.create('ops', 1001)).session
  const two = (await sessions.create('ops', 1002)).session
  assert.deepEqual([one.sid, two.sid], ['sharedpref01', 'sharedpref02'], 'two rows whose whole identifier shares its first eight characters')
  assert.deepEqual(await sessions.revokePrefix('sharedpref'), { kind: 'ambiguous' }, 'a prefix naming two browsers never guesses')
  assert.equal(sessions.size, 2, 'and an ambiguous refusal retired neither of them')
  assert.deepEqual(await sessions.revokePrefix('sharedpref01'), { kind: 'revoked', username: 'ops' })
  assert.equal(sessions.size, 1)
})

test('a prefix shorter than what a row shows is refused rather than matched loosely', async () => {
  const world = harness()
  const sessions = new SessionTable({ lifetimeMs: 10_000, maxSessions: 4, createPeer: world.createPeer })
  await sessions.create('admin', 1000)
  for (const weak of ['', 'ab', 'abcdefg']) {
    assert.deepEqual(await sessions.revokePrefix(weak), { kind: 'not-found' }, JSON.stringify(weak))
  }
  assert.deepEqual(await sessions.revokePrefix('zzzzzzzz'), { kind: 'not-found' })
  assert.equal(sessions.size, 1, 'none of those touches a live session')
})
