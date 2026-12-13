# 更新日志

本插件的版本变更按 [SemVer](https://semver.org/lang/zh-CN/) 记录；开发期的累计变更先记进 `Unreleased`，
定版时才折叠成版本小节（口径见仓库 [CONTRIBUTING.md](../CONTRIBUTING.md)「版本管理」）。

## [Unreleased]

### Added

- 新建插件 **model-expand**（中文名「模型增强」，英文名 Model Expand）：面向 DSH 模型层的增强 bundle。
- 首版是可装载的**骨架**：bundle 只插入一条宿主插件行 `id: model-expand`，激活时往宿主日志写一行
  「已装载（骨架版本，暂未提供任何用户可见的行为）」，此外不改宿主任何行为——没有设置项、没有界面、
  没有工具、没有路由，也不改模型清单与请求参数。
- 随骨架就位的是这套目录与门禁：`package.json` 的 bundle 声明与 `engines.dsh`、双语
  `locale/*.json` 展示元信息、原创 `icon.svg`、中英两份详情文档、开发者 README 与代码地图，
  以及 `scripts/check-manifest.mjs`（字段契约断言）、`scripts/clean-lib.mjs`（构建前清空 `lib/`）
  和一份离线测试（入口形状、`apply` 只碰 `ctx.logger`、行 id 与 `cordis.patch.yml` 对齐）。
- 卸载**不留残留**：这个插件自己不写配置、不建存储目录、不存凭据，停用那一行插件或卸载 bundle
  即可完全回到原样。
- **第一项功能落地：进程级 fetch 超时覆盖**（移植自上游 `dsh-fetch-timeouts` v0.1.1，MIT）。
  Node 内置 `fetch`（DSH 的模型适配器走的就是它）默认给「响应头不到」和「响应体分块之间静默」各兜
  300 秒，Ollama、LM Studio 这类后端在模型思考或生成一大段工具调用参数期间真的会静默过五分钟，
  于是请求断成 `UND_ERR_HEADERS_TIMEOUT` / `UND_ERR_BODY_TIMEOUT`；DSH 自己的
  `streamIdleTimeoutMs` 与 `timeoutMs` 是另一层的看门狗与请求计时器，抬它们只换报错说法。
  本插件把这两个计时器抬到**各 30 分钟**，并且**只包一层**：宿主在插件之前装好的那份按
  `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` 选路的路由继续负责选路，请求自己写了超时就用它自己的，
  设了 `NODE_USE_ENV_PROXY` 时改用 undici 的代理 agent（与 Node 口径一致）。
- 两个设置项：`headersTimeoutMs`、`bodyTimeoutMs`，走宿主提供的 `@deepseek-ai/schemastery` 校验，
  写在 profile 的 `cordis.patch.yml` 里覆盖，**`0` 就是关掉那一个计时器**（负数与带小数不收）。
- 激活时那一行说明现在**真的看得见**：`model-expand: headers 1800000 ms, body 1800000 ms (process-wide)`。
  办法是插件自己登记一份 logger exporter，只把 `model-expand:` 开头的行转成 stdout，
  别人的日志一行都不加；exporter 随 fiber 收回，卸载不留监听。
- 离线测试从 4 项涨到 **16 项**，其中三项是本机 HTTP 实测：不回话时在配置的 800ms 附近断成
  `UND_ERR_HEADERS_TIMEOUT`、回了响应头再装死断成 `UND_ERR_BODY_TIMEOUT`，以及"先用
  `Agent` + `factory` 装一份像宿主那样的按 origin 选路的路由，本插件只加超时、选路不变、
  退场后那份路由还在位且没被关掉"。
- 新增随包发布的 `undici`（^8.10.0）依赖，并因此声明 `engines.node >=22.19.0`（undici 8 的要求）。
- **这一个数还管每个自定义提供商**：保存时除了本插件自己那两个字段，还会把同一个数写进
  `llm-pi-ai` 里每一家自定义提供商的 `timeoutMs` 与 `streamIdleTimeoutMs`
  （响应头 ↔ `timeoutMs`、响应体 ↔ `streamIdleTimeoutMs`，按语义配对；提供商的 baseURL、
  模型表、密钥引用一个都不碰）。框下方列出会被碰到的每一家，保存后界面上再跟一句结果
  （已同步哪几家 / 已清除 / 提供商没写进去）。以前要按家手写这两个参数才能让提供商那层不抢在先，
  现在这一个框一次设齐。
- 带 revision 护栏的那次写被拒时（本插件保存引发的重载会推进提供商那一行的 revision），
  自动不带护栏补发一次；再不成才报失败，不假报已同步。
- **配置入口搬进界面**：浏览器半区登记到模型设置页给外部插件准备的 `settings.models.footer` 座位，
  落在**「设置 → 模型」页面标题之下、提供商列表之上**的一行「请求超时」，两格字段就是上面那两项
  （`headersTimeoutMs` / `bodyTimeoutMs`）。用的是宿主自己的配置通路（`configForms` →
  `remote.settings` → profile patch）与官方表单件（`SettingsFormModel` / `SettingsForm` /
  `SettingsValueField`）：暂存草稿、只有保存才写、离开页面丢弃、写带 revision 护栏、
  只读 profile 里两格禁用并说明原因；每格另有「恢复默认」，清掉那一项的覆盖退回 30 分钟。
  中英文话术都注册（`ctx.locale`，两份键表成对由测试盯着）。
- **保存当场生效，不用重启 DSH**：宿主半区监听自己的 `settings/document-updated`，按新有效值
  就地重装那一层包装（同一份数值不重装、退场只退一层），并在宿主日志里再打一行新数值。
- 宿主半区调 `settings.configure({ auto: false })`：插件页那一行不再自动生成同一份表单，
  **配置只剩一个来路**（改 profile 的 `cordis.patch.yml` 仍然有效，两条路写的是同一份文档）。
- 构建与门禁扩到两个半区：新增 `tsconfig.client.json`、`scripts/finalize-client.mjs`
  （核验浏览器半区是"单文件经典脚本 + 一条 `__ModuleLoader__.load` 登记 + 外部 require 只那两份"）、
  `tests/client.test.mjs`（在 `node:vm` 里用模块表替身跑产物并当场渲染那一行，7 项）与
  `tests/live/browser-ui.mjs`（Playwright 真开浏览器，13 条判据）。`pnpm run check` 的契约断言
  从 120 条涨到 115 条（顺带把"英文描述是否 sentence case"从逐词计数改成按批一条，
  断言总数不再随文案改词漂移）。

### Changed

- 「请求超时」那一行**从列表上方搬回列表下方**：位置就是座位（`settings.models.footer`）本来的位置——
  提供商列表与「添加模型提供商」按钮之后。上一版为把它抬到列表上面加的 flex `order` 与 `:has()` 规则
  **整体删掉**，插件从此不改动那一页里任何兄弟元素的顺序（用户看过界面后指定的位置）。
- **两格字段合成一格**：界面上只有一个数字框，填一个数就一次写 `headersTimeoutMs` 与 `bodyTimeoutMs`
  两项——两次暂存、一次保存合成同一道 revision 护栏的原子写，不会出现"只改了一半"。
  「恢复默认」同样两项一起清回 30 分钟；写 `0` 就是两个计时器都关掉。
  两个键要是被手写 patch 写成了不同的数，框里显响应头那个值，提示行会把**两个现值都念出来**并说明
  保存会把它们统一（配置文档里那两个键仍然可以分开写，界面只做统一）。
- **`0` 的含义改了**：以前是"关掉那一个计时器"，现在与留空、与「恢复默认」同一条路——
  **四处一起清掉覆盖**（本插件回 30 分钟，提供商那两项被删、退回 pi-ai 自己的默认 300 秒）。
  改口径的原因很实际：提供商的 `streamIdleTimeoutMs` 最小值是正数、不收 0
  （`packages/llm/llm-pi-ai/src/config.ts` 的 profileFields），写 0 会让整次保存被校验拒掉。
  手改 patch 仍可以把那两个键写成 0（那才是 undici 的"关掉"），只有界面这条路把 0 当"没填"。
- 提供商那一笔写在**浏览器半区**，不在宿主半区：配置变更事件在宿主的 HMR 事务里同步发出，
  事务里再写别人的配置会被 `packages/boot/hmr/src/index.ts:269` 直接拒
  （`HMR transactions cannot be nested`）。先试过放在宿主侧，真机红了才挪到页面这一侧。
  代价写进了详情文档：**手改 patch 不会扇到提供商**，只改本插件自己那两项。
- 上游那句"改完要重启 `dsh web`"的口径作废：现在是**保存即生效**。详情文档与 README 同时改写，
  并补上"插件页不再有同一份自动表单"这条。
- 两个设置项补上 `.volatile()`。这是本轮真机查出来的漏标：宿主的设置门面只把 volatile 字段
  算进可编辑的配置文档（`packages/settings/settings/src/index.ts:308-309`），漏标时整行会被
  `describe()` 剔掉，界面那一行**永远等不到**（`configForms.whileServed` 不命中），
  只能在 patch 文件里改。标了之后取值是读数柄（要 `.get()`），所以 `Config` 的类型改成从模式上取，
  并由新的 `readMs` 同时兼容读数柄与裸值（测试与手写 config 两种来路）。
- 落点样式改成「标题块 `-2`、我们 `-1`，且 `:first-child` 要用 `:not()` 排除自身」。原因：
  座位外壳是两层 `display: contents`（`[data-slot]` → `[data-slot-item]` → 我们的根元素），
  那一层里的第一个子元素就是我们自己，不排除就会把整行排到页面标题上面
  （实测：本行顶到 154px、标题反而掉到 511px；修好之后 178 / 228-561 / 585px）。
- 上一轮写下的"确认装载"三条判据补完：那行 info 日志现在**是**可见证据（本插件自带 exporter，
  只转自己那几行），但它只证明宿主半区装了；界面那一行还要另外核对座位是否登记上，
  这条已写进代码地图的框架事实。
- 「只是骨架、不改宿主任何行为」这条口径作废：装上之后**进程级的 fetch 超时确实被改了**，
  代价随之出现——凡是用全局 dispatcher 的 fetch 都变宽松（模型调用、网页搜索、HTTP 的 MCP、云服务；
  `web_fetch` 不受影响），真死掉的连接也要等够配置里的时间才被发现。双向写进了双语详情文档。
- 上一轮定下的"确认装载"三条判据补了出路：那行 info 日志在 DSH 里默认不上控制台，是因为宿主没给
  插件日志装往 stdout 写的 exporter（cordis 的 LoggerService 只留内存 buffer，DSH 只装了一个收
  warn/error 的启动诊断收集器）。本插件现在自带一份，只放行自己那几行，所以那一行超时说明
  重新成为可见证据；`--dump-config` 有行 + 启动的 `did not activate` 名单不点名仍是硬判据。
- 兼容范围对齐到测试环境那条线：`engines.dsh` 从 `>=0.2.3-alpha.4 <0.3.0` 降到
  `>=0.2.3-alpha.3 <0.3.0`（测试环境的 DSH 本体停在 `dsh-v0.2.3-alpha.3`），宿主包随之改成
  peer `~4.2.0-alpha.2`、dev 钉 `4.2.0-alpha.2`（与测试检出实装的 cordis 一致）。
- 确认装载的口径改了：详情文档与 README 现在写的是「`--dump-config` 里有这一行 +
  启动审计没把它列进未激活名单 + 插件页显示正常」这三条；插件自己那行 info 日志实测不出现在
  测试实例的 stdout，**不再当验收凭据**。
- 验收改在指定的测试环境里跑（本体与 home 都在 `D:\dsh-test` 下，由仓库根
  `scripts/dsh-test-env.mjs` 管生命周期）：本轮完成了装进测试 profile、`dump` 核对组合、
  启动无本插件的未激活记录、停服、卸载后 `dump` 归零这一整圈；界面渲染仍未核对。
