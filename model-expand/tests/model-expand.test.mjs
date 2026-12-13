/**
 * 入口与产物形状的离线检查：跑在构建产物 `lib/` 上（`pnpm test` 会先 build）。
 * 不起 DSH、不开浏览器、不碰网络；行为判据在 `tests/apply.test.mjs` 与 `tests/dispatcher.test.mjs`。
 *
 * @module tests/model-expand
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import * as entry from '../lib/index.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const SHORT = 'model-expand'

test('入口形状：导出 name、Config 与 apply，且不声明 inject', () => {
  assert.equal(entry.name, SHORT, '导出的 name 必须就是插件行 id')
  assert.equal(typeof entry.apply, 'function')
  assert.equal(typeof entry.Config, 'function', 'Config 是可调用的 schemastery 模式（宿主按它校验并补默认值）')
  // 用到的只有 cordis 自带的 logger 与 effect：声明 inject 反而会把整装配绑到别的包上。
  assert.equal(entry.inject, undefined, '不依赖任何宿主服务就不该声明 inject')
})

test('产物只 import 登记过的依赖：undici 随包发布，schemastery 走宿主解析，cordis 只当类型', () => {
  const built = ['lib/index.js', 'lib/dispatcher.js']
    .map((file) => readFileSync(join(root, file), 'utf8'))
    // tsc 把源码头注原样留在产物里（那是给人看的说明，不是依赖），所以先去注释再判依赖。
    .map((text) => text.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '').trim())
    .join('\n')
  const bare = [...built.matchAll(/from\s+['"]([^'".][^'"]*)['"]/gu)].map((match) => match[1] ?? '')
  const allowed = new Set(['undici', '@deepseek-ai/schemastery'])
  for (const specifier of bare) {
    assert.ok(allowed.has(specifier), `产物里有未登记的运行期依赖：${specifier}`)
  }
  assert.ok(bare.includes('undici'), '包装全局 dispatcher 要用 undici，产物里必须看得见它')
  assert.ok(bare.includes('@deepseek-ai/schemastery'), '设置项模式来自宿主提供的 schemastery')
  assert.ok(!bare.includes('@deepseek-ai/cordis'), 'cordis 只该当类型用，出现在产物里就是没走 peer 分工')
})

test('cordis.patch.yml 那一行的 id 与产物导出的 name 对案', () => {
  const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
  assert.ok(
    patch.split(/\r?\n/u).some((line) => line.trim() === `- id: ${entry.name}`),
    '插件行 id 必须等于产物导出的 name',
  )
  assert.ok(patch.includes(`'@jie2gg/dsh-plugin-${SHORT}'`), '插件行 name 必须是本包名')
  assert.ok(patch.includes('config: {}'), 'bundle 层给空 config，默认值由 Config 模式补')
})
