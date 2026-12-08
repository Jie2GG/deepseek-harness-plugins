/**
 * session-expand（会话增强）— 宿主半区。
 *
 * 第一期只做一件事：把「已经发出去的用户消息」改成新内容，并让它之后的内容退出当前有效会话，
 * 然后让模型从新内容重新回答。实现全靠 DeepSeek Harness 暴露的服务，插件不碰它的存储与内部结构：
 *
 * - `ctx.sessionProjections.register(...)`：登记一个状态推导单元。它按提交顺序读事件流水账，
 *   算出「哪些消息已替换、哪些已回退、当前有效会话由哪些记录组成、有效轮数是多少」，
 *   并把这份读数下发给界面（界面不自己折叠事件）。登记归属本插件的 fiber：卸载即回收。
 * - `ctx.commands.register(...)`：登记 `/edit-message` 人机命令。界面上的「编辑」按钮把这条消息
 *   送进 DSH 发送框，用户在框里点发送时由我们认领的那枚「编辑」芯片调 `ctx.remote.commands.execute`
 *   执行它；命令的 `command/run` / `command/done` 由宿主自己记进日志，两者都是只记录、不进模型的事件。
 *   命令声明 `input.attachments: true`，用户在发送框里新加的图片/文件就随这次提交进来，
 *   由宿主落库后交给我们写进替换记录（packages/interaction/commands/src/index.ts:389-421）。
 * - `ctx.agents.turnBoundaryOf(...)`：读「这一轮还没收口」的权威判断，正在生成时不答应编辑。
 * - `ctx.sessions.flush(...)`：编辑记录与被回退的记录先落盘，再让模型开始新回复。
 * - `ctx.webServer.register(...)` + `ctx.attachments.readFileStream(...)`：登记一条只读 GET 路由
 *   `/session-expand/attachment`，把**已经入库的文件**的字节流回浏览器。为什么要这一条：
 *   界面点「编辑」时要让这条提问自带的附件像初次发送那样长在 DSH 发送框的附件栏里，
 *   而宿主只给了图片公开的取字节接口（客户端 `readAttachment` 只收 `ImageAttachmentRef`），
 *   已入库文件没有任何 durable→浏览器 的取回接口（也没有附件 GET 路由）。
 *   于是我们只用公开能力补这一趟运输：路由要求本人连接，读取由宿主的 `readFileStream`
 *   校验摘要与字节数，细节与依据见 src/attachment-route.ts 的头注。
 * - `ctx.webServer.register(...)` 的第二条路由 `POST /session-expand/delete`：把一条会话删掉。
 *   为什么要插件自己删：**这版 DSH 没有删除会话这个动词**（存储侧只有 create/open/flush/stat/list，
 *   人机接口侧只有归档/置顶/改名/分叉，唯一的 `delete` 是删工作目录）。这条路由只认宿主自己给的
 *   产物位置（`ctx.sessionPersistence` 快照里的 `location`），先请宿主停活（声明事件
 *   `workspace/session-stop`）、再删盘、最后用 `ctx.workspaceRegistry` 的公开动词收尾
 *   （`detachSession` / `unarchiveSession` / `unpinSession`）。附件与投影缓存这两处宿主自己的
 *   家当一律不碰（没有公开的删除动词，删错比留着更糟），细节与全部依据见 src/session-delete.ts 头注。
 *
 * @module @jie2gg/dsh-plugin-session-expand
 */

import { lstat, rm } from 'node:fs/promises'

import {
  EMPTY_STATE, foldEvent, stateSchema, viewOf, viewSchema,
} from './state.ts'
import {
  parseRequest, refusalText, runEdit, successText,
} from './edit.ts'
import { ATTACHMENT_ROUTE_PATH, attachmentHandler } from './attachment-route.ts'
import {
  DELETE_ROUTE_PATH, deleteHandler, deleteSession, sleep,
} from './session-delete.ts'
import { EDIT_COMMAND_NAME } from './types.ts'
import type {
  CommandResult, EditState, PluginContext, SessionLike, SessionEditView,
  DeleteFsLike, SessionPersistenceLike, WorkspaceRegistryLike,
} from './types.ts'

/** 插件 id；与 cordis.patch.yml 里的行 id 一致。 */
export const name = 'session-expand'

/**
 * 用到的宿主服务。少声明一项，cordis 会在装配期直接抛
 * `cannot get property "..." without inject`，不会静默少功能。
 * 后两项只服务一件事：把已入库的**文件**字节交回浏览器（`attachments.readFileStream`
 * 读、`webServer.register` 登记那条只读路由），依据见 src/attachment-route.ts 头注。
 *
 * 删除会话要用的 `sessionPersistence` 与 `workspaceRegistry` **刻意不进这份清单**：
 * 它们只在用户点「删除」那一刻才需要，写成硬依赖会让没装这两样的装配连编辑功能都不激活。
 * 所以走 `ctx.get(...)` 按次取，取不到就在回执里如实报 `store-unavailable`
 * （宿主自己也这么用可选依赖：packages/client/ui-workspace/src/client/index.ts:287
 * `ctx.get('productAnalytics')?.track(...)`）。
 */
export const inject = ['sessionProjections', 'commands', 'agents', 'sessions', 'attachments', 'webServer']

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
    description: '把某条已经发送的提问改成新内容：点界面上的「编辑」会把这条提问送进 DSH 发送框，在发送框里点发送就替换原提问、让它之后的内容退出当前有效会话，并由模型重新回答。',
    // 声明收附件：编辑改到 DSH 发送框里之后，用户在框中新加的图片/文件要随这次编辑
    // 一起进替换记录。没声明 `attachments` 的命令，宿主会直接拒绝带附件的提交。
    // 定位优先用记录序号：发送框里那枚芯片的 token 就带序号，刷新后也认得（messageId 那时拿不到）。
    input: {
      hint: '{"seq":12,"text":"新内容","keepAttachments":["sha256:…"]}（也支持 "messageId"；不写 keepAttachments 就原附件一律保留）',
      attachments: true,
    },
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
        invocation.attachments,
      )
      if (!result.ok) return { kind: 'error', text: refusalText(result.code) }
      return {
        kind: 'success',
        text: successText(result.outcome.rolledBack),
        sourceEventSeq: result.outcome.seq,
      }
    },
  }), 'session-expand: /edit-message 命令')

  // 已入库文件的字节回浏览器的通道：只在本人连接上开，读的是宿主自己校验过摘要的对象。
  // 卸载时 webServer 的登记随 fiber 一起收回，不留路由。
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    auth: 'required',
    path: ATTACHMENT_ROUTE_PATH,
    handler: attachmentHandler({ attachments: ctx.attachments }),
  }), `session-expand: GET ${ATTACHMENT_ROUTE_PATH}`)

  // —— 删除会话：引擎要的每样宿主能力都在这里包成窄函数，src/session-delete.ts 自己不碰 ctx ——

  /** 盘上动作：只用到两个动作，不存在算"没痕迹"而不是算失败。 */
  const deleteFs: DeleteFsLike = {
    removeDir: (path) => rm(path, { recursive: true, force: true }),
    inspect: async (path) => {
      try {
        const info = await lstat(path)
        return { symbolic: info.isSymbolicLink(), directory: info.isDirectory() }
      } catch (error: unknown) {
        if ((error as { code?: string }).code === 'ENOENT') return undefined
        throw error
      }
    },
  }

  /**
   * 这条会话有没有一个还没收口的轮。**不引第三方判断**：用的就是编辑功能一直在用的那把
   * 权威尺子 `ctx.agents.turnBoundaryOf(...).openTurnStartSeq`（宿主给的"这一轮还没关"）。
   */
  const openTurn = (id: string): boolean => {
    const session = ctx.sessions.get(id)
    if (session === undefined) return false
    try {
      return ctx.agents.turnBoundaryOf(session).openTurnStartSeq !== null
    } catch {
      // 拿不到判断就当没有开轮：停活之后的复查还会兜一遍。
      return false
    }
  }

  /** 每次调用都现取一次可选服务：装配顺序不该由我们假设。 */
  const engine = () => ({
    persistence: ctx.get('sessionPersistence') as SessionPersistenceLike | undefined,
    registry: ctx.get('workspaceRegistry') as WorkspaceRegistryLike | undefined,
    live: (id: string) => ctx.sessions.get(id) !== undefined,
    openTurn,
    // 宿主的"这家还有活吗"瀑布事件：归档用的就是它（packages/workspace/workspace/src/index.ts:399-402）。
    activity: async (id: string) => {
      const answer = await ctx.waterfall<unknown>(
        'workspace/session-activity', { sessionId: id }, () => Promise.resolve([]),
      )
      if (!Array.isArray(answer)) return []
      return answer
        .map((entry) => String((entry as { kind?: unknown })?.kind ?? ''))
        .filter((kind) => kind !== '')
    },
    // 宿主的"请停掉这家"并行事件：归档 stopActivity 走的就是它
    // （packages/workspace/workspace/src/index.ts:513 起，各家的 archive-admission 都监听这一条）。
    stop: async (id: string) => {
      await ctx.parallel('workspace/session-stop', { sessionId: id })
    },
    /**
     * 让一条活会话退场（**用户已授权**借这一处宿主内部能力）。为什么只能借：
     * 存储条目的 disposer 只在属主手里（packages/core/session/src/index.ts:977-1009，
     * 调它的是 agentLoop 的建场流程，见 packages/core/agent-loop/src/index.ts:627），
     * `AgentHandle.dispose()` 的文档也写明那是属主的能力（packages/core/agent/src/index.ts:158-173）；
     * 只用宿主对 `Agent` 声明过的公开成员（`cancel` / `whenIdle` / `ctx.fiber.dispose`，
     * packages/core/agent/src/runtime-types.ts:191-221）实测送不走。
     * 借的就是条目上那个宿主自己声明过的 `detach()`（同文件 :180-181，装条目的 `store` 是私有字段 :823）。
     * 一摘下来宿主自己会把该收的都收掉：`session/disposed` 发出来（:1068）→ JSONL 的写句柄关掉
     * （packages/session/session-persistence-jsonl/src/storage.ts:575-581）→ 浏览器那头收到
     * `api-session/removed`（packages/api/session-controller/src/index.ts:200-202）→
     * 宿主的输入区自己进入"这条会话已经没了"的锁定样子（InputBar.tsx:159-165）。
     * 只借这一处，别的一处不摸；送不走就返回 false，由删除引擎整单拒（不留半态），
     * 每一条借成功的都会记进回执的 `retired`，不冒充公开能力的功劳。
     */
    retire: async (id: string) => {
      const entries = (ctx.sessions as unknown as { store?: Map<string, { detach?: () => void }> }).store
      const entry = entries?.get(id)
      const detach = entry?.detach
      if (typeof detach !== 'function') return false
      try {
        detach.call(entry)
      } catch {
        return false
      }
      // 退场是异步落地的（宿主要在这条 fiber 收尾里把条目摘干净），复查前给一拍。
      await sleep(120)
      return ctx.sessions.get(id) === undefined
    },
    fs: deleteFs,
    wait: sleep,
  })

  // 这条路由会毁数据，所以守门比只读那条更严：POST、本人、同源，逐条见 src/session-delete.ts。
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    auth: 'required',
    path: DELETE_ROUTE_PATH,
    handler: deleteHandler({ remove: (id) => deleteSession(engine(), id) }),
  }), `session-expand: POST ${DELETE_ROUTE_PATH}`)
}
