/**
 * 宿主半区的接线检查：登记了**哪三条路由**（读附件字节、删会话、改提问）、编辑那条路由怎么守门、
 * 怎么把请求里的附件落成 durable 块、又怎么交给 `runEdit` —— 这些都是浏览器半区依赖的契约。
 *
 * 这一轮从前叫"命令的接线检查"：编辑那时是登记在宿主目录里的一条人机命令 `/edit-message`。
 * 现在它不再登记命令（为什么：图标与本地化标题只有浏览器那侧画得出来，而浏览器的贡献不许与目录行
 * 同名 —— 依据全在 src/edit-route.ts 头注），所以这里钉的是**别再登记回去**：目录里多一行裸的，
 * 菜单就不成样子了。宿主自己那层本来就有 `/compact`，这套替身里没人顶它，合并视图显的仍是宿主那份原文。
 *
 * 这里不起真宿主：只把 `apply` 用到的那几个接缝做成假对象（投影单元、命令表、turn 边界、flush、
 * 附件读取与落库、上传凭据取回、浏览器 HTTP 载体），
 * 断言"我们向宿主登记了什么、宿主回调时我们做了什么"。落账细节由 edit.test.mjs 与
 * live-session.test.mjs 负责，真机两端由 tests/live/ 负责。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, COMMAND_NAME, PROJECTION_KEY, inject, stateVersion } from '../lib/index.js'
import { ATTACHMENT_ROUTE_PATH } from '../lib/attachment-route.js'
import { EDIT_ROUTE_PATH } from '../lib/edit-route.js'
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
 * @param liveAgents - `ctx.agents.list()` 该交出哪些已经活着的 Agent（默认就是那一条假会话）。
 * @param serve - 按服务键取的能力，只有塞进来的这些拿得到（`{compaction: 假引擎}` 才叫装了压缩引擎）。
 * @param shadowThrows - 假装 agent 作用域那个名字已被占掉，遮蔽登记当场抛错。
 */
function fakeContext({
  turnOpen = false, nodes = fixture().nodes, state = fixture().state,
  liveAgents, serve = {}, shadowThrows = false,
} = {}) {
  const appended = []
  const flushed = []
  const followed = []
  // 宿主半区登记过哪些 HTTP 路由、路由又向存储要过哪些引用，都记在这儿供断言。
  const routes = []
  const readStreams = []
  // 编辑这条写路由把请求里的图片交给存储落库时，收进了哪些字节（断言"解码正确、顺序没乱"）。
  const savedImages = []
  // 这一轮新添的四本账：agent 作用域里的遮蔽登记、收回过哪些、订阅了哪些宿主事件、warn 说过什么。
  const scoped = []
  const unwound = []
  const listeners = []
  const warns = []
  const infos = []
  // 宿主全局那层本来就有 /compact（packages/compaction/command-compact/src/index.ts:102-107）：
  // 这套测试里没人去顶它，合并视图显的就该是宿主那份原文。定义带一个可记数的处理器，
  // 万一以后这套替身也要验"借宿主实现"那条路，账就在手边。
  const hostCompactCalls = []
  const commandTable = [{
    name: 'compact',
    description: 'Compact older conversation history',
    definition: {
      name: 'compact',
      description: 'Compact older conversation history',
      handler: (invocation) => {
        hostCompactCalls.push(invocation)
        return { kind: 'success', text: 'Compacted 0 history items.' }
      },
    },
  }]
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
    /**
     * Agent 自己的作用域：`/compact` 那份遮蔽要先在这里开一层 commands 注入才登记得进来
     * （直接读 `agent.ctx.commands` 会被 cordis 的注入闸门挡掉，真机实测过）。
     */
    ctx: {
      inject(names, callback) {
        ctx.injectScopes.push(names)
        callback({
          commands: {
            register(definition) {
              if (shadowThrows) throw new Error('command "compact" is already registered in this scope')
              scoped.push(definition)
              return () => {
                unwound.push(definition.name)
              }
            },
          },
        })
      },
    },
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
      /**
       * 此刻生效那份（全局 + 这个替身里 Agent 作用域的覆盖，近的占名字，
       * packages/core/scope/src/store.ts:201-217）。这套替身只有一个假 Agent，
       * 所以覆盖层不必按 id 分。
       */
      merged: () => {
        const rows = new Map(
          commandTable.map((row) => [row.name, { name: row.name, description: row.description, definition: row.definition }]),
        )
        for (const definition of scoped) rows.set(definition.name, { name: definition.name, description: definition.description, definition })
        return [...rows.values()]
      },
      list: () => ctx.commands.merged().map((row) => ({ name: row.name, description: row.description })),
      find: (agent, name) => ctx.commands.merged().find((row) => row.name === name)?.definition,
    },
    agents: {
      turnBoundaryOf: () => ({ openTurnStartSeq: turnOpen ? 4 : null }),
      /** 已经活着的 Agent：`/compact` 那层要照宿主的写法补一次，不等 `agent/created` 回头通知。 */
      list: () => ctx.liveAgents,
    },
    sessions: {
      flush: async (target) => flushed.push(target),
      /** 「这条会话此刻活着吗」：写路由的 `live` 判据就靠它，与 `agents.list()` 同一份口径。 */
      get: (id) => (ctx.liveAgents.length > 0 && id === session.id ? session : undefined),
    },
    /**
     * 附件存储：那条只读路由靠 `readFileStream` 把已入库文件的字节流回浏览器（细节由
     * attachment-route.test.mjs 测）；编辑这条写路由靠 `saveImages` 把请求里的 base64 图片落成
     * durable 引用 —— 宿主把图片交进命令 handler 之前走的也是这一步
     * （packages/attachment/attachment/src/admission.ts:49-54），插件 API 目录 api-catalog.ts:447。
     */
    attachments: {
      readFileStream(ref) {
        readStreams.push(ref)
        return (async function* () { yield new Uint8Array([7]) })()
      },
      async saveImages(inputs) {
        savedImages.push(...inputs)
        return inputs.map((input, index) => ({
          attachmentId: `att-saved-${String(index + 1)}`,
          mediaType: input.mediaType,
          bytes: 9,
          width: 3,
          height: 3,
        }))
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
    /** 按服务键取能力：只有塞进 `serve` 的那些拿得到，其余一律算"这台装配没装"。 */
    get: (key) => ctx.serve[key],
    /**
     * 动态依赖（本插件用它等压缩引擎）。这套替身里没塞压缩引擎，所以回调一次都不该被叫起来 ——
     * `/compact` 那一层的接线由 tests/compact.test.mjs 专门测。
     */
    inject: (names) => {
      ctx.injectRequests.push(names)
      return () => {}
    },
    logger: {
      warn: (message) => {
        warns.push(message)
      },
      info: (message) => {
        infos.push(message)
      },
    },
    /** 宿主事件订阅（本插件只用 `agent/created`）：记下监听者，测试可以自己派发一次。 */
    on(name, listener, options) {
      const entry = { name, listener, options }
      listeners.push(entry)
      return () => {
        const at = listeners.indexOf(entry)
        if (at >= 0) listeners.splice(at, 1)
      }
    },
    effect(fn) {
      effects.push(fn)
      return fn()
    },
  }
  ctx.serve = serve
  ctx.injectRequests = []
  /** 插件在哪些 Agent 作用域里开了注入层、要的是哪些服务。 */
  ctx.injectScopes = []
  ctx.liveAgents = liveAgents === undefined ? [agent] : liveAgents
  return {
    ctx, agent, session, appended, flushed, followed, effects, routes, readStreams, savedImages,
    scoped, unwound, listeners, warns, infos, commandTable,
  }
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

/**
 * 一条假请求：`readBody` 是按异步可迭代把 req 读成文本的（src/route-http.ts），
 * 方法与小写头名都按 Node 的口径给。`origin` 与 `host` 默认配成同源，
 * 这样"改提问"那条路的每一段守门都能单独试到。
 */
function fakeRequest({
  method = 'POST',
  origin = 'http://10.100.1.2:3180',
  host = '10.100.1.2:3180',
  body = '',
} = {}) {
  return {
    method,
    headers: { origin, host },
    async *[Symbol.asyncIterator]() { yield body },
  }
}

/** 本人连接那一份 peer 外壳；非本人的场合由测试自己换成别的 principal。 */
const OWNER = { principal: { kind: 'owner' } }

/** 一次编辑的请求体：`args` 就是当年送进命令行的那一段 JSON 文本，一字没改。 */
function editBody(args, attachments) {
  return JSON.stringify({
    sessionId: 'session-cmd',
    args,
    ...(attachments === undefined ? {} : { attachments }),
  })
}

/** 上传凭据取回那台服务：只认 'receipt-1'，指向 NEW_FILE 那份引用（宿主那一步的同款形状）。 */
const FILE_UPLOADS = {
  resolve: (agent, receiptId) => (
    receiptId === 'receipt-1' ? { type: 'file', attachment: NEW_FILE.attachment } : undefined
  ),
}

/** 规范 base64 的一张假图：字节要原样进到存储，不能重新编码一遍。 */
const PNG_BYTES = Buffer.from('abcdefgh')
const WIRE_IMAGE = { type: 'image', mediaType: 'image/png', data: PNG_BYTES.toString('base64'), name: 'a.png' }
const WIRE_FILE = { type: 'file', receiptId: 'receipt-1' }

/** 取那条改提问的路由。 */
const editRouteOf = (routes) => routes.find((item) => item.path === EDIT_ROUTE_PATH)

test('编辑不再登记成宿主目录里的命令：登记的是三条路由', async () => {
  const { definition, routes } = await registered()
  assert.equal(definition, undefined,
    '全局那层不该再登记编辑命令：目录行画不出图标与本地化标题，菜单里就会多一行裸的（依据见 src/edit-route.ts 头注）')
  assert.equal(routes.length, 3, '读附件字节、删会话、改提问，就这三条')
  assert.equal(EDIT_ROUTE_PATH, '/session-expand/edit')
  const byPath = new Map(routes.map((route) => [route.path, route]))
  for (const path of [ATTACHMENT_ROUTE_PATH, DELETE_ROUTE_PATH, EDIT_ROUTE_PATH]) {
    const route = byPath.get(path)
    assert.ok(route !== undefined, `没登记 ${path}`)
    assert.equal(route.kind, 'exact', `${path} 要用 exact 登记，不去抢别人的前缀`)
    assert.equal(route.auth, 'required', `${path} 要让 webServer 先把没鉴权的连接挡在外面`)
    assert.equal(typeof route.handler, 'function')
  }
  // 目录行撤了，旧名字还剩一件事：折叠靠它认出**旧日志里**那对命令留痕，界面继续把那行收起。
  assert.equal(COMMAND_NAME, 'edit-message')
})

test('改提问这条路由的守门：方法、来路、身份、请求体，一层不通就到此为止', async () => {
  const { routes, appended, flushed } = await registered()
  const route = editRouteOf(routes)
  const ask = async (req, peer) => {
    const res = fakeResponse()
    await route?.handler(req, res, peer)
    return res
  }
  const get = await ask(fakeRequest({ method: 'GET', body: editBody('{"seq":3,"text":"x"}') }), OWNER)
  assert.equal(get.statusCode, 405, '编辑是改状态的动作，不该让 GET 也能触发')
  assert.equal(get.headers.allow, 'POST')
  const cross = await ask(
    fakeRequest({ origin: 'http://elsewhere.example', body: editBody('{"seq":3,"text":"x"}') }),
    OWNER,
  )
  assert.equal(cross.statusCode, 403)
  assert.match(String(cross.chunks.at(-1)), /"code":"forbidden"/u, '跨源与非本人都回同一个码：界面上本来就是一句话')
  const stranger = await ask(fakeRequest({ body: editBody('{"seq":3,"text":"x"}') }), { principal: { kind: 'reader' } })
  assert.equal(stranger.statusCode, 403)
  const junk = await ask(fakeRequest({ body: 'not json' }), OWNER)
  assert.equal(junk.statusCode, 400)
  assert.match(String(junk.chunks.at(-1)), /"code":"body_invalid"/u)
  assert.deepEqual(appended, [], '守门没过就不该动过会话日志')
  assert.deepEqual(flushed, [], '更不该 flush')
})

test('改提问：把请求里的图片与文件落成 durable 块，写进替换记录并唤醒模型', async () => {
  const box = await registered({ serve: { fileUploads: FILE_UPLOADS } })
  const { routes, appended, flushed, followed, savedImages, warns } = box
  const res = fakeResponse()
  await editRouteOf(routes)?.handler(
    fakeRequest({ body: editBody('{"seq":3,"text":"B 改后"}', [WIRE_IMAGE, WIRE_FILE]) }),
    res,
    OWNER,
  )
  assert.deepEqual(JSON.parse(String(res.chunks.at(-1))), { ok: true, seq: 5, replacedSeq: 3, rolledBack: 1 })
  assert.equal(savedImages.length, 1, '新图先落库')
  assert.equal(savedImages[0]?.name, 'a.png')
  assert.equal(Buffer.from(savedImages[0]?.data ?? new Uint8Array()).toString('base64'),
    PNG_BYTES.toString('base64'), '字节原样送进存储，不重新编码一遍')
  assert.equal(appended.length, 1, '只落一条替换记录')
  assert.deepEqual(appended[0].data.content.map((block) => block.type), ['image', 'image', 'file', 'text'],
    '块序照宿主发送框口径：原附件 → 新附件 → 正文')
  assert.deepEqual(appended[0].data.content[0].attachment, IMAGE, '原消息那张图仍排在最前')
  assert.equal(appended[0].data.content[1].attachment.attachmentId, 'att-saved-1', '新图用的是落库后的引用')
  assert.deepEqual(appended[0].data.content[2].attachment, NEW_FILE.attachment, '文件按上传凭据取回引用')
  assert.deepEqual(appended[0].opts.surfaceOp, { op: 'replace', startSeq: 3, endSeq: 4 })
  assert.deepEqual(appended[0].opts.sourceEventSeqs, [3, 4])
  assert.equal(flushed.length, 1)
  assert.equal(followed.length, 1)
  assert.deepEqual(warns.filter((line) => line.includes('attachment')), [], '收成样了就不该有附件的抱怨')
})

test('改提问：不带附件的旧调用形状照旧可用（messageId 也能定位）', async () => {
  const { routes, appended } = await registered()
  const res = fakeResponse()
  await editRouteOf(routes)?.handler(fakeRequest({ body: editBody('{"messageId":"m3","text":"只有正文"}') }), res, OWNER)
  assert.equal(JSON.parse(String(res.chunks.at(-1))).ok, true)
  assert.deepEqual(appended[0].data.content.map((block) => block.type), ['image', 'text'])
})

test('改提问：那边只回码不回文案，正在生成时回 busy，一条记录都不落', async () => {
  const { routes, appended, followed } = await registered({ turnOpen: true })
  const res = fakeResponse()
  await editRouteOf(routes)?.handler(fakeRequest({ body: editBody('{"seq":3,"text":"x"}') }), res, OWNER)
  assert.equal(res.statusCode, 200, '编辑本身不答应是会话状态问题，不是调用方写错了请求')
  assert.deepEqual(JSON.parse(String(res.chunks.at(-1))), { ok: false, code: 'busy' },
    '话不在宿主半区说：界面按码取当前语言那一句')
  assert.deepEqual(appended, [])
  assert.deepEqual(followed, [])
})

test('改提问：这条会话不在进程里就回 session_gone，且不惊动附件存储', async () => {
  const { routes, appended, savedImages } = await registered({ liveAgents: [], serve: { fileUploads: FILE_UPLOADS } })
  const res = fakeResponse()
  await editRouteOf(routes)?.handler(
    fakeRequest({ body: editBody('{"seq":3,"text":"x"}', [WIRE_IMAGE]) }), res, OWNER,
  )
  assert.deepEqual(JSON.parse(String(res.chunks.at(-1))), { ok: false, code: 'session_gone' })
  assert.deepEqual(appended, [])
  assert.deepEqual(savedImages, [], '会话都不在了，别先把图片落库留下孤儿字节')
})

test('改提问：附件收不下就回 attachment_invalid，细节进日志而不给用户编话', async () => {
  // 两种 HTTP 位置、同一个码：请求里**形状**就不对是调用方写错了（400），
  // 形状对但收不下（凭据不认、字节不规范）是这次编辑没成（200 + 码）——界面上都是同一句话。
  const cases = [
    ['认不出的上传凭据', [{ type: 'file', receiptId: 'receipt-404' }], 200],
    ['base64 不规范', [{ type: 'image', mediaType: 'image/png', data: 'a' }], 200],
    ['图片类型不在宿主那四种里', [{ type: 'image', mediaType: 'image/tiff', data: 'AAAAAAAA' }], 400],
    ['形状根本不是对象', ['nope'], 400],
  ]
  for (const [name, attachments, status] of cases) {
    const { routes, appended, warns } = await registered({ serve: { fileUploads: FILE_UPLOADS } })
    const res = fakeResponse()
    await editRouteOf(routes)?.handler(
      fakeRequest({ body: editBody('{"seq":3,"text":"x"}', attachments) }), res, OWNER,
    )
    assert.equal(res.statusCode, status, name)
    assert.deepEqual(JSON.parse(String(res.chunks.at(-1))), { ok: false, code: 'attachment_invalid' }, name)
    assert.deepEqual(appended, [], name + '：附件没收下就不该落半条记录')
    assert.ok(warns.some((line) => /attachment_invalid|附件/u.test(line)), name + '：为什么收不下要能在日志里查到')
  }
  // 这台装配没装上传服务：带文件的编辑如实拒，但带图片的照样能成（可选依赖的口径）。
  const plain = await registered()
  const imageOnly = fakeResponse()
  await editRouteOf(plain.routes)?.handler(
    fakeRequest({ body: editBody('{"seq":3,"text":"x"}', [WIRE_IMAGE]) }), imageOnly, OWNER,
  )
  assert.equal(JSON.parse(String(imageOnly.chunks.at(-1))).ok, true, '没装 fileUploads 不影响图片')
  const fileOnly = fakeResponse()
  await editRouteOf(plain.routes)?.handler(
    fakeRequest({ body: editBody('{"seq":3,"text":"x"}', [WIRE_FILE]) }), fileOnly, OWNER,
  )
  assert.deepEqual(JSON.parse(String(fileOnly.chunks.at(-1))), { ok: false, code: 'attachment_invalid' })
})

test('改提问：关掉浏览器不等于取消这次编辑', async () => {
  // 换通道换来的这条**行为差别**要钉住：从前命令那层是拿"发起它的那次请求"的 signal 跑的，
  // 断连就把编辑砍在半路 —— 与压缩那次是同一个毛病（见 src/compact.ts 与 src/index.ts 头注）。
  // 这条路由不接那个 signal：peer.signal 已经 abort 也要把编辑做完。
  const { routes, appended } = await registered()
  const controller = new AbortController()
  controller.abort()
  const res = fakeResponse()
  await editRouteOf(routes)?.handler(fakeRequest({ body: editBody('{"seq":3,"text":"x"}') }), res, {
    principal: { kind: 'owner' },
    signal: controller.signal,
  })
  assert.equal(JSON.parse(String(res.chunks.at(-1))).ok, true)
  assert.equal(appended.length, 1, '断连的那一下照样落账')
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
