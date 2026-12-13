# CODEMAP — model-expand（模型增强）

AI 专用代码地图；唯一读者是 agent。给人读的在 [README.md](README.md) 与 `docs/`。
三个源文件、两个半区、一条跨半区的配置通路，所以只留这一张图，不建 `docs/codemap/`。

## 入口

- 宿主半区：`src/index.ts` — `export const name` + `export const Config` + `export function apply(ctx, config)` [sync]
  ← cordis 插件行（`cordis.patch.yml`：`id: model-expand`、`name: '@jie2gg/dsh-plugin-model-expand'`、`config: {}`）
  - 行 id 不是 `model`，也不是上游的 `fetch-timeouts`：宿主已有 `agent-default-model`
    （`packages/bundle/base/cordis.patch.yml:90`）等四条模型相关行，`model-expand` 与之都不撞
    （alpha.3 与 alpha.4 两份检出都核过）。**上游那个 bundle 的行 id 是 `fetch-timeouts`**，
    两个都装是**叠两层**包装（各读各的配置文档），不是互相顶掉
  - `Config`：`z.number().step(1).min(0).default(DEFAULT_MS).volatile()` 两项。
    **`.volatile()` 不是可选的**——见下面「框架事实」第 4 条
  - `apply` 顶层**不声明 `inject`**：装载只用 cordis 自带的 `logger` / `effect`；
    宿主的 `settings` 走 `ctx.inject(['settings'], scope => …)` 那一层（DSH 自己同款式，
    如 `packages/client/ui-chat/src/index.ts:44`），那份服务缺席时"就地生效 + 关自动页"一起退化成没有，
    装载与退场不受影响
  - `apply` 容得下 `undefined` / `null` / 残缺 config：`readMs` 把 volatile 读数柄与裸值两种形状
    都收成数字，拿不到就退回 `DEFAULT_MS`（一个空 config 不该把整行插件的激活判成失败）
- 浏览器半区：`src/client.ts` — **一条** `window.__ModuleLoader__?.load({ id: PKG, factory })`，
  factory 返回 `{ inject: ['slots','locale','configForms'], apply(ctx) }`
  - 运行期只从工厂参数的 `require` 取两份：`react` 与 `@deepseek-ai/dsh-client-ui-primitives/client`
    （都在页面模块表基座里，**不 inline 第二份 React**）；其余宿主包一律只 `import type`
  - 单文件自包含：不写相对 import，所以 `tsc` 直接出一个可用的脚本，`scripts/finalize-client.mjs`
    只做核验 + 压一行产物说明（顶层不许残留 `import`/`export`；`export {};` 这种尾缀会被摘掉）
  - 登记路径：`ctx.locale.register(LOCALE_NS, {en, zh})` → `ctx.configForms.get('model-expand')` →
    `new SettingsFormModel(form, [settingsNumberField(两项)])` → `model.bind(projection)` 当状态源 →
    `ctx.configForms.whileServed([ENTRY_ID], () => ctx.slots.inject('settings.models.footer', () => ctx.slots.register({name,id:'model-expand.timeouts',order:10,locale,inject:face}, TimeoutsRow)))`
  - **一个框背后仍是两个配置字段**：只渲染**一个** `SettingsValueField`，它的 `onEdit` 对
    `headersTimeoutMs` 与 `bodyTimeoutMs` 各 `edit()` 一次、`onReset` 各 `resetField()` 一次，
    `save()` 由上游把两条 op 合成**同一道 revision 护栏的一次 `mutate`**（不会只改一半）。
    框里的 `text` 取响应头那一路，`overridden` / `invalid` 取两路的**并集**；投影里额外带
    `storedHeaders` / `storedBody`（来自 `form.getSnapshot().value`），两个已存值不一致时
    hint 会把两者都念出来。暂存表里两个字段都在——**合并的是控件，不是砍字段**。
  - `model.dispose()` 挂在 `ctx.effect` 的退场上；座位与样式随登记收回

## 运行边界

- 产物三个文件：`lib/index.js`、`lib/dispatcher.js`（宿主半区）、`lib/client.js`（浏览器半区，
  由 `dsh.client` 挂到宿主那一行上）。`src/` 不随包发布。
- 宿主半区运行期 import：`undici`（随包发布）、`@deepseek-ai/schemastery`（从 dsh 安装解析）；
  `@deepseek-ai/cordis` **只当类型**。两处卡：`scripts/check-manifest.mjs` 看源码、
  `tests/model-expand.test.mjs` 在**产物**上再核一遍。
- 副作用面：**进程级**的全局 fetch dispatcher（`getGlobalDispatcher` → `withTimeouts` 包一层 →
  `setGlobalDispatcher`）。不受影响的只有 `web_fetch`（自己按请求建 agent）；跟着变宽松的有
  模型调用、网页搜索、HTTP 的 MCP、云服务。加载 `undici` 这个动作本身就会在"还没有全局 dispatcher"时
  换成 undici 的默认那份（同样 300 秒），之后本插件再包一层。
- 配置文档这一路：界面写 → `remote.settings` → profile patch → 宿主 `settings/document-updated(ns)` →
  本插件重装那一层。**没有定时器、不写自己的盘、不存凭据**；退场归还 dispatcher 并 `close()` 自建代理 agent。

## 模块索引

| 文件 | 符号 | 职责 |
| --- | --- | --- |
| `src/dispatcher.ts` | `DEFAULT_MS` 30 分钟 | 两个计时器的兜底值；`Config` 默认值与 `apply` 的兜底都从这里取，单点定义 |
| `src/dispatcher.ts` | `envProxyAgent(env, options)` | 照 Node 口径只在 `NODE_USE_ENV_PROXY` 时自建 `EnvHttpProxyAgent`（空串算没设） |
| `src/dispatcher.ts` | `withTimeouts(dispatcher, headers, body)` | `Proxy` 只改写 `dispatch`：`options.headersTimeout ?? headersTimeout`（**请求写过的不改**），其余成员 `Reflect.get` 透传，宿主路由继续选路 |
| `src/index.ts` | `name` `'model-expand'` | 插件行 id + 日志前缀，两处共用；必须与 `cordis.patch.yml` 逐字一致 |
| `src/index.ts` | `Config`（schema + `export type Config = ReturnType<typeof Config>`） | 两项 volatile 设置；类型从模式上取（volatile 之后成员是读数柄，不是裸数字） |
| `src/index.ts` | `readMs(value, fallback)` | 读数柄 `.get()` 与裸数字两种形状都认，收 `unknown` 再收窄（不放 `any`） |
| `src/index.ts` | `install(h,b)` / `uninstall()` / `installed` | 唯一的包装层账本：同值不重装；退场只在"当前全局仍是自己那份"时归还；自建代理收尾 close |
| `src/index.ts` | `apply(ctx, config)` | ①登记 logger exporter（只转 `model-expand:` 开头的行）②按 config 装一层 ③`ctx.effect` 挂退场 ④`ctx.inject(['settings'])` 里 `configure({auto:false})` + 监听 `settings/document-updated` 就地重装 |
| `src/client.ts` | `DICT`（en/zh） | 界面话术；两份键必须成对（`tests/client.test.mjs` 会红） |
| `src/client.ts` | `STYLE` + `ROOT_ATTR` | 只管自己块内的排版与分隔线（`margin-top` + `border-top` + 宿主 token）；**不再有任何 `order:` / `:has()`**——落点交给座位的自然位置，离线测试会盯这一点 |
| `src/client.ts` | `HEADERS_FIELD` / `BODY_FIELD` | 两个配置字段名单点定义：框是一个，字段是两个，`edit` / `resetField` 都各调一次 |
| `src/client.ts` | `TimeoutsRow` / `Field` / `labels` | 用官方 `SettingsForm` + `SettingsValueField` 渲染**一格**，动作全部转交上游的 `edit/resetField/save/discard` |
| `src/client.ts` | `PROVIDER_NS` / `PROVIDER_FIELDS` / `providerIdsOf` / `providerOpsOf` | 提供商那一侧：读 `providers` 的键名（列给用户看），写时每家两个字段——正数 `set`、`0` 或留空 `unset`，其余配置一个都不碰 |
| `src/client.ts` | `SyncOutcome` / `sync` 状态 / `syncLine` | 扇出四种结局（`none` / `set` / `cleared` / `failed`）换成界面上那句 `role="status"` 的结果话 |
| `src/client.ts` | `onSave` | **两笔写**：先交上游 `save()` 写自己那两行，紧接着 `writeProviders(draft, willOverride)` 另发一次写提供商 |
| `src/client.ts` | `apply(ctx)` | 文案注册 → 表单面 → 暂存模型 → `whileServed` 门后登记座位 |
| `scripts/check-manifest.mjs` | — | 116 条字段契约断言：必需字段（含 `packageManager` 的 pnpm 实测版本格式）、双半区（`./client` 导出 + `dsh.client` 三项 + inject 行必须在 peer 里）、依赖分工、运行期 import 白名单、产物 require 白名单、patch 三行、图标、双语 meta 与详情文档（按批计数，不随文案改词漂） |
| `scripts/finalize-client.mjs` | — | 浏览器半区产物核验：单文件经典脚本、id 等于包名、外部 require 只那两份 |
| `scripts/clean-lib.mjs` | — | 构建前整目录删 `lib/` |

## 关键流程

### 1. 装载（宿主半区）

`readMs(config?.…)` → `ctx.logger.exporter({ export })` → `install(headers, body)`：
`previous = getGlobalDispatcher()` → `own = envProxyAgent(process.env, {…})` →
`agent = withTimeouts(own ?? previous, …)` → `setGlobalDispatcher(agent)` →
`logger.info('model-expand: headers N ms, body M ms (process-wide[, env proxy])')`
→ `ctx.effect(() => uninstall, '…全局 fetch 超时')`

### 2. 界面保存 → 当场生效（两笔写，两条链）

**第一笔，本插件自己**：那一框改动一个数 → 对 `headersTimeoutMs` / `bodyTimeoutMs` 各 `edit()` 一次
（「恢复默认」或填 `0`/留空 → 各 `resetField()` 一次）→ 点保存 → `SettingsFormModel.save()` →
`configForms` → `remote.settings.mutate('model-expand', 两条 op, revision)` →
宿主写 profile patch → `settings/document-updated('model-expand')` →
本插件 `scope.settings.describe()` 取本行有效值（**投影后的裸数字**）→ `install(...)` 换新层 + 再打一行
→ 客户端由 mirror 的 `settings/document-updated` 重新播种。

**第二笔，自定义提供商**：同一个 `onSave` 里紧接着 `writeProviders(merged.text, merged.overridden)` →
`configForms.get('llm-pi-ai').mutate(每家两条 op, 那一行的 revision)`。
`willOverride` 就是上游字段的 `overridden`（这一保存会不会留下用户层）：**只有它为真才写数**，
否则一律 `unset`——少了这个判断，「恢复默认」会被当成"把提供商设成 1800000"（真机撞到）。
带护栏那次被拒（本插件那次保存引发的重载会推进提供商那行的 revision）→ 不带护栏补发一次；
还不成才 `failed`，界面上说一句"提供商没写进去"，绝不假报已同步。

### 3. 退场

`uninstall()`：`getGlobalDispatcher() === installed.agent` 才 `setGlobalDispatcher(previous)`
（后面有人装过新的就不许撤）；`own?.close()`。座位与样式随浏览器半区的 fiber 收回。

### 4-8. 框架事实（实测或核过上游源码，别再靠猜）

1. **插件的 info 日志默认上不了控制台**：cordis 的 `LoggerService` 只把消息留在 buffer
   （`vendor/cordis/lib/types/logger.d.ts:82-97`），DSH 装的唯一一位 exporter 只收 warn/error 做启动诊断
   （`packages/boot/app-boot/src/index.ts:1365-1370`）。要让自己那行可见就得**自己登记一位 exporter**
   只转自己的前缀——上游同款，实测有效。
2. **没激活的行会被点名**：`auditStartupEntries` 把每条未激活的列成
   `dsh: warning: N entry did not activate`（同文件 `:1305-1320`）。判激活的尺子是**名单里没有本插件**。
3. **`--dump-config` 只组合、不激活**（`apps/cli/src/dump-config-schema.ts:18`）：它证明的是
   "这行插进来了、没被 `disabled`"。
4. **能在界面改的配置字段必须 `.volatile()`**：宿主的 `settings.describe()` 用
   `volatileForm(schema)`，返回 undefined 就把**整行**从可编辑文档里剔掉
   （`packages/settings/settings/src/index.ts:308-309`；写非 volatile 路径还会抛
   `Config field "…" is not volatile`，`:386-416`）。漏标的现场症状就是"界面那一行永远不出现"
   ——`configForms.whileServed` 一直不等（本轮真机这样查出来的）。标了之后**运行期的值是读数柄**，
   要 `.get()`（`packages/shell/bash-local/src/index.ts:122-128`），所以类型也从模式上取。
5. **`settings.configure({auto:false})` 同一行只能调一次**，重复调抛 `already configured`
   （`packages/settings/settings/tests/configuration.spec.ts:291-299`）；DSH 自己有界面的插件
   都用 `ctx.inject(['settings'], child => child.effect(() => child.settings.configure({auto:false}, ctx.fiber)))`
   这一式。副作用：插件页那一行不再自动生成表单，配置只剩界面这一处入口。
6. **那一页是 flex column，座位壳是两层 `display: contents`**：`div.<section>` →
   `div[data-slot="settings.models.footer"]` → `div[data-slot-item]` → 我们的根元素。
   所以早先想用 `order` 把这一行抬到列表上面是**有效**的（但 `:first-child` 必须 `:not()` 排除自身，
   否则会把我们自己按到 `-2`、整行盖到页面标题上——踩过：本行顶到 154px、标题反而掉到 511px）。
   **现在这套已经撤掉**：用户看过界面后指定要放回「添加模型提供商」下面，而那正是这格座位的
   自然位置（上游 `slot-contract.ts:38-42` 写明 "after the provider rows and the add controls"）。
   撤掉后插件对宿主那一页的兄弟顺序**零影响**；实测：列表底 348px、添加控件底 416px、本行 458-705px。
7. **`dsh web` 是 `dsh --profile web` 的简写**（`apps/cli/src/args.ts:10-13`）：两个都给会判
   `select a profile only once`；根命令的 `--profile` / `--patch` 还得排在 `--port` 这类应用选项之前，
   混排会被应用判成 `unknown option`（都写在 `scripts/dsh-test-env.mjs` 里）。
8. **上游那版「恢复默认」点下去直接写**（按钮立刻变「保存中」），不是先暂存再等保存；
   而宿主日志那行到得比客户端那次写落定早——在飞的写没落定就改下一笔，草稿会被
   "按已接受值重新播种"吃掉。`tests/live/browser-ui.mjs` 因此每步都先 `settle()` / `idleWith()`。
9. **配置改动当场生效，但"删掉覆盖"这条路不对称**（2026-12-13 实测）：界面保存会跟；
   手改 profile 的 `cordis.patch.yml` **加或改**一段覆盖也会跟（写进 `900000`，20 秒内日志就变成
   `headers 900000 ms, body 900000 ms`，没重启）；但把那段覆盖**整个删掉**，运行中的实例不会
   自己退回默认（文件已还原、日志仍停在 900000，等 85 秒也没补）。所以要退默认就在界面点
   「恢复默认」（实测当场回 1800000），或者重启实例。别把这条当成"改文件都不生效"——加与改是生效的。
   还有一处不对称：**手改 patch 不会扇到提供商**（写提供商只发生在界面按下保存那一刻），
   要让两家一致就在界面保存一次。
10. **改的是"下一次请求"，不是在飞的那一次**：`withTimeouts` 在 `dispatch` 时才把两个值填进那次请求的
    options（`opts.headersTimeout ?? …`），undici 的计时器按当时值建；所以已经发出去的请求仍用它
    出发时的超时。这一条是从实现读出来的，**没有**专门用一次慢请求实测过。
11. **不能在宿主半区的事件里写别人的配置**：`settings/document-updated` 是在宿主的 HMR 事务里同步
    发出的，而 `settings.mutate` 自己还要再开一次事务 —— `packages/boot/hmr/src/index.ts:269` 用
    `executing.getStore()`（AsyncLocalStorage）判嵌套，直接 `HMR transactions cannot be nested`。
    真机第一版就是这么红的，**挪到 `setTimeout` 也出不去**（定时器回调照样继承那个上下文）。
    所以提供商那一笔归浏览器半区：页面那次写是另起一发 remote 请求，天然在事务外面。
12. **提供商的 `streamIdleTimeoutMs` 不接受 0**（上游 profileFields 里它是
    `z.number().min(Number.MIN_VALUE).max(MAX_TIMER_DELAY_MS)`；`timeoutMs` 才是 `z.natural()`）。
    这就是"填 0 只能当清除、不能当关掉"的依据——写 0 会让整次 mutate 被校验拒掉。

## 测试位置

- `tests/apply.test.mjs`（14 项，跑在 `lib/index.js` 上）：`Config` 默认值/0/负数/小数、字段是 volatile
  读数柄；装载只落一行日志且换了全局；`undefined`/`null`/残缺 config 都退回默认；卸载归还 dispatcher；
  乱序卸载不顶掉后装的；**配置改动就地重装**（新值生效、同值不重装、退场只退一层）；事件点名别人家不动；
  没有 `settings` 服务时照样装载并照样退场；`configure` 恰好一次且 owner 是插件 fiber；describe 里找不到
  本行就不重装；本机 HTTP 实测 headers 800ms / body 800ms 两种断法；`Agent`+`factory` 那样按 origin
  选路的路由**只加超时不改选路**且退场后仍在位没被关；exporter 只放行自己那行。
- `tests/dispatcher.test.mjs`（4 项）、`tests/client.test.mjs`（14 项，`node:vm` + 模块表替身 + 当场渲染：
  只渲染一个框、一次输入暂存两个字段、一次恢复默认清两个字段、不一致时 hint 念出两个现值、
  样式里不许再出现 `order:` / `:has()`、**有用户层才写数 / 没用户层就 unset**、
  扇出四种退路各归一句、带护栏被拒后补发一次无护栏的写）、
  `tests/model-expand.test.mjs`（3 项）：口径见 README「开发」。合计 **35 项**（apply 14 + dispatcher 4 +
  client 14 + 入口 3）。
- `scripts/check-manifest.mjs` — 静态契约，走 `pnpm run check`，不在测试里。
- 真机：**只在测试环境**（`D:\dsh-test` 下那两个路径，不得越界；见
  [CONTRIBUTING.md](../CONTRIBUTING.md)「测试环境」），生命周期走根
  [scripts/dsh-test-env.mjs](../scripts/dsh-test-env.mjs)（`doctor` / `status` / `dump` / `start` /
  `stop` / `restart` / `logs` / `install` / `remove`，默认 `profile=web`、`port=3180`，
  自己的状态文件只有 `D:\dsh-test\test-env.log` 与按 profile + 端口分开的
  `test-env.<profile>.<端口>.pid`；`--patch <文件>` 可重复用来临时叠一层覆盖，
  `--host <地址>` 绑到网卡地址上供远程打开——**只绑回环时远程连不上，容易误判成插件坏了**）。
  界面层是 [tests/live/browser-ui.mjs](tests/live/browser-ui.mjs)（Playwright，13 条判据：
  落点在列表与「添加模型提供商」之下、只有一个框、保存后日志里 `headers` 与 `body` 同时变、
  恢复默认后两项一起回 1800000、插件页无自动表单、控制台零异常；
  `--url` 取 `dsh-test-env status` 给的那条带 token 的 URL，`--pw-root` 默认指测试检出的 benchmarks 目录）。
   2026-12-13 这一版界面 13/13 全过；测完 `remove` 后 profile patch 里没有本插件那一段残留。
  - **测试环境的既有毛病（与本项目无关，别误判到自己头上）**：那套 home 里**两个 profile 都建不了会话**，
    浏览器控制台报 `session create failed: agent-preset/invalid: …`（约 27 行预设插件 `never started`）。
    摘掉本插件、把 `CU_API_KEY` 补进 `$DSH_HOME/.env` 之后仍复现；同一 home 的
    `logs/startup-2026-12-04…log` 早就记下 22 行插件在等 `sessions` 服务。验这一行不需要会话
    （走「设置 → 模型」即可）；要测真实模型行为，得先把那份测试检出重装/重建，或改用能跑的开发检出。

## 修改影响范围

- **给设置项加/改字段**：五处要一起对齐——`Config` 的字段（**新字段同样必须 `.volatile()`**，
  否则界面与配置文档都不认它）、`PlainConfig` 与 `readMs` 的读法、`src/client.ts` 的
  `TimeoutsConfig` / `settingsNumberField` 列表 / `DICT` 两份话术、`Config` 相关测试断言、
  `docs/DETAIL{,.zh}.md` 与 `locale/*` 的描述与示例。
- 改 `DEFAULT_MS`：`locale/*` 描述、两份 DETAIL 的默认值说法、`cordis.patch.yml` 注释里的示例一起跟。
- 想再挪这一行的位置：先分清"座位顺序"（`ctx.slots.register` 的 `order` 选项，只影响同一格座位里
  多个贡献的先后）与"页面里的位置"（要跨出座位就得动宿主那一页的 flex 兄弟顺序，上一版试过并撤掉）。
  动完必须在测试环境跑 `tests/live/browser-ui.mjs` 看落点判据——离线渲染只看得到我们自己的元素树，
  看不到宿主的 flex 现场。
- 加设置项（第三个字段）：一个框写多字段的合并逻辑要一起改（`onEdit` / `onReset` 的循环、
  `merged` 状态取哪一路、不一致提示），否则新字段在界面上根本没有入口。
- 加运行期 import：两处白名单会红（`check-manifest.mjs` 看源码、`model-expand.test.mjs` 看产物）；
  浏览器半区多 require 一个说明符就得同时补 `dsh.client.inject` 或 `external` 与 peer/dev 分工。
- 加宿主服务依赖（真去用 `llm` 那一层）：补 `inject` → 缺包时整行不激活；README「环境要求」、
  `tests/apply.test.mjs` 里"没 settings 也照样装载"那条、以及 CODEMAP 的入口段都要跟着改。
- 改 `engines.dsh` / cordis 或宿主客户端包的 peer 线：先 `node ../scripts/dsh-test-env.mjs doctor`
  看测试环境停在哪个版本；下限高于它就装不起来。根 README 索引行那格也要逐字同步
  （`check-repo-docs.mjs` 会跟 `package.json` 对账）。
- 改宿主半区（`Config`、`apply`、行 id）：要**重启实例**才生效。只改浏览器半区：
  重新构建 + 刷新页面即可（产物 rev 由 mtime/大小派生）。
- 改 `icon.svg` / `locale` / `docs`：只影响插件页展示；中英两份详情文档与两份 `DICT` 要保持同步。
- 删掉浏览器半区（只要命令行配置）：`package.json` 去掉 `dsh.client` 与 `./client`、`scripts/build`
  去掉 client 两步、`check-manifest.mjs` 把 Web UI 那组断言换回 Host-only 两条，README/CODEMAP 同步。

## 下一步（仍未落地）

`llm` 那一层的接缝（`packages/llm/llm/src/index.ts:345` 服务名、`:78` 的 `llm/stream` 拦截点、
`packages/llm/llm/src/types.ts:24/30/329` 三个清单与发现事件）**只核过名字与所在文件**，
签名与调用时机都算 `待确认`；真要动之前要按当时的上游源码与实机行为再对一遍。
