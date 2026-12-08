/**
 * 宿主半区那条 `/edit-message` 命令的接线检查：
 * 登记形状（收不收附件、要不要记正文）与处理器到 `runEdit` 的透传，都是浏览器半区依赖的契约。
 *
 * 这里不起真宿主：只把 `apply` 用到的那几个接缝做成假对象（投影单元、命令表、turn 边界、flush、
 * 附件读取、浏览器 HTTP 载体），
 * 断言"我们向宿主登记了什么、宿主回调时我们做了什么"。落账细节由 edit.test.mjs 与
 * live-session.test.mjs 负责，真机两端由 tests/live/ 负责。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, COMMAND_NAME, PROJECTION_KEY, inject, stateVersion } from '../lib/index.js'
import { ATTACHMENT_ROUTE_PATH } from '../lib/attachment-route.js'
import { DELETE_ROUTE_PATH } from '../lib/session-delete.js'
import { EMPTY_STATE, foldEvent } from '../lib/state.js'

const IMAGE = { attachmentId: 'att-cmd-1', mediaType: 'image/png', bytes: 8, width: 4, height: 4 }
const NEW_IMAGE = { type: 'image', attachment: { attachmentId: 'att-cmd-2', mediaType: 'image/png', bytes: 9, width: 3, height: 3 } }
const NEW_FILE = { type: 'file', attachment: { attachmentId: 'att-cmd-3', name: 'note.md', bytes: 5 } }

function userEvent(seq, text, blocks) {
  return {
    type: 'user/message',
    seq,
    time: 1_000 + seq,
    data: { id: `m${String(seq)}`, role: 'user', source: { kind: 'user' }, content: blocks ?? [{ type: 'text', text }] },
    surfaceOp: 'append',
  }
}

function assistantEvent(seq, text) {
  return {
    type: 'assistant/message',
    seq,
    time: 1_000 + seq,
    data: {
      turn: 1,
      step: 1,
      stream: [],
      message: { id: `a${String(seq)}`, role: 'assistant', content: [{ type: 'text', text }], source: { kind: 'model', provider: 'p', model: 'm' } },
    },
    surfaceOp: 'append',
  }
}

/** 提问 → 模型 → 提问（带一张图）→ 模型。折叠出命令要用的状态与成员表。 */
function fixture() {
  const events = [
    userEvent(1, 'A'),
    assistantEvent(2, 'model A'),
    userEvent(3, 'B', [{ type: 'text', text: 'B' }, { type: 'image', attachment: IMAGE }]),
    assistantEvent(4, 'model B'),
  ]
  let state = EMPTY_STATE
  for (const event of events) state = foldEvent(state, event)
  return { state, nodes: [1, 2, 3, 4] }
}

/**
 * 造一个只实现本插件用到的那几项的假宿主上下文，并记下登记的命令定义与调用轨迹。
 * @param turnOpen - 假装有没收口的回合，用来验命令侧的拒绝路径。
 */
function fakeContext({ turnOpen = false, nodes = fixture().nodes, state = fixture().state } = {}) {
  const appended = []
  const flushed = []
  const followed = []
  // 宿主半区登记过哪些 HTTP 路由、路由又向存储要过哪些引用，都记在这儿供断言。
  const routes = []
  const readStreams = []
  const session = {
    id: 'session-cmd',
    surface: { nodes, replaceGeneration: 0 },
    append(type, data, opts) {
      const event = { type, data, opts, seq: 5 + appended.length, time: 2_000 + appended.length }
      appended.push(event)
      return { seq: event.seq, time: event.time }
    },
  }
  const agent = {
    id: session.id,
    session,
    followup: (message) => {
      followed.push(message)
    },
    inbox: { nextTurn: [], nextStep: [] },
  }
  const effects = []
  const ctx = {
    sessionProjections: {
      register: async (definition) => {
        ctx.projectionDefinition = definition
        return { stateOf: () => state, dispose: async () => {} }
      },
    },
    commands: {
      register(definition) {
        ctx.definition = definition
        return () => {
          ctx.unregistered = true
        }
      },
    },
    agents: { turnBoundaryOf: () => ({ openTurnStartSeq: turnOpen ? 4 : null }) },
    sessions: { flush: async (target) => flushed.push(target) },
    /** 附件存储：那条只读路由靠它把已入库文件的字节流回浏览器（细节由 attachment-route.test.mjs 测）。 */
    attachments: {
      readFileStream(ref) {
        readStreams.push(ref)
        return (async function* () { yield new Uint8Array([7]) })()
      },
    },
    /** 浏览器 HTTP 载体：登记过哪些路由在这里看得见（插件卸载时随 fiber 一起收回）。 */
    webServer: {
      register(route) {
        routes.push(route)
        return () => {
          const at = routes.indexOf(route)
          if (at >= 0) routes.splice(at, 1)
        }
      },
    },
    effect(fn) {
      effects.push(fn)
      return fn()
    },
  }
  return { ctx, agent, session, appended, flushed, followed, effects, routes, readStreams }
}

/** 跑一次 apply，拿到登记的命令定义。 */
async function registered(harnessOptions) {
  const harness = fakeContext(harnessOptions)
  await apply(harness.ctx)
  return { ...harness, definition: harness.ctx.definition }
}

/** 一条假响应：记下状态码、响应头与写出的字节，够断言那条只读路由怎么做响应。 */
function fakeResponse() {
  const chunks = []
  return {
    statusCode: 0,
    headersSent: false,
    headers: {},
    chunks,
    ended: false,
    destroyed: false,
    setHeader(name, value) {
      this.headers[name] = value
    },
    write(chunk) {
      this.headersSent = true
      chunks.push(chunk)
      return true
    },
    end(chunk) {
      if (chunk !== undefined) chunks.push(chunk)
      this.ended = true
    },
    destroy() {
      this.destroyed = true
    },
  }
}

test('登记的命令收附件、不重复记正文、名字与折叠口径一致', async () => {
  const { definition } = await registered()
  assert.equal(definition.name, COMMAND_NAME)
  assert.equal(COMMAND_NAME, 'edit-message')
  assert.equal(definition.recordInput, false, '改后的正文由替换记录自己拥有，命令留痕不再抄一份')
  assert.equal(definition.input.attachments, true, '不声明收附件，宿主就把发送框里的图片/文件整条拒掉')
  assert.match(definition.input.hint, /"seq"/u)
  assert.match(definition.description, /送进 DSH 发送框/u, '命令说明要讲清现在的入口：界面上点编辑是先送进发送框')
})

test('宿主半区登记两条路由：只读取附件字节，以及删掉一条会话', async () => {
  // 两条路由存在的理由都是「宿主没有这个动词」：已入库文件没有 durable→浏览器 的取回接口，
  // 会话更没有删除动词。登记形状是浏览器半区依赖的契约，钉在这里。
  assert.ok(inject.includes('attachments') && inject.includes('webServer'),
    `要用宿主公开能力就得声明这两个服务，实际 inject：${JSON.stringify(inject)}`)
  const { routes, readStreams } = await registered()
  assert.equal(routes.length, 2, '宿主半区应只登记这两条路由')
  assert.equal(ATTACHMENT_ROUTE_PATH, '/session-expand/attachment')
  assert.equal(DELETE_ROUTE_PATH, '/session-expand/delete')
  const byPath = new Map(routes.map((route) => [route.path, route]))
  for (const path of [ATTACHMENT_ROUTE_PATH, DELETE_ROUTE_PATH]) {
    const route = byPath.get(path)
    assert.ok(route !== undefined, `没登记 ${path}`)
    assert.equal(route.kind, 'exact', `${path} 要用 exact 登记，不去抢别人的前缀`)
    assert.equal(route.auth, 'required', `${path} 要让 webServer 先把没鉴权的连接挡在外面`)
    assert.equal(typeof route.handler, 'function')
  }

  const route = byPath.get(ATTACHMENT_ROUTE_PATH)
  const res = fakeResponse()
  await route?.handler({ method: 'GET', url: String(route.path) }, res, {
    principal: { kind: 'owner' },
    signal: new AbortController().signal,
  })
  assert.equal(res.statusCode, 400, '光秃秃一个路径没点名是哪件附件：直接拒，不猜')
  assert.deepEqual(readStreams, [], '参数不合规就不该惊动附件存储')

  // 删除那条只认 POST：拿 GET 去点它得先吃 405，且一次都不该碰存储与会话。
  const deleteRoute = byPath.get(DELETE_ROUTE_PATH)
  const gone = fakeResponse()
  await deleteRoute?.handler({ method: 'GET', url: String(deleteRoute.path) }, gone, {
    principal: { kind: 'owner' },
    signal: new AbortController().signal,
  })
  assert.equal(gone.statusCode, 405, '删除是改状态的动作，不该让 GET 也能触发')
  assert.equal(gone.headers.allow, 'POST')
})

test('处理器：把宿主交来的附件原样写进替换记录，并唤醒模型', async () => {
  const { definition, agent, appended, flushed, followed } = await registered()
  const result = await definition.handler({
    agent,
    rawInput: JSON.stringify({ seq: 3, text: 'B 改后' }),
    attachments: [NEW_IMAGE, NEW_FILE],
    signal: new AbortController().signal,
  })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /已替换这条提问/u)
  assert.equal(result.sourceEventSeq, 5)
  assert.equal(appended.length, 1, '只落一条替换记录')
  assert.deepEqual(appended[0].data.content.map((block) => block.type), ['image', 'image', 'file', 'text'])
  assert.deepEqual(appended[0].data.content[0].attachment, IMAGE, '原消息那张图仍排在最前')
  assert.deepEqual(appended[0].opts.surfaceOp, { op: 'replace', startSeq: 3, endSeq: 4 })
  assert.deepEqual(appended[0].opts.sourceEventSeqs, [3, 4])
  assert.equal(flushed.length, 1)
  assert.equal(followed.length, 1)
})

test('处理器：不带附件的旧调用形状照旧可用（messageId 也能定位）', async () => {
  const { definition, agent, appended } = await registered()
  const result = await definition.handler({
    agent,
    rawInput: JSON.stringify({ messageId: 'm3', text: '只有正文' }),
    attachments: [],
    signal: new AbortController().signal,
  })
  assert.equal(result.kind, 'success')
  assert.deepEqual(appended[0].data.content.map((block) => block.type), ['image', 'text'])
})

test('处理器：正在生成时拒绝，且一条记录都不落', async () => {
  const { definition, agent, appended, followed } = await registered({ turnOpen: true })
  const result = await definition.handler({
    agent,
    rawInput: JSON.stringify({ seq: 3, text: 'x' }),
    attachments: [],
    signal: new AbortController().signal,
  })
  assert.equal(result.kind, 'error')
  assert.match(result.text, /正在生成回复/u)
  assert.deepEqual(appended, [])
  assert.deepEqual(followed, [])
})

test('处理器：调用方取消就立刻拒绝，不去动会话', async () => {
  const { definition, agent, appended } = await registered()
  const controller = new AbortController()
  controller.abort()
  const result = await definition.handler({
    agent,
    rawInput: JSON.stringify({ seq: 3, text: 'x' }),
    attachments: [NEW_IMAGE],
    signal: controller.signal,
  })
  assert.equal(result.kind, 'error')
  assert.match(result.text, /取消/u)
  assert.deepEqual(appended, [])
})

test('投影单元：键、状态版本与折叠口径没被顺手改掉', async () => {
  const harness = fakeContext()
  await apply(harness.ctx)
  const definition = harness.ctx.projectionDefinition
  assert.equal(definition.key, PROJECTION_KEY)
  assert.equal(definition.stateVersion, stateVersion)
  assert.equal(definition.wire.summary, false, '这份读数随会话长度增长，不该塞进会话列表')
  assert.deepEqual(definition.init(undefined, 0), EMPTY_STATE)
})
