/**
 * 真机验收脚本（需要一份正在运行的 DSH）：走宿主自己的接口跑完
 * 「发问 → 编辑 → 回退 → 重新回答 → 再追问」，并从会话事件与投影读数里逐项核对。
 *
 * 用法：
 *   node tests/live/api-e2e.mjs --url "http://127.0.0.1:PORT/?token=…"
 * `--url` 直接用 DSH 启动时打印的那一行「dsh web: http://…?token=…」整条。
 * 可选 `--keep` 保留它新建的会话（默认也保留：本脚本不删会话）。
 *
 * 这条脚本会真发模型请求（三次），所以它不在离线门禁里；接口形状核对
 * packages/api/session-controller/src/types.ts（`SessionPageRequest.address`、`SessionPromptRequest`）
 * 与 packages/client/connection/src/rpc-schema.ts（`client-request` 信封）。
 *
 * @module tests/live/api-e2e
 */

const argv = process.argv.slice(2)
const at = argv.indexOf('--url')
const launch = at >= 0 ? argv[at + 1] : undefined
if (launch === undefined || launch === '') {
  console.error('usage: node tests/live/api-e2e.mjs --url "http://127.0.0.1:PORT/?token=…"')
  process.exit(2)
}

const entry = new URL(launch)
const origin = `${entry.protocol}//${entry.host}`
const token = entry.searchParams.get('token')
if (token === null) {
  console.error('--url 必须带 ?token=…（DSH 启动时打印的那一行）')
  process.exit(2)
}

/** 模型回答慢时最多等各等多久。 */
const WAIT_MS = 300_000
const POLL_MS = 2_000

let cookie = ''
let rpcSeq = 0

const capture = (response) => {
  for (const value of response.headers.getSetCookie?.() ?? []) {
    const pair = value.split(';')[0]
    if (pair !== undefined && pair.includes('=')) cookie = pair
  }
}

const brief = (value) => JSON.stringify(value).slice(0, 240)

/** 调一个宿主 Remote 端点：POST /api/<namespace>/<method>，载荷只有具名 args。 */
async function call(namespace, method, args_) {
  rpcSeq += 1
  const response = await fetch(`${origin}/api/${namespace}/${method}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(cookie === '' ? {} : { cookie }),
    },
    body: JSON.stringify({
      type: 'client-request',
      rpcId: `e2e-${rpcSeq.toString().padStart(3, '0')}-${Math.random().toString(36).slice(2, 8)}`,
      method: `${namespace}/${method}`,
      payload: { args: args_ },
    }),
  })
  capture(response)
  const text = await response.text()
  let message
  try {
    message = JSON.parse(text)
  } catch {
    throw new Error(`${namespace}/${method} → HTTP ${String(response.status)}，返回不是 JSON：${text.slice(0, 200)}`)
  }
  const result = message?.result ?? message
  if (!response.ok || result?.ok !== true) {
    throw new Error(`${namespace}/${method} → HTTP ${String(response.status)}：${brief(result?.error ?? message)}`)
  }
  return result.value
}

const address = (sessionId) => ({ kind: 'session', sessionId })

/** 读事件流水账；`session/events` 的页里字段名按返回实际形状取。 */
async function readEvents(sessionId) {
  const page = await call('session', 'events', {
    request: { address: address(sessionId), maxMessages: 500 },
  })
  const list = page?.events ?? page?.records ?? page?.items ?? []
  if (!Array.isArray(list)) {
    throw new Error(`session/events 返回里没有事件数组，实际形状：${brief(page)}`)
  }
  // 页里的每一项是 { type: 'event', event: {…} } 的包装；剥掉包装再断言。
  return list.map((item) => item?.event ?? item)
}

/** 等这一轮收口：宿主的 running 变 false 即空闲。 */
async function waitIdle(sessionId) {
  const deadline = Date.now() + WAIT_MS
  for (;;) {
    const state = await call('session', 'state', { request: { sessionId } })
    if (state?.running === false) return state
    if (Date.now() > deadline) throw new Error(`等待空闲超时（${String(WAIT_MS / 1000)} 秒），仍在运行`)
    await new Promise((resolve) => {
      setTimeout(resolve, POLL_MS)
    })
  }
}

const textOf = (event) => (event?.data?.message?.content ?? event?.data?.content ?? [])
  .filter((block) => block.type === 'text')
  .map((block) => block.text ?? '')
  .join('')

const checks = []
function check(name, ok, detail) {
  checks.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === undefined || detail === '' ? '' : ` — ${detail}`}`)
}

// ------------------------------------------------------------------ 流程

const login = await fetch(`${origin}/?token=${token}`, { redirect: 'manual' })
capture(login)
if (cookie === '') {
  console.error(`登录没拿到 cookie：HTTP ${String(login.status)}`)
  process.exit(1)
}
console.log('· 已登录测试实例')

const created = await call('session', 'create', { request: { cwd: 'D:/dsh-test' } })
const sessionId = created?.sessionId
if (typeof sessionId !== 'string') {
  console.error(`创建会话失败：${brief(created)}`)
  process.exit(1)
}
console.log(`· 新建会话 ${sessionId}`)

const RED = '我喜欢的颜色是红色'
const BLUE = '我喜欢的颜色是蓝色'

await call('session', 'prompt', {
  request: {
    requestId: `e2e-p1-${Math.random().toString(36).slice(2, 8)}`,
    sessionId,
    mode: 'queue',
    content: [{ type: 'text', text: `背景：${RED}。只回答两个字：好的` }],
  },
})
await waitIdle(sessionId)
const first = await readEvents(sessionId)
const firstUser = first.find((event) => event.type === 'user/message' && event.surfaceOp === 'append' && event.data?.source?.kind === 'user')
const firstAnswer = first.filter((event) => event.type === 'assistant/message').at(-1)
check('第一问已发出并得到回答', firstUser !== undefined && firstAnswer !== undefined,
  `提问记录 seq=${String(firstUser?.seq)} 消息 id=${String(firstUser?.data?.id)}；回答 seq=${String(firstAnswer?.seq)}`)
if (firstUser === undefined) {
  console.error(`拿不到第一条真人提问，事件形状：${brief(first.slice(-4))}`)
  process.exit(1)
}

// 编辑这条提问：正文改成「蓝色」，期望它之后的内容全部退出有效会话。
const line = `/edit-message ${JSON.stringify({ messageId: firstUser.data.id, text: `背景：${BLUE}。只回答两个字：好的` })}`
// 网关按查找参数收 agentId（宿主方法签名里的 agent 在 wire 上是 agentId）。
const executed = await call('commands', 'execute', { agentId: sessionId, line, submittedAttachments: [] })
const commandResult = executed?.result ?? executed
check('/edit-message 命令被宿主接受并报告成功', commandResult?.kind === 'success', brief(commandResult?.text ?? commandResult))

await waitIdle(sessionId)
const after = await readEvents(sessionId)
const replacement = after.filter((event) => event.type === 'user/message'
  && event.surfaceOp !== undefined && event.surfaceOp !== 'append').at(-1)
check('日志里出现了替换版消息（带 replace 定位）', replacement !== undefined)
if (replacement === undefined) {
  console.error(`事件里没有替换版消息；最后几条：${brief(after.slice(-5).map((event) => ({ type: event.type, seq: event.seq, surfaceOp: event.surfaceOp })))}`)
} else {
  check('替换版消息顶替的是「原消息到最新一条」', replacement.surfaceOp?.startSeq === firstUser.seq
    && (replacement.sourceEventSeqs ?? []).includes(firstUser.seq),
  `区间 ${String(replacement.surfaceOp?.startSeq)}…${String(replacement.surfaceOp?.endSeq)}，点名退出 ${String((replacement.sourceEventSeqs ?? []).length)} 条`)
  const newAnswer = after.filter((event) => event.type === 'assistant/message' && event.seq > replacement.seq).at(-1)
  check('模型从新内容重新给出了回答', newAnswer !== undefined && textOf(newAnswer).length > 0, textOf(newAnswer).slice(0, 60))
  check('原消息与它原来的回答仍留在流水账里',
    after.some((event) => event.seq === firstUser.seq) && after.some((event) => event.seq === firstAnswer?.seq),
    `事件总数 ${String(after.length)} 条`)
  const wake = after.filter((event) => event.type === 'user/message' && event.surfaceOp === 'append'
    && (event.data?.content ?? []).length === 0)
  check('有一条空正文的续写记录（宿主自身的「继续」同形状）', wake.length >= 1, `空正文记录 seq=${wake.map((event) => String(event.seq)).join(', ')}`)
}

// 投影读数：已替换 / 已回退 / 有效轮次要能到接口这一侧（浏览器读的是同一份）。
const projections = await call('session', 'projections', { request: { sessionId } })
const view = projections?.values?.sessionEdit
check('投影读数 sessionEdit 已随会话下发', view !== undefined && typeof view === 'object', brief(projections?.values === undefined ? projections : { keys: Object.keys(projections.values).length }))
if (view !== undefined) {
  const replaced = view.statuses?.[String(firstUser.seq)]
  check('原消息位置标着「已替换」，正文是改后的版本', replaced?.state === 'replaced'
    && String(replaced.content?.[0]?.text ?? '').includes('蓝色'))
  const rolledBack = Object.keys(view.statuses ?? {}).filter((seq) => view.statuses[seq]?.state === 'rolled-back')
  check('原来那条回答标着「已回退」', rolledBack.includes(String(firstAnswer?.seq)),
    `已回退序号：${rolledBack.join(', ') || '（无）'}`)
  check('有效轮数没有因为编辑多出一轮', view.effectiveTurns === 1, `effectiveTurns=${String(view.effectiveTurns)}，有效成员 ${String((view.nodes ?? []).length)} 条`)
  check('已退出条数与日志一致', view.rolledBackCount === rolledBack.length, `rolledBackCount=${String(view.rolledBackCount)}`)
  // 版本清单：界面靠它显示哪一版正文、并按各版占用的轮次切换下方历史。
  const versions = view.positions?.[String(firstUser.seq)]?.versions ?? []
  const turnsOf = (index) => versions[index]?.turns ?? []
  check('读数给出这条消息的版本清单（原始 + 改后，各版轮次窗口互不重叠）',
    versions.length === 2
    && String(versions[0]?.blocks?.[0]?.text ?? '').includes(RED)
    && String(versions[1]?.blocks?.[0]?.text ?? '').includes(BLUE)
    && versions[0]?.rowTo === versions[1]?.seq
    && turnsOf(0).length >= 1
    && turnsOf(0).every((turn) => !turnsOf(1).includes(turn)),
  `版本 ${String(versions.length)}；第 1 版轮次 ${JSON.stringify(turnsOf(0))}，第 2 版轮次 ${JSON.stringify(turnsOf(1))}`)

  // 界面上不再显示那两行提示：读数要点名给出它们的行身份，且对得上日志里我们自己产生的那两条记录。
  const quiet = view.quiet ?? {}
  const ourCommands = after.filter((event) => event.type === 'command/run' && event.data?.name === 'edit-message')
    .map((event) => event.data?.commandId)
  const ourWakes = after.filter((event) => event.type === 'user/message' && event.surfaceOp === 'append'
    && (event.data?.content ?? []).length === 0 && event.data?.source?.kind === 'retry')
    .map((event) => event.data?.id)
  check('读数点名要收起这两行：命令留痕与续写回执的身份都对得上日志',
    JSON.stringify(quiet.commandIds ?? []) === JSON.stringify(ourCommands)
    && (quiet.wakeIds ?? []).length === 1 && ourWakes.includes((quiet.wakeIds ?? [])[0]),
  `点名命令 ${JSON.stringify(quiet.commandIds ?? [])}（日志 ${JSON.stringify(ourCommands)}）；点名续写 ${JSON.stringify(quiet.wakeIds ?? [])}（日志同类 ${JSON.stringify(ourWakes)}）`)
}

// 行为检验：被回退的「红色」不该再影响模型，改后的「蓝色」要作数。
await call('session', 'prompt', {
  request: {
    requestId: `e2e-p2-${Math.random().toString(36).slice(2, 8)}`,
    sessionId,
    mode: 'queue',
    content: [{ type: 'text', text: '我前面给你的背景里，我喜欢的颜色是什么？只回答颜色名，不要解释。' }],
  },
})
await waitIdle(sessionId)
const asked = await readEvents(sessionId)
const askAnswer = asked.filter((event) => event.type === 'assistant/message').at(-1)
const answerText = textOf(askAnswer)
check('追问回答的是改后的「蓝色」，不是被回退的「红色」', answerText.includes('蓝') && !answerText.includes('红'),
  `回答：${answerText.slice(0, 80)}`)

// 浏览器半区：宿主要把插件的 client.js 排进页面的模块表，界面才可能长出「编辑」入口。
const page = await fetch(`${origin}/`, { headers: { cookie } })
const html = await page.text()
/**
 * 从启动页里取出宿主写的模块表 JSON。不能"找到的第一个 `{` 到最后一个 `}`"那样切：
 * 页面上 `__DSH_BOOT__` 这个名字也可能先出现在样式或别处，一切就切到 CSS 上
 * （实测换一次实例启动就崩在这里）。宿主实际写的是 `window["__DSH_BOOT__"] = {…}`，
 * 所以名字后面要跨过 `"`、`]`、空白与 `=`，到第一个 `{` 再按括号配对切出来。
 */
const extractBootJson = (page) => {
  const skipSeparator = (from) => {
    let i = from
    while (i < page.length && /["\]\s=]/u.test(page[i] ?? '')) i += 1
    return i
  }
  let at = page.indexOf('__DSH_BOOT__')
  while (at >= 0) {
    const i = skipSeparator(at + '__DSH_BOOT__'.length)
    if (page[i] === '{') {
      let depth = 0
      let quote = null
      for (let j = i; j < page.length; j += 1) {
        const ch = page[j]
        if (quote !== null) {
          if (ch === '\\') j += 1
          else if (ch === quote) quote = null
          continue
        }
        if (ch === '"' || ch === '\'') quote = ch
        else if (ch === '{') depth += 1
        else if (ch === '}') {
          depth -= 1
          if (depth === 0) return page.slice(i, j + 1)
        }
      }
    }
    at = page.indexOf('__DSH_BOOT__', at + 1)
  }
  return '{}'
}
const bootJson = extractBootJson(html)
let bootEntries = []
try {
  bootEntries = JSON.parse(bootJson)?.entries ?? []
} catch {
  check('页面注入了宿主启动数据（含客户端模块表）', false, `解析失败：${bootJson.slice(0, 120)}`)
}
const own = bootEntries.find((item) => item?.id === '@jie2gg/dsh-plugin-session-expand')
check('浏览器半区已进页面模块表', own !== undefined, own === undefined ? `模块表 ${String(bootEntries.length)} 行里没有本插件` : `inject=${JSON.stringify(own.inject ?? [])} immediately=${String(own.immediately)}`)
// 官方零件的来路：宿主通用组件包要和插件在同一张模块表里，浏览器半区的 require 才命中。
const kit = bootEntries.find((item) => item?.id === '@deepseek-ai/dsh-client-ui-primitives')
check('宿主通用组件包在同一张模块表里（官方零件取得到）', kit !== undefined,
  kit === undefined ? '模块表里没有 @deepseek-ai/dsh-client-ui-primitives' : `immediately=${String(kit.immediately)}`)
if (own?.url !== undefined) {
  const asset = await fetch(`${origin}/${String(own.url).replace(/^\/+/u, '')}`, { headers: { cookie } })
  const js = await asset.text()
  check('浏览器脚本可取得、形状符合宿主要求（经典脚本 + 一次模块注册）',
    asset.status === 200 && js.includes('window.__ModuleLoader__.load(')
    && !/^(?:import|export)[ {=(]/mu.test(js),
  `HTTP ${String(asset.status)}，${String(js.length)} 字节`)
  check('浏览器脚本按声明的说明符取宿主官方零件',
    js.includes("require('@deepseek-ai/dsh-client-ui-primitives/client')"),
  `脚本 ${String(js.length)} 字节`)
  // 编辑器不该又挂回那个零高自定位弹层锚：那样它在界面上看不见。
  check('产物里不再登记输入区浮层座位（编辑就在消息行里）',
    !js.includes("'conversation.input.overlay'"),
  `脚本 ${String(js.length)} 字节`)
}

const failed = checks.filter((item) => !item.ok)
console.log('')
console.log(failed.length === 0
  ? `验收通过：${String(checks.length)} 项检查全部符合预期。`
  : `验收未过：${String(failed.length)}/${String(checks.length)} 项不符 —— ${failed.map((item) => item.name).join('；')}`)
console.log(`会话 ${sessionId} 的流水账共 ${String(asked.length)} 条事件（含被回退的历史）；可在 Web 界面里打开这条会话目视核对徽标。`)
process.exitCode = failed.length === 0 ? 0 : 1
