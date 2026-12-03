# 文档导航（按角色）

> **面向：**所有读者。先在下表找到你的角色，再读对应那一份——不必从头读全部。
> 本目录的文档**按读者角色组织**，不是按功能模块组织；AI 专用代码地图在上一级的
> [CODEMAP.md](../CODEMAP.md)，它与本目录互不复制内容（分工见仓库
> [CONTRIBUTING.md](../../CONTRIBUTING.md#与人类文档分离)）。

## 你是谁，先读哪份

| 角色 | 先读 | 再读 | 不必读 |
| --- | --- | --- | --- |
| 准备用的人（面板使用者） | [DETAIL.zh.md](DETAIL.zh.md) | [OPERATIONS.md](OPERATIONS.md) §2 环境变量 | ARCHITECTURE、RBAC、兼容性 |
| 部署与运维（跑面板的人） | [OPERATIONS.md](OPERATIONS.md) | [DETAIL.zh.md](DETAIL.zh.md) 的「安装与卸载」、[DSH-0.2.0-COMPATIBILITY.md](DSH-0.2.0-COMPATIBILITY.md) | 上游归档 |
| 关心安全的人 | [SECURITY.md](SECURITY.md) | [SECURITY-VERIFICATION.md](SECURITY-VERIFICATION.md)（逐项证据）、[RBAC-MODEL-PROFILES.md](RBAC-MODEL-PROFILES.md)（密钥不变量） | 上游归档 |
| 改代码的开发者 | [../README.md](../README.md)（环境、命令、结构） | [ARCHITECTURE.md](ARCHITECTURE.md)（对外契约与接缝） | 兼容性历史归档 |
| 接手的 AI Agent | [../CODEMAP.md](../CODEMAP.md)（定位与影响面） | 本目录按需：契约在 ARCHITECTURE §4，白名单在 SECURITY §6 | 人类长篇叙述 |
| 关注进度与后续 | [ROADMAP.md](ROADMAP.md) | [../CHANGELOG.md](../CHANGELOG.md) 的 `Unreleased` | 上游归档 |
| 上架与发布 | [../CHANGELOG.md](../CHANGELOG.md) + 仓库 [CONTRIBUTING.md](../../CONTRIBUTING.md#版本与安装验证) | [STORE-EVIDENCE.md](STORE-EVIDENCE.md)、[PUBLISHING.md](PUBLISHING.md)（两份都按归档读） | — |

## 全部文档一览

| 文档 | 面向 | 口径 | 一句话 |
| --- | --- | --- | --- |
| [INDEX.md](INDEX.md) | 所有读者 | 现势 | 本页：按角色导航与登记 |
| [DETAIL.zh.md](DETAIL.zh.md) · [DETAIL.md](DETAIL.md) | 使用者 / 部署者 | 现势 | DSH 插件详情页正文（中英各一份，逐段同步） |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 开发者 / 集成者 | 现势 | 两个半边怎么分层、一次请求怎么被裁决、对外契约（HTTP 面、32 个 RPC、`uiAuth` 接缝） |
| [SECURITY.md](SECURITY.md) | 安全审计 / 安全决策 | 现势 | 信任边界、威胁模型、加密与密钥、权限矩阵、普通用户端点面白名单、残余风险 |
| [SECURITY-VERIFICATION.md](SECURITY-VERIFICATION.md) | 审计员的证据附卷 | 现势 | 离线安全套件的逐项结果（§2 由脚本生成）与复现命令 |
| [OPERATIONS.md](OPERATIONS.md) | 部署者 / 运维 | 现势 | 部署前检查、环境变量、状态文件与备份恢复、卸载清理、升级与回滚、排障 |
| [RBAC-MODEL-PROFILES.md](RBAC-MODEL-PROFILES.md) | 设计与评审 | 现势 | 按用户的模型与 API Key：术语、权限矩阵、必须由测试固化的不变量、密钥托管 |
| [DSH-0.2.0-COMPATIBILITY.md](DSH-0.2.0-COMPATIBILITY.md) | 升级与集成者 | 现势 | 当前线（DSH 0.2.x）依赖哪些宿主接缝、怎么测一个矩阵数据点 |
| [ROADMAP.md](ROADMAP.md) | 关注进度者 | 现势 | 已完成 / 未完成 / 已知边界，以及下一批要动的东西 |
| [DSH-0.1.5-COMPATIBILITY.md](DSH-0.1.5-COMPATIBILITY.md) | 检索历史者 | **归档** | 上游双传输线时代（0.1.x）的兼容面，已被 0.2.x 线取代 |
| [PUBLISHING.md](PUBLISHING.md) | 维护者 | **归档** | 上游仓库的 GitHub Actions 发布流程；本仓库没有 `.github/` |
| [STORE-EVIDENCE.md](STORE-EVIDENCE.md) | DSH STORE 审核员 | **归档** | 上游那次上架整改的证据与声明；本仓验收口径以 CONTRIBUTING 的八步门禁为准 |
| [UPSTREAM-CHANGELOG.md](UPSTREAM-CHANGELOG.md) | 所有用户（升级前） | **归档** | 上游 `dsh-ui-auth` 的版本历史（0.1.0 → 0.7.2），移植进本仓时的来源记录 |

## 文档写作约定

- **每份文档开头一行标明「面向」谁**；读者不在这份文档的范围里，就一行指向对的那份，不复述。
- **口径分两种**：*现势* = 以已实现代码为准，改行为必须同轮改文档；*归档* = 记录当时的上游事实，
  正文不因本仓改动而重写，只标归档口径。
- **数字与阈值以代码为准**，并在 [../README.md](../README.md) 的「限制与阈值」表里留出处（符号名 / 文件）。
  改一个数字要同轮改这三处：代码、该表、涉及它的文档。
- **两份 DETAIL 逐段同步**：中文与英文同结构、同数字，差异只允许出现在语言本身。
- **AI 地图与本目录互不复制**：符号级定位与调用链进 [../CODEMAP.md](../CODEMAP.md)（及其
  `docs/codemap/`），原理与取舍留在这里；AI 需要人类文档里的信息时，在地图里回指原文。
- **详情文档的配图**放 `../assets/`，用相对文档的路径（`../assets/xxx.png`）引用，并确保
  `package.json` 的 `files` 覆盖 `assets`——漏了它本地看着正常，`npm pack` 装出去就是空洞
  （由 `node scripts/check-manifest.mjs` 断言）。
- **新增文档必须在同一改动里登记进上面的「全部文档一览」**；不登记就视为缺文档。
