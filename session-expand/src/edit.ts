/**
 * 编辑动作：把「改哪条、顶掉哪些」算清楚（纯函数），再用宿主接口落账并唤醒模型。
 *
 * 落账只用 DeepSeek Harness 暴露的两件能力：
 * 1. `session.append('user/message', 消息, { surfaceOp: { op: 'replace', startSeq, endSeq } })`
 *    —— 追加一条替换版消息，同时声明作废「原消息到最新一条」这一段有效会话内容。
 *    规则见 packages/core/session/src/surface.ts；宿主文档 docs/subsystems/session.md:339
 *    明确写着压缩在用、任何做 surface 替换的生产者都可以这么用。
 * 2. `agent.followup(空正文的续写消息)` —— 排一个普通后续轮并唤醒驱动器
 *    （packages/core/agent/src/runtime-types.ts:252）。宿主的「继续」按钮也是这条形状，
 *    正文为空的消息不会进模型请求（packages/llm/llm-deepseek/src/serialize.ts:123 跳过空 user）。
 *
 * 日志落盘走 `ctx.sessions.flush`（packages/core/session `SessionStore.flush`），
 * 由调用方注入，保持本模块可离线测试。
 *
 * @module @jie2gg/dsh-plugin-session-expand/edit
 */

import { randomUUID } from 'node:crypto'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { nonTextBlocksOf, viewOf } from './state.ts'
import type {
  AgentLike, BlockLike, EditInput, EditState, Seq, SessionLike,
} from './types.ts'

/**
 * 拒绝原因。命令出口只有一句 `text` 可回（宿主的 `CommandResult` 没有 code 这一项，
 * 见 packages/interaction/commands/src/types.ts:34-41），所以本模块按 code 出一句
 * **中英并列**的兜底文案；界面上那一幕再由 `src/client.ts` 的 `localizeRefusal` 整句认回来，
 * 换成当前界面语言的那一句。
 */
export type EditRefusalCode =
  | 'invalid_json'
  | 'missing_text'
  | 'empty_text'
  | 'busy'
  | 'queued'
  | 'not_found'
  | 'rolled_back'
  | 'not_editable'
  | 'empty_surface'
  | 'invalid_keep'

/** 拒绝结果。 */
export interface EditRefusal {
  readonly ok: false
  readonly code: EditRefusalCode
}

/** 一次编辑要落下的完整计划。 */
export interface EditPlan {
  readonly ok: true
  /** 被改写的原消息记录号；替换版站到它的位置上。 */
  readonly replacedSeq: Seq
  /** 替换区间的起点：连续编辑同一条消息时，这里可能是上一次的替换版记录。 */
  readonly startSeq: Seq
  /** 替换区间的终点：当前有效会话的最后一条记录。 */
  readonly endSeq: Seq
  /** 被这次操作全部顶掉的记录号（含起点）；宿主要求逐条点出来。 */
  readonly shadowed: readonly Seq[]
  /** 改后的内容块：原消息的附件 + 这次新加的附件 + 新正文（见 `mergedContent`）。 */
  readonly content: readonly BlockLike[]
  /** 因这次编辑退出有效会话的条数（不含被改写的那条）。 */
  readonly rolledBack: number
}

/** 编辑前的运行时门槛读数：由命令出口从宿主状态里取好再传进来，便于离线测试。 */
export interface EditGuard {
  /** 有还没收口的回合（模型正在回答，或正等批准/回答）。 */
  readonly turnOpen: boolean
  /** 排队待发送的输入条数。 */
  readonly pendingInbox: number
}

/** 命令入参的解析结果：要么是编辑输入，要么是一条拒绝。 */
export type EditRequest = EditInput | { readonly ok: false; readonly code: EditRefusalCode }

/**
 * 解析命令带的一个 JSON 对象参数：`{"messageId":"...","text":"..."}`。
 * `seq` 是可选的定位备用（离线测试与排障用），界面只送 `messageId`。
 */
export function parseRequest(rawInput: string): EditRequest {
  const text = rawInput.trim()
  if (text.length === 0) return { ok: false, code: 'missing_text' }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, code: 'invalid_json' }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, code: 'invalid_json' }
  }
  const record = parsed as Record<string, unknown>
  const body = record['text']
  if (typeof body !== 'string') return { ok: false, code: 'missing_text' }
  const messageId = typeof record['messageId'] === 'string' && record['messageId'].length > 0
    ? record['messageId']
    : undefined
  const seq = typeof record['seq'] === 'number' && Number.isSafeInteger(record['seq']) && record['seq'] >= 0
    ? record['seq']
    : undefined
  if (messageId === undefined && seq === undefined) return { ok: false, code: 'not_found' }
  // 联动清单只能是一串非空字符串：写错形状就明确拒绝，最怕静默丢掉用户的附件。
  const keepRaw = record['keepAttachments']
  let keep: readonly string[] | undefined
  if (keepRaw !== undefined) {
    if (!Array.isArray(keepRaw) || keepRaw.some((id) => typeof id !== 'string' || id === '')) {
      return { ok: false, code: 'invalid_keep' }
    }
    keep = keepRaw as readonly string[]
  }
  return {
    text: body,
    ...(messageId === undefined ? {} : { messageId }),
    ...(seq === undefined ? {} : { seq }),
    ...(keep === undefined ? {} : { keepAttachments: keep }),
  }
}

/** 按替换版记录自己的序号找回那条编辑记录。 */
function editBySeq(state: EditState, seq: Seq) {
  const key = String(seq)
  for (const edit of state.edits) {
    if (String(edit.seq) === key) return edit
  }
  return undefined
}

/** 附件块的 durable id；不是附件块、或附件块认不出 id 时返回 undefined。 */
function attachmentIdOf(block: BlockLike): string | undefined {
  if (block.type !== 'image' && block.type !== 'file') return undefined
  const id = block.attachment.attachmentId
  return typeof id === 'string' && id !== '' ? id : undefined
}

/**
 * 按界面那条联动清单筛掉「这次不带它」的原附件。
 *
 * - 清单缺省（`undefined`）＝**一律保留**，跟本插件之前的行为完全一致：`/edit-message`
 *   是公开命令，手敲命令、脚本调用都不带这个字段，不该因此丢附件。
 * - 给了清单就只留点过名的，**顺序仍按原消息里的顺序**；没点名的那些退出这次编辑。
 * - 认不出 id 的块（正文、或缺 id 的附件）一律不动：清单只能筛掉点得出名的东西，
 *   不能顺手丢数据。
 */
function keptAttachments(
  blocks: readonly BlockLike[],
  keep: readonly string[] | undefined,
): readonly BlockLike[] {
  if (keep === undefined) return blocks
  const wanted = new Set(keep)
  return blocks.filter((block) => {
    const id = attachmentIdOf(block)
    return id === undefined || wanted.has(id)
  })
}

/** 只收图片块与文件块：宿主只会给这两种，但结构上不赌它。 */
function attachmentBlocksOf(blocks: readonly BlockLike[]): BlockLike[] {
  return blocks.filter((block) => block.type === 'image' || block.type === 'file')
}

/**
 * 拼替换记录的内容块：**原消息的附件在前、这次新加的附件其次、正文在最后**。
 *
 * 这个顺序照的是宿主发送框自己的口径——`ui-conversation/src/client/service.ts:307`
 * 里 `content = [...uploaded, ...(text === '' ? [] : [{ type: 'text', text }])]`，
 * 即附件在前、正文在后；照它做，编辑出来的消息跟正常发出去的形状一致。
 * 正文为空时不留一个空 text 块（宿主就是这么处理的），但那种情况在上面已经被
 * `empty_text` 挡掉了，这里只是不让它悄悄写出一个空块。
 *
 * @param originalBlocks - 被编辑那条消息当前的内容块（附件按原样保留）。
 * @param attachments - 这次随命令提交进来的附件块，宿主已落库。
 * @param text - 改后的正文。
 */
export function mergedContent(
  originalBlocks: readonly BlockLike[],
  attachments: readonly BlockLike[],
  text: string,
): BlockLike[] {
  return [
    ...nonTextBlocksOf(originalBlocks),
    ...attachmentBlocksOf(attachments),
    ...(text === '' ? [] : [{ type: 'text', text } as BlockLike]),
  ]
}

/**
 * 纯计算：该不该改、改的位置在哪、要顶掉哪些。不碰宿主对象。
 *
 * @param state - 折叠出来的编辑状态（提供消息 id → 记录号、原消息的内容块）。
 * @param surfaceNodes - 宿主的当前有效会话成员表 `session.surface.nodes`。
 * @param input - 界面给的定位信息与改后正文。
 * @param guard - 运行时门槛读数。
 * @param attachments - 这次编辑随命令一起提交进来的附件块；缺省等于不带附件。
 */
export function planEdit(
  state: EditState,
  surfaceNodes: readonly Seq[],
  input: EditInput,
  guard: EditGuard,
  attachments: readonly BlockLike[] = [],
): EditPlan | EditRefusal {
  const refuse = (code: EditRefusalCode): EditRefusal => ({ ok: false, code })
  if (guard.turnOpen) return refuse('busy')
  if (guard.pendingInbox > 0) return refuse('queued')
  if (input.text.trim().length === 0) return refuse('empty_text')
  if (surfaceNodes.length === 0) return refuse('empty_surface')

  const located = input.messageId !== undefined
    ? state.byMessageId[input.messageId]
    : input.seq
  if (located === undefined) return refuse('not_found')
  if (state.human[String(located)] === undefined && state.copyOf[String(located)] === undefined) {
    return refuse('not_editable')
  }

  // 已经改过一次的消息：再编辑接在最新的替换版之后，仍然只占原消息那一个位置，不多出一轮。
  let startSeq = located
  let blocks: readonly BlockLike[] = state.human[String(located)]?.blocks ?? []
  const latest = state.latestCopy[String(located)]
  if (latest !== undefined) {
    const previous = editBySeq(state, latest)
    if (previous !== undefined) {
      startSeq = previous.seq
      blocks = previous.blocks
    }
  }
  // 界面上关掉了哪几张就在这里落地：后面的合并只看这份筛过的清单。
  blocks = keptAttachments(blocks, input.keepAttachments)

  const index = surfaceNodes.indexOf(startSeq)
  if (index < 0) {
    // 该位置已被更早的编辑请出有效会话，不能再就地改。
    return refuse(viewOf(state).statuses[String(located)]?.state === 'rolled-back' ? 'rolled_back' : 'not_found')
  }
  const shadowed = surfaceNodes.slice(index)
  const endSeq = shadowed[shadowed.length - 1] as Seq
  const content = mergedContent(blocks, attachments, input.text)
  return {
    ok: true,
    replacedSeq: state.copyOf[String(startSeq)] ?? startSeq,
    startSeq,
    endSeq,
    shadowed,
    content,
    rolledBack: shadowed.length - 1,
  }
}

/** 落账结果。 */
export interface EditOutcome {
  readonly seq: Seq
  readonly replacedSeq: Seq
  readonly rolledBack: number
}

/** 一次编辑所需的全部宿主能力；都由命令出口从 `ctx` 上取，本模块不自己找服务。 */
export interface EditHost {
  /** 命令上下文里已解析好的活 Agent（宿主已把冷会话恢复成热的）。 */
  readonly agent: AgentLike
  /** 折叠状态读数。 */
  readonly state: EditState
  /** 这一条会话是否还有没收口的回合。 */
  readonly turnOpen: boolean
  /** 日志落盘检查点：宿主 `ctx.sessions.flush`。 */
  readonly flush: (session: SessionLike) => Promise<unknown>
}

/**
 * 把一次编辑跑完：定位 → 落账 → 唤醒。返回值要么是落账结果，要么是拒绝原因。
 *
 * @param host - 命令出口注入进来的宿主能力。
 * @param input - 解析后的命令入参（或一条解析失败）。
 * @param attachments - 这次编辑带来的附件块，来自 `invocation.attachments`。
 */
export async function runEdit(
  host: EditHost,
  input: EditRequest,
  attachments: readonly BlockLike[] = [],
): Promise<{ readonly ok: true; readonly outcome: EditOutcome } | { readonly ok: false; readonly code: EditRefusalCode }> {
  if ('code' in input) return { ok: false, code: input.code }
  const agent = host.agent
  const plan = planEdit(host.state, agent.session.surface.nodes, input, {
    turnOpen: host.turnOpen,
    pendingInbox: agent.inbox.nextTurn.length + agent.inbox.nextStep.length,
  }, attachments)
  if (!plan.ok) return { ok: false, code: plan.code }

  const appended = agent.session.append('user/message', createUserMessage({
    content: plan.content,
    source: { kind: 'user' },
  }), {
    surfaceOp: { op: 'replace', startSeq: plan.startSeq, endSeq: plan.endSeq },
    // 宿主要求替换事件把被它顶掉的每条都点出来（surface.ts `assertSourceEventReferences`）：
    // 这份清单就是「哪些消息退出有效会话」的权威日志记录。
    sourceEventSeqs: plan.shadowed,
  })
  // 日志先落住再重新交互：编辑记录与被回退的记录必须先于新回复可追溯。
  await host.flush(agent.session)
  agent.followup(createUserMessage({
    content: [],
    source: { kind: 'retry', rpcId: randomUUID() },
  }))
  return {
    ok: true,
    outcome: { seq: appended.seq, replacedSeq: plan.replacedSeq, rolledBack: plan.rolledBack },
  }
}

/** 一条拒绝的两份说法：中文与英文各一句，措辞必须与 `src/client.ts` 字典里那两条逐字相同。 */
export interface RefusalCopy {
  readonly zh: string
  readonly en: string
}

/** 中英两句之间用的分隔；界面整句反查时要拼出同一串（`src/client.ts` 的 `REFUSAL_JOIN`）。 */
export const REFUSAL_JOIN = ' / '

/**
 * 每条拒绝的中英两份说法，顺序固定为先中文后英文。
 *
 * 为什么宿主半区要并列两种语言，而不是只回一种：`/edit-message` 是**公开命令**，用户可以在
 * 发送框里手敲它，那条路上没有插件的界面参与（结果由宿主直接落成 `command/done` 记录），
 * 只回中文那句就等于英文界面下的人拿到一句读不懂的话。而宿主半区手上没有语言读数——
 * 语言运行时活在浏览器半区（`packages/client/locale/src/client/index.ts`），
 * 宿主半区那份只有一个可跟随浏览器的 config 段（`packages/client/locale/src/index.ts:17-25`），
 * 命令 handler 并不在它里面。并列这一句是眼下不改宿主、也不借内部状态就能做到的最直白做法。
 *
 * 界面那一幕不会因此变成双语：`localizeRefusal` 会认回字典键再按当前语言说一遍。
 */
export const REFUSAL_COPY: Record<EditRefusalCode, RefusalCopy> = {
  invalid_json: {
    zh: 'edit-message 需要一个 JSON 参数：{"messageId":"...","text":"..."}',
    en: 'edit-message needs one JSON argument: {"messageId":"...","text":"..."}',
  },
  missing_text: {
    zh: '缺少改后的正文',
    en: 'The new message text is missing.',
  },
  empty_text: {
    zh: '正文不能为空：第一期只改文字，请写上新的提问内容',
    en: 'The text cannot be empty: this release edits text only, so write a new prompt.',
  },
  busy: {
    zh: '会话正在生成回复，先停止本轮再编辑',
    en: 'The session is still generating a reply - stop this turn before editing.',
  },
  queued: {
    zh: '还有排队待发的消息，先处理完队列再编辑',
    en: 'Messages are still queued for sending - clear the queue before editing.',
  },
  not_found: {
    zh: '没找到这条消息，或它已经不在当前会话记录里',
    en: 'That message was not found, or it no longer belongs to this conversation.',
  },
  rolled_back: {
    zh: '这条消息已经退出当前有效会话，不能再就地编辑',
    en: 'That message already left the live conversation, so it cannot be edited in place.',
  },
  not_editable: {
    zh: '这条消息不是你自己发送的提问，第一期不支持编辑',
    en: 'That message is not a prompt you sent; this release edits your own prompts only.',
  },
  empty_surface: {
    zh: '这个会话还没有可用于替换的有效消息',
    en: 'This session has no live message to replace yet.',
  },
  // 这一条原先写成「需要一串非空的附件 id」，容易读成"清单不能为空"：空清单 [] 恰恰合法，
  // 意思就是这次一个原附件都不带。三份口径（不写 / [] / 点名列出）都在这里说全。
  invalid_keep: {
    zh: '"keepAttachments" 要写成附件 id 的数组：不写这个字段就原附件全部保留，写 [] 就一个都不带',
    en: '"keepAttachments" must be an array of attachment ids: leave it out to keep every original attachment, or pass [] to keep none.',
  },
}

/** 拒绝原因对应的兜底文案：中英两句并列（宿主命令行走这条；界面上会换成当前语言那一句）。 */
export function refusalText(code: EditRefusalCode): string {
  const copy = REFUSAL_COPY[code]
  return `${copy.zh}${REFUSAL_JOIN}${copy.en}`
}

/** 落账成功的命令文案。 */
export function successText(rolledBack: number): string {
  return rolledBack > 0
    ? `已替换这条提问，并让它后面 ${String(rolledBack)} 条记录退出当前会话；模型正在从新内容重新回答。`
    : '已替换这条提问；模型正在从新内容重新回答。'
}
