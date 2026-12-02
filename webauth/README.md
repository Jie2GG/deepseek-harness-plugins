# @jie2gg/dsh-plugin-webauth

给 DSH 的 Web 面板加一层前置认证：**未登录时页面、接口与直播通道全部拦住**，登录后按登录用户隔离会话与工作区，
并在【设置】里增加【用户管理】页（页内两个 Tab：【用户管理】/【我的账号】）与按用户的【模型】页。

面向使用者的说明见 [docs/DETAIL.md](docs/DETAIL.md)（中文 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)）；
本文只是**开发者入口**：环境、命令、边界与文档位置。

## 功能

- **登录门**：未登录时页面 302、接口 401、WebSocket / mux 握手被拒；放行由一份端点面策略按角色与归属裁决，
  未知或新增的端点对普通用户默认拒绝（fail-closed）；要放开某一条，用本插件对外的 `uiAuth.registerPolicy()`
  逐条登记，不必改内置策略表。
- **登录方式**：口令 + 可选 TOTP 动态码，或通行密钥（Passkey / WebAuthn，含本机指纹、面容、PIN 与手机扫码）。
  两步验证有「只剩一个因子不许删」的保护，登录失败按源 IP 限流。
- **账号管理**：新账号只能由管理员创建（**没有自助注册与邀请码**）；改密、重置口令、删除与角色切换都要二次确认，
  最后一个管理员不可删除或降级。
- **按用户隔离**：会话、工作区、审批与模型配置都按创建者归属；普通用户在宿主其它设置页只读，插件管理器对其
  只读呈现。模型 API Key 按用户加密（口令派生 KEK + DEK 信封），未解锁时服务端也解不开；每条自有配置对应
  宿主一条 provider 路由，模型目录按授权裁剪，没有任何配置时调用被阻断而不回退部署级配置。
- **审计与运维**：操作写 `webauth-audit.jsonl`；环境变量开关、备份与恢复见 [docs/OPERATIONS.md](docs/OPERATIONS.md)。
- **界面语言**：登录页、设置页与 RPC 文案为中英双语（`zh` / `en`）。

## 环境要求

- **DSH**：`>=0.2.3-alpha.3 <0.3.0`（`engines.dsh`，范围不满足时安装与启用会被阻塞）。
- **Node**：`^22.19.0 || >=24.0.0`（`engines.node`）。
- **profile**：`dsh.client.platform: web`，浏览器半边注入 settings 与 locale 两个宿主包，设置页只在 Web 面板里出现。
- **通行密钥的地址要求**：必须是安全上下文——域名 + HTTPS 或 `localhost`。IP 字面量或明文 HTTP 下浏览器不允许
  注册或使用 passkey，面板会给出应改用的地址提示，其余登录方式不受影响。
- **宿主接缝**：订阅 `webserver/request` 与 `webserver/upgrade` waterfall、注册 `connection.authentication`
  凭据校验器、经 `connection.createSharedFetchHandler('/api')` 进程内派发。0.2.2-rc.2 之前的
  `authorizeIndex` / `authenticatedUrl` / `requestRejection` 已迁到宿主包里，本插件不再使用它们。
- **依赖**：`@simplewebauthn/server`、`qrcode`、`ws` 在 `dependencies`；需要与宿主共享实例的
  `@deepseek-ai/cordis` 走 `peerDependencies`。
- **服务缺失时的行为**：没有 credentials 服务时用户与会话只留在内存里、重启即丢，启动日志会说明这件事。

## 安装

先构建再安装——`lib/` 由仓库根的 `.gitignore` 忽略，不入库：

```sh
pnpm install
npm run build          # 或 pnpm run build
```

然后在运行中的 Harness 里任选一条：在插件页**添加插件**填本目录的绝对路径；在本目录执行
`dsh plugin --profile <name> add .`；或由 agent 走 `plugin_manager` → `install_bundle`（`target` 填本目录）。
验收口径按[仓库规范](../CONTRIBUTING.md#版本与安装验证)：无 manifest 诊断，标题、描述、图标与详情文档在
中英文下都正常渲染。

**bundle 层在启动时应用**：安装或改动之后要**重启一次面板**才生效（卸载同理，且账号数据不会被删除）——
完整的重启与卸载步骤见 [docs/DETAIL.zh.md](docs/DETAIL.zh.md) 的「安装与卸载」。首次启动的引导凭据见
[使用](#使用)。

发布状态：`publishConfig.access: "public"` 已就位，但包尚未发布到 npm，所以根 README 的索引状态仍是
`experimental`。[docs/PUBLISHING.md](docs/PUBLISHING.md) 描述的是**上游仓库**的 GitHub Actions 发布流程
（workflow、脚本名与 scope 都指向上游），本仓库目前没有 `.github/`，读它时按历史文档对待。

## 使用

- **首次启动**（只在用户表为空时）会创建引导管理员 `root`（角色 `admin`）与 16 位随机口令，并以**明文**同时写进
  面板 stdout 日志和 `webauth-bootstrap.txt`（落在面板进程的工作目录，设了 `DSH_AUTH_DATA_DIR` 时在该目录）。
  这份明文**只在任一用户改密成功后**被自动删除——管理员给别人重置口令不会触发删除。所以请按这四步善后：
  立即登录改密 → 确认该文件已不在（没删就手工删）→ 别让该目录被 Web 服务静态托管 → 把启动日志按敏感级对待。
- **装好之后**：打开面板先过登录页；登录后【设置】→【用户管理】管账号、两步验证与通行密钥，【模型】页配
  该用户自己的 Key。部署者关心的环境变量、状态目录与备份恢复在 [docs/OPERATIONS.md](docs/OPERATIONS.md)。
- **本页不复制细节**：使用者向看 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)（[English](docs/DETAIL.md)）；
  威胁模型、信任边界、加密与权限矩阵看 [docs/SECURITY.md](docs/SECURITY.md)，逐条验证证据看
  [docs/SECURITY-VERIFICATION.md](docs/SECURITY-VERIFICATION.md)；多用户模型与 Key 隔离的设计与不变量看
  [docs/RBAC-MODEL-PROFILES.md](docs/RBAC-MODEL-PROFILES.md)。
- **仍然存在的限制**：宿主的 principal 仍是单机语义，跨用户分离由本插件的策略层与投影层负责，多租户级强隔离
  要等宿主提供 per-user principal；`stream` 段策略只在 mux 被本插件代理时生效，`DSH_AUTH_MUX_PROXY=0`
  的排障退避期间会被跳过（退避只为排障，不是常规配置）。逐项清单见 [docs/SECURITY.md](docs/SECURITY.md)。

## 开发

```sh
npm run check                     # 两套类型检查：tsconfig.host.json 与 tsconfig.client.json
npm run build                     # clean-lib → tsc(host) → scripts/bundle-client.mjs（client.js + passkey-browser.js）
npm test                          # scripts/test.mjs：构建 + 语法检查 + 全套离线回归
node scripts/check-manifest.mjs   # 仓库规范契约核对（元信息 / locale / detail / icon / files / engines / 截图）
node tests/live/webauth-live-check.mjs [--port 3231] [--version 0.2.3-alpha.3] [--keep] [--skip-install]
```

- **离线套件**不依赖 DSH 安装、浏览器或网络：`tests/helpers/host023.mjs` 按宿主 webserver 的顺序复刻
  waterfall → 路由匹配 → auth 策略 → provider 准入 → handler，覆盖 PBKDF2 / AES-GCM / TOTP 向量、登录页渲染与
  注册面 404、安全套件的多个分类、策略矩阵、profile 加密与信封、user routes、响应桥契约、i18n 词典完整性与
  独立状态目录。
- **live check** 会自己安装一份一次性 CLI 与 profile 并起真实实例端到端验收；`--keep` 的含义只是「跑完把服务器
  留着方便浏览器验收」，实例状态每次都重建。`tests/live/` 里其余的 `live-*` 与 `shot*` 是从上游带来的，
  面向更早的 DSH 版本与 puppeteer，仅作参考、**未接入本仓门禁**。
- **客户端产物契约**：`window.__ModuleLoader__.load({ id: '@jie2gg/dsh-plugin-webauth', factory })`，
  `scripts/bundle-client.mjs` 会在构建末尾自检这个形状；`assets/` 里的每张截图都要求存在且被 `files` 覆盖，
  由 `check-manifest` 核对，避免打包后再漏图。
- **登录页美术**：`scripts/extract-whale.mjs` 从宿主源码抽出帧图集与动画参数生成快照（`src/login-whale.ts`、
  `src/whale-browser.ts`），`vendor/breach-atlas.webp` 只是构建输入、不随包发布；
  `tests/whale-artwork.test.mjs` 用 sha256 与逐属性对比钉住这份快照——改美术前先跑它。
- 版本与 CHANGELOG：版本号只在用户授权的定版时变；日常改动写进 [CHANGELOG.md](CHANGELOG.md) 的
  `Unreleased`（[规则](../CONTRIBUTING.md#版本管理)）。

## 项目结构

```text
webauth/
├── package.json        # bundle 清单：dsh.bundle.patch + dsh.client + engines
├── cordis.patch.yml    # bundle 入口
├── src/                # host 半边（网关、策略、webauthn、模型配置与信封、i18n）与浏览器半边 client.ts、登录页美术
├── scripts/            # 构建打包、契约核对、美术抽取、测试与文档矩阵
├── tests/              # 离线回归；tests/live/ 是需要真实实例的检查
├── docs/               # 按角色组织的文档，导航见 docs/INDEX.md
├── locale/             # en / zh 展示元信息（meta.detail 指向 docs/）
├── assets/             # 界面截图：随包发布，被 docs/DETAIL*.md 引用
├── vendor/             # 鲸鱼图集：构建输入，不打包
├── icon.svg  tsconfig.host.json  tsconfig.client.json
└── lib/                # 构建产物，不入库
```

## 相关文档

- 使用者：[docs/DETAIL.zh.md](docs/DETAIL.zh.md) · [docs/DETAIL.md](docs/DETAIL.md)；按角色导航：[docs/INDEX.md](docs/INDEX.md)
- 运维与安全：[docs/OPERATIONS.md](docs/OPERATIONS.md) · [docs/SECURITY.md](docs/SECURITY.md) ·
  [docs/SECURITY-VERIFICATION.md](docs/SECURITY-VERIFICATION.md)
- 设计与进度：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/RBAC-MODEL-PROFILES.md](docs/RBAC-MODEL-PROFILES.md) ·
  [docs/ROADMAP.md](docs/ROADMAP.md)
- 兼容性与上架：[docs/DSH-0.2.0-COMPATIBILITY.md](docs/DSH-0.2.0-COMPATIBILITY.md)（当前线）·
  [docs/DSH-0.1.5-COMPATIBILITY.md](docs/DSH-0.1.5-COMPATIBILITY.md)（历史归档）·
  [docs/STORE-EVIDENCE.md](docs/STORE-EVIDENCE.md) · [docs/PUBLISHING.md](docs/PUBLISHING.md)（上游遗留）
- 变更记录与来源：[CHANGELOG.md](CHANGELOG.md) · [docs/UPSTREAM-CHANGELOG.md](docs/UPSTREAM-CHANGELOG.md)
- 仓库规范：[../README.md](../README.md) 的插件索引 · [../CONTRIBUTING.md](../CONTRIBUTING.md) ·
  [../AGENTS.md](../AGENTS.md)
- 上游机制：[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) ·
  [打包与安装插件](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)

## 许可证与致谢

Apache-2.0，全文见仓库根的 [../LICENSE](../LICENSE)。

- 本插件是 [0QwQ0/dsh-ui-auth](https://github.com/0QwQ0/dsh-ui-auth) v0.7.2（**MIT**）的功能移植：用户体系、
  TOTP、通行密钥、按用户的模型与 API Key 信封加密、策略层、审计与 i18n 全部迁入本仓；**传输层按 DSH 0.2.3
  重写**，因为上游依赖的那批宿主接缝在 0.2.2-rc.2 已被移除。上游版本历史归档在
  [docs/UPSTREAM-CHANGELOG.md](docs/UPSTREAM-CHANGELOG.md)。
- 登录页那只鲸鱼的美术与动画参数逐字移植自宿主 `ui-brand-official` 的 PixelWhale（DeepSeek 维护的 DSH，**MIT**），
  `vendor/breach-atlas.webp` 是它的图集副本。
- `assets/` 是本插件自己界面的截图（不是上游素材），随包发布并被 `docs/DETAIL*.md` 引用；
  `scripts/check-manifest.mjs` 会核对每张图都在且被 `files` 覆盖。
- 上述第三方材料各自适用其来源许可，本仓库的 Apache-2.0 **不改变、也不取代**它们的条款。
