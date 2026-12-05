/**
 * session-expand（会话增强）— 宿主半区。
 *
 * 第一期只做一件事：把「已经发出去的用户消息」改成新内容，并让它之后的内容退出当前有效会话，
 * 然后让模型从新内容重新回答。实现全靠 DeepSeek Harness 暴露的服务，插件不碰它的存储与内部结构：
 *
 * - `ctx.sessionProjections.register(...)`：登记一个状态推导单元。它按提交顺序读事件流水账，
 *   算出「哪些消息已替换、哪些已回退、当前有效会话由哪些记录组成、有效轮数是多少」，
 *   并把这份读数下发给界面（界面不自己折叠事件）。登记归属本插件的 fiber：卸载即回收。
 * - `ctx.commands.register(...)`：登记 `/edit-message` 人机命令。界面上的「编辑」按钮经
 *   `ctx.remote.commands.execute` 调它；命令的 `command/run` / `command/done` 由宿主自己记进日志，
 *   两者都是只记录、不进模型的事件。
 * - `ctx.agents.turnBoundaryOf(...)`：读「这一轮还没收口」的权威判断，正在生成时不答应编辑。
 * - `ctx.sessions.flush(...)`：编辑记录与被回退的记录先落盘，再让模型开始新回复。
 *
 * @module @jie2gg/dsh-plugin-session-expand
 */

import {
  EMPTY_STATE, foldEvent, stateSchema, viewOf, viewSchema,
} from './state.ts'
import {
  parseRequest, refusalText, runEdit, successText,
} from './edit.ts'
import { EDIT_COMMAND_NAME } from './types.ts'
import type {
  CommandResult, EditState, PluginContext, SessionLike, SessionEditView,
} from './types.ts'

/** 插件 id；与 cordis.patch.yml 里的行 id 一致。 */
export const name = 'session-expand'

/**
 * 用到的宿主服务。少声明一项，cordis 会在装配期直接抛
 * `cannot get property "..." without inject`，不会静默少功能。
 */
export const inject = ['sessionProjections', 'commands', 'agents', 'sessions']

/** 状态推导单元的键；浏览器半区按同一个键读读数。 */
export const PROJECTION_KEY = 'sessionEdit' as const

/** 人机命令名（不带斜杠）。界面上的「编辑」按钮送的就是这条命令。 */
/** 命令名由 `types.ts` 的 `EDIT_COMMAND_NAME` 单点定义：折叠要靠同一个名字认出哪条命令留痕是我们写的。 */
export const COMMAND_NAME = EDIT_COMMAND_NAME

/**
 * 折叠字段或语义变化时要递增；持久缓存按它作废（宿主给的正规机制）。
 * 2：折叠新增 `turnStarts`（轮次边界标记）与提问时间，读数新增 `positions`（版本清单）。
 * 3：折叠新增命令留痕与续写消息的身份记录（`openCommands`/`commandIds`/`wakeIds`/`wakeArmed`），
 *    读数新增 `quiet`：界面上那两行提示靠它点名收起。
 */
export const stateVersion = 3

/**
 * 登记状态推导单元与编辑命令。
 * @param ctx - 宿主给插件的上下文；用到的接缝见 `inject`。
 * @returns 单元登记完成、命令已可用时兑现。
 */
export async function apply(ctx: PluginContext): Promise<void> {
  const projection = await ctx.sessionProjections.register<EditState, SessionEditView>({
    key: PROJECTION_KEY,
    stateVersion,
    stateSchema,
    init: () => EMPTY_STATE,
    apply: foldEvent,
    wire: {
      viewSchema,
      view: viewOf,
      // 与类型表上的 `SessionProjectionSummaryExcluded` 标记成对：会话列表不带这份读数。
      summary: false,
    },
  })

  ctx.effect(() => ctx.commands.register({
    name: COMMAND_NAME,
    description: '把某条已经发送的提问改成新内容，让它之后的内容退出当前有效会话，并由模型重新回答（界面上的「编辑」按钮调用它）。',
    input: { hint: '{"messageId":"...","text":"新内容"}' },
    // 改后的正文已经完整存进替换版那条记录里，命令记录不再重复存一份。
    recordInput: false,
    handler: async (invocation): Promise<CommandResult> => {
      if (invocation.signal.aborted) return { kind: 'error', text: '这次编辑已经取消。' }
      const session: SessionLike = invocation.agent.session
      const result = await runEdit(
        {
          agent: invocation.agent,
          state: projection.stateOf(session),
          turnOpen: ctx.agents.turnBoundaryOf(session).openTurnStartSeq !== null,
          flush: (target) => ctx.sessions.flush(target),
        },
        parseRequest(invocation.rawInput),
      )
      if (!result.ok) return { kind: 'error', text: refusalText(result.code) }
      return {
        kind: 'success',
        text: successText(result.outcome.rolledBack),
        sourceEventSeq: result.outcome.seq,
      }
    },
  }), 'session-expand: /edit-message 命令')
}
