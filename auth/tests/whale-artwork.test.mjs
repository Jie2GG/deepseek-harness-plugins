// 登录页那只鲸鱼必须是宿主「新会话」背景的 PixelWhale，而不是形状相近的另一只。
// 三层对账：① 快照 ↔ 宿主源码逐字；② 我们的 bundle ↔ 快照；③ 登录页 HTML ↔ 宿主外观值。
// 图集（189KB sprite）按字节与 sha256 双重核对，因为"样子不像"多半是资源或帧几何错了。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import {
  WHALE_ATLAS, WHALE_ATLAS_SHA256, WHALE_ATLAS_BYTES, WHALE_ARTWORK, WHALE_PHRASES,
  WHALE_GEOMETRY, WHALE_LOOK, WHALE_BEHAVIOUR, WHALE_THEME, WHALE_CODE_FONT_STACK,
} from '../lib/login-whale.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (...parts) => readFileSync(path.join(root, ...parts), 'utf8')
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

test('图集字节与快照记录一致（vendor 里的 atlas 没被换掉或截断）', () => {
  const atlas = readFileSync(path.join(root, 'vendor', 'breach-atlas.webp'))
  assert.equal(atlas.length, WHALE_ATLAS_BYTES)
  assert.equal(sha256(atlas), WHALE_ATLAS_SHA256)
  // 单张静态 webp（VP8X/VP8L 容器），不是动图：帧是 JS 自己切片的，所以 ANIM 段不该存在
  assert.equal(atlas.slice(0, 4).toString('ascii'), 'RIFF')
  assert.equal(atlas.slice(8, 12).toString('ascii'), 'WEBP')
  assert.equal(atlas.includes(Buffer.from('ANIM')), false, 'atlas 不应是带 ANIM 段的动画 webp')
})

test('帧几何：137 格 192×108、每行 12 列（错一格就画成花屏）', () => {
  assert.deepEqual({ ...WHALE_ATLAS }, { width: 192, height: 108, columns: 12, frames: 137 })
  // 宿主在 image.onload 里按这个几何校验源图尺寸，登录页沿用同一条判据
  assert.equal(WHALE_ATLAS.width * WHALE_ATLAS.columns, 2304)
  assert.equal(WHALE_ATLAS.height * Math.ceil(WHALE_ATLAS.frames / WHALE_ATLAS.columns), 1296)
})

test('美术参数与 16 条短语是宿主那份，一条都不能增删改序', () => {
  assert.equal(WHALE_ARTWORK.activeOpacity, 0.65)
  assert.equal(WHALE_ARTWORK.fontSize, 7)
  assert.equal(WHALE_ARTWORK.frameRate, 24)
  assert.equal(WHALE_ARTWORK.rippleDurationMs, 5700)
  assert.equal(WHALE_PHRASES.length, 16)
  assert.equal(WHALE_PHRASES[0], '// Everything is a plugin')
  assert.equal(WHALE_PHRASES[15], '// Creator Mode')
  assert.equal(new Set(WHALE_PHRASES).size, WHALE_PHRASES.length, '短语表有重复项')
})

test('场景几何与外观用的是宿主画布的那套值', () => {
  assert.deepEqual({ ...WHALE_GEOMETRY }, {
    widthRatio: 0.94, minWidth: 720, heightRatio: 1.6, maxHeight: 1120, scale: 1.12, anchorY: 0.43,
  })
  // 宿主的画布观感三件套：淡到 .18、整幅灰度、点阵走次级文字色 —— 少一条就不像
  assert.equal(WHALE_LOOK.opacity, 0.18)
  assert.equal(WHALE_LOOK.filter, 'grayscale(1)')
  assert.ok(WHALE_LOOK.color.includes('--dsw-alias-label-secondary'), `点阵墨色应来自 label-secondary：${WHALE_LOOK.color}`)
  assert.ok(WHALE_LOOK.codeInk.includes('--dsw-alias-label-primary'), `文字墨应来自 label-primary：${WHALE_LOOK.codeInk}`)
  assert.ok(WHALE_LOOK.fontFamily.includes('--ds-font-family-code'), `文字填充必须是等宽字体：${WHALE_LOOK.fontFamily}`)
})

test('播放行为：帧率上限、点半径下限、淡入淡出与随机种子都按宿主', () => {
  assert.equal(WHALE_BEHAVIOUR.reducedMotionQuery, '(prefers-reduced-motion: reduce)')
  assert.equal(WHALE_BEHAVIOUR.dprCap, 2)
  assert.equal(WHALE_BEHAVIOUR.dotAlphaCutoff, 0.015)
  assert.deepEqual([...WHALE_BEHAVIOUR.fadeEase], [15, 10])
  assert.equal(WHALE_BEHAVIOUR.dotOpacityScale, 0.8)
  assert.equal(WHALE_BEHAVIOUR.codeOpacityScale, 1.5)
  assert.equal(WHALE_BEHAVIOUR.seed, '0x9e3779b9')
  assert.equal(WHALE_BEHAVIOUR.lcgMultiplier, '1664525')
  assert.equal(WHALE_BEHAVIOUR.lcgIncrement, '1013904223')
  assert.equal(WHALE_BEHAVIOUR.lineAdvanceRatio, 1.2)
  // 「点空白才播」的控件黑名单必须来自宿主 PixelWhale.tsx，否则点输入框也会触发跳水
  assert.ok(WHALE_BEHAVIOUR.controlsSelector.includes('button'))
  assert.ok(WHALE_BEHAVIOUR.controlsSelector.includes('[role="dialog"]'))
  assert.ok(WHALE_BEHAVIOUR.controlsSelector.includes('[data-composer-card]'))
})

  const squeeze = value => String(value).replace(/\s+/g, '')
test('登录页画布外观与宿主实测值逐字段相等（z-index、两支墨色、等宽字体栈）', () => {
  const page = read('lib', 'index.js')
  // ① 层叠：宿主画布实测 z-index:-1（它靠 Conversation 根隔离层叠，我们靠 .whale-layer 自成层叠上下文，
  //    所以 -1 只会落在承载层内部 —— 仍在页面底色之上、卡片之下，观感与宿主对齐）
  assert.ok(page.includes('z-index:-1'), '画布 z-index 与宿主不一致')
  // ② 两支墨色必须取宿主 alias 解析出的同一组 rgb，而不是我凭印象调出来的近似灰
  assert.ok(page.includes('--whale:' + squeeze(WHALE_THEME.light.labelSecondary)),
    '浅色点阵墨应与宿主的 label-secondary 相同：' + WHALE_THEME.light.labelSecondary)
  assert.ok(page.includes('--whale:' + squeeze(WHALE_THEME.dark.labelSecondary)),
    '深色点阵墨应与宿主的 label-secondary 相同：' + WHALE_THEME.dark.labelSecondary)
  assert.ok(page.includes('--whale-code-ink:' + squeeze(WHALE_THEME.light.labelPrimary)),
    '浅色代码文字墨应与宿主的 label-primary 相同')
  assert.ok(page.includes('--whale-code-ink:' + squeeze(WHALE_THEME.dark.labelPrimary)),
    '深色代码文字墨应与宿主的 label-primary 相同')
  assert.ok(page.includes('--home-whale-code-ink:var(--whale-code-ink)'),
    '文字填充读的变量没接到宿主那条')
  // ③ 字体栈由宿主那条逐项换算（单引号→双引号，只有含空格的名字才带引号）；
  //    登录页在尾部多补一个 generic monospace 兜底，任一具名字体命中都不影响度量
  const expected = WHALE_CODE_FONT_STACK.split(',').map(function (part) {
    const name = part.trim().replace(/^'|'$/g, '')
    return name.includes(' ') ? JSON.stringify(name) : name
  }).join(',')
  assert.ok(page.includes('font-family:' + squeeze(expected) + ',monospace}') || page.includes('font-family:' + expected + ',monospace}'),
    '等宽字体栈与宿主不同，期望片段：font-family:' + expected)
})
test('登录页 HTML 挂的是画布 + 匿名脚本，并带上宿主那三条外观值', () => {
  const page = read('lib', 'index.js')
  assert.ok(page.includes('canvas class="whale"'), '登录页缺少背景画布')
  assert.ok(page.includes('/auth/whale.js'), '登录页没有引入鲸鱼脚本')
  assert.ok(page.includes('whale-layer'), '画布缺少承载层（决定 z 序与不接管鼠标）')
  assert.ok(page.includes('opacity:.18'), '登录页画布不透明度与宿主不一致')
  assert.ok(page.includes('filter:grayscale(1)'), '登录页画布缺少宿主的灰度滤镜')
  assert.ok(page.includes('--home-whale-code-ink'), '文字填充的墨色变量没提供（宿主脚本会读到空串）')
  // 上一版误移植的标题旁小鲸鱼（HeroFish）不该再留任何痕迹
  for (const ghost of ['hero-fish-swim', 'whale-wrap', 'WHALE_PATH_REST']) {
    assert.equal(page.includes(ghost), false, `登录页仍残留 HeroFish 的痕迹：${ghost}`)
  }
})

test('移植 bundle 与快照逐字一致（短语、几何、时长都按宿主）', () => {
  const bundle = read('lib', 'whale-browser.js')
  assert.ok(bundle.includes('var DshWhale'), 'IIFE 全局名不对')
  assert.ok(bundle.includes('data:image/webp;base64,'), 'atlas 没有随脚本下发')
  for (const phrase of WHALE_PHRASES) assert.ok(bundle.includes(phrase), `bundle 缺短语：${phrase}`)
  for (const marker of ['columns: 12', 'frames: 137', 'activeOpacity: 0.65', 'fontSize: 7',
    'frameRate: 24', 'rippleDurationMs: 5700', 'height * 0.43', '* 1.12', 'alpha < 0.015',
    'devicePixelRatio, 2', '1664525', '1013904223']) {
    assert.ok(bundle.includes(marker), `bundle 缺宿主参数：${marker}`)
  }
  // esbuild 会把十六进制写成十进制，两种形式都算原值
  assert.ok(/0x9e3779b9|2654435769/.test(bundle), 'bundle 缺少文字排布的 LCG 种子')
})

// 能读到宿主 checkout 时（开发机），直接跟源头比：这才是"原样移植"的硬证据
const HOST = process.env.DSH_CHECKOUT ?? 'D:\\deepseek-harness'
const hostArtwork = path.join(HOST, 'packages/client/ui-brand-official/src/client/home-whale/artwork.ts')
if (existsSync(hostArtwork)) {
  const host = dir => readFileSync(path.join(HOST, 'packages/client/ui-brand-official/src/client', dir), 'utf8')
  test('与宿主源码逐字一致：美术、几何、外观、行为（开发机核对）', () => {
    const artwork = host('home-whale/artwork.ts')
    const renderer = host('home-whale/renderer.ts')
    const css = host('home-whale/PixelWhale.module.css')
    const component = host('home-whale/PixelWhale.tsx')
    const codeFill = host('home-whale/code-fill.ts')

    for (const field of ['activeOpacity', 'fontSize', 'frameRate', 'rippleDurationMs']) {
      const match = new RegExp(`${field}:\\s*([\\d.]+)`).exec(artwork)
      assert.equal(Number(match[1]), WHALE_ARTWORK[field], `${field} 与宿主不同`)
    }
    // 短语：逐条、按序，且在宿主源码里就是这一段
    const hostPhrases = [...(/phrases:\s*\[([\s\S]*?)\]/.exec(artwork)[1]).matchAll(/'([^']*)'/g)].map(m => m[1])
    assert.deepEqual([...WHALE_PHRASES], hostPhrases)

    for (const field of ['width', 'height', 'columns', 'frames']) {
      const match = new RegExp(`${field}:\\s*(\\d+)`).exec(/const ATLAS\s*=\s*(\{[^}]*\})/.exec(renderer)[1])
      assert.equal(Number(match[1]), WHALE_ATLAS[field], `ATLAS.${field} 与宿主不同`)
    }
    assert.ok(renderer.includes(`Math.max(width * ${WHALE_GEOMETRY.widthRatio}, ${WHALE_GEOMETRY.minWidth})`), '场景宽度公式漂了')
    assert.ok(renderer.includes(`height * ${WHALE_GEOMETRY.heightRatio}, ${WHALE_GEOMETRY.maxHeight}) * ${WHALE_GEOMETRY.scale}`), '场景尺寸上限漂了')
    assert.ok(renderer.includes(`top = height * ${WHALE_GEOMETRY.anchorY} - sceneHeight / 2`), '落点公式漂了')
    assert.ok(renderer.includes(`if (alpha < ${WHALE_BEHAVIOUR.dotAlphaCutoff}) continue`), '点半径下限漂了')
    assert.ok(renderer.includes(`Math.min(1, progress * ${WHALE_BEHAVIOUR.fadeEase[0]}, (1 - progress) * ${WHALE_BEHAVIOUR.fadeEase[1]})`), '淡入淡出曲线漂了')
    assert.ok(renderer.includes(WHALE_BEHAVIOUR.reducedMotionQuery), 'reduced-motion 判据漂了')
    assert.ok(codeFill.includes(`let seed = ${WHALE_BEHAVIOUR.seed}`), 'LCG 种子漂了')
    assert.ok(codeFill.includes(`Math.imul(seed, ${WHALE_BEHAVIOUR.lcgMultiplier}) + ${WHALE_BEHAVIOUR.lcgIncrement}`), 'LCG 常数漂了')
    assert.ok(css.includes(`opacity: ${WHALE_LOOK.opacity}`), '画布不透明度漂了')
    assert.ok(css.includes(`filter: ${WHALE_LOOK.filter}`), '灰度滤镜漂了')
    assert.ok(css.includes(`color: ${WHALE_LOOK.color}`), '点阵墨色漂了')
    assert.ok(component.includes(`'${WHALE_BEHAVIOUR.controlsSelector}'`), '空白点击判定漂了')

    const atlas = readFileSync(path.join(HOST, 'packages/client/ui-brand-official/src/client/assets/breach-atlas.webp'))
    assert.equal(sha256(atlas), WHALE_ATLAS_SHA256, '图集与宿主不是同一张图')
  })
}
