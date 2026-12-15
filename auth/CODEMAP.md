# CODEMAP · auth（中文名「认证」）

> **面向：**AI Agent（本文件唯一读者）。只作定位与影响面导航，**改代码前必须打开源码核对**
> （流程见仓库 [CONTRIBUTING.md](../CONTRIBUTING.md#ai-使用地图的强制流程)）。
> 给人看的说明在 [README.md](README.md) 与 [docs/INDEX.md](docs/INDEX.md)；对外契约（HTTP 面、32 个 RPC、
> `uiAuth` 接缝成员）在 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) §4，普通用户端点面白名单在
> [docs/SECURITY.md](docs/SECURITY.md) §6 —— 这三处不在本文件重复。

## 插件入口与身份

- bundle 行：`cordis.patch.yml` → `id: auth`、`name: '@jie2gg/dsh-plugin-auth'`（行 id / 短名 / 包名 /
  `repository.directory` 必须一致，由 `scripts/check-manifest.mjs` 断言）。
- Host 半边：`src/index.ts` → `export const name = 'auth'`、`inject = ['webServer','connection','connection.authentication']`、
  `apply(ctx)` → `buildStore()` → `init()`（启动序列见下）。
- 浏览器半边：`src/client.ts` → 模块 id 等于包名（`scripts/bundle-client.mjs` 自检
  `window.__ModuleLoader__.load({ id, factory })` 形状）；样式归属标记 `data-plugin-css="auth"`；
  词典注册 `localeService.register('auth', …)`，命名空间键同时是 `src/i18n.ts` 的 `DICTIONARY['auth']`。
- **曾用名 webauth**（2026-12 更名）：旧部署的数据仍可能是 `webauth/*` 记录与 `webauth-*` 文件，
  见「存储与更名迁移」。

## 运行边界（两半区）

| 半区 | 文件 | 职责 |
| --- | --- | --- |
| Host · 闸门 | `src/index.ts`、`src/modern-gateway.ts` | `webserver/request` / `webserver/upgrade` waterfall、`/auth/*` 路由与 RPC 面、会话与 Cookie、登录页渲染 |
| Host · 策略 | `src/modern-policy.ts` | 端点面放行裁决（fail-closed）、`uiAuth.registerPolicy()` 对外接缝、mux 逐帧归属 |
| Host · 数据 | `src/model-profiles.ts`、`src/profile-kek.ts`、`src/profile-service.ts`、`src/user-routes.ts` | 按 uid 分区的模型配置与信封（KDF→KEK→DEK）、每用户 provider 路由注册 |
| Host · 通行密钥 | `src/webauthn.ts` | WebAuthn 注册/断言、rpId/origin 评估、因子调和 |
| Host · 文案 | `src/i18n.ts`、`src/i18n-phrases.ts` | 中英词典与 HTML 短语替换（登录页、RPC 文案） |
| 浏览器 | `src/client.ts` | 【用户管理】/【我的账号】/【模型】设置页、二次确认闸门；改密无前置解锁门（原密码在点击「修改密码」时才校验） |
| 登录页美术 | `src/login-whale.ts`、`src/whale-browser.ts`、`vendor/breach-atlas.webp` | 从宿主 `ui-brand-official` 抽取的 PixelWhale 快照（构建输入不打包） |
| 匿名浏览器脚本 | `src/passkey-browser.ts`、`src/whale-browser.ts` | 经 `/auth/passkey/browser.js`、`/auth/whale.js` 匿名下发 |

## 启动序列（`apply()` → `init()`，src/index.ts）

`capture DSH_AUTH_DATA_DIR` → `acquireCredentials(10s)`（服务可能在 apply 之后才挂载）
→ **`migrateLegacyCredentials()`** → **`migrateLegacyStateFiles()`** → `store.load()` →
`retired-users` → `loadOwnership()` → `renameBootstrapAdmin()`（0.0.5 的 `admin`→`root`）→
`purgeShareRecords()`（0.0.4 分享下线）→ `bootstrap()` → `loadSessions()` → `state.ready = true`。

- 任一步抛错 → `state.fatal` + 保持 **fail-closed**（除 `/auth/*` 外一律 503），不降级放行。
- 宿主接缝缺一环（`webServer.register` / `createSharedFetchHandler('/api')` / `createPeer` /
  `connection.authentication.register`）→ 只挂占位路由并 fail-closed。
- 会话清理定时器与所有 waterfall / 路由登记都挂在 `ctx.effect` 上，标签一律以 `auth:` 开头（卸载即回收）。

## 存储与更名迁移（改数据路径必读）

- 凭据记录（宿主 `ctx.credentials`，键**必须恰好两段** `<scope>/<id>`）：`auth/root` 等用户记录、
  `auth/ownership`、`auth/retired-users`、`auth/invites`（0.0.3 起不再读写，仅历史）、`auth/profile-uids`、
  `auth/profile-kdf-<uid>`（该用户的 KDF 盐与迭代数）、`auth/profile-private-<uid>`、
  `auth/profile-default-<uid>`；谓词与键构造在 `model-profiles.ts`
  （`PROFILE_SCOPE` / `LEGACY_PROFILE_SCOPE` / `profileKey()` / `isLegacyShareKey()`）。
- 状态文件（`DSH_AUTH_DATA_DIR`，未设则进程 cwd）：`auth-sessions.json`（会话 token 的 SHA-256 哈希）、
  `auth-bootstrap.txt`（明文引导口令，任一用户改密后由 `removeBootstrapFiles()` 连同旧名一起删）、
  `auth-audit.jsonl`（追加写审计）、`auth-init.log`（启动 trace）。名字集中在 `STATE_FILES` /
  `LEGACY_STATE_FILES`。
- 会话 Cookie：`auth_<DSH_HOME 短哈希>`（按实例唯一，换 `DSH_HOME` 等于换实例）。
- **更名语义（不可放宽）**：`webauth/*` → `auth/*` 只在首次挂载搬一次；payload 与文件内容原样搬运，
  uid / 口令哈希 / 私有配置 AAD（`<uid>/<profileId>`）都与键名无关，所以**密文不重算**；
  新旧键内容相同则只删旧键（幂等收尾），内容不同则**两边都保留并警告**；非 `grant` 记录不搬；
  旧宿主缺 `deleteRecord` 时整段不搬，`store.load()` 与 `readRaw()` 仍按旧命名空间兜底读。
  回归锁在 `tests/namespace-migration.test.mjs`。
- 卸载**不清数据**：留 `auth/*` 记录与 `auth-*` 文件（残留的 `webauth/*` / `webauth-*` 同留），
  彻底清空口径见 [docs/OPERATIONS.md](docs/OPERATIONS.md) §3 与 §5。

## 关键流程 → 该读哪里

| 流程 | 调用链（简） | 细节文档 |
| --- | --- | --- |
| 登录闸门 | waterfall → `prepare()` → `policy.request()` → 302/401/放行 | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| 口令 / TOTP / 通行密钥登录 | `/auth/login` → `verifyPassword` → `totpVerifyCode` → `webauthn.finishAuthentication` → `createSession` | [docs/DETAIL.zh.md](docs/DETAIL.zh.md) |
| 修改密码（提交时才校验原密码） | `client.changePassword`（当前/新/确认三框直接可编辑，只做非空 + 强度 + 两次一致的完整性检查）→ `POST /auth/rpc/changePassword` → `verifyPassword(me, oldPassword)` 不符 403（该分支唯一 403 来源，客户端据此标红「当前密码」那一格）→ `passwordError(newPassword)` 不符 400 → 换哈希 + 重包裹 KEK + `invalidateSessions` | [docs/RBAC-MODEL-PROFILES.md](docs/RBAC-MODEL-PROFILES.md) INV-6、`src/index.ts` 的 `changePassword` 分支 |
| mux 逐帧隔离 | `webserver/upgrade` → 代理 → `policy.frame()`（上行订阅 / 下行裁剪，`DSH_AUTH_MUX_PROXY=0` 退避） | [docs/SECURITY.md](docs/SECURITY.md) |
| 私有 Key 解锁与重包裹 | `profileUnlock` → `KekRegistry` → `ProfileService.changePassword` → `sealUnder/openUnder` | [docs/RBAC-MODEL-PROFILES.md](docs/RBAC-MODEL-PROFILES.md) |
| 按用户模型路由 | `ctx.inject(['llm'])` → `user-routes.createDeepSeekRegistrar` → 每用户一条 provider 路由 | 同上 + `src/user-routes.ts` |
| 提问 / 审批应答（waterfall 回答） | `policy.frame()` 投递 `waterfall` 时登记 eventId，相关性另存宿主升级给的 `admittedPeer` → 客户端 POST `/api/$events/result` → `handleHttp` 严格相关性 → **以该相关性的 Peer** 经 `createSharedFetchHandler('/api')` 进程内派发；被隐藏的接收方由 `releaseWaterfall()` 代答 `next`（同一个 Peer） | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) §3、[docs/SECURITY.md](docs/SECURITY.md) §6 与 §10 |

## 测试与门禁位置

- 门禁清单：`scripts/test.mjs`（先 `npm run build`，再语法检查 + 全套离线回归，首个失败即停）。
- 离线主力：`tests/host-smoke.mjs`（闸门/用户/会话/审计/改名/清理器）、`tests/security-suite.mjs`
  （分类矩阵 162 项）、`tests/login-page-check.mjs`（登录页与 passkey 面）、`tests/namespace-migration.test.mjs`
  （更名迁移）、`tests/state-directory.test.mjs`（状态目录隔离）、`tests/ask-answer-peer.test.mjs`
  （**真实 http + ws** 驱动 mux 代理：应答必须按宿主准入的 Peer 派发、未投递过的 eventId 仍 403、
  旧宿主不给 `admittedPeer` 时退回 ownerPeer）、`tests/*profile*`、`tests/modern-*`、
  `tests/i18n.test.mjs`、`tests/whale-artwork.test.mjs`（美术快照 sha256 钉住）。
- 替身：`tests/helpers/host023.mjs` 复刻 0.2.3 宿主的 waterfall → 路由 → 凭据准入 → 派发顺序；
  假 credentials / 假 fs 就在各测试文件顶部。
  替身不建模 Peer 身份，**提问应答只能靠 `tests/ask-answer-peer.test.mjs` 那条真实链路**才锁得住。
- 真实环境（不进门禁，按风险抽跑）：`tests/live/auth-live-check.mjs`（一次性 CLI + profile + 真实例，
  环境变量 `AUTH_LIVE_PORT` / `AUTH_LIVE_ROOT`）、`tests/live/ui-cdp-check.mjs`。
- 契约核对：`node scripts/check-manifest.mjs`（78 条：字段、locale 元信息、detail 文档与配图、icon、files、engines）。

## 陷阱清单

- 客户端只挂在**说明符恰为裸包名**的那一行上；把包拆成多行会让设置页随根行关闭而消失。
- **应答要用对 Peer**：0.2.3 宿主对 `$events/result` 有"必须来自持有该事件流的同一个 Peer"的硬判定
  （`api/gateway` 里 `client.peer !== peer` → `gateway/interactions-forbidden`），而它给一次连接选 Peer 走的是
  **凭据校验器链**：基线 `host-authentication-token` 比本插件先登记，浏览器只要用过服务打印的 `?token=` 入口
  URL，`dsh-auth-*` Cookie 就先命中，事件流的属主就是宿主的浏览器 Peer 而不是本插件自铸的 ownerPeer。
  所以 `handleUpgrade` 的第 4 元 `admittedPeer` 必须一路传进相关性，应答与代答都照它派发；用错 Peer 的后果是
  宿主拒收 → 客户端中止 `$events` generation → 界面「提交回答 → 断线重新连接 → 回答丢失」（提问 / 沙箱审批 /
  计划审阅共用这一条路）。动派发点之前先跑 `tests/ask-answer-peer.test.mjs`。
- **一元白名单不等于流白名单**：`authorize(..., stream=true)` 走的是另一条分支。`SESSION_INTERACTIVE` 里的
  `userQuestions/attachWait` 本体是 Remote **流**，只有再登记进流那侧才真的放行；漏登记的后果是普通用户一开
  这条流就被拒（`auth/forbidden`），而客户端在挂上作答通道之前要先等它的首帧 —— 提问卡片出现了却永远答不上。
- `SCOPE` 同时决定凭据键前缀与 `RESERVED_RECORDS`（`ownership` / `invites` / `retired-users` /
  `profile-*` 都是保留用户名），改键名必须同时改 `model-profiles.ts` 的两个 scope 常量与迁移测试。
- `KekRegistry` 只属于本次挂载：跨挂载不共享，改密必须重包裹，否则该用户私有配置永久解不开。
- **会话 Map 的键是 token 的哈希**：`state.sessions` 用 `hashToken(token)` 存（`auth-sessions.json` 里也只有
  SHA-256），Cookie 里传的是原文。任何「保留/作废某一条会话」的比对都必须先把原文 token 过一遍 `hashToken()`，
  否则 `token !== exceptToken` 恒成立 —— `invalidateSessions()` 就是这么把**发起改密的这台自己**也踢下线的
  （离线用例改完密都换一条新登录，看不出；回归锁在 `tests/host-smoke.mjs` 的 boot 场景两条断言）。
- 登录页美术由 `scripts/extract-whale.mjs` 从宿主源码生成，改 `lib/` 不如改抽取器；
  `tests/whale-artwork.test.mjs` 会先失败。
- bundle 层改动（含行 id 更名）要**重启面板**才生效，且旧行不会自动消失。
