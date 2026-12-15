# DeepSeek Harness Plugins

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue)](LICENSE)

[Jie2GG](https://github.com/Jie2GG) 维护的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）社区插件集合。
仓库根下的**每个顶层目录就是一个独立插件**（DSH 把这种可安装单元叫组合包 / bundle）：目录自带完整的
`package.json`、`cordis.patch.yml`、图标、双语元信息与文档，可以单独安装、单独发版、单独删除；
插件之间不共享 workspace，也不互相依赖。

## 插件索引

本页索引是全仓**权威插件地图**：新增、改名、弃用都要在同一 commit 同步到这里。状态取值只有
`stable` / `experimental` / `deprecated`，定义见 [CONTRIBUTING.md](CONTRIBUTING.md#插件状态取值)。

| 插件 | 主要功能 | 状态 | 版本 | DSH 兼容范围 | 详细文档 |
| --- | --- | --- | --- | --- | --- |
| [ssh](ssh/) | 管理具名 SSH 目标与凭据，让会话经 `ssh_client` 远程执行命令、读写与搬运文件 | `experimental` | `0.1.0` | `>=0.2.2-rc.1 <0.3.0` | [使用说明](ssh/docs/DETAIL.zh.md) · [开发文档](ssh/README.md) · [CHANGELOG](ssh/CHANGELOG.md) |
| [auth](auth/) | 给 Web 面板加登录门：用户管理与 TOTP / 通行密钥，按登录用户隔离会话、工作区与模型 API Key（中文名「认证」，曾用名 webauth） | `stable` | `0.1.2` | `>=0.2.3-alpha.3 <0.3.0` | [使用说明](auth/docs/DETAIL.zh.md) · [安全说明](auth/docs/SECURITY.md) · [开发文档](auth/README.md) · [CHANGELOG](auth/CHANGELOG.md) |
| [session-expand](session-expand/) | 编辑已经发出去的用户消息：改后的内容顶替原消息的位置，它之后的内容退出当前有效会话，模型从新内容重新回答；会话「…」菜单里还能删掉不要的会话（宿主没有删除会话的动词，插件按宿主给的线索自己删盘；连这个窗口正开着的会话也能一键删——退场那一步是用户授权只借一处的宿主内部能力，送不走才整单拒并说明原因；连带删走的只有它自己派出去的子智能体会话，从它分叉出去的会话不受影响）；设置页里另有一节「会话管理」，做成一张会话台账：搜索框加两颗下拉（工作区 / 会话状态）、四列表格（表头全选、每行两行文字「名字 + 工作区名 · 日期」、状态一格三档上色、归档与删除两枚文字按钮），勾几条就逐条串行删几条（删除用的还是同一套实现，不新造批处理动词）；`/compact` 也不再怕关浏览器——命令当场收口，这一趟留在 DSH 手里跑完（顶掉宿主那条命令但一行都不重写它的实现，只换掉递给它的取消信号）（中文名「会话增强」，英文名 Session Expand；短名不取 `session` 是因为宿主基础包已有同名插件行，即会话存储本体） | `stable` | `0.0.2` | `^0.3.0-rc.2` | [使用说明](session-expand/docs/DETAIL.zh.md) · [开发文档](session-expand/README.md) · [CHANGELOG](session-expand/CHANGELOG.md) |
| [model-expand](model-expand/) | 给模型层做增强：第一项功能是把**整个进程**里 fetch 的两个 HTTP 计时器抬起来（默认各 30 分钟），慢模型想到五分以上不再被 Node 默认的 300 秒墙砍断（`UND_ERR_HEADERS_TIMEOUT` / `UND_ERR_BODY_TIMEOUT`）；做法是在宿主那份按 `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` 逐请求选路的全局 dispatcher 外面**只包一层**补超时——请求自己写过的不改，选路与连接还是宿主的，设了 `NODE_USE_ENV_PROXY` 才改用 undici 的代理 agent；代价说清：进程级生效，走全局 dispatcher 的 fetch 全变宽松（模型调用、网页搜索、HTTP 的 MCP、云服务；`web_fetch` 不受影响），真死掉的连接也要等够配置里的时间才被发现，等 DSH 自己开放这两个超时就该撤掉这层；**配置入口在「设置 → 模型」页里**——提供商列表与「添加模型提供商」之下那一行「请求超时」**只有一个框**：填一个数**一次写进四处**——本插件的 `headersTimeoutMs` / `bodyTimeoutMs`，加上每个自定义提供商的 `timeoutMs` 与 `streamIdleTimeoutMs`（响应头 ↔ `timeoutMs`、响应体 ↔ `streamIdleTimeoutMs`，按语义配对；提供商的 baseURL、模型表、密钥引用一个都不碰），走宿主自己的配置通路（`configForms` → `remote.settings` → profile patch，两个命名空间各一次原子写），**保存当场生效、不用重启**；留空或写 `0` 就是"没填"，四处一起清掉覆盖、各自回默认（提供商的 `streamIdleTimeoutMs` 不收 0，所以 0 只能按清除处理）；框下方列出会被碰到的提供商，保存后界面会说结果，带护栏那次被拒会自动补发一次；提供商那一笔写在浏览器半区而不是宿主半区——配置变更事件在宿主的 HMR 事务里，事务里再写别人的配置会被判 `HMR transactions cannot be nested`，代价是**手改 patch 不会扇到提供商**，只改本插件自己那两项；两个键被手写 patch 写成不同值时框里显响应头那个、提示行把两个现值都念出来；装上之后插件页那一行不再自动生成同一份表单（宿主半区调 `settings.configure({ auto: false })`），配置只剩这一个来路，直接改 `cordis.patch.yml` 一样有效；两个字段必须带 `.volatile()`，否则宿主不把它们算进可编辑的配置文档、界面那一行永远不会出现；激活与每次生效都往控制台转一行「headers … ms, body … ms」（DSH 不把插件日志打到控制台，这一行靠插件自带的 exporter，只转自己那几行）；不写盘、不存凭据，停用即归还 dispatcher、那一行连同样式整体消失（中文名「模型增强」，英文名 Model Expand；机制移植自上游 `dsh-fetch-timeouts` v0.1.1，MIT；行 id 用 `model-expand` 而非上游的 `fetch-timeouts`，两个都装会叠两层而不是互相顶掉，已与宿主 `agent-default-model` / `ui-model-selection` / `ui-settings-models` / `subagent-model-selection-settings` 那几行核对过不撞名） | `stable` | `0.0.1` | `>=0.2.3-alpha.3 <0.3.0` | [使用说明](model-expand/docs/DETAIL.zh.md) · [开发文档](model-expand/README.md) · [CHANGELOG](model-expand/CHANGELOG.md) |

- 版本与兼容范围逐行取自各目录的 `package.json`，各插件独立计数。
- 兼容范围只用 `engines.dsh` 表达：安装与启用都按它判定，不满足就阻塞，不会静默装成半可用；
  本仓库不使用其他兼容性字段。`auth` 另外要求 Node `^22.19.0 || >=24.0.0`，
  `ssh` 未声明，跟随所安装的 DSH 运行时。
- `session-expand` **已上架 npm**（`@jie2gg/dsh-plugin-session-expand` 当前 `0.0.2`，首发 `0.0.1`；`0.0.2` 是面向 DSH 0.3 的兼容修复，2026-12-16；registry 上的
  `dist.shasum` 与本地 `npm pack` 逐字节一致），按「已上架并正常维护才算 `stable`」这条门槛，索引里
  它的状态改记 `stable`。`auth` 同样**已上架 npm**（首发 `@jie2gg/dsh-plugin-auth@0.1.1`，2026-12-11，
  当时本地 tgz 的 sha1 与 registry 的 `dist.shasum` 逐字一致；当前发布版本 `0.1.2`，2026-12-15），
  状态一并改记 `stable`。`ssh` 与新登记的 `model-expand`
  在 npm 注册表里还查不到，状态保持 `experimental`，要装就走下面的本地目录方式。

## Quick Start

`lib/` 不入库，所以拿到源码要先构建，再按目录安装：

```sh
git clone https://github.com/Jie2GG/deepseek-harness-plugins.git
cd deepseek-harness-plugins/ssh        # 换成你要装的插件目录
pnpm install
pnpm run build
```

然后在 DSH 的**插件**页点**添加插件**，填这个目录的绝对路径，装完在对应行上启用。等价的命令行写法是在该目录里执行
`dsh plugin --profile <name> add .`（需要 `dsh` 与 `pnpm` 都在 `PATH` 上）；机制见上游
[打包与安装插件](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)。

两条限制：**按 git 地址安装**只会拉到源码，而本仓库的插件只声明了 `prepack`、没有 pnpm 在 git 安装后运行的
`prepare`，到手缺 `lib/` 会加载失败——请先自己构建；**按 npm 包名安装**只有已经上架的两个可用：
`@jie2gg/dsh-plugin-session-expand`（`0.0.2`）与 `@jie2gg/dsh-plugin-auth`（`0.1.2`），ssh 与新登记的
model-expand 还没发布，仍旧只能按上面的本地目录方式装。

## 阅读入口

- **普通用户**：看上面的「插件索引」挑插件，按 [Quick Start](#quick-start) 装起来，具体用法读索引行里的
  `docs/DETAIL.zh.md`（DSH 插件详情页显示的就是它）。
- **插件开发者**：先读 [CONTRIBUTING.md](CONTRIBUTING.md) 开头的[目录](CONTRIBUTING.md#目录)与「快速开始」
  路线，再读该插件的 `README.md`；改代码前先读它的 `CODEMAP.md`（没有就读 README 的「项目结构」一节并核对源码目录）。
- **AI Agent**：先读 [AGENTS.md](AGENTS.md)（`CLAUDE.md` 是它的符号链接），再按任务读
  [CONTRIBUTING.md](CONTRIBUTING.md) 与插件目录下的 `CODEMAP.md`，定位后打开真实源码核对。

## 文档导航

| 你想做什么 | 去哪读 |
| --- | --- |
| 看有哪些插件、各自状态与兼容性 | 本 README 的「插件索引」 |
| 把插件装起来试跑 | 本 README 的「Quick Start」 |
| 使用某个插件（面向使用者） | 索引「详细文档」列里的 `docs/DETAIL.zh.md`——DSH 插件详情页显示的就是它 |
| 改某个插件的代码（面向开发者） | 该插件 `README.md`；该插件若有 `CODEMAP.md` 与 `docs/codemap/`（AI 专用代码地图）先读它们 |
| 新增、修改或发布插件 | [CONTRIBUTING.md](CONTRIBUTING.md)：开头「快速开始」按任务类型给出必读章节 |
| 作为 AI Agent 接手本仓库 | [AGENTS.md](AGENTS.md)（`CLAUDE.md` 是它的符号链接） |
| 在测试环境里跑验收（装、起、停、卸） | `node scripts/dsh-test-env.mjs help`；两个路径的边界与「算不算装上」的判据见 [CONTRIBUTING.md](CONTRIBUTING.md#测试环境) |
| 核对根目录文档有没有过时 | `node scripts/check-repo-docs.mjs`（索引字段、链接与符号链接一致性）；Markdown 格式检查：`npx markdownlint-cli2`（配置见 `.markdownlint-cli2.jsonc`，仓库不装依赖，首次由 npx 临时取包） |

## 开发约定

- 一个顶层目录 = 一个独立插件：目录名即短名，包名 `@jie2gg/dsh-plugin-<短名>`，各自拥有独立的依赖、版本线与
  发布生命周期，不 import 兄弟目录。
- 新增、改名、弃用插件必须在**同一 commit** 同步本页索引，状态按
  [CONTRIBUTING.md](CONTRIBUTING.md#插件状态取值)判定；目录结构、必需字段、版本与验收细则都以该文件为
  唯一权威，本页不重述。
- AI agent 协作与仓库导航约定见 [AGENTS.md](AGENTS.md)。

## 致谢

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DeepSeek 维护，其自身 LICENSE 为 MIT）——宿主项目。
- [0QwQ0/dsh-ui-auth](https://github.com/0QwQ0/dsh-ui-auth)（MIT）——`auth` 由它 v0.7.2 移植而来，传输层按 DSH 0.2.3 重写；
  上游版本历史归档在 [`auth/docs/UPSTREAM-CHANGELOG.md`](auth/docs/UPSTREAM-CHANGELOG.md)。

## 许可证

本仓库以 [Apache-2.0](LICENSE) 许可，全文见 [LICENSE](LICENSE)。

`auth` 含 MIT 许可上游项目的移植与 vendored 代码（包括宿主登录页的鲸鱼图集），`ssh` 也 vendored
了宿主的一份分段控件：**这些部分各自适用其来源材料的许可，本仓库的 Apache-2.0 不改变、也不取代
它们的条款。**逐项来源与归属写在对应插件的 README 与 `docs/` 里；上游许可以其各自项目的 LICENSE 与文档为据，
本页不代为重新解释或担保。
