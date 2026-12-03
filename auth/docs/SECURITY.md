# 安全模型（auth / 认证）

> **面向：**安全审计员与安全决策者。本文说明**信任边界、加密与密钥、权限矩阵、失效姿态与残余风险**；
> 逐项验证证据在 [SECURITY-VERIFICATION.md](SECURITY-VERIFICATION.md)，多用户密钥隔离的设计推导在
> [RBAC-MODEL-PROFILES.md](RBAC-MODEL-PROFILES.md)，裁决发生在哪个文件在 [../CODEMAP.md](../CODEMAP.md)。

## 1. 一句话定位

在 DSH Web 面板**外层**加一道认证闸门：未登录者拿不到面板（fail-closed），登录者按角色被逐端点授权，
面板本身仍是单机的——跨用户分离由本插件的策略层与投影层负责。

## 2. 威胁模型

| 攻击者 | 能力 | 已有缓解 | 残余 |
| --- | --- | --- | --- |
| 匿名网络访问者 | 任意 HTTP 与升级请求、反复试口令 | 除 `/auth/*` 外一律 302/401；WebSocket 与 mux 握手被销毁；按来源 IP 连续 5 次失败锁 30 秒；口令走 PBKDF2-HMAC-SHA256 60000 轮 | 口令强度决定离线破解成本；限流是**单进程内存**计数，重启清零 |
| 普通登录用户（水平越权） | 直接构造 `/api/<endpoint>` 与 RPC，猜别人的 sessionId | 端点白名单（§6）+ 归属来自服务端记录、不认客户端字段 + 响应投影过滤 + mux 逐帧过滤；猜不到的 id 也会因为**没有拿到过该事件**而在 `$events/result` 被拒 | 宿主是单机 principal：能被宿主"看到"的总量仍是一份；共享 owner Peer 见 §10 |
| 管理员（内部人） | 增删账号、重置口令、切换角色、清除通行密钥 | 看不到任何人的当前口令（只存哈希）；解不开别人的私有 API Key（需本人会话密钥）；全部动作进 `auth-audit.jsonl` | 重置口令会让那个人的私有 Key **不可恢复**（设计取舍，界面必须提示重录） |
| 拿到存储或备份的人 | 读凭据记录与状态文件 | 口令存哈希；模型 Key 存 AES-256-GCM 密文（AAD 绑定 `<uid>/<profileId>`）；会话文件里是 token 的 SHA-256 而非明文 | **TOTP 密钥以 base32 明文存在凭据记录里**（宿主凭据存储即信任根，见 §10）；`auth-bootstrap.txt` 在改密前是明文 |
| 浏览器里的第三方站点 | 带 Cookie 发跨站请求 | Cookie 是 `SameSite=Strict` + `HttpOnly`；自家写接口只认 `POST /auth/rpc/*`；`/api` 信封要求 `type=client-request` + `method` 与路径一致 + 非空 `rpcId` | 依赖宿主页面自身的 XSS 面 |
| 会话窃取者 | 拿到一个有效 token | token 是 24 字节随机值的 hex；改密、被重置、被删除都会吊销该账号其余会话；会话 12 小时滑动 | token 在浏览器 Cookie 里，XSS 可读到 Cookie 名与值之外的东西 |
| 认证器被复制 | 把一把 passkey 用到别处 | 断言必须匹配登记过的 credential id 与该账号；计数器随使用落盘，计数器回退会被检出；`backedUp` 与 `deviceType` 一并留档 | 云同步 passkey（`backedUp=true`）本身就跨设备，这是 WebAuthn 的语义 |

## 3. 信任边界（谁信任谁）

- **浏览器 → 本插件**：不信任。所有身份证据来自 Cookie 里的会话 token；用户名、sessionId、workspaceId、
  agentId 都是**待验证的输入**，绝不当作授权。
- **本插件 → 宿主**：信任宿主已完成的会话与工作区**内容**读写，不信任"哪个用户能访问哪条"。
  所以所有列表与响应都要过一遍投影，所有流都要过一遍裁帧。
- **本插件 → 第三方插件**：只信 Host 侧 `ctx.get('uiAuth')` 的调用者。`claimSession` / `claimWorkspace`
  是受信 provisioner 的能力，不是浏览器 RPC。下游想放开一条端点，必须显式 `registerPolicy()`。
- **宿主 → 本插件**：宿主的 principal 是单机的；本插件铸一个 owner Peer 供全部登录共用（§10）。
- **信任根**：宿主凭据存储 + 状态目录的文件权限。它们泄了就等价于口令哈希与密文外泄。

## 4. 认证与会话

| 项 | 值 | 出处 |
| --- | --- | --- |
| 会话有效期 | 12 小时，每次访问滑动续期 | `src/index.ts` `SESSION_TTL_MS` |
| 过期清扫 | 每 5 分钟 | `SESSION_SWEEP_MS` |
| token | 24 字节随机值（48 位 hex）；落盘只存 SHA-256 | `randomHex(24)` / `hashToken()` |
| Cookie | `auth_<DSH_HOME 短哈希>`；`Path=/; HttpOnly; SameSite=Strict`，安全通道再加 `Secure` | `COOKIE_NAME` / `setAuthCookie()` |
| 安全通道判定 | TLS 直连，**或**（仅在 `DSH_AUTH_TRUST_PROXY=1` 时）`X-Forwarded-Proto: https` | `isSecureRequest()` |
| 口令哈希 | PBKDF2-HMAC-SHA256，60000 轮 + 16 字节随机盐；比对走常量时间 | `PBKDF2_ITERATIONS` / `newPasswordRecord()` / `constantTimeEqual()` |
| 口令策略 | 8–128 字符，且至少含大写 / 小写 / 数字 / 符号中的两类 | `MIN_PASSWORD` / `MAX_PASSWORD` / `passwordError()` |
| 用户名 | 2–32 位 `[A-Za-z0-9_.-]`；保留名 `ownership` / `invites` / `retired-users` / `profile-*` | `USERNAME_RE` / `RESERVED_RECORDS` |
| 一次性票据 | 5 分钟、单次使用、绑用户名 + 来源 IP，最多 256 张 | `TICKET_TTL_MS` / `TICKET_MAX` / `consumeTicket()` |
| 登录矩阵 | 口令必过；开着 2FA 且绑了 TOTP → 要 6 位码；只有通行密钥 → 再走一次断言；通行密钥可免口令登录 | `handleLogin()` / `factorState()` |
| 反锁死 | 2FA 开启且只剩最后一个因子时不许删；「2FA 开着却没有任何因子」自愈为关闭并记审计 | `passkeyRemove` / `reconcileTwoFactor()` / `twoFactorSelfHeal` |
| 会话吊销 | 改密（他人会话）、被重置口令、被删除、登出都会立即失效；登出同时丢弃模型 KEK | `invalidateSessions()` / `handleLogout` 分支 |

通行密钥的 RP 评估按浏览器的规则实现：IP 字面量一律不可用（回环额外给出 `localhost` 建议），
非回环明文 HTTP 不可用，RP ID 必须等于访问域名或其可注册后缀；`DSH_AUTH_RP_ID` / `DSH_AUTH_ORIGIN` 只是
把域名显式钉住，配错会明确报错而不是静默降级（`assessRelyingParty()`）。每账号最多 20 把、挑战 5 分钟、
仪式 60 秒、名称最长 40 字符（`MAX_PASSKEYS` / `CHALLENGE_TTL_MS` / `CEREMONY_TIMEOUT_MS` / `MAX_LABEL_LENGTH`）。

## 5. 密钥与加密

| 用途 | 构造 | 存放与生命周期 |
| --- | --- | --- |
| 登录口令 | PBKDF2-HMAC-SHA256（60000 轮，随机盐） | 凭据记录里的 `salt` / `hash` / `iterations`；明文只在输入瞬间存在 |
| 私有模型 Key | PBKDF2-SHA256（**600000** 轮，OWASP 量级）派生 KEK → 每条配置一个随机 DEK → AES-256-GCM 加密 Key，AAD = `<uid>/<profileId>` | KEK 只活在**本次挂载 + 该会话**的内存里（`KekRegistry`）；DEK 密文与参数落盘 |
| 会话密钥解锁 | `profileUnlock` 用当前口令派生；`profileLock` / 登出 / 改他人会话 / 删除账号即刻丢弃 | 跨挂载不共享：换了进程必须重新解锁 |
| 改密 | 旧 KEK 解出 DEK → 新口令派生 KEK 重包裹（**不重算密文本身**） | 失败只记日志：口令已改，不回滚；该用户需重录 Key |
| 管理员重置口令 | 该用户的 KEK 再也派生不出来 → 私有配置**不可恢复**，键位被丢弃 | 这是设计取舍，界面与运维文档都必须写明 |
| 余额查询 | 服务端代查 DeepSeek 账户接口，只回传数字 | 60 秒缓存 + 每用户最小间隔 5 秒（`BALANCE_TTL_MS` / `BALANCE_MIN_INTERVAL_MS`） |
| 已下线的分享 | 主密钥 `profile-master` 与四组分享记录不再写入 | 首次启动由 `purgeShareRecords()` 精确清理，不可逆（升级前先备份） |

## 6. 权限矩阵与端点面白名单

角色只有两种：`admin`（全部能力）与 `user`。下表是**普通用户**在 `/api/<endpoint>` 上的逐项裁决；
未列出的、以及宿主以后新增的端点，一律拒绝（fail-closed）。

| 组 | 普通用户可达 | 归属或裁剪条件 |
| --- | --- | --- |
| 只读元数据 | `settings/describe`、`llm/listProviders`、`llm/listConfigurableProviders`、`permissionPresets/catalog`、`agentPresets/list`、`pluginInventory/list`、`pluginManager/{listPlugins,listBundles,registries,inspect}` | 元数据本身；provider 与模型列表由投影层按该用户的配置裁剪 |
| 会话读 | `session/list`、`session/search`、`session/modelCatalog`、`session/canOpenWorkspacePath`、`session/page`、`session/follow` | 列表按属主过滤；`page` / `follow` 按 `address`（session 或 subagent 的父会话）裁决 |
| 会话写 | `session/{prompt,attachment,cancel,rename,fork,updateQueue,selectModel}` | 必须属于该用户；`selectModel` 还须落在被授权的 provider/model 内 |
| 新建会话 | `session/create` | 只能用**自己的**工作区、不得带 `cwd`（部署方提供的位置不能被客户端改写）、可选 sessionId 必须是自己的或尚不存在 |
| 工作区 | `workspace/archiveSession`、`workspace/{rename,delete,insertBefore,insertSessionBefore}` | 工作区属主 + 涉及的会话同属该用户；**创建工作区仍是部署方能力**（一个路径是宿主能力，不是用户能力） |
| 文件 | `workspaceFiles/*`、`officeToPdf/*`、`session/workspacePathApplications` | 按 `workspaceFileScopeId`（一个 SessionId）归属；`officeToPdf` 若另给 `workspaceId` 也要一致 |
| 交互 | `userQuestions/answer`、`userQuestions/attachWait` | 带 agent 或会话的归属证据之一 |
| 上下文 | `skills/list`、`fileReferences/list`、`sessionReferenceResolver/candidates`、`fileUploads/upload`、`commands/list`、`goals/*`、`messageFeedback/*`、`sessionFeedback/record` | 分别按 sessionId 或 agentId（agentId 本质是它的会话）裁决 |
| 流 | `$events`、`session/control`、`workspace/follow`、`workspaceFiles/changes`、`session/follow`、`userQuestions/attachWait` | 打开按 §3 的升级规则；内容按帧逐条裁（全局注册表类事件不下发） |
| 应答 | `$events/result` | **严格相关性**：只有本次登录确实被投递过那个 eventId 才允许；没有任何"形状非空即放行"的退档。裁决通过后还要**以宿主为该连接准入的那个 Peer 派发**——0.2.3 的宿主把应答绑到持有事件流的同一个 Peer（见 §10），用错 Peer 会被宿主拒收 `gateway/interactions-forbidden` |

> 「交互」行的 `userQuestions/attachWait`（计时提问的前台接手）本体是一条 Remote **流**，所以它也登记在
> 上面的「流」行：客户端在挂上作答通道之前要先等这条流的首帧，开流被拒就等于提问卡片出现了却永远答不上。

一律拒绝（默认管理员专属）：`account/*`（读的是部署者的账号与钱包）、`settings/mutate` 与 `settings/update`、
`credentials/*`、插件安装 / 卸载 / 启停与 `pluginRegistryProbe/*`、`agentPresets/copy` 与 `deletePreset`、
目录挑选、动态 Cordis 调用、非 `POST` 的 `/api` 路径、`/api/remote.mux` 的 HTTP 形态、`/open-in-app/*`、
`/api/file`、`/api/present.host`、`/api/present.open`。带 `sessionId` 查询参数的导出与上传路由
（`/api/session.export`、`/api/session/uploadFileBinary`）按该会话归属裁决。

第三方插件自带的非标准信封（形状为 `{method, payload}`、无 `args`）**按管理员放行**、普通用户仍走默认拒绝；
这是为了让管理页不因信封形状而整页不可达（Issue #3 的处置），不是把整个命名空间放开。

## 7. 失效姿态

| 情况 | 行为 |
| --- | --- |
| 启动任一步抛错 | `state.fatal`，除 `/auth/*` 外一律 503，不放行也不降级 |
| 宿主接缝缺一环 | 只挂 `/auth` 占位路由返回 503，升级连接直接销毁 |
| 派发或投影失败 | 502，且**绝不转发未过滤的响应前缀**；响应已发出则销毁连接 |
| 响应太大（> 16 MiB） | 拒绝（网关 `MAX_BODY`），不做半程投影 |
| 自家 RPC / 登录体 > 64 KiB | 400 |
| 登录态在连接存续期内失效 | 每秒复核，变化即销毁该 socket |
| 凭据服务缺失 | 用户与会话只在内存，重启即丢，并在启动日志明确说明 |
| 更名迁移两边内容冲突 | **两边都保留** + 警告，绝不静默覆盖 |
| 模型未解锁 / 无配置 | 403 或明确阻断，绝不回退部署级凭据 |

## 8. 验收与证据

- **离线**：`npm test`（`scripts/test.mjs` 的 25 步），其中安全套件 **17 个分类、162 项断言**全通过；
  提问 / 审批应答的 Peer 归属另有端到端套件 `tests/ask-answer-peer.test.mjs`（真实 http + ws 复刻宿主凭据链）；
  逐项结果与复现见 [SECURITY-VERIFICATION.md](SECURITY-VERIFICATION.md)。
- **真实实例**：`node tests/live/auth-live-check.mjs`（一次性 CLI + profile + 端到端）、
  `node tests/live/live-mux-leak.mjs`（双身份真实浏览器 A/B：`NO-LEAK` 退出 0、`LEAK` 与 `VOID` 退出 1）、
  `node tests/live/live-im-envelope-check.mjs`（自带 HTTP 载体的第三方插件端到端）。
- **界面**：`node tests/live/ui-cdp-check.mjs --out artifacts/<版本>`（截图与结果 JSON 落进 artifacts）。
- **打包契约**：`node scripts/check-manifest.mjs`。

## 9. 审计清单（可直接执行）

```sh
npm test                                # 全量离线回归（构建 + 语法 + crypto/TOTP 向量 + 冒烟 + 安全套件 + 策略 + i18n + 迁移）
node scripts/check-manifest.mjs         # manifest / locale / 详情文档与配图 / icon / files / engines
node scripts/docs-matrix.mjs            # 由套件导出的 JSON 重建 SECURITY-VERIFICATION §2
node tests/live/live-mux-leak.mjs       # mux 跨用户泄漏 A/B（需真实实例）
node tests/live/live-im-envelope-check.mjs  # 非标准信封第三方插件的 200/403/404 复验
```

审计者关心的三处代码位置：闸门与裁决入口 `src/index.ts` 的 `handleGate()`、单条 Remote 的放行与投影
`src/modern-gateway.ts` 的 `handleHttp()`、端点白名单本身 `src/modern-policy.ts` 的 `authorize()`。

## 10. 残余风险与加固建议

1. **宿主 principal 是单机的**：宿主自己"看得见"的总量仍是一份，用户之间的可见性由本插件的裁决与投影保证。
   要真正多租户，需要宿主提供 per-user principal。此外要注意 **Peer 由谁铸**：宿主给一次连接选 Peer 走的是
   凭据校验器链（按登记顺序取第一个命中），基线 `host-authentication-token` 比本插件先登记——浏览器只要用过
   服务打印的 `?token=` 入口 URL，它的 `dsh-auth-*` Cookie 就先命中，该连接的属主 Peer 就是宿主自己的浏览器
   Peer 而不是本插件自铸的 ownerPeer。宿主对 `$events/result` 有"必须与事件流同主 Peer"的硬判定，
   所以本插件把升级时拿到的 `admittedPeer` 记进该连接的 mux 相关性，应答与代答都照它派发
   （端到端锁在 `tests/ask-answer-peer.test.mjs`）。
2. **`stream` 段策略只在 mux 被代理时生效**：`DSH_AUTH_MUX_PROXY=0` 只用于排障，退避期间跨用户泄漏会重现。
3. **TOTP 密钥明文存在凭据记录里**：拿到凭据存储的人可直接使用别人的动态码。请收紧宿主凭据文件与
   状态目录的权限；这是把宿主存储当信任根的必然结果。
4. **`auth-bootstrap.txt` 与启动日志含明文引导口令**：只在任一用户改密后自动删除；未改密期间别把该目录
   暴露成静态资源。
5. **限流与会话失败计数在进程内存**：重启清零；面板前置 CDN 或多实例部署时，来源 IP 语义也要靠
   `DSH_AUTH_TRUST_PROXY` 明确。
6. **响应投影依赖宿主返回未压缩字节**：网关强制 `accept-encoding: identity`；若上游中间层强行压缩，
   投影会失败成 502 而不是漏过滤（宁可失败，不漏）。
7. **未打标数据一律归 `root`**：部署前如果已有大量会话，请把它们视作管理员的数据规划可见性。
8. **审计是尽力而为**：`auth-audit.jsonl` 写失败只记日志、不阻断业务；需要强合规时请把该文件纳入采集。

## 11. 漏洞报告

发现安全问题的话：在仓库 <https://github.com/Jie2GG/deepseek-harness-plugins> 开 issue，标题带 `auth`，
**不要**贴出可用的口令、Key 或完整 token（本插件的错误文案与审计都只留 id 前 8 位）。

## 12. 相关文档

[DETAIL.zh.md](DETAIL.zh.md) / [DETAIL.md](DETAIL.md)（使用者）· [SECURITY-VERIFICATION.md](SECURITY-VERIFICATION.md)
（逐项证据）· [RBAC-MODEL-PROFILES.md](RBAC-MODEL-PROFILES.md)（密钥不变量）·
[ARCHITECTURE.md](ARCHITECTURE.md)（对外契约）· [OPERATIONS.md](OPERATIONS.md)（加固与备份）·
[INDEX.md](INDEX.md)（按角色导航）
