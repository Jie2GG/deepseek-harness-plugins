/**
 * 编辑这条写路由：浏览器把「改哪条、改成什么、这次带哪些新附件」送进来，服务端照 `src/edit.ts` 的口径改日志。
 *
 * ## 为什么它不再是宿主目录里的一条命令
 *
 * 原来它是 `ctx.commands.register({name:'edit-message'})`。宿主 `/` 菜单对**第三方目录行**只画两样东西：
 * `name` 当标题、服务端存好的那句 `description` 当说明（packages/client/ui-commands/src/client/presentation.ts:56-64
 * 与 README.md:42：图标与本地化标题是 6 个一方 `definitionId` 或客户端贡献的专属画法）。
 * 要「菜单里只有一行，且与压缩、模型那些长得一样」，那一行就只能由浏览器出（`src/client.ts` 里的 `commandUi` 贡献）；
 * 而**贡献不许与目录行同名** —— 同名是在生成候选项时抛错，整个 `/` 菜单都开不出来
 * （packages/client/ui-commands/src/client/service.ts:238-248）。于是目录里不能再留这条编辑命令。
 *
 * ## 换通道不改语义
 *
 * 编辑的权威记录一直是那条 `user/message` 替换事件（`surfaceOp:'replace'` + `sourceEventSeqs`，
 * 见 src/edit.ts:290-298），版本链、载入上一版、撤销锚点全折自它（src/state.ts:318-355）——
 * 命令记录从来不是语义地基。少掉的是宿主为每条命令都写的那对 `command/run`/`command/done` 留痕
 * （packages/interaction/commands/src/index.ts:360-431 没有「别记这条命令」的开关）：
 * 那一行本来就被本插件点名收起（src/state.ts:296-311 的 `quiet.commandIds`），现在它根本不产生；
 * **编辑没改成时说明改在发送框上当场说**（claim 的 `submit` 回 `{kind:'error'}`，
 * 宿主留着草稿与附件：packages/client/ui-conversation/src/client/input/facade.ts:928-940），日志里不再留失败行。
 *
 * 也正因为回话的人只有插件界面，服务端这里**只回码、不回文案**：语言在浏览器半区
 * （packages/client/locale/src/client/index.ts），宿主半区读不到当前界面语言，
 * 那句中英并列的兜底写法（原 `REFUSAL_COPY`）就此退役。
 *
 * 本模块不碰宿主 ctx：守门、解析、形状校验都在这里，真正的落盘与附件入库由 `deps` 交进来，可离线测。
 *
 * @module @jie2gg/dsh-plugin-session-expand/edit-route
 */

import type { EditInput, HttpRequestLike, HttpResponseLike, PeerScopeLike, Seq } from './types.ts'
import { parseRequest } from './edit.ts'
import type { EditRefusalCode } from './edit.ts'
import { readBody, sameOrigin, sendJson } from './route-http.ts'

/**
 * 路由路径。登记在宿主 HTTP 载体上的绝对路径；浏览器那一侧仍用**文档相对**写法取它
 * （`session-expand/edit`，不带前导斜杠），与 src/attachment-route.ts、src/session-delete.ts 同一个理由。
 */
export const EDIT_ROUTE_PATH = '/session-expand/edit'

/** 会话 id 的形状与上限同 src/session-delete.ts:65（宿主给的是 `session-<uuid>`，实测 70 条全是这个形状）。 */
const MAX_SESSION_ID_LENGTH = 200

/**
 * 整条请求体的字符上限：编辑正文之外还要带**图片的 base64**（发送框里新加的图片到这条路由为止都是内联字节，
 * 见 packages/client/ui-conversation/src/client/contract/input.ts:19-26）。32M 字符是个防乱发的粗闸，
 * 真正的图片与消息体量由入库那一步判（packages/attachment/attachment/src/admission.ts:39-47 的
 * 「count and aggregate-byte limits, media-type and per-image validation」）—— 别把这里做成比宿主更严的一环。
 */
const MAX_BODY_LENGTH = 32 * 1024 * 1024

/** 一次编辑最多带几件新附件：超了当场拒，不等入库那一轮。 */
const MAX_ATTACHMENTS = 16

/** 一张图片的 base64 上限（约 6.7MB 编码后 ≈ 宿主每张图片 5MiB 的上限，同一量级）。 */
const MAX_IMAGE_DATA_LENGTH = 9_000_000

/**
 * 宿主肯收的图片类型。那份联合类型没发到 npm 上（contract/input.ts:22 只给了宿主自己用），
 * 这里照同一口径实现一份做形状校验，判不过就拒 —— 与本仓库对"宿主没导出的规则"的一贯做法一致
 * （见 src/client.ts 里对 @ 引用语法值的处理）。
 */
const IMAGE_MEDIA_TYPES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

/**
 * 路由层的拒绝码：编辑自己的十个码原样透传（界面上按当前语言换成那一句），
 * 外加五个只有这条路由才有的情形。都用蛇形拼写，与 `EditRefusalCode` 排成一张表；
 * src/session-delete.ts 那套是 kebab-case，它有真机判据钉着，不改。
 */
export type EditRouteCode =
  | EditRefusalCode
  | 'forbidden'
  | 'body_invalid'
  | 'attachment_invalid'
  | 'session_gone'
  | 'internal_failed'

/** 这条路由能回的全部码；离线判据拿它核对浏览器字典有没有配齐。 */
export const EDIT_ROUTE_CODES: readonly EditRouteCode[] = [
  'invalid_json', 'missing_text', 'empty_text', 'busy', 'queued', 'not_found', 'rolled_back',
  'not_editable', 'empty_surface', 'invalid_keep',
  'forbidden', 'body_invalid', 'attachment_invalid', 'session_gone', 'internal_failed',
]

/**
 * 请求里的一件新附件，就是宿主发送框交给认领方的那份线格式（contract/input.ts:19-26）：
 * 图片是内联 base64，文件是**上传凭据** —— 字节早已躺在内容-addressed 的库里，服务端按凭据取回引用。
 */
export type WireAttachment =
  | { readonly type: 'image'; readonly mediaType: string; readonly data: string; readonly name?: string }
  | { readonly type: 'file'; readonly receiptId: string }

/** 成功的回执：三个序号都是日志里的事实，界面不靠措辞。 */
export interface EditRouteSuccess {
  readonly ok: true
  /** 替换版那条记录的序号。 */
  readonly seq: Seq
  /** 被改写掉的原消息序号。 */
  readonly replacedSeq: Seq
  /** 因这次编辑退出有效会话的条数。 */
  readonly rolledBack: number
}

/** 这条路由的回执。 */
export type EditRouteResponse = EditRouteSuccess | { readonly ok: false; readonly code: EditRouteCode }

/** 交给 `deps.apply` 的活儿：跑一次编辑，回执照 `EditRouteResponse`。 */
export type ApplyEdit = (
  sessionId: string,
  request: EditInput,
  attachments: readonly WireAttachment[],
) => Promise<EditRouteResponse>

/** 这条路由的依赖：全由 src/index.ts 从宿主接缝里包好送进来。 */
export interface EditRouteDeps {
  /** 这条会话在当前进程里活着吗（不在就别解析正文，直接回 `session_gone`）。 */
  live(sessionId: string): boolean
  /** 跑一次编辑：定位、落账、唤醒都在实现那头，本模块不知道宿主。 */
  apply: ApplyEdit
  /** 意外只进日志：界面上照样有一句说明，别让它变成浏览器控制台的 error。 */
  warn(message: string): void
}

/** 解析加校验的结果：要么三样齐备，要么一条码。 */
export type ParsedEditRequest =
  | { readonly ok: true; readonly sessionId: string; readonly request: EditInput; readonly attachments: readonly WireAttachment[] }
  | { readonly ok: false; readonly code: EditRouteCode }

/** 一件新附件的形状是不是宿主那份。 */
function isWireAttachment(value: unknown): value is WireAttachment {
  if (typeof value !== 'object' || value === null) return false
  const item = value as { type?: unknown; mediaType?: unknown; data?: unknown; name?: unknown; receiptId?: unknown }
  if (item.type === 'file') {
    return typeof item.receiptId === 'string' && item.receiptId.length > 0 && item.receiptId.length <= MAX_SESSION_ID_LENGTH
  }
  if (item.type !== 'image') return false
  if (typeof item.mediaType !== 'string' || !IMAGE_MEDIA_TYPES.has(item.mediaType)) return false
  if (typeof item.data !== 'string' || item.data.length === 0 || item.data.length > MAX_IMAGE_DATA_LENGTH) return false
  return item.name === undefined || (typeof item.name === 'string' && item.name.length <= 512)
}

/**
 * 把请求体解析成一次可执行的编辑。
 *
 * `args` 是**一整段 JSON 文本**，就是从前送进命令行的那一段（`{"seq":12,"text":"…","keepAttachments":[…]}`）。
 * 这么设计不是偷懒：定位与正文的解析口径、以及十个拒绝码，都由 `parseRequest` 一处说了算，
 * 手敲那条路（认领 token）与这条路不会走岔。
 */
export function parseEditRequest(body: string): ParsedEditRequest {
  if (body.length === 0 || body.length > MAX_BODY_LENGTH) return { ok: false, code: 'body_invalid' }
  let envelope: unknown
  try {
    envelope = JSON.parse(body)
  } catch {
    return { ok: false, code: 'body_invalid' }
  }
  if (typeof envelope !== 'object' || envelope === null) return { ok: false, code: 'body_invalid' }
  const input = envelope as { sessionId?: unknown; args?: unknown; attachments?: unknown }
  if (typeof input.sessionId !== 'string' || input.sessionId.length === 0 || input.sessionId.length > MAX_SESSION_ID_LENGTH) {
    return { ok: false, code: 'body_invalid' }
  }
  if (typeof input.args !== 'string') return { ok: false, code: 'body_invalid' }
  const request = parseRequest(input.args)
  if ('code' in request) return { ok: false, code: request.code }
  if (input.attachments === undefined) {
    return { ok: true, sessionId: input.sessionId, request, attachments: [] }
  }
  if (!Array.isArray(input.attachments) || input.attachments.length > MAX_ATTACHMENTS
    || !input.attachments.every(isWireAttachment)) {
    return { ok: false, code: 'attachment_invalid' }
  }
  return { ok: true, sessionId: input.sessionId, request, attachments: input.attachments as readonly WireAttachment[] }
}

/**
 * 造这条路由的处理器。守门与 src/session-delete.ts:548-590 同一条梯子：
 * 先验方法、再验来路（跨源的页面没资格改我们的会话）、再验身份（别人包括 LiveShare 观看者都不行），
 * 然后才读 body。**先验来路再验身份**的理由同那条路由：那种情况是"这不是你的页面发的"，不是"你不是本人"。
 *
 * @param deps - 把宿主全包起来的 `live` 与 `apply`；本模块不碰 ctx。
 * @returns 交给 `ctx.webServer.register` 的 handler。
 */
export function editHandler(deps: EditRouteDeps): (
  req: HttpRequestLike, res: HttpResponseLike, peer?: PeerScopeLike,
) => Promise<void> {
  return async (req, res, peer) => {
    if (req.method !== 'POST') {
      res.statusCode = 405
      res.setHeader('allow', 'POST')
      res.end()
      return
    }
    if (!sameOrigin(req)) {
      // 界面上两种都是一句"这条请求我们不接"，所以码不分开；分开只写进日志，便于排障。
      deps.warn('rejected: cross-origin')
      sendJson(res, 403, { ok: false, code: 'forbidden' })
      return
    }
    if (peer?.principal?.kind !== 'owner') {
      deps.warn('rejected: not the owner connection')
      sendJson(res, 403, { ok: false, code: 'forbidden' })
      return
    }
    let body: string
    try {
      body = await readBody(req, MAX_BODY_LENGTH)
    } catch (error: unknown) {
      sendJson(res, 400, { ok: false, code: 'body_invalid' })
      deps.warn(error instanceof Error ? error.message : String(error))
      return
    }
    const parsed = parseEditRequest(body)
    if (!parsed.ok) {
      // 400 还是 200：形状不对是调用方写错了（400）；编辑本身不答应是会话状态问题（200 + 码）。
      const status = parsed.code === 'body_invalid' || parsed.code === 'attachment_invalid' ? 400 : 200
      // 界面上只有一句按码翻出来的话，为什么被拒的细节留在日志里。
      deps.warn(`rejected: ${parsed.code}`)
      sendJson(res, status, { ok: false, code: parsed.code })
      return
    }
    if (!deps.live(parsed.sessionId)) {
      sendJson(res, 200, { ok: false, code: 'session_gone' })
      return
    }
    try {
      sendJson(res, 200, await deps.apply(parsed.sessionId, parsed.request, parsed.attachments))
    } catch (error: unknown) {
      // 走到这里说明插件自己出了意外；回 200 + 码，界面上那句提示照常显示。
      sendJson(res, 200, { ok: false, code: 'internal_failed' })
      deps.warn(error instanceof Error ? error.message : String(error))
    }
  }
}
