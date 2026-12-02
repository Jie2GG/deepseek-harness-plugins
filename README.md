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
| [webauth](webauth/) | 给 Web 面板加登录门：用户管理与 TOTP / 通行密钥，按登录用户隔离会话、工作区与模型 API Key | `experimental` | `0.1.0` | `>=0.2.3-alpha.3 <0.3.0` | [使用说明](webauth/docs/DETAIL.zh.md) · [安全说明](webauth/docs/SECURITY.md) · [开发文档](webauth/README.md) · [CHANGELOG](webauth/CHANGELOG.md) |
| [session-manager](session-manager/) | 在【设置】里搜索、筛选、批量归档与删除会话，并给会话菜单加「删除会话」 | `experimental` | `0.0.1` | `>=0.2.3-alpha.3 <0.3.0` | [使用说明](session-manager/docs/DETAIL.zh.md) · [开发文档](session-manager/README.md) · [CHANGELOG](session-manager/CHANGELOG.md) |

- 版本与兼容范围逐行取自各目录的 `package.json`，各插件独立计数（`session-manager` 仍在 `0.0.x`）。
- 兼容范围只用 `engines.dsh` 表达：安装与启用都按它判定，不满足就阻塞，不会静默装成半可用；
  本仓库不使用其他兼容性字段。`webauth` 与 `session-manager` 另外要求 Node `^22.19.0 || >=24.0.0`，
  `ssh` 未声明，跟随所安装的 DSH 运行时。
- 三个包**都还没发布到 npm**（`registry.npmjs.org` 查不到这三个包名），所以状态一律 `experimental`；
  哪个真上架了才改成 `stable`。想现在装，就走下面的本地目录方式。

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
`prepare`，到手缺 `lib/` 会加载失败——请先自己构建；**按 npm 包名安装**要等各插件真正上架之后才可用。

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
- [0QwQ0/dsh-ui-auth](https://github.com/0QwQ0/dsh-ui-auth)（MIT）——`webauth` 由它 v0.7.2 移植而来，传输层按 DSH 0.2.3 重写；
  上游版本历史归档在 [`webauth/docs/UPSTREAM-CHANGELOG.md`](webauth/docs/UPSTREAM-CHANGELOG.md)。
- CoolTea 的 `dsh-cool-session`（MIT）——`session-manager` 是它的忠实移植，其 UI 与图标依赖已 vendored 进插件。

## 许可证

本仓库以 [Apache-2.0](LICENSE) 许可，全文见 [LICENSE](LICENSE)。

`webauth` 与 `session-manager` 含 MIT 许可上游项目的移植与 vendored 代码（包括宿主登录页的鲸鱼图集），`ssh`
也 vendored 了宿主的一份分段控件：**这些部分各自适用其来源材料的许可，本仓库的 Apache-2.0 不改变、也不取代
它们的条款。**逐项来源与归属写在对应插件的 README 与 `docs/` 里；上游许可以其各自项目的 LICENSE 与文档为据，
本页不代为重新解释或担保。
