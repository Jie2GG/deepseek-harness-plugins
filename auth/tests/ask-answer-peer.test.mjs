/**
 * ask-answer-peer.test.mjs — 提问 / 审批应答必须以「宿主为准许该连接准入的 Peer」派发。
 *
 * 钉住的契约（DSH 0.2.3 宿主 `packages/api/gateway/src/index.ts` 对 `$events/result` 的硬要求）：
 *   1. 一次应答只有来自**持有该事件流的同一个 Peer 对象**才被接受，否则
 *      `gateway/interactions-forbidden`（"Remote event result belongs to another Peer"）；
 *   2. 宿主给一次连接选 Peer 走的是**凭据校验器链**（按登记顺序取第一个 live peer）：基线 bundle 的
 *      `host-authentication-token` 比本插件先登记，浏览器只要用过 `?token=` 入口 URL，它的
 *      `dsh-auth-*` Cookie 就先命中 → **事件流的属主是宿主自己的浏览器 Peer，不是本插件自铸的 ownerPeer**；
 *   3. 应答被宿主拒收时客户端会**中止 `$events` generation**（`client/api/gateway` 的 remote-events：
 *      应答 RPC 非 ok 即 throw）→ 界面就是用户报的「提交回答 → 断线重新连接 → 回答丢失」；
 *   4. 同一个登录开着多条连接（两条标签页，各自被不同提供者准入）时，应答要用**正在作答那条连接**的 Peer，
 *      靠 `clientId` 认领；`clientId` 是偏好而不是条件（Issue #2 就是把认领当成了硬要求）。
 *
 * 场景跑真实的 http + ws：宿主 mux、本插件的透明代理、浏览器三条链路都在，
 * 因此 `tests/helpers/host023.mjs` 那套不校验 Peer 身份的替身锁不住的东西，这里锁得住。
 *
 * @module tests/ask-answer-peer
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import { createModernGateway } from '../lib/modern-gateway.js'

const SESSION = 'sess-1'
const EVENT_ID = 'ev-q1'
const ADMIN = { username: 'root', role: 'admin' }

/**
 * 搭一套「宿主 + 本插件网关 + 载波」，返回一个 `connect()`：每次开一条真实的浏览器 mux 连接。
 * @param options.hostToken 浏览器是否还留着宿主自己的 `dsh-auth-*` Cookie（`?token=` 入口 URL 的结果）。
 * @param options.cancelOnAccept 宿主接受一次应答后是否立刻回推 `cancel` 帧。真实宿主会推，但推 reaching
 *   本插件的代理要排一次队 —— `cancelOnAccept: false` 就是钉住"两条连接的相关性都还持有这个 eventId"
 *   那个窗口，用来验证应答认领的是**正在作答那条连接**的 Peer，而不是最先命中的那条。
 */
async function scenario({ hostToken = true, cancelOnAccept = true } = {}) {
  /** 宿主基线 token 插件为浏览器铸造的共享 Peer（命中时事件流的属主就是它）。 */
  const hostPeer = { id: 'peer-host-browser', principal: { kind: 'owner' }, signal: { aborted: false } }
  /** 本插件 `index.ts` 为登录用户铸造的进程内 Peer。 */
  const ownerPeer = { id: 'peer-auth-owner', principal: { kind: 'owner' }, signal: { aborted: false } }

  /** 凭据校验器链：token 提供者先登记（bundle 顺序），本插件后登记。 */
  const providers = [{
    authenticate: (request) => (String(request.headers?.cookie ?? '').includes('dsh-auth-') ? hostPeer : undefined),
  }]
  const authenticate = (request) => {
    for (const provider of providers) {
      const peer = provider.authenticate(request)
      if (peer !== undefined && !peer.signal.aborted) return peer
    }
    return undefined
  }

  const host = { streams: new Map(), answers: [], rejected: [], opened: [] }
  let nextClientId = 0

  // ===== 宿主 mux：每条 $events 流绑定「本次升级被准入的那个 Peer」 =====
  const hostMux = new WebSocketServer({ noServer: true })
  const hostServer = http.createServer((req, res) => { res.writeHead(404); res.end() })
  hostServer.on('upgrade', (req, socket, head) => {
    const peer = authenticate(req)
    if (peer === undefined) { socket.end('HTTP/1.1 401 Forbidden\r\n\r\n'); return }
    hostMux.handleUpgrade(req, socket, head, (ws) => {
      ws.on('message', (data) => {
        const frame = JSON.parse(data.toString())
        if (frame.type !== 'open') { host.opened.push(`${frame.type} ${String(frame.streamId)}`); return }
        host.opened.push(`${frame.endpoint}@${peer.id}`)
        if (frame.endpoint !== '$events') return
        const clientId = `client-${String(++nextClientId)}`
        host.streams.set(clientId, { peer, ws, streamId: frame.streamId })
        const send = (value) => ws.send(JSON.stringify({ type: 'item', streamId: frame.streamId, value }))
        send({ type: 'ready', clientId, host: { home: 'D:/fake' } })
        // 宿主的事件流属主 Peer 一律收到可作答的 waterfall（0.2.3：只有 owner 流收得到）。
        send({
          type: 'waterfall', event: 'user-questions/request', eventId: EVENT_ID, agentId: SESSION,
          request: { questions: [{ id: 'q1', question: '要哪种格式？' }], wait: { callId: 'call-1', timed: true } },
        })
      })
    })
  })

  // ===== 本插件网关（真实代码） =====
  const webServer = { protocol: 'http:', getOrigin: () => `http://127.0.0.1:${String(hostPort)}`, register: () => () => {} }
  const connection = {
    browserPeer: ownerPeer,
    createPeer: () => ownerPeer,
    authentication: { register: (provider) => { providers.push(provider); return async () => {} } },
    createSharedFetchHandler: () => ({
      requestBodyMode: () => 'buffered',
      fetch: async (request, peer) => {
        const body = await request.json()
        const json = (payload) => new Response(JSON.stringify({ type: 'server-response', rpcId: body.rpcId ?? 'x', ...payload }),
          { status: 200, headers: { 'content-type': 'application/json' } })
        if (new URL(request.url).pathname !== '/api/$events/result') return json({ result: { ok: true, value: {} } })
        const args = body.payload.args
        const record = { peer: peer.id, clientId: args.clientId, eventId: args.eventId, outcome: args.outcome.kind }
        const stream = host.streams.get(args.clientId)
        // 宿主的第一道判定：应答者必须就是持有该事件流的那个 Peer 对象。
        if (stream === undefined || stream.peer !== peer) {
          host.rejected.push(record)
          return json({ result: { ok: false, error: { code: 'gateway/interactions-forbidden', message: 'Remote event result belongs to another Peer', details: { endpoint: '$events/result' } } } })
        }
        host.answers.push(record)
        if (cancelOnAccept) {
          stream.ws.send(JSON.stringify({ type: 'item', streamId: stream.streamId, value: { type: 'cancel', eventId: args.eventId } }))
        }
        return json({ result: { ok: true } })
      },
    }),
  }
  const effects = []
  const ctx = {
    get: (name) => (name === 'connection' ? connection : name === 'webServer' ? webServer : undefined),
    effect: (cleanup) => { effects.push(cleanup); return () => {} },
    provide: () => {},
  }
  const gateway = createModernGateway(ctx, {
    ready: Promise.resolve(),
    user: () => ADMIN,
    principal: () => ADMIN,
    peer: () => ownerPeer,
    loginKey: () => 'login-root',
    session: (id) => (id === SESSION ? ADMIN.username : 'bob'),
    workspace: () => ADMIN.username,
    sessionExists: async () => true,
    claimSession: async () => {},
    claimWorkspace: async () => {},
  })
  // 与 `index.ts` 一致：本插件的会话 Cookie 也是宿主的准入凭据（登记顺序在基线 token 之后）。
  connection.authentication.register({
    authenticate: (request) => (String(request.headers?.cookie ?? '').includes('auth_test=') ? ownerPeer : undefined),
  })

  // ===== 载波：浏览器真正连的那台（POST 走 handleHttp，升级走 handleUpgrade 并带上宿主的 admittedPeer） =====
  const carrier = http.createServer(async (req, res) => {
    if (req.method === 'POST') { await gateway.handleHttp(req, res, () => { res.writeHead(404); res.end() }); return }
    res.writeHead(404); res.end()
  })
  carrier.on('upgrade', (req, socket, head) => {
    const admitted = authenticate(req)
    // 0.2.3 的 `webserver/upgrade` 是五元：宿主先准入，再把 admittedPeer 与 next 一起交给监听器。
    gateway.handleUpgrade(req, socket, head, () => { socket.destroy() }, admitted)
  })
  const hostPort = await listen(hostServer)
  const carrierPort = await listen(carrier)
  const sockets = []

  /** 开一条真实的浏览器 mux 连接，等到问题（waterfall）送达。 */
  async function connect({ token = hostToken, withAdmittedPeer = true } = {}) {
    const cookie = ['auth_test=cookie-root', ...(token ? ['dsh-auth-fake=fake-host-token'] : [])].join('; ')
    if (!withAdmittedPeer) {
      // 旧宿主签名：不给第 4 元 → 网关必须退回本插件自铸的 Peer，而不是把应答判死。
      carrier.removeAllListeners('upgrade')
      carrier.on('upgrade', (req, socket, head) => { gateway.handleUpgrade(req, socket, head, () => { socket.destroy() }) })
    }
    const browser = new WebSocket(`ws://127.0.0.1:${carrierPort}/api/remote.mux`, { headers: { cookie } })
    sockets.push(browser)
    const frames = []
    browser.on('message', (data) => { frames.push(JSON.parse(data.toString())) })
    await new Promise((resolve, reject) => {
      browser.on('open', resolve)
      browser.on('error', reject)
    })
    const streamId = `b-events-${String(sockets.length)}`
    browser.send(JSON.stringify({ type: 'open', streamId, endpoint: '$events', payload: { args: {} } }))
    await until(() => frames.some(f => f.value?.type === 'waterfall' || f.value?.type === 'ready'))
    const ready = frames.find(f => f.value?.type === 'ready')
    const waterfall = frames.find(f => f.value?.type === 'waterfall')
    return {
      frames,
      clientId: ready?.value?.clientId ?? '',
      delivered: waterfall !== undefined,
      agentId: waterfall?.value?.agentId,
      /** 提交一次回答：真实客户端就是把这个 clientId + eventId POST 到 `/api/$events/result` 的。 */
      answer: async (eventId = EVENT_ID, outcome = { kind: 'result', value: { answers: [{ id: 'q1', selected: ['JSON'] }] } }, clientId = undefined) => {
        const response = await fetch(`http://127.0.0.1:${carrierPort}/api/$events/result`, {
          method: 'POST',
          headers: { cookie, 'content-type': 'application/json', host: `127.0.0.1:${carrierPort}` },
          body: JSON.stringify({ type: 'client-request', rpcId: 'rpc-' + eventId, method: '$events/result',
            payload: { args: { clientId: clientId ?? ready?.value?.clientId, eventId, outcome } } }),
        })
        return { status: response.status, envelope: await response.json() }
      },
    }
  }

  const close = async () => {
    for (const socket of sockets) { try { socket.close() } catch { /* ignore */ } }
    for (const dispose of effects) { try { await dispose?.() } catch { /* ignore */ } }
    await new Promise(resolve => carrier.close(resolve))
    await new Promise(resolve => hostServer.close(resolve))
  }

  return { connect, close, host, hostPeerId: hostPeer.id, ownerPeerId: ownerPeer.id }
}

function listen(server) {
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
}
async function until(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  return predicate()
}

test('浏览器带宿主 token Cookie（`?token=` 入口的常态）：应答被宿主接受，且派发用的是宿主准入的 Peer', async () => {
  const scene = await scenario({ hostToken: true })
  try {
    const tab = await scene.connect()
    assert.equal(tab.delivered, true, '问题必须送达浏览器')
    assert.equal(tab.agentId, SESSION)
    const { status, envelope } = await tab.answer()
    assert.equal(status, 200)
    assert.equal(envelope.result.ok, true, `宿主必须接受这次应答，实际 ${JSON.stringify(envelope.result.error ?? null)}`)
    assert.deepEqual(scene.host.answers.map(a => a.peer), [scene.hostPeerId],
      '应答必须用宿主为这条连接准入的 Peer，而不是插件自铸的 ownerPeer')
    // 客户端语义：应答 ok ⇒ 不会中止 $events generation ⇒ 不出现「断线重新连接」。
    assert.equal(scene.host.rejected.length, 0, '不该有任何应答被宿主拒收')
  } finally { await scene.close() }
})

test('只有插件 Cookie 时保持原行为：应答以本插件铸造的 Peer 派发并被接受', async () => {
  const scene = await scenario({ hostToken: false })
  try {
    const tab = await scene.connect()
    assert.equal(tab.delivered, true)
    const { envelope } = await tab.answer()
    assert.equal(envelope.result.ok, true)
    assert.equal(scene.host.answers[0].peer, scene.ownerPeerId)
  } finally { await scene.close() }
})

test('旧宿主不给 admittedPeer（升级签名少一员）时退回插件自有 Peer，绝不因缺参而拒答', async () => {
  const scene = await scenario({ hostToken: false })
  try {
    const tab = await scene.connect({ withAdmittedPeer: false })
    assert.equal(tab.delivered, true)
    const { envelope } = await tab.answer()
    assert.equal(envelope.result.ok, true)
    assert.equal(scene.host.answers[0].peer, scene.ownerPeerId)
  } finally { await scene.close() }
})

test('严格相关性没有被放宽：未被投递过的 eventId 仍 403，且一个字节都不触达宿主', async () => {
  const scene = await scenario({ hostToken: true })
  try {
    const tab = await scene.connect()
    const missed = await tab.answer('ev-never-delivered')
    assert.equal(missed.status, 403, '无形状退档：拿不出被投递过的 eventId 就拒绝')
    const good = await tab.answer()
    assert.equal(good.envelope.result.ok, true)
    assert.equal(scene.host.rejected.length, 0)
  } finally { await scene.close() }
})

test('同一登录两条连接被不同提供者准入时，各用自己的 Peer 作答（clientId 是认领而不是条件）', async () => {
  // 宿主还没把 cancel 推到代理（两条相关性都还持有这个 eventId）时，最先命中的那条不一定就是正在作答的
  // 那条：只有按 clientId 认领，第二条连接的应答才会落在它自己的 Peer 上。
  const scene = await scenario({ hostToken: true, cancelOnAccept: false })
  try {
    const withToken = await scene.connect({ token: true })
    const pluginOnly = await scene.connect({ token: false })
    assert.equal(withToken.delivered && pluginOnly.delivered, true, '宿主会把可作答的 waterfall 投给每条 owner 事件流')
    assert.notEqual(withToken.clientId, pluginOnly.clientId)
    const first = await withToken.answer(EVENT_ID, { kind: 'result', value: { answers: [{ id: 'q1', selected: ['JSON'] }] } })
    assert.equal(first.envelope.result.ok, true)
    const second = await pluginOnly.answer(EVENT_ID, { kind: 'next' })
    assert.equal(second.envelope.result.ok, true,
      `第二条连接的代答也必须答得出去，实际 ${JSON.stringify(second.envelope.result.error ?? null)}`)
    // 反证这条断言不是空跑：若代理按"最先持有该 eventId 的相关性"派发，第二答会用上第一条连接的 hostPeer，
    // 宿主就以 belongs to another Peer 拒收 —— 那正是多标签页下"又一次提交 → 又一次重连"的成因。
    assert.deepEqual(scene.host.answers.map(a => a.peer), [scene.hostPeerId, scene.ownerPeerId],
      '两条连接各自被宿主准入成不同 Peer，应答必须分别照各自的 Peer 派发')
    assert.equal(scene.host.rejected.length, 0)
  } finally { await scene.close() }
})

test('代答被隐藏的接收方（outcome=next）同样受「同主 Peer」判定约束', async () => {
  const scene = await scenario({ hostToken: true })
  try {
    const tab = await scene.connect()
    const { envelope } = await tab.answer(EVENT_ID, { kind: 'next' })
    assert.equal(envelope.result.ok, true)
    assert.deepEqual(scene.host.answers.map(a => a.peer), [scene.hostPeerId])
  } finally { await scene.close() }
})
