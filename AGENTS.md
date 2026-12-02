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

## 常设规则

- 插件之间不共享 workspace、不互相依赖：每个目录可独立安装、发版、删除；不 import 兄弟目录。
- 改插件代码前按代码地图定位，再打开源码核对（不得只凭地图改）；入口、模块、调用链、数据流、
  状态或生命周期变了就同步更新受影响的地图（流程见 CONTRIBUTING.md「代码地图」）。
- 版本：正式版本号遵循 SemVer，它标记一次正式交付而不是 agent 改了几轮；日常开发与修 Bug
  **不递增版本号**，变更累计写进 CHANGELOG 的 `Unreleased`；定版、打 Tag、发布须用户明确授权
  （细则见 CONTRIBUTING.md「版本管理」）。
- 验收走 `plugin_manager` → `install_bundle`：以插件目录绝对路径安装到干净 profile，无 manifest
  诊断、中英文文案均正常才算可用（八步门禁见 CONTRIBUTING.md「版本与安装验证」）。
- commit 前缀：插件目录改动用 `<短名>: <摘要>`，仓库级改动用 `chore:`；提交不改版本号
  （规则见 CONTRIBUTING.md「新增插件流程」）。
- 交付产物（版本报告、diff 导出、pack 的 tgz、检查截图）放 `<短名>/artifacts/<版本>/`，已被 git
  忽略；不散放插件目录或仓库根（细节见 CONTRIBUTING.md「交付产物与目录卫生」）。
- `CLAUDE.md` 是本文件的符号链接：只编辑 AGENTS.md，不要落成第二份普通文件。
- 保持本文件简短：细节长大就搬到权威处，这里只留一行链接。
