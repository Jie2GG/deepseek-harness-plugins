# CODEMAP — @jie2gg/dsh-plugin-ssh

**唯一读者是 AI agent**：这里只回答「改哪里、怎么连、会影响什么」。给人读的文档是
[README.md](README.md)（开发入口）与 [docs/DETAIL.zh.md](docs/DETAIL.zh.md) /
[docs/DETAIL.md](docs/DETAIL.md)（使用者说明）；行为变更历史在 [CHANGELOG.md](CHANGELOG.md)。
地图不替代源码：**按此定位后必须打开源文件核对**（规范：
[../CONTRIBUTING.md](../CONTRIBUTING.md#ai-使用地图的强制流程)）。

## 入口与运行边界

```text
Host   src/index.ts            apply(ctx, config) · name='ssh' · inject = connection, subprocess,
                               storageDomain, credentials, tools, fs, workingDirectory（七项皆硬要求）
                               jobs / approval 用 ctx.get 按需读，缺失只削能力不报错
Client src/client.ts           window.__ModuleLoader__.load({ id: '@jie2gg/dsh-plugin-ssh' }) → factory(require)
                               require('react') 保持外部；slots.inject('settings.section', id 'ssh', order 25)
                               + slots.inject('settings.section.icon')；DICT 注册进 locale(NS 'settings.ssh')
两半之间 只有一条路            client → GET/POST /api/ssh/rpc → src/rpc.ts → src/ops.ts
                               工具侧不经 HTTP：src/tool.ts → 同一个 src/ops.ts
共享词汇 src/types.ts          client 只 import type，产物里没有运行时代码
[external] ssh · scp · /bin/sh(askpass) · AF_UNIX(控制套接字) · ctx.subprocess · ctx.credentials
           · ctx.storageDomain · ctx.tools + tools/pre-execute · ctx.fs / workingDirectory
           · 可选 jobs registry（job_output / job_kill 由 harness 提供）
构建 src/ → lib/                tsc NodeNext（一份 tsconfig 覆盖两半）→ scripts/finalize-client.mjs 断言
                               「恰好一个 load 调用 + 无顶层 import/export」
```

## 模块索引（Host 半边，职责按文件平铺）

| 文件 | 职责边界 | 关键符号 | 测试 |
| --- | --- | --- | --- |
| `src/index.ts` | 装配与生命周期；不做业务判断 | `apply()`, `remoteToolDeps()`, `rerenderRemoteTool()`, `collectResidue()`, `catalog()` | 无离线用例（两半都由 `scripts/independent-install-check.mjs`、`scripts/live-check.mjs` 在真实 Host 里驱动） |
| `src/config.ts` | 每个上限的「默认 + 封顶」，全部 `.volatile()` | `Config`, `DEFAULTS`, `SshConfig` | `tests/bounds.test.mjs` |
| `src/bounds.ts` | 层序与夹取；产出 `Bounds` / `SshSettings` + `notes` | `readBounds()`, `defaultBounds()`, `resolveSettings()`, `resolveDeadline()`, `resolveOutputBytes()`, `resolveTransferBytes()`, `resolveTransferDeadline()`, `cappedNote()` | `tests/bounds.test.mjs` |
| `src/storage.ts` | 存储域定义 + 全部 zod 入参/记录 schema + 代码写死的常量 | `sshTargetsDomain`, `DOMAIN_VERSION`, `COMPATIBLE_VERSIONS`, `connectionRecordSchema`, `remoteRunSchema`, `transferInputSchema`, `probeDraftSchema`, `MAX_CONNECTIONS`, `MAX_CONCURRENT_OPS`, `FOREGROUND_RESERVED_OPS`, `MAX_JOB_LANES`, `MAX_LIVE_MASTERS`, `CONTROL_PERSIST_SECONDS`, `SSH_EXECUTABLE`, `SCP_EXECUTABLE` | `tests/storage.test.mjs` |
| `src/store.ts` | 域内的类型安全读写（读写都再过一次 schema） | `TargetStore.list/get/create/edit/recordProbe/remove/settings/saveSettings/setSessionTarget/getSessionTarget/forgetSessionTargetsFor/close`, `newId()`, `identityOf()` | 离线只有 `tests/helpers.mjs` 的 `fakeStore()`；真域跑在起真 Host 的 `scripts/t10-approval-check.mjs`，`scripts/independent-install-check.mjs` 读回 `storages/ssh_targets.json` 核对落盘记录 |
| `src/secrets.ts` | 凭据库三槽位；只报有无 | `TargetSecrets.status/read/apply/clearAll/keyFor`, `SECRET_KINDS` | 离线只有 `fakeSecrets()`；真库（`$DSH_HOME/.credentials.yaml`）见 `scripts/t10-approval-check.mjs` 与 `scripts/independent-install-check.mjs` |
| `src/types.ts` | 两半共享词汇与错误类 | `RPC_ROUTE_PATH`, `RPC_METHODS`, `SshError`, `SshErrorCode`, `ProbeStatus`, `RemoteStatus`, `RemoteRunResult`, `RemoteTransferResult`, `ConnectionRecord/Input` | `tests/rpc.test.mjs`（词汇与状态码） |
| `src/rpc.ts` | 解码、方法白名单、错误 → HTTP 状态 | `createRpcHandler()`, `decode()`, `dispatch()`, `READ_ONLY`, `STATUS_OF` | `tests/rpc.test.mjs` |
| `src/ops.ts` | **唯一实现层**：页面与工具共用的全部操作 | `createOps()` → 每个 `Ops` 方法；私有接缝 `pickTarget()`, `ceilings()`, `authFor()`, `targetOf()`, `runPromoted()`, `fileCall()`, `stampCeilings()`, `fileResult()`, `viewsOf()` | `tests/ops.test.mjs`（transport 打桩） |
| `src/transport.ts` | `ssh`/`scp` 子进程：选项、上限、溢出、分类、车道 | `SshTransport.sshOptions/run/startRun/probe/resolve/streamFile/exitMaster/dispose/laneUsage/laneRoom/share/unshare/noteShared/sessionBroken/resolveExecutable/resolveSsh/resolveScp/spill`, `leadingProgram()`, `classifyRun/classifyProbe/classifyCollectedRun()`, `probeArgvTail()`, `shellQuote()`, `remotePathArg()`, `effectiveLaneCap()`, `HOST_KEY_SETTING`, `TRANSFER_LANE`, `JOB_LANE`, `DRAIN_MS` | `tests/transport.test.mjs` |
| `src/pool.ts` | 控制套接字账本（只信 OpenSSH 能兜底的判断） | `MuxPool.claim/prepare/dispose/sweep/attach/socketPathFor`, `PoolTicket{release,markLive,drop}`, `NO_SHARE_FLAGS`, `SOCKET_PATH_LIMIT`, `muxPrefix()` | `tests/pool.test.mjs` |
| `src/transfer.ts` | 搬运：单文件走 ssh 通道 + 本地计数；目录走 `scp -r` + 前置检查；两端临时文件 | `transfer()`, `remoteStat()`, `remoteTree()`, `scanLocal()`, `publishCommand()`, `downloadMoverCommand()`, `reapMoverCommand()`, `moverPid()`, `parseMoverVerdict()`, `moverVerdictNote()`, `transferCallCeiling()`, `PUBLISH_BUDGET_MS`, `remoteParts()` | `tests/transfer.test.mjs`（假 transport、真本地 FS）+ `tests/transfer-shell.test.mjs`（真 shell、真 `/proc`） |
| `src/edit.ts` | 远端编辑的纯计算 + 三段 POSIX 脚本拼装 | `applyEdit()`, `previewEdit()`, `verifyEditBody()`, `digestHex()`, `remoteDigest()`, `buildEditRead()`, `splitEditVersion()`, `buildEditWrite()`, `parseWriteReport()`, `buildEditRestore()`, `parseRepairReport()`, `EDIT_MISSING…EDIT_CONTENT_UNVERIFIED`（20–29） | `tests/edit.test.mjs`（形状）+ `tests/edit-shell.test.mjs`（真 `/bin/sh` 跑出来的内容） |
| `src/tool.ts` | `ssh_client` 的 schema、模型可见文案、批准闸门、渲染 | `buildRemoteTool()`, `registerRemoteTool()`, `gateRemoteCall()`, `decideAccess()`, `findTarget()`, `readArgs()`, `describeRemote()`, `targetParamHint()`, `renderCall()`, `listedResult()`, `runResult()`, `runHint()`, `REMOTE_TOOL_NAME`/`_FALLBACK_NAME`, `REMOTE_TOOL_ACTIONS`, `BUDGET_SLACK_MS` | `tests/tool.test.mjs`（payload 还过 `validateJsonSchemaValue`） |
| `src/jobs.ts` | 把远程命令挂进 harness 作业台账（结构性类型，不 import 包） | `startRemoteJob()`, `JobRegistry`, `LiveCommand`, `JobOutputSource` | `tests/jobs.test.mjs` |
| `src/approval.ts` | 「这次会话到底能不能被问」 | `effectiveApprovalPolicy()`, `ApprovalAnswer`（`ask`/`never`/`unavailable`） | `tests/approval.test.mjs` |
| `src/askpass.ts` | `SSH_ASKPASS` 助手：私目录里的 sh 脚本、按提示分槽应答、被扫掉就地重建 | `AskPassHelper.prepare/path/directory/failure/ready/dispose`, `#rebuild()`, `#heartbeat()`, `askPassPrefix()`, `SCRIPT` | `tests/askpass.test.mjs`（真 shell 跑真脚本） |
| `src/spill.ts` | 每 Host 进程的溢出落盘预算（只算自己请求过的） | `SpillBudget`, `SPILL_BUDGET_BYTES`, `SPILL_BUDGET_FILES` | `tests/spill.test.mjs` |
| `src/tmpgc.ts` | 私目录命名规则 + 上一代残留的回收判定 | `sweep()`, `classify()`, `pidOf()`, `socketLive()`, `TEMP_PREFIXES`, `ASKPASS_DIRECTORY`, `MUX_DIRECTORY`, `LEGACY_STALE_MS` | `tests/tmpgc.test.mjs` |
| `src/local-path.ts` | 传输本地一侧的工作区围栏（词法检查） | `resolveLocalInside()` | `tests/local-path.test.mjs` |
| `src/client.ts` | 浏览器半边：一页三区 + en/zh 文案 | `SshSection`(状态与调用), `TargetRowView`, `TargetFormView`, `ClientParamsCardView`, `RuntimeCardView`, `SshSegment`(vendor 宿主分段控件), `DICT`, `refreshRuntime()`, `parseAddress()`, `readCeiling()`, `payloadOf()`, `draftOf()`, `ceilingText()` | `tests/client-page.test.mjs`（源码结构 + 真 `ops`）+ `tests/client-fallbacks.test.mjs`（兜底数字与 en/zh 键成对） |

## 关键流程索引

```text
页面首屏   client mount → GET ?method=list [async] → rpc.decode → ops.list →
           store.list + secrets.status + runner.laneUsage + spill + pool + bounds(readBounds) →
           ListResult → RuntimeCardView 渲染（页面不自造数字）
清单写入   ops.save → connectionInputSchema + secretPatchSchema → store.create/edit → secrets.apply →
           index.onInventoryChanged → rerenderRemoteTool() → tool 重新注册（描述里的别名清单跟着变）
删除目标   ops.remove → store.remove → secrets.clearAll → store.forgetSessionTargetsFor →
           orphanSecrets 决定文案「已删，但机密没清掉」
探测       ops.probe(stored | draft) → authFor(read secrets) → transport.probe [async] →
           pool.claim → sshOptions → subprocess [external] → classifyProbe →
           withPoolNote → store.recordProbe → viewsOf
工具闸门   ctx.on('tools/pre-execute') → gateRemoteCall → findTarget + decideAccess →
           (agentAccess off → deny) | (政策 never → next 直接执行) | (unavailable → ask，核心拒绝) |
           (ask → displayReason en/zh 交审批)
命令执行   ops.runCommand → pickTarget → ceilings → 提权拼装(as→sudo / su→su root -c，强制 tty) →
           promotable ? runPromoted : runner.run →
           runPromoted: startRun(timeoutMs 0) → race(settled | wakeAfter) →
             settled → classifyCollectedRun | 超时 → startRemoteJob → status 'promoted' + jobId |
             注册被拒 → job.kill() + status 'timeout'（文案写明哪一种）
后台任务   ops.execBackground → as/su 拒 · 无 registry 拒 → laneRoom(JOB_LANE) 预检 →
           startRemoteJob → registry [external] → job_output / job_kill
上传       ops.upload → scanLocal(+remoteTree 前置检查) → 落地处存在性 → transfer [async] →
           单文件: ssh 通道 + 本地字节计数(in-flight) | 目录: scp -r(pre-check) →
           publishCommand（已存在→`cat part > dest` 透过原文件；新名→rename + 源权限位）→
           被停时 reapMoverCommand（pid + 启动时间双验证，先 SIGSTOP 再 SIGKILL）
下载       ops.download → remoteStat(statTimeoutMs) → localExists → tool 侧 write-intent 许可 →
           transfer → 本地 `<name>.dsh-part-*` → rename 落地
编辑       ops.editRemote → buildEditRead → splitEditVersion + verifyEditBody(字节数与摘要都对才继续) →
           applyEdit →(dryRun → previewEdit → 不写)→ buildEditWrite(cp -p 备份 + 版本校验 + 写 +
           复核摘要) → parseWriteReport → 失败 → buildEditRestore(先验内容再放回) → parseRepairReport →
           verdict / contentVerified / restored / stale
生命周期   index.ctx.effect: askpass.prepare → mux.prepare → collectResidue() [fire-and-forget] →
           卸载顺序 mux.dispose（`ssh -O exit` 子进程）→ askpass.dispose →
           runner.dispose → connection.fetch dispose → store.close
```

## 状态与落点

- 存储域 `ssh_targets`（`storage.ts`）：`global` = 本 profile 的三个覆盖（可全部缺席）、
  `connections` 表 = 目标记录、`sessions` 表 = 会话所选目标；默认后端落
  `$DSH_HOME/storages/ssh_targets.json`，`DOMAIN_VERSION` 6，`COMPATIBLE_VERSIONS` 1–5。
- 凭据（`secrets.ts`）：`credentialKey('ssh', '<目标 id>-<password|passphrase|root>')` →
  `$DSH_HOME/.credentials.yaml`；**卸载不清**，文档在 DETAIL「数据存在哪里」。
- 私目录（`tmpgc.ts`）：`$TMPDIR/dsh-ssh-askpass-p<pid>-*/askpass.sh`、
  `dsh-ssh-mux-p<pid>-*/*.sock`；卸载即删，崩溃残留由下次启动 `sweep()` 按 pid / 三代判定回收。
- 进程内状态：`MuxPool` 主连接账本、`SshTransport` 的 `#inFlight` / `#lanesByKind` /
  `#sshPath` / `#scpPath`（解析结果缓存到卸载）、`SpillBudget` 两本账、`index` 的 `briefs` + `handle`、
  `AskPassHelper` 的目录与心跳。

## 不得破坏的约束

- **一个操作一份实现**：页面与工具都落 `ops.ts`（`tool.ts` 顶部两条规则）。加能力先加 `ops` 方法，
  再分别接 `rpc.ts` 的 `RPC_METHODS` 与 `tool.ts` 的 action。
- **批准边界不放宽**：`agentAccess: off` 是 deny（闸门与 `ops` 各查一次）；审批政策 `never` 视为
  用户明示的同意，`unavailable` 不是——两者在 `tool.ts: gateRemoteCall` 里分开处理。提权永远问。
- **机密不出三条线**：不回浏览器（`list` 只给 presence）、不进 argv（走 askpass 环境或 stdin）、
  不进日志与错误文案。askpass 脚本按提示分槽应答：口令提示只由口令槽应答，密码提示只由密码槽应答。
- **上限一律「夹取 + 回显」**：`config.ts` 默认+封顶、`bounds.ts` 层序（call → target → stored → default），
  被夹的数进 `notes` 与 `cappedNote`；只有「根本不是个数」的值才 `bad-input`。
- **并发声明要窄**：`isConcurrencySafe` 只允许 `get_connection` 与 `read`（`tool.ts`）；其余独占。
  作业车道封顶 `MAX_JOB_LANES`，`FOREGROUND_RESERVED_OPS` 只在 `bounds.ts` 与 `transport.ts` 各夹一次。
- **共享默认关**：`sshOptions` 不带票就 push `NO_SHARE_FLAGS`（`ControlPath=none`）；`extraArgs` 排在
  最后，读者自己写的 `-o` 能覆盖插件。
- **分类表顺序敏感**：host-key → auth → network（`transport.ts` 两张表；`classifyRun` 与
  `classifyProbe` 的差别是刻意的，见 `tests/transport.test.mjs`）。
- **浏览器产物是传统脚本**：`client.ts` 只允许 type-only import 与 `require('react' 等宿主模块表里
  的名字)`；DICT 的 en / zh 每个键必须成对（`tests/client-fallbacks.test.mjs`）。
- **存储 schema 全 `.strict()`**：加字段要同处 bump `DOMAIN_VERSION` 并保留旧版本可读
  （`COMPATIBLE_VERSIONS` + 可选字段），不得让旧 JSON 变成 `storage-error`。
- **工具名是共享扩展点**：`registerRemoteTool` 先探再占，撞名退到 `ssh_remote`，不让别的插件把本插件带倒。
- 改公共接口（`ops` 方法、RPC 方法、工具 schema、`locale/*.json` 的 `meta.*`）要同步
  两份 DETAIL、本地图、`CHANGELOG.md` 的 `Unreleased`（规范：
  [../CONTRIBUTING.md](../CONTRIBUTING.md#代码地图)）。

## 任务 → 该读哪里

| 任务 | 顺序 |
| --- | --- |
| 加一个工具 action | `storage.ts` 入参 schema → `ops.ts` 方法 → `types.ts` 结果形状 → `tool.ts`（`REMOTE_TOOL_ACTIONS`、`parameters`、`output.schema` 分支、`renderCall`、`decideAccess`）→ `tests/ops.test.mjs` + `tests/tool.test.mjs` |
| 改设置页文案或控件 | `src/client.ts` 的 `DICT`（en + zh）+ 对应 View → `tests/client-page.test.mjs` / `client-fallbacks.test.mjs` |
| 改某个上限的语义 | `config.ts` `DEFAULTS` → `bounds.ts` → 页面卡片（`client.ts`）→ `docs/DETAIL*.md` 的「配置」表 → `CHANGELOG.md` |
| 改错误分类或提示 | `transport.ts` 分类表 → `types.ts` 状态枚举 → `tool.ts` `runHint()` → `client.ts` `STATUS_*` 三张映射 → `tests/transport.test.mjs` |
| 加/删存储字段 | `storage.ts`（schema + `DOMAIN_VERSION`）→ `store.ts` `identityOf()` → `types.ts` → `ops.ts` → `client.ts` `payloadOf()/draftOf()` → DETAIL |
| 改传输 | `transfer.ts`（含 mover/publish 脚本）→ `ops.upload/download` → `types.ts` `RemoteTransferResult` → DETAIL「上传与下载」→ `tests/transfer.test.mjs` + `transfer-shell.test.mjs` |
| 改编辑安全 | `edit.ts`（脚本 builders 与 `EDIT_*` 码）→ `ops.editRemote` → `tool.ts` edit 分支 schema → DETAIL「读、写、编辑」→ `tests/edit.test.mjs` + `edit-shell.test.mjs` |
| 装不上 / 诊断 | `package.json`（`engines.dsh`、`exports`、`files`、`dsh.*`）+ `cordis.patch.yml`（`id: ssh`、`name: '@jie2gg/dsh-plugin-ssh'`）→ `locale/*.json` 的 `meta.*` → `icon.svg` |
