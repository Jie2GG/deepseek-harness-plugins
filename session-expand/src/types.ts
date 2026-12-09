/**
 * session-expand（会话增强）插件的共享类型：宿主接缝的结构声明 + 编辑状态的数据形状。
 *
 * 结构声明逐字段核对 DeepSeek Harness 0.2.3-alpha.3 的源码，核对位置写在每条注释里。
 * 本插件运行期只 import 一个宿主包（`@deepseek-ai/dsh-llm` 的 `createUserMessage`），
 * 其余宿主形状都以结构类型声明：宿主只提供这些方法，插件不复制它的实现，也不依赖它的内部类型。
 *
 * @module @jie2gg/dsh-plugin-session-expand/types
 */

import type { ContentBlock, UserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionProjectionSummaryExcluded } from '@deepseek-ai/dsh-session-projection/types'

/** 会话日志里一条记录的序号（DSH 的 `SessionSeq` 是带标记的 number）。packages/core/session/src/types.ts */
export type Seq = number

/**
 * 一条消息事件如何进入「当前有效会话」（DSH 术语叫 surface）。
 * packages/core/session/src/surface.ts:334 `SurfaceOp`——`replace` 的区间是**含头含尾**，
 * 新节点顶掉这段区间并站到它原来的位置上。
 */
export type SurfaceOpLike = 'append' | { readonly op: 'replace'; readonly startSeq: Seq; readonly endSeq: Seq }

/**
 * 内容块就是宿主的类型：会话日志里的消息内容本来就由宿主产生（text、image、file 等）。
 * 插件只按 `type` 分派，不解释、也不扩展这些块。packages/llm/llm/src/content.ts `ContentBlock`。
 */
export type BlockLike = ContentBlock

/** `user/message` 事件的载荷，即一条用户消息本体。packages/llm/llm/src/message.ts:187 `UserMessage` */
export type UserMessagePayload = UserMessage

/**
 * 事件流里插件需要读到的一行。DSH 的 `SessionEvent` 是判别联合，
 * 这里声明的是它的公共外壳 + 消息载荷，便于纯函数折叠（协变可赋值）。
 * packages/core/session/src/types.ts:512 起
 */
export interface EventLike {
  readonly type: string
  readonly seq: Seq
  readonly time: number
  readonly data?: unknown
  readonly surfaceOp?: SurfaceOpLike
  readonly sourceEventSeqs?: readonly Seq[]
}

/** 一条被替换的原消息的位置状态。 */
export interface ReplacedStatus {
  readonly state: 'replaced'
  /** 当前有效的内容：改后的消息内容块（插件界面就在原位渲染它）。 */
  readonly content: readonly BlockLike[]
  /** 替换版记录自己的序号。再次编辑时从这里接续。 */
  readonly editSeq: Seq
  /** 替换发生的时间。 */
  readonly time: number
}

/** 一条被回退的消息的位置状态。 */
export interface RolledBackStatus {
  readonly state: 'rolled-back'
  /** 造成这次回退的替换记录序号。 */
  readonly editSeq: Seq
  readonly time: number
}

/** 某个位置的消息状态。 */
export type MessageStatus = ReplacedStatus | RolledBackStatus

/**
 * 界面上要**点名**收起的行身份。两个都是「本插件自己产生的记录」的 id，不是序号：
 * 宿主把行身份挂在 DOM 上（`data-chat-node-key`），界面按 id 精确点名，
 * 因此别人家的同类行——用户自己按「继续生成」产生的回执、`/goal` 之类的命令留痕——一概不受影响。
 */
export interface QuietRows {
  /** 编辑**成功**落定的那次命令 id（`command/run` 的 `data.commandId`）：对应界面上「edit-message …」那一行。 */
  readonly commandIds: readonly string[]
  /** 唤醒模型那条空正文续写消息的消息 id：对应界面上「已请求继续生成」那一行。 */
  readonly wakeIds: readonly string[]
}

/**
 * 下发给界面的编辑状态。它同时是投影单元 `sessionEdit` 的 wire.view 形状：
 * 宿主算好再发，界面不再自己折叠事件（skills: dsh-doc practices.md「UI」条）。
 */
export interface SessionEditView {
  /** 序号（十进制字符串键，走 JSON）→ 该位置的状态。只有已替换/已回退的位置在表里。 */
  readonly statuses: Readonly<Record<string, MessageStatus>>
  /**
   * 序号（十进制字符串键）→ 这条被编辑消息的版本清单；只有编辑过的位置在表里。
   * 界面按选中的版本显示正文，并用各版的 `turns` 与 `rowFrom..rowTo` 同步切换下方历史。
   */
  readonly positions: Readonly<Record<string, MessageVersions>>
  /** 当前有效会话的成员序号，按模型可见顺序：界面据此算「改这条会退回几条」。 */
  readonly nodes: readonly Seq[]
  /** 当前有效会话里的人类提问轮数：只有还在有效会话里的用户轮才计数。 */
  readonly effectiveTurns: number
  /** 当前退出有效会话的记录条数（已回退，不含被替换的原消息）。 */
  readonly rolledBackCount: number
  /** 本次会话是否发生过至少一次编辑。 */
  readonly edited: boolean
  /**
   * 本插件自己产生、但不该占界面位置的两行（命令留痕 + 续跑回执）的点名清单。
   * 宿主每执行一条命令都无条件写一对 `command/run`/`command/done`
   * （packages/interaction/commands/src/index.ts:360-431，没有「别记这条命令」的开关），
   * 而改完正文必须再排一条消息才能唤醒模型（宿主对空正文 retry 的正规呈现就是那行回执，
   * 见 packages/client/ui-chat/src/client/conversation-nodes/message.ts:141 与
   * packages/client/ui-chat/src/client/chat/turn-trigger.ts:46）——两条记录都得留在日志里，
   * 只是界面上不显示。日志一条不少，插件卸载后两行照旧出现。
   */
  readonly quiet: QuietRows
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /**
     * 「会话」插件的编辑状态；值就是下发给界面的 `SessionEditView`。
     * 标记成「会话摘要不带」：这条状态随会话长度增长，不该塞进侧栏的会话列表读数里。
     */
    sessionEdit: SessionProjectionSummaryExcluded<SessionEditView>
  }
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /**
     * 本插件写的空正文续写记录：沿用宿主 `retry` 的语义（正文为空即「接着往下说」），
     * 但不带浏览器请求关联号，所以单独开一个表项，不去冒充宿主自己发的那条。
     * 宿主侧声明见 packages/api/session-controller/src/types.ts:396。
     */
    'session-edit-wake': { readonly kind: 'retry'; readonly rpcId: string }
  }
}

/** 折叠状态：全部是纯 JSON（宿主投影单元对状态的硬要求）。 */
export interface EditState {
  /** 当前「有效会话视图」的成员序号，按模型可见顺序。 */
  readonly nodes: readonly Seq[]
  /**
   * 宿主 `turn/start` 事件的 `[序号, 轮次号]` 清单，按序号递增。
   * 用来把「一段日志」换算成「哪几轮对话」；纯 JSON，不让界面自己扫库。
   */
  readonly turnStarts: readonly (readonly [Seq, number])[]
  /** 序号 → 追加出身的真人提问（内容块留作再编辑时保留附件的依据）。 */
  readonly human: Readonly<Record<string, HumanPrompt>>
  /** 消息 id → 序号（界面按 id 定位，日志按序号寻址）。 */
  readonly byMessageId: Readonly<Record<string, Seq>>
  /** 替换版记录序号 → 它当初替换掉的原消息序号（多次编辑时回溯到最初位置）。 */
  readonly copyOf: Readonly<Record<string, Seq>>
  /** 原消息序号 → 最新一次替换版记录的序号。 */
  readonly latestCopy: Readonly<Record<string, Seq>>
  /** 编辑记录，按日志顺序；后发生的覆盖先发生的。 */
  readonly edits: readonly EditRecord[]
  /** 本插件的 `edit-message` 命令里已经开跑、还没落定（没等到 `command/done`）的命令 id。 */
  readonly openCommands: readonly string[]
  /** 编辑**成功**落定的命令 id：界面上那一行点名收起；失败的留行，让用户看见没改成。 */
  readonly commandIds: readonly string[]
  /** 本插件那次唤醒模型的空正文续写消息的消息 id：界面上那一行点名收起。 */
  readonly wakeIds: readonly string[]
  /**
   * 刚写完一次编辑、还在等它自己的续写消息：为 true 时遇到的第一条空正文 retry 才算我们的。
   * 一收到 `turn/end` 就关掉——之后再出现的空正文 retry 是宿主「继续生成」按钮发的，不能认错。
   */
  readonly wakeArmed: boolean
}

/** 一条真人提问在折叠状态里的记载。 */
export interface HumanPrompt {
  readonly id: string
  readonly blocks: readonly BlockLike[]
  /** 事件时间：版本清单里第 1 版（原始正文）也要能显示时间。 */
  readonly time: number
}

/** 一次「替换原消息 + 回退后续」的记载。 */
export interface EditRecord {
  /** 替换版记录自己的序号。 */
  readonly seq: Seq
  /** 被改写的原消息序号（多次编辑会回溯到最初那条）。 */
  readonly replacedSeq: Seq
  /** 被顶掉的全部序号，含头部的原消息。 */
  readonly shadowed: readonly Seq[]
  /** 改后的内容块。 */
  readonly blocks: readonly BlockLike[]
  /** 事件时间。 */
  readonly time: number
}

/**
 * 一条被编辑消息的某一个版本，以及它当初"接管"了对话的哪一段。
 *
 * 两个窗口都是**开区间**（不含两端锚点，锚点就是这一版自己的记录序号）：
 * - `rowFrom` / `rowTo`：这一版存活期间、后续真人提问所在的序号范围。
 *   界面用它决定我们自己拥有的 `user` 行要不要不渲染（空行宿主按无内容处理）。
 * - `turns`：这一版存活期间开过的轮次号，来自宿主官方的 `turn/start` 事件
 *   （`packages/core/session/src/types.ts:309`）。别人家的行插件无权设可见性
 *   （节点的 `visibility` 只有产出它的 definition 能设），只能按宿主行上的
 *   `data-chat-turn` 钩子用样式隐藏，所以在这里把轮次算好交给界面。
 */
export interface MessageVersion {
  /** 这一版自己的记录序号（第 1 版就是原消息的序号）。 */
  readonly seq: Seq
  /** 这一版正文。 */
  readonly blocks: readonly BlockLike[]
  /** 这一版写下或发出的时间。 */
  readonly time: number
  /** 这一版存活期间的提问序号下界（开区间；不含本版的锚点记录）。 */
  readonly rowFrom: Seq
  /** 上界（开区间）。最后一版用 `OPEN_WINDOW` 表示到日志末尾。 */
  readonly rowTo: Seq
  /** 这一版开过的轮次号（升序、互不重叠）。 */
  readonly turns: readonly number[]
}

/** 一条被编辑过的消息在界面上的版本清单。 */
export interface MessageVersions {
  /** 这串版本挂在哪个位置：最初那条真人提问的序号，也就是界面里那一行的 seq。 */
  readonly at: Seq
  /** 按时间顺序，第 1 个是原始正文。 */
  readonly versions: readonly MessageVersion[]
}

/** 最后一版的窗口上界：它的对话一直延续到日志末尾。 */
export const OPEN_WINDOW = Number.MAX_SAFE_INTEGER

/**
 * 本插件登记的人机命令名（不带斜杠）。宿主按这个名字写 `command/run`，
 * 折叠要靠它认出「哪条命令留痕是我们自己产生的」。
 */
export const EDIT_COMMAND_NAME = 'edit-message' as const

/* ------------------------------------------------------------------ *
 * 宿主接缝（本插件用到的那一小块）
 * ------------------------------------------------------------------ */

/** packages/core/session/src/index.ts:778 起 Session 类上插件用到的成员。 */
export interface SessionLike {
  /** 当前有效会话视图；`nodes` 是模型这次能看到的记录序号清单。 */
  readonly surface: {
    readonly nodes: readonly Seq[]
    readonly replaceGeneration: number
  }
  /** 提交一条消息事件，并声明它如何进入有效会话。返回已提交的事件。 */
  append(
    type: 'user/message',
    data: UserMessagePayload,
    opts: { surfaceOp: SurfaceOpLike; sourceEventSeqs?: readonly Seq[] },
  ): { seq: Seq; time: number }
}

/** packages/core/agent/src/runtime-types.ts:245-271 Agent 运行时面上插件用到的成员。 */
export interface AgentLike {
  readonly id: string
  /** 这个 Agent 正在驱动的会话；事件日志是唯一的权威。 */
  readonly session: SessionLike
  /** 排一个普通后续轮并唤醒驱动器。 */
  followup(message: UserMessagePayload): void
  /** 待处理输入清单；有排队消息时不做回退。 */
  readonly inbox: {
    readonly nextTurn: readonly unknown[]
    readonly nextStep: readonly unknown[]
  }
  // 备注：宿主的 Agent 运行时面上还有 status / cancel / whenIdle / ctx 这几个成员
  // （packages/core/agent/src/runtime-types.ts:191-221 对 Agent 的模块增强）。
  // 「删除会话」本来想靠它们把一条活会话送下去，真机量过之后没用上——退场能力不在插件手里，
  // 依据写在 src/session-delete.ts 头注，所以这里不再声明用不到的成员。
}

/** packages/core/agent/src/index.ts:311 `turnBoundaryOf`。 */
export interface AgentsLike {
  turnBoundaryOf(session: SessionLike): { readonly openTurnStartSeq: Seq | null }
}

/** packages/core/session/src/index.ts `SessionStore.flush`——落盘检查点。 */
export interface SessionsLike {
  flush(session: SessionLike): Promise<boolean>
  /**
   * 这条会话在这个进程里还活着吗。`SessionStore.get`（packages/core/session/src/index.ts:1121）；
   * 返回的就是那个 `Session`，插件只按需要读它的 `surface`，别的一律当未知。
   */
  get(id: string): SessionLike | undefined
}

/* --------------------------- 删除会话用到的宿主接缝 --------------------------- */

/**
 * 一条已入库会话的快照，即 `ctx.sessionPersistence.list()` / `stat()` 的返回项。
 * 宿主形状见 packages/session/session-persistence/src/index.ts:51-68（`SessionPersistenceSnapshot`）：
 * `header` 是那份不可变抬头，`location` 是**后端自己算出来的**产物位置（`{ kind, path }`，
 * 同文件 62-67 的注释：它只为诊断与导出存在，读取日志仍要走 handle）。
 * 这里只声明插件用到的字段，且全部写成可选：宿主对未落库的空白会话就不给 `location`
 * （packages/session/session-persistence-jsonl/src/index.ts:640-642 只带 header/revision）。
 */
export interface SessionSnapshotLike {
  readonly header?: {
    readonly id?: string
    readonly cwd?: string
    /** `'subagent'` 是子智能体会话，`'side'` 是旁路对话；缺席就是普通会话。 */
    readonly origin?: string
    /** 直接派生来源；普通分叉不带这个字段（packages/core/session/src/types.ts:109-127）。 */
    readonly parentSession?: string
  }
  readonly location?: {
    readonly kind?: string
    readonly path?: string
  }
}

/**
 * 会话存储（`ctx.sessionPersistence`，插件 API 目录 `sessionPersistence` 一节）。
 * 抽象基类只有 create / open / flush / stat / list 五个动词
 * （packages/session/session-persistence/src/index.ts:160-236）——**没有删除**，
 * 这正是本插件必须自己动盘的原因，见 src/session-delete.ts 头注。
 */
export interface SessionPersistenceLike {
  list(): Promise<readonly SessionSnapshotLike[]>
  stat(id: string): Promise<SessionSnapshotLike | undefined>
}

/**
 * 一个工作目录实体（`ctx.workspaceRegistry.list()` 的元素）。
 * 宿主形状见 packages/workspace/workspace/src/types.ts:88-158：`sessionIds` 是这份账本的
 * 有序成员清单，`detachSession` 是公开的摘除动词（同文件 142-150：幂等、明确「不碰会话自己的日志」）。
 */
export interface WorkspaceLike {
  readonly id: string
  readonly sessionIds: readonly string[]
  detachSession(sessionId: string): Promise<void>
}

/**
 * 工作目录登记处（`ctx.workspaceRegistry`）。只用到三个动词：`list` 取实体、
 * `unarchiveSession` / `unpinSession` 把归档集与置顶集里的残留清掉
 * （两者都在「不在集合里就直接兑现、不写盘」，packages/workspace/workspace/src/index.ts:419-441）。
 */
export interface WorkspaceRegistryLike {
  list(): readonly WorkspaceLike[]
  unarchiveSession(sessionId: string): Promise<void>
  unpinSession(sessionId: string): Promise<void>
}

/**
 * 删除会话这件事的所有可能拒绝码。界面按这个码查自己的字典（`deleteReason.<code>`），
 * 所以同一次拒绝在不同语言的 DSH 里会说不同语言的话；`message` 只是技术细节，
 * 字典没有这一项时才兜底显示。逐条产生位置见 src/session-delete.ts。
 */
export type DeleteCode =
  // 请求自己的守卫。
  | 'body-invalid'
  | 'session-id-invalid'
  | 'cross-origin'
  | 'forbidden'
  // 认会话与算路径。
  | 'store-unavailable'
  | 'list-failed'
  | 'unknown-session'
  | 'subagent-session'
  | 'location-unknown'
  | 'backend-unsupported'
  | 'location-shape'
  // 停不下活、删不动盘、插件自己出意外。
  | 'stop-failed'
  | 'busy'
  | 'remove-failed'
  | 'internal-failed'

/** 删除会话时真正落到盘上的两个动作；离线测试替身就在这里插进来。 */
export interface DeleteFsLike {
  /** 递归删一个目录；不存在不算错（宿主也是这么用 `force: true` 的）。 */
  removeDir(path: string): Promise<void>
  /** 只问两件事：是不是符号链接、是不是目录。lstat 才看得出符号链接，stat 会把目标跟过去。 */
  inspect(path: string): Promise<{ symbolic: boolean; directory: boolean } | undefined>
}

/** 删除引擎的依赖：宿主能力一律先在 src/index.ts 里包成窄函数再交进来，本模块不碰 ctx。 */
export interface DeleteEngineDeps {
  /** `ctx.sessionPersistence`；缺席（没装存储的装配）就报 `store-unavailable`。 */
  persistence: SessionPersistenceLike | undefined
  /** `ctx.workspaceRegistry`；缺席就只删产物、不动账本，并在 `warnings` 里点名。 */
  registry: WorkspaceRegistryLike | undefined
  /** 会话还活着吗（`ctx.sessions.get`）。 */
  live(id: string): boolean
  /** 这条会话此刻有没有一个还没收口的轮（`ctx.agents.turnBoundaryOf`）。 */
  openTurn(id: string): boolean
  /** 有没有别家在跑活（`ctx.waterfall('workspace/session-activity', …)`）。 */
  activity(id: string): Promise<readonly string[]>
  /** 请宿主停掉这条会话的活（`ctx.parallel('workspace/session-stop', …)`）。 */
  stop(id: string): Promise<void>
  /**
   * 让一条**活着**的会话退场；返回它是否真的不再活着。
   * 宿主没有把这一步交成公开动词（依据写在 src/session-delete.ts 头注），所以实现里借的是
   * 存储条目上那个 `detach()` 能力 —— 用户已明确授权借用这一处，且只在"要删的会话还活着"时才借。
   * 退不成就整单拒（`session-live`），绝不留下"产物没了但列表里还有这一行"的半态。
   */
  retire?(id: string): Promise<boolean>
  /** 盘上动作。 */
  fs: DeleteFsLike
  /** 等一小会儿（宿主取消是异步落地的，立刻复查会把每次删除都判成"还在跑"）。 */
  wait(ms: number): Promise<void>
}

/** 删除这件事的可能结果。`code` 是给界面字典查句子的键，`message` 只是技术细节。 */
export interface DeleteOutcome {
  readonly ok: boolean
  readonly code?: string
  readonly message?: string
  /** 已经删掉的会话 id，**先删的排在前面**（子智能体先走，根最后）。 */
  readonly deleted?: readonly string[]
  /** 其中属于子智能体的那几个。 */
  readonly subagents?: readonly string[]
  /** 真的从盘上拿走几个目录。 */
  readonly removedDirs?: number
  /** 靠上面那个 `retire` 才退场的几条：宿主没有公开动词，这份账要点名记着（不冒充公开能力）。 */
  readonly retired?: readonly string[]
  /** 退不成就整单拒时点出来的那几条（此刻一个文件都还没碰）。 */
  readonly liveOn?: readonly string[]
  /** 产物已经删掉、但收尾没做成的小事（账本、归档/置顶集）。 */
  readonly warnings?: readonly string[]
}

/** 删除路由的依赖：一条把活儿全包起来的函数，路由本身只管守门与回话。 */
export interface DeleteRouteDeps {
  /** @param sessionId - 请求点名的那条会话；目录与路径都由宿主半区自己算。 */
  remove(sessionId: string): Promise<DeleteOutcome>
}

/**
 * 一条已入库**文件**的引用。字段与宿主的 `FileAttachmentRef` 一致
 * （插件 API 目录 api-catalog.ts:8209：`{ attachmentId, name, bytes }`）。
 * 读取时三项都要照原样给回去：存储会校验摘要、字节数，并要求名字就是当初那份叶子名
 * （packages/attachment/attachment-local/src/file-store.ts:60-66、142-183）。
 */
export interface FileRefLike {
  readonly attachmentId: string
  readonly name: string
  readonly bytes: number
}

/** 附件读取路由的查询解析结果：成了就是那份引用，没成给出可直接回给调用方的原因。 */
export type ParsedFileRef = { readonly ok: true; readonly ref: FileRefLike } | { readonly ok: false; readonly reason: string }

/**
 * 附件存储的读取面（只用一个成员）。插件 API 目录 `attachments` 一节
 * api-catalog.ts:505-509：`readFileStream(ref, signal?): AsyncIterable<Uint8Array>`，
 * 有界分块产出并在读取中校验摘要与字节数；本地实现在
 * packages/attachment/attachment-local/src/index.ts:265。
 */
export interface AttachmentsLike {
  readFileStream(ref: FileRefLike, signal?: AbortSignal): AsyncIterable<Uint8Array>
}

/** 附件读取路由的依赖：宿主 `ctx.attachments` 里我们真正用到的那点能力。 */
export interface AttachmentRouteDeps {
  readonly attachments: AttachmentsLike
}

/** 浏览器 HTTP 请求在插件处理器里用到的成员（Node `IncomingMessage` 的一小块）。 */
export interface HttpRequestLike {
  readonly method?: string
  readonly url?: string
  /** 小写键名，Node 的口径；删会话这条路由要用 `origin` / `host` 挡跨站。 */
  readonly headers?: Record<string, string | string[] | undefined>
}

/** 浏览器 HTTP 响应在插件处理器里用到的成员（Node `ServerResponse` 的一小块）。 */
export interface HttpResponseLike {
  statusCode: number
  readonly headersSent?: boolean
  setHeader(name: string, value: string | number | readonly string[]): void
  write(chunk: Uint8Array | string): unknown
  end(chunk?: Uint8Array | string): void
  destroy?(): void
}

/**
 * 发起这条请求的连接身份。宿主 `PeerScope` 的完整形状见 api-catalog.ts:9917
 * （`{ id, ctx, principal, signal, interactions, dispose() }`）；这里只声明用到的两项。
 */
export interface PeerScopeLike {
  readonly principal?: { readonly kind?: unknown }
  readonly signal?: AbortSignal
}

/**
 * 一条命名路由。同上 `WebRoute`（api-catalog.ts:12817-12821）：`kind` 只有
 * `'exact' | 'prefix'` 两种，`auth` 这里只用到 `'required'`（由 webServer 先完成鉴权再把
 * `peer` 交给处理器）。官方自注册路由的例子见 packages/host/open-in-app/src/index.ts:170-224。
 */
export interface WebRouteLike {
  readonly kind: 'exact' | 'prefix'
  readonly path: string
  readonly auth?: 'required'
  readonly handler: (req: HttpRequestLike, res: HttpResponseLike, peer?: PeerScopeLike) => void | Promise<void>
}

/** 浏览器 HTTP 载体（只用一个成员）。插件 API 目录 `webServer` 一节 api-catalog.ts:5611。 */
export interface WebServerLike {
  register(route: WebRouteLike): () => void
}

  /** 人机命令的落定结果。packages/interaction/commands：`CommandResult`。 */
export type CommandResult =
  | { readonly kind: 'success'; readonly text?: string; readonly sourceEventSeq?: Seq }
  | { readonly kind: 'error'; readonly text: string }

/**
 * 命令处理器拿到的调用信息。同上 `CommandInvocation`（index.ts:50-58）。
 * `attachments` 是宿主**已经落成 durable 块**的图片/文件：只有定义声明了
 * `input.attachments: true`，宿主才收附件，否则整次提交直接 settle 成错误
 * （packages/interaction/commands/src/index.ts:389-421）。
 */
export interface CommandInvocation {
  readonly agent: AgentLike
  readonly rawInput: string
  /** 随这条命令一起提交的附件块（图片 / 文件），按提交顺序。 */
  readonly attachments: readonly BlockLike[]
  readonly signal: AbortSignal
}

/**
 * 命令定义。同上 `CommandDefinition`（index.ts:61-78），只用得到的字段；
 * `input` 的形状是宿主的 `CommandInputDescriptor`
 * （packages/interaction/commands/src/types.ts:20：`{ hint; attachments? }`）。
 */
export interface CommandDefinition {
  readonly name: string
  readonly description: string
  readonly input?: { readonly hint: string; readonly attachments?: boolean }
  readonly recordInput?: boolean
  readonly handler: (invocation: CommandInvocation) => CommandResult | Promise<CommandResult>
}

/** packages/interaction/commands/src/index.ts `commands` 服务。 */
export interface CommandsLike {
  register(definition: CommandDefinition): () => void
}

/** packages/session/session-projection/src/index.ts:51 `ProjectionHandle`（用到的成员）。 */
export interface ProjectionHandleLike<State> {
  stateOf(session: SessionLike): State
  dispose(): Promise<void>
}

/** 投影定义在插件里的形状。同上 :83 `ProjectionDefinition`（宿主用 zod 校验状态与下发值）。 */
export interface ProjectionDefinitionLike<State, View> {
  readonly key: string
  readonly stateVersion: number
  readonly stateSchema: { parse(value: unknown): State }
  /** 宿主带上会话抬头与继承前缀长度调用；本单元与两者无关，所以实现里不收参数。 */
  readonly init: (header: unknown, inheritedEventCount: number) => State
  readonly apply: (state: State, event: EventLike) => State
  readonly wire: {
    readonly viewSchema: { parse(value: unknown): View }
    readonly view: (state: State) => View
    /** 这条投影是否随会话摘要下发；与 `SessionProjectionSummaryExcluded` 标记成对声明。 */
    readonly summary?: boolean
  }
}

/** packages/session/session-projection/src/index.ts `sessionProjections` 服务（用到的成员）。 */
export interface SessionProjectionsLike {
  register<State, View>(definition: ProjectionDefinitionLike<State, View>): Promise<ProjectionHandleLike<State>>
}

/**
 * 插件 `apply` 拿到的上下文：只声明本插件用到的宿主服务接缝。
 * 服务键与 `inject` 一一对应，缺一项 cordis 会在装配期直接抛错，不会静默降级。
 */
export interface PluginContext {
  readonly sessionProjections: SessionProjectionsLike
  readonly commands: CommandsLike
  readonly agents: AgentsLike
  readonly sessions: SessionsLike
  /** 附件存储：只用 `readFileStream` 把已入库的文件字节流回浏览器（见 `attachment-route.ts`）。 */
  readonly attachments: AttachmentsLike
  /** 浏览器 HTTP 载体：只用 `register` 登记那条只读的附件读取路由。 */
  readonly webServer: WebServerLike
  /**
   * 按服务键取宿主能力。**可选依赖就这么读**：`workspaceRegistry` / `sessionPersistence`
   * 不进 `inject`，否则没装这两样的装配会连编辑功能一起不激活
   * （宿主自己也这么用，packages/client/ui-workspace/src/client/index.ts:287
   * `ctx.get('productAnalytics')?.track(...)`）。
   */
  get(key: string): unknown
  /** 发一条声明过的并行事件（`workspace/session-stop`）。 */
  parallel(name: string, payload: unknown): Promise<unknown>
  /** 问一条声明过的瀑布事件（`workspace/session-activity`）。 */
  waterfall<T>(name: string, payload: unknown, initial: () => T | Promise<T>): Promise<T>
  /** cordis 的副作用登记：卸载时按登记顺序回收。 */
  effect(fn: () => void | (() => void), label?: string): void
}

/** 编辑命令的入参 JSON。 */
export interface EditInput {
  /** 要编辑的消息 id（界面从消息行拿到）。 */
  readonly messageId?: string
  /** 可选：直接按记录序号定位。 */
  readonly seq?: Seq
  /** 改后的正文。 */
  readonly text: string
  /**
   * 可选：这次编辑要**保留**哪些原消息自带的附件（按 `attachmentId` 点名）。
   *
   * 缺省就是"原附件一律保留"（本插件一直的口径）。给了清单就只留清单里那些，
   * 而且**顺序仍按原消息里的顺序**，清单里多出来的、原消息没有的 id 直接忽略。
   * 界面（发送框上方那条联动清单）用它表达"这次不带这张图"；
   * 在 DSH 发送框里新加的附件不走这个字段，仍由宿主的提交附件通道交进来。
   */
  readonly keepAttachments?: readonly string[]
}
