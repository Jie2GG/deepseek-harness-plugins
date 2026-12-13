/**
 * `src/dispatcher.ts` 的离线检查：纯函数，不起 DSH、不碰真的 `process.env`、不动全局 dispatcher。
 * 判据来自上游 `dsh-fetch-timeouts` 的同名测试，口径逐条对齐。
 *
 * @module tests/dispatcher
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EnvHttpProxyAgent } from 'undici'
import { DEFAULT_MS, envProxyAgent, withTimeouts } from '../lib/dispatcher.js'

test('默认值是各 30 分钟（300 秒那道墙太容易撞上）', () => {
  assert.equal(DEFAULT_MS, 1_800_000)
})

test('withTimeouts 只补请求自己没写的超时，写过的一个都不改', () => {
  const seen = []
  const inner = { dispatch: (options) => { seen.push(options); return true } }
  const outer = withTimeouts(inner, 1000, 2000)
  outer.dispatch({ path: '/' }, {})
  outer.dispatch({ path: '/', headersTimeout: 5, bodyTimeout: undefined }, {})
  assert.deepEqual(seen, [
    { path: '/', headersTimeout: 1000, bodyTimeout: 2000 },
    { path: '/', headersTimeout: 5, bodyTimeout: 2000 },
  ], '显式写过的 headersTimeout 必须原样留着；undefined 才算没写')
})

test('withTimeouts 除 dispatch 外全部转发，不吞被包那一位的成员', () => {
  const inner = { dispatch: () => true, marker: 'router' }
  const outer = withTimeouts(inner, 1, 2)
  assert.equal(outer.marker, 'router', '别的属性要透传（宿主的路由与内部状态都靠它们）')
  assert.equal(typeof outer.dispatch, 'function')
})

test('envProxyAgent 只在 NODE_USE_ENV_PROXY 被设起来时自建，跟 Node 自己的口径一致', async () => {
  assert.equal(envProxyAgent({}), undefined, '没设变量就不该自建（否则会顶掉宿主装好的路由）')
  assert.equal(envProxyAgent({ NODE_USE_ENV_PROXY: '' }), undefined, '设成空串按没设算')
  const agent = envProxyAgent({ NODE_USE_ENV_PROXY: '1' }, { headersTimeout: 10, bodyTimeout: 10 })
  assert.ok(agent instanceof EnvHttpProxyAgent)
  await agent.close()
})
