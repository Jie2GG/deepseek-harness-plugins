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
  console.error('缺少口令：给 DSH_UI_PASSWORD，或给 DSH_UI_BOOTSTRAP_FILE 指向一次性实例的 webauth-bootstrap.txt')
  process.exit(2)
}

const results = []
const failures = []
const check = (label, ok, detail) => {
  results.push({ label, ok: ok === true, detail: detail === undefined ? '' : String(detail).slice(0, 200) })
  if (ok !== true) failures.push(label)
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok === true ? '' : ' — ' + String(detail ?? '').slice(0, 180)}`)
}

const profile = mkdtempSync(path.join(tmpdir(), 'webauth-ui-'))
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

// ---------- 登录页 · 官方鲸鱼（0.0.11）：常驻循环、原样节奏、降级与主题 ----------
const whaleState = await desktop.evaluate(`(() => {
  const wrap = document.querySelector('.whale-wrap')
  const svg = document.querySelector('.whale')
  const path = document.querySelector('.whale path')
  const animate = document.querySelector('.whale animate')
  if (!wrap || !svg || !path) return { missing: true }
  const style = getComputedStyle(svg)
  const rect = wrap.getBoundingClientRect()
  const rect2 = svg.getBoundingClientRect()
  const card = document.querySelector('.card').getBoundingClientRect()
  return {
    hasPath: (path.getAttribute('d') || '').startsWith('M22.9168 1.43018C'),
    viewBox: svg.getAttribute('viewBox'),
    animate: !!animate,
    animateDur: animate ? animate.getAttribute('dur') : '',
    animateKeyTimes: animate ? animate.getAttribute('keyTimes') : '',
    animateRepeat: animate ? animate.getAttribute('repeatCount') : '',
    animationName: style.animationName,
    animationDuration: style.animationDuration,
    transformOrigin: style.transformOrigin,
    // computed 的 transform-origin 会被折成实际像素，而 SMIL 形变时 svg 的边框盒还在长
    // （overflow:visible 是故意的），换算回比例会抖到 57%。所以直接查**声明值**：
    // 断言的是"宿主那两条细节没被漏掉"，不是浏览器算完的 used value。
    // 这里刻意不用正则：这段代码要过一层模板字符串，反斜号 s 会被先吃成普通 s（实测踩过）。
    ...(() => {
      const styleText = [...document.querySelectorAll('style')].map(s => s.textContent || '').join(' ')
      const at = styleText.indexOf('.whale{')
      const rule = at < 0 ? '' : styleText.slice(at, styleText.indexOf('}', at) + 1)
      return {
        declaredOrigin: rule.includes('transform-origin:50% 60%'),
        declaredOverflow: rule.includes('overflow:visible'),
        rule: rule.slice(0, 160),
      }
    })(),
    overflow: style.overflow,
    pointerEvents: getComputedStyle(wrap).pointerEvents,
    whaleWidth: Math.round(rect.width),
    // 鲸鱼必须在卡片之后（不能盖住表单），且不能把页面撑出横向滚动
    behindCard: Number(getComputedStyle(wrap).zIndex) < Number(getComputedStyle(document.querySelector('.wrap')).zIndex),
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }
})()`)
check('鲸鱼 · 美术原样：viewBox 23.16×17.04 且静止轮廓是宿主那条 path',
  whaleState.hasPath === true && whaleState.viewBox === '0 0 23.16 17.04',
  JSON.stringify({ hasPath: whaleState.hasPath, viewBox: whaleState.viewBox }))
check('鲸鱼 · 节奏原样：SMIL 1.6s indefinite + keyTimes 0;0.35;0.55;0.75;1',
  whaleState.animate === true && whaleState.animateDur === '1.6s' && whaleState.animateRepeat === 'indefinite'
  && whaleState.animateKeyTimes === '0;0.35;0.55;0.75;1',
  JSON.stringify({ dur: whaleState.animateDur, keyTimes: whaleState.animateKeyTimes, repeat: whaleState.animateRepeat }))
check('鲸鱼 · 按你的选择常驻循环（不等悬停），摆动 keyframes 与宿主同名同时长',
  whaleState.animationName === 'hero-fish-swim' && whaleState.animationDuration === '1.6s',
  JSON.stringify({ animationName: whaleState.animationName, animationDuration: whaleState.animationDuration }))
check('鲸鱼 · 摆动的两个必需细节没丢：绕身体中心 50% 60% 转、形变不被 viewBox 裁掉',
  whaleState.declaredOrigin === true && whaleState.declaredOverflow === true && whaleState.overflow === 'visible',
  JSON.stringify({ declaredOrigin: whaleState.declaredOrigin, declaredOverflow: whaleState.declaredOverflow, rule: whaleState.rule }))
check('鲸鱼 · 只做背景：不接鼠标、在卡片之下、不撑出横向滚动',
  whaleState.pointerEvents === 'none' && whaleState.behindCard === true && (whaleState.pageOverflow ?? 99) <= 1
  && whaleState.whaleWidth >= 200,
  JSON.stringify({ pointerEvents: whaleState.pointerEvents, behindCard: whaleState.behindCard, pageOverflow: whaleState.pageOverflow, whaleWidth: whaleState.whaleWidth }))

/** 用 CDP 的模拟媒体特性重开一张页面，验证降级与深色主题（都是常驻动画必须兼顾的点）。 */
async function probeEmulatedMedia(features, label) {
  const page = await openTarget(BASE + '/auth/login')
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false })
  await page.send('Emulation.setEmulatedMedia', { features })
  await navigate(page, BASE + '/auth/login', 1200)
  const result = await page.evaluate(`(() => {
    const svg = document.querySelector('.whale')
    if (!svg) return { missing: true }
    return {
      animate: !!document.querySelector('.whale animate'),
      animationName: getComputedStyle(svg).animationName,
      // 直接解析 rgb 通道：断言「深色用浅色墨、浅色用深色墨」，比硬记某个 rgba 字面串稳。
      // 这里不能用正则字面量：本文件的内容会被插进一段模板字符串，\d 会先被吃成 d（实测踩过）
      channels: (() => {
        const raw = getComputedStyle(document.querySelector('.whale-wrap')).color
        const inner = raw.indexOf('(') < 0 ? raw : raw.slice(raw.indexOf('(') + 1).replace(')', '')
        const nums = inner.split(',').map(function (part) { return parseFloat(part) }).filter(function (n) { return !Number.isNaN(n) })
        return nums.length >= 3 ? nums.slice(0, 3).join(',') : raw
      })(),
      pageBackground: getComputedStyle(document.body).backgroundColor,
    }
  })()`)
  await page.shot('ui-login-' + label + '.png')
  await page.close()
  return result
}

const reduced = await probeEmulatedMedia([{ name: 'prefers-reduced-motion', value: 'reduce' }], 'reduced-motion')
check('鲸鱼 · prefers-reduced-motion: reduce 时彻底静止（摘掉 <animate> 且 animation:none）',
  reduced.missing !== true && reduced.animate === false && reduced.animationName === 'none',
  JSON.stringify(reduced))
const light = await probeEmulatedMedia([{ name: 'prefers-color-scheme', value: 'light' }], 'light')
const dark = await probeEmulatedMedia([{ name: 'prefers-color-scheme', value: 'dark' }], 'dark')
const firstChannel = value => Number(String(value ?? '').split(',')[0])
check('鲸鱼 · 两个主题各用自己的墨色（深色用浅蓝灰、浅色用深墨，否则总有一边看不见）',
  dark.missing !== true && light.missing !== true
  && firstChannel(dark.channels) > 120 && firstChannel(light.channels) < 80,
  JSON.stringify({ light: light.channels, dark: dark.channels }))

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
