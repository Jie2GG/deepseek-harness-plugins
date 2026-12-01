// 鲸鱼的美术与动画节奏必须与宿主「新会话」一字不差：这个测试钉的是移植那一刻的快照。
// 三条防线：① 生成文件里的哈希与内容自洽；② SMIL / keyframes 的关键数值逐字核对；
// ③ 开发机上能读到宿主源码时，直接和源头逐字比。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import {
  WHALE_VIEWBOX, WHALE_PATH_REST, WHALE_PATH_UP, WHALE_PATH_DOWN, WHALE_SMIL,
  WHALE_KEYFRAMES_CSS, WHALE_KEYFRAMES_NAME, WHALE_TRANSFORM_ORIGIN, WHALE_SWIM_DURATION, WHALE_HASHES,
} from '../lib/login-whale.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sha256 = value => 'sha256:' + createHash('sha256').update(value).digest('hex')

test('哈希与内容自洽（改了 path 就得同步改哈希，否则当场失败）', () => {
  assert.equal(WHALE_HASHES.rest, sha256(WHALE_PATH_REST))
  assert.equal(WHALE_HASHES.up, sha256(WHALE_PATH_UP))
  assert.equal(WHALE_HASHES.down, sha256(WHALE_PATH_DOWN))
  assert.equal(WHALE_HASHES.keyframes, sha256(WHALE_KEYFRAMES_CSS))
})

test('viewBox 与静止轮廓来自宿主 FishLogo', () => {
  assert.deepEqual({ ...WHALE_VIEWBOX }, { width: 23.16, height: 17.04 })
  assert.ok(WHALE_PATH_REST.startsWith('M22.9168 1.43018C'), `静止轮廓起点不对：${WHALE_PATH_REST.slice(0, 24)}`)
  assert.ok(WHALE_PATH_REST.includes('ZM11.1749 14.4736'), '眼睛/鱼鳍子路径应当还在（那是同一 path 的第二段）')
})

test('SMIL 六个属性与宿主 <animate> 逐字一致', () => {
  assert.equal(WHALE_SMIL.attributeName, 'd')
  assert.equal(WHALE_SMIL.keyTimes, '0;0.35;0.55;0.75;1')
  assert.equal(WHALE_SMIL.calcMode, 'spline')
  assert.equal(WHALE_SMIL.keySplines, '0.45 0 0.55 1;0.45 0 0.55 1;0.45 0 0.55 1;0.45 0 0.55 1')
  assert.equal(WHALE_SMIL.dur, '1.6s')
  assert.equal(WHALE_SMIL.repeatCount, 'indefinite')
  // values 必须是「静止;上扬;静止;下压;静止」，顺序错了尾巴就不甩
  assert.equal(WHALE_SMIL.values, [WHALE_PATH_REST, WHALE_PATH_UP, WHALE_PATH_REST, WHALE_PATH_DOWN, WHALE_PATH_REST].join(';'))
  assert.equal(WHALE_SMIL.values.split(';').length, 5)
})

test('三条 path 的命令结构完全相同（SMIL 能插值 d 的前提）', () => {
  // 宿主注释解释了关键帧是「程序化加权形变 + 保持同一命令结构」生成的；结构一变插值就退化成跳变
  const signature = value => (value.match(/[A-Za-z]/g) ?? []).join('')
  const rest = signature(WHALE_PATH_REST)
  // 一条 path 里命令字母本来就只占少数（每个 C 吃 6 个数字），阈值只用来防"抽取时被截断"
  assert.ok(rest.length >= 30, `path 命令序列太少（${String(rest.length)} 个字母，可能抽取时被截断）`)
  assert.equal(signature(WHALE_PATH_UP), rest, '上扬形变与静止轮廓的命令结构不同')
  assert.equal(signature(WHALE_PATH_DOWN), rest, '下压形变与静止轮廓的命令结构不同')
})

test('摆动 keyframes 与时长保持宿主原值，且与 SMIL 周期一致', () => {
  assert.equal(WHALE_KEYFRAMES_NAME, 'hero-fish-swim')
  assert.ok(WHALE_KEYFRAMES_CSS.startsWith('@keyframes hero-fish-swim {'), 'keyframes 命名或结构漂了')
  for (const declaration of [
    'transform: none;',
    'transform: rotate(-4deg) translate(-0.4px, -0.9px);',
    'transform: rotate(1.6deg) translate(0.3px, 0.2px);',
    '0%, 100%', '35%', '70%',
  ]) {
    assert.ok(WHALE_KEYFRAMES_CSS.includes(declaration), `keyframes 缺少 ${declaration}`)
  }
  assert.equal(WHALE_TRANSFORM_ORIGIN, '50% 60%')
  // 两处 1.6s 必须同步：宿主就是同步的，只有一个数改了就会身尾脱节
  assert.equal(WHALE_SWIM_DURATION, WHALE_SMIL.dur)
})

test('登录页编译产物里鲸鱼的美术、动画与降级都在', () => {
  const bundle = readFileSync(path.join(root, 'lib', 'index.js'), 'utf8')
  // 编译器会把源码里的 `\"` 规范化成普通双引号，所以探针按产物里的真实字节写（实测确认过）
  for (const probe of ['whale-wrap', 'svg class="whale"', '<animate attributeName=', 'prefers-reduced-motion: reduce']) {
    assert.ok(bundle.includes(probe), `登录页缺少 ${probe}`)
  }
  const whale = readFileSync(path.join(root, 'lib', 'login-whale.js'), 'utf8')
  assert.ok(whale.includes('hero-fish-swim') && whale.includes('M22.9168'), '鲸鱼常量模块内容异常')
})

// 开发机上如果能看到宿主 checkout，就跟源头逐字比一次（CI / 别人机器上跳过，插件独立构建不依赖宿主源码）
const HOST = process.env.DSH_CHECKOUT ?? 'D:\\deepseek-harness'
const hostHero = path.join(HOST, 'packages/client/ui-conversation/src/client/skeleton/EmptyHero.tsx')
if (existsSync(hostHero)) {
  test('与宿主源码逐字一致（开发机核对）', () => {
    const hero = readFileSync(hostHero, 'utf8')
    const logo = readFileSync(path.join(HOST, 'packages/client/ui-primitives/src/client/FishLogo.tsx'), 'utf8')
    const css = readFileSync(path.join(HOST, 'packages/client/ui-conversation/src/client/skeleton/HeroShell.module.css'), 'utf8')
    assert.ok(logo.includes(`'${WHALE_PATH_REST}'`), '静止轮廓与宿主 FishLogo.tsx 不一致')
    assert.ok(hero.includes(`'${WHALE_PATH_UP}'`), '上扬形变与宿主 EmptyHero.tsx 不一致')
    assert.ok(hero.includes(`'${WHALE_PATH_DOWN}'`), '下压形变与宿主 EmptyHero.tsx 不一致')
    for (const fragment of ['0.45 0 0.55 1;0.45 0 0.55 1', '0;0.35;0.55;0.75;1', 'dur="1.6s"']) {
      assert.ok(hero.includes(fragment), `SMIL 属性与宿主不一致：${fragment}`)
    }
    for (const declaration of ['rotate(-4deg) translate(-0.4px, -0.9px)', 'rotate(1.6deg) translate(0.3px, 0.2px)']) {
      assert.ok(css.includes(declaration), `keyframes 与宿主 CSS 不一致：${declaration}`)
    }
  })
}
