/** The failure window and the attempt pacer: what a guesser pays, and what frees an account. */
import assert from 'node:assert/strict'
import test from 'node:test'

import { FailureWindow, Pacer } from '../lib/limiter.js'

const WINDOW = 60_000

test('the first failures are free, and the last one in the window closes the door', () => {
  const limiter = new FailureWindow(3, WINDOW)
  assert.equal(limiter.blocked('admin'), false)
  assert.deepEqual(limiter.state('admin'), { failures: 0, retryAfterMs: 0 })
  limiter.record('admin', 1000)
  limiter.record('admin', 2000)
  assert.deepEqual(limiter.state('admin', 2000), { failures: 2, retryAfterMs: 0 })
  const after = limiter.record('admin', 3000)
  assert.equal(after.failures, 3)
  assert.equal(after.retryAfterMs, 58_000, 'the oldest failure decides when the window frees: it was seen at 1000, so the door opens at 61000')
  assert.equal(limiter.blocked('admin', 60_000), true)
})

test('an account frees itself as its failures fall out of the window, with no cleanup to run', () => {
  const limiter = new FailureWindow(2, 1000)
  limiter.record('ops', 1000)
  limiter.record('ops', 1100)
  assert.equal(limiter.blocked('ops', 1200), true)
  assert.equal(limiter.blocked('ops', 1999), true)
  assert.equal(limiter.blocked('ops', 2001), false, 'the first failure has aged out')
  assert.deepEqual(limiter.state('ops', 2001), { failures: 1, retryAfterMs: 0 }, 'and it stopped counting')
})

test('a success forgets an account’s failures, so one typo does not compound across a day', () => {
  const limiter = new FailureWindow(2, WINDOW)
  limiter.record('admin', 1000)
  limiter.record('admin', 2000)
  limiter.clear('admin')
  assert.deepEqual(limiter.state('admin', 3000), { failures: 0, retryAfterMs: 0 })
  assert.equal(limiter.blocked('admin', 3000), false)
})

test('one account being held says nothing about another, and an empty name is still a key', () => {
  const limiter = new FailureWindow(1, WINDOW)
  limiter.record('admin', 1000)
  assert.equal(limiter.blocked('admin', 1001), true)
  assert.equal(limiter.blocked('ops', 1001), false)
  assert.equal(limiter.blocked('', 1001), false)
  limiter.record('', 1002)
  assert.equal(limiter.blocked('', 1003), true)
})

test('a name-spraying caller cannot grow the table without bound', () => {
  const limiter = new FailureWindow(1, WINDOW, 4)
  for (const name of ['a', 'b', 'c', 'd', 'e', 'f']) limiter.record(name, 1000)
  assert.ok(limiter.tracked <= 4, `tracked ${String(limiter.tracked)} of 4`)
  assert.equal(limiter.blocked('f', 1001), true, 'the key that just failed is the one kept')
})

test('held() names exactly the accounts currently waiting out their window', () => {
  const limiter = new FailureWindow(2, 1000)
  assert.deepEqual(limiter.held(1000), [])
  limiter.record('admin', 1000)
  limiter.record('admin', 1100)
  limiter.record('ops', 500)
  limiter.record('ops', 600)
  limiter.record('ops', 700)
  assert.deepEqual(limiter.held(1200), [
    { username: 'admin', retryAfterSeconds: 1 },
    { username: 'ops', retryAfterSeconds: 1 },
  ], 'both are held, and only held ones are listed')
  assert.deepEqual(limiter.held(2100), [], 'and the list empties itself as the windows pass')
})

test('the pacer spaces attempts without ever refusing one', async () => {
  const pacer = new Pacer(40)
  const started = Date.now()
  await pacer.wait('admin')
  const first = Date.now() - started
  await pacer.wait('admin')
  const second = Date.now() - started
  assert.ok(first < 20, `the first turn does not wait (waited ${String(first)}ms)`)
  assert.ok(second >= 38, `the second turn waits out the interval (waited ${String(second)}ms)`)
  assert.equal(pacer.tracked, 1)
  await pacer.wait('ops')
  assert.equal(pacer.tracked, 2, 'another account does not wait behind this one')
})

test('a pacer with no interval never waits', async () => {
  const pacer = new Pacer(0)
  const started = Date.now()
  await pacer.wait('admin')
  await pacer.wait('admin')
  assert.ok(Date.now() - started < 20)
})
