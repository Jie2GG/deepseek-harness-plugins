# DSH STORE 证据与声明（归档）

> **面向：**DSH STORE 审核员。**归档件**：本文记录的是**上游 `dsh-ui-auth` 0.6.4** 那次
> STORE Catalog 自动检查（`catalog-blocked`）的作者侧整改证据与声明。它**不是**安全审计，
> 也不代表本仓当前的验收结果。

## 这份归档里有什么

- 兼容性与依赖声明（当时的 `engines`、Node 范围，以及当时用作备注的 `dsh.compatibility` 字段）。
- 一次性 profile 的安装 / 配置合成 / 冷启动 / 卸载与隔离核对记录，含 0.1.5-rc.1 与 0.2.x 两组实例。
- 权限声明、外部服务清单、失败边界（failure bounds）与面向使用者的已知边界。
- 逐版本追加的验证汇总（0.7.0 线的 WP 验收）。

## 读它时必须知道的三点

1. **`dsh.compatibility` 已经从本仓的 manifest 里删掉了**：DSH 判定兼容性只读 `engines.dsh`，
   那个字段从不被宿主读取。归档正文里出现这个名字属当时写法，
   见 [CONTRIBUTING.md](../../CONTRIBUTING.md#dsh-版本兼容) 的明确说明。
2. **文中的版本号与 DSH 版本线（0.6.4 / 0.1.5-rc.1 / 0.2.0）都是上游的**，与本仓的 `0.0.x` → `0.1.0`
   版本线不同源，不要拿它对表。
3. **本仓的验收口径是八步门禁**（静态检查、类型与测试、构建、`npm pack --dry-run`、独立 profile
   安装加载、Web UI 中英文核对、卸载与资源清理、关键功能回归），逐条结果记在
   [SECURITY-VERIFICATION.md](SECURITY-VERIFICATION.md) §1 与 [../CHANGELOG.md](../CHANGELOG.md)
   的版本验收表里；细则见 [CONTRIBUTING.md](../../CONTRIBUTING.md#版本与安装验证)。

想引用"装到干净 profile、无 manifest 诊断、卸载后残留是什么"这类事实，读
[OPERATIONS.md](OPERATIONS.md) §3 与 §5——那是本仓当前维护的版本。
