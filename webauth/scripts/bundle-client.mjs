/**
 * 客户端 bundle 构建：src/client.ts → lib/client.js，并额外产出
 * lib/passkey-browser.js（登录页与用户管理页共用的 WebAuthn 浏览器端 IIFE bundle）。
 *
 * DSH 的客户端模块契约是「经典脚本 + 工厂形式」：
 *   window.__ModuleLoader__.load({ id, factory: (require) => { ... return module.exports } })
 * 因此这里用 esbuild 打成 CJS，并用 banner/footer 复刻官方 tsdown.client.ts 的包装，
 * 使 factory 内的 `require('react')` 走 DSH 冻结模块表（React 不是全局变量）。
 * `react` 保持 external：bundle 不内联，由宿主模块表提供。
 *
 * 登录页（/auth/login）是 Host 半区渲染的独立页面，拿不到 DSH 的模块表，因此它加载
 * 第二个产物：把成熟社区库 @simplewebauthn/browser 打成全局 SWA 的经典脚本，
 * 由 Host 通过 /auth/passkey/browser.js 按需提供。两处复用同一份库，避免手写协议细节。
 *
 * 第三个产物 lib/whale-browser.js（全局 DshWhale）是宿主「新会话」背景鲸鱼 PixelWhale 的移植，
 * 由 /auth/whale.js 提供。它的帧图集（vendor/breach-atlas.webp，137 格 sprite）在构建时以
 * data URL 注入：登录页是**匿名**页面，取不到登录后的宿主 package assets 路由。
 */
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'

const ID = '@jie2gg/dsh-plugin-webauth'
const OUT = 'lib/client.js'
const BROWSER_OUT = 'lib/passkey-browser.js'
const WHALE_OUT = 'lib/whale-browser.js'

const banner = `window.__ModuleLoader__.load({
\tid: ${JSON.stringify(ID)},
\tfactory: (require) => {
\t\tvar module = { exports: {} };
\t\tvar exports = module.exports;
`

const footer = `\t\treturn module.exports;
\t}
});
`

await build({
  entryPoints: ['src/client.ts'],
  outfile: OUT,
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2020',
  // 保留 UTF-8 原样输出：默认会把中文文案转义成 \uXXXX，产物不可读，
  // 也会让「与重写前实现对照」的保真核验产生大量伪差异。
  charset: 'utf8',
  external: ['react'],
  banner: { js: banner },
  footer: { js: footer },
  legalComments: 'none',
  logLevel: 'info',
})

// 自检：产物必须仍是 DSH 客户端契约的形状（id 唯一、工厂形式、结尾返回 module.exports）
const emitted = await readFile(OUT, 'utf8')
const problems = []
if (!emitted.startsWith('window.__ModuleLoader__.load({')) problems.push('缺少 __ModuleLoader__.load 包装')
if (!emitted.includes(`id: ${JSON.stringify(ID)}`)) problems.push(`缺少 id ${ID}`)
if (!emitted.includes('factory: (require) =>')) problems.push('缺少 factory(require) 形式')
if (!emitted.includes('return module.exports;')) problems.push('缺少 return module.exports')
if (problems.length > 0) {
  throw new Error(`${OUT} 不符合 DSH 客户端契约：${problems.join('；')}`)
}
console.log(`${OUT} 构建完成（${emitted.length} 字节，DSH 客户端契约自检通过）`)

// 登录页用的 WebAuthn 浏览器端 bundle（IIFE，暴露全局 SWA）
await build({
  entryPoints: ['src/passkey-browser.ts'],
  outfile: BROWSER_OUT,
  bundle: true,
  format: 'iife',
  globalName: 'SWA',
  platform: 'browser',
  target: 'es2020',
  charset: 'utf8',
  legalComments: 'none',
  logLevel: 'info',
})

const browserEmitted = await readFile(BROWSER_OUT, 'utf8')
const browserProblems = []
if (!browserEmitted.includes('var SWA')) browserProblems.push('缺少全局 SWA')
if (!/startRegistration|startAuthentication/.test(browserEmitted)) browserProblems.push('缺少注册/登录入口函数')
if (browserProblems.length > 0) {
  throw new Error(`${BROWSER_OUT} 不符合登录页契约：${browserProblems.join('；')}`)
}
console.log(`${BROWSER_OUT} 构建完成（${browserEmitted.length} 字节，浏览器端契约自检通过）`)

// 登录页用的背景鲸鱼：IIFE，暴露全局 DshWhale，atlas 走 define 注入
const whaleAtlas = await readFile('vendor/breach-atlas.webp')
await build({
  entryPoints: ['src/whale-browser.ts'],
  outfile: WHALE_OUT,
  bundle: true,
  format: 'iife',
  globalName: 'DshWhale',
  platform: 'browser',
  target: 'es2020',
  charset: 'utf8',
  legalComments: 'none',
  logLevel: 'info',
  define: {
    __WHALE_ATLAS_URL__: JSON.stringify('data:image/webp;base64,' + whaleAtlas.toString('base64')),
  },
})

const whaleEmitted = await readFile(WHALE_OUT, 'utf8')
const whaleProblems = []
if (!whaleEmitted.includes('var DshWhale')) whaleProblems.push('缺少全局 DshWhale')
if (!whaleEmitted.includes('data:image/webp;base64,')) whaleProblems.push('atlas 没被打进脚本')
// 与 src/login-whale.ts 那份「宿主快照」对账（快照由 scripts/extract-whale.mjs 逐字生成）。
// 全部按**内容**核，不按字面量写法核：esbuild 会把 `'x'` 改写成 `"x"`、把 0x9e3779b9 归一成十进制。
const { createHash } = await import('node:crypto')
// 动态 import 的相对路径按**本模块**解析，所以这里用 import.meta.url 兜到包根（其余路径沿用 CWD 写法）
const facts = await import(new URL('../lib/login-whale.js', import.meta.url).href)
if (createHash('sha256').update(whaleAtlas).digest('hex') !== facts.WHALE_ATLAS_SHA256) {
  whaleProblems.push('vendor/breach-atlas.webp 与宿主快照哈希不一致（重跑 scripts/extract-whale.mjs 对账）')
}
if (whaleAtlas.length !== facts.WHALE_ATLAS_BYTES) {
  whaleProblems.push(`atlas 字节数与快照不符：${String(whaleAtlas.length)} vs ${String(facts.WHALE_ATLAS_BYTES)}`)
}
// 16 条短语一条都不能少：少一条就是鲸鱼身上的代码文字换了内容
for (const phrase of facts.WHALE_PHRASES) {
  if (!whaleEmitted.includes(phrase)) whaleProblems.push(`缺少美术短语 ${phrase}`)
}
const WHALE_MARKERS = [
  'columns: 12', 'frames: 137', 'height: 108',
  'activeOpacity: 0.65', 'fontSize: 7', 'frameRate: 24', 'rippleDurationMs: 5700',
  'height * 0.43', '* 1.12', 'alpha < 0.015', 'devicePixelRatio, 2',
  '1664525', '1013904223',
]
for (const marker of WHALE_MARKERS) {
  if (!whaleEmitted.includes(marker)) whaleProblems.push(`缺少宿主参数 ${marker}`)
}
// 文字排布的 LCG 种子：esbuild 会把十六进制写成十进制，两种形式都算对
if (!/0x9e3779b9|2654435769/.test(whaleEmitted)) whaleProblems.push('缺少文字排布的 LCG 种子')
if (whaleProblems.length > 0) {
  throw new Error(`${WHALE_OUT} 不符合登录页契约：${whaleProblems.join('；')}`)
}
console.log(`${WHALE_OUT} 构建完成（${whaleEmitted.length} 字节，atlas 哈希 + ${String(facts.WHALE_PHRASES.length)} 条美术短语逐字自检通过）`)
