/**
 * 「手动压缩不该被关掉浏览器砍断」——本模块不改宿主一行代码，只改一件事：
 * **让宿主那条 `/compact` 不再听浏览器那份取消信号**，并且当场把这条命令收口，
 * 压缩本体仍由宿主自己跑完。
 *
 * ## 为什么这毛病轮到插件来治（依据全是宿主的接线，不是猜）
 *
 * 1. 宿主把命令处理器跟「发起这条命令的那次 UI 请求」绑死：`CommandRuntime.execute` 的 `signal`
 *    注释写着 "cancellation signal owned by the UI request"
 *    （packages/interaction/commands/src/index.ts:356），处理器是用 `withAbort` 跟这份 signal
 *    **赛跑**的（同文件 :425）。signal 一 abort 就当失败：`settleThrown` 写一条
 *    `command/done kind:'error'`（同文件 :427 与 :434-443），这次远程调用也判失败。
 * 2. 这份 signal 的生死就是那条 HTTP 连接：浏览器的一元 RPC 是页面里的 `fetch`
 *    （packages/client/connection/src/client/rpc.ts:32），宿主给每个请求建一个 AbortController
 *    并在 `res` 的 `close` 事件上 abort（packages/host/webserver/src/index.ts:619-629），
 *    再原样递给方法（packages/client/connection/src/rpc-host.ts:275、
 *    packages/api/gateway/src/index.ts:816 与 :1263-1275），最后由网关填进命令的取消参数槽
 *    （packages/api/gateway/src/access.ts:45-52）。**于是关页或刷新一次，正在等的压缩就被砍掉。**
 * 3. 被砍掉的代价是真材实料的：宿主那条 `/compact` 把这份 signal 直接递给压缩引擎
 *    （packages/compaction/command-compact/src/index.ts:68），压缩在 `agent.runMaintenance` 里跑，
 *    取消源是「维护 signal ∪ 请求 signal」（packages/compaction/compaction-basic/src/index.ts:444-447）。
 *    请求一断，正在等的摘要模型调用当场死；已经写下的 `compaction/start` 会补一条带 error 的
 *    `compaction/end`（packages/compaction/compaction-basic/src/region.ts:241-262）——
 *    **历史一条没压，摘要那次模型调用的 token 白花**。
 * 4. 对照组：发消息只做「受理」就返回（packages/api/session-controller/src/commands.ts:343-398 里
 *    `agent.followup(...)` 那一段），所以正文生成不怕断连；上下文压力下的自动压缩在循环里跑，
 *    也不怕。只有手动这一条挂在连接上。
 *
 * ## 为什么是"借宿主那份实现"，不是"插件自己调压缩引擎"
 *
 * 真机探针量过（10:5x 那两轮 `[se-diag]`）：插件里 `ctx.get('compaction')` 回 `undefined`，
 * 连 `ctx.inject(['compaction'], 回调)` 的回调都不跑 —— 因为**压缩引擎装在 cordis 的隔离组里**：
 * `packages/bundle/web-app/presets/standard.patch.yml:69-81` 写的是
 * `id: compaction / group: true / isolate: { compaction: true }`，组里才是
 * `compaction-basic` 与 `command-compact`。隔离过的服务名在组外解析到另一个标签，读不到
 * （cordis 的 `isolate` 文档：until a provider in the new scope supplies the name, reading it throws）。
 * 但**同一个组把 `/compact` 登记进了全局命令表**（`ctx.commands` 没被隔离），
 * 所以组外的插件能拿到那份**定义**，也就拿到了它的处理器 —— 于是本模块的做法是：
 * 在顶名之前先 `ctx.commands.find(agent, 'compact')` 把宿主那份定义抓下来，
 * 然后用**换过取消源的调用参数**去跑它的处理器。压哪一段、写哪些事件、怎么落盘，
 * 全是宿主自己的账，插件一份都不重写。
 *
 * ## 三步做法（顺序是硬的）
 *
 * 1. **换取消源**：交给宿主处理器的 `signal` 不再是 `invocation.signal`，而是一份永不 abort 的
 *    （这个写法宿主自己在用：`NEVER_ABORTED_SIGNAL`，packages/api/gateway/src/index.ts:147）。
 *    压缩自己真正的取消源是宿主维护任务那份，`compactNow` 内部本来就把它们并在一起：
 *    用户点「停止生成」→ `agent.cancel` → 维护 signal abort（packages/core/agent/src/runtime-types.ts:228），
 *    会话退场同理。**于是"关掉浏览器"不再是取消手段，而"不想要这次压缩"仍然有地方按。**
 * 2. **只等一眼，不等一整趟**：处理器最多占着那条请求 `COMPACT_GRACE_MS`（0.5 秒）——
 *    半秒内能定论的照宿主的原话当场回（"没得压"、引擎深处的忙线、甚至真的压完了都算）；
 *    超过就说明这一趟要等模型，就此交回宿主后台跑完，命令当场收口。
 *    两头都不能走极端：死等就是原毛病（命令占着连接几十秒，一关页就被那场 `withAbort` 赛跑
 *    写成假 error，活儿还在跑）；完全不等又会在"当场就能定论"的那些情况上糊弄人 ——
 *    宿主的"没得压"（"No compactable history yet."）与引擎深处的忙线都在模型调用**之前**，
 *    几十毫秒就有答案；那种时候说"已交给后台执行"是一句当场没法验证的承诺，界面上也连张卡都不会多。
 *    真要压完的那一趟，**压掉多少条、省多少 token 由压缩事件自己说**
 *    （`compactNow` 会把这些写进 `compaction/*`，界面那张卡按 `sourceCommandId` 折叠它们，
 *    packages/client/ui-chat/src/client/conversation-nodes/command.ts:166-208）。
 * 3. **即时反馈留着**：抢不到 agent 这件事插件这边先当场判两条看得见的 —— 这一轮还没收口
 *    （用宿主自己那把尺子 `ctx.agents.turnBoundaryOf(...).openTurnStartSeq`）、
 *    以及这条会话上已经有一趟我们派出去的压缩在跑。其余忙线原因由上面那"一眼"接住，
 *    照宿主的原话回界面。
 *
 * 卸载与退出还要等后台那一趟结算完（`src/index.ts` 里那条 effect）：`compaction/start` 是
 * 宿主的压缩锁，没配对的 start 会让下一次压缩直接被拒
 * （packages/compaction/compaction-basic/src/region.ts:309-319）。
 *
 * 一句话边界：这是**给当前这版 DSH 打的插件层补丁**。没装本插件的人照旧会被断连砍断；
 * 宿主哪天自带「断开不取消」这个选项，这一层就该撤掉。
 *
 * ## 文案口径：三句拒答全是宿主的原话，另加一句状态话
 *
 * 这条命令要拒的时候只有三种口径，每一种都直接用 DSH 自己的话：
 * ① 参数写错 → 宿主的 `Usage: /compact (no arguments)`（packages/compaction/command-compact/src/index.ts:15）；
 * ② 现在压不成 → 宿主的忙线原话（同文件 :30；它本来就把"已经有一趟在压"和"这个 Agent 不空闲"
 * 写进同一句，所以三种拦法共用这一句，区别只写进日志）；
 * ③ 宿主处理器抛了意外 → 抛出来的原因原样贴（宿主对别的命令失败也是这么贴的，
 * packages/interaction/commands/src/index.ts:434-443）。
 * 宿主在 `COMPACT_GRACE_MS` 内给出结论的，把它的 `CommandResult` **整份原样转交**
 * （连 `text` 与 `sourceEventSeq` 都不动），我们一个字不加。
 * **唯一一句插件自己的话**是状态话 `COMPACT_RUNNING_TEXT` =「正在压缩上下文」：要等模型的那一趟
 * 就此交回宿主后台，命令当场收口，而卡片只有四种可显示的样子
 * （packages/client/ui-chat/src/client/chat/GenericCommandCard.tsx:18-27）：命令没收口 →「正在压缩…」；
 * 结果已落地 →「已压缩 N 条历史记录（约 M tokens）」（同包 locale.ts:167）；回执带了话 → 贴回执那句；
 * 回执没带话 → 退回兜底词「已完成」（`t('command.done')`）。第三版我们试过"干脆不说"，
 * 结果就是这几十秒里那行读起来像"已经压完了"，于是补上这一句。用词跟着宿主自己那张表
 * （`message.compaction.running` 中文「正在压缩…」、英文「Compacting context…」，locale.ts:166 与 :395）。
 * 为什么这一句只写中文、不再中英并列：命令出口只有一句成品话
 * （packages/interaction/commands/src/types.ts:34-41）、服务端读不到界面语言（整套 DSH 里
 * `accept-language` 零命中；语言偏好只有用户显式选过才写进 host user-settings，否则每个浏览器
 * 自己按 `navigator.languages` 现算，packages/client/locale/README.md:90），界面又不翻译日志里的文本
 * （packages/client/ui-chat/src/client/conversation-nodes/command.ts:50-69，:67 就是原样贴）——
 * 并列会把两种语言都写进会话记录；这一句按用户口径只留中文，宿主自己回的那几句仍旧是它的原文
 * （在非英文界面仍是英文，这一点没变）。
 * 连命令说明与 `definitionId` 都照抄宿主那份是有实际用处的：客户端按 `definitionId` 认第一方命令，
 * 才给得出补全菜单里那张本地化 face（标签、说明、图标）与 `/压缩` 这个中文别名
 * （packages/interaction/commands/src/builtin.ts:4-30 与 :43-48、
 * packages/client/ui-commands/src/client/presentation.ts:57-64）。少抄了它，这两样会莫名其妙地一起丢掉：
 * 真机对照过，没带 `definitionId` 的那一行在 `commands/list` 里就只剩我们自己写的那份说明。
 * 也正因为说明与身份都跟宿主一模一样，「遮蔽到底有没有上岗」就不能再靠比说明判断 ——
 * `src/index.ts` 里那一次自查比的是**处理器函数身份**（宿主把 handler 原样存进 normalized 那份，
 * packages/interaction/commands/src/index.ts:210-224，所以 `ctx.commands.find` 拿得到的就是它）。
 *
 * @module @jie2gg/dsh-plugin-session-expand/compact
 */

import type {
  AgentLike, CommandDefinition, CommandInvocation, CommandResult,
} from './types.ts'

/** 要顶掉的宿主命令名（不带斜杠）。宿主自己那条见 packages/compaction/command-compact/src/index.ts:104。 */
export const COMPACT_COMMAND_NAME = 'compact'

/** 宿主那条 `/compact` 的 `definitionId`，照抄一份（packages/compaction/command-compact/src/index.ts:103）。 */
export const COMPACT_HOST_DEFINITION_ID = '@deepseek-ai/dsh-command-compact'

/**
 * 这条命令仅有的两句固定话，逐字抄宿主（packages/compaction/command-compact/src/index.ts:15 与 :30）。
 * 第三句不是常量：那是宿主处理器抛出来的原因原文，或者它在半秒内自己给的那句 —— 都原样转交。
 * 为什么只有这两句、以及"交给后台那一路为什么不说话"，全部写在头注「文案口径」一节。
 */
export const HOST_USAGE_TEXT = 'Usage: /compact (no arguments)'
export const HOST_NOT_NOW_TEXT
  = 'Compaction is unavailable because this process has an active compaction, or the agent is not idle.'

/**
 * error 回执不许空 text：宿主的 `normalizeResult` 拿到空白就当场抛（
 * packages/interaction/commands/src/index.ts:249-253），留半截状态不如退回它自己那句忙线话。
 */
export function compactErrorText(reason: string): string {
  return reason.trim().length > 0 ? reason : HOST_NOT_NOW_TEXT
}

/**
 * 后台那一趟的结论。`done` 直接留着宿主那份 `CommandResult`（要转交就不拆掉它的 `text`
 * 与 `sourceEventSeq`），`failed` 留宿主给的原因原文或抛出来的原文。
 * 两种都只进日志：界面上说话的是压缩事件本身。
 */
export type CompactOutcome =
  | { readonly kind: 'done'; readonly result: CommandResult }
  | { readonly kind: 'failed'; readonly reason: string }

/** 当场拦下的是哪一种"现在压不成"。界面上它们共用宿主那句忙线原话，区别只进日志。 */
export type CompactRefusal = 'no-host-compact' | 'already-running' | 'turn-open'

/** 起步这一趟需要的五样外部能力，都由 `src/index.ts` 注入：本模块自己不碰 ctx。 */
export interface CompactRunDeps {
  /**
   * 这条会话上**此刻生效**的宿主 `/compact` 定义（遮蔽登记之前抓的那份）。
   * 抓不到就别顶：那说明这台装配压根没装压缩功能。
   */
  host(agent: AgentLike): CommandDefinition | undefined
  /** 这一轮还没收口吗（宿主的忙线判据，与本插件编辑功能用的是同一把尺子）。 */
  turnOpen(agent: AgentLike): boolean
  /** 这条会话上是否已经有一趟我们派出去的后台压缩在跑。 */
  running(agent: AgentLike): boolean
  /** 拦下了一种"现在压不成"：界面话是同一句，日志得分得清是哪一种（不记就没人知道为什么被拒）。 */
  refuse(agent: AgentLike, why: CompactRefusal): void
  /** 记下那一趟：卸载时要等它结算，别留没配对的 `compaction/start`。 */
  track(agent: AgentLike, outcome: Promise<CompactOutcome>): void
}

/**
 * 交回宿主处理器之后**有界地等一眼**这么久。
 *
 * 为什么不能死等：那正是原来那个毛病的根 —— 命令占着浏览器那条连接几十秒，一关页面就被取消。
 * 为什么也不能完全不等：宿主有一批结论是**几十毫秒就给定的**（"No compactable history yet."、
 * 引擎深处报的忙线、没存下），那时还硬说"已交给后台执行"就是拿一句没法验证的承诺糊弄人 ——
 * 尤其"没得压"这种，界面上连张卡都不会多。
 * 这个数是这么定的：宿主的"没得压"与深处的忙线判定都在模型调用**之前**，几十毫秒就回；
 * 而真要写摘要至少得一次模型往返（实测 6 秒起）。所以半秒之内能定论的都照宿主原话当场回，
 * 超了就说明这一趟要等模型 —— 就此交给宿主后台，命令不再占着那条连接。
 */
export const COMPACT_GRACE_MS = 500

/** 等这么久再回话（本模块只有这一处用计时器，好让上面那个"有界"是真有界）。 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

/**
 * 永不因为"浏览器把这条请求撤了"而 abort 的取消源。
 * 只此一份、进程内共享：它永远不会 abort，所以压不压得完只剩宿主维护任务与会话退场说了算。
 */
const NO_REQUEST_CANCELLATION: AbortSignal = new AbortController().signal

/**
 * 交给后台那一刻，卡片上这一行说什么。为什么要有这一句：命令在半秒内收口时结果还没落地，
 * 回执要是**不带 text**，宿主那张卡就退回它自己的兜底词「已完成」
 * （packages/client/ui-chat/src/client/chat/GenericCommandCard.tsx:18-27 取 `t('command.done')`）——
 * 那句本意是"这条命令办完了"，读起来却像"历史已经压完了"。这里改成说"还在压"，
 * 用词跟着宿主自己那张表：`message.compaction.running` 中文是「正在压缩…」、英文是
 * 「Compacting context…」（packages/client/ui-chat/src/client/locale.ts:166 与 :395）。
 * 等替换记录落地，卡片会自己换成宿主那句按界面语言画的「已压缩 N 条历史记录（约 M tokens）」，
 * 所以这一句只在中间那几十秒有效，不会留下一句说错的话。
 */
export const COMPACT_RUNNING_TEXT = '正在压缩上下文'

/** 把宿主处理器的返回收成一句能记进日志的结论；成功那份整个留着，原样转交时它就是宿主的账。 */
export function compactOutcome(result: CommandResult): CompactOutcome {
  return result.kind === 'success' ? { kind: 'done', result } : { kind: 'failed', reason: result.text }
}

/** 认宿主处理器抛出来的意外：有 message 就用原话，别编。 */
export function compactFailure(error: unknown): Extract<CompactOutcome, { kind: 'failed' }> {
  return { kind: 'failed', reason: error instanceof Error ? error.message : String(error) }
}

/**
 * 起步一趟压缩，并给出这次命令该怎么收口。三种收口里只有第③种带一句插件自己的话（状态话）：
 * ① 当场判据拦下来的回宿主的忙线原话（一次都没开始，日志里也不会多出压缩事件）；
 * ② 宿主在 `COMPACT_GRACE_MS` 内给了结论的，**整份原样转交它的 `CommandResult`**
 * （"没得压"、引擎深处的忙线、真压完了都算，连它那句条数与 `sourceEventSeq` 都不动）；
 * ③ 超过就回 `{ kind: 'success', text: COMPACT_RUNNING_TEXT }`：那一趟仍在宿主手里跑完，插件这边
 * 只等它结算、不再占着那条请求。那句 `COMPACT_RUNNING_TEXT`（「正在压缩上下文」）是这条命令上
 * **唯一一句插件自己的话**，为的是别让它退回读起来像"已经压完"的兜底词「已完成」——
 * 用词仍跟着宿主自己的表（见上面那个常量的说明与头注「文案口径」）。
 */
export async function startCompact(deps: CompactRunDeps, invocation: CommandInvocation): Promise<CommandResult> {
  if (invocation.rawInput.trim().length > 0) {
    return { kind: 'error', text: HOST_USAGE_TEXT }
  }
  const host = deps.host(invocation.agent)
  if (host === undefined) {
    deps.refuse(invocation.agent, 'no-host-compact')
    return { kind: 'error', text: HOST_NOT_NOW_TEXT }
  }
  if (deps.running(invocation.agent)) {
    deps.refuse(invocation.agent, 'already-running')
    return { kind: 'error', text: HOST_NOT_NOW_TEXT }
  }
  if (deps.turnOpen(invocation.agent)) {
    deps.refuse(invocation.agent, 'turn-open')
    return { kind: 'error', text: HOST_NOT_NOW_TEXT }
  }
  let task: Promise<CommandResult>
  try {
    // 命门就在这儿：只换 `signal`，其余字段原样交回宿主的处理器。
    // 它里面那句 `compactNow(agent, invocation.signal, ...)` 并的取消源从此不含浏览器那份
    // （packages/compaction/compaction-basic/src/index.ts:444-447），断连就砍不到这一趟了。
    task = Promise.resolve(host.handler({ ...invocation, signal: NO_REQUEST_CANCELLATION }))
  } catch (error: unknown) {
    // 同步抛的意外（宿主处理器是 `async`，今天走不到）也只贴它的原文，不套我们自己那顶帽子。
    return { kind: 'error', text: compactErrorText(compactFailure(error).reason) }
  }
  const settled = task.then(compactOutcome, compactFailure)
  deps.track(invocation.agent, settled)
  // 先到者说话：那一趟无论如何都已经在 track 里记着，卸载会等它结算。
  const early = await Promise.race([settled, sleep(COMPACT_GRACE_MS).then(() => undefined)])
  if (early === undefined) return { kind: 'success', text: COMPACT_RUNNING_TEXT }
  if (early.kind === 'failed') return { kind: 'error', text: compactErrorText(early.reason) }
  return early.result
}

/**
 * 交给 `agent.ctx.inject(['commands'], (scoped) => scoped.commands.register(...))` 的那份定义
 * （直接从 `agent.ctx` 上读 `commands` 会被 cordis 的注入闸门挡掉，真机量过）。
 * 名字、说明与 `definitionId` 全部逐字照抄宿主那条（原文见
 * packages/compaction/command-compact/src/index.ts:103-105）：抄 `definitionId` 是为了让补全菜单
 * 那张本地化 face 与 `/压缩` 这个中文别名照旧可用，抄说明是为了让用户读到的字跟原版一样。
 * 与原版真正不同的只有一件事：**不会因为关掉浏览器而中断** —— 处理器最多只占着那条请求
 * `COMPACT_GRACE_MS` 那么久，要等模型的那一趟交给宿主后台跑完。
 * 也正因为这份定义在字面上与宿主那份再也分不出来，登记之后的自查只能比处理器身份（`src/index.ts`）。
 * 不声明 `input`：宿主那条也没有自由参数。
 */
export function compactDefinition(deps: CompactRunDeps): CommandDefinition {
  return {
    definitionId: COMPACT_HOST_DEFINITION_ID,
    name: COMPACT_COMMAND_NAME,
    description: 'Compact older conversation history',
    handler: (invocation) => startCompact(deps, invocation),
  }
}
