/**
 * webauth-live-check.mjs — 在**真实 DSH 0.2.3 实例**上端到端验收移植后的认证网关。
 *
 * 它不复用当前正在运行的面板：在一次性目录里装一个临时 CLI + profile，把本插件从工作树
 * 装进去，用空闲端口起一个 `dsh web`，跑完闸门/登录/mux 代理/按用户隔离的实测，然后拆掉。
 *
 * 用法：
 *   node tests/live/webauth-live-check.mjs [--port 3231] [--version 0.2.3-alpha.3] [--keep] [--skip-install]
 *
 * 退出码：0 = 全部通过；1 = 有失败项（失败项会把状态与响应片段打出来）。
 *
 * Windows 上启动 CLI 需要 `shell: true`（`dsh.cmd` 是批处理垫片），因此每次都会带出
 * DEP0190 警告。判定以脚本自己打印的「通过 N / 失败 N」为准：外层若用 pwsh 的 `2>&1`
 * 观察，这条警告会被当成 NativeCommandError，让包装层的退出码变红而 node 本身仍是 0。
 */
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import WebSocket from 'ws'

const PORT = Number(process.env.WEBAUTH_LIVE_PORT ?? argValue('--port') ?? 3231)
const VERSION = process.env.DSH_VERSION ?? argValue('--version') ?? '0.2.3-alpha.3'
const KEEP = process.argv.includes('--keep')
const SKIP_INSTALL = process.argv.includes('--skip-install')
const REPO = path.resolve(import.meta.dirname, '..', '..')

function argValue(name) {
  const at = process.argv.indexOf(name)
  return at === -1 ? undefined : process.argv[at + 1]
}
function root() {
  // 一次性目录按**运行**归类，不按端口归类：端口只是每次启动的参数，
  // 换端口时若目录也跟着换，`--skip-install` 会指到一个还没装 CLI 的空目录。
  return process.env.WEBAUTH_LIVE_ROOT ?? path.join(os.tmpdir(), 'webauth-live')
}
const BASE = `http://127.0.0.1:${String(PORT)}`
const HOME = path.join(root(), 'home')
const WORK = path.join(root(), 'work')

/**
 * 删掉上轮实例的 profile / 工作目录。
 * 上一台 `--keep` 实例还活着时，Windows 会把它的当前目录锁住（rmSync 直接 EPERM），
 * 报错看起来像脚本坏了 —— 这里有界重试，再把真凶和处置办法点名说清楚。
 */
function wipe(dir) {
  const idle = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500)
  let lastError
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      if (error?.code !== 'EPERM' && error?.code !== 'EBUSY') throw error
      lastError = error
      idle()
    }
  }
  throw new Error(
    `清不掉一次性实例目录 ${dir}：它还被上一台服务器占着（${String(lastError?.code ?? 'EPERM')}）。`
    + '请先停掉上一轮 --keep 留下的进程（例如 Get-NetTCPConnection -LocalPort <旧端口> 找到 PID 后 Stop-Process），'
    + '或换一个 --port 再跑。')
}
const LOG = path.join(root(), 'server.log')

let pass = 0
let fail = 0
const check = (label, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`PASS ${label}`) }
  else { fail += 1; console.log(`FAIL ${label}${detail === '' ? '' : ' — ' + detail}`) }
}

const sh = (command, args, options = {}) => spawnSync(command, args, {
  encoding: 'utf8', shell: process.platform === 'win32', ...options,
})

async function request(pathname, options = {}) {
  const response = await fetch(BASE + pathname, { redirect: 'manual', ...options })
  const text = await response.text()
  return {
    status: response.status,
    text,
    // 少数断言要看响应头（脚本类资源的内容类型与 etag），这里原样带出来，别再为它单开一个函数
    headers: Object.fromEntries(response.headers.entries()),
    location: response.headers.get('location') ?? '',
    cookie: (response.headers.getSetCookie?.() ?? []).map(item => item.split(';')[0]).find(item => item.startsWith('webauth_')),
  }
}

/** 一次 mux 往返：连接、打开 $events、等 ready 帧。返回是否看到宿主的事件流。 */
function probeMux(cookie, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const url = `ws://127.0.0.1:${String(PORT)}/api/remote.mux`
    const socket = new WebSocket(url, { headers: { cookie: cookie ?? '' } })
    const frames = []
    let done = false
    const finish = (ok, detail) => {
      if (done) return
      done = true
      try { socket.close() } catch { /* ignore */ }
      resolve({ ok, detail, frames: frames.length })
    }
    const timer = setTimeout(() => finish(false, `timeout after ${String(frames.length)} frames`), timeoutMs)
    timer.unref?.()
    socket.on('error', error => { clearTimeout(timer); finish(false, String(error.message ?? error)) })
    socket.on('close', () => { if (!done) { clearTimeout(timer); finish(false, 'closed early') } })
    socket.on('message', (data) => {
      const text = data.toString()
      frames.push(text)
      let frame
      try { frame = JSON.parse(text) } catch { return }
      if (frame.type === 'item' && typeof frame.value === 'string' && frame.value.includes('"ready"')) { clearTimeout(timer); finish(true, 'ready frame') ; return }
      if (frame.type === 'item' && frame.value && frame.value.type === 'ready') { clearTimeout(timer); finish(true, 'ready frame') ; return }
      if (frame.type === 'error') { clearTimeout(timer); finish(false, text.slice(0, 200)) ; return }
    })
    socket.on('open', () => {
      socket.send(JSON.stringify({ type: 'open', streamId: 'events-1', endpoint: '$events', payload: { args: {} } }))
    })
  })
}

async function main() {
  // 一次性 CLI 可以复用（装一次要几分钟），但 **profile 与工作目录每轮都重开**：
  // 上一次 `dsh plugin add` 会以 pnpm link 的形式登记来源，换个来源再 add 会撞
  // ERR_PNPM_UNEXPECTED_VIRTUAL，而且插件的账号状态也会串场景。
  // 实例状态**总是**清掉重建：`--keep` 的含义是"跑完把服务器留着方便浏览器验收"，
  // 不是"保留上次的用户表"。否则第二次 --keep 会因为 e2e 用户已存在而假报 409。
  wipe(HOME)
  wipe(WORK)
  fs.mkdirSync(HOME, { recursive: true })
  fs.mkdirSync(WORK, { recursive: true })
  const cliBin = path.join(root(), 'cli', process.platform === 'win32' ? 'node_modules' : 'node_modules', '.bin', process.platform === 'win32' ? 'dsh.cmd' : 'dsh')

  if (!fs.existsSync(cliBin)) {
    console.log(`安装一次性 CLI：@deepseek-ai/dsh@${VERSION} …`)
    const install = sh('npm', ['install', '--prefix', path.join(root(), 'cli'), `@deepseek-ai/dsh@${VERSION}`], { env: { ...process.env, PUPPETEER_SKIP_DOWNLOAD: 'true' } })
    if (install.status !== 0) { console.log(install.stdout ?? ''); console.error(install.stderr ?? ''); throw new Error('CLI 安装失败') }
  }
  const env = { ...process.env, DSH_HOME: HOME, DSH_AUTH_TRUST_PROXY: '', PUPPETEER_SKIP_DOWNLOAD: 'true' }
  console.log(`安装插件 bundle（profile web）…`)
  const add = sh(cliBin, ['plugin', '--profile', 'web', 'add', REPO.replaceAll('\\', '/')], { env, cwd: WORK })
  check('dsh plugin add 成功', add.status === 0, `${add.stdout ?? ''}\n${add.stderr ?? ''}`.slice(0, 600))
  if (add.status !== 0) return

  console.log(`启动 dsh web（端口 ${String(PORT)}）…`)
  // spawn 需要已经打开的 fd 或 'ignore'/'pipe'；WriteStream 在异步打开完成前 fd 为 null。
  const logFd = fs.openSync(LOG, 'w')
  const server = spawn(cliBin, ['web', '--port', String(PORT), '--no-open'], { cwd: WORK, env, detached: process.platform !== 'win32', stdio: ['ignore', logFd, logFd], shell: process.platform === 'win32' })
  const stop = () => {
    try {
      if (process.platform === 'win32') sh('taskkill', ['/PID', String(server.pid), '/T', '/F'])
      else { try { process.kill(-server.pid, 'SIGTERM') } catch { server.kill('SIGTERM') } }
    } catch { /* ignore */ }
  }
  try {
    let up = false
    for (let attempt = 0; attempt < 180; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 1000))
      try {
        // 「已就绪」必须同时满足：登录页 200 **且**引导文件已写出。
        // 路由注册与初始化（建 root、装载用户表）是并行的：只看登录页会在
        // `state.ready` 仍为 false 时通过，于是未登录的页面请求会先拿到 503「初始化中」。
        const probe = await request('/auth/login')
        if (probe.status === 200 && fs.existsSync(path.join(WORK, 'webauth-bootstrap.txt'))) { up = true; break }
      } catch { /* not listening yet */ }
    }
    check('实例已启动并暴露登录页', up, fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').slice(-600) : 'no log')
    if (!up) return

    // ---- 1) 闸门：未登录不得触及任何东西 ----
    const page = await request('/')
    check('未登录页面请求 302 → /auth/login', page.status === 302 && page.location.startsWith('/auth/login'), `status=${String(page.status)} location=${page.location} body=${page.text.slice(0, 160)}`)
    const login = await request('/auth/login')
    check('登录页可匿名访问（200 text/html）', login.status === 200 && /<html/i.test(login.text) && /passkey|通行密钥/i.test(login.text), `status=${String(login.status)} len=${String(login.text.length)}`)
    const coldApi = await request('/api/session/list', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: 'probe', method: 'session/list', payload: { args: {} } }) })
    check('未登录 API → 401（无旁路）', coldApi.status === 401, `status=${String(coldApi.status)} body=${coldApi.text.slice(0, 120)}`)
    // 0.0.3：自助注册与邀请码下线。注册面必须明确 404，而不是 302 或静默放行。
    const registerGet = await request('/auth/register')
    check('未登录 GET /auth/register → 404（注册页已移除）', registerGet.status === 404, `status=${String(registerGet.status)} body=${registerGet.text.slice(0, 120)}`)
    const registerPost = await request('/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'ghost', password: 'ghost-pw-1234', email: '', invite: 'NOPE1234' }) })
    check('POST /auth/register → 404（不再自助建号）', registerPost.status === 404, `status=${String(registerPost.status)}`)
    const guideGet = await request('/auth/register/success')
    check('GET /auth/register/success → 404（引导页随注册下线）', guideGet.status === 404, `status=${String(guideGet.status)}`)
    const inviteGone = await request('/auth/rpc/inviteList', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    check('未登录 inviteList → 401（网关先拦，接口本身也已下线）', inviteGone.status === 401, `status=${String(inviteGone.status)}`)
    // 背景鲸鱼的脚本必须匿名可取：它在 /auth 前缀下，取不到就意味着登录页装饰会在生产环境失明
    const whaleScript = await request('/auth/whale.js')
    check('未登录 GET /auth/whale.js → 200 javascript（登录页装饰匿名可用）',
      whaleScript.status === 200 && /javascript/.test(String(whaleScript.headers['content-type'] ?? '')),
      `status=${String(whaleScript.status)} type=${String(whaleScript.headers['content-type'] ?? '')} bytes=${String(whaleScript.text.length)}`)
    const whaleCached = await request('/auth/whale.js', { headers: { 'if-none-match': String(whaleScript.headers.etag ?? '') } })
    check('鲸鱼脚本二次请求 304（脚本约 260KB，必须靠内容哈希 etag 复用）',
      whaleScript.headers.etag !== undefined && whaleCached.status === 304,
      `etag=${String(whaleScript.headers.etag ?? '(none)')} status=${String(whaleCached.status)}`)
    // 判据必须与来源无关：本脚本走 127.0.0.1（IP 字面量不能当 RP ID），通行密钥不可用时
    // 脚注放的是地址警示而不是"也可以用通行密钥"那句；语言还会随请求头切 zh / en。
    // 所以只钉三件在任何来源都成立的事：没有注册入口、旧的「访问受保护」断言式文案已撤、
    // 提示改放进分隔线下方的 .foot 里。
    check('登录页不再含注册入口（旧断言文案已撤，提示改放 .foot）',
      !login.text.includes('/auth/register')
      && !login.text.includes('访问受保护')
      && login.text.includes('class="foot'),
      `status=${String(login.status)} hasFoot=${String(login.text.includes('class="foot'))} claim=${String(login.text.includes('访问受保护'))}`)

    // ---- 2) 引导管理员 + 登录 ----
    const bootstrapPath = path.join(WORK, 'webauth-bootstrap.txt')
    let bootstrap = ''
    for (let attempt = 0; attempt < 20 && bootstrap === ''; attempt += 1) {
      if (fs.existsSync(bootstrapPath)) bootstrap = fs.readFileSync(bootstrapPath, 'utf8')
      else await new Promise(resolve => setTimeout(resolve, 500))
    }
    const password = /密码:\s+(\S+)/.exec(bootstrap)?.[1]
    check('引导文件写出 root 随机密码（0.0.5 起引导账号名为 root）', password !== undefined, bootstrap.slice(0, 200))
    check('引导文件里的账号名是 root', /用户名:\s*root/.test(bootstrap), bootstrap.slice(0, 120))
    if (password === undefined) return
    const signed = await request('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'root', password }) })
    check('管理员登录成功并签发会话 Cookie', signed.status === 200 && signed.cookie !== undefined, `status=${String(signed.status)} body=${signed.text.slice(0, 160)}`)
    if (signed.cookie === undefined) return
    const cookie = signed.cookie

    // ---- 3) 登录后：宿主路由必须真的可达（证明凭据校验器准入生效） ----
    const home = await request('/', { headers: { cookie } })
    check('登录后 GET / 由宿主返回 index.html（200）', home.status === 200 && /<html/i.test(home.text), `status=${String(home.status)} len=${String(home.text.length)}`)
    check('index 里注入了本插件的客户端模块', home.text.includes('@jie2gg/dsh-plugin-webauth'), '缺少模块 id')
    // 0.0.4：分享能力下线——已登录管理员调用旧的分享接口必须得到「未知方法」404。
    const shareGone = await request('/auth/rpc/shareOwn', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' })
    // 错误文案按请求语言渲染（离线替身钉住 zh-CN，真实宿主缺省 en），
    // 因此断言状态码 + 下线信号 + 不泄露密钥材料，而不是某一种语言的措辞。
    const shareGoneBody = shareGone.text.slice(0, 120)
    let shareGoneJson = {}
    try { shareGoneJson = JSON.parse(shareGone.text) } catch { /* 非 JSON 时保留空对象 */ }
    check('管理员 shareOwn → 404（分享已下线）',
      shareGone.status === 404 && ['未知方法', 'Unknown method'].includes(shareGoneJson.error),
      `status=${String(shareGone.status)} body=${shareGoneBody}`)
    check('404 响应不含密钥材料与内部实现细节',
      !shareGoneBody.includes('sk-') && !shareGoneBody.includes('sealed') && !shareGoneBody.includes('wrappedDek'),
      shareGoneBody)
    const me = await request('/auth/rpc/me', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' })
    check('本插件自有 RPC 可用（me → admin）', me.status === 200 && JSON.parse(me.text).me?.role === 'admin', `status=${String(me.status)} body=${me.text.slice(0, 160)}`)

    // ---- 4) mux 直播通道：经本插件代理，仍能握手 ----
    const mux = await probeMux(cookie)
    check('mux 升级经代理可用（收到 $events ready 帧）', mux.ok, `${mux.detail} frames=${String(mux.frames)}`)
    const muxAnonymous = await probeMux(undefined, 4000)
    check('未登录 mux 升级被拒绝', !muxAnonymous.ok, `frames=${String(muxAnonymous.frames)}`)

    // ---- 5) 按用户隔离：普通用户能列自己的会话，不能写部署级能力 ----
    const created = await request('/auth/rpc/createUser', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ username: 'liveuser', password: 'Live-User-123', role: 'user' }) })
    check('管理员创建普通用户', created.status === 200, `status=${String(created.status)} body=${created.text.slice(0, 160)}`)
    const asUser = await request('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'liveuser', password: 'Live-User-123' }) })
    check('普通用户登录成功', asUser.status === 200 && asUser.cookie !== undefined, `status=${String(asUser.status)}`)
    if (asUser.cookie !== undefined) {
      const listUser = await request('/api/session/list', { method: 'POST', headers: { cookie: asUser.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: 'iso', method: 'session/list', payload: { args: {} } }) })
      check('普通用户可读自己的会话列表（200，已投影）', listUser.status === 200, `status=${String(listUser.status)} body=${listUser.text.slice(0, 160)}`)
      const presetCreate = await request('/api/agentPresets/save', { method: 'POST', headers: { cookie: asUser.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: 'iso2', method: 'agentPresets/save', payload: { args: { id: 'live-probe', definition: {} } } }) })
      check('普通用户写入被策略拦住（403，而非 500/401）', presetCreate.status === 403 || presetCreate.status === 404, `status=${String(presetCreate.status)} body=${presetCreate.text.slice(0, 160)}`)
      const adminRpc = await request('/auth/rpc/listUsers', { method: 'POST', headers: { cookie: asUser.cookie, 'content-type': 'application/json' }, body: '{}' })
      check('普通用户不得列全体用户（403）', adminRpc.status === 403, `status=${String(adminRpc.status)}`)
    }

    // ---- 6) 登出后重新关门 ----
    const out = await request('/auth/logout', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' })
    check('登出成功', out.status === 200, `status=${String(out.status)}`)
    const again = await request('/', { headers: { cookie } })
    check('登出后旧 Cookie 失效（302 回登录页）', again.status === 302, `status=${String(again.status)}`)

    const serverLog = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8') : ''
    check('宿主日志无 fail-closed / 不支持宿主告警', !/不支持的 DSH 宿主|认证网关未启用|fail-closed/.test(serverLog), (serverLog.match(/.*(不支持|fail-closed|网关未启用).*/g) ?? []).slice(0, 3).join(' | '))
    check('宿主日志无未捕获异常', !/TypeError|ReferenceError|UnhandledPromiseRejection/.test(serverLog), (serverLog.match(/.*(TypeError|ReferenceError|Unhandled).*/g) ?? []).slice(0, 3).join(' | '))
  } finally {
    if (KEEP) console.log(`保留实例：--keep，端口 ${String(PORT)}，日志 ${LOG}（Ctrl-C 前可自行浏览）`)
    else stop()
    try { fs.closeSync(logFd) } catch { /* ignore */ }
  }
}

await main()
console.log(`\n通过 ${String(pass)} / 失败 ${String(fail)}`)
process.exit(fail === 0 ? 0 : 1)
