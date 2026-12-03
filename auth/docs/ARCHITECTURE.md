# 架构与对外契约（auth / 认证）

> **面向：**开发者、集成者与安全评审里想看清"裁决发生在哪一层"的人。本文讲**分层、请求怎么被裁决、
> 以及三张对外契约表**；给人上手用的说明在 [DETAIL.zh.md](DETAIL.zh.md) / [DETAIL.md](DETAIL.md)，
> 给 AI 定位用的符号地图在 [../CODEMAP.md](../CODEMAP.md)（两者互不复制，分工见仓库
> [CONTRIBUTING.md](../../CONTRIBUTING.md#与人类文档分离)），逐条风险见 [SECURITY.md](SECURITY.md)。

## 1. 两个半边与运行边界

本插件是一个 **DSH bundle**：`cordis.patch.yml` 声明一行 Cordis 插件（`id: auth`），Node 侧入口是
`src/index.ts`；浏览器半边由 `package.json` 的 `dsh.client` 声明，宿主把它挂到**说明符恰为裸包名**的那一行上。

| 半区 | 文件 | 运行位置 | 职责 |
| --- | --- | --- | --- |
| Host · 闸门与网关 | `src/index.ts`、`src/modern-gateway.ts` | Node（面板进程） | `webserver/request` / `webserver/upgrade` waterfall、`/auth/*` 路由与 RPC 面、会话与 Cookie、登录页渲染、mux 透明代理 |
| Host · 策略 | `src/modern-policy.ts` | Node | 端点面放行裁决（fail-closed）、响应投影、mux 逐帧归属、`uiAuth` 的五个 section |
| Host · 数据 | `src/model-profiles.ts`、`src/profile-kek.ts`、`src/profile-service.ts`、`src/user-routes.ts` | Node | 按 uid 分区的模型配置与信封（KDF → KEK → DEK）、每用户一条 provider 路由、余额代查 |
| Host · 通行密钥 | `src/webauthn.ts` | Node | 注册与断言、RP ID / origin 评估、因子调和 |
| Host · 文案 | `src/i18n.ts`、`src/i18n-phrases.ts` | Node | 中英词典与登录页 HTML 短语替换、RPC 错误文案翻译 |
| 浏览器 | `src/client.ts` | 宿主模块表 | 【用户管理】/【我的账号】/普通用户的【模型】页、二次确认闸门、词典接入 |
| 登录页美术 | `src/login-whale.ts`、`src/whale-browser.ts`、`vendor/breach-atlas.webp` | Node 生成 / 浏览器绘制 | 从宿主 `ui-brand-official` 抽取的 PixelWhale 快照（`vendor/` 只是构建输入，不随包发布） |
| 匿名浏览器脚本 | `src/passkey-browser.ts`、`src/whale-browser.ts` | 浏览器 | 经 `/auth/passkey/browser.js`、`/auth/whale.js` 匿名下发（内容哈希 ETag + 304） |

**边界规则**：Host 只裁决、不猜语义——凡是拿不到归属证据的请求一律拒绝；浏览器半边只调用 `/auth/rpc/*`
与宿主 Remote，从不自己判定权限（服务端同样会拒）。样式带归属标记 `data-plugin-css="auth"`，
词典命名空间是 `auth`，客户端模块 id 等于包名——这三处都由 `scripts/bundle-client.mjs` 在构建末尾自检。

## 2. 模块地图（职责 → 测试）

| 模块 | 关键符号 | 对应测试 |
| --- | --- | --- |
| 闸门与登录 | `apply()` → `init()`、`handleGate()`、`handleLogin()`、`createSession()` / `resolveSession()` | `tests/host-smoke.mjs`、`tests/security-suite.mjs`（AUTH / SESSION / CSRF / HTTP） |
| 网关与 mux 代理 | `createModernGateway()`、`handleHttp()`、`handleUpgrade()`、`proxyMuxUpgrade()`、`respond()` | `tests/modern-gateway-response.test.mjs`、`tests/security-suite.mjs`（WS-ISO） |
| 端点策略 | `createModernPolicy()` 的 `authorize` / `result` / `frame` | `tests/modern-policy.test.mjs`、`tests/security-suite.mjs`（AUTHZ / AVAIL / DEPLOY） |
| 通行密钥 | `assessRelyingParty()`、`registrationOptions()` / `finishRegistration()`、`authenticationOptions()` / `finishAuthentication()`、`passkeyRpc()` | `tests/security-suite.mjs`（TOTP 分类内的因子调和）、`tests/live/live-passkey-check.mjs`（真实浏览器） |
| 模型配置与信封 | `ProfileStore`、`sealPrivateWithKek` / `openPrivateWithKek` / `rewrapWithKek`、`ProfileService`、`UserRouteRegistry`、`routeIdOf()` | `tests/profile-crypto.test.mjs`、`tests/profile-envelope.test.mjs`、`tests/profile-service.test.mjs`、`tests/profile-keys.test.mjs`、`tests/user-routes.test.mjs` |
| 用户面与状态 | `storeCreate` / `storeMutate` / `storeRemove`、`migrateLegacyCredentials()`、`migrateLegacyStateFiles()`、`purgeShareRecords()`、`renameBootstrapAdmin()` | `tests/host-smoke.mjs`、`tests/namespace-migration.test.mjs`、`tests/state-directory.test.mjs` |
| 文案 | `DICTIONARY`、`translateHtml()`、`translatePhrase()`、`requestLocale()` | `tests/i18n.test.mjs` |
| 美术 | `extract-whale.mjs` 生成的快照 | `tests/whale-artwork.test.mjs`（sha256 + 逐属性） |

## 3. 一次请求怎么被裁决

```text
HTTP：webserver/request waterfall
  → /auth/*                                    → 交给官方路由表（register 时声明 auth: 'anonymous'）
  → !state.ready                               → 503（初始化未完成，不先放行）
  → 无有效会话                                  → GET/HEAD 且像页面：302 /auth/login?next=<站内路径>
                                                 其余（/api、/plugins、/hmr、带扩展名的资源）：401
  → 已登录 → modern.handleHttp()
       ├─ 登记过 http 扩展策略                    → 按扩展裁决（命中即终结）
       ├─ /open-in-app/*、HOST_CAPABILITY_PATHS   → 仅管理员，其余 403
       ├─ 带 sessionId 查询参的导出/上传路由       → 按该会话归属裁决
       ├─ /api/remote.mux（HTTP 形态）            → 仅管理员
       ├─ 非 POST 的 /api 与宿主自有路径           → 仅管理员；未登记一律 403
       └─ POST /api/<endpoint>                    → 信封校验（type=client-request、method==endpoint、rpcId 非空）
                                                  → remote 扩展 → `$events/result` 严格相关性 → policy.authorize
                                                  → 进程内派发宿主 handler：普通端点用**该登录用户的 Peer**；
                                                    `$events/result`（提问 / 审批 / 计划审阅的应答）改用
                                                    **宿主为准许这条连接铸造的 Peer**（相关性里记着的 admittedPeer）
                                                  → policy.result 投影响应（归属过滤 / 模型裁剪 / claim 新会话）
                                                  → 派发或投影失败：502（绝不转发未过滤的前缀）

升级：webserver/upgrade waterfall（0.2.3 是五元：宿主先准入，再给 admittedPeer 与 next）
  → /auth/* 或 !state.ready 或 无会话            → socket.destroy()
  → /api/remote.mux                              → 本插件透明代理（上行先 authorize、下行按归属裁帧；
                                                   宿主给的 admittedPeer 记进该连接的相关性，供 `$events/result`
                                                   与"替被隐藏的接收方释放 next"按同主 Peer 派发）
       例外两条直通宿主：① 自己拨的上游连接（带 `x-auth-mux-proxy` nonce 头，防自我递归）
                         ② `DSH_AUTH_MUX_PROXY=0` 的排障退避
  → 其他升级路径                                  → 仅管理员，或命中 `upgrade` 扩展策略
  → 放行后每秒复核登录态，登录一失效就销毁该 socket
```

启动序列（`apply()` → `init()`，`src/index.ts`）：

```text
capture DSH_AUTH_DATA_DIR → acquireCredentials(10s) → migrateLegacyCredentials() →
migrateLegacyStateFiles() → store.load() → retired-users → loadOwnership() →
renameBootstrapAdmin() → purgeShareRecords() → bootstrap() → loadSessions() → state.ready = true
```

- 任一步抛错 → `state.fatal` + **保持 fail-closed**（除 `/auth/*` 外一律 503），不降级放行。
- 宿主接缝缺一环（`webServer.register` / `connection.createSharedFetchHandler('/api')` /
  `connection.createPeer` / `connection.authentication.register`）→ 只挂一个 `/auth` 占位路由，
  其余全部 503、升级直接销毁 socket。
- 会话清扫定时器、waterfall 监听、路由登记与 provider 路由都挂在 `ctx.effect` 上（标签以 `auth:` 开头），
  卸载或热重载后不会留下会复活的闸门。

## 4. 对外契约

这三张表是**本插件的公开面**：改任何一个名字都要同轮改调用方、文案与文档。

### 4.1 HTTP 面

| 方法 | 路径 | 需要登录 | 说明 |
| --- | --- | --- | --- |
| GET / HEAD | `/auth/login` | 否 | 渲染登录页（按 `Accept-Language`，读不到回落 `zh`）；已登录则 302 到 `?next=` |
| POST | `/auth/login` | 否 | 登录矩阵见 [DETAIL.zh.md](DETAIL.zh.md)；口令错误计入按 IP 的失败数 |
| POST | `/auth/logout` | 是（带 Cookie 即生效） | 销毁会话、清 Cookie，并丢弃该会话的模型配置密钥 |
| GET | `/auth/me` | 否（无会话返回 401） | 返回当前登录者的公开画像（角色、TOTP / 通行密钥状态） |
| POST | `/auth/passkey/login/options` | 否 | 匿名可发现凭据的断言选项；地址不适合 passkey 时返回可操作提示 |
| POST | `/auth/passkey/login` | 否 | 完成断言并签发会话；也是"口令 + 通行密钥二步"的第二步（带一次性票据） |
| GET | `/auth/rpc/<method>`（仅 POST） | 是 | 方法名非空且 ≤ 64 字符，否则 404；请求体 ≤ 64 KiB |
| GET | `/auth/passkey/browser.js`、`/auth/whale.js` | 否 | 两个匿名浏览器脚本，进程内缓存 + 内容哈希 ETag |
| — | 其余 `/auth/*` | — | 一律 404（含已下线的 `/auth/register`、`/auth/register/success`） |

RPC 面共 **32** 个方法（`src/index.ts` 的 `switch (method)`）：

| 组 | 方法 | 权限 |
| --- | --- | --- |
| 自己 | `me`、`updateProfile`、`verifyPassword`、`changePassword` | 任意登录用户，只作用于本人 |
| 两步验证 | `totpStatus`、`totpSet2fa`、`totpGenerate`、`totpVerify`、`totpIgnore` | 任意登录用户（本人） |
| 两步验证（移除） | `totpRemove` | 本人需验证码；**他人只有管理员**可移除，且不需要验证码 |
| 通行密钥管理 | `passkeyList`、`passkeyStepUp`、`passkeyAddOptions`、`passkeyAddVerify`、`passkeyRename`、`passkeyRemove` | 任意登录用户；写操作必须持 `passkeyStepUp` 签发的**一次性票据**（`passkeyAddOptions` 只 peek，其余消费） |
| 通行密钥救援 | `passkeyReset` | **管理员**：清空指定账号的全部通行密钥 |
| 私有模型配置 | `profileUnlock`、`profileLock`、`profileList`、`profileCreate`、`profileUpdate`、`profileRemove`、`profileSetDefault`、`profileTestKey` | 任意登录用户；未解锁时服务端解不开 → 403 |
| 余额 | `balanceQuery`、`balanceQueryAll` | 任意登录用户；60 秒缓存 + 每用户最小间隔 5 秒，超频返回 429 / 状态不符 409 |
| 账号管理 | `listUsers`、`createUser`、`deleteUser`、`resetPassword`、`setRole` | **管理员**（`deleteUser` 不许删自己，也不许删掉最后一个管理员；`setRole` 同理不许降级） |

已下线、仍保留 404 断言的方法名（避免"半个接口"回来）：邀请码 `inviteCreate` / `inviteList` / `inviteRevoke`
（0.0.3 随自助注册下线），分享 `shareList` / `shareSelect` / `shareOwn` / `shareCreate` / `shareGrant` /
`shareRevoke` / `shareGrants` / `shareUsage`（0.0.4 整体下线）。两者都由
`tests/security-suite.mjs` 的 REG（7 项）与 SHARE（10 项）分类钉住。

### 4.2 下游插件接缝 `uiAuth`

第三方插件用 `ctx.get('uiAuth')` 拿到**八个成员**（`src/modern-gateway.ts` 的 `UiAuthPublicApi`）：

| 成员 | 签名 | 用途与约束 |
| --- | --- | --- |
| `ready` | `Promise<unknown>` | 闸门就绪（首次挂载只等这一次）。裁决之前先 `await` 它，别在 `apply()` 里直接读用户 |
| `user(username)` | `(string) => Principal \| undefined` | 按用户名取 `{username, role}`；未就绪或账号不存在返回 `undefined` |
| `principal(req)` | `(IncomingMessage) => Principal \| undefined` | 从一次请求的登录态取主体；只在 Host 侧调用（浏览器拿不到 Cookie 之外的证据） |
| `ownerOfSession(id)` | `(string) => string` | 会话属主用户名；未打标返回引导账号 `root` |
| `ownerOfWorkspace(id)` | `(string) => string` | 工作区属主用户名，同上 |
| `claimSession(id, username)` | `async (string, string) => void` | 给会话打标。**信任边界：只有跑在 Host 里的受信 provisioner 该调它**，浏览器永远不能靠它提权 |
| `claimWorkspace(id, username)` | `async (string, string) => void` | 同上，工作区 |
| `registerPolicy(id, rules)` | `(string, PolicyRules) => () => void` | 登记一条放行规则；返回注销函数。`id` 必须非空且不重复，否则抛错 |

`PolicyRules` 的五个 section（同一份规则里可以只写其中几个）：

| section | `matches` 的入参 | `authorize` | `project` | 生效位置 |
| --- | --- | --- | --- | --- |
| `http` | `{pathname, method?}` | `(principal, req)` | — | 命中即**终结**：不再走内置判定，也不交回宿主路由表 |
| `rpc` | `endpoint`（`/api/<name>` 去前缀后的名字） | `(principal, payload)` | `(principal, value)` | 单条 Remote 调用的裁决与响应改写；带附件（multipart）的响应不接受自定义 projector |
| `remote` | `endpoint` | `(principal, payload)` | — | 只做**收窄**：任一登记规则拒绝就 403，不会反向放行 |
| `stream` | `endpoint` | `(principal, payload)` | `(principal, value)` | mux 流打开与逐帧；登记即**接管**内置判定 |
| `upgrade` | `{pathname}` | `(principal, req)` | — | 非 mux 的升级路径；默认只有管理员能连 |

三条硬约束：① 一次裁决里命中同一 section 的**多条**规则会抛 `Ambiguous authorization policy`，
登记方要自己保证互斥；② 规则随插件挂载存续，本插件卸载时清空登记表；③ 未知或宿主新增的端点默认拒绝，
放开是**部署方的显式决定**，不是本插件的默认值。

### 4.3 本插件依赖的宿主接缝

| 宿主能力 | 用法 | 缺失时 |
| --- | --- | --- |
| `webserver/request` / `webserver/upgrade` waterfall | 闸门与唯一升级入口 | 面板整体不可用（0.2.2-rc.2 之前的 `authorizeIndex` / `authenticatedUrl` / `requestRejection` 已迁进宿主包，本插件不再使用） |
| `webServer.register({kind:'prefix', path:'/auth', auth:'anonymous'})` | 自家端点交给宿主路由表分发；重名会由 `register()` 抛错拦住 | 只挂占位路由并 fail-closed |
| `webServer.getOrigin()` / `.protocol` | 判断是否安全上下文、拼 mux 上游地址 | 保守当作不安全 |
| `connection.createSharedFetchHandler('/api')` | 进程内派发 Remote（`accept-encoding: identity`，要原始字节才能投影） | 503 |
| `connection.createPeer` / `connection.authentication.register` | 用本插件的会话 Cookie 作为宿主准入凭据，并铸一个 owner Peer | 面板起不来：路由表的默认 `auth: 'required'` 无人应答 |
| `credentials`（`readRaw` / `writeRaw` / `modifyRecord` / `listRecords` / `deleteRecord`） | 全部持久化记录 | 用户与会话只在内存里，重启即丢，启动日志会说明 |
| `fs`（`resolve` / `writeText` / `processPath`） | 状态文件与审计 | 审计与 bootstrap 文件写不出，登录仍可用 |
| `sessions` / `sessionPersistence.inspect` | 采纳一个调用方给的 sessionId 前先确认真有其会话 | 视为存在（保守） |
| `llm` + `registerDeepSeekProvider` | 每条用户配置注册一条 provider 路由 | 无法调用自有 Key，配置仍在 |
| 浏览器侧 `slots` / `locale` | 注册设置页与词典 | 有界重试 40 次仍拿不到就明确报错，不静默缺页 |

## 5. 数据模型与存储键

- **凭据记录**必须是**恰好两段** `<scope>/<id>`，且两段都是小写连字符标识符——写成三段会让宿主凭据服务
  在下次启动时解析失败，进而整个宿主起不来。用户记录因此做了归一：合法短名直接用 `auth/<用户名>`，
  否则退化成 `auth/user-<sha256>`；保留名 `ownership`、`invites`、`retired-users`、`profile-uids`、
  `profile-master` 与任何 `profile-*` 都不会被用户名占用。
- **状态文件**（`DSH_AUTH_DATA_DIR`，未设则进程 cwd）：`auth-sessions.json`（会话 token 的 SHA-256 哈希）、
  `auth-bootstrap.txt`（明文引导口令）、`auth-audit.jsonl`（追加写审计）、`auth-init.log`（启动 trace）。
- **归属表**是一条凭据记录（`auth/ownership`），内存缓存供读路径用；**未打标的数据默认归 `root`**。
- **模型配置**按稳定 uid 分区：`auth/profile-uids`（名字 ↔ uid）、`auth/profile-kdf-<uid>`（该用户的
  KDF 盐与迭代数）、`auth/profile-private-<uid>`（信封数组）、`auth/profile-default-<uid>`（默认指向）。
  AAD 绑定 `<uid>/<profileId>`，所以密文不能在另一个用户或另一条配置下重放。
- **宿主 provider 路由** id 形如 `ui-auth-<profileId 前 12 位字母数字>`（`routeIdOf()` 的默认命名空间）。
  这个名字**没有**随插件更名改动——改它等于让既有部署的路由 id 集体变化，所以只在文档里说明，不去动代码。
- **曾用名遗留**：`webauth/*` 记录、`webauth-*` 文件、Cookie `webauth_<哈希>` 只在首次挂载时搬一次；
  搬不动的（旧宿主没有 `deleteRecord`、两边内容不同）由读路径兜底认旧名，绝不让部署变成「没有账号」。

## 6. 登录页美术

`scripts/extract-whale.mjs` 从宿主源码 `ui-brand-official` 抽出帧图集与动画参数，生成
`src/login-whale.ts`（服务端注入的图集与参数）与 `src/whale-browser.ts`（浏览器侧逐帧画布实现）；
`vendor/breach-atlas.webp` 只是抽取输入，不随包发布。要改美术就改抽取器，不要手改 `lib/`：
`tests/whale-artwork.test.mjs` 会用 sha256 与逐属性对比钉住快照，先失败的是它。
画面按宿主的方式挂载（随 DPR 取尺寸、`.18` 透明度 + 灰度、不接管鼠标、位于登录卡片之后），
并在 `prefers-reduced-motion` 下静止。

## 7. 构建与测试

- `npm run build` = `scripts/clean-lib.mjs` → `tsc -p tsconfig.host.json` → `scripts/bundle-client.mjs`。
  浏览器半边必须是**单个 CJS 文件**，包成 `window.__ModuleLoader__.load({ id, factory })` 且 `id` 等于包名；
  `react` / `react-dom` / 宿主 UI primitives 保持外部 `require`，绝不 inline 出第二份 React。
- `npm run check` 分别跑 host 与 client 两套 tsconfig；`npm test` 走 `scripts/test.mjs`
  （构建 + 语法检查 + 全套离线回归，首个失败即停）。
- 离线替身在 `tests/helpers/host023.mjs`：按真实宿主的顺序复刻 waterfall → 路由匹配 → 凭据准入 → 派发，
  配假的 `webServer` / `connection` / `fs` 与真加密，因此 162 项安全断言不需要装 DSH、开浏览器或联网；
  唯一用到真实网络的是提问应答的 Peer 归属套件 `tests/ask-answer-peer.test.mjs`（本机回环的 http + ws）。
- 需要真实实例的检查在 `tests/live/`：`auth-live-check.mjs`（一次性 CLI + profile + 端到端）、
  `ui-cdp-check.mjs`（Chrome DevTools Protocol 界面核对）。两者不在离线门禁里。
- 打包与安装口径见仓库 [CONTRIBUTING.md](../../CONTRIBUTING.md#版本与安装验证)；
  本插件自己的契约核对是 `node scripts/check-manifest.mjs`（字段、locale 元信息、详情文档与其配图、
  图标无障碍属性、`files` 覆盖、`engines.dsh` 范围）。
