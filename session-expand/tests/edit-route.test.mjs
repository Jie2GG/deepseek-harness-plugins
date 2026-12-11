/**
 * `src/edit-route.ts` 这条写路由自己的离线判据：解析与守门，全在假 deps 上跑，不碰宿主。
 *
 * 与 tests/command.test.mjs 的分工：那边验的是"插件向宿主登记了什么、真跑起来怎么落账"
 * （假宿主全套），这里只验这条路由的**门面**：只接 POST、认同源、认本人、有界请求体、
 * 入参形状、以及答复里**只有码没有句子**。路由的动机与全部依据写在 src/edit-route.ts 头注。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  EDIT_ROUTE_CODES, EDIT_ROUTE_PATH, editHandler, parseEditRequest,
} from '../lib/edit-route.js'

/** 一条假请求：`readBody` 按异步可迭代读 req，头名按 Node 的口径小写。 */
function request({
  method = 'POST',
  origin = 'http://10.100.1.2:3180',
  host = '10.100.1.2:3180',
  body = '{"sessionId":"session-1","args":"{\\"seq\\":3,\\"text\\":\\"x\\"}"}',
} = {}) {
  return {
    method,
    headers: { origin, host },
    async *[Symbol.asyncIterator]() { yield body },
  }
}

/** 一条假响应：记下状态码、头与写出的字节。 */
function response() {
  const chunks = []
  return {
    statusCode: 0,
    headers: {},
    chunks,
    setHeader(name, value) { this.headers[name] = value },
    write(chunk) { chunks.push(chunk); return true },
    end(chunk) { if (chunk !== undefined) chunks.push(chunk) },
  }
}

/** 假 deps：记下被叫了几次、带进去什么。 */
function harness({ live = true, apply } = {}) {
  const calls = []
  const warns = []
  const deps = {
    live: (sessionId) => { calls.push({ kind: 'live', sessionId }); return live },
    apply: async (sessionId, req, attachments) => {
      calls.push({ kind: 'apply', sessionId, req, attachments })
      return apply === undefined ? { ok: true, seq: 9, replacedSeq: 3, rolledBack: 2 } : apply(sessionId, req, attachments)
    },
    warn: (message) => { warns.push(message) },
  }
  const handler = editHandler(deps)
  /** 跑一次并回响应。 */
  const ask = async (req, peer = { principal: { kind: 'owner' } }) => {
    const res = response()
    await handler(req, res, peer)
    return { res, json: () => JSON.parse(String(res.chunks.at(-1))) }
  }
  return { deps, calls, warns, ask }
}

const OWNER = { principal: { kind: 'owner' } }

test('路径就钉在这条插件自己的前缀下', () => {
  assert.equal(EDIT_ROUTE_PATH, '/session-expand/edit')
})

test('解析：args 就是当年那段命令行 JSON，十个拒绝码由 parseRequest 一处说了算', () => {
  const ok = parseEditRequest('{"sessionId":"session-1","args":"{\\"seq\\":3,\\"text\\":\\"新问法\\"}"}')
  assert.equal(ok.ok, true)
  if (ok.ok) assert.deepEqual(ok.request, { seq: 3, text: '新问法' })
  // 命令侧那十条里挑两条：码原样上到路由层，界面上才换得出那句话
  const empty = parseEditRequest('{"sessionId":"session-1","args":""}')
  assert.deepEqual(empty, { ok: false, code: 'missing_text' })
  const junk = parseEditRequest('{"sessionId":"session-1","args":"{not json"}')
  assert.deepEqual(junk, { ok: false, code: 'invalid_json' })
  const keep = parseEditRequest('{"sessionId":"session-1","args":"{\\"seq\\":3,\\"text\\":\\"x\\",\\"keepAttachments\\":\\"all\\"}"}')
  assert.deepEqual(keep, { ok: false, code: 'invalid_keep' })
})

test('解析：外壳不成形一律 body_invalid，绝不猜', () => {
  for (const body of ['', '  ', 'not json', '[]', 'null', '"session-1"', '{}', '{"sessionId":""}',
    '{"args":"{}"}', '{"sessionId":"session-1"}', '{"sessionId":7,"args":"{}"}',
    '{"sessionId":"session-1","args":{}}', `{"sessionId":"${'x'.repeat(300)}","args":"{}"}`]) {
    assert.deepEqual(parseEditRequest(body), { ok: false, code: 'body_invalid' }, body)
  }
})

test('解析：附件清单的形状在这一层就把关，码是 attachment_invalid', () => {
  const cases = [
    ['没有 attachments 就是空清单', undefined, (parsed) => parsed.ok === true && parsed.attachments.length === 0],
    ['空清单合法（这次一个原附件都不带）', [], (parsed) => parsed.ok === true],
    ['图片齐形', [{ type: 'image', mediaType: 'image/png', data: 'AAAA' }], (parsed) => parsed.ok === true],
    ['图片可以有名', [{ type: 'image', mediaType: 'image/jpeg', data: 'AAAA', name: 'a.jpg' }], (parsed) => parsed.ok === true],
    ['文件只给凭据', [{ type: 'file', receiptId: 'r-1' }], (parsed) => parsed.ok === true],
    ['类型不认识', [{ type: 'audio', data: 'AAAA' }], (parsed) => parsed.ok === false && parsed.code === 'attachment_invalid'],
    ['图片类型不在宿主那四种里', [{ type: 'image', mediaType: 'image/tiff', data: 'AAAA' }], (parsed) => parsed.ok === false && parsed.code === 'attachment_invalid'],
    ['图片少了 data', [{ type: 'image', mediaType: 'image/png' }], (parsed) => parsed.ok === false && parsed.code === 'attachment_invalid'],
    ['图片 data 是空串', [{ type: 'image', mediaType: 'image/png', data: '' }], (parsed) => parsed.ok === false && parsed.code === 'attachment_invalid'],
    ['凭据是空串', [{ type: 'file', receiptId: '' }], (parsed) => parsed.ok === false && parsed.code === 'attachment_invalid'],
    ['项不是对象', ['a file'], (parsed) => parsed.ok === false && parsed.code === 'attachment_invalid'],
    ['不是数组', { type: 'file', receiptId: 'r-1' }, (parsed) => parsed.ok === false && parsed.code === 'attachment_invalid'],
  ]
  for (const [name, attachments, judge] of cases) {
    const body = JSON.stringify({
      sessionId: 'session-1',
      args: '{"seq":3,"text":"x"}',
      ...(attachments === undefined ? {} : { attachments }),
    })
    const parsed = parseEditRequest(body)
    assert.ok(judge(parsed), name + '：' + JSON.stringify(parsed))
  }
  // 一次别带太多个：粗闸在路由层，真正的体量由入库那一步判（src/edit-route.ts 的 MAX_BODY_LENGTH 注释）
  const many = Array.from({ length: 17 }, (unused, index) => ({ type: 'file', receiptId: `r-${String(index)}` }))
  assert.deepEqual(
    parseEditRequest(JSON.stringify({ sessionId: 'session-1', args: '{"seq":3,"text":"x"}', attachments: many })),
    { ok: false, code: 'attachment_invalid' },
  )
})

test('守门：非 POST 吃 405 并留下 allow，且不读请求体', async () => {
  const box = harness()
  const { res } = await box.ask(request({ method: 'GET' }))
  assert.equal(res.statusCode, 405)
  assert.equal(res.headers.allow, 'POST')
  assert.deepEqual(box.calls, [], '方法都不对，不该去问会话在不在')
})

test('守门：跨源与非本人都回 403 + forbidden，且日志把两种原因分开点名', async () => {
  const cross = harness()
  const crossRes = await cross.ask(request({ origin: 'http://elsewhere.example' }))
  assert.equal(crossRes.res.statusCode, 403)
  assert.deepEqual(crossRes.json(), { ok: false, code: 'forbidden' })
  assert.ok(cross.warns.some((line) => line.includes('cross-origin')), '为什么挡要查得到')
  const stranger = harness()
  const strangerRes = await stranger.ask(request(), { principal: { kind: 'reader' } })
  assert.equal(strangerRes.res.statusCode, 403)
  assert.ok(stranger.warns.some((line) => line.includes('owner')), '非本人与跨源是两件事，日志里别混')
  assert.deepEqual(stranger.calls, [], '身份不对就别去动会话')
})

test('守门：请求体超限回 400 + body_invalid，细节进日志', async () => {
  const box = harness()
  const { res, json } = await box.ask(request({ body: 'x'.repeat(33 * 1024 * 1024) }))
  assert.equal(res.statusCode, 400)
  assert.deepEqual(json(), { ok: false, code: 'body_invalid' })
  assert.ok(box.warns.some((line) => line.includes('body_invalid') || line.includes('请求体')), '超限的原因要留得下')
})

test('回执：成功就三个序号，拒绝就一个码，句子一律不在这里', async () => {
  const ok = harness()
  const okRes = await ok.ask(request())
  assert.deepEqual(okRes.json(), { ok: true, seq: 9, replacedSeq: 3, rolledBack: 2 })
  assert.equal(okRes.res.statusCode, 200)
  const refused = harness({ apply: async () => ({ ok: false, code: 'not_found' }) })
  assert.deepEqual((await refused.ask(request())).json(), { ok: false, code: 'not_found' })
  for (const key of Object.keys((await refused.ask(request())).json())) {
    assert.notEqual(key, 'text', '回给浏览器的东西里不该有一句现成的话')
  }
})

test('会话不在进程里：先问 live，再谈 apply', async () => {
  const box = harness({ live: false })
  const { res, json } = await box.ask(request())
  assert.equal(res.statusCode, 200, '这不是调用方写错了请求')
  assert.deepEqual(json(), { ok: false, code: 'session_gone' })
  assert.ok(box.calls.every((call) => call.kind !== 'apply'), '会话都不在了还改什么')
})

test('apply 出意外：回 200 + internal_failed，细节进日志，不把异常扔给宿主', async () => {
  const box = harness({ apply: async () => { throw new Error('engine exploded') } })
  const { res, json } = await box.ask(request())
  assert.equal(res.statusCode, 200)
  assert.deepEqual(json(), { ok: false, code: 'internal_failed' })
  assert.ok(box.warns.includes('engine exploded'))
})

test('apply 拿到的是解析好的入参与原样的附件清单（路由不做二次加工）', async () => {
  const box = harness()
  const body = JSON.stringify({
    sessionId: 'session-9',
    args: '{"seq":3,"text":"新问法","keepAttachments":[]}',
    attachments: [{ type: 'image', mediaType: 'image/png', data: 'AAAA' }, { type: 'file', receiptId: 'r-1' }],
  })
  await box.ask(request({ body }))
  const applied = box.calls.find((call) => call.kind === 'apply')
  assert.equal(applied?.sessionId, 'session-9')
  assert.deepEqual(applied?.req, { seq: 3, text: '新问法', keepAttachments: [] })
  assert.equal(applied?.attachments.length, 2)
  assert.equal(applied?.attachments[1].receiptId, 'r-1', '凭据原样交出去：怎么落成块是宿主半区那一步的事')
})

test('这份码表就是浏览器那侧的对照底本：十四项、无重复、顺序稳定', () => {
  assert.equal(EDIT_ROUTE_CODES.length, 15)
  assert.equal(new Set(EDIT_ROUTE_CODES).size, EDIT_ROUTE_CODES.length, '同一个码不该出现两次')
  assert.deepEqual(EDIT_ROUTE_CODES.slice(0, 10), [
    'invalid_json', 'missing_text', 'empty_text', 'busy', 'queued', 'not_found', 'rolled_back',
    'not_editable', 'empty_surface', 'invalid_keep',
  ], '编辑自己的十条在前，顺序与 EditRefusalCode 一致')
  assert.deepEqual(EDIT_ROUTE_CODES.slice(10), ['forbidden', 'body_invalid', 'attachment_invalid', 'session_gone', 'internal_failed'])
})
