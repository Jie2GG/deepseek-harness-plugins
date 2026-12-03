/**
 * 更名回归：插件从 **webauth** 改名为 **auth** 之后，旧部署的数据必须原样搬到新名字下面。
 *
 * 钉住四件事：
 * 1. 凭据记录 `webauth/*` → `auth/*`：用户、归属表、retired-users、uid 映射与私有配置一条不丢，
 *    旧键搬完即删（第二次挂载幂等）；曾下线的分享残留搬完后照样被清理器删掉。
 * 2. 状态文件 `webauth-{sessions.json,bootstrap.txt,audit.jsonl}` → `auth-*`：不覆盖、不丢弃；
 *    审计是追加写流水，两边都在时旧内容接到新文件头部。
 * 3. 旧宿主没有 `deleteRecord` 接缝时迁移整段跳过，读路径仍按旧键认账号——不会退化成「用户表为空」
 *    而重新引导出一个新管理员。
 * 4. 新旧键同时存在且内容不同 → 两边都保留并点名，用户表以新键为准，绝不静默覆盖。
 *
 * 全程离线：假 credentials + 真临时目录 + `tests/helpers/host023.mjs` 复刻的 0.2.3 宿主。
 * 用法：`node --test tests/namespace-migration.test.mjs`（已登记进 scripts/test.mjs）。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../lib/index.js'
import { legacyServer } from './helpers/host023.mjs'

const sha256hex = (text) => createHash('sha256').update(text).digest('hex')
/** 插件的会话 Cookie 名按 DSH_HOME 派生；测试按同一公式复算，才能把更名前的旧会话直接喂回去。 */
const cookieName = (seed) => 'auth_' + (() => {
  let hash = 0
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0
  return hash.toString(36)
})()
const pause = () => new Promise(resolve => setTimeout(resolve, 20))
async function until(check, label) {
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) { if (await check()) return; await pause() }
  throw new Error('Timed out: ' + label)
}
const readIf = async (file) => { try { return await readFile(file, 'utf8') } catch { return undefined } }
const exists = async (file) => { try { await stat(file); return true } catch { return false } }

/** 插件日志要么进断言、要么闭嘴：整轮测试期间都把它收进当前挂载的桶里。 */
let sink = () => {}
const savedLog = console.log
const savedWarn = console.warn
const savedError = console.error
console.log = (...args) => sink(args.join(' '))
console.warn = (...args) => sink(args.join(' '))
console.error = (...args) => sink(args.join(' '))

/** 起一次挂载：seed 是凭据替身的初始内容，dir 是状态目录；返回可断言的活 Map 与请求器。 */
async function mount({ dir, seed = [], dropDeleteRecord = false }) {
  const records = new Map(seed)
  const creds = {
    async listRecords() { return [...records.keys()].map(entryKey => ({ key: entryKey, kind: records.get(entryKey).kind })) },
    async readRecord(entryKey) { return records.get(entryKey) },
    async modifyRecord(entryKey, fn) { const next = await fn(records.get(entryKey)); if (next !== undefined) records.set(entryKey, next); return records.get(entryKey) },
    async deleteRecord(entryKey) { records.delete(entryKey) },
  }
  if (dropDeleteRecord) delete creds.deleteRecord
  const fs = {
    async resolve(p) { return p },
    async readText(p) { const text = await readIf(p); if (text === undefined) throw new Error('not found: ' + p); return text },
    async writeText(p, v) { await writeFile(p, String(v)) },
    async unlink(p) { await rm(p, { force: true }) },
  }
  const connection = { createSharedFetchHandler() { return { fetch: async () => new Response('{}', { status: 404 }) } } }
  const server = legacyServer({ stub: () => connection })
  server.on('request', () => {})
  const logs = []
  sink = (line) => { logs.push(line) }
  process.env.DSH_HOME = dir
  process.env.DSH_AUTH_DATA_DIR = dir
  apply({
    get(name) {
      if (name === 'fs') return fs
      if (name === 'credentials') return creds
      if (name === 'webServer') return server.host.webServer
      if (name === 'connection') return server.host.connection
      if (name === 'connection.authentication') return server.host.connection.authentication
      return undefined
    },
    on: (event, fn) => server.host.on(event, fn),
    inject: (names, cb) => server.host.inject(names, cb),
    effect(cb) { cb() },
    interval() { return () => {} },
  })
  const post = async (url, body, cookie) => {
    const req = new EventEmitter()
    req.method = 'POST'
    req.url = url
    req.headers = { host: 'localhost:49211', 'content-type': 'application/json', ...(cookie !== undefined ? { cookie } : {}) }
    req.socket = { remoteAddress: '127.0.0.1' }
    const text = JSON.stringify(body ?? {})
    req[Symbol.asyncIterator] = async function* () { yield Buffer.from(text) }
    const res = {
      headers: {}, status: 0, ended: false,
      writeHead(status, headers) { this.status = status; Object.assign(this.headers, headers ?? {}) },
      setHeader(k, v) { this.headers[k] = v },
      end(v) { this.body = v; this.ended = true },
      write() { return true },
    }
    server.emit('request', req, res)
    process.nextTick(() => { req.emit('data', Buffer.from(text)); req.emit('end') })
    await until(() => res.ended, 'POST ' + url)
    return res
  }
  /** 就绪探针：初始化未完成时 RPC 一律 503，ready 之后同样的请求变成 401（没有会话）。 */
  const waitReady = async () => await until(async () => (await post('/auth/rpc/me', {})).status !== 503, 'gateway ready')
  return { records, post, logs, waitReady }
}

const root = await mkdtemp(path.join(os.tmpdir(), 'auth-rename-migration-'))
try {
  // ---- 阶段 0：干净挂载引导出 root，拿到真实的口令哈希与明文引导文件 ----
  const fresh = path.join(root, 'fresh')
  await mkdir(fresh, { recursive: true })
  const harvest = await mount({ dir: fresh })
  await harvest.waitReady()
  const bootFile = path.join(fresh, 'auth-bootstrap.txt')
  await until(async () => (await readIf(bootFile)) !== undefined, 'bootstrap 文件写出')
  const bootText = await readIf(bootFile)
  const password = /密码:\s+(\S+)/.exec(bootText)[1]
  const rootPayload = harvest.records.get('auth/root').payload
  assert.ok(rootPayload.includes('"username":"root"'), '干净挂载直接写进 auth/ 新命名空间')

  // ---- 阶段 1：把这份数据「退回」更名前的样子：全挂在 webauth/ 前缀与旧文件名上 ----
  const legacy = path.join(root, 'legacy')
  await mkdir(legacy, { recursive: true })
  const uid = 'uid-migrated-1'
  const legacyToken = 't'.repeat(48)
  const legacySessionsText = JSON.stringify({
    v: 1,
    sessions: { [sha256hex(legacyToken)]: { username: 'root', expiresAt: Date.now() + 3600000 } },
  })
  const legacyAuditLine = JSON.stringify({ t: '2026-01-01T00:00:00.000Z', actor: 'root', action: 'createUser', target: 'ghost' }) + '\n'
  await writeFile(path.join(legacy, 'webauth-sessions.json'), legacySessionsText)
  await writeFile(path.join(legacy, 'webauth-bootstrap.txt'), bootText)
  await writeFile(path.join(legacy, 'webauth-audit.jsonl'), legacyAuditLine)
  const migrated = await mount({
    dir: legacy,
    seed: [
      ['webauth/root', { kind: 'grant', payload: rootPayload }],
      ['webauth/ownership', { kind: 'grant', payload: JSON.stringify({ v: 1, sessions: { 's-old': 'root' }, workspaces: { 'w-old': 'root' } }) }],
      ['webauth/retired-users', { kind: 'grant', payload: JSON.stringify(['ghost']) }],
      ['webauth/profile-uids', { kind: 'grant', payload: JSON.stringify({ v: 1, byName: { root: uid } }) }],
      ['webauth/profile-private-' + uid, { kind: 'grant', payload: JSON.stringify({ v: 1, profiles: [{ profileId: 'p1', label: '私有', provider: 'deepseek', model: 'm', hint: 'abcd', sealed: { v: 1, alg: 'AES-256-GCM', iv: 'aXY=', ct: 'Y3Q=' }, createdAt: '2026-01-01', updatedAt: '2026-01-01' }] }) }],
      ['webauth/profile-default-' + uid, { kind: 'grant', payload: JSON.stringify({ v: 1, profileId: 'p1', share: { id: 'gone' } }) }],
      ['webauth/profile-shared-old', { kind: 'grant', payload: JSON.stringify({ v: 1 }) }],
      ['webauth/some-api-key', { kind: 'api-key', key: 'sk-legacy' }],
    ],
  })
  await migrated.waitReady()
  const key = (name) => 'auth/' + name
  for (const name of ['root', 'ownership', 'retired-users', 'profile-uids', 'profile-private-' + uid, 'profile-default-' + uid]) {
    assert.ok(migrated.records.has(key(name)), `凭据记录 ${name} 已搬到 auth/ 下`)
    assert.ok(!migrated.records.has('webauth/' + name), `旧键 webauth/${name} 已删除`)
  }
  assert.equal(migrated.records.get(key('root')).payload, rootPayload, '用户记录 payload 原样搬运（口令哈希与盐不变）')
  assert.equal(JSON.parse(migrated.records.get(key('ownership')).payload).sessions['s-old'], 'root', '归属表整份搬过来了')
  assert.ok(!migrated.records.has(key('profile-shared-old')) && !migrated.records.has('webauth/profile-shared-old'), '历史分享残留搬完即被清理')
  assert.equal(JSON.parse(migrated.records.get(key('profile-default-' + uid)).payload).share, undefined, '仍指向已删分享的默认配置被归一化')
  assert.ok(migrated.records.has('webauth/some-api-key'), '非 grant 的旧记录留在原地，不冒充本插件的数据')

  // 状态文件：三个旧名都变成新名；旧名从磁盘上消失；审计旧行仍在新文件头部
  assert.equal(await readIf(path.join(legacy, 'auth-sessions.json')), legacySessionsText, '会话文件整份搬到 auth-sessions.json')
  assert.ok(!await exists(path.join(legacy, 'webauth-sessions.json')), '旧会话文件已删')
  assert.equal(await readIf(path.join(legacy, 'auth-bootstrap.txt')), bootText, '明文引导文件搬到 auth-bootstrap.txt')
  assert.ok(!await exists(path.join(legacy, 'webauth-bootstrap.txt')), '旧引导文件已删（明文口令不留两份）')
  const auditText = await readIf(path.join(legacy, 'auth-audit.jsonl'))
  assert.ok(auditText !== undefined && auditText.startsWith(legacyAuditLine), '旧审计流水接到新文件头部')
  assert.ok(!await exists(path.join(legacy, 'webauth-audit.jsonl')), '旧审计文件已删')

  // 数据可用性：老口令能登录；更名前落盘的旧会话免登录直接恢复
  const login = await migrated.post('/auth/login', { username: 'root', password })
  assert.equal(login.status, 200, '迁移后的老口令仍可登录')
  const carried = await migrated.post('/auth/rpc/me', {}, `${cookieName(legacy)}=${legacyToken}`)
  assert.equal(carried.status, 200, '旧名会话文件里的登录态在迁移后仍然免登录')
  assert.match(String(carried.body), /"role":"admin"/, '恢复的会话仍属于 root')
  assert.ok(migrated.logs.some(line => line.includes('更名迁移')), '迁移会在日志里说明')

  // ---- 阶段 2：第二次挂载必须幂等——不再搬，也不再报迁移 ----
  const again = await mount({ dir: legacy, seed: [...migrated.records.entries()] })
  await again.waitReady()
  assert.equal((await again.post('/auth/login', { username: 'root', password })).status, 200, '第二次挂载登录照常')
  // 只核 grant：那条 api-key 不属于本插件，按规则本来就该留在 webauth/ 下不动
  const leftoverGrants = [...again.records.keys()].filter(entryKey => entryKey.startsWith('webauth/') && again.records.get(entryKey).kind === 'grant')
  assert.deepEqual(leftoverGrants, [], '第二次挂载没有遗留旧命名空间的 grant 记录')
  assert.ok(again.records.get('webauth/some-api-key') !== undefined, '旧命名空间里别人的记录不受迁移影响')
  assert.equal(again.records.get(key('root')).payload, rootPayload, '第二次挂载没有改动用户记录')
  assert.ok(!again.logs.some(line => line.includes('更名迁移')), '第二次挂载不再报迁移')

  // ---- 阶段 3：旧宿主没有 deleteRecord 接缝 → 迁移跳过，读路径兜底认旧键 ----
  const stale = path.join(root, 'stale-host')
  await mkdir(stale, { recursive: true })
  const noDelete = await mount({ dir: stale, seed: [['webauth/root', { kind: 'grant', payload: rootPayload }]], dropDeleteRecord: true })
  await noDelete.waitReady()
  assert.ok(noDelete.records.has('webauth/root') && !noDelete.records.has('auth/root'), '没有删除接缝时整段不搬（也不半途删数据）')
  assert.equal((await noDelete.post('/auth/login', { username: 'root', password })).status, 200, '没有删除接缝时仍按旧记录放行登录，不会重新引导一个新 root')

  // ---- 阶段 4：新旧键并存且内容不同 → 两边都保留，用户表以新键为准 ----
  const conflict = path.join(root, 'conflict')
  await mkdir(conflict, { recursive: true })
  const parsedRoot = JSON.parse(rootPayload)
  const newer = JSON.stringify({ ...parsedRoot, updatedAt: parsedRoot.updatedAt + 1000 })
  const conflicted = await mount({
    dir: conflict,
    seed: [
      ['webauth/root', { kind: 'grant', payload: rootPayload }],
      ['auth/root', { kind: 'grant', payload: newer }],
    ],
  })
  await conflicted.waitReady()
  assert.equal(conflicted.records.get('webauth/root').payload, rootPayload, '冲突时旧记录留在原地')
  assert.equal(conflicted.records.get('auth/root').payload, newer, '冲突时新记录不被覆盖')
  assert.ok(conflicted.logs.some(line => line.includes('内容不同')), '冲突会被点名，不会静默处理')
  assert.equal((await conflicted.post('/auth/login', { username: 'root', password })).status, 200, '冲突时用户表按新键的哈希裁决')

  console.log = savedLog
  process.stdout.write('PASS 更名迁移：凭据命名空间、状态文件、无删除接缝兜底与冲突保留\n')
} finally {
  sink = () => {}
  console.log = savedLog
  console.warn = savedWarn
  console.error = savedError
  delete process.env.DSH_AUTH_DATA_DIR
  await rm(root, { recursive: true, force: true })
}
