# DSH 0.1.x 兼容性（历史归档）

> **面向：**检索历史的人。**归档件**：本文只登记"当年那条兼容线是什么、为什么没了"，
> 正文不再随本仓改动更新。现势兼容性只看 `package.json` 的 `engines.dsh`
> （`>=0.2.3-alpha.3 <0.3.0`），接缝与矩阵见 [DSH-0.2.0-COMPATIBILITY.md](DSH-0.2.0-COMPATIBILITY.md)。

## 这份归档记的是什么

上游 `dsh-ui-auth` 在 0.6.0 – 0.6.5 时代**在同一份代码里同时支持两条 Host 传输线**：
保留 0.1.1-rc.2 的旧接法（dotted 调用 / `apiProxy` 载体），新增 0.1.2+ 的现代传输（Remote 信封 +
`connection.authorizeIndex`），按能力探测自动选路，用户不配置。那时普通用户的端点面是按 0.1.5 的
`@Remote` 描述符逐个登记的——这份白名单是本插件 [SECURITY.md](SECURITY.md) §6 的前身。

## 为什么它不再是现势

- **0.7.0（上游）** 移除 legacy 传输线，只支持 DSH 0.2.0 线。
- **本仓移植时**（0.0.x → 0.1.0）传输层按 **DSH 0.2.3** 重写：上游依赖的那批宿主接缝
  （`authorizeIndex` / `authenticatedUrl` / `requestRejection`）已在 0.2.2-rc.2 被移除，
  现在的实现改为 `webServer.register` + 两个 waterfall + `connection.authentication` 凭据校验器 +
  `createSharedFetchHandler('/api')` 进程内派发。
- 因此 0.1.x 时代的数据点（"装得上、跑得通"）在当前代码里**不成立**，留着只为了查
  "某条端点为什么是这个判定"这类历史问题。

## 还想查什么的时候回来读这份

| 问题 | 现在的权威位置 |
| --- | --- |
| 普通用户能碰哪些端点、为什么 | [SECURITY.md](SECURITY.md) §6（逐项白名单） |
| 下游插件怎么放开一条端点 | [ARCHITECTURE.md](ARCHITECTURE.md) §4.2（`uiAuth` 八成员与五个 section） |
| 换宿主版本要核对什么 | [DSH-0.2.0-COMPATIBILITY.md](DSH-0.2.0-COMPATIBILITY.md) §3 与 §5 |
| 源码注释里的 `docs/DSH-0.1.5-COMPATIBILITY.md` | 指的是本节：注释里"非标准信封按管理员放行"与 `assessRelyingParty` 的地址规则，如今分别写在 [SECURITY.md](SECURITY.md) §6 与 §4 |
