#!/usr/bin/env node
/**
 * 测试环境生命周期管理（仓库级工具：不是插件、不参与安装与发版）。
 *
 * 边界是用户指定的，任何命令都不许越界：
 * - 测试 DSH 本体：默认 `/data/bin/deepseek-harness`（`DSH_TEST_CHECKOUT` 覆盖；只从这里启动进程、读版本）
 * - 测试 DSH Home：默认 `/data/data/home-test`（`DSH_TEST_HOME` 覆盖；profile、会话、凭据、日志都归它）
 * 本脚本自己的状态文件（PID 与它自己的日志）默认收进仓库内的 `.test-env/`（`DSH_TEST_STATE` 覆盖），不散落、不进版本库。
 *
 * 为什么非要专门守这条线：这台机器**会话级**的 `DSH_HOME` 往往指向开发者自己的 home（本机即
 * `/data/data/home`）。少设一次，插件就装进了真实 home 的 profile、起的也是真实实例 —— 那正是被禁止的
 * 越界。所以每个子进程都显式把 `DSH_HOME` 覆盖成测试 home，并抹掉从当前会话继承来的 `DSH_PROFILE` /
 * `DSH_PROFILE_DIR`；`doctor` 把这几个值摊开显示，别等装错了才发现。
 *
 * 用法：`node scripts/dsh-test-env.mjs <命令> [参数]`（命令清单见 `help`）。
 *
 * 注意：`install` 之前插件自己必须先构建（本仓库只声明 `prepack`、`lib/` 不入库），
 * 也就是先在插件目录里 `pnpm install && pnpm run build`。本脚本不代跑插件构建。
 *
 * @module scripts/dsh-test-env
 */

import { spawn, spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

// 仓库根：用来定位插件目录，也是脚本状态目录的父级（状态收进仓库内的 .test-env/）。
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// 测试环境三要素从环境变量取，默认收敛到本机 Linux 测试环境（这是仓库级工具，不是插件、不参与安装发版）。
const CHECKOUT = process.env.DSH_TEST_CHECKOUT ?? '/data/bin/deepseek-harness'
const HOME = process.env.DSH_TEST_HOME ?? '/data/data/home-test'
const TEST_ROOT = process.env.DSH_TEST_STATE ?? join(REPO, '.test-env')
const CLI = join(CHECKOUT, 'apps', 'cli', 'src', 'bin.ts')
const LOG = join(TEST_ROOT, 'test-env.log')
const PID_FILE = join(TEST_ROOT, 'test-env.pid')
/** 状态文件按 profile + 端口分开：同一套测试 home 可以同时跑多个 profile，共用一个 PID 文件
 * 会让 `stop` 抹掉不相干那一份的记录（实测：停掉对照实例后，正式实例就没法用 stop 停了）。 */
const pidFile = () => join(TEST_ROOT, `test-env.${profile}.${String(port)}.pid`)

const DEFAULT_PORT = 3081
const DEFAULT_PROFILE = 'web'
const DEFAULT_WAIT_S = 120

/* ---------------------------------------------------------------- 参数 */

const argv = process.argv.slice(2)
const command = argv[0] ?? 'help'
/** @type {Record<string, string | boolean>} */
const flags = {}
/** @type {string[]} */
const positional = []
const FLAG_VALUE = new Set(['--port', '--profile', '--wait', '-n'])
/** `--patch <file>` 可以重复给：验收时要临时叠一层覆盖就用它。 */
const patches = []
/** `--host` 只给一个（DSH 拒绝通配地址，要的是某个本机接口的具体地址）；`--trusted-host` 可重复。 */
const hosts = []
const trustedHosts = []
for (let i = 1; i < argv.length; i += 1) {
  const item = argv[i] ?? ''
  if (item === '--patch') {
    const value = argv[i + 1] ?? ''
    if (value.length === 0) die('--patch 需要一个文件路径')
    patches.push(resolve(value))
    i += 1
    continue
  }
  if (item === '--host' || item === '--trusted-host') {
    const value = argv[i + 1] ?? ''
    if (value.length === 0) die(`${item} 需要一个值`)
    ;(item === '--host' ? hosts : trustedHosts).push(value)
    i += 1
    continue
  }
  if (FLAG_VALUE.has(item)) {
    const key = item === '-n' ? 'n' : item.slice(2)
    flags[key] = argv[i + 1] ?? ''
    i += 1
  } else if (item.startsWith('--')) {
    flags[item.slice(2)] = true
  } else {
    positional.push(item)
  }
}
const positive = (value, fallback) => {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}
const port = positive(flags.port, DEFAULT_PORT)
const profile = typeof flags.profile === 'string' && flags.profile.length > 0 ? flags.profile : DEFAULT_PROFILE
const waitMs = positive(flags.wait, DEFAULT_WAIT_S) * 1000
if (hosts.length > 1) die('--host 只给一个：DSH 要的是某个本机接口的具体地址，不接受通配')
/** 探测端口用绑定的那个地址；没给 --host 就还是回环。 */
const bindHost = hosts.length > 0 ? (hosts[0] ?? '') : '127.0.0.1'

/* ---------------------------------------------------------------- 工具 */

const say = (message) => process.stdout.write(`${message}\n`)
const die = (message) => {
  process.stderr.write(`dsh-test-env: ${message}\n`)
  process.exit(1)
}
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** 边界守卫：脚本自己要写的东西必须落在测试根下面；顺手把状态目录建出来（默认仓库内的 .test-env/）。 */
const requireInside = (target) => {
  const abs = resolve(target)
  if (abs !== TEST_ROOT && !abs.startsWith(`${TEST_ROOT}${sep}`)) die(`越界：${abs} 不在 ${TEST_ROOT} 下`)
  mkdirSync(TEST_ROOT, { recursive: true })
  return abs
}

/** 每个子进程共用的环境：DSH_HOME 覆盖成测试 home，会话继承来的 profile 线索抹掉。 */
const testEnv = () => {
  const env = { ...process.env, DSH_HOME: HOME, NO_COLOR: '1' }
  delete env.DSH_PROFILE
  delete env.DSH_PROFILE_DIR
  return env
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}
const text = (file) => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

const logTail = (lines) => {
  if (!existsSync(LOG)) return `（还没有日志：${LOG}）`
  const all = text(LOG).split(/\r?\n/u).filter((line) => line.length > 0)
  return all.slice(Math.max(0, all.length - lines)).join('\n')
}

/** 日志当前的字节数：用它划出"这一次启动之后新写的部分"。 */
const logBytes = () => {
  try {
    return statSync(LOG).size
  } catch {
    return 0
  }
}

/** 只在给定偏移之后的日志里找 URL 与绑定地址——每次启动都发**新 token**，
 * 念到上一次那行就等于给了一个必然 401 的链接（实测踩过）。 */
const from = (offset) => {
  try {
    const fd = openSync(LOG, 'r')
    const size = statSync(LOG).size
    const buffer = Buffer.alloc(Math.max(0, size - offset))
    readSync(fd, buffer, 0, buffer.length, offset)
    closeSync(fd)
    return buffer.toString('utf8')
  } catch {
    return ''
  }
}

/** 从日志里捞最后一条**属于当前端口**的 `dsh web: http://…?token=…`。
 * 不按端口过滤就会念到别的实例那一行（同时跑对照实例时撞上了）。 */
const urlFromLog = () => {
  const found = [...text(LOG).matchAll(/dsh web: (https?:\/\/\S+)/gu)]
    .map((match) => match[1] ?? '')
    .filter((candidate) => candidate.includes(`:${String(port)}/`))
  return found.length > 0 ? found[found.length - 1] ?? null : null
}

/** 实例实际绑在哪个地址上：`--host` 没给时，只能从日志里那句 "listening on <地址>" 反读
 （绑了网卡地址的实例就不再监听回环，只探 127.0.0.1 会把它误报成"没在跑"，实测踩过）。 */
const boundHostFromLog = () => {
  const matches = [...text(LOG).matchAll(/dsh web: listening on (\S+) over/gu)]
  return matches.length > 0 ? matches[matches.length - 1]?.[1] ?? null : null
}

/** 探活要试的地址集合：回环、本次指定的 --host、日志里那句实际绑定地址。 */
const probeHosts = () => [...new Set(['127.0.0.1', bindHost, boundHostFromLog() ?? ''])].filter((host) => host.length > 0)

const probeOnce = (host) => new Promise((done) => {
  const socket = net.connect({ host, port })
  const finish = (value) => {
    socket.destroy()
    done(value)
  }
  socket.setTimeout(800, () => finish(false))
  socket.once('error', () => finish(false))
  socket.once('connect', () => finish(true))
})

const listening = async () => {
  for (const host of probeHosts()) {
    if (await probeOnce(host)) return true
  }
  return false
}

const readPid = () => {
  const raw = Number(text(pidFile()).trim())
  return Number.isInteger(raw) && raw > 0 ? raw : 0
}
const alive = (pid) => {
  if (pid === 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const profiles = () => {
  const dir = join(HOME, 'profiles')
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
}

/** 这个 profile 里装着的本仓库插件（只认 `@jie2gg/` 前缀，别的一概不列）。 */
const installedMine = (name) => {
  const bundles = readJson(join(HOME, 'profiles', name, 'package.json'))?.dsh?.profile?.bundles
  return Array.isArray(bundles) ? bundles.filter((item) => typeof item === 'string' && item.startsWith('@jie2gg/')) : []
}

const gitDescribe = () => {
  const result = spawnSync('git', ['-C', CHECKOUT, 'describe', '--tags', '--always'], { encoding: 'utf8', windowsHide: true })
  return result.status === 0 ? result.stdout.trim() : '（git 读不到）'
}

/** 把参数原样交给测试检出里的 CLI；环境按 testEnv() 覆盖，输出直接透给用户。 */
const cliForward = (args, label) => {
  if (!existsSync(CLI)) die(`测试检出里没有 CLI 入口：${CLI}`)
  say(`$ node --import tsx/esm apps/cli/src/bin.ts ${args.join(' ')}`)
  say(`  cwd=${CHECKOUT}  DSH_HOME=${HOME}`)
  const result = spawnSync(process.execPath, ['--import', 'tsx/esm', CLI, ...args], {
    cwd: CHECKOUT,
    env: testEnv(),
    stdio: 'inherit',
    windowsHide: true,
  })
  if (result.error !== undefined) die(`${label} 起不来：${result.error.message}`)
  if (result.status !== 0) die(`${label} 退出码 ${String(result.status)}`)
  say(`${label}: 完成`)
}

/* ---------------------------------------------------------------- 命令 */
// 这些箭头函数都在文件底部 switch 之前定义完，所以互相引用没问题。

const cmdDoctor = async () => {
  say(`dsh-test-env doctor —— 只读核对，不改任何东西`)
  for (const [label, path, required] of [
    ['测试根', TEST_ROOT, true],
    ['测试 DSH 本体', CHECKOUT, true],
    ['测试 DSH Home', HOME, true],
    ['CLI 入口', CLI, true],
    ['tsx（启动要用）', join(CHECKOUT, 'node_modules', 'tsx'), true],
    ['本脚本日志', LOG, false],
    ['本 profile 的 PID 文件', pidFile(), false],
  ]) {
    const present = existsSync(path)
    say(`  ${present ? 'OK  ' : required ? 'FAIL' : '--  '} ${label.padEnd(18)} ${path}`)
  }
  const dsh = readJson(join(CHECKOUT, 'packages', 'bundle', 'web-app', 'package.json'))?.version
  const cordis = readJson(join(CHECKOUT, 'node_modules', '@deepseek-ai', 'cordis', 'package.json'))?.version
    ?? readJson(join(CHECKOUT, 'apps', 'web', 'node_modules', '@deepseek-ai', 'cordis', 'package.json'))?.version
  say(`  测试检出：dsh ${String(dsh ?? '未知')}（${gitDescribe()}）/ cordis ${String(cordis ?? '未知')}`)
  say(`  运行时：  ${process.execPath}（node ${process.version}）`)
  const found = profiles()
  say(`  测试 home 的 profile：${found.length > 0 ? found.join(', ') : '（还没有，首次 dsh plugin add 会建）'}`)
  for (const name of found) {
    const mine = installedMine(name)
    if (mine.length > 0) say(`    ${name}: ${mine.join(', ')}`)
  }
  say(`  端口 ${String(port)}：${await listening() ? '已有人监听（测试实例大概在跑）' : '空闲'}`)
  say(`  本脚本会用的环境：DSH_HOME=${HOME}  profile=${profile}  端口=${String(port)}`)
  const ambient = process.env.DSH_HOME
  say(`  当前会话的 DSH_HOME=${String(ambient ?? '（未设）')}，DSH_PROFILE_DIR=${String(process.env.DSH_PROFILE_DIR ?? '（未设）')}`)
  if (ambient === undefined || resolve(ambient) !== resolve(HOME)) {
    say('  WARN  会话的 DSH_HOME 不是测试 home（那是别的环境，通常是开发者自己的）。'
      + '本脚本已在每个子进程里覆盖成测试 home；但**手动**敲 `dsh …` 时必须自己带上，否则会越界。')
  }
}

const cmdStatus = async () => {
  const pid = readPid()
  const up = await listening()
  say(`dsh-test-env status（端口 ${String(port)} / profile ${profile}）`)
  say(`  进程：   ${up ? '在跑' : '没在跑'}`
    + (pid > 0 ? `；PID 文件记的是 ${String(pid)}，${alive(pid) ? '还活着' : '已经不在了'}` : '；没有 PID 文件（不是本脚本起的）'))
  if (up) say(`  访问：   ${urlFromLog() ?? `http://127.0.0.1:${String(port)}`}`)
  const found = profiles()
  say(`  profile：${found.length > 0 ? found.join(', ') : '（没有）'}`)
  const mine = installedMine(profile)
  say(`  ${profile} 里装的本仓库插件：${mine.length > 0 ? mine.join(', ') : '（没有）'}`)
  const tail = logTail(3)
  if (tail.length > 0) say(`  日志末尾：\n${tail.split('\n').map((line) => `    ${line}`).join('\n')}`)
}

const cmdStart = async () => {
  if (!existsSync(CLI)) die(`测试检出里没有 CLI 入口：${CLI}`)
  if (await listening()) {
    say(`端口 ${String(port)} 已被占用，不重复起。访问：${urlFromLog() ?? `http://${bindHost}:${String(port)}`}`)
    return
  }
  // `dsh <name>` 是 `dsh --profile <name>` 的简写（apps/cli/src/args.ts:10-13），
  // 所以 `web` 与 `--profile web` 只能给一个：这里一律走 `--profile <名>` 那条写法，
  // 换 profile 名时不用再特判。`--no-open` 是为了不抢用户眼前的浏览器。
  // 根命令的选项（`--profile`、可重复的 `--patch`，apps/cli/src/args.ts:178-180）必须排在
  // 应用自己的选项（`--port`、`--no-open`）之前：混在应用段里会被 web 应用判成
  // `error: unknown option '--patch'`（实测）。
  const wantedHost = hosts.length > 0 ? bindHost : '127.0.0.1'
  const args = ['--profile', profile]
  for (const file of patches) {
    if (!existsSync(file)) die(`--patch 指向的文件读不到：${file}`)
    args.push('--patch', resolve(file))
  }
  args.push('--port', String(port), '--no-open')
  // `--host` 与 `--trusted-host` 是 web 应用自己的选项，排在根命令选项之后（`dsh --profile web --host …`）。
  for (const host of hosts) args.push('--host', host)
  for (const authority of trustedHosts) args.push('--trusted-host', authority)
  // 本次启动的日志起点：之后只认这段新写的内容（token 每次启动都是新的）
  const startOffset = logBytes()
  const fd = openSync(requireInside(LOG), 'a')
  const child = spawn(process.execPath, ['--import', 'tsx/esm', CLI, ...args], {
    cwd: CHECKOUT,
    env: testEnv(),
    stdio: ['ignore', fd, fd],
    detached: true,
    windowsHide: true,
  })
  closeSync(fd)
  if (child.pid === undefined) die('没能拿到子进程 PID')
  child.unref()
  writeFileSync(requireInside(pidFile()), `${String(child.pid)}\n`, 'utf8')
  say(`启动中：node --import tsx/esm apps/cli/src/bin.ts ${args.join(' ')}`)
  if (hosts.length > 0) say(`  绑定地址=${bindHost}（要从别的机器打开，就得给一个本机接口的地址）`)
  if (patches.length > 0) say(`  叠了 ${String(patches.length)} 层 patch：${patches.join(' , ')}`)
  say(`  cwd=${CHECKOUT}`)
  say(`  DSH_HOME=${HOME}`)
  say(`  日志=${LOG}（PID ${String(child.pid)}）`)
  const deadline = Date.now() + waitMs
  while (Date.now() < deadline) {
    if (await listening()) {
    // 端口起来比日志写出那行 URL 早一点；只认**本次启动新写进日志**的那条 URL（token 每次都是新的）。
    let fresh = ''
    for (let attempt = 0; attempt < 60 && fresh.length === 0; attempt += 1) {
      const found = [...from(startOffset).matchAll(/dsh web: (https?:\/\/\S+)/gu)]
        .map((match) => match[1] ?? '')
        .filter((candidate) => candidate.includes(`:${String(port)}/`))
      if (found.length > 0) fresh = found[found.length - 1] ?? ''
      else if (!alive(child.pid)) break
      else await sleep(500)
    }
    if (fresh.length === 0) {
      say(logTail(20))
      die('这次启动没在日志里写下访问地址（上面是日志尾部；别用上一次那条 URL，它的 token 已经作废）')
    }
    say(`就绪：${fresh}（打开要带 token，光打根路径宿主会回 401）`)
      return
    }
    if (!alive(child.pid)) {
      say(logTail(20))
      die('进程起来又马上退了，上面是日志尾部')
    }
    await sleep(1000)
  }
  say(logTail(20))
  die(`等了 ${String(Math.round(waitMs / 1000))} 秒端口还没起来（上面是日志尾部）`)
}

const cmdStop = () => {
  const pid = readPid()
  if (pid === 0) {
    die(`没有 PID 文件（${pidFile()}），本脚本不知道是谁起的，就不乱杀。`
      + ' 手动起的实例要停，先查占用者：'
      + `${process.platform === 'win32' ? `netstat -ano | findstr :${String(port)}` : `ss -ltnp | grep :${String(port)}`}`)
  }
  if (!alive(pid)) {
    rmSync(requireInside(pidFile()), { force: true })
    say(`PID ${String(pid)} 早就不在了，顺手清掉 PID 文件`)
    return
  }
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true })
    if (result.status !== 0) {
      die(`taskkill 失败（退出码 ${String(result.status)}）：${(result.stderr || result.stdout || '').trim()}`)
    }
  } else {
    // POSIX：`start` 用 detached 起进程，子进程自成进程组 —— 杀整个组才能把 tsx / esbuild 的子进程一起带走。
    const signalGroup = (signal) => {
      try {
        process.kill(-pid, signal)
      } catch {
        try {
          process.kill(pid, signal)
        } catch { /* 已经不在了 */ }
      }
    }
    signalGroup('SIGTERM')
    for (let waited = 0; waited < 30 && alive(pid); waited += 1) spawnSync('sleep', ['0.1'])
    if (alive(pid)) signalGroup('SIGKILL')
  }
  rmSync(requireInside(pidFile()), { force: true })
  say(`已停：PID ${String(pid)} 连同它的子进程树（端口 ${String(port)} 随之释放）`)
}

const cmdRestart = async () => {
  const pid = readPid()
  if (pid > 0) {
    cmdStop()
  } else if (await listening()) {
    die(`端口 ${String(port)} 被一个不是本脚本起的实例占着；先按 netstat 查到 PID 再决定，本脚本不乱杀`)
  }
  await cmdStart()
}

const cmdInstall = () => {
  const arg = positional[0] ?? ''
  if (arg.length === 0) die('install 需要一个参数：插件短名（如 model-expand）、绝对路径，或已发布的完整包名（@jie2gg/…，走 npm 拉包）')
  // 完整包名（带 scope）走 npm：这是**发布之后**才有的路，用来核对 DSH 怎么解析 npm 上的 manifest。
  if (arg.startsWith('@')) {
    if (!/^@[\w.-]+\/[\w.-]+(@[\w.\-+]+)?$/u.test(arg)) die(`npm 包名形状不对：${arg}（要 @scope/名字，可带 @版本）`)
    cliForward(['plugin', '--profile', profile, 'add', arg], `install ${arg}（npm 拉包）`)
    say(`  下一步：node scripts/dsh-test-env.mjs start --profile ${profile}，再看 logs 里有没有 manifest 诊断`)
    return
  }
  const target = resolve(isAbsolute(arg) ? arg : join(REPO, arg))
  if (!target.startsWith(`${REPO}${sep}`)) die(`只装本仓库里的插件目录：${target} 不在 ${REPO} 下`)
  if (!existsSync(join(target, 'package.json')) || !existsSync(join(target, 'cordis.patch.yml'))) {
    die(`${target} 缺 package.json 或 cordis.patch.yml，不像一个插件目录`)
  }
  const manifest = readJson(join(target, 'package.json'))
  if (!existsSync(join(target, 'lib', 'index.js'))) {
    say(`WARN ${String(manifest?.name ?? target)} 还没有 lib/index.js —— 先在插件目录里 pnpm run build，否则装上去加载会失败`)
  }
  cliForward(['plugin', '--profile', profile, 'add', target], `install ${String(manifest?.name ?? target)}`)
  say('  下一步：node scripts/dsh-test-env.mjs start（或 restart），再看 logs 里有没有 manifest 诊断')
}

const cmdRemove = () => {
  const arg = positional[0] ?? ''
  if (arg.length === 0) die('remove 需要一个参数：插件短名或完整包名')
  const name = arg.startsWith('@') ? arg : `@jie2gg/dsh-plugin-${arg}`
  cliForward(['plugin', '--profile', profile, 'remove', name], `remove ${name}`)
}

/**
 * `--dump-config` 只组合配置、**不激活插件**（apps/cli/src/dump-config-schema.ts:18），
 * 所以它证明的是「这一行被这个 bundle 插进来了、且没被 `disabled` 顶掉」。
 * 装载是否成功另外看启动审计：没被列进 `did not activate` 名单的行就是激活成功了
 * （`packages/boot/app-boot/src/index.ts:1305-1320` 会把每一条没激活的逐条点名）。
 */
const cmdDump = () => {
  if (!existsSync(CLI)) die(`测试检出里没有 CLI 入口：${CLI}`)
  const pattern = positional[0] ?? ''
  const result = spawnSync(process.execPath, ['--import', 'tsx/esm', CLI, '--profile', profile, '--dump-config'], {
    cwd: CHECKOUT,
    env: testEnv(),
    encoding: 'utf8',
    windowsHide: true,
  })
  if (result.error !== undefined) die(`dump 起不来：${result.error.message}`)
  if (result.status !== 0) {
    const first = String(result.stderr ?? '').split(/\r?\n/u)[0] ?? ''
    die(`--dump-config 退出码 ${String(result.status)}：${first}`)
  }
  const lines = String(result.stdout ?? '').split(/\r?\n/u)
  const layerOf = (index) => {
    for (let i = index; i >= 0; i -= 1) {
      if ((lines[i] ?? '').startsWith('# ==')) return (lines[i] ?? '').slice(4).trim()
    }
    return '（没有层抬头）'
  }
  if (pattern.length === 0) {
    say(`dump：${profile} 的组合共 ${String(lines.length)} 行（DSH_HOME=${HOME}），参与组合的层：`)
    for (const [index, line] of lines.entries()) {
      if (line.startsWith('# ==')) say(`  ${layerOf(index)}`)
    }
    say('  要看某一行是谁插的：node scripts/dsh-test-env.mjs dump <片段>')
    return
  }
  let hits = 0
  for (const [index, line] of lines.entries()) {
    if (!line.includes(pattern)) continue
    hits += 1
    say(`  命中（来自 ${layerOf(index)}）：`)
    for (let i = index; i < Math.min(lines.length, index + 4); i += 1) {
      const current = lines[i] ?? ''
      if (i > index && (current.trim().length === 0 || current.startsWith('# '))) break
      say(`    ${current}`)
    }
  }
  say(hits === 0
    ? `dump：${profile} 的组合里没有任何含「${pattern}」的行 —— 这个 bundle 没插进来（装错 profile、没选 bundle，或没构建）`
    : `dump：命中 ${String(hits)} 处。没有 disabled 就是启用的；启动时没被列进「did not activate」名单才算激活成功`)
}

const HELP = `dsh-test-env —— 只管 ${TEST_ROOT} 下面那套测试环境

  doctor                            核对路径、版本、端口与环境变量（只读）
  status                            在跑没在跑、访问 URL、装了哪些本仓库插件、日志尾部
  dump [片段]                        看测试 profile 的组合里有没有这一行、是谁插的（不激活插件）
  start [--port N] [--profile <名>] [--wait <秒>] [--patch <文件>]…
                                    后台起测试实例（带 --no-open），等端口起来为止；
                                    --patch 可重复，是临时叠一层的覆盖文件（根命令选项要排在
                                    --port 这类应用选项之前，实测混排会判 unknown option）；
                                    --host <本机接口地址> 让它不只绑回环（要从别的机器打开就用它），
                                    --trusted-host <authority> 可重复，给 /api 的浏览器信任栅栏补一项
  stop                              按 start 记的 PID 连子进程树一起停
  restart [同 start]                先停再起（--patch 同样有效）
  logs [-n N]                       看本脚本那份日志的尾部（默认 ${String(40)} 行）
  install <短名|绝对路径|@scope/包名>
                                    装进测试 profile：目录形态要先自己 pnpm run build；
                                    带 scope 的完整包名走 npm 拉包（发布后验 manifest 用）
  remove <短名|包名>                 从测试 profile 里卸掉

默认端口 ${String(DEFAULT_PORT)}、默认 profile ${DEFAULT_PROFILE}。
两个路径由用户指定，不得越界：本体 ${CHECKOUT}
                        home   ${HOME}`

switch (command) {
  case 'doctor':
    await cmdDoctor()
    break
  case 'status':
    await cmdStatus()
    break
  case 'start':
    await cmdStart()
    break
  case 'stop':
    cmdStop()
    break
  case 'restart':
    await cmdRestart()
    break
  case 'logs':
    say(logTail(positive(flags.n, 40)))
    break
  case 'install':
    cmdInstall()
    break
  case 'remove':
    cmdRemove()
    break
  case 'dump':
    cmdDump()
    break
  case 'help':
  case '-h':
  case '--help':
    say(HELP)
    break
  default:
    say(HELP)
    die(`不认识的命令：${command}`)
}
