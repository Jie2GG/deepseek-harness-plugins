/**
 * 真浏览器验收（需要一份在跑的 DSH + 一份装了 Playwright 的检出）：
 * 用 chromium 打开 Web 界面，走一遍「发问 → 等回答 → 点编辑 → 这条提问带着「编辑」芯片
 * 出现在 DSH 官方发送框里 → 发送框左侧长出红色 ✕ → 改正文 → 在发送框里点发送 →
 * 原位换成新正文、下方历史收起、模型重新回答」，并把界面截下来。
 *
 * 上一版这一步是在气泡里长插件自己的编辑框；这一版交给宿主发送框，所以浏览器层要证明的是：
 * 1. 宿主的芯片真的贴上了（发送框里有那枚命令芯片原子块，不是纯文本；中文界面写 `/编辑#序号`）；
 * 2. 取消按钮坐在**发送键左侧**、颜色用宿主主题的错误色，点它能把用户的原草稿还回去；
 * 3. 发送框里已有内容时**先弹宿主的确认框**，取消不动草稿、覆盖才动；
 * 4. `/`、`@` 补全在编辑态下仍归宿主管（选中的引用直接落进发送框），
 *    菜单位置也不需插件插手（旧的锚定代码已随气泡编辑器一起下线）；
 * 5. 点编辑后这条提问自带的附件要**像初次发送那样长在 DSH 发送框内部的附件栏里**：图片走宿主
 *    公开的读取接口取字节、已入库文件走本插件登记的那条只读路由取字节，两边都交给宿主自己的
 *    选文件入口，卡片、缩略图、删除按钮全是宿主的；只有搬不进的才列在发送框上方那一排，
 *    正常情况下那一排整排不出现。在栏里点掉某一件，这次编辑就真的不带它。
 * 6. 接口层脚本（api-e2e.mjs）证明的是数据侧，这一层证明**界面真的长出来了、点得动、没抛错**——
 *    前几轮「点了编辑气泡全没了」「菜单离消息太远」都是只有接口层绿、浏览器里才暴露的。
 *
 * 用法：
 *   node tests/live/browser-e2e.mjs --url "http://127.0.0.1:PORT/?token=…" \
 *        [--pw-root D:\\dsh-test\\deepseek-harness] [--shots artifacts/0.0.1]
 *
 * `--pw-root` 是能 `require('playwright')` 的那个目录（默认按本机测试实例的位置）。
 * 截图写到 `--shots` 目录（默认 `artifacts/0.0.1/`，已被 git 忽略）。
 *
 * @module tests/live/browser-e2e
 */

import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const argv = process.argv.slice(2)
const flag = (name, fallback) => {
  const at = argv.indexOf(name)
  return at >= 0 ? (argv[at + 1] ?? fallback) : fallback
}

const launchUrl = flag('--url', '')
if (launchUrl === '') {
  console.error('usage: node tests/live/browser-e2e.mjs --url "http://127.0.0.1:PORT/?token=…"')
  process.exit(2)
}
const pwRoot = flag('--pw-root', 'D:\\dsh-test\\deepseek-harness')
const shotsDir = resolve(flag('--shots', 'artifacts/0.0.1'))
/** `@` 引用的靶文件放进会话所在的工作区；`--workspace` 指到那份 DSH 的默认工作区目录。 */
const workspaceDir = resolve(flag('--workspace', 'C:\\Users\\Administrator\\Documents\\deepseek-harness\\default-workspace'))
const MENTION_FILE = 'dshsession-mention-target.txt'
let mentionProbe = ''
let txtProbe = ''
/** 初次发送要带一张图：这张图就是后面那条提问的"原附件"，联动清单靠它验。 */
const ATTACH_FILE = 'dshsession-attach-probe.png'
/** 再带一个非图片文件：它进不了宿主的附件栏（没有公开取字节的接口），只能列在发送框上方那一排。 */
const ATTACH_TXT = 'dshsession-attach-probe.txt'
const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
let attachProbe = ''

let chromium
/** 依次试：包名解析 → pnpm store 里的各个 playwright 版本（新的先试）。 */
const loadPlaywright = () => {
  const attempts = []
  try {
    attempts.push(() => createRequire(resolve(pwRoot, 'package.json'))('playwright'))
  } catch { /* 根 package.json 不一定把它 hoist 出来 */ }
  const store = resolve(pwRoot, 'node_modules', '.pnpm')
  let names = []
  try {
    names = readdirSync(store).filter((name) => name.startsWith('playwright@')).sort().reverse()
  } catch { /* 不是 pnpm store 布局就算了 */ }
  for (const name of names) {
    const entry = resolve(store, name, 'node_modules', 'playwright', 'index.js')
    attempts.push(() => createRequire(entry)(entry))
  }
  for (const attempt of attempts) {
    try {
      const loaded = attempt()
      if (loaded?.chromium === undefined) continue
      // 版本要对得上已下载的浏览器：不然 launch 会报「Executable doesn't exist」，
      // 换一条来路接着试就行（同一台机器上常留着好几个 playwright 版本）。
      if (!existsSync(loaded.chromium.executablePath())) continue
      return loaded
    } catch { /* 换下一条来路 */ }
  }
  return undefined
}

const playwright = loadPlaywright()
if (playwright === undefined) {
  console.error(`取不到能用的 playwright：--pw-root ${pwRoot} 里要么能 require('playwright')，要么在 node_modules/.pnpm 下有 playwright@*，且对应的 chromium 已下载（npx playwright install chromium）`)
  process.exit(2)
}
({ chromium } = playwright)

const checks = []
const check = (name, ok, detail = '') => {
  checks.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : ` — ${detail}`}`)
}

const QUESTION = '你只回答一个词：天空是什么颜色？'
/**
 * 芯片 token 的合法形状：主干按界面语言显示（中文 `/编辑#8`、英文 `/edit#8`），
 * 验收两种都认，另外单独钉一条"这台实例是中文界面，就该用中文主干"。
 */
const TOKEN_HEAD = /^\/(?:edit|编辑)#\d+$/u
const TOKEN_HEAD_ZH = /^\/编辑#\d+$/u
/** 追加的那句才是最终问法：编辑只往发送框里追加文字，不玩键盘选区（宿主那枚芯片是原子块）。 */
const SUFFIX = '改问：你只回答一个词：草地是什么颜色？'
const DRAFT = '这段是我先在发送框里打的，别弄丢'
// 模型这一轮有时会跑去用工具、十几分钟才收（真机实测过），给足 15 分钟；
// 撞到超时先重跑一次再判，别把它当成插件的问题。
const WAIT_MODEL_MS = 900_000

await mkdir(shotsDir, { recursive: true })

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const consoleErrors = []
const pageErrors = []
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text())
})
page.on('pageerror', (error) => {
  pageErrors.push(String(error))
  consoleErrors.push(`pageerror: ${String(error)}`)
})
// 这条只读路由是本插件这轮新加的对外面：真浏览器里要看见它确实被取过、而且每次都答成功。
// 取不到字节时界面会退化成"那一排列着、仍按原样带上"，所以 HTTP 层的证据必须单独钉一条。
const routeHits = []
/** 删除那条路由的现场记录：方法、状态码与请求点名的会话（能取到就取）。 */
const deleteHits = []
/** 宿主那个归档动词的现场记录（「先归档，再删一次」那步出路会打它）。 */
const archiveHits = []
page.on('response', (response) => {
  const url = response.url()
  if (url.includes('/session-expand/attachment')) {
    routeHits.push({ status: response.status(), url: url.slice(0, 150) })
  }
  if (url.includes('/api/workspace/archiveSession')) {
    archiveHits.push({ status: response.status(), method: response.request().method() })
  }
  if (url.includes('/session-expand/delete')) {
    let asked = ''
    try {
      const body = response.request().postData()
      // postData() 在有的版本里是同步返回字符串、有的是 Promise；两种都兜住，取不到就算了。
      const text = typeof body === 'string' ? body : ''
      asked = String(JSON.parse(text)?.sessionId ?? '')
    } catch { /* 断言只看方法、状态码与界面上的结果 */ }
    deleteHits.push({ status: response.status(), method: response.request().method(), asked })
  }
})

/** 失败时把当时的界面状态留下，便于回看。 */
const snapshot = async (tag) => {
  const file = resolve(shotsDir, `browser-${tag}.png`)
  await page.screenshot({ path: file, fullPage: false }).catch(() => {})
  const text = await page.evaluate(() => document.body.innerText.slice(0, 400)).catch(() => '')
  return `${file}｜${text.replace(/\s+/gu, ' ').slice(0, 120)}`
}

const shoot = async (tag) => {
  const file = resolve(shotsDir, `browser-${tag}.png`)
  await page.screenshot({ path: file, fullPage: false })
  return file
}

const step = async (label, fn, timeout) => {
  try {
    await fn(timeout)
  } catch {
    check(label, false, `超时；当时界面：${await snapshot('stuck')}`)
    return false
  }
  return true
}

try {
  await page.goto(launchUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  if (!await step('打开了 Web 界面（输入卡片就位）', (t) => page.waitForSelector('[data-composer-card]', { timeout: t }), 60_000)) throw new Error('no composer')

  const findInput = () => page.$('[data-composer-card] [contenteditable="true"], [data-composer-card] textarea')
  // 全新的实例会停在「选择工作区」：不选工作区，输入区根本不长出来。先从侧栏进默认工作区。
  let editor = await findInput()
  if (editor === null) {
    let picked = '默认工作区'
    try {
      await page.getByText(picked, { exact: true }).first().click({ timeout: 8_000 })
    } catch {
      picked = 'Default Workspace'
      await page.getByText(picked, { exact: true }).first().click({ timeout: 8_000 })
    }
    await page.waitForSelector('[data-composer-card] [contenteditable="true"], [data-composer-card] textarea', { timeout: 30_000 })
    editor = await findInput()
    check('工作区就位（默认工作区）后才出现输入区', editor !== null, `点的是「${picked}」`)
  } else {
    check('输入区已在位（无需再选工作区）', true)
  }
  if (editor === null) {
    check('输入卡里找到可输入区', false, await snapshot('no-input'))
    throw new Error('no input')
  }

  /** 发送框里此刻的样子：草稿正文、宿主的芯片、红色 ✕ 与发送键的位置和颜色。 */
  const composerChrome = () => page.evaluate(() => {
    const card = document.querySelector('[data-composer-card]')
    const box = (el) => {
      if (el === null || el === undefined) return null
      const r = el.getBoundingClientRect()
      return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) }
    }
    const text = (el) => (el === null || el === undefined ? null : (el.innerText ?? '').replace(/\s+/gu, ' ').trim())
    // 座位外壳是 display:contents（scoped-slots.tsx:1357），量不出东西；这个座位里可能还套着
    // 中性外壳，所以取整颗子树里所有有盒子的元素的并集，才是这个控件在行里真正占的那一段。
    const unionBox = (el) => {
      if (el === null || el === undefined) return null
      let left = Infinity
      let right = -Infinity
      let top = Infinity
      let bottom = -Infinity
      for (const node of [el, ...Array.from(el.querySelectorAll('*'))]) {
        const r = node.getBoundingClientRect()
        if (r.width === 0 || r.height === 0) continue
        if (r.left < left) left = r.left
        if (r.right > right) right = r.right
        if (r.top < top) top = r.top
        if (r.bottom > bottom) bottom = r.bottom
      }
      if (!Number.isFinite(left) || !Number.isFinite(top)) return null
      return { left: Math.round(left), right: Math.round(right), top: Math.round(top), bottom: Math.round(bottom), width: Math.round(right - left), height: Math.round(bottom - top) }
    }
    const cancel = card?.querySelector('[data-dshsession-action="cancel-edit"]') ?? null
    const submit = card?.querySelector('button[class*="primary"]') ?? null
    // 模型选择框：宿主给这个座位的地址就是 [data-slot="conversation.input.model"]。
    const model = unionBox(card?.querySelector('[data-slot="conversation.input.model"]') ?? null)
    // 宿主自己那颗加号（.add）：取消那颗的形状、底色、字形都照它，所以拿它当现场对照物。
    const add = card?.querySelector('button[class*="add"]') ?? null
    // 那颗的笔画是官方加号转 45°：从 computed transform 的 matrix 反解角度（rotate(45deg) 的 sin/cos）。
    const markAngle = (el) => {
      const svg = el?.querySelector('svg') ?? null
      if (svg === null) return null
      const m = /matrix\(([^)]+)\)/u.exec(window.getComputedStyle(svg).transform)
      if (m === null) return null
      const parts = m[1].split(',').map((raw) => Number.parseFloat(raw))
      if (parts.length < 2 || parts.some((n) => Number.isNaN(n))) return null
      return Math.round(Math.atan2(parts[1], parts[0]) * 180 / Math.PI)
    }
    // 宿主的命令芯片：外壳类的名字里带 chip（CSS 模块哈希，只用于测试取证，没写进插件样式）。
    const chips = Array.from(card?.querySelectorAll('span[class*="chip"]') ?? []).map((el) => text(el))
    // 引用芯片与"文本引用"是两回事：前者是宿主 data-composer-chip="reference" 的原子块（只显示文件名），
    // 后者是一段 @绝对路径 被宿主扫出来的下划线样式（看着就像一条链接）。
    const refChips = Array.from(card?.querySelectorAll('[data-composer-chip="reference"]') ?? [])
      .map((el) => text(el))
    const textRefs = Array.from(card?.querySelectorAll('[data-composer-text-ref]') ?? [])
      .map((el) => text(el))
    // 颜色一律现场探：写一个用宿主 token 的临时元素，再跟按钮上的实际值比，
    // 这样"红来自宿主主题、底色跟加号同一档"是数字证据，不是看类名在不在。
    const probeVar = (name) => {
      const el = document.createElement('span')
      el.style.color = `var(${name})`
      document.body.appendChild(el)
      const value = window.getComputedStyle(el).color
      el.remove()
      return value
    }
    let want = ''
    let wantFill = ''
    if (cancel !== null) {
      want = probeVar('--dsw-alias-state-error-primary')
      wantFill = probeVar('--dsw-specific-selector')
    }
    return {
      draft: text(card?.querySelector('[contenteditable]') ?? null),
      cancel: box(cancel),
      cancelColor: cancel === null ? null : window.getComputedStyle(cancel).color,
      cancelFill: cancel === null ? null : window.getComputedStyle(cancel).backgroundColor,
      cancelMarkAngle: markAngle(cancel),
      errorColor: want,
      selectorFill: wantFill,
      add: box(add),
      addFill: add === null ? null : window.getComputedStyle(add).backgroundColor,
      model,
      submit: box(submit),
      submitFill: submit === null ? null : window.getComputedStyle(submit).backgroundColor,
      submitText: text(submit),
      chips,
      refChips,
      textRefs,
      // 旧的"贴着消息行的编辑框"整套都不该再出现。
      legacyEditor: document.querySelectorAll('[data-dshsession-role="edit-bubble"], [data-dshsession-panel]').length,
      textareas: Array.from(document.querySelectorAll('textarea')).filter((el) => el.getBoundingClientRect().height > 0).length,
      menuStyleTags: document.querySelectorAll('style[data-dshsession-menu]').length,
    }
  })
  /** 会话那一侧的样子：用户行数、官方气泡、编辑按钮是不是被点亮。 */
  /** 发送框上方那一排此刻的样子：只在"有附件没能搬进发送框"时出现（present 为 false 就是没出现）。 */
  const dockState = () => page.evaluate(() => {
    const strip = document.querySelector('[data-dshsession-role="attachments"]')
    const items = Array.from(document.querySelectorAll('[data-dshsession-attachment]')).map((el) => {
      const img = el.querySelector('img')
      return {
        id: el.getAttribute('data-dshsession-attachment') ?? '',
        state: el.getAttribute('data-dshsession-state') ?? '',
        name: (el.querySelector('[class*="attach-name"]')?.textContent ?? '').trim(),
        // 只截前 24 个字符看协议头：宿主给的是 blob:（或退化的 data:），插件不该自己拼地址
        img: img === null ? null : String(img.currentSrc || img.src || '').slice(0, 24),
        toggle: (el.querySelector('[data-dshsession-action="toggle-attachment"]')?.getAttribute('aria-label') ?? '').trim(),
      }
    })
    return {
      present: strip !== null,
      items,
      text: strip === null ? '' : (strip.textContent ?? '').replace(/\s+/gu, ' ').slice(0, 90),
    }
  })
  /** 宿主发送框自己的附件栏此刻有什么（卡片、缩略图、删除按钮全是宿主的）。 */
  const railState = () => page.evaluate(() => {
    const card = document.querySelector('[data-composer-card]')
    const rail = card?.querySelector('[class*="rail"]') ?? null
    const images = Array.from(rail?.querySelectorAll('[class*="imageItem"]') ?? []).map((el) => {
      const img = el.querySelector('img')
      return {
        alt: img === null ? '' : (img.getAttribute('alt') ?? ''),
        src: img === null ? '' : String(img.currentSrc || img.src || '').slice(0, 24),
        removable: el.querySelector('[class*="remove"]') !== null,
      }
    })
    const files = Array.from(rail?.querySelectorAll('[class*="file"], [class*="card"]') ?? [])
      .map((el) => (el.textContent ?? '').replace(/\s+/gu, ' ').trim())
      .filter((text) => text !== '')
    return {
      present: rail !== null,
      images,
      files,
      // 宿主给每件卡片配了自己的删除按钮（图片 `css.remove`、文件 FileCard 也是 `css.remove`）：
      // 数一下它，才能说明"要不要带这件"这件事现在归宿主的栏管，不归插件那一排管。
      removes: rail === null ? 0 : rail.querySelectorAll('[class*="remove"]').length,
      text: (rail?.textContent ?? '').replace(/\s+/gu, ' ').trim().slice(0, 160),
    }
  })
  /** 气泡里这条提问的宿主附件区里有哪几件（图片与文件都在同一个区里）。 */
  const bubbleAttachments = () => page.evaluate(() => {
    const area = document.querySelector('[data-chat-flow-kind="user"] [data-message-attachments]')
    if (area === null) return { present: false, images: 0, text: '' }
    return {
      present: true,
      images: area.querySelectorAll('img').length,
      text: (area.textContent ?? '').replace(/\s+/gu, ' ').trim().slice(0, 160),
    }
  })
  const rowChrome = () => page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('[data-chat-flow-kind="user"]'))
    const lit = document.querySelectorAll('[data-dshsession-action="edit"][data-dshsession-state="active"]').length
    return {
      rows: rows.length,
      texts: rows.map((el) => (el.innerText ?? '').replace(/\s+/gu, ' ')),
      bubble: document.querySelectorAll('[data-message-bubble]').length,
      lit,
      stepper: document.querySelector('[data-dshsession-action="count"]')?.textContent ?? null,
    }
  })

  await editor.click()
  await page.keyboard.type(QUESTION)
  // 用宿主自己的附件入口加一张图：这就是"原消息的附件"，编辑时要用它验联动清单。
  // 用宿主自己的附件入口加一张图 + 一个 txt 文件：这就是"原消息的附件"，
  // 图片该搬进宿主的附件栏、txt 搬不进去只能列在发送框上方那一排，两个都得验。
  attachProbe = join(workspaceDir, ATTACH_FILE)
  writeFileSync(attachProbe, Buffer.from(TINY_PNG_BASE64, 'base64'))
  txtProbe = join(workspaceDir, ATTACH_TXT)
  writeFileSync(txtProbe, '本插件真机验收的临时附件，可删。\n', 'utf8')
  const fileInput = page.locator('[data-composer-card] input[type="file"]').first()
  const hasFileInput = (await fileInput.count()) > 0
  check('发送框里有宿主自己的文件入口（初次发送带附件靠它）', hasFileInput,
    hasFileInput ? 'input[type=file] 在' : '没找到宿主那个隐藏 input，附件这一步只能跳过')
  if (hasFileInput) {
    await fileInput.setInputFiles(attachProbe)
    await page.waitForTimeout(1200)
    await fileInput.setInputFiles(txtProbe)
    await page.waitForTimeout(2200)
    const staged = await railState()
    check('初次发送前：图片已经在宿主的附件栏里排好', staged.images.length >= 1, JSON.stringify(staged.images))
    check('初次发送前：txt 也在栏里，宿主对它只显示名字与体积（不预览）',
      staged.text.includes(ATTACH_TXT) && /TXT/iu.test(staged.text) && staged.images.length === 1,
    `附件栏文案：${staged.text.slice(0, 120)}｜图片 ${String(staged.images.length)} 张`)
  }
  await page.keyboard.press('Enter')

  if (!await step('提问发出后出现了用户消息行', (t) => page.waitForSelector('[data-dshsession-action="edit"]', { timeout: t }), 90_000)) throw new Error('no row')
  const answerKind = '[data-chat-flow-kind="assistant-step"], [data-chat-flow-kind="turn-tail"], [data-chat-flow-kind="turn-process"]'
  if (!await step('模型给出了回答（编辑要在生成结束后才允许）', (t) => page.waitForSelector(answerKind, { timeout: t }), WAIT_MODEL_MS)) throw new Error('no answer')
  // 生成结束的判据：没有正在跑的轮次（编辑守卫在忙时也会拒绝）。
  await page.waitForTimeout(1_500)

  const idle = await composerChrome()
  const idleRows = await rowChrome()
  check('接管后仍只有一条用户行在渲染', idleRows.rows === 1, `用户行数 ${String(idleRows.rows)}`)
  check('显示态用的是宿主官方气泡', idleRows.bubble >= 1, `官方气泡 ${String(idleRows.bubble)} 个`)
  check('没在编辑时：发送框里没有芯片、也没有取消按钮',
    idle.chips.length === 0 && idle.cancel === null, JSON.stringify(idle))
  check('气泡里没有插件自己的编辑框残留（旧形态已下线）',
    idle.legacyEditor === 0 && idle.textareas === 0, `旧编辑框 ${String(idle.legacyEditor)} 个｜可见 textarea ${String(idle.textareas)} 个`)
  const baseline = await bubbleAttachments()
  check('初次发送后：气泡里有宿主的附件区，两张都在（这条的"原附件"基线）',
    hasFileInput && baseline.present && baseline.images >= 1 && baseline.text.includes(ATTACH_TXT),
  JSON.stringify(baseline))
  check('没在编辑时：发送框上方不该有那一排（清单只在编辑这条时出现）', (await dockState()).present === false,
    JSON.stringify(await dockState()))

  // ---- 发送框里已有内容：先弹宿主的确认框，不偷偷覆盖用户的草稿 ----
  await editor.click()
  await page.keyboard.type(DRAFT)
  await page.click('[data-dshsession-action="edit"]')
  if (!await step('发送框里已有草稿：弹出覆盖确认', (t) => page.waitForSelector('[data-dshsession-preview="edit"]', { timeout: t }), 15_000)) throw new Error('no dialog')
  const dirty = await composerChrome()
  const dialog = await page.evaluate(() => {
    const card = document.querySelector('[role="dialog"]') ?? document.querySelector('[aria-modal="true"]')
    const hit = (label) => Array.from(document.querySelectorAll('button')).some((el) => (el.textContent ?? '').trim() === label)
    return {
      chrome: card !== null,
      editing: document.querySelector('[data-dshsession-preview="edit"]')?.textContent ?? '',
      draftSide: document.querySelector('[data-dshsession-preview="draft"]')?.textContent ?? '',
      replace: hit('覆盖') || hit('Replace'),
      keep: hit('取消') || hit('Cancel'),
    }
  })
  check('确认框是宿主那个 Modal（有对话框角色与遮罩）', dialog.chrome, JSON.stringify(dialog))
  check('确认框把两边内容都写清楚了：要编辑的提问 / 将被替换的草稿',
    dialog.editing.includes(QUESTION.slice(0, 8)) && dialog.draftSide.includes(DRAFT),
  `编辑：${dialog.editing.slice(0, 40)}｜草稿：${dialog.draftSide.slice(0, 40)}`)
  check('确认框有「覆盖」和「取消」两个按钮', dialog.replace && dialog.keep, JSON.stringify(dialog))
  check('弹窗出现时发送框一个字都没被动', dirty.draft === DRAFT && dirty.cancel === null,
    `发送框：${JSON.stringify(dirty.draft)}`)
  await shoot('overwrite-dialog')

  await page.getByRole('button', { name: /取消|Cancel/u }).last().click()
  if (!await step('点取消：确认框收起，草稿仍在', (t) => page.waitForSelector('[data-dshsession-preview="edit"]', { state: 'detached', timeout: t }), 10_000)) throw new Error('dialog stuck')
  const kept = await composerChrome()
  check('点取消后用户的草稿原样留着', kept.draft === DRAFT && kept.cancel === null, `发送框：${JSON.stringify(kept.draft)}`)
  check('只在问要不要覆盖、还没进编辑：清单不该先长出来', (await dockState()).present === false,
    JSON.stringify(await dockState()))

  // 再来一次，这回覆盖：发送框被换成「芯片 + 这条提问」。
  await page.click('[data-dshsession-action="edit"]')
  await page.waitForSelector('[data-dshsession-preview="edit"]', { timeout: 15_000 })
  await page.click('[data-dshsession-action="overwrite-replace"]')
  if (!await step('点覆盖：编辑芯片贴进发送框', (t) => page.waitForSelector('[data-dshsession-action="cancel-edit"]', { timeout: t }), 15_000)) throw new Error('no chip')
  const armed = await composerChrome()
  const armedRows = await rowChrome()
  check('覆盖后发送框里是宿主的命令芯片（原子块，不是纯文本）',
    armed.chips.some((chip) => TOKEN_HEAD.test(chip)), `芯片：${JSON.stringify(armed.chips)}`)
  check('这台实例是中文界面，那枚标记就该显示 /编辑#序号（不是英文那一串）',
    armed.chips.some((chip) => TOKEN_HEAD_ZH.test(chip)), `芯片：${JSON.stringify(armed.chips)}`)
  check('发送框正文是「token + 这条提问」',
    armed.draft !== null && armed.draft.includes(QUESTION)
    && TOKEN_HEAD.test(String(armed.draft ?? '').trim().split(/\s+/u)[0] ?? ''),
  `发送框：${String(armed.draft)?.slice(0, 60)}`)
  check('正在编辑这条的用户行把编辑按钮点亮', armedRows.lit === 1, `点亮 ${String(armedRows.lit)} 条`)

  // 这一轮修掉的 bug 要现场证据：已经在编辑态里**再点一次「编辑」**，正文一个字都不能少。
  // 宿主的"换正文"是异步落地的，插件原先照字面 token 长度去顶行首，而那一刻行首还是上一枚
  // 活芯片（detect 坐标里一枚芯片只占一格），实测把正文开头吃掉五个字，发出去就是少字的正文。
  const beforeReArm = await composerChrome()
  await page.click('[data-dshsession-action="edit"]')
  await page.waitForTimeout(1_200)
  if (await page.$('[data-dshsession-action="overwrite-replace"]') !== null) {
    await page.click('[data-dshsession-action="overwrite-replace"]')
    await page.waitForTimeout(1_200)
  }
  if (!await step('重复点「编辑」之后还在编辑态（红色 ✕ 仍在）', (t) => page.waitForSelector('[data-dshsession-action="cancel-edit"]', { timeout: t }), 15_000)) throw new Error('re-arm lost the edit')
  const afterReArm = await composerChrome()
  check('重复点「编辑」不吃正文：发送框里那一行前后一模一样',
    beforeReArm.draft !== null && afterReArm.draft === beforeReArm.draft,
  `点之前：${String(beforeReArm.draft)?.slice(0, 70)}｜点之后：${String(afterReArm.draft)?.slice(0, 70)}`)
  check('重复点「编辑」之后行首仍是宿主的命令芯片',
    afterReArm.chips.some((chip) => TOKEN_HEAD.test(chip)), `芯片：${JSON.stringify(afterReArm.chips)}`)
  // 这一轮的主角：点编辑后，这条自带的**图片**要出现在宿主发送框自己的附件栏里，
  // 跟初次发送同一个位置、同一副卡片（宿主的缩略图与删除按钮）；进不去栏的 txt 才列在上方那一排。
  if (!await step('点编辑后图片搬进了宿主自己的附件栏', (t) => page.waitForFunction(
    () => {
      const card = document.querySelector('[data-composer-card]')
      const rail = card?.querySelector('[class*="rail"]')
      if (rail === null || rail === undefined) return false
      return Array.from(rail.querySelectorAll('img')).some((el) => {
        const name = el.getAttribute('alt') ?? ''
        return name.includes('dshsession-attach-probe') && /^(blob:|data:)/u.test(String(el.currentSrc || el.src || ''))
      })
    },
    null, { timeout: t },
  ), 20_000)) throw new Error('no rail image')
  const fileStaged = await step('这条自带的 txt 也搬进了宿主发送框的附件栏（字节是从那条只读路由取回的）', (t) => page.waitForFunction(
    (want) => {
      const rail = document.querySelector('[data-composer-card] [class*="rail"]')
      return rail !== null && String(rail.textContent ?? '').includes(want)
    },
    ATTACH_TXT, { timeout: t },
  ), 25_000)
  check('txt 搬进了宿主栏（初次发送时它就长在同一个位置）', fileStaged,
    '等不到就是那条只读路由没把字节交回浏览器')
  const railArmed = await railState()
  check('栏里那张图是宿主的卡片：有缩略图、也有宿主自己的删除按钮',
    railArmed.images.some((item) => item.removable && /^(blob:|data:)/u.test(item.src)),
  JSON.stringify(railArmed.images))
  check('txt 也在宿主栏里，卡片只有名字与体积（宿主的 FileCard，只有图片能预览）',
    railArmed.text.includes(ATTACH_TXT) && /TXT/iu.test(railArmed.text),
  `附件栏文案：${railArmed.text.slice(0, 140)}`)
  check('两件都由宿主自己的删除按钮管着（要不要带这件归栏管，插件不再另列一排）',
    railArmed.removes >= 2, `删除按钮 ${String(railArmed.removes)} 个`)
  const dockArmed = await dockState()
  check('两件都搬成了：发送框上方那一排整排不出现（只有搬不进的才会列在那里）',
    dockArmed.present === false, JSON.stringify(dockArmed))
  check('取消按钮坐在发送键左侧、同一行',
    armed.cancel !== null && armed.submit !== null && armed.cancel.right <= armed.submit.left + 1
    && Math.abs((armed.cancel.top + armed.cancel.bottom) / 2 - (armed.submit.top + armed.submit.bottom) / 2) <= 10,
  `取消 ${JSON.stringify(armed.cancel)}｜发送 ${JSON.stringify(armed.submit)}`)
  // 宿主把 right 与 model 渲染进同一个 flex 行（InputBar.tsx:543-548）：这一条盯的就是
  // 插件样式里那个 order 真的生效了，按钮落在「模型框右侧、发送键左侧」那一格。
  check('取消按钮在模型选择框右侧（order 生效，没被宿主的行顺序压住）',
    armed.cancel !== null && armed.model !== null && armed.cancel.left >= armed.model.right - 1,
  `取消 ${JSON.stringify(armed.cancel)}｜模型框 ${JSON.stringify(armed.model)}`)
  // 形态照宿主自己那颗加号：同尺寸、同底色（都现场比对，不写死数），只有笔画是红的。
  check('取消那颗与宿主那颗加号同尺寸、同底色（形状照它，红只用在笔画上）',
    armed.cancel !== null && armed.add !== null
    && armed.cancel.width === armed.add.width && armed.cancel.height === armed.add.height
    && armed.cancelFill !== null && armed.addFill !== null && armed.cancelFill === armed.addFill,
  `取消 ${String(armed.cancel?.width)}×${String(armed.cancel?.height)} ${String(armed.cancelFill)}｜加号 ${String(armed.add?.width)}×${String(armed.add?.height)} ${String(armed.addFill)}`)
  check('那颗的底色现场等于宿主 --dsw-specific-selector（跟加号同一个 token，不是插件调的灰）',
    armed.cancelFill !== null && armed.selectorFill !== '' && armed.cancelFill === armed.selectorFill,
  `按钮底色 ${String(armed.cancelFill)}｜宿主 token ${String(armed.selectorFill)}`)
  // 间距：宿主那一行的 gap 是 12px，但 standardControls 与发送键之间夹着一个宽 0 的 activity 壳，
  // 多吃一道 gap ⇒ 实测 24px。插件样式里补掉那一道，所以左右两段必须一样宽。
  check('那颗与发送键的间距 == 与模型框的间距（补掉宿主那一行多出来的一道 gap）',
    armed.cancel !== null && armed.model !== null && armed.submit !== null
    && armed.submit.left - armed.cancel.right === armed.cancel.left - armed.model.right
    && armed.submit.left - armed.cancel.right > 0,
  `左距 ${String(armed.cancel !== null && armed.model !== null ? armed.cancel.left - armed.model.right : null)}｜右距 ${String(armed.cancel !== null && armed.submit !== null ? armed.submit.left - armed.cancel.right : null)}`)
  check('那颗的红是宿主主题的错误色（画在笔画上），不是插件自己调的色值',
    armed.cancelColor !== null && armed.errorColor !== '' && armed.cancelColor === armed.errorColor,
  `笔画色 ${String(armed.cancelColor)}｜宿主 token ${String(armed.errorColor)}`)
  // ✕ 是把官方加号转 45° 得到的（不是自绘字形）：现场确认那颗字形真的被转了 45°。
  check('那颗的笔画是官方加号转了 45°（computed transform 反解出 45）',
    armed.cancelMarkAngle === 45, `实测角度 ${String(armed.cancelMarkAngle)}`)
  await shoot('editing-composer')

  // 芯片被删 = 退出编辑：这里先验证取消按钮的行为，再从菜单里把标记贴回去。
  await page.click('[data-dshsession-action="cancel-edit"]')
  if (!await step('点红色 ✕：用户的草稿被还回发送框', (t) => page.waitForFunction(
    (want) => (document.querySelector('[data-composer-card] [contenteditable]')?.innerText ?? '').replace(/\s+/gu, ' ').trim() === want,
    DRAFT, { timeout: t },
  ), 10_000)) throw new Error('draft not restored')
  const backed = await composerChrome()
  const backedRows = await rowChrome()
  check('取消后编辑态消失（没有芯片、没有取消按钮、行不再点亮）',
    backed.chips.length === 0 && backed.cancel === null && backedRows.lit === 0, JSON.stringify(backed))
  check('取消还回的是用户编辑前那份草稿', backed.draft === DRAFT, `发送框：${JSON.stringify(backed.draft)}`)
  const backedRail = await railState()
  check('取消编辑：搬进宿主栏里的图片与文件一起撤走，栏里不留插件塞的东西',
    backedRail.images.length === 0 && !backedRail.text.includes(ATTACH_TXT), JSON.stringify(backedRail))
  check('取消后那一排也不该出现（这次编辑整个作废）', (await dockState()).present === false)

  // 清空发送框，走"空框直接进编辑"那条正常路径。
  await editor.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.press('Delete')
  await page.waitForFunction(() => (document.querySelector('[data-composer-card] [contenteditable]')?.innerText ?? '').trim() === '', null, { timeout: 10_000 })
  await page.click('[data-dshsession-action="edit"]')
  if (!await step('空发送框直接进编辑态', (t) => page.waitForSelector('[data-dshsession-action="cancel-edit"]', { timeout: t }), 15_000)) throw new Error('no arm')
  const ready = await composerChrome()
  check('空框进编辑：没有再弹确认', await page.$('[data-dshsession-preview="edit"]') === null && ready.chips.length >= 1,
    `芯片 ${JSON.stringify(ready.chips)}`)

  // ---- 编辑态下宿主的补全照常可用：打 `@` 选一个文件引用，直接落进发送框 ----
  try {
    mentionProbe = join(workspaceDir, MENTION_FILE)
    writeFileSync(mentionProbe, '本插件真机验收的临时文件，可删。\n', 'utf8')
    await editor.click()
    await page.keyboard.press('End')
    await page.keyboard.type(` 参考 @${MENTION_FILE.slice(0, 14)}`)
    let found = false
    try {
      await page.waitForFunction((want) => Array.from(document.querySelectorAll('[role="listbox"]'))
        .filter((el) => el.getBoundingClientRect().height > 0)
        .some((el) => (el.textContent ?? '').includes(want)), MENTION_FILE.slice(0, 14), { timeout: 20_000 })
      found = true
    } catch { /* 断言时报出来 */ }
    const menu = await page.evaluate(() => {
      const boxes = Array.from(document.querySelectorAll('[role="listbox"]')).filter((el) => el.getBoundingClientRect().height > 0)
      const menu = document.querySelector('[data-trigger-menu]')
      const card = document.querySelector('[data-composer-card]')
      const box = (el) => (el === null || el === undefined ? null : el.getBoundingClientRect())
      const menuBox = box(menu)
      const cardBox = box(card)
      return {
        text: boxes.map((el) => (el.textContent ?? '').replace(/\s+/gu, ' ')).join(' | ').slice(0, 400),
        // 菜单该由宿主自己摆在发送框上方：插件不再插手（旧的锚定已下线）。
        atHostDefault: menuBox !== null && cardBox !== null && Math.abs(menuBox.bottom - (cardBox.top - 4)) <= 8,
      }
    })
    check('编辑态下打 @ 仍出宿主的文件引用菜单', found && menu.text.includes(MENTION_FILE.slice(0, 14)),
      `菜单：${menu.text === '' ? '没弹出来' : menu.text.slice(0, 90)}`)
    check('补全菜单停在宿主自己的默认位置（发送框上方），插件没有插手', menu.atHostDefault,
      `菜单贴发送框=${String(menu.atHostDefault)}｜锚定样式残留=${String(ready.menuStyleTags)} 份`)
    await shoot('at-menu-in-composer')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(600)
    const mentioned = await composerChrome()
    check('@ 采纳后引用直接落进发送框（宿主的 composer 自己应用，没走插件转发）',
      mentioned.draft !== null && mentioned.draft.includes('dshsession-mention-target'),
    `发送框：${String(mentioned.draft)?.slice(0, 120)}`)
    check('采纳引用不影响编辑芯片：还在 claimed 相位（取消按钮仍在）',
    mentioned.cancel !== null && mentioned.chips.some((chip) => TOKEN_HEAD.test(chip)),
    `芯片 ${JSON.stringify(mentioned.chips)}`)
  } catch (error) {
    check('编辑态下的 @ 引用', false, String(error))
  }

  // 关键：清空发送框再点编辑是一次新的接管——上一次搬进栏里的两件要先从栏里撤掉（不堆两份），
  // 每一件又重新从宿主栏里管起来，所以那一排仍然不出现。
  const readyFileStaged = await step('重新接管后 txt 又回到了宿主栏里', (t) => page.waitForFunction(
    (want) => {
      const rail = document.querySelector('[data-composer-card] [class*="rail"]')
      return rail !== null && String(rail.textContent ?? '').includes(want)
    },
    ATTACH_TXT, { timeout: t },
  ), 25_000)
  check('重新接管后 txt 又搬进了宿主栏（每次 arm 都重新接管一遍）', readyFileStaged,
    '等不到就是重接管时没重新取字节')
  const readyDock = await dockState()
  check('重新进编辑：那一排仍然不出现（没什么要交给我们自己记账）',
    readyDock.present === false, JSON.stringify(readyDock))
  const readyRail = await railState()
  check('重新接管后宿主栏里仍只有一份这张图（上一次搬进去的已撤销，不堆两份）',
    readyRail.images.filter((item) => String(item.alt).includes('dshsession-attach-probe')).length === 1,
  JSON.stringify(readyRail.images))

  // 用户就在宿主的附件栏里把这张图删掉（宿主自己的删除按钮）：这次编辑从此不带它。
  const removeButton = page.locator('[data-composer-card] [class*="rail"] [class*="remove"]').first()
  check('宿主给栏里那张图配了自己的删除按钮', (await removeButton.count()) > 0)
  await removeButton.click()
  await page.waitForTimeout(1000)
  const railCleared = await railState()
  check('点宿主的删除按钮，图就从栏里走了',
    railCleared.images.filter((item) => String(item.alt).includes('dshsession-attach-probe')).length === 0,
  JSON.stringify(railCleared.images))
  check('在栏里点掉一件不算"搬不进"：那一排不该因此冒出来', (await dockState()).present === false,
    JSON.stringify(await dockState()))
  check('点掉图片后 txt 仍在宿主栏里（只少用户点掉的那一件）',
    railCleared.text.includes(ATTACH_TXT), `附件栏文案：${railCleared.text.slice(0, 140)}`)

  // 追加最终问法（宿主那枚芯片是原子块，选区不好控，追加最能说明"发送的就是框里的正文"）。
  await editor.click()
  await page.keyboard.press('End')
  await page.keyboard.type(` ${SUFFIX}`)
  await shoot('editing-typed')

  // 就用用户那条路：点宿主的发送键提交这次编辑（找不到才退回按 Enter）。
  const sendButton = await page.$('[data-composer-card] button[class*="primary"]')
  check('发送键找得到（点它提交这次编辑）', sendButton !== null,
    sendButton === null ? '宿主没给 primary 类名，改按 Enter 发送' : '点的是宿主自己的发送键')
  if (sendButton !== null) {
    await sendButton.click()
  } else {
    await page.keyboard.press('Enter')
  }

  if (!await step('发送后编辑芯片与取消按钮一起消失（宿主清空了发送框）', (t) => page.waitForFunction(
    () => {
      const card = document.querySelector('[data-composer-card]')
      const cancel = card?.querySelector('[data-dshsession-action="cancel-edit"]')
      const chip = Array.from(card?.querySelectorAll('span[class*="chip"]') ?? [])
      const draft = (card?.querySelector('[contenteditable]')?.innerText ?? '').trim()
      return cancel === null && chip.length === 0 && draft === ''
    },
    null, { timeout: t },
  ), 30_000)) throw new Error('composer stuck')
  // 这一轮的收尾判据要两件事同时成立：答案里出现了"绿色"，而且不再"深度求索中"。
  // 只看第一个条件会过早放行 —— 模型在思考段里就可能先冒出"绿色"，那一轮还没收完，
  // 后面的分支显示检查就会抓不到那一行（实测踩过：49 秒那一轮仍在跑）。
  if (!await step('模型从新内容重新回答，且这一轮已经收完', (t) => page.waitForFunction(
    () => {
      const answered = Array.from(document.querySelectorAll(
        '[data-chat-flow-kind="assistant-step"], [data-chat-flow-kind="turn-tail"]',
      )).some((el) => /绿|green/iu.test(el.textContent ?? ''))
      const running = Array.from(document.querySelectorAll(
        '[data-chat-flow-kind="turn-process"], [data-chat-flow-kind="assistant-step"], [data-chat-flow-kind="turn-tail"]',
      )).some((el) => /深度求索中|生成中|请求中|Thinking/iu.test(el.textContent ?? ''))
      return answered && !running
    },
    null,
    { timeout: t },
  ), WAIT_MODEL_MS)) throw new Error('no fresh answer')
  await page.waitForTimeout(1_000)

  if (!await step('发送后时间左侧出现版本切换器 2/2', (t) => page.waitForFunction(
    () => document.querySelector('[data-dshsession-action="count"]')?.textContent === '2/2',
    null, { timeout: t },
  ), 30_000)) throw new Error('no stepper')

  const sent = await composerChrome()
  check('编辑落定后不再有任何编辑态痕迹', sent.cancel === null && sent.chips.length === 0 && sent.legacyEditor === 0,
    JSON.stringify({ cancel: sent.cancel, chips: sent.chips, legacyEditor: sent.legacyEditor }))
  check('旧形态的徽标与「查看原消息」折叠已经取消',
    await page.evaluate(() => document.querySelectorAll('.dshsession-tags, .dshsession-original').length) === 0)
  check('箭头用的是宿主官方 chevron 字形', await page.evaluate(() => {
    const icon = document.querySelector('[data-dshsession-action="prev"] svg')
    return icon !== null && String(icon.getAttribute('data-icon') ?? '').includes('chevron-left')
  }))

  /** 某一类对话行是否显示：行还在 DOM 里但 display 为 none，就是被点名收起了。 */
  const kindVisible = (flowKind) => page.evaluate((name) => {
    const rows = Array.from(document.querySelectorAll(`[data-chat-flow-kind="${name}"]`))
    if (rows.length === 0) return { found: false, visible: false }
    return { found: true, visible: rows.some((el) => window.getComputedStyle(el).display !== 'none') }
  }, flowKind)

  // 用户提的两行提示：命令行「edit-message …」与「已请求继续生成」。记录仍留在日志里，界面不再显示。
  const commandRow = await kindVisible('command')
  const triggerRow = await kindVisible('turn-trigger')
  check('命令行不再显示（记录还在日志里，只是界面点名收起）',
    commandRow.found && !commandRow.visible, JSON.stringify(commandRow))
  check('「已请求继续生成」那一行也不再显示',
    triggerRow.found && !triggerRow.visible, JSON.stringify(triggerRow))
  check('点名隐藏用的是宿主挂在行上的身份键，并限定在本会话', await page.evaluate(() => {
    const css = Array.from(document.querySelectorAll('style[data-dshsession-style]'))
      .map((el) => el.textContent ?? '').join('\n')
    const commandRule = /\[data-conversation-session="[^"]+"\]\s*\[data-chat-node-key="7:command[^"]*"\]/u.test(css)
    const wakeRule = /\[data-conversation-session="[^"]+"\]\s*\[data-chat-node-key="13:input-message[^"]*"\]/u.test(css)
    return commandRule && wakeRule
  }))

  /**
   * 含某段文本的对话行是否可见：被本插件收起的行 display 为 none。
   * 宿主的长列表会卸载视口外的行（DOM 上带着 hidden="until-found" 与分页锚点），
   * 所以"这一行没找到"很可能只是没挂载 —— 先反复把对话滚到底再判，别把宿主的重排
   * 误报成插件的隐藏规则坏了（实测两种都出现过）。
   */
  const rowVisibleSettled = async (wanted) => {
    let last = { found: false, visible: false }
    for (let attempt = 0; attempt < 12; attempt += 1) {
      last = await rowVisible(wanted)
      if (last.found) return last
      await page.evaluate(() => {
        const scroller = document.querySelector('#main-scroll')
        if (scroller !== null) scroller.scrollTop = scroller.scrollHeight
      })
      await page.waitForTimeout(800)
    }
    return last
  }
  /** 含某段文本的对话行是否可见：被收起的行 display 为 none。 */
  const rowVisible = (wanted) => page.evaluate((text) => {
    const rows = Array.from(document.querySelectorAll(
      '[data-chat-flow-kind="assistant-step"], [data-chat-flow-kind="turn-tail"]',
    ))
    const hit = rows.find((el) => (el.textContent ?? '').includes(text))
    if (hit === undefined) return { found: false, visible: false }
    const style = window.getComputedStyle(hit)
    return { found: true, visible: style.display !== 'none' && hit.getBoundingClientRect().width > 0 }
  }, wanted)

  /**
   * 按轮次看这条会话显示成什么样。本插件的隐藏规则只把"未选中分支"的行设成 display:none；
   * 而宿主会自己把已经收口那一轮的过程行撤出 DOM（行上带着 `hidden="until-found"` 与分页锚点），
   * 所以"当前分支在显示"要看**有没有可见的助手内容 + 最新轮次可见**，
   * 而不是死盯答案里的某个词（实测盯词会时好时坏，那是宿主页的重排，不是插件的问题）。
   */
  const branchView = () => page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('[data-chat-flow-kind]'))
    const visible = new Set()
    const hidden = new Set()
    let answer = { found: false, visible: false }
    let assistantVisible = 0
    for (const el of rows) {
      const shown = window.getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0
      const raw = Number(el.getAttribute('data-chat-turn') ?? '')
      if (Number.isFinite(raw)) (shown ? visible : hidden).add(raw)
      const kind = el.getAttribute('data-chat-flow-kind') ?? ''
      if (shown && (kind === 'assistant-step' || kind === 'turn-tail' || kind === 'turn-process')) assistantVisible += 1
      if ((el.textContent ?? '').includes('蓝色')) answer = { found: true, visible: shown }
    }
    const all = [...visible, ...hidden]
    return {
      visibleTurns: [...visible].sort((a, b) => a - b),
      hiddenTurns: [...hidden].sort((a, b) => a - b),
      newest: all.length === 0 ? -1 : Math.max(...all),
      newestVisible: visible.has(all.length === 0 ? -1 : Math.max(...all)),
      answer,
      assistantVisible,
    }
  })

  const userText = (await rowChrome()).texts.join(' ')
  check('原位显示的是改后的正文（含发送框里追加的那句与 @ 引用）',
    userText.includes('草地') && userText.includes('dshsession-mention-target'),
  `可见文本：${userText.replace(/\s+/gu, ' ').slice(0, 120)}`)

  // 默认停在最新一版：这一版之外的分支都要收起，画面只剩当前有效会话。
  const viewDefault = await branchView()
  check('默认视图只显示当前有效会话：旧分支那条回答在 DOM 里但被收起',
    viewDefault.answer.found === true && viewDefault.answer.visible === false,
  JSON.stringify(viewDefault))
  check('当前分支的内容照常显示（有可见的助手回答，且最新那一轮可见）',
    viewDefault.assistantVisible > 0 && viewDefault.newestVisible === true, JSON.stringify(viewDefault))

  const afterSend = await bubbleAttachments()
  check('这次编辑带上了 txt、没带上图：txt 是从宿主栏里交回来的，图在发送框里被点掉了',
    hasFileInput && afterSend.present && afterSend.text.includes(ATTACH_TXT) && afterSend.images === 0,
  JSON.stringify(afterSend))
  check('编辑结束后那一排收起（不编辑时不占发送框上方）', (await dockState()).present === false,
    JSON.stringify(await dockState()))

  const rowBox = await page.locator('[data-chat-flow-kind="user"]').boundingBox()
  if (rowBox !== null) {
    await page.screenshot({ path: resolve(shotsDir, 'browser-user-row.png'), clip: rowBox })
  }

  // 点左箭头回看第 1 版：气泡换回原文，下方历史同步切成那一版的对话。
  await page.click('[data-dshsession-action="prev"]')
  if (!await step('切到第 1 版：气泡显示原文', (t) => page.waitForFunction(
    () => (document.querySelector('[data-chat-flow-kind="user"]')?.innerText ?? '').includes('天空'),
    null, { timeout: t },
  ), 15_000)) throw new Error('no old text')
  check('切换器停在 1/2', await page.$eval('[data-dshsession-action="count"]', (el) => el.textContent) === '1/2')
  const viewOld = await branchView()
  check('切到旧版后下方历史同步切成那一版的对话：那一版的回答重新可见、最新那一轮被收起',
    viewOld.answer.visible === true && viewOld.newestVisible === false
    && viewOld.hiddenTurns.includes(viewOld.newest), JSON.stringify(viewOld))
  await shoot('viewing-old')

  // 旧版不许发新消息：走宿主官方输入框阻挡，输入区被锁住。
  const composer = await page.evaluate(() => {
    const card = document.querySelector('[data-composer-card]')
    const editor = card?.querySelector('[contenteditable]')
    return {
      editable: editor === null || editor === undefined ? null : editor.getAttribute('contenteditable'),
      text: (card?.textContent ?? '').replace(/\s+/gu, ' ').slice(0, 90),
    }
  })
  check('回看旧版时宿主输入框被锁住（官方 blocks 接口）', composer.editable === 'false' || composer.editable === null,
    `contenteditable=${String(composer.editable)}；输入框文案：${composer.text}`)

  // 回看时点编辑：先自动回到最新版（编辑替换的本来就是最新那一版），再把正文送进发送框。
  await page.click('[data-dshsession-action="edit"]')
  if (!await step('回看旧版时点编辑：自动回到最新版并贴上编辑芯片', (t) => page.waitForFunction(
    () => document.querySelector('[data-dshsession-action="count"]')?.textContent === '2/2'
      && document.querySelector('[data-dshsession-action="cancel-edit"]') !== null,
    null, { timeout: t },
  ), 15_000)) throw new Error('no re-edit from old view')
  const reopened = await composerChrome()
  check('从旧版直接进编辑：发送框里是最新那一版的正文',
    reopened.draft !== null && reopened.draft.includes('草地'), `发送框：${String(reopened.draft)?.slice(0, 90)}`)
  // 这一版的正文里带着一句 `参考 @C:\…\dshsession-mention-target.txt`：
  // 用户说的「附件变成链接」就是它在发送框里变成一长条路径文字。插件要把它贴回宿主的引用芯片。
  const rowChips = await page.evaluate(() => Array.from(document.querySelectorAll('[data-ref-chip="file"]'))
    .map((el) => (el.innerText ?? '').trim()))
  check('正文里的 @ 文件引用在气泡里是宿主的文件名芯片（这条基线先钉住）',
    rowChips.some((label) => label.includes(MENTION_FILE)), `气泡里的引用芯片：${JSON.stringify(rowChips)}`)
  if (!await step('编辑时这条 @ 引用也被贴成宿主的引用芯片', (t) => page.waitForFunction(
    () => Array.from(document.querySelectorAll('[data-composer-card] [data-composer-chip="reference"]'))
      .some((el) => (el.innerText ?? '').includes('dshsession-mention-target')),
    null, { timeout: t },
  ), 15_000)) throw new Error('no reference chip')
  const chipped = await composerChrome()
  check('发送框里的引用芯片显示的是文件名，不是一长条路径',
    chipped.refChips.some((label) => label.includes(MENTION_FILE) && !label.includes('\\')),
  `芯片：${JSON.stringify(chipped.refChips)}`)
  check('那条 @绝对路径 的文本引用形态已经被芯片顶掉（就是用户说的"变成链接"）',
    chipped.textRefs.length === 0, `文本引用：${JSON.stringify(chipped.textRefs)}`)
  check('贴引用芯片不影响编辑标记与正文',
    chipped.chips.some((chip) => TOKEN_HEAD.test(chip)) && chipped.draft !== null
      && chipped.draft.includes('草地') && chipped.draft.includes(MENTION_FILE),
  `发送框：${String(chipped.draft)?.slice(0, 120)}｜芯片 ${JSON.stringify(chipped.chips)}`)
  const reEditFile = await step('再编辑同一条：这一版带着的 txt 又被搬回宿主栏（走那条只读路由取字节）', (t) => page.waitForFunction(
    (want) => {
      const rail = document.querySelector('[data-composer-card] [class*="rail"]')
      return rail !== null && String(rail.textContent ?? '').includes(want)
    },
    ATTACH_TXT, { timeout: t },
  ), 25_000)
  check('再编辑同一条：txt 又回到宿主发送框里（这条最新一版仍带着它）', reEditFile,
    '等不到就是 durable 文件取字节这条路没通')
  const dockNow = await dockState()
  check('再编辑同一条时那一排仍不出现（没有一件搬不进）', dockNow.present === false, JSON.stringify(dockNow))
  const railNow = await railState()
  check('这一版已经没有图片，宿主栏里也就没有（栏里跟着这条消息的实际附件走）',
    railNow.images.length === 0, JSON.stringify(railNow.images))
  check('宿主栏里那件 txt 是宿主的卡片：名字与体积（字节是从插件那条只读路由取回的）',
    railNow.text.includes(ATTACH_TXT) && /TXT/iu.test(railNow.text), `附件栏文案：${railNow.text.slice(0, 140)}`)
  const unlockedNow = await page.evaluate(() => {
    const editor = document.querySelector('[data-composer-card] [contenteditable]')
    return editor === null ? null : editor.getAttribute('contenteditable')
  })
  check('回看被关掉后输入框解锁（不然用户没法改）', unlockedNow === 'true', `contenteditable=${String(unlockedNow)}`)
  await page.click('[data-dshsession-action="cancel-edit"]')
  if (!await step('退出这次编辑：发送框清空', (t) => page.waitForFunction(
    () => (document.querySelector('[data-composer-card] [contenteditable]')?.innerText ?? '').trim() === '',
    null, { timeout: t },
  ), 10_000)) throw new Error('clear after cancel')
  const cleared = await composerChrome()
  check('取消这次编辑：引用芯片跟着一起收走，发送框回到什么都没有',
    cleared.refChips.length === 0 && cleared.textRefs.length === 0 && cleared.chips.length === 0,
  JSON.stringify({ refChips: cleared.refChips, textRefs: cleared.textRefs, chips: cleared.chips }))
  check('已入库文件的字节确实从插件登记的那条只读路由取回（真机 HTTP 层）',
    routeHits.some((hit) => hit.status === 200), JSON.stringify(routeHits))
  check('那条路由一次都没失败过（每次都被鉴权放行、都读得出字节）',
    routeHits.length > 0 && routeHits.every((hit) => hit.status === 200), JSON.stringify(routeHits))

  const viewBack = await branchView()
  check('回到最新视图后当前会话的内容重新可见',
    viewBack.assistantVisible > 0 && viewBack.newestVisible === true, JSON.stringify(viewBack))

  // 交还检查：编辑结束后底部输入框就是宿主自己的样子——补全菜单停在宿主默认位置，没有锚定样式残留。
  const composerEditor2 = await page.$('[data-composer-card] [contenteditable="true"]')
  if (composerEditor2 !== null) {
    await composerEditor2.click()
    await page.keyboard.type('/g')
    let hostMenu = { found: false, text: '' }
    try {
      await page.waitForFunction(() => Array.from(document.querySelectorAll('[role="listbox"]'))
        .filter((el) => el.getBoundingClientRect().height > 0).length > 0, null, { timeout: 20_000 })
      hostMenu = { found: true, text: await page.evaluate(() => (document.querySelector('[data-trigger-menu]')?.textContent ?? '').replace(/\s+/gu, ' ').slice(0, 200)) }
    } catch { /* 断言时报 */ }
    const back = await page.evaluate(() => {
      const menu = document.querySelector('[data-trigger-menu]')?.getBoundingClientRect()
      const card = document.querySelector('[data-composer-card]')?.getBoundingClientRect()
      return {
        atHostDefault: menu !== undefined && card !== undefined && Math.abs((menu?.bottom ?? 0) - ((card?.top ?? 0) - 4)) <= 8,
        menuTags: document.querySelectorAll('style[data-dshsession-menu]').length,
      }
    })
    check('编辑结束后，发送框自己的 / 菜单照常工作且停在宿主默认位置', hostMenu.found && back.atHostDefault,
      `菜单：${hostMenu.text.slice(0, 80)}｜${JSON.stringify(back)}`)
    check('没有任何菜单锚定样式残留', back.menuTags === 0, `${String(back.menuTags)} 份`)
    await shoot('composer-menu')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+A')
    await page.keyboard.press('Delete')
  }

  // 手敲命令那一条路：没有插件界面参与翻译，界面上留下的就该是命令出口那句**中英并列**，
  // 两种语言的人都读得懂；而它不再把合法的空清单 [] 说成"非空"要求。
  // （从界面上点「编辑」那一路的单语显示由离线渲染层钉：那里替身的 t() 会说当前语言那一句。）
  // 两条都判那一行的**整行文本**，不判视觉宽度：宿主把这条命令行按自身宽度省略号截断
  // （本轮截图实测只显示到中文那半句），所以"两种语言一次看全"不是这里的判据，截图只当目视材料。
  const handEditor = await page.$('[data-composer-card] [contenteditable="true"]')
  let handRow = ''
  if (handEditor !== null) {
    await handEditor.click()
    await page.keyboard.type('/edit-message {"seq":8,"text":"手敲一条清单形状不对的编辑","keepAttachments":"all"}')
    const handSend = await page.$('[data-composer-card] button[class*="primary"]')
    if (handSend !== null) await handSend.click()
    try {
      await page.waitForFunction(() => Array.from(document.querySelectorAll('[data-conversation-session] *'))
        .some((el) => el.childElementCount === 0 && el.offsetParent !== null
          && (el.textContent ?? '').includes('keepAttachments')), null, { timeout: 20_000 })
      handRow = await page.evaluate(() => {
        const leaves = Array.from(document.querySelectorAll('[data-conversation-session] *'))
          .filter((el) => el.childElementCount === 0 && el.offsetParent !== null
            && (el.textContent ?? '').includes('keepAttachments'))
          .map((el) => String(el.textContent ?? '').replace(/\s+/gu, ' ').trim())
        return leaves.length > 0 ? (leaves[leaves.length - 1] ?? '') : ''
      })
    } catch { /* 下面两条断言会报现场 */ }
    await shoot('hand-typed-refusal')
    await page.keyboard.press('Control+A')
    await page.keyboard.press('Delete')
  }
  check('手敲命令被拒时界面上留的是中英并列那一句（这条路没有插件界面翻译）',
    handRow.includes('要写成附件 id 的数组') && handRow.includes('must be an array of attachment ids'),
  handRow === '' ? '界面上找不到那一行' : handRow.slice(0, 220))
  check('那句拒绝不再把合法的空清单说成非法（不提"非空"）',
    handRow !== '' && !handRow.includes('非空') && !/non-empty/iu.test(handRow), handRow.slice(0, 160))

// —— 删除会话：菜单那一行、确认框、删正看着的那条要跳走、删别家不要跳 ——
  /** 当前这条会话的 id：宿主把会话 id 标在会话区根上（本插件的样式也用它限定作用域）。 */
  const currentSession = await page.evaluate(() => String(
    document.querySelector('[data-conversation-session]')?.getAttribute('data-conversation-session') ?? '',
  ))
  check('认得出当前这条会话（删除要拿它当靶子）', currentSession !== '', currentSession.slice(0, 60))
  const rowSelector = `[data-row-key="session:${currentSession}"]`

  /** 侧栏里的会话行：总数与某条在不在。 */
  const sessionRows = (id) => page.evaluate((want) => {
    const rows = Array.from(document.querySelectorAll('[data-row-key^="session:"]'))
    return { total: rows.length, has: rows.some((el) => el.getAttribute('data-row-key') === `session:${String(want)}`) }
  }, id)
  /** 侧栏里除某条之外的其它会话 id。 */
  const otherSessionIds = (except) => page.evaluate((skip) => Array.from(
    document.querySelectorAll('[data-row-key^="session:"]'),
  ).map((el) => String(el.getAttribute('data-row-key') ?? '').replace(/^session:/u, ''))
    .filter((id) => id !== '' && id !== skip), except)
  /**
   * 右键点开的那份宿主菜单：每行的文字、红色口径、图标字形、在不在最后一组。
   * 颜色一律现场探（写一个用宿主 token 的临时元素再比），字形读 `<use href>`：
   * 官方图标是 sprite 拼出来的，认字形比认类名硬。
   */
  const menuRows = () => page.evaluate(() => {
    const probeVar = (name) => {
      const el = document.createElement('span')
      el.style.color = `var(${name})`
      document.body.appendChild(el)
      const value = window.getComputedStyle(el).color
      el.remove()
      return value
    }
    const popup = document.querySelector('[data-context-menu]')
    const rows = Array.from(popup?.querySelectorAll('button[role="menuitem"]') ?? []).map((el) => {
      const use = el.querySelector('svg use')
      return {
        text: (el.textContent ?? '').replace(/\s+/gu, ' ').trim(),
        danger: /danger/u.test(String(el.className ?? '')),
        color: window.getComputedStyle(el).color,
        glyph: use === null || use === undefined ? '' : String(use.getAttribute('href') ?? use.getAttribute('xlink:href') ?? ''),
        inFooter: el.closest('div[class*="footer"]') !== null,
        top: Math.round(el.getBoundingClientRect().top),
      }
    })
    return {
      found: popup !== null,
      rows,
      separators: Array.from(popup?.querySelectorAll('[role="separator"]') ?? []).length,
      errorColor: probeVar('--dsw-alias-state-error-primary'),
    }
  })
  /** 按文字点掉宿主菜单里的一行（中英文界面都认）。 */
  const clickMenuRow = (pattern) => page.evaluate((source) => {
    const want = new RegExp(source, 'iu')
    const popup = document.querySelector('[data-context-menu]')
    const row = Array.from(popup?.querySelectorAll('button[role="menuitem"]') ?? [])
      .find((el) => want.test((el.textContent ?? '').replace(/\s+/gu, ' ').trim()))
    row?.click()
    return row !== null && row !== undefined
  }, pattern)
  /** 此刻最上面那个宿主 Modal 的样子。 */
  const dialogState = () => page.evaluate(() => {
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]'))
    const dialog = dialogs.at(-1)
    return {
      open: dialog !== null && dialog !== undefined,
      warning: /warning/u.test(String(dialog?.className ?? '')),
      text: (dialog?.textContent ?? '').replace(/\s+/gu, ' ').trim().slice(0, 240),
      buttons: Array.from(dialog?.querySelectorAll('button') ?? [])
        .map((el) => (el.textContent ?? '').replace(/\s+/gu, ' ').trim()),
      focused: (document.activeElement?.textContent ?? '').replace(/\s+/gu, ' ').trim().slice(0, 40),
      focusedIsSafe: document.activeElement?.hasAttribute('data-modal-autofocus') === true,
      alert: String(dialog?.querySelector('[role="alert"]')?.textContent ?? '').replace(/\s+/gu, ' ').trim(),
    }
  })
  /** 点掉确认框里按文案找到的那颗按钮。 */
  const clickDialogButton = (pattern) => page.evaluate((source) => {
    const want = new RegExp(source, 'iu')
    const dialog = Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]')).at(-1)
    const button = Array.from(dialog?.querySelectorAll('button') ?? [])
      .find((el) => want.test((el.textContent ?? '').replace(/\s+/gu, ' ').trim()))
    button?.click()
    return button !== null && button !== undefined
  }, pattern)
  /** 等 HTTP 层的记录攒够：Playwright 的 response 事件比页面自己的更新慢半拍。 */
  const waitDeleteHits = async (want, ms = 15_000) => {
    const deadline = Date.now() + ms
    while (deleteHits.length < want && Date.now() < deadline) {
      await new Promise((resolve) => {
        setTimeout(resolve, 300)
      })
    }
    return deleteHits.length
  }
  /** 等确认框从 DOM 上退场：宿主的 Modal 有关闭动画，早一帧读还会看到它。 */
  const waitDialogClosed = async (ms = 12_000) => {
    const deadline = Date.now() + ms
    for (;;) {
      const state = await dialogState()
      if (state.open === false) return true
      if (Date.now() > deadline) return false
      await new Promise((resolve) => {
        setTimeout(resolve, 400)
      })
    }
  }
  /** 等宿主通知条上那句话出现（Toast 会自己收走，所以要早点问）。 */
  const waitNotice = async (source, ms = 10_000) => {
    const want = new RegExp(source, 'iu')
    const deadline = Date.now() + ms
    for (;;) {
      const text = await page.evaluate(() => String(document.body?.innerText ?? ''))
      const hit = text.replace(/\s+/gu, ' ').match(want)
      if (hit !== null && hit !== undefined) return String(hit[0] ?? '')
      if (Date.now() > deadline) return ''
      await new Promise((resolve) => {
        setTimeout(resolve, 400)
      })
    }
  }
  /** 等某一条会话行从侧栏消失。 */
  const waitRowGone = (id, ms) => step(`等会话行 ${id.slice(0, 18)}… 从侧栏消失`, (t) => page.waitForFunction(
    (want) => Array.from(document.querySelectorAll('[data-row-key^="session:"]'))
      .every((el) => el.getAttribute('data-row-key') !== `session:${String(want)}`),
    id, { timeout: t },
  ), ms)

  /** 当前这个窗口正看着哪条会话（读宿主标在会话区根上的钩子）。 */
  const viewedId = () => page.evaluate(() => String(
    document.querySelector('[data-conversation-session]')?.getAttribute('data-conversation-session') ?? '',
  ))
  /** 发送框此刻能不能打字（宿主自己的锁定状态）。 */
  const editorEditable = () => page.evaluate(() => {
    const editor = document.querySelector('[data-composer-card] [contenteditable]')
    return editor === null ? null : String(editor.getAttribute('contenteditable'))
  })
  const viewedAtStart = await viewedId()
  check('界面报的"正看着哪条"与宿主一致（跳转判据就是这个值）',
    viewedAtStart === currentSession, `${viewedAtStart.slice(0, 24)}… vs ${currentSession.slice(0, 24)}…`)
  const rowsBefore = await sessionRows(currentSession)
  check('侧栏里能看到当前这条会话', rowsBefore.has === true, JSON.stringify(rowsBefore))
  await page.click(rowSelector, { button: 'right' })
  if (!await step('右键点开宿主的会话菜单', (t) => page.waitForFunction(
    () => document.querySelector('[data-context-menu]') !== null, null, { timeout: t },
  ), 10_000)) throw new Error('no session context menu')
  const menu = await menuRows()
  const del = menu.rows.find((row) => /删除会话|delete session/iu.test(row.text))
  const archive = menu.rows.find((row) => /归档|archive/iu.test(row.text))
  check('宿主菜单里多出了「删除会话」这一行', del !== undefined,
    `菜单里有的：${JSON.stringify(menu.rows.map((row) => row.text))}`)
  check('这一行的图标是宿主官方那枚垃圾桶（sprite 字形认得出，插件没自画）',
    /trash/u.test(String(del?.glyph ?? '')), `字形：${String(del?.glyph)}`)
  check('红色交给宿主的破坏性口径：这一行带 danger 类，文字色等于主题错误色',
    del?.danger === true && del?.color === menu.errorColor,
    JSON.stringify({ danger: del?.danger, color: del?.color, want: menu.errorColor }))
  check('这一行排在宿主那颗「归档」之后的最后一组里（删比归档重，不该抢在前面）',
    del?.inFooter === true && archive !== undefined && (del?.top ?? 0) > archive.top,
    JSON.stringify({ footer: del?.inFooter, deleteTop: del?.top, archiveTop: archive?.top }))
  check('删除前面有一条分隔线（宿主给最后一组的口径）', menu.separators > 0, `${String(menu.separators)} 条`)
  await shoot('delete-menu')

  // 先问一句，再动手：点「取消」必须一次请求都不发，也不许动视图。
  check('点「删除会话」只立起确认框', clickMenuRow('^删除会话|delete session$'))
  if (!await step('确认框起来', (t) => page.waitForFunction(
    () => Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]'))
      .some((el) => /无法恢复|cannot be undone/iu.test(String(el.textContent ?? ''))),
    null, { timeout: t },
  ), 10_000)) throw new Error('no delete dialog')
  const asked = await dialogState()
  check('确认框用的是宿主那个 Modal，并带宿主的警示语气', asked.warning === true, JSON.stringify(asked).slice(0, 200))
  check('框里就是用户要的那两句：标题问一句、正文说清永久与不可恢复',
    /要删除会话吗？|Delete this session\?/iu.test(asked.text)
    && /永久删除该会话及其子智能体聊天|permanently deletes the session and its subagent chats/iu.test(asked.text)
    && /无法恢复|cannot be undone/iu.test(asked.text),
    asked.text.slice(0, 150))
  check('框里没有多余的提示行（不再点名「要删掉的会话」）',
    !/要删掉的会话|Session to delete/iu.test(asked.text), asked.text.slice(0, 190))
  check('框里有「取消」与「删除」两颗按钮',
    asked.buttons.some((label) => /^取消|cancel$/iu.test(label)) && asked.buttons.some((label) => /^删除|delete$/iu.test(label)),
    JSON.stringify(asked.buttons))
  check('初始焦点停在安全的「取消」上（宿主的 data-modal-autofocus 口径）',
    asked.focusedIsSafe === true && /取消|cancel/iu.test(asked.focused),
    JSON.stringify({ focused: asked.focused, safe: asked.focusedIsSafe }))
  await shoot('delete-confirm')
  check('点「取消」把框收掉', clickDialogButton('^取消|cancel$'))
  const cancelled = await dialogState()
  check('取消之后那条会话原样留着，一次都没问宿主半区，视图也没动',
    cancelled.open === false && (await sessionRows(currentSession)).has === true
    && deleteHits.length === 0 && (await viewedId()) === currentSession,
    JSON.stringify({ open: cancelled.open, hits: deleteHits.length }))

  // —— 先分叉一条：删母会话时这条分叉必须原样留着（用户点名要的那条边界）——
  // 本轮实测：宿主点「分叉会话」并不把视图切到新会话（会话区根上的 id 前后一样），
  // 所以分叉的身份要从侧栏行里认：分叉之前记下所有 id，之后多出来的那一条才是它。
  const idsOfRows = () => page.evaluate(() => Array.from(
    document.querySelectorAll('[data-row-key^="session:"]'),
  ).map((el) => String(el.getAttribute('data-row-key') ?? '').replace(/^session:/u, '')))
  const idsBeforeFork = await idsOfRows()
  await page.click(rowSelector, { button: 'right' })
  if (!await step('点开宿主菜单准备分叉', (t) => page.waitForFunction(
    () => document.querySelector('[data-context-menu]') !== null, null, { timeout: t },
  ), 10_000)) throw new Error('no session context menu for forking')
  check('点了宿主自己那颗「分叉会话」', clickMenuRow('^分叉会话|fork session$'))
  let forkSession = ''
  {
    const deadline = Date.now() + 25_000
    for (;;) {
      const extra = (await idsOfRows()).filter((id) => !idsBeforeFork.includes(id))
      if (extra.length > 0) {
        forkSession = extra[0]
        break
      }
      if (Date.now() > deadline) break
      await new Promise((resolve) => {
        setTimeout(resolve, 400)
      })
    }
  }
  check('分叉出来的是一条独立的新会话（侧栏里多出一行它自己的行）', forkSession !== '',
    forkSession === '' ? `分叉前 ${String(idsBeforeFork.length)} 行，之后一行都没多出来` : forkSession.slice(0, 46))
  const viewAfterFork = await viewedId()
  check('宿主的分叉不动当前视图（本轮实测如此；视图仍留在母会话上）',
    viewAfterFork === currentSession, `视图在 ${viewAfterFork.slice(0, 24)}…`)
  if (forkSession !== '') {
    const forkRow = await sessionRows(forkSession)
    check('侧栏里分叉那条是独立的一行（不是挂在母会话底下的从属项）',
      forkRow.has === true, JSON.stringify(forkRow))
  }

  // —— 删**正看着的那条**：那一行要消失，而且界面要跳到一条新会话（用户提的那条）——
  const rowsBeforeParentDelete = await sessionRows(currentSession)
  const hitsBeforeParentDelete = deleteHits.length
  await page.click(rowSelector, { button: 'right' })
  if (!await step('在正看着的那一行上点开菜单', (t) => page.waitForFunction(
    () => document.querySelector('[data-context-menu]') !== null, null, { timeout: t },
  ), 10_000)) throw new Error('no session context menu for the mounted row')
  check('选中了正看着那一行的「删除会话」', clickMenuRow('^删除会话|delete session$'))
  if (!await step('删除确认框起来', (t) => page.waitForFunction(
    () => Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]'))
      .some((el) => /无法恢复|cannot be undone/iu.test(String(el.textContent ?? ''))),
    null, { timeout: t },
  ), 10_000)) throw new Error('no delete dialog for the mounted session')
  check('确认框里点「删除」', clickDialogButton('^删除|delete$'))
  const parentGone = await waitRowGone(currentSession, 25_000)
  check('删掉正看着的那条：它那一行从侧栏走了', parentGone, currentSession.slice(0, 46))
  const hitsSeenForParent = await waitDeleteHits(hitsBeforeParentDelete + 1)
  check('宿主半区只被点名删这一条（界面只交 id，不交路径）',
    hitsSeenForParent === hitsBeforeParentDelete + 1
    && deleteHits.at(-1)?.method === 'POST' && deleteHits.at(-1)?.status === 200
    && deleteHits.at(-1)?.asked === currentSession,
    JSON.stringify(deleteHits.slice(-1)))
  // 跳没跳，看会话区根上的 id：应当变成一条**新**会话（既不是被删那条，也不是列表里点过的哪条）
  let jumpedTo = ''
  {
    const deadline = Date.now() + 20_000
    for (;;) {
      const now = await viewedId()
      if (now !== '' && now !== currentSession) {
        jumpedTo = now
        break
      }
      if (Date.now() > deadline) break
      await new Promise((resolve) => {
        setTimeout(resolve, 400)
      })
    }
  }
  const listedNow = await idsOfRows()
  check('删掉正看着的那条之后，界面跳到了另一条会话（不是留在"会话已移除"那副样子）',
    jumpedTo !== '' && jumpedTo !== currentSession,
    jumpedTo === '' ? `视图 id 仍是被删那条；此刻列表里有的：${JSON.stringify(listedNow.map((id) => id.slice(0, 16)))}`
      : jumpedTo.slice(0, 46))
  check('跳过去的那条不是列表里哪一条旧的（是新开的一条空白会话）',
    jumpedTo !== '' && !listedNow.filter((id) => id !== jumpedTo).includes(jumpedTo)
    && !idsBeforeFork.includes(jumpedTo) && jumpedTo !== forkSession,
    `新 id：${jumpedTo.slice(0, 24)}…；分叉：${forkSession.slice(0, 20)}…`)
  const editableAfterJump = await editorEditable()
  check('跳过去之后发送框立刻能用（用户不用自己再点一次「新会话」）',
    editableAfterJump === 'true', `contenteditable=${String(editableAfterJump)}`)
  if (forkSession !== '') {
    const forkStillThere = await sessionRows(forkSession)
    check('删掉母会话没有吃掉它分叉出来的那条：那一行还在侧栏',
      forkStillThere.has === true, JSON.stringify(forkStillThere))
    // 总数怎么算：跳过去新建的那条空白会话**也算一行**（宿主 startSession 自己的行为），
    // 所以要把它单独排除再比，否则会被看成"少删了一条没生效"。
    const rowsAfterParentDelete = (await idsOfRows()).filter((id) => id !== jumpedTo)
    check('这一趟只少了正看着的那一条（排除跳转新建的空白会话之后）',
      rowsAfterParentDelete.length === rowsBeforeParentDelete.total - 1
      && (await idsOfRows()).includes(forkSession) && !(await idsOfRows()).includes(currentSession),
      `${String(rowsBeforeParentDelete.total)} → ${String(rowsAfterParentDelete.length)}（已排除新空白会话 ${jumpedTo.slice(0, 18)}…）`)
  } else {
    check('分叉现场这组核对没做成：侧栏没多出新行（这条边界仍由接口层那六条钉着）', false,
      '当场跳过删除母会话与分叉存留这一段，不当成通过')
  }
  const deleteNotice = await waitNotice('已删除会话「[^」]{1,60}」|已删掉「[^」]{1,60}」|Deleted[^.]{0,60}', 10_000)
  check('删成了用宿主自己的通知条报一句', deleteNotice !== '', deleteNotice.slice(0, 90))
  const boxGone = await waitDialogClosed()
  check('删成之后确认框跟着收掉（宿主的关闭动画退完才算）', boxGone,
    JSON.stringify(await dialogState()).slice(0, 120))
  await shoot('after-delete-mounted')

  // —— 删**别的**会话（此刻视图已在另一条上）：界面不许替用户跳走 ——
  let otherDeleted = ''
  const victim = forkSession !== '' ? forkSession : (await idsOfRows()).find((id) => id !== (jumpedTo || currentSession))
  if (typeof victim === 'string' && victim !== '') {
    const viewBefore = await viewedId()
    const rowsBeforeOther = await sessionRows(victim)
    await page.click(`[data-row-key="session:${victim}"]`, { button: 'right' })
    if (!await step('在另一条会话上点开菜单', (t) => page.waitForFunction(
      () => document.querySelector('[data-context-menu]') !== null, null, { timeout: t },
    ), 10_000)) throw new Error('no session context menu for the other row')
    check('在不是当前会话的那一行上选了「删除会话」', clickMenuRow('^删除会话|delete session$'))
    if (!await step('另一条的确认框起来', (t) => page.waitForFunction(
      () => Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]'))
        .some((el) => /无法恢复|cannot be undone/iu.test(String(el.textContent ?? ''))),
      null, { timeout: t },
    ), 10_000)) throw new Error('no delete dialog for the other session')
    check('在那条别家会话的确认框里点「删除」', clickDialogButton('^删除|delete$'))
    const otherGone = await waitRowGone(victim, 20_000)
    otherDeleted = otherGone ? victim : ''
    check('删掉的是另一条会话：它那一行从侧栏走了', otherGone, victim.slice(0, 46))
    const rowsAfterOther = await sessionRows(victim)
    check('这一趟只少了这一条（没顺手多删别家）',
      rowsAfterOther.total === rowsBeforeOther.total - (otherGone ? 1 : 0),
      `${String(rowsBeforeOther.total)} → ${String(rowsAfterOther.total)}`)
    const viewAfterOther = await viewedId()
    check('删别的会话时**界面没有跳走**：正看着的那条前后是同一条（用户要的另一种情形）',
      viewAfterOther === viewBefore && viewBefore === jumpedTo,
      `${viewBefore.slice(0, 22)}… → ${viewAfterOther.slice(0, 22)}…`)
    const editableStill = await editorEditable()
    check('视图没动，发送框也照常能用（没被这次删除搅一下）',
      editableStill === 'true', `contenteditable=${String(editableStill)}`)
    await shoot('after-delete-other-keeps-view')
  } else {
    check('界面上没有"另一条"可删（这一情形改由接口层与离线检查钉住）', false,
      `分叉 id：${forkSession.slice(0, 24)}…；此刻列表：${JSON.stringify((await idsOfRows()).map((id) => id.slice(0, 16)))}`)
  }

  // —— 再删一条"这台 DSH 开机之后没碰过"的旧会话：列表里剩下的行也要删得掉 ——
  for (let round = 0; round < 3; round += 1) {
    const opened = await page.evaluate(() => {
      const toggle = Array.from(document.querySelectorAll('[data-row-key^="overflow:"]'))
        .find((el) => el.getAttribute('aria-expanded') === 'false')
      if (toggle === undefined || toggle === null) return false
      // 真按到的是这一行里的按钮（宿主的展开处理挂在按钮上），点外壳不算。
      const button = toggle.querySelector('button') ?? toggle
      button.click()
      return true
    })
    if (!opened) break
    await page.waitForTimeout(500)
  }
  const mountedNow = await viewedId()
  const otherRows = (await idsOfRows()).filter((id) => id !== mountedNow && id !== currentSession)
  let coldDeleted = ''
  const coldRefused = []
  for (const candidate of otherRows.slice(0, 8)) {
    const viewBeforeCandidate = await viewedId()
    const beforeTotal = (await sessionRows(candidate)).total
    await page.click(`[data-row-key="session:${candidate}"]`, { button: 'right' })
    if (!await step('点开某一条旧会话的宿主菜单', (t) => page.waitForFunction(
      () => document.querySelector('[data-context-menu]') !== null, null, { timeout: t },
    ), 8_000)) break
    if (!clickMenuRow('^删除会话|delete session$')) break
    if (!await step('旧会话的确认框起来', (t) => page.waitForFunction(
      () => Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]'))
        .some((el) => /无法恢复|cannot be undone/iu.test(String(el.textContent ?? ''))),
      null, { timeout: t },
    ), 8_000)) break
    check('点了那条旧会话的「删除」', clickDialogButton('^删除|delete$'))
    const gone = await waitRowGone(candidate, 12_000)
    if (gone) {
      coldDeleted = candidate
      const afterTotal = (await sessionRows(candidate)).total
      const viewAfterCandidate = await viewedId()
      check('这条旧会话也从侧栏走了（界面上"删掉不要的会话"对旧行同样成立）', true, candidate.slice(0, 46))
      check('这一趟也只少了这一条', afterTotal === beforeTotal - 1, `${String(beforeTotal)} → ${String(afterTotal)}`)
      check('删旧会话也没把视图带走', viewAfterCandidate === viewBeforeCandidate,
        `${viewBeforeCandidate.slice(0, 22)}… → ${viewAfterCandidate.slice(0, 22)}…`)
      break
    }
    // 没走：多半是这一步的退场没成，框里应该给出原因；收掉框换下一条。
    const why = await dialogState()
    if (why.alert !== '') coldRefused.push(why.alert.slice(0, 60))
    clickDialogButton('^取消|cancel$')
  }
  // 一台进程里"冷会话"只有开机前就在盘上的那些，每轮验收会用掉一条，候选可能为 0。
  // 没有候选时当场说明（硬证据在接口层），既不当成通过也不静默跳过。
  check('界面上删旧会话：有候选就当场上手删成一条，没候选就当场上话说清（不静默跳过）',
    coldDeleted !== '' || otherRows.length === 0,
    `候选 ${String(otherRows.length)} 条｜删成 ${coldDeleted.slice(0, 40) || '(无)'}｜被拒 ${String(coldRefused.length)} 条`
    + (otherRows.length === 0 ? '｜这台实例此刻没有可删的旧会话（前几轮已用完）' : ''))
  await shoot('after-delete')












  const after = await shoot('after-send')

  const crashed = consoleErrors.filter((line) => /slot entry crashed|is not a function|Cannot read properties|Unexpected/iu.test(line))
  check('浏览器控制台没有座位崩溃或类型错误', crashed.length === 0,
    crashed.length > 0 ? crashed.slice(0, 2).join(' ⏯ ') : `error 级输出：${consoleErrors.slice(0, 1).join(' ⏯ ') || '无'}`)
  // 未捕获的页面异常一条都不该有：上一轮就是靠这条抓到 keyed 座位同 priority 重复注册的报错。
  check('没有未捕获的页面异常（含座位重复注册）', pageErrors.length === 0,
    pageErrors.slice(0, 2).join(' ⏯ ') || '无')
  check('截图已存盘', true, `${after}`)
} catch (error) {
  // 每一项失败都已经由 step / check 报过；这里再补一条"流程没跑到底"，免得中途中断被
  // 汇总印成"验收通过：N 项全部符合预期"（实测踩过：一个名字在使用之后才定义，
  // ReferenceError 被这个 catch 吞掉，汇总照样写"通过"）。
  check('整条流程跑到底（没有中途异常）', false, String(error).slice(0, 200))
} finally {
  // @ 的靶文件是本脚本放进去的，收走；删不掉就留在工作区里，不影响任何东西。
  if (txtProbe !== '') {
    try {
      rmSync(txtProbe, { force: true })
    } catch { /* 留痕即可 */ }
  }
  if (mentionProbe !== '') {
    try {
      rmSync(mentionProbe, { force: true })
    } catch { /* 留痕即可 */ }
  }
  if (attachProbe !== '') {
    try {
      rmSync(attachProbe, { force: true })
    } catch { /* 留痕即可 */ }
  }
  await browser.close()
}

const failed = checks.filter((item) => !item.ok)
console.log('')
console.log(checks.length === 0
  ? '验收没有跑到任何一项：界面没能打开。'
  : (failed.length === 0
    ? `验收通过：${String(checks.length)} 项检查全部符合预期。`
    : `验收未过：${String(failed.length)}/${String(checks.length)} 项不符 —— ${failed.map((item) => item.name).join('；')}`))
console.log(`控制台的 error 级输出共 ${String(consoleErrors.length)} 条。`)
process.exitCode = failed.length === 0 && checks.length > 0 ? 0 : 1
