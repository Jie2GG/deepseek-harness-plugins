/**
 * 本插件的 manifest 契约检查：把 CONTRIBUTING.md「package.json 必需字段」「展示元信息」
 * 「cordis.patch.yml」三节编成可执行断言，读的就是 Plugin Manager 与设置页会读的东西。
 *
 * 用法：`node scripts/check-manifest.mjs`（在 `pnpm run check` 里跑）。
 *
 * @module scripts/check-manifest
 */

import { readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const SHORT = 'session-expand'
const PKG = `@jie2gg/dsh-plugin-${SHORT}`

/** @type {string[]} */
const failures = []
const fail = (message) => {
  failures.push(message)
}
const read = (path) => readFile(join(root, path), 'utf8')
const check = async (path, predicate, message) => {
  let text
  try {
    text = await read(path)
  } catch {
    fail(`${message}（读不到 ${path}）`)
    return undefined
  }
  const value = await predicate(text)
  if (value === false) fail(message)
  return value
}

const pkg = JSON.parse(await read('package.json'))

/* ---------------- package.json 必需字段 ---------------- */
if (pkg.name !== PKG) fail(`name 应为 ${PKG}，实为 ${String(pkg.name)}`)
if (!/^\d+\.\d+\.\d+$/u.test(String(pkg.version))) fail(`version 应为 x.y.z 三个数字段，实为 ${String(pkg.version)}`)
if (typeof pkg.description !== 'string' || pkg.description.trim().length === 0) fail('description 必须非空')
if (pkg.type !== 'module') fail('type 必须是 module')
if (pkg.main !== 'lib/index.js') fail('main 必须指向 lib/index.js')
if (pkg.license !== 'Apache-2.0') fail('license 必须是 Apache-2.0')
if (pkg.repository?.url !== `git+https://github.com/Jie2GG/deepseek-harness-plugins.git`) fail('repository.url 必须指向本仓库')
if (pkg.repository?.directory !== SHORT) fail(`repository.directory 必须等于短名 ${SHORT}`)
if (pkg.icon !== './icon.svg') fail('icon 必须是 ./icon.svg')
if (pkg.private === true) fail('已去掉 private:true 才允许计划发布')
if (pkg.publishConfig?.access !== 'public') fail('publishConfig.access 应为 public')

const exportsMap = pkg.exports ?? {}
for (const [key, expectSuffix] of [
  ['.', './lib/index.js'],
  ['./client', './lib/client.js'],
  ['./package.json', './package.json'],
]) {
  const entry = exportsMap[key]
  const target = typeof entry === 'string' ? entry : entry?.default
  if (target !== expectSuffix) fail(`exports["${key}"] 应指向 ${expectSuffix}，实为 ${String(target)}`)
}
if (exportsMap['./locale/*.json'] !== './locale/*.json') fail('exports["./locale/*.json"] 必须暴露 locale JSON')
for (const [key, entry] of Object.entries(exportsMap)) {
  const targets = typeof entry === 'string' ? [entry] : Object.values(entry ?? {})
  for (const target of targets) {
    if (typeof target === 'string' && target.startsWith('src/')) fail(`exports["${key}"] 指向 src，必须指向构建产物`)
  }
}

if (typeof pkg.engines?.dsh !== 'string' || pkg.engines.dsh.length === 0) fail('engines.dsh 必须是字符串范围')
if (pkg.dsh?.bundle?.patch !== './cordis.patch.yml') fail('dsh.bundle.patch 必须是 ./cordis.patch.yml')
if (Object.hasOwn(pkg.dsh ?? {}, 'compatibility')) fail('不得使用 dsh.compatibility（DSH 从不读取它）')
const client = pkg.dsh?.client
if (client?.platform !== 'web') fail('dsh.client.platform 必须是 web')
if (typeof client?.immediately !== 'boolean') fail('dsh.client.immediately 必须是布尔')
if (!Array.isArray(client?.inject) || client.inject.length === 0) fail('dsh.client.inject 必须列出需要宿主先起好的客户端模块行')

const files = new Set(pkg.files ?? [])
for (const required of ['lib/', 'cordis.patch.yml', 'locale/*.json', 'icon.svg', 'docs']) {
  if (!files.has(required)) fail(`files 缺少 ${required}`)
}
for (const declared of files) {
  if (declared.startsWith('src/') || declared === 'src') fail('files 不该打包 src')
}

const keywords = pkg.keywords ?? []
for (const required of ['dsh', 'dsh-bundle']) {
  if (!keywords.includes(required)) fail(`keywords 缺少 ${required}`)
}

const peer = pkg.peerDependencies ?? {}
const dev = pkg.devDependencies ?? {}
for (const host of Object.keys(peer)) {
  if (!host.startsWith('@deepseek-ai/')) fail(`peerDependencies["${host}"] 不是宿主包：宿主提供的包才走 peer`)
  if (typeof peer[host] !== 'string') fail(`peerDependencies["${host}"] 必须给范围`)
}
// 浏览器半区运行期要问模块表拿宿主通用组件包（官方图标/Tooltip/Tag/Button/复制钩子），
// 这份耦合必须在 peer 里声明、在 dev 里钉版本做类型核对，并在脚本里真的 require 那个说明符。
for (const host of ['@deepseek-ai/cordis', '@deepseek-ai/dsh-llm', '@deepseek-ai/dsh-client-ui-primitives']) {
  if (peer[host] === undefined) fail(`peerDependencies 缺少 ${host}`)
  if (typeof dev[host] !== 'string' || !/^\d/.test(dev[host])) fail(`devDependencies["${host}"] 必须钉具体版本以便类型检查`)
}
await check('src/client.ts', (text) => {
  const wants = "require('@deepseek-ai/dsh-client-ui-primitives/client')"
  if (!text.includes(wants)) return false
  const stray = [...text.matchAll(/require\('([^']+)'\)/gu)].map((match) => match[1] ?? '')
    .filter((spec) => spec !== 'react' && spec !== '@deepseek-ai/dsh-client-ui-primitives/client')
  if (stray.length > 0) fail(`浏览器半区引了未声明的运行期依赖：${stray.join(', ')}`)
  return true
}, '浏览器半区必须按声明的说明符取宿主通用组件包')
for (const bundled of Object.keys(pkg.dependencies ?? {})) {
  if (bundled.startsWith('@deepseek-ai/')) fail(`dependencies["${bundled}"] 是宿主包，应按 peer + dev 分工，不随包发布副本`)
}

/* ---------------- cordis.patch.yml ---------------- */
await check('cordis.patch.yml', (text) => {
  const lines = text.split(/\r?\n/u)
  // 允许开头有注释；`- insert:` 必须是第一条实句。
  const firstStatement = lines.find((line) => line.trim().length > 0 && !line.trim().startsWith('#'))
  const opens = firstStatement === '- insert:'
  const hasId = lines.some((line) => line.trim() === `- id: ${SHORT}`)
  const hasName = lines.some((line) => line.trim() === `name: '${PKG}'`)
  const hasConfig = lines.some((line) => line.trim() === 'config: {}')
  return opens && hasId && hasName && hasConfig
}, 'cordis.patch.yml 必须以 - insert: 开块，并在其下列出插件行的 id/name/config 三项')

/* ---------------- 图标 ---------------- */
const iconPath = join(root, 'icon.svg')
const iconStat = await stat(iconPath).catch(() => undefined)
if (iconStat === undefined) fail('icon.svg 不存在')
else if (iconStat.size > 256 * 1024) fail(`icon.svg 超过 256 KiB：${String(iconStat.size)} 字节`)
await check('icon.svg', async (text) => {
  const trimmed = text.trim()
  return trimmed.startsWith('<svg')
    && trimmed.endsWith('</svg>')
    && text.includes('role="img"')
    && text.includes('aria-label')
    // 自包含：可以带 SVG 命名空间声明，但不能引远程资源、不能含脚本。
    && !/<script|href="https?:|src="https?:|url\(https?:/u.test(text)
    && text.includes('xmlns="http://www.w3.org/2000/svg"')
}, 'icon.svg 必须是自包含的有效 SVG，并带 role="img" 与 aria-label（本仓库约定）')

/* ---------------- 展示元信息 ---------------- */
/** @type {Record<string, {title?: unknown; description?: unknown; detail?: unknown}>} */
const metaByLocale = {}
for (const language of ['en', 'zh']) {
  const path = `locale/${language}.json`
  const raw = await check(path, async (text) => {
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      fail(`${path} 不是合法 JSON`)
      return false
    }
    const meta = parsed?.meta
    if (typeof meta?.title !== 'string' || meta.title.trim().length === 0) fail(`${path} 的 meta.title 必须非空`)
    if (typeof meta?.description !== 'string' || meta.description.trim().length === 0) fail(`${path} 的 meta.description 必须非空`)
    if (typeof meta?.detail !== 'string' || meta.detail.length === 0) fail(`${path} 的 meta.detail 必须非空`)
    else {
      const detail = meta.detail
      if (!/^(?:[A-Za-z0-9._-]+\/)+[A-Za-z0-9._-]+\.(?:md|markdown)$/u.test(detail)) {
        fail(`${path} 的 meta.detail 必须指向包内某个子目录里的 .md：${detail}`)
      }
      if (detail.includes('\\') || detail.startsWith('/') || detail.includes('..')) fail(`${path} 的 meta.detail 路径不合法：${detail}`)
      await stat(join(root, ...detail.split('/'))).catch(() => {
        fail(`${path} 的 meta.detail 指向的文件不存在：${detail}`)
      })
    }
    metaByLocale[language] = meta
    return true
  })
  if (raw === undefined) continue
}
const enMeta = metaByLocale.en
if (enMeta?.description !== undefined) {
  const description = String(enMeta.description)
  if (!/[.!?]$/u.test(description)) fail('locale/en.json 的 meta.description 必须以句末标点结束')
  const firstWord = description.split(/\s+/u)[0] ?? ''
  if (firstWord.length > 1 && /[a-z]/u.test(firstWord[1])) {
    // sentence case：除首词、专有名词与产品名外不大写。逐词粗查，宁可漏报不误报。
    for (const word of description.split(/[\s,.;:()（）]+/u).slice(1)) {
      if (/^[A-Z]{2,}[a-z]/u.test(word)) fail(`locale/en.json 的 meta.description 疑似非 sentence case：${word}`)
    }
  }
}
const zhMeta = metaByLocale.zh
if (zhMeta !== undefined) {
  const description = String(zhMeta.description ?? '')
  if (!/[。！？]$/u.test(description)) fail('locale/zh.json 的 meta.description 必须以句末标点结束')
}

/* ---------------- 详情文档与随包资源 ---------------- */
for (const doc of ['docs/DETAIL.md', 'docs/DETAIL.zh.md']) {
  await check(doc, async (text) => {
    if (text.trim().length === 0) fail(`${doc} 是空的`)
    for (const match of text.matchAll(/!\[[^\]]*\]\(([^)]+)\)/gu)) {
      const target = match[1] ?? ''
      if (/^(?:https?:)?\/\//u.test(target)) {
        fail(`${doc} 引用了远程图片 ${target}：详情文档的配图必须随包发布`)
        continue
      }
      if (target.startsWith('/')) {
        fail(`${doc} 引用了绝对路径 ${target}`)
        continue
      }
      const resolved = join(root, 'docs', ...target.split('/'))
      await stat(resolved).catch(() => {
        fail(`${doc} 的配图不存在：${target}`)
      })
      const owner = target.split('/')[0]
      if (!files.has(`${owner}/`) && !files.has(owner)) fail(`files 需要紧随语言资源列入配图所在的顶层目录：${owner}`)
    }
    return true
  }, `${doc} 校验失败`)
}

/* ---------------- 结果 ---------------- */
if (failures.length > 0) {
  failures.forEach((message) => {
    console.error(`session-expand: manifest ${message}`)
  })
  console.error(`session-expand: manifest 检查未通过（${String(failures.length)} 项）`)
  process.exit(1)
}
console.log(`session-expand: manifest 检查通过（${PKG}@${pkg.version}，engines.dsh ${pkg.engines.dsh}）`)
