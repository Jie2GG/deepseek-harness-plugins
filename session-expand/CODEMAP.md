# CODEMAP — session-expand（会话增强）

AI 专用代码地图；唯一读者是 agent。给人读的在 [README.md](README.md) 与 `docs/`。
运行边界与关键约束先读 [README.md](README.md) 的「关键设计约束」一节，本文件不复述。

## 入口

- Host 半区：`src/index.ts` — `apply()` [async] ← cordis 插件行（`cordis.patch.yml`：`id: session-expand`）
  - 行 id 不能取 `session`：宿主基础包已有 `id: session` → `@deepseek-ai/dsh-session`（会话存储本体），同名会把那一行顶掉，profile 起不来
  - `await ctx.sessionProjections.register({key: PROJECTION_KEY, …})` → `src/state.ts`（`stateSchema` / `foldEvent` / `viewOf`）
  - `ctx.effect(() => ctx.commands.register({name: COMMAND_NAME, …}))` → `src/edit.ts`（`parseRequest` → `runEdit`）
  - 守卫读数：`ctx.agents.turnBoundaryOf(session).openTurnStartSeq`；落盘：`ctx.sessions.flush(session)`
- 浏览器半区：`src/client.ts` — `window.__ModuleLoader__.load({id, factory})`，factory 返回 `{inject, apply}`
  - 运行期 require：`react` 与宿主通用组件包 `@deepseek-ai/dsh-client-ui-primitives/client`
    （官方 `Button` / `Tooltip` / `UserMessageBubble` / `useClipboardCopy` / 图标含 chevron）。它是模块表基座成员
    （`packages/client/web/src/platform.ts:12-19`），`<id>/client` 与裸包名解析到同一份导出
    （`packages/client/modules/src/client/manifest.ts:271-279`）；取不到就整体不激活，用户行退回宿主官方渲染
  - `ctx.slots.inject('conversation.chat.node', … key: 'user', priority: -1)` → `UserRow`（接管宿主用户行）
    - 顶替宿主的 keyed 座位必须写**比宿主 0 更低的 priority**：同 key 同 priority 宿主直接抛错，
      最低的那个才渲染（`ui-slots/src/client/index.ts:815`、`SlotCore.register` 的 1286-1292）
    - **不声明 children**：子座位声明权只有一份（同文件 1316-1321）。我们重复声明
      `conversation.chat.user.before` 会让宿主那份用户行登记注册失败（控制台常驻一条 error，
      插件停用后用户行没有兜底渲染器）。代价：装了本插件期间别人挂在用户行上的装饰不显示
    - 接管即顶掉宿主的行外壳与官方行动条（`contract/slots.ts:465-477`）；
      所以正文交回官方 `conversation.chat.user.content` 工厂，行动条按官方口径拼：
      **版本切换器 `< i/n >` → 时间 → 复制 → 编辑**（切换器只在这条被编辑过之后出现，位置在时间左侧，
      箭头是宿主官方 chevron）。旧的「已替换 / 已回退」徽标与「查看原消息」折叠已取消，原文就是第 1 版
    - 一行有三种状态：`hides.rowHidden(seq)` → 返回 null（属于未选中分支，宿主按空行处理）；
      `editingHere` → `h(EditBubble, props)`；否则显示态（按选中版本显示正文）
    - 回看隐藏：`collectHides(positions, selection)` 算出"未选中版本占的轮次"（再减去选中版本占的），
      `applyHideStyles(sessionId, turns, nodeKeys)` 把它写成一条按会话 id 索引的 `<style data-dshsession-style>`；
      选择器 = `[data-conversation-session="<id>"]` + `data-chat-turn` + `data-chat-flow-kind` 白名单
      （外加进程分组容器 `data-chat-group-key`）。宿主的系统提示 / 继承历史不在白名单，永不按类别隐藏
    - 两行操作提示的**点名隐藏**：宿主给每行挂了身份 `data-chat-node-key`
      （`ui-chat/src/client/chat/ChatNodeSeat.tsx:167`），算法 `${kind.length}:${kind}${id}`
      （`ui-conversation/src/client/contract/conversation.ts:338-340`），界面用 `chatNodeKey()` 复刻。
      身份 id 来自读数 `quiet`（折叠记的：编辑成功的 `commandId` + 我们那条空正文续写的消息 id），
      `quietRowKeys()` 换成行键、与按轮次规则合进同一份会话样式，**与正在看哪一版无关**，始终生效。
      命令行没有 `data-chat-turn`（实测），按类别批量藏又会连别人的 `/goal` 一起吃掉，所以只能点名。
      坑：续跑回执行的 flow-kind 是 `turn-trigger`，行键前缀却是它所属 definition 的 `input-message`
      （与被编辑的提问行同前缀）—— 只按 kind 藏会把提问气泡一起删掉，必须带 id。
      退化：这两条宿主钩子改名 → 只是那两行重新显示出来
    - 回看时挡住发送：`ctx.conversation.blocks.set(sessionId, { reason })`（宿主官方的输入框阻挡接口，
      `ui-conversation/src/client/contract/composer-blocks.ts:10-17`）；`faceFor` 里 `linkBlocks` 订阅版本
      store 同步登记与撤销，卸载时逐会话 `set(id, undefined)`
    - 时间戳 `formatClock()` 照抄官方日期感知规则（`chat/message-chrome.ts:76-100` 未导出，只能照做）
  - 编辑态不另找座位：`UserRow` 里 `if (editingHere) return h(EditBubble, props)` —— 那条气泡原地变成
    编辑框（官方 `UserMessageBubble` 外壳 + 通宽 textarea + 说明文字 + 官方 Button 的取消 / 发送）。
    单独成组件是为了让"每次击键只有这一行重渲染"：用户行只订阅布尔选择器
  - 提交：`ctx.remote.commands.execute(sessionId, '/edit-message ' + JSON, [])`
  - 注入面口径：`faceFor(sessionId)` 交回 `{hooks: {draft}, openSessionEditor, closeSessionEditor, setSessionEditorText, submitSessionEditor}`；
    宿主把 `hooks` 里每个**固定名**源绑定成 `useDraft(selector)`（`selector` 必填：
    `packages/client/ui-renderer/src/client/bind.ts:20-25` 直接把它交给
    `useSyncExternalStoreWithSelector` 调用）、其余成员**平铺**为组件属性
    （`packages/client/ui-slots/src/client/index.ts:601-625`）。两种错法都会让组件抛错、
    被座位保险丝换成空占位（`packages/client/ui-renderer/src/client/scoped-slots.tsx:481-487`），
    表现都是整类用户消息气泡消失：按整体对象读 `props.face`（第一轮）、`useDraft()` 漏 selector（第三轮，
    只在浏览器里暴露）—— 回归检查：`tests/client-render.test.mjs` 的 `boundDraft` 替身照宿主口径
    对空调用抛错、`tests/client-props.test.mjs` 扫源码不许出现 `use名字()` 空调用

## 模块索引

| 文件 | 符号 | 职责 |
| --- | --- | --- |
| `src/types.ts` | `Seq` `SurfaceOpLike` `EventLike` `EditState` `SessionEditView` `MessageStatus` `QuietRows` `EDIT_COMMAND_NAME` | 状态与读数的数据形状；宿主接缝结构声明。`EDIT_COMMAND_NAME` 是折叠认命令留痕的唯一名字（`src/index.ts:COMMAND_NAME` 由它导出） |
| `src/types.ts` | `declare module '@deepseek-ai/dsh-session-projection/types'` → `sessionEdit` | 投影键入表（标 `SessionProjectionSummaryExcluded`，与 `wire.summary:false` 成对） |
| `src/types.ts` | `declare module '@deepseek-ai/dsh-llm'` → `session-edit-wake` | 唤醒消息的来源形状（`kind:'retry'`，不带 rpcId 宿主版本） |
| `src/state.ts` | `EMPTY_STATE` `foldEvent()` `viewOf()` `stateSchema` `viewSchema` | 纯折叠：surface 成员表 + `turnStarts`（宿主 `turn/start` 换算）+ 真人提问登记 + 编辑记录 + **两行操作提示的身份**（`openCommands` 待配对的命令 id → `command/done` 成功才转进 `commandIds`；`wakeArmed` 时间窗内的第一条空正文 retry 转进 `wakeIds`，`turn/end` 关掉这个窗）；读数 `statuses`、`positions`（版本清单）与 `quiet`（要点名的 id）；memo 在 `viewCache`（WeakMap） |
| `src/state.ts` | `blocksOf` `messageIdOf` `sourceKindOf` `textOf` `nonTextBlocksOf` | 事件载荷读数（只有 `user/message` 的 data 就是消息本体）；命令载荷另走 `asCommandRecord` / `commandIdOf` |
| `src/edit.ts` | `parseRequest()` `planEdit()` `runEdit()` `refusalText()` `successText()` | 纯计划（区间/守卫/附件保留）+ 落账（append → flush → followup） |
| `src/client.ts` | `UserRow` `EditBubble` `contentParts` `readView` `pickVersion` `collectHides` `applyHideStyles` `chatNodeKey` `quietRowKeys` `stringsOf` `createStore` `faceFor` `linkBlocks` `formatClock` `pad2` | 用户行三态：隐藏（未选中分支）、编辑态（原地编辑框）、显示态（按选中版本显示正文 + 版本切换器 + 官方口径行动条）；按轮次 + 按行键两类隐藏规则合成一份会话样式；每会话两份 store（草稿、版本视图）加一条输入框阻挡订阅 |

## 关键流程

### 编辑并重发

`EditBubble` 点「发送」（或 Ctrl / Cmd + Enter）→ `faceFor` 的 `submitSessionEditor` →
`ctx.remote.commands.execute(sessionId, '/edit-message {messageId,text}')`
→ 宿主 `src/index.ts` handler → `handle.stateOf(session)`（`src/state.ts:foldEvent` 的读数）
→ `src/edit.ts:planEdit`（守卫 `busy`/`queued`/`empty_text`/`not_editable`/`rolled_back`）
→ `session.append('user/message', 替换版, {surfaceOp:{op:'replace',startSeq,endSeq}, sourceEventSeqs:shadowed})` [external: dsh-session]
→ `ctx.sessions.flush` → `agent.followup(空正文 retry)` [external: dsh-agent] → 宿主循环开新轮 → 模型重新回答
→ 事件回灌 `foldEvent` → `viewOf` 变化 → 宿主下发 `sessionEdit` 读数（含 `positions` 版本清单）
→ `UserRow` 原位显示选中版本的正文 + `< i/n >` 切换器，并按各版占用的轮次收起其它分支的行

同一趟里宿主还写了 `command/run` / `command/done`（命令留痕）与那条空正文 retry（续跑回执）：
`foldEvent` 认出它们的业务 id，读数 `quiet` 下发 → 界面 `quietRowKeys` + `chatNodeKey` 写成点名规则，
于是界面上既不剩「edit-message …」也不剩「已请求继续生成」，**日志一条没少**。
编辑失败那次（`command/done` 是 `error`）不留名 —— 那行留着当反馈。

### 连续编辑同一条消息

第二次替换的区间起点不是原消息序号，而是上一次的替换版序号：`EditState.copyOf`（替换版 → 原消息）
与 `latestCopy`（原消息 → 最新替换版）互查；`planEdit` 走 `latestCopy`，`foldEvent` 走
`resolveOriginal`，所以同一条消息改 N 次仍只占一个位置、只留一条「已替换」状态（`viewOf` 按
`edits` 顺序覆盖）。

## 状态与生命周期

- `sessionEdit` 单元归属插件 fiber：卸载即回收（`sessionProjections.register` 自带 fiber 效果）。
- 命令注册走 `ctx.effect(() => ctx.commands.register(...))`；卸载即 unregister。
- 浏览器半区：样式 `<style>` 在 effect 回收时 `remove()`；`faces: Map<sessionId, EditFace>` 在 effect
  回收时 `clear()`；复制的成功回显与清理由宿主官方 `useClipboardCopy` 负责。
  版本视图是**纯视图状态**，只活在浏览器 store 里、不写日志；`blockLinks` 的订阅与
  `ctx.conversation.blocks.set(id, undefined)` 在同一个 effect 的回收里一起撤掉，
  会话级隐藏规则 `<style data-dshsession-style>` 也在那时移除。

## 修改影响范围

- 改 `foldEvent` 的字段或语义 → 必须递增 `src/index.ts:stateVersion` 并改 `stateSchema`（持久缓存按版本作废）；
  测试：`tests/state.test.mjs`。
- 改 `SessionEditView` 形状 → 同步 `viewSchema`、`src/types.ts` 的 `sessionEdit` 表项、`src/client.ts` 的
  `readView`/`statusOf`/`rolledBackAhead`；动到 `quiet` 还要同步 `quietRowKeys` 与两个真机脚本
  （`api-e2e.mjs` 对账 id 与日志、`browser-e2e.mjs` 断言那两行 `display: none`）。
- 改 `planEdit` 的守卫或区间 → 同步 `refusalText` 码表、`src/client.ts` 的文案与 `tests/edit.test.mjs`。
- 改命令名 → 同步 `src/index.ts:COMMAND_NAME`、`src/client.ts:COMMAND_LINE`、`docs/DETAIL{,.zh}.md`、
  根 README 索引行。
- 改命令名还要同步 `src/types.ts:EDIT_COMMAND_NAME`（折叠认留痕就用它）与 `tests/state.test.mjs` 里的命令名。
- 依赖宿主行身份钩子（`data-chat-node-key` 及其算法、`data-chat-turn`、`data-chat-group-key`）→
  宿主改名只退化成"该藏的行又显示出来"，不破功能；算法改动要跟
  `conversationContextKey`（`ui-conversation/src/client/contract/conversation.ts:338-340`）重新核对，
  回归钉在 `tests/client-props.test.mjs`（钉算法与 `data-chat-node-key`）。
- 新增界面文案键 → 必须同时进 `src/client.ts` 的 `DICT.zh` 与 `DICT.en`，否则 `tests/client-copy.test.mjs` 红。
- 改 `positions` / `turns` / 版本窗口口径 → 同步 `src/client.ts` 的 `pickVersion`、`collectHides`
  与隐藏白名单 `HIDE_KINDS`，以及两个真机脚本（`api-e2e.mjs` 的版本清单检查、`browser-e2e.mjs` 的
  可见性与输入框锁定检查）；折叠字段一变还要升 `src/index.ts:stateVersion`（现为 3）。
- 想再用徽标 / 折叠块而不是版本切换器 → 那是回退到已被否掉的形态（用户实测后嫌杂乱）；
  要隐藏别人的行只能靠样式与宿主行钩子，宿主没给插件设 `visibility` 的接口。
- 改用户行外观 → 零件只能来自宿主通用组件包（不许自绘图标 / 胶囊 / 按钮），CSS 只用
  `--dsw-alias-*`、`--dsw-radius-*`、`--dsh-content-font-*` 三族宿主公开变量；悬停显隐借宿主样式钩子
  `data-chat-flow-kind`（改名只退化成常显，不破功能）。回归：`tests/client-props.test.mjs`、
  `tests/client-render.test.mjs`、`tests/client-copy.test.mjs`。
- 想把常驻界面挂回 `conversation.input.overlay` → 别。那是宿主的零高自定位弹层锚
  （`ui-conversation/src/client/skeleton/InputBar.module.css:134-140`：条目要自己 `bottom: 100% + gap`
  定位），块级面板放进去会被输入卡片图层盖住，表现就是"点了没反应"。回归：
  `tests/client-props.test.mjs` 钉住源码里不再出现该座位名。

## 测试位置

- `tests/state.test.mjs` — 折叠、读数、连续编辑、轮次与退出条数口径、压缩替换不被误认成编辑；
  另有 `turn/start` 标记折叠（重复标记不产生新状态）与版本清单（各版正文、窗口相接、轮次互不重叠）。
  以及两行操作提示的身份记账：成功命令进 `commandIds`、失败只从待配对里摘掉、别人的命令与
  用户自己按「继续生成」发的回执都不进清单、多次编辑逐次记。
- `tests/edit.test.mjs` — 入参解析、区间计算、附件保留、全部拒绝分支、落账调用形态（假 session/agent）。
- `tests/client-copy.test.mjs` — 客户端用到的 `t()` 键与中英字典逐条对账 + 经典脚本形状约束 +
  CSS 变量三族白名单。
- `tests/client-render.test.mjs` — 用替身 React 与替身宿主官方件真的渲染用户行三种状态：
  显示态（官方工厂 + 官方图标行动条 + 官方日期感知时间，未编辑过的行不给切换器）、
  编辑过的行（`< 2/2 >`、点 `<` 带上阻挡文案、切到 `1/2` 换正文、生成的隐藏规则只覆盖白名单类别且
  限定本会话、正在看的那版轮次不被自己藏）、未选中分支的行返回 null、
  点名隐藏这两行（命令留痕与续跑回执行按 `7:command…` / `13:input-message…` 写规则、回看时仍在、
  没编辑过就一条点名规则都不产生）、
  以及编辑态（原地 EditBubble、textarea 预填、Esc / Ctrl+Enter、取消 / 发送走官方 Button，
  注入面提交后回最新并撤销输入框阻挡）。替身 `boundSource` 照宿主口径拒绝无 selector 的调用。
  并核座位登记只剩一处、宿主输入框阻挡经 `ctx.conversation.blocks` 登记与撤销。
- `tests/live-session.test.mjs` — 起宿主真实 `Session`（`@deepseek-ai/dsh-session`，仅测试用）：
  断言替换记录被宿主接受、`deriveMessages()` 只剩「A → 模型 A → 改后的 B」、原记录仍在流水账里、
  `foldEvent` 的成员表与 `session.surface.nodes` / `foldSurface` 逐次对齐。
- `tests/live/api-e2e.mjs` — 真机验收（需一份在跑的 DSH，`--url` 传启动横幅里的 token URL）：
  新建会话 → 发问 → `/edit-message` → 核对事件里的替换记录（`surfaceOp.replace` 区间 + `sourceEventSeqs`）、
  投影读数（`sessionEdit` 的 replaced/rolled-back、`effectiveTurns`）、追问只记得新内容，
  以及 `positions` 版本清单（版本数、各版正文、窗口相接、轮次互不重叠），
  以及 `quiet` 点名的 id 与日志里的 `commandId` / 续写消息 `data.id` 逐条对账，
  最后核 `__DSH_BOOT__` 模块表里有本插件的 `client.js` 且取回的是经典脚本，并核同一张表里有宿主通用
  组件包（官方零件的来路）、产物按声明的说明符 require 它。
  接口形状：`POST /api/<ns>/<method>` + `{type:'client-request',rpcId,method,payload:{args}}`；
  查找参数在 wire 上写 `agentId`；事件页要 `request.address = {kind:'session',sessionId}`。
  启动页里的模块表 JSON 只认 `window["__DSH_BOOT__"] = {…}` 这一处，名字后要跨过 `"`、`]`、空白与
  `=`，再按括号配对切（`extractBootJson`）——"第一个 `{` 到最后一个 `}`"的切法换一次实例启动就切到 CSS 上。
- `tests/live/browser-e2e.mjs` — 界面层验收（需要一份在跑的 DSH + 一份能 `require('playwright')`
  且 chromium 已下载的检出，用 `--pw-root` 指过去；它会按 chromium 可执行文件是否存在挑版本）：
  真浏览器里走「选工作区 → 发问 → 等回答 → 点编辑 → 编辑框出现 → 改正文 → 发送 → 版本切换器出现」，
  实测像素判定通宽（编辑态气泡 ≈ 整行宽；显示态官方气泡明显更窄）；断言发送后停在 `2/2`、
  默认视图里旧分支的回答行 `display: none` 而新分支可见、切到 `1/2` 后两者互换、回看旧版时
  `contenteditable` 变 false 且输入框显示阻挡文案、切回最新后解锁；并断言控制台**没有未捕获异常**
  ；还断言那两行操作提示（`command` 行与 `turn-trigger` 行）**在 DOM 里但 `display: none`**，
  以及点名规则限定在本会话（读 `<style data-dshsession-style>` 核对）
  （第三、第四轮的座位碰撞与 selector 漏传就是靠这条抓到的）。截图落 `artifacts/0.0.1/browser-*.png`。
  注意：宿主半区（`state.ts` 的折叠）改动必须**重启被测实例**才会生效 —— 浏览器半区是静态文件，
  刷新就换；只跑接口验收会把"进程里还是旧折叠"误判成读数缺失。
- 真实环境验收（需要装好的 DSH）：仓库根 `dsh plugin --profile <name> add ./session-expand` 后在 Web 界面里跑
  「编辑 B → 回退 model B/C/model C → 重新回答」，并核对上下文读数。见 CONTRIBUTING「版本与安装验证」。
