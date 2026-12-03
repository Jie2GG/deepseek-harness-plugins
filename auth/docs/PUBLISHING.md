# 发布与维护（上游流程归档）

> **面向：**维护者。**归档件**：本文描述的是**上游仓库** `0QwQ0/dsh-ui-auth` 的发布流程——
> workflow 文件、脚本名与 npm scope 都指向上游。本仓库目前**没有 `.github/`**，
> 所以这里只作历史参照，别照着它找 CI。

## 上游那套（归档口径）

- 上游用 GitHub Actions 在打 Tag 时自动发布到 npm，前置是一次性的 registry 凭据配置；
  漏发时有手动补发布的入口。
- 上游的发版步骤里带"文档维护"一节（CHANGELOG、详情文档、兼容矩阵同步）。
- 上游还在 README 里挂过 DSH STORE 的上架合规声明，其证据见
  [STORE-EVIDENCE.md](STORE-EVIDENCE.md)（同为归档）。

## 本仓库真正怎么发布（以规范为唯一权威）

1. 日常开发与修 Bug **不递增版本号**，改动累计写进 [../CHANGELOG.md](../CHANGELOG.md) 的 `Unreleased`。
2. 定版、打 Tag、发布 npm **必须用户明确授权**；版本号遵循 SemVer，标记一次正式交付。
3. 发布前核对 `files` 与 `publishConfig`，跑完八步门禁（打包清单、装到没装过的 profile、
   卸载清理、关键功能回归），产物落 `auth/artifacts/<版本>/`。
4. 细则见仓库 [CONTRIBUTING.md](../../CONTRIBUTING.md#版本管理) 与
   [「版本与安装验证」](../../CONTRIBUTING.md#版本与安装验证)——**这两节是本仓发布的权威**，
   与本文冲突时以它们为准。

当前状态：`publishConfig.access=public` 已就位，包**尚未上架 npm**，所以索引状态仍是
`experimental`（判定门槛见 [CONTRIBUTING.md](../../CONTRIBUTING.md#插件状态取值)）。
