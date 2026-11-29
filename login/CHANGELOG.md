# CHANGELOG

版本号三段语义（大版本 / 用户认可版本 / Agent 自动迭代版本）见 [../CONTRIBUTING.md](../CONTRIBUTING.md#版本号三段语义)。

## 0.0.6

让「点了登录直接跳到 forbidden」这件事能被查证，而不是靠读者描述。

- **提交动作的拒绝也可读**：来源栅栏是在路由准入阶段拒绝 `POST /login` 的，回答只有一个词 `forbidden`，浏览器就把它当页面显示出来——这正是用户看到的画面。中间件现在对 `POST /login`（`application/x-www-form-urlencoded`）也先问一次 `connection.admit`：状态仍是 403、`no-store`/CSP 不变，但回答换成同一份说明文档，并额外写明被拒的是 `POST /login` 这个请求本身。非 HTML 的调用方、其它方法的 POST、以及 `token`/`login` query 仍原路交回，栅栏那一行字一字未改。
- **服务端留证**：新增一份只存在于本次激活的最近拒绝记录（最多 8 条：时刻、方法、路径、`Host`、`Origin`、`Sec-Fetch-Site`、以及主机实际回答的 authority），经 owner 通道的 `rpc status` 以 `refusals` 读出。它只装请求头事实——**不含口令、摘要、cookie 或会话 id**——因此可以被设置页与运维同时看见，而不变成第二条秘密清单。
- **限流状态可见**：`rpc status` 新增 `blockedAccounts`（账号名 + 还需等待秒数），由决定拒绝的同一个失败窗口当场读出，两者不会互相矛盾；读者被告知「失败次数过多」却又一次成功时，这里能看清当时是否真在窗口内。
- **设置页**：状态卡新增「最近被拒的地址」与「当前被限流的账号」两块，中英双语，并附一句判断口径：出现拒绝记录＝地址层面被挡，跟账号无关。
- **测试**：116 → 120 项。新增：提交被栅栏拒绝时给出文档（含 `POST /login`、`Origin`、`Sec-Fetch-Site`）且记录事件、事件体不含 `password` 字样、无凭据的提交仍交回路由、非 HTML 的提交保持栅栏原答案、`held()` 只列出仍在窗口内的账号并按剩余时间排序。
- **实机**：离线 120 项全绿；`verify-live.mjs` 39 项断言全部符合预期；裸 socket 复核被拒地址的六种拼法——五种 HTML 场景全部得到可读文档，仅 `Accept: application/json` 那一条保持原本一行 `forbidden`。`scripts/read-server-state.mjs` 用密码会话登录后读回 `refusals`，确认记录通路端到端可用。

## 0.0.5

登录页回显"这台主机到底收到了什么"，让 `forbidden` 可以被读者自己读出来。

- **回显行**：登录页底部多一行安静的小字：`主机收到：Host=… · Origin=… · Sec-Fetch-Site=… · listening=<监听地址> (<scheme>)`。DSH 的来源栅栏只看这四个事实，而读者从地址栏看不到它们 —— 于是"一直提示 forbidden"从一句感受变成一行可核对的数据（例如 `Host` 与 `listening` 不一致就是地址拼法问题；`Origin` 端口不同同样是；两者一致却仍失败才轮到账号或限流）。
- **不泄密**：回显只带请求头事实，绝不打印 `Cookie`、口令、摘要或会话 id；`Accept-Language` 决定中英文；监听地址没有 URL 拼法（非回环带 zone）时写作 `unknown`。栅栏拒绝时那份说明页早已带 `Host`/`Origin`，这次是让**正常登录页**也带上，便于对照。
- **测试**：115 → 116 项（文档级断言回显内容与"不出现 cookie/口令"，路由级断言 `Host` 与 `listening` 同源渲染）。

## 0.0.4

登录成功后真正进入 DSH 主页。两个独立缺陷叠在一起，让"登录成功"在浏览器里看起来像失败。

- **深路径下的相对 `Location` 解析错了**：跳转挑战回应的请求可能停在任意深度（`/session/01HQ…`），而 `Location: ./login` 是按**被答复的那个 URL 的目录**解析的，于是浏览器去了 `/session/login` —— 既不是登录页，也仍是页面路径，于是再被 302 一次，形成 `?next=session/login` 的自我追逐，直到浏览器放弃（实测 10 跳仍未落地）。修法是按 Host 被请求的段数逐段爬回挂载根（`upToMount` / `loginTarget`），`/` 下是 `login`，`/session/x` 下是 `../../login`；爬的段数只数应用可见的路径，所以剥离前缀的代理下前缀原样保留，两种拼法都对。
- **登录成功被落到一个 404 上**：这台主机只在挂载根提供应用外壳，`/session/<id>`、`/workspaces`、`/settings` 这类是客户端路由，即便完全已登录也是 404（本机 token 会话同样如此，实测确认）。因此带着 `next` 的 303 会把一次成功登录送到死路上。新增 `resolveLanding`：用 `webServer.readResource(request, peer)` **在进程内**问一次「这个地址这台主机服务吗」（不带 cookie、不做 Host 检查、不走网络），服务就照原样落地，不服务就落到应用根，并在 Host 日志写明原因。探针本身报错时**保留**读者要的路径——未知的回答不构成绕路的理由。已登录者点开 `/login?next=…` 走同一条规则。
- **判定用真实浏览器语义**：新增 `scripts/browse-login.mjs`，逐跳手动跟随重定向（每跳保存 `Set-Cookie`、按 `new URL(location, 当前 URL)` 解析），并识别落点是应用外壳、登录页、首次设置表单、token+配对页还是拒绝说明页。此前的单次 `fetch(redirect:'follow')` 检查会把中间跳的 cookie 丢掉，从而把一次能用的登录读成循环——这条教训写进了脚本注释。
- **测试**：112 → 115 项。新增：爬升高度的各级拼法、404 路由改落主页并记日志、服务中的 `next` 精确保留、探针报错时保留、无 readResource 时维持原契约、已登录点开 `/login?next=` 同样受规则约束。根路径与页面路径的两条断言同步更新为爬后的拼法。
- **实机**：7 条浏览链路全部落在预期页面（冷开 `/` → 登录页；提交 → **DSH 主页（含 boot graph）**；深链弹回登录页且带上 `next`；从弹回处登录 → **DSH 主页**；已登录点 `/login` → 主页；退出 → 登录页；退出后开 `/` → 登录页）。稳态回归 `verify-live.mjs` 39 项断言仍全部符合预期。

## 0.0.3

修掉一个会让人误判的问题：用地址别名访问时被 DSH 的来源栅栏拒绝，页面只剩下一个词的 `forbidden`，看起来像登录失败。

- **根因**：DSH 在读取任何凭据**之前**先做 Host/Origin/`Sec-Fetch-Site` 检查（防 DNS rebinding 与跨站），不合格一律 403，且这个检查对匿名路由（包括 `/login`）同样生效。0.0.2 的根路径挑战只问了「有没有凭据」，于是把这类请求 302 到 `/login`，再让栅栏在那儿回一具裸 403——密码根本没被看过。
- **修法的方向**：挑战改问 `connection.admit()`（来源栅栏 + provider 链一次问完）。已登录 → 原路交给路径主人；401 → 才跳登录页；**403 → 不再跳转**，HTML 导航直接得到一份说明页（状态仍是 403，头仍是栅栏那套 `no-store`/CSP），写明这台主机实际回答哪个地址、请求带来的 `Host` 与 `Origin` 是什么、要接受这个地址该加哪个启动参数（`--trusted-host <host>`），并说明「密码没被校验，问题不在账号」。
- **边界守住的几条**：只有 `GET` + `Accept` 含 `text/html` 会被改写；API 调用、`POST`、资源加载仍收到栅栏原本那个一行的 `forbidden`，一个字节都没变；监听地址没有 URL 拼法（非回环带 zone 的绑定）时也原路交回，不编造一个能点的地址。`/login`、`/logout` 同样落在说明页覆盖范围内——否则读者正是停在那一页看到裸 403。
- **可诊断**：每一次这种拒绝写一行 Host 日志，带上被拒的 `Host`、`Origin`、路径与「加哪个 `--trusted-host` 就能接受它」，让运维不必猜 403 是谁发的。
- **测试**：108 → 111 项。新增：403 走说明页且仍不改状态码、API 与 POST 仍原路交回、无 URL 拼法时不列链接、日志行的内容。回归：稳态实机 39 项断言全部符合预期（根路径 302、`/?login=token` 仍是 token+配对文档、登录后 `/` 200、`/api` 200、WS 升级 101、退出后重放 401、限流 429）。

## 0.0.2

未登录访问 `/` 直接进入登录页；这台主机还没有账号时，登录页当场设置第一个账号。

- **根路径**：`claimRoot` 默认改为 `true` —— 未登录的 HTML `GET|HEAD /` 由 401（或另一插件的 token/配对文档）变成 302 到 `./login`。三类请求仍然原路交回：带 `token` 或 `login` query 的请求（启动 URL、QR 兑换、`/?login=token` 的 token+配对页），以及任何已经持有凭据的浏览器（`/` 照旧渲染 SPA）。关掉 `claimRoot` 即回到 0.0.1 的行为。
- **回路**：登录页的「改用 token / 配对码登录」链接从 `./` 改为 `./?login=token`，因为 `./` 现在会被自己的挑战接走；`otherMethodsAtRoot()` 为假时不渲染该链接。链接以常量 `ALTERNATIVE_METHOD_PATH` 导出，便于两侧对齐。
- **首次设置窗口**：配置新增 `firstRunSetup`（默认 `true`）。账号表为空时，`/login` 渲染 setup 模式——标题「设置第一个账号」、多出「重复密码」字段、`autocomplete="new-password"`、并在提交前写明“完成这个表单的人就是第一个账号的持有者，窗口在有账号后立即关闭，本机 token 始终能进”。`POST /login` 按账号表选分支：空表 → 校验两次密码一致 → `store.add` → 直接建会话签 cookie → 303，并写一条 Host 日志；两次密码不一致 → 401 且高亮 confirm 字段、什么都不写；别人抢先建号 → 409 并以登录页作答（此时确有账号可试）；窗口被配置关掉 → 403 明确拒绝自助设置。失败限流与节流对设置分支同样生效，扫描器刷空主机也要付 scrypt。
- **状态可见性**：`LoginStatus` 新增 `firstRunSetup`，值由「配置允许」与「账号表仍为空」两个事实当场合成，设置页状态卡多一行「首账号窗口」（开放 / 已被第一个账号关闭 / 已被配置关闭），不会出现计数与窗口状态互相矛盾的读数。
- **测试**：90 → 108 项。新增覆盖：根路径 302、`?token=`/`?login=` 交回、已登录 passthrough、非 HTML 与 API 与 POST 不受挑战影响、关闭挑战时根本不注册中间件、entry-url 入口内容、setup 渲染与状态码（303/401/403/409/429）、`firstRunSetup` 开关两态、回链常量拼写。为此把路由注册接到一个最小 stub scope 上，中间件层第一次被单元测试覆盖。
- **顺带修正**：`POST /login` 缺 Host 头的分支不再重复 cookie 逻辑（抽出 `establishSession`，两条门共用同一段签发）；空主机 + 窗口关闭的旧断言从 401 改为 403，与"这是策略拒绝而非凭据不符"一致。

## 0.0.1

首个可用版本：外部浏览器可以用账号密码登录，本机 launch token 路径不变。

- **登录凭据**：新增第三个 `connection.authentication` provider，只认自己签的 `dsh-login-<sha256(authority)>` 会话 cookie；`v1.<body>.<HMAC-SHA256>` 格式、authority 绑定（HTTP 用 `host:port`、HTTPS 用 origin）、绝对寿命不续期，属性为 `HttpOnly; SameSite=Strict; Path=/`，TLS 监听加 `Secure`。签名密钥是凭据记录 `login/session-secret` 里的 32 字节随机值，记录损坏时报错而非重置。
- **登录入口**：`/login`（`GET` 出文档、`POST` 校验）与 `/logout`（`required`）。文档是服务端渲染的纯 HTML 表单，禁脚本可用，按 `Accept-Language` 出中英文，失败文案按 code 选择而不回显 Host 的英文消息；`/login` 只注册一条 exact 路由（webserver 对重复路径会抛错）。所有链接与跳转一律目录相对，以适配剥离前缀的反代。
- **开放重定向防线**：`next` 只接受由普通字符组成的相对路径（可带 query），`//host`、`http://host`、`\host`、含 `..` 或空段、超 512 字符一律回落应用根；凭据只走响应头，不进 URL。
- **账号存储**：`login/accounts` grant 记录保存 `username + 16 字节随机盐 + 64 字节 scrypt(N=16384,r=8,p=1) 摘要 + 参数 + 时间戳`；读写一律走 `ctx.credentials.modifyRecord`，进程内串行化写；损坏的记录（版本不认识、盐或摘要不可解码、`N` 非 2 的幂、用户名重复）在读、登录、保存三处都报 `storage-error` 并指名字段与处理位置，不被当作空表。口令只单向进入，任何返回体都不带盐或摘要。
- **会话与权限**：会话表在插件作用域内存里，每个会话一个 `{ kind: 'owner' }` Peer，因此登录用户与本机 token 用户同权（owner 不经 remoteAccess 策略，`/api` 精确 Fetch 路由只放行 owner）；退出登录先摘表再 `dispose()` Peer，所以同 cookie 的下一次请求立即 401；`maxSessions` 超限淘汰最久未用的会话；Host 重启结束全部会话。
- **限流**：按账号名的滑动失败窗口（默认 8 次 / 60 秒）超限返回 429 与 `Retry-After`；未知账号也付一次 scrypt 推导，使时序上分不出「账号不存在」与「密码不对」；`minLoginIntervalMs` 用固定间隔把尝试摊开（等待落在响应上，从不拒绝合法读者）。
- **退出登录的清理范围**：清掉本浏览器实际呈现过的 `dsh-login-*` 与 `dsh-auth-*` cookie 副本（token cookie 名可由 authority 推出，无需它的密钥），无关 cookie 一概不动。
- **配置**：`enabled`、`sessionLifetimeHours`、`maxSessions`、`maxFailures`、`failureWindowSeconds`、`minLoginIntervalMs`、`redirectUnauthenticated`、`claimRoot`、`bootstrap{username,passwordRef}`，全部有默认值；`bootstrap` 只在账号表为空时落地一次，密码取凭据引用（存储值优先，回落启动环境变量）。
- **挑战中间件**：`redirectUnauthenticated` 打开时，未登录的 HTML 导航 302 到 `./login?next=…`；带 `token`/`login` query、`/`（除非 `claimRoot`）、`/login`、`/logout`、`/connect`、`/api/`、`/pairing/` 以及非 HTML 请求一律放行，provider 报 503 时也不改道。`webserver/entry-url` 追加 `open:false` 的 `/login` 入口。
- **设置页**：`settings.section`（`id: login`，`order: 26`）加图标，含登录状态卡、账号列表与删除、添加账号、改密码、在线会话列表（每行可按其展示的 8 字符标识结束那个浏览器的会话）与退出入口；文案走 `settings.login` 命名空间的中英词典，其余语言回落英文。浏览器侧调用 `/api/login/rpc`（`status`/`list`/`add`/`remove`/`setPassword`/`revoke`），沿用同仓 `ssh` 插件的 classic-script 形状与 finalize 校验。
- **会话寻址**：`SessionTable` 新增 `revokePrefix`，按会话标识前缀寻址（前缀短于一行展示的 8 字符即拒绝，命中多个则报 `ambiguous` 并一个都不动），并开放 `mintSid` 接缝供测试固定标识；设置页据此可以踢掉别的浏览器，而不必把完整会话标识交出去。
- **测试**：90 个离线用例覆盖 base64url 往返与规范性、scrypt 摘要与损坏参数、cookie 验签/过期/authority 与 scheme 绑定、provider 链上的互不越界、会话淘汰/撤销/前缀寻址、失败窗口与节流、`next` 白名单、`/login` 各状态码与 cookie 属性、`/logout` 的清理范围、store 记录损坏与写串行化、RPC 白名单与错误映射、登录文档的语言与转义。另有 `scripts/verify-live.mjs` 在运行中的 Host 上跑 31 项 HTTP 断言（含 token 路径与根登录文档的回归）。
