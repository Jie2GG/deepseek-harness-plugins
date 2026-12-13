/**
 * 本插件的 manifest 契约检查：把 CONTRIBUTING.md「package.json 必需字段」「cordis.patch.yml」
 * 「展示元信息」「Web UI 插件附加要求（反过来说：本包是纯宿主半区）」几节编成可执行断言，
 * 读的就是 DSH Plugin Manager 与设置页会读的东西。
 *
 * 用法：`node scripts/check-manifest.mjs`（也在 `pnpm run check` 里跑）。
 *
 * @module scripts/check-manifest
 */

import { readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const SHORT = 'model-expand'
const PKG = `@jie2gg/dsh-plugin-${SHORT}`

/** @type {string[]} */
const failures = []
/** 跑过多少条断言（含通过的那些），末尾一并报出来。 */
let checked = 0
const expect = (ok, message) => {
  checked += 1
  if (!ok) failures.push(message)
}
const read = (path) => readFile(join(root, path), 'utf8')

/** 读一个文件跑一段断言；读不到就整段算一条失败，不静默跳过。 */
const check = async (path, predicate, missingMessage) => {
  checked += 1
  let text
  try {
    text = await read(path)
  } catch {
    failures.push(missingMessage)
    return
  }
  await predicate(text)
}

const pkg = JSON.parse(await read('package.json'))

/* ---------------- package.json 必需字段 ---------------- */
expect(pkg.name === PKG, `name 应为 ${PKG}，实为 ${String(pkg.name)}`)
expect(/^\d+\.\d+\.\d+$/u.test(String(pkg.version)), `version 应为 x.y.z 三个数字段，实为 ${String(pkg.version)}`)
expect(typeof pkg.description === 'string' && pkg.description.trim().length > 0, 'description 必须非空')
expect(pkg.type === 'module', 'type 必须是 module')
expect(pkg.main === 'lib/index.js', 'main 必须指向 lib/index.js')
expect(pkg.license === 'Apache-2.0', 'license 必须是 Apache-2.0')
expect(
  pkg.repository?.url === 'git+https://github.com/Jie2GG/deepseek-harness-plugins.git',
  'repository.url 必须指向本仓库',
)
expect(pkg.repository?.directory === SHORT, `repository.directory 必须等于短名 ${SHORT}`)
expect(pkg.icon === './icon.svg', 'icon 必须是 ./icon.svg')
expect(pkg.private !== true, '计划发布就不该留 private:true')
expect(pkg.publishConfig?.access === 'public', 'publishConfig.access 应为 public')
// CONTRIBUTING「清单必备字段」要求声明 packageManager（本机实测版本），格式 pnpm<major>.x.x。
// 本仓库的存量插件都还没补这一条，所以这里只卡自己，不去动别人。
expect(
  /^pnpm@1?\d+\.\d+\.\d+$/u.test(String(pkg.packageManager ?? '')),
  `packageManager 必须声明 pnpm 的实测版本（实为 ${String(pkg.packageManager)}）`,
)

const exportsMap = pkg.exports ?? {}
const targetOf = (entry) => (typeof entry === 'string' ? entry : entry?.default)
expect(targetOf(exportsMap['.']) === './lib/index.js', `exports["."] 应指向 ./lib/index.js，实为 ${String(targetOf(exportsMap['.']))}`)
expect(exportsMap['.']?.types === './lib/index.d.ts', 'exports["."].types 应指向 ./lib/index.d.ts')
expect(exportsMap['./locale/*.json'] === './locale/*.json', 'exports["./locale/*.json"] 必须暴露 locale JSON')
expect(exportsMap['./package.json'] === './package.json', 'exports["./package.json"] 必须暴露包清单')
// 浏览器半区：产物只有一个文件，类型面不需要（它是给模块表执行的商品，不是给人 import 的 API）
expect(targetOf(exportsMap['./client']) === './lib/client.js', `exports["./client"] 应指向 ./lib/client.js，实为 ${String(targetOf(exportsMap['./client']))}`)
for (const [key, entry] of Object.entries(exportsMap)) {
  const targets = typeof entry === 'string' ? [entry] : Object.values(entry ?? {})
  for (const target of targets) {
    expect(
      !(typeof target === 'string' && target.startsWith('src/')),
      `exports["${key}"] 指向 src，必须指向构建产物`,
    )
  }
}

expect(
  typeof pkg.engines?.dsh === 'string' && pkg.engines.dsh.length > 0 && pkg.engines.dsh !== 'workspace:~',
  `engines.dsh 必须是非空字符串范围，实为 ${String(pkg.engines?.dsh)}`,
)
// 运行期依赖 undici 8，它要 Node 22.19+；这条下限必须写出来，否则装到旧 Node 上是运行期才炸。
expect(
  typeof pkg.engines?.node === 'string' && pkg.engines.node.length > 0,
  '声明了 undici 依赖就必须给出 engines.node',
)
expect(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'dsh.bundle.patch 必须是 ./cordis.patch.yml')
expect(!Object.hasOwn(pkg.dsh ?? {}, 'compatibility'), '不得使用 dsh.compatibility（DSH 从不读取它）')
const clientMeta = pkg.dsh?.client
expect(clientMeta?.platform === 'web', 'dsh.client.platform 必须是 web')
expect(typeof clientMeta?.immediately === 'boolean', 'dsh.client.immediately 必须是布尔（它决定随页面立刻装载）')
expect(Array.isArray(clientMeta?.inject) && clientMeta.inject.length > 0, 'dsh.client.inject 必须列出需要宿主先起好的客户端模块行')
for (const row of Array.isArray(clientMeta?.inject) ? clientMeta.inject : []) {
  expect(typeof row === 'string' && row.startsWith('@deepseek-ai/'), `dsh.client.inject 里的 ${String(row)} 不是宿主客户端包`)
  expect(Object.keys(pkg.peerDependencies ?? {}).includes(row),
    `dsh.client.inject 里的 ${String(row)} 要在 peerDependencies 里给出范围（inject 的 row 就是运行期要问它拿服务的那一位）`)
}

const files = new Set(pkg.files ?? [])
for (const required of ['lib/', 'cordis.patch.yml', 'locale/*.json', 'icon.svg', 'docs']) {
  expect(files.has(required), `files 缺少 ${required}`)
}
for (const declared of files) {
  expect(!(declared.startsWith('src/') || declared === 'src'), 'files 不该打包 src')
}

const keywords = pkg.keywords ?? []
for (const required of ['dsh', 'dsh-bundle']) {
  expect(keywords.includes(required), `keywords 缺少 ${required}`)
}

/* ---------------- 依赖怎么分 ---------------- */
const peer = pkg.peerDependencies ?? {}
const dev = pkg.devDependencies ?? {}
for (const host of ['@deepseek-ai/cordis', '@deepseek-ai/schemastery']) {
  expect(Object.keys(peer).includes(host), `peerDependencies 缺少 ${host}（前者给插件类型、后者是宿主提供的设置项模式库）`)
}
for (const host of Object.keys(peer)) {
  expect(host.startsWith('@deepseek-ai/'), `peerDependencies["${host}"] 不是宿主包：宿主提供的包才走 peer`)
  expect(typeof peer[host] === 'string', `peerDependencies["${host}"] 必须给范围`)
  expect(typeof dev[host] === 'string' && /^\d/u.test(dev[host]), `devDependencies["${host}"] 必须钉具体版本以便类型检查`)
}
for (const bundled of Object.keys(pkg.dependencies ?? {})) {
  expect(!bundled.startsWith('@deepseek-ai/'), `dependencies["${bundled}"] 是宿主包，应按 peer + dev 分工，不随包发布副本`)
}
// 随包发布的第三方运行时库只允许 undici 那一个（全局 dispatcher 的包装要用它）。
const bundledDeps = Object.keys(pkg.dependencies ?? {}).sort()
expect(
  bundledDeps.length === 1 && bundledDeps[0] === 'undici',
  `dependencies 应当只有 undici，实为 ${JSON.stringify(bundledDeps)}`,
)
// 运行期 import 的白名单：相对模块、undici（随包发布）、@deepseek-ai/schemastery（从 dsh 安装解析）。
// cordis 只许当类型用（`import type`），出现在运行期 import 里就是没走 peer + 宿主解析的分工。
const RUNTIME_SPEC = new Set(['undici', '@deepseek-ai/schemastery'])
for (const file of ['src/index.ts', 'src/dispatcher.ts']) {
  await check(file, (text) => {
    for (const match of text.matchAll(/^import\s+(?!type\s)[^'"]*['"]([^'"]+)['"]/gmu)) {
      const spec = match[1] ?? ''
      if (spec.startsWith('.') || spec.startsWith('/')) continue
      expect(RUNTIME_SPEC.has(spec), `${file} 运行期引了未登记的依赖：${spec}`)
    }
    expect(
      !/^import\s+[^t][^'"]*['"]@deepseek-ai\/cordis['"]/mu.test(text),
      `${file} 不该在运行期 import @deepseek-ai/cordis（它只当类型用）`,
    )
    return true
  }, `读不到 ${file}，无法核对运行期依赖`)
}

/* ---------------- 浏览器半区（Web UI 附加要求） ---------------- */
// 半区产物必须是给模块表执行的单文件经典脚本：一条 __ModuleLoader__.load 登记、
// 外部 require 只允许页面模块表里那两份，且 id 必须等于包名（CONTRIBUTING「Web UI 插件附加要求」）。
const CLIENT_REQUIRE = new Set(['react', '@deepseek-ai/dsh-client-ui-primitives/client'])
await check('src/client.ts', (text) => {
  expect(/__ModuleLoader__\??\.load\(/u.test(text), 'src/client.ts 必须登记一条 window.__ModuleLoader__.load')
  expect(text.includes(`'${PKG}'`), `src/client.ts 登记用的 id 必须是包名 ${PKG}`)
  expect(!/^import\s+(?!type\s)/gmu.test(text), 'src/client.ts 不该有运行期 ESM import（值都从工厂参数的 require 取）')
  for (const match of text.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/gu)) {
    const spec = match[1] ?? ''
    expect(CLIENT_REQUIRE.has(spec), `src/client.ts require 了未声明的模块表说明符：${spec}`)
  }
  return true
}, '读不到 src/client.ts，无法核对浏览器半区形状')

/* ---------------- cordis.patch.yml ---------------- */
await check('cordis.patch.yml', (text) => {
  const lines = text.split(/\r?\n/u)
  // 允许开头有注释；`- insert:` 必须是第一条实句。
  const firstStatement = lines.find((line) => line.trim().length > 0 && !line.trim().startsWith('#'))
  expect(firstStatement === '- insert:', 'cordis.patch.yml 必须以 - insert: 开块')
  expect(lines.some((line) => line.trim() === `- id: ${SHORT}`), `插件行缺少 id: ${SHORT}`)
  expect(lines.some((line) => line.trim() === `name: '${PKG}'`), `插件行缺少 name: '${PKG}'`)
  expect(lines.some((line) => line.trim() === 'config: {}'), '插件行缺少 config: {}')
  return true
}, '读不到 cordis.patch.yml')

/* ---------------- 图标 ---------------- */
const iconPath = join(root, 'icon.svg')
const iconStat = await stat(iconPath).catch(() => undefined)
expect(iconStat !== undefined, 'icon.svg 不存在')
if (iconStat !== undefined) {
  expect(iconStat.size <= 256 * 1024, `icon.svg 超过 256 KiB：${String(iconStat.size)} 字节`)
}
await check('icon.svg', (text) => {
  const trimmed = text.trim()
  expect(trimmed.startsWith('<svg') && trimmed.endsWith('</svg>'), 'icon.svg 必须是完整的 SVG 文档')
  expect(text.includes('xmlns="http://www.w3.org/2000/svg"'), 'icon.svg 缺少 SVG 命名空间声明')
  expect(text.includes('role="img"'), 'icon.svg 缺少 role="img"（本仓库约定）')
  expect(/aria-label="[^"]+"/u.test(text), 'icon.svg 缺少非空 aria-label（本仓库约定）')
  // 自包含：不引远程资源、不含脚本。
  expect(!/<script|href="https?:|src="https?:|url\(https?:/u.test(text), 'icon.svg 不自包含（引了远程资源或含脚本）')
  return true
}, '读不到 icon.svg，无法校验图标')

/* ---------------- 展示元信息 ---------------- */
/** @type {Record<string, {title?: unknown; description?: unknown; detail?: unknown}>} */
const metaByLocale = {}
for (const language of ['en', 'zh']) {
  const path = `locale/${language}.json`
  await check(path, async (text) => {
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      failures.push(`${path} 不是合法 JSON`)
      return
    }
    const meta = parsed?.meta
    metaByLocale[language] = meta ?? {}
    expect(typeof meta?.title === 'string' && meta.title.trim().length > 0, `${path} 的 meta.title 必须非空`)
    expect(typeof meta?.description === 'string' && meta.description.trim().length > 0, `${path} 的 meta.description 必须非空`)
    expect(typeof meta?.detail === 'string' && meta.detail.length > 0, `${path} 的 meta.detail 必须非空`)
    if (typeof meta?.detail === 'string' && meta.detail.length > 0) {
      const detail = meta.detail
      expect(
        /^(?:[A-Za-z0-9._-]+\/)+[A-Za-z0-9._-]+\.(?:md|markdown)$/u.test(detail),
        `${path} 的 meta.detail 必须指向包内某个子目录里的 .md：${detail}`,
      )
      expect(!detail.includes('\\') && !detail.startsWith('/') && !detail.includes('..'), `${path} 的 meta.detail 路径不合法：${detail}`)
      const exists = await stat(join(root, ...detail.split('/'))).catch(() => undefined)
      expect(exists !== undefined, `${path} 的 meta.detail 指向的文件不存在：${detail}`)
    }
    return true
  }, `读不到 ${path}`)
}
const enDescription = String(metaByLocale.en?.description ?? '')
expect(/[.!?]$/u.test(enDescription), 'locale/en.json 的 meta.description 必须以句末标点结束')
// sentence case：除首词、专有名词与产品名外不大写。逐词粗查，宁可漏报不误报；
// 命中几处只算**一条**断言——否则这条的总数会随文案改词而漂，文档里写的条数就成了摆设。
const notSentenceCase = enDescription
  .split(/[\s,.;:()（）]+/u)
  .slice(1)
  .filter((word) => /^[A-Z]{2,}[a-z]/u.test(word))
expect(notSentenceCase.length === 0, `locale/en.json 的 meta.description 疑似非 sentence case：${notSentenceCase.join(', ')}`)
expect(/[。！？]$/u.test(String(metaByLocale.zh?.description ?? '')), 'locale/zh.json 的 meta.description 必须以句末标点结束')

/* ---------------- 详情文档与随包资源 ---------------- */
for (const doc of ['docs/DETAIL.md', 'docs/DETAIL.zh.md']) {
  await check(doc, async (text) => {
    expect(text.trim().length > 0, `${doc} 是空的`)
    for (const match of text.matchAll(/!\[[^\]]*\]\(([^)]+)\)/gu)) {
      const target = match[1] ?? ''
      if (/^(?:https?:)?\/\//u.test(target)) {
        failures.push(`${doc} 引用了远程图片 ${target}：详情文档的配图必须随包发布`)
        continue
      }
      if (target.startsWith('/')) {
        failures.push(`${doc} 引用了绝对路径 ${target}`)
        continue
      }
      const resolved = await stat(join(root, 'docs', ...target.split('/'))).catch(() => undefined)
      expect(resolved !== undefined, `${doc} 的配图不存在：${target}`)
      const owner = target.split('/')[0]
      expect(files.has(`${owner}/`) || files.has(owner), `files 需要紧随语言资源列入配图所在的顶层目录：${owner}`)
    }
    return true
  }, `读不到 ${doc}`)
}

/* ---------------- 入口与行 id 对案 ---------------- */
await check('src/index.ts', (text) => {
  const declared = new RegExp(`export const name = '${SHORT}'`, 'u').test(text)
  expect(declared, `src/index.ts 必须写 export const name = '${SHORT}'，与 cordis.patch.yml 的行 id 一致`)
  return true
}, '读不到 src/index.ts，无法核对行 id')

/* ---------------- 结果 ---------------- */
if (failures.length > 0) {
  for (const message of failures) {
    process.stderr.write(`model-expand: manifest ${message}\n`)
  }
  process.stderr.write(`model-expand: manifest 检查未通过（${String(failures.length)} 项，共核对 ${String(checked)} 条）\n`)
  process.exit(1)
}
process.stdout.write(
  `model-expand: manifest 检查通过（${PKG}@${pkg.version}，engines.dsh ${pkg.engines.dsh}，共核对 ${String(checked)} 条）\n`,
)
