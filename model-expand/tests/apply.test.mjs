/**
 * `apply()` 的离线检查：设置项校验、全局 dispatcher 的装与撤、界面存盘后的就地重装，
 * 以及**真的把 fetch 超时抬起来了**没有。后几条走本机 `http` 服务器（不起 DSH、不出本机），
 * 是上游仓库里最有价值的那几条判据。
 *
 * 假 ctx 的口径照 cordis：`effect(fn, label)` 把 fn 的返回当退场函数收下，
 * `inject(名单, 回调)` 在名单里少了那份服务时**根本不跑回调**（宿主就是这么静默降级的），
 * `on(...)` 的返回是退订。除这几样外碰任何成员都当场抛，防的是宿主半区偷偷用未声明的服务。
 *
 * @module tests/apply
 */

import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { Agent, Pool, getGlobalDispatcher, setGlobalDispatcher } from 'undici'
import { Config, apply } from '../lib/index.js'

const original = getGlobalDispatcher()

/**
 * 一份够用的假 ctx。`settings` 不给就当那份服务缺席（本插件的装载不依赖它）。
 * @param options - 可选的 settings 替身与其初始行值。
 */
const fakeCtx = (options = {}) => {
  /** @type {(() => void)[]} */
  const disposers = []
  /** @type {string[]} */
  const infos = []
  /** @type {string[]} */
  const warns = []
  /** @type {{ export: (message: { args: unknown[] }) => void }[]} */
  const exporters = []
  /** @type {Map<string, (ns: unknown, revision?: number) => void>} */
  const listeners = new Map()
  /** @type {{ presentation: unknown; owner: unknown }[]} */
  const configured = []
  /** describe() 里每一行都得齐这三件：生效值、原始用户覆盖层、revision 护栏读数。 */
  const shape = (row) => ({ user: {}, revision: 1, ...row })
  const rows = (options.rows ?? [
    { ns: 'model-expand', value: { headersTimeoutMs: 1_800_000, bodyTimeoutMs: 1_800_000 } },
  ]).map(shape)
  /** 宿主半区扇出去写提供商配置的每一笔都落在这里，测试按它判"写到哪几家、写什么"。 */
  const mutates = []
  const settings = options.noSettings ? undefined : {
    describe: () => rows,
    configure: (presentation, owner) => {
      configured.push({ presentation, owner })
      return () => {}
    },
    mutate: (ns, ops, expectedRevision) => {
      const record = { ns, ops: ops.map((op) => ({ ...op, path: [...(op.path ?? [])] })), expectedRevision }
      mutates.push(record)
      const outcome = options.mutateImpl === undefined
        ? Promise.resolve()
        : options.mutateImpl(record, mutates.length - 1)
      record.outcome = outcome
      return outcome
    },
    /** 让测试能改完再发事件，模拟界面保存后的那一路。 */
    setRows: (next) => { rows.splice(0, rows.length, ...next.map(shape)) },
  }
  const self = {
    fiber: { id: 'test-fiber' },
    effect: (setup) => {
      const dispose = setup()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    logger: {
      info: (message) => { infos.push(String(message)) },
      warn: (message) => { warns.push(String(message)) },
      exporter: (exporter) => {
        exporters.push(exporter)
        return { dispose: () => {} }
      },
    },
    on: (name, listener) => {
      listeners.set(name, listener)
      return () => { listeners.delete(name) }
    },
    inject: (services, callback) => {
      if (settings === undefined && services.includes('settings')) return
      callback(self)
    },
    settings,
  }
  return {
    ctx: self,
    infos,
    warns,
    mutates,
    exporters,
    configured,
    listeners,
    /** 测试要改的就是这份替身里的行值，改完再 emit 模拟界面存盘。 */
    settings,
    /** 模拟宿主发 `settings/document-updated`（cordis 这类事件是按位置交参数的）。 */
    emit: (ns, revision = 1) => { listeners.get('settings/document-updated')?.(ns, revision) },
    dispose: () => { for (const dispose of disposers.splice(0)) dispose() },
    /** 退场函数可能返回 Promise（本插件要等在飞的写收尾）：这条把它们都等掉。 */
    disposeAll: async () => {
      await Promise.all(disposers.splice(0).map((dispose) => dispose()))
    },
  }
}

// 本插件改的是**进程级**全局 dispatcher：每个用例收尾都把它按回原样，
// 否则后一个用例看到的 previous 就是前一个用例漏下的那一层（真机踩过这条）。
afterEach(() => {
  setGlobalDispatcher(original)
})

/** 起一台本机服务器；handler 不给响应就是"永远不回话"。 */
const listen = (handler) => new Promise((done) => {
  const server = http.createServer(handler)
  server.listen(0, '127.0.0.1', () => {
    const address = server.address()
    done({ server, port: typeof address === 'object' && address !== null ? address.port : 0 })
  })
})
const closeAll = async (...servers) => {
  for (const server of servers) {
    if (server === undefined) continue
    server.closeAllConnections?.()
    await new Promise((done) => { server.close(done) })
  }
}

test('设置项：默认各 30 分钟，0 收，负数与带小数不收；字段是宿主的 volatile 读数柄', () => {
  // 标了 .volatile() 之后，校验结果里的成员是读数柄（要 .get()），这正是宿主把这一行
  // 算进可编辑配置文档的条件；裸值读法（测试与手写 config）由 apply 里的 readMs 兼容。
  const resolved = Config({})
  assert.equal(typeof resolved.headersTimeoutMs?.get, 'function', '字段必须是 volatile 读数柄，否则宿主不把它算进配置文档')
  assert.equal(resolved.headersTimeoutMs.get(), 1_800_000)
  assert.equal(resolved.bodyTimeoutMs.get(), 1_800_000)
  assert.equal(Config({ headersTimeoutMs: 0 }).headersTimeoutMs.get(), 0, '0 是"关掉这个计时器"的合法写法')
  assert.throws(() => Config({ bodyTimeoutMs: -1 }))
  assert.throws(() => Config({ headersTimeoutMs: 1.5 }))
})

test('装载：装上全局 dispatcher 并只落一行日志，说的是抬到了多少', () => {
  const { ctx, infos, dispose } = fakeCtx()
  apply(ctx, { headersTimeoutMs: 1234, bodyTimeoutMs: 5678 })
  try {
    assert.notEqual(getGlobalDispatcher(), original, '没换掉全局 dispatcher 就是没生效')
    assert.deepEqual(infos, ['model-expand: headers 1234 ms, body 5678 ms (process-wide)'])
  } finally {
    dispose()
  }
})

test('缺省与残缺的 config 都退回 30 分钟，一个都不抛', () => {
  for (const config of [undefined, null, {}, { headersTimeoutMs: 0 }]) {
    const { ctx, infos, dispose } = fakeCtx()
    apply(ctx, config)
    try {
      assert.equal(infos.length, 1)
      assert.match(infos[0] ?? '', /^model-expand: headers (0|1800000) ms, body 1800000 ms/u)
    } finally {
      dispose()
    }
  }
})

test('卸载把先前那份 dispatcher 放回去', () => {
  const { ctx, dispose } = fakeCtx()
  apply(ctx, {})
  const installed = getGlobalDispatcher()
  assert.notEqual(installed, original)
  dispose()
  assert.equal(getGlobalDispatcher(), original, '撤得不干净就是留给别人一个改过的进程')
})

test('乱序卸载：后面装的还在位时，前面那份撤不得', async () => {
  const a = fakeCtx()
  apply(a.ctx, {})
  const b = fakeCtx()
  apply(b.ctx, {})
  const installedByB = getGlobalDispatcher()
  a.dispose()
  try {
    assert.equal(getGlobalDispatcher(), installedByB, '把别人的 dispatcher 顶回旧的，等于替别人改了配置')
  } finally {
    b.dispose()
  }
})

test('界面存盘后就地重装：新数值当场生效，且不叠第二层', () => {
  const { ctx, infos, settings, emit, dispose } = fakeCtx()
  apply(ctx, { headersTimeoutMs: 1_800_000, bodyTimeoutMs: 1_800_000 })
  const first = getGlobalDispatcher()
  assert.equal(infos.length, 1)
  try {
    settings?.setRows([{ ns: 'model-expand', value: { headersTimeoutMs: 45_000, bodyTimeoutMs: 60_000 } }])
    emit('model-expand')
    assert.equal(infos.length, 2, '改过就要再说一次抬到了多少')
    assert.equal(infos[1], 'model-expand: headers 45000 ms, body 60000 ms (process-wide)')
    assert.notEqual(getGlobalDispatcher(), first, '换的确实是全局那一份')
    // 同一份数值再来一次事件：不许多一行日志，也不许多包一层
    const second = getGlobalDispatcher()
    emit('model-expand')
    assert.equal(getGlobalDispatcher(), second, '同样的值不许再重装')
    assert.equal(infos.length, 2)
  } finally {
    dispose()
    assert.equal(getGlobalDispatcher(), original, '重装过几次都只该退一层，退完还是最初那份')
  }
})

test('事件点名的是别人家：一律不动', () => {
  const { ctx, infos, emit, dispose } = fakeCtx()
  apply(ctx, {})
  const first = getGlobalDispatcher()
  try {
    emit('llm-pi-ai')
    assert.equal(infos.length, 1, '别人的配置改动不该让我们重装')
    assert.equal(getGlobalDispatcher(), first)
  } finally {
    dispose()
  }
})

test('装配里没 settings 服务：照样装载，只是没有就地生效那一层', () => {
  const { ctx, infos, configured, dispose } = fakeCtx({ noSettings: true })
  apply(ctx, { headersTimeoutMs: 1000, bodyTimeoutMs: 2000 })
  try {
    assert.deepEqual(infos, ['model-expand: headers 1000 ms, body 2000 ms (process-wide)'])
    assert.notEqual(getGlobalDispatcher(), original)
    assert.deepEqual(configured, [], '没有那份服务就不该硬调 configure')
  } finally {
    dispose()
    assert.equal(getGlobalDispatcher(), original, '退场路径不依赖 settings 在不在')
  }
})

test('这一行自动配置页只关一次：宿主那两份表单不重复', () => {
  const { ctx, configured, dispose } = fakeCtx()
  apply(ctx, {})
  try {
    assert.equal(configured.length, 1, 'configure 调多次会抛 already configured，只能一次')
    assert.deepEqual(configured[0]?.presentation, { auto: false })
    assert.equal(configured[0]?.owner, ctx.fiber, '归属要挂在插件行自己身上，不是 child 作用域')
  } finally {
    dispose()
  }
})

test('设置文档里已经找不到这一行：不猜新值，也不重装', () => {
  const { ctx, infos, settings, emit, dispose } = fakeCtx()
  apply(ctx, {})
  const first = getGlobalDispatcher()
  try {
    settings?.setRows([])
    emit('model-expand')
    assert.equal(getGlobalDispatcher(), first, '读不到有效值就别换')
    assert.equal(infos.length, 2)
    assert.match(infos[1] ?? '', /找不到这一行/u)
  } finally {
    dispose()
  }
})

test('响应头一直不来：在配置的那一秒点断，而不是五分钟的墙', async () => {
  const { ctx, dispose } = fakeCtx({ noSettings: true })
  apply(ctx, { headersTimeoutMs: 800, bodyTimeoutMs: 800 })
  const started = Date.now()
  let server
  try {
    const up = await listen(() => {})
    server = up.server
    const error = await fetch(`http://127.0.0.1:${String(up.port)}/`).catch((cause) => cause)
    const elapsed = Date.now() - started
    assert.equal(/** @type {{ cause?: { code?: string } }} */ (error).cause?.code, 'UND_ERR_HEADERS_TIMEOUT')
    assert.ok(elapsed >= 750 && elapsed < 5000, `等待时间应当落在配置的 800ms 附近，实为 ${String(elapsed)}ms`)
  } finally {
    dispose()
    await closeAll(server)
  }
})

test('回了响应头之后装死：body 计时器接手', async () => {
  const { ctx, dispose } = fakeCtx({ noSettings: true })
  apply(ctx, { headersTimeoutMs: 5000, bodyTimeoutMs: 800 })
  const started = Date.now()
  let server
  try {
    const up = await listen((req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(': hello\n')
    })
    server = up.server
    const response = await fetch(`http://127.0.0.1:${String(up.port)}/`)
    const error = await response.text().catch((cause) => cause)
    const elapsed = Date.now() - started
    assert.equal(/** @type {{ cause?: { code?: string } }} */ (error).cause?.code, 'UND_ERR_BODY_TIMEOUT')
    assert.ok(elapsed >= 750 && elapsed < 5000, `body 计时器应当在 800ms 附近断开，实为 ${String(elapsed)}ms`)
  } finally {
    dispose()
    await closeAll(server)
  }
})

test('包一层而不换掉：先前装好的宿主代理路由照常选路，撤掉之后还给它', async () => {
  /** @type {string[]} */
  const origins = []
  // 形状照 DSH 0.2 那份按 origin 选路的路由：Agent + factory。
  const router = new Agent({ factory: (origin, options) => { origins.push(String(origin)); return new Pool(origin, options) } })
  setGlobalDispatcher(router)
  const { ctx, dispose } = fakeCtx({ noSettings: true })
  apply(ctx, { headersTimeoutMs: 800, bodyTimeoutMs: 800 })
  let server
  try {
    const up = await listen(() => {})
    server = up.server
    const error = await fetch(`http://127.0.0.1:${String(up.port)}/`).catch((cause) => cause)
    assert.equal(/** @type {{ cause?: { code?: string } }} */ (error).cause?.code, 'UND_ERR_HEADERS_TIMEOUT', '超时补上了')
    assert.deepEqual(origins, [`http://127.0.0.1:${String(up.port)}`], '选路的还是宿主那一位')
    dispose()
    assert.equal(getGlobalDispatcher(), router, '撤走之后要还回宿主那一份')
    assert.equal(router.closed, false, '不许顺手把宿主的路由关掉')
  } finally {
    setGlobalDispatcher(original)
    await closeAll(server)
    await router.close()
  }
})

test('自带 exporter：只把自己那几行转到 stdout，别人的日志一行都不多加', () => {
  const { ctx, exporters, dispose } = fakeCtx()
  apply(ctx, {})
  dispose()
  assert.equal(exporters.length, 1, '装载时应当只登记一份 exporter')
  const printed = []
  const previousLog = console.log
  console.log = (line) => { printed.push(String(line)) }
  try {
    for (const exporter of exporters) {
      exporter.export({ args: ['model-expand: 自己的一行'] })
      exporter.export({ args: ['别的插件: 不该被我打出去'] })
      exporter.export({ args: [null] })
    }
  } finally {
    console.log = previousLog
  }
  assert.deepEqual(printed, ['model-expand: 自己的一行'])
})
