# DSH 0.2.x 兼容性（当前线）

> **面向：**升级与集成者。本文说清**本插件依赖宿主的哪几处接缝、换宿主版本时要核对什么**；
> 支持范围本身只用 `engines.dsh` 表达（`>=0.2.3-alpha.3 <0.3.0`），本文不另立一套兼容性字段。
> 使用者口径的"要什么环境"在 [DETAIL.zh.md](DETAIL.zh.md) / [DETAIL.md](DETAIL.md) 的环境要求段，
> 更早的 0.1.x 双传输线时代在 [DSH-0.1.5-COMPATIBILITY.md](DSH-0.1.5-COMPATIBILITY.md)（**归档**），
> 契约细节在 [ARCHITECTURE.md](ARCHITECTURE.md) §4。

## 1. 三句话结论

1. 只有一条传输线：按 **DSH 0.2.3 的宿主接缝**实现。0.2.2-rc.2 之前那套
   `authorizeIndex` / `authenticatedUrl` / `requestRejection` 已被宿主移除，本插件不再使用它们。
2. 判定安装与启用的只有 `engines.dsh`（自 DSH 0.2.1-alpha.3 起）：范围不满足时宿主**阻塞**安装与启用
   并指名被拒的依赖，不会静默装成半可用。
3. 0.2.0 – 0.2.2-rc.1 那几条线上"曾经跑通"的矩阵数据点是**历史证据**：现在的实现需要 0.2.3 才有的
   路由注册、凭据校验器与 Peer 派发，旧线上要么装不上要么起不来。

## 2. 兼容矩阵

判定列的写法与 `tests/live/live-compat-matrix.mjs` 打印的行同构，跑完可以直接回填。

| DSH 版本 | 判定 | 通过 / 总数 | 证据与说明 |
| --- | --- | --- | --- |
| `0.2.3-alpha.3` | ✅ 实测通过 | 端到端 **31/31**；真实浏览器 **58/58** | `engines.dsh` 的下界。命令 `node tests/live/auth-live-check.mjs`（一次性 CLI + profile + 真实例）与 `node tests/live/ui-cdp-check.mjs`；结果口径见 [../CHANGELOG.md](../CHANGELOG.md) 的 `0.1.0` 验收表与 [SECURITY-VERIFICATION.md](SECURITY-VERIFICATION.md) §1 |
| `>=0.2.3-alpha.3 <0.3.0` 其余版本 | ✅ 声明支持，按线实测 | 离线套件 **162/162** | 离线替身 `tests/helpers/host023.mjs` 复刻 0.2.3 的 waterfall → 路由 → 凭据准入 → 派发顺序；替身**不建模 Peer 身份**，提问应答的 `$events/result` 同主 Peer 判定只能靠 `tests/ask-answer-peer.test.mjs` 的真实 http + ws 链路锁；**升级宿主后仍要重跑一次真实例验收**，替身跟不住宿主内部顺序的变化 |
| `0.2.0` / `0.2.1` / `0.2.2-rc.1` | ⚠️ 历史证据，现不支持 | 当时 38 项（上游 `live-020-check.mjs`） | 这几行是上游 0.7.0 线的记录，保留作为**端点面与威胁模型**的证据；按现在的接缝它们装不上或起不来（见 §1） |
| `0.1.x` | ❌ | — | 双传输线时代；见 [DSH-0.1.5-COMPATIBILITY.md](DSH-0.1.5-COMPATIBILITY.md)（归档） |

**判读口径**：中间版本里"宿主根本没有的端点"返回 404 属于**能力收窄**，不是回归；真正的回归是
本该 403 的可达、或本该被裁的响应漏出来。矩阵脚本对这两种情况的区分是 `✅ compatible` 与 `⚠️ 能力收窄`。

## 3. 相符性的硬前置

| 前置 | 需要的宿主能力 | 缺失后果 |
| --- | --- | --- |
| 路由注册 | `webServer.register({kind:'prefix', path:'/auth', auth:'anonymous'})` | 登录页无处可挂，只留占位路由 503 |
| 闸门挂载点 | `webserver/request` 与 `webserver/upgrade` 两个 waterfall；**升级是五元签名**（宿主先准入，再把 `admittedPeer` 与 `next` 一起给监听器） | 签名少一个参数就会把 peer 当 `next` 传下去，表现为 mux「closed early」（0.2.3-alpha.3 实测踩过） |
| 进程内派发 | `connection.createSharedFetchHandler('/api')` | 无法裁决与投影，`/api` 一律 503 |
| 准入凭据 | `connection.authentication.register(...)` + `connection.createPeer` | 宿主路由默认 `auth: 'required'` 无人应答 → 面板整体不可达 |
| 持久化 | `credentials`（`readRaw` / `writeRaw` / `modifyRecord`，可选 `listRecords` / `deleteRecord`）与 `fs`（`resolve` / `writeText` / `processPath`） | 缺 credentials：用户与会话只在内存、重启即丢；缺删除接缝：更名迁移整段不搬，读路径继续认旧名 |
| 模型路由 | `llm` 服务的 `registerConfigurableProviders` + 宿主包里导出的 `registerDeepSeekProvider` / `plainOptions` / `resolveAdapterOptions` / `catalogModelInfo`，以及 `@deepseek-ai/dsh-launch-environment` 的 `launchEnvironmentOf` | 任一缺失 → 自有 Key 无法接入（配置仍在，调用被阻断） |
| 客户端模块表 | `slots` 与 `locale` 两个宿主客户端包（`dsh.client.inject` 已声明） | 设置页注册不上；有界重试 40 次后明确报错，不静默缺页 |

## 4. 怎么测一个矩阵数据点（可复现）

```sh
# 1) 一次性实例端到端（自己装 CLI、自己建 profile、跑完清理）
node tests/live/auth-live-check.mjs --port 3231 --version 0.2.3-alpha.3

# 2) 多版本矩阵（同一套断言逐版本跑，行式结果可回填本文 §2）
node tests/live/live-compat-matrix.mjs 0.2.3-alpha.3
node tests/live/live-compat-matrix.mjs            # 注意：不带参数时用的是上游时代的默认版本表（0.1.7 / 0.1.6 / 0.1.5）

# 3) 真实浏览器界面核对（需要本机 Chrome，走 CDP，不装 puppeteer）
node tests/live/ui-cdp-check.mjs --out artifacts/<版本>
```

`live-compat-matrix.mjs` 的结果同时打印到 stdout 并写 `matrix-result.json`（未跟踪），
**由人判断哪几条属于能力收窄**再回填 §2；脚本自己不写文档。产物一律落 `artifacts/<版本>/`
（口径见仓库 [CONTRIBUTING.md](../../CONTRIBUTING.md#交付产物与目录卫生)）。

## 5. 升级宿主时要核对的东西

1. `engines.dsh` 是否覆盖新版本；**推荐**按当前实测通过的那条线收紧上界，不要凭猜测放宽。
2. 离线门禁先跑：`npm run check` + `npm test`（替身能抓出接缝签名与判定顺序的变化）。
3. 再跑一次 §4 的真实例：新宿主可能新增端点（普通用户默认拒绝，属预期）、也可能改响应形状
   （投影失败会变 502 而不是漏过滤）。
4. 宿主若新增**普通用户确实需要**的能力，放开方式是 `uiAuth.registerPolicy()` 逐条登记，
   契约与约束见 [ARCHITECTURE.md](ARCHITECTURE.md) §4.2；同时更新
   [SECURITY.md](SECURITY.md) §6 的白名单与 [SECURITY-VERIFICATION.md](SECURITY-VERIFICATION.md) §4 的分类映射。
5. 客户端侧核对 `dsh.client.inject` 列的两个宿主包名是否仍存在、名字是否变过；变过就是设置页注册不上。
6. 界面与中英文：`node tests/live/ui-cdp-check.mjs` 的 43 条设置页断言会替你抓字号、溢出与文案。

## 6. 已知边界（与版本相关）

- 本插件只在 **Web 面板**出现（`dsh.client.platform: web`）：CLI / TUI 里没有它，也就没有登录态可用。
- Node 要求 `^22.19.0 || >=24.0.0`：私有配置的信封加密走 WebCrypto，缺 `crypto.subtle` 时直接报错，
  不降级成明文暂存（[RBAC-MODEL-PROFILES.md](RBAC-MODEL-PROFILES.md) 附录 A.5 第 6 条）。
- 通行密钥受浏览器约束（安全上下文 + RP ID 规则），与宿主版本无关：见
  [DETAIL.zh.md](DETAIL.zh.md) 的地址要求一节。
- `tests/live/` 里除 `auth-live-check.mjs` / `ui-cdp-check.mjs` / `live-mux-leak.mjs` /
  `live-im-envelope-check.mjs` 之外的脚本是从上游带来的，面向更早的 DSH 版本与 puppeteer，
  **未接入本仓门禁**（口径见 [../README.md](../README.md) 的「开发」一节）。
