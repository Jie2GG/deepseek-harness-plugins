/**
 * 宿主半区「删除会话」这条通道的离线检查：守门、算树、验路径、删盘与收尾的先后。
 *
 * 这一层不需要真宿主：把用到的几样接缝做成假对象（会话清单、谁活着、停活与问活、
 * 盘上两个动作），断言"什么时候坚决不删、什么时候才真删、删完收尾怎么降级"。
 * 之所以要钉得这么死：这版 DSH 没有删除会话这个动词，插件是自己动手删目录的——
 * 一次误判就把用户几小时的记录弄没了，所以「不合格就不许碰盘」必须是可回归的检查。
 * 另外钉住一条实测到的边界：**活着的会话整单拒**，而且这一步排在"请它停活"之前，
 * 免得没删成还顺手把用户正在用的会话弄成半死。
 *
 * 真实两端由 tests/live/ 负责：接口侧 tests/live/api-e2e.mjs，界面侧 tests/live/browser-e2e.mjs。
 * 跑法：`pnpm test`（先 build 再 node --test）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DELETE_ROUTE_PATH, artifactDirOf, buildDeleteTree, deleteHandler, deleteSession,
  encodeSegment, parseDeleteRequest,
} from '../lib/session-delete.js'
// 同源判定住在两条写路由共用的外壳里（src/route-http.ts），这里照真实出处取。
import { sameOrigin } from '../lib/route-http.js'

const ID = 'session-11111111-1111-1111-1111-111111111111'
const CHILD = 'session-22222222-2222-2222-2222-222222222222'
const GRAND = 'session-33333333-3333-3333-3333-333333333333'
const SIBLING = 'session-44444444-4444-4444-4444-444444444444'
/** 旁路对话（side 分叉）：带着 parentSession 指回母会话，但 origin 是 'side'，不是子智能体。 */
const FORK_SIDE = 'session-55555555-5555-5555-5555-555555555555'
/** 普通分叉：宿主连 parentSession 都不写，只写 isSeeded（api/session-controller/src/commands.ts:305-307）。 */
const FORK_PLAIN = 'session-66666666-6666-6666-6666-666666666666'
const OTHER = 'session-99999999-9999-9999-9999-999999999999'

/** 一条普通会话的快照，形状照宿主 `sessionPersistence.list()` 的返回项。 */
function snapshot(id, extra = {}) {
  return {
    header: { id, cwd: 'D:\\work', ...extra.header },
    location: { kind: 'jsonl', path: `D:\\home\\sessions\\--D-work--\\${id}\\session.v4.jsonl.zstd`, ...extra.location },
  }
}
/** 把 location 摘掉：宿主对未落库的空白会话就是这么返回的。 */
function blank(id) {
  return { header: { id, cwd: 'D:\\work' } }
}

/** 每个 id 都有一个真目录的默认盘上形状。 */
const DIRS = {
  [ID]: { symbolic: false, directory: true },
  [CHILD]: { symbolic: false, directory: true },
  [GRAND]: { symbolic: false, directory: true },
}

const TREE = [
  snapshot(ID),
  snapshot(CHILD, { header: { origin: 'subagent', parentSession: ID } }),
  snapshot(GRAND, { header: { origin: 'subagent', parentSession: CHILD } }),
  snapshot(SIBLING, { header: { origin: 'subagent', parentSession: OTHER } }),
]

/**
 * 母会话 + 它名下的两条子智能体，再加上**两种分叉**：side 分叉带 `parentSession`（指回母会话）、
 * 普通分叉连 `parentSession` 都不带。删母会话只该带走那两条子智能体，一条分叉都不该被吃掉——
 * 这份清单钉的就是"哪天别把判据松成只看 parentSession"（分叉是独立会话）。
 */
const WITH_FORKS = [
  ...TREE,
  snapshot(FORK_SIDE, { header: { origin: 'side', parentSession: ID, isSeeded: true } }),
  snapshot(FORK_PLAIN, { header: { isSeeded: true } }),
]

/**
 * 造一台假宿主：谁活着、谁在跑、盘上有哪些目录，全由调用方点。
 * 每个动作都记下轨迹，断言就看这些轨迹——尤其是"拒绝的时候有没有真的什么都没做"。
 * @param options.stopKeepsRunning - 请了停活但停不下来，用来验 `busy` 那一条。
 */
function fakeEngine({
  snapshots = [], live = [], running = [], dirs = {}, missing = [],
  removeThrows = null, statAfter = null, listThrows = null, activity = [], stopKeepsRunning = false,
  /** 有没有给那一步退场能力（用户已授权借，但装配上仍可缺席），以及它送不送得走。 */
  withRetire = false, retireOk = true,
} = {}) {
  const calls = {
    stop: [], activity: [], retire: [], removeDir: [], inspect: [], detach: [], unarchive: [], unpin: [], wait: [],
  }
  const gone = new Set()
  const liveSet = new Set(live)
  const runningSet = new Set(running)
  /** 哪几个收尾动词要假装失败：detach / unarchive / unpin。 */
  const registryThrows = new Set(missing ?? [])
  return {
    calls,
    deps: {
      persistence: {
        async list() {
          if (listThrows !== null) throw new Error(listThrows)
          return snapshots
        },
        async stat(id) {
          if (statAfter !== null && statAfter.includes(id)) return snapshot(id)
          return gone.has(id) ? undefined : (snapshots.find((item) => item?.header?.id === id) ?? undefined)
        },
      },
      registry: {
        list: () => [
          {
            id: 'workspace-1',
            // 账本里列着根、它的两条子会话，还有一条是**别人**名下的：那条不该被摘。
            sessionIds: [ID, CHILD, GRAND, SIBLING],
            async detachSession(id) {
              calls.detach.push(id)
              if (registryThrows.has('detach')) throw new Error('domain write failed')
            },
          },
        ],
        async unarchiveSession(id) {
          calls.unarchive.push(id)
          if (registryThrows.has('unarchive')) throw new Error('archive set write failed')
        },
        async unpinSession(id) {
          calls.unpin.push(id)
          if (registryThrows.has('unpin')) throw new Error('pin set write failed')
        },
      },
      live: (id) => liveSet.has(id),
      openTurn: (id) => runningSet.has(id),
      async activity(id) {
        calls.activity.push(id)
        return activity
      },
      async stop(id) {
        calls.stop.push(id)
        if (!stopKeepsRunning) runningSet.delete(id)
      },
      // 退场这一步是借来的能力：没给就是 undefined，给了就可能成可能败。
      ...(withRetire
        ? {
          retire: async (id) => {
            calls.retire.push(id)
            if (retireOk) liveSet.delete(id)
            return retireOk
          },
        }
        : {}),
      fs: {
        async inspect(dir) {
          calls.inspect.push(dir)
          return dirs[dir.split('\\').at(-1)]
        },
        async removeDir(dir) {
          calls.removeDir.push(dir)
          if (removeThrows !== null && removeThrows.includes(dir)) throw new Error(`EBUSY: ${dir}`)
          gone.add(dir.split('\\').at(-1))
        },
      },
      async wait(ms) {
        calls.wait.push(ms)
      },
    },
  }
}

// ------------------------------------------------------------------ 守门

/** 一条假响应：记下状态码、响应头与写出的体，够断言这条路由怎么做响应。 */
function fakeResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) {
      this.headers[name] = value
    },
    write(chunk) {
      this.body += String(chunk)
    },
    end(chunk) {
      if (chunk !== undefined) this.body += String(chunk)
    },
  }
}

/** 一条 POST：`body` 就是那串文本；`headers` 可以覆盖 Origin / Host。 */
function post(body, headers = { origin: 'http://localhost:3180', host: 'localhost:3180' }) {
  return Object.assign({ method: 'POST', url: DELETE_ROUTE_PATH, headers }, {
    [Symbol.asyncIterator]: async function* () {
      yield Buffer.from(body)
    },
  })
}

const OWNER = { principal: { kind: 'owner' }, signal: new AbortController().signal }
const VIEWER = { principal: { kind: 'viewer' }, signal: new AbortController().signal }

/** 打一次这条路由，把响应读成 JSON。 */
async function hit(handler, req, peer = OWNER) {
  const res = fakeResponse()
  await handler(req, res, peer)
  return { status: res.statusCode, headers: res.headers, payload: res.body === '' ? undefined : JSON.parse(res.body) }
}

test('路由只认 POST、只接同源、只开给本人：任何一条不对都不去惊动引擎', async () => {
  const asked = []
  const handler = deleteHandler({
    remove: async (id) => {
      asked.push(id)
      return { ok: true, deleted: [id] }
    },
  })

  const get = await hit(handler, { method: 'GET', url: DELETE_ROUTE_PATH, headers: {} })
  assert.equal(get.status, 405, '删除是改状态的动作，GET 不该触发')
  assert.equal(get.headers.allow, 'POST', '405 要照宿主的说法带上 Allow')

  const guest = await hit(handler, post(`{"sessionId":"${ID}"}`), VIEWER)
  assert.equal(guest.status, 403, '别人的连接（含 LiveShare 观看者）进不来这条会毁数据的路由')
  assert.equal(guest.payload.code, 'forbidden')

  const foreign = await hit(handler, post(`{"sessionId":"${ID}"}`, { origin: 'http://evil.example', host: 'localhost:3180' }))
  assert.equal(foreign.status, 403, '别的地方的页面 POST 过来不算本人操作')
  assert.equal(foreign.payload.code, 'cross-origin', '先验来路再验身份：跨源时要把原因说准')

  assert.deepEqual(asked, [], '守门没过就不该问引擎一次')
})

test('跨源判定：不带 Origin 算同源（宿主的 fetch 有时就不带），带但不是本站就拒', () => {
  const req = (origin, host) => ({ headers: { ...(origin === undefined ? {} : { origin }), ...(host === undefined ? {} : { host }) } })
  assert.equal(sameOrigin(req(undefined, 'localhost:3180')), true, '缺席算同源')
  assert.equal(sameOrigin(req('', 'localhost:3180')), true, '空串也算缺席')
  assert.equal(sameOrigin(req('http://localhost:3180', 'localhost:3180')), true)
  // 只比 host:port 不比协议：挂在 TLS 反代后面时 Host 与 Origin 的协议本就可能不一致，
  // 而"是别的地方的页面"这件事在 host:port 上就已经判得出来了。
  assert.equal(sameOrigin(req('https://localhost:3180', 'localhost:3180')), true, '同一个 host:port 只换协议不算外来页面')
  assert.equal(sameOrigin(req('http://localhost:3181', 'localhost:3180')), false, '端口不同就是另一个源')
  assert.equal(sameOrigin(req('http://evil.example', 'localhost:3180')), false)
  assert.equal(sameOrigin(req('http://localhost:3180', undefined)), false, '读不出 Host 就不下结论')
  assert.equal(sameOrigin(req('not a url', 'localhost:3180')), false)
})

test('请求体只认一个会话 id：不合规一律 400，而且一次都不问引擎', async () => {
  const asked = []
  const handler = deleteHandler({ remove: async (id) => { asked.push(id); return { ok: true } } })
  for (const [text, code] of [
    ['', 'body-invalid'],
    ['not json', 'body-invalid'],
    ['[]', 'body-invalid'],
    ['{}', 'session-id-invalid'],
    ['{"sessionId":""}', 'session-id-invalid'],
    [`{"sessionId":"${'x'.repeat(300)}"}`, 'session-id-invalid'],
    ['{"sessionId":"session-1/../secret"}', 'session-id-invalid'],
    ['{"sessionId":"session-\\u0001"}', 'session-id-invalid'],
  ]) {
    const answer = await hit(handler, post(text))
    assert.equal(answer.status, 400, `${text === '' ? '(空请求体)' : text} 应该被拒在门外`)
    assert.equal(answer.payload.code, code, `${text} 的码不对`)
  }
  assert.deepEqual(asked, [], '守门阶段一次都不该问引擎')
})

test('引擎的拒绝也用 200 回话（那是界面该显示的答案），并禁止缓存', async () => {
  const handler = deleteHandler({ remove: async () => ({ ok: false, code: 'busy', message: '还在跑' }) })
  // 不带 Origin 也要放行：宿主的同源 fetch 有时就不带这个头。
  const answer = await hit(handler, post(`{"sessionId":"${ID}"}`, { host: 'localhost:3180' }))
  assert.equal(answer.status, 200, '服务层自己的拒绝不是 HTTP 错误')
  assert.equal(answer.payload.code, 'busy')
  assert.equal(answer.headers['cache-control'], 'no-store', '一次删除的结果不该被缓存')
  assert.match(String(answer.headers['content-type']), /application\/json/u)
})

test('引擎自己抛意外也收成一条拒绝：不把异常甩成浏览器里的未捕获错误', async () => {
  const handler = deleteHandler({ remove: async () => { throw new Error('boom') } })
  const answer = await hit(handler, post(`{"sessionId":"${ID}"}`, { host: 'localhost:3180' }))
  assert.equal(answer.status, 200)
  assert.equal(answer.payload.ok, false)
  assert.equal(answer.payload.code, 'internal-failed')
  assert.match(String(answer.payload.message), /boom/u)
})

// ------------------------------------------------------------------ 纯函数

test('解析请求体：只认一个形状合适的会话 id', () => {
  assert.deepEqual(parseDeleteRequest(`{"sessionId":"${ID}"}`), { ok: true, sessionId: ID })
  assert.equal(parseDeleteRequest('{"sessionId":"a/b"}').code, 'session-id-invalid')
  assert.equal(parseDeleteRequest('{"sessionId":42}').code, 'session-id-invalid')
  assert.equal(parseDeleteRequest('{"sessionId":"x","extra":true}').ok, true, '多带的字段不影响，反正只有 id 会被读')
})

test('目录名编码照宿主 JSONL 后端那一份：怪 id 也不会跳出目录', () => {
  assert.equal(encodeSegment(ID), ID, '真实的 session id 编码前后一样，这是常态')
  assert.equal(encodeSegment('.'), '~002E')
  assert.equal(encodeSegment('..'), '~002E~002E')
  assert.equal(encodeSegment('a/b'), 'a~002Fb')
  assert.equal(encodeSegment('a~b'), 'a~007Eb')
})

test('算删除树：只带走它自己派生的子会话，普通分叉不算，先深后浅，根最后', () => {
  const tree = buildDeleteTree(TREE, ID)
  assert.ok(tree.ok)
  assert.deepEqual(tree.ids, [GRAND, CHILD, ID], '叶子先走，根最后：中途失败时不会留下"母没了、子还在"')
  assert.deepEqual(tree.subagents, [GRAND, CHILD], '旁支那条子会话挂在别人名下，不该被算进来')
})

test('算删除树：分叉出去的会话不算子智能体，带了 parentSession 也不被吃掉', () => {
  const tree = buildDeleteTree(WITH_FORKS, ID)
  assert.ok(tree.ok)
  assert.deepEqual(tree.ids, [GRAND, CHILD, ID], '盘里多几条分叉，带走的还是同样这几条')
  assert.ok(!tree.ids.includes(FORK_SIDE), 'side 分叉的 parentSession 明明指回母会话，也不能被算进删除树')
  assert.ok(!tree.ids.includes(FORK_PLAIN), '普通分叉更要原样留着')
})

test('引擎现场：删母会话只碰母与它的子智能体，分叉的产物连看都不看一眼', async () => {
  const engine = fakeEngine({
    snapshots: WITH_FORKS,
    dirs: {
      [ID]: { symbolic: false, directory: true },
      [CHILD]: { symbolic: false, directory: true },
      [GRAND]: { symbolic: false, directory: true },
      [FORK_SIDE]: { symbolic: false, directory: true },
      [FORK_PLAIN]: { symbolic: false, directory: true },
    },
  })
  const outcome = await deleteSession(engine.deps, ID)
  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  assert.deepEqual(outcome.deleted, [GRAND, CHILD, ID])
  assert.deepEqual(outcome.subagents, [GRAND, CHILD], '回执里"一起带走的"只有子智能体这一类')
  const touched = engine.calls.removeDir.map((path) => String(path).split('\\').pop())
  assert.deepEqual(touched, [GRAND, CHILD, ID], '先叶子后根，分叉的目录一次都没被删')
  for (const untouched of [FORK_SIDE, FORK_PLAIN]) {
    assert.ok(!engine.calls.inspect.some((path) => String(path).includes(untouched)),
      `${untouched} 的产物根本没被验过，更没被删`)
    assert.ok(!engine.calls.detach.includes(untouched),
      `${untouched} 该留在工作目录的账本里，不该被顺手摘掉`)
    assert.ok(!engine.calls.stop.includes(untouched),
      `${untouched} 是独立会话，连"请它停手"都不该被做`)
  }
})

test('算删除树：parentSession 串成环也不会死循环', () => {
  const circular = [
    snapshot(ID, { header: { origin: 'subagent', parentSession: CHILD } }),
    snapshot(CHILD, { header: { origin: 'subagent', parentSession: ID } }),
  ]
  const tree = buildDeleteTree(circular, 'session-root')
  assert.ok(tree.ok)
  assert.deepEqual(tree.ids, ['session-root'], '没有一条的父链能到根，就一条都不带走')
})

test('算盘上目录：只认宿主给的位置，形状不对就拒绝，绝不自己拼路径', () => {
  const good = artifactDirOf(ID, snapshot(ID))
  assert.ok(good.ok && good.dir === `D:\\home\\sessions\\--D-work--\\${ID}`)

  // 未落库的空白会话没有 location：没有东西可删。
  assert.deepEqual(artifactDirOf(ID, blank(ID)), { ok: true, dir: undefined })

  // 多个会话共用一个库文件的后端（SQLite）：删它就等于砸掉所有会话。
  const sqlite = artifactDirOf(ID, snapshot(ID, { location: { kind: 'sqlite', path: 'D:\\home\\sessions\\sessions.sqlite' } }))
  assert.equal(sqlite.code, 'backend-unsupported')

  const relative = artifactDirOf(ID, snapshot(ID, { location: { path: `sessions\\${ID}\\session.v4.jsonl` } }))
  assert.equal(relative.code, 'location-shape', '不是绝对路径就不下结论')
  const oddFile = artifactDirOf(ID, snapshot(ID, { location: { path: `D:\\home\\sessions\\--D-work--\\${ID}\\notes.txt` } }))
  assert.equal(oddFile.code, 'location-shape', '文件名不像会话日志')
  const wrongDir = artifactDirOf(ID, snapshot(ID, { location: { path: `D:\\home\\sessions\\--D-work--\\other-session\\session.v4.jsonl.zstd` } }))
  assert.equal(wrongDir.code, 'location-shape', '目录名跟这条会话对不上，删的就不是它')
  assert.equal(artifactDirOf(ID, snapshot(ID, { location: { kind: undefined } })).code, 'location-unknown')
})

// ------------------------------------------------------------------ 引擎编排

test('没装会话存储：直接拒，一次都不问清单、不碰盘', async () => {
  const engine = fakeEngine()
  const outcome = await deleteSession({ ...engine.deps, persistence: undefined }, ID)
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'store-unavailable')
  assert.deepEqual(engine.calls.removeDir, [])
  assert.deepEqual(engine.calls.stop, [])
})

test('清单读不出来：拒绝并说明，不猜"大概没有这条会话"', async () => {
  const engine = fakeEngine({ listThrows: 'EIO: disk gone' })
  const outcome = await deleteSession(engine.deps, ID)
  assert.equal(outcome.code, 'list-failed')
  assert.match(outcome.message, /disk gone/u)
  assert.deepEqual(engine.calls.removeDir, [])
})

test('认不出这条会话：拒绝，且一次都不问停活', async () => {
  const engine = fakeEngine({ snapshots: TREE })
  const outcome = await deleteSession(engine.deps, 'session-nope')
  assert.equal(outcome.code, 'unknown-session')
  assert.deepEqual(engine.calls.stop, [])
  assert.deepEqual(engine.calls.removeDir, [])
})

test('没给退场这一步时活会话整单拒：只验过路径，一个字节都没删、也没请它停手', async () => {
  const engine = fakeEngine({ snapshots: [snapshot(ID)], live: [ID] })
  const outcome = await deleteSession(engine.deps, ID)
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'session-live', '宿主没有让活会话退场的公开动词（实测），送不走就照实拒，不留半态')
  assert.deepEqual(outcome.liveOn, [ID], '要把是哪几条说清楚')
  assert.deepEqual(engine.calls.retire, [], '没给这一步就不许假装送走了')
  assert.deepEqual(engine.calls.stop, [], '没删成就不该顺手请它停手：用户正在用的会话不能被弄成半死')
  assert.deepEqual(engine.calls.activity, [], '更不该去问活、删盘、摘账本')
  assert.deepEqual(engine.calls.removeDir, [])
  assert.deepEqual(engine.calls.detach, [])
})

test('借那一步送得走：活会话也真删掉，并把借来的那几条点名列出（不冒充公开能力）', async () => {
  const engine = fakeEngine({ snapshots: [snapshot(ID)], live: [ID], withRetire: true })
  const outcome = await deleteSession(engine.deps, ID)
  assert.equal(outcome.ok, true, '用户已授权借这一处，送走了就该真删')
  assert.deepEqual(engine.calls.retire, [ID])
  assert.deepEqual(outcome.retired, [ID])
  assert.equal(outcome.removedDirs, 1)
  assert.deepEqual(engine.calls.removeDir, [`D:\\home\\sessions\\--D-work--\\${ID}`])
  assert.deepEqual(engine.calls.detach, [ID], '退场之后账本照样要摘')
})

test('借了但送不走：仍然整单拒，且不删盘、不摘账本', async () => {
  const engine = fakeEngine({ snapshots: [snapshot(ID)], live: [ID], withRetire: true, retireOk: false })
  const outcome = await deleteSession(engine.deps, ID)
  assert.equal(outcome.code, 'session-live')
  assert.deepEqual(engine.calls.retire, [ID], '试过了才拒，不是没试')
  assert.deepEqual(engine.calls.removeDir, [])
  assert.deepEqual(engine.calls.detach, [])
  assert.equal(outcome.retired, undefined, '没送走就不进那份名单')
})

test('一棵树里只要有一条还活着，整棵都不删（母会话连带子会话一起判）', async () => {
  const engine = fakeEngine({ snapshots: TREE, live: [GRAND], withRetire: true, retireOk: false })
  const outcome = await deleteSession(engine.deps, ID)
  assert.equal(outcome.code, 'session-live')
  assert.deepEqual(outcome.liveOn, [GRAND])
  assert.deepEqual(engine.calls.removeDir, [], '不能删了两条叶子才发现根还活着')
})

test('只在内存里活着、还没落库的空白会话：没退场能力就按活会话拒，不留下"删了但行还在"的样子', async () => {
  const engine = fakeEngine({ snapshots: [blank(ID)], live: [ID] })
  const outcome = await deleteSession(engine.deps, ID)
  assert.equal(outcome.code, 'session-live')
  assert.deepEqual(engine.calls.removeDir, [])
})

test('子会话不单独删：它是别人派出来的，删母会话会一起带走', async () => {
  const engine = fakeEngine({ snapshots: TREE })
  const outcome = await deleteSession(engine.deps, CHILD)
  assert.equal(outcome.code, 'subagent-session')
  assert.deepEqual(engine.calls.removeDir, [])
})

test('动手之前先把每条路径验一遍：任何一条不合格就一个字节都不删，也不停活', async () => {
  const engine = fakeEngine({ snapshots: TREE, dirs: { ...DIRS, [CHILD]: { symbolic: true, directory: true } } })
  const outcome = await deleteSession(engine.deps, ID)
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'location-shape')
  assert.deepEqual(engine.calls.removeDir, [], '符号链接那种一律收手：顺着它可能删到根外面')
  assert.deepEqual(engine.calls.stop, [], '验路径排在停活之前：还没决定要删就不该打断用户的会话')
  assert.deepEqual(engine.calls.detach, [])
})

test('还在跑的活先请宿主停下；停不下来就整单拒掉，什么都不碰', async () => {
  const engine = fakeEngine({ snapshots: TREE, running: [ID], activity: ['turn'], stopKeepsRunning: true })
  const outcome = await deleteSession(engine.deps, ID)
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'busy')
  assert.match(outcome.message, /turn/u, '要把"什么在跑"说清楚，用户才知道等什么')
  assert.deepEqual(engine.calls.stop, [GRAND, CHILD, ID], '每一条都要请过一次，先叶子后根')
  assert.deepEqual(engine.calls.removeDir, [], '停不下来就不许动盘')
  assert.deepEqual(engine.calls.detach, [])
  assert.ok(engine.calls.wait.length > 0, '取消是异步落地的，要按有界的窗口复查，不能一把判死')
})

test('这一轮还没收口也算忙：用的就是编辑功能一直在用的那把权威尺子', async () => {
  const engine = fakeEngine({ snapshots: [snapshot(ID)], running: [ID], stopKeepsRunning: true })
  const outcome = await deleteSession(engine.deps, ID)
  assert.equal(outcome.code, 'busy')
  assert.deepEqual(engine.calls.removeDir, [], '没收口就不许动盘')
})

test('删成的样子：先删叶子再删根、按宿主动词收尾、报清删了几个目录', async () => {
  const engine = fakeEngine({ snapshots: TREE })
  const outcome = await deleteSession(engine.deps, ID)
  assert.equal(outcome.ok, true)
  assert.deepEqual(outcome.deleted, [GRAND, CHILD, ID])
  assert.deepEqual(outcome.subagents, [GRAND, CHILD])
  assert.deepEqual(engine.calls.removeDir, [
    `D:\\home\\sessions\\--D-work--\\${GRAND}`,
    `D:\\home\\sessions\\--D-work--\\${CHILD}`,
    `D:\\home\\sessions\\--D-work--\\${ID}`,
  ])
  assert.equal(outcome.removedDirs, 3)
  // 摘账本只摘自己名下的那三条：旁支那条虽然在同一条 sessionIds 里，但不是这条会话派生的。
  assert.deepEqual(engine.calls.detach, [GRAND, CHILD, ID])
  assert.ok(!engine.calls.detach.includes(SIBLING), '别把别人名下的会话从工作目录账本里摘掉')
  assert.deepEqual(engine.calls.unarchive, [GRAND, CHILD, ID], '归档集里的残留要一起清掉（宿主动词不在集合里就是空操作）')
  assert.deepEqual(engine.calls.unpin, [GRAND, CHILD, ID], '置顶集同理')
  assert.deepEqual(outcome.warnings ?? [], [])
})

test('删到一半失败：把已经删掉的和剩下的都说清楚，不吞状态', async () => {
  const engine = fakeEngine({ snapshots: TREE, removeThrows: [`D:\\home\\sessions\\--D-work--\\${CHILD}`] })
  const outcome = await deleteSession(engine.deps, ID)
  assert.equal(outcome.ok, false)
  assert.equal(outcome.code, 'remove-failed')
  assert.deepEqual(outcome.deleted, [GRAND], '叶子已经走了')
  assert.deepEqual(outcome.subagents, [GRAND])
  assert.equal(outcome.removedDirs, 1)
  assert.deepEqual(engine.calls.detach, [], '没删完就先不动账本：下一次重试还得知道谁在名下')
})

test('产物已经删了、收尾没做成：降级成 warning，不再报"删了一半"', async () => {
  for (const which of ['detach', 'unarchive', 'unpin']) {
    const engine = fakeEngine({ snapshots: [snapshot(ID)], missing: [which] })
    const outcome = await deleteSession(engine.deps, ID)
    assert.equal(outcome.ok, true, `${which} 失败时东西已经不在了，说"没删"更误导`)
    assert.equal(outcome.warnings?.length, 1, `${which} 失败要留下一条实话`)
    assert.match(String(outcome.warnings?.[0]), /没/u)
  }
})

test('没给工作目录登记处的装配：只删产物，并把"账本没清"说明白', async () => {
  const engine = fakeEngine({ snapshots: [snapshot(ID)] })
  const outcome = await deleteSession({ ...engine.deps, registry: undefined }, ID)
  assert.equal(outcome.ok, true)
  assert.equal(outcome.removedDirs, 1)
  assert.equal(outcome.warnings?.length, 1)
  assert.match(String(outcome.warnings?.[0]), /工作目录/u)
})

test('删完还要复查一眼：产物又长回来就得说出来（宿主清单里又认得它了）', async () => {
  const engine = fakeEngine({ snapshots: [snapshot(ID)], statAfter: [ID] })
  const outcome = await deleteSession(engine.deps, ID)
  assert.equal(outcome.ok, true)
  assert.equal(outcome.warnings?.length, 1)
  assert.match(String(outcome.warnings?.[0]), /又出现/u, '诚实报告：这条会话还没真从这台机器上消失')
})

test('共用一个库文件的后端：整单拒，一个字都不删', async () => {
  const engine = fakeEngine({
    snapshots: [snapshot(ID, { location: { kind: 'sqlite', path: 'D:\\home\\sessions\\sessions.sqlite' } })],
    dirs: {},
  })
  const outcome = await deleteSession(engine.deps, ID)
  assert.equal(outcome.code, 'backend-unsupported')
  assert.deepEqual(engine.calls.removeDir, [])
})
