# CODEMAP — @jie2gg/dsh-plugin-session-manager

> **面向：**AI Agent（本文件唯一读者）。只回答「改哪里、怎么连、会影响什么」，不替代源码：
> **按此定位后必须打开源文件核对**（流程见仓库 [CONTRIBUTING.md](../CONTRIBUTING.md#ai-使用地图的强制流程)）。
> 给人读的文档是 [README.md](README.md)（开发入口）与 [docs/DETAIL.zh.md](docs/DETAIL.zh.md) /
> [docs/DETAIL.md](docs/DETAIL.md)（使用者说明），版本变更在 [CHANGELOG.md](CHANGELOG.md)。

## 入口与身份

```text
bundle 行   cordis.patch.yml        - insert: id 'session-manager' · name '@jie2gg/dsh-plugin-session-manager' · config {}
                                    行 id / 短名 / 包名 / repository.directory 四处必须一致
Host 半边   src/host/index.ts       name='session-manager' · inject = ['webServer']（硬要求）· apply(ctx) →
                                    ctx.effect(() => registerRoutes(ctx), 'session-manager: session routes')
                                    其余能力（sessionPersistence / sessions / agents / workspaceRegistry / sessionQuery）
                                    一律 ctx.get 逐请求读，缺失只回一条拒绝，不在 apply 期报错
Client 半边 src/client/index.ts     name='session-manager/client' · inject = ['slots','locale']
                                    产物 loader id = 包名（scripts/build.mjs 的 banner）；样式归属 id 同值（src/client/styles.ts PLUGIN_ID）
                                    locale 命名空间 NS='sessionManager'（src/client/locales.ts），8 语词典 src/client/locales/*.ts
共享契约    src/shared/contract.ts  FailureCode / Failure / DeletePayload / DeleteManyPayload — 两半唯一共有物
构建        scripts/build.mjs       esbuild 两产物 + 构建后自检 10 条；scripts/clean-lib.mjs 先清空 lib/
```

## 运行边界（两半区）

| 半区 | 文件 | 职责 |
| --- | --- | --- |
| Host · 路由 | `src/host/routes.ts` | 两条同源 POST 路由的注册、Origin 守卫、方法守卫、body 解析与 id 校验；不含删除逻辑 |
| Host · 删除 | `src/host/deletion.ts` | 唯一的破坏动作：认会话 → 收子代理 → 推导并核验目录 → 停 → 撤 → `rm` → 收尾 |
| Host · 拒绝形态 | `src/host/refusal.ts` | `coded()` 把 code 包成 payload 的 `failure` 片段 |
| 浏览器 · 装配 | `src/client/index.ts` | 三处 slot 贡献 + `contextMenus` 服务分支 + locale 注册 + 样式 + 删除后的宿主刷新 |
| 浏览器 · 会话页 | `src/client/settings-section.tsx` | 列表投影、搜索/筛选/多选、批量归档与删除、两个确认 Modal、状态与失败横幅 |
| 浏览器 · 菜单删除 | `src/client/session-menu.tsx` | 菜单行（Slot 或服务 footer 两条路）、模块级待删请求、帧内确认 Modal |
| 浏览器 · 归档 | `src/client/archive.ts` | 调宿主 `workspaces.archiveSession/unarchiveSession`，解出「先停哪些活儿」 |
| 浏览器 · HTTP 壳 | `src/client/api.ts` | 同源 POST、传输失败 → `ok:false`、批量路由缺失时降级 |
| 浏览器 · 措辞 | `src/client/reason.ts` + `src/client/locales.ts` | code → 句子的唯一出口（两个界面共用） |
| 浏览器 · 导航图标 | `src/client/nav-icon.ts` | 事后 DOM 替换【设置】那条的图标 |
| 浏览器 · 样式 | `src/client/styles.ts` + `src/client/vendored/styles-inject.ts` | 一份 sheet：优先交给宿主 styles 服务记账，没有该服务才手写 `<style data-plugin=loader id>` |
| vendored 素材 | `src/client/vendored/icons.tsx` | `IconArchive` / `IconChevronDown` / `IconTrash`（+ 两个 regular 别名）、`IconBase` |

## 关键流程（改删除必读）

```text
菜单单条删除  session-menu.tsx: requestDeleteSession(id) → 模块级 pendingDelete → emit
              → shell.overlay 的 SessionDeleteDialog（useSyncExternalStore）→ confirm() [async]
              → api.ts: deleteSession → POST /session-manager/api/delete
              → routes.ts: handle → readSessionId → deletion.ts: deleteSession(ctx, id) [async]
              → 成功：clearDeleteRequest + afterDelete(id)；失败：reasonOf() 写进框内，
                已删掉的子孙照样触发 afterDelete；warnings 只 console.warn

Host 删除序列 deletion.ts: deleteSession()
  1 readHeaders: ctx.get('sessionPersistence').list() → headers（item.header ?? item）
     + ctx.get('sessions').list() 覆盖活会话；缺 list/locate → DeleteError('delete-unsupported')
  2 headers.get(id) 未命中 → 'unknown-session'；header.origin==='subagent' → 'subagent-delete'
  3 collectDescendants: sessionQuery.traceSession [optional] ∪ header.parentSession BFS
     ← 只收 origin==='subagent' 且 descendsFrom(root) 的（fork 不算子会话）
  4 preflight：对全部 id 算 sessionDirectory()（**先核验路径再停**，否则会话被打断却没删）
  5 stopOrder = 子孙（按 depthOf 降序）+ root → 逐个 stopSession()
  6 deleteOrder 同序：retireSession → rm(dir, {recursive,force}) → cleanupRegistry → deleted[]
     任一 id 失败且 deleted[] 非空 → 'delete-partial' + remainingSessions；deleted[] 空 → 原 code
  7 ctx.logger.info(deleted)；payload 见 shared/contract.ts DeletePayload

停 stopSession: waterfall('workspace/session-activity') [external] 取活动 →
  无 activeTurn/running/活动 → 直接返回；否则按可得性 cancel({kind:'disposed'}) / scope.dispose /
  whenIdle [async, race STOP_TIMEOUT_MS=3s] → registry.stopSessionActivity 或
  parallel('workspace/session-stop') [external] → sleep 250 → 复查 agent/session/activity
  → 仍忙 → 'delete-active'（params.activity = kind 逗号串，由 client 措辞）

撤 retireSession: agent cancel + scope.dispose → agents.store.delete → sessions.flush [async] →
  sessions.store.get(id).detach() → sleep RETIRE_WAIT_MS=200 → 未 detach 成功则
  ctx.emit('session/disposed',{id}) → 两侧仍可见 → 'session-live'

收尾 cleanupRegistry: registry.list() → 命中 entity.detachSession(id) → registry.unarchiveSession →
  registry.unpinSession；失败只 push warnings，不翻转结果

目录核验 sessionDirectory: persistence.locate(header).path → dirname = target；
  root = persistence.root（缺则 target/../..）；relative(root,target) 必须恰好两段且
  parts[1] === header.id 或 encodeSegment(header.id)；逐段 lstat 拒符号链接、要求真目录、
  realpath 必须留在 root 内；ENOENT → undefined（空会话可撤不删）
  encodeSegment 复刻宿主 JSONL 后端的段编码（`.`→~002E、`..`→~002E~002E、其余非 [A-Za-z0-9._-] → ~XXXX）

批量 delete-many: routes.ts readSessionIds（≤MAX_BATCH_SIZE=200、去重、空数组拒）→
  for…of 逐个 await deleteSession（**串行，不并发**：并发会抢持久化写链）
  client 侧 api.ts 再按 DELETE_BATCH_SIZE=100 分片；某片回 HTTP 404/405 → 该片退回逐条 /delete

归档（不走本插件路由）: settings-section.tsx toggleArchive / archiveSelected / confirmStopArchive →
  index.ts setArchived → archive.ts setSessionArchived(ctx.get('workspaces'),…) [async]
  rpcError.code 'workspace/session-active' → activityOf(details.activity)（kind + items 计数）→
    有家族 → 停止并归档确认框；无家族 → failure 'session-running'
  'session/not-found' → 'unknown-session'；无 workspaces 服务 → { unavailable: true }

失败措辞 reason.ts: payload.failure → t(`error.<code>`)；delete-active 先把 activity 串翻成词
  （ACTIVITY_KEYS：turn/subagent/job/schedule，未知 kind 原样留）；
  delete-partial 把宿主原文 error 拼在计数句后；
  payload.error === 'HTTP 405' → t('error.host-stale')（= 宿主半边没重启）

会话页数据流 settings-section.tsx buildRows: useSessions(state) + useWorkspaces(state) →
  排除 origin==='subagent' → 标题 durable ?? displayTitle ?? id、workspaceBySession 首个命中、
  archived 取 workspaces.archivedSessionIds、running 取 summary.running →
  sort updatedAt 降序 + title localeCompare → 过滤 removed 集合（删除成功先本地摘行）→
  搜索/筛选（切换即 clearSelection）→ filtered 供渲染与全选
  本地态：query / workspaceFilter / archiveFilter / selected / busyId / bulkArchiving / problem /
  deleteTarget / archiveStop；已消失的行由 useEffect 从 selected 里剔掉

菜单行两条路 index.ts: 无 contextMenus 服务 → slots.inject('sidebar.workspaces.session.menu.item')
  order 500 的 SessionDeleteMenuItem（旧构建里归档是 order 400 的普通行）
  有 contextMenus → ctx.inject(['contextMenus']) → retireLegacyDeleteRow()（serviceOwnsRow=true，
  旧行返回 null）→ slots.inject('contextMenu.icon', key 'session-manager.delete') 供图标 +
  contextMenus.register(target 'session', order 700, afterContent, separatorBefore, danger)
  → Delete 落在内置归档（600）**之后**，这是必须走服务的原因：Slot 行永远画在 footer 之上

导航图标 nav-icon.ts: installSessionNavIcon(t) → navCells() 先找
  '[data-shortcut-modal="settings"]' 内的 '[class*="navCell"]'，退到 '[class*="nav"] button' →
  按 label ∈ navLabels() ∪ t('settings.nav') 命中那条 → 藏宿主 svg（data-dsh-cs-nav-hidden）→
  createRoot 挂 IconArchive(16px)（data-dsh-cs-nav-icon）；MutationObserver(childList+subtree) + rAF 节流；
  disposer 卸载 root、删 span、还原 svg —— 类名哈希会随宿主版本轮换，所以匹配文字而非类名
```

## 状态与落点

```text
自有持久化    无。没有 storage 域、凭据、缓存或临时目录；卸载即撤干净（DETAIL 的「安装与卸载」据此写）
磁盘影响    仅删除时：宿主会话根（默认 profile = DSH 主目录 sessions/，宿主 bundle/base/cordis.patch.yml
            的 dshHomePath('sessions')）下核验过的会话目录，<root>/<项目键>/<encodeSegment(id)>，含日志与配套文件。
            实例实测（DSH 0.2.3-alpha.3）：项目键是把工作区路径转义成一段名字，
            形如 --D-deepseek-harness-plugins--；无 cwd 的会话归在 _no-cwd 下
进程内态（Host） 无跨请求缓存：headers 与目录每次 deleteSession 重算；路由 disposer 由 ctx.effect 持有
进程内态（Client） session-menu.tsx 模块级 pendingDelete + deleteListeners + serviceOwnsRow（整页一份，
            靠 useSyncExternalStore 同步给 overlay 弹窗）；settings-section.tsx 组件态 removed / selected /
            problem / deleteTarget / archiveStop / busy 系列；nav-icon.ts 的 roots Map<HTMLElement, Root>
生命周期与清理  ctx.effect 标签全部以 session-manager: 开头（styles / dictionaries / nav icon / routes /
            menu service）；卸载：路由 disposer → locale register disposer → styles disposer →
            observer.disconnect + cancelAnimationFrame + root.unmount + 还原被藏的 svg
```

## 不得破坏的约束

- **一份契约两处用**：code 与 payload 只在 `src/shared/contract.ts` 定义，句子的 key 在
  `src/client/locales.ts`（`MessageKey = UiKey | error.${FailureCode}`），8 份词典都
  `satisfies Record<MessageKey, string>` —— 加 code 必须同轮补 8 份词典，否则 `pnpm run check` 失败。
- **路径永不来自请求**：路由只收会话 id；`deletion.ts` 里凡是从磁盘读出来的位置都要过 `sessionDirectory()`
  的结构 + 符号链接 + realpath 三重核验。放宽任一条 = 把一个可写原语交给浏览器。
- **先停后删、失败不删**：`delete-active` / `session-live` 必须在任何 `rm` 之前返回；
  preflight 目录核验也要排在 stop 之前（否则会话被打断却没删）。
- **批量串行**：路由内 `for…of await` 不并发；client 分片只是限制单请求规模，不得改成并行。
- **只两条同源 POST**：`ROUTES`（routes.ts）与 `BASE`（api.ts）与构建自检第 4 条必须同时改；
  跨源 403、方法 405、坏 body 400，其余一律 200 + `ok:false`（页面的唯一失败形态）。
- **浏览器产物是模块表里的一个 CJS**：`react` / `react/jsx-runtime` / `react-dom` /
  `@deepseek-ai/dsh-client-ui-primitives` 必须留在 external（inline 会出现第二份 React）；
  loader id、`styles.ts` 的 PLUGIN_ID、`data-plugin` 归属标签三处必须同值 = 包名。
- **不新增存储**：本插件没有 storage 域、凭据、缓存文件；要加持久化就得同轮改 DETAIL 的「卸载会留什么」。
- **宿主能力缺失只削功能**：`sessions` / `agents` / `workspaceRegistry` / `sessionQuery` / `workspaces` /
  `contextMenus` / `uiWorkspace` 全部按 `typeof` 守卫逐次读；缺失时回拒绝或跳过收尾，不得在 apply 期炸掉。
- 改导出、路由、payload、code 枚举或 `locale/*.json` 的 `meta.*`：同步两份 DETAIL、本图、
  `CHANGELOG.md` 的 `Unreleased`（[规范](../CONTRIBUTING.md#代码地图)）。

## 限制与阈值的出处

| 数字 | 位置 |
| --- | --- |
| 会话 id 长度 ≤ 200 | `src/host/routes.ts` `MAX_SESSION_ID_LENGTH` |
| 单请求 ≤ 200 个会话 | `src/host/routes.ts` `MAX_BATCH_SIZE` |
| client 每请求 100 个 | `src/client/api.ts` `DELETE_BATCH_SIZE` |
| Agent 拆除上限 3s、detach 后等 200ms、停止后复查前等 250ms | `src/host/deletion.ts` `STOP_TIMEOUT_MS` / `RETIRE_WAIT_MS` / `stopSession` 的 `sleep(250)` |
| 下探层数 = 子代理链实际深度 | `src/host/deletion.ts` `collectDescendants` / `depthOf` |
| 设置页 order 12 / 旧菜单行 order 500 / 服务行 order 700 | `src/client/index.ts`；宿主相邻节（0.2.3-alpha.3 源码核对）：`ui-settings-account` order −10、`ui-settings-general` 0、`ui-settings-models` 10、`ui-plugin-manager` 15（zh 标签**插件管理**）、`ui-agent-preset` 20、`remote-connection` 25；未知 id 的导航字形 = 齿轮（`ui-settings-general/src/client/SettingsRoot.tsx` 的 `navIcon()`） |

## 验证与门禁位置

```text
pnpm run check   tsc -p tsconfig.json --noEmit（一份 tsconfig 覆盖两半；DOM + node 类型）
pnpm run build   clean-lib → esbuild 两产物 → scripts/build.mjs 末尾 10 条自检（本包唯一自动化断言）
pnpm test        = node scripts/build.mjs（无独立测试目录：本包没有 tests/）
真实环境         装进没装过的 profile → 看【设置】→【会话管理】渲染、切 8 语核对措辞、
                 删一个运行中的会话看是否先停、卸载看两条路由与页面入口是否消失
```

## 任务 → 该读哪里

| 任务 | 顺序 |
| --- | --- |
| 加一个拒绝 code | `shared/contract.ts` `FailureCode` → `host/deletion.ts` 抛出点 → `client/locales.ts` key → `client/locales/*.ts` 八份 → `docs/DETAIL*.md` 的失败表 |
| 改删除语义或下探规则 | `host/deletion.ts`（collectDescendants / sessionDirectory / stopSession / retireSession）→ `shared/contract.ts` payload → `client/session-menu.tsx` 与 `client/settings-section.tsx` 的结果渲染 → 两份 DETAIL |
| 改路由面（方法、守卫、上限） | `host/routes.ts` → `client/api.ts`（BASE、降级判定 `batchRouteMissing`）→ `scripts/build.mjs` 自检第 4 条 → README「对外 API」 |
| 改会话页控件或状态 | `client/settings-section.tsx`（buildRows / filtered / confirmDelete / archiveSelected / 两个 Modal）→ `client/locales*.ts` 文案 → `client/styles.ts` |
| 改菜单行的位置或样式 | `client/index.ts` 的两条注册路 → `client/session-menu.tsx`（`serviceOwnsRow`）→ `client/styles.ts` 的 legacy 行样式 |
| 改归档路径 | `client/archive.ts`（rpcError code 与 activity 解析）→ `client/index.ts` 的 `setArchived` 注入 → `client/settings-section.tsx` 的停止并归档框 |
| 加词典或改措辞 | `client/locales.ts`（key 联合与 `countKey`）→ `client/locales/<lang>.ts` 八份同步 |
| 图标不见了 | `client/nav-icon.ts`（label 匹配）+ `client/locales.ts` `navLabels()` |
| 装载不上 / 诊断 | `package.json`（`engines.dsh`、`exports`、`files`、`dsh.*`）→ `cordis.patch.yml` 行 id/name → `locale/*.json` 的 `meta.*` → `icon.svg` |

## 陷阱清单

- **宿主半边不随页面重载**：改 `src/host/**` 后必须重启 DSH；否则 `/delete` 回 405 →
  页面显示 `error.host-stale`，`/delete-many` 回 404/405 → `api.ts` 静默降级成逐条删除。
- **三处依赖宿主的 TS-private 成员**（`private` 只是类型遮蔽，运行时方法仍在实例上）：
  `sessionPersistence.locate()` / `.root`（宿主 `packages/session/session-persistence-jsonl/src/index.ts`
  的 `private locate` / `private root`）、`workspaceRegistry.stopSessionActivity()`（宿主
  `packages/workspace/workspace/src/index.ts`，插件缺它时退到 `ctx.parallel('workspace/session-stop')`）、
  浏览器侧 `uiWorkspace.mainReference` / `.clearMain()`（宿主
  `packages/client/ui-workspace/src/client/navigation.ts`，已用可选链兜住）。宿主改名 = 删除退化成
  `delete-unsupported`、删完不回主页。快照 `SessionPersistenceSnapshot.location` 是更正当的路径来源，
  **待确认**是否每个已落盘会话都带它。
- **契约目录是摘要，别拿"没列出来"当"运行时没有"**：2026-12-03 在运行实例里查
  `Service.listService`：`sessionPersistence` 只列 `identity / create / open / flush / stat / list`，
  `uiWorkspace` 只列 `openSession … createDirectory`（没有 `clearMain` / `mainReference`），
  而 `sessions` 的目录连 `ISessions` 明写的 `refresh` 都没列。所以上一条仍是**实现细节依赖**：
  升宿主后要实测「删一个会话」与「删完不留在主页」，只跑类型检查不算验过。
- **`contextMenus` 不在 client Service 目录里**：源码是宿主
  `packages/client/ui-context-menu/src/client/index.ts:138` 的 `ctx.provide('contextMenus', …)`，
  而 2026-12-03 查到的目录只有 `layout / locale / sessions / slots / theme / timer / uiWorkspace / workspaces`。
  菜单里最终以 footer action 还是旧 Slot 行出现，只能到界面上确认——本轮没确认（**待确认**）。
- **收尾借用 `unarchiveSession` / `unpinSession` 是安全的**：宿主这两个方法不检查会话是否存在、
  id 不在集合里就不写（幂等），所以删完拿来摘残留 id 正当；`entity.detachSession()` 同理走 try/catch 只记 warning。
- **`warnings` 不进结果横幅**：`cleanupRegistry` 的收尾失败只在 `DeletePayload.warnings` 里，
  仅 `session-menu.tsx` 的确认框 `console.warn`；会话页的批量路径目前直接忽略它。改这里要同时看两处。
- **`removed` 集合是本地遮蔽**，不是新事实源：它只为「盘上已删、宿主清单还没刷新」那段窗口服务，
  别把它当持久状态用。
- 菜单里 Delete 必须排在内置归档之后 → 只有 `contextMenus` 的 footer action（order 700 > 600）做得到；
  Slot 行永远在 footer 之上，这就是旧路径只给老构建用的原因。两条路径都要留，别删 `retireLegacyDeleteRow`。
- `src/client/vendored/` 才是 vendored 目录；`scripts/build.mjs` 顶部注释与 `CHANGELOG.md` 0.0.1 条目里的
  `src/client/lib` 是历史称呼（源码目录不得叫 `lib/`，见 [CONTRIBUTING](../CONTRIBUTING.md#标准目录结构)）。
- 图标 SVG 尚无 `role="img"` / `aria-label`（本仓库约定，[CONTRIBUTING](../CONTRIBUTING.md#展示元信息localejson)
  已记录为待补），别让检查脚本之外的人以为它已合规。
- **别把历史素材当现势证据**：`assets/screenshot-sessions.png` 随移植提交（`29f51a6`，2026-12-01），
  截自上游作者 CoolTea 的环境，宿主外壳文字已漂移（图里「内置插件」，0.2.3-alpha.3 已是「插件管理」），
  截图所用 DSH 版本未登记。上游素材的仓库地址与版本号同样**待确认**（2026-12-03 试取
  `github.com/CoolTea/dsh-cool-session` 是 404），`MIT` 只是根 README 致谢的转述。逐条口径在
  [README.md](README.md) 的「许可证与致谢」与 [docs/DETAIL.zh.md](docs/DETAIL.zh.md) /
  [docs/DETAIL.md](docs/DETAIL.md) 的「界面预览」。
- **本目录就以 `link:` 挂在开发用 profile 上**（2026-12-03 核对：DSH `0.2.3-alpha.3`、home
  `D:\deepseek-harness-home`、profile `web`，`profiles/web/package.json` 里
  `"@jie2gg/dsh-plugin-session-manager": "link:D:/deepseek-harness-plugins/session-manager"`）：
  host 行 `include:session-manager` 是 enabled + active，`settings.section` 的在册 occupants 是
  `general 0 / models 10 / session-manager.sessions 12（registrant session-manager/client，active）/
  plugins 15 / agent-presets 20 / remote-connection 25 / auth-users 30`。所以改 `src/client/**` 后
  `pnpm run build` + 刷新页面就见效，改 `src/host/**` 必须重启面板才换。
- **端到端删除本轮仍未实测**：路由自己没有登录门，匿名 POST 被宿主认证拦下
  （2026-12-03 实测 `401 {"error":"unauthorized"}`），`cordis_inspect` 又只读、不能调业务方法，
  所以 stop-then-delete 这条链目前只有源码级证据。要验就在已登录页面里点一次，或带 Cookie 打这条路由。
  同一 profile 还留着曾用名行 `include:webauth`（`link:` 指向已改名的 `webauth/` 目录）——
  那是宿主 profile 的卫生问题，与本插件无关。
