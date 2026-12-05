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

/** 拒绝原因；界面按 code 出本地化文案，命令出口按 code 出兜底文案。 */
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
  /** 改后的内容块：新正文 + 原消息里的图片/文件。 */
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
  return {
    text: body,
    ...(messageId === undefined ? {} : { messageId }),
    ...(seq === undefined ? {} : { seq }),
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

/**
 * 纯计算：该不该改、改的位置在哪、要顶掉哪些。不碰宿主对象。
 *
 * @param state - 折叠出来的编辑状态（提供消息 id → 记录号、原消息的内容块）。
 * @param surfaceNodes - 宿主的当前有效会话成员表 `session.surface.nodes`。
 * @param input - 界面给的定位信息与改后正文。
 * @param guard - 运行时门槛读数。
 */
export function planEdit(
  state: EditState,
  surfaceNodes: readonly Seq[],
  input: EditInput,
  guard: EditGuard,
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

  const index = surfaceNodes.indexOf(startSeq)
  if (index < 0) {
    // 该位置已被更早的编辑请出有效会话，不能再就地改。
    return refuse(viewOf(state).statuses[String(located)]?.state === 'rolled-back' ? 'rolled_back' : 'not_found')
  }
  const shadowed = surfaceNodes.slice(index)
  const endSeq = shadowed[shadowed.length - 1] as Seq
  const content: BlockLike[] = [{ type: 'text', text: input.text }, ...nonTextBlocksOf(blocks)]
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
 */
export async function runEdit(
  host: EditHost,
  input: EditRequest,
): Promise<{ readonly ok: true; readonly outcome: EditOutcome } | { readonly ok: false; readonly code: EditRefusalCode }> {
  if ('code' in input) return { ok: false, code: input.code }
  const agent = host.agent
  const plan = planEdit(host.state, agent.session.surface.nodes, input, {
    turnOpen: host.turnOpen,
    pendingInbox: agent.inbox.nextTurn.length + agent.inbox.nextStep.length,
  })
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

/** 拒绝原因对应的兜底文案（宿主命令行走这条；界面另有本地化文案）。 */
export function refusalText(code: EditRefusalCode): string {
  switch (code) {
    case 'invalid_json': return 'edit-message 需要一个 JSON 参数：{"messageId":"...","text":"..."}'
    case 'missing_text': return '缺少改后的正文'
    case 'empty_text': return '正文不能为空：第一期只改文字，请写上新的提问内容'
    case 'busy': return '会话正在生成回复，先停止本轮再编辑'
    case 'queued': return '还有排队待发的消息，先处理完队列再编辑'
    case 'not_found': return '没找到这条消息，或它已经不在当前会话记录里'
    case 'rolled_back': return '这条消息已经退出当前有效会话，不能再就地编辑'
    case 'not_editable': return '这条消息不是你自己发送的提问，第一期不支持编辑'
    case 'empty_surface': return '这个会话还没有可用于替换的有效消息'
  }
}

/** 落账成功的命令文案。 */
export function successText(rolledBack: number): string {
  return rolledBack > 0
    ? `已替换这条提问，并让它后面 ${String(rolledBack)} 条记录退出当前会话；模型正在从新内容重新回答。`
    : '已替换这条提问；模型正在从新内容重新回答。'
}
