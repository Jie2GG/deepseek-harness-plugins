import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer, WebSocket } from 'ws'
import { createModernPolicy, remoteArgs, object, nonempty } from './modern-policy.js'
import type { ModelEntitlement } from './modern-policy.js'
import type { JsonObject, ModernPolicy, Principal, StreamCorrelation } from './modern-policy.js'

/**
 * DSH 0.2.3 transport adapter: the `webserver/*` waterfalls, slash Remote
 * (`/api/<ns>/<method>`) dispatched through the shared `/api` Fetch handler, and the
 * `/api/remote.mux` stream mux.
 *
 * The 0.2.0 line wrapped the `node:http` listener and minted the host's carrier cookie
 * through `connection.authorizeIndex`. DSH 0.2.2-rc.2 removed that seam (token login moved
 * into `@deepseek-ai/dsh-host-authentication-token`) and stopped handing the listener to
 * plugins, so this adapter rides the host's own admission and dispatch instead:
 * - the gate listens on the `webserver/request` waterfall and delegates a request to the
 *   host by calling `next`; nothing reaches a host route without our decision;
 * - a plugin-authenticated request is bridged to the host in-process with a Peer created
 *   for the signed-in user, so the browser never holds the process launch token;
 * - a `$events/result` answer is bridged with the Peer the **host** admitted for that login's
 *   mux connection, because the 0.2.3 gateway binds an answer to the Peer holding the event
 *   stream; answering with the plugin's own minted Peer is refused and the Client then tears
 *   its event generation down (the「提交 → 断线重新连接」failure mode);
 * - unknown endpoints and unknown events fail closed for ordinary users;
 * - ownership is re-checked on every stream delivery and on logout/role change;
 * - a hidden waterfall recipient is released with `next` so an owner's
 *   interaction cannot be stranded.
 */
const MAX_BODY = 16 * 1024 * 1024
const MUX_PATH = '/api/remote.mux'
/** Exact `/api` Fetch routes that bypass Remote dispatch (0.1.5 inventory). */
const HOST_CAPABILITY_PATHS = new Set(['/api/file', '/api/present.host', '/api/present.open'])
/** Own-session browser routes whose ownership is the `sessionId` query parameter. */
const SESSION_QUERY_PATHS = new Set(['/api/session.export', '/api/session/uploadFileBinary'])
/** Host-side app opening; never an ordinary-user capability. */
const HOST_OPEN_PREFIX = '/open-in-app/'

/** One in-process authority the host hands to a dispatching caller. */
type HostPeer = { readonly id?: string; readonly principal?: { readonly kind?: string } }
export type { HostPeer }

/** The request facts the host hands a credential verifier (`ConnectionTrustRequest`). */
export interface HostTrustRequest {
  readonly headers?: unknown
  readonly method?: string
  readonly url?: string
  readonly signal?: AbortSignal
  readonly socket?: { readonly destroyed: boolean }
}

/** Native connection service seam (`ctx.get('connection')`, DSH 0.2.3+). */
export interface NativeConnection {
  /** Compose the exact Fetch routes and the shared-channel Remote dispatch for `/api`. */
  createSharedFetchHandler(channel: '/api'): {
    fetch(request: Request, peer: HostPeer): Promise<Response>
    requestBodyMode?(request: { method: string; url: URL }): 'buffered' | 'streaming'
  }
  /** Peer the carrier would have admitted for this request, created by `index.ts`. */
  browserPeer?: HostPeer
  /** One in-process authority owned by the calling plugin's Context. */
  createPeer?(options: { readonly principal: { readonly kind: string }; readonly interactions?: 'answer' | 'none' }): HostPeer | undefined
  /** Credential verifier registry: the host asks providers before a `required` route admits. */
  readonly authentication?: {
    register?(provider: { authenticate(request: HostTrustRequest): HostPeer | undefined }): unknown
  }
}

/** Host web server seam (`ctx.get('webServer')`, DSH 0.2.3): listener facts, not the listener. */
interface HostWebServer {
  readonly protocol?: 'http:' | 'https:'
  /** The root URL local clients use to reach the bound listener, e.g. `http://127.0.0.1:3080`. */
  getOrigin?(): string
}

/** Upgrade sockets are `net.Socket`s at runtime; `Duplex` does not expose the local tuple. */
type UpgradedSocket = Duplex & { readonly localAddress?: string; readonly localPort?: number }

/** The plugin-side facts the gateway needs (implemented in `index.ts`). */
export interface ModernAuth {
  ready: Promise<unknown>
  user(username: string): Principal | undefined
  principal(req: IncomingMessage): Principal | undefined
  /**
   * The in-process Peer this request's logged-in user speaks with, created and cached by
   * `index.ts`. DSH 0.2.3 hands Remote dispatch a Peer instead of a carrier cookie, so the
   * gateway cannot forward anything until the caller supplies one for the principal.
   */
  peer(principal: Principal): HostPeer | undefined
  loginKey(req: IncomingMessage): string
  session(id: string): string
  workspace(id: string): string
  sessionExists(id: string): Promise<boolean>
  claimSession(id: string, username: string): Promise<void>
  claimWorkspace(id: string, username: string): Promise<void>
  /**
   * R2：按登录用户返回模型授权范围（provider + 逐模型）。返回 undefined 表示不裁剪；
   * 管理员在策略层直接绕过，不会走到这里。
   */
  entitlement?(principal: Principal): Promise<ModelEntitlement | undefined> | ModelEntitlement | undefined
}

/** The seam downstream plugins consume through `ctx.get('uiAuth')`. */
export interface UiAuthPublicApi {
  ready: Promise<unknown>
  user(username: string): Principal | undefined
  principal(req: IncomingMessage): Principal | undefined
  ownerOfSession(id: string): string
  ownerOfWorkspace(id: string): string
  claimSession(id: string, username: string): Promise<void>
  claimWorkspace(id: string, username: string): Promise<void>
  registerPolicy(id: string, rules: PolicyRules): () => void
}

/** A downstream-registered policy extension (see docs/DSH-0.1.5-COMPATIBILITY.md). */
export interface PolicyRules {
  http?: {
    matches(target: { pathname: string; method?: string }): boolean
    authorize(principal: Principal, request: IncomingMessage): boolean | Promise<boolean>
  }
  rpc?: {
    matches(endpoint: string): boolean
    authorize(principal: Principal, payload: unknown): boolean | Promise<boolean>
    project(principal: Principal, value: unknown): unknown | Promise<unknown>
  }
  remote?: {
    matches(endpoint: string): boolean
    authorize(principal: Principal, payload: unknown): boolean | Promise<boolean>
  }
  stream?: {
    matches(endpoint: string): boolean
    authorize(principal: Principal, payload: unknown): boolean | Promise<boolean>
    project(principal: Principal, value: unknown): unknown | Promise<unknown>
  }
  upgrade?: {
    matches(target: { pathname: string }): boolean
    authorize(principal: Principal, request: IncomingMessage): boolean | Promise<boolean>
  }
}

/** The minimal Cordis context surface this module touches. */
export interface ModernGatewayContext {
  get(service: string): unknown
  provide?(service: string, value: unknown): void
  effect(callback: () => () => void, label?: string): unknown
}

export interface ModernGateway {
  /**
   * 一次 HTTP 请求的网关裁决。返回 `true` 表示本插件已经负责应答（含明确拒绝）；
   * 返回 `false` 表示调用方应当继续 `pass()` 把请求交回宿主路由表——页面、静态资源，
   * 以及已判定为管理员专属的直连路径都走这条路（登录判定在此之前已经完成）。
   */
  handleHttp(req: IncomingMessage, res: ServerResponse, pass: () => void | Promise<void>): Promise<boolean>
  /**
   * 升级路由的唯一入口（0.2.3 的宿主在**准入之后**才广播 `webserver/upgrade`）：
   * - `/api/remote.mux` → 本插件**透明代理**（`proxyMuxUpgrade`，Issue #6 的逐帧归属过滤）；
   *   我们自己的上游连接（带 nonce 头）与 `DSH_AUTH_MUX_PROXY=0` 的排障退避则直通宿主；
   * - 其他升级路径 → 按 `upgrade` 策略裁决（默认仅管理员，可用 `registerPolicy` 逐条放开），
   *   并在连接存续期内监视登录态失效后主动断开。
   */
  handleUpgrade(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    pass: () => void | Promise<void>,
    /**
     * DSH 0.2.3 broadcasts `webserver/upgrade` **after** admitting the request, so this is the
     * Peer the host picked for that connection (first live provider in the credential chain).
     * The mux proxy must remember it: a `$events/result` answer only lands when it rides the
     * same Peer that holds the event stream.
     */
    admittedPeer?: unknown,
  ): void
  /**
   * 透明代理一次 mux 升级（Issue #6 根因修复）：帧原样转发，但丢弃非本人会话的帧，
   * 并登记已投递的事件 id（用于 `$events/result` 的严格属主绑定）。
   */
  proxyMuxUpgrade(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    info: { host: string; cookie: string | undefined; who: Principal; peer?: HostPeer },
  ): void
  /** 是否为我们自己代理上游连接（递归防护判定）。 */
  isOwnMuxProxyRequest(req: IncomingMessage): boolean
  publicApi: UiAuthPublicApi
}

const json = (res: ServerResponse, status: number, value: unknown): void => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(value))
}

const denial = (): Error => new Error('Access denied')

async function bodyOf(req: IncomingMessage): Promise<{ body: Buffer; envelope: JsonObject }> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string)
    size += buffer.length
    if (size > MAX_BODY) throw new Error('Request too large')
    chunks.push(buffer)
  }
  const body = Buffer.concat(chunks)
  return { body, envelope: JSON.parse(body.toString('utf8')) as JsonObject }
}

/** Framing headers of the bytes the host produced; a projected body needs its own. */
const FRAMING_HEADERS = ['content-length', 'content-encoding', 'transfer-encoding']

/**
 * Write one host `Response` back to the browser after projecting its Remote result.
 *
 * The 0.2.0 line captured the host's writes on a `ServerResponse` and re-serialized them;
 * 0.2.3 dispatches in-process, so the answer arrives as a Fetch `Response` and only the
 * payload needs re-framing. A successful JSON envelope is parsed so `transform` can rewrite
 * `result.value`; a multipart response (the reviewed `workspaceFiles/readBytes` lane) keeps
 * its attachments but has its `metadata` part projected before any byte is released. Every
 * other successful media type stays closed: projecting it has not been reviewed, and
 * forwarding an unfiltered body is exactly the leak this gateway exists to prevent.
 *
 * Delay success until ownership has persisted; never forward an unfiltered prefix.
 */
async function respond(
  res: ServerResponse,
  response: Response,
  endpoint: string,
  transform: (value: unknown, attachments?: boolean) => Promise<unknown>,
): Promise<void> {
  const headers: Record<string, string | string[]> = {}
  let contentType = ''
  response.headers.forEach((value, name) => {
    const lower = name.toLowerCase()
    if (lower === 'content-type') { contentType = value; return }
    if (FRAMING_HEADERS.includes(lower)) return
    headers[name] = value
  })
  const cookies = response.headers.getSetCookie?.() ?? []
  if (cookies.length > 0) headers['set-cookie'] = cookies
  const raw = new Uint8Array(await response.arrayBuffer())
  if (raw.length > MAX_BODY) throw new Error('Response too large')
  let body = Buffer.from(raw)
  const status = response.status
  if (status >= 200 && status < 300) {
    const mediaType = contentType.split(';', 1)[0].trim().toLowerCase()
    if (mediaType === 'multipart/form-data') {
      if (endpoint !== 'workspaceFiles/readBytes') throw new Error('Unexpected multipart Remote response')
      const form = await new Response(body, { headers: { 'content-type': contentType } }).formData()
      const metadata = form.get('metadata')
      if (typeof metadata !== 'string') throw new Error('Multipart Remote metadata missing')
      const envelope = JSON.parse(metadata) as { result?: { ok?: boolean; value?: unknown } }
      if (envelope?.result?.ok !== true) throw new Error('Invalid multipart Remote envelope')
      envelope.result.value = await transform(envelope.result.value, true)
      form.set('metadata', JSON.stringify(envelope))
      const projected = new Response(form)
      const bytes = new Uint8Array(await projected.arrayBuffer())
      if (bytes.length > MAX_BODY) throw new Error('Response too large')
      body = Buffer.from(bytes)
      headers['content-type'] = projected.headers.get('content-type') ?? contentType
    } else {
      if (mediaType !== 'application/json' && mediaType !== '') throw new Error('Unexpected Remote response type')
      const envelope = body.length === 0
        ? {} as { result?: { ok?: boolean; value?: unknown } }
        : JSON.parse(body.toString('utf8')) as { result?: { ok?: boolean; value?: unknown } }
      if (envelope?.result?.ok === true) envelope.result.value = await transform(envelope.result.value)
      body = Buffer.from(JSON.stringify(envelope))
    }
  }
  res.writeHead(status, headers as Record<string, string | string[]>)
  res.end(body)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createModernGateway(ctx: ModernGatewayContext, auth: ModernAuth): ModernGateway {
  const policy: ModernPolicy = createModernPolicy(auth, {
    ...(auth.entitlement === undefined ? {} : { entitlement: auth.entitlement }),
  })
  const policies = new Map<string, PolicyRules>()
  const principalByRequest = new WeakMap<IncomingMessage, Principal>()
  const correlations = new Set<StreamCorrelation>()
  const downstreamSockets = new Set<Duplex>()
  const principal = (req: IncomingMessage): Principal | undefined => auth.principal(req)
  const publicApi: UiAuthPublicApi = Object.freeze({
    ready: auth.ready,
    user: auth.user,
    principal: (req: IncomingMessage) => principalByRequest.get(req),
    ownerOfSession: auth.session,
    ownerOfWorkspace: auth.workspace,
    // Trusted Host provisioners own these calls; they are not browser RPCs.
    async claimSession(id: string, username: string) { await auth.ready; return auth.claimSession(id, username) },
    async claimWorkspace(id: string, username: string) { await auth.ready; return auth.claimWorkspace(id, username) },
    registerPolicy(id: string, rules: PolicyRules) {
      if (!nonempty(id) || policies.has(id)) throw new Error('Duplicate or invalid auth policy')
      policies.set(id, rules)
      return () => { policies.delete(id) }
    },
  })
  ctx.provide?.('uiAuth', publicApi)

  function extension<K extends keyof PolicyRules>(kind: K, target: unknown): PolicyRules[K] | undefined {
    const matches = [...policies.values()].filter(rule => {
      const section = rule[kind] as { matches?(value: unknown): boolean } | undefined
      return section?.matches?.(target) === true
    })
    if (matches.length > 1) throw new Error('Ambiguous authorization policy')
    return matches[0]?.[kind]
  }

  /** Own a `sessionId` query parameter on the exact `/api` routes that bypass Remote dispatch. */
  function ownsQuerySession(who: Principal, url: URL): boolean {
    if (who.role === 'admin') return true
    const sessionId = url.searchParams.get('sessionId')
    return nonempty(sessionId) && auth.session(sessionId) === who.username
  }

  function prepare(req: IncomingMessage): { status: number } | { who: Principal; peer: HostPeer; status?: undefined } {
    const who = principal(req)
    if (who === undefined) return { status: 401 }
    const connection = ctx.get('connection') as NativeConnection | undefined
    if (connection?.createSharedFetchHandler === undefined) return { status: 503 }
    // DSH 0.2.3 authenticates a dispatch by its Peer rather than by a carrier cookie: the caller
    // owns the per-user Peer (created, cached and revoked in `index.ts`) and this gateway only
    // borrows it. Without one there is nothing to forward, so the request stays closed.
    const peer = auth.peer(who)
    if (peer === undefined) return { status: 503 }
    principalByRequest.set(req, who)
    return { who, peer }
  }

  async function handleHttp(
    req: IncomingMessage,
    res: ServerResponse,
    pass: () => void | Promise<void>,
  ): Promise<boolean> {
    const admitted = prepare(req)
    if (admitted.status !== undefined) { json(res, admitted.status, { error: 'Access denied' }); return true }
    const who = admitted.who
    let dispatchPeer: HostPeer = admitted.peer
    const url = new URL(req.url as string, 'http://local')
    const pathname = url.pathname
    const rule = extension('http', { pathname, method: req.method })
    if (rule !== undefined) {
      if (!(await rule.authorize(who, req))) json(res, 403, { error: 'Access denied' })
      else await pass()
      return true
    }
    // Host-side app opening registers outside /api and would otherwise pass on admission alone.
    if (pathname.startsWith(HOST_OPEN_PREFIX)) {
      if (who.role !== 'admin') { json(res, 403, { error: 'Access denied' }); return true }
      return false
    }
    if (!pathname.startsWith('/api/')) return false
    // Exact Fetch routes registered beside the RPC channel: never a Remote endpoint.
    if (HOST_CAPABILITY_PATHS.has(pathname)) {
      if (who.role !== 'admin') { json(res, 403, { error: 'Access denied' }); return true }
      return false
    }
    if (SESSION_QUERY_PATHS.has(pathname)) {
      if (!ownsQuerySession(who, url)) { json(res, 403, { error: 'Access denied' }); return true }
      return false
    }
    if (pathname === MUX_PATH) {
      if (who.role !== 'admin') { json(res, 403, { error: 'Access denied' }); return true }
      return false
    }
    if (req.method !== 'POST') {
      // Host exports and third-party GETs need an explicit policy for ordinary users.
      if (who.role !== 'admin') { json(res, 403, { error: 'Access denied' }); return true }
      return false
    }
    const endpoint = pathname.slice('/api/'.length)
    let decoded: { body: Buffer; envelope: JsonObject }
    try { decoded = await bodyOf(req) }
    catch { json(res, 400, { error: 'Invalid request' }); return true }
    const { envelope, body } = decoded
    if (envelope?.type !== 'client-request' || envelope.method !== endpoint || !nonempty(envelope.rpcId)) {
      json(res, 400, { error: 'Invalid request' }); return true
    }
    let allowed: boolean
    for (const rules of policies.values()) {
      const remote = rules.remote
      if (remote?.matches(endpoint) === true && !(await remote.authorize(who, envelope.payload))) {
        json(res, 403, { error: 'Access denied' }); return true
      }
    }
    if (endpoint === '$events/result') {
      const args = remoteArgs(envelope.payload)
      const eventId = object(args) ? (args as JsonObject).eventId : undefined
      const clientId = object(args) ? (args as JsonObject).clientId : undefined
      // 严格属主绑定：只有**本登录确实被投递过该事件**时才允许应答。相关性由 mux 代理在转发
      // waterfall 帧时填充（`policy.frame` 记录 eventId），因此这里不再有"看不到帧"的档位。
      // 历史教训：旧实现的 `correlation.clientId === args.clientId` 永远不可能成立（相关性对象里
      // 只有 `{login, events}`），于是审批/提问应答必然 403，界面陷入「点击 → 重连 → 再点击」（Issue #2）；
      // 随后的修法一度**放宽为"形状非空即放行"**，那给了任意已登录调用者一个跨会话应答注入面
      // （不需要任何被投递的事件，只要填两个字符串）。现在帧观察是必然存在的（升级被本插件代理），
      // 所以退档已删除：拿不出被投递过的 eventId 就拒绝，fail-closed。
      const mine = [...correlations].filter(correlation => correlation.login === auth.loginKey(req))
      // `clientId` 只用来**认领是哪条连接在作答**（同一登录开着多个标签页时才有意义）：ready 帧之后
      // 相关性里确实有 clientId 了，但它是偏好而不是条件——Issue #2 就是把这种认领当成了硬要求，
      // 才把应答全判成 403。放行与否仍只看"本登录被投递过这个 eventId"。
      const delivered = nonempty(eventId)
        ? (nonempty(clientId)
          ? mine.find(correlation => correlation.clientId === clientId && correlation.events.has(eventId))
          : undefined) ?? mine.find(correlation => correlation.events.has(eventId))
        : undefined
      allowed = delivered !== undefined
      // 判"能不能答"之后还得"答得出去"：0.2.3 宿主把一次 `$events/result` 绑到**持有该事件流的 Peer**
      // （`api/gateway` 里 `client.peer !== peer` → `gateway/interactions-forbidden`）。宿主给一次连接
      // 选 Peer 走的是**凭据校验器链**——基线 bundle 的 `host-authentication-token` 比本插件先登记，
      // 浏览器只要用过 `?token=` 入口 URL，它的 `dsh-auth-*` Cookie 就先命中并给出宿主自己的浏览器 Peer，
      // 于是事件流的属主 Peer 并不是本插件自铸的 ownerPeer。仍以 ownerPeer 派发这次应答会被宿主拒收，
      // 客户端 `ClientRemoteEvents.answer()` 随即抛错中止 `$events` generation：表现为「提交提问回答 →
      // 断线重新连接 → 回答丢失」，提问 / 审批 / 计划审阅全走这一条路。故改用**该连接被准入的 Peer**派发。
      if (delivered?.peer !== undefined) dispatchPeer = delivered.peer as HostPeer
    } else {
      const rule = extension('rpc', endpoint)
      allowed = rule ? await rule.authorize(who, envelope.payload) : await policy.authorize(who, endpoint, envelope.payload)
    }
    if (!allowed) { json(res, 403, { error: 'Access denied' }); return true }
    // Dispatch in-process with a Peer, exactly as the host's own `/api` route would after
    // admitting the request: normally the one minted for this signed-in user, except an event
    // answer, which rides the Peer the host admitted for the answering connection (see above).
    // The response is parsed and re-serialized for ownership projection, so the host must hand
    // back identity bytes: a compressed body cannot project.
    const connection = ctx.get('connection') as NativeConnection
    const handler = connection.createSharedFetchHandler('/api')
    const headers: Record<string, string> = {}
    for (const [name, value] of Object.entries(req.headers)) if (typeof value === 'string') headers[name] = value
    headers['accept-encoding'] = 'identity'
    // Client-disconnect detection hangs off the response, not the request: since Node 16 an
    // IncomingMessage 'close' fires once the body is consumed, which would abort the answer
    // right after the host produced it.
    const abort = new AbortController()
    res.once?.('close', () => { if (!res.writableEnded) abort.abort() })
    try {
      const request = new Request(new URL(req.url as string, 'http://dsh.internal'), {
        method: 'POST', headers, body, signal: abort.signal,
      })
      const response = await handler.fetch(request, dispatchPeer)
      await respond(res, response, endpoint, async (value, attachments) => {
          const rule = endpoint === '$events/result' ? undefined : extension('rpc', endpoint)
          // A custom JSON projector cannot promise that detached byte attachments were
          // redacted too. Keep these responses closed until an attachment-aware contract exists.
          if (attachments && rule !== undefined) throw new Error('Multipart response with custom RPC projection is unsupported')
          const projected = rule ? await rule.project(who, value) : await policy.result(who, endpoint, value)
          const current = principal(req)
          if (current?.role !== who.role || current.username !== who.username) throw denial()
          return projected
        })
    } catch (error) {
      console.error('[auth] modern gateway projection failed: ' + errorMessage(error))
      if (!res.headersSent) json(res, 502, { error: 'Could not persist or project response' })
      else res.destroy()
    }
    return true
  }

  function handleUpgrade(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    pass: () => void | Promise<void>,
    admittedPeer?: unknown,
  ): void {
    const admitted = prepare(req)
    const reject = (status: number): void => { socket.end(`HTTP/1.1 ${status} Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`) }
    if (admitted.status !== undefined) { reject(admitted.status); return }
    const who = admitted.who
    const pathname = new URL(req.url as string, 'http://local').pathname
    if (pathname === MUX_PATH) {
      // mux 主通道：默认由本插件透明代理（Issue #6 的逐帧归属过滤）。
      // 例外两条都必须直通宿主：① 我们自己的上游连接（带 nonce 头，否则自我递归）；
      // ② `DSH_AUTH_MUX_PROXY=0` 的排障退避（退避后跨用户泄漏会重现）。
      if (process.env.DSH_AUTH_MUX_PROXY === '0' || isOwnMuxProxyRequest(req)) { void pass(); return }
      proxyMuxUpgrade(req, socket, head, {
        host: req.headers.host ?? '', cookie: req.headers.cookie, who,
        ...(admittedPeer === undefined ? {} : { peer: admittedPeer as HostPeer }),
      })
      return
    }
    const rule = extension('upgrade', { pathname })
    const grant = (): void => {
      downstreamSockets.add(socket)
      const timer = setInterval(() => {
        const current = principal(req)
        if (current?.username !== who.username || current.role !== who.role) socket.destroy()
      }, 1000)
      timer.unref()
      socket.once('close', () => { clearInterval(timer); downstreamSockets.delete(socket) })
      void pass()
    }
    if (rule === undefined) { if (who.role === 'admin') grant(); else reject(403); return }
    Promise.resolve(rule.authorize(who, req)).then(granted => {
      if (granted && principal(req) !== undefined) grant()
      else reject(403)
    }, () => reject(403))
  }

  ctx.effect(() => () => {
    for (const socket of downstreamSockets) socket.destroy()
    policies.clear()
    correlations.clear()
  }, 'auth: modern gateway')
  // ===== mux 透明代理（Issue #6 根因修复）=====
  // 接住客户端的 mux 升级，再以 WS 客户端连宿主的 mux，两个方向都按登录归属把关：
  //   **上行**：记录 `open` 的 streamId → endpoint，并先 `policy.authorize(...)`；未授权不转发（宿主是单用户语义，
  //            会照单服务任何 sessionId，只过滤下行不够）。上游未连上时上行帧排队，不丢首帧。
  //   **下行**：逐帧 `policy.frame()`（丢弃/裁剪/投影，未知流 fail-closed），并记录已投递的 waterfall eventId —— 
  //            让 `$events/result` 保持严格属主绑定（Issue #2 的正解）。
  // 之所以用代理而不自己实现 mux：旧实现要重放 mux 语义，与 0.2.0 客户端协议不兼容（界面会无限「重新连接中」）；
  // 代理**不碰语义**，只按 JSON 里的归属字段与策略层裁决，协议无关。
  // 递归防护：代理自己的上游连接会再次经过本闸门，必须能被识别并直通，否则无限自我连接（进程耗尽静默退出）。
  const MUX_PROXY_HEADER = 'x-auth-mux-proxy'
  const muxProxyNonce = randomUUID()
  const muxSockets = new WebSocketServer({ noServer: true, maxPayload: MAX_BODY })
  // ws 服务器自身也要有 error 监听：否则一次握手异常就能以未处理事件的形式终止宿主进程。
  muxSockets.on('error', () => { /* 单次握手失败不应影响宿主 */ })

  const parseFrame = (raw: string): JsonObject | undefined => {
    try {
      const value: unknown = JSON.parse(raw)
      return object(value) ? value : undefined
    } catch (error) { return undefined }
  }

  /**
   * 在帧里找字符串字段：顶层、`value`、`payload`、`result` 各看一层。
   * `value` 必须在内——宿主实际发的帧是 `{type:'item', streamId, value:{…}}`，
   * 会话/事件标识都在 `value` 里（漏掉它会让 `$events/result` 的严格属主绑定永远匹配不到，
   * 实测踩过：`eventId` 落在 `value.eventId`）。
   */
  const fieldOf = (frame: JsonObject, name: string): string | undefined => {
    const scopes: Array<unknown> = [frame, frame.value, frame.payload, frame.result]
    for (const scope of scopes) {
      if (object(scope) && typeof (scope as JsonObject)[name] === 'string' && (scope as JsonObject)[name] !== '') {
        return (scope as JsonObject)[name] as string
      }
    }
    return undefined
  }

  const debugStream = (message: string): void => {
    if (process.env.DSH_AUTH_DEBUG_STREAM === '1') console.error('[auth] 代理：' + message)
  }

  /**
   * 被**隐藏**的 waterfall 接收方必须代替自己释放投递，否则属主的 `next` 会永远挂住
   * （宿主按扇出收齐应答）。这是旧自研 mux 路径的语义，代理路径同样需要，故在此保活。
   */
  const releaseWaterfall = async (
    clientId: string | undefined,
    eventId: string,
    who: Principal,
    peer?: HostPeer,
  ): Promise<void> => {
    if (clientId === undefined || clientId === '' || eventId === '') return
    const connection = ctx.get('connection') as NativeConnection | undefined
    if (connection?.createSharedFetchHandler === undefined) return
    try {
      // 释放被隐藏的接收方同样要骑**宿主为该连接准入的 Peer**：用本插件自铸的 ownerPeer 去答一个
      // 属于别人事件流的 `next`，宿主会以 `gateway/interactions-forbidden` 拒掉，扇出就永远收不齐。
      const dispatch = peer ?? auth.peer(who)
      const response = await connection.createSharedFetchHandler('/api').fetch(new Request('http://dsh.internal/api/$events/result', {
        method: 'POST', headers: { 'content-type': 'application/json', 'accept-encoding': 'identity' },
        body: JSON.stringify({ type: 'client-request', rpcId: eventId, method: '$events/result', payload: { args: {
          clientId, eventId, outcome: { kind: 'next' },
        } } }),
      }), (dispatch ?? connection.browserPeer) as HostPeer)
      const settled = await response.json() as { result?: { ok?: boolean } }
      if (settled.result?.ok !== true) console.error('[auth] 释放被隐藏的 waterfall 投递未被宿主确认')
    } catch (error) {
      console.error('[auth] 释放被隐藏的 waterfall 投递异常: ' + errorMessage(error))
    }
  }

  /**
   * 代理一次 mux 升级。握手交给 `ws`（因此客户端看到的仍是标准 WS 握手），
   * `host`/`cookie` 用于连回宿主自己的 mux（与改动前直通宿主的行为保持一致）。
   */
  function proxyMuxUpgrade(
    req: IncomingMessage, socket: Duplex, head: Buffer,
    info: { host: string; cookie: string | undefined; who: Principal; peer?: HostPeer },
  ): void {
    try {
      muxSockets.handleUpgrade(req, socket, head, (client: WebSocket) => {
      const correlation: StreamCorrelation = { login: auth.loginKey(req), events: new Set<string>() }
      if (info.peer !== undefined) correlation.peer = info.peer
      correlations.add(correlation)
      let upstream: WebSocket
      try {
        const webServer = ctx.get('webServer') as HostWebServer | undefined
        // 0.2.3 no longer hands plugins the listener, so the upstream authority comes from the
        // carrier facts: the origin the host advertises, with the socket's local tuple and the
        // browser's own Host header as fallbacks for a host that exposes neither.
        const listener = socket as UpgradedSocket
        const origin = webServer?.getOrigin?.()
        const fallbackAddress = listener.localAddress ?? '127.0.0.1'
        const fallbackPort = listener.localPort
        const fallback = typeof fallbackPort === 'number'
          ? `${webServer?.protocol === 'https:' ? 'https' : 'http'}://${fallbackAddress.includes(':') ? `[${fallbackAddress}]` : fallbackAddress}:${fallbackPort}`
          : undefined
        const base = origin ?? fallback
        if (base === undefined) throw new Error('mux upstream: listener origin unavailable')
        const scheme = /^https:/i.test(base) || webServer?.protocol === 'https:' ? 'wss' : 'ws'
        const authority = base.replace(/^https?:\/\//i, '').replace(/\/+$/, '')
        upstream = new WebSocket(`${scheme}://${authority}/api/remote.mux`, {
          maxPayload: MAX_BODY,
          headers: { host: info.host, ...(info.cookie === undefined ? {} : { cookie: info.cookie }), [MUX_PROXY_HEADER]: muxProxyNonce },
        })
      } catch (error) {
        correlations.delete(correlation)
        try { client.close(1011, 'upstream unavailable') } catch (inner) { /* ignore */ }
        return
      }
      let closed = false
      const shutdown = (): void => {
        if (closed) return
        closed = true
        correlations.delete(correlation)
        try { client.close() } catch (error) { /* ignore */ }
        try { upstream.close() } catch (error) { /* ignore */ }
      }
      // streamId → endpoint：客户端 `open` 帧给出端点，逐帧策略需要它才能裁决。
      const endpoints = new Map<string, string>()
      // 被拒的流：不转发其 open，也记住它以便丢弃迟到帧（fail-closed）。
      const denied = new Set<string>()
      const pendingUplink: Array<{ data: WebSocket.RawData; isBinary: boolean }> = []
      let uplinkQueue: Promise<void> = Promise.resolve()
      /**
       * 上行帧（客户端 → 宿主）。两件事必须在这里做：
       * ① **打开流也要按登录归属授权**——宿主把自己当单用户，会按请求里的 sessionId 服务任何连接，
       *    只过滤下行帧是不够的（普通用户能直接订阅他人会话内容，这是 #6 的另一半）；
       * ② 上游尚未连上时**排队而不是丢弃**（浏览器握手完成即发 open，上游多半还在 CONNECTING，
       *    丢弃会静默丢掉首帧，正是"连上了却没数据"的成因）。
       */
      const deliverUplink = async (data: WebSocket.RawData, isBinary: boolean): Promise<void> => {
        const frame = isBinary ? undefined : parseFrame(data.toString())
        const streamId = frame === undefined ? undefined : fieldOf(frame, 'streamId')
        if (frame !== undefined && streamId !== undefined) {
          if (frame.type === 'open' && typeof frame.endpoint === 'string') {
            const endpoint = frame.endpoint
            let granted = false
            try {
              // 部署方可用 `uiAuth.registerPolicy({stream})` 覆盖内置判定（与原自研 mux 路径的语义一致）。
              const rule = extension('stream', endpoint)
              granted = rule
                ? await rule.authorize(info.who, frame.payload)
                : await policy.authorize(info.who, endpoint, frame.payload, true)
            } catch (error) {
              console.error('[auth] 流授权判定异常（endpoint=' + endpoint + '）：' + errorMessage(error))
            }
            if (!granted) {
              denied.add(streamId)
              debugStream(`拒绝打开 endpoint=${endpoint} who=${info.who.username}/${info.who.role}`)
              try {
                client.send(JSON.stringify({ type: 'error', streamId, error: { code: 'auth/forbidden', message: 'Stream unavailable or access denied', details: {} } }))
              } catch (error) { /* ignore */ }
              return
            }
            endpoints.set(streamId, endpoint)
          } else if (frame.type === 'cancel') {
            endpoints.delete(streamId)
            denied.delete(streamId)
          }
        }
        if (upstream.readyState !== WebSocket.OPEN) { pendingUplink.push({ data, isBinary }); return }
        await new Promise<void>((resolve) => {
          try { upstream.send(data, { binary: isBinary }, () => resolve()) } catch (error) { resolve() }
        })
      }
      const submitUplink = (data: WebSocket.RawData, isBinary: boolean): void => {
        uplinkQueue = uplinkQueue
          .then(() => deliverUplink(data, isBinary))
          .catch((error) => { console.error('[auth] 上行帧处理异常: ' + errorMessage(error)) })
      }
      upstream.on('open', () => {
        for (const item of pendingUplink.splice(0)) submitUplink(item.data, item.isBinary)
      })
      let downQueue: Promise<void> = Promise.resolve()
      /**
       * 下行帧（宿主 → 客户端）。逐帧裁决走**策略层** `frame()`（唯一事实来源：会话/工作区/事件归属
       * 与投影都在那里，且有单测）；若部署方登记了 `uiAuth.registerPolicy({stream})`，则**由它接管**
       * （与原自研 mux 路径一致）。`project` 可能是异步的，因此整条下行链按序串行，避免帧乱序。
       */
      const deliverDown = async (data: WebSocket.RawData, isBinary: boolean): Promise<void> => {
        if (isBinary) { try { client.send(data, { binary: true }) } catch (error) { /* ignore */ } ; return }
        const raw = data.toString()
        const frame = parseFrame(raw)
        if (frame === undefined) { try { client.send(raw) } catch (error) { /* ignore */ } ; return }
        const streamId = fieldOf(frame, 'streamId')
        // `item` 帧带 streamId（端点从客户端 open 记录里查）；连接级帧（ready/emit）属于 `$events`。
        const wrapped = frame.type === 'item' && streamId !== undefined
        const endpoint = streamId === undefined ? '$events' : endpoints.get(streamId)
        if (endpoint === undefined) {
          // 不认识的流一律丢弃（fail-closed）：绝不转发未经裁决的数据。
          debugStream(`丢弃未知流的帧 streamId=${String(streamId)}`)
          return
        }
        const value: unknown = wrapped ? frame.value : frame
        let output: unknown
        try {
          const rule = extension('stream', endpoint)
          output = rule ? await rule.project(info.who, value) : policy.frame(info.who, endpoint, value, correlation)
        } catch (error) {
          console.error('[auth] 帧策略异常（endpoint=' + endpoint + '）：' + errorMessage(error))
          return
        }
        if (output === null) {
          if (endpoint === '$events' && object(value) && (value as JsonObject).type === 'waterfall') {
            const eventId = (value as JsonObject).eventId
            void releaseWaterfall(correlation.clientId, typeof eventId === 'string' ? eventId : '', info.who,
              correlation.peer as HostPeer | undefined)
          }
          debugStream(`丢弃帧 who=${info.who.username}/${info.who.role} endpoint=${endpoint} frame=${raw.slice(0, 160)}`)
          return
        }
        const text = output === value
          ? raw
          : JSON.stringify(wrapped ? { ...frame, value: output } : output)
        if (text !== raw) debugStream(`改写帧 who=${info.who.username}/${info.who.role} endpoint=${endpoint} 原=${raw.slice(0, 140)} 改=${text.slice(0, 140)}`)
        try { client.send(text) } catch (error) { /* ignore */ }
      }
      upstream.on('message', (data: WebSocket.RawData, isBinary: boolean) => {
        downQueue = downQueue
          .then(() => deliverDown(data, isBinary))
          .catch((error) => { console.error('[auth] 下行帧处理异常: ' + errorMessage(error)) })
      })
      client.on('message', (data: WebSocket.RawData, isBinary: boolean) => {
        submitUplink(data, isBinary)
      })
        client.on('close', shutdown)
        client.on('error', shutdown)
        upstream.on('close', shutdown)
        upstream.on('error', shutdown)
      })
    } catch (error) {
      try { socket.destroy() } catch (inner) { /* ignore */ }
    }
  }

  /** 该请求是否来自我们自己的 mux 代理上游连接（用于避免递归代理）。 */
  function isOwnMuxProxyRequest(req: IncomingMessage): boolean {
    return req.headers[MUX_PROXY_HEADER] === muxProxyNonce
  }

  return { handleHttp, handleUpgrade, proxyMuxUpgrade, isOwnMuxProxyRequest, publicApi }
}
