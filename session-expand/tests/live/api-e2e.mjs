/**
 * 真机验收脚本（需要一份正在运行的 DSH）：走宿主自己的接口跑完
 * 「发问 → 编辑（随命令带一张图片附件）→ 回退 → 重新回答 → 再追问 → 再编辑一次」，
 * 并从会话事件与投影读数里逐项核对。
 *
 * 这一轮编辑改到 DSH 官方发送框里做，界面那条路走的是
 * `claim.submit → /edit-message {"seq":…,"text":…} + 附件`；
 * 本脚本用同一条接口形状（命令带 seq 定位 + `submittedAttachments`），把宿主那侧的
 * 附件落库、块序、连续编辑保留原附件这几件事钉死，界面上的芯片交给 browser-e2e.mjs。
 *
 * 用法：
 *   node tests/live/api-e2e.mjs --url "http://127.0.0.1:PORT/?token=…"
 * `--url` 直接用 DSH 启动时打印的那一行「dsh web: http://…?token=…」整条。
 * 本脚本会为验收另建一条一次性会话并**真的把它删掉**（这是「删除会话」那条路由的现场核对：
 * 清单里没了、盘上产物目录也没了、过几秒还没复活）；主线那条会话照旧留着。
 *
 * 这条脚本会真发模型请求（三次），所以它不在离线门禁里；接口形状核对
 * packages/api/session-controller/src/types.ts（`SessionPageRequest.address`、`SessionPromptRequest`）
 * 与 packages/client/connection/src/rpc-schema.ts（`client-request` 信封）。
 *
 * @module tests/live/api-e2e
 */

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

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
// 每一次编辑都要等那一轮模型收完才能做下一次（宿主在生成中会拒绝编辑）。
// 这个真机环境里的模型有时会绕到工具里去、一轮跑十几分钟也出现过，所以给足 15 分钟：
// 超时只说明"还没 idle"，不代表功能坏了 —— 撞到先重跑一次再判。
const WAIT_MS = 900_000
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
async function waitIdle(sessionId, ms = WAIT_MS) {
  const deadline = Date.now() + ms
  for (;;) {
    const state = await call('session', 'state', { request: { sessionId } })
    if (state?.running === false) return state
    if (Date.now() > deadline) throw new Error(`等待空闲超时（${String(ms / 1000)} 秒），仍在运行`)
    await new Promise((resolve) => {
      setTimeout(resolve, POLL_MS)
    })
  }
}

/**
 * 让这一轮尽快收口，别干等模型把一轮长任务跑完。
 *
 * 附件保留清单那几项验的是**替换记录里的内容块**，跟模型答什么、答多久都不相干；
 * 但下一次编辑必须等这一轮关闭才不被宿主的忙线守卫拒绝，所以这里主动走公开接口
 * `session/cancel`（`api/session-controller/src/index.ts:484-492`：取消当前轮、保留待处理输入），
 * 取消后待处理的续写还会再起一轮，所以最多取消四轮。真机实测这个环境的模型有时会
 * 跑去用工具，一轮十几分钟，干等会把验收拖成半小时以上。
 */
async function settleSoon(sessionId) {
  for (let round = 0; round < 4; round += 1) {
    try {
      return await waitIdle(sessionId, 45_000)
    } catch {
      // 网关的参数名就是 request：整包要写成 `{request:{…}}`（直接铺平会被判 arguments-invalid）
      await call('session', 'cancel', { request: { sessionId } })
    }
  }
  throw new Error('连续取消四次这一轮还没收口：环境里的模型可能卡在工具循环里')
}

const textOf = (event) => (event?.data?.message?.content ?? event?.data?.content ?? [])
  .filter((block) => block.type === 'text')
  .map((block) => block.text ?? '')
  .join('')
/** 一段内容块里的正文：块序改成"附件在前"以后不能再按 content[0] 取正文了。 */
const textOfBlocks = (blocks) => (blocks ?? [])
  .filter((block) => block.type === 'text')
  .map((block) => block.text ?? '')
  .join('')
/** 随编辑提交的那张图片落库后的 durable id：最后一段"再编辑一次"要核对它没被丢掉。 */
let carriedImageId = null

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
/** 1×1 的 PNG：随命令提交的那张"发送框里新加的图"，宿主会落库成 durable 引用。 */
const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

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

// 编辑这条提问：正文改成「蓝色」并随命令带一张图片附件，期望它之后的内容全部退出有效会话。
const line = `/edit-message ${JSON.stringify({ seq: firstUser.seq, text: `背景：${BLUE}。只回答两个字：好的` })}`
// 网关按查找参数收 agentId（宿主方法签名里的 agent 在 wire 上是 agentId）。
const executed = await call('commands', 'execute', {
  agentId: sessionId,
  line,
  submittedAttachments: [{ type: 'image', mediaType: 'image/png', data: TINY_PNG, name: 'e2e-edit.png' }],
})
const commandResult = executed?.result ?? executed
check('/edit-message 命令（seq 定位 + 带附件）被宿主接受并报告成功', commandResult?.kind === 'success',
  brief(commandResult?.text ?? commandResult))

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

  // 附件：命令声明了 input.attachments，宿主把图片落库后交给我们写进替换记录。
  const blocksOf = (event) => (event?.data?.content ?? [])
  const shape = blocksOf(replacement).map((block) => block.type)
  const carried = blocksOf(replacement).filter((block) => block.type === 'image')
  check('随编辑提交的图片被宿主落成 durable 附件', carried.length === 1
    && typeof carried[0]?.attachment?.attachmentId === 'string'
    && typeof carried[0]?.attachment?.bytes === 'number',
  `附件 ${JSON.stringify(carried.map((block) => ({ id: block.attachment?.attachmentId, bytes: block.attachment?.bytes })))}`)
  check('替换记录按宿主发送框的口径排块：附件在前、正文在后',
    shape.length >= 2 && shape[0] === 'image' && shape.at(-1) === 'text', `块序 ${JSON.stringify(shape)}`)
  carriedImageId = carried[0]?.attachment?.attachmentId ?? null
}

// 投影读数：已替换 / 已回退 / 有效轮次要能到接口这一侧（浏览器读的是同一份）。
const projections = await call('session', 'projections', { request: { sessionId } })
const view = projections?.values?.sessionEdit
check('投影读数 sessionEdit 已随会话下发', view !== undefined && typeof view === 'object', brief(projections?.values === undefined ? projections : { keys: Object.keys(projections.values).length }))
if (view !== undefined) {
  const replaced = view.statuses?.[String(firstUser.seq)]
  check('原消息位置标着「已替换」，正文是改后的版本', replaced?.state === 'replaced'
    && textOfBlocks(replaced.content).includes('蓝色'),
  `正文：${textOfBlocks(replaced.content).slice(0, 60)}`)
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
    && textOfBlocks(versions[0]?.blocks).includes(RED)
    && textOfBlocks(versions[1]?.blocks).includes(BLUE)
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

// 再编辑同一条一次（这次不带附件）：核对"原附件一律保留"与连续编辑仍只占一个位置。
const THIRD = `背景：${BLUE}。第三次问法，只回答两个字：好的`
const againExecuted = await call('commands', 'execute', {
  agentId: sessionId,
  line: `/edit-message ${JSON.stringify({ seq: firstUser.seq, text: THIRD })}`,
  submittedAttachments: [],
})
check('第二次编辑（不带附件）也被宿主接受', (againExecuted?.result ?? againExecuted)?.kind === 'success',
  brief(againExecuted?.result ?? againExecuted))
await waitIdle(sessionId)
const third = await readEvents(sessionId)
const replacements = third.filter((event) => event.type === 'user/message'
  && event.surfaceOp !== undefined && event.surfaceOp !== 'append')
const secondReplacement = replacements.at(-1)
const keptImages = (secondReplacement?.data?.content ?? []).filter((block) => block.type === 'image')
check('再编辑同一条时不重新上传，原图片按 durable 引用原样保留',
  keptImages.length === 1 && keptImages[0]?.attachment?.attachmentId === carriedImageId,
`仍是 ${String(carriedImageId)}；这次块序 ${JSON.stringify((secondReplacement?.data?.content ?? []).map((block) => block.type))}`)
check('连续编辑仍只占原消息那一个位置：日志里有两条替换记录，正文换成第三次',
  replacements.length === 2 && (secondReplacement?.seq ?? 0) > (replacements[0]?.seq ?? 0)
  && textOf(secondReplacement).includes('第三次问法')
  && secondReplacement?.surfaceOp?.startSeq === replacements[0]?.seq,
`替换记录 seq ${String(replacements[0]?.seq)} → ${String(secondReplacement?.seq)}，区间起点接在上一次替换版上`)
const thirdProjections = await call('session', 'projections', { request: { sessionId } })
const thirdView = thirdProjections?.values?.sessionEdit ?? {}
check('版本清单多出第 3 版，且仍挂在那条提问的位置上',
  (thirdView.positions?.[String(firstUser.seq)]?.versions ?? []).length === 3
  && textOfBlocks(thirdView.positions?.[String(firstUser.seq)]?.versions?.[2]?.blocks).includes('第三次问法'),
`版本数 ${String((thirdView.positions?.[String(firstUser.seq)]?.versions ?? []).length)}`)
check('两次编辑的两行命令留痕都被点名收起',
  (thirdView.quiet?.commandIds ?? []).length === 2
  && JSON.stringify(thirdView.quiet?.commandIds) === JSON.stringify(third.filter((event) => event.type === 'command/run'
    && event.data?.name === 'edit-message').map((event) => event.data?.commandId)),
  `点名 ${JSON.stringify(thirdView.quiet?.commandIds ?? [])}`)

// 发送框上方那条「附件联动清单」落到命令上：keepAttachments 点名这次编辑要保留哪些原附件。
const carriedId = typeof carriedImageId === 'string' ? carriedImageId : ''
check('联动清单点名要用 durable id，前面那步已经拿到了', carriedId !== '', `carriedImageId=${String(carriedId)}`)
if (carriedId !== '') {
  const dropLine = `/edit-message ${JSON.stringify({
    seq: firstUser.seq,
    text: `背景：${BLUE}。这次编辑不带那张图`,
    keepAttachments: [],
  })}`
  const dropped = await call('commands', 'execute', { agentId: sessionId, line: dropLine, submittedAttachments: [] })
  const dropResult = dropped?.result ?? dropped
  check('keepAttachments 给了空清单也被宿主接受（这次就是不带原图）', dropResult?.kind === 'success',
    brief(dropResult?.text ?? dropResult))
  await settleSoon(sessionId)
  const droppedEvents = await readEvents(sessionId)
  const droppedReplacement = droppedEvents.filter((event) => event.type === 'user/message'
    && event.surfaceOp !== undefined && event.surfaceOp !== 'append').at(-1)
  const droppedBlocks = (droppedReplacement?.data?.content ?? []).map((block) => block.type)
  check('这次编辑的替换记录里只剩正文：那张原图按清单被去掉',
    droppedBlocks.length === 1 && droppedBlocks[0] === 'text'
    && textOfBlocks(droppedReplacement?.data?.content).includes('不带那张图'),
  `块序 ${JSON.stringify(droppedBlocks)}`)
  check('去掉的只是这条新记录里的引用：那张图还在早先那版的块里（没被删掉的对象）',
    droppedEvents.some((event) => (event.data?.content ?? [])
      .some((block) => block.type === 'image' && block.attachment?.attachmentId === carriedId)),
  `durable id ${carriedId.slice(0, 20)}…`)

  // 清单形状写错必须明确拒绝：最怕的是字段名打错了却静默把附件丢了。
  const badLine = `/edit-message ${JSON.stringify({ seq: firstUser.seq, text: '清单形状不对', keepAttachments: 'all' })}`
  const bad = await call('commands', 'execute', { agentId: sessionId, line: badLine, submittedAttachments: [] })
  const badResult = bad?.result ?? bad
  await settleSoon(sessionId)
  const afterBad = await readEvents(sessionId)
  const badReplacements = afterBad.filter((event) => event.type === 'user/message'
    && event.surfaceOp !== undefined && event.surfaceOp !== 'append')
  check('keepAttachments 形状不对时命令拒绝，且一条替换记录都不落',
    badResult?.kind === 'error' && String(badResult?.text ?? '').includes('keepAttachments')
    && badReplacements.length === 3,
  `命令回 ${String(badResult?.kind)}：${brief(badResult?.text ?? badResult)}；替换记录 ${String(badReplacements.length)} 条`)

  // 不写这个字段就一律保留：已经去掉的不会自己回来，也不该被"缺省"重新塞进来。
  const plainLine = `/edit-message ${JSON.stringify({ seq: firstUser.seq, text: `背景：${BLUE}。不带清单的第五次` })}`
  const plain = await call('commands', 'execute', { agentId: sessionId, line: plainLine, submittedAttachments: [] })
  const plainResult = plain?.result ?? plain
  await settleSoon(sessionId)
  const plainEvents = await readEvents(sessionId)
  const plainReplacement = plainEvents.filter((event) => event.type === 'user/message'
    && event.surfaceOp !== undefined && event.surfaceOp !== 'append').at(-1)
  check('不写 keepAttachments 时命令照常落账，且不会把上次去掉的图又塞回来',
    plainResult?.kind === 'success'
    && (plainReplacement?.data?.content ?? []).every((block) => block.type === 'text')
    && textOfBlocks(plainReplacement?.data?.content).includes('第五次'),
  `块序 ${JSON.stringify((plainReplacement?.data?.content ?? []).map((block) => block.type))}`)
}

// 这一轮新加的那条只读路由（/session-expand/attachment）：宿主半区改了 inject 又登记了 HTTP 路由，
// 实例没重启过就还是老样子，这几项会当场红（文件字节的真实往返由浏览器层用真 txt 验）。
const ROUTE = '/session-expand/attachment'
const GHOST_ID = `sha256:${'0'.repeat(64)}`
/** 一条形状对、但这台机器上没有的会话 id：拿来验"认不出就拒"，不拿它真删东西。 */
const ID_GHOST = 'session-dead0000-0000-4000-8000-000000000000'
const refQuery = (id, name, bytes) => `id=${encodeURIComponent(id)}&name=${encodeURIComponent(name)}&bytes=${String(bytes)}`
const unauthed = await fetch(`${origin}${ROUTE}?${refQuery(GHOST_ID, 'a.txt', 1)}`, { redirect: 'manual' })
check('没登录的连接在这条路由上被 webServer 挡在外面（不是 200）',
  unauthed.status === 401 || unauthed.status === 403 || unauthed.status >= 300, `HTTP ${String(unauthed.status)}`)
const bare = await fetch(`${origin}${ROUTE}`, { headers: { cookie } })
const bareBody = await bare.text()
check('这条路由登记上了，且没登录时不会被当成 SPA 页面',
  bare.status !== 404 && !bareBody.includes('<!DOCTYPE'), `HTTP ${String(bare.status)}`)
check('本人登录但一个参数都没给：答 400 并说明原因，不去猜是哪件附件',
  bare.status === 400 && bareBody.includes('attachment-query-invalid'), `HTTP ${String(bare.status)}：${bareBody.slice(0, 120)}`)
// 原因文案里那两个引号会被 JSON 转义成 \"id\"，所以这里只盯"要点名 sha256 形状"这件事。
const badShape = await fetch(`${origin}${ROUTE}?${refQuery('att-1', 'a.txt', 1)}`, { headers: { cookie } })
const badBody = await badShape.text()
check('id 不是内容寻址的形状就拒掉，并把该长什么样说清楚',
  badShape.status === 400 && badBody.includes('attachment-query-invalid') && badBody.includes('sha256'),
`HTTP ${String(badShape.status)}：${badBody.slice(0, 120)}`)
const dirtyName = await fetch(`${origin}${ROUTE}?${refQuery(GHOST_ID, '../secret', 1)}`, { headers: { cookie } })
check('名字带路径分隔就拒掉：不许拿这条路由去探宿主的存储目录',
  dirtyName.status === 400, `HTTP ${String(dirtyName.status)}`)
const posted = await fetch(`${origin}${ROUTE}`, { method: 'POST', headers: { cookie }, body: '' })
check('这条路由只认 GET：别的方法一律 405', posted.status === 405, `HTTP ${String(posted.status)}`)
const ghost = await fetch(`${origin}${ROUTE}?${refQuery(GHOST_ID, 'a.txt', 1)}`, { headers: { cookie } })
const ghostBody = await ghost.text()
check('形状对但存储里没这件：答 500 说明读失败，不返回一份假字节',
  ghost.status === 500 && ghostBody.includes('attachment_read_failed'), `HTTP ${String(ghost.status)}：${ghostBody.slice(0, 120)}`)

// ---- 删除会话那条路由：先验守门，再真删一条刚建好的会话，并到现场去核对盘上没了 ----
const DELETE_API = '/session-expand/delete'
/** 打一次这条路由；`cookie:false` 用来验没登录的连接进不来。 */
const postDelete = async (body, options = {}) => {
  const headers = { 'content-type': 'application/json' }
  if (options.cookie !== false) headers.cookie = cookie
  for (const [name, value] of Object.entries(options.headers ?? {})) headers[name] = value
  const method = options.method ?? 'POST'
  // GET 这条要单独走：fetch 不允许 GET 带请求体（真宿主的守门正是在方法那一步就收手）。
  const withBody = method !== 'GET' && method !== 'HEAD'
  const response = await fetch(`${origin}${DELETE_API}`, {
    method,
    headers,
    ...(withBody ? { body: options.raw ?? JSON.stringify(body ?? {}) } : {}),
    redirect: 'manual',
  })
  const text = await response.text()
  let payload = null
  try {
    payload = JSON.parse(text)
  } catch { /* 回来的不是 JSON 时让断言去说这件事 */ }
  return { status: response.status, allow: response.headers.get('allow') ?? '', text, payload }
}

const anonDelete = await postDelete({ sessionId: ID_GHOST }, { cookie: false })
check('删除这条路由也要先过鉴权：没登录的连接进不来',
  anonDelete.status === 401 || anonDelete.status === 403 || anonDelete.status >= 300, `HTTP ${String(anonDelete.status)}`)
const getDelete = await postDelete({}, { method: 'GET' })
check('删除只认 POST：拿 GET 去点它得吃 405，并带上 Allow',
  getDelete.status === 405 && getDelete.allow.includes('POST'), `HTTP ${String(getDelete.status)} allow=${getDelete.allow || '(空)'}`)
const emptyBody = await postDelete(undefined, { raw: '' })
check('空请求体直接拒：连会话 id 都没点名，不去猜',
  emptyBody.status === 400 && emptyBody.text.includes('body-invalid'), `HTTP ${String(emptyBody.status)}：${emptyBody.text.slice(0, 120)}`)
const pathyBody = await postDelete({ sessionId: 'session-1/../secret' })
check('id 里带路径分隔符就拒：这条路由不接收路径',
  pathyBody.status === 400 && pathyBody.text.includes('session-id-invalid'), `HTTP ${String(pathyBody.status)}：${String(pathyBody.text).slice(0, 120)}`)
const crossSite = await postDelete({ sessionId: ID_GHOST }, { headers: { origin: 'http://evil.example' } })
// 真机上这条只保证"被拒在门外"：具体报 cross-origin 还是 forbidden，取决于宿主 webServer
// 先把哪一层判掉（Node 侧 fetch 还会自己补一个 Origin）。判定顺序本身由离线门禁钉死：
// tests/session-delete.test.mjs 里那条「先验来路再验身份」。
check('别的地方的页面 POST 过来会被拒在门外（403）',
  crossSite.status === 403 && (crossSite.text.includes('cross-origin') || crossSite.text.includes('forbidden')),
  `HTTP ${String(crossSite.status)}：${crossSite.text.slice(0, 120)}`)
const unknownDelete = await postDelete({ sessionId: ID_GHOST })
check('认不出这条会话：200 加一句拒绝（那是界面该显示的答案，不是 HTTP 错误）',
  unknownDelete.status === 200 && unknownDelete.payload?.ok === false && unknownDelete.payload?.code === 'unknown-session',
  `HTTP ${String(unknownDelete.status)}：${unknownDelete.text.slice(0, 120)}`)

/**
 * 会话产物在盘上的目录：按 id 去宿主的 sessions 根下找（项目目录名由宿主自己编码，测试不去猜）。
 * 这里**只是核对现场**——插件本身从不拼这个路径，它只认宿主 `sessionPersistence` 快照给的位置。
 */
const sessionsRoot = process.env.DSH_SESSIONS_ROOT ?? 'D:\\dsh-test\\deepseek-harness-home\\sessions'
const artifactDir = (id) => {
  try {
    for (const project of readdirSync(sessionsRoot, { withFileTypes: true })) {
      if (!project.isDirectory()) continue
      const dir = join(sessionsRoot, project.name, id)
      if (existsSync(dir)) return dir
    }
  } catch { /* 读不到根目录就当作没有 */ }
  return ''
}

// 建一条一次性的会话：发一句话让它把日志落到盘上（还没落库的空白会话没有产物可删），
// 再取消那一轮，别把验收拖成等模型跑完。它同时是"活着的一条会话"——
// 删掉它正好落在"要退场"这一步上：这一步靠的是用户授权借来的那一个条目能力，
// 所以这里量的就是"借了到底送不送得走"的现场。
async function spawnDoomed(tag) {
  const createdDoomed = await call('session', 'create', { request: { cwd: 'D:/dsh-test' } })
  const doomedId = createdDoomed?.sessionId
  if (typeof doomedId !== 'string') {
    check(`为验收另建了一条一次性会话（${tag}）`, false, brief(createdDoomed))
    return null
  }
  await call('session', 'prompt', {
    request: {
      requestId: `e2e-${tag}-${Math.random().toString(36).slice(2, 8)}`,
      sessionId: doomedId,
      mode: 'queue',
      content: [{ type: 'text', text: '只回答两个字：好的' }],
    },
  })
  await settleSoon(doomedId)
  const listedBefore = await call('session', 'list', { _request: {} })
  const row = (listedBefore?.items ?? []).find((item) => item.sessionId === doomedId)
  const dir = artifactDir(doomedId)
  check(`一次性会话已落盘、在清单里、也还活着（${tag}：删除要有靶子）`,
    row !== undefined && row.agentAvailable === true && dir !== '',
  `agentAvailable=${String(row?.agentAvailable)}｜目录 ${dir.slice(-56)}`)
  return { doomedId, dir }
}

/** 清单里到底还有没有这条；宿主的清单有自己的缓存，最多等 15 秒。 */
async function stillListed(id, wantGone) {
  for (let round = 0; round < 30; round += 1) {
    const listed = await call('session', 'list', { _request: {} })
    const gone = !(listed?.items ?? []).some((item) => item.sessionId === id)
    if (gone === wantGone) return gone
    await new Promise((resolve) => {
      setTimeout(resolve, 500)
    })
  }
  const listed = await call('session', 'list', { _request: {} })
  return !(listed?.items ?? []).some((item) => item.sessionId === id)
}

// —— 现场一：删一条**活着**的会话（界面上最常撞到的就是这一种）——
// 宿主没有"让活会话退场"的公开动词，插件按用户的授权借了存储条目上那一个 detach：
// 送得走才删，送不走会整单拒（那条兜底由离线门禁钉着，这里量的是送得走的现场）。
const liveCase = await spawnDoomed('del-live')
if (liveCase !== null) {
  const { doomedId, dir } = liveCase
  // 先给这条母会话分叉两条：普通分叉与 side 分叉。用户明确要求过这条边界——
  // **只有它自己派出去干活的子智能体才跟着一起删，分叉是独立会话，不该被吃掉。**
  const forkPlainValue = await call('session', 'fork', { request: { sessionId: doomedId } })
  const forkSideValue = await call('session', 'fork', { request: { sessionId: doomedId, origin: 'side' } })
  const forkPlainId = typeof forkPlainValue === 'string' ? forkPlainValue : forkPlainValue?.sessionId
  const forkSideId = typeof forkSideValue === 'string' ? forkSideValue : forkSideValue?.sessionId
  await new Promise((resolve) => {
    setTimeout(resolve, 1_500)
  })
  const forkDirs = {
    plain: typeof forkPlainId === 'string' ? artifactDir(forkPlainId) : '',
    side: typeof forkSideId === 'string' ? artifactDir(forkSideId) : '',
  }
  check('分出来两条会话可以当靶子（普通分叉与 side 分叉，各自都有产物）',
    typeof forkPlainId === 'string' && typeof forkSideId === 'string'
    && forkDirs.plain !== '' && forkDirs.side !== '',
    brief({ forkPlainId, forkSideId, plainDir: forkDirs.plain.slice(-40), sideDir: forkDirs.side.slice(-40) }))
  const deleted = await postDelete({ sessionId: doomedId })
  check('活会话删得成：答成功、点名删掉它、并拿走产物目录',
    deleted.status === 200 && deleted.payload?.ok === true
    && (deleted.payload?.deleted ?? []).includes(doomedId)
    && Number(deleted.payload?.removedDirs ?? 0) === 1, deleted.text.slice(0, 220))
  check('借来的那一步单独点名：回执里 retired 认得出它是靠退场才送走的（不冒充公开能力）',
    (deleted.payload?.retired ?? []).includes(doomedId), 'retired=' + brief(deleted.payload?.retired))
  // 连带范围就看这一条：删母会话只该带走它自己（加上它派出去的子智能体），
  // 分叉是独立会话，既不该进 deleted、也不该被从账本里摘掉。
  check('回执里被带走的只有母会话这一条（分叉一条都没混进来）',
    (deleted.payload?.deleted ?? []).length === 1
    && (deleted.payload?.deleted ?? []).includes(doomedId)
    && (deleted.payload?.subagents ?? []).length === 0,
  `deleted=${brief(deleted.payload?.deleted)}｜subagents=${brief(deleted.payload?.subagents)}`)
  const plainStillListed = await stillListed(forkPlainId, false)
  const sideStillListed = await stillListed(forkSideId, false)
  check('删掉母会话没有吃掉普通分叉：清单里还在、产物目录也还在',
    plainStillListed === false && forkDirs.plain !== '' && existsSync(forkDirs.plain),
    `inList=${String(plainStillListed === false)}｜dir=${forkDirs.plain.slice(-44)}`)
  check('删掉母会话没有吃掉 side 分叉：那条旁路对话同样原样留着',
    sideStillListed === false && forkDirs.side !== '' && existsSync(forkDirs.side),
    `inList=${String(sideStillListed === false)}｜dir=${forkDirs.side.slice(-44)}`)
  // 分叉既然是独立会话，删掉母会话之后它还得能用：读得到状态才算没被顺手搅动。
  const forkUsable = await call('session', 'state', { request: { sessionId: forkPlainId } })
  check('被分叉出来的那条照常能用（读得到宿主状态，不是只剩个空壳）',
    forkUsable !== null && forkUsable !== undefined && forkUsable.running === false,
    brief({ cursor: forkUsable?.cursor, active: forkUsable?.active }))
  check('活会话删完现场核对：产物目录当场没了', dir !== '' && !existsSync(dir), dir.slice(-56))
  check('活会话删完：会话清单里这一行真的走了（不再留"删了但行还在"的半态）',
    await stillListed(doomedId, true), '15 秒后仍留在清单里')
  await new Promise((resolve) => {
    setTimeout(resolve, 3_000)
  })
  check('活会话删完过几秒也没复活', !existsSync(dir), dir.slice(-56))
  // 删掉的这条会话应当真的读不到了：宿主按 id 读流水账要报错（产物没了、条目也下了台）。
  // 注意 `session/state` 那种"最近一次已知状态"的读法删后照旧会答，别拿它当判据（实测踩过）。
  let eventsAfter = 'still readable'
  try {
    const page2 = await call('session', 'events', {
      request: { address: { kind: 'session', sessionId: doomedId }, maxMessages: 5 },
    })
    eventsAfter = '还剩 ' + String((page2?.events ?? page2?.items ?? []).length) + ' 条'
  } catch (error) {
    eventsAfter = '读不出来了：' + String(error).slice(0, 90)
  }
  check('删掉的这条会话在宿主接口上读不出流水账（是真没了，不是只从列表里藏起来）',
    eventsAfter.startsWith('读不出来了'), eventsAfter.slice(0, 120))
  const again = await postDelete({ sessionId: doomedId })
  check('重复删同一条：回一句找不到，不会当成功',
    again.status === 200 && again.payload?.ok === false && again.payload?.code === 'unknown-session',
    again.text.slice(0, 140))
  // 收尾：两条分叉各自单独删得掉（删完不留验收垃圾），顺带再证一次它们本来就不在母那一刀里。
  const cleanPlain = await postDelete({ sessionId: forkPlainId })
  const cleanSide = await postDelete({ sessionId: forkSideId })
  check('两条分叉单独也删得掉（它们与母会话是各自独立的产物）',
    cleanPlain.payload?.ok === true && cleanSide.payload?.ok === true
    && !existsSync(forkDirs.plain) && !existsSync(forkDirs.side),
  brief({ plain: cleanPlain.payload?.code ?? cleanPlain.payload?.ok, side: cleanSide.payload?.code ?? cleanSide.payload?.ok }))
}

// —— 现场二：删一条**冷的**会话（这台 DSH 现在没握着它）——
// 冷不冷只能由宿主半区判（它看得见 ctx.sessions.get），所以这里从盘上的存量里逐条试：
// 撞上被拒的（比如退场没做成、名下还有活）就按那个码换下一条，直到删成一条为止。
// 宿主的会话索引在重启之后会不会把存量都列出来
// 是宿主自己的事，这条用例不依赖清单——只依赖"盘上有一条这台进程没握着的会话"。
const leftoverDirs = (() => {
  try {
    const found = []
    for (const project of readdirSync(sessionsRoot, { withFileTypes: true })) {
      if (!project.isDirectory()) continue
      for (const session of readdirSync(join(sessionsRoot, project.name), { withFileTypes: true })) {
        if (!session.isDirectory() || !session.name.startsWith('session-')) continue
        const id = session.name
        if (id === sessionId || id === liveCase?.doomedId) continue
        found.push({ id, dir: join(sessionsRoot, project.name, id) })
      }
    }
    return found
  } catch {
    return []
  }
})()
check('盘上有存量会话可当冷删除的靶子', leftoverDirs.length > 0, `找到 ${String(leftoverDirs.length)} 条`)
let coldDone = null
const coldRefused = []
// 逐条试到删成为止：撞上被拒的就按那个码换下一条（今天多半只剩"退场没做成"这一种会拒）。
for (const target of leftoverDirs) {
  const deleted = await postDelete({ sessionId: target.id })
  if (deleted.payload?.code === 'session-live') {
    // 这条还活在这台进程里：换下一条。这个分支本身就是现场一量到的那条边界。
    coldRefused.push(target.id)
    continue
  }
  check('冷会话删得成：宿主半区答成功、点名删掉了它、也拿走了产物目录',
    deleted.status === 200 && deleted.payload?.ok === true
    && (deleted.payload?.deleted ?? []).includes(target.id) && Number(deleted.payload?.removedDirs ?? 0) >= 1,
    `HTTP ${String(deleted.status)}：${deleted.text.slice(0, 200)}`)
  check('冷会话删完现场核对：产物目录真的从盘上没了', !existsSync(target.dir), target.dir.slice(-56))
  await new Promise((resolve) => {
    setTimeout(resolve, 3_000)
  })
  check('冷会话删完过几秒也没复活', !existsSync(target.dir), target.dir.slice(-56))
  const again = await postDelete({ sessionId: target.id })
  check('重复删同一条：回一句找不到，不会当成功',
    again.status === 200 && again.payload?.ok === false && again.payload?.code === 'unknown-session',
    again.text.slice(0, 120))
  coldDone = target
  break
}
  check('存量里的冷会话删成了恰好一条（界面上「删掉不要的会话」这条路是通的）',
    coldDone !== null,
    `存量 ${String(leftoverDirs.length)} 条，其中 ${String(coldRefused.length)} 条还活在这台进程里被拒`)

const mainStill = await call('session', 'list', { _request: {} })
check('只删了那条冷会话：本次验收的主会话还在清单里',
  (mainStill?.items ?? []).some((item) => item.sessionId === sessionId), brief(sessionId))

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
// 编辑这条流程靠宿主那三个服务：会话作用域（sessions）、发送框控制面（conversation）、
// 补全与认领通道（inputTriggers）。它们所在模块要和插件在同一张模块表里，服务才存在。
for (const required of [
  '@deepseek-ai/dsh-api-session-controller',
  '@deepseek-ai/dsh-client-ui-input-trigger',
  '@deepseek-ai/dsh-client-ui-conversation',
]) {
  const row = bootEntries.find((item) => item?.id === required)
  check(`发送框流程的来路在模块表里：${required}`, row !== undefined,
    row === undefined ? `模块表 ${String(bootEntries.length)} 行里没有它` : `immediately=${String(row.immediately)}`)
}
// 直接依赖的两行必须自己声明（第三行随 ui-chat 传递进来，我们只用它的服务面与类型）。
for (const required of ['@deepseek-ai/dsh-api-session-controller', '@deepseek-ai/dsh-client-ui-input-trigger']) {
  check(`本插件已把 ${required} 写进 dsh.client.inject`, (own?.inject ?? []).includes(required),
    `插件声明的 inject=${JSON.stringify(own?.inject ?? [])}`)
}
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
  // 这一轮的界面依赖都挂在宿主已有的门面上：三个座位名、发送框控制面、补全源登记。
  for (const hook of [
    "'conversation.input.right'",
    "'conversation.input.overlay'",
    'requestDraftInitialization',
    'beginCommand',
    // 这一轮新增的复原能力：把正文里的 @ 引用贴回宿主的引用芯片，只用宿主公开的两下动词
    // 加一次路径存在性查询（contract/input.ts:178-181 与 204-210、api-catalog.ts:5822）。
    'insertReference',
    'canInsertReferences',
    'ctx.remote.workspaceFiles.stat',
    // 这一轮把原图片交给宿主自己的附件栏：读字节的公开接口 + 宿主那个隐藏文件入口，都得在产物里。
    'readAttachment(',
    'new DataTransfer()',
    'input[type="file"]',
    // 已入库文件的字节没有公开取回接口：客户端要靠本插件那条只读路由去取。
    'session-expand/attachment',
    'registerSource',
  ]) {
    check(`产物里有这项宿主依赖：${hook}`, js.includes(hook), `脚本 ${String(js.length)} 字节`)
  }
  // 气泡里的插件自编辑框整套已下线：不该再有 textarea、也不该再有把补全菜单锚到消息行那套代码。
  // 宿主那两个引用规则值没有导出（client 入口只有 `export type {}`），所以提及语法在插件内实现，
  // 也不能去 import 一个没在 dsh.client.inject 里声明的包。
  for (const gone of [
    'textarea', 'menuAnchorRule', 'revSeed', 'data-dshsession-menu',
    '@deepseek-ai/dsh-client-ui-reference',
    // 没给的能力不许当成给了：这条动词至今不存在。
    'adoptAttachments(',
  ]) {
    check(`产物里已经没有旧编辑器的残留：${gone}`, !js.includes(gone), `脚本 ${String(js.length)} 字节`)
  }
}

const failed = checks.filter((item) => !item.ok)
console.log('')
console.log(failed.length === 0
  ? `验收通过：${String(checks.length)} 项检查全部符合预期。`
  : `验收未过：${String(failed.length)}/${String(checks.length)} 项不符 —— ${failed.map((item) => item.name).join('；')}`)
console.log(`会话 ${sessionId} 的流水账共 ${String(asked.length)} 条事件（含被回退的历史）；可在 Web 界面里打开这条会话目视核对徽标。`)
process.exitCode = failed.length === 0 ? 0 : 1
