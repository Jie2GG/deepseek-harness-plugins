# @jie2gg/dsh-plugin-session-manager

> **面向：**改代码的开发者与接手的 AI Agent。本文是**开发者入口**：环境、命令、对外契约、边界、限制与文档位置。
> 面向使用者的说明在 [docs/DETAIL.md](docs/DETAIL.md)（中文 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)），
> AI 专用代码地图在 [CODEMAP.md](CODEMAP.md)。

在【设置】里加一个「**会话管理**」页（英文界面里叫 **Sessions**）——搜索、按工作区与归档状态筛选、多选后批量
归档与删除；顺手在工作区的会话列表菜单里加一条「**删除会话**」：先把还在跑的活儿停下来，再把该会话及其子代理
会话的落盘目录从磁盘上移除。八语界面文案，配色全部跟随宿主主题。

它只做四件事：读宿主的会话与工作区存储、把归档交给宿主的 Workspace 控制器、经两条同源路由删会话、替换【设置】
导航里那一条的图标。**没有自己的台账、没有自己的存储、没有回收站。**

## 功能

- **会话页**：【设置】→「会话管理」（`settings.section` id `session-manager.sessions`，order 12，落在宿主
  `models`(10) 与 `plugins`(15) 之间）。列表与运行
  状态直接读宿主的 `sessions` / `workspaces` 客户端 store（slot 注入的 `useSessions` / `useWorkspaces`），
  与侧栏看到的是同一批行；只列**顶层会话**，子代理会话不单列。
- **搜索与筛选**：按标题搜（不区分大小写，命中的正是行里显示的文字），按工作区、按归档状态筛；
  筛选目标消失时自动回到「全部」。切换搜索或筛选会清空选择。
- **批量操作**：多选后批量归档或批量删除。归档走宿主 `workspaces.archiveSession/unarchiveSession`；
  **批量归档跳过运行中的会话**（只报「已归档 N、跳过 M」），单个归档才会弹「停止并归档」确认。
- **删除会话**：菜单里与页里的删除都要宿主样式的二次确认。删除是 stop-then-delete：认会话 → 收子代理树 →
  **先**核验落盘目录 → 停活儿并复查 → 从最深子会话往上撤活动状态、`rm` 目录、从工作区成员与归档/置顶集合里
  摘掉。**停不下来的会话不会被删**；中途失败会返回已删与剩余 id，已删的不回滚。
- **界面一致性**：八语词典（en / zh / ja / es / fr / de / ru / pt）覆盖全部文案与每一条拒绝语；颜色只取宿主
  `--dsw-*` token；【设置】导航那条会换成归档字形（按渲染文字匹配，见「限制与阈值」末行）。

### 限制与阈值（以代码为准，改数字要同步本节与文档）

| 项目 | 值 | 出处 |
| --- | --- | --- |
| 一个会话 id 的长度上限 | 200 | `src/host/routes.ts` `MAX_SESSION_ID_LENGTH` |
| 单请求的会话数上限 | 200（超出即整请求拒） | `src/host/routes.ts` `MAX_BATCH_SIZE` |
| 浏览器分片规模 | 100 个会话一条请求 | `src/client/api.ts` `DELETE_BATCH_SIZE` |
| Agent 拆除上限 | 3s（`Promise.race` 到点即继续复查） | `src/host/deletion.ts` `STOP_TIMEOUT_MS` |
| detach 后留给写盘的窗口 | 200ms；停止后复查前再等 250ms | `src/host/deletion.ts` `RETIRE_WAIT_MS` / `stopSession()` |
| 子代理下探层数 | 沿 `parentSession` 链的实际深度（不是只删一层）；fork 出的会话不算子会话 | `src/host/deletion.ts` `collectDescendants()` / `descendsFrom()` |
| 目录核验的宽度 | 只接受「会话根目录下恰好两段」且目录名 = 会话 id 或其编码；逐段拒符号链接、要求真目录 | `src/host/deletion.ts` `sessionDirectory()` |
| 排序 | `updatedAt` 降序，同刻按标题 `localeCompare` | `src/client/settings-section.tsx` `buildRows()` |
| 界面语言回落 | 缺词典的语言回落英文（宿主 locale 服务的行为） | `src/client/locales.ts` `DICTIONARIES` |
| 【设置】导航图标 | 靠匹配渲染文字替换，宿主 CSS module 类名哈希会随版本轮换 | `src/client/nav-icon.ts` + `src/client/locales.ts` `navLabels()` |

## 环境要求

- **DSH**：`>=0.2.3-alpha.3 <0.3.0`（`engines.dsh`，范围不满足时安装与启用会被阻塞）。
- **Node**：`^22.19.0 || >=24.0.0`（`engines.node`）。
- **profile**：`dsh.client.platform: web`，浏览器半边注入 `@deepseek-ai/dsh-client-ui-settings-general` 与
  `@deepseek-ai/dsh-client-locale` 两个宿主包，所以设置页只在 Web 面板里出现。
- **硬依赖**：Host 半边 `inject = ['webServer']`（没有承载就没有路由）；Client 半边 `inject = ['slots','locale']`。
- **鉴权边界**：这两条路由**自己没有登录门**，只有同源校验（跨源 403）。实例前面挂了认证插件时，
  未登录的调用会先被那道门拦下——2026-12-03 在本机面板实测匿名 POST 回 `401 {"error":"unauthorized"}`；
  浏览器半边是靠 `credentials: 'same-origin'` 带上登录 Cookie 才谈得通的。
- **按需读取的宿主能力**：`sessionPersistence`、`sessions`、`agents`、`workspaceRegistry`、`sessionQuery`
  （Host，逐请求 `ctx.get` + `typeof` 守卫）与 `workspaces`、`contextMenus`、`uiWorkspace`（浏览器）。
  少一块只会削对应功能或回一条带 code 的拒绝，**不会**在装载期抛异常。
- **删除的隐含前提**：路径要能从 `sessionPersistence.locate()` / `.root` 推导并在盘上核验——那是宿主 JSONL
  后端实例上的方法（TS 里 `private`，运行时可取），不在 `sessionPersistence` 的公开契约上。后端给不出时就绪
  检查会失败，删除一律回 `delete-unsupported`（宿主 `session-query` 缺失只影响子代理树的另一种来源，
  header 的 `parentSession` 链会顶上）。
- **peer 依赖**：`@deepseek-ai/cordis` `~4.2.0-alpha.2` 与 `@deepseek-ai/dsh-client-ui-primitives`
  `>=0.2.3-alpha.3 <0.3.0` 由运行中的 DSH 解析；本包 `dependencies` 为空（vendored 的两份素材是源码，不是依赖）。
  profile **不会自动装 peer**，验收时缺哪个按包名补哪个。

## 安装

先构建再安装——`lib/` 被仓库根的 `.gitignore` 忽略，不入库：

```sh
pnpm install
pnpm run build       # esbuild → lib/index.js（Node ESM）+ lib/client.js（浏览器 CJS）
```

然后在运行中的 Harness 里任选一条：插件页**添加插件**填本目录的绝对路径；在本目录执行
`dsh plugin --profile <name> add .`；或由 agent 走 `plugin_manager` → `install_bundle`（`target` 填本目录）。
验收口径按[仓库规范](../CONTRIBUTING.md#版本与安装验证)：无 manifest 诊断，标题、描述、图标与详情文档在
中英文下都正常，【设置】里出现「会话管理」那一行，菜单里出现「删除会话」。

**两条生命周期不同**：浏览器半边随页面重载更新，宿主半边（那两条路由）活到进程重启——所以就地替换包之后要
**重启一次 DSH**。在那之前：批量路由缺席（404 / 405）时 `api.ts` 会**静默**降级成逐条删除，
单条路由回 405 时页面把这件事说清楚（`error.host-stale`：Host 端仍在运行旧版本，请重启）。

卸载：`plugin_manager` → `remove_bundle`（或 `dsh plugin --profile <name> remove
@jie2gg/dsh-plugin-session-manager`）后重启一次面板。**本插件没有自己的存储域、凭据或缓存文件**，
卸载只撤下路由与界面；被它删掉的会话目录是当初那次删除的既成事实，装回来也不会出现。

发布状态：`publishConfig.access: "public"` 已就位，但包尚未发布到 npm（版本仍在 `0.0.x`），所以根 README 的
索引状态是 `experimental`。

## 使用

- 装好后打开【设置】→「会话管理」：搜索、筛选、多选，然后批量归档或删除；单个会话的删除在工作区的会话列表
  菜单里，页里每行也有「删除」。
- 删除**是永久性的**：没有回收站也没有撤销；子代理会话随父会话一起删（不单列，也不能单独删——会回
  `subagent-delete`）。它稳妥的地方在于：路径只从宿主给的能力推导、并在盘上核验之后才动手，且删除前先把活儿
  停下来复查过。
- 完整行为、每种失败语、卸载留什么、界面预览见 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)
  （[English](docs/DETAIL.md)）；逐版本变化见 [CHANGELOG.md](CHANGELOG.md)。本页不复制这些内容。
- 一处会随宿主漂移的实现选择：【设置】导航的图标是靠匹配渲染出来的标签替换的，宿主的 CSS module 类名哈希会在
  版本之间轮换，所以升级 DSH 后请顺手确认那一条图标还在。

## 开发

```sh
pnpm run build       # scripts/clean-lib.mjs + scripts/build.mjs：两份产物 + 构建后契约自检
pnpm run check       # tsc -p tsconfig.json --noEmit（一份 tsconfig 覆盖两半，8 语词典一起验）
pnpm run clean       # 清空 lib/
pnpm test            # = node scripts/build.mjs：本包没有 tests/，测试就是这份自检
```

- **产物形状有硬约束**：client 必须是一个 CJS 文件，包在
  `window.__ModuleLoader__.load({ id: '@jie2gg/dsh-plugin-session-manager', factory })` 里——这个 loader id
  **必须等于包名**，样式表的归属标签（`data-plugin`）也带同一个 id，这样一个无关插件重载时不会误摘这份样式。
  `react`、`react/jsx-runtime`、`react-dom` 与 `@deepseek-ai/dsh-client-ui-primitives` 保持成 `require` 调用，
  由平台的模块表应答；host 半边是普通 Node ESM，只有 `node:*` 保持 external。
- **构建后自检**（`scripts/build.mjs` 末尾 10 条）断言：host 是 ESM 且不是 CJS、host 里没有 `@dsh-cool/*`、
  host 带着 `webServer` 与 `/api/delete`、client 是 `__ModuleLoader__.load` 包装且 id 与 factory 形状正确、
  primitives 仍是 external、client 里没有 `@dsh-cool/*` 残留。它是 `pnpm run build` 的一部分。
- **wire 契约只有一份**：`src/shared/contract.ts` 同时给两半用——code 枚举与两个 payload 形态都在那里。
  改协议先改它，再补八份词典（`MessageKey = UiKey | error.${FailureCode}`，少一个 key 就编译不过）。

### 对外 API（本插件唯一的两处外部面）

| 路由 | 方法 | 请求体 | 回答 |
| --- | --- | --- | --- |
| `/session-manager/api/delete` | POST | `{ sessionId }` | `DeletePayload`：`ok` / `error?` / `failure?` / `deletedSessions?` / `deletedSubagents?` / `remainingSessions?` / `filesRemoved?` / `warnings?` |
| `/session-manager/api/delete-many` | POST | `{ sessionIds: string[] }`（去重后按序串行处理） | `DeleteManyPayload`：`ok` / `error?` / `results?: DeletePayload[]` |

两条路由都：同源才受理（跨源 403）、只认 POST（405）、body 必须是 JSON 对象（否则 400）；
除 400 之外的失败一律 200 + `ok: false`，因为那是页面要显示的答复而不是 HTTP 错误。
**请求里不传路径**：页面只报会话 id，落盘位置由 Host 自己推导并核验。

`ok: false` 的两种形态：`failure = { code, params? }` 是本页能用词典措辞的拒绝，`error` 是别的程序写的原文
（宿主的异常消息最常见），由 `src/client/reason.ts` 分开处理。code 与出处：

| code | 什么时候发生 | 抛出点 |
| --- | --- | --- |
| `missing-session` | body 里没有可用的会话 id | `routes.ts` `readSessionId()` / `deletion.ts` 空串检查 |
| `unknown-session` | 活动表与持久化清单里都认不出这个 id | `deletion.ts` `deleteSession()`；归档路径来自 `archive.ts` 的 `session/not-found` |
| `subagent-delete` | 对子代理会话单独下删除 | `deletion.ts`（`header.origin === 'subagent'`） |
| `delete-unsupported` | 后端给不出 `list` / `locate`，或目录核验不过（越界、符号链接、名字对不上） | `deletion.ts` `readHeaders()` / `sessionDirectory()` |
| `delete-active` | 停止请求发出后会话仍忙（params 带宿主报的 activity kind） | `deletion.ts` `stopSession()` |
| `session-live` | 拆完还会话仍在 `sessions` / `agents` 里 | `deletion.ts` `retireSession()` |
| `delete-partial` | 批量中途失败，已删的不回滚（params 带 deleted / remaining 计数） | `deletion.ts` `deleteSession()` 的失败分支 |
| `delete-failed` | 兜底：清单读取、目录 `rm`、无法归类的服务错误 | `deletion.ts` `failureOf()` |
| `session-running` | 归档被宿主拒绝且没有可列举的工作家族 | `archive.ts` |

### 改动前必读

- 入口、两半边界、调用链、状态与落点、测试位置与陷阱清单都在 [CODEMAP.md](CODEMAP.md)；
  改 `src/host/deletion.ts` 前先看它的「关键流程」与「陷阱清单」两节。
- 宿主半边不重载：改 `src/host/**` 后必须重启 DSH 才看得到效果（浏览器半边刷新页面即可）。
- **本目录就以 `link:` 挂在开发用 profile 上**（DSH `0.2.3-alpha.3`，
  `profiles/web/package.json` 里 `link:D:/deepseek-harness-plugins/session-manager`）：host 行
  `include:session-manager` active，【设置】的 `settings.section` 实测 occupants 为
  `models 10 → session-manager.sessions 12 → plugins 15`。所以改 `src/client/**` 后
  `pnpm run build` + 刷新页面即见效，改 `src/host/**` 要重启面板。
  **端到端的删除行为本轮（纯文档轮次）仍未实测**：匿名请求会被宿主登录门 401 拦下（见「环境要求」），
  只读的 inspect 又调不了业务方法——要验就得在已登录的页面里点一次。
- 菜单行有两条注册路径（旧 Slot 行 / `contextMenus` footer action），删任何一条前先确认另一个构建形态还在用。
- 本包的自动化断言只有构建自检那 11 条；其余验证靠真实 profile 安装 + 手工验收（见
  [../CONTRIBUTING.md](../CONTRIBUTING.md#版本与安装验证) 八步门禁）。

## 项目结构

```text
session-manager/
├── package.json        # bundle 清单：dsh.bundle.patch + dsh.client + engines
├── cordis.patch.yml    # bundle 入口：插入一行 Host 插件；浏览器半边由 package.json 的 dsh.client 声明发现
├── CODEMAP.md          # AI 专用代码地图：入口、两半边界、删除序列、模块索引、陷阱
├── tsconfig.json       # 一份配置覆盖两半（strict，DOM + node 类型）
├── src/
│   ├── shared/         # 两半共用的 wire 契约（code + payload）
│   ├── host/           # 入口 index.ts、路由 routes.ts、删除流程 deletion.ts、拒绝形态 refusal.ts
│   └── client/         # 装配 index.ts、会话页 settings-section.tsx、菜单删除 session-menu.tsx、
│       │               # 归档 archive.ts、API 封装 api.ts、措辞 reason.ts、导航图标 nav-icon.ts、
│       │               # 样式 styles.ts、词典入口 locales.ts
│       ├── locales/    # 八语词典（zh / en / ja / es / fr / de / ru / pt）
│       └── vendored/   # 从上游移植的样式注入 styles-inject.ts 与图标 icons.tsx（无 @dsh-cool/* 运行时依赖）
├── scripts/            # build.mjs（esbuild + 构建后自检）、clean-lib.mjs
├── docs/               # DETAIL.md 与 DETAIL.zh.md：面向使用者的说明
├── locale/             # en / zh 展示元信息（meta.detail 指向 docs/）
├── assets/             # 界面截图：随移植进来的**上游环境历史捕获**（见「许可证与致谢」），随包发布，被 docs/DETAIL*.md 引用
├── icon.svg
└── lib/                # 构建产物（index.js + client.js），不入库
```

## 相关文档

- 使用者：[docs/DETAIL.zh.md](docs/DETAIL.zh.md) · [docs/DETAIL.md](docs/DETAIL.md)
- 改代码的 AI 入口：[CODEMAP.md](CODEMAP.md)（入口、宿主接缝、调用链、陷阱清单）
- 变更记录：[CHANGELOG.md](CHANGELOG.md)（0.0.1 的移植范围、改名与自检说明）
- 界面预览：[assets/screenshot-sessions.png](assets/screenshot-sessions.png)
- 仓库规范：[../README.md](../README.md) 的插件索引（状态与版本的权威表） ·
  [../CONTRIBUTING.md](../CONTRIBUTING.md)（目录结构、必需字段、版本语义、验收口径） ·
  [../AGENTS.md](../AGENTS.md)（agent 协作与导航约定）
- 上游机制：[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) ·
  [打包与安装插件](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md) ·
  [客户端模块系统](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/client-modules.zh.md)

## 许可证与致谢

Apache-2.0，全文见仓库根的 [../LICENSE](../LICENSE)。

- 本插件移植自 CoolTea 的 `dsh-cool-session`（**MIT**）：Host 侧的删除路由与 Client 侧的会话页、菜单删除、
  归档与导航图标都按原行为迁移，内部标识统一改名成 `session-manager`，以便与上游并存。
  注意「按原行为迁移」这句话本身也**无从在本仓核对**：仓里没有上游源码副本，只有
  `CHANGELOG.md` 0.0.1 的一次性记述与 vendored 文件头部残留的上游注释；要把它当结论用，
  得先拿到上游仓库与 commit 做一次 diff。
  **上游仓库地址与移植时的版本号本仓没有登记**：2026-12-03 试取 `github.com/CoolTea/dsh-cool-session`
  得 HTTP 404（作者句柄未确认，GitHub 检索页对未登录抓取只回导航壳），所以「CoolTea 的
  `dsh-cool-session`，MIT」目前是**按根 README 的「致谢」转述、待确认**，不要当已核验的许可合同读；
  要落实就得向作者取上游仓库地址、commit 或版本号，并把两份 MIT 原文随素材带上。
- `src/client/vendored/` 里的 `styles-inject.ts` 与 `icons.tsx` 源自该项目的 `@dsh-cool/ui` 与
  `@dsh-cool/icons`（**MIT**），以源码形式落进本包，运行时不再有 `@dsh-cool/*` 解析。
  [CONTRIBUTING 要求](../CONTRIBUTING.md#依赖怎么分)vendored 素材「逐项写来源、版本与许可」——
  **版本这一项尚未满足**（本包既没有版本记录也没有 LICENSE 副本，只有源码头注释里的上游项目痕迹，
  例如 `dsh-cool-git: styles` 这个示例串）。
- `icon.svg` 的来历**待确认**：[CHANGELOG.md](CHANGELOG.md) 的 0.0.1 只登记了 "Added repository metadata:
  … icon.svg"，没写它是上游图标还是另画的；它与 `src/client/vendored/icons.tsx` 那套线条字形风格不同。
  本仓库额外要求的 `role="img"` / `aria-label` 也仍缺（见
  [展示元信息](../CONTRIBUTING.md#展示元信息localejson)）。
- 宿主组件（`dsh-client-ui-primitives` 的 `Button` / `Modal` / `Menu` / `MenuItemButton` / `Input` /
  `MenuEntry`）来自 DeepSeek 维护的 DSH 项目（**MIT**），由宿主模块表提供，不打包进本插件。
- `assets/screenshot-sessions.png`（2560×1640）**不是本仓构建的截图**：它随 0.0.1 的移植提交进来，
  截自原作者 CoolTea 的运行环境——左下角账号与工作区列表里的 `dsh-cool-plugins` / `cooltea` / `cool-skills`
  以及 2026-11 那批会话都是他的，截图所用的 DSH 版本没有登记。宿主外壳的条目名此后已漂移成「插件管理」，
  图里仍写「内置插件」。因此它只佐证**本插件自己画的那部分**布局，逐条口径写在
  `docs/DETAIL{,.zh}.md` 的「界面预览」里。
- 截图的刷新方式：本包没有 `tests/live/` 与自动化脚本，只能装进 profile、重启面板后手工截，
  产物先落 `artifacts/<版本>/` 再替换 `assets/`（见
  [交付产物与目录卫生](../CONTRIBUTING.md#交付产物与目录卫生)），并同步中英两份 DETAIL 的本节。
- 上述第三方材料各自适用其来源许可，本仓库的 Apache-2.0 **不改变、也不取代**它们的条款。
