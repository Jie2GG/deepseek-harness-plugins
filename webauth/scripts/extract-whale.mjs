/**
 * 抽取宿主「新会话」那只鲸鱼的美术与动画参数，生成插件里的 `src/login-whale.ts`。
 *
 * 为什么用脚本而不是手抄：四条 path 每条 2KB 左右，肉眼抄一遍必错，而且抄错只有到浏览器里
 * 才看得出来。脚本读宿主源码里的事实来源——
 *   · packages/client/ui-primitives/src/client/FishLogo.tsx          → viewBox + 静止轮廓
 *   · packages/client/ui-conversation/src/client/skeleton/EmptyHero.tsx → 两个形变关键帧 + SMIL 属性
 *   · packages/client/ui-conversation/src/client/skeleton/HeroShell.module.css → hero-fish-swim 的 keyframes
 * 生成物入库，所以插件独立构建时不需要宿主源码；哈希由离线测试钉住，日后有人手改鲸鱼形状或
 * 动画节奏会当场失败。
 *
 * 用法：`node scripts/extract-whale.mjs [宿主 checkout 路径]`（默认 D:\deepseek-harness）
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const HARNESS = process.argv[2] ?? 'D:\\deepseek-harness'

const SOURCES = {
  logo: path.join(HARNESS, 'packages/client/ui-primitives/src/client/FishLogo.tsx'),
  hero: path.join(HARNESS, 'packages/client/ui-conversation/src/client/skeleton/EmptyHero.tsx'),
  css: path.join(HARNESS, 'packages/client/ui-conversation/src/client/skeleton/HeroShell.module.css'),
}
for (const [name, file] of Object.entries(SOURCES)) {
  if (!existsSync(file)) throw new Error(`宿主文件缺失（${name}）：${file}\n插件构建不依赖本脚本，只有重新生成鲸鱼常量时才需要宿主 checkout。`)
}

const logo = readFileSync(SOURCES.logo, 'utf8')
const hero = readFileSync(SOURCES.hero, 'utf8')
const css = readFileSync(SOURCES.css, 'utf8')

/** 取 `NAME = '…'` 里那一条单行字符串（path 数据里没有单引号，所以一段就够）。 */
function singleQuotedConst(source, name) {
  const match = new RegExp(`(?:export )?const ${name}\\s*=\\s*'([^']+)'`).exec(source)
  if (match === null) throw new Error(`找不到常量 ${name}`)
  return match[1]
}

const viewBoxMatch = /FISH_LOGO_VIEWBOX\s*=\s*\{\s*width:\s*([\d.]+)\s*,\s*height:\s*([\d.]+)\s*\}/.exec(logo)
if (viewBoxMatch === null) throw new Error('找不到 FISH_LOGO_VIEWBOX')
const VIEWBOX = { width: Number(viewBoxMatch[1]), height: Number(viewBoxMatch[2]) }

const PATHS = {
  rest: singleQuotedConst(logo, 'FISH_LOGO_PATH'),
  up: singleQuotedConst(hero, 'HERO_SWIM_UP_PATH'),
  down: singleQuotedConst(hero, 'HERO_SWIM_DOWN_PATH'),
}

// SMIL：逐属性抓，属性名与值都必须原样保留（宿主注释里说明了为什么值必须同一命令结构）
const animateBlock = /<animate\b[\s\S]*?\/>/.exec(hero)
if (animateBlock === null) throw new Error('找不到 <animate> 块')
const smilSource = animateBlock[0]
const SMIL = {}
for (const attribute of ['attributeName', 'keyTimes', 'calcMode', 'keySplines', 'dur', 'repeatCount']) {
  const match = new RegExp(`${attribute}="([^"]*)"`).exec(smilSource)
  if (match === null) throw new Error(`SMIL 缺属性 ${attribute}`)
  SMIL[attribute] = match[1]
}
const valuesMatch = /values=\{`([^`]*)`\}/.exec(smilSource)
if (valuesMatch === null) throw new Error('SMIL 的 values 不是模板字符串')
// 宿主把 values 写成模板串引用四个 path 常量；这里展开成实际字符串，顺序必须一致
const valuesRaw = valuesMatch[1]
const expandedValues = valuesRaw
  .replaceAll('${FISH_LOGO_PATH}', PATHS.rest)
  .replaceAll('${HERO_SWIM_UP_PATH}', PATHS.up)
  .replaceAll('${HERO_SWIM_DOWN_PATH}', PATHS.down)
if (expandedValues.includes('${')) throw new Error(`values 里还有没展开的插值：${expandedValues.slice(0, 80)}`)
SMIL.values = expandedValues

/** 按花括号配对取整个 @keyframes 块：懒惰正则会在第一个 `0%{…}` 的收尾处截断（实测踩过）。 */
function blockOf(source, startToken) {
  const at = source.indexOf(startToken)
  if (at < 0) throw new Error(`找不到 ${startToken}`)
  let depth = 0
  let cursor = source.indexOf('{', at)
  if (cursor < 0) throw new Error(`${startToken} 后面没有 {`)
  const from = cursor
  for (; cursor < source.length; cursor += 1) {
    if (source[cursor] === '{') depth += 1
    else if (source[cursor] === '}') {
      depth -= 1
      if (depth === 0) return source.slice(at, cursor + 1)
    }
  }
  throw new Error(`${startToken} 的块没有闭合`)
}
const keyframesBlock = blockOf(css, '@keyframes hero-fish-swim')
// 只压掉换行与缩进，声明本身一个字不动
const KEYFRAMES_CSS = keyframesBlock.replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ')

// 宿主为了让形变曲线不被裁掉，给 .fish 配了 overflow:visible + transform-origin，一并带过来
const originMatch = /\.fish\s*\{[\s\S]*?transform-origin:\s*([^;]+);/.exec(css)
const TRANSFORM_ORIGIN = originMatch === null ? '50% 60%' : originMatch[1].trim()

const sha256 = value => 'sha256:' + createHash('sha256').update(value).digest('hex')
const HASHES = { rest: sha256(PATHS.rest), up: sha256(PATHS.up), down: sha256(PATHS.down), keyframes: sha256(KEYFRAMES_CSS) }

const j = (value) => JSON.stringify(value)
const output = `/**
 * 官方「新会话」那只鲸鱼的美术与动画参数 —— **由 \`node scripts/extract-whale.mjs\` 生成，请勿手改**。
 *
 * 来源（移植那一刻的快照，形状 / viewBox / SMIL 属性 / keyframes 数值全部逐字复制）：
 * · ${SOURCES.logo.replaceAll('\\', '/')}
 *   → FISH_LOGO_VIEWBOX、FISH_LOGO_PATH（静止轮廓）
 * · ${SOURCES.hero.replaceAll('\\', '/')}
 *   → HERO_SWIM_UP_PATH、HERO_SWIM_DOWN_PATH 与 <animate> 的六个属性
 * · ${SOURCES.css.replaceAll('\\', '/')}
 *   → @keyframes hero-fish-swim 与 .fish 的 transform-origin
 *
 * 登录页只是把它们内联进服务端渲染的 HTML（宿主组件是 React + CSS Module，登录页用不了）。
 * 与宿主的差别只有三处，而且是明确决定的：常驻循环（宿主是悬停才播）、放大成背景主视觉、
 * prefers-reduced-motion 下把 <animate> 摘掉并关掉摆动。
 *
 * 哈希（tests/whale-artwork.test.mjs 会逐条核对）：
 * · 静止轮廓 ${HASHES.rest}
 * · 上扬形变 ${HASHES.up}
 * · 下压形变 ${HASHES.down}
 * · keyframes ${HASHES.keyframes}
 */
export interface WhaleSmilAttributes {
  readonly attributeName: string
  readonly values: string
  readonly keyTimes: string
  readonly calcMode: string
  readonly keySplines: string
  readonly dur: string
  readonly repeatCount: string
}

export const WHALE_VIEWBOX = ${j(VIEWBOX)} as const

export const WHALE_PATH_REST = ${j(PATHS.rest)}
export const WHALE_PATH_UP = ${j(PATHS.up)}
export const WHALE_PATH_DOWN = ${j(PATHS.down)}

/** 宿主 <animate> 的属性原样搬运；登录页把它常驻挂载（宿主只在 hover 时挂）。 */
export const WHALE_SMIL: WhaleSmilAttributes = ${j(SMIL)} as const

export const WHALE_KEYFRAMES_NAME = 'hero-fish-swim'
export const WHALE_KEYFRAMES_CSS = ${j(KEYFRAMES_CSS)}
/** 摆动绕身体中心转，且形变曲线会戳出 viewBox —— 这两条都得跟着搬，否则动画会被裁一角。 */
export const WHALE_TRANSFORM_ORIGIN = ${j(TRANSFORM_ORIGIN)}
export const WHALE_SWIM_DURATION = ${j(SMIL.dur)}
export const WHALE_HASHES = ${j(HASHES)} as const
`

writeFileSync(path.join(import.meta.dirname, '..', 'src', 'login-whale.ts'), output)
console.log('src/login-whale.ts generated')
console.log(`  viewBox ${String(VIEWBOX.width)}×${String(VIEWBOX.height)}  paths ${PATHS.rest.length}/${String(PATHS.up.length)}/${String(PATHS.down.length)} chars`)
console.log(`  SMIL dur=${SMIL.dur} keyTimes=${SMIL.keyTimes} calcMode=${SMIL.calcMode} repeat=${SMIL.repeatCount}`)
console.log(`  keyframes ${KEYFRAMES_CSS.length} chars  transform-origin=${TRANSFORM_ORIGIN}`)
