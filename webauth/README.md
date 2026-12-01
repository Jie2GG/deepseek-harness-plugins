# webauth — WebAuth 登录门（`@jie2gg/dsh-plugin-webauth`）

给 DSH Web 面板加前置认证层：**未登录时页面 / 接口 / 直播通道全部拦住**，登录后按登录用户隔离
会话与工作区，并在【设置】里增加【用户管理】页（页内两个 Tab：【用户管理】/【我的账号】）与按用户的【模型】页。
面向使用者的说明见 [docs/DETAIL.md](docs/DETAIL.md) / [docs/DETAIL.zh.md](docs/DETAIL.zh.md)；
本文件是**开发者文档**（模块职责、宿主接缝、构建与验收）。

## 来源与差异

本插件是 `dsh-ui-auth` v0.7.2（[0QwQ0/dsh-ui-auth](https://github.com/0QwQ0/dsh-ui-auth)）的**功能移植**：
用户体系、TOTP、通行密钥（WebAuthn）、按用户模型与 API Key 信封加密、策略层、审计与 i18n
全部迁入本仓；**传输层按 DSH 0.2.3 重写**，因为上游依赖的接缝在 0.2.2-rc.2 已被移除：

**有意的功能删减（0.0.3）**：自助注册与邀请码整体下线——`/auth/register`、`/auth/register/success`、
`performRegister`、`inviteCreate` / `inviteList` / `inviteRevoke`、`webauth/invites` 读写与【邀请码管理】
卡片全部删除，新账号只能由管理员在【用户管理】创建；旧路径统一 404（不是 302、不是静默放行），
升级前生成的邀请码记录留在凭据库里不再被读写。

| 上游做法（DSH 0.2.0-rc.2） | 本移植做法（DSH ≥ 0.2.3-alpha.3） |
|---|---|
| `ctx.get('webServer').server` 拿到 `node:http` 服务器，`removeAllListeners` 后挂自己的闸门 | 订阅 `webserver/request` waterfall（路由分发前），需要放行时调用 `next()` |
| `connection.authorizeIndex()` 现铸原生载体 Cookie + `requestRejection()` 判定 | 注册 `connection.authentication` 凭据校验器：本插件的会话 Cookie 就是宿主准入凭据 |
| 转发 `/api/*` 时改写请求 Cookie，让宿主自己的路由表处理 | `connection.createSharedFetchHandler('/api').fetch(request, peer)` 进程内派发，Peer 由 `connection.createPeer({ principal: { kind: 'owner' } })` 铸造 |
| 捕获宿主 `ServerResponse` 写入再投影（`forwardJson` + `replay`） | 宿主返回 Fetch `Response`，由 `respond()` 投影后写回（`modern-gateway-response.test.mjs` 11 例锁住契约） |
| 升级路径自行转发给宿主监听器 | 订阅 `webserver/upgrade` waterfall（宿主准入之后），mux 仍由本插件透明代理并逐帧裁决 |

宿主的 `connection.authorizeIndex` / `authenticatedUrl` / `requestRejection` 已随
`docs/upgrade-guide/v0.2.2-rc.2/connection-page-peer` 迁入
`@deepseek-ai/dsh-host-authentication-token`，因此这些名字在本仓源码里已不存在。
上游的宿主兼容性文档（0.1.5 / 0.2.0 线）保留在 `docs/` 里作为端点面与威胁模型的历史证据，
其中描述的路由细节对应上游版本，不代表本移植的运行路径。

## 模块职责

| 文件 | 职责 |
|---|---|
| `src/index.ts` | Host 半边全部业务：用户与凭据记录、会话与 Cookie、限流与锁定、登录页渲染、`/auth/rpc/*`、归属表、审计、网关接线与凭据校验器 |
| `src/modern-gateway.ts` | 传输适配：`webserver/request` / `webserver/upgrade` 闸门、进程内 Remote 派发与响应投影、mux 透明代理与逐帧裁决、`uiAuth` 对外接口 |
| `src/modern-policy.ts` | 端点面策略（唯一事实来源）：`authorize` / `result` / `frame`，按角色与归属裁决 |
| `src/webauthn.ts` | 通行密钥服务端侧：挑战存储、RP 评估、注册与认证完成、签名计数器回退检测、凭据摘要 |
| `src/model-profiles.ts` | 按用户模型配置存储 + 密钥托管（AES-256-GCM、AAD 绑定 `<uid>/<profileId>`） |
| `src/profile-kek.ts` | 口令派生 KEK 与私有配置信封（DEK 包裹） |
| `src/profile-service.ts` | 配置生命周期：增删改、解锁、余额查询编排（分享已在 0.0.4 移除） |
| `src/user-routes.ts` | 每条模型配置一条宿主 provider 路由的登记（R1-ii） |
| `src/i18n.ts` / `src/i18n-phrases.ts` | 语义键词典 + 约 285 条短语表（服务端渲染页与 RPC 文案的英文兜底） |
| `src/client.ts` | 浏览器半边：【用户管理】与【按用户的模型】两个 settings.section 面板、DOM 级双语替换 |
| `src/passkey-browser.ts` | 登录页用的 `@simplewebauthn/browser` IIFE bundle（宿主半区页面拿不到 DSH 模块表） |

## 构建

```bash
pnpm install                      # 运行时 + 开发依赖（本目录独立，不用 workspace）
npm run check                     # 两套类型检查：tsconfig.host.json（宿主）、tsconfig.client.json（浏览器）
npm run build                     # clean-lib → tsc(宿主) → scripts/bundle-client.mjs(esbuild：client.js + passkey-browser.js)
npm test                          # scripts/test.mjs：构建 + 语法检查 + 全套离线回归
node scripts/check-manifest.mjs   # 仓库规范契约核对（元信息 / locale / detail / icon / files / engines）
node tests/live/webauth-live-check.mjs --port 3231   # 一次性真实 DSH 实例端到端验收
```

`lib/` 由根 `.gitignore` 忽略，安装前必须先构建（本仓不把构建产物纳入版本控制，与上游不同）。
`assets/` 里的界面截图**已列入 `package.json` 的 `files`**，随包发布，`docs/DETAIL*.md` 用
`../assets/…` 引用它们（宿主按文档所在目录解析相对路径，见 `dsh-plugin-detail` 的 `detailImage()`）；
`scripts/check-manifest.mjs` 会核对每张图都存在且被 `files` 覆盖，避免打包后再漏图。
客户端产物必须保持 DSH 客户端契约：`window.__ModuleLoader__.load({ id: '@jie2gg/dsh-plugin-webauth', factory })`，
`scripts/bundle-client.mjs` 会在构建末尾自检该形状。

## 测试

离线套件（`npm test`）不依赖 DSH 安装、浏览器或网络：它用
[`tests/helpers/host023.mjs`](tests/helpers/host023.mjs) 里那份**宿主微型管线**驱动真实闸门 ——
该替身按 `packages/host/webserver/src/index.ts` 的顺序复刻：waterfall → 路由匹配（exact 优先、prefix 最长）
→ `auth` 策略 → provider 准入 → handler，升级路径复刻为「没有具名升级路由就销毁 socket」。
`legacyServer()` 保留了旧 harness 的 `server.emit('request', req, res)` 写法，因此断言体没有改写，
只改了 harness 管线（`effect` 按 cordis 语义先执行 setup 并回收返回的 disposer；响应等待改为
`settled()` 轮询，因为新管线全链路异步）。

覆盖：PBKDF2 / AES-GCM / TOTP 向量、客户端 bundle 冒烟、宿主插件冒烟、登录页渲染与注册面 404、
安全套件 17 个分类（HTTP / SESSION / INJ / CSRF / AUTHZ / AVAIL / DEPLOY / WS-ISO / CFG / REG /
TOTP / I18N / PROFILE / RPC / SHARE …）、策略矩阵、profile 加密与信封、user routes、响应桥契约、
i18n 词典完整性、独立状态目录。

`tests/live/` 是需要真实实例的检查（`webauth-live-check.mjs` 会自己装一次性 CLI + profile 并起服务；
其余从上游带来的 `live-*` / `shot*` 脚本面向上游的 DSH 0.1.5 / 0.2.0 与 puppeteer，仅作参考，未接入本仓门禁）。

## 已知限制

- **宿主 Principal 仍是单机语义**：0.2.3 的 `PrincipalMap` 只有 `owner`，跨用户分离由本插件的
  策略层 + 投影层 + mux 逐帧过滤负责；多租户级强隔离要等宿主提供 per-user principal。
- **端点清单按 0.2.0 盘点**：`modern-policy.ts` 的 allow/deny 表来自上游对 0.2.0 端点面的实测。
  0.2.3 新增或改名的端点对普通用户默认拒绝（fail-closed），不会放开未知面，但可能让个别
  新按钮对普通用户不可用；按 `uiAuth.registerPolicy()` 逐条放开即可。
- **`stream` 策略挂在代理上**：只有 mux 被本插件代理时 `stream` 段规则才生效；
  `DSH_AUTH_MUX_PROXY=0` 退避期间它们会被跳过（与上游一致，退避只为排障）。
- **通行密钥需要安全上下文**：IP 字面量或明文 HTTP 下浏览器不允许注册 / 使用 passkey，
  面板会给出应改用的地址提示，其余登录方式不受影响。
- **模型分享已下线（0.0.4）**：不再有「管理员分享 Key 给别人」的能力，每个用户必须自己配置；
  首次启动会**不可逆地**清理历史分享记录（见 CHANGELOG 与运维手册 §5）。
- **`dsh.client.inject` 只声明了 settings 与 locale 两个宿主包**：面板注册依赖 `settings.section`
  slot 与 `ctx.locale`；若将来需要别的 slot，需在同一 commit 更新 `package.json` 的注入清单。

## 版本与验收

版本号三段语义见仓库根 [CONTRIBUTING.md](../CONTRIBUTING.md)：`0.0.x` 由 agent 自增，
第二段须用户认可才动。每轮的验收证据记在 [CHANGELOG.md](CHANGELOG.md) 对应条目。

- 0.0.15：登录页卡片底部的提示换位 —— 横线**下方**改放可操作提示（通行密钥说明 / 地址警示），
  原先那里的「访问受保护」是断言式文案（HTTP 直连时容易被质疑），已撤掉；加密只在请求真的走
  加密通道时以一个 HTTPS 事实标记出现。**没有提示时整条脚注连同分隔线都不渲染**，不会留孤儿线。
  实测确认（浏览器 58/58）：提示是卡片最后一个元素且位于线下方；全卡只有该有归属的两条线；
  移除提示后只剩「或」那条有按钮归属的线、末尾是真实控件、底部留白 24px 仍在、无横向溢出；
  英文界面下提示已翻译；IP 来源（通行密钥不可用）下脚注变警示语且不残留空的「或」线。（侧边栏「deepseek HARNESS」旁边那只）：
  `viewBox 23.16×17.04` 与轮廓 path 逐字取自 `ui-primitives/src/client/FishLogo.tsx`（连同 sha256 进快照），
  高度按宿主比例算不压正方形，用 `currentColor` 所以两个主题都看得见（宿主 `favicon.svg` 写死黑色、
  深色下会消失，故没用）；插件自己的 `icon.svg`（插件管理器里那颗）保持不变。本轮只跑既有门禁：
  `tsc` 零错误、`npm test` 23/23、`check-manifest` 78 条、pack 38 文件。
- 0.0.13：撤掉登录页那三条装饰波纹（鲸鱼本身就是背景，两者叠加反而互相干扰），连带清掉只有它
  在用的 `--wave` token 与 ≤640px 的隐藏规则；并按部署方最初选的"一直循环游动"把循环实现出来 ——
  做法只是**每轮播完隔 1.4s 再调一次宿主的 `play()`**，5.7s 单次时长、点阵↔代码文字交替、播完
  清空、reduced-motion 拒绝这些机制一概没改。两个开关写在画布的 `data-whale-autoplay` /
  `data-whale-loop` 上（每次 tick 重读，所以验收脚本删属性就能当场停循环，在同一页量宿主单次语义）。
  触发方式逐条实测对量：单次播放自行清空、点空白重播、连续两轮交替填充、点卡片内文字不播、
  播放途中重复点击被 started 守卫忽略、reduced-motion 下连点击都不画 —— 与宿主规则一致，
  浏览器验收 53/53。
- 0.0.12：纠正鲸鱼的移植对象 —— 上一轮搬的是宿主**标题旁 34px 的 HeroFish**（单条 logo path +
  SMIL 摆动），而用户指的是新会话**背景**那只 **PixelWhale**（画布 + 137 帧图集 + 点阵/代码文字
  交替填充）。现在改为逐字移植 PixelWhale：`scripts/extract-whale.mjs` 从宿主读全部美术事实与
  图集 sha256 生成快照，`src/whale-browser.ts` 是 renderer.ts + code-fill.ts 的移植，图集以 data URL
  随新的匿名路由 `/auth/whale.js` 下发。与宿主的差别只有"登录后自动播一次"。
  另修三处实测差异：画布 `z-index:-1`、两支墨色改用宿主 alias 解析出的同一组 rgb、
  等宽字体栈照抄宿主（文字填充按 mono 量字宽）。验收加了一台对照机：同一实例里把宿主画布
  与我们的画布逐字段对量，**0 项不一致**，点亮密度比 0.89（`artifacts/0.0.12/whale-parity.json`）。
  真机端到端 29 → **31 项**（新增：鲸鱼脚本匿名可取、etag 304）。
- 0.0.11：登录页背景加上 DSH「新会话」那只跳水鲸鱼，**美术与动画参数原样移植**（对象在 0.0.12 纠正）：
  `scripts/extract-whale.mjs` 从宿主源码逐字抽出 viewBox（23.16×17.04）、静止轮廓与两条形变 path、
  `<animate>` 的六个属性与 `hero-fish-swim` 关键帧，生成 `src/login-whale.ts` 入库（插件独立构建
  因此不依赖宿主源码）。按部署方要求把宿主的「悬停才游」改成常驻 1.6s 循环，并在
  `prefers-reduced-motion: reduce` 下摘掉 `<animate>` + 关掉摆动。新增 `tests/whale-artwork.test.mjs`
  用 sha256、SMIL 逐属性、path 命令序列一致性与 keyframes 钉住这份快照（开发机上还直接跟宿主源码比），
  离线门禁 22 → 23 步；浏览器断言 38 → 45 项（含 reduced-motion 与深浅双主题的实测）。（服务端渲染的那张自包含页面）：浅底 + 靠右的白色卡片、
  「mark | DeepSeek Harness」品牌行、欢迎登录 + 副标题、三个图标内嵌的输入框（用户名 / 密码 +
  SVG 眼睛切换显隐 / 6 位动态码可选）、记住账号、整宽主按钮、「或 / 使用通行密钥登录」次级按钮、
  底部分隔线 + 锁形图标的「访问受保护」一行；左侧三条细波纹是内联 SVG 装饰（不往包里加位图）。
  浅色为基准、深色走 `prefers-color-scheme` 覆写；窄屏卡片占满（修掉了 flex 子项 `min-width:auto`
  导致的 68px 横向溢出）。新增的唯一能力是「记住账号」：只把用户名存进 localStorage，
  口令从不落盘，也不改任何接口。「· HTTPS」只在本请求真的走加密通道时才写（本机常是 HTTP 直连，
  跟着设计稿硬标会变成不准确的安全声明）。
- 0.0.9：修改密码右侧的折叠指示从字符 `⌄` 换成 16px 内联 SVG 箭头（字符会随字体忽大忽小、
  描边压不细；SVG 跟随 `currentColor`、任意 DPR 都清晰，且不必往包里加图片文件），
  展开时旋转 180°，按钮仍是 30×30 且保留 `aria-expanded` / `aria-label` / `title`。（参照源码 `ui-settings-general/GeneralSection.module.css`：
  分区标题 18px/500、分组标题 13px/500、正文 14px）。页面标题 20/700→18/500、模块标题 17/650→13/500、
  输入框与按钮文字 14→13px（高度仍 40/36px）、Tab 14→13px 且条高 38→34px、卡片内边距 20→16/18px。
  另外给 `.dshua` 补了 13px 基准字号：原先容器自己不设字号，没被显式命中的文本会去继承浏览器
  UA 默认的 16px（比宿主正文还大），实测直方图里那 6 个 16px 节点就是这么来的，现在归零。（仍只动 CSS 度量、文案与三处结构）：顶部间距收紧并把空的提示行改成"有消息才占位"
  （实测页面高度少约 68px 白带）；字段说明与用户表脚注按新口径精简；⋯ 按钮真正居中并补「更多操作」tooltip；
  昵称输入框改为占满整行；修改密码的折叠开关由文字改成可旋转的箭头（仍带 aria-label / title）；
  两步验证与通行密钥统一用同一款浅底状态标签（未绑定灰、已绑定绿，取宿主 success token）；
  新增 3 项滚动断言证明内容不再被裁（滚动者是宿主对话框、我方没有再造一层滚动容器、底部留 24px）。
  顺带修了 `--keep` 的语义：实例状态总是重建，`--keep` 只保留跑完后的服务器。
- 0.0.6：系统管理页 UI 重构（只动布局与交互，接口、校验、权限一概未改）：两个 Tab 整合【用户管理】与
  【我的账号】，默认进【用户管理】；新增用户改两列网格 + 必填标识 + 随机生成初始密码 + 口令显示/隐藏；
  用户列表操作收进 ⋯ 菜单（≤760px 自动变用户卡片，实测无横向滚动）；【账号安全】把修改密码（默认收起）
  与两步验证、通行密钥合并进一张卡；样式表去掉历史重复规则并按任务书尺寸重建（输入框 40px、按钮 36px、
  卡片 8px 圆角、颜色继续用宿主 token 以保住深色模式）。新增 `tests/live/ui-cdp-check.mjs`：
  用本机 Chrome + 插件自带的 `ws` 直接讲 CDP，24 项浏览器断言全绿（Tab 切换、⋯ 菜单、折叠展开、
  切 Tab 不丢草稿、手机/桌面均无溢出），`assets/` 三张界面图已按新版重拍。
- 0.0.5：删除用户资料里的邮箱字段（纯展示，从未参与登录 / 鉴权 / 归属 / 通行密钥判定），并把引导
  管理员的用户名从 `admin` 改为 `root`，附一次性改名迁移（凭据键 + `profile-uids` 的 uid 映射 +
  归属表 + 落盘会话，uid 不变所以私有模型配置不失联）。
- 0.0.4：下线模型分享与【分享管理】页，并在首次启动清理历史分享记录（不可逆）。验收：两套 `tsc`
  零错误、`npm test` 22/22（security-suite SHARE 改为 8 个方法 × 用户/管理员共 10 项 404 断言，
  host-smoke 新增 22 号场景验证清理与保留名）、`check-manifest` 全绿（截图减至 4 张）、
  `npm pack --dry-run` 共 36 文件、截图减至 4 张；一次性真实 DSH 实例端到端 **28/28 项 PASS**
  （新增：管理员 `shareOwn` → 404、404 不泄露密钥材料）。
- 0.0.3：移除自助注册与邀请码（`/auth/register*` 与 `invite*` 统一 404，唯一建号入口是管理员
  `createUser`），并把 `assets/` 纳入打包。验收：`npm test` 22/22（security-suite AUTHZ 15/15、
  REG 7/7 全部改成 404 / 文案下线断言）；`node scripts/check-manifest.mjs` **86 条断言**通过
  （含「DETAIL 引用的每张图都存在且被 `files` 覆盖」：`docs/DETAIL.md=5 图，docs/DETAIL.zh.md=5 图`）；
  `npm pack --dry-run` 共 37 个文件、5 张截图随包发布；`docs/SECURITY-VERIFICATION.md` §2 由
  `node scripts/docs-matrix.mjs` 按新套件结果重建（154/154、17 个分类）；真实一次性实例端到端见
  `tests/live/webauth-live-check.mjs`（新增注册面 404 的 5 项断言）。
- 0.0.2：修掉客户端半边在 0.2.3 上激活失败（`Cannot read properties of undefined (reading 'dicts')`）——
  宿主 locale 服务已改成类实例，`register` / `bind` / `effect` 必须以方法调用使用；并在
  `tests/client-smoke.cjs` 里用类形状替身补了回归锁（旧替身返回 `undefined`，所以这条分支此前没被跑过）。
- 0.0.1：移植 + 0.2.3 传输层重写；`tsc` 两套配置零错误、`npm test` 22/22 步骤全绿（含构建步骤）、
  `node scripts/check-manifest.mjs` 45 条契约断言通过、一次性真实 DSH 0.2.3-alpha.3 实例端到端
  21/21 项 PASS（`tests/live/webauth-live-check.mjs`），本 profile `plugin_manager install_bundle`
  安装成功且 `warnings: []`（验收后置为停用，面板行为不变）。

## 许可

Apache-2.0（见仓库根 [LICENSE](../LICENSE)）。上游 `dsh-ui-auth` 为 MIT，作者 0QwQ0；
移植部分保留其功能与文档脉络，上游版本历史归档在 `docs/UPSTREAM-CHANGELOG.md`。
