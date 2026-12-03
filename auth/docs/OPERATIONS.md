# 运维手册（部署 / 运行 / 升级）

> **面向：**部署者与运维。本文覆盖**把插件跑起来、管好数据、升级回滚与排障**；
> 使用者视角（怎么登录、能做什么）在 [DETAIL.zh.md](DETAIL.zh.md) / [DETAIL.md](DETAIL.md)，
> 安全加固的理由在 [SECURITY.md](SECURITY.md)，版本线兼容面在 [DSH-0.2.0-COMPATIBILITY.md](DSH-0.2.0-COMPATIBILITY.md)。

## 1. 部署前检查

| 项目 | 要求 | 不满足会怎样 |
| --- | --- | --- |
| DSH 版本 | `>=0.2.3-alpha.3 <0.3.0`（`engines.dsh` 是唯一准绳） | 安装与启用被宿主阻塞并指名被拒的依赖，不会静默半可用 |
| Node | `^22.19.0 \|\| >=24.0.0` | 通行密钥与信封加密用的 WebCrypto 可能不可用 |
| 面板监听地址 | 想让人用通行密钥，就必须是**域名 + HTTPS** 或 `localhost` | 通行密钥整条路被浏览器拒；口令 + TOTP 仍可用 |
| 反向代理 | 转发 `Host`，并在需要时给出 `X-Forwarded-Proto: https`；同时把 `DSH_AUTH_TRUST_PROXY=1` | 来源 IP 全是代理（限流变成全局一把锁）、Cookie 掉 `Secure`、passkey 判定失败 |
| 凭据服务 | 宿主 credentials 可用 | 用户与会话只在内存，**重启即丢**（启动日志会说明） |
| 状态目录 | `DSH_AUTH_DATA_DIR`（或进程工作目录）存在、可写、权限收紧到属主 | 会话与审计写不出；引导明文可能落在会被托管的目录 |
| 系统时钟 | 与 NTP 同步 | TOTP 是 30 秒窗口，漂移会让第二步验证反复失败 |
| 备份策略 | 计划备份凭据文件与状态目录（§4） | 口令哈希、通行密钥公钥与私有 Key 全部不可恢复 |
| 升级路径 | 从曾用名 `webauth` 升级要先卸旧行再装新行（§5） | 两道登录门叠加，表现为登录后立刻 401 或页面反复跳转 |

## 2. 环境变量

运行期开关：

| 变量 | 默认 | 作用 |
| --- | --- | --- |
| `DSH_AUTH_DATA_DIR` | 面板进程工作目录 | 状态文件的独立目录。**设了就不会回落到工作目录**，包括该目录不可写的情况 |
| `DSH_AUTH_MAX_FAILS` | `5` | 触发锁定前的连续失败次数（按来源 IP） |
| `DSH_AUTH_LOCK_MS` | `30000` | 锁定时长（毫秒） |
| `DSH_AUTH_TRUST_PROXY` | 关 | 置 `1` 才按 `X-Forwarded-For` 取来源 IP、按 `X-Forwarded-Proto: https` 认定安全通道 |
| `DSH_AUTH_RP_ID` | 按访问域名推导 | 通行密钥 RP ID；必须等于访问域名或其可注册后缀 |
| `DSH_AUTH_ORIGIN` | 按访问地址推导 | 通行密钥断言里期望的 origin（公网 HTTPS 套反代、或多域名时用） |
| `DSH_AUTH_RP_NAME` | `DeepSeek Harness` | 注册通行密钥时展示的应用名（截到 64 字符） |
| `DSH_AUTH_MUX_PROXY` | 代理开启 | 设 `0` 关闭 mux 透明代理（**只用于排障**：这期间跨用户泄漏会重现） |
| `DSH_AUTH_DEBUG_STREAM` | 关 | 设 `1` 把被丢弃的帧打到 stderr；帧里有 id，别把这份日志当无害 |

宿主与工具类变量（不是配置项）：`DSH_HOME` 决定实例身份（Cookie 名后缀取它的短哈希，换它等于换实例）；
`DSH_AUTH_TEST`（离线套件自置）、`DSH_SUITE_JSON` 与 `DSH_SUITE_VERBOSE`（安全套件输出）、
`DSH_LEAK_VERBOSE`（泄漏 A/B 的明细）、`AUTH_LIVE_PORT` / `AUTH_LIVE_ROOT`（真实例检查的端口与工作根）。

## 3. 数据与持久化

### 落盘位置一览

| 内容 | 位置 | 说明 |
| --- | --- | --- |
| 用户记录 | 宿主凭据文件 `$DSH_HOME/.credentials.yaml` 里 scope 为 `auth/<用户名>` 的记录 | 口令哈希 + 盐 + 迭代数、TOTP 密钥、通行密钥公钥与计数器、昵称与角色 |
| 归属表 / 已删除名单 | `auth/ownership`、`auth/retired-users` | 会话与工作区的属主；被删用户名不许复用 |
| 模型配置 | `auth/profile-uids`、`auth/profile-kdf-<uid>`、`auth/profile-private-<uid>`、`auth/profile-default-<uid>` | 私有配置是 AES-256-GCM 信封：`profile-kdf-*` 存该用户的盐与迭代数，`profile-private-*` 存被包裹的 DEK 与密文 |
| 历史键（不再读写） | `auth/invites`、`auth/profile-master`、`auth/profile-shared-*`、`auth/profile-grants-*`、`auth/profile-received-*`、`auth/profile-usage-*` | 邀请码 0.0.3 下线；分享与主密钥 0.0.4 下线，首次启动会精确清理 |
| 活动会话 | `<状态目录>/auth-sessions.json` | 每个 token 的 SHA-256（64 位 hex 键），**不是明文** |
| 引导明文 | `<状态目录>/auth-bootstrap.txt` | 任一用户改密成功后自动删除（连同旧名 `webauth-bootstrap.txt`） |
| 审计 | `<状态目录>/auth-audit.jsonl` | 追加写；越权尝试与成功的管理员操作 |
| 启动 trace | `<状态目录>/auth-init.log` | 每步一行（迁移、清理、引导、就绪） |

宿主凭据文件对**同一操作系统用户**可读，这是本插件的信任根之一：能读它的人能读 TOTP 密钥（base32 明文），
但读不出别人的私有 API Key（需要本人口令派生的会话 KEK）。

### 独立状态目录

```sh
DSH_AUTH_DATA_DIR=/var/lib/dsh-auth dsh web --port 3080
```

四个状态文件都会落到这里，便于单独备份与单独收紧权限；**凭据记录仍在宿主 `$DSH_HOME` 里**，
两者要一起备份。行为由 `tests/state-directory.test.mjs` 钉住（设了就永不回落工作目录）。

### 卸载后留什么、怎么彻底删

卸载只关掉闸门、路由与设置页；**不删任何数据**。残留：

1. `auth/*` 凭据记录（以及更名前的 `webauth/*` 残留）；
2. `auth-sessions.json` / `auth-bootstrap.txt` / `auth-audit.jsonl` / `auth-init.log`（以及旧名 `webauth-*`）；
3. 浏览器里的 `auth_<哈希>` Cookie 与登录页的「记住账号」localStorage 项。

彻底清空（先关面板）：删掉状态目录里的这些文件 → 在宿主的凭据管理里删除 scope 为 `auth`（和 `webauth`）的
记录，或直接编辑 `$DSH_HOME/.credentials.yaml` → 清 Cookie。只卸插件不删数据的话，下次装上还能用原账号登录。

## 4. 备份与恢复

- **备份两样**：宿主 `$DSH_HOME`（含 `.credentials.yaml`）与 `DSH_AUTH_DATA_DIR`（或面板进程工作目录）。
  只备份其中一个的后果：换了机器只有凭据没有会话 → 大家重新登录即可（可接受）；只有会话没有凭据 →
  **所有人账号与全部私有 Key 都没了**。
- 备份里已经含明文引导口令文件（改密之前）和明文 TOTP 密钥，**按口令级敏感度保存**，别进公共对象存储。
- 恢复顺序：停面板 → 还原两处目录 → 起面板。首次启动会重跑一次性迁移（幂等），看到
  `step=migrate-credentials` / `step=purge-shares` 这类 trace 是正常现象。
- 私有模型 Key 的恢复**依赖该用户本人口令**：口令没了又没备份凭据文件，只能重置口令并重录 Key。

## 5. 升级与回滚

| 变化 | 动作 |
| --- | --- |
| 同线补丁（`0.0.x` / `0.1.x`） | 覆盖目录或重装 bundle → **重启面板**（bundle 层在启动时应用）。数据不需要迁移动作 |
| 曾用名 `webauth` → `auth`（2026-12） | **两步**：`dsh plugin --profile <name> remove @jie2gg/dsh-plugin-webauth` → 安装 `./auth` → 重启。行 id 也换了，旧行不会自动消失，留着等于叠两道登录门 |
| 首次带新名的启动 | 一次性迁移：凭据记录 `webauth/*` → `auth/*`、状态文件 `webauth-*` → `auth-*`、Cookie 名换 `auth_<哈希>`。payload 与文件内容**原样搬运**：uid、口令哈希与私有配置 AAD 都跟键名无关，**密文不重算** |
| 迁移冲突 | 新旧键都存在且内容不同 → **两边都保留**并打警告，绝不静默覆盖；旧宿主没有 `deleteRecord` → 整段不搬，读路径继续按旧命名空间与旧文件名兜底 |
| 需要用户重新出手的 | 只有浏览器：旧 Cookie 被忽略，登录一次即可 |
| 回滚到曾用名版本 | 数据能读（旧版本仍认 `webauth/*`），但**新写进 `auth/*` 的记录不会自动搬回去**。回滚前先备份两处目录 |
| 回滚到 0.0.3 及更早（分享能力还在） | 分享记录已被 `purgeShareRecords()` 精确删除，属**不可逆清理**：回滚后分享要重新创建，私有配置不受影响 |
| 0.0.4 → 0.0.5（引导账号 `admin` → `root`） | 自动改名，uid 不变所以密文无需重算；若两个名字都在，只警告不改名 |
| 升级 DSH 本身 | 先核对 `engines.dsh` 是否覆盖新版本（见 [DSH-0.2.0-COMPATIBILITY.md](DSH-0.2.0-COMPATIBILITY.md)），再 `npm test` 与一次真实例验收 |

## 6. 排障

| 症状 | 先查 | 处理 |
| --- | --- | --- |
| 装完没变化 / 禁用后仍要登录 | 面板是否重启过 | bundle 层只在启动时应用；重启一次 |
| 面板全部 503 | `auth-init.log` 末尾、启动 stderr 里的 `state.fatal` | 多半是凭据 / fs 服务没起来，或宿主接缝缺一环（缺接缝时只有 `/auth/*` 可访问） |
| 登录 401 但口令是对的 | 是否已被限流（`429` 会写明剩余秒数） | 等 30 秒或调 `DSH_AUTH_MAX_FAILS` / `DSH_AUTH_LOCK_MS` |
| 所有人共用一份失败计数 | 反代是否透传 `X-Forwarded-For` 且 `DSH_AUTH_TRUST_PROXY=1` | 二者都要满足，否则来源 IP 恒等于代理 |
| Cookie 没 `Secure` / 会话不安全 | `X-Forwarded-Proto: https` 是否被信任 | 只在 `DSH_AUTH_TRUST_PROXY=1` 时才认这个头 |
| 通行密钥按钮不可用 | 地址是否安全上下文；登录页提示语 | 改 `localhost` 或上 HTTPS；反代场景配 `DSH_AUTH_RP_ID` / `DSH_AUTH_ORIGIN` |
| 换 `RP_ID` 后原有 passkey 全不能用 | rpId 是凭据绑定的域 | 这是 WebAuthn 语义：换域等于换应用，需要重新注册 |
| 别人会话实时出现在侧边栏 | 是否在 `DSH_AUTH_MUX_PROXY=0` 的排障退避期 | 关掉退避；确认 `node tests/live/live-mux-leak.mjs` 报 `NO-LEAK` |
| 某条操作稳定 502 | 面板日志里的 `projection failed` 尾巴 | 宿主返回的形状没被登记过（新端点 / 压缩 / 意外 media type）：宁可失败，不漏过滤 |
| 普通用户某功能 403 | 该端点是否在 §6 白名单（SECURITY）里 | 未登记即默认拒绝；要放开由部署方 `uiAuth.registerPolicy()` 逐条登记 |
| 普通用户的【模型】页打不开 | 是否已解锁（KEK 只在本次登录内存里） | 在页面里用本人口令解锁；被管理员重置过口令就必须重录 Key |
| 换了 `DSH_HOME` 后都要重新登录 | Cookie 名按 `DSH_HOME` 短哈希 | 换 `DSH_HOME` 等于换实例，这是设计 |

## 7. 日志与审计

- **审计**：`auth-audit.jsonl`，一行一条 `{t, actor, action, target, ...extra}`。落进去的事件包括
  增删用户、重置口令、改角色、改密、TOTP 生成/验证/移除、通行密钥增删改名与救援、模型配置的增删改、
  以及**越权尝试**（`denied: true`）。口令、Key、token 都不写；credential id 只写前 8 位。
- **尽力而为**：写审计是串行队列，失败只打日志、不阻断业务。要合规留证就把它纳入采集（§10 of SECURITY）。
- **启动 trace**：`auth-init.log` 记每一步（含迁移计数、分享清理计数、就绪时间）。
- **不要**把 `DSH_AUTH_DEBUG_STREAM=1` 常开：它按帧打 stderr，内容含会话与事件 id。

## 8. 上线前加固清单

1. 改掉引导口令，确认 `auth-bootstrap.txt` 已消失，并把首次启动日志按敏感级归档。
2. 至少创建两个账号：一个日常管理员（**不要**用 `root` 干活）+ 一个普通用户，用来验证隔离面。
3. 给每个管理员绑定第二因子（TOTP 或通行密钥），确认【我的账号】里显示已绑定。
4. 反代到位：`Host` 透传、`X-Forwarded-Proto: https`、`DSH_AUTH_TRUST_PROXY=1`；对外只暴露 HTTPS。
5. 状态目录与宿主凭据文件权限收到属主；两处都进备份。
6. 跑一次离线门禁与一次真实例验收，把结果归档到 `artifacts/<版本>/`
   （口径见仓库 [CONTRIBUTING.md](../../CONTRIBUTING.md#版本与安装验证)）：

   ```sh
   npm test
   node scripts/check-manifest.mjs
   node tests/live/auth-live-check.mjs
   node tests/live/live-mux-leak.mjs
   ```

7. 明确写下**这个部署放开了哪些端点**：任何 `uiAuth.registerPolicy()` 的登记都该有对应记录，
   否则半年后没人知道为什么某个第三方插件页面能用。
8. 确认卸载口径有人知道：卸插件**不清数据**，彻底清空见 §3。
