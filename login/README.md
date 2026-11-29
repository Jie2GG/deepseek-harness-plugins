# @jie2gg/dsh-plugin-login

给 **从别的机器访问 DSH** 的人一条账号密码通道：一个匿名 `/login` 登录页、一份属于插件自己的会话 cookie、一个在「设置 → 登录账号」里管理账号的页面。主机自己启动时打印的 **launch token 路径原样不动**——cookie 名、签名密钥、根路径交换、入口 URL 全归 token 插件所有，本插件一样都不碰。

面向用户的文案见 [docs/DETAIL.md](docs/DETAIL.md)（中文见 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)）。

## 目录结构

```
login/
├── package.json                  # bundle 清单：dsh.bundle.patch + dsh.client
├── cordis.patch.yml              # 插入一行 Host plugin：id 为 `login`
├── tsconfig.json                 # NodeNext ESM，src/ → lib/，client 只做类型导入
├── icon.svg                      # 门 + 钥匙孔
├── scripts/clean-lib.mjs         # 每次构建先清空 lib/
├── scripts/finalize-client.mjs   # 剥掉 TS 的 `export {};` 并证明产物是 classic script
├── docs/DETAIL.md / DETAIL.zh.md # 插件详情页（各一张特性图）
├── docs/preview.svg              # 特性图：登录卡片 → 应用窗口，token 路径留在原处
├── locale/en.json / zh.json      # meta.title / meta.description / meta.detail
├── src/
│   ├── index.ts                  # name / inject / Config / apply：装配与 bootstrap
│   ├── config.ts                 # 全部可调项与默认值
│   ├── store.ts                  # login/accounts 与 login/session-secret 两条记录
│   ├── password.ts               # scrypt 摘要与两个校验门
│   ├── cookie.ts                 # authority 绑定的签名 cookie
│   ├── sessions.ts               # 进程内会话表与它的 Peer
│   ├── limiter.ts                # 失败窗口与尝试节流
│   ├── provider.ts               # connection.authentication 注册项
│   ├── routes.ts                 # /login、/logout、挑战中间件、entry-url
│   ├── login-page.ts             # 服务端渲染的登录文档
│   ├── rpc.ts                    # /api/login/rpc 方法白名单
│   ├── types.ts                  # 失败词汇、视图、LoginError
│   ├── base64url.ts              # 无填充 base64url 往返
│   └── client.ts                 # 浏览器半边：settings.section 页
└── tests/                        # 离线测试：针对 lib/ 的纯 node:test（先构建）
```

## 当前部署里的认证关系

这台 DSH（web profile，源码启动，监听 `127.0.0.1:3080`）的浏览器认证是这样分层的：

| 环节 | 归属 | 本插件的关系 |
| --- | --- | --- |
| Host/Origin 信任栅栏 | `@deepseek-ai/dsh-client-connection`（`trustedHosts` 由 `dsh web --trusted-host`/`--public-url` 提供） | 完全复用；匿名路由同样要过栅栏，不过栅栏一律 403 |
| 凭据 provider 注册表 | 同上，`ctx.connection.authentication` | 追加第三个 provider，排在 token 与 remote 之后 |
| 启动 token → `dsh-auth-*` v1 cookie、`/connect` v2 cookie | `@deepseek-ai/dsh-host-authentication-token`，密钥记录 `client-connection/browser-session` | 不读写它的 cookie，也不参与它的 17-authority 过期策略 |
| 根路径登录文档（token 粘贴 + 设备配对）、QR/配对 cookie | `@deepseek-ai/dsh-client-remote-connection`，密钥记录 `client-remote-connection/browser-session` | 它拥有 exact `/` 路由；本插件只在 `claimRoot: true` 时才对未认证的根路径 GET 抢先作答 |
| Peer 权限 | `@deepseek-ai/dsh-api-remote-access` + `@deepseek-ai/dsh-api-gateway` | 登录用户是 `{ kind: 'owner' }`，与 token/配对登录同权；owner 不经策略检查，`/api` 精确 Fetch 路由只对 owner 开放 |
| HTTP 载体 | `@deepseek-ai/dsh-host-webserver` | 注册 `/login`、`/logout` 两条 exact 路由 + `webserver/request` 中间件 + `webserver/entry-url` 入口 |
| 机密存储 | `@deepseek-ai/dsh-credentials-local`（`$DSH_HOME/.credentials.yaml`） | 新增两条 grant 记录：`login/accounts`、`login/session-secret` |

要点：登录方式是**可叠加**的。DSH 的认证是 provider 链，谁先返回活 Peer 谁就赢；本插件只认自己那份 `dsh-login-<sha256(authority)>` cookie，所以三条路径（token、配对、密码）互不覆盖。

## 安装与启用

```
plugin_manager → install_bundle → target: D:\deepseek-harness-plugins\login
```

安装即向 profile 追加一行 `insert`（bundle patch 自带），随后需要一次 profile 重组才生效：`set_plugin`（`entryId: "include:login"`，`enabled: true`）即可触发重组；HMR 在位时不需要重启进程。

**没有账号时的行为**：`/login` 会明确说「这台主机还没有存储任何账号」，并给一条回到根路径（token / 配对）的链接。此时内部 token 登录完全不受影响——这也是「忘记密码」的兜底：本机永远能进去改。

## 第一次登录

两条路，选一条：

1. **设置页**（推荐）：本机用 token 登录后，进入「设置 → 登录账号」，在「添加账号」里填用户名与密码。密码只写不回显。
2. **bootstrap 配置**：没有浏览器会话时也能起账号——

   ```yaml
   - id: login
     name: '@jie2gg/dsh-plugin-login'
     config:
       bootstrap:
         username: admin
         passwordRef: DSH_LOGIN_PASSWORD
   ```

   `DSH_LOGIN_PASSWORD` 走凭据引用：优先取凭据库里的同名 ref，没有则回落启动环境同名变量（`DSH_LOGIN_PASSWORD='…' dsh --profile web`）。只在账号表为空时落地一次，之后由设置页接管。

## 配置

| 字段 | 默认 | 含义 |
| --- | --- | --- |
| `enabled` | `true` | 关掉：不注册 provider、路由、页面；已存记录保留 |
| `sessionLifetimeHours` | `12` | 会话与 cookie 的绝对寿命（1–8760），不滑动续期 |
| `maxSessions` | `16` | 同时在线会话上限，超出淘汰最久未用的那个 |
| `maxFailures` | `8` | 窗口内允许的失败次数 |
| `failureWindowSeconds` | `60` | 一次失败计多久 |
| `minLoginIntervalMs` | `200` | 同一账号两次尝试的最小间隔（等待落在响应上，不拒绝） |
| `redirectUnauthenticated` | `true` | 未登录的 HTML 导航 302 到 `./login?next=…` |
| `claimRoot` | `true` | 是否也接管未登录的根路径 GET；关掉即把 `/` 完整交回 token/配对文档 |
| `firstRunSetup` | `true` | 账号表为空时，登录页是否当场变成“设置第一个账号”的表单 |
| `bootstrap` | `{username:'',passwordRef:''}` | 可选的首账号 |

字段在激活时读取：改一个值会重启插件，并随之结束它持有的会话。

## HTTP 接口

| 路由 | auth | 行为 |
| --- | --- | --- |
| `GET /login` | anonymous | 登录文档（按 `Accept-Language` 出中英）；账号表为空且窗口开着时渲染 **setup 模式**（多一个「重复密码」字段）；已登录则 303 到 `next`；`?out=1` 显示「已退出」 |
| `POST /login` | anonymous | `application/x-www-form-urlencoded`，字段 `username`/`password`/`next`（setup 模式另有 `confirm`）。已有账号：成功 303 + `Set-Cookie`，口令错 401，限流 429 + `Retry-After`。空账号表：建号并直接登录（303），两次密码不一致 401，被别人抢先 409，`firstRunSetup: false` 时 403；其它 400/405 |
| `GET`/`POST /logout` | required | 撤销本会话的 Peer，并清掉本浏览器呈现过的 `dsh-login-*` 与 `dsh-auth-*` cookie 副本；303 到 `./login?out=1` |
| `GET`/`HEAD`/`POST /api/login/rpc` | 共享 `/api` 精确 Fetch 路由（仅 owner Peer 可达） | 方法白名单 `status`/`list`/`add`/`remove`/`setPassword`/`revoke`；`revoke` 按会话行展示的 8 字符标识寻址，前缀指向多个会话时拒绝而不是猜 |
| `webserver/request` 中间件 | — | 只处理 `GET`/`HEAD` 且 `Accept` 含 `text/html` 的请求；先问 `connection.admit`（来源栅栏 + provider 链一次问完）：已登录 → 原路交回；缺凭据 → 302 到登录页（`Location` 按当前深度逐级爬回挂载根，见「登录后落在哪」）；**被栅栏拒绝（403）→ 就地出说明页，不再跳转**。API、资源与非 HTML 调用一个字节都不改 |
| `webserver/entry-url` | — | 追加 `{ label: 'login', url: <root>/login, open: false }` |

会话 cookie：名字是 `dsh-login-<base64url(sha256(authority))>`，值是 `v1.<base64url body>.<base64url HMAC-SHA256>`，body 里带 `authority`、`sid`、`iat`、`exp`；属性固定为 `HttpOnly; SameSite=Strict; Path=/; Max-Age; Expires`，监听器是 TLS 时再加 `Secure`。签名密钥是 32 字节随机值，存在 `login/session-secret` 记录里，损坏时直接报错而不是重置（否则所有已登录浏览器会被静默踢掉）。

## 根路径与首次设置

`claimRoot` 默认开着，所以外部用户只要打开 `http://<authority>:3080/` 就会落到登录页（302 到 `/login`，地址栏停在 `/login`）。三件事被刻意留在原处，中间件会让路：

- 带 `?token=` 的请求 —— 主机启动时打印的那条 URL 照旧直接签 `dsh-auth-*` 并进应用；
- 带 `?login=` 的请求 —— `?login=qr` 仍是 QR 兑换，`?login=token` 仍是 remote-connection 那份「粘贴 token + 设备配对」文档（登录页底部的回链就指它）；
- 任何已持有凭据的浏览器 —— provider 链认出来的 peer 直接放行，`/` 照旧渲染 SPA。

不接受这个默认就把 `claimRoot` 设回 `false`，`/` 完整交还给 token/配对文档，`/login` 仍可用。

**首次设置**是一扇一次性的门，不是一个注册开关：账号表为空时登录页直接变成「设置第一个账号」表单，谁先填完谁就是第一个账号的持有者，页面在提交前就把这件事写明；一旦有账号，同一个页面立刻回到普通登录。窗口只在这段空档里成立，因此不需要事后关闭，也不会让第二个人塞进第二个名字（竞态按 409 拒绝，并把页面切回登录）。不想要这扇门的部署设 `firstRunSetup: false`：空主机改为明确拒绝（403），首账号只能由已登录的本机用户在设置页建立，或由 `bootstrap` 引用落地。

### 页面只出现 `forbidden` 一个词

那不是登录失败，是**根本没走到读密码那一步**。DSH 在读任何凭据之前先检查 `Host`/`Origin`/`Sec-Fetch-Site`（防 DNS rebinding 与跨站），只接受三种 authority：回环（`127.0.0.1`、`localhost`、`::1`）、监听器自己绑定的地址字面量、以及启动时 `--trusted-host` 点名的 authority。用机器名、hosts 别名、或 Origin 端口与 `Host` 不一致都会撞上它，而且这对匿名路由（含 `/login`）同样生效——所以「打开登录页很正常，提交后只见 forbidden」绝大多数是地址拼法问题，不是密码问题。

0.0.3 起，这类请求不再被 302 支开到登录页再撞第二次墙：中间件先问 `connection.admit`，栅栏已拒绝就地回一份说明页（状态仍是 403，`no-store`/CSP 照旧），写明主机实际回答哪个地址、你的请求带了什么 `Host` 与 `Origin`、要接受这个地址该加哪个参数，并说明密码没有被校验。0.0.6 起**提交动作也一视同仁**：栅栏是在路由阶段拒绝 `POST /login` 的，原本浏览器只会把 `forbidden` 一个词当页面显示 —— 现在 urlencoded 的登录提交同样得到那份说明页（并写明被拒的是 `POST /login`）。非 HTML 的调用方与其它方法的 POST 仍拿到栅栏原本那一行 `forbidden`，一字未改。

每次拒绝同时进两处可核对的记录：Host 日志一行（含可直接照抄的 `--trusted-host` 写法），以及本次激活内存里的最近 8 条 —— `rpc status.refusals` 与设置页「最近被拒的地址」，字段只有时刻、方法、路径、`Host`、`Origin`、`Sec-Fetch-Site` 与监听 authority，**不含口令、摘要、cookie 或会话 id**；另有 `rpc status.blockedAccounts` 列出此刻仍在失败窗口里的账号与剩余秒数（由决定拒绝的同一个窗口当场读出，不会互相矛盾）。

```
login: refused POST /login with 403 from the source fence; Host=win-kdqjj112sbp:3080 Origin=http://win-kdqjj112sbp:3080 Sec-Fetch-Site=same-origin — this listener answers 10.100.1.2:3080 (start with --trusted-host win-kdqjj112sbp:3080 to accept this one)
```

```sh
# 于是这个地址就能用了
dsh --profile web --no-open --host 10.100.1.2 --port 3080 --trusted-host win-kdqjj112sbp
```

**正常登录页也带一行小字回显**：`主机收到：Host=… · Origin=… · Sec-Fetch-Site=… · listening=<监听地址> (<scheme>)`。来源栅栏只看这四个事实，而它们在地址栏里看不见 —— 有了这行，「一直提示 forbidden」就从一句感受变成一行能核对的数据：`Host` 与 `listening` 不一致、或 `Origin` 端口不同，都是地址拼法问题；两者一致却仍失败，才轮到账号或限流。回显只带请求头事实，绝不打印 cookie、口令、摘要或会话 id。

### 登录成功后落在哪

两条规则，都是为了让「登录成功」在浏览器里真的等于「看到 DSH 主页」：

1. **跳转的 `Location` 逐级爬回挂载根。** 挑战可能回应任意深度的请求（`/session/01HQ…`），而相对 `Location` 是按*被答复的那个 URL 的目录*解析的：从 `/session/x` 写 `./login` 会去 `/session/login` —— 那不是登录页，且仍是页面路径，于是再被 302，`?next` 还越滚越歪，浏览器最终报重定向过多。插件按 Host 被请求的路径段数生成 `../`（`/` 下是 `login`，`/session/x` 下是 `../../login`），数的是**应用可见**的段数，所以剥前缀的反代下前缀原样保留，两种部署都落对。
2. **`next` 只在主机真的服务那个地址时才用。** 这台主机只在挂载根提供应用外壳，`/session/<id>`、`/workspaces`、`/settings` 属于客户端路由——**即使完全已登录也是 404**（token 会话实测同样）。所以带 `next` 的 303 若直接落地，一次成功登录会被扔到 404，看起来像登录失败。登录签发会话后用 `webServer.readResource(request, peer)` **在进程内**探一次（不带 cookie、不做 Host 检查、不走网络）：服务就照原样落地（例如 `/export/log.jsonl` 这类真被服务的文件），不服务就落到应用根，并在 Host 日志写明原因；探针自己报错时**保留**读者要的路径，因为一个未知的答案不构成绕路的理由。已登录的浏览器点开 `/login?next=…` 走同一条规则。

判定这两件事用的是 `scripts/browse-login.mjs`：它逐跳手动跟随重定向，每跳都保存 `Set-Cookie`，并按 `new URL(location, 当前 URL)` 解析——单次 `fetch(redirect:'follow')` 会丢掉中间跳的 cookie，曾把一次能用的登录读成死循环，这个教训写在脚本注释里。

## 已知限制

- **会话不跨重启**：会话表在进程内存里，Host 重启后所有人都要重新登录（token cookie 反而更耐久）。这是「退出即刻生效」的代价。
- **DSH 只在挂载根提供应用外壳**：`/session/<id>`、`/workspaces`、`/settings` 这类是客户端路由，主机对它们回 404——已登录的 token 会话也一样（实测）。因此登录成功默认落在应用根，由前端自己路由；只有 `next` 指向一个**真被服务**的地址才会原样落地。这不是本插件的选择，而是 `dsh-host-frontend-static` 的 fallback 语义，插件只是不去把成功登录变成一次 404。
- **`/` 的默认落点被本插件接管，代价是那份 token+配对文档挪了位**：`claimRoot` 开着时，未登录访问 `/` 会 302 到 `/login`，于是 remote-connection 的「粘贴 token + 设备配对」卡片不再出现在 `/`，只能从 `/?login=token`（登录页底部有回链）或 `/login` 自己的入口进。它没有给第三方登录方式留插槽，所以这是让位而不是共存；不接受就用 `claimRoot: false` 完整还回去。启动时打印的 `?token=` URL 与 QR 兑换始终不受影响。
- **首次设置向“第一个到达的人”开放**：窗口开着时，任何能通过 DSH Host/Origin 栅栏到达这个端口的访客都能建立第一个账号（同网段即同资格）。缓解是一次性窗口、页面事先写明、有账号即关闭、以及 `firstRunSetup: false` 可彻底关掉。已经用过一次的主机不会再经过这扇门。
- **退出登录无法撤销别人的 token cookie**：token cookie 没有服务端撤销表，`/logout` 只能清本浏览器里的那一份副本。
- **过期会话靠下一次请求回收**：没有定时器；一个不再发请求的过期浏览器会暂时占住它的槽位（受 `maxSessions` 上限约束）。
- **明文 HTTP 下口令与 cookie 都不加密**：插件不制造 TLS，也不改监听器；对外提供服务前应把 TLS 放在监听器或反向代理上。
- **登录用户是全权 owner**：能读写工作区、能触发工具执行、能应答审批。这不是沙箱：账号只回答「你是不是这台主机的主人」。
- **`/api/login/rpc` 对所有 owner Peer 开放**：用 token 登录的本机浏览器同样能增删账号——与 DSH 现有的 `owner` 语义一致。
- **设置页走绝对路径 `/api/login/rpc` 与 `/logout`**：与同仓 `ssh` 插件一致，假定应用挂在 authority 的根上；剥离前缀的反代下，登录页本身（相对链接）不受影响，设置页需要代理继续转发根部的 `/api` 与 `/logout`。

## 开发

```sh
cd login
pnpm install
pnpm run build     # clean lib/ → tsc → finalize client.js
pnpm run check     # tsc --noEmit
pnpm run test      # build + node --test "tests/*.test.mjs"
```

约束与理由：

- 浏览器半边是**手写 classic script**：`src/client.ts` 顶层只允许类型导入，运行时只 `require('react')`；`scripts/finalize-client.mjs` 会剥掉 `export {};` 并断言产物里恰好一个 `__ModuleLoader__.load(` 调用、没有顶层 `import`/`export`。
- 现场排查用三个脚本，都只走 HTTP，不改配置也不重启进程：`node scripts/browse-login.mjs <base> <账号> <密码>` 按浏览器语义逐跳跟完登录链路（每跳存 cookie、按 `new URL(location, 当前URL)` 解析），`node scripts/verify-live.mjs --base <base>` 跑 39 项断言的稳态回归，`node scripts/read-server-state.mjs <base> <账号> <密码>` 用密码登录后读回 `refusals` / `blockedAccounts` / 在线会话——读者再点一次登录，服务端就能看到他的浏览器实际送出的地址头，不必靠描述猜。
- 第三方包没有 Typert 生成流程，所以页面不调用生成的 `ctx.remote.*`，而是走 `ctx.connection.fetch.register` 的 `/api/login/rpc`（见 `src/rpc.ts` 开头）。页面在 index 里以 combo URL 公告，形如 `plugins/??@jie2gg/dsh-plugin-login/client.js&rev=<构建号>`——`rev` 每次构建都变，所以要核对“浏览器半边是否进了启动图”，得从已登录会话渲染出的 index 里读那条 URL，而不是猜一个 `/plugins/login/client.js`。
- 测试只针对 `lib/` 的纯逻辑与 HTTP 形状（假 store、假会话表、假 limiter），不依赖 Cordis 运行时；这也逼出了模块边界：只有 `store.ts`、`provider.ts`、`routes.ts`、`index.ts` 知道 Harness 的类型，其余模块在 Node 里就能跑。

## 外部访问的部署形态

插件不改监听器，也不改信任栅栏。真正让「外部」成立的是启动参数：

```sh
# 直连局域网（明文 HTTP，cookie 不带 Secure）
dsh --profile web --no-open --host 192.168.1.20 --trusted-host 192.168.1.20

# 反向代理 HTTPS（代理保留外部 Host、剥掉自己的路径前缀、转发 /api 等根部路径）
dsh --profile web --no-open --host 127.0.0.1 --port 3080 \
  --public-url https://app.example/ --trusted-host app.example
```

`--host` 只接受一个具体的本机 IPv4/IPv6 字面量，通配地址会被拒绝；`--public-url` 只公告、不授予信任，浏览器可见的 authority 必须再用 `--trusted-host` 点名。DSH 只看监听器自己的协议来决定 cookie 的 `Secure`，不看 `X-Forwarded-Proto`。

## 验收记录

### 0.0.4 — 登录成功后进入 DSH 主页（2026-11-29，监听 `http://10.100.1.2:3080`）

用户报告：登录成功后应正确跳入主页。用 `scripts/browse-login.mjs`（逐跳按浏览器语义解析 `Location` 并保存 `Set-Cookie`）复现出两个独立缺陷：`GET /session/<id>` 的 302 被解析成 `/session/login` 并继续被 302，10 跳仍未落地；即使登录本身成功，带着指向客户端路由的 `next` 也会落在 404 上。修复后同一套链路实测：

| 浏览器动作 | 实测落地 |
| --- | --- |
| 冷开 `/` | `302 → login` → `/login` 200 登录页 |
| 提交登录表单 | `303 → ./` → `/` **200 DSH 应用外壳（含 boot graph）** |
| 开深链 `/session/0123456789abcdef` | `302 → ../../login?next=session%2F012…` → `/login?next=…` 200 登录页（不再打转） |
| 从那次弹回登录 | `303 → ./` → `/` **200 DSH 应用外壳**（`next` 指向未被服务的客户端路由，故落主页并记日志） |
| 已登录再点 `/login` | `303 → ./` → `/` 200 应用外壳 |
| `GET /logout` | `303 → ./login?out=1` 200 登录页（带「已退出」提示） |
| 退出后开 `/` | `302 → login` 200 登录页 |

同时确认这台主机对已登录会话的深链确实回 404（`/session/abc`、`/workspaces`、`/settings`、`/export` 皆 404，仅 `/` 出外壳），所以"落到主页"是正确行为而不是掩盖。回归：离线 `node:test` **115 项全绿**（新增爬升拼法、404 改落主页、服务中路径保留、探针异常时保留、无探针时维持原契约）；实机 `verify-live.mjs` **39 项断言全部符合预期**（exit 0）。链路记录存 `artifacts/0.0.2/browse-chain.txt`。


### 0.0.3 — `forbidden` 不再被伪装成登录失败（2026-11-29，监听 `http://10.100.1.2:3080`）

现象来自真实使用：账号密码登录后返回 `forbidden`。复现（`artifacts/0.0.2/probe-hosts.mjs`，裸 socket 只改 `Host`/`Origin`/`Sec-Fetch-Site`）确认那是 DSH 来源栅栏的回答，响应体就是字面一行 `forbidden`；三种地址拼法都会触发：机器名替代绑定 IP、Origin 端口与 `Host` 不一致、`Sec-Fetch-Site: cross-site`。而 0.0.2 的根路径挑战会先把这种请求 302 到 `/login`，再让栅栏在那儿回同一句裸 403——看起来就像登录出了问题。

修复后的实测（同一探针，同一 Host 变化）：

| 请求 | 修复前 | 修复后 |
| --- | --- | --- |
| `GET /`，`Host: win-kdqjj112sbp:3080` | 302 → `/login`（随后 403 forbidden） | **403 + 说明文档**（`content-type: text/html`，写明监听地址、带来的 `Host`/`Origin`、`--trusted-host` 怎么加） |
| `GET /login`，同上 | 403 一行 `forbidden` | 403 + 同一份说明文档 |
| `GET /session/x`，同上 | 302 支开后再撞 | 403 + 说明文档 |
| `GET /`，`Accept: application/json` | 403 一行 `forbidden` | **一字未改** |
| `POST /login`，Host/Origin/cross-site 三种不合格 | 403 一行 `forbidden` | **一字未改**（说明页只服务 HTML GET） |
| `POST /login`，Host = 绑定 IP | 303 | 303（未受影响） |

回归：离线 111 项 `node:test` 全绿；实机 `verify-live.mjs` **39 项断言全部符合预期**（根路径 302、`/?login=token` 仍是 token+配对页、登录后 `/` 200、`/api/login/rpc` 200、WS 升级 101、退出后重放同一签名值 401、限流 429 + `Retry-After`），退出码 0。验证期间累积的 7 个探针会话已全部结束，主机留下 1 个账号、0 个活动会话。


### 0.0.2 — 根路径跳转与首次设置（2026-11-29，dsh 0.2.3-alpha.3，监听 `http://10.100.1.2:3080`）

Host 本轮已绑到局域网地址（`--profile web --no-open --host 10.100.1.2 --port 3080`，未加 `--trusted-host`，被接受的非回环 authority 就是绑定 IP 本身），`127.0.0.1:3080` 不再服务，所以验收全部走 `10.100.1.2`。

- **离线**：`pnpm run build` 通过；`node --test` → **108 项全绿**（新增 18 项：根路径 302、`?token=`/`?login=` 交回、已登录 passthrough、POST 与 API 与非 HTML 不受挑战影响、关闭挑战时根本不注册中间件、setup 渲染与 303/401/403/409/429 各分支、回链常量拼写、中英 setup 文案）。
- **稳态实机**：`node scripts/verify-live.mjs --base http://10.100.1.2:3080` → **39 项断言全部符合预期**（exit 0）。关键变化两项：`GET /` 未登录 → **302 → `./login`**；退出登录后 `GET /` → 302 回登录页（而不是 0.0.1 的裸 401）。回归仍然成立：`GET /?login=token` → 401 且标题仍是 “Connect to this Host”，`GET /?token=<无效>` 与 `GET /connect?token=<无效>` 仍由 token 中间件回答，`rpc status` 报 `authority=10.100.1.2:3080`、`firstRunSetup=false`（窗口已被现存账号关闭）。
- **首次设置实机**（把 `login/accounts` 记录临时移出凭据库 → 重载插件 → 跑脚本）：`node scripts/verify-first-run.mjs` → **14 项断言全部符合预期**（exit 0）。观察到的顺序：`GET /` 302 → `GET /login` 出 setup 表单（含「重复密码」、`autocomplete="new-password"`、提交前写明谁完成谁持有）→ 两次密码不一致 401 且高亮 confirm、窗口仍开着 → 填一致后 303 + `dsh-login-*` cookie → 带该会话 `GET /` 得 200 SPA → 无会话再取 `/login` 已是普通登录页（confirm 消失）→ 同一组凭据重投 303（按登录回答，没有建出第二个账号：`accounts=1`、`firstRunSetup=false`）。
- **同一个 `/?login=token` 的两种身份**都单独验了：无会话时 401 且是 remote-connection 的 token+配对文档；有会话时 200 且是应用本身——这条规则在本插件前后一致。
- 收尾：验证会话全部结束（`revoke` + `logout`），主机留下 1 个账号 `admin`、0 个活动会话；被清空过的凭据文件有备份（`%TEMP%\credentials.yaml.pre-first-run-*`、`credentials.yaml.second-clear-*`），profile 补丁无残留 login 行。
- **仍未覆盖**：登录页与设置页在浏览器里的渲染外观（无浏览器控制）；本轮只核对文档内容、状态码、cookie 属性与脚本被页面加载。

### 0.0.1（2026-11-29，dsh 0.2.3-alpha.3 / web profile / 监听 `http://127.0.0.1:3080`）

- **离线**：`pnpm run test` → 90 项 `node:test` 全绿（跑在构建产物 `lib/` 上）。
- **安装**：`plugin_manager install_bundle`（本地目录链接安装）→ 激活成功、`warnings: []`、无 manifest 诊断；凭据库随即出现 `login/session-secret`，证明 `apply()` 与记录读写都落在真机上。
- **实机 HTTP**：`node scripts/verify-live.mjs` → 38 项有规则的断言全部符合预期，退出码 0。逐项要点：
  | 断言 | 观察到的结果 |
  | --- | --- |
  | 匿名 `GET /login` | 200，纯 HTML 表单，`lang=en`，`form-action 'self'` + `frame-ancestors 'none'` + `nosniff` |
  | 匿名 `POST /api/login/rpc` | 401 `unauthorized`（共享 `/api` 通道的 owner 门槛先生效） |
  | 匿名 `GET /` | 401，标题仍是 remote-connection 的 “Connect to this Host”——根路径文档没被接管 |
  | 匿名 `GET /session/…?tab=files` | 302 → `./login?next=session%2F…%3Ftab%3Dfiles` |
  | 匿名 `GET` 未公告的 `/plugins/...` 资源 | 404，来自模块路由而非登录页 |
  | 错密码 / 未知账号 | 都是 401、都不发 cookie，形状一致（时序上也各付一次 scrypt） |
  | 正确密码 | 303 → `./`，`Set-Cookie: dsh-login-<43>=v1…; Max-Age=43200`（HttpOnly、SameSite=Strict、Path=/） |
  | 带该会话访问 `/` | 200，渲染出 SPA index（`__DSH_BOOT__` 在页里） |
  | 浏览器半边 | index 公告 `plugins/??@jie2gg/dsh-plugin-login/client.js&rev=…`，取回 200 `text/javascript`，含 `__ModuleLoader__.load` 与 `settings.login` |
  | `rpc setPassword` 后旧密码 | 401，新密码 303（摘要替换即刻生效） |
  | `rpc add` 重名 / `remove` 不存在 / 未知方法 | 409 / 404 / 400，错误体带 code 与 field |
  | 会话行 `revoke` | 200；被踢的浏览器下一次请求 401，动手的那个仍 200；未知 id 404，短于 8 字符的前缀 404 |
  | `GET /logout` | 303 → `./login?out=1`，清掉本浏览器呈现过的 `dsh-login-*`（及 `dsh-auth-*` 副本）；同一个签名值被重放仍 401——结束的是会话，不是 cookie 字符串 |
  | 另一浏览器不受影响 | 200（同名不同值：cookie 名按 authority 派生，值是各自的会话） |
  | token 路径回归 | `/?token=<invalid>` 与 `/connect?token=<invalid>` 仍由 token 中间件回答 401 |
  | 限流 | 对同一账号连错 9 次：后 2 次 429 并带 `Retry-After: 59`，期间已登录的浏览器不受影响 |
- **关闭插件的回归**：`set_plugin enabled:false` 后 `GET /login` → 404、页面路径回到 404（挑战消失）、`/` 与 token 路径原样；`enabled:true` 回来即恢复，全程没有重启进程。
- **未覆盖**：登录页与设置页在浏览器里的**渲染外观**（本次无浏览器控制，只验证了文档内容、cookie 属性、HTTP 语义与产物被页面加载）；中英切换下的视觉排版需要人工看一眼。
