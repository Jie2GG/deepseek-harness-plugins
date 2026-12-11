/**
 * 编辑状态的折叠：把会话事件流水账折算成「哪些消息已替换、哪些已回退、当前有效会话由哪些记录组成」。
 *
 * 这一模块全是纯函数：不收宿主对象、不碰 IO，因此可以离线用真实事件形状测试。
 * 折叠规则与 DeepSeek Harness 的 surface 折叠一致（packages/core/session/src/surface.ts:585 `applySurfacePlan`）：
 * `append` 追加到末尾，`replace` 用新节点顶掉含头含尾的一段并站到它原来的位置上。
 *
 * @module @jie2gg/dsh-plugin-session-expand/state
 */

import { z } from 'zod'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type {
  BlockLike, EditRecord, EditState, EventLike, HumanPrompt, MessageStatus, QuietRows, Seq, SessionEditView,
} from './types.ts'
import type { LastPrompt } from './types.ts'
import { EDIT_COMMAND_NAME, OPEN_WINDOW } from './types.ts'
import type { MessageVersion, MessageVersions } from './types.ts'

/** 会产生模型可见消息的事件类型；其余事件与有效会话成员无关，直接跳过。packages/core/session/src/surface.ts:50 */
const SURFACE_TYPES: ReadonlySet<string> = new Set([
  'system/message',
  'developer/message',
  'user/message',
  'assistant/message',
  'tool/result',
])

/** 本插件的编辑改写的是真人提问；压缩摘要等注入内容带自己的 source.kind，不算编辑。 */
const HUMAN_SOURCE_KIND = 'user'

/** 唤醒模型的续写消息沿用的来源类型：宿主「继续生成」按钮也是这一种。 */
const WAKE_SOURCE_KIND = 'retry'

/** 空日志的状态。折叠全程不改旧对象，所以这个常量引用可以安全共享。 */
export const EMPTY_STATE: EditState = {
  nodes: [],
  turnStarts: [],
  human: {},
  byMessageId: {},
  copyOf: {},
  latestCopy: {},
  edits: [],
  openCommands: [],
  commandIds: [],
  wakeIds: [],
  wakeArmed: false,
}

/**
 * 内容块的模式：插件不重新定义宿主的块类型，只校验「是一条带 type 的对象」——
 * 这与宿主写入日志时的形状一致（`ContentBlock` 每个成员都带 `type`），
 * 因此宿主以后新增块类型不会把这条模式判红。
 */
const blockSchema = z.custom<ContentBlock>(
  (value: unknown): value is ContentBlock =>
    typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string',
)

/** 折叠状态的模式；持久缓存会在种入前用它校验（packages/session/session-projection/src/index.ts:87）。 */
export const stateSchema = z.object({
  nodes: z.array(z.number()),
  turnStarts: z.array(z.tuple([z.number(), z.number()])),
  human: z.record(z.string(), z.object({ id: z.string(), blocks: z.array(blockSchema), time: z.number() })),
  byMessageId: z.record(z.string(), z.number()),
  copyOf: z.record(z.string(), z.number()),
  latestCopy: z.record(z.string(), z.number()),
  edits: z.array(z.object({
    seq: z.number(),
    replacedSeq: z.number(),
    shadowed: z.array(z.number()),
    blocks: z.array(blockSchema),
    time: z.number(),
  })),
  openCommands: z.array(z.string()),
  commandIds: z.array(z.string()),
  wakeIds: z.array(z.string()),
  wakeArmed: z.boolean(),
})

/** 下发给界面的状态表模式。 */
export const viewSchema = z.object({
  statuses: z.record(z.string(), z.union([
    z.object({
      state: z.literal('replaced'),
      content: z.array(blockSchema),
      editSeq: z.number(),
      time: z.number(),
    }),
    z.object({
      state: z.literal('rolled-back'),
      editSeq: z.number(),
      time: z.number(),
    }),
  ])),
  positions: z.record(z.string(), z.object({
    at: z.number(),
    versions: z.array(z.object({
      seq: z.number(),
      blocks: z.array(blockSchema),
      time: z.number(),
      rowFrom: z.number(),
      rowTo: z.number(),
      turns: z.array(z.number()),
    })),
  })),
  nodes: z.array(z.number()),
  effectiveTurns: z.number(),
  rolledBackCount: z.number(),
  edited: z.boolean(),
  // 菜单里那条「编辑」的默认目标；形状与 `types.ts` 的 `LastPrompt` 一致，没有可编辑提问时为 null。
  lastPrompt: z.object({
    seq: z.number(),
    blocks: z.array(blockSchema),
    time: z.number(),
  }).nullable(),
  quiet: z.object({
    commandIds: z.array(z.string()),
    wakeIds: z.array(z.string()),
  }),
})

/** 一条 `user/message` 事件的载荷本体。packages/core/session/src/types.ts:330 `'user/message': UserMessage` */
interface UserPayloadShape {
  readonly id?: unknown
  readonly content?: unknown
  readonly source?: { readonly kind?: unknown }
}

function asRecord(value: unknown): UserPayloadShape | undefined {
  return typeof value === 'object' && value !== null ? value as UserPayloadShape : undefined
}

/**
 * 命令生命周期事件的载荷本体。宿主声明见 packages/interaction/commands/src/types.ts:105：
 * `command/run` 带 `{commandId, name, args?, source}`，`command/done` 带 `{commandId, kind, text?}`。
 */
interface CommandPayloadShape {
  readonly commandId?: unknown
  readonly name?: unknown
  readonly kind?: unknown
}

function asCommandRecord(value: unknown): CommandPayloadShape | undefined {
  return typeof value === 'object' && value !== null ? value as CommandPayloadShape : undefined
}

/** 事件里的内容块清单；拿不到就按空处理。 */
export function blocksOf(event: EventLike): readonly BlockLike[] {
  const content = asRecord(event.data)?.content
  return Array.isArray(content) ? content as BlockLike[] : []
}

/** 事件里消息的本体 id。 */
export function messageIdOf(event: EventLike): string | undefined {
  const id = asRecord(event.data)?.id
  return typeof id === 'string' && id.length > 0 ? id : undefined
}

/** 事件的来源类型：真人提问是 `'user'`。 */
export function sourceKindOf(event: EventLike): string | undefined {
  const kind = asRecord(event.data)?.source?.kind
  return typeof kind === 'string' ? kind : undefined
}

/** 命令生命周期事件里的命令 id：它就是宿主给那一行挂的身份后半段（`command` 那条）。 */
function commandIdOf(event: EventLike): string | undefined {
  const id = asCommandRecord(event.data)?.commandId
  return typeof id === 'string' && id.length > 0 ? id : undefined
}

/** 宿主 `turn/start`（以及带轮次的其它事件）里的轮次号。packages/core/session/src/types.ts:309 */
function turnOf(event: EventLike): number | undefined {
  const data = event.data
  if (typeof data !== 'object' || data === null) return undefined
  const turn = (data as { turn?: unknown }).turn
  return typeof turn === 'number' && Number.isSafeInteger(turn) && turn >= 0 ? turn : undefined
}

/** 最大的、序号不超过 `seq` 的 `turn/start` 序号；没有就返回 -1（这段日志之前没开过轮）。 */
function turnStartAtOrBefore(turnStarts: readonly (readonly [Seq, number])[], seq: Seq): Seq {
  let found: Seq = -1
  for (const [at, turn] of turnStarts) {
    if (at > seq) break
    void turn
    found = at
  }
  return found
}

/** 一段半开区间 `[fromInclusive, toExclusive)` 里开过的轮次号，升序、去重。 */
function turnsWithin(
  turnStarts: readonly (readonly [Seq, number])[],
  fromInclusive: Seq,
  toExclusive: Seq,
): number[] {
  const turns: number[] = []
  for (const [at, turn] of turnStarts) {
    if (at < fromInclusive) continue
    if (at >= toExclusive) break
    if (!turns.includes(turn)) turns.push(turn)
  }
  return turns.sort((left, right) => left - right)
}

/** 把内容块的正文拼成一段文本（宿主也是这么拼正文的：text 块顺序相接）。 */
export function textOf(blocks: readonly BlockLike[]): string {
  const texts: string[] = []
  for (const block of blocks) {
    if (block.type === 'text' && typeof block.text === 'string') texts.push(block.text)
  }
  return texts.join('')
}

/** 内容块里除正文以外的部分（图片、文件），再编辑时原样保留，不让编辑把附件弄丢。 */
export function nonTextBlocksOf(blocks: readonly BlockLike[]): BlockLike[] {
  const rest: BlockLike[] = []
  for (const block of blocks) {
    if (block.type !== 'text') rest.push(block)
  }
  return rest
}

/**
 * 按宿主的 surface 规则移动成员表。
 * @returns 新的成员表，以及被这次操作顶掉的序号（`append` 时为空）。
 */
function moveMembership(nodes: readonly Seq[], event: EventLike): { nodes: Seq[]; shadowed: Seq[] } {
  const op = event.surfaceOp
  if (op === undefined || op === 'append') return { nodes: [...nodes, event.seq], shadowed: [] }
  const first = nodes.indexOf(op.startSeq)
  const last = nodes.indexOf(op.endSeq)
  // 宿主在提交前已校验区间有效（surface.ts:423 `replacementRange`）；这里区间不成立时保守地不动成员表。
  if (first < 0 || last < first) return { nodes: [...nodes], shadowed: [] }
  const shadowed = nodes.slice(first, last + 1)
  return {
    nodes: [...nodes.slice(0, first), event.seq, ...nodes.slice(last + 1)],
    shadowed,
  }
}

/**
 * 一段被顶掉的内容，头部可能已是上一次的替换版；顺着 `copyOf` 回溯到最初那条真人提问，
 * 这样「连续编辑同一条消息」仍然只占原消息的一个位置，不多出一轮。
 */
function resolveOriginal(state: EditState, head: Seq): Seq | undefined {
  let seq = head
  const seen = new Set<Seq>()
  for (;;) {
    if (seen.has(seq)) return undefined
    seen.add(seq)
    if (state.human[String(seq)] !== undefined) return seq
    const up = state.copyOf[String(seq)]
    if (up === undefined) return undefined
    seq = up
  }
}

/** 是否是一条真人提问的追加（正文非空；空的「继续」唤醒消息不算）。 */
function isHumanAppend(event: EventLike): boolean {
  return event.surfaceOp === 'append'
    && sourceKindOf(event) === HUMAN_SOURCE_KIND
    && messageIdOf(event) !== undefined
    && blocksOf(event).length > 0
}

/** 是否是本插件写下的一次编辑改写（替换版消息 + 来源仍是真人提问）。 */
function isEditReplacement(event: EventLike): boolean {
  return event.surfaceOp !== undefined
    && event.surfaceOp !== 'append'
    && sourceKindOf(event) === HUMAN_SOURCE_KIND
}

/**
 * 是不是「唤醒模型」那条续写记录：追加出身、正文为空、来源是宿主的续跑（retry）。
 * 宿主对它的正规呈现是一行「已请求继续生成」的回执
 * （packages/client/ui-chat/src/client/conversation-nodes/message.ts:141）。
 * 光看这一条事件分不出是我们发的还是用户按了宿主的「继续生成」按钮，
 * 所以外面还要配合 `wakeArmed` 这个时间窗判据。
 */
function isWakeAppend(event: EventLike): boolean {
  return event.surfaceOp === 'append'
    && sourceKindOf(event) === WAKE_SOURCE_KIND
    && blocksOf(event).length === 0
    && messageIdOf(event) !== undefined
}

/**
 * 纯转移：旧状态 + 一条已提交事件 → 新状态。与本次无关的事件必须原样返回旧引用。
 * 契约见 packages/session/session-projection/src/index.ts:103 `apply`。
 */
export function foldEvent(state: EditState, event: EventLike): EditState {
  // 宿主在开轮之前写 `turn/start`：它是官方的轮次边界标记，插件靠它把「一段日志」
  // 换算成「哪几轮对话」，不去猜界面行的内部编号。
  if (event.type === 'turn/start') {
    const turn = turnOf(event)
    if (turn === undefined) return state
    if (state.turnStarts.some(([at]) => at === event.seq)) return state
    const turnStarts: (readonly [Seq, number])[] = [...state.turnStarts, [event.seq, turn] as const]
    turnStarts.sort((left, right) => left[0] - right[0])
    return { ...state, turnStarts }
  }
  // 命令生命周期：宿主每执行一条命令都无条件写一对记录（packages/interaction/commands/src/index.ts:360-431，
  // 只有 `recordInput` 能省掉入参，没有「别记这条命令」的开关），界面上就多出一行「edit-message …」留痕。
  // 这里只认本插件那条命令的 id，让界面点名收起自己产生的那一行；别人的 /goal、/compact 留痕一概不动。
  //
  // **这段现在是历史包袱的收纳处**：编辑改走 `POST /session-expand/edit`（src/edit-route.ts 头注写了为什么），
  // 新日志里不会再出现我们这对命令记录，于是 `openCommands`/`commandIds` 与界面上那套点名只剩一件事——
  // 把**旧会话日志里**已经躺着的那行继续收起。别把它当编辑语义的一部分删掉：版本链、撤销、载入上一版
  // 全折自那条 `user/message` 替换事件（下面 318 行起），跟这对记录无关。
  if (event.type === 'command/run') {
    const id = commandIdOf(event)
    if (id === undefined || asCommandRecord(event.data)?.name !== EDIT_COMMAND_NAME) return state
    if (state.openCommands.includes(id)) return state
    return { ...state, openCommands: [...state.openCommands, id] }
  }
  if (event.type === 'command/done') {
    const id = commandIdOf(event)
    if (id === undefined || !state.openCommands.includes(id)) return state
    const openCommands = state.openCommands.filter((value) => value !== id)
    // 只把**成功**的那次收进要点名的清单：编辑没改成时那一行留着，用户才看得见失败原因。
    if (asCommandRecord(event.data)?.kind !== 'success') return { ...state, openCommands }
    return { ...state, openCommands, commandIds: [...state.commandIds, id] }
  }
  if (event.type === 'turn/end') {
    // 编辑之后那一轮一收口就不再等续写消息了。之后再出现的空正文 retry 是用户按宿主
    // 「继续生成」按钮发的（那个按钮只在轮次结束后点得动），不归我们管，不能认错。
    return state.wakeArmed ? { ...state, wakeArmed: false } : state
  }
  if (!SURFACE_TYPES.has(event.type)) return state
  const { nodes, shadowed } = moveMembership(state.nodes, event)

  if (event.type !== 'user/message') return { ...state, nodes }

  if (isWakeAppend(event)) {
    if (!state.wakeArmed) return { ...state, nodes }
    return { ...state, nodes, wakeArmed: false, wakeIds: [...state.wakeIds, messageIdOf(event) as string] }
  }

  if (isHumanAppend(event)) {
    const id = messageIdOf(event) as string
    const prompt: HumanPrompt = { id, blocks: blocksOf(event), time: event.time }
    return {
      ...state,
      nodes,
      human: { ...state.human, [String(event.seq)]: prompt },
      byMessageId: { ...state.byMessageId, [id]: event.seq },
    }
  }

  if (!isEditReplacement(event) || shadowed.length === 0) return { ...state, nodes }

  const original = resolveOriginal(state, shadowed[0] as Seq)
  if (original === undefined) {
    // 顶掉的段里没有提问内容（例如压缩把工具结果折进摘要），只是成员表变了。
    return { ...state, nodes }
  }
  const record: EditRecord = {
    seq: event.seq,
    replacedSeq: original,
    shadowed,
    blocks: blocksOf(event),
    time: event.time,
  }
  return {
    ...state,
    nodes,
    copyOf: { ...state.copyOf, [String(event.seq)]: original },
    latestCopy: { ...state.latestCopy, [String(original)]: event.seq },
    edits: [...state.edits, record],
    // 这条编辑紧接着会排一条空正文续写消息（`agent.followup`）：记下"正在等它"，
    // 只有它算我们的，别的一律不算。
    wakeArmed: true,
  }
}

/** 序号是否仍是「一轮真人提问」的位置：追加出身的提问，或某次编辑的替换版。 */
function isPromptPosition(state: EditState, seq: Seq): boolean {
  return state.human[String(seq)] !== undefined || state.copyOf[String(seq)] !== undefined
}

/**
 * 状态 → 界面读数。宿主按 `Object.is` 比对下发值，所以同一状态必须回同一引用
 * （packages/session/session-projection/src/index.ts:109-116 的要求）。
 */
const viewCache = new WeakMap<EditState, SessionEditView>()

export function viewOf(state: EditState): SessionEditView {
  const cached = viewCache.get(state)
  if (cached !== undefined) return cached
  const statuses: Record<string, MessageStatus> = {}
  for (const edit of state.edits) {
    // 后发生的编辑覆盖先发生的：同一条消息被改两次，界面上显示最新那份正文。
    statuses[String(edit.replacedSeq)] = {
      state: 'replaced',
      content: edit.blocks,
      editSeq: edit.seq,
      time: edit.time,
    }
    for (const seq of edit.shadowed) {
      if (seq === edit.replacedSeq) continue
      statuses[String(seq)] = { state: 'rolled-back', editSeq: edit.seq, time: edit.time }
    }
  }
  // 版本清单：每个被编辑过的位置，第 1 版是原始正文，之后按替换记录依次排列。
  // 每版都算出自己占用的提问序号区间与轮次区间，界面据此切换下方历史。
  const positions: Record<string, MessageVersions> = {}
  for (const edit of state.edits) {
    const at = edit.replacedSeq
    const key = String(at)
    const prompt = state.human[key]
    if (prompt === undefined) continue
    let group = positions[key]
    if (group === undefined) {
      const firstTurnStart = turnStartAtOrBefore(state.turnStarts, at)
      const original: MessageVersion = {
        seq: at,
        blocks: prompt.blocks,
        time: prompt.time,
        rowFrom: at,
        rowTo: edit.seq,
        turns: turnsWithin(state.turnStarts, firstTurnStart, edit.seq),
      }
      group = { at, versions: [original] }
      positions[key] = group
    } else {
      // 上一次的替换版被这次接管，窗口就此封口。
      const previous = group.versions[group.versions.length - 1]
      if (previous !== undefined && previous.rowTo === OPEN_WINDOW) {
        group = { at, versions: [...group.versions.slice(0, -1), { ...previous, rowTo: edit.seq }] }
        positions[key] = group
      }
    }
    const version: MessageVersion = {
      seq: edit.seq,
      blocks: edit.blocks,
      time: edit.time,
      rowFrom: edit.seq,
      rowTo: OPEN_WINDOW,
      turns: turnsWithin(state.turnStarts, edit.seq, OPEN_WINDOW),
    }
    positions[key] = { at, versions: [...group.versions, version] }
  }
  let effectiveTurns = 0
  for (const seq of state.nodes) {
    if (isPromptPosition(state, seq)) effectiveTurns += 1
  }
  let rolledBackCount = 0
  for (const status of Object.values(statuses)) {
    if (status.state === 'rolled-back') rolledBackCount += 1
  }
  // 最后一条**还在有效会话里**的真人提问：成员表从后往前找，第一个成提问位的就是它。
  // 但报出去的 `seq` 要用**这条提问的位置号**（原消息那条），不是站在会话里的那条替换记录的号：
  // 界面上每一行用户提问的身份就是它的位置号（`positions` 按它键、行上的 `data-dshsession-seq` 也是它，
  // 那颗「编辑」按钮送出去的 token `/编辑#8` 同样是它）。两处用同一个号，用户看到的才是同一枚数字。
  // 提问位有两种出身，正文各在一张表里，别去 `statuses` 找 —— 那张表的键是**被顶掉的原消息**序号，
  // 不是此刻站在会话里的那一条：
  // - 真人追加出身（`human` 表里有）：正文就是那份，编辑过的原消息早已退出成员表，不会再走到这里。
  // - 某次编辑的替换版出身（`copyOf` 表里有）：正文在那条替换记录里，它就是界面上当前显示的最新一版
  //   （连续编辑时旧替换版也被顶掉，成员表里只剩最新那条）。
  let lastPrompt: LastPrompt | null = null
  for (let i = state.nodes.length - 1; i >= 0; i -= 1) {
    const seq = state.nodes[i] as Seq
    if (!isPromptPosition(state, seq)) continue
    const prompt = state.human[String(seq)] as HumanPrompt | undefined
    if (prompt !== undefined) {
      lastPrompt = { seq, blocks: prompt.blocks, time: prompt.time }
      break
    }
    for (let j = state.edits.length - 1; j >= 0; j -= 1) {
      const record = state.edits[j] as EditRecord
      if (record.seq !== seq) continue
      // 替换版出身：位置号记在 `copyOf` 里（就是那条被改写的原消息），正文用这条替换记录的（最新一版）。
      const at = state.copyOf[String(seq)] as Seq | undefined
      lastPrompt = { seq: at === undefined ? seq : at, blocks: record.blocks, time: record.time }
      break
    }
    break
  }
  // 要点名的两行：数组直接沿用状态里的引用（状态全程不可变，所以引用稳定）。
  const quiet: QuietRows = { commandIds: state.commandIds, wakeIds: state.wakeIds }
  const view: SessionEditView = {
    statuses,
    positions,
    nodes: state.nodes,
    effectiveTurns,
    rolledBackCount,
    edited: state.edits.length > 0,
    lastPrompt,
    quiet,
  }
  viewCache.set(state, view)
  return view
}
