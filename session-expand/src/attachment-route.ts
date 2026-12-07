/**
 * session-expand（会话增强）— 「已经入库的文件」交回浏览器的那条只读路由（宿主半区）。
 *
 * 为什么要有它：DSH 发送框的附件栏只认浏览器里的 `File` 对象——用户点 + 选文件时走
 * 宿主的隐藏入口（`packages/client/ui-conversation/src/client/skeleton/InputBar.tsx:525-533`），
 * 再经 `addFiles` → `createDrafts` 长出宿主自己的卡片。图片有公开的取字节接口
 * （客户端 `ISession.readAttachment`，参数类型写死只收 `ImageAttachmentRef`，
 * 见 packages/api/session-controller/src/client/contract/session.ts:104-111），
 * **已入库的文件没有**：`ctx.fileUploads` 只有上传方向的动词
 * （upload / uploadStream / uploadImageStream / resolve / bindPrompt / retirePrompt，
 * 见插件 API 目录 `fileUploads` 一节），宿主也没有附件的 GET 路由。
 * 于是本插件登记一条只读 GET 路由，用公开的 `ctx.attachments.readFileStream` 把字节流回去——
 * 这个方法会在读取中校验摘要与记录的字节数，对不上就让消费方失败
 * （packages/attachment/attachment-local/src/file-store.ts:142-183），所以伪造的引用读不出内容。
 *
 * 权限口径照宿主自己：路由声明 `auth: 'required'` 由 webServer 先完成鉴权，处理器再要求这条
 * 连接是本人（`peer.principal.kind === 'owner'`）——与官方 `open-in-app` 自注册路由的写法一致
 * （packages/host/open-in-app/src/index.ts:170-224）。附件 id 本身就是内容摘要，
 * 知道它才点得到名；宿主自己读图片时也不查会话历史
 * （packages/api/session-controller/src/commands.ts:446-464 的注释明确写着「Session existence
 * is not checked」）。LiveShare 的观看者页面只转发白名单路由
 * （packages/experimental/liveshare-protocol/src/viewer-carrier.ts:136），因此那边取不到字节，
 * 界面会退化成「这件搬不进发送框、这次编辑仍按原样带上它」，不会丢附件。
 *
 * 流量口径：存储按有界分块产出，这里按块写出、不整份攒内存。本路由不做背压等待——
 * 一次读的是本人会话里的用户附件（发送框自己接的也是同一个量级的文件），够用且简单。
 *
 * @module @jie2gg/dsh-plugin-session-expand/attachment-route
 */

import type {
  AttachmentRouteDeps,
  FileRefLike,
  HttpRequestLike,
  HttpResponseLike,
  ParsedFileRef,
  PeerScopeLike,
} from './types.ts'

/**
 * 路由路径。登记的是宿主 HTTP 载体上的绝对路径；浏览器那一侧用**文档相对**写法取它
 * （`session-expand/attachment?...`，不带前导斜杠），跟官方 `open-in-app` 客户端取宿主
 * 路由是同一个写法（`OPEN_IN_APP_APPS_ROUTE` 由 `path.slice(1)` 得来，
 * packages/host/open-in-app/src/shared.ts:11-23）——这样页面挂在子路径下时也照样接得上。
 */
export const ATTACHMENT_ROUTE_PATH = '/session-expand/attachment'

/** 文件附件 id 的真实形状：`sha256:<64 位十六进制>`（attachment-local/src/file-store.ts:16）。 */
const FILE_ID_PATTERN = /^sha256:[0-9a-f]{64}$/u

/** 展示名最长 255 个字符，再留点余量（宿主清洗名字时就是截到 255：file-store.ts:56）。 */
const MAX_NAME_LENGTH = 300

/** 名字必须是单段叶子名：带斜杠就不是宿主的 `fileLeafName` 产物了（file-store.ts:60-66 会判无效）。 */
const NAME_SEPARATOR = /[/\\]/u

/** 一次请求的查询串上限：超了只是把 URL 拉得没边，直接按无效处理。 */
const MAX_QUERY_LENGTH = 4096

/** 文件名里不许出现控制字符（含 NUL 与 DEL）：宿主的叶子名清洗也不会留下它们。 */
function hasControlChar(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0
    if (code < 32 || code === 127) return true
  }
  return false
}

/** 一条查询串逐项校验；任何一项不合规就给出可判读的原因（原因会直接回给调用方）。 */
function parseFileRef(params: URLSearchParams): ParsedFileRef {
  const id = params.get('id') ?? ''
  const name = params.get('name') ?? ''
  const rawBytes = params.get('bytes') ?? ''
  if (id === '' || name === '' || rawBytes === '') {
    return { ok: false, reason: '查询参数需要 id、name、bytes 三项' }
  }
  if (!FILE_ID_PATTERN.test(id)) {
    return { ok: false, reason: '"id" 不是 sha256:<64 位十六进制> 形态的附件 id' }
  }
  if (
    name.length > MAX_NAME_LENGTH
    || name === '.'
    || name === '..'
    || NAME_SEPARATOR.test(name)
    || hasControlChar(name)
  ) {
    return { ok: false, reason: '"name" 需要是一个干净的单段文件名' }
  }
  const bytes = Number(rawBytes)
  if (!Number.isSafeInteger(bytes) || bytes < 0) {
    return { ok: false, reason: '"bytes" 需要是不超过安全整数范围的字节数' }
  }
  const ref: FileRefLike = { attachmentId: id, name, bytes }
  return { ok: true, ref }
}

/** Node 给服务端请求一定会带上 `url`；结构类型里可能是 undefined，这里就地兜住。 */
function requestParams(value: string | undefined): URLSearchParams | undefined {
  try {
    const raw = String(value ?? '')
    if (raw.length > MAX_QUERY_LENGTH) return undefined
    return new URL(raw, 'http://localhost').searchParams
  } catch {
    return undefined
  }
}

/** 一段 JSON 响应。状态码与体都自己写，不依赖宿主的内部助手。 */
function sendJson(res: HttpResponseLike, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

/** 方法不对：照宿主的做法带上 `Allow`。 */
function sendMethodNotAllowed(res: HttpResponseLike, allow: string): void {
  res.statusCode = 405
  res.setHeader('allow', allow)
  res.end()
}

/**
 * 造这条路由的处理器。
 * @param deps - 用到的宿主能力：附件存储的读取面（`ctx.attachments`）。
 * @returns 交给 `ctx.webServer.register` 的 handler。
 */
export function attachmentHandler(
  deps: AttachmentRouteDeps,
): (req: HttpRequestLike, res: HttpResponseLike, peer?: PeerScopeLike) => Promise<void> {
  return async (req, res, peer) => {
    if (req.method !== 'GET') {
      sendMethodNotAllowed(res, 'GET')
      return
    }
    // 本人限定：别人的连接（含 LiveShare 观看者、别的客户端）走不到这条路由。
    if (peer?.principal?.kind !== 'owner') {
      sendJson(res, 403, { code: 'forbidden', message: '只有本人能通过这条路由读附件字节' })
      return
    }
    const params = requestParams(req.url)
    const parsed: ParsedFileRef = params === undefined
      ? { ok: false, reason: '查询串太长或读不出来' }
      : parseFileRef(params)
    if (!parsed.ok) {
      sendJson(res, 400, { code: 'attachment-query-invalid', message: parsed.reason })
      return
    }
    const iterator = deps.attachments.readFileStream(parsed.ref, peer.signal)[Symbol.asyncIterator]()
    try {
      // 先取到第一块再落响应头：读不出来的引用这时还来得及改口成状态码，
      // 已经开流之后再失败就只能把这条响应断掉。
      const first = await iterator.next()
      res.statusCode = 200
      res.setHeader('content-type', 'application/octet-stream')
      res.setHeader('content-length', String(parsed.ref.bytes))
      // 内容寻址、写入后不可变（同名同字节就是同一个对象），可以放心让浏览器长期缓存。
      res.setHeader('cache-control', 'private, max-age=31536000, immutable')
      if (first.done === true) {
        res.end()
        return
      }
      res.write(first.value)
      let next = await iterator.next()
      while (next.done !== true) {
        res.write(next.value)
        next = await iterator.next()
      }
      res.end()
    } catch (error: unknown) {
      // 客户端已经断开或浏览器取消了读取：没什么可回的状态码，收掉这条响应就行。
      if (peer.signal?.aborted === true || res.headersSent === true) {
        res.destroy?.()
        return
      }
      const message = error instanceof Error ? error.message : String(error)
      sendJson(res, 500, { code: 'attachment_read_failed', message: message.slice(0, 200) })
    }
  }
}
