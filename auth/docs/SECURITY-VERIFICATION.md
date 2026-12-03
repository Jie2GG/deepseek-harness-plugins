# 安全验证报告（auth / 认证）

> **面向：**审计员的证据附卷，与 [SECURITY.md](SECURITY.md) 配套：那边是威胁模型与不变量，这边是
> **每一项断言跑出来的结果**。符号级定位在 [../CODEMAP.md](../CODEMAP.md) 的「测试与门禁位置」。

## 1. 验证对象与口径

| 项 | 值 |
| --- | --- |
| 被验对象 | `@jie2gg/dsh-plugin-auth`（目录短名 `auth`，中文名「认证」），版本线 `0.1.0` + `Unreleased` 累计 |
| 宿主线 | DSH `>=0.2.3-alpha.3 <0.3.0`（`engines.dsh` 是唯一准绳）；Node `^22.19.0 \|\| >=24.0.0` |
| 主要证据 | 离线安全套件 `tests/security-suite.mjs`：**17 个分类、162 项断言**（§2 由脚本按 JSON 结果生成） |
| 运行环境 | `tests/helpers/host023.mjs` 复刻真实宿主的 waterfall → 路由匹配 → 凭据准入 → 派发顺序，配假的 `webServer` / `connection` / `fs` 与**真实密码学**（PBKDF2 / AES-GCM / TOTP 走 RFC 向量） |
| 真机证据 | 最近一次完整记录在 [../CHANGELOG.md](../CHANGELOG.md) 的 `0.1.0` 验收表：真实浏览器核对 **58/58 PASS**（登录页 15 条 + 设置页 43 条，`tests/live/ui-cdp-check.mjs`）；端到端 `tests/live/auth-live-check.mjs` 与泄漏 A/B `tests/live/live-mux-leak.mjs` 另计 |
| 本轮（文档重写）跑了什么 | 离线套件与打包契约**重跑**（§2 的数字就是这次的结果）；`tests/live/*` **未重跑**——本轮只改文档与截图落位，没有触碰运行时代码 |

**读法**：§2 的每一行是一条**可执行的断言**，不是叙述性结论。判定口径是 fail-closed——
断言"未登记即拒绝"的用例（AUTHZ / AVAIL / DEPLOY / RPC）通过，才说明新端点不会被默认放行。

## 2. 测试矩阵与结果（162/162 通过）

> 本节由 `node scripts/docs-matrix.mjs` 生成（内部：套件导出 `DSH_SUITE_JSON` → 本脚本重建），**以 JSON 结果为准**，
> 不解析 stdout —— 逐项 dump 会混入插件日志，统计不可靠（曾因此得到错误总数与假 FAIL）。
> 共 162 项，覆盖 17 个分类。
### AUTH 路 AUTH（9 项，9/9 通过）

| 用例 | 结果 |
|---|---|
| admin 登录成功 | PASS |
| test1 登录成功 | PASS |
| 引导使用随机密码（无硬编码默认密码） | PASS |
| 存储 payload 无 password 字段（仅 salt/hash） | PASS |
| 错误密码 → 401 | PASS |
| 不存在用户名 → 相同 401 文案（防账号枚举） | PASS |
| me 响应不含 salt/hash（不泄露凭据材料） | PASS |
| 弱密码被拒绝（最少 8 位） | PASS |
| 密码比较使用常量时间实现 | PASS |

### SESSION 路 SESSION（14 项，14/14 通过）

| 用例 | 结果 |
|---|---|
| Cookie: HttpOnly | PASS |
| Cookie: SameSite=Strict | PASS |
| Cookie: Path=/ | PASS |
| Cookie: Max-Age 存在 | PASS |
| 会话固定防护：签发全新 token（不复用植入值） | PASS |
| 伪造/无效会话 → 401 | PASS |
| 登出后会话立即失效 | PASS |
| GET /auth/logout → 405（登出仅允许 POST） | PASS |
| GET 登出被拒后会话仍然有效 | PASS |
| 改密后旧密码失效 | PASS |
| 改密后新密码可用 | PASS |
| 改回原密码成功 | PASS |
| 改密后重新登录成功（admin 后续用例使用新会话） | PASS |
| 会话 TTL 常量存在（12h 滑动续期） | PASS |

### INJ 路 INJ（13 项，13/13 通过）

| 用例 | 结果 |
|---|---|
| 客户端无 dangerouslySetInnerHTML / innerHTML / eval（XSS 由 React 转义） | PASS |
| 未登录页面导航重定向到站内登录页 | PASS |
| 开放重定向: next=http://evil.com → / | PASS |
| 开放重定向: next=//evil.com → / | PASS |
| 开放重定向: next=https://evil.com/x → / | PASS |
| 开放重定向: next=%2F%2Fevil.com → / | PASS |
| 开放重定向: next=/%2F%2Fevil.com → / | PASS |
| 开放重定向: next=javascript:alert(1) → / | PASS |
| 开放重定向: next=/settings → /settings | PASS |
| 开放重定向: next=/auth/login?x=1 → /auth/login?x=1 | PASS |
| next 参数 CRLF 注入被拒（location 无换行） | PASS |
| 超大请求体被拒（64KB 上限） | PASS |
| 登录页为静态 HTML（两次渲染一致，不含用户输入） | PASS |

### CSRF 路 CSRF（3 项，3/3 通过）

| 用例 | 结果 |
|---|---|
| 非 JSON 内容类型的状态变更请求被拒 | PASS |
| 响应不携带 CORS 放行头（跨源读不到响应） | PASS |
| SameSite=Strict 已启用（见 SESSION 组） | PASS |

### HTTP 路 HTTP（12 项，12/12 通过）

| 用例 | 结果 |
|---|---|
| GET 访问 RPC 端点 → 405 | PASS |
| DELETE 访问登录端点 → 405 | PASS |
| 未认证 API → 401（无旁路） | PASS |
| 未认证静态资源 → 401（无旁路） | PASS |
| 未认证页面 → 302 登录页 | PASS |
| WS 未认证升级 → 立即销毁连接 | PASS |
| WS 指向 /auth/* → 销毁（不暴露认证端点） | PASS |
| 非事件流 WS 有效会话升级 → 拒绝并交回（不销毁） | PASS |
| 管理员非 mux 升级由宿主升级路由接管 | PASS |
| fail-closed：存储故障时页面请求 503（不开放） | PASS |
| 初始化未完成时登录 503（提示稍后重试，非 401） | PASS |
| 初始化未完成时 RPC 503 | PASS |

### CFG 路 CFG（11 项，11/11 通过）

| 用例 | 结果 |
|---|---|
| 默认限流配置：5 次 / 30s / 不信任 XFF | PASS |
| 环境变量覆盖限流配置 | PASS |
| 非法配置值回退默认 | PASS |
| 默认不信任 X-Forwarded-For（伪造 XFF 不生效） | PASS |
| trustProxy 时取 XFF 最右（最近反代追加，客户端不可伪造） | PASS |
| 伪造 XFF（最左）不再生效（取最右真实来源） | PASS |
| XFF 尾部空段时从右找首个非空 | PASS |
| trustProxy 但无 XFF 时回退 socket 地址 | PASS |
| TLS 直连登录 Cookie 含 Secure | PASS |
| HTTP 登录 Cookie 不含 Secure（内网调试兼容） | PASS |
| 未信任反代时 X-Forwarded-Proto 不启用 Secure | PASS |

### REG 路 REG（7 项，7/7 通过）

| 用例 | 结果 |
|---|---|
| 注册页 GET → 404（功能已移除，不静默放行） | PASS |
| 注册页 POST → 404（不再自助建号） | PASS |
| 注册成功引导页 → 404（连旧会话也不可达） | PASS |
| inviteCreate → 404 未知方法（邀请码接口下线） | PASS |
| inviteList → 404 未知方法（邀请码接口下线） | PASS |
| inviteRevoke → 404 未知方法（邀请码接口下线） | PASS |
| 登录页不再含注册入口（foot 改放提示语） | PASS |

### TOTP 路 TOTP（21 项，21/21 通过）

| 用例 | 结果 |
|---|---|
| 初始状态未启用 | PASS |
| 未绑定 TOTP 时开启两步验证 → 400 | PASS |
| 生成密钥：base32 格式 + otpauth URL + 二维码 SVG | PASS |
| 错误动态码 → 403 | PASS |
| 正确动态码启用成功 | PASS |
| me 显示已启用且不泄露 secret | PASS |
| 已启用后重新生成 → 400 | PASS |
| 绑定后默认 2FA 关闭：密码直接登录成功 | PASS |
| 0.6.4 起免密 TOTP 登录已移除（缺密码 → 400） | PASS |
| 开启两步验证开关 | PASS |
| 2FA 开启：密码正确但要求动态码（不签发会话） | PASS |
| 2FA 开启：密码 + 动态码两步登录成功 | PASS |
| 2FA 开启：动态码错误 → 403 | PASS |
| 2FA 开启：只给动态码 → 400（免密 TOTP 已移除） | PASS |
| 未启用 TOTP 的账号只给动态码 → 400 | PASS |
| 普通用户移除他人 TOTP → 403 | PASS |
| 管理员移除不存在用户的 TOTP → 404 | PASS |
| 移除需验证码（错误码 403） | PASS |
| 正确验证码移除成功 | PASS |
| 永久忽略开关生效 | PASS |
| 移除后恢复未启用 | PASS |

### INFO 路 INFO（3 项，3/3 通过）

| 用例 | 结果 |
|---|---|
| 畸形 JSON → 通用错误（无堆栈/内部信息） | PASS |
| 认证页面/接口 no-store（防缓存泄露） | PASS |
| 网关异常时返回通用 500（不泄露堆栈） | PASS |

### AUTHZ 路 AUTHZ（15 项，15/15 通过）

| 用例 | 结果 |
|---|---|
| 普通用户 listUsers → 403 | PASS |
| 普通用户 createUser → 403 | PASS |
| 普通用户 resetPassword → 403 | PASS |
| 普通用户 setRole → 403 | PASS |
| 普通用户 deleteUser → 403 | PASS |
| 普通用户模型/Key 写操作 → 403 (/api/settings.mutate) | PASS |
| 普通用户模型/Key 写操作 → 403 (/api/settings.update) | PASS |
| 普通用户模型/Key 写操作 → 403 (/api/credentials.set) | PASS |
| 普通用户模型/Key 写操作 → 403 (/api/credentials.unset) | PASS |
| 普通用户模型/Key 写操作 → 403 (/api/llm.discoverModels) | PASS |
| 水平越权：普通用户读他人会话 → 403 | PASS |
| 管理员 + 非标管理信封（dsh-im）不再被拒（Issue #3） | PASS |
| 普通用户 + 非标管理信封仍 → 403（默认拒绝不变） | PASS |
| 畸形非标信封（缺 payload 对象）管理员也 → 403 | PASS |
| 水平越权：普通用户导出他人会话 → 403 | PASS |

### AVAIL 路 AVAIL（3 项，3/3 通过）

| 用例 | 结果 |
|---|---|
| 暴力破解防护：连续失败后锁定（429） | PASS |
| 锁定期间正确密码也被拒（429） | PASS |
| 会话/失败计数定期清理（防内存膨胀） | PASS |

### DEPLOY 路 DEPLOY（4 项，4/4 通过）

| 用例 | 结果 |
|---|---|
| Cookie 未设 Secure（预期；公网必须 HTTPS 反代） | PASS |
| 登录失败锁定按源 IP（反向代理下聚合，README 已注明） | PASS |
| 空环境引导创建单一随机管理员（无硬编码默认密码） | PASS |
| 引导文件含随机管理员账号（root）与密码（部署者取用） | PASS |

### PROFILE 路 密钥存储与隔离（4 项，4/4 通过）

| 用例 | 结果 |
|---|---|
| 凭据键必须是两段：三段键在写入前即被拒绝 | PASS |
| 掩码只暴露 前4...后4（不含完整 Key） | PASS |
| 落盘内容不含明文 Key（只有密文与掩码） | PASS |
| 写出的每个键都符合宿主语法（恰好两段） | PASS |

### RPC 路 接口鉴权（8 项，8/8 通过）

| 用例 | 结果 |
|---|---|
| 未认证 profileList → 401 | PASS |
| 未认证 balanceQueryAll → 401 | PASS |
| 未认证 profileTestKey → 401（不可作为探活代理） | PASS |
| 普通用户 createUser → 403 | PASS |
| 普通用户 deleteUser → 403 | PASS |
| verifyPassword 错误口令 → 403 | PASS |
| verifyPassword 响应不含哈希/盐/密钥 | PASS |
| balanceQueryAll 只回数字（无密钥材料、无密文） | PASS |

### SHARE 路 分享已下线（八个方法一律 404）（10 项，10/10 通过）

| 用例 | 结果 |
|---|---|
| 普通用户 shareList → 404 未知方法 | PASS |
| 普通用户 shareSelect → 404 未知方法 | PASS |
| 普通用户 shareOwn → 404 未知方法 | PASS |
| 普通用户 shareCreate → 404 未知方法 | PASS |
| 普通用户 shareGrant → 404 未知方法 | PASS |
| 普通用户 shareRevoke → 404 未知方法 | PASS |
| 普通用户 shareGrants → 404 未知方法 | PASS |
| 普通用户 shareUsage → 404 未知方法 | PASS |
| 管理员调用已下线的分享接口同样是 404（不留半个管理员面） | PASS |
| 404 响应不含密钥材料与内部实现细节 | PASS |

### I18N 路 本地化安全（3 项，3/3 通过）

| 用例 | 结果 |
|---|---|
| 未认证读取 Remote 端点 → 401（默认） | PASS |
| Accept-Language: en 不改变鉴权结果（仍 401） | PASS |
| 登录页（英文）不泄露密钥材料或存储键 | PASS |

### WS-ISO 路 WebSocket 逐帧归属隔离（Issue #6）（22 项，22/22 通过）

| 用例 | 结果 |
|---|---|
| 普通用户 workspace/follow 全量基线只留自己的工作区（#6 主形态） | PASS |
| 管理员全量基线原样放行（不过度拦截，阳性对照） | PASS |
| 他人工作区 upsert 整帧丢弃 | PASS |
| order 列表按归属裁剪（保留自己的工作区） | PASS |
| session/control 基线按属主过滤 | PASS |
| api-session/added 摘要对象按会话属主裁决 | PASS |
| 未登记的事件类型不投递给普通用户 | PASS |
| 无归属信息的普通帧不被误删（避免过度拦截） | PASS |
| 打开自己的会话流被允许（阳性对照） | PASS |
| 打开他人会话流被拒绝（代理据此拒发 open） | PASS |
| 代理逐帧调用策略层 frame()（不再有第二份过滤实现） | PASS |
| 代理按客户端 open 帧跟踪 streamId → endpoint | PASS |
| 未知流的帧 fail-closed 丢弃 | PASS |
| 代理上游连接带 nonce 头（防自我递归） | PASS |
| 被隐藏的 waterfall 接收方仍会释放投递（否则属主的 next 挂住） | PASS |
| 升级入口唯一：闸门把升级交给 handleUpgrade（含 mux 代理与策略） | PASS |
| 自研 mux 死代码已移除（不再经 typertGateway.wireStream 自建流） | PASS |
| PolicyRules 的五个 section 都有查询点（http/rpc/remote/stream/upgrade） | PASS |
| $events/result 不接受未被投递过的事件（无形状退档） | PASS |
| 退档形状校验已从源码移除 | PASS |
| 应答与代答都骑宿主为该连接准入的 Peer（handleUpgrade 收 admittedPeer → correlation.peer） | PASS |
| 计时提问的前台接手流按会话归属开放（漏登记会让提问卡片答不上） | PASS |

## 3. 验证过程中发现并修正的问题

### 本轮（提问 / 审批应答：提交即断线重连）

| 项 | 现场表现 | 代码事实与处置 |
| --- | --- | --- |
| 应答派发用的 Peer | 大模型提问 → 用户点提交 → 界面「断线重新连接」，回答丢失（沙箱审批、计划审阅同受影响） | 宿主 0.2.3 把 `$events/result` 绑到**持有该事件流的同一个 Peer**（`client.peer !== peer` → `gateway/interactions-forbidden`），而宿主为一次连接选 Peer 走**凭据校验器链**：基线 `host-authentication-token` 先登记，浏览器用过 `?token=` 入口 URL 后其 `dsh-auth-*` Cookie 先命中，事件流属主就是宿主的浏览器 Peer。本插件却始终把应答用自铸的 ownerPeer 进程内派发 → 宿主必拒 → 客户端 `ClientRemoteEvents.answer()` 抛错中止 `$events` generation。现在把 `webserver/upgrade` 的 `admittedPeer` 记进 mux 相关性，应答与"替被隐藏的接收方释放 `next`"都照它派发（旧宿主不给该参数时退回 ownerPeer） |
| 相关性闸门是否被放宽 | —— | 没有：判定仍是"本次登录确实被投递过那个 eventId"，只是**派发对象**换了；`ev-never-delivered` 仍然 403 且不触达宿主（新套件第 4 例） |
| 计时提问的前台接手 | 普通用户能看到提问卡片，却永远答不上 | `userQuestions/attachWait` 本体是 Remote **流**，而流那侧的白名单只登记了 `$events` / `session/*` / `workspace/follow` / `workspaceFiles/changes`——客户端在挂上作答通道之前要先等这条流的首帧，开流被拒（`auth/forbidden`）就直接 reject。现按会话归属放行，命名 `agentId` / `sessionId` 与位置数组首参三种线上形态都认，拿不出证据仍拒绝 |
| 为什么原先的测试没拦住 | `tests/modern-policy.test.mjs` 里那条"question answering is ownership-scoped"看着同时覆盖了 answer 与 attachWait | 它只调了**一元**分支（`authorize(...)` 不传 `stream`），流分支从未被断言；替身 `host023.mjs` 也不校验 Peer 身份。故新增 `tests/ask-answer-peer.test.mjs`（真实 http + ws 驱动 mux 代理）并在流侧补断言：在未修复的构建上新套件 **6 例中 4 例红**（另 2 例是"仅插件 Cookie"与"旧宿主不给 `admittedPeer`"的兼容对照，修复前后都绿），策略单测也随 `attachWait` 的流判定转红 |

### 文档与地图以代码为准那一轮

| 项 | 原说法 | 代码事实 |
| --- | --- | --- |
| 会话持久化 | token 明文落盘 | 落盘的是 token 的 **SHA-256**（64 位 hex 键），明文只在浏览器 Cookie 里 |
| 审计落点 | 写在宿主凭据记录里 | 状态文件 `auth-audit.jsonl`（追加写、串行队列） |
| 宿主前置能力 | 依赖 `authorizeIndex` / `authenticatedUrl` / `requestRejection` | 三者已在 0.2.2-rc.2 迁走；现依赖四个接缝（缺任一才 fail-closed），见 [ARCHITECTURE.md](ARCHITECTURE.md) §4.3 |
| 测试命令 | `npm run typecheck` / `store:check` / `docs:matrix` / `test:mux:leak` | 这些脚本不存在；真实命令是 `npm run check`、`node scripts/check-manifest.mjs`、`node scripts/docs-matrix.mjs`、`node tests/live/live-mux-leak.mjs` |
| 权限说明 | 按"档位"描述 | 改为**逐端点白名单**（[SECURITY.md](SECURITY.md) §6）+ `uiAuth` 八成员与五个 section 的逐项契约 |
| RPC 数量 | 31 个 | **32 个**（漏数 `totpSet2fa`）；本报告的 §4 与架构文档 §4.1 都按 32 对齐，[../CODEMAP.md](../CODEMAP.md) 同步修正 |
| 引导明文自毁条件 | 管理员重置口令也会删 | 只有**任一用户改密成功**才删（`removeBootstrapFiles()` 只在 `changePassword` 分支被调用） |

### 由代码与测试保留的历史缺陷（上游发现，本仓逐条钉住）

- **`$events/result` 的相关性判定**（Issue #2）：早期实现比对永不相等的 `clientId`，审批与提问必然 403，
  界面陷入「点击 → 重连 → 再点击」；一度放宽成"形状非空即放行"，又给了跨会话应答注入面。
  现在的口径是**严格属主绑定**：拿不出本次登录被投递过的 eventId 就拒绝（WS-ISO 分类覆盖）。
  属主绑定之外还有**同主 Peer** 这一半：应答只有来自持有事件流的那个 Peer 才被宿主接受，
  见上面「本轮」表的第一行与 `tests/ask-answer-peer.test.mjs`。
- **mux 跨用户泄漏**（Issue #6）：宿主把所有工作区与会话推给每条连接，只在响应层过滤不够；
  改为本插件透明代理 + 上行先授权、下行按归属裁帧（WS-ISO 22 项 + 真机 A/B `live-mux-leak.mjs`）。
- **第三方插件自带 HTTP 载体的非标准信封**（Issue #3）：曾因"信封畸形"在管理员放行**之前**被拒，
  导致其管理页整页不可达；现按形状泛化识别，只对管理员放行，普通用户仍走默认拒绝（HTTP / AUTHZ 分类）。
- **宿主包解析**：`@deepseek-ai/dsh-llm-deepseek` 只存在于宿主进程的 `node_modules`，直接字面量动态导入
  永远找不到；改为以宿主进程入口为锚点 `createRequire` → resolve → import
  （[RBAC-MODEL-PROFILES.md](RBAC-MODEL-PROFILES.md) §5）。
- **凭据记录两段语法**：写成三段会让宿主凭据服务下次启动解析失败、整个宿主起不来；
  现在 `profileKey()` 在写入前就拦住（CFG / PROFILE 分类）。
- **更名迁移（webauth → auth）**：搬不动的情形（旧宿主没有 `deleteRecord`、两边内容不同）必须兜底而不是
  退化成「用户表为空」；新增 `tests/namespace-migration.test.mjs` 钉住四条语义，已登记进 `scripts/test.mjs`。

## 4. 覆盖面：每个分类钉住什么

| 分类 | 对应的威胁（[SECURITY.md](SECURITY.md) §2 的行） | 关注点 |
| --- | --- | --- |
| AUTH | 匿名访问者、口令猜测 | 登录矩阵、失败计数与锁定、票据一次性 |
| SESSION | 会话窃取与吊销 | 滑动续期、过期清扫、改密 / 重置 / 删除 / 登出的吊销路径、Cookie 属性 |
| INJ | 脚本与页面注入 | 登录页 HTML 转义、匿名脚本的 ETag 与内容、短语替换不吞标签 |
| CSRF | 跨站请求 | `SameSite=Strict`、写接口只认 POST、`/api` 信封形状校验 |
| HTTP | 未登录可达面 | 302 / 401 / 403 / 404 / 503 的分支边界，`/auth/*` 之外的默认拒绝 |
| CFG | 配置与阈值 | `DSH_AUTH_*` 覆盖生效、默认值、越界输入的钳制 |
| REG | 已下线的自助注册 | 注册页与三个 `invite*` 方法必须 404（不留半个面） |
| TOTP | 二次因子与锁死 | RFC 6238 向量、启用前必须有因子、管理员代删、因子调和 |
| INFO | 信息泄露 | `no-store`、通用 500 不吐堆栈、404 不含密钥材料 |
| AUTHZ | 垂直与水平越权 | 管理员专属方法对普通用户 403；别人的会话 id 猜到了也不能用 |
| AVAIL | 可用性 | 未解锁 / 无配置时的明确阻断，不回退部署级 |
| DEPLOY | 部署姿态 | 接缝缺失、初始化未完成、反代头的信任条件 |
| PROFILE | 密钥存储与隔离 | INV-1…INV-4（[RBAC-MODEL-PROFILES.md](RBAC-MODEL-PROFILES.md) §4） |
| SHARE | 已下线能力 | 八个 `share*` 方法一律 404；404 响应不含密钥材料 |
| RPC | 接口鉴权 | 方法名形状（非空 ≤ 64）、未登录 401、账号被删后 401 |
| I18N | 本地化安全 | 词典完整性、错误文案翻译不泄露内部实现 |
| WS-ISO | 实时通道泄漏 | 逐帧归属、`$events/result` 严格相关性、流打开的授权 |

**这不是百分比覆盖率**：套件按"威胁 → 断言"组织，条目数随威胁增加。想知道某条威胁有没有被钉住，
按上表找分类，再到 §2 找那一行的用例名。

## 5. 残余风险与加固建议

逐条清单在 [SECURITY.md](SECURITY.md) §10（宿主 principal 单机、mux 退避期、TOTP 明文密钥、
引导明文窗口、限流是进程内存、投影要求 identity 编码、未打标数据归 `root`、审计尽力而为）。
本节只列**测试侧的空白**，它们不能靠离线套件补：

- 真实浏览器里的 WebAuthn 仪式（RP ID、平台 / 跨设备、`prefers-reduced-motion` 之外的认证器行为）：
  只有 `tests/live/live-passkey-check.mjs` 与 `tests/live/webauthn-probe.mjs` 能给证据。
- 宿主真实路由表的准入顺序与本插件 waterfall 的相对位置：替身按 0.2.3 复刻，**宿主换了顺序就会失真**，
  所以每次升 DSH 都要跑一次 `tests/live/auth-live-check.mjs`。
- 多实例并发与真实反代组合（`X-Forwarded-For` 链、TLS 终止位置）：没有自动化证据，按 §1 of OPERATIONS 手工核对。
- 带附件（multipart）的响应投影只有 `workspaceFiles/readBytes` 一条通道被审过；其余 media type
  **一律不转发**（宁可 502），新增通道时需要重新评审。

## 6. 复现

```sh
npm install
npm run check                                 # 两套 tsconfig：host 与 client
npm test                                      # 构建 + 语法检查 + 全套离线回归（首个失败即停）
node tests/security-suite.mjs                 # 只跑安全套件；DSH_SUITE_VERBOSE=1 会逐项打印
node scripts/docs-matrix.mjs                  # 跑套件并导出 JSON → 重建本文件的 §2
node scripts/docs-matrix.mjs <result.json>    # 用已有 JSON 重建（不再跑套件）
node scripts/check-manifest.mjs               # 打包契约：字段 / locale / 详情文档与配图 / icon / files / engines
```

需要真实实例（不进门禁，按改动风险抽跑）：

```sh
node tests/live/auth-live-check.mjs [--port 3231] [--version 0.2.3-alpha.3] [--keep] [--skip-install]
node tests/live/live-mux-leak.mjs            # 双身份 A/B：NO-LEAK 退出 0；LEAK 或 VOID（缺阳性对照）退出 1
node tests/live/live-im-envelope-check.mjs   # 非标准信封第三方插件：admin 200 / user 403 / 未知路径 404
node tests/live/ui-cdp-check.mjs --out artifacts/<版本>   # 真实浏览器界面核对，截图与结果 JSON 落 artifacts
```

`docs-matrix.mjs` **只认套件导出的 JSON**（`DSH_SUITE_JSON`），不解析 stdout：逐项 dump 会混进插件日志
（`[auth] …`），按行统计出过错误总数与假 FAIL。这也是 §2 必须用脚本生成、不许手改的原因。
