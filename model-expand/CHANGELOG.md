# 更新日志

本插件的版本变更按 [SemVer](https://semver.org/lang/zh-CN/) 记录；开发期的累计变更先记进 `Unreleased`，
定版时才折叠成版本小节（口径见仓库 [CONTRIBUTING.md](../CONTRIBUTING.md)「版本管理」）。

## [Unreleased]

## [0.0.1] - 2026-12-13

首个正式交付：把进程级 `fetch` 的两个 HTTP 计时器抬起来（默认各 30 分钟），并在
**设置 → 模型** 给了**一个**数字框——这一个数同时写进本插件的两个字段与每家自定义提供商的
两个对应参数，保存当场生效、不用重启 DSH。移植自上游 `dsh-fetch-timeouts` v0.1.1（MIT），
按本仓库规范重写成 TypeScript 并拆成宿主 / 浏览器两个半区。

### Added

- 插件 **model-expand**（中文名「模型增强」，英文名 Model Expand）：面向 DSH 模型层的增强 bundle。
  宿主半区产物 `lib/index.js` + `lib/dispatcher.js`，浏览器半区产物 `lib/client.js`
  （单文件经典脚本，一条 `window.__ModuleLoader__.load` 登记）。
- **进程级 fetch 超时覆盖**：Node 内置 `fetch`（DSH 的模型适配器走的就是它）默认给「响应头不到」与
  「响应体分块之间静默」各兜 300 秒；Ollama、LM Studio 这类后端在模型思考或生成一大段工具调用参数
  期间真的会静默过五分钟，请求就断成 `UND_ERR_HEADERS_TIMEOUT` / `UND_ERR_BODY_TIMEOUT`。
  本插件把这两个计时器抬到**各 30 分钟**，而且**只包一层**：宿主在插件之前装好的那份按
  `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` 选路的路由继续负责选路，请求自己写了超时就用它自己的，
  设了 `NODE_USE_ENV_PROXY` 时改用 undici 的代理 agent（与 Node 口径一致）。
- **两个设置项** `headersTimeoutMs` / `bodyTimeoutMs`：走宿主提供的 `@deepseek-ai/schemastery` 校验
  （整数、非负；负数与带小数当场拒收），写在 profile 的 `cordis.patch.yml` 里同样有效。
  两项都标 `.volatile()`——宿主的设置门面只把 volatile 字段算进可编辑的配置文档
  （`packages/settings/settings/src/index.ts:308-309`），漏标时整行会被 `describe()` 剔掉、
  界面那一行永远等不到；标了之后解析出来是宿主的 volatile 读数柄，取值一律走 `readMs`
  （读数柄与裸值两种形状都认）。
- **界面入口**：浏览器半区登记到模型设置页给外部插件准备的 `settings.models.footer` 座位，
  落在提供商列表与「添加模型提供商」之后（座位的自然位置，**不改动宿主那一页的兄弟顺序**）。
  用的是宿主自己的配置通路（`configForms` → `remote.settings` → profile patch）与官方表单件
  （`SettingsFormModel` / `SettingsForm` / `SettingsValueField`）：暂存草稿、只有保存才写、
  离开页面丢弃、写带 revision 护栏、只读 profile 里禁用并说明原因。
- **一个框管四处**：框里那一个数一次写进本插件的两个字段（两次暂存、同一道护栏的一次原子写，
  不会只改一半），再写进 `llm-pi-ai` 里每家自定义提供商的 `timeoutMs`（↔ 响应头）与
  `streamIdleTimeoutMs`（↔ 响应体）——两边按语义配对，不是同名硬凑；提供商的 baseURL、模型表、
  密钥引用一个都不碰。框下方列出会被碰到的每一家；带护栏那次被拒时自动不带护栏补发一次。
- **留空、「恢复默认」与填 `0` 是同一条路**：四处一起清掉覆盖——本插件回到 30 分钟，
  提供商那两项被删、退回 pi-ai 自己的默认（300 秒）。之所以不是"关掉"：提供商的
  `streamIdleTimeoutMs` 最小值是正数、写 0 会被上游校验拒掉。手改 patch 仍可以写 0
  （那才是 undici 语义的"关掉"），也只有手改才能把两个键写成不同的数——此时框里显响应头那个值，
  提示行会把**两个现值都念出来**并说明保存会把它们统一。
- **保存当场生效**：宿主半区监听自己的 `settings/document-updated`，按新有效值就地重装那一层包装
  （同一份数值不重装、退场只退一层），并在宿主日志里再打一行新数值。生效范围是**下一次请求**——
  已经发出去的那次仍用它出发时的计时器。
- **配置只有一个来路**：宿主半区调 `settings.configure({ auto: false })`（恰好一次、owner 是插件
  fiber），插件页那一行不再自动生成同一份表单，不会出现两处改互相覆盖。
- **装载可见**：插件自带一份 logger exporter，只把 `model-expand:` 开头的行转成 stdout，
  别人的日志一行都不加；随 fiber 收回，卸载不留监听。
- **卸载不留残留**：不写自己的配置文件、不建存储目录、不存凭据；停用或卸载后界面那一行连同样式
  整体消失，全局 dispatcher 归还给先前那一份（只在"当前全局仍是自己那层"时归还，
  绝不把后面装的顶成出厂默认）。
- 依赖与门槛：随包发布 `undici`（^8.10.0），声明 `engines.node >=22.19.0`（undici 8 的要求）、
  `engines.dsh >=0.2.3-alpha.3 <0.3.0`（对齐测试环境那条线）。
- 双语话术与文档：`ctx.locale` 注册 en/zh（两份键表成对由测试盯着）、中英两份详情文档、
  开发者 README、AI 代码地图、原创 `icon.svg`。
- 门禁与测试：`pnpm run check`（两套 tsconfig + `scripts/check-manifest.mjs` 的 116 条契约断言）、
  `pnpm test` **35 项离线**（apply 14 / dispatcher 4 / client 14 / 入口 3；含本机 HTTP 实测的
  800ms 两种断法、"代理路由只加超时不改选路"、乱序卸载、扇出的四种退路与护栏重试）、
  `tests/live/browser-ui.mjs` 真机 Playwright **15 条判据**。

### Changed

- 上游那句"改完要重启 `dsh web`"的口径作废：这里是**保存即生效**，并且配置入口搬进了界面。
- "只是骨架、不改宿主任何行为"这条作废：装上之后进程级的 fetch 超时**确实被改了**，代价随之出现——
  凡是用全局 dispatcher 的 fetch 都变宽松（模型调用、网页搜索、HTTP 的 MCP、云服务；
  `web_fetch` 不受影响，它自己按请求建 agent），真死掉的连接也要等够配置里的时间才被发现。
  双向写进中英两份详情文档。
- 提供商那一笔落在**浏览器半区**而不是宿主半区：配置变更事件是在宿主的 HMR 事务里同步发出的，
  在事务里再写别人的配置会被 `packages/boot/hmr/src/index.ts:269` 直接拒
  （`HMR transactions cannot be nested`；试过挪到定时器也出不去，那闸是 AsyncLocalStorage 的）。
  代价写进详情文档：**手改 patch 不会扇到提供商**，只改本插件自己那两项。
- 验收改在用户指定的测试环境里跑（本体与 home 都在 `D:\dsh-test` 下，生命周期走仓库根
  `scripts/dsh-test-env.mjs`），不再碰开发者自己的 DSH 检出。
