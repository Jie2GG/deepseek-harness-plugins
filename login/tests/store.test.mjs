/** The credential-backed account store: what it writes, what it refuses, and what it never leaks. */
import assert from 'node:assert/strict'
import test from 'node:test'

import { ACCOUNTS_KEY, SECRET_KEY, AccountStore } from '../lib/store.js'
import { decodeBase64Url } from '../lib/base64url.js'

/**
 * The subset of the credential seam this store touches, backed by a Map.
 * @returns a provider plus the record map it wrote, so a test can read the bytes.
 */
function fakeCredentials(initial = {}) {
  const records = new Map(Object.entries(initial))
  const writes = []
  return {
    records,
    writes,
    async readRecord(key) {
      return structuredClone(records.get(key))
    },
    async describeRecord(key) {
      return { configured: records.has(key), writable: true }
    },
    async listRecords() {
      return [...records.keys()].map(key => ({ key, kind: 'grant' }))
    },
    async modifyRecord(key, mutate) {
      const next = await mutate(structuredClone(records.get(key)))
      writes.push({ key, wrote: next !== undefined })
      if (next === undefined) return structuredClone(records.get(key))
      records.set(key, structuredClone(next))
      return structuredClone(next)
    },
    async deleteRecord(key) {
      records.delete(key)
    },
    async resolve() {
      return undefined
    },
    async set() {},
    async unset() {},
  }
}

/** The payload of the accounts record, as it now sits in the store. */
function storedAccounts(credentials) {
  return credentials.records.get(ACCOUNTS_KEY)?.payload?.accounts ?? []
}

test('a host with no record has no accounts, and creates no record by reading', async () => {
  const credentials = fakeCredentials()
  const store = new AccountStore(credentials)
  assert.deepEqual(await store.list(), [])
  assert.equal(await store.count(), 0)
  assert.equal(credentials.records.has(ACCOUNTS_KEY), false)
})

test('an added account is stored as a salted digest and returned as a view only', async () => {
  const credentials = fakeCredentials()
  const store = new AccountStore(credentials)
  const view = await store.add(' Admin ', 'long enough!')
  assert.deepEqual(Object.keys(view).sort(), ['createdAt', 'updatedAt', 'username'])
  assert.equal(view.username, 'admin')
  const [stored] = storedAccounts(credentials)
  assert.equal(stored.username, 'admin')
  assert.ok(stored.salt && stored.hash, 'the record holds a salt and a digest')
  assert.equal(view.salt, undefined, 'the view carries no salt')
  assert.equal(view.hash, undefined, 'nor a digest')
  assert.equal(decodeBase64Url(stored.salt).byteLength, 16)
  assert.equal(decodeBase64Url(stored.hash).byteLength, 64)
  assert.deepEqual(stored.params, { N: 16384, r: 8, p: 1, keylen: 64 })
})

test('names collide after normalization, because one account is one spelling', async () => {
  const store = new AccountStore(fakeCredentials())
  await store.add('ops', 'long enough!')
  await assert.rejects(store.add('OPS ', 'another one!'), (error) => {
    assert.equal(error.code, 'exists')
    assert.equal(error.field, 'username')
    return true
  })
  assert.equal(await store.count(), 1)
})

test('a weak password or a bare name is refused before anything is written', async () => {
  const credentials = fakeCredentials()
  const store = new AccountStore(credentials)
  await assert.rejects(store.add('admin', 'short'), error => error.code === 'bad-input' && error.field === 'password')
  await assert.rejects(store.add('', 'long enough!'), error => error.code === 'bad-input' && error.field === 'username')
  await assert.rejects(store.add('two words', 'long enough!'), error => error.code === 'bad-input')
  assert.equal(credentials.records.has(ACCOUNTS_KEY), false)
})

test('authenticate answers the matching account, and undefined for both kinds of mistake', async () => {
  const store = new AccountStore(fakeCredentials())
  await store.add('admin', 'long enough!')
  await store.add('ops', 'different one!')
  assert.equal((await store.authenticate('admin', 'long enough!'))?.username, 'admin')
  assert.equal((await store.authenticate('ADMIN', 'long enough!'))?.username, 'admin', 'normalization applies to sign-in too')
  assert.equal(await store.authenticate('admin', 'wrong password'), undefined)
  assert.equal(await store.authenticate('nobody', 'long enough!'), undefined)
  await assert.rejects(store.authenticate('a', 'long enough!'), error => error.code === 'bad-input')
  await assert.rejects(store.authenticate('admin', 'short'), error => error.code === 'bad-input' && error.field === 'password')
  await assert.rejects(store.authenticate('admin', 'x'), error => error.code === 'bad-input')
})

test('a password change replaces the digest and keeps the name and its history', async () => {
  const credentials = fakeCredentials()
  const store = new AccountStore(credentials)
  const created = await store.add('admin', 'long enough!')
  const before = storedAccounts(credentials)[0]
  const updated = await store.setPassword('admin', 'a newer secret')
  assert.equal(updated.username, 'admin')
  assert.equal(updated.createdAt, created.createdAt)
  const after = storedAccounts(credentials)[0]
  assert.notEqual(after.hash, before.hash)
  assert.notEqual(after.salt, before.salt)
  assert.equal(after.createdAt, before.createdAt)
  assert.equal(await store.authenticate('admin', 'long enough!'), undefined, 'the old password stops working at once')
  assert.equal((await store.authenticate('admin', 'a newer secret'))?.username, 'admin')
})

test('removing the last account leaves an empty list rather than a broken record', async () => {
  const credentials = fakeCredentials()
  const store = new AccountStore(credentials)
  await store.add('admin', 'long enough!')
  await store.add('ops', 'long enough!')
  assert.deepEqual((await store.remove('ADMIN')).username, 'admin')
  assert.deepEqual(storedAccounts(credentials).map(account => account.username), ['ops'])
  await assert.rejects(store.remove('admin'), error => error.code === 'not-found')
  await assert.rejects(store.setPassword('nobody', 'long enough!'), error => error.code === 'not-found')
  await store.remove('ops')
  assert.equal(await store.count(), 0)
  assert.deepEqual(storedAccounts(credentials), [])
})

test('a record this version cannot parse fails loudly instead of reading as empty', async () => {
  const damaged = [
    { kind: 'grant', payload: { version: 99, accounts: [] } },
    { kind: 'grant', payload: { accounts: [] } },
    { kind: 'api-key', key: 'x' },
    { kind: 'grant', payload: { version: 1, accounts: 'not a list' } },
    { kind: 'grant', payload: { version: 1, accounts: [{ username: 'admin' }] } },
    { kind: 'grant', payload: { version: 1, accounts: [{ username: 'Admin', salt: 'aa', hash: 'aa', params: { N: 2, r: 1, p: 1, keylen: 32 }, createdAt: 'x', updatedAt: 'x' }] } },
    { kind: 'grant', payload: { version: 1, accounts: [{ username: 'a', salt: '!!', hash: 'aa', params: { N: 2, r: 1, p: 1, keylen: 32 }, createdAt: 'x', updatedAt: 'x' }] } },
    { kind: 'grant', payload: { version: 1, accounts: [
      { username: 'dup', salt: 'aa', hash: 'aa', params: { N: 2, r: 1, p: 1, keylen: 32 }, createdAt: 'x', updatedAt: 'x' },
      { username: 'dup', salt: 'aa', hash: 'aa', params: { N: 2, r: 1, p: 1, keylen: 32 }, createdAt: 'x', updatedAt: 'x' },
    ] } },
  ]
  for (const record of damaged) {
    const store = new AccountStore(fakeCredentials({ [ACCOUNTS_KEY]: record }))
    await assert.rejects(store.list(), (error) => {
      assert.equal(error.code, 'storage-error', JSON.stringify(record))
      assert.match(error.hint ?? '', /credential store/u)
      return true
    })
  }
})

test('the signing key is minted once, survives a reload of the store, and is 32 bytes', async () => {
  const credentials = fakeCredentials()
  const store = new AccountStore(credentials)
  const first = await store.initializeSecret()
  assert.equal(first.byteLength, 32)
  assert.equal(Buffer.isBuffer(first), true)
  const stored = credentials.records.get(SECRET_KEY)
  assert.equal(stored.kind, 'grant')
  assert.equal(stored.payload.version, 1)
  assert.equal(decodeBase64Url(stored.payload.secret).byteLength, 32)
  const again = await new AccountStore(credentials).initializeSecret()
  assert.deepEqual(again, first, 'a second activation reads the same key, so cookies stay valid across a reload')
  assert.notDeepEqual(await new AccountStore(fakeCredentials()).initializeSecret(), first, 'a different Harness home mints its own')
})

test('a damaged signing-key record fails activation rather than being replaced', async () => {
  for (const record of [
    { kind: 'grant', payload: { version: 2, secret: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' } },
    { kind: 'grant', payload: { version: 1, secret: 'short' } },
    { kind: 'grant', payload: { version: 1, secret: 'not base64url!!' } },
    { kind: 'grant', payload: { version: 1 } },
    { kind: 'api-key', key: 'x' },
  ]) {
    const credentials = fakeCredentials({ [SECRET_KEY]: record })
    await assert.rejects(new AccountStore(credentials).initializeSecret(), (error) => {
      assert.equal(error.code, 'storage-error', JSON.stringify(record))
      return true
    })
    assert.deepEqual(credentials.records.get(SECRET_KEY), record, 'and the damaged record is left for the operator to fix')
  }
})

test('a store whose provider throws says so as a storage error, naming the action', async () => {
  const broken = {
    async readRecord() {
      throw new Error('EACCES: permission denied')
    },
    async modifyRecord() {
      throw new Error('EACCES: permission denied')
    },
  }
  const store = new AccountStore(broken)
  await assert.rejects(store.list(), (error) => {
    assert.equal(error.code, 'storage-error')
    assert.match(error.message, /read/u)
    assert.match(error.hint ?? '', /EACCES/u)
    return true
  })
  await assert.rejects(store.add('admin', 'long enough!'), (error) => {
    assert.equal(error.code, 'storage-error')
    // A write is a read-modify-write, so the first thing that fails is the read of it.
    assert.match(error.message, /read/u)
    return true
  })
})

test('writes serialize, so two page actions cannot lose one another’s account', async () => {
  const credentials = fakeCredentials()
  const store = new AccountStore(credentials)
  const names = ['alpha', 'bravo', 'charlie', 'delta']
  await Promise.all(names.map(name => store.add(name, 'long enough!')))
  assert.deepEqual(storedAccounts(credentials).map(account => account.username).sort(), names)
})
