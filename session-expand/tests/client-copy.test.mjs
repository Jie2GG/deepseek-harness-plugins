/**
 * 浏览器半区的离线对账：文案键中英齐平、每个键都被用到、脚本形状符合宿主要求。
 * 跑法：`pnpm test`（先 build 再 node --test）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const source = await readFile(new URL('src/client.ts', root), 'utf8')
const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))

/** 组件里用到的文案键。 */
const used = new Set([...source.matchAll(/\bt\('([A-Za-z]\w*)'/gu)].map((match) => match[1] ?? ''))

const dictStart = source.indexOf('const DICT')
const dictEnd = source.indexOf('/** 插件自己的样式')
assert.ok(dictStart >= 0 && dictEnd > dictStart, '找不到文案字典')
const dict = source.slice(dictStart, dictEnd)
const zhStart = dict.indexOf('zh: {')
const enStart = dict.indexOf('en: {')
assert.ok(zhStart >= 0 && enStart > zhStart, '字典必须按 zh、en 两块排列')

const keysOf = (block) => new Set([...block.matchAll(/^\s{8}([A-Za-z]\w*):/gmu)].map((match) => match[1] ?? ''))
const zhKeys = keysOf(dict.slice(zhStart, enStart))
const enKeys = keysOf(dict.slice(enStart))

test('字典非空，中英两份的键完全一致', () => {
  assert.ok(zhKeys.size >= 10, `中文文案键过少：${String(zhKeys.size)}`)
  assert.deepEqual([...zhKeys].sort(), [...enKeys].sort())
})

test('组件用到的每个键都在两份字典里', () => {
  const missing = [...used].filter((key) => !zhKeys.has(key))
  assert.deepEqual(missing, [], `字典缺键：${missing.join(', ')}`)
})

test('字典里没有用不到的键（不留死文案）', () => {
  const dead = [...zhKeys].filter((key) => !used.has(key))
  assert.deepEqual(dead, [], `未使用的文案键：${dead.join(', ')}`)
})

test('浏览器半区按宿主的经典脚本形状写：一次模块注册、只 import 类型', () => {
  // 只看代码本体：说明文字里也会提到这个入口，不能算成第二处注册。
  const code = source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^[ \t]*\/\/.*$/gmu, '')
  assert.equal((code.match(/window\.__ModuleLoader__\.load\(/gu) ?? []).length, 1)
  assert.ok(
    code.includes(`id: '${pkg.name}'`) || code.includes(`id: "${pkg.name}"`),
    `注册 id 必须等于包名 ${pkg.name}`,
  )
  for (const line of source.split(/\r?\n/u)) {
    if (/^import\b/u.test(line)) assert.ok(/^import type\b/u.test(line), `运行期 import 会破坏经典脚本形状：${line}`)
  }
  assert.equal((source.match(/^export\b/gmu) ?? []).length, 0, '浏览器半区不留顶层 export')
})

test('样式只用宿主主题变量，不写死颜色', () => {
  const cssStart = source.indexOf('const CSS = `')
  const cssEnd = source.indexOf('`', cssStart + 'const CSS = `'.length)
  const css = source.slice(cssStart, cssEnd)
  assert.ok(css.includes('var(--dsw-alias-'), '样式应引用宿主主题变量')
  const literals = [...css.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\(/gu)]
  assert.deepEqual(literals.map((match) => match[0]), [], '插件样式里不写死颜色值')
  // 白名单：宿主公开的色板别名、圆角刻度与内容字号轴。官方行动条的尺寸就长在这几族变量上，
  // 所以插件既不能自造变量名，也不能把尺寸写成死数字。
  const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)/gu)].map((match) => match[1] ?? ''))
  assert.ok(used.size >= 6, `插件样式引用的宿主变量过少：${String(used.size)}`)
  const offList = [...used].filter((name) =>
    !name.startsWith('--dsw-alias-') && !name.startsWith('--dsw-radius-') && !name.startsWith('--dsh-content-font-'))
  assert.deepEqual(offList, [], `引用了宿主公开口径之外的 CSS 变量：${offList.join(', ')}`)
})
