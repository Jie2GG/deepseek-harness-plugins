/**
 * 两条写路由共用的 HTTP 外壳。
 *
 * 为什么单独一份：`src/session-delete.ts`（删会话）与 `src/edit-route.ts`（改提问）是**同一种形状**的
 * POST —— 只接 POST、来路同源、身份本人、有界请求体、JSON 进出；差别只在拿到 body 之后干什么。
 * 守门这件事一旦有两份实现，就容易一处收紧、另一处忘了跟，所以外壳集中在这里。
 *
 * 本模块不碰宿主 ctx，也不认得"会话"与"编辑"：它只管 HTTP 这一段。
 *
 * @module @jie2gg/dsh-plugin-session-expand/route-http
 */

import type { HttpRequestLike, HttpResponseLike } from './types.ts'

/** 请求头里的单个值；Node 会给数组，这里只认单个。 */
export function headerValue(req: HttpRequestLike, name: string): string {
  const raw = req.headers?.[name]
  return typeof raw === 'string' ? raw : ''
}

/**
 * 同源判定。这两条路由都会改数据，所以别的站点的页面没资格发这个 POST。
 * 同源 `fetch` 在某些请求上不带 `Origin`，缺席就当同源放过（与参考实现同一口径）；
 * `Origin: null` 是沙箱 iframe / 跨源重定向的写法，一并拒绝得干脆些：只允许缺席。
 */
export function sameOrigin(req: HttpRequestLike): boolean {
  const origin = headerValue(req, 'origin')
  if (origin === '') return true
  const host = headerValue(req, 'host')
  if (host === '') return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

/** 一段 JSON 响应；与 src/attachment-route.ts 同一个写法，不依赖宿主的内部助手。 */
export function sendJson(res: HttpResponseLike, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

/**
 * 把请求体收成文本；超过 `maxChars` 个字符直接抛，由调用方回 400。
 * @param req - 宿主交进来的可读请求。
 * @param maxChars - 这条路由肯收多大（删会话几 KB 够了；改提问要带图片的 base64，得上 MB 级）。
 */
export async function readBody(req: HttpRequestLike, maxChars: number): Promise<string> {
  const chunks: string[] = []
  let size = 0
  for await (const piece of req as unknown as AsyncIterable<Uint8Array | string>) {
    const text = typeof piece === 'string' ? piece : Buffer.from(piece).toString('utf8')
    size += text.length
    if (size > maxChars) throw new Error(`请求体超过 ${String(maxChars)} 字节`)
    chunks.push(text)
  }
  return chunks.join('')
}
