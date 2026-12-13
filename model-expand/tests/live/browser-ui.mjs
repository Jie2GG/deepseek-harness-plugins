#!/usr/bin/env node
/**
 * 真机界面验收（浏览器层，只在测试环境跑：本体与 home 都在 `D:\dsh-test` 下）。
 *
 * 用法：
 * ```sh
 * node tests/live/browser-ui.mjs --url "http://127.0.0.1:3180/?token=…" \
 *   [--pw-root D:\dsh-test\deepseek-harness\benchmarks] \
 *   [--log D:\dsh-test\test-env.log] [--out artifacts/0.0.1]
 * ```
 * `--url` 用测试实例启动时打出来的那一行（`dsh-test-env status` 也会给）。
 *
 * 判据全部是**读出来的数字与文本**，不靠看图感觉：
 * 1. 模型页里存在 `[data-modelexpand-root]` 那一行；
 * 2. 它落在提供商列表与「添加模型提供商」按钮**之下**（用户后来指定的位置，也正是
 *    `settings.models.footer` 那格座位的自然位置；曾经用 flex `order` 抬到列表上面，已撤）；
 * 3. 那一行只有**一个**数字框，提示写清它一次改两个计时器；当前界面语言下话术都出得来、没被禁用；
 * 4. 保存一个数后，宿主日志**不重启**就多出一行 `model-expand: headers N ms, body N ms …`——
 *    两个计时器一起变，这才证明"一个框同时改两项"；
 * 5. 点「恢复默认」后，日志最后一行回到各 30 分钟（1800000），界面上「已自定义」消失；
 * 5b. 保存那一个数还会写进**每个自定义提供商**：profile patch 里该出现
 *     `providers.<id>.timeoutMs` 与 `streamIdleTimeoutMs` = 那个数；「恢复默认」则把这两行删掉
 *     （用户定的口径：0 与留空等于没填，四处一起回默认）。脚本收尾会把这份 patch 还原，
 *     不会把测试环境里手写的提供商配置留成改过的样子。
 * 6. 顺带钉住"配置只有一个来路"：插件页那一行里不再出现自动生成的超时表单；
 * 7. 整个过程控制台零未捕获异常。
 *
 * @module tests/live/browser-ui
 */

import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'

const argv = process.argv.slice(2)
const flag = (name, fallback) => {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 ? argv[index + 1] ?? fallback : fallback
}
const url = flag('url', '')
const pwRoot = resolve(flag('pw-root', 'D:\\dsh-test\\deepseek-harness\\benchmarks'))
const logPath = resolve(flag('log', 'D:\\dsh-test\\test-env.log'))
/** 测试 profile 的用户 patch 层：提供商那两项的写入就落在这里，脚本按它判"真的写进去了"。
 * 读写都走 node 的 utf8，别用 PowerShell 整读整写——那会把中文注释后面的换行吞掉、打断 YAML。 */
const profilePatch = resolve(flag('profile-patch', 'D:\\dsh-test\\deepseek-harness-home\\profiles\\web\\cordis.patch.yml'))
const outDir = resolve(flag('out', join(process.cwd(), 'artifacts', '0.0.1')))
if (url.length === 0) {
  process.stderr.write('browser-ui: 缺 --url（测试实例启动时打的那条 http://…?token=…）\n')
  process.exit(1)
}

/** @type {{ name: string; ok: boolean; detail: string }[]} */
const results = []
const record = (name, ok, detail) => {
  results.push({ name, ok, detail })
}

/** 宿主日志里最后一条本插件的超时说明（用来判就地生效，不靠界面说法）。 */
const lastTimeoutLine = () => {
  if (!existsSync(logPath)) return ''
  const lines = readFileSync(logPath, 'utf8').split(/\r?\n/u).filter((line) => line.includes('model-expand: headers'))
  return lines[lines.length - 1] ?? ''
}

const require = createRequire(join(pwRoot, 'fixture-noop.js'))
let chromium
try {
  chromium = require('playwright').chromium
} catch (error) {
  process.stderr.write(`browser-ui: 从 ${pwRoot} 取不到 playwright：${String(error)}\n`)
  process.exit(1)
}

const logStart = existsSync(logPath) ? readFileSync(logPath, 'utf8').length : 0
const patchStart = existsSync(profilePatch) ? readFileSync(profilePatch, 'utf8') : ''

/** profile patch 里那两个提供商参数现在是什么状态（脚本用它判扇出）。 */
const providerKeys = (want) => {
  const text = existsSync(profilePatch) ? readFileSync(profilePatch, 'utf8') : ''
  const idle = new RegExp(`streamIdleTimeoutMs:\\s*${String(want)}\\b`, 'u').test(text)
  // JS 没有行内 (?m) 这种写法，多行必须用 m 标志。
  const total = new RegExp(`^\\s*timeoutMs:\\s*${String(want)}\\b`, 'mu').test(text)
  return { idle, total, present: /streamIdleTimeoutMs:/u.test(text) }
}
let browser
try {
  browser = await chromium.launch()
} catch {
  // 测试检出的 playwright 版本没带对应 chromium 时退回本机 Chrome。
  browser = await chromium.launch({ channel: 'chrome' })
}
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
const page = await context.newPage()
/** @type {string[]} */
const pageErrors = []
page.on('pageerror', (error) => { pageErrors.push(String(error)) })

try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  await page.waitForTimeout(4000)
  // 开机的引导框会把 #root 设成 inert（宿主的引导步骤自己声明的），先把它关掉，否则什么都点不动。
  for (const name of [/^关闭$/, /^稍后$/, /^跳过$/, /^Skip$|^Later$|^Close$/iu]) {
    const dismiss = page.getByRole('button', { name }).first()
    if (await dismiss.waitFor({ state: 'visible', timeout: 1500 }).then(() => true, () => false)) {
      await dismiss.click().catch(() => {})
      await page.waitForTimeout(1200)
      break
    }
  }
  // 打开设置：实测入口有两条——侧栏「更多」里的「设置」项，和快捷键 Ctrl+Alt+,。
  const openSettings = async () => {
    for (const attempt of [1, 2]) {
      if (attempt === 1) {
        await page.locator('[data-slot="settings.launcher"] button').first().click({ timeout: 3000 }).catch(() => {})
        // 那一项的可访问名里带着快捷键（实测是「设置Ctrl+Alt+,」），所以只能按前缀认。
        const item = page.getByRole('menuitem', { name: /设置|Settings/iu })
          .or(page.getByRole('button', { name: /设置|Settings/iu }))
          .or(page.locator('button, [role="menuitem"], a', { hasText: '设置' }))
          .first()
        await item.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {})
        await item.click({ timeout: 3000 }).catch(() => {})
      } else {
        await page.keyboard.press('Escape').catch(() => {})
        await page.waitForTimeout(400)
        await page.keyboard.press('Control+Alt+Comma').catch(() => {})
      }
      const found = await page.getByRole('button', { name: /^(模型|Models)$/ }).first()
        .waitFor({ timeout: 4000 }).then(() => true, () => false)
      if (found) return true
    }
    return false
  }
  const opened = await openSettings()
  record('打开设置面板并找到「模型」入口', opened, opened
    ? '导航里有那一行（入口：侧栏「更多」→「设置」）'
    : '侧栏「更多」→「设置」与 Ctrl+Alt+, 两条路都没进设置面板')
  if (!opened) throw new Error('进不了设置面板，后面的判据都无从谈起')

  await page.getByRole('button', { name: /^(模型|Models)$/ }).first().click()
  const root = page.locator('[data-modelexpand-root]').first()
  const appeared = await root.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, () => false)
  record('模型页里出现本插件那一行', appeared, appeared ? '座位登记上了' : '座位没画出来（宿主没把这一行的配置发给客户端，或座位没等到声明）')
  if (!appeared) {
    const dump = await page.locator('body').innerText().catch(() => '')
    process.stdout.write(`${'--- 页面文本 ---\n'}${dump.slice(0, 1500)}\n`)
    throw new Error('本插件那一行没出现')
  }

  // 落点：往上找到"同时装着提供商列表与添加控件"的那一层容器，读它与本行的位置。
  // 用户要的位置就是座位的自然位置（上游那句注释写的 "after the provider rows and the add controls"），
  // 所以这里改成断言"在两者之下"——曾经用 flex order 把它抬到列表上面，那套规则已经撤掉。
  // 只在页面里算完再返回纯数字（返回 DOM 节点会被序列化规则卡住）。
  const placement = await page.evaluate(() => {
    const rect = (node) => {
      const box = node.getBoundingClientRect()
      return { top: box.top, bottom: box.bottom }
    }
    const region = document.querySelector('[data-modelexpand-root]')
    if (region === null) return { found: false, rootTop: 0, rootBottom: 0, listBottom: 0, addBottom: 0 }
    const isAdd = (node) => /添加模型提供商|add provider/iu.test(String(node.textContent ?? ''))
    let container = region.parentElement
    let list = null
    let add = null
    while (container !== null) {
      list = container.querySelector('ul') ?? container.querySelector('li')
      add = [...container.querySelectorAll('button')].find((b) => isAdd(b)) ?? null
      if (list !== null && add !== null) break
      container = container.parentElement
    }
    const root = rect(region)
    return {
      found: list !== null && add !== null,
      rootTop: root.top,
      rootBottom: root.bottom,
      listBottom: list === null ? 0 : rect(list).bottom,
      addBottom: add === null ? 0 : rect(add).bottom,
    }
  })
  const reference = Math.max(placement.listBottom, placement.addBottom)
  record('落点参照物都找到了', placement.found, `列表底 ${String(Math.round(placement.listBottom))}px，添加控件底 ${String(Math.round(placement.addBottom))}px`)
  record('这一行在提供商列表与「添加模型提供商」之下', placement.found && placement.rootTop >= reference - 1,
    `参照底 ${String(Math.round(reference))}px，本行顶 ${String(Math.round(placement.rootTop))}px，本行底 ${String(Math.round(placement.rootBottom))}px`)

  const inputs = page.locator('[data-modelexpand-root] input')
  const fieldCount = await inputs.count()
  const copy = await root.innerText()
  const labeled = /超时时间|Timeout/iu.test(copy) && /一个数管四处|four places/iu.test(copy)
  const listsProviders = /会被写入的提供商|Providers it will update/iu.test(copy)
  record('只有一个框，提示说清一处改四个参数', fieldCount === 1 && labeled && listsProviders,
    `字段 ${String(fieldCount)} 格；话术=${String(labeled)}；列出提供商=${String(listsProviders)}`)

  const save = page.locator('[data-modelexpand-root]').getByRole('button', { name: /保存|Save/iu }).first()
  const resets = page.locator('[data-modelexpand-root]').getByRole('button', { name: /恢复默认|Restore default/iu })

  /**
   * 等上一次保存落定（按钮上写着「保存中」就是在飞的写）。上一轮就是没等这一步：
   * 在飞的那次保存一结算，上游就把草稿按"宿主已接受的值"重新播种，我们刚填的那个数被丢掉了。
   */
  const settle = async () => {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const label = await save.innerText().catch(() => '')
      if (!/保存中|Saving/iu.test(label)) return true
      await page.waitForTimeout(250)
    }
    return false
  }

  /** 等保存按钮可点再点；填进去的值与已存的相同时它本来就不该点亮。 */
  const clickSave = async (label) => {
    await settle()
    for (let attempt = 0; attempt < 20; attempt += 1) {
      if (await save.isVisible().catch(() => false) && await save.isEnabled().catch(() => false)) {
        await save.click({ timeout: 5000 }).catch(() => {})
        return true
      }
      await page.waitForTimeout(300)
    }
    const state = await page.evaluate(() => {
      const region = document.querySelector('[data-modelexpand-root]')
      if (region === null) return '（那一行已经不在了）'
      const buttons = [...region.querySelectorAll('button')].map((button) => `${(button.textContent || '').trim().replace(/\s+/gu, ' ').slice(0, 12)}|disabled=${String(button.disabled)}`).join(' ')
      const fields = [...region.querySelectorAll('input')].map((input) => `${String(input.id)}=${String(input.value)}`).join(' ')
      return `${buttons} ｜ ${fields}`
    })
    record(label, false, `保存没被点亮；当时现场：${state}`)
    return false
  }

  // 归一化：把上一次运行留下的覆盖清掉，并等它落定，免得残留决定这一次判什么。
  if (await resets.count().catch(() => 0) > 0) {
    for (let index = 0; index < await resets.count(); index += 1) {
      const one = resets.nth(index)
      if (await one.isEnabled().catch(() => false)) await one.click({ timeout: 5000 }).catch(() => {})
    }
    await clickSave('归一化时保存')
  }

  // 就地生效：写一个与已存值**不同**的数 → 保存 → 宿主日志应当不用重启就换成它。
  const current = await settle().then(() => inputs.first().inputValue().catch(() => ''))
  const target = current === '45000' ? '60000' : '45000'
  record('框里显的是当前生效值', current === '1800000' || current === '45000' || current === '60000', `草稿值 = ${current || '(空)'}，本次要写 ${target}`)
  await inputs.first().fill(target)
  const saved = await save.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)
  record('保存按钮出得来', saved, saved ? '上游表单框给的' : '没找到保存按钮')
  if (saved) await clickSave(`写 ${target} 的保存`)
  let line = ''
  for (let attempt = 0; attempt < 40; attempt += 1) {
    line = lastTimeoutLine()
    if (line.includes(`headers ${target} ms, body ${target} ms`)) break
    await page.waitForTimeout(400)
  }
  record(`一框保存就把两个计时器一起换成 ${target}（不用重启）`, line.includes(`headers ${target} ms, body ${target} ms`),
    line === '' ? '日志里没有超时行' : line)

  // 同一个数还要落到每个自定义提供商（这一笔是页面另发的一个命名空间的写）：
  // 先看 profile patch 里那两行真的写进去了，再看界面上那句"已同步"有没有报出来。
  let synced = { idle: false, total: false, present: false }
  for (let attempt = 0; attempt < 25; attempt += 1) {
    synced = providerKeys(target)
    if (synced.idle && synced.total) break
    await page.waitForTimeout(400)
  }
  /** 界面那句话是在两次写都结算之后才出现的，跟 patch 文件一样要等。 */
  const readSyncText = async () => page.evaluate(() => {
    const region = document.querySelector('[data-modelexpand-root]')
    if (region === null) return ''
    return [...region.querySelectorAll('[role="status"]')].map((n) => String(n.textContent).trim()).join(' / ')
  })
  let syncText = ''
  for (let attempt = 0; attempt < 20; attempt += 1) {
    syncText = await readSyncText()
    if (/已同步|updated/iu.test(syncText)) break
    await page.waitForTimeout(300)
  }
  record('同一个数写进了每个自定义提供商', synced.idle && synced.total && /已同步|updated/iu.test(syncText),
    `patch 里 streamIdleTimeoutMs=${String(synced.idle)}、timeoutMs=${String(synced.total)}；界面="${syncText}"`)

  // 只有被覆盖过的那格才会给出「恢复默认」；点它 → 保存 → 回到各 30 分钟。
  // 注意顺序：宿主日志那行先到，客户端那次写才落定。上一轮就是在这里抢了拍——
  // 上一次保存还在飞的时候点「恢复默认」，草稿会被随后到来的重新播种吃掉，等于什么都没改。
  /** 等客户端把上一次写认下：字段显新值，且页面上没有"保存中"这种在飞状态。 */
  const idleWith = async (want) => {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const ready = await page.evaluate((value) => {
        const region = document.querySelector('[data-modelexpand-root]')
        if (region === null) return false
        const first = region.querySelector('input')
        const texts = [...region.querySelectorAll('button')].map((button) => String(button.textContent ?? ''))
        if (texts.some((text) => /保存中|Saving/iu.test(text))) return false
        return first?.value === value && texts.some((text) => /恢复默认|Restore default/iu.test(text))
      }, want)
      if (ready) return true
      await page.waitForTimeout(300)
    }
    return false
  }
  const settled = await idleWith(target)
  record('客户端也把那次保存认下了', settled, `等到字段显 ${target}、写已停、并出现「恢复默认」= ${String(settled)}`)
  const resetCount = await resets.count().catch(() => 0)
  record('被覆盖的格子给出了「恢复默认」', resetCount > 0, `找到 ${String(resetCount)} 个恢复按钮`)
  let cleared = false
  if (resetCount > 0) {
    // 实测这一版上游的「恢复默认」点下去就把清除写出去（按钮立刻变「保存中」），
    // 所以不假设还要再点一次保存：只有它确实停在"待保存"时才补那一刀。
    cleared = await resets.first().click({ timeout: 5000 }).then(() => true, () => false)
    for (let attempt = 0; attempt < 12; attempt += 1) {
      if (await save.isEnabled().catch(() => false)) break
      await page.waitForTimeout(250)
    }
    if (await save.isEnabled().catch(() => false)) await save.click({ timeout: 5000 }).catch(() => {})
  }
  await settle()
  for (let attempt = 0; attempt < 30; attempt += 1) {
    line = lastTimeoutLine()
    if (line.includes('headers 1800000 ms, body 1800000 ms')) break
    await page.waitForTimeout(400)
  }
  const noOverride = await page.evaluate(() => {
    const region = document.querySelector('[data-modelexpand-root]')
    if (region === null) return false
    return ![...region.querySelectorAll('button')].some((button) => /恢复默认|Restore default/iu.test(String(button.textContent ?? '')))
  })
  record('恢复默认后回到各 30 分钟', cleared && line.includes('headers 1800000 ms, body 1800000 ms') && noOverride,
    `点击=${String(cleared)} 日志="${line}" 界面上已无「已自定义」=${String(noOverride)}`)

  // 「恢复默认」要把提供商那两项一起删掉（用户定的口径：那等于"没填"），不是留着上一个数。
  let gone = false
  let clearedText = ''
  for (let attempt = 0; attempt < 25; attempt += 1) {
    gone = !providerKeys(0).present
    clearedText = await readSyncText()
    if (gone && /已清除|removed/iu.test(clearedText)) break
    await page.waitForTimeout(400)
  }
  record('恢复默认也把提供商那两项删掉', gone && /已清除|removed/iu.test(clearedText),
    `patch 里还留着 streamIdleTimeoutMs=${String(!gone)}；界面="${clearedText}"`)

  // 配置的来路只有一个：插件页那一行不该再出现自动生成的超时表单。
  await page.getByRole('button', { name: /插件|Plugins|扩展/iu }).first().click().catch(() => {})
  await page.waitForTimeout(1200)
  const autoForm = await page.getByText(/headersTimeoutMs/iu).count().catch(() => 0)
  record('插件页不再自动画一份超时表单', autoForm === 0, `在插件页里找 headersTimeoutMs 命中 ${String(autoForm)} 处`)

  mkdirSync(outDir, { recursive: true })
  const shot = join(outDir, 'browser-models-timeouts.png')
  await page.screenshot({ path: shot, fullPage: false })
  process.stdout.write(`截图：${shot}\n`)
  record('控制台零未捕获异常', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '))
} catch (error) {
  record('脚本跑完', false, String(error))
} finally {
  // 把测试 profile 的 patch 还原成跑之前的样子：这一轮验证会改到提供商那两项，别把测试环境留成改过的状态。
  try {
    const now = existsSync(profilePatch) ? readFileSync(profilePatch, 'utf8') : ''
    if (now !== patchStart) {
      writeFileSync(profilePatch, patchStart, 'utf8')
      process.stdout.write(`已还原 profile patch：${profilePatch}\n`)
    }
  } catch (error) {
    process.stdout.write(`还原 profile patch 失败，请手动核对 ${profilePatch}：${String(error)}\n`)
  }
  await context.close().catch(() => {})
  await browser.close().catch(() => {})
}

const grown = existsSync(logPath) && readFileSync(logPath, 'utf8').length > logStart
process.stdout.write(`\n日志增长：${String(grown)}（${logPath}）\n`)
let failed = 0
for (const item of results) {
  if (!item.ok) failed += 1
  process.stdout.write(`${item.ok ? 'PASS' : 'FAIL'}  ${item.name}${item.detail === '' ? '' : ` — ${item.detail}`}\n`)
}
process.stdout.write(`\nbrowser-ui：${String(results.length - failed)} / ${String(results.length)} 条通过\n`)
process.exit(failed === 0 ? 0 : 1)
