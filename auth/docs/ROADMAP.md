# 进度与后续（ROADMAP）

> **面向：**关注进度的人与贡献者。本文只回答**做到哪了、还没做什么、哪些是有意不做**；
> 逐版本改了什么看 [../CHANGELOG.md](../CHANGELOG.md)，能力边界看 [SECURITY.md](SECURITY.md) §10。
> 上游 v0.7.0 那份按工作包拆的路线图已随移植结束，不再维护（上游版本史见
> [UPSTREAM-CHANGELOG.md](UPSTREAM-CHANGELOG.md)）。

## 已完成（当前形态 = `0.1.0` + `Unreleased` 累计）

| 能力 | 状态 | 证据 |
| --- | --- | --- |
| 登录门（页面 302 / 接口 401 / 升级销毁 / 初始化期 503） | ✅ | `tests/security-suite.mjs` HTTP / DEPLOY 分类 |
| 口令 + TOTP + 通行密钥三条登录路径、登录矩阵定稿 | ✅ | AUTH / TOTP / SESSION 分类；`tests/live/live-passkey-check.mjs` |
| 按登录用户的会话、工作区、审批与实时事件隔离 | ✅ | AUTHZ / WS-ISO 分类（逐帧归属 22 项）+ `tests/ask-answer-peer.test.mjs`（应答按宿主准入的 Peer 派发） |
| 私有模型配置与 API Key 的信封加密、按用户 provider 路由、目录裁剪 | ✅ | PROFILE 分类 + `tests/profile-*.test.mjs`、`tests/user-routes.test.mjs` |
| 审计（JSONL）与中英双语文案 | ✅ | INFO / I18N 分类、`tests/i18n.test.mjs` |
| 自助注册 / 邀请码 / 模型分享 / 邮箱字段下线（含不可逆清理） | ✅ | REG / SHARE 分类（404 断言） |
| 更名 `webauth` → `auth`（目录、包名、行 id、命名空间、状态文件、Cookie）+ 一次性迁移 | ✅ | `tests/namespace-migration.test.mjs` |
| 登录页美术与宿主 PixelWhale 对账 | ✅ | `tests/whale-artwork.test.mjs`（sha256 + 逐属性）、真机 58/58 |
| 独立状态目录 `DSH_AUTH_DATA_DIR` | ✅ | `tests/state-directory.test.mjs` |

## 进行中 / 待办

本轮（文档重写）没有触碰运行时代码，所以这一节只登记**已知该做而没做**的事：

1. **文档与截图需要跟着下一次界面改动一起复查**：`assets/` 里现在是 `0.1.0` 验收时的 4 张真实截图
   （登录页桌面 / 手机、【用户管理】Tab、【我的账号】Tab）。**普通用户的【模型】页没有截图**——
   下次改动那块界面时补上，并按 `check-manifest` 的口径确保 `files` 覆盖 `assets`。
2. **`tests/live/` 里上游带来的脚本仍未接入本仓门禁**（`live-015-*`、`live-020-*`、`shot*` 等，
   面向更早的 DSH 版本与 puppeteer）。要么改造成按 0.2.3 的可跑版本，要么明确标成归档不再跑；
   现在 README 已按后者表述，但脚本还留在目录里。
3. **矩阵脚本的默认版本表仍写着 0.1.x**：`live-compat-matrix.mjs` 不带参数时跑的是上游时代的
   `DEFAULT_VERSIONS`。跑当前线要显式传版本（见 [DSH-0.2.0-COMPATIBILITY.md](DSH-0.2.0-COMPATIBILITY.md) §4），
   或者直接改那个常量。
4. **`session-manager` 与本插件的界面重叠**（设置页里的会话清单与删除）：目前没有联动，
   两边各自工作；若要做，先确认归属过滤由谁负责（本插件的投影层已经会裁 `session/list`）。

## 有意不做（非目标）

- **按用户配额与用量核算**：Key 是用户自己的，额度由服务商侧裁决，本插件不插一层计费。
- **自定义角色 / 细粒度权限表**：只有 `admin` 与 `user` 两档；放开某条端点靠 `registerPolicy()` 而不是做权限系统。
- **自助注册、找回密码、邮件通知**：账号由管理员创建，忘了口令由管理员重置（0.0.3 起）。
- **把 TOTP 密钥也加密**：那会让"口令派生密钥"变成循环依赖（登录本身还没建立会话），当前按
  宿主凭据存储的信任根处理（[SECURITY.md](SECURITY.md) §10 第 3 条）。
- **替宿主做多租户**：宿主的 principal 仍是单机的；本插件只在传输层之上裁决与投影。

## 下一批候选（未排期，按价值排序）

1. 附件（multipart）响应投影目前只审过 `workspaceFiles/readBytes` 一条通道，其余 media type 一律不转发；
   新增通道时需要一次正式评审 + 断言（[SECURITY-VERIFICATION.md](SECURITY-VERIFICATION.md) §5）。
2. 限流与会话失败计数改为跨实例可见（现在是一份进程内存，重启清零）。
3. 把 `uiAuth.registerPolicy()` 的登记项做成可审计清单（现在只有代码里的登记表，运维要靠人工记录）。
4. 宿主提供 per-user principal 之后，把 owner Peer 的共享铸法换成 per-user，并删掉相应的补偿逻辑。

以上任何一条动手前，先读 [../CODEMAP.md](../CODEMAP.md) 定位，再按仓库
[CONTRIBUTING.md](../../CONTRIBUTING.md#版本与安装验证) 的八步门禁验收。
