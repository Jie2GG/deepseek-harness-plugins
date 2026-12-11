/**
 * session-expand（会话增强）— 宿主半区。
 *
 * 第一期只做一件事：把「已经发出去的用户消息」改成新内容，并让它之后的内容退出当前有效会话，
 * 然后让模型从新内容重新回答。实现全靠 DeepSeek Harness 暴露的服务，插件不碰它的存储与内部结构：
 *
 * - `ctx.sessionProjections.register(...)`：登记一个状态推导单元。它按提交顺序读事件流水账，
 *   算出「哪些消息已替换、哪些已回退、当前有效会话由哪些记录组成、有效轮数是多少」，
 *   并把这份读数下发给界面（界面不自己折叠事件）。登记归属本插件的 fiber：卸载即回收。
 * - `ctx.webServer.register(...)` 的第三条路由 `POST /session-expand/edit`：把一条已经发出去的提问改掉。
 *   界面上的「编辑」按钮与菜单里那行 `/edit` 都走这条：发送框里那枚「编辑」芯片是我们自己认领的，
 *   用户点发送时由认领方把 `{sessionId, args}` POST 过来。从前它登记在宿主目录里，是条人机命令
 *   `/edit-message`；改成路由只为了一件事 —— 让 `/` 菜单里那一行能跟压缩、模型那些长得一样
 *   （图标与本地化标题是浏览器那侧才有的画法，而浏览器的贡献不许与目录行同名）。
 *   依据、换通道后少掉什么、失败改在哪儿说，全部写在 src/edit-route.ts 头注；
 *   **落盘语义一个字没改**：还是 `agent.session.append` 那条 `user/message` 替换事件
 *   （`surfaceOp:'replace'` + `sourceEventSeqs`）、`ctx.sessions.flush`、`agent.followup` 三件。
 * - `ctx.attachments.saveImages(...)` 与按次 `ctx.fileUploads.resolve(...)`：把这次编辑新加的图片与文件
 *   落成替换记录能引的 durable 块。这两步原本是宿主命令通道替我们做的
 *   （packages/interaction/commands/src/index.ts:399-421），换通道就得自己做，口径照抄它那份
 *   （packages/attachment/attachment/src/admission.ts:49-54 与 packages/client/file-upload/src/index.ts:71-74），
 *   两个方法都在插件 API 目录里列着（api-catalog.ts:447 与 :1441）。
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
 * - 在每个 Agent **自己的作用域**里顶掉宿主的 `/compact`：把「手动压缩」改成不怕断连，
 *   但**压的一段都不重写** —— 登记遮蔽之前先 `ctx.commands.find(agent, 'compact')` 抓住宿主那份定义，
 *   再拿一份不会因为断连而 abort 的取消信号交回它的处理器跑。为什么要插件来换：这版 DSH 把命令处理器
 *   跟发起它的**那次浏览器请求**绑在一起
 *   （signal 注释写着 "owned by the UI request"，packages/interaction/commands/src/index.ts:356；
 *   请求断开就在 `res` 的 close 事件上 abort，packages/host/webserver/src/index.ts:619-629），
 *   于是**输入 /compact 之后关掉浏览器或刷新页面，这次压缩就被砍掉**：历史一条没压、
 *   摘要那次模型调用的 token 白花。插件这一层只做三件事：把递给宿主处理器的取消信号换成不会因断连而
 *   abort 的那一份、自己的处理器**当场结算**（绝不 await 结果，否则留痕会被宿主那场赛跑写成
 *   假的 error）、其余字段原样交回，所以压缩事件仍带这次的 `sourceCommandId`，界面那张压缩卡
 *   照旧按 commandId 折叠进度。为什么不能插件自己压（引擎在 `isolate: { compaction: true }` 的组里，
 *   组外读不到）与为什么要先 `agent.ctx.inject(['commands'], …)` 才登记得进这一层，都是真机量出来的，
 *   依据写在 src/compact.ts 与 src/types.ts。顶名字靠的是宿主的分层登记（packages/core/scope/src/store.ts:201-217
 *   「最近的 scope 占住这个名字」），依据与取舍全部写在 src/compact.ts 头注。
 *
 * @module @jie2gg/dsh-plugin-session-expand
 */

import { lstat, rm } from 'node:fs/promises'

import {
  EMPTY_STATE, foldEvent, stateSchema, viewOf, viewSchema,
} from './state.ts'
import { runEdit } from './edit.ts'
import {
  EDIT_ROUTE_PATH, editHandler, type EditRouteResponse, type WireAttachment,
} from './edit-route.ts'
import { ATTACHMENT_ROUTE_PATH, attachmentHandler } from './attachment-route.ts'
import {
  DELETE_ROUTE_PATH, deleteHandler, deleteSession, sleep,
} from './session-delete.ts'
import { COMPACT_COMMAND_NAME, compactDefinition, type CompactRunDeps } from './compact.ts'
import { EDIT_COMMAND_NAME } from './types.ts'
import type {
  AgentLike, BlockLike, CommandDefinition, EditInput, EditState, FileUploadsLike,
  PluginContext, SessionLike, SessionEditView,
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

/**
 * **旧版**那条宿主命令的名字（不带斜杠），单点定义在 `types.ts` 的 `EDIT_COMMAND_NAME`：
 * 它现在只用来认出旧日志里我们自己那对命令留痕。编辑本身已经改走 `POST /session-expand/edit`，
 * 发送框里那枚芯片的认领名也跟着换成菜单上那行的名字 `edit`（见 src/client.ts 的 `EDIT_CLAIM_NAME`）。
 */
export const COMMAND_NAME = EDIT_COMMAND_NAME

/**
 * 折叠字段或语义变化时要递增；持久缓存按它作废（宿主给的正规机制）。
 * 2：折叠新增 `turnStarts`（轮次边界标记）与提问时间，读数新增 `positions`（版本清单）。
 * 3：折叠新增命令留痕与续写消息的身份记录（`openCommands`/`commandIds`/`wakeIds`/`wakeArmed`），
 *    读数新增 `quiet`：界面上那两行提示靠它点名收起。
 * 4：读数新增 `lastPrompt`（菜单里那行 `/edit` 的默认目标）。折叠本身没动，
 *    但缓存下来的旧读数少这个字段，界面上那一行会认不出来，所以照样作废。
 */
export const stateVersion = 4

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

  /**
   * 把请求里的新附件落成替换记录能引的 durable 块。
   *
   * 图片：base64 → 字节 → `ctx.attachments.saveImages`（宿主命令通道也是这一步 —— 它那份公开入口
   * admission.ts:49-54 就是"解码 + 调 saveImages"，连"只认规范 base64"这条都照抄，:15-24）。
   * 文件：字节早在内容-addressed 的库里，按上传凭据从 `ctx.fileUploads.resolve` 取回引用；
   * 凭据不认、或不是这个会话的、或那份暂存不是 file（宿主命令通道也只认 staged file，
   * file-upload/src/index.ts:70-74）都如实拒收。
   * 两类各自批量入库，再按**请求里的原始次序**拼成块，与宿主那份私有实现同口径
   * （packages/interaction/commands/src/index.ts:493-531）。块形状照 `{type:'image'|'file', attachment: ref}`。
   */
  const admitAttachments = async (
    agent: AgentLike,
    incoming: readonly WireAttachment[],
  ): Promise<{ readonly ok: true; readonly blocks: readonly BlockLike[] } | { readonly ok: false; readonly reason: string }> => {
    if (incoming.length === 0) return { ok: true, blocks: [] }
    const encoded: { data: Uint8Array; mediaType: string; name?: string }[] = []
    for (const item of incoming) {
      if (item.type !== 'image') continue
      // 非规范 base64：解码再编码回来会对不上（同 admission.ts:15-24）。别把半截字节写进日志。
      const decoded = Buffer.from(item.data, 'base64')
      if (item.data.length === 0 || decoded.toString('base64') !== item.data) {
        return { ok: false, reason: `图片 ${item.name ?? '（未命名）'} 不是规范的 base64` }
      }
      encoded.push({
        data: new Uint8Array(decoded),
        mediaType: item.mediaType,
        ...item.name === undefined ? {} : { name: item.name },
      })
    }
    const imageRefs = encoded.length === 0 ? [] : await ctx.attachments.saveImages(encoded)
    const uploads = ctx.get('fileUploads') as FileUploadsLike | undefined
    const blocks: BlockLike[] = []
    let imageIndex = 0
    for (const item of incoming) {
      if (item.type === 'image') {
        const attachment = imageRefs[imageIndex]
        imageIndex += 1
        if (attachment === undefined) return { ok: false, reason: '图片入库没回引用' }
        blocks.push({ type: 'image', attachment } as unknown as BlockLike)
        continue
      }
      const staged = uploads?.resolve(agent, item.receiptId)
      if (staged === undefined) return { ok: false, reason: `上传凭据 ${item.receiptId} 在这条会话里认不出来` }
      if (staged.type !== 'file' || staged.attachment === undefined) {
        return { ok: false, reason: `上传凭据 ${item.receiptId} 指向的不是一份文件` }
      }
      blocks.push({ type: 'file', attachment: staged.attachment } as unknown as BlockLike)
    }
    return { ok: true, blocks }
  }

  /** 跑一次编辑：找到这条会话活着的 Agent，把附件落成块，再交给 `runEdit`。 */
  const applyEdit = async (
    sessionId: string,
    request: EditInput,
    attachments: readonly WireAttachment[],
  ): Promise<EditRouteResponse> => {
    const agent = ctx.agents.list().find((entry) => entry.session.id === sessionId)
    if (agent === undefined) return { ok: false, code: 'session_gone' }
    const admitted = await admitAttachments(agent, attachments)
    if (!admitted.ok) {
      ctx.logger.warn(`session-expand: 会话 ${sessionId} 这次编辑的附件没收下：${admitted.reason}`)
      return { ok: false, code: 'attachment_invalid' }
    }
    const session: SessionLike = agent.session
    const result = await runEdit(
      {
        agent,
        state: projection.stateOf(session),
        turnOpen: ctx.agents.turnBoundaryOf(session).openTurnStartSeq !== null,
        flush: (target) => ctx.sessions.flush(target),
      },
      request,
      admitted.blocks,
    )
    if (!result.ok) return { ok: false, code: result.code }
    return {
      ok: true,
      seq: result.outcome.seq,
      replacedSeq: result.outcome.replacedSeq,
      rolledBack: result.outcome.rolledBack,
    }
  }

  // 编辑的落盘通道：这条写路由。守门与删会话那条同一条梯子（只接 POST、同源、本人、有界 body），
  // 为什么非要换成路由（以及为什么不能再把编辑登记回宿主目录）写在 src/edit-route.ts 头注。
  // 关掉浏览器不再等于取消这次编辑：从前命令那层是拿"发起它的那次请求"的 signal 跑的，
  // 断连就把编辑砍在半路 —— 那是压缩那次同款毛病，这里索性不接那个 signal。
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    auth: 'required',
    path: EDIT_ROUTE_PATH,
    handler: editHandler({
      live: (id: string) => ctx.sessions.get(id) !== undefined,
      apply: applyEdit,
      warn: (message: string) => ctx.logger.warn(`session-expand: 编辑路由拒了一条请求：${message}`),
    }),
  }), `session-expand: POST ${EDIT_ROUTE_PATH}`)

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

  // —— 让手动压缩不再被"关掉浏览器"砍断：在每个 Agent 自己的作用域里顶掉宿主的 /compact ——
  // 为什么是"借宿主那份实现"而不是"插件自己调压缩引擎"（引擎被 isolate 在它自己的组里，组外读不到）、
  // 三步做法与全部依据都写在 src/compact.ts 头注；那两条都是真机探针量出来的，别再回退到猜。

  /** 后台那一趟的结算；卸载与退出要等它跑完（最后那条 effect）。 */
  const compactPending = new Set<Promise<void>>()
  /** 这条会话上我们已经派出去一趟后台压缩：第二下点击当场就该拒，而不是排上再说。 */
  const compactRunning = new Set<string>()
  /** 顶名**之前**抓下来的宿主那份定义，按会话 id 存：登记之后合并视图里就只剩我们那份了。 */
  const compactHost = new Map<string, CommandDefinition>()
  /** 已经在哪些 Agent 上顶过了；同一个 id 不登记第二次（同名再登记会抛）。 */
  const compactShadowed = new Map<string, () => void>()
  /**
   * 已经在这条会话上开过注入的 id。**同步**记账：注入的回调可能晚一拍才跑，
   * 只靠上面那张表去重会给同一条会话开出两层登记。
   */
  const compactArmed = new Set<string>()

  const compactRun: CompactRunDeps = {
    host: (agent) => compactHost.get(agent.id),
    turnOpen: (agent) => {
      try {
        // 与本插件编辑功能同一把权威尺子：这一轮还没收口就不压（宿主的 compactNow 也要 idle）。
        return ctx.agents.turnBoundaryOf(agent.session).openTurnStartSeq !== null
      } catch {
        // 读不到判据就别当场拦：交回宿主的处理器，它深处的忙线判断还会兜一次。
        return false
      }
    },
    running: (agent) => compactRunning.has(agent.id),
    // 三种"现在压不成"在界面上共用宿主那句忙线原话（照搬），所以是谁拦的一律只进日志。
    refuse: (agent, why) => {
      ctx.logger.info(`session-expand: 会话 ${agent.id} 这次没开始压缩，原因是：${why}`)
    },
    track: (agent, outcome) => {
      compactRunning.add(agent.id)
      // 那一趟的结算只进日志：界面上说话的是 compaction/* 事件本身（那张压缩卡按命令 id 折叠它们）。
      // 半秒内定论的那一趟，宿主原话已经当场回到回执上了（整份转交），这里只留个可查的记录。
      const settled = outcome.then((result) => {
        compactRunning.delete(agent.id)
        if (result.kind === 'failed') {
          ctx.logger.warn(`session-expand: 会话 ${agent.id} 的这次压缩没跑成：${result.reason}`)
        } else {
          ctx.logger.info(`session-expand: 会话 ${agent.id} 的这次压缩收尾：${result.result.text ?? '（宿主没带文字）'}`)
        }
      }, (error: unknown) => {
        compactRunning.delete(agent.id)
        ctx.logger.warn(`session-expand: 会话 ${agent.id} 的后台压缩收尾失败：${String(error)}`)
      })
      compactPending.add(settled)
      void settled.then(() => compactPending.delete(settled), () => compactPending.delete(settled))
    },
  }

  /** 一份定义给所有 Agent 共用：分层归属由登记的 `agent.ctx` 决定，与定义对象是否同一份无关。 */
  const compactCommand = compactDefinition(compactRun)

  /**
   * 在一个 Agent 的作用域里顶掉宿主的 /compact。**绝不抛出去**：`agent/created` 是串行派发、
   * 监听者失败会把这条会话的创建一起判失败（packages/core/agent/src/index.ts:570-583），
   * 而"顶不掉"只是这一次退回宿主原来的 /compact，不该拿整条会话去换。
   */
  const shadowCompact = (agent: AgentLike): void => {
    if (compactArmed.has(agent.id)) return
    // 先抓宿主那份（此刻合并视图里还是它说了算）。抓不到就说明这台装配连 /compact 都没有：
    // 那就**不顶**，别凭空造一条只会报错的同名命令。
    const host = ctx.commands.find(agent, COMPACT_COMMAND_NAME)
    if (host === undefined) {
      ctx.logger.info(`session-expand: 会话 ${agent.id} 上没有宿主的 /compact，这一层不上岗`)
      return
    }
    compactHost.set(agent.id, host)
    compactArmed.add(agent.id)
    // 登记之前先在这个 Agent 的作用域里**开一层注入**：直接读 `agent.ctx.commands` 会被 cordis 的
    // 注入闸门挡掉（真机实测 `cannot get property "commands" without inject`）。宿主的每-Agent 挂载
    // 用的就是这条写法（packages/subagent/subagent-dsh-sdk/tests/fixtures/loader/scoped-tool-subagent.ts:18-27）。
    try {
      agent.ctx.inject(['commands'], (scoped) => {
        try {
          compactShadowed.set(agent.id, scoped.commands.register(compactCommand))
        } catch (error: unknown) {
          ctx.logger.warn(`session-expand: 没能在会话 ${agent.id} 上顶掉 /compact，这条仍走宿主原样：${String(error)}`)
          return
        }
        // 当场自查一次：这条会话**眼里**的 /compact 得是我们那份。顶名没生效时不许静默 ——
        // 用户会以为规则已经改了，实际浏览器一关照样把这一趟砍掉（真机就是漏在这一步没声张）。
        // 判据只能是**处理器函数身份**：这份定义连说明带 definitionId 都逐字照抄了宿主那条
        // （口径与依据见 src/compact.ts 头注「文案口径」一节），字面上已经分不出是我们的还是宿主的。
        // 宿主 register 把 handler 原样存进 normalized 那份（packages/interaction/commands/src/index.ts:210-224），
        // 所以 `ctx.commands.find` 回给我们的那份定义里，处理器是不是我们那个函数本身，说得出真话。
        const effective = ctx.commands.find(agent, COMPACT_COMMAND_NAME)
        if (effective?.handler !== compactCommand.handler) {
          ctx.logger.warn(`session-expand: 会话 ${agent.id} 登记之后眼里的 /compact 仍不是本插件那份处理器（此刻显的是：${String(effective?.description ?? '查不到这条命令')}），这条仍走宿主原样`)
        }
      })
    } catch (error: unknown) {
      compactArmed.delete(agent.id)
      compactHost.delete(agent.id)
      ctx.logger.warn(`session-expand: 没能在会话 ${agent.id} 上开出注入那一层，这条仍走宿主原样：${String(error)}`)
      return
    }
  }

  /** 会话退场就清掉这两本账：同一条 id 之后再打开会重新发 agent/created，得能重新顶一次。 */
  const forgetCompact = (agent: AgentLike): void => {
    const dispose = compactShadowed.get(agent.id)
    compactArmed.delete(agent.id)
    compactShadowed.delete(agent.id)
    compactHost.delete(agent.id)
    // 那份登记挂在 agent 自己的作用域上，随它一起 unwind（packages/core/scope/src/store.ts:226-239）；
    // 这里再 dispose 一次只是防一手"作用域没收干净"，抛错说明已经收过了。
    try {
      dispose?.()
    } catch {
      // 已经随作用域收回，不做第二件事。
    }
  }

  ctx.effect(() => {
    // `{ global: true }` 是必需项：这两条事件都是在 agent 自己的 carrier 上派发的，cordis 每次
    // 派发都过一遍 context filter，依据写在 src/types.ts 的 `on` 上；宿主自己订阅 agent/created
    // 用的也是这一项（packages/api/session-controller/src/state/listener.ts:46）。
    const stopCreated = ctx.on('agent/created', ({ agent }) => { shadowCompact(agent) }, { global: true })
    const stopDisposed = ctx.on('agent/disposed', ({ agent }) => { forgetCompact(agent) }, { global: true })
    // 插件加载这一刻**已经活着**的会话不会回头发 agent/created，照宿主自己的写法补一次
    // （packages/subagent/subagent-dsh-sdk/tests/fixtures/loader/scoped-tool-subagent.ts:29-30）。
    const live = ctx.agents.list()
    for (const agent of live) shadowCompact(agent)
    // 一行交代：这一层到底有没有上岗，出问题第一眼就看这里（宿主日志按级别走，不占界面）。
    ctx.logger.info(`session-expand: /compact 遮蔽层就位（借宿主的处理器换取消源；当场处理 ${String(live.length)} 条已活着的会话，其后的靠 agent/created）`)
    return () => {
      stopCreated()
      stopDisposed()
      // 插件先退场就把遮蔽逐条收回：这些会话随后又走宿主的 /compact。
      for (const [id, dispose] of compactShadowed) {
        try {
          dispose()
        } catch (error: unknown) {
          ctx.logger.warn(`session-expand: 收回 ${id} 上的 /compact 遮蔽时出错：${String(error)}`)
        }
      }
      compactShadowed.clear()
      compactArmed.clear()
      compactHost.clear()
    }
  }, 'session-expand: /compact 交给宿主后台跑')

  // 卸载或退出之前等后台那几趟压完：`compaction/start` 是宿主的压缩锁，留下一条没配对的 start
  // 会让下一次压缩直接被拒（packages/compaction/compaction-basic/src/region.ts:309-319）。
  ctx.effect(() => async () => {
    await Promise.allSettled([...compactPending])
  }, 'session-expand: 等后台压缩收尾')
}
