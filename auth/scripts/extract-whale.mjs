/**
 * 抽取宿主「新会话」背景鲸鱼（PixelWhale）的美术参数与图集字节，生成 `src/login-whale.ts`。
 *
 * 为什么要有这一步：登录页用的是移植版，而"移植是否还跟得上宿主"只能靠对账来保证。
 * 这个脚本把宿主源码里的事实读出来（逐字），连同图集文件的 sha256 一起写进入库的生成文件；
 * `tests/whale-artwork.test.mjs` 再用它核对三件事：生成文件 ↔ 宿主源码 ↔ 我们打出的
 * `lib/whale-browser.js`。任何一方漂移都会当场失败，而不是等到肉眼发现鲸鱼长得不像。
 *
 * 用法：`node scripts/extract-whale.mjs [宿主 checkout 路径]`（默认 D:\deepseek-harness）
 * 说明：本脚本只在开发机跑（需要宿主源码），插件的常规构建不依赖它。
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const HARNESS = process.argv[2] ?? 'D:\\deepseek-harness'
const HOME_WHALE = path.join(HARNESS, 'packages/client/ui-brand-official/src/client')

const SOURCES = {
  renderer: path.join(HOME_WHALE, 'home-whale/renderer.ts'),
  artwork: path.join(HOME_WHALE, 'home-whale/artwork.ts'),
  codeFill: path.join(HOME_WHALE, 'home-whale/code-fill.ts'),
  component: path.join(HOME_WHALE, 'home-whale/PixelWhale.tsx'),
  css: path.join(HOME_WHALE, 'home-whale/PixelWhale.module.css'),
  atlas: path.join(HOME_WHALE, 'assets/breach-atlas.webp'),
  // 品牌行那只 mark：宿主侧边栏「deepseek HARNESS」左边就是 FishLogo（currentColor 实心鲸鱼）。
  // 不用 apps/web/public/favicon.svg —— 那张写死 fill="#000"，放到深色主题上会看不见。
  logo: path.join(HARNESS, 'packages/client/ui-primitives/src/client/FishLogo.tsx'),
  // 墨色与等宽字体栈来自宿主主题层，不在 home-whale 目录里
  theme: path.join(HARNESS, 'packages/client/ui-theme/src/styles/design-platform.css'),
  themeBase: path.join(HARNESS, 'packages/client/ui-theme/src/styles/base.css'),
}
for (const [name, file] of Object.entries(SOURCES)) {
  if (!existsSync(file)) {
    throw new Error(`宿主文件缺失（${name}）：${file}\n只有重新生成鲸鱼常量时才需要宿主 checkout；插件构建本身不依赖它。`)
  }
}

const read = key => readFileSync(SOURCES[key], 'utf8')
const renderer = read('renderer')
const logo = read('logo')
const artwork = read('artwork')
const codeFill = read('codeFill')
const component = read('component')
const css = read('css')
const themeCss = read('theme')
const themeBaseCss = read('themeBase')

/**
 * 把宿主 alias 解析成实际 rgb：`--dsw-alias-label-secondary: var(--dsw-static-…-700)` → 那条 static 的 rgb。
 * 明暗两段各解析一次。登录页在宿主 shell 之外用不了 var()，只能照抄解析结果 ——
 * 这一步决定"看上去像不像"，所以必须从宿主源码取，不能凭印象填十六进制。
 */
function resolveAlias(block, alias) {
  const aliasMatch = new RegExp(alias + ':\\s*var\\((--[a-z0-9-]+)\\)').exec(block)
  if (aliasMatch === null) throw new Error(`${alias} 解析失败`)
  const staticMatch = new RegExp(aliasMatch[1] + ':\\s*(rgb\\([^)]*\\))').exec(themeCss)
  if (staticMatch === null) throw new Error(`${alias} → ${aliasMatch[1]} 的实际值解析失败`)
  return staticMatch[1].replace(/\s+/g, ' ')
}
/**
 * 取宿主主题层里真正定义 alias 的那一段。
 * 实测结构是 `body { … }`（浅色）与 `body[data-ds-dark-theme] { … }`（深色）——
 * 宿主切深色靠 **data 属性**，不是 prefers-color-scheme；登录页是独立页面，
 * 看不到面板那个属性，所以我们的深浅仍然按媒体查询走，只把这两段里的**值**抄过来。
 * 文件里同名选择器会出现多次（static 调色板块也挂在 body 上），因此按"块内是否含该 alias"挑。
 */
function blockDefining(selectorText, alias) {
  let cursor = 0
  while (true) {
    const at = themeCss.indexOf(selectorText, cursor)
    if (at < 0) return null
    const open = themeCss.indexOf('{', at)
    if (open < 0) return null
    let depth = 0
    let close = -1
    for (let i = open; i < themeCss.length; i += 1) {
      if (themeCss[i] === '{') depth += 1
      else if (themeCss[i] === '}' && --depth === 0) { close = i; break }
    }
    if (close < 0) return null
    const body = themeCss.slice(open + 1, close)
    cursor = close
    if (body.includes(`${alias}:`)) return body
  }
}
const lightBlock = blockDefining('body {', '--dsw-alias-label-secondary')
const darkBlock = blockDefining('body[data-ds-dark-theme] {', '--dsw-alias-label-secondary')
if (lightBlock === null || darkBlock === null) throw new Error('宿主主题明暗段没找到')
const THEME = {
  light: {
    labelSecondary: resolveAlias(lightBlock, '--dsw-alias-label-secondary'),
    labelPrimary: resolveAlias(lightBlock, '--dsw-alias-label-primary'),
  },
  dark: {
    labelSecondary: resolveAlias(darkBlock, '--dsw-alias-label-secondary'),
    labelPrimary: resolveAlias(darkBlock, '--dsw-alias-label-primary'),
  },
}
// 代码字体栈：文字填充按它量字宽，换栈就不是同一团字
const fontAt = themeBaseCss.indexOf('--dsh-font-family-code-default:')
if (fontAt < 0) throw new Error('没找到宿主等宽字体栈')
const CODE_FONT_STACK = themeBaseCss
  .slice(fontAt + '--dsh-font-family-code-default:'.length, themeBaseCss.indexOf(';', fontAt))
  .replace(/\s+/g, ' ')
  .trim()

/** 抓 `const NAME = { ... } as const` 里的一行对象字面量。 */
function objectLiteral(source, name) {
  const match = new RegExp(`const ${name}\\s*=\\s*(\\{[^}]*\\})`, 's').exec(source)
  if (match === null) throw new Error(`找不到 ${name}`)
  return match[1].replace(/\s+/g, ' ').trim()
}

const atlasGeometry = objectLiteral(renderer, 'ATLAS')
const atlasFields = {}
for (const field of ['width', 'height', 'columns', 'frames']) {
  const match = new RegExp(`${field}:\\s*(\\d+)`).exec(atlasGeometry)
  if (match === null) throw new Error(`ATLAS 缺字段 ${field}`)
  atlasFields[field] = Number(match[1])
}

// 美术参数：数字逐个抓（phrases 是源码里的数组字面量，整段照抄）
const artNumbers = {}
for (const field of ['activeOpacity', 'fontSize', 'frameRate', 'rippleDurationMs']) {
  const match = new RegExp(`${field}:\\s*([\\d.]+)`).exec(artwork)
  if (match === null) throw new Error(`WHALE_ARTWORK 缺字段 ${field}`)
  artNumbers[field] = Number(match[1])
}
const phrasesMatch = /phrases:\s*\[([\s\S]*?)\]/.exec(artwork)
if (phrasesMatch === null) throw new Error('找不到 WHALE_ARTWORK.phrases')
const PHRASES = [...phrasesMatch[1].matchAll(/'([^']*)'/g)].map(match => match[1])
if (PHRASES.length === 0) throw new Error('phrases 解析为空')

/** 宿主几何里那几个"位置魔法数"：0.94 / 720 / 1.6 / 1120 / 1.12 / 0.43，一字不改才谈得上原样。 */
const sceneMatch = /sceneWidth = Math\.min\(Math\.max\(width \* ([\d.]+), (\d+)\), height \* ([\d.]+), (\d+)\) \* ([\d.]+)/.exec(renderer)
const topMatch = /top = height \* ([\d.]+) - sceneHeight \/ 2/.exec(renderer)
if (sceneMatch === null || topMatch === null) throw new Error('鲸鱼场景几何解析失败')
const GEOMETRY = {
  widthRatio: Number(sceneMatch[1]), minWidth: Number(sceneMatch[2]),
  heightRatio: Number(sceneMatch[3]), maxHeight: Number(sceneMatch[4]),
  scale: Number(sceneMatch[5]), anchorY: Number(topMatch[1]),
}

// 画布外观：opacity / filter / 墨色 token / 等宽字体都在 CSS 里，代码里再核一遍
const opacityMatch = /opacity:\s*([\d.]+)/.exec(css)
const filterMatch = /filter:\s*([^;]+);/.exec(css)
const colorMatch = /color:\s*([^;]+);/.exec(css)
const codeInkMatch = /--home-whale-code-ink:\s*([^;]+);/.exec(css)
const fontMatch = /font-family:\s*([^;]+);/.exec(css)
if (opacityMatch === null || filterMatch === null || colorMatch === null) throw new Error('画布外观解析失败')
const LOOK = {
  opacity: Number(opacityMatch[1]),
  filter: filterMatch[1].trim(),
  color: colorMatch[1].trim(),
  codeInk: codeInkMatch === null ? '' : codeInkMatch[1].trim(),
  fontFamily: fontMatch === null ? '' : fontMatch[1].trim(),
}

// 行为语义：帧率上限、点内半径、种子与 LCG 常数、reduced-motion、点击判定的控件黑名单
const seedMatch = /let seed = (0x[0-9a-f]+)/.exec(codeFill)
const lcgMatch = /Math\.imul\(seed, (\d+)\) \+ (\d+)/.exec(codeFill)
const radiusCut = /alpha < ([\d.]+)/.exec(renderer)
const dprCap = /Math\.min\(devicePixelRatio, (\d+)\)/.exec(renderer)
const fadeMatch = /const fade = Math\.min\(1, progress \* (\d+), \(1 - progress\) \* (\d+)\)/.exec(renderer)
const dotScale = /activeOpacity \* fade \* ([\d.]+)/.exec(renderer)
const codeScale = /Math\.min\(1, options\.activeOpacity \* ([\d.]+)\)/.exec(renderer)
const controlsMatch = /const CONTROLS = '([^']+)'/.exec(component)
const BEHAVIOUR = {
  reducedMotionQuery: '(prefers-reduced-motion: reduce)',
  lineAdvanceRatio: 1.2, alphaJitter: [0.65, 0.35], spacingRatio: [0.35, 0.65],
  seed: seedMatch === null ? '' : seedMatch[1],
  lcgMultiplier: lcgMatch === null ? '' : lcgMatch[1],
  lcgIncrement: lcgMatch === null ? '' : lcgMatch[2],
  dotAlphaCutoff: radiusCut === null ? NaN : Number(radiusCut[1]),
  dprCap: dprCap === null ? NaN : Number(dprCap[1]),
  fadeEase: fadeMatch === null ? [] : [Number(fadeMatch[1]), Number(fadeMatch[2])],
  dotOpacityScale: dotScale === null ? NaN : Number(dotScale[1]),
  codeOpacityScale: codeScale === null ? NaN : Number(codeScale[1]),
  controlsSelector: controlsMatch === null ? '' : controlsMatch[1],
}
for (const [name, value] of Object.entries(BEHAVIOUR)) {
  if (value === '' || value === undefined) throw new Error(`行为参数解析失败：${name}`)
}

const atlasBytes = readFileSync(SOURCES.atlas)
const atlasSha = createHash('sha256').update(atlasBytes).digest('hex')

/**
 * 登录页品牌行那只 mark：viewBox 与轮廓 path 逐字取自宿主 FishLogo.tsx。
 * 尺寸也沿用宿主自己的算法（高按 17.04:23.16 比例算），硬压成正方形会把鲸鱼拉变形。
 */
const brandViewBox = /FISH_LOGO_VIEWBOX\s*=\s*\{\s*width:\s*([\d.]+)\s*,\s*height:\s*([\d.]+)\s*\}/.exec(logo)
if (brandViewBox === null) throw new Error('找不到 FISH_LOGO_VIEWBOX')
const brandPath = /(?:export )?const FISH_LOGO_PATH\s*=\s*'([^']+)'/.exec(logo)
if (brandPath === null) throw new Error('找不到 FISH_LOGO_PATH')
const BRAND_MARK = {
  width: Number(brandViewBox[1]),
  height: Number(brandViewBox[2]),
  path: brandPath[1],
  pathSha256: createHash('sha256').update(brandPath[1]).digest('hex'),
}

const j = value => JSON.stringify(value)
const output = `/**
 * 宿主「新会话」背景鲸鱼（PixelWhale）的美术与行为快照 —— **由 \`node scripts/extract-whale.mjs\` 生成，请勿手改**。
 *
 * 来源（逐字读取，不是重写）：
 * · ${SOURCES.renderer.replaceAll('\\', '/')}
 *   → ATLAS 帧几何、场景定位公式、淡入淡出、点半径与不透明度、DPR 上限
 * · ${SOURCES.artwork.replaceAll('\\', '/')}
 *   → activeOpacity / fontSize / frameRate / rippleDurationMs 与 16 条短语
 * · ${SOURCES.codeFill.replaceAll('\\', '/')}
 *   → 文字排布的 LCG 种子与常数、行距与抖动比例
 * · ${SOURCES.component.replaceAll('\\', '/')}
 *   → 「点空白才播」的控件黑名单
 * · ${SOURCES.css.replaceAll('\\', '/')}
 *   → 画布外观：不透明度、灰度滤镜、墨色 token、等宽字体
 * · ${SOURCES.atlas.replaceAll('\\', '/')}（${String(atlasBytes.length)} 字节）
 *
 * 用途：\`tests/whale-artwork.test.mjs\` 用它核对「移植版有没有跟宿主漂」。
 * 登录页实际用的是 \`src/whale-browser.ts\`（同一批参数的移植），构建时 atlas 以 data URL 注入。
 *
 * atlas sha256：${atlasSha}
 */

/** sprite 帧几何：137 格、每格 192×108、每行 12 列（单张静态 webp，逐帧由 JS 切片）。 */
export const WHALE_ATLAS = ${j(atlasFields)} as const
export const WHALE_ATLAS_SHA256 = ${j(atlasSha)}
export const WHALE_ATLAS_BYTES = ${j(atlasBytes.length)}

/** 官方美术参数：这些值是设计的一部分，不是部署配置。 */
export const WHALE_ARTWORK = ${j(artNumbers)} as const
export const WHALE_PHRASES = [
${PHRASES.map(p => '  ' + j(p)).join(',\n')},
] as const

/** 场景几何：鲸鱼在画布里的尺寸与落点公式里的常数。 */
export const WHALE_GEOMETRY = ${j(GEOMETRY)} as const

/** 画布外观：宿主 CSS 里的不透明度、灰度与墨色来源。 */
export const WHALE_LOOK = ${j(LOOK)} as const

/** 播放行为：帧率、点半径下限、淡入淡出曲线、随机种子与「空白」判定。 */
export const WHALE_BEHAVIOUR = ${j(BEHAVIOUR)} as const

/**
 * 宿主画布的两支墨色（alias 解析成实际 rgb）：点阵走 label-secondary，代码文字走 label-primary。
 * 登录页在宿主 shell 之外用不了 var()，只能照抄这份解析结果，所以它属于美术而不是配色偏好。
 */
export const WHALE_THEME = ${j(THEME)} as const

/** 代码文字填充用的字体栈（按它量字宽，换栈排版就不是同一团字）。 */
export const WHALE_CODE_FONT_STACK = ${j(CODE_FONT_STACK)}

/**
 * 登录页**品牌行**那只 mark：宿主侧边栏「deepSeek Harness」文字左边的官方鲸鱼，
 * 逐字取自 ui-primitives/src/client/FishLogo.tsx（viewBox 与轮廓 path）。
 * 与背景动画是两码事：那是 137 帧画布图集，这是一条实心轮廓，宿主两者都用同一形状。
 * 用 currentColor 而非 favicon.svg 的写死黑色，深色主题下才不会看不见。
 */
export const BRAND_MARK_VIEWBOX = ${j({ width: BRAND_MARK.width, height: BRAND_MARK.height })} as const
export const BRAND_MARK_PATH = ${j(BRAND_MARK.path)}
export const BRAND_MARK_PATH_SHA256 = ${j(BRAND_MARK.pathSha256)}
`

writeFileSync(path.join(import.meta.dirname, '..', 'src', 'login-whale.ts'), output)
console.log('src/login-whale.ts regenerated from PixelWhale sources')
console.log(`  atlas ${String(atlasBytes.length)} bytes  ${atlasFields.frames} frames  ${String(atlasFields.width)}×${String(atlasFields.height)} ×${String(atlasFields.columns)} cols`)
console.log(`  artwork opacity=${String(artNumbers.activeOpacity)} fontSize=${String(artNumbers.fontSize)} fps=${String(artNumbers.frameRate)} ripple=${String(artNumbers.rippleDurationMs)}ms phrases=${String(PHRASES.length)}`)
console.log(`  look opacity=${String(LOOK.opacity)} filter=${LOOK.filter} color=${LOOK.color}`)
console.log(`  geometry ${JSON.stringify(GEOMETRY)}`)
