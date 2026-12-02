# @jie2gg/dsh-plugin-session-manager

在 DSH 的【设置】里加一个「会话」页——搜索、按工作区与归档状态筛选、多选后批量归档与删除；顺手在会话列表菜单里
加一条「删除会话」：先把正在跑的任务停下来，再把该会话及其子代理的落盘文件从磁盘移除。八语界面文案，配色跟随主题。

面向使用者的说明见 [docs/DETAIL.md](docs/DETAIL.md)（中文 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)）；
本文只是**开发者入口**：环境、命令、边界与文档位置。

## 功能

- **会话页**：【设置】→「会话」一行，列表与运行状态直接读宿主的 session / workspace store，与侧栏看到的是同一批行，
  插件不另造一份台账。
- **批量操作**：搜索、按工作区 / 归档状态筛选、多选，然后批量归档或批量删除；归档走外壳自己的 Workspace 控制器。
- **删除会话**：会话列表菜单里的「删除会话」带宿主样式的二次确认；删除是 stop-then-delete——停任务 → 从活动状态
  撤下 → 移除磁盘上核验过的会话目录，**部分失败会返回剩下的 id**，停不下来的会话不会被删。
- **界面一致性**：八种语言的文案（en / zh / ja / es / fr / de / ru / pt），全部颜色取宿主 `--dsw-*` token；
  【设置】导航里那一条还会换成归档字形。
- **移植说明**：这是 CoolTea 的 `dsh-cool-session` 的忠实移植，其 workspace-only 的 UI 与图标库已 vendored 进包，
  运行时不带任何 `@dsh-cool/*` 依赖。

## 环境要求

- **DSH**：`>=0.2.3-alpha.3 <0.3.0`（`engines.dsh`，范围不满足时安装与启用会被阻塞）。
- **Node**：`^22.19.0 || >=24.0.0`（`engines.node`）。
- **profile**：`dsh.client.platform: web`，浏览器半边注入 settings 与 locale 两个宿主包，
  所以设置页只在 Web 面板里出现。
- **peer 依赖**：`@deepseek-ai/cordis` `~4.2.0-alpha.2` 与 `@deepseek-ai/dsh-client-ui-primitives`
  `>=0.2.3-alpha.3 <0.3.0` 由运行中的 DSH 解析——本包**没有运行时 `dependencies`**（vendored 的那两份除外）。
- **能力缺失时**：host 半边每次请求都重新读取所需能力（带 `typeof` 守卫），组合里少一块时回一条带 code 的拒绝，
  而不是抛异常。

## 安装

先构建再安装——`lib/` 被仓库根的 `.gitignore` 忽略，不入库：

```sh
pnpm install
pnpm run build       # esbuild → lib/index.js（Node ESM）+ lib/client.js（浏览器 CJS）
```

然后在运行中的 Harness 里任选一条：插件页**添加插件**填本目录的绝对路径；在本目录执行
`dsh plugin --profile <name> add .`；或由 agent 走 `plugin_manager` → `install_bundle`（`target` 填本目录）。
验收口径按[仓库规范](../CONTRIBUTING.md#版本与安装验证)：无 manifest 诊断，标题、描述、图标与详情文档在
中英文下都正常，【设置】里出现「会话」那一行。

浏览器半边随页面重载更新，host 半边则活到进程重启：**就地替换包之后要重启一次 DSH**，否则新 host 代码里的
改动看不到（`api.ts` 在这种情况下会回落到单条删除路由，并把差异显示成 `error.host-stale`）。

发布状态：`publishConfig.access: "public"` 已就位，但包尚未发布到 npm（版本仍在 `0.0.x`），所以根 README 的
索引状态是 `experimental`。

## 使用

- 装好后打开【设置】→「会话」：搜索、筛选、多选，然后批量归档或删除；单个会话的删除在工作区的会话列表菜单里。
- 删除**是永久性的**：没有回收站也没有撤销，子代理会话随父会话一起删除（不会单独列出，要删就删父会话）。
  为什么它算稳妥——路径只从宿主给的能力推导、并在磁盘上核验之后才动手，且一次删除只下探一层。
- 完整行为、外观与安装后确认步骤见 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)（[English](docs/DETAIL.md)）；
  逐版本变化见 [CHANGELOG.md](CHANGELOG.md)。本页不复制这些内容。
- 一处会随宿主漂移的实现选择：【设置】导航的图标是靠匹配渲染出来的标签替换的，宿主的 CSS module 类名哈希会在
  版本之间轮换，所以升级 DSH 后请顺手确认那一条还在。

## 开发

```sh
pnpm run build       # scripts/build.mjs：两份产物 + 构建后契约自检
pnpm run check       # tsc --noEmit，对着 devDependencies 里那份 primitives 类型
pnpm run clean       # 清掉 lib/
pnpm run test        # 目前等同 scripts/build.mjs：没有独立的测试套件
```

- **产物形状有硬约束**：client 必须是一个 CJS 文件，包在
  `window.__ModuleLoader__.load({ id: '@jie2gg/dsh-plugin-session-manager', factory })` 里——这个 loader id
  **必须等于包名**，样式表的归属标签（`data-plugin`）也带同一个 id，这样一个无关插件重载时不会误摘这份样式。
  `react`、`react/jsx-runtime`、`react-dom` 与 `@deepseek-ai/dsh-client-ui-primitives` 保持成 `require` 调用，
  由平台的模块表应答；host 半边是普通 Node ESM，只有 `node:*` 保持 external。
- **构建后自检**断言这四件事：包装形状正确、primitives 被外部化、没有残留的 `@dsh-cool/*`、两条删除路由都在。
  它是 `pnpm run build` 的一部分，所以 `pnpm run test` 目前只是再构建一遍。
- **wire 契约**只有一份：`src/shared/contract.ts` 同时给两半用——失败 code 与 `Delete` / `DeleteMany` 的
  payload 形态都在那里，改协议先改它。host 侧只暴露两条同源 POST 路由（`/session-manager/api/delete` 与
  `/session-manager/api/delete-many`），请求里的路径一律不被信任：路径由宿主能力推导、在磁盘上核验后才用。

## 项目结构

```text
session-manager/
├── package.json        # bundle 清单：dsh.bundle.patch + dsh.client + engines
├── cordis.patch.yml    # bundle 入口：插入一行 Host 插件；浏览器半边由 package.json 的 dsh.client 声明发现
├── src/
│   ├── shared/         # 两半共用的 wire 契约（code + payload）
│   ├── host/           # 入口、路由、真正的删除流程、拒绝形态
│   └── client/         # 会话页、菜单删除与确认、归档、API 封装、导航图标、样式、八语词典
│       └── vendored/   # 从上游移植的样式注入与图标（无 @dsh-cool/* 运行时依赖）
├── scripts/            # esbuild 构建与清理
├── docs/               # DETAIL.md 与 DETAIL.zh.md：面向使用者的说明
├── locale/             # en / zh 展示元信息（meta.detail 指向 docs/）
├── assets/             # 界面截图：随包发布，被 docs/DETAIL*.md 引用
├── icon.svg  tsconfig.json
└── lib/                # 构建产物，不入库
```

## 相关文档

- 使用者：[docs/DETAIL.zh.md](docs/DETAIL.zh.md) · [docs/DETAIL.md](docs/DETAIL.md)
- 变更记录：[CHANGELOG.md](CHANGELOG.md)（0.0.1 的移植范围、改名与自检说明）
- 界面预览：[assets/screenshot-sessions.png](assets/screenshot-sessions.png)
- 仓库规范：[../README.md](../README.md) 的插件索引（状态与版本的权威表） ·
  [../CONTRIBUTING.md](../CONTRIBUTING.md)（目录结构、必需字段、版本语义、验收口径） ·
  [../AGENTS.md](../AGENTS.md)（agent 协作与导航约定）
- 上游机制：[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) ·
  [打包与安装插件](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)

## 许可证与致谢

Apache-2.0，全文见仓库根的 [../LICENSE](../LICENSE)。

- 本插件移植自 CoolTea 的 `dsh-cool-session`（**MIT**，© CoolTea）：host 侧的删除路由与 client 侧的会话页、
  菜单删除、归档与导航图标都按原行为迁移，内部标识统一改名成 `session-manager`，以便与上游并存。
- `src/client/vendored/` 里的样式注入与图标两份文件源自该项目的 `@dsh-cool/ui` 与 `@dsh-cool/icons`（**MIT**）。
- 宿主组件（`dsh-client-ui-primitives` 的 `Button` / `Modal` / `Menu` / `Input` 等）直接来自 DeepSeek 维护的
  DSH 项目（**MIT**），随宿主解析，不打包进本插件。
- 上述第三方材料各自适用其来源许可，本仓库的 Apache-2.0 **不改变、也不取代**它们的条款。
