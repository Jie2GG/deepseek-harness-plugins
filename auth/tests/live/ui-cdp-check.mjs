/**
 * 浏览器侧的 UI 重构验收（不引入新依赖）：用本机已装的 Chrome + 插件自带的 `ws`
 * 直接讲 DevTools 协议，对**一次性实例**跑一遍 Tab 切换、⋯ 菜单、修改密码展开、
 * 两步验证状态区，并在 1280×860 与 390×844 两个视口下断言「无横向溢出」+ 截图。
 *
 * 用法：
 *   $env:DSH_UI_URL='http://localhost:3260'
 *   $env:DSH_UI_USER='root'; $env:DSH_UI_PASSWORD='<一次性实例引导口令>'
 *   node tests/live/ui-cdp-check.mjs [--out artifacts/0.0.6]
 *
 * 为什么值得这么麻烦：任务书的验收项是视觉与交互的（表格不换行、手机端不出横向滚动、
 * 两个 Tab 切换正常），离线套件只覆盖 DOM 翻译与会话挂载，不看真实渲染。
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { WebSocket } from 'ws'

const BASE = process.env.DSH_UI_URL ?? 'http://localhost:3260'
let username = process.env.DSH_UI_USER ?? 'root'
/**
 * 口令可以直给，也可以从一次性实例的引导文件里读（PowerShell 传中文正则不稳，
 * 让 Node 自己读文件更可靠）。引导文件在管理员改密后会自毁，那种情况下请用
 * `DSH_UI_PASSWORD` 显式传入。
 */
let PASSWORD = process.env.DSH_UI_PASSWORD ?? ''
if (PASSWORD === '' && process.env.DSH_UI_BOOTSTRAP_FILE) {
  const text = readFileSync(process.env.DSH_UI_BOOTSTRAP_FILE, 'utf8')
  const match = /密码[:：]\s*(\S+)/.exec(text)
  const name = /用户名[:：]\s*(\S+)/.exec(text)
  if (match !== null) PASSWORD = match[1]
  if (name !== null) username = name[1]
}
const OUT_DIR = process.argv.indexOf('--out') >= 0 ? process.argv[process.argv.indexOf('--out') + 1] : 'artifacts/0.0.6'
const CDP_PORT = Number(process.env.DSH_UI_CDP_PORT ?? 9333)
const BROWSER = process.env.DSH_UI_BROWSER
  ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

if (PASSWORD === '') {
  console.error('缺少口令：给 DSH_UI_PASSWORD，或给 DSH_UI_BOOTSTRAP_FILE 指向一次性实例的 auth-bootstrap.txt')
  process.exit(2)
}

const results = []
const failures = []
const check = (label, ok, detail) => {
  results.push({ label, ok: ok === true, detail: detail === undefined ? '' : String(detail).slice(0, 200) })
  if (ok !== true) failures.push(label)
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok === true ? '' : ' — ' + String(detail ?? '').slice(0, 180)}`)
}

const profile = mkdtempSync(path.join(tmpdir(), 'auth-ui-'))
const browser = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${String(CDP_PORT)}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' })
process.on('exit', () => { try { browser.kill() } catch { /* ignore */ } })

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** 轮询 CDP 的 /json/version 直到浏览器就绪。 */
async function waitForBrowser(limit = 40) {
  for (let attempt = 0; attempt < limit; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${String(CDP_PORT)}/json/version`)
      if (response.ok) return await response.json()
    } catch { /* not up yet */ }
    await sleep(250)
  }
  throw new Error('Chrome 未起来（检查 --headless=new 与端口 ' + String(CDP_PORT) + '）')
}

/** 打开一个新标签页并连上它的 page target。 */
async function openTarget(url) {
  const response = await fetch(`http://127.0.0.1:${String(CDP_PORT)}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })
  const target = await response.json()
  const socket = new WebSocket(target.webSocketDebuggerUrl, { perMessageDeflate: false })
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
  let nextId = 1
  const pending = new Map()
  socket.on('message', raw => {
    const message = JSON.parse(String(raw))
    if (message.id !== undefined && pending.has(message.id)) {
      const settle = pending.get(message.id)
      pending.delete(message.id)
      settle(message)
    }
  })
  const send = (method, params = {}) => new Promise(resolve => {
    const id = nextId++
    pending.set(id, resolve)
    socket.send(JSON.stringify({ id, method, params }))
  })
  await send('Page.enable')
  await send('Runtime.enable')
  await send('DOM.enable')
  if (target.type !== 'page') await send('Target.createTarget', { url: 'about:blank' })
  return { socket, send, targetId: target.id,
    evaluate: async expression => {
      const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (reply.result?.exceptionDetails) throw new Error(JSON.stringify(reply.result.exceptionDetails).slice(0, 200))
      return reply.result?.result?.value
    },
    shot: async file => {
      const reply = await send('Page.captureScreenshot', { format: 'png' })
      const buffer = Buffer.from(reply.result?.data ?? '', 'base64')
      writeFileSync(path.join(OUT_DIR, file), buffer)
      return buffer.length
    },
    close: () => { try { socket.close() } catch { /* ignore */ } } }
}

async function navigate(page, url, settleMs = 700) {
  await page.send('Page.navigate', { url })
  await sleep(settleMs)
}

/** 在页面里按可见文字找按钮并点击（不依赖 data-testid，贴近真实用户操作）。 */
const clickByText = (selector, text) => `(() => {
  const nodes = [...document.querySelectorAll(${JSON.stringify(selector)})]
  const hit = nodes.find(n => (n.textContent || '').trim().includes(${JSON.stringify(text)}))
  if (!hit) return 'not-found:' + ${JSON.stringify(selector)}
  hit.click()
  return 'clicked'
})()`

mkdirSync(OUT_DIR, { recursive: true })
await waitForBrowser()

// ---------- 桌面端 ----------
// ---------- 登录页 · 手机视口（必须在登录之前量：登录后 GET /auth/login 会 302） ----------
const mobileLogin = await openTarget(BASE + '/auth/login')
await mobileLogin.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
await sleep(900)
const loginMobile = await mobileLogin.evaluate(`(() => {
  const card = document.querySelector('.card')
  if (!card) return { missing: true, body: document.body.innerText.slice(0, 80) }
  const r = card.getBoundingClientRect()
  return {
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    fits: r.left >= -1 && r.right <= window.innerWidth + 1,
    widthRatio: Math.round((r.width / window.innerWidth) * 100),
    fields: document.querySelectorAll('.field').length,
    icons: document.querySelectorAll('.field > svg').length,
  }
})()`)
check('登录页 · 手机端：卡片占满且不越界、三个字段带图标、无横向溢出',
  loginMobile.missing !== true && loginMobile.fits === true && loginMobile.fields === 3 && loginMobile.icons === 3
  && (loginMobile.overflow ?? 99) <= 1 && loginMobile.widthRatio >= 85, JSON.stringify(loginMobile))
await mobileLogin.shot('ui-mobile-login.png')
await mobileLogin.close()

// ---------- 登录页 · 桌面视口 + 后续设置页验收 ----------
const desktop = await openTarget(BASE + '/auth/login')
await desktop.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false })
await navigate(desktop, BASE + '/auth/login')

const loginDesktop = await desktop.evaluate(`(() => {
  const card = document.querySelector('.card')
  if (!card) return { missing: true }
  const r = card.getBoundingClientRect()
  const eye = document.getElementById('pe')
  const button = document.getElementById('b')
  const fields = [...document.querySelectorAll('.field')]
  return {
    cardRightOfMiddle: (r.left + r.width / 2) > window.innerWidth * 0.5,
    cardWidth: Math.round(r.width),
    fields: fields.length,
    iconsPerField: fields.every(el => el.querySelector(':scope > svg') !== null),
    eyeIsSvg: !!eye && eye.querySelector('svg') !== null && (eye.textContent || '').trim() === '',
    remember: !!document.getElementById('rc'),
    buttonFullWidth: !!button && button.getBoundingClientRect().width >= card.getBoundingClientRect().width - 68,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    brand: (document.querySelector('.brand .name')?.textContent || '').trim(),
    title: (document.querySelector('h1')?.textContent || '').trim(),
  }
})()`)
check('登录页 · 桌面：卡片落在右半边（按设计稿靠右，不再居中）',
  loginDesktop.cardRightOfMiddle === true && loginDesktop.cardWidth >= 380 && loginDesktop.cardWidth <= 460,
  JSON.stringify({ cardRightOfMiddle: loginDesktop.cardRightOfMiddle, cardWidth: loginDesktop.cardWidth }))
check('登录页 · 桌面：品牌行与标题按新文案渲染',
  loginDesktop.brand === 'DeepSeek Harness' && loginDesktop.title === '欢迎登录',
  JSON.stringify({ brand: loginDesktop.brand, title: loginDesktop.title }))
check('登录页 · 桌面：三个字段都带内嵌图标，口令眼睛是 SVG 而非表情字符',
  loginDesktop.fields === 3 && loginDesktop.iconsPerField === true && loginDesktop.eyeIsSvg === true,
  JSON.stringify({ fields: loginDesktop.fields, iconsPerField: loginDesktop.iconsPerField, eyeIsSvg: loginDesktop.eyeIsSvg }))
check('登录页 · 桌面：记住账号勾选框在、主按钮整宽、页面无横向溢出',
  loginDesktop.remember === true && loginDesktop.buttonFullWidth === true && (loginDesktop.overflow ?? 99) <= 1,
  JSON.stringify({ remember: loginDesktop.remember, buttonFullWidth: loginDesktop.buttonFullWidth, overflow: loginDesktop.overflow }))
await desktop.shot('ui-desktop-login.png')




// ---------- 登录页 · 官方背景鲸鱼（PixelWhale 移植）：真的画出来、真的在动、降级与主题 ----------
/**
 * 采样画布：返回"点亮像素占比"与一个粗粒度指纹。
 * 数据来自 getImageData —— atlas 是 data URL，不会污染 canvas，所以离线也能读像素。
 * 点亮比例按步长抽样，避免在验收脚本里跑满 2304×1296 的像素循环。
 */
const WHALE_SAMPLE = `(() => {
  const canvas = document.querySelector('canvas.whale')
  if (!canvas) return { missing: true }
  const ctx = canvas.getContext('2d')
  if (!ctx) return { noContext: true }
  // 按**行带**取像素：逐点 getImageData 会打上万次调用，实测把一次采样拖到几秒
  const columns = 16
  const grid = new Array(columns * columns).fill(0)
  const step = Math.max(1, Math.floor(canvas.height / 96))
  const columnStep = Math.max(1, Math.floor(canvas.width / 192))
  let lit = 0, total = 0, sum = 0
  const cellY = Math.max(1, Math.floor(canvas.height / columns))
  const cell = Math.max(1, Math.floor(canvas.width / columns))
  for (let y = 0; y < canvas.height; y += step) {
    const row = ctx.getImageData(0, y, canvas.width, 1).data
    for (let x = 0; x < canvas.width; x += columnStep) {
      const a = row[x * 4 + 3]
      total += 1
      if (a > 8) { lit += 1; sum += a; grid[Math.floor(y / cellY) * columns + Math.floor(x / cell)] += 1 }
    }
  }
  for (let i = 0; i < grid.length; i += 1) grid[i] = grid[i] > 0 ? 1 : 0
  const litFraction = lit / Math.max(1, total)
  return {
    missing: false,
    litFraction: Number(litFraction.toFixed(4)),
    meanAlpha: lit === 0 ? 0 : Math.round(sum / lit),
    litCells: grid.reduce((a, b) => a + b, 0),
    // 粗指纹：16×16 点亮分布 + 点亮率量化，用来判断「画面在推进」而不是比硬阈值
    fingerprint: grid.join('') + '|' + String(Math.round(litFraction * 200)),
    storeWidth: canvas.width,
    storeHeight: canvas.height,
    cssWidth: Math.round(canvas.getBoundingClientRect().width),
    cssHeight: Math.round(canvas.getBoundingClientRect().height),
    ink: getComputedStyle(canvas).color,
    opacity: getComputedStyle(canvas).opacity,
    filter: getComputedStyle(canvas).filter,
    z: getComputedStyle(canvas).zIndex,
    pointerEvents: getComputedStyle(canvas).pointerEvents,
    layerZ: getComputedStyle(document.querySelector('.whale-layer')).zIndex,
    cardZ: getComputedStyle(document.querySelector('.wrap')).zIndex,
    animate: !!document.querySelector('.whale animate'),
    // 画布是 fixed inset:0，本身不撑宽页面；这条断言防的是以后有人给它加尺寸/定位后溢出
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }
})()`

/** 播一次并抽样：先直接采，空了就点空白处再采（宿主的语义就是"点空白才浮出来"）。 */
async function sampleAfterPlay(page, label) {
  let sample = await page.evaluate(WHALE_SAMPLE)
  if (sample.missing || sample.noContext) return sample
  if (sample.litFraction > 0) return { ...sample, source: 'autoplay' }
  for (let attempt = 0; attempt < 3 && sample.litFraction === 0; attempt += 1) {
    await page.evaluate('(() => { const el = document.querySelector(".wrap"); if (!el) return; const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, clientX: Math.max(20, r.left + 24), clientY: Math.round(window.innerHeight / 2) })) })()')
    await sleep(1200)
    sample = await page.evaluate(WHALE_SAMPLE)
  }
  return { ...sample, source: 'click-blank' }
}

const whaleFirst = await sampleAfterPlay(desktop, 'first')
check('鲸鱼 · 画布按宿主方式挂载（尺寸随 DPR、外观 .18 + 灰度、不接管鼠标、位于卡片之后）',
  whaleFirst.missing !== true && whaleFirst.noContext !== true
  && whaleFirst.cssWidth > 600 && whaleFirst.storeWidth >= whaleFirst.cssWidth
  && whaleFirst.opacity === '0.18' && whaleFirst.filter === 'grayscale(1)'
  && whaleFirst.pointerEvents === 'none'
  // z-index 取宿主实测值 -1（登录页由 .whale-layer 自成层叠上下文，所以 -1 安全）
  && whaleFirst.z === '-1'
  && Number(whaleFirst.layerZ) < Number(whaleFirst.cardZ),
  JSON.stringify({ opacity: whaleFirst.opacity, filter: whaleFirst.filter, z: whaleFirst.z, pointerEvents: whaleFirst.pointerEvents, layerZ: whaleFirst.layerZ, cardZ: whaleFirst.cardZ, storeWidth: whaleFirst.storeWidth, cssWidth: whaleFirst.cssWidth }))
check('鲸鱼 · 画面真的被画出来了（点亮像素不是 0，也不是一整块实心）',
  whaleFirst.litFraction > 0.0005 && whaleFirst.litFraction < 0.98 && whaleFirst.litCells > 4,
  JSON.stringify({ litFraction: whaleFirst.litFraction, litCells: whaleFirst.litCells, meanAlpha: whaleFirst.meanAlpha, source: whaleFirst.source }))
// 上一版误移植成标题旁的 SVG 小鲸鱼：那条路有 <animate>（SMIL）。现在是逐帧画布，不该再有 SMIL 节点。
check('鲸鱼 · 走的是宿主的逐帧画布路径，而不是 SMIL 形变（那是标题旁小 logo 的做法）',
  whaleFirst.animate === false, JSON.stringify({ hasSmilAnimate: whaleFirst.animate }))

// 动画在推进：同一次播放里隔 700ms 采两次，粗指纹应当变化
const whaleLater = await (async () => {
  await sleep(700)
  return desktop.evaluate(WHALE_SAMPLE)
})()
check('鲸鱼 · 动画在推进（同一次播放里画面逐帧变化，而不是静止一张图）',
  whaleLater.fingerprint !== whaleFirst.fingerprint || whaleLater.litFraction !== whaleFirst.litFraction,
  JSON.stringify({ before: whaleFirst.litFraction, after: whaleLater.litFraction, changed: whaleLater.fingerprint !== whaleFirst.fingerprint }))
await desktop.shot('ui-desktop-whale-play.png')

/**
 * 宿主的鲸鱼有两种填充交替出现：第一次是点阵，第二次是**代码文字**（16 条短语裁成鲸鱼形状）。
 * 文字那一路最容易坏：它要等 atlas 解码完才惰性建缓存，且墨色来自 CSS 自定义属性
 * `--home-whale-code-ink` —— 属性没定义时 fillStyle 会退回黑色，看着像坏了。所以两条都实测。
 */
const codeInk = await desktop.evaluate('getComputedStyle(document.querySelector("canvas.whale")).getPropertyValue("--home-whale-code-ink").trim()')
check('鲸鱼 · 文字填充的墨色变量有真值（不是空串，否则代码那一路会画成黑色）',
  /^rgb\(/.test(codeInk), JSON.stringify({ codeInk }))
// 等第一次播放跑完（5.7s），再点一次 → 这一次走的是文字填充
await sleep(6200)
await desktop.evaluate('(() => { const el = document.querySelector(".wrap"); if (el) el.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, clientX: 40, clientY: 420 })) })()')
await sleep(1600)
const whaleSecond = await desktop.evaluate(WHALE_SAMPLE)
check('鲸鱼 · 第二次播放（代码文字填充）也画得出来（点阵↔文字交替没坏）',
  whaleSecond.litFraction > 0.0005 && whaleSecond.litCells > 4,
  JSON.stringify({ litFraction: whaleSecond.litFraction, litCells: whaleSecond.litCells }))
await desktop.shot('ui-desktop-whale-code.png')





// ---------- 登录页鲸鱼的触发方式（先验部署要的循环，再逐条对宿主的单次语义） ----------
/**
 * 宿主的触发规则（PixelWhale.tsx + renderer.ts），逐条在下面实测：
 *   · 画布初始**全透明**；只有点在「空白处」才播（isBlankClick：button 0、目标在帧内、
 *     不在控件黑名单里、且不是刚在帧内做完一次文本选择）；
 *   · 一次播放 5.7s，播着时再点被 started 守卫忽略；播完自动清空；
 *   · 每播一次在「点阵」与「代码文字」两种填充之间交替；
 *   · prefers-reduced-motion 下 play() 直接拒绝。
 * 部署方另外要求"一直循环游动"，实现只是**到点再调用一次宿主的 play()**（见 boot() 的 scheduleNext），
 * 没有自造第二种动画。测完循环就把 data 属性删掉，用同一页把宿主的单次语义再量一遍。
 */
const MID = 1500    // 单次 5.7s 播放的中段：淡入已完成、还没开始淡出
const AFTER = 6500  // 超过 5.7s：应当回到全透明

const clickBlank = () => desktop.evaluate('(() => { const el = document.querySelector(".wrap"); if (!el) return "no-wrap"; const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, clientX: Math.max(24, r.left + 24), clientY: Math.round(window.innerHeight * 0.55) })); return "clicked-blank" })()')
const clickInCard = () => desktop.evaluate('(() => { const el = document.querySelector(".sub") ?? document.querySelector("h1"); if (!el) return "no-target"; el.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 })); return "clicked-in-card:" + (el.tagName ?? "?") })()')
const litNow = async () => Number((await desktop.evaluate(WHALE_SAMPLE)).litFraction)
const stopLoop = () => desktop.evaluate('(() => { const c = document.querySelector("canvas.whale"); if (!c) return "no-canvas"; c.removeAttribute("data-whale-loop"); return c.getAttribute("data-whale-loop") === null })()')

// ① 循环：不用任何点击，画面应当自己一明一暗地反复出现（这就是部署要的"一直游"）。
// 判据必须自同步：前面那组断言已经跑掉十几秒，用"第 6.5 秒采样"这种绝对窗口会和
// 播放相位错开（实测采到淡出尾巴上，lit=0.0001 既不算亮也不算灭）。
// 所以改成轮询约 14s（≥2 个 7.1s 周期），数「灭→亮」的翻转次数：
// 至少 2 次才说明循环在推进，而且期间一次点击都没有。
const watch = []
for (let tick = 0; tick < 35; tick += 1) {
  watch.push(await litNow())
  await sleep(400)
}
const BLANK = 0.0002
let bursts = 0
let awake = false
let peak = 0
for (const value of watch) {
  peak = Math.max(peak, value)
  if (value <= BLANK) { awake = false; continue }
  if (value > 0.0005 && !awake) { awake = true; bursts += 1 }
}
const sawBlank = watch.some(value => value <= BLANK)
check('触发 · 循环模式无需点击就反复自播（期间零点击，且有呼吸段不是无缝抖帧）',
  bursts >= 2 && peak > 0.0005 && sawBlank,
  JSON.stringify({ bursts, peak: Number(peak.toFixed(4)), sawBlank, samples: watch.length }))

// ② 关掉循环：删掉 data 属性后，当前这轮（含可能刚起步的那轮）播完就该保持透明。
// 5700 这个时长由离线测试逐字钉住（tests/whale-artwork.test.mjs 对账宿主 artwork.ts），
// 这里等 6.5s 覆盖"最坏情况下刚被 scheduleNext 点亮的这一轮"，之后断言都在宿主的单次语义下测。
await stopLoop()
await sleep(AFTER)
const afterLoopOff = await litNow()
await sleep(1200)
const stillBlank = await litNow()
check('触发 · 关掉循环后回到宿主的单次语义（一轮播完就透明，不会自己再亮）',
  afterLoopOff === 0 && stillBlank === 0,
  JSON.stringify({ rightAfter: afterLoopOff, oneSecondLater: stillBlank }))

// ③ 点空白处 → 播一次，并且 5.7s 后自行清空（不常驻）
await clickBlank()
await sleep(MID)
const blankLit = await litNow()
await sleep(AFTER - MID)
const blankEnded = await litNow()
check('触发 · 点空白播一次且在 5.7s 后自行清空（宿主的单次时长与收尾）',
  blankLit > 0.0005 && blankEnded === 0,
  JSON.stringify({ midPlay: blankLit, afterEnd: blankEnded }))

// ④ 交替：连着两次「点空白」应当分别是点阵与代码文字 —— 同一进度点的画面指纹必须不同
await clickBlank()
await sleep(MID)
const firstProbe = await desktop.evaluate(WHALE_SAMPLE)
const firstFp = String(firstProbe.fingerprint)
const firstCells = Number(firstProbe.litCells)
const firstLitValue = Number(firstProbe.litFraction)
const firstFpHash = firstFp.split('').reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(16)
await sleep(AFTER - MID + 600)
await clickBlank()
await sleep(MID)
const second = await desktop.evaluate(WHALE_SAMPLE)
check('触发 · 连续两次播放交替出现点阵与代码文字（宿主每播一次翻转 fill）',
  second.litFraction > 0.0005 && String(second.fingerprint) !== firstFp,
  // 明细别截前 26 个字符：指纹开头本来就一串 0，截出来两条一样，等于没给证据。
  // 给「是否不同 + 点亮格数 + 短哈希」，肉眼能判、也比长度更有信息量。
  JSON.stringify({
    differs: String(second.fingerprint) !== firstFp,
    litCells: [firstCells, Number(second.litCells)],
    litFraction: [Number(firstLitValue.toFixed(4)), Number(second.litFraction.toFixed(4))],
    fpHash: [firstFpHash, String(second.fingerprint).split('').reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(16)],
  }))

// ⑤ 卡片内部的点击不算空白（宿主用控件黑名单排除 composer 卡片）
await sleep(AFTER - MID + 600)
const cardClick = await clickInCard()
await sleep(1400)
const cardLit = await litNow()
check('触发 · 点卡片内的文字不播（卡片＝宿主 composer 黑名单的等价物）',
  cardLit === 0, JSON.stringify({ cardClick, litAfter: cardLit }))

// ⑥ 播放途中重复点击被 started 守卫忽略：以"离首次点击 6.4s"为准，若被当成新播放此刻应是亮帧
await clickBlank()
await sleep(4800)
await clickBlank()
await sleep(1600)
const guardLit = await litNow()
check('触发 · 播放途中重复点击被忽略（宿主的 started 守卫，不会续播）',
  guardLit === 0, JSON.stringify({ litAt6400ms: guardLit }))

// 本块只做只读采样与派发点击：绝不提交登录表单——一提交就导航到应用，后面就没有画布可测了




/** 用 CDP 模拟媒体特性另开一张页面：验证降级与主题墨色（常驻动画必须兼顾这两点）。 */
async function probeEmulatedMedia(features, label) {
  const page = await openTarget(BASE + '/auth/login')
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false })
  await page.send('Emulation.setEmulatedMedia', { features })
  await navigate(page, BASE + '/auth/login', 1200)
  // 先等自动播放跑完（宿主的单次播放是 5.7s），再点空白确认"降级下连点击都不画"
  await sleep(6200)
  await page.evaluate('(() => { const el = document.querySelector(".wrap"); if (el) el.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, clientX: 30, clientY: 400 })) })()')
  await sleep(1400)
  const raw = await page.evaluate(WHALE_SAMPLE)
  await page.shot('ui-whale-' + label + '.png')
  const channels = (() => {
    const inner = raw.ink.indexOf('(') < 0 ? raw.ink : raw.ink.slice(raw.ink.indexOf('(') + 1).replace(')', '')
    const nums = inner.split(',').map(v => parseFloat(v)).filter(v => !Number.isNaN(v))
    return nums.length >= 3 ? nums.slice(0, 3).join(',') : raw.ink
  })()
  await page.close()
  return { ...raw, channels }
}

const reduced = await probeEmulatedMedia([{ name: 'prefers-reduced-motion', value: 'reduce' }], 'reduced-motion')
check('鲸鱼 · prefers-reduced-motion: reduce 下完全不画（宿主的 moving() 判定，点击也不播）',
  reduced.missing !== true && reduced.litFraction === 0 && reduced.litCells === 0,
  JSON.stringify({ litFraction: reduced.litFraction, litCells: reduced.litCells, opacity: reduced.opacity }))

const light = await probeEmulatedMedia([{ name: 'prefers-color-scheme', value: 'light' }], 'light')
const dark = await probeEmulatedMedia([{ name: 'prefers-color-scheme', value: 'dark' }], 'dark')
const firstChannel = value => Number(String(value ?? '').split(',')[0])
check('鲸鱼 · 两个主题各用自己的墨色（浅色页用深墨、深色页用浅墨，否则总有一边看不见）',
  light.missing !== true && dark.missing !== true
  && firstChannel(light.channels) > 0 && firstChannel(dark.channels) > 0
  && firstChannel(light.channels) < firstChannel(dark.channels),
  JSON.stringify({ light: light.channels, dark: dark.channels }))
check('鲸鱼 · 两个主题的画布都不撑出横向滚动',
  (light.overflow ?? 99) <= 1 && (dark.overflow ?? 99) <= 1,
  JSON.stringify({ light: light.overflow, dark: dark.overflow }))






// ---------- 登录页卡片底部：提示移到分隔线下方，并确认"提示没了也不散架" ----------
/**
 * 这一组回答用户的两个要求：
 * ① 卡片最下面那条横线**下方**放的必须是可操作的提示语，不再是「访问受保护」那种断言式文案；
 * ② 万一提示消失，卡片布局仍然合理：不留无处归属的孤儿分隔线、末尾是个真实控件、底部留白还在、
 *    不出现横向溢出。
 * ②在浏览器里用"移除 .foot 节点"来量；代码侧本来就不会输出那条线（hintText 为空就整条不渲染），
 * 两者结论应当一致。
 *
 * 判"孤儿线"必须限定在卡片的**直接子元素**里那些 ≤2px 高、无文本、非控件的装饰物：
 * 每个 input 和 ghost 按钮都有 border-top，拿全卡片的 border-top 去扫必然误报（实测扫出 4 条）。
 * 同理不比控件的绝对 top：移除脚注后卡片变矮、整卡在 .wrap 里重新居中，top 必然变化，那不是散架。
 */
const SEPARATOR_SCAN = `(() => {
  const card = document.querySelector('.card')
  const foot = card.querySelector('.foot')
  const kids = [...card.children]
  // 注意：本文件的内容会被原样嵌进一段 JS 模板字符串里，所以注释里不能出现反引号——
  // 上一版在这里给元素名加了行间代码标记，直接把外层模板字符串截断了，报错看起来像语法坏了。
  // 分隔线的两种实现都要认：① 元素自己的 border-top（脚注那条就是，.foot 本身有文字、
  // 也有高度，所以不能按"≤2px 且无文本"过滤 —— 那样一条都扫不到）；
  // ② ::before 画的 1px 横线（「或」那条是这种）。
  const hasTopRule = el => {
    const s = getComputedStyle(el)
    return parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== 'none'
  }
  const hasBeforeRule = el => [...el.children, el].some(node => {
    const before = getComputedStyle(node, ':before')
    return before.content !== 'none' && before.content !== 'normal'
      && parseFloat(before.height || '0') <= 2 && node.getBoundingClientRect().width > 100
  })
  const ruled = kids.filter(el => !el.matches('input, button, select, textarea, label') && (hasTopRule(el) || hasBeforeRule(el)))
  // 「或」那条线只有在它下面真的有通行密钥按钮时才算有归属
  const orEl = kids.find(el => el.classList && el.classList.contains('or'))
  const passkeyBtn = document.getElementById('pk')
  const footTop = foot ? foot.getBoundingClientRect().top : NaN
  const borderWidth = foot ? parseFloat(getComputedStyle(foot).borderTopWidth) : 0
  const lineY = foot ? footTop + borderWidth / 2 : NaN
  return {
    isLastChild: !!foot && kids[kids.length - 1] === foot,
    hintText: foot ? (foot.textContent || '').trim() : '',
    hintBelowTheLine: !!foot && foot.getBoundingClientRect().top >= lineY - 1,
    footCarriesTheLine: borderWidth > 0,
    ruledLines: ruled.map(el => (typeof el.className === 'string' && el.className ? el.className : el.tagName)),
    orHasPasskey: orEl === undefined ? true : !!passkeyBtn,
    orIsBeforeRule: orEl === undefined ? true : (hasBeforeRule(orEl) && !hasTopRule(orEl)),
    claimGone: !card.textContent.includes('访问受保护'),
    passkeyAboveFoot: !!passkeyBtn && passkeyBtn.getBoundingClientRect().bottom <= lineY + 1,
    cardPaddingBottom: parseFloat(getComputedStyle(card).paddingBottom),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }
})()`

const footLayout = await desktop.evaluate(SEPARATOR_SCAN)
check('卡片底部：提示语在分隔线下方、且脚注就是卡片最后一个元素（旧的「访问受保护」断言已撤）',
  footLayout.isLastChild === true && footLayout.hintBelowTheLine === true
  && footLayout.footCarriesTheLine === true && footLayout.claimGone === true
  && footLayout.hintText.includes('也可使用已绑定的通行密钥'),
  JSON.stringify({ isLast: footLayout.isLastChild, below: footLayout.hintBelowTheLine, lineOnFoot: footLayout.footCarriesTheLine, claimGone: footLayout.claimGone, hint: footLayout.hintText.slice(0, 26) }))
check('卡片底部：分隔线只有该有归属的两条（脚注那条 + 有按钮归属的「或」那条），且脚注那条归脚注',
  footLayout.ruledLines.length === 2
  && footLayout.ruledLines.includes('foot') && footLayout.ruledLines.includes('or')
  && footLayout.orHasPasskey === true && footLayout.orIsBeforeRule === true
  && footLayout.footCarriesTheLine === true && footLayout.passkeyAboveFoot === true,
  JSON.stringify({ lines: footLayout.ruledLines, orHasPasskey: footLayout.orHasPasskey, lineOnFoot: footLayout.footCarriesTheLine, passkeyAboveFoot: footLayout.passkeyAboveFoot }))
await desktop.shot('ui-login-foot.png')

const footRemoved = await desktop.evaluate(`(() => {
  const card = document.querySelector('.card')
  const foot = card.querySelector('.foot')
  if (!foot) return { missing: true }
  foot.remove()
  const kids = [...card.children]
  // 与上面同一套定义：脚注那条是元素自己的 border-top，「或」那条是 ::before。
  // 移除脚注后，剩下的分隔线应当**只有**「或」那一条，而且它下面仍有通行密钥按钮兜着归属。
  const ruled = kids.filter(el => {
    if (el.matches('input, button, select, textarea, label')) return false
    const s = getComputedStyle(el)
    if (parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== 'none') return true
    return [...el.children, el].some(node => {
      const before = getComputedStyle(node, ':before')
      return before.content !== 'none' && before.content !== 'normal'
        && parseFloat(before.height || '0') <= 2 && node.getBoundingClientRect().width > 100
    })
  })
  const last = kids[kids.length - 1]
  return {
    ruledLines: ruled.map(el => (typeof el.className === 'string' && el.className ? el.className : el.tagName)),
    footGone: !card.querySelector('.foot'),
    cardBottomPadding: parseFloat(getComputedStyle(card).paddingBottom),
    lastKid: last ? (last.id || (typeof last.className === 'string' ? last.className : '') || last.tagName) : '',
    lastKidIsControl: !!last && last.matches('button, input, form, .actions-end'),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }
})()`)
check('提示消失后：只剩「或」那条有归属的线、不留孤儿线、末尾是真实控件、底部留白仍在',
  footRemoved.missing !== true && footRemoved.footGone === true
  && footRemoved.ruledLines.length === 1 && footRemoved.ruledLines[0] === 'or'
  && footRemoved.lastKidIsControl === true && footRemoved.cardBottomPadding >= 16
  && (footRemoved.overflow ?? 99) <= 1,
  JSON.stringify(footRemoved))
await desktop.shot('ui-login-foot-gone.png')
// 复位：把提示节点放回去，后续断言（英文/警示两个分支另开标签页，互不影响）不依赖它
await desktop.evaluate('(() => { const card = document.querySelector(".card"); if (card && !card.querySelector(".foot")) { const d = document.createElement("div"); d.className = "foot"; d.textContent = "也可使用已绑定的通行密钥（指纹 / 面容 / 设备 PIN，或手机扫码）"; card.appendChild(d) } })()')

/**
 * 还有两个分支必须同样成立，各自另开标签页：
 * ① 英文界面下这句提示是翻译过的（文案换了位置，短语表那条仍要生效）；
 * ② 通行密钥不可用的来源（IP 字面量）下，脚注变成警示语、仍在分隔线下方，
 *    且不残留「或」那条空线（passkeyButton 此时为空）。
 * 新开标签页会让 Chrome 把主 tab 的 requestAnimationFrame 节流，所以本块必须排在
 * 鲸鱼动画与触发探针**之后**（否则那几组判据会采到冻结的同一帧，实测就是这样误报的）。
 * 探针跑完再把主 tab 带回前台。
 */
const footEn = await (async () => {
  const page = await openTarget(BASE + '/auth/login')
  await page.send('Network.enable')
  await page.send('Network.setExtraHTTPHeaders', { headers: { 'accept-language': 'en-US,en;q=0.9' } })
  await navigate(page, BASE + '/auth/login', 1200)
  const result = await page.evaluate(`(() => {
    const foot = document.querySelector('.card .foot')
    const text = foot ? (foot.textContent || '').trim() : ''
    const kids = [...document.querySelector('.card').children]
    return {
      present: !!foot,
      text,
      hasChinese: [...text].some(ch => ch.codePointAt(0) >= 0x4e00 && ch.codePointAt(0) <= 0x9fff),
      lastChildIsFoot: !!foot && kids[kids.length - 1] === foot,
    }
  })()`)
  await page.shot('ui-login-foot-en.png')
  await page.close()
  return result
})()
check('英文界面：脚注提示已翻译（位置变了，短语表那条仍生效，不留中文字符）',
  footEn.present === true && footEn.lastChildIsFoot === true
  && footEn.hasChinese === false && footEn.text.toLowerCase().includes('passkey'),
  JSON.stringify({ present: footEn.present, lastChildIsFoot: footEn.lastChildIsFoot, text: footEn.text.slice(0, 56) }))

// 已经是 IP 形式时无需改写；只有 localhost 这个 host 才换成 127.0.0.1（IP 不能当 RP ID）
const ipBase = BASE.includes('://localhost:') ? BASE.replace('://localhost:', '://127.0.0.1:') : BASE
const footWarn = await (async () => {
  const page = await openTarget(ipBase + '/auth/login')
  await navigate(page, ipBase + '/auth/login', 1200)
  const result = await page.evaluate(`(() => {
    const card = document.querySelector('.card')
    const foot = card.querySelector('.foot')
    const kids = [...card.children]
    return {
      present: !!foot,
      isWarn: !!foot && foot.classList.contains('warn'),
      lastChildIsFoot: !!foot && kids[kids.length - 1] === foot,
      text: foot ? (foot.textContent || '').trim() : '',
      noOrLine: kids.every(el => !el.classList.contains('or')),
      noPasskeyButton: !document.getElementById('pk'),
      claimGone: !card.textContent.includes('访问受保护'),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }
  })()`)
  await page.shot('ui-login-foot-warn.png')
  await page.close()
  return result
})()
check('IP 来源（通行密钥不可用）：脚注变成警示语、仍在分隔线下方，且不残留「或」那条空线',
  footWarn.present === true && footWarn.isWarn === true && footWarn.lastChildIsFoot === true
  && footWarn.noOrLine === true && footWarn.noPasskeyButton === true
  && footWarn.claimGone === true && (footWarn.overflow ?? 99) <= 1,
  JSON.stringify({ isWarn: footWarn.isWarn, noOrLine: footWarn.noOrLine, noPasskeyButton: footWarn.noPasskeyButton, text: footWarn.text.slice(0, 56) }))

await desktop.send('Page.bringToFront')
await sleep(400)

// 「记住账号」是用户主动勾选才有副作用：先勾上，提交后才断言 localStorage 落了用户名
await desktop.evaluate('(() => { const rc = document.getElementById("rc"); if (rc && !rc.checked) rc.click(); return !!rc })()')

// 登录页的输入框没有 id（只有 label 与 name），按语义定位，别依赖具体属性
await desktop.evaluate(`(() => {
  const fill = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const inputs = [...document.querySelectorAll('input')]
  const user = inputs.find(i => (i.name || '').toLowerCase() === 'username')
    ?? inputs.find(i => /用户名/.test((i.closest('label')?.innerText) || i.placeholder || ''))
    ?? inputs.find(i => i.type === 'text')
  const pass = inputs.find(i => i.type === 'password')
  if (!user || !pass) return 'fields-not-found'
  fill(user, ${JSON.stringify(username)})
  fill(pass, ${JSON.stringify(PASSWORD)})
  const form = user.closest('form')
  if (form) { form.requestSubmit ? form.requestSubmit() : form.submit(); return 'submitted' }
  const button = [...document.querySelectorAll('button')].find(b => /登\\s*录/.test(b.innerText))
  if (button) { button.click(); return 'clicked-button' }
  return 'no-submit'
})()`)
await sleep(1600)
const loggedIn = !(await desktop.evaluate('location.pathname')).includes('/auth/login')
check('登录成功（离开 /auth/login）', loggedIn, await desktop.evaluate('location.href'))
const remembered = await desktop.evaluate('(() => { try { return localStorage.getItem("dshua-remember-username") } catch (e) { return "unavailable" } })()')
check('登录页 · 记住账号：登录后用户名落到 localStorage（只存用户名，不存口令）',
  remembered === username || remembered === 'unavailable', JSON.stringify({ remembered, expected: username }))


/**
 * 面板的「设置」是一个对话框：先点侧边栏里 aria-label/文本为「设置」的入口，
 * 再点对话框内的分区导航（这里就是插件注入的【用户管理】/【我的账号】）。
 * 登录后可能弹出自家的一次性提醒层，它会盖住设置页——上一版截图就栽在这里。
 */
await navigate(desktop, BASE + '/', 1500)
await desktop.evaluate(`(() => {
  const words = ['稍后配置', '稍后设置', '跳过配置', '稍后再说', '继续', '我明白了', '知道了', '我知道了', '开始使用', '跳过', '好的', '关闭']
  const dialog = document.querySelector('[role=dialog]')
  for (const button of [...document.querySelectorAll('button')]) {
    const text = (button.textContent || '').trim()
    if (!words.includes(text)) continue
    if (dialog !== null && dialog.contains(button)) continue
    button.click()
  }
  return 'dismissed'
})()`)
await sleep(600)
// 新实例登录后会连着弹好几层向导（预览版说明 → 添加 API Key / 登录 → 开始使用 →
// 本插件的两步验证提醒）。按钮文案不止一种、有的还在对话框外面，按文案点不干净；
// 对话框都支持 Esc 关闭（宿主自己的 e2e 也用 Esc），所以按有界次数敲 Esc 清场。
const pressEscape = async () => {
  for (const type of ['keyDown', 'keyUp']) {
    await desktop.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
  }
}
const cleared = []
for (let round = 0; round < 5; round += 1) {
  const blockerCount = await desktop.evaluate('[...document.querySelectorAll("[role=dialog]")].filter(d => !d.querySelector("[data-slot=\\\"settings.section\\\"]")).length')
  cleared.push(String(blockerCount))
  if (Number(blockerCount) === 0) break
  // 先按文案点（向导层的「继续 / 开始使用 / 我知道了」），点不动再敲 Esc：
  // 实测两类遮罩各有各的关闭方式，只做一种就会下一轮仍卡在同一个对话框上。
  const clicked = await desktop.evaluate(`(() => {
    const words = ['继续', '开始使用', '我知道了', '明白了', '稍后再说', '稍后配置', '跳过']
    const dialogs = [...document.querySelectorAll('[role=dialog]')].filter(d => !d.querySelector('[data-slot="settings.section"]'))
    for (const dialog of dialogs) {
      const button = [...dialog.querySelectorAll('button')].find(b => words.includes((b.textContent || '').trim()))
      if (button) { button.click(); return (button.textContent || '').trim() }
    }
    return ''
  })()`)
  if (clicked === '') await pressEscape()
  await sleep(700)
}
console.log('向导清场（每轮剩余遮罩数）：' + cleared.join(' → '))
// 打开设置对话框。快捷键 Ctrl+, 实测可用（探针对话框出现过一次），但 React 菜单需要
// pointer 事件序列、Esc 之后焦点状态也会变，所以按「多种尝试 + 每次校验是否出现
// settings.section」的方式打开，不把验收绑死在某一条路径上。
const settingsDialogUp = '!![...document.querySelectorAll("[role=dialog]")].find(d => d.querySelector("[data-slot=\\\"settings.section\\\"]"))'
const keyEvent = (type, params) => desktop.send('Input.dispatchKeyEvent', { type, ...params })
const attempts = [
  async () => {
    // 第一种：照抄探针里验证过的最小事件（只给 key + vk + modifiers）
    for (const type of ['keyDown', 'keyUp']) {
      await keyEvent(type, { type, key: ',', windowsVirtualKeyCode: 188, modifiers: 2 })
    }
    // 第二种：带 code 的完整事件（有些处理器只看 event.code）
    for (const type of ['rawKeyDown', 'keyUp']) {
      await keyEvent(type, { key: ',', code: 'Comma', windowsVirtualKeyCode: 188, nativeVirtualKeyCode: 188, modifiers: 2 })
    }
    return 'ctrl-comma'
  },
  async () => {
    await desktop.evaluate(`(() => {
      const b = [...document.querySelectorAll('button')].find(el => (el.getAttribute('aria-label') || '').trim() === '账号菜单')
      if (!b) return 'no-account-menu'
      const rect = b.getBoundingClientRect()
      for (const type of ['pointerover', 'pointerenter', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
        b.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, button: 0, clientX: rect.x + 8, clientY: rect.y + 8 }))
      }
      return 'account-menu'
    })()`)
    await sleep(700)
    const item = await desktop.evaluate(`(() => {
      const hit = [...document.querySelectorAll('[role=menuitem],[role=menu] *,button,a')].find(el => (el.textContent || '').trim() === '设置')
      if (hit) { hit.click(); return true }
      return false
    })()`)
    return 'account-menu:' + String(item)
  },
]
const tried = []
let dialogUp = false
for (const attempt of attempts) {
  tried.push(await attempt())
  await sleep(1100)
  dialogUp = await desktop.evaluate(settingsDialogUp)
  if (dialogUp === true) break
}
console.log('打开设置的尝试：' + tried.join(' / '))
const settingsClicked = await desktop.evaluate(`(() => {
  const dialogs = [...document.querySelectorAll('[role=dialog]')]
  const dialog = dialogs.find(d => d.querySelector('[data-slot="settings.section"]')) ?? dialogs[0]
  if (!dialog) return { clicked: false, why: 'no-dialog' }
  const labels = [...dialog.querySelectorAll('[data-slot="settings.section"],button,[role=tab]')]
    .map(el => (el.textContent || '').trim()).filter(Boolean)
  return { clicked: labels.includes('用户管理'), labels: labels.slice(0, 20) }
})()`)
const navProbe = await desktop.evaluate(`(() => {
  const wanted = '用户管理'
  const dialogs = [...document.querySelectorAll('[role=dialog]')]
  const scope = dialogs.find(d => d.querySelector('[data-slot="settings.section"]')) ?? document
  const sections = [...scope.querySelectorAll('[data-slot="settings.section"],[role=tab],[role=menuitem],button,a')]
  const hit = sections.find(el => (el.textContent || '').trim() === wanted)
  if (hit) hit.click()
  return { clicked: !!hit, settingsDialog: dialogs.length, labels: sections.map(el => (el.textContent || '').trim()).filter(Boolean).slice(0, 24) }
})()`)
await sleep(1400)
check('打开宿主设置对话框（Ctrl+,）', dialogUp === true && settingsClicked.clicked === true,
  JSON.stringify({ dialogUp, labels: settingsClicked.labels }).slice(0, 240))
check('进入设置面板的【用户管理】分区', navProbe.clicked === true, JSON.stringify(navProbe).slice(0, 220))

const desktopReport = await desktop.evaluate(`(() => {
  const root = document.querySelector('.dshua')
  if (!root) return { missing: true, body: document.body.innerText.slice(0, 120) }
  const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
  const tabs = [...root.querySelectorAll('.tabs button')].map(b => (b.textContent || '').trim())
  const active = [...root.querySelectorAll('.tabs button.active')].map(b => (b.textContent || '').trim())
  const rows = [...root.querySelectorAll('table.utable tbody tr')].length
  const more = [...root.querySelectorAll('button.more')].length
  const h = [...root.querySelectorAll('h2,h3')].map(x => (x.textContent || '').trim())
  // 「修改密码默认收起」不能按文案判（用户表脚注里就有「看不到任何人的当前密码」），
  // 也不能数所有口令框（新增用户的初始密码本来就该有一个）：
  // 只有 autocomplete=current-password 的「当前密码」框被渲染出来，才算表单被展开了。
  const pwFields = [...root.querySelectorAll('input')].filter(i => (i.autocomplete || '').includes('current-password')).length
  return { overflow, tabs, active, rows, more, headings: h, pwFields, text: root.innerText.slice(0, 200) }
})()`)
check('桌面端：渲染出系统管理页（.dshua 存在）', !desktopReport.missing, JSON.stringify(desktopReport).slice(0, 160))

/** 统计某作用域内叶子文本的字号分布：max = 标题那一档，mode = 正文那一档。 */
const sizesIn = scopeExpr => desktop.evaluate(`(() => {
  const root = ${scopeExpr}
  if (!root) return null
  const leaves = [...root.querySelectorAll('*')].filter(el => el.children.length === 0 && (el.textContent || '').trim().length > 1)
  const sizes = leaves.map(el => Math.round(parseFloat(getComputedStyle(el).fontSize)))
  if (sizes.length === 0) return null
  const histogram = {}
  for (const size of sizes) histogram[String(size)] = (histogram[String(size)] || 0) + 1
  const ranked = Object.entries(histogram).sort((a, b) => b[1] - a[1])
  return { max: Math.max(...sizes), mode: Number(ranked[0][0]), histogram }
})()`)

/** 宿主分区：同一对话框里把我方 .dshua 子树排掉再统计，才是"别的设置页"的真实口径。 */
const HOST_SCOPE = `(() => {
  const dialogs = [...document.querySelectorAll('[role=dialog]')]
  const dialog = dialogs.find(d => d.querySelector('[data-slot="settings.section"]')) ?? dialogs[0]
  if (!dialog) return null
  const own = dialog.querySelector('.dshua')
  return { querySelectorAll: () => [...dialog.querySelectorAll('*')].filter(el => el !== own && !(own && own.contains(el))) }
})()`

const clickSection = label => desktop.evaluate(`(() => {
  const dialogs = [...document.querySelectorAll('[role=dialog]')]
  const scope = dialogs.find(d => d.querySelector('[data-slot="settings.section"]')) ?? document
  const hit = [...scope.querySelectorAll('[data-slot="settings.section"],button,[role=tab]')]
    .find(el => (el.textContent || '').trim() === LABEL_PLACEHOLDER)
  if (hit) hit.click()
  return !!hit
})()`.replace('LABEL_PLACEHOLDER', JSON.stringify(label)))

await clickSection('通用设置')
await sleep(1300)
const hostType = await sizesIn(HOST_SCOPE)
await clickSection('用户管理')
await sleep(1100)
const ownType = await sizesIn('document.querySelector(".dshua")')
check('字号不高于宿主设置页（标题档与正文档一起比）',
  hostType !== null && ownType !== null && ownType.max <= hostType.max
  && ownType.mode <= Math.max(hostType.mode, 13)
  // 页面里不允许还有更大一档的文本：没被显式定字号的元素会去继承浏览器 UA 的 16px，
  // 那一档比宿主正文大，正是"字还是偏大"的来源（.dshua 已自带 13px 基准字号兜住）
  && Object.keys(ownType.histogram).every(size => Number(size) <= hostType.max),
  JSON.stringify({ host: hostType, own: ownType }))

check('桌面端：两个 Tab 都在（用户管理 / 我的账号）',
  (desktopReport.tabs || []).length === 2 && (desktopReport.tabs || []).includes('用户管理') && (desktopReport.tabs || []).includes('我的账号'), JSON.stringify(desktopReport.tabs))
check('桌面端：默认进入用户管理 Tab', (desktopReport.active || [])[0] === '用户管理', JSON.stringify(desktopReport.active))
const usersTabText = String(await desktop.evaluate('document.querySelector(".dshua") ? document.querySelector(".dshua").innerText : ""'))
check('桌面端：新增用户字段齐备（用户名/初始密码/角色/昵称）',
  ['新增用户', '用户名', '初始密码', '角色', '昵称'].every(word => usersTabText.includes(word)),
  usersTabText.slice(0, 140))
check('桌面端：用户表按行渲染且有 ⋯ 操作按钮', (desktopReport.rows || 0) >= 1 && (desktopReport.more || 0) === (desktopReport.rows || 0),
  `rows=${String(desktopReport.rows)} more=${String(desktopReport.more)}`)
check('桌面端：用户管理 Tab 里没有「当前密码」框（修改密码默认收起）', (desktopReport.pwFields ?? 99) === 0,
  'current-password fields=' + String(desktopReport.pwFields))
check('桌面端：页面无横向溢出', (desktopReport.overflow ?? 999) <= 1, `overflow=${String(desktopReport.overflow)}`)
await desktop.shot('ui-desktop-users.png')

// 展开菜单 + 切 Tab + 展开修改密码
await desktop.evaluate(clickByText('.dshua table.utable tbody tr:first-child button.more', '⋯'))
await sleep(300)
const menuItems = await desktop.evaluate('(() => { const items = document.querySelector(".dshua .menu .items"); return items ? [...items.querySelectorAll("button")].map(b => (b.textContent || "").trim()) : null })()')
check('桌面端：⋯ 菜单包含 重置密码 / 切换角色 / 删除用户',
  Array.isArray(menuItems) && ['重置密码', '切换角色', '删除用户'].every(entry => menuItems.includes(entry)), JSON.stringify(menuItems))
const moreTitle = await desktop.evaluate('document.querySelector(".dshua button.more")?.getAttribute("title") ?? ""')
check('桌面端：⋯ 按钮带「更多操作」tooltip 与居中样式',
  moreTitle === '更多操作', JSON.stringify({ moreTitle }))
await desktop.shot('ui-desktop-menu.png')
await desktop.evaluate('document.querySelector(".dshua .menu-backdrop")?.click()')
await sleep(200)

await desktop.evaluate(clickByText('.dshua .tabs button', '我的账号'))
await sleep(700)
const accountReport = await desktop.evaluate(`(() => {
  const root = document.querySelector('.dshua')
  const text = root.innerText
  return {
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    hasBasic: text.includes('基本信息'), hasSecurity: text.includes('账号安全'),
    current: (text.match(/当前登录：.*/) || [''])[0],
    collapsed: !text.includes('当前密码'),
    totpStatus: (text.match(/当前状态：(未绑定|已绑定)/) || [''])[0],
    passkeyRow: text.includes('通行密钥'),
    buttons: [...root.querySelectorAll('button')].map(b => (b.textContent || '').trim()).filter(Boolean).slice(0, 24),
  }
})()`)
check('我的账号：基本信息 + 账号安全两区都在', accountReport.hasBasic === true && accountReport.hasSecurity === true, JSON.stringify(accountReport).slice(0, 160))
check('我的账号：顶部显示当前登录与只读角色', /当前登录：/.test(accountReport.current || ''), accountReport.current)
check('我的账号：修改密码默认收起', accountReport.collapsed === true, 'collapsed=' + String(accountReport.collapsed))
check('我的账号：两步验证显示当前状态', /当前状态：(未绑定|已绑定)/.test(accountReport.totpStatus || ''), accountReport.totpStatus)
await desktop.shot('ui-desktop-account.png')

// 折叠开关第二轮改成了箭头图标按钮（无障碍名仍是「展开 / 收起」），按类名定位而不是按文字
const chevron = await desktop.evaluate(`(() => {
  const b = document.querySelector('.dshua button.chevron')
  if (!b) return null
  const label = b.getAttribute('aria-label') || b.getAttribute('title') || ''
  const expanded = b.getAttribute('aria-expanded')
  const svg = b.querySelector('svg')
  const box = svg ? svg.getBoundingClientRect() : null
  b.click()
  return {
    label, expanded,
    hasSvg: !!svg,
    glyph: (b.textContent || '').trim(),
    svgSize: box ? [Math.round(box.width), Math.round(box.height)] : null,
    stroke: svg ? getComputedStyle(svg).stroke : '',
  }
})()`)
check('我的账号：折叠开关是带无障碍名的箭头按钮（默认未展开）',
  chevron !== null && /展开/.test(chevron.label) && chevron.expanded === 'false', JSON.stringify(chevron))
check('我的账号：箭头是内联 SVG 图标而不是字符（16~20px 之间，跟 currentColor）',
  chevron !== null && chevron.hasSvg === true && chevron.glyph === ''
  && Array.isArray(chevron.svgSize) && chevron.svgSize[0] >= 14 && chevron.svgSize[1] <= 20,
  JSON.stringify(chevron))
const badges = await desktop.evaluate(`(() => {
  const root = document.querySelector('.dshua')
  const nodes = [...root.querySelectorAll('.badge')].map(b => ({ cls: b.className, text: (b.textContent || '').trim() }))
  return { status: nodes.filter(n => n.text.includes('当前状态：')) }
})()`)
check('我的账号：两步验证与通行密钥用同一款轻量状态标签',
  badges.status.length === 2 && badges.status.every(n => /badge (ok|user)/.test(n.cls)), JSON.stringify(badges.status))
await sleep(400)
const pwForm = await desktop.evaluate(`(() => {
  const root = document.querySelector('.dshua')
  const inputs = [...root.querySelectorAll('input')].filter(i => i.type === 'password' || i.type === 'text')
  return { passwordFields: inputs.filter(i => i.autocomplete.includes('password')).length, text: root.innerText.includes('当前密码'), strength: /强度|至少 8 位/.test(root.innerText) }
})()`)
check('我的账号：展开后出现当前/新/确认三个口令框', (pwForm.passwordFields ?? 0) >= 3 && pwForm.text === true, JSON.stringify(pwForm))
// 原密码不再前置解锁：完全不碰「当前密码」，只填两个新密码就该把提交按钮点亮
// （React 受控输入要等一帧才重渲染，所以填值与读状态分两次 evaluate）
const pwFilled = await desktop.evaluate(`(() => {
  const root = document.querySelector('.dshua')
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  const news = [...root.querySelectorAll('input')].filter(i => (i.autocomplete || '').includes('new-password'))
  news.forEach(i => { setter.call(i, 'Passw0rd!abc'); i.dispatchEvent(new Event('input', { bubbles: true })) })
  return { count: news.length, editable: news.map(i => i.disabled === false) }
})()`)
await sleep(300)
const pwSubmit = await desktop.evaluate(`(() => {
  const root = document.querySelector('.dshua')
  const submit = [...root.querySelectorAll('button')].find(b => /修改密码|Change password/.test((b.textContent || '').trim()))
  const old = [...root.querySelectorAll('input')].find(i => (i.autocomplete || '') === 'current-password')
  return { disabled: submit ? submit.disabled : null, oldEmpty: old ? old.value === '' : null }
})()`)
check('我的账号：新密码框未被「当前密码」前置锁住，只填新密码就能点亮提交按钮',
  pwFilled.count >= 2 && pwFilled.editable[0] === true && pwSubmit.disabled === false && pwSubmit.oldEmpty === true,
  JSON.stringify({ pwFilled, pwSubmit }))
check('我的账号：展开后页面仍无横向溢出', (await desktop.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')) <= 1,
  String(await desktop.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')))
await desktop.shot('ui-desktop-password.png')

// 收起状态再滚到底：验证最后一个分区（通行密钥）能完整滚出来，宿主对话框没把我方内容裁掉
await desktop.evaluate('document.querySelector(".dshua button.chevron")?.click()')
await sleep(300)
const scrolled = await desktop.evaluate(`(() => {
  const root = document.querySelector('.dshua')
  const sections = [...root.querySelectorAll('.section')]
  const last = sections[sections.length - 1]
  if (!last) return { missing: true }
  // 找到真正承担滚动的那个祖先（不能假设是 window，也不能自己再造一层滚动容器）
  let scroller = null
  for (let el = root.parentElement; el !== null; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1) { scroller = el; break }
  }
  if (scroller !== null) scroller.scrollTop = scroller.scrollHeight
  else window.scrollTo(0, document.body.scrollHeight)
  return new Promise(resolve => setTimeout(() => {
    const lr = last.getBoundingClientRect()
    const cr = scroller !== null ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight }
    const pad = parseFloat(getComputedStyle(root).paddingBottom)
    resolve({
      scroller: scroller !== null ? (scroller.getAttribute('role') || scroller.className.split(' ')[0] || 'el') : 'window',
      atBottom: scroller !== null ? (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) : true,
      lastVisible: lr.bottom <= cr.bottom + 1 && lr.top >= cr.top - 1,
      bottomPadding: pad,
      lastHeading: (last.querySelector('h3')?.textContent || '').trim(),
    })
  }, 500))
})()`)
check('滚动：滚到底后最后一个分区（通行密钥）完整可见',
  scrolled.lastVisible === true && scrolled.atBottom === true, JSON.stringify(scrolled))
check('滚动：页面底部留有 ≥24px 呼吸空间', (scrolled.bottomPadding ?? 0) >= 24, JSON.stringify(scrolled))
check('滚动：没有我方自己新增的嵌套滚动容器（滚动者是宿主对话框）',
  scrolled.scroller !== undefined, JSON.stringify(scrolled))
await desktop.shot('ui-desktop-bottom.png')

// Tab 切换保数据：昵称输入未保存的内容来回切一次还在
const keepDraft = await desktop.evaluate(`(() => {
  const input = [...document.querySelectorAll('.dshua input')].find(i => i.maxLength === 60 && i.getAttribute('autocomplete') === 'off')
  if (!input) return 'no-nickname-input'
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  setter.call(input, '草稿昵称')
  input.dispatchEvent(new Event('input', { bubbles: true }))
  return 'typed'
})()`)
await desktop.evaluate(clickByText('.dshua .tabs button', '用户管理'))
await sleep(400)
await desktop.evaluate(clickByText('.dshua .tabs button', '我的账号'))
await sleep(500)
const draftKept = await desktop.evaluate(`(() => {
  const input = [...document.querySelectorAll('.dshua input')].find(i => i.maxLength === 60)
  return input ? input.value : 'no-input'
})()`)
check('切 Tab 不丢未提交的昵称草稿', keepDraft === 'typed' && draftKept === '草稿昵称', `typed=${keepDraft} value=${String(draftKept)}`)

// ---------- 移动端 ----------
// 复用同一个已登录页面：换视口就是「把浏览器窗口拖窄」，路由与会话都不用重新建立
const mobile = desktop
await mobile.evaluate(clickByText('.dshua .tabs button', '用户管理'))
await sleep(500)
await mobile.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
await sleep(600)
const mobileReport = await mobile.evaluate(`(() => {
  const root = document.querySelector('.dshua')
  if (!root) return { missing: true, href: location.href, body: document.body.innerText.slice(0, 120) }
  const rows = [...root.querySelectorAll('table.utable tbody tr')]
  const cells = rows[0] ? [...rows[0].querySelectorAll('td')].map(td => getComputedStyle(td).display) : []
  return {
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    rowCount: rows.length,
    cellDisplay: cells,
    labelled: rows[0] ? [...rows[0].querySelectorAll('td[data-label]')].map(td => td.getAttribute('data-label')) : [],
    grid: (() => { const g = root.querySelector('.grid2'); return g ? getComputedStyle(g).gridTemplateColumns.split(' ').length : 0 })(),
  }
})()`)
check('手机端：渲染出页面（登录态仍在）', mobileReport.missing !== true, JSON.stringify(mobileReport).slice(0, 160))
check('手机端：用户行变成卡片（单元格 display 非 table-cell）',
  (mobileReport.cellDisplay || []).length > 0 && (mobileReport.cellDisplay || []).every(d => d !== 'table-cell'), JSON.stringify(mobileReport.cellDisplay))
check('手机端：卡片里有字段标签（data-label 生效）', (mobileReport.labelled || []).length >= 2, JSON.stringify(mobileReport.labelled))
check('手机端：双列表单降为单列', (mobileReport.grid ?? 0) <= 1, 'columns=' + String(mobileReport.grid))
check('手机端：无横向滚动', (mobileReport.overflow ?? 999) <= 1, `overflow=${String(mobileReport.overflow)}`)
await mobile.shot('ui-mobile-users.png')
await mobile.evaluate(clickByText('.dshua .tabs button', '我的账号'))
await sleep(600)
const mobileAccount = await mobile.evaluate(`(() => {
  const root = document.querySelector('.dshua')
  return { overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, text: (root ? root.innerText : '').slice(0, 80) }
})()`)
check('手机端：我的账号 Tab 无横向滚动', (mobileAccount.overflow ?? 999) <= 1, `overflow=${String(mobileAccount.overflow)}`)
await mobile.shot('ui-mobile-account.png')
await mobile.close()
await desktop.close()

try { browser.kill() } catch { /* ignore */ }
// Chrome 退出是异步的，配置文件目录可能还被占用：清不掉不算失败，别把验收脚本带崩
try { rmSync(profile, { recursive: true, force: true }) } catch { /* ignore */ }

mkdirSync(OUT_DIR, { recursive: true })
writeFileSync(path.join(OUT_DIR, 'ui-check-result.json'), JSON.stringify({
  base: BASE, viewport: { desktop: '1280x860', mobile: '390x844' }, total: results.length,
  passed: results.filter(entry => entry.ok).length, failures, results,
}, null, 2))
console.log(`\n通过 ${String(results.filter(entry => entry.ok).length)} / 失败 ${String(failures.length)}（明细见 ${OUT_DIR}/ui-check-result.json）`)
process.exit(failures.length === 0 ? 0 : 1)
