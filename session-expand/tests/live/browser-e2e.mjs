/**
 * 真浏览器验收（需要一份在跑的 DSH + 一份装了 Playwright 的检出）：
 * 用 chromium 打开 Web 界面，走一遍「发问 → 等回答 → 点编辑 → 行内编辑框出现 →
 * 改正文 → 发送 → 徽标出现」，并把界面截下来。接口层脚本（api-e2e.mjs）证明的是数据侧，
 * 这一层证明的是**界面真的长出来了、点得动、没抛错**——上一轮「点了编辑气泡全没了」
 * 就是只有接口层绿、浏览器里炸的。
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
import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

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
const EDITED = '你只回答一个词：草地是什么颜色？'
const WAIT_MODEL_MS = 300_000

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

/** 宽度对照：编辑态要铺满对话列，显示态按官方那一列的上限走。 */
const measure = () => page.evaluate(() => {
  const width = (selector) => {
    const el = document.querySelector(selector)
    return el === null ? null : Math.round(el.getBoundingClientRect().width)
  }
  return {
    flow: width('[data-slot="conversation.chat.flow"]'),
    row: width('[data-chat-flow-kind="user"]'),
    bubble: width('[data-message-bubble]'),
    edit: width('[data-dshsession-role="edit-bubble"]'),
    editor: width('.dshsession-edit textarea'),
    rows: document.querySelectorAll('[data-chat-flow-kind="user"]').length,
    edits: document.querySelectorAll('[data-dshsession-role="edit-bubble"]').length,
  }
})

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
  await editor.click()
  await page.keyboard.type(QUESTION)
  await page.keyboard.press('Enter')

  if (!await step('提问发出后出现了用户消息行', (t) => page.waitForSelector('[data-dshsession-action="edit"]', { timeout: t }), 90_000)) throw new Error('no row')
  const answerKind = '[data-chat-flow-kind="assistant-step"], [data-chat-flow-kind="turn-tail"], [data-chat-flow-kind="turn-process"]'
  if (!await step('模型给出了回答（编辑要在生成结束后才允许）', (t) => page.waitForSelector(answerKind, { timeout: t }), WAIT_MODEL_MS)) throw new Error('no answer')
  // 生成结束的判据：没有正在跑的轮次（编辑守卫在忙时也会拒绝）。
  await page.waitForTimeout(1_500)

  const before = await measure()
  check('接管后仍只有一条用户行在渲染', before.rows === 1, `用户行数 ${String(before.rows)}`)
  check('显示态用的是宿主官方气泡', before.bubble !== null, `官方气泡宽度 ${String(before.bubble)}`)

  await page.click('[data-dshsession-action="edit"]')
  if (!await step('点编辑：这条气泡原地变成编辑框', (t) => page.waitForSelector('[data-dshsession-role="edit-bubble"] textarea', { timeout: t }), 15_000)) throw new Error('no editor')

  const during = await measure()
  await shoot('editing')
  check('编辑态只有一条气泡在编辑', during.edits === 1, `编辑框数量 ${String(during.edits)}`)
  check('编辑框就是那条气泡的位置（官方外壳）', during.edit !== null, `编辑气泡宽度 ${String(during.edit)}`)
  // 通宽的判据用宿主那一行自己的宽度作基线（对话列那个槽是零尺寸容器，量不出东西）。
  check('编辑框铺满整行（通宽改正文）',
    during.edit !== null && during.row !== null && during.row > 0 && during.edit >= during.row * 0.95,
    `编辑气泡 ${String(during.edit)}px / 该行 ${String(during.row)}px / 对话列槽 ${String(during.flow)}px`)
  check('显示态按官方那一列的上限走（比编辑态窄）',
    before.bubble !== null && during.edit !== null && during.row !== null
    && before.bubble < during.row * 0.8 && during.edit > before.bubble,
    `显示态气泡 ${String(before.bubble)}px → 编辑态 ${String(during.edit)}px（整行 ${String(during.row)}px）`)
  const filled = await page.$eval('[data-dshsession-role="edit-bubble"] textarea', (el) => el.value)
  check('编辑框预填了当前正文', filled === QUESTION, `预填：${filled}`)
  check('编辑框下方有取消与发送', await page.$('[data-dshsession-action="cancel"]') !== null && await page.$('[data-dshsession-action="send"]') !== null)

  // 改正文并发送。
  await page.click('[data-dshsession-role="edit-bubble"] textarea', { clickCount: 3 })
  await page.keyboard.type(EDITED)
  await shoot('editing-typed')
  await page.click('[data-dshsession-action="send"]')
  if (!await step('发送后编辑框收起', (t) => page.waitForSelector('[data-dshsession-role="edit-bubble"]', { state: 'detached', timeout: t }), 30_000)) throw new Error('editor stuck')
  if (!await step('模型从新内容重新回答（绿色）', (t) => page.waitForFunction(
    () => Array.from(document.querySelectorAll('[data-chat-flow-kind="assistant-step"], [data-chat-flow-kind="turn-tail"]'))
      .some((el) => /绿|green/iu.test(el.textContent ?? '')),
    null,
    { timeout: t },
  ), WAIT_MODEL_MS)) throw new Error('no fresh answer')

  if (!await step('发送后时间左侧出现版本切换器 2/2', (t) => page.waitForFunction(
    () => document.querySelector('[data-dshsession-action="count"]')?.textContent === '2/2',
    null, { timeout: t },
  ), 30_000)) throw new Error('no stepper')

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

  const userText = await page.evaluate(() => {
    const row = document.querySelector('[data-chat-flow-kind="user"]')
    return row === null ? '' : row.innerText ?? ''
  })
  check('原位显示的是改后的正文', userText.includes('草地'), `可见文本：${userText.replace(/\s+/gu, ' ').slice(0, 60)}`)

  // 默认停在最新一版：这一版之外的分支都要收起，画面只剩当前有效会话。
  const oldAnswer = await rowVisible('蓝色')
  const newAnswer = await rowVisible('绿色')
  check('默认视图只显示当前有效会话（旧分支的回答已收起）',
    oldAnswer.found && !oldAnswer.visible && newAnswer.found && newAnswer.visible,
    `旧答案 ${JSON.stringify(oldAnswer)}，新答案 ${JSON.stringify(newAnswer)}`)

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
  const oldAgain = await rowVisible('蓝色')
  const newAgain = await rowVisible('绿色')
  check('切到旧版后下方历史同步切成那一版的对话',
    oldAgain.visible && !newAgain.visible, `第 1 版答案 ${JSON.stringify(oldAgain)}，最新答案 ${JSON.stringify(newAgain)}`)
  await shoot('viewing-old')

  // 旧版不许发新消息：走宿主官方输入框阻挡，编辑区被锁住。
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

  // 切回最新：解锁，画面回到当前有效会话。
  await page.click('[data-dshsession-action="next"]')
  if (!await step('切回最新版', (t) => page.waitForFunction(
    () => (document.querySelector('[data-chat-flow-kind="user"]')?.innerText ?? '').includes('草地'),
    null, { timeout: t },
  ), 15_000)) throw new Error('no newest text')
  const unlocked = await page.evaluate(() => {
    const editor = document.querySelector('[data-composer-card] [contenteditable]')
    return editor === null ? null : editor.getAttribute('contenteditable')
  })
  check('回到最新后输入框解锁', unlocked === 'true', `contenteditable=${String(unlocked)}`)
  const restored = await rowVisible('绿色')
  check('回到最新视图后当前会话的回答重新可见', restored.found && restored.visible, JSON.stringify(restored))
  const after = await shoot('after-send')

  const crashed = consoleErrors.filter((line) => /slot entry crashed|is not a function|Cannot read properties|Unexpected/iu.test(line))
  check('浏览器控制台没有座位崩溃或类型错误', crashed.length === 0,
    crashed.length > 0 ? crashed.slice(0, 2).join(' ⏯ ') : `error 级输出：${consoleErrors.slice(0, 1).join(' ⏯ ') || '无'}`)
  // 未捕获的页面异常一条都不该有：上一轮就是靠这条抓到 keyed 座位同 priority 重复注册的报错。
  check('没有未捕获的页面异常（含座位重复注册）', pageErrors.length === 0,
    pageErrors.slice(0, 2).join(' ⏯ ') || '无')
  check('截图已存盘', true, `${after}`)
} catch {
  // 具体的失败原因已经由 step 报过了，这里只收尾。
} finally {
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
