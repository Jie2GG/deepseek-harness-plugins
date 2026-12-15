# AGENTS.md

Jie2GG 的 DeepSeek Harness（DSH）插件集合仓库：**一个顶层目录 = 一个独立插件**。
新增或修改插件前先读 [CONTRIBUTING.md](CONTRIBUTING.md)——它是插件结构、必需字段、依赖、
版本、代码地图、测试与交付的唯一权威；本文件只承载导航与少量常设规则，不复述细节。

## 仓库地图

- [README.md](README.md) 的「插件索引」是全仓权威地图：每个插件必须登记
  （插件 | 主要功能 | 状态 | 版本 | DSH 兼容范围 | 详细文档），新增、改名、弃用都在同一
  commit 同步本表；状态枚举定义见 [CONTRIBUTING.md](CONTRIBUTING.md#插件状态取值)。
- `<短名>/`——插件目录：开发入口是 `<短名>/README.md`，结构与字段规范见 CONTRIBUTING.md 对应小节。
- `<短名>/CODEMAP.md` 与 `<短名>/docs/codemap/`——**AI 专用**代码地图：唯一读者是 agent，
  不面向人类阅读，也不替代源码（`docs/ARCHITECTURE.md`、`README.md` 才是给人读的文档）。
- `.agents/worktrees/`——harness 管理的 Git 工作树池，不属于插件内容，已被 git 忽略。
- `scripts/check-repo-docs.mjs`——仓库级文档检查（除隐藏目录外，根 `scripts/` 是唯一不是插件的顶层目录）：
  动过根目录文档或插件索引就跑 `node scripts/check-repo-docs.mjs`，它核对索引字段与 README 表头一致、
  登记目录真实存在、相对链接与锚点有效、`CLAUDE.md` 仍是符号链接。根 `.editorconfig` 定行尾与缩进
  （LF / 2 空格，另为 `.md`、`.patch` 与二进制素材开了例外，按它自身注释执行），Markdown 格式检查
  跑 `npx markdownlint-cli2`（配置 `.markdownlint-cli2.jsonc`）。
- `scripts/dsh-test-env.mjs`——测试环境的生命周期（起停与装拆），边界与判据见
  [CONTRIBUTING.md](CONTRIBUTING.md#测试环境)。

## 常设规则

- 插件之间不共享 workspace、不互相依赖：每个目录可独立安装、发版、删除；不 import 兄弟目录。
- 改插件代码前先读 `<短名>/CODEMAP.md` 定位；该插件没有地图时，改读 `<短名>/README.md` 的「项目结构」
  一节并列出真实源码目录核对。定位之后**必须打开源码阅读**，不得只凭地图或文档改代码；入口、模块、
  调用链、数据流、状态或生命周期变了就同步更新受影响的地图（流程见 CONTRIBUTING.md「代码地图」）。
- 版本：正式版本号遵循 SemVer，它标记一次正式交付而不是 agent 改了几轮；日常开发与修 Bug
  **不递增版本号**，变更累计写进 CHANGELOG 的 `Unreleased`；定版、打 Tag、发布须用户明确授权
  （细则见 CONTRIBUTING.md「版本管理」）。
- 安装与验收有两条等价入口（均以 CONTRIBUTING.md「版本与安装验证」为权威，装到**没装过本插件**的 profile）：
  **UI / Agent 工具**——DSH 插件页「添加插件」填插件目录绝对路径，会话里即 `plugin_manager` →
  `install_bundle`（target 传同一路径）；**CLI**——仓库根 `dsh plugin --profile <name> add ./<短名>`。
  卸载对应 `plugin_manager` → `remove_bundle` 或 `dsh plugin --profile <name> remove <包名>`。
  无 manifest 诊断、中英文文案均正常才算可用。
- 真机验收只用测试环境（三路径由 `DSH_TEST_CHECKOUT` / `DSH_TEST_HOME` / `DSH_TEST_STATE` 指定，默认收敛到
  本机 Linux：本体 `/data/bin/deepseek-harness`、home `/data/data/home-test`、脚本状态进仓库 `.test-env/`），
  **不得越界**碰开发者自己的 DSH（本机是 `/data/data/home`，会话级 `DSH_HOME` 正指向它）；起停与装拆走根
  `scripts/dsh-test-env.mjs`（跨平台：Windows `taskkill`、POSIX 打整个进程组），细则见 [CONTRIBUTING.md](CONTRIBUTING.md#测试环境)。
- 改完代码顺手核对本次变更是否波及 README.md、CONTRIBUTING.md、该插件 README 与 `docs/`、`CODEMAP.md`、
  CHANGELOG、`locale/*.json`：**只更新实际受影响的那几份**，不为形式完整改无关文件（时机与口径见
  CONTRIBUTING.md「代码地图」「AI 代码编写规则」「版本管理」）。
- commit 前缀：插件目录改动用 `<短名>: <摘要>`，仓库级改动用 `chore:`；提交不改版本号
  （规则见 CONTRIBUTING.md「新增插件流程」）。
- 交付产物（版本报告、diff 导出、pack 的 tgz、检查截图）放 `<短名>/artifacts/<版本>/`，已被 git
  忽略；不散放插件目录或仓库根（细节见 CONTRIBUTING.md「交付产物与目录卫生」）。
- `CLAUDE.md` 是本文件的符号链接：只编辑 AGENTS.md，不要落成第二份普通文件。
- 保持本文件简短：细节长大就搬到权威处，这里只留一行链接。
