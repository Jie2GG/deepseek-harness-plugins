/**
 * 「让手动压缩不再被关掉浏览器砍断」这一层。
 *
 * 钉的是五件事：在 Agent 自己的作用域里**顶得掉**宿主那条 `/compact`；顶之前**抓到了宿主那份定义**
 * 并只换掉取消信号（压哪一段、写哪些事件仍是宿主的账）；命令**最多只等 0.5 秒** —— 半秒内能定论的
 * **整份原样转交宿主结果**（连 `sourceEventSeq` 都不丢）；要等模型的那一趟就此交给宿主后台，
 * 回执只带一句状态话「正在压缩上下文」——不带 text 的话宿主会退回读起来像压完了的「已完成」；
 * 那一趟的成败只进日志与压缩事件；卸载前要等它结算。
 *
 * 不起真宿主：把 `apply()` 用到的接缝做成假对象（口径照 tests/command.test.mjs），
 * "宿主那份 /compact" 做成一份可控的假定义（能控制它同步抛、迟迟不结算、或瞬间给结论）。
 * 为什么要自己验"递给它的 signal 不是请求那份"与"只等 0.5 秒"：那是本层的全部意义，替身当场就能断言；
 * 真机两端在 tests/live/ —— 接口层掐时机、浏览器层压缩途中把页面关掉。
 *
 * 依据与取舍逐条写在 src/compact.ts 头注（含"压缩引擎被 isolate 在它自己的组里、组外读不到"
 * 与"agent.ctx 上直接读 commands 会被闸门挡掉"这两条真机量出来的装配事实）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { apply } from '../lib/index.js'
import {
  COMPACT_COMMAND_NAME, COMPACT_GRACE_MS, compactDefinition, compactFailure,
  compactOutcome, compactErrorText, startCompact, COMPACT_HOST_DEFINITION_ID,
  HOST_USAGE_TEXT, HOST_NOT_NOW_TEXT, COMPACT_RUNNING_TEXT,
} from '../lib/compact.js'

/** 宿主那条 /compact 的原文说明（packages/compaction/command-compact/src/index.ts:105）。 */
const HOST_DESCRIPTION = 'Compact older conversation history'
/** 宿主那条 /compact 的第一方身份（同文件 :103，也就是 builtin.ts:8 里 compact 那一项）。 */
const HOST_DEFINITION_ID = '@deepseek-ai/dsh-command-compact'
/** 宿主那句忙线原文（packages/compaction/command-compact/src/index.ts:30）：英文半句要逐字对上它。 */
const HOST_BUSY = 'Compaction is unavailable because this process has an active compaction, or the agent is not idle.'
/** 宿主那句参数原文（同文件 :15）：同上。 */
const HOST_USAGE = 'Usage: /compact (no arguments)'

/* ---------------- 假的"宿主那份定义"：记下每次被叫到时拿到什么，并可控它怎么结算 ---------------- */

/**
 * @param syncThrow - 让处理器**同步**抛。
 * @param gate - 给一个手动结算的口子：这一趟就"要等模型"，用来验只等一眼与卸载等结算。
 * @param rejectWith / result - 异步失败 / 给一条 CommandResult（瞬间定论那一类）。
 */
function fakeHostCommand({ syncThrow, gate, rejectWith, result } = {}) {
  const calls = []
  return {
    calls,
    definition: {
      definitionId: HOST_DEFINITION_ID,
      name: COMPACT_COMMAND_NAME,
      description: HOST_DESCRIPTION,
      handler(invocation) {
        calls.push(invocation)
        if (syncThrow !== undefined) throw syncThrow
        if (gate !== undefined) {
          return new Promise((resolve, reject) => {
            gate.resolve = resolve
            gate.reject = reject
          })
        }
        return rejectWith !== undefined ? Promise.reject(rejectWith) : Promise.resolve(result)
      },
    },
  }
}

function invocation({
  agent = { id: 'session-x' }, rawInput = '', commandId = 'cmd-run-1', signal = new AbortController().signal,
  attachments = [],
} = {}) {
  return { agent, rawInput, attachments, signal, commandId }
}

/** startCompact 要的那五样依赖，就近记下 track 收到了什么、拦下的是哪一种。 */
function runDeps(host, { turnOpen = false, running = false, hasHost = true } = {}) {
  const tracked = []
  const refusals = []
  return {
    tracked,
    refusals,
    deps: {
      host: () => (hasHost ? host?.definition : undefined),
      turnOpen: () => turnOpen,
      running: () => running,
      refuse: (agent, why) => refusals.push(why),
      track: (agent, task) => tracked.push([agent.id, task]),
    },
  }
}

/* ---------------- A：处理器本身 ---------------- */

test('带参数的 /compact 当场拒，用的是宿主那句原文，连宿主的处理器都不叫一次', async () => {
  const host = fakeHostCommand()
  const { deps, tracked, refusals } = runDeps(host)
  const result = await startCompact(deps, invocation({ rawInput: ' now' }))
  assert.equal(result.kind, 'error')
  assert.equal(result.text, HOST_USAGE_TEXT)
  assert.equal(HOST_USAGE_TEXT, HOST_USAGE, '这句逐字抄宿主 :15，不是我们写的')
  assert.equal(host.calls.length, 0, '参数不对就不该开始一趟压缩')
  assert.equal(tracked.length, 0)
  assert.deepEqual(refusals, [], '参数不对不算一种"压不成"，别去污染那三条日志')
})

test('只等一眼：要等模型的那一趟只带一句状态话，也不占着这条请求', async () => {
  const gate = {}
  const host = fakeHostCommand({ gate })
  const { deps, tracked } = runDeps(host)
  const startedAt = Date.now()
  const result = await startCompact(deps, invocation())
  const waitedMs = Date.now() - startedAt
  assert.equal(result.kind, 'success')
  // 命门在这儿：命令要当场收口（不占着那条请求），而结果还没落地。
  // 回执不带 text 时宿主会退回兜底词「已完成」（GenericCommandCard 取 t('command.done')），
  // 读起来像"压完了"；所以我们补一句状态话，等替换记录落地卡片自己换成「已压缩 N 条…」。
  assert.equal(result.text, COMPACT_RUNNING_TEXT, '交给后台那一瞬只说这句状态话')
  assert.equal(COMPACT_RUNNING_TEXT, '正在压缩上下文', '就这一句是插件自己的话，用词跟着宿主那张表')
  assert.ok(waitedMs < COMPACT_GRACE_MS + 700, `只该等 ${String(COMPACT_GRACE_MS)}ms 左右，实际等了 ${String(waitedMs)}ms`)
  assert.equal(tracked.length, 1, '那一趟仍然记在账上：卸载要等它结算')
  const late = { kind: 'success', text: 'Compacted 9 history items (~1200 tokens).', sourceEventSeq: 43 }
  gate.resolve(late)
  const outcome = await tracked[0][1]
  assert.deepEqual(outcome, { kind: 'done', result: late }, '宿主那份结果整个留着，一个字不改')
})

test('半秒内能定论的整份原样转交，不换成我们那句后台承诺', async () => {
  // 宿主的"没得压"与引擎深处的忙线都在模型调用**之前**判定，几十毫秒就有答案；
  // 那种时候还硬说一句后台承诺就是拿一句当场没法验证的话糊弄人（界面上连张卡都不会多）。
  const settled = { kind: 'success', text: 'No compactable history yet.' }
  const host = fakeHostCommand({ result: settled })
  const { deps } = runDeps(host)
  assert.deepEqual(await startCompact(deps, invocation()), settled)
})

test('宿主那份结果带的 sourceEventSeq 也一起转交（卡片点回摘要事件靠它）', async () => {
  const settled = { kind: 'success', text: 'Compacted 4 history items (~600 tokens).', sourceEventSeq: 57 }
  const host = fakeHostCommand({ result: settled })
  const { deps } = runDeps(host)
  const result = await startCompact(deps, invocation())
  assert.equal(result.sourceEventSeq, 57, '丢了它，界面就点不回那次摘要事件')
})

test('宿主在半秒内报的失败也只贴它的原文，不套我们那顶帽子', async () => {
  // 这条故意用一句"差一点像宿主原文"的话：认不认得都得原样贴（宿主以后新增的说法也走这条路）。
  const busy = { kind: 'error', text: 'Compaction is unavailable because this process has an active compaction.' }
  const host = fakeHostCommand({ result: busy })
  const { deps } = runDeps(host)
  assert.deepEqual(await startCompact(deps, invocation()), busy)
})

test('只换取消信号：递给宿主处理器的调用参数其余字段一律原样', async () => {
  const host = fakeHostCommand({ result: { kind: 'success', text: 'ok' } })
  const { deps } = runDeps(host)
  const controller = new AbortController()
  const agent = { id: 'session-y' }
  await startCompact(deps, invocation({
    agent, commandId: 'cmd-abc-7', signal: controller.signal, attachments: [{ type: 'text' }],
  }))
  const handed = host.calls[0]
  assert.equal(handed.agent, agent, '压哪条会话还是宿主自己判')
  assert.equal(handed.commandId, 'cmd-abc-7', '命令 id 要传下去：压缩事件按它折叠成同一张卡')
  assert.equal(handed.rawInput, '')
  assert.deepEqual(handed.attachments, [{ type: 'text' }], '附件也原样交回，插件不截')
  assert.notEqual(handed.signal, controller.signal, '不能再把 UI 请求那份 signal 递进去')
  controller.abort(new Error('浏览器把这条请求撤了'))
  assert.equal(controller.signal.aborted, true)
  assert.equal(handed.signal.aborted, false, '撤了请求不该撤掉这一趟压缩')
})

test('三种"现在压不成"共用宿主那句忙线原话，但日志分得清是哪一种', async () => {
  const cases = [
    { label: '这条会话已经有一趟在跑', options: { running: true }, why: 'already-running' },
    { label: '这一轮还没收口', options: { turnOpen: true }, why: 'turn-open' },
    { label: '这台没抓住宿主那份定义', options: { hasHost: false }, why: 'no-host-compact' },
  ]
  for (const item of cases) {
    const host = fakeHostCommand({ result: { kind: 'success', text: 'ok' } })
    const { deps, tracked, refusals } = runDeps(host, item.options)
    const result = await startCompact(deps, invocation())
    assert.equal(result.kind, 'error', item.label)
    assert.equal(result.text, HOST_NOT_NOW_TEXT, `${item.label}：界面上只能说宿主 :30 那句原话`)
    assert.deepEqual(refusals, [item.why], `${item.label}：日志要点名是哪一种（界面话一样，不然没人知道为什么被拒）`)
    assert.equal(tracked.length, 0, `${item.label}：拦下的这次不该记进结算账`)
    assert.equal(host.calls.length, 0, `${item.label}：也没叫宿主的处理器`)
  }
  assert.equal(HOST_NOT_NOW_TEXT, HOST_BUSY,
    '这句逐字抄宿主 :30；它本来就把"已经有一趟在压"与"agent 不空闲"写进同一句，我们只是照搬')
})

test('宿主处理器同步抛的意外只贴原因原文；原因空就退回那句忙线话', async () => {
  const host = fakeHostCommand({ syncThrow: new Error('engine exploded') })
  const { deps, tracked } = runDeps(host)
  const result = await startCompact(deps, invocation())
  assert.equal(result.kind, 'error')
  assert.equal(result.text, 'engine exploded', '不套"这次压缩没能开始："那种我们自己的帽子')
  assert.equal(tracked.length, 0)
  // error 回执不许空 text：宿主的 normalizeResult 拿到空白就当场抛
  // （packages/interaction/commands/src/index.ts:249-253），退回它自己那句比留半截状态好。
  const blank = runDeps(fakeHostCommand({ syncThrow: new Error('   ') }))
  assert.equal((await startCompact(blank.deps, invocation())).text, HOST_NOT_NOW_TEXT)
  assert.equal(compactErrorText(''), HOST_NOT_NOW_TEXT)
  assert.equal(compactErrorText('  '), HOST_NOT_NOW_TEXT)
  assert.equal(compactErrorText('boom'), 'boom')
})

test('那一趟晚到的失败只进日志：命令早已只带状态话地收口了', async () => {
  const gate = {}
  const host = fakeHostCommand({ gate })
  const { deps, tracked } = runDeps(host)
  const result = await startCompact(deps, invocation())
  assert.equal(result.kind, 'success', '命令当场收口，事后失败不改这条留痕')
  assert.equal(result.text, COMPACT_RUNNING_TEXT, '当场那句只是状态话，不是结论')
  gate.reject(Object.assign(new Error('manual compaction could not produce a smaller summary'), { code: 'summary' }))
  const outcome = await tracked[0][1]
  assert.equal(outcome.kind, 'failed')
  assert.match(outcome.reason, /smaller summary/u)
})

test('那一趟的几种收尾都收成看得见的结论', () => {
  const success = { kind: 'success', text: 'Compacted 9 history items (~900 tokens).', sourceEventSeq: 12 }
  assert.deepEqual(compactOutcome(success), { kind: 'done', result: success }, '成功那份整个留着')
  // 宿主没带文字也照样整个留着：我们不补一句自己的。
  assert.deepEqual(compactOutcome({ kind: 'success' }), { kind: 'done', result: { kind: 'success' } })
  assert.deepEqual(compactOutcome({ kind: 'error', text: 'Compaction did not finish cleanly.' }),
    { kind: 'failed', reason: 'Compaction did not finish cleanly.' })
  assert.equal(compactFailure('a bare string').reason, 'a bare string')
})

/* ---------------- B：走 apply() 的接线 ---------------- */

/**
 * 只实现 apply() 用到的那几项的假宿主。
 *
 * 命令表按宿主的分层口径造：全局那层**预先装着宿主自己那条 /compact**（英文说明照原文），
 * `find` / `list` 回的是"全局 + 这个 Agent 作用域覆盖"的合并结果
 * （packages/core/scope/src/store.ts:201-217）。这样"顶没顶掉"与"抓到的是谁的"在替身里都是
 * 看得见的，不是只看登记有没有抛错 —— 真机踩过那种"登记成功了、可它没盖住"的无声失败，
 * 就是靠这份合并视图当场自查出来的。
 *
 * @param hostCompact - 全局那层有没有宿主这条命令（没有 = 这台装配没装压缩功能）。
 * @param hostOptions - 交给"宿主那份定义"的处理器行为（gate / rejectWith / result / syncThrow）。
 * @param shadowThrows - 假装这个名字在这个作用域里已被占掉，登记当场抛错。
 * @param shadowWins - 关掉就模拟"登记落进去了、但合并视图里显的还是宿主那份"（真机踩过）。
 */
function harness({ liveAgents, hostCompact = true, shadowThrows = false, shadowWins = true, hostOptions = {} } = {}) {
  const scoped = []
  const unwound = []
  // 插件在哪些 Agent 的作用域里开了注入层、要的是哪些服务。
  const injectScopes = []
  const listeners = []
  const warns = []
  const infos = []
  const effects = []
  const host = fakeHostCommand(Object.keys(hostOptions).length > 0
    ? hostOptions
    : { result: { kind: 'success', text: 'Compacted 1 history items.' } })
  const globalTable = hostCompact
    ? [{ name: COMPACT_COMMAND_NAME, description: HOST_DESCRIPTION, definition: host.definition }]
    : []
  const session = { id: 'session-wired', surface: { nodes: [1], replaceGeneration: 0 }, append: () => ({ seq: 1, time: 1 }) }
  const makeAgent = (id) => ({
    id,
    session: id === session.id ? session : { ...session, id },
    followup: () => {},
    inbox: { nextTurn: [], nextStep: [] },
    /**
     * 这个 Agent 作用域里的注入层（替身里当场就叫回调，因为 commands 一直可用）：
     * 插件必须先从这里拿 commands 才登记得进这一层 —— 直接读 `agent.ctx.commands`
     * 会被 cordis 的注入闸门挡掉（真机实测就是这么静默不生效的）。
     */
    ctx: {
      inject(names, callback) {
        injectScopes.push({ owner: id, names })
        callback({
          commands: {
            register(definition) {
              if (shadowThrows) throw new Error(`command "${definition.name}" is already registered in this scope`)
              scoped.push({ definition, owner: id })
              return () => {
                unwound.push(`${id}:${definition.name}`)
              }
            },
          },
        })
      },
    },
  })
  const root = makeAgent(session.id)
  const global = []
  // 登记过哪些 HTTP 路由：遮蔽那一步出意外时，"别的接线有没有照常装上"要看得到。
  const routes = []
  const ctx = {
    sessionProjections: {
      register: async (definition) => {
        ctx.projection = definition
        return { stateOf: () => ({}), dispose: async () => {} }
      },
    },
    commands: {
      register(definition) {
        global.push(definition)
        globalTable.push({ name: definition.name, description: definition.description, definition })
        return () => {}
      },
      /** 此刻生效那一份（全局 + 这个 Agent 作用域的覆盖，近的占名字）。 */
      find(agent, name) {
        const merged = new Map(globalTable.map((row) => [row.name, row.definition]))
        if (shadowWins) {
          for (const row of scoped) {
            if (row.owner === agent.id) merged.set(row.definition.name, row.definition)
          }
        }
        return merged.get(name)
      },
      list(agent) {
        const merged = new Map(globalTable.map((row) => [row.name, { name: row.name, description: row.description }]))
        if (shadowWins) {
          for (const row of scoped) {
            if (row.owner === agent.id) merged.set(row.definition.name, { name: row.definition.name, description: row.definition.description })
          }
        }
        return [...merged.values()]
      },
    },
    agents: { turnBoundaryOf: () => ({ openTurnStartSeq: null }), list: () => ctx.liveAgents },
    sessions: { flush: async () => true },
    attachments: { readFileStream: () => (async function* empty() {})() },
    webServer: {
      register: (route) => {
        routes.push(route)
        return () => {}
      },
    },
    get: () => undefined,
    logger: {
      warn: (message) => warns.push(message),
      info: (message) => infos.push(message),
    },
    on(name, listener, options) {
      const entry = { name, listener, options }
      listeners.push(entry)
      return () => {
        const at = listeners.indexOf(entry)
        if (at >= 0) listeners.splice(at, 1)
      }
    },
    /** 插件每条登记都带了 label，测试就按 label 找那条 effect 的收尾，不去数登记顺序。 */
    effect(fn, label = '') {
      const returned = fn()
      effects.push({ label, dispose: typeof returned === 'function' ? returned : undefined })
      return returned
    },
  }
  ctx.liveAgents = liveAgents === undefined ? [root] : liveAgents
  const created = () => listeners.filter((entry) => entry.name === 'agent/created')
  const disposed = () => listeners.filter((entry) => entry.name === 'agent/disposed')
  // 按登记时写的 label 取那条 effect 的收尾，不去数下标：插件加一条登记就不该把测试挤歪。
  const byLabel = (label) => {
    const row = effects.find((entry) => entry.label === label)
    assert.ok(row !== undefined && typeof row.dispose === 'function', `没找到 label 为「${label}」的 effect 收尾`)
    return row.dispose
  }
  const compactHandler = (box, at = box.root) => {
    const row = box.scoped.find((item) => item.definition.name === COMPACT_COMMAND_NAME)
    return row.definition.handler(invocation({ agent: at }))
  }
  return {
    ctx, root, host, scoped, unwound, listeners, warns, infos, effects, injectScopes,
    created, disposed, makeAgent, global, routes, byLabel, compactHandler,
  }
}

test('装好之后，那条已经活着的会话上就把 /compact 顶掉了', async () => {
  const box = harness()
  await apply(box.ctx)
  const compact = box.scoped.filter((row) => row.definition.name === COMPACT_COMMAND_NAME)
  assert.equal(compact.length, 1, '每个 Agent 只该有一份遮蔽')
  assert.equal(compact[0].owner, box.root.id, '登记落在 agent 自己的作用域，不是全局')
  // 文案口径：这条命令连说明与第一方身份都逐字照搬宿主那份（口径的理由写在 src/compact.ts 头注）。
  // 抄 definitionId 不是凑数：补全菜单那张本地化 face 与 `/压缩` 这个中文别名都按它认（下面两条钉住）。
  assert.equal(compact[0].definition.description, HOST_DESCRIPTION,
    '命令说明要跟原版一字不差：改的只是"怕不怕断连"这条规则，不是用户读到的话')
  assert.equal(compact[0].definition.definitionId, HOST_DEFINITION_ID,
    '身份也照抄：漏了它这条就成了"另一份定义"，宿主的菜单 face 与中文别名都会跟着丢')
  assert.equal(COMPACT_HOST_DEFINITION_ID, HOST_DEFINITION_ID, '照抄的是宿主 builtin 表里 compact 那一项')
})

test('遮蔽登记前先在这条会话的作用域里开 commands 注入（不然是被闸门挡掉的静默不生效）', async () => {
  const box = harness()
  await apply(box.ctx)
  // 真机踩过：直接读 agent.ctx 上的 commands 会回 `cannot get property "commands" without inject`，
  // 于是这一层静默不上岗 —— 宿主的每-Agent 挂载写法就是先开一层注入
  // （packages/subagent/subagent-dsh-sdk/tests/fixtures/loader/scoped-tool-subagent.ts:18-27）。
  assert.deepEqual(box.injectScopes, [{ owner: box.root.id, names: ['commands'] }])
})

test('全局那层这条插件一条命令都不登记：编辑走自有路由，也不去顶全局的 /compact', async () => {
  const box = harness()
  await apply(box.ctx)
  assert.deepEqual(box.global.map((definition) => definition.name), [],
    '从前这里登记的是 /edit-message；编辑改走 POST /session-expand/edit 之后，全局那层该是空的 —— '
    + '目录里多一行，菜单里就多一行画不出图标与本地化标题的裸行（src/edit-route.ts 头注）')
})

test('借的是宿主那份实现：顶掉之后按下的还是宿主的处理器', async () => {
  const box = harness()
  await apply(box.ctx)
  const result = await box.compactHandler(box)
  assert.equal(result.kind, 'success')
  assert.equal(box.host.calls.length, 1, '这一趟要交回宿主的处理器')
  assert.equal(box.host.calls[0].agent, box.root)
  assert.equal(box.host.calls[0].signal.aborted, false, '换掉的取消信号不该是被掐断的那条请求')
})

test('这台装配压根没有 /compact 就不顶，也不假装自己能压', async () => {
  const box = harness({ hostCompact: false })
  await apply(box.ctx)
  assert.equal(box.scoped.length, 0, '没有宿主的实现可借，顶上去只会多一条报错的命令')
  assert.deepEqual(box.warns, [], '这台装配没装压缩功能是装配事实，不是出错')
  assert.match(box.infos.join('\n'), /没有宿主的 \/compact/u, '但仍要交代一句这一层为什么没上岗')
})

test('新建的会话也顶得到，同一个会话不登记第二次', async () => {
  const box = harness({ liveAgents: [] })
  await apply(box.ctx)
  assert.equal(box.scoped.length, 0, '没有活着的会话时一条都不登记')
  const listener = box.created()[0]
  const second = box.makeAgent('session-new')
  listener.listener({ agent: second, source: 'startup' })
  listener.listener({ agent: second, source: 'resume' })
  assert.equal(box.scoped.length, 1, '同一个 Agent 第二次 created 不再登记')
  assert.equal(box.scoped[0].owner, 'session-new')
})

test('订阅这两条 agent 事件都必须带 { global: true }：否则可能一句都听不到', async () => {
  const box = harness()
  await apply(box.ctx)
  for (const name of ['agent/created', 'agent/disposed']) {
    const entry = box.listeners.find((row) => row.name === name)
    assert.ok(entry !== undefined, `没有订阅 ${name}`)
    // 这两条事件都在 agent 自己的 carrier 上派发，cordis 每次派发都过 context filter；
    // 宿主自己订阅 agent/created 也写了这一项（packages/api/session-controller/src/state/listener.ts:46）。
    assert.equal(entry.options?.global, true, `${name} 不带 global 就是一个可能永远不响的挂钩`)
  }
})

test('会话退场后账要清掉：同一条 id 再打开还能重新顶一次', async () => {
  const box = harness()
  await apply(box.ctx)
  assert.equal(box.scoped.length, 1)
  box.disposed()[0].listener({ agent: box.root })
  assert.ok(box.unwound.includes(`${box.root.id}:compact`), '退场时把那份登记吐回去')
  box.created()[0].listener({ agent: box.root, source: 'resume' })
  assert.equal(box.scoped.length, 2, '同一条 id 重新活过来要能再顶一次，不能因为账上认得就不干活')
})

test('登记落进去了但没盖住宿主的，也要当场说话（真机踩过这种无声失败）', async () => {
  const box = harness({ shadowWins: false })
  await apply(box.ctx)
  assert.equal(box.scoped.length, 1, '登记本身没抛，问题出在合并视图里显的还是别人那份')
  assert.match(box.warns.join('\n'), /眼里的 \/compact 仍不是本插件那份处理器/u)
  assert.match(box.warns.join('\n'), new RegExp(HOST_DESCRIPTION, 'u'), '要把此刻显的那份原话带出来，才看得出被谁占着')
})

test('真的盖住了就只报一句就位：别拿 warn 吓人', async () => {
  const box = harness()
  await apply(box.ctx)
  assert.deepEqual(box.warns, [])
  assert.match(box.infos.join('\n'), /\/compact 遮蔽层就位/u, '启动时留一行交代，出问题第一眼就看这里')
})

test('顶名字被别家占了也只记一句 warn，绝不把这条会话的创建拖挂', async () => {
  const box = harness({ shadowThrows: true })
  await apply(box.ctx)
  const listener = box.created()[0]
  // 宿主的 agent/created 是串行派发、监听者抛错会让这条会话的创建一起判失败，所以必须吞住。
  assert.doesNotThrow(() => listener.listener({ agent: box.makeAgent('session-quiet'), source: 'startup' }))
  assert.match(box.warns.join('\n'), /session-quiet/u, 'warn 要点名是哪条会话没顶成')
  assert.match(box.warns.join('\n'), /仍走宿主原样/u)
  assert.ok(box.routes.some((route) => route.path === '/session-expand/edit'),
    '遮蔽没顶成也不该牵连别的接线：编辑的落盘路由照旧登记着')
})

test('插件先退场就把遮蔽收回，别再冒充改了规则', async () => {
  const box = harness()
  await apply(box.ctx)
  box.byLabel('session-expand: /compact 交给宿主后台跑')()
  assert.deepEqual(box.unwound, [`${box.root.id}:compact`])
  assert.equal(box.created().length, 0, '也不再听新的 agent/created')
  assert.equal(box.disposed().length, 0, '也不再听 agent/disposed')
})

test('那一趟没结算之前不许退场：留下一条没配对的 compaction/start 会锁住下次压缩', async () => {
  const gate = {}
  const box = harness({ hostOptions: { gate } })
  await apply(box.ctx)
  const result = await box.compactHandler(box)
  assert.equal(result.kind, 'success', '命令按"只等一眼"当场就收口了')
  const quiesce = box.byLabel('session-expand: 等后台压缩收尾')
  let released = false
  const waiting = Promise.resolve().then(quiesce).then(() => {
    released = true
  })
  await new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
  assert.equal(released, false, '那一趟还在跑，收尾就该等着')
  gate.resolve({ kind: 'success', text: 'Compacted 2 history items.' })
  await waiting
  assert.equal(released, true)
})

test('跑成与跑砸各留一句日志（界面上看的是压缩事件，不是这两句）', async () => {
  const box = harness()
  await apply(box.ctx)
  await box.compactHandler(box)
  await new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
  assert.match(box.infos.join('\n'), /这次压缩收尾：Compacted 1 history items/u, '留一句可查的话')
  assert.deepEqual(box.warns, [])

  const bad = harness({ hostOptions: { result: { kind: 'error', text: 'Compaction could not produce a useful summary.' } } })
  await apply(bad.ctx)
  await bad.compactHandler(bad)
  await new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
  assert.match(bad.warns.join('\n'), /这次压缩没跑成/u)
  assert.match(bad.warns.join('\n'), /useful summary/u, '原因照宿主给的原话进日志，不另编')
})

test('连按两下：第一下派出去，第二下当场被拒（不会排两趟）', async () => {
  const gate = {}
  const box = harness({ hostOptions: { gate } })
  await apply(box.ctx)
  const first = await box.compactHandler(box)
  assert.equal(first.kind, 'success')
  assert.equal(first.text, COMPACT_RUNNING_TEXT, '这一趟要等模型，就此交给后台，只留一句状态话')
  const second = await box.compactHandler(box)
  assert.equal(second.kind, 'error')
  assert.equal(second.text, HOST_NOT_NOW_TEXT, '拒的话用宿主 :30 那句原文')
  assert.equal(box.host.calls.length, 1, '只该真跑一趟')
  gate.resolve({ kind: 'success', text: 'Compacted 3 history items.' })
  await new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
  const third = await box.compactHandler(box)
  assert.equal(third.kind, 'success', '第一趟结算完之后，再按就又算一次新的')
})

/* ---------------- C：文案与源码形状 ---------------- */

test('这条命令只有三句拒答是宿主的原文，插件自己的话只有那一句状态话', () => {
  // 三句拒答逐字抄宿主；"半秒内定论"那一路整份转交宿主的账；唯一一句自写的话是状态话，
  // 用来顶掉宿主那句读起来像压完了的兜底词「已完成」。口径与理由写在 src/compact.ts 头注「文案口径」。
  assert.equal(HOST_USAGE_TEXT, HOST_USAGE,
    '带参数那句：packages/compaction/command-compact/src/index.ts:15 的原文')
  assert.equal(HOST_NOT_NOW_TEXT, 'Compaction is unavailable because this process has an active compaction, or the agent is not idle.',
    '压不成那句：同文件 :30 的原文；它本来就把"已经有一趟在压"与"agent 不空闲"写进同一句，照搬就不区分说法')
  assert.equal(COMPACT_RUNNING_TEXT, '正在压缩上下文',
    '状态话就这一句；宿主自己那张表的 running 词条是「正在压缩…」/「Compacting context…」（locale.ts:166 与 :395）')
})

test('源码钉住命门：只换取消信号、只等一眼、不许死等那一趟', async () => {
  const source = await readFile(new URL('../src/compact.ts', import.meta.url), 'utf8')
  assert.match(source, /host\.handler\(\{ \.\.\.invocation, signal: NO_REQUEST_CANCELLATION \}\)/u,
    '只换 signal，其余字段原样交回宿主的处理器')
  assert.doesNotMatch(source, /handler\(\{[^}]*signal: invocation\.signal/u,
    '把 invocation.signal 递回去就等于把压缩还挂在浏览器连接上')
  assert.match(source, /export const COMPACT_GRACE_MS = 500/u, '那"一眼"得有界，且界是写死的数')
  assert.match(source, /Promise\.race\(\[settled, sleep\(COMPACT_GRACE_MS\)/u,
    '超点就只带状态话收口；直接 await 那一趟就是原来的毛病')
  assert.doesNotMatch(source, /await task\b|await host\.handler/u, '不许死等宿主那一趟')
  // 两条硬钉：超时那一路只许带那一句状态话；定论那一路必须整份转交宿主结果。
  // 自写那套结构（六句表 / 中英并列 / echo 对照表）一概不许回来。
  assert.match(source, /if \(early === undefined\) return \{ kind: 'success', text: COMPACT_RUNNING_TEXT \}/u,
    '交给后台那一路只带状态话：不带 text 会被宿主兜底成「已完成」，多带一句就是我们又在编结论')
  assert.match(source, /return early\.result/u, '半秒内定论就整份转交宿主结果，连 sourceEventSeq 都不丢')
  assert.doesNotMatch(source, /COMPACT_COPY|compactText\(|COMPACT_ECHO_ZH|compactEchoText|REFUSAL_JOIN/u,
    '自写文案那套结构不许回来：宿主卡片自己会说话，我们只转交')
})

test('遮蔽层的写法钉死：先开注入再登记、抓定义在前、两条事件都带 global', async () => {
  const source = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8')
  assert.match(source, /ctx\.on\('agent\/created', \(\{ agent \}\) => \{ shadowCompact\(agent\) \}, \{ global: true \}\)/u)
  assert.match(source, /ctx\.on\('agent\/disposed', \(\{ agent \}\) => \{ forgetCompact\(agent\) \}, \{ global: true \}\)/u)
  // 被闸门挡掉的那种读法不许回来：真机实测它只会静默不生效（注释里提一句可以，
  // 所以禁的是"点属性访问"这个形状，不是这个名字本身）。
  assert.doesNotMatch(source, /agent\.ctx\.commands\./u, '要从 agent.ctx.inject 拿到的子上下文里读 commands')
  assert.match(source, /agent\.ctx\.inject\(\['commands'\],/u)
  assert.match(source, /scoped\.commands\.register\(compactCommand\)/u)
  const findAt = source.indexOf('ctx.commands.find(agent, COMPACT_COMMAND_NAME)')
  const registerAt = source.indexOf('scoped.commands.register(compactCommand)')
  assert.ok(findAt > 0 && registerAt > findAt, '必须先抓宿主那份定义再登记遮蔽：登记之后合并视图里只剩我们那份')
  assert.match(source, /等后台压缩收尾/u, '卸载要等那一趟结算的 effect 还在')
})
