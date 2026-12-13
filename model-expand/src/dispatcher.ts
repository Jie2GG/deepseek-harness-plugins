/**
 * 进程级 fetch 超时的纯逻辑部分：不含 ctx、不含副作用登记，所以离线可测。
 *
 * 机制（移植自上游 `dsh-fetch-timeouts`，实现见该仓库 `src/index.js`）：Node 内置的 `fetch`
 * 在**没人主动设置**时给两个计时器兜底 300 秒——响应头 300 秒内不到、响应体两个分块之间静默
 * 300 秒，都会当场断（`UND_ERR_HEADERS_TIMEOUT` / `UND_ERR_BODY_TIMEOUT`）。模型服务器里
 * Ollama、LM Studio 这类在思考或生成一大段工具调用参数期间是真的会静默那么久，于是"慢模型"
 * 被五分钟的墙砍掉。DSH 自己那两个旋钮（`streamIdleTimeoutMs`、`timeoutMs`）是另一层的看门狗
 * 与请求计时器，抬高它们只会把报错从 `pi-ai stream idle timeout` 换成 `Failure reason: terminated`，
 * 五分钟的点还在。所以这里动的是**全局 dispatcher**：Node 内置 fetch 与 npm undici 共用同一个
 * 全局 dispatcher，包一层就能给"每个没自带超时的请求"补上我们的值。
 *
 * 两条要紧的口径：
 * - **包一层，不换掉**：DSH 0.2 会在插件装载之前先装上自己的代理路由（按 `HTTP_PROXY` /
 *   `HTTPS_PROXY` / `NO_PROXY` 逐请求选路）。所以 `withTimeouts` 只改写 `dispatch` 一个入口，
 *   其余成员与路由全交给被包的那一位；否则装了本插件就等于把宿主的代理规则改掉。
 * - **只有 `NODE_USE_ENV_PROXY` 被设起来才自建代理 agent**：那时改用 undici 的
 *   `EnvHttpProxyAgent`（与上游 0.1.0 一致）。DSH 0.2 不需要这个变量，设了反而会把宿主的
 *   路由换成 undici 自己的规则（两者在 127.0.0.1 之外的回环地址这类地方行为不同）。
 *
 * @module @jie2gg/dsh-plugin-model-expand/dispatcher
 */

import { EnvHttpProxyAgent, type Dispatcher } from 'undici'

/** 两个计时器的兜底值：各 30 分钟（与上游一致）。`0` 表示关掉那一个计时器。 */
export const DEFAULT_MS = 30 * 60 * 1000

/** 一份可传给 `EnvHttpProxyAgent` 的构造参数（从构造签名上取，不自己抄一遍）。 */
export type ProxyAgentOptions = NonNullable<ConstructorParameters<typeof EnvHttpProxyAgent>[0]>

/**
 * 按 Node 自己的口径决定要不要自建代理 agent：内置 fetch 只在 `NODE_USE_ENV_PROXY` 被设起来时
 * 才认环境变量代理，这里保持同一行为。
 * @param env - 进程环境（测试时传一份手写的，不去碰真的 `process.env`）。
 * @param options - 给代理 agent 的构造参数（超时那两项由调用方带上）。
 * @returns 需要自建时那份 agent，否则 `undefined`（表示沿用当前已装好的全局 dispatcher）。
 */
export function envProxyAgent(
  env: NodeJS.ProcessEnv,
  options: ProxyAgentOptions = {},
): EnvHttpProxyAgent | undefined {
  return env.NODE_USE_ENV_PROXY ? new EnvHttpProxyAgent(options) : undefined
}

/**
 * 把一份 dispatcher 包一层：只有 `dispatch` 被改写，给每个**自己没写**超时的请求补上这两个值；
 * 请求自己带了值就照它的（`?? ` 的次序就是这条口径的实现）。
 * @param dispatcher - 被包的那一位（宿主装好的路由，或上游那份 agent）。
 * @param headersTimeout - 响应头允许的等待毫秒数，`0` 关掉。
 * @param bodyTimeout - 响应体分块之间允许的静默毫秒数，`0` 关掉。
 * @returns 一份代理对象，除 `dispatch` 外全部转发给被包的那一位。
 */
export function withTimeouts(
  dispatcher: Dispatcher,
  headersTimeout: number,
  bodyTimeout: number,
): Dispatcher {
  const dispatch = (options: Dispatcher.DispatchOptions, handler: Dispatcher.DispatchHandler): boolean =>
    dispatcher.dispatch(
      {
        ...options,
        headersTimeout: options.headersTimeout ?? headersTimeout,
        bodyTimeout: options.bodyTimeout ?? bodyTimeout,
      },
      handler,
    )
  return new Proxy(dispatcher, {
    get: (target, key, receiver) => (key === 'dispatch' ? dispatch : Reflect.get(target, key, receiver)),
  })
}
