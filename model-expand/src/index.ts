/**
 * model-expand（模型增强）— 宿主半区。
 *
 * 第一项功能：**抬高整个 dsh 进程里 fetch 的两个 HTTP 计时器**，让"模型还在想"不被五分钟的
 * 默认墙砍掉。要解决的毛病（上游仓库的 README 也写着同一条）：Node 内置 `fetch`（DSH 的模型
 * 适配器走的就是它）默认给「响应头不到」和「响应体两个分块之间静默」各兜 300 秒；Ollama、
 * LM Studio 这类服务器在模型思考或生成一大段工具调用参数（例如 `write` 一整份文件内容）期间
 * 是真的会静默那么久，于是请求当场断成 `UND_ERR_HEADERS_TIMEOUT` / `UND_ERR_BODY_TIMEOUT`。
 * DSH 自己那两个旋钮是另一层的东西：`streamIdleTimeoutMs` 是 DSH 的看门狗、`timeoutMs` 是 SDK
 * 的请求计时器，抬它们只把报错从 `pi-ai stream idle timeout` 换成 `Failure reason: terminated`，
 * 五分钟内照样断。默认值 30 分钟，可以按项调大或写 `0` 关掉。
 *
 * 配置从哪儿改：**设置 → 模型 页列表上方那一行**（浏览器半区 `src/client.ts`）。它写的就是这一行
 * 插件自己的 config（宿主的 `settings` 门面 → profile patch），所以：
 * - 装载时用装配解析出来的 `config`（bundle 默认 30 分钟，可被 profile 的 `config:` 覆盖）；
 * - 存盘之后当场收 `settings/document-updated(本行 id)`，再读一次有效值**就地重装**，不要求重启
 *   （DSH 自己那些 `applies: 'live'` 的插件用的就是这一式；上游那份移植件"改完要重启 dsh"的旧口径
 *   因此作废）；
 * - 按 DSH 惯例把这一行自己的自动配置页关掉（`settings.configure({ auto: false })`），
 *   免得同一份配置在插件页出现第二个编辑入口。
 *
 * 代价要说清（这是**进程级**的覆盖，不是这条会话的）：
 * - 凡是走 Node 全局 dispatcher 的 fetch 都跟着变宽松：模型调用、网页搜索、HTTP 的 MCP 服务器、
 *   云服务都在内。`web_fetch` 不受影响（它自己按请求建 agent）。
 * - 于是真死了的连接也要等够配置里的时间才被发现；两个人都在用的共享机器上要想清楚再抬。
 * - 这是一块补丁，不是终局：等 DSH 自己把这两个超时开放出来（它的 pi-ai 依赖已经能吃自定义
 *   `fetch`），这一层就该撤掉。
 *
 * 移植说明：机制与判据来自上游 [`dsh-fetch-timeouts`](https://github.com/d3vmeh/dsh-fetch-timeouts)
 * （MIT，v0.1.1，单文件 `src/index.js`），改动是这几件：按本仓库规范拆成 TypeScript
 * （纯逻辑在 `src/dispatcher.ts`）、行 id 与日志前缀改成 `model-expand`、设置项走宿主提供的
 * `@deepseek-ai/schemastery` 而不是自带、界面那一行与就地生效是本仓库自己加的（上游只有宿主半区）。
 * 逐条来源与许可写在本插件 README 的「许可证与致谢」。
 *
 * 机制细节与「包一层不换掉宿主代理」这条口径写在 `src/dispatcher.ts` 头注。
 *
 * @module @jie2gg/dsh-plugin-model-expand
 */

import type { Context } from '@deepseek-ai/cordis'
// 只要类型：把 `ctx.settings` 与 `settings/document-updated` 两条声明带进本文件
// （上游 packages/settings/settings/src/index.ts:38-41 与 src/types.ts:66-76 就是这个 augmentation）。
// 运行期不 import 它，那份服务由宿主提供。
import type {} from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'
import { getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from 'undici'
import { DEFAULT_MS, envProxyAgent, withTimeouts } from './dispatcher.ts'

/** 插件行 id；必须与 `cordis.patch.yml` 里那一行的 `id` 逐字一致。 */
export const name = 'model-expand'

/** 被编辑的两个配置字段名（浏览器半区里有同样两个字面，两边一起改才对得上）。 */
export const HEADERS_FIELD = 'headersTimeoutMs'
export const BODY_FIELD = 'bodyTimeoutMs'

/**
 * 这一行插件的设置项：两个计时器各一个毫秒数，`0` 表示关掉那一个（负数与带小数不收）。
 * 宿主用它在装配时校验并补默认值，所以 `cordis.patch.yml` 里那句 `config: {}` 是合法的——
 * 两个默认值都由这里填；界面那一行改的也是这两项。
 *
 * **两个字段都必须标 `.volatile()`**：宿主的设置门面只把 volatile 字段算进可编辑的配置文档
 * （`packages/settings/settings/src/index.ts:308-309`：`volatileForm(schema)` 回 undefined 就把
 * 整行从 `describe()` 里剔掉；写非 volatile 路径还会抛 `Config field "…" is not volatile`，
 * 见同文件 `:386-416`）。不标就等于"只能在 patch 文件里改"，界面那一行会永远等不到
 * `configForms.whileServed` —— 本轮真机就是这么发现漏标的。DSH 自己每一项能在界面改的配置
 * 字段都带这个标记（`packages/shell/bash-local/src/index.ts:100-107`、
 * `packages/llm/llm-deepseek/src/config.ts:99-119`）。
 *
 * 标了 volatile 之后，解析出来的成员是宿主的 **volatile 读数柄**（`Volatile<number>`，
 * 要 `.get()` 才拿到当前毫秒数，用法见 bash-local 的 `this.config.timeoutMs.get()`，`:122-128`），
 * 不再是裸数字：所以类型直接从模式上取（`ReturnType<typeof Config>`），取值一律走下面的 `readMs`，
 * 读数柄与裸值两种形状都认（测试与手写 config 给的是裸值）。
 */
export const Config = z.object({
  headersTimeoutMs: z.number().step(1).min(0).default(DEFAULT_MS).volatile(),
  bodyTimeoutMs: z.number().step(1).min(0).default(DEFAULT_MS).volatile(),
})

/** 校验后的设置项形状（字段是 volatile 读数柄）。 */
export type Config = ReturnType<typeof Config>

/** 界面那一行与 `settings.describe()` 交回来的都是投过影的裸值，不是读数柄。 */
interface PlainConfig {
  headersTimeoutMs?: number
  bodyTimeoutMs?: number
}

/**
 * 取一个设置项的当前毫秒数：宿主的 volatile 读数柄（`.get()`）、装配里直接给的裸数字
 * （测试与手写 config 两种来路）都认；拿不到可用的数就退回兜底值。
 * 一律收成 `unknown` 再收窄，不往代码里放 `any`。
 */
const readMs = (value: unknown, fallback: number): number => {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : fallback
  if (value === null || value === undefined || typeof value !== 'object') return fallback
  const current: unknown = (value as { get?: () => unknown }).get?.()
  return typeof current === 'number' && Number.isFinite(current) && current >= 0 ? current : fallback
}

/** 一次装上去的包装层；重装前先照它把自己摘干净。 */
interface Installed {
  readonly agent: Dispatcher
  readonly previous: Dispatcher
  readonly own: ReturnType<typeof envProxyAgent>
  readonly headers: number
  readonly body: number
}

/**
 * 装载这一行插件：装一层全局 fetch dispatcher，把两个超时补到配置值；配置改动时就地重装。
 *
 * 顶层**不声明 `inject`**：装载本身只用 cordis 自带的 `ctx.logger` 与 `ctx.effect`，
 * 所以这份装配里缺了别的包也照样激活。宿主的 `settings` 只在里面那一层
 * `ctx.inject(['settings'], …)` 里要（DSH 自己那些插件用的就是这一式，例如
 * `packages/client/ui-chat/src/index.ts:44`）：那份服务缺席时，"关掉自动页"与"就地生效"
 * 两件一起退化成没有（改配置要重启才生效），装载本身不受影响。
 *
 * @param ctx - 宿主给插件的上下文。
 * @param config - 校验过的设置项。装配里由宿主给（缺省由 `Config` 的默认值补），
 *   但这里**容得下残缺、缺省与 `null`**：那两个计时器一律退回 `DEFAULT_MS`，
 *   免得一个空 config 把整个插件的激活判成失败（上游同一条口径，测试里也这么调）。
 */
export function apply(ctx: Context, config: Partial<Config> | null | undefined = {}): void {
  // 当前装上去的那一层。只有本闭包读写它，所以"重装先摘干净"是单点判据。
  let installed: Installed | undefined

  /** 把自己那层摘下来：只在"当前全局还是我们这份"时归还，别替后面装的顶掉它的配置。 */
  const uninstall = (): void => {
    const current = installed
    if (current === undefined) return
    installed = undefined
    if (getGlobalDispatcher() === current.agent) setGlobalDispatcher(current.previous)
    void current.own?.close().catch(() => {})
  }

  /**
   * 装一层到指定数值。同一份数值已经在位就**什么都不做**（不叠第二层、不多打一行日志）：
   * 存盘之后宿主可能既发事件又重跑一次 apply，两条路都汇到这里，幂等是这里唯一的防重手段。
   * @returns 真的换了那一层时为 true。
   */
  const install = (headers: number, body: number): boolean => {
    const current = installed
    if (current !== undefined && current.headers === headers && current.body === body) return false
    uninstall()
    // Node 内置 fetch 与 npm undici 共用同一个全局 dispatcher；走 setGlobalDispatcher
    // （而不是去摸那个全局 symbol）才让内置 fetch 也跟着变。DSH 0.2 在插件装载之前就已经
    // 在这儿装了它自己的代理路由，所以**包一层**而不是换掉它。
    const previous = getGlobalDispatcher()
    const own = envProxyAgent(process.env, { headersTimeout: headers, bodyTimeout: body })
    const agent = withTimeouts(own ?? previous, headers, body)
    setGlobalDispatcher(agent)
    installed = { agent, previous, own, headers, body }
    const proxyNote = own === undefined ? '' : ', env proxy'
    ctx.logger.info(`${name}: headers ${String(headers)} ms, body ${String(body)} ms (process-wide${proxyNote})`)
    return true
  }

  // 宿主没给插件日志装一个会往控制台写的 exporter——cordis 的 LoggerService 只把消息留在内存里
  // （DSH 自己装的那一位只收 warn/error 做启动诊断），所以插件写 info 默认为**看不见**。
  // 这一层只把自己那几行原样转出去，让用户能在启动输出里核对抬到了多少；别人的日志一行都不加。
  // 卸载或热更新时 cordis 随 fiber 收回这条登记，不会留下会复活的监听。
  ctx.logger.exporter({
    export: (message) => {
      const first: unknown = message.args[0]
      if (typeof first === 'string' && first.startsWith(`${name}:`)) console.log(first)
    },
  })

  install(
    readMs(config?.headersTimeoutMs, DEFAULT_MS),
    readMs(config?.bodyTimeoutMs, DEFAULT_MS),
  )

  // 退场路径挂在这里（不是挂在 inject 那一层里）：settings 缺席时也必须归还得掉。
  ctx.effect(() => uninstall, `${name}: 全局 fetch 超时`)

  ctx.inject(['settings'], (scope) => {
    // 这一行有界面自己那一份表单，就别再自动画一份（DSH 同类插件全是这一式）。
    // 同一行只能调一次，重复调会抛 `already configured`，所以只在这里调一次、随 fiber 收回。
    scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber))

    // 把同一个数扇出到每个自定义提供商**不在这一层做**，归浏览器半区（`src/client.ts`）。
    // 试过在宿主这边写：配置变更事件是在宿主的 HMR 事务里同步发出的，而写别人的配置要再开一次
    // 事务，`packages/boot/hmr/src/index.ts:269` 直接拒 `HMR transactions cannot be nested`；
    // 那个闸是 AsyncLocalStorage 的（`executing.getStore()`），定时器也带得出上下文，挪一拍没用。
    // 页面那一次写是另起一发 remote 请求，本来就站在事务外面，正是用户说的"点保存"那一刻。

    // 界面里保存 → 宿主写 profile patch → 发这个事件（事件名与载荷来自上面的类型 import）。
    // 载荷第一位是本行的 id；别人家（包括提供商那一行）一律不动。
    scope.effect(() => scope.on('settings/document-updated', (ns) => {
      if (String(ns) !== name) return
      const row = scope.settings.describe().find((entry) => String(entry.ns) === name)
      if (row === undefined) {
        // 这一行已经不在装配里（例如 bundle 被取消选择）：不猜新值，也不重装、也不扇出。
        ctx.logger.info(`${name}: 设置文档里已经找不到这一行，这次改动不再套用`)
        return
      }
      // describe() 交回来的是投影后的裸值（不是读数柄），这里同样走 readMs 兜一层。
      const value = row.value as PlainConfig | null | undefined
      install(readMs(value?.headersTimeoutMs, DEFAULT_MS), readMs(value?.bodyTimeoutMs, DEFAULT_MS))
    }))
  })
}
