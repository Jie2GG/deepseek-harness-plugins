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

当前状态：**已上架 npm**。首个上架版本是 `@jie2gg/dsh-plugin-auth@0.1.1`（2026-12-11，Git tag `auth@0.1.1`），
当前发布版本 `0.1.2`（2026-12-15，Git tag `auth@0.1.2`）。按门槛（已上架并正常维护才算 `stable`，
见 [CONTRIBUTING.md](../../CONTRIBUTING.md#插件状态取值)）根 README 的索引状态已改记 `stable`。

发布这两道关是 0.1.1 这次实测换来的，写下来免得下次再撞：

1. **2FA**：账号开了 2FA 时，网页登录换来的那种 token 直接 `npm publish` 会撞
   `403 … Two-factor authentication or granular access token with bypass 2fa enabled is required`。
   带 token 重试这一趟走成了 npm 的 **staged publish**：包名下先落一个 `0.0.0-stage`
   （描述写着 "Temporary package placeholder for staged publishing"），约两分钟后正式版本才落地、
   `latest` 才指过去，`npm stage list` 随之后清空。要一发到位用 **Automation** 类型、或勾了
   **Bypass two-factor authentication** 的 granular token。
2. **scope 要先存在**：scoped 包要求 `@jie2gg` 这个 org 已在 npm 上建好（免费 org 发公开包够用；
   org 只能在网页上建，token 打那几条建 org 的 REST 入口一律回 404）。

定版与发布之间的门禁口径不变：八步走完后才 `npm publish`，产物留 `auth/artifacts/<版本>/`
（本次是 `jie2gg-dsh-plugin-auth-0.1.1.tgz`，本地 sha1 与 registry 的 `dist.shasum` 逐字一致）。
