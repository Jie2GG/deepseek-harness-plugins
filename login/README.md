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
| `claimRoot` | `false` | 是否也接管未登录的根路径 GET |
| `bootstrap` | `{username:'',passwordRef:''}` | 可选的首账号 |

字段在激活时读取：改一个值会重启插件，并随之结束它持有的会话。

## HTTP 接口

| 路由 | auth | 行为 |
| --- | --- | --- |
| `GET /login` | anonymous | 登录文档（按 `Accept-Language` 出中英）；已登录则 303 到 `next`；`?out=1` 显示「已退出」 |
| `POST /login` | anonymous | `application/x-www-form-urlencoded`，字段 `username`/`password`/`next`；成功 303 + `Set-Cookie`；口令错 401；限流 429 + `Retry-After`；其它 400/405 |
| `GET`/`POST /logout` | required | 撤销本会话的 Peer，并清掉本浏览器呈现过的 `dsh-login-*` 与 `dsh-auth-*` cookie 副本；303 到 `./login?out=1` |
| `GET`/`HEAD`/`POST /api/login/rpc` | 共享 `/api` 精确 Fetch 路由（仅 owner Peer 可达） | 方法白名单 `status`/`list`/`add`/`remove`/`setPassword`/`revoke`；`revoke` 按会话行展示的 8 字符标识寻址，前缀指向多个会话时拒绝而不是猜 |
| `webserver/request` 中间件 | — | 只处理 `GET`/`HEAD` 且 `Accept: text/html`、不带 `token`/`login` query、不在 `/login`/`/logout`/`/connect`/`/api/`/`/pairing/` 的请求 |
| `webserver/entry-url` | — | 追加 `{ label: 'login', url: <root>/login, open: false }` |

会话 cookie：名字是 `dsh-login-<base64url(sha256(authority))>`，值是 `v1.<base64url body>.<base64url HMAC-SHA256>`，body 里带 `authority`、`sid`、`iat`、`exp`；属性固定为 `HttpOnly; SameSite=Strict; Path=/; Max-Age; Expires`，监听器是 TLS 时再加 `Secure`。签名密钥是 32 字节随机值，存在 `login/session-secret` 记录里，损坏时直接报错而不是重置（否则所有已登录浏览器会被静默踢掉）。

## 已知限制

- **会话不跨重启**：会话表在进程内存里，Host 重启后所有人都要重新登录（token cookie 反而更耐久）。这是「退出即刻生效」的代价。
- **`/login` 不会被自动发现**：根路径的登录文档归 remote-connection 所有，且它没有给第三方登录方式留插槽。外部用户应收藏 `https://<authority>/login`；想要根路径直接进密码页，就打开 `claimRoot`。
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

2026-11-29，dsh `0.2.3-alpha.3`，web profile，监听 `http://127.0.0.1:3080`（本机 loopback，未改监听）。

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
