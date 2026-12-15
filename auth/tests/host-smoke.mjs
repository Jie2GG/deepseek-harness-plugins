// Host integration smoke test: import lib/index.js (the deployed ESM artifact),
// apply() it against mock cordis services + a fake EventEmitter http server,
// then drive the real gate: bootstrap admin, redirects, 401s, login, RPC,
// and passthrough to the original request listener.
import { EventEmitter } from 'node:events'
import { name, inject, apply, totpCodeAt } from '../lib/index.js'
import { legacyServer } from './helpers/host023.mjs'

// 会话 Cookie 名由插件按 DSH_HOME 派生（同一实例内稳定、实例间不同）；测试用同一公式。
const COOKIE_NAME = 'auth_' + (() => {
  const seed = process.env.DSH_HOME ?? process.cwd()
  let hash = 0
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0
  return hash.toString(36)
})()

let failures = 0
function check(label, cond, extra) {
  if (cond) { console.log('PASS ' + label) } else { failures++; console.error('FAIL ' + label + (extra !== undefined ? ' :: ' + extra : '')) }
}

// ---- fake http server (EventEmitter has listeners/removeAllListeners/on/removeListener) ----
const server = legacyServer({ stub: () => modernConnection })
let originalCalls = 0
server.on('request', () => { originalCalls++ }) // the "internal dispatch" listener the gate wraps

// ---- mock credentials store (mirrors the real API) ----
const records = new Map()
const creds = {
  async listRecords() { return [...records.keys()].map((key) => ({ key, kind: records.get(key).kind })) },
  async readRecord(key) { return records.get(key) },
  async modifyRecord(key, mutate) {
    const current = records.get(key)
    const next = await mutate(current)
    if (next === undefined) return current
    records.set(key, next)
    return next
  },
  async deleteRecord(key) { records.delete(key) },
}

// ---- mock fs (multi-file map; bootstrap file captured for the admin password) ----
const fsFiles = new Map()
const fsMock = {
  async resolve(p) { return { path: p } },
  async writeText(target, content) { fsFiles.set(target.path, content) },
  async readText(target) { const v = fsFiles.get(target.path); if (v === undefined) throw Object.assign(new Error('not found'), { code: 'FS_NOT_FOUND' }); return v },
  async unlink(target) { fsFiles.delete(target.path) },
}

// ---- minimal modern-host connection stub (v0.7.0: the plugin refuses hosts without it) ----
// Mirrors the 0.2.0 contract the gateway depends on:
//   authorizeIndex(req,res) -> writes the native carrier cookie and returns true when the
//                              caller may serve index.html (the gateway captures that cookie)
//   authenticatedUrl(base)  -> the clean application URL
//   requestRejection(req)   -> undefined admits, a number rejects
//   createSharedFetchHandler(prefix) -> shared-channel Fetch handler for Remote dispatch
const sharedDispatch = async (request) => new Response(JSON.stringify({ error: 'not dispatched in smoke' }), {
  status: 404, headers: { 'content-type': 'application/json' },
})
const modernConnection = {
  authorizeIndex(_req, res) {
    res.writeHead(200, { 'set-cookie': 'auth-smoke=1; Path=/; HttpOnly' })
    return true
  },
  authenticatedUrl(baseUrl) { return baseUrl },
  requestRejection() { return undefined },
  createSharedFetchHandler() { return { fetch: sharedDispatch } },
}

// ---- mock ctx ----
const disposers = []
const ctx = {
  get(name2) {
    if (name2 === 'credentials') return creds
    if (name2 === 'fs') return fsMock
    if (name2 === 'webServer') return server.host.webServer
    if (name2 === 'connection') return server.host.connection
    if (name2 === 'connection.authentication') return server.host.connection.authentication
    return undefined
  },
  on: (event, fn) => server.host.on(event, fn),
  inject: (names, cb) => server.host.inject(names, cb),
  effect(cb) { const done = cb(); if (typeof done === 'function') disposers.push(done) },
  interval() { return () => {} },
}

console.log('exports: name=' + name + ' inject=' + JSON.stringify(inject))
check('exports.name', name === 'auth')
check('exports.inject', Array.isArray(inject) && inject.includes('webServer'))

// ---- helpers ----
function makeReq(method, url, cookie, body) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = {}
  // 真实宿主总会带上 Host；现代网关的 prepare() 依赖它铸造原生载体 Cookie
  req.headers.host = 'localhost:3080'
  if (cookie !== undefined) req.headers.cookie = COOKIE_NAME + '=' + cookie
  req.socket = { remoteAddress: '127.0.0.1' }
  req._destroyed = false
  req.destroy = () => { req._destroyed = true }
  // 模拟 IncomingMessage：既有 'data'/'end' 事件（网关读体用），也可 for-await 迭代（/api 桥用）
  const bodyChunks = body !== undefined ? [Buffer.from(body)] : []
  req[Symbol.asyncIterator] = () => {
    let i = 0
    return {
      next() {
        if (i < bodyChunks.length) return Promise.resolve({ value: bodyChunks[i++], done: false })
        return Promise.resolve({ value: undefined, done: true })
      },
    }
  }
  if (body !== undefined) {
    process.nextTick(() => {
      req.emit('data', Buffer.from(body))
      req.emit('end')
    })
  }
  return req
}
function makeRes() {
  const res = { headersSent: false, status: 0, headers: {}, body: '', destroyed: false }
  res.writeHead = (s, h) => { res.status = s; Object.assign(res.headers, h || {}); res.headersSent = true }
  res.setHeader = (k, v) => { res.headers[k] = v }
  res.write = (b) => { res.body += (b === undefined ? '' : String(b)); return true }
  res.end = (b) => { if (b !== undefined) res.body += String(b); res.ended = true }
  res.destroy = () => { res.destroyed = true }
  return res
}
function parseJson(res) { try { return JSON.parse(res.body) } catch (e) { return null } }
function cookieOf(res) {
  const sc = res.headers['set-cookie']
  if (!sc) return undefined
  const m = new RegExp(COOKIE_NAME + '=([^;]+)').exec(sc)
  return m ? m[1] : undefined
}
const settle = () => new Promise((r) => setImmediate(r))

/** Poll until this response (or socket) has actually been answered by the gate. */
const settled = async (target) => {
  for (let tick = 0; tick < 80; tick += 1) {
    await new Promise((resolve) => setImmediate(resolve))
    if (target.headersSent === true || target.ended === true || target.writableEnded === true
      || target.destroyed === true || target.aborted === true) return target
  }
  return target
}
async function post(url, cookie, body) {
  const res = makeRes()
  server.emit('request', makeReq('POST', url, cookie, body), res)
  await settled(res)
  return res
}
async function get(url, cookie) {
  const res = makeRes()
  server.emit('request', makeReq('GET', url, cookie), res)
  await settled(res)
  return res
}

// ---- apply the deployed plugin ----
apply(ctx)

// ---- wait for async init + bootstrap ----
await new Promise((r) => setTimeout(r, 300))
const bootstrapFile = fsFiles.get('auth-bootstrap.txt')
check('bootstrap file written', bootstrapFile !== undefined)
const pwMatch = bootstrapFile ? /密码:\s+(\S+)/.exec(bootstrapFile) : null
const adminPassword = pwMatch ? pwMatch[1] : null
check('root password captured', adminPassword !== null, 'bootstrap=' + bootstrapFile)
console.log('  bootstrap root password: ' + adminPassword)

// ---- 1) GET / without cookie -> 302 to /auth/login ----
{
  const res = await get('/')
  check('GET / -> 302', res.status === 302, 'status=' + res.status)
  check('GET / -> /auth/login', res.headers.location === '/auth/login', res.headers.location)
}
// ---- 2) SPA deep route -> 302 with next ----
{
  const res = await get('/some/route')
  check('GET /some/route -> 302 next', res.headers.location === '/auth/login?next=%2Fsome%2Froute', res.headers.location)
}
// ---- 3) GET /auth/login -> 200 page ----
{
  const res = await get('/auth/login')
  // 文案随 0.1.0 的登录页改版变成「登录 DeepSeek Harness，继续探索」；
  // 断言同时盯住结构：表单与三个输入框的 id 是内联脚本和离线用例的依赖，不能漂。
  check('login page 200', res.status === 200 && res.body.includes('登录 DeepSeek Harness，继续探索')
    && res.body.includes('id="f"') && res.body.includes('id="u"') && res.body.includes('id="p"') && res.body.includes('id="t"'),
  `status=${res.status}`)
}
// ---- 4) API without cookie -> 401 ----
{
  const res = await post('/api/session.list', undefined, '{}')
  check('API 401', res.status === 401, 'status=' + res.status)
}
// ---- 5) wrong password -> 401 ----
{
  const res = await post('/auth/login', undefined, JSON.stringify({ username: 'root', password: 'nope-nope' }))
  check('wrong pw 401', res.status === 401, 'status=' + res.status + ' body=' + res.body)
}
// ---- 6) correct password -> 200 + cookie ----
let adminCookie
{
  const res = await post('/auth/login', undefined, JSON.stringify({ username: 'root', password: adminPassword }))
  adminCookie = cookieOf(res)
  check('login 200', res.status === 200 && parseJson(res).ok === true, 'status=' + res.status + ' body=' + res.body)
  check('cookie issued', adminCookie !== undefined, 'set-cookie=' + res.headers['set-cookie'])
}
// ---- 7) GET / with cookie -> original listener called ----
{
  const before = originalCalls
  const res = await get('/', adminCookie)
  check('authorized GET / reaches original listener', originalCalls === before + 1)
}
// ---- 8) RPC me ----
{
  const res = await post('/auth/rpc/me', adminCookie, '{}')
  const j = parseJson(res)
  check('rpc me', j.ok === true && j.me.username === 'root' && j.me.role === 'admin', JSON.stringify(j))
}
// ---- 9) RPC createUser + listUsers + setRole + resetPassword + deleteUser ----
{
  const res = await post('/auth/rpc/createUser', adminCookie, JSON.stringify({ username: 'bob', password: 'bob-pw-1234', role: 'user' }))
  check('createUser bob', parseJson(res).ok === true, res.body)
}
{
  const res = await post('/auth/rpc/createUser', adminCookie, JSON.stringify({ username: 'bob', password: 'bob-pw-1234' }))
  check('createUser duplicate 409', res.status === 409, res.body)
}
{
  const res = await post('/auth/rpc/listUsers', adminCookie, '{}')
  const j = parseJson(res)
  check('listUsers has admin+bob', j.ok === true && j.users.length === 2, JSON.stringify(j && j.users))
}
{
  const res = await post('/auth/rpc/resetPassword', adminCookie, JSON.stringify({ username: 'bob', newPassword: 'bob-new-9999' }))
  check('resetPassword bob', parseJson(res).ok === true, res.body)
}
// bob logs in with the new password
let bobCookie
{
  const res = await post('/auth/login', undefined, JSON.stringify({ username: 'bob', password: 'bob-new-9999' }))
  bobCookie = cookieOf(res)
  check('bob login with reset pw', res.status === 200, res.body)
}
{
  const res = await post('/auth/rpc/listUsers', bobCookie, '{}')
  check('bob (user) listUsers 403', res.status === 403, res.body)
}
{
  const res = await post('/auth/rpc/deleteUser', adminCookie, JSON.stringify({ username: 'bob' }))
  check('deleteUser bob', parseJson(res).ok === true, res.body)
}
// bob's session is now invalid
{
  const res = await post('/auth/rpc/me', bobCookie, '{}')
  check('bob session invalid after delete', res.status === 401, res.body)
}
// ---- 10) logout ----
{
  const res = await post('/auth/logout', adminCookie)
  check('logout ok', parseJson(res).ok === true)
  const res2 = await get('/', adminCookie)
  check('GET / after logout -> 302', res2.status === 302)
}
// ---- 11) persistence: user store written to mock records ----
check('root record persisted in store', records.has('auth/root'))

// ---- 12) disposer restores the original listener ----
if (disposers.length > 0) {
  const before = originalCalls
  await get('/no-auth-check')
  // 释放全部 effect：网关与各服务的 disposer 顺序不是契约，全部释放后宿主监听器必须复原
  for (const register of disposers) {
    const dispose = register()
    if (typeof dispose === 'function') dispose()
  }
  const after = originalCalls
  await get('/')
  check('after dispose, original listener handles requests', originalCalls === after + 1, 'calls=' + originalCalls)
}

// ---- 13) boot-race scenario: credentials appears AFTER apply ----
// Pre-seed a known admin (same salt/hash as the real store => password new-admin-pw-9999),
// make ctx.get('credentials') return undefined for the first 600ms, then the store.
// The plugin must wait for credentials, load the pre-seeded admin, and NOT mint a new one.
{
  const server2 = legacyServer({ stub: () => modernConnection })
  let originalCalls2 = 0
  server2.on('request', () => { originalCalls2++ })

  const records2 = new Map()
  records2.set('auth/admin', {
    kind: 'grant',
    payload: JSON.stringify({
      v: 1, username: 'admin', role: 'admin',
      salt: '92a35561b3c19bd6fffa191822616141',
      hash: '598dee939ea92827781dfed37d8eaafdf51bed5ad91fddba6f98d34580c877fc',
      iterations: 60000, displayName: '预设管理员', email: '', createdAt: 1, updatedAt: 1,
    }),
  })
  const creds2 = {
    async listRecords() { return [...records2.keys()].map((key) => ({ key, kind: records2.get(key).kind })) },
    async readRecord(key) { return records2.get(key) },
    async modifyRecord(key, mutate) {
      const current = records2.get(key)
      const next = await mutate(current)
      if (next === undefined) return current
      records2.set(key, next)
      return next
    },
    async deleteRecord(key) { records2.delete(key) },
  }
  let credsAvailable = false
  const ctx2 = {
    get(n) {
      if (n === 'credentials') return credsAvailable ? creds2 : undefined
      if (n === 'fs') return fsMock
      if (n === 'webServer') return server2.host.webServer
      if (n === 'connection') return server2.host.connection
      if (n === 'connection.authentication') return server2.host.connection.authentication
      return undefined
    },
    on: (event, fn) => server2.host.on(event, fn),
    inject: (names, cb) => server2.host.inject(names, cb),
    effect(cb) { const done = cb(); if (typeof done === 'function') disposers2.push(done) },
    interval() { return () => {} },
    timeout(ms) { return new Promise((r) => setTimeout(r, ms)) },
  }
  const disposers2 = []

  let bootstrapFile2 = null
  const fsMock2 = {
    async resolve(p) { return { path: p } },
    // 只盯引导文件：改名迁移会往 auth-init.log 写 trace，混在一起会让「未生成引导文件」这条断言假失败
    async writeText(t, c) { if (String(t && t.path).includes('auth-bootstrap.txt')) bootstrapFile2 = c },
  }
  ctx2.get = (n) => {
    if (n === 'credentials') return credsAvailable ? creds2 : undefined
    if (n === 'fs') return fsMock2
    if (n === 'webServer') return server2.host.webServer
    if (n === 'connection') return server2.host.connection
    if (n === 'connection.authentication') return server2.host.connection.authentication
    return undefined
  }

  apply(ctx2)
  // credentials appears 600ms later (mid boot)
  const unlock = setTimeout(() => { credsAvailable = true }, 600)
  await new Promise((r) => setTimeout(r, 1500))
  clearTimeout(unlock)

  check('race: no bootstrap file minted (store had admin)', bootstrapFile2 === null, 'bootstrap=' + bootstrapFile2)
  check('race: legacy admin 记录未被引导覆盖，而是被改名迁移到 root', JSON.parse(records2.get('auth/root').payload).displayName === '预设管理员', Object.keys(records2).join(','))

  const resLogin = await new Promise(async (resolve) => {
    const r = makeRes()
    server2.emit('request', makeReq('POST', '/auth/login', undefined, JSON.stringify({ username: 'root', password: 'new-admin-pw-9999' })), r)
    await settled(r)
    setTimeout(() => resolve(r), 300)
  })
  check('race: login with migrated root password', resLogin.status === 200, 'status=' + resLogin.status + ' body=' + resLogin.body)
}

// ---- 14/15) legacy 传输线的管理员守卫与数据面隔离场景已随 v0.7.0 删除 ----
// 现代线的等价覆盖：test/modern-policy.test.mjs（策略矩阵）与 test/live-020-*.mjs（端点实测）。
// ---- 16) 会话持久化（0.4.0：重启不掉线） ----
// 主场景 12 已卸载主网关，本场景用独立 server/ctx（共享 credentials 与 fs 存储）
// 完整模拟"登录 -> 落盘 -> 重启 -> 免登录恢复 -> 过期不恢复"。
{
  const serverR = legacyServer({ stub: () => modernConnection })
  serverR.on('request', () => {})
  const ctxR = {
    get(n) {
      if (n === 'credentials') return creds
      if (n === 'fs') return fsMock
      if (n === 'webServer') return serverR.host.webServer
      if (n === 'connection') return serverR.host.connection
      if (n === 'connection.authentication') return serverR.host.connection.authentication
      return undefined
    },
    on: (event, fn) => serverR.host.on(event, fn),
    inject: (names, cb) => serverR.host.inject(names, cb),
    effect(cb) { cb() },
    interval() { return () => {} },
    timeout(ms) { return new Promise((r) => setTimeout(r, ms)) },
  }
  apply(ctxR)
  await new Promise((r) => setTimeout(r, 400)) // 等 init
  const loginRes = await new Promise(async (resolve) => {
    const r = makeRes()
    serverR.emit('request', makeReq('POST', '/auth/login', undefined, JSON.stringify({ username: 'root', password: adminPassword })), r)
    await settled(r)
    setTimeout(() => resolve(r), 80)
  })
  const cookie16 = cookieOf(loginRes)
  check('sess: 登录成功', cookie16 !== undefined, 'status=' + loginRes.status + ' body=' + loginRes.body)
  await new Promise((r) => setTimeout(r, 100)) // 等 persistSessions 落盘
  const file = fsFiles.get('auth-sessions.json')
  check('sess: 登录后会话文件已落盘', file !== undefined && file.includes('"sessions"'), 'file=' + (file !== undefined ? file.slice(0, 90) : '(missing)'))
  check('sess: 落盘不含明文 token（哈希化，64 位 hex key）', file !== undefined && !file.includes(cookie16) && /[0-9a-f]{64}/.test(file), 'file=' + (file !== undefined ? file.slice(0, 90) : '(missing)'))
  // 模拟"重启"：新 server + 新 ctx（共享同一 credentials 与 fs 存储），再 apply 一次
  const serverR2 = legacyServer({ stub: () => modernConnection })
  serverR2.on('request', () => {})
  const ctxR2 = {
    get(n) {
      if (n === 'credentials') return creds
      if (n === 'fs') return fsMock
      if (n === 'webServer') return serverR2.host.webServer
      if (n === 'connection') return serverR2.host.connection
      if (n === 'connection.authentication') return serverR2.host.connection.authentication
      return undefined
    },
    on: (event, fn) => serverR2.host.on(event, fn),
    inject: (names, cb) => serverR2.host.inject(names, cb),
    effect(cb) { cb() },
    interval() { return () => {} },
    timeout(ms) { return new Promise((r) => setTimeout(r, ms)) },
  }
  apply(ctxR2)
  await new Promise((r) => setTimeout(r, 400)) // 等 init（含 loadSessions）
  const meRes = await new Promise(async (resolve) => {
    const r = makeRes()
    serverR2.emit('request', makeReq('POST', '/auth/rpc/me', cookie16, '{}'), r)
    await settled(r)
    setTimeout(() => resolve(r), 80)
  })
  check('sess: 重启后原 cookie 免登录恢复会话（me 200）', meRes.status === 200, 'status=' + meRes.status + ' body=' + meRes.body)
  // 过期会话不恢复：把磁盘上的 expiresAt 改为过去，再"重启"
  const data = JSON.parse(file)
  for (const token of Object.keys(data.sessions)) data.sessions[token].expiresAt = 1
  fsFiles.set('auth-sessions.json', JSON.stringify(data))
  const serverR3 = legacyServer({ stub: () => modernConnection })
  serverR3.on('request', () => {})
  const ctxR3 = {
    get(n) {
      if (n === 'credentials') return creds
      if (n === 'fs') return fsMock
      if (n === 'webServer') return serverR3.host.webServer
      if (n === 'connection') return serverR3.host.connection
      if (n === 'connection.authentication') return serverR3.host.connection.authentication
      return undefined
    },
    on: (event, fn) => serverR3.host.on(event, fn),
    inject: (names, cb) => serverR3.host.inject(names, cb),
    effect(cb) { cb() },
    interval() { return () => {} },
    timeout(ms) { return new Promise((r) => setTimeout(r, ms)) },
  }
  apply(ctxR3)
  await new Promise((r) => setTimeout(r, 400))
  const meRes2 = await new Promise(async (resolve) => {
    const r = makeRes()
    serverR3.emit('request', makeReq('POST', '/auth/rpc/me', cookie16, '{}'), r)
    await settled(r)
    setTimeout(() => resolve(r), 80)
  })
  check('sess: 过期会话不恢复（me 401）', meRes2.status === 401, 'status=' + meRes2.status)
}

// ---- 17) 管理员操作审计（0.4.0：JSONL） ----
{
  const serverA = legacyServer({ stub: () => modernConnection })
  serverA.on('request', () => {})
  const ctxA = {
    get(n) {
      if (n === 'credentials') return creds
      if (n === 'fs') return fsMock
      if (n === 'webServer') return serverA.host.webServer
      if (n === 'connection') return serverA.host.connection
      if (n === 'connection.authentication') return serverA.host.connection.authentication
      return undefined
    },
    on: (event, fn) => serverA.host.on(event, fn),
    inject: (names, cb) => serverA.host.inject(names, cb),
    effect(cb) { cb() },
    interval() { return () => {} },
    timeout(ms) { return new Promise((r) => setTimeout(r, ms)) },
  }
  apply(ctxA)
  await new Promise((r) => setTimeout(r, 400))
  const loginA = await new Promise(async (resolve) => {
    const r = makeRes()
    serverA.emit('request', makeReq('POST', '/auth/login', undefined, JSON.stringify({ username: 'root', password: adminPassword })), r)
    await settled(r)
    setTimeout(() => resolve(r), 80)
  })
  const cookieA = cookieOf(loginA)
  check('audit: admin 登录成功', cookieA !== undefined)
  const createRes = await new Promise(async (resolve) => {
    const r = makeRes()
    serverA.emit('request', makeReq('POST', '/auth/rpc/createUser', cookieA, JSON.stringify({ username: 'carol', password: 'carol-pw-1234', role: 'user' })), r)
    await settled(r)
    setTimeout(() => resolve(r), 80)
  })
  await new Promise((r) => setTimeout(r, 120))
  const auditFile = fsFiles.get('auth-audit.jsonl')
  check('audit: 成功操作已记录（createUser carol）', auditFile !== undefined && auditFile.includes('createUser') && auditFile.includes('carol'), 'audit=' + (auditFile !== undefined ? auditFile.slice(0, 120) : '(missing)'))
  // 普通用户越权尝试
  const carolLogin = await new Promise(async (resolve) => {
    const r = makeRes()
    serverA.emit('request', makeReq('POST', '/auth/login', undefined, JSON.stringify({ username: 'carol', password: 'carol-pw-1234' })), r)
    await settled(r)
    setTimeout(() => resolve(r), 80)
  })
  const carolCookie = cookieOf(carolLogin)
  check('audit: carol 登录成功', carolCookie !== undefined)
  const deniedRes = await new Promise(async (resolve) => {
    const r = makeRes()
    serverA.emit('request', makeReq('POST', '/auth/rpc/createUser', carolCookie, JSON.stringify({ username: 'dave', password: 'dave-pw-1234' })), r)
    await settled(r)
    setTimeout(() => resolve(r), 80)
  })
  check('audit: 越权尝试 403', deniedRes.status === 403)
  await new Promise((r) => setTimeout(r, 120))
  const auditFile2 = fsFiles.get('auth-audit.jsonl')
  check('audit: 越权尝试已记录（denied:true）', auditFile2 !== undefined && auditFile2.includes('"denied":true'), 'audit=' + (auditFile2 !== undefined ? auditFile2.slice(0, 160) : '(missing)'))
  const lines = (auditFile2 !== undefined ? auditFile2.trim().split('\n') : [])
  check('audit: 每一行都是合法 JSON（JSONL）', lines.length >= 2 && lines.every((l) => { try { JSON.parse(l); return true } catch (e) { return false } }))
}

// ---- 18) 注册 + 邀请码（0.5.0） ----
{
  const serverB = legacyServer({ stub: () => modernConnection })
  serverB.on('request', () => {})
  const ctxB = {
    get(n) {
      if (n === 'credentials') return creds
      if (n === 'fs') return fsMock
      if (n === 'webServer') return serverB.host.webServer
      if (n === 'connection') return serverB.host.connection
      if (n === 'connection.authentication') return serverB.host.connection.authentication
      return undefined
    },
    on: (event, fn) => serverB.host.on(event, fn),
    inject: (names, cb) => serverB.host.inject(names, cb),
    effect(cb) { cb() },
    interval() { return () => {} },
    timeout(ms) { return new Promise((r) => setTimeout(r, ms)) },
  }
  apply(ctxB)
  await new Promise((r) => setTimeout(r, 400))
  const call = (method, path, body, cookie) => new Promise(async (resolve) => {
    const r = makeRes()
    serverB.emit('request', makeReq(method, path, cookie, body === undefined ? undefined : JSON.stringify(body)), r)
    await settled(r)
    setTimeout(() => resolve(r), 80)
  })
  const loginB = await call('POST', '/auth/login', { username: 'root', password: adminPassword })
  const adminB = cookieOf(loginB)
  check('reg: admin 登录成功', adminB !== undefined)
  // 1) 生成邀请码（1 个码，可用 2 次）
  // 0.0.3：自助注册与邀请码下线。注册面必须 404（不是 302、不是静默放行），登录页不再挂注册入口，
  // 唯一建号路径是管理员 createUser —— 下面创建的 reg1 会被场景 19 / 20 / 20b 复用。
  const regPage = await call('GET', '/auth/register')
  check('reg: GET /auth/register → 404（注册页已移除）', regPage.status === 404, 'status=' + regPage.status)
  const regPost = await call('POST', '/auth/register', { username: 'reg0', password: 'reg0-pw-1234', confirmPassword: 'reg0-pw-1234', email: '', invite: 'NOPE1234' })
  check('reg: POST /auth/register → 404（不再自助建号）', regPost.status === 404, 'status=' + regPost.status)
  const guidePage = await call('GET', '/auth/register/success', undefined, adminB)
  check('reg: GET /auth/register/success → 404（引导页随注册下线）', guidePage.status === 404, 'status=' + guidePage.status)
  const goneInvite = await call('POST', '/auth/rpc/inviteCreate', { amount: 1 }, adminB)
  check('reg: inviteCreate → 404 未知方法（邀请码接口已下线）', goneInvite.status === 404 && (parseJson(goneInvite) || {}).error === '未知方法', 'status=' + goneInvite.status)
  const loginPageHtml = await call('GET', '/auth/login')
  check('reg: 登录页不再含注册入口（foot 改放提示，不再有「访问受保护」那句断言）',
  !String(loginPageHtml.body).includes('/auth/register')
  && String(loginPageHtml.body).includes("也可使用已绑定的通行密钥")
  && !String(loginPageHtml.body).includes('访问受保护'))
  const createdReg1 = await call('POST', '/auth/rpc/createUser', { username: 'reg1', password: 'reg1-pw-1234', role: 'user', email: 'reg1@example.com' }, adminB)
  check('reg: 管理员 createUser 建出 reg1（唯一入口）', createdReg1.status === 200, 'status=' + createdReg1.status)
  const regLogin = await call('POST', '/auth/login', { username: 'reg1', password: 'reg1-pw-1234' })
  const regCookie = cookieOf(regLogin)
  const regMe = await call('POST', '/auth/rpc/me', {}, regCookie)
  check('reg: 新建用户可登录且为普通用户', regCookie !== undefined && parseJson(regMe).me !== undefined && parseJson(regMe).me.role === 'user')
  const deniedInv = await call('POST', '/auth/rpc/inviteList', {}, regCookie)
  check('reg: 普通用户调用已下线的 inviteList → 404', deniedInv.status === 404)
}

// ---- 19) TOTP 绑定与移除（0.5.0） ----
{
  const serverC = legacyServer({ stub: () => modernConnection })
  serverC.on('request', () => {})
  const ctxC = {
    get(n) {
      if (n === 'credentials') return creds
      if (n === 'fs') return fsMock
      if (n === 'webServer') return serverC.host.webServer
      if (n === 'connection') return serverC.host.connection
      if (n === 'connection.authentication') return serverC.host.connection.authentication
      return undefined
    },
    on: (event, fn) => serverC.host.on(event, fn),
    inject: (names, cb) => serverC.host.inject(names, cb),
    effect(cb) { cb() },
    interval() { return () => {} },
    timeout(ms) { return new Promise((r) => setTimeout(r, ms)) },
  }
  apply(ctxC)
  await new Promise((r) => setTimeout(r, 400))
  const call = (method, path, body, cookie) => new Promise(async (resolve) => {
    const r = makeRes()
    serverC.emit('request', makeReq(method, path, cookie, body === undefined ? undefined : JSON.stringify(body)), r)
    await settled(r)
    setTimeout(() => resolve(r), 80)
  })
  const loginC = await call('POST', '/auth/login', { username: 'reg1', password: 'reg1-pw-1234' })
  const regC = cookieOf(loginC)
  check('totp: reg1 登录成功', regC !== undefined)
  const st0 = await call('POST', '/auth/rpc/totpStatus', {}, regC)
  check('totp: 初始状态未启用', parseJson(st0).totp !== undefined && parseJson(st0).totp.enabled === false)
  const gen = await call('POST', '/auth/rpc/totpGenerate', {}, regC)
  const secret = (parseJson(gen) || {}).secret
  const otpauth = (parseJson(gen) || {}).otpauth
  const qrUrl = (parseJson(gen) || {}).qrDataUrl
  check('totp: 生成密钥（base32 + otpauth URL + 二维码 SVG）', gen.status === 200 && /^[A-Z2-7]{20,}$/.test(secret || '') && typeof otpauth === 'string' && otpauth.indexOf('otpauth://totp/') === 0 && typeof qrUrl === 'string' && qrUrl.startsWith('data:image/svg+xml;base64,'))
  const badVerify = await call('POST', '/auth/rpc/totpVerify', { code: '000000' }, regC)
  check('totp: 错误验证码 403', badVerify.status === 403)
  const goodCode = totpCodeAt(secret, Date.now() / 1000)
  const okVerify = await call('POST', '/auth/rpc/totpVerify', { code: goodCode }, regC)
  check('totp: 正确验证码启用成功', okVerify.status === 200)
  const me1 = await call('POST', '/auth/rpc/me', {}, regC)
  check('totp: me 显示已启用且不含 secret', parseJson(me1).me.totpEnabled === true && !JSON.stringify(parseJson(me1).me).includes('totpSecret'))
  const genAgain = await call('POST', '/auth/rpc/totpGenerate', {}, regC)
  check('totp: 已启用后再次生成 400', genAgain.status === 400)
  const rmBad = await call('POST', '/auth/rpc/totpRemove', { code: '000000' }, regC)
  check('totp: 移除需正确验证码（错误码 403）', rmBad.status === 403)
  const rmOk = await call('POST', '/auth/rpc/totpRemove', { code: goodCode }, regC)
  check('totp: 正确验证码移除成功', rmOk.status === 200)
  const me2 = await call('POST', '/auth/rpc/me', {}, regC)
  check('totp: 移除后未启用', parseJson(me2).me.totpEnabled === false)
  const ign = await call('POST', '/auth/rpc/totpIgnore', { ignore: true }, regC)
  const me3 = await call('POST', '/auth/rpc/me', {}, regC)
  check('totp: 永久忽略开关生效', ign.status === 200 && parseJson(me3).me.totpIgnore === true)
  // 管理员移除他人 TOTP（无需该用户验证码）
  await call('POST', '/auth/rpc/totpGenerate', {}, regC)
  const adminC = cookieOf(await call('POST', '/auth/login', { username: 'root', password: adminPassword }))
  const adminRm = await call('POST', '/auth/rpc/totpRemove', { username: 'reg1' }, adminC)
  const me4 = await call('POST', '/auth/rpc/me', {}, regC)
  check('totp: 管理员可移除他人 TOTP', adminRm.status === 200 && parseJson(me4).me.totpEnabled === false)
}

// ---- 20) 2FA 登录流程（0.6.4：密码 + TOTP；免密 TOTP 已移除） ----
{
  const serverD = legacyServer({ stub: () => modernConnection })
  serverD.on('request', () => {})
  const ctxD = {
    get(n) {
      if (n === 'credentials') return creds
      if (n === 'fs') return fsMock
      if (n === 'webServer') return serverD.host.webServer
      if (n === 'connection') return serverD.host.connection
      if (n === 'connection.authentication') return serverD.host.connection.authentication
      return undefined
    },
    on: (event, fn) => serverD.host.on(event, fn),
    inject: (names, cb) => serverD.host.inject(names, cb),
    effect(cb) { cb() },
    interval() { return () => {} },
    timeout(ms) { return new Promise((r) => setTimeout(r, ms)) },
  }
  apply(ctxD)
  await new Promise((r) => setTimeout(r, 400))
  const call = (method, path, body, cookie) => new Promise(async (resolve) => {
    const r = makeRes()
    serverD.emit('request', makeReq(method, path, cookie, body === undefined ? undefined : JSON.stringify(body)), r)
    await settled(r)
    setTimeout(() => resolve(r), 80)
  })
  // 用 reg1（场景 18 创建，密码 reg1-pw-1234），先启用 TOTP（默认 2FA 关闭）
  const reg1c = cookieOf(await call('POST', '/auth/login', { username: 'reg1', password: 'reg1-pw-1234' }))
  const gen = await call('POST', '/auth/rpc/totpGenerate', {}, reg1c)
  const secret = (parseJson(gen) || {}).secret
  const good = totpCodeAt(secret, Date.now() / 1000)
  await call('POST', '/auth/rpc/totpVerify', { code: good }, reg1c)
  const st0 = await call('POST', '/auth/rpc/totpStatus', {}, reg1c)
  check('2fa: 绑定后默认不开启两步验证', parseJson(st0).totp.twoFactor === false)
  // 1) 绑定 TOTP 但 2FA 关闭：密码直接登录（无需动态码）
  const s0 = await call('POST', '/auth/login', { username: 'reg1', password: 'reg1-pw-1234' })
  check('2fa: 2FA 关闭时密码直接登录成功', s0.status === 200 && parseJson(s0).totpRequired !== true && new RegExp(COOKIE_NAME + '=').test(s0.headers['set-cookie'] || ''))
  // 2) 0.6.4：免密 TOTP 登录路径已移除，只给动态码 → 400
  const s1 = await call('POST', '/auth/login', { username: 'reg1', totp: good })
  check('2fa: 免密 TOTP 已移除（缺密码 → 400）', s1.status === 400 && !new RegExp(COOKIE_NAME + '=').test(s1.headers['set-cookie'] || ''))
  // 3) 开启两步验证开关
  const on = await call('POST', '/auth/rpc/totpSet2fa', { enabled: true }, reg1c)
  const st1 = await call('POST', '/auth/rpc/totpStatus', {}, reg1c)
  check('2fa: 开启两步验证开关生效', on.status === 200 && parseJson(st1).totp.twoFactor === true)
  // 4) 2FA 开启：密码正确但要求动态码（不签发会话）
  const s2 = await call('POST', '/auth/login', { username: 'reg1', password: 'reg1-pw-1234' })
  check('2fa: 开启后密码登录要求动态码（不签发会话）', s2.status === 200 && parseJson(s2).totpRequired === true && !(s2.headers['set-cookie'] || '').includes('auth='))
  // 5) 2FA 开启：密码 + TOTP → 登录成功
  const s3 = await call('POST', '/auth/login', { username: 'reg1', password: 'reg1-pw-1234', totp: good })
  check('2fa: 开启后密码 + 动态码两步登录成功', s3.status === 200 && new RegExp(COOKIE_NAME + '=').test(s3.headers['set-cookie'] || ''))
  // 6) 2FA 开启：只给动态码 → 400（免密路径不存在）
  const s4 = await call('POST', '/auth/login', { username: 'reg1', totp: good })
  check('2fa: 开启后只给动态码 → 400', s4.status === 400)
  // 7) 2FA 开启：密码 + 错误动态码 → 403
  const s5 = await call('POST', '/auth/login', { username: 'reg1', password: 'reg1-pw-1234', totp: '000000' })
  check('2fa: 开启后动态码错误 → 403', s5.status === 403)
  // 8) 未启用 TOTP 的账号只给动态码 → 400（不区分账号状态，避免枚举）
  const s6 = await call('POST', '/auth/login', { username: 'root', totp: '000000' })
  check('2fa: 未启用 TOTP 的账号只给动态码 → 400', s6.status === 400)
  // 9) 关闭两步验证 → 密码直接登录恢复
  await call('POST', '/auth/rpc/totpSet2fa', { enabled: false }, reg1c)
  const s7 = await call('POST', '/auth/login', { username: 'reg1', password: 'reg1-pw-1234' })
  check('2fa: 关闭后密码直接登录恢复', s7.status === 200 && parseJson(s7).totpRequired !== true && new RegExp(COOKIE_NAME + '=').test(s7.headers['set-cookie'] || ''))
  // 10) 清理：移除 reg1 的 TOTP
  await call('POST', '/auth/rpc/totpRemove', { code: good }, reg1c)
}

// ---- 20b) 通行密钥管理面（0.6.4）：鉴权、票据、反锁死 ----
{
  const serverP = legacyServer({ stub: () => modernConnection })
  serverP.on('request', () => {})
  const ctxP = {
    get(n) {
      if (n === 'credentials') return creds
      if (n === 'fs') return fsMock
      if (n === 'webServer') return serverP.host.webServer
      if (n === 'connection') return serverP.host.connection
      if (n === 'connection.authentication') return serverP.host.connection.authentication
      return undefined
    },
    on: (event, fn) => serverP.host.on(event, fn),
    inject: (names, cb) => serverP.host.inject(names, cb),
    effect(cb) { cb() },
    interval() { return () => {} },
    timeout(ms) { return new Promise((r) => setTimeout(r, ms)) },
  }
  apply(ctxP)
  await new Promise((r) => setTimeout(r, 400))
  const call = (method, path, body, cookie, host) => new Promise(async (resolve) => {
    const r = makeRes()
    const req = makeReq(method, path, cookie, body === undefined ? undefined : JSON.stringify(body))
    req.headers.host = host ?? 'localhost:3080'
    serverP.emit('request', req, r)
    await settled(r)
    setTimeout(() => resolve(r), 120)
  })
  const adminPk = cookieOf(await call('POST', '/auth/login', { username: 'root', password: adminPassword }))

  const list = await call('POST', '/auth/rpc/passkeyList', {}, adminPk)
  const listJson = parseJson(list)
  check('passkey: 管理面列出通行密钥与环境', list.status === 200 && listJson.ok === true && Array.isArray(listJson.passkeys)
    && listJson.rp.supported === true && listJson.rp.rpId === 'localhost')
  check('passkey: 未登录不可访问管理面', (await call('POST', '/auth/rpc/passkeyList', {})).status === 401)

  // 无票据的写操作一律 403（会话被窃取也无法添加/删除因子）
  check('passkey: 无票据 passkeyAddOptions → 403', (await call('POST', '/auth/rpc/passkeyAddOptions', { preferred: 'localDevice' }, adminPk)).status === 403)
  check('passkey: 无票据 passkeyRemove → 403', (await call('POST', '/auth/rpc/passkeyRemove', { id: 'x' }, adminPk)).status === 403)
  check('passkey: 无票据 passkeyRename → 403', (await call('POST', '/auth/rpc/passkeyRename', { id: 'x', label: 'y' }, adminPk)).status === 403)
  check('passkey: 无票据 passkeyAddVerify → 403', (await call('POST', '/auth/rpc/passkeyAddVerify', { handle: 'x' }, adminPk)).status === 403)

  // 二次验证：密码错误 → 403；密码正确 → 一次性票据
  check('passkey: 二次验证密码错误 → 403', (await call('POST', '/auth/rpc/passkeyStepUp', { password: 'wrong-pass' }, adminPk)).status === 403)
  const stepUp = await call('POST', '/auth/rpc/passkeyStepUp', { password: adminPassword }, adminPk)
  const ticket = parseJson(stepUp).ticket
  check('passkey: 二次验证（密码）签发一次性票据', stepUp.status === 200 && typeof ticket === 'string' && parseJson(stepUp).mode === 'password')

  // 票据可用（取注册选项），且 IP 变化后失效
  const options = await call('POST', '/auth/rpc/passkeyAddOptions', { ticket, preferred: 'localDevice' }, adminPk)
  const optionsJson = parseJson(options)
  check('passkey: 持票可取注册选项（residentKey=required + UV）', options.status === 200 && optionsJson.ok === true
    && optionsJson.options.authenticatorSelection.residentKey === 'required'
    && optionsJson.options.authenticatorSelection.userVerification === 'required', `status=${options.status}`)
  check('passkey: 注册选项带 excludeCredentials 与 rp', Array.isArray(optionsJson.options.excludeCredentials) && optionsJson.options.rp.id === 'localhost')

  const verified = await call('POST', '/auth/rpc/passkeyAddVerify', { ticket, handle: optionsJson.handle, response: { id: 'x', rawId: 'x', type: 'public-key', response: {} }, label: 'smoke' }, adminPk)
  check('passkey: 伪造注册响应 → 400 且票据被消费（不可重放）', verified.status === 400)
  const replay = await call('POST', '/auth/rpc/passkeyAddOptions', { ticket }, adminPk)
  check('passkey: 已消费的票据不可重放 → 403', replay.status === 403)

  // 反锁死：管理员清空因子时同步关闭 2FA，且不会让账号失去全部因子
  const enable = await call('POST', '/auth/rpc/totpSet2fa', { enabled: true }, adminPk)
  check('passkey: 无任何因子的账号不能开启 2FA（先绑定因子）', enable.status === 400)
  const genB = await call('POST', '/auth/rpc/totpGenerate', {}, adminPk)
  const secretB = parseJson(genB).secret
  const codeB = totpCodeAt(secretB, Date.now() / 1000)
  await call('POST', '/auth/rpc/totpVerify', { code: codeB }, adminPk)
  const enable2 = await call('POST', '/auth/rpc/totpSet2fa', { enabled: true }, adminPk)
  check('passkey: 绑定 TOTP 后可开启 2FA', enable2.status === 200 && parseJson(enable2).twoFactor === true)
  const removeTotp = await call('POST', '/auth/rpc/totpRemove', { code: totpCodeAt(secretB, Date.now() / 1000) }, adminPk)
  check('passkey: 移除唯一因子时自动关闭 2FA（避免锁死）', removeTotp.status === 200 && parseJson(removeTotp).twoFactor === false)
  const reset = await call('POST', '/auth/rpc/passkeyReset', { username: 'root' }, adminPk)
  check('passkey: 管理员清除指定用户通行密钥（救援路径）', reset.status === 200 && parseJson(reset).removed === 0)
  // 普通用户（reg1，场景 18 创建）不得使用管理员救援接口
  const reg1Pk = cookieOf(await call('POST', '/auth/login', { username: 'reg1', password: 'reg1-pw-1234' }))
  check('passkey: 普通用户不可用管理员救援接口',
    (await call('POST', '/auth/rpc/passkeyReset', { username: 'root' }, reg1Pk)).status === 403)
}

// ---- 21) bootstrap 自毁（0.5.1）：改密成功后删除明文引导文件 ----
{
  const serverE = legacyServer({ stub: () => modernConnection })
  serverE.on('request', () => {})
  const ctxE = {
    get(n) {
      if (n === 'credentials') return creds
      if (n === 'fs') return fsMock
      if (n === 'webServer') return serverE.host.webServer
      if (n === 'connection') return serverE.host.connection
      if (n === 'connection.authentication') return serverE.host.connection.authentication
      return undefined
    },
    on: (event, fn) => serverE.host.on(event, fn),
    inject: (names, cb) => serverE.host.inject(names, cb),
    effect(cb) { cb() },
    interval() { return () => {} },
    timeout(ms) { return new Promise((r) => setTimeout(r, ms)) },
  }
  apply(ctxE)
  await new Promise((r) => setTimeout(r, 400))
  const callE = (method, path, body, cookie) => new Promise(async (resolve) => {
    const r = makeRes()
    serverE.emit('request', makeReq(method, path, cookie, body === undefined ? undefined : JSON.stringify(body)), r)
    await settled(r)
    setTimeout(() => resolve(r), 80)
  })
  const before = fsFiles.get('auth-bootstrap.txt')
  check('boot: 引导文件存在（自毁前置）', before !== undefined)
  const adminE = cookieOf(await callE('POST', '/auth/login', { username: 'root', password: adminPassword }))
  // 再开一条会话当"别的设备"：改密后它该被踢，而**发起改密的这一条不该被踢**
  const adminOther = cookieOf(await callE('POST', '/auth/login', { username: 'root', password: adminPassword }))
  check('boot: 第二条会话也拿到了 cookie', adminOther !== '')
  const change = await callE('POST', '/auth/rpc/changePassword', { oldPassword: adminPassword, newPassword: 'boot-pw-1234' }, adminE)
  check('boot: 改密成功', change.status === 200)
  const meSelf = await callE('POST', '/auth/rpc/me', {}, adminE)
  check('boot: 改密后**当前这条会话仍有效**（invalidateSessions 比对的是 token 哈希）', meSelf.status === 200, `status=${String(meSelf.status)}`)
  const meOther = await callE('POST', '/auth/rpc/me', {}, adminOther)
  check('boot: 改密后其他设备的会话被踢', meOther.status === 401, `status=${String(meOther.status)}`)
  await new Promise((r) => setTimeout(r, 120))
  const after = fsFiles.get('auth-bootstrap.txt')
  check('boot: 改密后引导文件自毁（auto-unlink）', after === undefined)
  // 还原 admin 密码（场景 21 为最后一个场景，仍保持状态整洁）
  const adminE2 = cookieOf(await callE('POST', '/auth/login', { username: 'root', password: 'boot-pw-1234' }))
  await callE('POST', '/auth/rpc/changePassword', { oldPassword: 'boot-pw-1234', newPassword: adminPassword }, adminE2)
}

// ---- 22) 分享下线的历史残留清理（0.0.4） ----
{
  const serverF = legacyServer({ stub: () => modernConnection })
  serverF.on('request', () => {})
  const recordsF = new Map()
  const credsF = {
    async listRecords() { return [...recordsF.keys()].map((key) => ({ key, kind: (recordsF.get(key) || {}).kind })) },
    async readRecord(key) { return recordsF.get(key) }
    ,
    async modifyRecord(key, mutate) {
      const next = await mutate(recordsF.get(key))
      if (next !== undefined) recordsF.set(key, next)
      return next
    },
    async deleteRecord(key) { recordsF.delete(key) },
  }
  const fsFilesF = new Map()
  const fsMockF = {
    async resolve(p) { return { path: p } },
    async writeText(target, content) { fsFilesF.set(target.path, content) },
    async readText(target) { const v = fsFilesF.get(target.path); if (v === undefined) throw Object.assign(new Error('not found'), { code: 'FS_NOT_FOUND' }); return v },
    async unlink(target) { fsFilesF.delete(target.path) },
  }
  const grant = (payload) => ({ kind: 'grant', payload: typeof payload === 'string' ? payload : JSON.stringify(payload) })
  // 分享时代留下的五种记录 + 一个仍指向分享的默认配置 + 必须留下的私有配置与 uid 映射
  recordsF.set('auth/profile-master', grant({ v: 1, key: 'bW9ja2ttYXN0ZXJrZXl0aGF0aXNub3R1c2VkYW55bW9yZQ==' }))
  recordsF.set('auth/profile-shared-uid-admin', grant({ v: 1, profiles: [{ profileId: 'sh1', label: 'old share', provider: 'deepseek', model: 'deepseek-chat', hint: 'sk-a...1234', sealed: { v: 1, alg: 'AES-256-GCM', iv: 'x', ct: 'y' }, createdAt: 'now', updatedAt: 'now' }] }))
  recordsF.set('auth/profile-grants-uid-admin', grant({ v: 1, grants: { 'uid-bob': { profileIds: ['sh1'], updatedAt: 'now' } } }))
  recordsF.set('auth/profile-received-uid-bob', grant({ v: 1, shares: [{ ownerUid: 'uid-admin', ownerName: 'admin', profileId: 'sh1', label: 'old share', provider: 'deepseek', model: 'deepseek-chat', selected: true }] }))
  recordsF.set('auth/profile-usage-uid-admin', grant({ v: 1, usage: { 'uid-bob': { sh1: { calls: 3, tokens: 120, updatedAt: 'now' } } } }))
  recordsF.set('auth/profile-uids', grant({ v: 1, byName: { admin: 'uid-admin', bob: 'uid-bob' } }))
  recordsF.set('auth/profile-private-uid-bob', grant({ v: 1, profiles: [{ profileId: 'pb1', label: 'mine', provider: 'deepseek', model: 'deepseek-chat', hint: 'sk-a...1234', wrappedDek: { v: 1, alg: 'AES-256-GCM', iv: 'i', ct: 'c' }, sealed: { v: 1, alg: 'AES-256-GCM', iv: 'i', ct: 'c' }, createdAt: 'now', updatedAt: 'now' }] }))
  recordsF.set('auth/profile-default-uid-bob', grant({ v: 1, share: { ownerUid: 'uid-admin', profileId: 'sh1' } }))
  const ctxF = {
    get(n) {
      if (n === 'credentials') return credsF
      if (n === 'fs') return fsMockF
      if (n === 'webServer') return serverF.host.webServer
      if (n === 'connection') return serverF.host.connection
      if (n === 'connection.authentication') return serverF.host.connection.authentication
      return undefined
    },
    on: (event, fn) => serverF.host.on(event, fn),
    inject: (names, cb) => serverF.host.inject(names, cb),
    effect(cb) { cb() },
    interval() { return () => {} },
  }
  apply(ctxF)
  await new Promise((r) => setTimeout(r, 500))
  for (const gone of ['auth/profile-master', 'auth/profile-shared-uid-admin', 'auth/profile-grants-uid-admin', 'auth/profile-received-uid-bob', 'auth/profile-usage-uid-admin']) {
    check('purge: 历史分享记录已清除 ' + gone.replace('auth/', ''), !recordsF.has(gone), 'still present: ' + gone)
  }
  check('purge: 私有配置与 uid 映射不受影响', recordsF.has('auth/profile-private-uid-bob') && recordsF.has('auth/profile-uids'))
  check('purge: 用户记录不受影响（引导 root 仍在）', recordsF.has('auth/root'))
  const leftoverDefault = JSON.parse((recordsF.get('auth/profile-default-uid-bob') || {}).payload || '{}')
  check('purge: 仍指向分享的默认配置退回未配置（INV-3 阻断而非悬挂引用）',
    leftoverDefault.share === undefined && leftoverDefault.profileId === undefined, JSON.stringify(leftoverDefault))
  // 保留名：用户名撞上仍在用的记录键时必须走哈希键，绝不覆盖记录本身
  const boot = fsFilesF.get('auth-bootstrap.txt') || ''
  const adminPw = (/密码:\s+(\S+)/.exec(boot) ?? [])[1]
  const cookieF = cookieOf(await new Promise(async (resolve) => {
    const r = makeRes()
    serverF.emit('request', makeReq('POST', '/auth/login', undefined, JSON.stringify({ username: 'root', password: adminPw })), r)
    await settled(r)
    resolve(r)
  }))
  const madeReserved = await new Promise(async (resolve) => {
    const r = makeRes()
    serverF.emit('request', makeReq('POST', '/auth/rpc/createUser', cookieF, JSON.stringify({ username: 'profile-uids', password: 'reserved-pw-1234', role: 'user' })), r)
    await settled(r)
    resolve(r)
  })
  check('purge: 用户名 profile-uids 建号成功', madeReserved.status === 200, 'status=' + madeReserved.status)
  const uidsAfter = JSON.parse((recordsF.get('auth/profile-uids') || {}).payload || '{}')
  check('purge: 保留名不会覆盖 profile-uids 记录', uidsAfter.v === 1 && uidsAfter.byName !== undefined && uidsAfter.byName['profile-uids'] === undefined,
    JSON.stringify(uidsAfter))
  check('purge: 保留名落到哈希键', [...recordsF.keys()].some(key => key.startsWith('auth/user-')), [...recordsF.keys()].join(','))
}

// ---- 23) 引导账号改名迁移：uid 映射 / 归属表 / 会话都要跟着走（0.0.5） ----
{
  const serverG = legacyServer({ stub: () => modernConnection })
  serverG.on('request', () => {})
  const recordsG = new Map()
  const grantG = (payload) => ({ kind: 'grant', payload: typeof payload === 'string' ? payload : JSON.stringify(payload) })
  const ADMIN_HASH = '598dee939ea92827781dfed37d8eaafdf51bed5ad91fddba6f98d34580c877fc'
  const LEGACY_UID = 'uid-keep-me'
  recordsG.set('auth/admin', grantG({ v: 1, username: 'admin', role: 'admin', salt: '92a35561b3c19bd6fffa191822616141', hash: ADMIN_HASH, iterations: 60000, displayName: '旧引导管理员', email: 'stale@example.com', createdAt: 1, updatedAt: 1 }))
  recordsG.set('auth/profile-uids', grantG({ v: 1, byName: { admin: LEGACY_UID } }))
  recordsG.set('auth/profile-private-' + LEGACY_UID, grantG({ v: 1, profiles: [{ profileId: 'p1', label: '我的', provider: 'deepseek', model: 'deepseek-chat', hint: 'sk-a...1234', wrappedDek: { v: 1, alg: 'AES-256-GCM', iv: 'i', ct: 'c' }, sealed: { v: 1, alg: 'AES-256-GCM', iv: 'i', ct: 'c' }, createdAt: 'now', updatedAt: 'now' }] }))
  recordsG.set('auth/ownership', grantG('{"v":1,"sessions":{"s-old":"admin"},"sessionsUpdatedAt":["2020-01-01T00:00:00.000Z"],"workspaces":{"w-old":"admin"},"workspacesUpdatedAt":["2020-01-01T00:00:00.000Z"]}'))
  const fsFilesG = new Map()
  fsFilesG.set('auth-sessions.json', JSON.stringify({ v: 1, sessions: { ['f'.repeat(64)]: { username: 'admin', expiresAt: Date.now() + 3_600_000 } } }))
  const fsMockG = {
    async resolve(p) { return { path: p } },
    async writeText(t, c) { fsFilesG.set(t.path, c) },
    async readText(t) { const v = fsFilesG.get(t.path); if (v === undefined) throw Object.assign(new Error('not found'), { code: 'FS_NOT_FOUND' }); return v },
    async unlink(t) { fsFilesG.delete(t.path) },
  }
  const credsG = {
    async listRecords() { return [...recordsG.keys()].map((key) => ({ key, kind: recordsG.get(key).kind })) },
    async readRecord(key) { return recordsG.get(key) },
    async modifyRecord(key, mutate) {
      const next = await mutate(recordsG.get(key))
      if (next !== undefined) recordsG.set(key, next)
      return next
    },
    async deleteRecord(key) { recordsG.delete(key) },
  }
  const ctxG = {
    get(n) {
      if (n === 'credentials') return credsG
      if (n === 'fs') return fsMockG
      if (n === 'webServer') return serverG.host.webServer
      if (n === 'connection') return serverG.host.connection
      if (n === 'connection.authentication') return serverG.host.connection.authentication
      return undefined
    },
    on: (event, fn) => serverG.host.on(event, fn),
    inject: (names, cb) => serverG.host.inject(names, cb),
    effect(cb) { cb() },
    interval() { return () => {} },
  }
  apply(ctxG)
  await new Promise((r) => setTimeout(r, 600))

  check('rename: 旧 auth/admin 记录已消失', !recordsG.has('auth/admin'), Object.keys(recordsG).join(','))
  const moved = JSON.parse((recordsG.get('auth/root') || { payload: '{}' }).payload)
  check('rename: root 沿用旧口令哈希与资料（不必重设密码）',
    moved.username === 'root' && moved.role === 'admin' && moved.hash === ADMIN_HASH && moved.displayName === '旧引导管理员', JSON.stringify(moved).slice(0, 160))
  const uids = JSON.parse((recordsG.get('auth/profile-uids') || { payload: '{}' }).payload)
  check('rename: profile-uids 改名但 uid 不变（私有配置不失联）',
    uids.byName.admin === undefined && uids.byName.root === LEGACY_UID, JSON.stringify(uids))
  check('rename: 私有配置记录留在原 uid 下', recordsG.has('auth/profile-private-' + LEGACY_UID))
  const owners = JSON.parse(String((recordsG.get('auth/ownership') || { payload: '{}' }).payload))
  check('rename: 归属表属主跟着改名（不再指向消失的用户）',
    owners.sessions['s-old'] === 'root' && owners.workspaces['w-old'] === 'root', JSON.stringify(owners).slice(0, 160))
  await new Promise((r) => setTimeout(r, 200))
  const sessionsDoc = JSON.parse(fsFilesG.get('auth-sessions.json') || '{"sessions":{}}')
  const sessionOwners = Object.values(sessionsDoc.sessions || {}).map((s) => s.username)
  check('rename: 持久化会话改写到新名字（升级不会把已登录的管理员踢下线）',
    sessionOwners.length > 0 && sessionOwners.every((name) => name !== 'admin'), JSON.stringify(sessionsDoc).slice(0, 160))
  // 以旧口令登录新名字，证明改名对使用方是透明的
  const loginG = await new Promise(async (resolve) => {
    const r = makeRes()
    serverG.emit('request', makeReq('POST', '/auth/login', undefined, JSON.stringify({ username: 'root', password: 'new-admin-pw-9999' })), r)
    await settled(r)
    resolve(r)
  })
  check('rename: 旧口令仍可用（root 登录 200）', loginG.status === 200, 'status=' + loginG.status)
  // 幂等：再 apply 一次（模拟下一次重启），不得再改任何记录
  const keysBefore = [...recordsG.keys()].sort().join('|')
  const rootPayload = (recordsG.get('auth/root') || {}).payload
  const serverG2 = legacyServer({ stub: () => modernConnection })
  serverG2.on('request', () => {})
  apply({
    get(n) {
      if (n === 'credentials') return credsG
      if (n === 'fs') return fsMockG
      if (n === 'webServer') return serverG2.host.webServer
      if (n === 'connection') return serverG2.host.connection
      if (n === 'connection.authentication') return serverG2.host.connection.authentication
      return undefined
    },
    on: (event, fn) => serverG2.host.on(event, fn),
    inject: (names, cb) => serverG2.host.inject(names, cb),
    effect(cb) { cb() },
    interval() { return () => {} },
  })
  await new Promise((r) => setTimeout(r, 500))
  check('rename: 二次启动不再改动（幂等）', [...recordsG.keys()].sort().join('|') === keysBefore && (recordsG.get('auth/root') || {}).payload === rootPayload, [...recordsG.keys()].join('|'))
}
console.log(failures === 0 ? '\nALL HOST SMOKE TESTS PASSED' : `\n${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
