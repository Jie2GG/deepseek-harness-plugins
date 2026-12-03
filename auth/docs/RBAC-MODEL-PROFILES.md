# 按用户隔离的模型与 API Key（设计与不变量）

> **面向：**设计者与评审。本文回答**为什么 Key 隔离必须长成这样、哪条不变量由哪个测试钉住**；
> 逐条权限裁决见 [SECURITY.md](SECURITY.md) §6，符号级定位在 [../CODEMAP.md](../CODEMAP.md)，
> 使用者口径（要不要解锁、被重置口令会怎样）在 [DETAIL.zh.md](DETAIL.zh.md)。
> 文中的 `INV-*`、`Q*`、`R1` / `R2`、`WP*` 是源码注释沿用的编号，含义在 §1 与 §11 逐项给出——
> **源码注释里的引用以本文为准**，不要去猜缩写。

## 1. 术语与角色

| 术语 | 含义 |
| --- | --- |
| uid | 每个账号的**稳定 uuid**。所有模型配置按它分区，不用用户名做键（用户名可改、可回收） |
| 私有配置 | 一个登录用户自己录入的 `{provider, model, baseURL?, API Key}`；Key 加密落盘 |
| KEK | key encryption key：由**该用户登录口令**派生（PBKDF2-SHA256，≥600000 轮 + 用户级盐），只活在本次挂载、该用户会话的内存里 |
| DEK | data encryption key：每条私有配置一个随机 32 字节，密文形式被 KEK 包裹后与配置一起落盘（信封） |
| AAD | `additionalAuthenticatedData` = `<uid>/<profileId>`，把密文钉死在"这个用户的这条配置"上 |
| 角色 | `admin` / `user` 两种，没有第三种，也没有细粒度权限表 |
| 部署级配置 | 宿主自己的 DeepSeek 凭据与模型页（管理员保留）；普通用户**不会**回退到它 |

## 2. 目标与非目标

**目标**：每个用户拥有只属于自己的模型与 API Key；任何管理员在任何情况下都读不出他人的 Key；
没配置的人不会被顺手烧掉别人的额度；Key 的机密性不依赖服务端保管一个万能密钥。

**非目标**：按用户配额与用量核算、Key 轮换自动化、多租户级强隔离（受宿主 principal 限制）、
把用户的模型配置塞回宿主凭据存储（那会让明文 Key 落在服务端可解的位置）。

## 3. 权限矩阵（实现态）

| 能力 | 普通用户 | 管理员 |
| --- | --- | --- |
| 列出自己的配置（元数据 + 尾 4 位提示） | ✅ | ✅（只列自己的） |
| 新增 / 修改 / 删除自己的配置 | ✅（需解锁） | ✅ |
| 设置自己的默认配置 | ✅ | ✅ |
| 录入 / 修改自己的 API Key | ✅ | ✅ |
| 读出**别人**的 Key | ❌（服务端也解不开） | ❌（设计上不可读，不是 UI 隐藏） |
| 重置别人的口令 | ❌ | ✅（代价：那人的私有 Key **不可恢复**） |
| 清除别人的通行密钥 | ❌ | ✅ |
| 看到宿主的部署级模型页 | ❌（该导航项被本插件的同名页替换） | ✅ |
| 查询自己配置的余额 | ✅（服务端代查，只回数字） | ✅（自己的配置；部署级账户面归管理员） |

## 4. 安全不变量（必须由测试固化）

| 编号 | 不变量 | 代码级守卫 | 测试 |
| --- | --- | --- | --- |
| INV-1 | **明文 Key 既不落盘也不回传**：读接口只给 `hasKey` / `hint`（尾 4 位） | `ownMeta()` 剥离密文字段；RPC 响应无 Key 字段 | `tests/profile-service.test.mjs`、`tests/security-suite.mjs`（PROFILE / INFO） |
| INV-2 | **跨用户读取被显式拒绝**，而不是"碰巧查不到" | 所有读入口带 `ownerUid` + `assertSameUser`；`uid` 只从当前登录者推出，绝不接受请求体里的他人 uid | `tests/profile-crypto.test.mjs`、`tests/profile-envelope.test.mjs` |
| INV-3 | **未解锁即不可用**：没有该用户会话 KEK 时，服务端自己也无法解密 | `KekRegistry` 只属于本次挂载；`resolveOwnPrivateKey` 无 KEK → 抛错 → 调用被阻断（不回退部署级） | `tests/profile-envelope.test.mjs`、`tests/profile-keys.test.mjs` |
| INV-4 | **密文不可跨用户 / 跨配置重放** | AAD = `<uid>/<profileId>`；GCM 认证标签失败即拒绝 | `tests/crypto-vectors.cjs`、`tests/profile-envelope.test.mjs` |
| INV-5 | **没有任何配置 = 明确阻断**（Q2），不会静默用部署级凭据 | 策略层的 `entitlement` 返回空集合 → provider 列表与目录为空、`selectModel` 被拒 | `tests/modern-policy.test.mjs`、`tests/security-suite.mjs`（AUTHZ / AVAIL） |
| INV-6 | **改密必重包裹**（旧 KEK 解 DEK → 新 KEK 包裹），否则该用户私有配置永久解不开 | `changePassword` 分支调用 `ProfileService.changePassword(uid, token, old, new)`；失败只记日志不回滚口令 | `tests/profile-service.test.mjs` |
| INV-7 | **会话不持有口令**：`profileUnlock` 之后 KEK 留在内存，口令本身不留 | `KekRegistry.bind/unbind/drop`；登出、被吊销、改角色外的事件都会丢 KEK | `tests/profile-keys.test.mjs`、`tests/host-smoke.mjs`（登出分支） |

## 5. 存储分离与密钥托管

```text
auth/profile-uids            名字 ↔ uid 映射（改名与引导改名都要同步它，漏了就会 uidOf() === undefined）
auth/profile-kdf-<uid>       { v, salt, iterations }：该用户的 KDF 参数（KEK 派生的输入之一）
auth/profile-private-<uid>   配置数组，每条 = { label, provider, model, baseUrl?, hint,
                                                wrappedDek: seal(userKek, aad, dek),
                                                sealed: seal(dek, aad, apiKey) }
auth/profile-default-<uid>   { v, profileId }：默认指向（0.0.4 起不再带 share 字段）
```

- **键语法硬约束**：宿主凭据记录必须是**恰好两段** `<scope>/<id>` 且都是小写连字符标识符。写成三段
  （早期版本 `webauth/profile-kdf/<uid>`）会让宿主凭据服务在下次启动时解析失败、**整个宿主起不来**，
  所以 `profileKey()` 在写入前就校验。
- **为什么走信封而不是"KEK 直接加密 Key"**：换口令只需重包裹一层 DEK（`wrappedDek`），不必重新加解密
  每条配置的 Key；也为将来换算法留了 `v` 与 `alg` 字段。v1 早期记录（没有 `wrappedDek`）仍可被打开。
- **provider 路由不在凭据存储里**：每条配置对应宿主里一条 provider 路由，id 形如 `ui-auth-<12 位>`
  （`routeIdOf()` 的默认命名空间**没有**随插件更名改动：改它等于让既有部署的路由 id 集体变化）。
  路由在注册时就绑死 `(uid, profileId)`，调用瞬间由 `resolveKey()` → `resolveOwnPrivateKey(uid, profileId)`
  解密出 `x-api-key`——官方实现是在这里读凭据引用，本插件替换成自己的密文存储，因此**明文 Key
  从不进入宿主凭据文件**（INV-1 / INV-4）。
- **宿主包的解析锚点**：`@deepseek-ai/dsh-llm-deepseek` 与 `@deepseek-ai/dsh-launch-environment`
  属于宿主的组合树，只存在于宿主进程自己的 `node_modules`。所以按 `process.argv[1]`（CLI bin）建
  `createRequire` 去 resolve，再动态 import 绝对路径——直接写死字面量导入会找不到包。
- **清理器与写入者共享前缀谓词**：`isLegacyShareKey()` 留在 `model-profiles.ts`，因为键名形状归这个模块
  所有；`purgeShareRecords()` 必须用同一套前缀，否则就会误删私有配置。

## 6. 接口面

### 6.1 本插件 RPC（`POST /auth/rpc/*`）

| 组 | 方法 | 说明 |
| --- | --- | --- |
| 解锁 | `profileUnlock`（带本人口令）/ `profileLock` | KEK 只进本次会话内存；登出等同 `profileLock` |
| 读 | `profileList` | 返回 `{unlocked, profiles[]}`，只有元数据 |
| 写 | `profileCreate` / `profileUpdate` / `profileRemove` / `profileSetDefault` | 都在"已解锁"前提下工作，未解锁 → 403 |
| 校验 | `profileTestKey`（表单里的 Key + baseURL） | 直接打一次账户接口验证，成功时顺带返回余额 |
| 余额 | `balanceQuery` / `balanceQueryAll` | 服务端代查；60 秒缓存、每用户两次之间至少 5 秒；超频 429、状态不符 409 |
| 口令 | `verifyPassword` | 二次确认用（只回布尔，绝不回传口令） |

完整的 32 个方法与角色闸门在 [ARCHITECTURE.md](ARCHITECTURE.md) §4.1。

### 6.2 宿主端点投影（按登录用户）

| 宿主端点 | 普通用户看到的 | 机制 |
| --- | --- | --- |
| `llm/listProviders`、`llm/listConfigurableProviders` | 只有自己配置对应的那几条路由 | 响应数组按 `providers` 白名单过滤 |
| `session/modelCatalog` | provider 分组、可路由列表与**默认选择**都按授权裁剪（越界的默认值会被清空） | `policy.result()` |
| `session/selectModel` | 只能选到自己被授权的 `provider/model` | 策略层先拒，不看返回 |
| `account/*` | 一律不可达（那是部署者的账号与钱包，Q7） | 命名空间级显式拒绝 |

## 7. 页面行为（普通用户的【模型】页）

1. 进入页面先问 `profileList`：`unlocked: false` 时页面只给**解锁**入口（输入本人口令）。
2. 解锁后才列配置；每条只显示 label / provider / model / baseURL / 尾 4 位提示 / 是否默认。
3. 新增或修改 Key 时，页面用 `profileTestKey` 先验一次再落盘（表单里的明文 Key 不入库、只在本次请求里）。
4. 普通用户的这个页面**替换**宿主的模型导航项（slot id `models`、`priority: -1` + 去重），
   管理员仍看到宿主的部署级模型页。
5. 余额是查询态而非订阅态：点一次查一次，缓存 60 秒。

## 8. 密钥生命周期事件表

| 事件 | KEK / DEK 的后果 | 用户需要做什么 |
| --- | --- | --- |
| `profileUnlock` 成功 | 本次挂载内派生并缓存 KEK（绑定会话 token） | — |
| `profileLock` / 登出 | 丢弃该会话的 KEK | 再来时重新解锁 |
| **面板重启或热重载** | `KekRegistry` 不跨挂载，KEK 全丢 | 重新解锁一次 |
| 自己改密 | 旧 KEK 解 DEK → 新 KEK 重包裹（INV-6） | 无感（改密后仍需重新解锁） |
| 管理员重置其口令 | 旧 KEK 再也派生不出来 → **私有配置不可恢复**，其会话密钥被丢弃（Q1） | 重录自己的 API Key |
| 删除账号 | 该 uid 的会话密钥丢弃，记录留在凭据存储（卸载不清数据口径） | — |
| 删除某条配置 | 该 profileId 的宿主路由立即释放（`dispose`） | — |
| 改名（引导 `admin` → `root`） | uid 不变，所以 `profile-uids` 里的 byName 映射必须同步改名 | 无感 |

## 9. 边界与非目标（实测口径）

- **分享能力已整体下线（0.0.4）**：服务端主密钥 `profile-master` 与 `profile-shared-*` /
  `profile-grants-*` / `profile-received-*` / `profile-usage-*` 不再读写，首次启动精确清理；
  八个 `share*` 方法一律 404（SHARE 分类 10 项钉住）。清理是**不可逆**的，回滚到 0.0.3 及更早需重新创建分享。
- **自助注册与邀请码已下线（0.0.3）**：`auth/invites` 只剩历史含义；三个 `invite*` 方法 404。
- **`settings/mutate` 仍限管理员**：普通用户能 describe、不能改（宿主设置页因此呈只读态）。
- **没有配额**：谁能调多少由服务商侧的 Key 决定，本插件不做按用户限流。
- **宿主 principal 单机**：隔离由策略层与投影层保证，不是宿主原生多租户（见 [SECURITY.md](SECURITY.md) §10）。

## 10. 验收映射

| 验收项 | 命令 | 结果 |
| --- | --- | --- |
| INV-1 / INV-3 / INV-6 / INV-7 | `node tests/profile-service.test.mjs`、`tests/profile-keys.test.mjs` | 进 `scripts/test.mjs` 门禁 |
| INV-2 / INV-4 | `node tests/profile-crypto.test.mjs`、`tests/profile-envelope.test.mjs`、`tests/crypto-vectors.cjs` | 同上 |
| INV-5 与投影 | `node tests/modern-policy.test.mjs`、`node tests/security-suite.mjs` | 同上（安全套件 17 分类 160 项） |
| 路由注册形状 | `node tests/user-routes.test.mjs` | 同上 |
| 更名后密文仍可解 | `node tests/namespace-migration.test.mjs` | 同上 |
| 真实实例端到端 | `node tests/live/auth-live-check.mjs` | 不进门禁，按风险抽跑 |

## 11. 编号对照

**Q（已由项目所有者确认的取舍）**：Q1 管理员重置口令后私有配置不可恢复；Q2 无自有配置即阻断、不回退
部署级；Q7 账户页（部署者的账号与钱包）不向普通用户开放、余额改由本插件按用户查询；Q8 文档预览要求
用户 + 会话 + 工作区三重归属；Q10 供应链整改并入当版；Q11(c) 无主体会话时解析器接受父会话 id 回退
（子代理继承父会话所属用户）。

**R**：R1 = 调用链解析（会话属主 → uid → 配置 → 解密），R1-ii = 每条配置一条 provider 路由；
R2 = 按登录用户裁剪 provider 列表与模型目录。

**WP（工作包，上游 v0.7.0 线的拆分）**：WP3 存储分离层（`model-profiles.ts`）、WP4 按用户的模型 / API Key 面
（`profile-kek.ts` / `profile-service.ts` / `user-routes.ts`）、WP2 端点策略重写、WP6 客户端半边。
它们只是历史工作划分的编号，不对应当前版本号。

## 附录 A：实现记录

### A.1 取证

上游依赖的宿主接缝在 0.2.2-rc.2 之后被移除（`authorizeIndex` / `authenticatedUrl` / `requestRejection`），
所以传输层必须按 0.2.3 重写；本插件改为 waterfall + `webServer.register` + 凭据校验器 +
`createSharedFetchHandler('/api')` 进程内派发（契约见 [ARCHITECTURE.md](ARCHITECTURE.md) §4.3）。

### A.2 选定路线

"每条配置一条宿主 provider 路由 + 调用瞬间由本插件解密注入 `x-api-key`"，而不是"把 Key 存进宿主凭据
引用再让官方 resolver 读"。原因：后者要求服务端能明文持有 Key，直接违反 INV-1 / INV-4。

### A.3 与 Q1（方案 B，端到端）的相容性

端到端指"从浏览器到服务商全链路都不出现他人可读的明文 Key"：路由注册走官方 helper，Key 走信封，
解锁态只在会话内存——三段各自可测，见 §10。

### A.4 开发首日待验证清单

已验证并落到测试的三项：宿主模型目录的真实形状（`{default, routableProviders, groups[]}`，仍兼容早期
猜测的 `providers` 字段名，**形状不认识时原样返回，绝不误删**）；`session/list` 的线上字段是 `_request`；
子代理地址 `{kind:'subagent', parentSessionId, childSessionId}` 按父会话裁决。

### A.5 实施决定（WP3 已落地 / WP4 据此实现）

`src/profile-kek.ts` 引用的就是这一节，逐条对应代码：

1. **KEK 不入库、不跨挂载**：`KekRegistry` 随每次 `apply()` 新建；绑定/解绑都以（uid, 会话 token）为键。
2. **口令不落盘**：`profileUnlock` 只做一次派生，之后任何路径都不再持有口令明文（`verifyPassword`
   例外：它只比对哈希）。
3. **信封而非直接加密**：`wrappedDek` + `sealed` 两层，改密只重包裹 DEK（省掉全量再加密，也让
   "改密失败一半"可被检出）。
4. **AAD 钉死归属**：`<uid>/<profileId>`；换用户或换配置都解不开。
5. **KDF 参数每人一份**（`auth/profile-kdf-<uid>`），迭代数默认 600000（OWASP 对 PBKDF2-SHA256 的量级建议），
   测试可显式传小值以免门禁变慢。
6. **WebCrypto 不可用就报错**，不降级成"明文暂存"：宁可整条路失败，也不能悄悄把 Key 留在服务端可读状态。
