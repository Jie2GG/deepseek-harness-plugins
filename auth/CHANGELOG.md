# CHANGELOG

本插件的版本号遵循 SemVer，标记一次正式交付；AI 日常改动不递增版本号，变更累计写进下面的
`Unreleased`，定版时再整理成版本条目。细则见仓库根 [CONTRIBUTING.md](../CONTRIBUTING.md#版本管理)。
下方 `0.0.x` 与 `0.1.0` 的历史条目按**已废止**的「三段语义」编号（`patch` 逐轮递增、`0.1.0` 为用户认可
晋级），保留原样不改写。

## Unreleased

## 0.1.2 — 2026-12-15：改密改为点击按钮时校验原密码，并修掉改密把自己这台也踢下线

**为什么是 0.1.2**：用户拍板定版（原话：「版本号升级到 0.1.2，然后 commit + push + 发布到 npm」）。
本节收录 `0.1.1` 之后的两轮改动：【我的账号】修改密码的交互重做（commit `079eaf9`），以及这一轮在测试实例
真机验收时跑出来、顺手修掉的会话吊销缺陷（commit `8ef1406`）。条目里写的「本轮验证」是各轮当时实测的结果。

- **Changed**（【我的账号】→「修改密码」）：原密码的校验点从「离开当前密码输入框时自动校验、通过才解锁下面两个框」
  挪到**点击「修改密码」按钮这一步**——三个输入框直接可编辑，客户端只做「当前密码非空 + 新密码达标 + 两次一致」
  的完整性检查，原密码随 `changePassword` 一起提交，由服务端在这一步判定（不符 → 403「原密码不正确」，分支里只有
  这一处 403，且这条路不参与登录失败计数）。提交被拒时红框标在「当前密码」那一格（判据是 `rpc()` 新带的 HTTP
  状态码，不去匹配服务端那句中文文案），改一个字即复位；失败不清空任何输入，成功才清空三个框、并照旧踢掉其他会话。
  顺带修掉一处死锁：`checkCurrentPassword()` 从来没接到任何事件上（`pwField()` 只挂 `onChange`、没有 `onBlur`），
  `oldCheck` 因此永远停在 `idle`，「新密码 / 确认新密码」永久 `disabled`、提交按钮永久禁用——也就是改不动密码。
  `verifyPassword` 这个 RPC 对外行为不变（只回布尔、错误口令 403、绝不回传口令），只是本插件客户端不再调用它。
  文案随改：`password.hintIdle` / `password.hintBad` 重写、`password.hintOk` 删除（不再有解锁态），
  `src/i18n-phrases.ts` 对应三条兜底短语同步。回归锁：`tests/client-smoke.cjs` 断言产物里不再出现 `verifyPassword`；
  `tests/live/ui-cdp-check.mjs` 断言完全不碰「当前密码」、只填两个新密码就能点亮提交按钮（live，本轮未跑真实浏览器）。
  本轮离线验证：`npm run check` 两套 tsconfig 零错误、`npm test` **25/25**、`node scripts/check-manifest.mjs` **78 条**全过。
- **Fixed**（改密把自己这台也踢下线）：`invalidateSessions(username, exceptToken)` 里 `state.sessions`
  的键是 **token 的 SHA-256**（`auth-sessions.json` 只落哈希，不落明文），而比对用的却是传进来的**原文**
  token —— 两边永远不相等，于是「保留发起者这一条」形同虚设：改密、以及 `setRole` 那类只该作废他人会话的
  操作，会把**发起请求的这条会话**一并作废。用户视角就是改密成功后立刻掉线、被弹回登录页，那句
  「密码已修改（其他设备上的登录已失效）」与 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)「改密的连带效果（**其他**
  浏览器会话立即失效）」都没兑现。修法是把 `exceptToken` 先过一遍 `hashToken()` 再比。
  这条只有真机才看得出来：离线套件（`tests/host-smoke.mjs` 的 boot 场景、`tests/security-suite.mjs` §改密）
  原本都是改完密就换一条新登录，从没断言过「发起者自己还在不在」。现在补了两条断言：改密后**当前会话
  `me` 仍 200**、**另一条会话 401**。本轮在 3081 测试实例上实测：修复前发起者 401，修复后 200 且刷新仍在
  登录态；真实浏览器整条流程（三个框直接可编辑 → 只填新密码就点亮按钮 → 原密码错只标红那一格且输入不丢 →
  改对后成功横幅 + 清空 + 不掉线）17 项全过。


## 0.1.1 — 2026-12-11：定版并首次发布到 npm（`@jie2gg/dsh-plugin-auth@0.1.1`）

**为什么是 0.1.1**：用户拍板把 0.1.0 之后累计的工作定为一次正式交付、发布到 npm（原话：「发布 auth 插件到
npm」，版本号定为 0.1.1）。本节收录这一段的全部改动，按每轮原样保留：`webauth → auth` 更名与一次性迁移、
按登录用户分区的私有模型配置（KDF → KEK → DEK 信封）与每用户 provider 路由、提问 / 审批应答的 Peer 归属
修复、会话有效期从 12 小时延长到 30 天，以及 `docs/` 全套文档补齐。条目里写的「本轮验证」是各轮当时实测的
结果；发布发生在折叠之后，所以八步门禁的实测结论与上架过程记在本节开头那条上架记录里。

- **Changed**：本插件上架到 npm 了——`@jie2gg/dsh-plugin-auth@0.1.1`（2026-12-11，Git tag `auth@0.1.1`，
  registry 的 `latest` 已指过来）。装它不必再 clone 这个仓库：`dsh plugin --profile <name> add
  @jie2gg/dsh-plugin-auth`，npm 那份自带构建好的 `lib/`；本轮实测这条会把包同时写进 profile 的
  `dependencies` 与 `dsh.profile.bundles`，不用再去插件页点启用（`session-expand` 发布那轮记的是相反结论，
  下次发布各自复核）。根 README 的索引状态按门槛改记 `stable`。
  发布两道关写进 [README.md](README.md) 与 [docs/PUBLISHING.md](docs/PUBLISHING.md)：账号开 2FA 时网页登录
  那种 token 直接发撞 403，重试走成 **staged publish**（包名下先落 `0.0.0-stage` 占位，约两分钟后
  `0.1.1` 才落地、`latest` 才指过去，`npm stage list` 随后清空），要一发到位得用 Automation 或勾了
  bypass 2FA 的 granular token；`@jie2gg` 这个 scope 必须先在 npm 上存在（免费 org，只能在网页上建）。
  定版前把八步门禁走完：`npm run check` 两套 tsconfig 零错误、`npm test` **25/25**（含安全套件分类矩阵与
  那条钉住会话 TTL 的检查）、`node scripts/check-manifest.mjs` **78 条**、`npm pack --dry-run` 与 `npm pack`
  均为 **38 文件**、`package size 798.8 kB`，本地 tgz 的 sha1
  `6cdcc4894f325f8c5991029ed700561360eec0b7` 与 registry 上 `0.1.1` 的 `dist.shasum` **逐字一致**。
  独立 profile 那一步用的是**一次性 home**（临时目录当 `DSH_HOME`，另设 `DSH_AUTH_DATA_DIR` 隔离状态文件，
  不碰正在跑的那个面板）：按包名装 npm 那份后在 3099 起一个实例——启动日志无 manifest 诊断；
  `GET /` 回 **302 → /auth/login**；`GET /auth/login` **200** 且含口令表单；未登录 `POST /api` **401**；
  登录成功回 `Set-Cookie: auth_<实例哈希>=…; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`，
  也就是**本轮把会话延长到 30 天的改动确实在这份发布产物里生效**；带 cookie 再 `GET /` **200** 拿到面板 HTML，
  `/auth/me` 认到 `root` / `admin`。同一个 profile `remove` 之后 `dependencies` 与 `dsh.profile.bundles`
  里那行都撤走、`node_modules` 副本清空，账号数据按既有行为留着（本次连临时 home 一起删）。
  **没跑的**：设置页在真实浏览器里的渲染（离线 `client bundle smoke` 已过，`tests/live/ui-cdp-check.mjs`
  本轮未跑）；一次性实例的 `auth-bootstrap.txt` 因进程继承了这个会话的沙箱而写不进去（日志里报了那一句，
  账号本体照建），属环境限制不是产物缺陷。

- **Changed**：会话有效期从 12 小时延长到 **30 天**（`src/index.ts` `SESSION_TTL_MS`）。浏览器 Cookie 的
  `Max-Age` 由同一常量推导，于是从 43200 秒变成 2592000 秒；`SESSION_SWEEP_MS`（5 分钟清扫）与重启恢复时
  `Math.min(盘上过期, now + TTL)` 的口径都不变。该 TTL **没有环境变量开关**，要改只能改常量。
  仍未处理的两处已知错位（本轮不动行为，只记录）：Cookie 只在登录成功时下发一次（口令与通行密钥两处
  `setAuthCookie()`），访问期间不重发 `Set-Cookie`，所以浏览器侧始终是「自登录起」的固定倒计时，
  滑动续期只作用于服务端；`resolveSession()` 的 touch 也不置 `sessionsDirty`，续期结果要等下一次写操作
  才顺带落盘，长时间纯使用后重启面板可能提前掉线。
  同步文档与门禁：`README.md`「限制与阈值」、`docs/SECURITY.md` §1 与 §4、`docs/DETAIL.md` /
  `docs/DETAIL.zh.md`，并把 `tests/security-suite.mjs` 里钉住 TTL 字面量的那条 SESSION 检查改成 30 天写法。
- **Fixed**（提问 / 审批应答「提交 → 断线重新连接 → 回答丢失」）：宿主 0.2.3 把一次 `$events/result` 应答绑到
  **持有该事件流的同一个 Peer**（`api/gateway`：`client.peer !== peer` → `gateway/interactions-forbidden`），
  而它给一次连接选 Peer 走的是**凭据校验器链**（按登记顺序取第一个 live peer）：基线
  `host-authentication-token` 比本插件先登记，浏览器只要打开过服务打印的 `?token=` 入口 URL，它的
  `dsh-auth-*` Cookie 就先命中，事件流的属主 Peer 就是宿主自己的浏览器 Peer；本插件却始终把拦下来的应答
  用自铸的 ownerPeer 进程内派发，于是宿主一律拒收，客户端 `ClientRemoteEvents.answer()` 随即抛错中止
  `$events` generation —— 界面表现就是"大模型提问 → 用户点提交 → 断线重新连接 → 回答丢失"，
  提问、沙箱审批、计划审阅三条路共用这一条链，全部中招。现在 `webserver/upgrade` 的第 4 元 `admittedPeer`
  会被记进该连接的 mux 相关性（`StreamCorrelation.peer`），`$events/result` 与"替被隐藏的接收方释放 `next`"
  都照它派发；宿主不给 `admittedPeer`（旧签名）时退回 ownerPeer，行为不变。**严格相关性闸门没有被放宽**：
  未被投递过的 eventId 仍然 403 且不触达宿主。
  同一条链上还有第二个坑：计时提问的**前台接手** `userQuestions/attachWait` 本体是一条 Remote **流**，
  流那侧的白名单却只登记了 `$events` / `session/control` / `session/follow` / `workspace/follow` /
  `workspaceFiles/changes`（原单测只断言了一元分支，所以看着像覆盖过了）——客户端在挂上作答通道之前要先等
  这条流的首帧，普通用户一开流就被拒（`auth/forbidden`），提问卡片出现了却永远答不上。现按会话归属放行
  （命名 `agentId` / `sessionId` 与位置数组首参三种线上形态都认，拿不出证据仍然拒绝），并抽出 `interactive()`
  让一元作答与接手流共用同一条归属判定。
  回归锁：新增 `tests/ask-answer-peer.test.mjs`（真实 http + ws 复刻宿主凭据链与「同主 Peer」判定，6 例，
  **在未修复的构建上 4 例红**；另 2 例是"仅插件 Cookie"与"旧宿主不给 `admittedPeer`"的向后兼容对照，
  修复前后都绿）并登记进 `scripts/test.mjs`；`tests/modern-policy.test.mjs` 补 attachWait 的**流**判定
  （未修复时随 `attachWait 流按 {"agentId":"a"} 归属裁决` 转红）与位置数组用例；`tests/security-suite.mjs`
  WS-ISO 补 2 条接线契约。本轮验证：`npm run check` 两套 tsconfig 零错误、`npm test` **25/25 步全绿**
  （安全套件 **162/162、17 分类**、新套件 6/6），`node scripts/check-manifest.mjs` **78 条通过**、
  `node scripts/check-repo-docs.mjs` 通过（仅本机 `core.symlinks=false` 的 CLAUDE.md WARN）、
  `npx markdownlint-cli2` 9 文件 0 issue，`node scripts/docs-matrix.mjs` 已按套件导出的 JSON 重建
  [docs/SECURITY-VERIFICATION.md](docs/SECURITY-VERIFICATION.md) §2。
  文档同步：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) §3 的派发口径、[docs/SECURITY.md](docs/SECURITY.md) §6
  的两行白名单与 §10 的"Peer 由谁铸"、[../CODEMAP.md](CODEMAP.md) 的关键流程 / 测试位置 / 两条陷阱。
- **Added**（补文档轮）：`docs/` 在 `webauth → auth` 改名后整目录是空的（详情文档、架构、安全、运维全缺，
  插件详情页因此开不出正文），本轮按仓库规范补齐 **14 份**：现势 10 份（`INDEX.md` 角色导航、
  `DETAIL.md` / `DETAIL.zh.md` 详情页正文、`ARCHITECTURE.md`、`SECURITY.md`、`SECURITY-VERIFICATION.md`、
  `OPERATIONS.md`、`RBAC-MODEL-PROFILES.md`、`DSH-0.2.0-COMPATIBILITY.md`、`ROADMAP.md`）+ 归档 4 份
  （`DSH-0.1.5-COMPATIBILITY.md`、`PUBLISHING.md`、`STORE-EVIDENCE.md`、`UPSTREAM-CHANGELOG.md`，
  只标归档口径、不重写上游历史）。架构图三张对外契约表按代码逐项落地：HTTP 面、**32 个 RPC** 的角色闸门、
  `uiAuth` 八成员 × `http`/`rpc`/`remote`/`stream`/`upgrade` 五个 section；安全文档的普通用户端点面白名单
  逐条对齐 `src/modern-policy.ts`；运维文档写清落盘位置、卸载残留与彻底删除口径、更名迁移与回滚、
  排障表与上线前清单；设计文档给出 INV-1…INV-7 与附录 A.5（源码注释引用的就是这一节）。
  界面截图从 `0.1.0` 验收留底里落 4 张进 `assets/`（登录页桌面 / 手机视口、【用户管理】Tab、【我的账号】Tab），
  中英两份 DETAIL 各引用这 4 张；**普通用户的【模型】页仍没有截图**，已登记进 `docs/ROADMAP.md` 待办。
- **Fixed**（文档与代码地图与源码不符）：RPC 数量原先写 **31**，实际 **32**（漏数 `totpSet2fa`）；
  凭据键清单漏了 `auth/profile-kdf-<uid>`（该用户的 KDF 盐与迭代数）。两处都在 `CODEMAP.md` 与文档里同步修正。
- **Changed**：`docs/SECURITY-VERIFICATION.md` §2 由 `node scripts/docs-matrix.mjs` 按套件导出的 JSON 重建
  （**160/160、17 分类**），并按本次实况写明"本轮只动文档与截图，`tests/live/*` 未重跑"。
  本轮验证：`node scripts/check-manifest.mjs` **78 条通过**（含中英各 4 张配图的存在与 `files` 覆盖断言）、
  `node scripts/check-repo-docs.mjs` 通过（仅本机 `core.symlinks=false` 的 CLAUDE.md WARN）、
  `npx markdownlint-cli2` 8 文件 0 issue、`npm run check` 两套 tsconfig 零错误、`npm test` **24/24**、
  `npm pack --dry-run` 38 文件（`docs/` 14 份与 `assets/` 4 张全在册、无越界路径）。
  另用一次性脚本核对 `auth/` 内 17 份文档的 193 条相对链接与锚点，0 条问题（脚本留 `artifacts/`，不入库）。
- **Changed**（文档重写轮）：全套现势文档改为**以已实现代码为准**，纠正了一批会误导部署方的说法——
  宿主前置能力从 `connection.authorizeIndex` 更正为 0.2.3 的四个接缝（缺任何一个才 fail-closed）；
  Node 要求从"与宿主一致"更正为 `^22.19.0 || >=24.0.0`；文档里引用的 `npm run typecheck` /
  `store:check` / `docs:matrix` / `test:mux:leak` / `test:issue3:live` 等**不存在的脚本**换成真实命令
  （`npm run check`、`npm run check:manifest`、`node scripts/docs-matrix.mjs`、
  `node tests/live/live-mux-leak.mjs`、`node tests/live/live-im-envelope-check.mjs`）；权限说明改为
  代码里的**逐端点白名单**（普通用户可达面 / 拒绝面逐项列出），并补 `uiAuth` 接缝的八个成员与
  `http`/`rpc`/`remote`/`stream`/`upgrade` 五个 section；新增「限制与阈值」清单（会话 12 小时滑动、
  按 IP 5 次 / 30 秒、登录口令 60000 轮与模型 KEK 600000 轮、口令 8–128、用户名 2–32 与保留名、
  请求体 64 KiB、通行密钥 20 把 / 挑战 5 分钟 / 仪式 60 秒）；详情文档（插件详情页正文）改为使用者口径，
  登录页美术的实现细节移到架构文档，并把安装写法更正为**尚未发布 npm、按插件目录安装**；
  分享与邀请码已下线、`settings/mutate` 仍限管理员、余额 60 秒缓存 + 5 秒最小间隔等实现现状在
  设计文档里逐条校准。历史归档（上架证据、0.1.5 兼容、上游变更史、发布流程与旧版本条目）
  **按当时原样保留**，只标注归档口径。
- **Fixed**（文档与代码注释的事实错误）：会话持久化说法从"token 明文落盘"更正为"落盘的是 token 的
  SHA-256 哈希（64 位 hex 键），明文只在浏览器 Cookie 里"；审计位置更正为 `auth-audit.jsonl` 状态文件
  （原写"写在宿主凭据文档"）；`docs/SECURITY-VERIFICATION.md` 的测试矩阵改由
  `node scripts/docs-matrix.mjs` 按套件导出的 JSON 重建，实测 **160/160、17 分类**；
  `cordis.patch.yml` 注释里仍列已下线的「分享管理」设置段，改为真实的两块 UI。
- **Added**：离线回归 `tests/namespace-migration.test.mjs`（已登记进 `scripts/test.mjs`）钉住更名迁移的四条
  语义——搬凭据键、搬状态文件、旧宿主没有删除接缝时按旧名兜底、新旧键冲突时两边都保留。
- **Changed**：插件整体更名为 **auth**（中文名「认证」、英文名 Auth）——目录短名 `webauth/` → `auth/`、
  包名 `@jie2gg/dsh-plugin-webauth` → `@jie2gg/dsh-plugin-auth`、bundle 行 id、客户端模块 id 与样式归属
  标记、locale 词典命名空间、日志前缀 `[auth]`、mux 代理头 `x-auth-mux-proxy`、图标 `aria-label` 与
  插件列表标题全部跟着改。**升级要两步**：先 `remove` 旧包名，再安装新目录并重启面板（行 id 也换了，
  旧行不会自己消失，留着等于叠两道登录门）。
- **Changed**：存储命名空间一起改名，并由首次启动做一次性迁移——凭据记录 `webauth/*` → `auth/*`；状态文件
  `webauth-sessions.json` / `webauth-bootstrap.txt` / `webauth-audit.jsonl` / `webauth-init.log` →
  `auth-*`；会话 Cookie 名 `webauth_<哈希>` → `auth_<哈希>`。payload 与文件内容**原样搬运**：uid、口令哈希
  与私有配置的 AAD 都不涉及键名，所以**密文无需重算**，老账号、TOTP、通行密钥与私有模型 Key 全部照用。
  新旧键并存且内容不同则**两边都保留**并打警告，绝不静默覆盖；旧宿主没有 `deleteRecord` 接缝时整段不搬，
  读路径仍按旧命名空间与旧文件名兜底（不会退化成「用户表为空」而重新引导一个新 root）。需要用户重新出手的
  只有浏览器：旧 Cookie 被忽略，登录一次即可。迁移与回滚口径见 `docs/OPERATIONS.md` §5。
- **Changed**：`tests/live/webauth-live-check.mjs` 改名 `auth-live-check.mjs`，它的两个环境变量
  `WEBAUTH_LIVE_PORT` / `WEBAUTH_LIVE_ROOT` 同步改成 `AUTH_LIVE_PORT` / `AUTH_LIVE_ROOT`。
- **Removed**：`package.json` 删掉 `dsh.compatibility`（`dsh` 范围与 `profiles: ["web"]`）——DSH 判定兼容性
  只读 `engines.dsh`，这个字段不被宿主读取，只是同一范围的重复声明，留着容易被误当官方契约。
  兼容范围本身没动，仍是 `engines.dsh` 的 `>=0.2.3-alpha.3 <0.3.0`；`README.md` 的环境要求与项目结构
  两处描述同步改掉。

## 0.1.0 — 用户认可：登录门与工作区隔离的当前形态固化为版本线

**为什么是 0.1.0**：用户对 agent 累积的工作明确表示认可（原话："我认可你现在的插件现状，
可以把版本提升至 0.1.0"）。按 CONTRIBUTING 的三段语义，这是 `minor` 递增、`patch` 归零，
**不是新的功能轮**，所以本节只记录"被认可的范围"与晋级时的验证，不复述 0.0.x 的逐项改动
（它们在下面各自的条目里）。

**被认可的范围**（相对上游 `dsh-ui-auth` v0.7.2 的差异都已逐项记录在 0.0.x）：

- **认证门**：未登录时页面 302、接口 401、直播通道（WebSocket / mux）握手被拒；
  传输层按 DSH 0.2.3 的宿主接缝实现（`webServer` 路由表 + `webserver/request` /
  `webserver/upgrade` waterfall + `connection.authentication` 凭据校验器 + 进程内 Peer 派发）。
- **登录方式**：口令 + 可选 TOTP 动态码；通行密钥（Passkey，含本机指纹/面容/PIN 与手机扫码）；
  两步验证开关与"只剩一个因子不许删"的保护；登录失败按源 IP 限流。
- **账号管理**：引导账号 `root`（角色 `admin`，随机口令写日志与 `webauth-bootstrap.txt`，改密后自毁）；
  没有自助注册与邀请码（0.0.3 下线），新账号由管理员创建；改密、重置口令、删除与角色切换都有
  二次确认与"最后一个管理员"保护。
- **按用户隔离**：会话、工作区、审批与模型配置按创建者归属；普通用户在宿主其它设置页只读，
  插件管理器对普通用户只读呈现。
- **模型 API Key**：按用户加密存储（口令派生 KEK + DEK 信封），未解锁时服务端也解不开；
  每条自有配置对应宿主一条 provider 路由（R1-ii），模型目录按授权裁剪（R2），
  没有任何配置时调用被阻断而不回退部署级配置（INV-3）。
- **已下线的能力**：自助注册与邀请码（0.0.3）、模型分享与【分享管理】页（0.0.4，
  并在首次启动**不可逆地**清理历史分享记录）、用户资料里的邮箱字段（0.0.5）。
- **界面**：【设置】→【用户管理】是一个页两个 Tab（【用户管理】/【我的账号】），
  字号与宿主自己的设置页同档；登录页按设计稿重做（靠右卡片、图标内嵌输入框、整宽主按钮），
  品牌行用宿主官方鲸鱼 mark（0.0.14），背景是宿主「新会话」那只 PixelWhale 的逐字移植
  （0.0.11–0.0.13，与宿主画布逐字段实测一致，循环播放、reduced-motion 下静止），
  卡片底部横线下方放可操作提示而非「访问受保护」那种断言（0.0.15）。

**晋级时的实测证据（本轮重新跑的，不是引用历史数字）**：

| 门禁 | 结果 |
|---|---|
| `tsc`（host + client 两套配置） | 零错误 |
| `npm test` | **23/23 步骤全绿**（安全套件 17 分类 160 项、host-smoke 23 个场景、登录页与鲸鱼美术对账）|
| `node scripts/check-manifest.mjs` | 78 条契约断言通过 |
| `npm pack --dry-run` | 版本 0.1.0、38 文件、无越界路径 |
| 一次性真实 DSH 0.2.3-alpha.3 实例端到端 | **31/31 PASS**（含"未登录可取 /auth/whale.js"与 etag 304）|
| 真实浏览器验收（本机 Chrome + CDP，不引依赖） | **58/58 PASS**（登录页 15 条 + 设置页 43 条）|

证据留底在 `artifacts/0.1.0/`（`ui-check-result.json` 与登录页 / 设置页 / 手机视口截图）。

**本轮顺带修的一处文档缺陷**：`docs/OPERATIONS.md` 的"部署前检查"还写着
`>=0.2.0-rc.2 <0.3.0`，而 `package.json` 的 `engines.dsh` 与 DETAIL 中英都是
`>=0.2.3-alpha.3 <0.3.0`。传输层是按 0.2.3 的接缝重写的（上游依赖的 `webServer` 旧接口在
0.2.2-rc.2 已被移除），0.2.0 线根本装不上 —— 部署前检查是运维第一站，这种不一致会直接误导。
现在三处一致，并明确 `engines.dsh` 是准绳、`docs/` 里上游 0.1.5 / 0.2.0 线的兼容性文档
只作为**历史证据**保留（端点面与威胁模型），不代表当前支持范围。DETAIL 中英里
"按 0.2.2-rc.2 起的接缝重写"这句同样改成"按 0.2.3 重写（旧接缝已在 0.2.2-rc.2 移除）"。

**状态仍是 `experimental`**：`stable` 的门槛是"已发布到 npm 并正常维护"，本次只是把代码
推到远程仓库，尚未 `npm publish`（`publishConfig.access=public` 已就位，随时可发）。

> 升级提醒（对已有 0.0.x 部署）：无需数据迁移 —— 引导账号改名迁移与分享记录清理都在 0.0.5 /
> 0.0.4 首次启动时已完成。登录页由服务端渲染，**需重启面板**才能看到 0.1.0 的界面。

## 0.0.15 — 登录页卡片底部：提示移到分隔线下方，撤掉「访问受保护」那种断言式文案

**为什么改**：卡片最下面那条横线下方原先写「访问受保护（· HTTPS）」。那是**断言式**文案：
本机面板常见是 HTTP 直连（公网部署本就必须走 HTTPS 反代，见运维手册），用户读到"受保护"
容易反问"哪里受保护了"。而真正有用的可操作提示（能不能用通行密钥、这个地址为什么不能用）
却压在横线**上方**，位置与信息价值不匹配。

**改动**（只动登录页这块的排布与文案，接口与登录流程一字未改）：
- 横线下方改成**提示位**：通行密钥可用时是那句"也可以用已绑定的通行密钥（指纹 / 面容 /
  设备 PIN，或手机扫码）"；不可用时换成地址警示（含"改用 http://localhost:3080"这类可操作建议），
  并沿用警示色（浅色 `#a5691a`、深色 `#e0a33a`）；
- 「访问受保护」整句撤掉；加密状态只在请求真的走加密通道时以一个轻量的 `HTTPS` 事实标记出现，
  不做主观承诺（`isSecureRequest(req)` 仍在，只是改成"事实"而不是"承诺"的载体）；
- **没有提示就整条脚注连同分隔线都不渲染** —— 只删文案留着横线，卡片底下会多出一条无处归属的
  孤儿线，这是这类改动最容易漏的点；
- 脚注样式改成能容纳两行提示：`line-height:18px`、`flex-wrap:wrap`、`overflow-wrap:anywhere`
  （长地址不会把卡片撑出横向滚动）。
- 短语表里那两条只为这句存在的条目（`访问受保护` / 早先的 `访问受保护 · `）随之退役。

**实测确认（不是口头保证）**：浏览器验收新增 5 条判据，全部采样真实 DOM 与几何 ——
1. 提示位于分隔线下方，且 `.foot` 是卡片的最后一个元素；
2. 整张卡只有"该有归属"的两条线：脚注那条（元素自身的 border-top）与「或」那条（`::before` 画的，
   且下面确实有通行密钥按钮）；
3. 移除提示后：只剩「或」那条有归属的线，没有孤儿线；卡片末尾是真实控件（`#pk`），
   底部 padding 仍是 24px，无横向溢出；
4. 英文界面（`Accept-Language: en-US`）下这句提示是翻译过的，不残留中文字符；
5. IP 字面量来源（通行密钥不可用）下脚注变成警示语、仍在线下方，且不残留一条空的「或」线。

**判据本身交的两次学费**（记下来免得重犯）：
- "孤儿线"不能按"卡片里所有 border-top"扫：每个 input 和 ghost 按钮都有上边框，实测扫出 4 条误报。
  必须限定在卡片**直接子元素**里、且要同时认「元素自身的 border-top」与「`::before` 画的横线」两种实现
  —— 脚注那条属于前者（`.foot` 自己有文字也有高度，用"≤2px 且无文本"过滤会一条都扫不到）。
- 也别比控件的绝对 top：移除脚注后卡片变矮、在 `.wrap` 里重新居中，top 必然变化，那不是散架。
  要比的是"末尾是什么、留白多少、有没有多余线"。

**顺带修的一处测试缺陷**（与本轮改动无关但被它暴露）：脚注探针要另开两个标签页，
而 Chrome 会把**后台标签页的 `requestAnimationFrame` 节流** —— 原先这段插在鲸鱼动画与触发探针
之前，导致那几组判据全采到冻结的同一帧（`litFraction` 恒定 0.0084、循环 bursts=1），看起来像
产品回归其实是测试顺序问题。现在把脚注探针排到所有依赖动画的判据之后，并在开完新 tab 后
把主 tab 带回前台（`Page.bringToFront`）。另外被嵌进模板字符串的那段文本里，注释也不能写反引号
（会提前终止模板字符串），插入脚本现在直接拦住这种情况。

**验收**：`tsc` 两套零错误；`npm test` **23/23**；`check-manifest` 78 条断言通过；
`npm pack --dry-run` 版本 0.0.15、38 文件；一次性真实 DSH 实例端到端 **31/31**；
浏览器验收 **58/58**（`artifacts/0.0.15/`：`ui-login-foot.png`、`ui-login-foot-gone.png`、
`ui-login-foot-en.png`、`ui-login-foot-warn.png`）。`assets/screenshot-login.png` 已按新脚注重拍。

> 登录页由服务端渲染：需**重启面板**生效。

## 0.0.14 — 登录页品牌行的图标换成宿主官方那只 DSH 鲸鱼

只换图标，没动别的：卡片内品牌行左侧原先是**插件自己的盾形 + 钥匙** mark
（`icon.svg` 那套图形），现在换成宿主**官方鲸鱼** —— 也就是侧边栏「deepseek HARNESS」左边那只。

- 取自 `packages/client/ui-primitives/src/client/FishLogo.tsx`：`viewBox 23.16×17.04` 与轮廓 path
  **逐字照抄**，由 `scripts/extract-whale.mjs` 一并抽进 `src/login-whale.ts` 快照
  （path sha256 `5bee701f39…`，与宿主源码可直接对账）。
- 高度按宿主自己的比例算（`width:32px; height:auto`），不写死正方形 —— 23.16:17.04 的轮廓
  压进 30×30 会被拉变形，这是换图标时最容易犯的错。
- 用 `fill="currentColor"`，跟品牌文字同色，**浅色深色两个主题都看得见**。
  没有采用宿主 `apps/web/public/favicon.svg`：那张写死 `fill="#000"`，在深色主题上会直接消失；
  而且登录页是匿名页面，也未必取到登录后的宿主静态资源路由。
- 插件自己的 `icon.svg`（插件管理器里显示的插件图标）**保持不变** —— 那一颗标识的是插件，
  不是 DSH 产品本身，两者不该混成一个。

验证：本轮只跑既有门禁，没有新增测试 —— `tsc` 两套零错误、`npm test` 23/23、
`check-manifest` 78 条断言通过、`npm pack --dry-run` 版本 0.0.14、38 文件；
另用 headless Chrome 出一张双主题品牌行预览（`artifacts/0.0.14/brand-preview.png`）确认
形状不变形、深色下可见。

> 登录页由服务端渲染：换图标需**重启面板**才会生效。

## 0.0.13 — 撤掉登录页三条装饰波纹；按部署方要求把"循环游动"实现出来，并逐条实测触发语义

**① 波纹去掉**（用户要求）：登录页左侧那三条细波纹是 0.0.10 按设计稿加的内联 SVG，
现在背景主角是逐帧画布鲸鱼，两者叠在一起互相干扰（点阵与线条都是"淡纹理"，读起来脏）。
撤掉三条 path 与承载的 `<svg class="bg">`、那条 CSS 规则、以及**只有它在用**的两个 `--wave`
token 与 ≤640px 的 `.bg{display:none}` —— 不留没人引用的变量与规则。

**② 循环游动**：翻回部署方在方案阶段选的是「一直循环游动」，而 0.0.12 的实际行为是
"自动播一次，之后要点空白才再播"。这确实不一致，本轮补上。
实现方式刻意保守：**只是到点再调用一次宿主的 `play()`**（每轮 `5700ms` 后隔 `1400ms`
呼吸再播），没有改 `renderer.ts` 移植件里的任何机制 —— 单次时长、淡入淡出、
点阵↔代码文字交替、`started` 守卫、reduced-motion 拒绝、可见性与尺寸联动全部原样。
呼吸间隔是必要的：不留间隔就会在第一帧的透明段上无缝衔接，看起来像抖帧而不是"浮上来—沉下去"。

两个开关写在 HTML 上而不是藏在 JS 里：`<canvas class="whale" data-whale-autoplay="1" data-whale-loop="1">`，
并且**每次 tick 重新读属性**。这样验收脚本删掉 `data-whale-loop` 就能当场停住循环，
在同一张页面上接着量宿主的「单次播放」语义 —— 不必为测试多养一种构建。
reduced-motion 下 `play()` 自己拒绝，循环调度也随之停摆（不空转动画）。

**③ 触发方式逐条实测**（不再引用源码注释当结论；判据全部是采样画布像素）：

| 语义 | 宿主规则出处 | 实测断言 |
|---|---|---|
| 循环会自己再播一轮 | — （部署新增） | 两轮之间先归零再亮起（呼吸段 lit=0，下轮 lit>0）|
| 关掉循环即回到单次 | `renderer.ts` `play()` | 删属性后一轮播完保持透明，1s 后仍不亮 |
| 点空白播一次、5.7s 后自行清空 | `PixelWhale.tsx` `isBlankClick` | 中段采样亮、6.5s 采样为 0 |
| 每播一次翻转填充 | `begin()` 的 `fill` 翻转 | 同进度点两轮画面指纹不同且都亮（点阵 ↔ 代码文字）|
| 卡片内点击不算空白 | 控件黑名单 `[data-composer-card]` | 点卡片内文字后 1.4s 采样仍为 0 |
| 播放途中重复点击被忽略 | `started !== undefined` 守卫 | 首点 4.8s 后再点，6.4s 采样为 0（若续播此刻应是亮帧）|
| reduced-motion 连点击都不画 | `moving()` | 模拟该特性后点击两次，画布始终 0 点亮 |

时间窗都留了 ≥1s 的判别余量，不用临界值比大小，避免 CI 抖动误报。
另外把两条测试写法问题也修了：断言原先匹配 `<canvas class="whale">`（含右尖括号），
加属性后匹配不上；改成前缀匹配并**额外断言两个开关存在**（触发契约写在 HTML 上就该被测试看见）。

**验收**：`tsc` 两套零错误；`npm test` **23/23**；`check-manifest` 78 条断言通过；
`npm pack --dry-run` 版本 0.0.13、38 文件；一次性真实实例端到端 **31/31**；
浏览器验收 53/53（其中鲸鱼相关 9 条 + 触发语义 6 条）；
与宿主画布逐字段对照仍为 **0 项不一致（点亮密度 0.049 vs 0.0554，比 0.88）**（`artifacts/0.0.13/whale-parity.json`）。
`assets/screenshot-login.png` 重拍为无波纹版本。

> 登录页由服务端渲染：改动需**重启面板**生效。

## 0.0.12 — 纠正鲸鱼的移植对象：换成宿主新会话背景那只 PixelWhale（并实测逐字段一致）

**用户核查指出：样式与动画都不一致。复核后确认指错对象了。** 上一轮移植的是宿主
**标题旁 34px 的 `HeroFish`**（`ui-conversation/skeleton/EmptyHero.tsx`：单条实心 logo path +
SMIL 插值 `d` + hover 摆动）；而「新会话背景里跳水的那只」是 `ui-brand-official` 的
**`PixelWhale`** —— 完全不同的一套实现：137 帧图集 sprite 的逐帧画布，红通道当点半径、
绿通道当不透明度，并且**点阵与代码文字两种填充交替**出现。形状、质感、播放语义全都不一样。

**重做的移植**：
- `scripts/extract-whale.mjs` 改为读 PixelWhale 的事实来源（`home-whale/renderer.ts`、
  `artwork.ts`、`code-fill.ts`、`PixelWhale.tsx`、`PixelWhale.module.css`，以及主题层
  `design-platform.css` / `base.css` 里的 alias 解析），生成 `src/login-whale.ts` 快照：
  帧几何 192×108×12 列 / 137 帧、图集 189,208 字节与其 sha256、`activeOpacity 0.65` /
  `fontSize 7` / `frameRate 24` / `rippleDurationMs 5700` 与 16 条短语、场景公式
  （0.94 / 720 / 1.6 / 1120 / 1.12 / 0.43）、画布外观（.18、grayscale(1)、两支墨色）、
  行为常数（点 alpha 下限 0.015、DPR 上限 2、淡入淡出 15/10、LCG 种子与常数、
  空白点击判定的控件黑名单）。
- 新增 `src/whale-browser.ts`：`attachPixelWhale` 与 `createCodeFill` 的逐字移植（去掉 TS 标注，
  数值与字符串一字未改），打成 IIFE 全局 `DshWhale`，由 `scripts/bundle-client.mjs` 产出
  `lib/whale-browser.js`，并在构建时把 `vendor/breach-atlas.webp` 以 data URL 注入
  （登录页是匿名页，取不到登录后的宿主 package assets 路由）。
- 新增匿名路由 `GET /auth/whale.js`：照 `/auth/passkey/browser.js` 的做法 —— 只允许 GET/HEAD、
  内容哈希 etag + 304、`nosniff`、`no-cache`。
- 登录页撤掉 SVG 那套（`.whale-wrap`、`hero-fish-swim`、`<animate>` 与为摘节点加的内联脚本），
  换成宿主同款 `<canvas class="whale">`。

**与宿主的差别只有一处**：宿主必须点空白处才播（一次 5.7s，播完回到全透明），登录页没有
可点的"空白"，所以加载后**自动播一次**；点空白仍可重播，交替逻辑（点阵↔文字）原样保留。
`prefers-reduced-motion: reduce` 沿用移植物内部的 `moving()` 判定 —— 连点击都不画。

**实测纠正的三处差异**（不是审美选择，是跟宿主实测值对不上）：
1. 画布 `z-index`：宿主实测 `-1`，我们原先是 `auto` → 改成 -1（登录页由 `.whale-layer` 自成
   层叠上下文，所以 -1 只会落在承载层内部：仍在页面底色之上、卡片之下）；
2. 两支墨色：宿主画布 `color` 实测 `rgb(97,102,107)`（= `--dsw-alias-label-secondary` 的解析值），
   我原先自己调的 `#8a92a0` = rgb(138,146,160) 偏浅；代码文字墨同理改用 label-primary 的
   `rgb(15,17,21)`（深色 `rgb(249,250,251)`）。现在两侧实测**完全相同**；
3. 等宽字体栈：宿主是 SF Mono → JetBrains Mono → Fira Code → Consolas → Liberation Mono → …，
   我原先写的是 ui-monospace 那一族 —— 文字填充按字体量字宽，栈不同代码排版就不是同一团字。
   现在照抄宿主整条栈，仅在尾部补一个 generic `monospace` 兜底（具名字体命中就不影响度量）。

**发现宿主深色机制**：宿主切深色靠 `body[data-ds-dark-theme]` 这个**属性**，不是
`prefers-color-scheme`。登录页是独立页面读不到那个属性，所以仍按媒体查询分档，
只是把两段里解析出的 rgb 值抄过来 —— 这点写进了抽取脚本注释，免得后人以为对不上。

**验证升级（这次用证据代替肉眼断言）**：
- 三方对账测试 `tests/whale-artwork.test.mjs`：快照 ↔ 宿主源码逐字（含图集 sha256 与
  `lib/` 产物）、登录页画布外观 ↔ 宿主实测值逐字段。
- `scripts/bundle-client.mjs` 增加登录页契约自检：**atlas 哈希必须等于快照记录**、
  16 条短语逐条在场、关键数值逐条在场。esbuild 会改写引号与十六进制字面量，
  所以自检按内容与值核，不按字面写法。
- 新增对照脚本 `artifacts/compare-whale.mjs`：在**同一台实例**里先测我们的登录页画布、
  再登录测宿主新会话画布，逐字段对比并同帧截图。结果：opacity / filter / z-index /
  pointer-events / 两支墨色 / 字体栈 **0 项不一致**，点亮密度 0.0471 vs 0.0527（比 0.89，
  差异来自两侧可视区宽度不同 1280 vs 1000，几何公式一致）。证据：
  `artifacts/0.0.12/whale-parity.json`、`compare-host-home.png`、`compare-ours-login.png`。
  （对照脚本也踩到两个坑：登录后再访问登录页会 302，所以必须先测我们这侧；
  宿主的 onClick 挂在包住 canvas 的 `display:contents` 层上，合成点击必须打在 canvas 上才会播。）
- 浏览器验收 `tests/live/ui-cdp-check.mjs`：把"像不像"改成可测的事实 —— 采样画布像素。
  新增/改写 9 条：画布挂载与外观、**画面真的被画出来**（点亮比例 >0 且不是实心）、
  走逐帧画布而非 SMIL、**同一次播放里画面逐帧变化**、第二次播放（代码文字填充）也画得出来、
  文字墨 CSS 变量有真值、reduced-motion 下连点击都不画、两个主题各用自己的墨色、两侧均不撑出
  横向滚动。断言总数 **47/47 全通过**（`artifacts/0.0.12/ui-check-result.json`）。

**顺带修掉一个会静默吃掉半张页面的 bug**：替换 CSS 时漏了一个行尾的 ` +`，
字符串拼接链当场断成两条语句 —— TypeScript 不报错（语法合法），但登录页 HTML 从那里被截断，
只剩 1148 字节，表现是"功能全没了"。现在 `tests/login-page-check.mjs` 增加一条结构完整性断言
（以 `</html>` 收尾且长度 >8000）并把这类失败命名清楚。

**验收**：`tsc` 两套零错误；`npm test` **23/23**（鲸鱼单测 9 项全绿）；
`check-manifest` 78 条断言通过；`npm pack --dry-run` 版本 0.0.12、**38 文件**
（新增 `lib/whale-browser.js` 与快照 `lib/login-whale.js`；`vendor/` 只是构建输入，不打包）。
一次性真实实例端到端 **31/31 PASS**（新增两条：登录页背景脚本必须匿名可取、
约 260KB 的脚本靠内容哈希 etag 二次请求 304），浏览器 **47/47 PASS**。
`assets/screenshot-login.png` 已换成点阵鲸正在跳水的画面。

> 登录页由服务端渲染：改动需**重启面板**生效。另外登录页脚本约 259KB（含内联图集），
> 带内容哈希 etag 可 304，只在构建变化时重新下载。

## 0.0.11 — 登录页背景移植宿主「新会话」那只跳水鲸鱼（美术与节奏原样）

**移植方式**：登录页是本插件服务端渲染的自包含 HTML，用不了宿主的 React 组件与 CSS Module，
所以「原样移植」落实为**逐字复制美术与参数**，而不是重画或另写一套动画。

- 新增 `scripts/extract-whale.mjs`，从三处事实来源抽取：
  `ui-primitives/src/client/FishLogo.tsx`（`FISH_LOGO_VIEWBOX` = 23.16×17.04 与静止轮廓 path）、
  `ui-conversation/src/client/skeleton/EmptyHero.tsx`（`HERO_SWIM_UP_PATH` / `HERO_SWIM_DOWN_PATH`，
  以及 `<animate>` 的 `attributeName` / `values` / `keyTimes` / `calcMode` / `keySplines` / `dur` /
  `repeatCount`）、`skeleton/HeroShell.module.css`（`@keyframes hero-fish-swim` 与 `.fish` 的
  `transform-origin`）。`values` 里的模板字符串引用会展开成真实 path。生成 `src/login-whale.ts`
  （带来源路径与 sha256 注释）入库，**插件独立构建时不需要宿主源码**；要升级鲸鱼就重跑脚本再同步哈希。
  抽取全部走脚本：一条 path 有 3.4KB，手抄必错、而且错了要跑到浏览器里才看得出来。
- 渲染：卡片外左侧一只 `clamp(200px, 24vw, 360px)` 的淡色鲸鱼（`position:fixed`、`pointer-events:none`、
  在卡片之后），`fill="currentColor"`，墨色按主题分档（浅色 `rgba(31,35,41,.09)`、深色
  `rgba(169,196,240,.12)`：同一支墨不可能两个主题都看得见）。宿主为这只鲸鱼配过的两条细节一起搬：
  `transform-origin:50% 60%`（绕身体中心摆）与 `overflow:visible`（形变曲线会戳出 viewBox，不写就被裁角）。
  卡片本身与品牌行那颗盾形 mark 一字未动。

**与宿主不同的三处（都已确认取舍，其余参数一字未改）**：
1. 宿主是 hover 才播（要求 pointerType 不是 touch，且 matchMedia 同时满足 hover:hover 与
   prefers-reduced-motion: no-preference），本轮按你的选择改成**常驻循环**：`<animate>` 直接挂在
   DOM 上，摆动常驻，周期仍 1.6s；
2. **只加背景大鲸鱼**，不动卡片内 mark（原方案的第二个选项被否）；
3. **保留**登录页原有的三条细波纹，鲸鱼浮在波纹之上（不做「尾流」那种联动）。

**无障碍（改成常驻动画就必须补的一步）**：内联脚本里加了降级 ——
matchMedia 查询 prefers-reduced-motion: reduce 命中时把 `.whale animate` 节点**摘掉**
（SMIL 不受 CSS 控制，只能这么停），CSS 侧同时 `.whale{animation:none}` 关掉摆动。
整只鲸鱼 `aria-hidden="true"`；不支持 SMIL 的浏览器自然退回静止实心轮廓。
窄屏降级：≤1000px 移到顶部居中、缩到 150~240px 并降到 70% 不透明（避免压住标题），
≤640px 与波纹一起隐藏。

**测试**：新增 `tests/whale-artwork.test.mjs`（离线第 23 步）—— 四条 path 的 sha256 与内容自洽；
viewBox 与轮廓起点；SMIL 六个属性逐字；`values` 必须是「静止;上扬;静止;下压;静止」五段；
三条 path 的**命令字母序列完全相同**（宿主注释说明这是 SMIL 能插值 `d` 的前提，结构一变就退化成跳变）；
keyframes 三个 transform 值与 35%/70% 节点；两处 1.6s 必须同步。开发机上若能读到宿主 checkout，
再**直接与源头逐字比对**一次。`tests/login-page-check.mjs` 加 2 条（背景鲸鱼 + 常驻 SMIL；
`hero-fish-swim` 与 reduced-motion 降级在场）；`tests/live/ui-cdp-check.mjs` 加 7 条真实浏览器断言
（path 与 viewBox、SMIL 三属性、常驻摆动的 name/duration、声明里的 `transform-origin:50% 60%` 与
`overflow:visible`、`pointer-events:none` + 位于卡片之后 + 不撑出横向滚动、
用 `Emulation.setEmulatedMedia` 实测 reduced-motion 彻底静止与深浅双主题各用自己的墨色）。

**过程中修掉三处自伤**（都写进注释防复发）：
① 断言脚本里的正则字面量会被外层模板字符串吃掉反斜杠（`s`→`s`、`d`→`d`），改成 `indexOf` / `split` 写法；
② `transform-origin` 的 computed 值会被浏览器折成实际像素，且 SMIL 形变时 svg 的边框盒还在长，
换算回百分比会漂到 57%，因此断言查**声明值**而不是 used value；
③ 登录页由服务端渲染，改完 CSS **必须重启实例**才会生效 —— 之前一次重跑拿的还是旧构建，
把「改了没生效」误判成断言写错。

**验收**：`tsc` 两套零错误；`npm test` **23/23**（新增一步）；`check-manifest` 78 条断言通过；
`npm pack --dry-run` 版本 0.0.11、**37 文件**（新增 `lib/login-whale.js`；截图仍是 4 张，
登录页那张改按 1x 拍，避免包体被 2x 满幅 PNG 撑大）；一次性真实 DSH 实例端到端 **29/29 PASS**；
浏览器 **45/45 PASS**（`artifacts/0.0.11/`：浅色 / 深色 / reduced-motion / 手机四张证据图 + JSON）。

> 登录页由服务端渲染：本轮改动**必须重启面板**才会生效（只刷新页面不够）。

## 0.0.10 — 登录页按设计稿重做（靠右卡片 + 图标内嵌输入框 + 整宽主按钮 + 波纹装饰）

登录页是本插件服务端渲染的自包含 HTML（不走宿主 shell），这次整页换了版式：

- **布局**：浅色为基准（设计稿是浅色），`prefers-color-scheme: dark` 覆写保留原来的深色配色；
  ≥1000px 时卡片靠右（`justify-content:flex-end` + 右侧留白），窄屏自动居中占满；卡片 430px、
  圆角 16px、`0 18px 50px` 的柔和阴影。
- **内容**：品牌行（内联 SVG 盾形 mark + 分隔竖线 + 「DeepSeek Harness」）→ 大标题「欢迎登录」
  → 副标题「登录 DeepSeek Harness，继续探索」→ 三个图标内嵌的输入框（用户名 / 密码 +
  右侧显隐眼睛 / 6 位动态码可选）→ 「记住账号」+ 右侧提示 → 整宽蓝色主按钮「登 录」→
  「或」分隔线 + 次级按钮「使用通行密钥登录」+ 说明 → 底部分隔线 + 锁图标「访问受保护」。
- **图标全部是内联 SVG**（`currentColor`）：mark / 用户 / 锁 / 验证器盾 / 钥匙 / 眼睛都直接写进
  HTML，不新增位图资源，也就不动 `files` 白名单；显隐密码从原来的 👁/🙈 表情字符改成同一只
  SVG 眼睛加一条按需显示的斜线路径（`aria-pressed` 驱动），任意 DPR 都清晰、跟主题换色。
- **装饰**：左侧三条细波纹是一张 `preserveAspectRatio="none"` 的内联 SVG，`position:fixed`
  铺在内容层之后、`pointer-events:none`，≤640px 直接隐藏，不参与布局。

**新增的唯一能力：记住账号。** 只把用户名写进 `localStorage`（键 `dshua-remember-username`），
**口令从不落盘**；纯前端，不改接口、不改会话 cookie（HttpOnly + SameSite=Strict 原样）。
有存档时打开登录页会自动回填并默认勾上，并把焦点交给密码框。`localStorage` 不可用时静默忽略。

**两处刻意没照抄设计稿**（避免"看起来有但其实没有"）：
1. 设计稿右下角是蓝色链接「忘记密码?」——本插件没有自助找回通道（邮箱字段已在 0.0.5 删除，
   也从没发过验证码），所以渲染成灰色提示「忘记密码？请联系管理员重置」，不做成死链接；
   DETAIL 里写清了管理员重置与引导管理员删记录重引导两条路。
2. 设计稿页脚写「访问受保护 · HTTPS」——本机面板常见是 HTTP 直连，`handleLogin` 现在把
   `isSecureRequest(req)` 传进 `loginPage()`，**只有真的走加密通道才追加「· HTTPS」**，
   否则那句会变成一条不准确的安全声明（与 SECURITY.md 的 HTTPS 反代要求一致）。

**没动的东西**：所有元素 id（`f / u / p / t / b / e / pe / pk`）、`/auth/login` 与
/auth/passkey/login*` 的接口与请求体、totp / passkeyRequired 的两步流程、通行密钥只在可用来源
下渲染的规则、`escapeHtml` 与 CSP 无关的内联脚本结构、以及"没有自助注册入口"（0.0.3 起）。

**顺手修掉一个真实 bug**：`body{display:flex}` 下 `.wrap` 作为 flex 子项默认 `min-width:auto`，
被 430px 的卡片顶住不收缩，390px 视口整页横向溢出 **68px**（430 + 28 内边距 − 390）。
加 `min-width:0` 后窄屏卡片正常占满 —— 这条是浏览器验收断言直接抓出来的，肉眼很容易漏。

**测试同步**：`host-smoke` 里「login page 200」原先只认旧文案「请登录后继续访问」，改为认新副标题
并同时断言表单与三个输入框的 id 都还在（结构比文案更值得钉）。短语表补 7 条登录页文案
（欢迎登录 / 副标题 / 三个 placeholder / 记住账号 / 忘记密码提示），并把随表情字符退役的
`🔑 使用通行密钥登录` 与已删除的旧 placeholder 两条清掉；逐条跑 translatePhrase（locale en）
确认英文登录页**不留任何中文**（13 条全覆盖）。

**验收**：`tests/live/ui-cdp-check.mjs` 新增 5 项登录页断言（桌面卡片落在右半边且宽度
380~460px、品牌行与标题文案、三个字段都带内嵌 SVG、眼睛是 SVG 而非表情字符、记住账号在位 +
主按钮整宽 + 无溢出、登录后 localStorage 确实写入用户名、手机视口卡片占满不越界），
浏览器断言 32 → **38 项全部通过**（`artifacts/0.0.10/ui-check-result.json`，
含 `ui-desktop-login.png` 与 `ui-mobile-login.png`）。
`tsc` 两套零错误；`npm test` **22/22**；`check-manifest` 78 条断言通过；
`npm pack --dry-run` 版本 0.0.10、36 文件（未新增资源）。`assets/screenshot-login.png` 已按新版重拍。

> 提醒：登录页由**服务端**渲染，改版要重启面板才会生效（只刷新页面不够）。

## 0.0.9 — 修改密码的折叠箭头换成内联 SVG 图标

用户反馈：右侧那颗箭头不美观。原先用的是字符 `⌄`（U+2304）——它的基线、粗细和大小都随字体变化，
在不同机器上会忽高忽低、压不细，这正是"不美观"的来源。现在换成 **16px 的内联 SVG chevron**
（`viewBox 0 0 16 16`，`path M3.5 6 8 10.5 12.5 6`，`stroke: currentColor`、`stroke-width 1.6`、
圆角线帽与连接），按钮尺寸仍是 30×30，hover 时边框与图标一起提亮；展开时整个图标旋转 180°
（`aria-expanded="true" svg{transform:rotate(180deg)}`，.18s 过渡）。

**为什么用内联 SVG 而不是图片文件**：宿主自己的界面图标就是内联 SVG，跟着主题 token 换色
（我们这条箭头用 `currentColor`，深色模式下自动变浅），任意 DPR 都清晰，也不给包里再加一个
需要 `files` 白名单与 `check-manifest` 校验的位图资源 —— 与"不引入不必要依赖 / 不增加装饰元素"
两条约束一致。

**无障碍未削弱**：按钮仍是 `type="button"`，保留 `aria-expanded`、`aria-label` 与 `title`
（文案走词典 `security.expand` / `security.collapse`），图标本身 `aria-hidden="true"`，
读屏念到的是"展开 / 收起"而不是一堆路径。

**验收**：`tests/live/ui-cdp-check.mjs` 新增一条断言，直接查渲染结果而不是查代码——
按钮内必须有 `svg`、文本节点必须为空（说明不再是字符）、实测尺寸落在 14~20px 之间。
浏览器断言 31 → **32 项全部通过**（`artifacts/0.0.9/ui-check-result.json`，含
`ui-desktop-account.png` 与展开态 `ui-desktop-password.png`）。
顺带在真机上确认了展开交互仍正常：点箭头 → 出现当前 / 新 / 确认三个口令框 → 再点收起。

**其它**：业务逻辑与接口零改动；`assets/` 三张文档图不包含该按钮（通行密钥那张只裁对应分区），
故无需重拍。`tsc` 两套零错误、`npm test` 22/22、`check-manifest` 78 条断言通过、
`npm pack --dry-run` 版本 0.0.9、36 文件。

## 0.0.8 — 字号对齐宿主设置页（不再自定一档，标题 18 / 分组 13 / 正文 13）

**为什么改**：用户反馈"UI 字体还是有点大"。参照物不是我拍脑袋定的数，而是宿主自己渲染
【通用设置】的源码 `packages/client/ui-settings-general/src/client/GeneralSection.module.css`：
`.title{font-size:18px;font-weight:500;line-height:28px}`、`.groupTitle{font-size:13px;
font-weight:500;line-height:22px}`、`.card{padding:0 16px}`、`.section{gap:28px;padding:8px 0}`。
我们原先是 h2 20px/700、h3 17px/650、正文与输入框 14px，整体比宿主重一档。

**改动（纯 CSS 度量，结构与逻辑零改动）**：

| 位置 | 旧 | 新（宿主对应档） |
|---|---|---|
| 页面标题 系统管理 | 20px / 700 | 18px / 500（`.title`） |
| 模块标题 新增用户·用户列表·基本信息·账号安全 | 17px / 650 | 13px / 500（`.groupTitle`） |
| 输入框 / 下拉文字 | 14px | 13px（高度仍 40px） |
| 按钮文字 | 13px / 600 | 13px / 500（高度仍 36px） |
| Tab | 14px，条高 38px | 13px，条高 34px |
| 卡片内边距 | 20px | 16px 18px（宿主是 `0 16px`） |
| 状态标签 | 11px / 600 | 12px / 500 |
| 说明与正文 | 13px / 20px 行高 | 13px / 22px（对齐 `.groupTitle` 的节律） |

**顺带修掉一个隐形的"偏大"**：`.dshua` 容器自己没设字号，于是没被任何规则显式命中的文本
（例如隐藏的二次验证弹窗里的段落）会退回浏览器 UA 默认的 **16px** —— 那一档比宿主正文还大。
实测字号直方图里确实有 6 个 16px 节点；现在 `.dshua` 自带 `font-size:13px; line-height:20px`
兜底，直方图变成 `{12:13, 13:13, 18:1}`，16px 归零。

**验证方式**：验收脚本 `tests/live/ui-cdp-check.mjs` 新增一条**自动对比**断言 —— 在同一个设置
对话框里先切到宿主自己的【通用设置】分区、把叶子文本节点的 computed font-size 做直方图
（统计时排除我方 `.dshua` 子树），再切回【用户管理】对我方页面做同样统计，断言我们的最大档不超过
宿主、正文档 ≤13px、且不存在高于宿主最大档的文本。实测数字：宿主 `{max:18, mode:14, hist:{12:12,
13:7, 14:23, 16:1, 18:1}}`，我方 `{max:18, mode:12, hist:{12:13, 13:13, 18:1}}` —— 标题同档，
正文比宿主更轻一档。浏览器断言总数 30 → **31，全部通过**（`artifacts/0.0.8/ui-check-result.json`）。

**工具修正**：向导遮罩的清理改成"先按文案点（继续 / 开始使用 / 我知道了），点不动再敲 Esc"。
之前只敲 Esc，实测新实例的「预览版说明」对话框不吃 Esc，会连着 5 轮都停在同一个遮罩上，
导致后面的设置入口与全部页面断言级联失败（本轮就跑出过一次这种假失败）。

**交付物**：`assets/` 三张界面图按新字号重拍（页面高度 734→726px）；`artifacts/0.0.8/` 存
验收 JSON 与桌面 / 手机 / 滚到底截图。

**验收**：`tsc` 两套零错误；`npm test` 22/22；`check-manifest` 78 条断言通过；
`npm pack --dry-run` 版本 0.0.8、36 文件；真实浏览器 31/31 通过。

## 0.0.7 — 系统管理页第二轮微调：收紧间距、精简文案、统一状态标签、修掉内容裁切

**性质**：精细化调整，不重新设计、不大面积重构。改动集中在 CSS 度量、词典文案与三处结构，
业务逻辑（RPC、口令校验流程、TOTP 绑定链、通行密钥二次验证、角色与归属判定）零改动。

- **顶部结构与留白**：标题下加 14px 与 Tab 分隔；Tab 与内容卡片之间定为 22px；`.dshua` 去掉
  多余的顶部内边距，底部保留 24px 呼吸。**空的 `.msg` / `.err` 不再渲染**（两者各带 18px
  min-height，又是 flex 子项要再吃 16px 间距，没消息时就在 Tab 与卡片之间凭空撑出约 50px 白带；
  实测页面高度从 802px 降到 734px）。两个 Tab 共用同一套顶部结构，观感完全一致。
- **新增用户区**：网格纵向间距收到 10px；创建按钮与表单间距收到 10px；说明文字精简为
  「2～32 位，支持字母、数字、下划线、点和短横线。」与「至少 8 位，包含两种字符类型。」，
  字号 12px；输入框 40px、按钮 36px 不变；校验规则与错误提示通道不变。
- **用户列表**：列宽重排（用户名 28% / 角色 13% / 昵称 31% / 通行密钥 12% 右对齐 / 操作 16% 右对齐），
  数字用 `tabular-nums` 对齐；⋯ 按钮改 `inline-flex` 真正水平垂直居中，并补 `title="更多操作"`；
  底部说明精简为「删除及角色变更需要二次确认，最后一个管理员不可删除或降级。」（仍是 13px 辅助文字，
  没有新加提示卡片）。菜单项与二次确认、最后一个管理员的保护都原样保留。
- **我的账号 · 基本信息**：昵称输入框改为 `span2` 占满整行（原先落在左列，右下一块空），
  说明文字跟在昵称下方，保存（主按钮）与退出登录（次级按钮）同一行右对齐；未新增任何填充字段。
- **账号安全三项统一结构**：左标题 + 下方简短说明 + 右侧状态或展开操作，之间用浅色分隔线，
  不各自成卡。修改密码的折叠开关从文字「展开」换成可旋转的箭头图标（`aria-expanded` +
  `aria-label`/`title` 仍在，键盘与读屏可用）；两步验证与通行密钥的状态改用同一款轻量标签
  （未绑定浅灰 `.badge.user`、已绑定浅绿 `.badge.ok`，绿色取宿主 `--dsw-alias-state-success-primary`
  token 而不是写死十六进制，深色模式同样成立），原先的 `.status` / `.dot` 规则随之删除。
  应用名（Google / Microsoft Authenticator）从常驻说明移到绑定流程内部，主页文案精简为
  「使用身份验证器生成动态验证码，增强账号登录安全性。」
- **滚动与裁切（必查项）**：`.dshua` 没有固定高度、没有 `overflow:hidden`，也没有再造内层滚动容器；
  验收脚本现在会**自动找到真正承担滚动的祖先**（实测是宿主的设置对话框），滚到底后断言最后一个
  分区（通行密钥）完整可见、底部 padding ≥ 24px。新增 3 项断言，共 **30/30 全部通过**，
  并留下 `ui-desktop-bottom.png` 作为"滚到底不被裁"的图像证据。
- **工具修正**：`tests/live/webauth-live-check.mjs` 里 `--keep` 原先会连实例状态一起保留，
  第二次跑就因 e2e 用户已存在而假报 409；现在实例状态**总是**重建，`--keep` 只表示跑完留住服务器。
- **交付物**：`assets/` 三张界面图按新版重拍；`artifacts/0.0.7/ui-check-result.json` 与两张视口截图、
  滚到底截图为验收证据。

**验收**：`tsc` 两套零错误；`npm test` **22/22**；`check-manifest` 78 条断言通过；
`npm pack --dry-run` 版本 0.0.7、36 文件；浏览器实测 **30/30 通过**（含 6 项第二轮新增断言）。

## 0.0.6 — 系统管理页 UI 重构：两个 Tab + 紧凑表单 + ⋯ 操作菜单 + 移动端卡片

**边界**：只动布局、样式与交互。RPC 路径与参数、口令与 TOTP 的校验流程、角色与归属判定、
通行密钥的二次验证全部不变（任务书第七节 12 条约束逐条遵守）。

**结构**：【设置】→【用户管理】页改为页内两个 Tab ——【用户管理】（新增用户 + 用户列表）与
【我的账号】（基本信息 + 账号安全），默认进【用户管理】。全部表单状态仍挂在页面组件上，
因此来回切 Tab 不丢未提交的用户名 / 初始密码 / 昵称（浏览器实测断言过）。非管理员只有一个分区，
此时不渲染 Tab 条，避免出现一个没得选的 Tab。

**用户管理 Tab**：新增用户改两列网格（用户名 | 初始密码 / 角色 | 昵称 / 按钮靠右），必填项显式标
「* 必填」，昵称标「选填」；新增「随机生成」按钮（16 位、四类字符必含、`crypto.getRandomValues`
取熵并洗牌，只写进输入框，走的仍是原 `createUser` 接口与原服务端规则）；口令框支持显示/隐藏。
用户列表改成紧凑表格并固定列宽（表头不再换行），操作全部收进 ⋯ 菜单（重置密码 / 清除通行密钥 /
切换角色 / 删除用户，删除为危险色），同一时刻只开一个菜单，靠一层透明遮罩关闭（不引组件库）；
最后一个管理员的「切换角色 / 删除用户」在菜单里直接禁用并给出原因（服务端同样会拒，判定规则未改）。

**我的账号 Tab**：基本信息区顶部显示「当前登录：root（管理）」，用户名与角色以只读框呈现，
昵称可改；保存为主按钮、退出登录为次级按钮（避免同权重误点）。【账号安全】把三件事合进一张卡：
修改密码（默认收起，状态行 + 「展开」）、两步验证（状态先行：未绑定/已绑定 + 「设置两步验证」，
绑定流程仍是 生成密钥 → 扫码或手动 → 校验 6 位动态码 → 以服务端 `totpStatus` 复核，绝不前端自说自话
地算绑定成功）、通行密钥（原有列表、上限提示、两个添加入口与二次验证弹窗一概保留）。

**样式**：`AUTH_CSS` 重写并去重（历史上同一选择器写了三四遍，后者覆盖前者，读起来像两套规范）。
按任务书尺寸：输入框 40px、按钮 36px、卡片圆角 8px、卡片只留浅边框不加阴影、模块间距 16px、
页面最大宽度 1200px。**配色仍走宿主 token**（`--dsw-alias-*`）而不是写死十六进制：任务书那组
浅色值正是 token 在浅色主题下的取值，写死会让深色模式失效（深色面板是这台面板的默认状态）。

**响应式**：≤760px 时两列表单降单列、输入框与按钮占满容器、用户表格转为「每行一张卡片」
（`td[data-label]` 生成字段标签，用户名行首、⋯ 菜单右上角），实测两个视口都没有横向溢出。

**新增浏览器验收脚本** `tests/live/ui-cdp-check.mjs`：不装 puppeteer/playwright，用本机已装的
Chrome + 插件自带的 `ws` 直接跑 DevTools 协议（登录 → Esc 清掉向导遮罩 → 账号菜单开设置 → 进分区），
24 项断言覆盖 Tab、字段齐备、⋯ 菜单项、折叠展开、切 Tab 保草稿、桌面与手机溢出。
踩到的两个坑写进了注释：首次启动有多层向导遮罩（按文案点不干净，Esc 才可靠），
以及「当前密码」这种字样会出现在用户表脚注里，断言必须数输入框而不是数文案。

**交付物**：`assets/` 三张界面图按新版重拍（登录页未改故保留）；验收结果 JSON 与两张视口截图在
`artifacts/0.0.6/`。

**验收**：`tsc` 两套零错误、`npm test` **22/22**、`check-manifest` 全绿、`npm pack --dry-run` 36 文件；
浏览器实测 **24/24 通过**（`artifacts/0.0.6/ui-check-result.json`）。

## 0.0.5 — 删除邮箱资料字段，引导管理员改名为 `root`（含一次性改名迁移）

**邮箱字段的调研结论：可以删。** 它只是可选的展示资料：

- 写入只有两条 RPC（`updateProfile` / `createUser`），且只做 `str(args.email, 120)` 长度截断，
  **从来没有格式校验**；引导账号写死空串。
- 读取只有 `publicUser()` 把它回显给 `me` / `listUsers`；界面在个人信息表单、创建用户表单和
  用户表格「邮箱」列显示它。
- **没有任何判定用途**：登录认用户名 + 口令；通行密钥用 uuid `userHandle`；TOTP、归属表、
  策略层、审计、模型配置都不读 email。语义词典里也没有 email 键（只有一条短语 `['邮箱','Email']`）。
- 上游唯一要求填邮箱的入口是自助注册，而注册已在 0.0.3 下线 —— 此后这个字段再没有必填来源。
- 现场核对：本机凭据库只有 `webauth/admin` / `webauth/ownership` / `webauth/profile-uids`，
  `/auth/rpc/me` 实测返回 `"email":""` → **删除不丢数据**。

**改动**：`UserRecord.email`、`publicUser()` 的字段与类型、两条 RPC 里的 email 读写、bootstrap
种子值、`client.ts` 的两处表单输入 + 表格列（用户表从 6 列变 5 列）+ 两个 state + 回填逻辑、
短语表里的 `['邮箱', 'Email']` 全部删除。存量记录里残留的 `email` 被解码忽略（不迁移、不报错）；
`normalizeUserRecord` 本就是 `...raw`，缺字段完全合法。

**引导管理员改名 `admin` → `root`**：新增模块级 `BOOTSTRAP_USERNAME = 'root'`
（`LEGACY_BOOTSTRAP_USERNAME = 'admin'` 只作迁移输入）。**角色名不变仍叫 `admin`** ——
用户名与角色不再是同一个词，日志与文档统一写「引导账号 `root`（角色 `admin`）」；
`ownerOfSession` / `ownerOfWorkspace` 的 `?? 'admin'` 回退改为引用常量，避免回退到一个
既不存在又与角色同名的用户。

**一次性改名迁移 `renameBootstrapAdmin()`**（在 init 里、`bootstrap()` 之前；四个动作必须成套）：

1. 用户记录 `webauth/admin` → `webauth/root`，**salt/hash/displayName 原样带走**（用户不需要重设口令）；
2. `profile-uids` 的「用户名 → uid」映射改名但 **uid 不变** —— 私有配置的密文 AAD 是
   `<uid>/<profileId>`，漏掉这一步 `uidOf('root')` 会变成 undefined，该用户的模型配置与
   provider 路由集体失联、模型调用按 INV-3 被阻断（这才是「改名必须成套」的真正原因）；
3. 归属表里值为 `admin` 的会话 / 工作区条目改成 `root` 并回写；
4. 落盘会话：映射放进 `loadSessions()` 的**「用户是否存在」判断之前**（先映射再校验），
   否则升级会把唯一的管理员当成孤儿会话丢掉，表现为「升级后被踢回登录页」。

幂等与边界：只在「有 admin 且没有 root」时执行；两者并存只警告不覆盖；写 root 失败则整体跳过；
`store === null`（credentials 缺失的内存态）时跳过——那时引导名本来就是 root；迁移失败只警告不
阻断启动；日志与 init trace 各留一条（`step=rename-user:admin->root`）。**改名不可逆**：回滚到
0.0.4 时这个账号就叫 `root`。`admin` 这个名字之后可以被重新占用（不进墓碑、不进保留名），
因为归属与 uid 映射都已迁走。

**顺带补的洞**：`userRecordKey` 过去只保留 `ownership` / `invites` / `retired-users`，而
`profile-uids`（在用）与 `profile-master`（历史）都是合法用户名能撞上的记录键 —— 保留名单补入
这两项并禁用 `profile-` 前缀（撞名账号落 `user-<sha256>` 哈希键，不再覆盖记录）。

**测试**：host-smoke 新增 **23 号场景**（改名迁移的完整断言：旧键消失、root 沿用旧哈希与资料、
`profile-uids` 改名但 uid 不变、私有记录原位、归属表跟改、落盘会话不再写 admin、旧口令登录
`root` 仍 200、二次启动幂等）；场景 13 的 legacy 播种保持叫 `admin`（那正是它的输入），断言改为
「未被引导覆盖而是被迁到 root」；所有依赖引导账号的用例（host-smoke 8 处、security-suite 播种与
登录、state-directory、live 脚本）用户名改 `root`，security-suite 的归属夹具同步改名——
否则水平隔离用例会拿一个不存在的属主做比较；`client-smoke` 的翻译样例从 `邮箱` 改指仍在用的
`昵称`。`role: 'admin'` 与「最后一个管理员」等角色措辞一律未改。

**文档**：DETAIL 中英（用户管理一行、创建用户一行、引导账号名、忘记管理员密码的 `webauth/root`、
「`root`（角色 `admin`）」写法）、`docs/ARCHITECTURE.md`（记录表举例与「不再存邮箱」标注）、
`docs/SECURITY.md`（验证实操一行）、`docs/OPERATIONS.md`（§5 新增 0.0.4 → 0.0.5 特别注意：
改名迁移范围、uid 不变的含义、不可逆、备份要求、并存时不迁移的告警）、`README.md`（验收条目）。
`docs/SECURITY-VERIFICATION.md` §2 由 `node scripts/docs-matrix.mjs` 重建。

**验收**：`tsc` 两套零错误；`npm test` **22/22 步骤全绿**（含新增迁移场景与安全矩阵重建）；
`node scripts/check-manifest.mjs` 全绿；`npm pack --dry-run` 版本 0.0.5、文件数不变；
一次性真实 DSH 0.2.3-alpha.3 实例端到端 **29/29 项 PASS**（新增「引导文件写出的账号名是 root」，
并以 `root` 完成登录与全部管理员用例）。

## 0.0.4 — 下线模型分享能力与【分享管理】页，并一次性清理历史分享记录

**决定**（用户确认）：分享**整个能力**下线（不只是设置页），且旧分享记录在**首次启动时自动清理**。
此后每个用户只能使用自己在【设置】→【模型】里配置的 Key；管理员也不能再把自己的 Key 借给别人用。

**删除的功能面**：

- 浏览器：`SharesPage` 整块（约 137 行）、`settings.section` 的 `auth-shares` 注册、普通用户模型页里
  「管理员分享」行与「选用分享」按钮，按钮的 `source === 'shared'` 禁用判断；模型页说明文案改从语义
  词典 `t('models.intro')` 取（此前是硬编码句子，与词典各写一份，容易中英文漂移）。
- RPC：八个方法 `shareList` / `shareSelect` / `shareOwn` / `shareCreate` / `shareGrant` /
  `shareRevoke` / `shareGrants` / `shareUsage`。它们现在一律落到 `未知方法` **404**。
- 服务层（`profile-service.ts`）：`createShared` / `grantShare` / `revokeShare` / `grantsOf` /
  `listShares` / `selectShare` / `listGrantedProfiles` / `resolveSharedKeyUnattended`，
  以及 `DefaultDoc.share` 分支（默认选中的解析、余额查询、缓存键、`apiKeyFor` 都只剩自有路径）。
  `ProfileMeta.source` / `ownerName` 判别式一并去掉——它存在的唯一理由就是区分 own 与 shared。
- 存储层（`model-profiles.ts`）：服务端主密钥 `profile-master` + `loadMasterKey`、
  `sealShared` / `openShared`、`profile-shared-*` / `profile-grants-*` / `profile-received-*` 记录与
  `ProfileStore` 对应的 7 个方法、`SharedProfile` / `GrantTable` / `ReceivedShare` 类型。
  私有信封（口令派生 KEK + DEK 包裹）、`assertSameUser` 跨用户守卫、`profileKey` 两段键语法守卫**不变**。
- R1-ii provider 路由：不再为「分享出去的配置」注册路由（`syncRoutesFor` 少一条循环），
  自有配置那一路径与「未解锁即抛错」的 fail-closed 语义不变。
- R2 模型目录裁剪：`entitlement()` 只看自己的配置，顺手去掉原本只为 `ownerUid/profileId`
  形状存在的 `split('/').pop()` 补丁。
- i18n：`shares.*` 18 个语义词 + `models.useShare` + `models.sharedByAdmin` 从词典删除（剩 47 键，
  仍满足 `i18n.test` 的 `keys >= 30`）；短语表删 28 条（26 条随功能下线 + 2 条通用词
  `分享配置` / `分享`）。**那两条通用词必须删**：短语替换是子串改写，留着会把没删干净的中文
  句子里塞进英文片段（实测 `还没有分享配置。` → `还没有Shared profile。`，i18n 回归当场抓到）。
- 资源：删除 `assets/screenshot-shares.png`，`tests/live/shot-features.mjs` 去掉对应捕获。

**新增行为：首次启动清理历史分享记录（不可逆）**
`purgeShareRecords()` 在 init 里、`state.ready = true` **之前**执行：用凭据服务的 `listRecords()`
挑出 `profile-master` 与 `profile-shared-* / -grants-* / -received-* / -usage-*` 逐条 `deleteRecord`，
再把仍把默认指向已删分享的 `profile-default-*` 规范化为 `{v:1}`（于是该账号回到 INV-3 的「未配置即
阻断」，而不是留一个解析不到的悬挂引用）。键名匹配走 `model-profiles.ts` 导出的
`isLegacyShareKey()`——**键形状归存储层所有**，清理器与写入者必须共用同一套前缀，否则会误删私有配置。
私有配置、KDF 参数、uid 映射、归属表、邀请码、用户记录都不在删除范围内；清理失败只警告不阻断启动；
清理条数写进 init 日志（`step=purge-shares:removed=N normalized-default=M`）便于审计。

**顺带补的洞（保留名）**：`userRecordKey` 过去只把 `ownership` / `invites` / `retired-users` 列为保留名，
而 `profile-uids`（在用）与 `profile-master`（历史）都是**合法用户名**能撞上的记录键。现在保留名单加上
这两项并把 `profile-` 前缀整体禁用（撞名的账号自动落到 `user-<sha256>` 哈希键，行为不变、只是不再覆盖
记录），host-smoke 的新增场景对此有断言。

**测试改写**：security-suite 的 SHARE 分类由「403/清单不泄露密钥材料」改为**八个方法对普通用户与
管理员一律 404 `未知方法`** + 404 响应不含密钥材料（共 10 项，404 而不是 403 也要断言，否则将来误加回
半个接口无人发现）；AUTHZ 的方法清单去掉三个 `invite*`/`share*` 类误列；`profile-crypto` 删掉
主密钥与分享托管、授权表三类用例；`profile-envelope` 的「服务端没有一把密钥能解开私有配置」改用
陌生 KEK 断言（主密钥已不存在）；`profile-keys` 改写成两条私有记录写入；`profile-service` 删掉
「管理员分享」「分享用量」两个用例并把 `source: 'own'` 期望改为「不再有 source 判别式」；
`client-smoke` 的 `auth-shares` 断言反转为「面板不再注册」；`i18n.test` 的两处分享夹具改为
`models.setDefault` 与「分享短语已从表里消失且保持原文」。
**host-smoke 新增 22 号场景**：播种五种历史分享记录 + 一个指向分享的默认配置 → `apply()` →
断言残留被清、私有与 uid 与用户记录完好、默认配置退回未配置、用户名 `profile-uids` 建号成功且不覆盖
保留记录（落哈希键）。

**文档**：`docs/DETAIL.md` / `DETAIL.zh.md`（模型页一行、预览区去掉分享图、移植来源注明分享能力在
0.0.4 下线）、`docs/SECURITY.md`（摘要、角色威胁表删「被授权使用分享的用户」、密钥托管表删「管理员分享
的配置」、INV-3 去掉「也未被分享」、INV-4 改为删除/替换配置立即失效、权限表三行合并为两行）、
`docs/ARCHITECTURE.md`（三块 UI 改两块、存储与服务职责、两个记录键行标为历史键）、
`docs/OPERATIONS.md`（落盘表改历史键 + §5 新增「不可逆清理、升级前必须备份、回滚需重新分享」条目）、
`README.md`（简介、模块表、已知限制加一条、验收加 0.0.4）、根 README 索引行无需改（简介不含分享）。
`docs/RBAC-MODEL-PROFILES.md`、`docs/ROADMAP.md`、`docs/STORE-EVIDENCE.md`、两份兼容性文档与
`docs/UPSTREAM-CHANGELOG.md` 是上游设计/证据记录，正文保持原样。
`docs/SECURITY-VERIFICATION.md` §2 由 `node scripts/docs-matrix.mjs` 依新套件结果重建
（**160/160 通过、17 个分类**），`scripts/docs-matrix.mjs` 的 SHARE 分类标题同步改为
「分享已下线（八个方法一律 404）」。

**验收**：`tsc` 两套零错误；`npm test` **22/22 步骤全绿**（security-suite 17 分类全通过，SHARE 10/10）；
`node scripts/check-manifest.mjs` **78 条断言**通过（DETAIL 两篇各 4 图，全部存在且被 `files` 覆盖）；
`npm pack --dry-run` 36 文件、`assets/` 仅剩 4 张截图；一次性真实 DSH 0.2.3-alpha.3 实例端到端
**28/28 项 PASS**（新增两条：管理员 `shareOwn` → 404、404 响应不含密钥材料）。
真实宿主还暴露了一处本地化事实：`/auth/rpc/*` 的错误文案按**请求语言**渲染（用户偏好 →
`Accept-Language` → 缺省 en），所以实机上是 `Unknown method`，而离线替身钉住 `zh-CN` 时是
`未知方法`；端到端断言因此只锁状态码与「不泄露密钥材料」，不锁某一种语言的措辞。

## 0.0.3 — 移除自助注册与邀请码；界面截图纳入打包

**决定**（用户确认）：自助注册**彻底删除**代码，不留开关；邀请码体系**一并下线**（注册没了它就没有意义）。
新账号的唯一入口是管理员在【设置】→【用户管理】→「创建用户」。

**删除的功能面**：

- Host `src/index.ts`：`/auth/register`（页面 + `POST`）、`/auth/register/success` 引导页、
  `performRegister` / `handleRegister` / `registerPage` / `registerSuccessPage` 与只服务它们的
  `escHtml`、`RegisterResult` 类型；邀请码整块 `INVITES_KEY` / `INVITE_ALPHABET` / `inviteCode()` /
  `loadInvites()` / `persistInvites()`、`InviteRecord` / `InvitesPayload` / `InviteEntry` 类型、
  `UiAuthState.invites`、三个 RPC 方法 `inviteCreate` / `inviteList` / `inviteRevoke`、
  登录页 foot 的「注册账号」链接。
  夹在邀请码区块里的 `totpGenerateSecret()` 是 TOTP 共用工具，已单独安置到「TOTP 密钥生成」小节，
  没有被顺手删掉（它被 `totpGenerate` RPC 调用）。
- Client `src/client.ts`：`InviteRecord` / `InvitesResult` 类型、四个邀请码 state、`inviteList`
  刷新 effect、`createInvites` / `revokeInvite`、整块「邀请码管理（管理员）」卡片。
- i18n：`src/i18n-phrases.ts` 删除 **39 条**只被注册页 / 引导页 / 邀请码卡片使用的短语，
  登录页 foot 的短语键 `访问受保护 · ` 随之改为 `访问受保护`；仍被其它界面共用的
  `邮箱`、`密码强度：`、`通行密钥`、`TOTP 动态码` 逐条 grep 确认后保留。
  语义词典 `dictionaries()` 无注册相关键，未改动。

**行为变化**：`GET|POST /auth/register`、`GET /auth/register/success` → **404 `not found`**
（不是 302、不是 405）；`POST /auth/rpc/invite*` → **404 `未知方法`**。
仍在自动注册的脚本 / 书签必须改成管理员 `createUser`，已写进 `docs/OPERATIONS.md` §5 升级注意。

**数据兼容**：不做破坏性迁移。升级前生成的邀请码仍留在凭据记录 `webauth/invites` 里，新代码不再读写；
`userRecordKey` 的保留名清单继续保留 `invites`，防止新用户名与遗留键冲突。
`retiredUsers` 墓碑机制保留（它防的是删过的用户名被复用后继承旧归属，与注册无关）。
二因子提醒改由客户端既有的登录弹窗（`showTotpReminder`）覆盖，引导页不再有跳转目标。

**截图纳入打包**：`package.json` 的 `files` 增加 `assets`。
`docs/DETAIL*.md` 里的 `../assets/…` 写法经宿主解析规则核实为合法
（`dsh-plugin-detail` 的 `detailImage()` 按 `posix.join(dirname(document), destination)` 归一，
不越出包根即合法），因此**只补打包、不改链接**。linked 安装本来就能读到工作树里的图，
缺图只会发生在 `npm pack` / registry 安装之后 —— 所以 `scripts/check-manifest.mjs` 新增按宿主同规则
解析每张图并断言「文件存在**且**被 `files` 覆盖」的检查，防止再退化。
随注册下线删掉 `assets/screenshot-register.png` 与 `assets/screenshot-guide.png`，
`tests/live/shot.mjs` 去掉对应两处捕获；DETAIL 预览区改为 5 张现存界面图。

**测试改写**：`tests/host-smoke.mjs` 场景 18 由「注册 + 邀请码 13 项」改写为「注册面 404 + 管理员
`createUser` 建 `reg1`」——**下游场景 19 / 20 / 20b 复用同一个 `reg1`**（同名同密码），因此 TOTP、
2FA 登录、通行密钥管理面三块断言一字未改仍全绿；`tests/security-suite.mjs` section M 改为 7 项
404/文案下线断言，AUTHZ 清单去掉三个 `invite*`（否则拿到 404 会让 403 断言假性失败）；
`tests/login-page-check.mjs` 的引导页块换成 5 项 404 与 foot 断言；
`tests/client-smoke.cjs` 的邀请码卡片断言反转为「不再出现」并补一条「创建用户入口仍存在」。
`docs/SECURITY-VERIFICATION.md` §2 由 `node scripts/docs-matrix.mjs` 依据新的套件结果重建
（**154/154 通过、17 个分类**），引言与 A04 行的「邀请码注册」措辞同步去掉。

**验收**：`npm run build` 两套 tsc 零错误 + 客户端契约自检通过；`npm test` **22/22 步骤全绿**
（REG 分类 7/7、AUTHZ 15/15…）；`node scripts/check-manifest.mjs` 全绿且新增图片覆盖断言；
`npm pack --dry-run` 清单含 `assets/` 5 张 PNG；`node tests/live/webauth-live-check.mjs` 真实实例
端到端 **26/26 项 PASS**（原 21 项 + 注册下线新增 5 项）。

**元信息**：版本按三段语义递增 `0.0.2 → 0.0.3`（agent 自动迭代段，`minor` 未动）；
中英 `meta.description` 与包 `description`、根 README 索引行去掉「邀请码注册 / invite-code registration」。

## 0.0.2 — 修复客户端半边在 0.2.3 上激活失败（`reading 'dicts'`）

**症状**（用户在真实面板重启后实测报回）：插件管理页
`@jie2gg/dsh-plugin-webauth` 行报错
`TypeError: Cannot read properties of undefined (reading 'dicts')`。
Host 半边正常（登录门、`/auth/login` 200、未登录 `/api/*` 与 `/plugins` 401 均实测通过），
但浏览器半边 `apply()` 抛错 → 【用户管理】【分享管理】【按用户的模型】三个设置页整块不出现。

**根因**：`src/client.ts` 把宿主 locale 服务的方法摘出来裸调
（`const register = localeService?.register` 然后 `register(...)`）。DSH 0.2.3 的
locale 服务是**类实例**，词典表挂在 `this.dicts` 上
（`packages/client/locale/src/client/index.ts` 的 `register()` 第一处属性访问就是
`this.dicts`），裸调丢掉 receiver 就抛这条 TypeError，并把整个客户端插件的激活带崩。
上游 0.2.0 的实现是可以裸调的形状，因此这段代码在移植后第一次真实浏览器加载才暴露；
离线套件当时也照不出来，因为 `client-smoke` 的 mock `ctx.get('locale')` 返回 `undefined`，
这条分支根本没被执行过。

**修复**：
- `register` / `bind` / `effect` 一律改为**方法调用**（`localeService.register(...)`、
  `localeService.bind(...)`、`ctx.effect(...)`），并在 `LocaleService` 结构声明处写明这个约束；
- 接入宿主 locale 的整段包进 `try/catch`：宿主形状不符或热重载后重复注册
  （宿主对「同命名空间同语言已占用」会抛错）时退回内置词典，本地化失败不再拖垮插件其余功能；
- `tests/client-smoke.cjs` 补一段**类形状**的 0.2.3 locale 服务替身（词典表在 `this.dicts`、
  重复注册抛错），锁住三条回归：apply 不抛、`webauth` 命名空间的 zh + en 词典确实注册上了、
  未先 dispose 的第二次 apply 回退而不崩。

**验收**：`npm run build` 产物自检通过（`lib/client.js` 136 031 字节，
内含 `localeService.register("webauth", ...)` 的方法调用形状）；`npm test` **22/22 步骤全绿**；
`node scripts/check-manifest.mjs` 45 条断言通过。
面板侧生效方式：**刷新页面**即可（客户端 bundle 由 profile 以 `link:` 直接读工作树的
`lib/client.js`；若行错误仍在，再重启一次宿主让客户端图重扫）。

## 0.0.1 — 移植 dsh-ui-auth v0.7.2 并按 DSH 0.2.3 重写传输层

**来源**：`D:\dsh-ui-auth`（`dsh-ui-auth` v0.7.2，MIT，作者 0QwQ0）→ 本仓 `webauth/`
（`@jie2gg/dsh-plugin-webauth`，Apache-2.0）。功能面**完整移植**：登录门与全接口拦截、
注册 + 邀请码、用户管理与引导式改密、TOTP（RFC 6238）、通行密钥（WebAuthn / Passkey，含
手机扫码绑定与无用户名一键登录）、按用户隔离的模型与 API Key（口令派生密钥信封加密 +
管理员分享）、按登录用户隔离会话与工作区、mux 直播通道逐帧过滤、审计与限流锁定、
中 / English 双语。上游版本历史归档在 [docs/UPSTREAM-CHANGELOG.md](docs/UPSTREAM-CHANGELOG.md)。

**按 0.2.3-alpha.3 宿主接缝重写的部分**（上游依赖的接缝自 DSH 0.2.2-rc.2 起不存在）：

- 闸门接入点从「包装 `node:http` 监听器」改为订阅 `webserver/request` waterfall；
  放行时调用宿主的 `next()`，不留旁路。
- `/auth/*` 以 `webServer.register({ kind: 'prefix', path: '/auth', auth: 'anonymous' })`
  注册为官方公开路由；升级拦截改为 `webserver/upgrade` waterfall（宿主准入之后）。
- 准入身份从「现铸原生载体 Cookie（`connection.authorizeIndex` + `requestRejection`）」改为
  注册 `connection.authentication` 凭据校验器 + 自铸进程内 owner Peer
  （`connection.createPeer({ principal: { kind: 'owner' } })`）。
- `/api` 的 Remote 派发从「改写 Cookie 后转给宿主监听器 + 捕获 `ServerResponse`」改为
  `connection.createSharedFetchHandler('/api').fetch(request, peer)` 进程内调用，
  宿主返回的 Fetch `Response` 由新的 `respond()` 投影后写回（multipart `metadata` 投影语义不变）。
- `connection.authentication` 是**独立服务键**：cordis 拒绝读取未声明的接缝
  （实测报 `cannot get property "connection.authentication" without inject`），
  因此插件级 `inject` 增加该键。
- 宿主缺少上述任一接缝时 fail-closed：除 `/auth/*` 外一律 503 并打印明确版本提示，
  绝不降级成无门放行。
- mux 代理的上游地址改用 `webServer.getOrigin()`（0.2.3 不再暴露监听器 host/port），
  逐帧归属裁决与 `$events/result` 严格属主绑定保持原语义。

**命名与状态迁移**（避免与原插件同机冲突）：cordis 插件名 `webauth`、客户端模块 id
`@jie2gg/dsh-plugin-webauth`、locale 命名空间 `webauth`、凭据 scope `webauth/*`、
会话 Cookie 前缀 `webauth_<实例哈希>`、状态文件 `webauth-bootstrap.txt` /
`webauth-sessions.json` / `webauth-audit.jsonl` / `webauth-init.log`、日志前缀 `[webauth]`、
mux 代理头 `x-webauth-mux-proxy`。运维环境变量沿用 `DSH_AUTH_*` 前缀（不影响既有部署习惯）。

**仓库规范对齐**：`package.json` 改为本仓命名与 `engines.dsh >=0.2.3-alpha.3 <0.3.0`、
`peerDependencies @deepseek-ai/cordis ~4.2.0-alpha.2`、`exports` 暴露 `./client` 与
`./locale/*.json`、`icon`/`files` 齐备；新增 `locale/{en,zh}.json`、
`docs/DETAIL.md`、`docs/DETAIL.zh.md`、`icon.svg`、本仓 `README.md`；
`dsh.client` 声明 `immediately` 与 `inject`（settings-general + client-locale）。
构建链改为 `scripts/clean-lib.mjs` → `tsc -p tsconfig.host.json` → `scripts/bundle-client.mjs`，
`lib/` 按本仓约定不入库（与上游「产物一并提交」相反）。上游放在 `build/` 的两个构建脚本
移到了 `scripts/`（`bundle-client.mjs`、`docs-matrix.mjs`）——本仓根 `.gitignore` 把 `build/`
当作构建输出目录，留在原地会让**构建器本身不被跟踪**，一份新克隆就再也产不出 `lib/client.js`。测试门禁收进
`scripts/test.mjs`（逐步 PASS/FAIL 汇报），上游只跑在外部 DSH 安装上的 `live-*` 与
puppeteer 截图脚本移入 `tests/live/` 备用，`port-fidelity.mjs`（依赖上游 git 历史）与
`store-contract-check.mjs`（上游商城契约）不再随包携带。

**测试替身升级**：新增 `tests/helpers/host023.mjs`，按 `packages/host/webserver/src/index.ts`
复刻宿主管线（waterfall → 路由匹配 → `auth` 策略 → provider 准入 → handler；升级路径无具名
路由即销毁 socket），并以 `legacyServer()` 保留旧 harness 的 `server.emit('request'|'upgrade')`
写法，因此断言体零改写；`effect` 桩改为 cordis 语义（立即执行 setup、回收返回的 disposer），
响应等待改为 `settled()` 轮询（新管线全链路异步）。`tests/modern-gateway-response.test.mjs`
按新接缝重写为 11 例（进程内派发必须带上被交给它的 Peer、必须请求 identity 编码、
multipart / JSON / 未知 media type / 自定义 projector / 登录中途撤消的 fail-closed 语义）。

**验收**（本轮实测，DSH 0.2.3-alpha.3 / Node v24.22.3 / Windows）：

- `tsc -p tsconfig.host.json` 与 `tsc -p tsconfig.client.json` 零错误；esbuild 产物通过
  DSH 客户端契约自检（`__ModuleLoader__.load` + id + factory + `return module.exports`）。
- 离线套件 `npm test`：**21/21 步骤全绿**——安全套件 17 个分类全通过（HTTP 11/11、
  AUTHZ 18/18、WS-ISO 20/20、REG 19/19、TOTP 21/21…），响应桥契约 11 例、
  策略矩阵、profile 加密 / 信封 / 服务、user routes、i18n、独立状态目录全部通过。
- 仓库规范契约 `node scripts/check-manifest.mjs`：**45 条断言全通过**
  （包名与短名一致、`engines.dsh` 覆盖运行版本、`exports` 指向的产物存在、
  patch 行 id/name、icon 是自包含 SVG 且 ≤256 KiB、中英 locale 的 title/description/detail
  与 detail 目标文件均可读、files 清单齐备）。
- 端到端 `node tests/live/webauth-live-check.mjs`：**21/21 项全部 PASS**（提交态重跑一次仍 21/21），
  实例由脚本用一次性 CLI + profile 现装现起：未登录页面 302 → 登录页、未登录接口 401、
  登录页可匿名访问且含通行密钥入口、引导文件写出随机密码、管理员登录签发会话 Cookie、
  登录后 `GET /` 由宿主返回 index.html 且 index 里注入了 `@jie2gg/dsh-plugin-webauth` 客户端模块、
  自有 RPC 可用、**mux 升级经本插件代理并收到 `$events` ready 帧**、未登录 mux 被拒、
  普通用户只看到自己的会话列表、普通用户写端点 403 / 列全体用户 403、登出后旧 Cookie 回到 302、
  宿主日志无 fail-closed 告警也无未捕获异常。
- 本 profile `plugin_manager install_bundle`：**安装并启用成功，`warnings: []`、
  `application: applied`**，随后已置为**停用**（安装验收完成即恢复面板原有行为，
  下次启动不会被登录门拦住）。验收过程中修掉两处真实的 0.2.3 接缝错配：
  `connection.authentication` 必须进 `inject`（否则 apply 直接抛
  `cannot get property "connection.authentication" without inject`），
  `webserver/upgrade` 是**五元** waterfall（少一个参数会把 admittedPeer 当 `next`，
  mux 直通分支同步抛错、客户端只看到 closed early）。

**环境备注**：这台机器上 DSH 宿主进程以 `NT AUTHORITY\SYSTEM` 运行，而 profile 的
`node_modules` 链接自 `C:\Users\Administrator\AppData\Local\pnpm\store\v11`，
因此从本会话首次安装任意带依赖的本地 bundle 都会撞 `ERR_PNPM_UNEXPECTED_STORE`。
处理办法是给 SYSTEM 账号设一次全局 store 指向（`pnpm config set store-dir <Administrator store> --global`），
并在 `~/.dsh/profiles/web/.npmrc` 里留下同样的 `store-dir` 固定；两者都只是让安装可复用，
不改 profile 的包内容。安装后 `import.meta.resolve` 验证 `@simplewebauthn/server/helpers`、
`qrcode`、`ws` 与 `./lib/index.js` / `./lib/client.js` 都能从安装位置解析。

**已知限制**：宿主 Principal 仍是单机 `owner`，跨用户分离由本插件策略层与投影层负责；
`modern-policy.ts` 的端点清单按上游对 DSH 0.2.0 端点面的实测盘点，0.2.3 新增或改名的端点
对普通用户默认拒绝（fail-closed），需要放开时用 `uiAuth.registerPolicy()` 逐条登记；
`stream` 段策略仅在 mux 被代理时生效；通行密钥仍需 `localhost` 或域名 + HTTPS。
