/**
 * A miniature of the DSH 0.2.3 web host, so the offline suite can drive the authentication
 * gateway the way the real carrier does — no DSH installation, no browser, no network.
 *
 * The pipeline mirrors `packages/host/webserver/src/index.ts` step by step:
 *
 *   request  → gzip → `webserver/request` waterfall → route match (exact, then longest
 *              prefix) → auth policy (`required` by default) → provider admission →
 *              `handler(req, res, peer)`; anything unmatched reaches the fallback owner
 *              (the SPA dist server in the shipped composition).
 *   upgrade  → exact upgrade-route lookup (destroyed when absent) → auth policy →
 *              admission → `webserver/upgrade` waterfall → `handler(req, socket, head, peer)`.
 *
 * What changed against the 0.2.0 harness this replaces: the host no longer hands plugins a
 * `node:http` server, and `connection.authorizeIndex` / `authenticatedUrl` /
 * `requestRejection` are gone (token login moved into `@deepseek-ai/dsh-host-authentication-token`).
 * A plugin now registers routes with an explicit `auth` policy, subscribes to the waterfalls,
 * and speaks for a request by holding a Peer — either admitted through a registered credential
 * verifier or supplied to `createSharedFetchHandler('/api').fetch(request, peer)`.
 *
 * @module tests/helpers/host023
 */

export function createHost023(options = {}) {
  const routes = []
  const upgradeRoutes = (options.upgradeRoutes ?? [
    { path: '/api/remote.mux', auth: 'required', handler: options.muxHandler ?? ((req, socket) => socket.destroy()) },
  ]).map(route => ({ ...route }))
  const listeners = new Map([
    ['webserver/request', []],
    ['webserver/upgrade', []],
  ])
  const providers = []
  const peers = []
  const stats = { requests: 0, upgrades: 0, admitted: 0, denied: 0, passthroughs: 0, proxied: 0, routes: 0 }

  const peerFor = (kind, label) => {
    const peer = { id: `peer-${String(peers.length + 1)}`, principal: { kind }, label, disposed: false }
    peer.dispose = async () => { peer.disposed = true }
    peer.signal = { aborted: false }
    peers.push(peer)
    return peer
  }
  const browserPeer = peerFor('owner', 'browser')

  const webServer = {
    protocol: options.protocol ?? 'http:',
    getOrigin: () => options.origin ?? `http://127.0.0.1:${String(options.port ?? 3080)}`,
    register(route) {
      if (routes.some(other => other.kind === route.kind && other.path === route.path)) {
        throw new Error(`webserver: route ${route.kind} ${route.path} already registered`)
      }
      routes.push(route)
      return () => {
        const at = routes.indexOf(route)
        if (at >= 0) routes.splice(at, 1)
      }
    },
    registerUpgrade(route) {
      upgradeRoutes.push(route)
      return () => {
        const at = upgradeRoutes.indexOf(route)
        if (at >= 0) upgradeRoutes.splice(at, 1)
      }
    },
  }

  const sharedHandler = {
    requestBodyMode: () => 'buffered',
    fetch: (request, peer) => (options.sharedDispatch ?? (async () => new Response('not dispatched', { status: 404 })))(request, peer),
  }
  const connection = {
    browserPeer,
    createPeer: (spec) => peerFor(spec?.principal?.kind ?? 'owner', 'created'),
    authentication: {
      register: (provider) => {
        providers.push(provider)
        return async () => {
          const at = providers.indexOf(provider)
          if (at >= 0) providers.splice(at, 1)
        }
      },
    },
    createSharedFetchHandler: () => sharedHandler,
    rpc: { handle: async () => async () => {}, intercept: async () => async () => {} },
    fetch: { register: async () => async () => {} },
  }

  const on = (event, listener) => {
    const list = listeners.get(event)
    if (list === undefined) return () => {}
    list.push(listener)
    return () => {
      const at = list.indexOf(listener)
      if (at >= 0) list.splice(at, 1)
    }
  }
  const get = (service) => {
    if (service === 'webServer') return webServer
    if (service === 'connection') return connection
    // 0.2.2-rc.2 起凭据校验器是独立服务键，插件必须显式 inject 才能读到。
    if (service === 'connection.authentication') return connection.authentication
    return options.services?.[service]
  }
  const inject = (names, callback) => callback({
    get,
    on,
    inject,
    // cordis semantics: the setup runs now, and whatever it returns is the cleanup.
    effect: (callback2) => {
      const done = callback2()
      if (typeof options.effect === 'function') options.effect(() => done)
      return done
    },
  })

  /** The host answers an unmatched request through its fallback owner (the SPA dist). */
  const fallback = options.fallback ?? (async (req, res) => {
    stats.passthroughs += 1
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('original')
  })

  const pathnameOf = (req) => new URL(req.url ?? '/', 'http://dsh.invalid').pathname

  /** The host's own match order: an exact route wins outright, otherwise the longest prefix. */
  function match(pathname) {
    const exact = routes.find(route => route.kind === 'exact' && route.path === pathname)
    if (exact !== undefined) return exact
    let best
    for (const route of routes) {
      if (route.kind !== 'prefix') continue
      if (pathname !== route.path && !pathname.startsWith(`${route.path}/`)) continue
      if (best === undefined || route.path.length > best.path.length) best = route
    }
    return best
  }

  /** Answer one request the way the carrier would: waterfall, route, policy, admission. */
  async function request(req, res, next = () => {}) {
    stats.requests += 1
    const pathname = pathnameOf(req)
    const respond = (status, body, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers })
      res.end(body)
    }
    let index = 0
    let handedToHost = false
    const step = async () => {
      const listener = listeners.get('webserver/request')?.[index++]
      if (listener === undefined) { handedToHost = true; await next(); return }
      await listener(req, res, step)
    }
    await step()
    if (!handedToHost || isHandled(res)) return
    const route = match(pathname)
    if (route === undefined) { await fallback(req, res, next); return }
    stats.routes += 1
    const admission = await authorize({ headers: req.headers, method: req.method, url: new URL(req.url ?? '/', 'http://dsh.invalid'), transport: 'http', socket: req.socket }, route.auth)
    if (admission === undefined) {
      stats.denied += 1
      respond(503, 'authentication unavailable')
      return
    }
    if (admission.kind === 'deny') {
      stats.denied += 1
      respond(admission.status, admission.status === 401 ? 'unauthorized' : admission.status === 503 ? 'authentication unavailable' : 'forbidden')
      return
    }
    stats.admitted += 1
    await route.handler(req, res, admission.peer)
  }

  /** Answer one upgrade the way the carrier would: exact route, policy, admission, waterfall. */
  async function upgrade(req, socket, head = Buffer.alloc(0)) {
    stats.upgrades += 1
    const pathname = pathnameOf(req)
    const route = upgradeRoutes.find(item => item.path === pathname)
    if (route === undefined) { socket.destroy(); return }
    const admission = await authorize({ headers: req.headers, method: req.method, url: new URL(req.url ?? '/', 'http://dsh.invalid'), transport: 'upgrade', socket }, route.auth)
    if (admission === undefined || admission.kind === 'deny') {
      stats.denied += 1
      const status = admission?.status ?? 503
      socket.end(`HTTP/1.1 ${String(status)} Denied\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
      return
    }
    let index = 0
    let handledByListener = false
    const step = async () => {
      const listener = listeners.get('webserver/upgrade')?.[index++]
      if (listener === undefined) { await route.handler(req, socket, head, admission.peer); return }
      handledByListener = true
      await listener(req, socket, head, admission.peer, step)
    }
    await step()
    if (!handledByListener) await route.handler(req, socket, head, admission.peer)
  }

  /** Policy resolution plus the provider waterfall (`connection.admit` in the real host). */
  async function authorize(target, auth) {
    const policy = typeof auth === 'function' ? auth(target) : auth ?? 'required'
    if (policy === 'deny') return { kind: 'deny', status: 403 }
    for (const provider of providers) {
      const peer = await provider.authenticate(target)
      if (peer !== undefined && peer !== null) return { kind: 'allow', peer }
    }
    if (policy === 'anonymous') return { kind: 'allow', peer: undefined }
    return options.noProvidersDeny === false ? { kind: 'allow', peer: browserPeer } : { kind: 'deny', status: providers.length === 0 ? 503 : 401 }
  }

  return {
    ctx: { get, on, inject },
    get,
    on,
    inject,
    webServer,
    routes,
    upgradeRoutes,
    connection,
    providers,
    peers,
    stats,
    request,
    upgrade,
    listeners,
    isHandled,
    fallback,
    sharedHandler,
  }
}

/** Whether a response object has already been answered (both the real and the fake shape). */
export function isHandled(res) {
  return res.headersSent === true || res.writableEnded === true || res.ended === true
    || res.destroyed === true || res.aborted === true || res.sendCalled === true
}

/**
 * Back-compat surface for harnesses written against the 0.2.0 host.
 *
 * Those tests still drive requests as `server.emit('request', req, res)` and register what
 * the host itself would have answered as `server.on('request', fn)`. The shim maps that
 * EventEmitter-shaped surface onto the 0.2.3 pipeline above, so a harness only has to swap
 * the `new EventEmitter()` + `connection` stub for this pair and keep its assertions.
 *
 * `emit` starts the pipeline synchronously and returns immediately, exactly as
 * `EventEmitter.emit` did: the awaiting helper in each test still settles with
 * `setImmediate`, which drains the microtask and nextTick queues the gate runs on.
 */
export function createHost023Legacy(options = {}) {
  const state = { fallbacks: [], upgradeHandlers: [] }
  const host = createHost023({
    ...options,
    fallback: async (req, res, next) => {
      if (state.fallbacks.length === 0) { await (options.fallback ?? hostDefaultFallback)(req, res); return }
      for (const handler of state.fallbacks) handler(req, res)
      void next
    },
  })
  const server = {
    on(event, fn) {
      if (event === 'request') state.fallbacks.push(fn)
      else if (event === 'upgrade') state.upgradeHandlers.push(fn)
      return server
    },
    once(event, fn) { return server.on(event, fn) },
    off(event, fn) { return server.removeListener(event, fn) },
    removeListener(event, fn) {
      const list = event === 'request' ? state.fallbacks : event === 'upgrade' ? state.upgradeHandlers : []
      const at = list.indexOf(fn)
      if (at >= 0) list.splice(at, 1)
      return server
    },
    removeAllListeners(event) {
      if (event === undefined || event === 'request') state.fallbacks.length = 0
      if (event === undefined || event === 'upgrade') state.upgradeHandlers.length = 0
      return server
    },
    listeners(event) {
      return event === 'request' ? [...state.fallbacks] : event === 'upgrade' ? [...state.upgradeHandlers] : []
    },
    emit(event, ...args) {
      if (event === 'request') void host.request(args[0], args[1])
      else if (event === 'upgrade') void host.upgrade(args[0], args[1], args[2] ?? Buffer.alloc(0))
      else return false
      return true
    },
    address: () => ({ address: '127.0.0.1', port: options.port ?? 3080 }),
    close() {},
  }
  return { ...host, server, state }
}

async function hostDefaultFallback(req, res) {
  res.writeHead(200, { 'content-type': 'text/plain' })
  res.end('original')
}

/**
 * The same surface, but seeded from an 0.2.0-era connection stub.
 *
 * A harness that already wrote `createSharedFetchHandler()` for the old carrier keeps working:
 * its dispatch is lifted into the new host's `/api` handler, and the obsolete members
 * (`authorizeIndex`, `authenticatedUrl`, `requestRejection`) simply stop being consulted.
 */
export function legacyServer(options = {}) {
  // The stub may be handed over lazily (`stub: () => modernConnection`) so a site declared
  // before its stub does not read the binding while it is still in its temporal dead zone.
  const resolveStub = () => (typeof options.stub === 'function' ? options.stub() : options.stub)
  let shared
  const bundle = createHost023Legacy({
    ...options,
    sharedDispatch: async (request, peer) => {
      if (shared === undefined) {
        const stub = resolveStub()
        shared = typeof stub?.createSharedFetchHandler === 'function' ? stub.createSharedFetchHandler('/api') : undefined
      }
      if (shared === undefined) return new Response(JSON.stringify({ error: 'not dispatched' }), { status: 404, headers: { 'content-type': 'application/json' } })
      return shared.fetch(request, peer)
    },
  })
  const server = bundle.server
  server.host = bundle
  return server
}

