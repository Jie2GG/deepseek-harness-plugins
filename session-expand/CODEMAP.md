# CODEMAP — session-expand（会话增强）

AI 专用代码地图；唯一读者是 agent。给人读的在 [README.md](README.md) 与 `docs/`。
运行边界与关键约束先读 [README.md](README.md) 的「关键设计约束」一节，本文件不复述。

## 入口

- Host 半区：`src/index.ts` — `apply()` [async] ← cordis 插件行（`cordis.patch.yml`：`id: session-expand`）
  - 行 id 不能取 `session`：宿主基础包已有 `id: session` → `@deepseek-ai/dsh-session`（会话存储本体），同名会把那一行顶掉，profile 起不来
  - `await ctx.sessionProjections.register({key: PROJECTION_KEY, …})` → `src/state.ts`（`stateSchema` / `foldEvent` / `viewOf`）
  - `ctx.effect(() => ctx.webServer.register({path: EDIT_ROUTE_PATH, handler: editHandler({live, apply, warn})}))`
    → `src/edit-route.ts`（守门 + 解析 + 附件形状 + 只回码）→ `src/index.ts` 里 `applyEdit`：按 `session.id`
    在 `ctx.agents.list()` 里找活 Agent、`admitAttachments` 把请求里的附件落成 durable 块，再交
    `src/edit.ts`（`runEdit(…, blocks)`）；`parseRequest` 在路由层就被 `parseEditRequest` 调过一次
    - 从前这一行是 `ctx.commands.register({name: COMMAND_NAME, input:{hint, attachments:true}})`。
      换成写路由只为一件事：让 `/` 菜单里只剩一行带图标与本地化标题的「编辑 edit」——
      宿主目录行给不了这两样（只认 6 个一方 `definitionId` 或客户端贡献，
      `ui-commands/src/client/presentation.ts:33-64`、README.md:42），而贡献不许与目录行同名
      （同包 `service.ts:238-248`：撞名是抛错，整个菜单开不出来）。全部依据与代价写在 `src/edit-route.ts` 头注
    - 收附件不再靠命令声明：`claim.attachments === true` 就够（宿主提交机只看**认领方**，
      `facade.ts:919`）；落成 `ImageBlock | FileBlock` 由插件自己做
      （`ctx.attachments.saveImages` 图片入库、`ctx.fileUploads.resolve(agent, receiptId)` 按凭据取引用，
      两个方法都在插件 API 目录里：api-catalog.ts:447 与 :1441）。命令通道那份私有实现
      `admitCommandAttachments`（`commands/src/index.ts:493-531`）没导出，只能照它自己那两步重来一遍
      再交给处理器（同文件 `admitCommandAttachments` 493-531）
  - 守卫读数：`ctx.agents.turnBoundaryOf(session).openTurnStartSeq`；落盘：`ctx.sessions.flush(session)`
  - `ctx.effect(() => ctx.webServer.register({kind:'exact', auth:'required', path: ATTACHMENT_ROUTE_PATH,
    handler: attachmentHandler({attachments: ctx.attachments})}))` → `src/attachment-route.ts`
    （`ATTACHMENT_ROUTE_PATH = '/session-expand/attachment'`、`attachmentHandler(deps)`、内部
    `parseFileRef` / `requestParams` / `sendJson` / `sendMethodNotAllowed` / `hasControlChar`）
    - 为什么要这条路由：DSH 没给「已入库**文件** → 浏览器字节」的公开接口，而发送框的附件栏只认
      浏览器里的 `File`；图片有 `session.readAttachment`，文件没有（`ctx.fileUploads` 只有上传方向）
    - 口径：只认 GET、只认本人（`peer.principal.kind === 'owner'`，写法照官方
      `packages/host/open-in-app/src/index.ts:170-224`）、参数不合规 400 且**不惊动存储**；
      读用 `ctx.attachments.readFileStream(ref)`，先拿到第一块才落响应头（读不出就改口成状态码，
      开流之后再失败只能 `res.destroy()`）
    - 三个查询参数就是 durable 引用的原样字段 `id` / `name` / `bytes`：**名字必须照原样**，
      宿主按 `<digest>/<name>` 那条只读硬链接定位（`attachment-local/src/file-store.ts:60-66、142-183`）
    - `inject` 因此多了 `'attachments'` 与 `'webServer'` 两项：改了宿主半区要**重启实例**才生效。
      改提问那条写路由还用到上传凭据的取回面 `ctx.fileUploads.resolve(agent, receiptId)`
      （api-catalog.ts:1441）：它**刻意不写进 `inject`**，按次 `ctx.get('fileUploads')` 取——
      没装文件上传的装配里带图片的编辑照样能成，带文件的如实回 `attachment_invalid`
      （可选依赖的同一口径见 `src/index.ts:77-81` 那段理由）。
  - `ctx.effect(() => ctx.webServer.register({kind:'exact', auth:'required', path: DELETE_ROUTE_PATH,
    handler: deleteHandler({remove: (id) => deleteSession(engine(), id)})}))` → `src/session-delete.ts`
    （`DELETE_ROUTE_PATH = '/session-expand/delete'`、`deleteHandler(deps)`、`deleteSession(deps, id)`，
    纯逻辑另导出 `parseDeleteRequest` / `buildDeleteTree` / `artifactDirOf` / `encodeSegment` / `sameOrigin`）
    - 为什么要这条路由：这版 DSH **没有删除会话这个动词**——存储抽象基类只有 create/open/flush/stat/list
      （`session-persistence/src/index.ts:160-236`）、人机接口侧只有归档/置顶/改名/分叉
      （`api/session-controller/src/index.ts` 那份 `@Remote` 清单）、唯一的 `delete` 是删工作目录
      （`api/workspace-controller/src/index.ts:129`）、会话存储本体连退场动词都没有
      （`core/session/src/index.ts:822-1221`：`enter()` 的 disposer 只交属主，条目表 `store` 是私有字段）
    - 守门：**只认 POST**（405 带 `Allow`）→ **先同源**（`sameOrigin`，缺席算同源）→ **再本人**
      （`peer.principal.kind === 'owner'`）。真机实测宿主 webServer 自己也会把跨源请求挡成非本人，
      所以接口层那条检查只断言"被拒在门外"，先后顺序由离线门禁钉
    - 路径**从不来自请求**：只认 `sessionId`；目录取自 `sessionPersistence.list()` 快照里后端自己算出来的
      `location`，再核 `kind === 'jsonl'`、日志名形状 `session.v<N>.jsonl[.zstd]`、
      **目录名必须等于该 id（或其 `encodeSegment` 形态）**、是真目录且不是符号链接
    - 顺序：认会话 → 建删除树 → 逐条验路径 →（装配上没给退场能力时，这里就先拒一次）→
      请宿主停活 → 有界窗口复查 `workspace/session-activity` + `turnBoundaryOf`（`busy`）→
      **还活着的那几条先送下台**（`deps.retire`：用户已授权借宿主存储条目上那个 `detach()`，
      借完用公开的 `ctx.sessions.get(id)` 复查；送不走才整单拒 `session-live`）→ 先叶子后根 `rm` →
      收尾 `detachSession` / `unarchiveSession` / `unpinSession` → `stat` 复查有没有"又出现了"。
      收尾失败只降级成 `warnings`；借来的每一条都点名列进回执的 `retired`，不冒充公开能力的功劳
    - `sessionPersistence` 与 `workspaceRegistry` 是**按次 `ctx.get(...)` 取的可选依赖**（不进 `inject`）：
      写成硬依赖会让没装它们的装配连编辑功能都不激活；取不到就回 `store-unavailable` / 记一条 warning
    - 盘上动作（`node:fs/promises` 的 `rm` / `lstat`）只在 `src/index.ts` 里包成 `DeleteFsLike` 注入，
      `src/session-delete.ts` 自己不 import node，便于离线整测
- **借宿主的 `/compact` 换取消源**（`src/compact.ts`）：把「手动压缩」从"挂在浏览器那条请求上"
  改成"在宿主手里跑完"。**压的一段都不重写**，只换递给宿主处理器的取消信号 + 当场收口这条命令。
  - 为什么不能插件自己压：压缩引擎被 DSH 关在 `isolate: { compaction: true }` 的组里
    （装配写法 `packages/bundle/web-app/presets/standard.patch.yml:69-81`，组里才是
    `compaction-basic` 与 `command-compact`），组外读不到那个服务名 —— 真机实测
    `ctx.get('compaction')` 恒回 `undefined`、`ctx.inject(['compaction'], 回调)` 的回调根本不跑。
    同一组把 `/compact` 登记进了**没被隔离的** `ctx.commands`，所以这条路是：
    登记遮蔽**之前**先 `ctx.commands.find(agent, 'compact')` 抓住那份定义，
    再拿 `Promise.resolve(host.handler({ ...invocation, signal: NO_REQUEST_CANCELLATION }))` 交回去跑。
  - 顶名字走分层登记：往全局再登记一次同名会直接抛（`packages/interaction/commands/src/index.ts:102-104`），
    只能往这个 Agent 那一层登记，合并时"最近的 scope 占住这个名字"（`packages/core/scope/src/store.ts:201-217`）。
  - 而从 `agent.ctx` 那层登记**还得先开一层注入**：直接读 `agent.ctx.commands` 会被 cordis 的注入闸门
    挡掉，真机实测回的是 `cannot get property "commands" without inject`（现象最坏：这一层**静默不生效**，
    既不抛到外面也不报 warn）。写法照宿主的每-Agent 挂载
    （`packages/subagent/subagent-dsh-sdk/tests/fixtures/loader/scoped-tool-subagent.ts:18-27`）：
    `agent.ctx.inject(['commands'], (scoped) => scoped.commands.register(compactCommand))`；
    子上下文沿原型链继承作用域键，所以登记的还是这个 Agent 那一层，且随它一起收。
  - 挂哪条会话：`ctx.on('agent/created', …, { global: true })` + 对**已经活着的**补一次 `ctx.agents.list()`
    （宿主自己那份写法见同一条 fixture 的 :29-30）；`ctx.on('agent/disposed', …, { global: true })` 清账，
    同一条会话以后再打开还能重新顶一次。带 `{ global: true }` 是照宿主的样子写
    （`packages/api/session-controller/src/state/listener.ts:46`）：这两条事件都在 agent 自己的 carrier 上
    派发，cordis 每次派发都过 context filter（`lib/types/events.d.ts:100-106`）。**不带的那一面没验过**，
    所以别当装饰删。`agent/created` 是串行派发、监听者抛错会连这条会话的创建一起判失败
    （`packages/core/agent/src/index.ts:570-583`）—— 本层的监听器一次都不许抛。
  - 登记之后**当场自查一次**：读 `ctx.commands.list(agent)` 里 `compact` 那份说明，不是我们写的就 warn
    （"登记落进去了但没盖住"这种无声失败真机踩过，只能这样逮）。
  - 三份现场账都在 `src/index.ts`：`compactHost`（抓到的宿主定义，按会话 id）、`compactArmed`
    （开过注入没有，**同步**记，防同一条会话开出两层）、`compactRunning`（这一趟在跑，
    第二下点击当场拒）；`turnOpen` 用宿主给编辑功能那把同一尺子 `ctx.agents.turnBoundaryOf(...)`。
    这台装配连 `/compact` 都没有时（没装压缩那一组）**一条都不顶**。
  - 退场两条：`compactShadowed` 里那份 disposer 逐条收回（插件先退 → 这些会话又走宿主的）；
    最后一条 effect 等 `compactPending` 结算完（`compaction/start` 是宿主的压缩锁，
    没配对的 start 会让下次压缩直接被拒，`packages/compaction/compaction-basic/src/region.ts:309-319`）。
- 浏览器半区：`src/client.ts` — `window.__ModuleLoader__.load({id, factory})`，factory 返回 `{inject, apply}`
  - 运行期 require：`react` 与宿主通用组件包 `@deepseek-ai/dsh-client-ui-primitives/client`
    （官方 `Button` / `Modal` / `Tooltip` / `useClipboardCopy` / 图标含 chevron 与 close）。它是模块表基座成员
    （`packages/client/web/src/platform.ts:12-19`），`<id>/client` 与裸包名解析到同一份导出
    （`packages/client/modules/src/client/manifest.ts:271-279`）；取不到就整体不激活，用户行退回宿主官方渲染
  - **座位登记**（会话级那四处都带 `locale: NS` 与 `inject: faceFor`；删除那两处是整帧一份的，
    注入面是 `apply()` 里建好的 `deleteFace`）：
    1. `conversation.chat.node` + `key:'user'` + `priority:-1` → `UserRow`（接管宿主用户行）
       - 顶替宿主的 keyed 座位必须写**比宿主 0 更低的 priority**：同 key 同 priority 宿主直接抛错，
         最低的那个才渲染（`ui-slots/src/client/index.ts:815`、`SlotCore.register` 的 1286-1292）
       - **不声明 children**：子座位声明权只有一份（同文件 1316-1321）。我们重复声明
         `conversation.chat.user.before` 会让宿主那份用户行登记注册失败（控制台常驻一条 error，
         插件停用后用户行没有兜底渲染器）。代价：装了本插件期间别人挂在用户行上的装饰不显示
       - 接管即顶掉宿主的行外壳与官方行动条（`contract/slots.ts:465-477`）；正文交回官方
         `conversation.chat.user.content` 工厂，行动条按官方口径拼：
         **版本切换器 `< i/n >` → 时间 → 复制 → 编辑**（切换器只在这条被编辑过之后出现，位置在时间左侧，
         箭头是宿主官方 chevron）。旧的「已替换 / 已回退」徽标与「查看原消息」折叠已取消，原文就是第 1 版
       - 这一行**不再有编辑态分支**：编辑器是宿主的发送框，气泡永远显示正文；只有「正在编辑那条」
         给编辑图标加 `data-dshsession-state="active"` 点亮一下（选择器 `useEditMode`，只订阅布尔）
       - 一行两种状态：`hides.rowHidden(seq)` → 返回 null（属于未选中分支，宿主按空行处理）；
         否则显示态（按选中版本显示正文）。所有 hook 调用都在提前 return **之前**跑完
       - 回看隐藏：`collectHides(positions, selection)` 算出"未选中版本占的轮次"（再减去选中版本占的），
         `applyHideStyles(sessionId, turns, nodeKeys)` → `writeSessionStyle(STYLE_HIDE, …)` 写成按会话 id
         索引的 `<style data-dshsession-style>`；选择器把 `[data-conversation-session="<id>"]`、
         `data-chat-turn` 与 `data-chat-flow-kind` 白名单叠起来（外加进程分组容器 `data-chat-group-key`）。
         宿主的系统提示 / 继承历史不在白名单，永不按类别隐藏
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
         store 同步登记与撤销，卸载时逐会话 `set(id, undefined)`。点「编辑」会先关掉回看（`showSessionVersion(seq, total, '')`），
         否则挡住的就是我们正要用的发送框
       - 时间戳 `formatClock()` 照抄官方日期感知规则（`chat/message-chrome.ts:76-100` 未导出，只能照做）
    2. `conversation.input.right` + `id: 'session-expand.cancel'` + `order: 10` → `CancelButton`（红色 ✕）
       - 座位按宿主的定义坐「发送动作之前」（`contract/slots.ts:320-325`），但**那一行里 right 在 model
         之前**（渲染点 `skeleton/InputBar.tsx:543-548`），所以"模型框右侧、发送键左侧"那一格宿主没给座位：
         落位靠插件自己那条 `order: 1`（座位外壳是 `display:contents`，
         `ui-renderer/src/client/scoped-slots.tsx:1357`，按钮本身就是那一行的弹性子项；
         宿主那一行没人用 `order`，`model` / `activity` 都是 `single` 抢不得）。
         还要 `margin-right: -12px` 补一道 gap：那一行 `.trailing` 的 gap 是 12px
         （`InputBar.module.css:312-321`），但 `standardControls` 与发送键之间夹着一个**宽 0 的
         activity 壳**（`InputBar.tsx:549-551` 里永远挂着一个空 `data-slot` 锚 ⇒ 宿主自己的
         `.activity:empty{display:none}` 不成立），两道 gap 叠成 24px。不去 `display:none` 那个壳：
         那会把宿主默认状态下"模型框 → 发送键"的间距一起改掉（= 动宿主默认外观，红线）
       - 显示条件只有一个：宿主读数里那条 claim 是我们的（`state.claim.name === EDIT_CLAIM_NAME`）。
         芯片被删 → 提交机把相位从 `claimed` 退回 `plain`（`input/machine.ts:99-104`）→
         `linkClaims` 的订阅把 `editMode` 清掉 → 这颗自动消失，插件不自己记"我还在编辑"
       - 形状与配色全写在 `button.dshsession-cancel` 一条里，**照宿主自己那颗加号**
         （`skeleton/InputBar.tsx:511-524` 的 `.add`，样式在 `InputBar.module.css:333-356`）：
         32px、无边框、`border-radius: 999px`、底色 `--dsw-specific-selector`、悬停
         `--dsw-alias-interactive-bg-hover-solid`、禁用 0.5；图标用**同一枚官方字形**
         `IconPlusOutlineMedium` 且同为 `size: 14`，靠 CSS `transform: rotate(45deg)` 把加号变成 ✕
         （转 45° 不改粗细：宿主字形带 `vector-effect="non-scaling-stroke"`）；笔画颜色用
         `--dsw-alias-state-error-primary`。写成带元素名的选择器是因为宿主官方 `Button` 用单类
         `.button` / `.sm` / `.toolbar` 定形定色（`ui-primitives/src/client/Button.module.css:2-34`、
         `68-76`），只写一个类名同优先级、结果看插入顺序，真机实测被宿主盖掉。加元素名提高一级，
         不用 `!important`（样式表里全仓 0 处）
       - 提示气泡带 `portal: true`：宿主对发送框里每个座位都写明"fixed overlays must portal to the
         document body"（`contract/slots.ts:306-331`），它自己在这一行上的三处提示也都带
         （`InputBar.tsx:511`、`553`、`569`）；组件不给按钮塞内联 `style`
       - 已知取舍：这一行把 right 与 model 装在一个"普通控件"组里，组的 `hidden={activity}`
         （`InputBar.tsx:543-548`）—— 环境里占用 `activity` 座位的是实验包
         `packages/experimental/client-ui-voice-input` 那类控件，它展开时这颗也跟着收起；
         收起的那会儿退出编辑仍可直接删行首那枚芯片（宿主退回 plain，编辑态跟着清）
    3. （已撤销，别再挂回去）`conversation.input.overlay`：覆盖确认那一步去掉之后，这一格本插件**什么都不挂**
        - 记着为什么这个座位危险：它是宿主的**零高自定位弹层锚**（`InputBar.module.css:134-140`），
          块级常驻面板放进去会被输入卡片图层盖住（实测踩过）。真要挂，只能挂**会自己 portal 到
          document.body 的宿主组件**（官方 `Modal`；宿主的斜杠菜单也挂这儿）。删除确认框不在这儿，
          它挂整帧的 `shell.overlay`（见下面第 5 项）
    4. `conversation.input.dock` + `id: 'session-expand.attachments'` + `order: 5` → `AttachmentDock`
       - 渲染在**发送框正上方**（声明 `contract/slots.ts:305`，渲染点
         `src/client/skeleton/ConversationContent.tsx:182`）；宿主的 TodoDock 坐在 order 0，
         所以这是 list 座位、要给自己的格子 id，不是浮层锚（那是 overlay 座位的坑）
       - 只在**有附件没能搬进宿主附件栏**时才出现：`dockItems(mode)` 按 `editMode.unstaged` 筛，
         图片与文件都搬进栏时这一排整排不渲染（搬运过程见下面「编辑阶段怎么管这条自带的附件」）
       - 每件一个开关（`toggleSessionAttachment(id)`）：只改 `editMode.dropped` 这份内存名单；
         提交时 `editPayload` 把"已交进栏里的"（`stagedAttachments`）与"被关掉的"一起从保留名单里排除
       - 布局是一整排 `flex-wrap` 行内流：竖排（标题一行、卡片一行）会跟发送卡片自己的对齐
         切出错缝（真浏览器实测：标题贴左、卡片偏右）
       - 排上只显示**名字 + 扩展名 + 体积**，用宿主官方零件 `FileTypeIcon` / `fileExtension` /
         `fileSizeText`（与 `ui-chat/src/client/chat/UserContent.tsx:34-41` 以及宿主文件卡片
         `ui-attachment/src/FileCard.tsx:33-38` 同一口径）：**不做退化作图**，搬不成的图片也不在
         这里另画一份；预览地址仍只能走 `ctx.uiConversation.imageUrl` / `peekImageUrl`
         （`assembly.ts:390-413`，生命周期归宿主）
    5. `shell.overlay` + `id: 'session-expand.delete-dialog'` → `DeleteDialog`（删除确认框）
       - 为什么挂这儿：菜单一点完就整个卸载，撑不住一个比它活得更久的框；宿主自己的改名 / 归档确认框
         也都在这个座位（`ui-workspace/src/client/index.ts:412-421`）
       - 注入面 `DeleteFace = { hooks: { deleteRequest }, settleDelete, removeSession, archiveThenDelete }`：
         宿主把成员**平铺**成属性、`hooks` 里的源绑成 `useDeleteRequest(selector)`，
         所以组件里只读 `props.useDeleteRequest` / `props.removeSession` / `props.settleDelete`
         / `props.archiveThenDelete`
       - `deleteRequest` 是**整页一份**的可观察源（`createStore<DeleteRequest | null>()`）：
         菜单那一行的 `run` 只 `set({sessionId, displayTitle})`，删成 / 取消才 `set(null)`
       - 框的外观全交给宿主：官方 `Modal`（`tone: 'warning'`）+ 官方 `Button`，确认那颗只加一条
         `.dshsession-delete-action:not(:disabled) { color: var(--dsw-alias-state-error-primary) }`，
         口径照宿主那台「删除工作目录」弹窗（`rows/WorkspaceDialogs.tsx:115-139` 与
         `rows/WorkspaceBrowser.module.css:594-609`）；「取消」带 `data-modal-autofocus`
       - 拒绝码 → 文案：`DELETE_REASONS` 把 `src/types.ts:DeleteCode` 每一个都映射成一次
         字面量 `t('deleteReason…')`（写成字面量才经得起文案对账，也不会拼出字典里没有的键）；
          字典没有这个码就退回 `deleteReasonFallback` 带上宿主给的 `message`
       - 被 `session-live` 挡下时框里多一颗「先归档，再删一次」（`liveBlocked` 这个 state 决定，
         不是常驻按钮）：`archiveThenDelete` 先 `ctx.uiWorkspace.archiveSession(id, {stopActivity:true})`
         ——宿主公开的归档动词，它自己会把主视图从这条会话上收走（navigation.ts:411-414），
         插件不去碰那个私有的 `clearMain` —— 然后**只重试一次**删除。
         实测归档不会让存储条目退场（本轮现场量过：只归档之后再删仍是 `session-live`、目录还在；
          退场成为主路之后这组检查从接口层撤下，结论写在这里），
         所以这一步常见的结果是 `archived:true, deleted:false`，注入面走 `notifyArchiveOnly`
         那句「已归档…记录还在盘上…重启之后再删」，**不发** `deleteDone`、也不 `refresh()`
         （归档由宿主自己的流发布）
    6. `contextMenu.icon` + `key: 'session-expand.delete'` → 官方 `IconTrashOutlineRegular`
       - 宿主菜单行的图标就是这么挂的（`ui-workspace/src/client/index.ts:330-338`），
         组件整体交给座位渲染，不在 `h(…)` 里出现
  - **会话菜单那一行**：`ctx.effect(() => ctx.contextMenus.register({ id: DELETE_MENU_ID,
    target: 'session', order: 700, observe: () => [ctx.locale], resolve }))`
    - `order: 700` 排在宿主那颗「归档」（`session-actions/context-menus.tsx:81-90` 用的是 600）之后，
      `afterContent: true` 与它同组；`separatorBefore` + `danger` 给分隔线与红色，插件不调色
    - 行的 target 由宿主给：`{ sessionId, displayTitle }`（`ui-context-menu/src/client/types.ts:30`），
      所以删的是"点中的那一条"，与当前显示的是哪条无关
    - 删成之后只做两件公开的事：`ctx.sessions.refresh()`（`contract/sessions.ts:124-130`）与
      `ctx.contextMenus.notify(t('deleteDone'), true)`（同包 `types.ts:159-164`，宿主自己的通知条）；
      **删到正看着的那条就跳一条新会话**：调 `ctx.uiWorkspace.startSession()`（宿主「新会话」那颗的
      同一个动词），用户不用自己再点一次。判据是宿主回执的 `deleted` 名单里有没有按下菜单那一刻记下的
      `mountedSessionId`（读会话区根上宿主自己标的 `data-conversation-session`，
      `ConversationContent.tsx:208`）。不跳只有两种情形：删的不是正看着那条，以及读不到"正看着哪条"。
      跳转之前宿主会先把输入区收成 removed 的锁定样子
      （`ui-conversation/src/client/skeleton/InputBar.tsx:86、159-165`，`contenteditable=false`，加跳转
      之前实测到过；现在这副样子只一闪，因为紧接着就跳走了）
    - 服务与模块行都要声明：客户端 `inject` 多 `'contextMenus'` 与 `'uiWorkspace'`，
      `package.json` 的 `dsh.client.inject` 多 `@deepseek-ai/dsh-client-ui-context-menu` 与
      `@deepseek-ai/dsh-client-ui-workspace` —— 少了模块行就没有那个服务，整个浏览器半区不激活
    - 宿主的 legacy 座位 `sidebar.workspaces.session.menu.item` **没碰**：那一行已由菜单服务取代，
      再挂一份会出现两行删除

  - **编辑怎么进发送框**（`faceFor` 里的 `armSessionEdit`，全用宿主公开门面）：
    1. `composerFor(sessionId)` = `ctx.conversation.input.for(ctx.sessions.binding(id).ctx)` → `SessionInput`
       （门面声明 `contract/input.ts:185-238`；`ctx.conversation` 是 `IConversation`，同包 `service.ts:40-71`）
    2. 冻结相位（`adjudicating` / `submitting` / `sending`，`facade.ts:106-108`）就只 `notify('error', sendBusy)` 返回
    3. `requestDraftInitialization(binding, {prompt, whenDraftExists:'keep'})` 一次调用当**判据 + 写入**
       （`contract/input.ts:241-269`、实现 `facade.ts:357-376`）：`applied` = 空框且宿主已写好正文 →
       直接 `chip()`；`preserved` = 框里已有正文 → **直接 `replaceAndChip()` 覆盖**（不问：先 `backupOf`
       存好用户那份正文与附件，取消就还回；换编辑目标也是同一支，不再分是不是我们的 claim）；
       `blocked` = 正在提交 → `notify` 返回
    4. `chip()`：读 `state.getSnapshot().draftRev`（`setDraft` 是 Lexical 离散更新，正文与 rev **同步**发布：
       `facade.ts:272` → `input/editor/runtime.ts:218-226` `{discrete:true}` → `facade.ts:246-262` `rev += 1` →
       `770-773` `run()` 末尾 `publish()` → `958-979` 写读数），再 `beginCommand(claim, {start:0, end:token.length, draftRev})`
       （门槛：相位 plain/claimed、span 前只能有空白，`facade.ts:602-623`）→ `mode.set({seq})` → `focus()`
       收尾另有一趟异步 `applyMentionChips()`：正文里的 `@文件` / `@目录` 引用先问
       `ctx.remote.workspaceFiles.stat`（还在才贴），再按 detect 坐标从后往前
       `insertReference(ref, {start,end,draftRev})` 贴回宿主的引用芯片；问不出结论、路径已不在、
       宿主不受理插入、或用户在这半拍里改了正文，就**整批不贴**（保持宿主的文本引用形态，正文照旧）
    5. `chip()` 贴芯片**只有一处出手点**（`takeChip()`），而且**先照现场观测再动手**：
       - 行首已经是我们那枚活芯片（`state.claim.name === EDIT_CLAIM_NAME`）→ 什么都不做。
         重复点「编辑」走的就是这一格：早先这里照"行首是字面 token"算 span，可宿主的"换正文"要等
         一帧才落地，那一刻行首还是旧芯片（detect 里只占一格），7 格里 5 格吃的是正文开头，
         **实测把正文吃掉五个字**（真浏览器 2/2 复现，替身因为同步写入没抓到）。
       - 行首确实是**字面** token（`state.draft.startsWith(linePrefix)`）→ 按 `token.length` 顶掉它。
       - 都不是（宿主写入还在路上 / 行首被别的命令占着 / 正被提交事务占着）→ 不抢也不赌。
       之后按 `CHIP_SETTLE_DELAYS_MS`（`[0, 0, 20, 40, 80]`）有界地再看几轮：`verifyChip()` 只在
       "观测到的正文恰好是想要正文的一段后缀"这个形状上出手，把那一行原样重写一次再贴芯片；
       用户自己改的正文不抢。几轮过完仍没贴成也不报错：正文前留着字面 token，发送时宿主的
       `matchEnter` 仍会把这行交给我们（`ui-input-trigger/src/client/controller.ts:386-393`），
       语义一致，只少个芯片外观。
  - **那枚芯片就是"编辑模式"本身**：`EDIT_CLAIM_NAME = 'edit'`（就是菜单里那一行的名字，同一件事两面共用；
    宿主只把 `claim.name` 当认领方身份用，不去目录里查有没有这条命令，所以目录行撤走不影响），
    token `'<主干><记录序号> '`（尾随一个参数分隔空格，宿主的 `insertCommand` 见拼法后面已是空格就不再补，
    `runtime.ts:336-346`；`argsAfter` 据此切出正文，`machine.ts:23-32`）。主干**按界面语言取**
    （`tokenBase()` → 语言字典的 `tokenBase`：中文 `/编辑#`、英文 `/edit#`，取不到退回 ASCII 兜底），
    但解析时几种主干都认（`EDIT_TOKEN_BASES` 由字典推出）：那段字写在草稿里，会跨语言刷新回来或被
    复制粘贴过来。序号而非 messageId：日志里稳定、替换版仍占原格、**草稿自己能说明编辑对象**，
    所以刷新后插件不在场也认得
  - `/` 补全源登记：`ctx.inputTriggers.registerSource`（`ui-input-trigger/src/client/contract.ts:12-24`，
    源契约 `src/types.ts:160-242`；宿主按 trigger + name 去重，重名直接抛，所以名字带插件前缀
    `session-expand.edit`，`order: 40` 排官方各组之后）。五条入口共用 `parseEditToken`：
    `candidates` 只在编辑中列一条（芯片被删后能从菜单贴回去）、`onPick` / `matchSpace` / `matchClaim`
    按 token 造 claim、`matchEnter` 只认行首是我们 token 的行（别人的 `/goal …` 返回 undefined，绝不抢）。
    `matchClaim` 是刷新复原的路：宿主持久化草稿后 `restoreClaim` → `resolveClaim(spelling)` 问到我们（`facade.ts:311-327`）
  - **发送 = `claim.submit(args, actx, attachments)`**（宿主提交机在 claimed 相位调它，
    附件只有在 `claim.attachments === true` 时才序列化交过来，`facade.ts:918-924`；
    声明了却没框可收的情况看 `facade.ts:484-487`；这条声明是**认领方**的，与宿主目录无关）→ 插件
    `fetch('session-expand/edit', {method:'POST', body:{sessionId, args:JSON.stringify({seq, text, keepAttachments}), attachments}})`
    （`args` 就是当年送进命令行的那一段 JSON，解析口径与十个拒绝码都还是 `parseRequest` 一处说了算；
    手敲那条路传 `buildArgs` 原样转发，不二次包装）
    → `{kind:'success'}` 时宿主自己 `commit-draft` 清空发送框（`machine.ts:193` / 211），
    `{kind:'error', text}` 时草稿与附件都留着（失败原因是界面按**回执里的码**从字典取当前语言那一句，
    见 `refusalTextForCode` + `REFUSAL_KEYS_BY_CODE`；认不出的码落到那句中性的 `commandUnresolved`）
  - **取消**：`cancelSessionEdit()` = 取 `draftBackups` 里那份备份 → `mode.set(null)` →
    `restoreBackup()`：先逐枚 `removeAttachment` 摘掉当前附件、再 `setDraft(备份正文)`、最后 `addAttachments(备份附件)`。
    还完附件要按备份里的 `occurrences` 走 `reinsertChips()`，把用户自己贴的引用芯片按原位贴回去
    （宿主的 `setDraft` 只写纯文本，不会自己带芯片）。
    必须先摘：宿主的"替换正文"只管正文与行内引用，**不清附件**（`contract/input.ts:255-265`），
    否则取消一次就多一份。没备份（刷新后取消）就清空发送框
  - 注入面口径：`faceFor(sessionId)` 交回 `{hooks: {editMode, editView}, armSessionEdit, cancelSessionEdit, showSessionVersion, toggleSessionAttachment, attachmentImageUrl, …}`
    （覆盖确认去掉后 `pendingOverwrite` 这份源与 `resolveOverwrite` 这个动词都没了，`hooks` 只剩两份）；
    宿主把 `hooks` 里每个**固定名**源绑定成 `useEditMode(selector)` 这种形式（`selector` 必填：
    `packages/client/ui-renderer/src/client/bind.ts:20-25` 直接把它交给
    `useSyncExternalStoreWithSelector` 调用）、其余成员**平铺**为组件属性
    （`packages/client/ui-slots/src/client/index.ts:601-625`）。两种错法都会让组件抛错、
    被座位保险丝换成空占位（`packages/client/ui-renderer/src/client/scoped-slots.tsx:481-487`），
    表现都是整类用户消息气泡消失：按整体对象读 `props.face`（第一轮）、`useDraft()` 漏 selector（第三轮，
    只在浏览器里暴露）—— 回归检查：`tests/client-render.test.mjs` 的 `boundSource` 替身照宿主口径
    对空调用抛错、`tests/client-props.test.mjs` 扫源码不许出现 `use名字()` 空调用
  - session 级座位还白拿宿主的标准件 `useInput` / `inputActions`（`ctx.uiSession.provide({hooks:['conversation','input'], props:['inputActions']})`，
    `ui-conversation/src/client/apply.ts:318-334`）。本插件目前只用注入面自己的 store（编辑态要跟 claim 一致，
    而 `inputActions` 没有 `beginCommand`），标准件留在 `HOST_PROPS` 白名单里备用

## 模块索引

| 文件 | 符号 | 职责 |
| --- | --- | --- |
| `src/types.ts` | `Seq` `SurfaceOpLike` `EventLike` `EditState` `SessionEditView` `LastPrompt` `MessageStatus` `QuietRows` `EDIT_COMMAND_NAME` | 状态与读数的数据形状；宿主接缝结构声明。`EDIT_COMMAND_NAME` 只剩一件事：让折叠认出**旧日志里**那对命令留痕（新日志不再产生，见 `src/edit-route.ts`）；`LastPrompt` 是读数里那条「最后一条真人提问」，`/edit` 那行的默认目标与可用性都看它 |
| `src/types.ts` | `CommandInvocation.attachments` `CommandDefinition.input.attachments` `AttachmentsLike.saveImages` `FileUploadsLike.resolve` | 两处旧结构声明（命令通道还在为 `/compact` 服务）+ 写路由收附件用的两面：图片落库与按上传凭据取回引用（宿主插件 API 目录 api-catalog.ts:447 与 :1441） |
| `src/types.ts` | `declare module '@deepseek-ai/dsh-session-projection/types'` → `sessionEdit` | 投影键入表（标 `SessionProjectionSummaryExcluded`，与 `wire.summary:false` 成对） |
| `src/types.ts` | `declare module '@deepseek-ai/dsh-llm'` → `session-edit-wake` | 唤醒消息的来源形状（`kind:'retry'`，不带 rpcId 宿主版本） |
| `src/state.ts` | `EMPTY_STATE` `foldEvent()` `viewOf()` `stateSchema` `viewSchema` | 纯折叠：surface 成员表 + `turnStarts`（宿主 `turn/start` 换算）+ 真人提问登记 + 编辑记录 + **两行操作提示的身份**（`openCommands` 待配对的命令 id → `command/done` 成功才转进 `commandIds`；`wakeArmed` 时间窗内的第一条空正文 retry 转进 `wakeIds`，`turn/end` 关掉这个窗）；读数 `statuses`、`positions`（版本清单）与 `quiet`（要点名的 id）；memo 在 `viewCache`（WeakMap） |
| `src/state.ts` | `blocksOf` `messageIdOf` `sourceKindOf` `textOf` `nonTextBlocksOf` | 事件载荷读数（只有 `user/message` 的 data 就是消息本体）；命令载荷另走 `asCommandRecord` / `commandIdOf` |
| `src/edit.ts` | `parseRequest()` `mergedContent()` `planEdit(…, attachments)` `runEdit(…, attachments)` `EditRefusalCode` | 纯计划（区间/守卫/**附件合并**）+ 落账（append → flush → followup）。`mergedContent` 定块序：原附件 → 新附件 → 正文（照宿主发送框 `ui-conversation/src/client/service.ts:307`）；正文为空不写空 text 块。**只回码不回文案**：从前那十条的中英并列文案表（`REFUSAL_COPY`/`REFUSAL_JOIN`/`refusalText`/`successText`）已随宿主命令通道退役，别再往这个模块加整句文案（来由写在文件尾注） |
| `src/route-http.ts` | `headerValue()` `sameOrigin()` `sendJson()` `readBody(req, maxChars)` | 两条写路由（删会话、改提问）共用的 HTTP 外壳：守门要的几件事集中一份，免得一处收紧另一处忘了跟。不碰宿主 ctx，也不认得"会话"与"编辑" |
| `src/edit-route.ts` | `EDIT_ROUTE_PATH` `EditRouteCode` `EDIT_ROUTE_CODES` `WireAttachment` `EditRouteResponse` `EditRouteDeps` `parseEditRequest()` `editHandler(deps)` | 改提问那条写路由的门面：只接 POST → 同源 → 本人 → 有界请求体 → 解析（`args` 沿用命令行那段 JSON，十个拒绝码走同一个 `parseRequest`）→ 附件形状校验 → **只回码**。为什么它不再是宿主目录里的一条命令、换通道少掉什么，全部依据写在本模块头注；`EDIT_ROUTE_CODES`（十五项）是浏览器字典的对照底本 |
| `src/attachment-route.ts` | `ATTACHMENT_ROUTE_PATH` `attachmentHandler(deps)`（内部 `parseFileRef` / `requestParams` / `sendJson` / `sendMethodNotAllowed` / `hasControlChar`） | 已入库**文件**字节交回浏览器的那条只读 GET 路由：方法限定、本人限定、三个参数逐项守卫、分块流式、第一块之前才允许改口成状态码 |
| `src/session-delete.ts` | `DELETE_ROUTE_PATH` `deleteHandler(deps)` `deleteSession(deps, id)` `parseDeleteRequest()` `buildDeleteTree()` `artifactDirOf()` `encodeSegment()` `sameOrigin()` `sleep()`（内部 `refuse` / `detail` / `busyReason` / `inspectDir` / `isAbsoluteSafe` / `lastSegment` / `parentPath`，常量 `SETTLE_DELAYS_MS` / `LOG_FILE_PATTERN` / `MAX_SESSION_ID_LENGTH` / `MAX_BODY_LENGTH`） | 删除一条会话的全部决定：只认 id 不认路径、位置形状逐条验、活会话整单拒（`session-live`）、有界窗口复查停活、先叶子后根删、收尾降级、删完复查复活。盘上两个动作由 `src/index.ts` 注入成 `DeleteFsLike`，本模块不 import node，纯离线可测 |
| `src/compact.ts` | `COMPACT_COMMAND_NAME` `COMPACT_HOST_DEFINITION_ID` `HOST_USAGE_TEXT` `HOST_NOT_NOW_TEXT` `COMPACT_RUNNING_TEXT` `COMPACT_GRACE_MS` `compactErrorText()` `CompactOutcome` `CompactRefusal` `CompactRunDeps` `compactOutcome()` `compactFailure()` `startCompact()` `compactDefinition()`（内部 `sleep()` 与常量 `NO_REQUEST_CANCELLATION`） | **借宿主的处理器、只换取消源**：`startCompact` 先用四道当场判据守着（带参数拒 / 没抓住宿主那份定义就说没装 / 这条会话已经有一趟在跑 / 这一轮还没收口），过得了才 `host.handler({ ...invocation, signal: NO_REQUEST_CANCELLATION })` 交回宿主去跑，然后**只等 `COMPACT_GRACE_MS`（0.5 秒）**：半秒内定论的把宿主那份 `CommandResult` **整份原样转交**（"没得压"、引擎深处的忙线、真压完了都算，连它的 `text` 与 `sourceEventSeq` 都不动），到点就回一个带状态话 `COMPACT_RUNNING_TEXT`（「正在压缩上下文」）的 `success`、那一趟留在宿主手里。`compactOutcome` / `compactFailure` 把宿主处理器的返回与意外收成看得见的结论（成功那份整个留着，不拆）；`compactErrorText` 只在一行：error 回执不许空 text（宿主 `normalizeResult` 会抛），原因空白就退回第二句。**拒答三句全是宿主的原话**：`HOST_USAGE_TEXT` 逐字抄 `command-compact` 的 `:15`、`HOST_NOT_NOW_TEXT` 逐字抄 `:30`（三种拦法共用它 —— 原版就把"已经有一趟在压"与"agent 不空闲"揉进这一句，谁拦的只在日志里点名），第三句是宿主抛出来的原因原样贴。**插件自己的话只有一句**：`COMPACT_RUNNING_TEXT`「正在压缩上下文」，用在交回后台、命令当场收口那一刻 —— 不带它，宿主卡片会退回兜底词「已完成」（`GenericCommandCard.tsx:18-27` 取 `t('command.done')`），读起来像已经压完了；用词跟着宿主自己的表（`message.compaction.running`：中文「正在压缩…」、英文「Compacting context…」，`locale.ts:166` 与 `:395`）。为什么只写这一句：宿主服务端读不到界面语言、`CommandResult` 只有一句成品话、界面又不翻译日志文本，写在头注「文案口径」一节。`COMPACT_HOST_DEFINITION_ID` 照抄宿主那份第一方身份 —— 补全菜单里那张本地化 face 与 `/压缩` 这个中文别名都按它认。自写文案那套（`COMPACT_COPY`、`compactText()`、`COMPACT_ECHO_ZH`、`compactEchoText()` 和这条命令上的中英并列）已全部删除，状态话也只写中文一种，别按编辑那一路的口径加回来。本模块不碰 ctx：那份定义、忙线尺子、在跑名单、拦下原因与记账都由 `src/index.ts` 注入 |
| `src/types.ts` | `SessionSnapshotLike` `SessionPersistenceLike` `WorkspaceLike` `WorkspaceRegistryLike` `DeleteFsLike` `DeleteEngineDeps` `DeleteOutcome` `DeleteRouteDeps` `DeleteCode` | 删除这条路的宿主接缝与回执形状。`DeleteCode` 是宿主半区与界面之间的**唯一暗号表**：界面按它查文案（`src/client.ts:DELETE_REASONS` 必须逐条覆盖，`client-props` 层跨文件核对） |
| `src/client.ts` | `UserRow` `CancelButton` `AttachmentDock` `DeleteDialog` `contentParts` `readView` `normalizeView` `viewForSession` `lastPromptOf` `armLastPrompt` `pickVersion` `collectHides` `applyHideStyles` `writeSessionStyle` `chatNodeKey` `quietRowKeys` `stringsOf` `createStore` `faceFor` `faceOf`-族动词 `makeClaim` `editToken` `editLine` `parseEditToken` `mentionRefs` `composerFor` `chip` `applyMentionChips` `mentionPresent` `reinsertChips` `replaceAndChip` `backupOf` `restoreBackup` `linkClaims` `linkBlocks` `formatClock` `pad2` `deleteReasonOf` `askHostDelete` `afterHostDelete` `deleteFace` `askHostEdit` `refusalTextForCode` | 五处登记的渲染（四处会话级座位 + 整帧的删除确认框 + keyed 图标槽）+ 往宿主 `/` 指令面注册那行「编辑 edit」+ 发送框流程（含正文里 `@` 引用复原成芯片）+ 会话菜单里那一行删除。会话级 store 两份（`editMode` / `editView`；覆盖确认那第三份 `pendingOverwrite` 已随弹窗删掉），整页一份的 `deleteRequest`；`faces: Map<sessionId, EditFace>`、`draftBackups`（含 `occurrences`）、`presence`（路径存在性缓存）、`disposed` 收尾标志；样式里 `.dshsession-dialog` 只剩删除框在用（预览那三条 `-row/-label/-text` 随弹窗一起删了）。旧的气泡编辑器、补全事件转发、菜单锚定、覆盖确认四套都已删除 |
| `src/client.ts` | `DELETE_REASONS` `DeleteReply` `DeleteRequest` `DeleteFace` `Say` | 删除这件事在界面上的三份表：待确认的形状、注入面、**拒绝码 → 那一句人话**的映射（每个码都写成一次字面量 `t('deleteReason…')`，漏一个码 `client-props` 就红） |
| `src/client.ts` | `EDIT_ROUTE_CODE_LIST` `REFUSAL_KEYS` `REFUSAL_KEYS_BY_CODE` `refusalTextForCode()` + 两份字典里的 `editReason*` 十五键 | 编辑被宿主半区拒掉时界面上那句话：那边**只回码**，这里按码查键、说当前界面语言那一份；认不出的码退 `commandUnresolved`，键在而字典缺那句退 `editFailed`。码表与键表按位对齐由 `tests/client-copy.test.mjs` 对案钉住（那份码从 `src/edit-route.ts` 的 `EDIT_ROUTE_CODES` 现取，不手写）。从前的 `REFUSAL_JOIN` / `REFUSAL_KEYS_BY_TEXT` / `localizeRefusal` 整句反查已退役 |
| `src/client.ts` | `SETTINGS_SECTION_ID` `SETTINGS_SECTION_ORDER` `MgmtFilter` `MgmtRow` `MgmtOption` `MgmtSnapshot` `EMPTY_MGMT` `MgmtFace` `FilterMenu` `SettingsNavIcon` `mgmtDay()` `mgmtFullTime()` `SessionsSection`，以及 apply 里的 `mgmt` store / `readMgmt()` / `syncMgmt()` / `mgmtWorkspaceState()` / `mgmtNotify()` / `mgmtSayProblem()` / `mgmtActivityLines()` / `mgmtActiveRefusal()` / `mgmtFace` | 设置页里那一节「会话管理」（台账形态）：坐在宿主的 `settings.section` 上（`id` + `order: 12` + `label` 是 thunk）；导航那一行的字形坐在宿主的 `settings.section.icon` 上（登记的 id 必须等于节的 id，只用宿主官方归档图标，不自己画 svg）。读数由宿主两份 store 拼出来——`ctx.sessions.list` 的 `ids`/`byId`/`phase` 与 workspace 那份的 `items` + `archivedSessionIds`（软取 `ctx.get('workspaces')`），两份都订变化。界面：搜索框 + 两颗 `Menu` 下拉（工作区 / 状态）、四列网格表格（表头全选格带 `indeterminate`、两行行信息、状态一格三档色、操作两枚文字按钮）、计数行只在有勾选时画批量按钮、问题条带 ×、读不出时那一格给重试。查询词、两颗下拉的档位与开合、勾选、问题条、确认框开合都是这一节的现场状态；改一档就清一次勾选。搜索只匹配看得见的名字，`origin === 'subagent'` 与 `blank === true` 的行都不进表（后者是还没发言的新会话草稿位，只会显成一行工作目录名）；批量删除 = 逐条 `await askHostDelete(id)` 并**当场**隐藏删成的行，批量归档 = 逐条 `archiveSession(id)` 且**不带** stopActivity（正在跑的只跳过并计数），单条归档被宿主拒成 `workspace/session-active` 时立「要停止并归档这条会话吗？」那个确认、把 `details.activity` 逐行列出来，点头才带 `stopActivity` 再问一次；单条删除立的是 `shell.overlay` 那**同一个**待确认 |

## 关键流程

### 编辑并重发（这一轮的新形态）

用户行点「编辑」→ `UserRow.openEditor` →（若在看旧版先 `showSessionVersion(seq, total, '')` 解锁发送框）
→ `face.armSessionEdit({seq, text: 最新那一版正文, rolledBack})`
→ 宿主 `requestDraftInitialization`（判据 + 写正文，**写入要等一帧才落地**）→ `chip()` →
  `takeChip()` 按现场观测决定要不要 `SessionInput.beginCommand(claim, span)`（见上面第 5 条）
 → 发送框进入 `claimed`：行首一枚宿主画的 `/编辑#8` 芯片（英文界面是 `/edit#8`）+ 正文，
   `conversation.input.right` 长出那颗灰底红 ✕（= 宿主那颗加号转 45°；样式里 `order: 1` 把它送到
   模型框右侧、`margin-right: -12px` 补掉宿主那一行多出来的一道 gap，于是左右都是行内的 12px）
→ 正文里带 `@文件` / `@目录` 引用时，`chip()` 末尾异步跑 `applyMentionChips()`：先问一次
  `ctx.remote.workspaceFiles.stat` 确认路径还在，再用 `SessionInput.insertReference(ref, span)`
  把那些位置原地贴回宿主的**引用芯片**（发送框里显示文件名，不再是一长条 `@绝对路径`）
→ 用户在发送框里改正文 / 加图片文件 / 打 `@` 采纳引用（全是宿主自己的本事）
→ 点宿主发送键 → 提交机调 `claim.submit(args, actx, attachments)`
→ `fetch POST /session-expand/edit` →（`src/edit-route.ts` 守门与解析）→ 宿主半区 `src/index.ts`：
  `ctx.agents.list()` 里按 `session.id` 找到那条活 Agent → `admitAttachments`（图片 `ctx.attachments.saveImages`、
  文件 `ctx.fileUploads.resolve(agent, receiptId)`）→ `projection.stateOf(session)`（`src/state.ts:foldEvent` 的读数）
→ `src/edit.ts:planEdit`（守卫 `busy`/`queued`/`empty_text`/`not_editable`/`rolled_back`；
 内容块 = 原附件 + 这次带来的附件 + 新正文）
→ `session.append('user/message', 替换版, {surfaceOp:{op:'replace',startSeq,endSeq}, sourceEventSeqs:shadowed})` [external: dsh-session]
→ `ctx.sessions.flush` → `agent.followup(空正文 retry)` [external: dsh-agent] → 宿主开新轮 → 模型重新回答
→ `success` 回给宿主 → 宿主 `commit-draft` 清空发送框（芯片与 ✕ 一起没了，`linkClaims` 把 `editMode` 清掉）
→ 事件回灌 `foldEvent` → `viewOf` 变化 → 宿主下发 `sessionEdit` 读数（含 `positions` 版本清单）
→ `UserRow` 原位显示选中版本的正文 + `< i/n >` 切换器，并按各版占用的轮次收起其它分支的行

同一趟里宿主**只写**那条空正文 retry（续跑回执）：编辑不再是宿主命令之后，那对
`command/run`/`command/done` 留痕根本不产生。`foldEvent` 里认 `name === 'edit-message'` 那一段
**只为旧会话保留**（读数 `quiet.commandIds` → 界面 `quietRowKeys` + `chatNodeKey` 写成点名规则，
于是旧日志里那一行仍不显示，而别人的 `/goal`、`/compact` 留痕一概不动）；续写那一行照旧点名收起。
 编辑没改成时：那边只回一个码，claim 的 `{kind:'error', text}` 里的 text 由界面
  `refusalTextForCode` 按当前语言翻出来，宿主把它显示在发送框上方的 notice 里，草稿留着可改可重试；
  **日志里不再多一行失败留痕**（这是换通道的直接后果，不是漏做）。
  手敲那条路（`/edit {json}` 与旧拼法 `/edit-message {json}`）也不再经宿主目录裁决：
  由 `session-expand.edit` 那份补全源的 `matchEnter` 认领，走的还是同一个 submit 与同一条路由。

### 发送框里已有正文 → 直接覆盖（不再弹确认）

`armSessionEdit` 拿到 `preserved` → `replaceAndChip(input)`：先 `backupOf(当前快照, seq)` 把用户那份
正文、附件与行内引用芯片存进 `draftBackups`（只在第一次接管时存，连续编辑几条不同消息还的是最初那份），
再 `requestDraftInitialization({prompt, clearPreviousDraft:true})` 换成「token + 那条提问」→ `chip()`。
之后点红色 ✕ = `cancelSessionEdit()` → `restoreBackup()` 还回那份正文与附件（先摘再挂）；
一路发出去才算真的替换掉（`draftBackups.delete` 在 submit 成功那步）。
这一路**没有任何对话框**，`conversation.input.overlay` 那格也不再被本插件占用 ——
真浏览器层就此钉一条「点编辑之后界面上对话框数为 0」，别哪天把确认加回来却没人发现。

### 编辑阶段怎么管这条自带的附件（图片与文件都进宿主栏，搬不进的才归那一排）

点「编辑」→ 用户行把这条最新一版的附件块挑出来（`armAttachments(latestBlocks)`：只列认得出
`attachmentId` 的 image / file 块）→ 随 `armSessionEdit({seq, text, rolledBack, attachments})`
交给操作面 → `chip()` 把 `editMode` 一次写成 `{seq, owned, items, unstaged, dropped}`
（`owned`＝这条自带的全部 id；`items`＝这些附件本体，按原消息里的顺序；`unstaged`＝没能搬进
宿主栏的名单，一上来是空的；`dropped`＝空）。

然后两条路各自异步跑：

1. **每件附件搬进宿主的附件栏**（`stageOriginalAttachments`，图片与文件都算）：先把字节取回
   浏览器 → 造一个同名 `File`（图片带上原 MIME；**文件刻意不带 MIME**：宿主的 `createDrafts`
   按 `isImageMediaType(file.type)` 分图片还是文件（`service.ts:335-337`），空 MIME 就走宿主那张
   通用文件卡片）→ 塞进这条会话发送框里那个隐藏 `input[type=file]`
   （`composerFileInput`，用 `[data-conversation-session="<id>"]` 限定范围）→ 派发冒泡 `change`
   → 宿主自己的 `addFiles` → `createDrafts` 长出宿主卡片 → 比对新出现的草稿附件 id，
   记进 `stagedAttachments`。搬之前先把上一次搬进去的摘掉（不堆两份）。字节来源分两条：
   - 图片：`binding.session.readAttachment(ref)`（客户端公开接口，只支持图片；字节先拷成独立
     `ArrayBuffer`，否则 `ArrayBufferLike` 进不了 `BlobPart`）
   - 已入库文件：`fetchStoredFileBytes` → `fetch('session-expand/attachment?id=…&name=…&bytes=…')`
     （文档相对写法），对端是本插件在宿主半区登记的 `src/attachment-route.ts`

   任何一件取不回字节、找不到那个入口、或宿主这一刻没受理：`markUnstaged(id)` 把它记进
   `editMode.unstaged`（那一排因此只列它），并用宿主的 `composer.notify('info', …)` 说明一句。
2. **`@` 文件引用贴回芯片**（`applyMentionChips`，见上一节）。

提交时 `claim.submit` 现场算 `moved = stagedAttachments` 里的 id（"已经交进栏里了"），
`editPayload` 于是把 `keepAttachments` 算成 `owned` 去掉 `moved` 去掉 `dropped` ——
即"这次还要从记录里留下的"。命令侧 `parseRequest` 校形状（不是非空字符串数组 → `invalid_keep`），
`planEdit` 用 `keptAttachments` 按名单筛掉原附件块（顺序仍是原消息里的顺序），
`mergedContent` 拼成「留下的原附件 → 栏里交回来的附件 → 新正文」。

三条不变量：

- **不做退化作图**：读不出字节、找不到那个 input、或宿主这一刻没受理插入，都什么都不画，
  那件仍留在 `keepAttachments` 里照原样带上，并用宿主的 `composer.notify('info', …)` 说明一句
  （文案键 `stageSkipped`）；它在界面上也只以"名字 + 体积"出现在那一排，插件不画缩略图。
  不会出现"一半宿主画、一半插件画"。
- **同一件不会两份**：交进栏里的必须从记录里摘掉（`moved`）；宿主按 sha256 内容寻址，
  重传得到同一个 `attachmentId`，存储也不翻倍。
- **没接管过就不送清单**：刷新恢复、菜单里贴标记、直接敲命令时 `owned` 是空的 →
  命令 JSON 不带 `keepAttachments` → 命令侧一律保留，绝不因为界面没显示就丢东西。

### 取消与卸载时附件怎么回去

`cancelSessionEdit()` / 插件卸载的收尾都做三件事：把**栏里现在的**附件逐枚 `removeAttachment`
摘干净（其中就有我们搬进去的图片与文件）→ `setDraft(备份正文)` + `addAttachments(备份附件)` 还回
用户编辑前那份 → 按备份里的 `occurrences` 把用户自己贴的引用芯片贴回原位。
`stagedAttachments` 同时删掉，`editMode` 置 null，那一排随之收起。

### 取消的三条路（都跟着宿主事实）

1. 点 ✕ → `cancelSessionEdit()`（还草稿：正文 + 附件 + 用户自己贴的引用芯片；附件联动清单跟着 `editMode` 一起清）
2. 删掉芯片（宿主 `followCommand` 退回 plain）→ `linkClaims` 订阅到 claim 变化 → `editMode` 清空，
   ✕ 消失；正文留在发送框里由用户继续处理，备份仍留着（下次 arm 不覆盖备份，取消还能还）
3. 发送成功 → 宿主清空草稿 → 同样由订阅清掉编辑态；`submit` 成功时已经把备份删了

### 连续编辑同一条消息

第二次替换的区间起点不是原消息序号，而是上一次的替换版序号：`EditState.copyOf`（替换版 → 原消息）
与 `latestCopy`（原消息 → 最新替换版）互查；`planEdit` 走 `latestCopy`，`foldEvent` 走
`resolveOriginal`，所以同一条消息改 N 次仍只占一个位置、只留一条「已替换」状态（`viewOf` 按
`edits` 顺序覆盖）。界面上连续编辑也不同消息都一样：一律直接覆盖，不再有"第二次确认"这种分支。

### 编辑态里打 `/` 与 `@`

编辑器就是宿主发送框，所以这两个菜单**从头到尾都是宿主的**：候选、过滤、分组、高亮、位置、
采纳后写入草稿，全由宿主 composer 完成（它自己的 `draftRev` 当然对得上，`beginCommand` /
`insertReference` 直接生效）。插件登记的 `/` 源只在菜单里多一行「编辑这条提问 #N」（仅编辑中）。
实测确认的宿主口径照旧：`/` 采纳插入宿主当前语言的命令拼法（中文界面补成 `/目标` + 一个分隔空格），
`@` 采纳插入**绝对路径 mention**；两者都进了发送框正文，也就是这次编辑的新正文的一部分。

### 正文里的 @ 引用在编辑时贴回芯片（这一轮新增）

`chip()` → `applyMentionChips(composer, sessionId, 正文, token)`：
`mentionRefs(正文)` 按宿主语法挑出引用段（`(?<!\S)(@"[^"\n]+"|@[^\s]+)` + 句尾读点剔除 +
末段当 label + 结尾 `/` 判目录；口径照 `ui-reference/src/client/user-text-rules.ts:28-41`，
那两个规则值宿主**没导出**，`src/client/index.ts:37` 只有 `export type {}`，所以插件内实现一份）
→ **从后往前**逐个：`workspaceFiles.stat` 问路径在不在（判据照 `path-presence.ts:69-79`：
`ok` 与 `workspace-file/not-regular-file` 都算在，`not-found` 才算不在，问不出结论不缓存）
→ 读 `composer.state.getSnapshot()` 核对「这一段左边没被改过」+ 非冻结相位
→ `composer.canInsertReferences()` → `composer.insertReference({source:'reference', ref, label,
appearance, clipboardText}, {start, end, draftRev})`。任何一环不满足就**整批停手**，
正文仍是宿主的文本引用形态 —— 贴与不贴正文都一样（芯片的 `clipboardText` 就是那段 `@路径`）。

**坐标是两套，别按一种算**：`TokenSpan` 用 detectText，一枚芯片只算一个 U+FFFC
（`ui-conversation/src/client/input/editor/projection.ts:3-4`）；`InputState.draft` 与
`Occurrence.offset` 用剪贴板文本，芯片展开成自己的 `clipboardText`（`contract/input.ts:320`、
`draft-editor.ts:137-156`）。所以引用偏移的起点要按「行首芯片活着算 1 格、没贴成芯片算 token 字面长度」
再加一个分隔空格与引用在正文里的位置（`CHIP_DETECT_WIDTH`）来算；按字面 token 长度算就会差七格。

取消/卸载还草稿走另一条：备份里存的是宿主 `occurrences`（剪贴板坐标，只投影真芯片），
`setDraft(备份正文)` 之后框里没有芯片，两套坐标此刻重合，所以 `reinsertChips()` 直接照
`offset / offset+length` 从后往前贴，`invalid` 的那枚跳过。

### 删掉一条不要的会话（这一轮新增）

侧栏那一行「…」→ 宿主菜单服务按 target 裁决 → 本插件的贡献给出「删除会话」（`order: 700`、
`afterContent`、`separatorBefore`、`danger`，图标从 keyed 槽 `contextMenu.icon` 取那枚官方垃圾桶）
→ `run` 只 `deleteRequest.set({sessionId, displayTitle})`（菜单点完就卸载，框活在那之后）
→ `shell.overlay` 里的 `DeleteDialog` 用宿主 `Modal` 问一句 → 点「删除」才
`fetch('session-expand/delete', {method:'POST', body:{sessionId}})`（**只交 id，不交路径**）
→ 宿主半区 `deleteSession()`：`sessionPersistence.list()` 认会话 → `buildDeleteTree()` 算出
「后代在前、根在后」的整树（**只收 `origin === 'subagent'` 且父链能追到根的那些**：`side` 分叉虽然带着
`parentSession` 指回来源也不算，普通分叉连 `parentSession` 都不带，见
`packages/api/session-controller/src/commands.ts:305-307`——分叉是独立会话，不跟着母会话消失）→
逐条 `artifactDirOf()` + `lstat` 验位置（不是 jsonl 后端 / 形状不对 /
符号链接都拒）→ 逐条 `ctx.parallel('workspace/session-stop')` → 按 `SETTLE_DELAYS_MS` 有界窗口复查
（`workspace/session-activity` + `turnBoundaryOf`）→ 仍忙则拒 `busy`
→ **还活着的那几条先送下台**：`deps.retire(id)` 借宿主存储条目上那个 `detach()`（用户已授权这一处），
送完用公开的 `ctx.sessions.get(id)` 复查；**送不走就整单拒 `session-live`**，一个字节都不碰
→ 先叶子后根 `fs.removeDir()` → 逐条 `detachSession` + `unarchiveSession` + `unpinSession`
（这三步失败只进 `warnings`）→ `stat` 复查有没有长回来 → 回执 `{ok, deleted, subagents, removedDirs,
retired, warnings}` 回界面 → `ok:true` 才收框 + `ctx.sessions.refresh()` + 宿主通知条；`ok:false` 留着框、
按 `DELETE_REASONS` 把那个码翻成当前界面语言的一句话（`role="alert"`），既不刷新也不报喜。
真送不走的那一次，框里再多一颗「先归档，再删一次」：`archiveThenDelete` 先打宿主公开的
`ctx.uiWorkspace.archiveSession(id, { stopActivity: true })`（它顺带把主视图从这条会话上收走），
成功后**只重试一次**删除；删成了走 `deleteDone`，只归档成走 `deleteArchivedOnly`
那句「已归档…记录还在盘上…重启之后再删」，两步都没成则把原因留在 `role="alert"` 里。

为什么非要"送下台"：**宿主没有删除会话的动词，也没有让活会话退场的公开动词**。产物删得掉
（Windows 那把写锁是按路径命名的内核信号量，不拦删目录，`session-persistence-jsonl/src/lease.ts:1-27`），
但活会话的存储条目退不下去（`enter()` 的 disposer 只交属主，`core/session/src/index.ts:977-1009`）：
真机量过，只用 `Agent` 的公开成员（`cancel` / `whenIdle` / `ctx.fiber.dispose`，
`packages/core/agent/src/runtime-types.ts:191-221`）送不走，而产物当场没了、清单里那一行 15 秒后还在，
就是"看着删了、其实没删干净"的半态。所以**用户授权只借一处**：`src/index.ts` 的 `retire()` 调条目上
那个宿主自己声明过的 `detach()`（`core/session/src/index.ts:180-181`；条目表 `store` 是它的私有字段 :823）。
借的是宿主自己那条退场链上的一环，后续全是它已有的接线：条目摘掉 → `session/disposed`（:1068）→
JSONL 收尾并关句柄（`session-persistence-jsonl/src/storage.ts:575-581`）→ 浏览器收到
`api-session/removed`（`api/session-controller/src/index.ts:200-202`）→ 宿主的输入区自己进入
removed 的锁定样子（`ui-conversation/src/client/skeleton/InputBar.tsx:159-165`）——
**这一条在加跳转之前实测到过**（`contenteditable=false`）。现在删完正看着的那条，插件会紧接着按一次
宿主自己的「新会话」（`ctx.uiWorkspace.startSession()`），所以用户不再停在那副锁定样子上，
界面直接落到一条能打字的新会话——跳转本身也已被界面层实测到。
顺序也要照宿主的路数：先停机器（`session-stop` + 有界复查），再摘条目（`retire`），最后才碰盘；
送不走就整单拒，那次连删盘都没发生。装配上没给 `retire` 时拒得更早（排在验路径之后、停活之前），
用户没删成的那一次一次扰动都没有。

## 状态与生命周期

- `sessionEdit` 单元归属插件 fiber：卸载即回收（`sessionProjections.register` 自带 fiber 效果）。
- 命令注册走 `ctx.effect(() => ctx.commands.register(...))`；卸载即 unregister。
- `/compact` 那一层的账（这一轮新增）：`compactHost`（遮蔽登记**之前**从合并视图里抓到的宿主定义，
  按会话 id）、`compactArmed`（开过注入没有；**同步**记，注入的回调可能晚一拍，只靠 disposer 表去重
  会给同一条会话开出两层）、`compactShadowed`（收回用的 disposer）、`compactRunning`（这一趟在跑，
  第二下点击当场拒）、`compactPending`（卸载与退出要等的结算）。
  遮蔽登记挂在 `agent.ctx` 注入出来的子 fiber 上，**随这条会话退场一起被宿主收回**；
  本插件另听 `agent/disposed` 清掉自己的账，所以同一条会话之后再打开还能重新顶一次
  （宿主的分层与 effect 归属见 `packages/core/scope/src/store.ts:226-239`）。
  插件先退场则逐条 `dispose()` 收回遮蔽，这些会话随后又走宿主的 `/compact`。
- `/` 补全源走 `ctx.effect(() => ctx.inputTriggers.registerSource(...))`：宿主给的 disposer 在回收时调用
  （`registerSource` 的返回值），不注册第二次。
- 浏览器半区：样式 `<style>` 在 effect 回收时 `remove()`；两类会话级 store 只活在浏览器里
  （版本视图与编辑态都是**纯视图状态**，不写日志；覆盖确认那第三份随弹窗一起没了）；复制的成功回显与清理由宿主官方
  `useClipboardCopy` 负责。
- `claimLinks: Map<sessionId, {source, dispose}>`：每会话一条对 `SessionInput.state` 的订阅，
  认 claim 的有无来同步 `editMode`；`source` 记下订阅时那份读数源，会话重新绑定（换了新 composer）
  时 `linkClaims` 会自动换订阅。`faces` 与 `blockLinks` 的回收在同一处。
- `editMode: {seq, owned, items, unstaged, dropped}`：`owned` 是点编辑那一刻这条自带的**全部**原附件
  id（接管过就得给命令送保留清单），`items` 是这些附件本体（按原消息里的顺序），`unstaged` 是
  **没能搬进宿主附件栏**的那些 id——那一排只列它们，正常情况下为空也就是那一排整排不渲染；
  `dropped` 是用户在那一排上关掉的那些。都只在浏览器内存里，不写日志、不进投影读数；`chip()` 一次写全，
  搬运失败由 `markUnstaged(id)` 补进 `unstaged`（只在还是同一次编辑时才写，换了目标或已取消就丢掉），
  `cancelSessionEdit()`、提交成功、`linkClaims` 认到 claim 丢失时清。
  没经过用户行的入口（菜单、刷新、手打 token）`owned` 为空 → 命令不带 `keepAttachments` → 一律保留。
- `stagedAttachments: Map<sessionId, Map<attachmentId, DraftAttachmentId>>`：这次编辑**已交进宿主附件栏**
  的那些（图片与文件都算）。提交时用它算 `moved`（这些不再从记录里带）；重新 arm 先 `removeAttachment`
  撤销上一次搬进去的那几份；取消与卸载随 `restoreBackup` 一起清。

- `draftBackups: Map<sessionId, {text, attachmentIds, occurrences, token}>`：只在**第一次**接管时记
  （连续编辑不同消息也还的是用户最初那份）；`occurrences` 是那一刻发送框里用户自己的引用芯片清单，
  还草稿时按原位贴回。插件卸载的收尾 effect 逐条还：**只有**发送框里行首还是那次编辑的 token 时才还
  （用户已经改成别的就不抢）；同一趟里还撤干净 blocks、摘订阅、扫走 `style[data-dshsession-style]`。
- `presence: Map<"<sessionId,path>", boolean>`：引用路径存在性的进程内缓存，同一 (会话, 路径) 只问
  宿主一次，"问不出结论"的不写进去。跟宿主 `path-presence.ts` 一样不回头刷新（文件后来被删，
  这次会话里仍按存在贴芯片）。
- `disposed`：浏览器半区 effect 回收时置真；`applyMentionChips` 是异步的（要等一次宿主问答），
  靠它保证卸载之后不再往宿主的发送框里插东西。插入本身另有正文前缀核对 + `draftRev` CAS 兜底。
- 本插件不在会话之外另存东西：日志里多出来的只有宿主的替换记录、`command/*` 与那条 retry。

### 设置页里那一节「会话管理」（这一轮新增）

宿主设置壳渲染某一节 → 条目 `inject` 面的成员**平铺**成组件属性、`hooks` 舱那份源绑成 `useMgmt(selector)`、
owner props 只给 `close` → `SessionsSection`：

1. 读数 `mgmt` 由 `readMgmt()` 现拼：`ctx.sessions.list`（宿主清单，硬依赖）+ `ctx.get('workspaces')`
   那份 store 的 `items`（哪条会话属于哪个目录、目录显示叫什么）与 `archivedSessionIds`
   （软取，没挂上就当没有归档条目、每条都退成"未关联工作区"）。
   两份都在 `ctx.effect` 里订阅变化 → 宿主或别的窗口一改，面板当场跟着改；
   读砸了的出路是那一格里的**重试**（`ctx.sessions.refresh()`，宿主公开动词）——
   **读失败不能画成"还在读"**：`catch` 里刻意把 `pending` 关掉，让那一格落到"无法读取会话列表"。
2. 排序照更新时间，同名再按名字；**`origin === 'subagent'` 的行不进列表**（与删母会话时的连带范围
   是同一条边界，改一处就要改两处，否则列表与菜单两种说法）；**`blank === true` 的行也不进列表**
   ——那是还没发过言的新会话草稿位，没有标题，宿主 displayTitle 会退成工作目录名，留在表里就是
   一行看不懂的字（用户实测指出）。判据只用宿主清单条目自己的 `blank`
   （`packages/api/session-controller/src/client/sessions/service.ts:44-51`「Filtering stays with the
   consumer」、同目录 `lineage.ts:22-31`「lists hide blank sessions」、条目形状
   `src/types.ts:145-159`），**不许按名字长短筛**。
3. 搜索词只匹配 `title`（宿主的 durable title → displayTitle → id 那个取法），
   工作目录与 id 不参与——界面上看不见的不许当成搜得到。
4. 界面形态（复刻的那套，别再退回旧形状）：一行标题 +「搜索、筛选、归档或删除会话。」；
   工具行是宿主 `Input` 那枚搜索框 + **两颗 `Menu` 下拉**（工作区那颗按目录名排、只在真有落单会话时
   给"未关联工作区"；状态那颗三档：全部会话 / 未归档 / 已归档）——`FilterMenu` 把 `portal` 打开，
   因为那一列本身会滚，就地画会被容器剪掉；trigger 上写的就是当前选中的那一项。
   表格是**四列网格**（`22px | minmax(0,1fr) | 66px | 112px`）：表头一格是原生全选 checkbox
   （半选靠 ref 回调现场设 `indeterminate`，CSS 里没有属性写法），后三格是「会话标题 / 状态 / 操作」；
   每行两行文字（名字 + `工作区名 · 日期`，日期由 `mgmtDay()` 写成 `2026-12-09`、悬停 `mgmtFullTime()`），
   状态一格只写一个词并挂 `dshsession-mgmt-status-{running|archived|unarchived}` 三档宿主状态色，
   操作是两枚文字按钮（删除那枚 `…-link-danger` 悬停才染错误色）。整节撑满内容列，**只有表体滚动**。
5. 勾选是这一节自己的现场状态：`readMgmt()` 每次把"已不在清单里"的剔掉，改一次搜索或换一档筛选
   就整批清掉（免得删到此刻看不见的行）；表头那一格只作用**这一屏**看得见的行。
6. 单条删除只 `deleteRequest.set({sessionId, displayTitle, mountedSessionId})`：
   立的是 `shell.overlay` 里那**同一个**待确认框（标题、正文、被"还活着"挡下时那颗
   「先归档，再删一次」全都共用），面板不画第二个单条框。
7. 批量删除 `deletePicked()`：对勾选里的 id **逐条** `await askHostDelete(id)`（既有那条
   `POST /session-expand/delete`），上一条回执的 `deleted` 记进 `swept`，落在 `swept` 里的
   下一跳直接认（不再单独删一次），第一条被拒就 `break`；收尾与菜单那一路一致——
   `ctx.sessions.refresh()`、删掉了正看着那条就 `uiWorkspace.startSession()`、通知条报句数，
   被拒的那一条同时钉进那一行问题（`mgmtSayProblem`，旁边 × 可关）。
   删成的那些当场进 `mgmtHidden`，`readMgmt()` 立刻不画它们 —— 不等宿主刷新。
   回给调用方的是 `{done, failedName, detail}`，`detail` 走 `deleteReasonOf(t, reply)`，
   界面上仍是那一路的拒绝文案。
8. 归档只用宿主动词：单条先 `archiveSession(id)`（**不带** stopActivity）、`unarchiveSession(id)`，
   批量 `archivePicked()` 也是**逐条**调同一个动词，且**跳过已经归档的**（那是空操作，
   所以勾的全是已归档时「归档已选」禁用）。这一节**不做"打开会话"**——行上只有状态与
   归档 / 删除，切会话仍走侧栏。批量框用宿主 `Modal`，标题点名条数，删除那颗复用既有的
   `dshsession-delete-action` 红，不另调一份色。
9. **正在跑的会话不能被打招呼都不打就停**：`archiveSession(id)` 被宿主拒成
   `workspace/session-active` 时，`rpcError.details.activity` 里点名的就是将被停的活
   （类型 `packages/api/workspace-controller/src/types.ts:38-46`；读法照宿主自己那一处
   `packages/client/ui-workspace/src/client/index.ts:445-452`）。`mgmtActiveRefusal()` 只认这个码，
   `mgmtActivityLines()` 把 `kind`（`turn` / `subagent` / `job` / `schedule`，各功能自己注册）
   翻成一行行看得见的字，**认不出的种类也照数报**，然后 `mgmtStop` 立起「要停止并归档这条会话吗？」
   那个框（宿主 `Modal`，正文点名是哪条会话）。`confirmStop()` 才带 `stopActivity: true` 再问一次，
   `dismissStop()` 一次都不再调。批量归档里这些一律只**跳过**（`skipped` 计数），
    界面上报「已归档 N 条，M 条正在运行的已跳过。」——批量里不停任何人的活。

### 手动压缩这一趟为什么不再怕关浏览器（这一轮新增）

1. 用户在界面上打 `/compact` → 宿主 `commands/execute` 收到的还是**同一句命令**：顶名不改入口。
   命门是这一刻合并视图里生效的定义已经是插件那份（`agent.ctx` 那一层，
   `packages/core/scope/src/store.ts:201-217`）。
   这份定义连说明带第一方身份都跟宿主那份一字不差（见下面第 8 步），所以"顶没顶掉"当场只能比
   **处理器函数身份**自查：`ctx.commands.find(agent, 'compact')` 回的那一份，`handler` 是不是
   `compactCommand.handler` 这个函数本身（宿主把 handler 原样存进 normalized，
   `packages/interaction/commands/src/index.ts:210-224`）。不是就 warn 一句带出来"此刻显的是谁的说明"，
   绝不许静默 —— 真机踩过"登记成功了但没盖住"那种无声失败。
2. 插件的处理器先四道当场判据：带参数拒（与宿主同判据）、没抓住宿主那份定义就说没装、
   这条会话上已经有一趟在跑就拒、这一轮还没收口就拒（`ctx.agents.turnBoundaryOf`）。
   四条都不许晚一步：界面拿的是命令回执，事后才知道就等于没说。
3. 过得了就把这一趟**交回宿主的处理器**：`host.handler({ ...invocation, signal: NO_REQUEST_CANCELLATION })`
   —— 只有 `signal` 换了，其余字段原样。宿主的 `compactNow` 里那句
   `AbortSignal.any([维护 signal, 传进来的 signal])`（
   `packages/compaction/compaction-basic/src/index.ts:444-447`）从此不含浏览器那份，
   于是断连砍不到它；而"不想要这次压缩"仍然按得到：点「停止生成」走 `agent.cancel`
   → 维护 signal abort（`packages/core/agent/src/runtime-types.ts:228`）。
4. 插件**只等一眼**（`COMPACT_GRACE_MS` = 0.5 秒）：内定论的照宿主原话当场回（宿主的"没得压"与
   引擎深处的忙线都在模型调用**之前**，几十毫秒就给结论；那种情况硬说"已交给后台"就是拿一句
   没法验证的话糊弄人 —— 那时界面拿得到宿主自己的那句原话）；宿主那份 `CommandResult` **整份原样转交**，
   连它的 `text` 与 `sourceEventSeq` 都不动（见第 8 步）。
    到点还没结算就 `return { kind: 'success', text: COMPACT_RUNNING_TEXT }`：宿主没有"交给后台"这个态，
    我们只补一句状态话「正在压缩上下文」—— 回执不带 text 时卡片会退回兜底词「已完成」
    （`t('command.done')`），那句读起来像"已经压完了"。压完这一行自动换成宿主那句本地化的「已压缩 N 条…」。
    **不许死等**：等就会被
   `CommandRuntime` 那场 `withAbort` 赛跑在断连时把 `command/done` 写成假 error
   （`packages/interaction/commands/src/index.ts:425-427`）。
   还剩一个**已经量到边的窄缝**要认：关掉页面正好落在这 0.5 秒里时，那场赛跑仍会把这条留痕
   写成 error —— 但那一趟照样压完（真浏览器层就撞上过一次：`command/done kind="error"`、
   `compaction/end` 不带 error）。界面上那张卡按压缩事件画，显示的是真实结果，没有半态。
   所以这一层的判据是"**这一趟有没有压完**"，不是"留痕好不好看"；别为了留痕好看把这一眼取消。
5. 压缩本体在宿主手里跑：`compaction/start` → `compaction/summary` → 替换记录 → `compaction/end`，
   每个都带 `sourceCommandId` = 这次的命令 id。界面那张卡按同一个 id 折叠它们
   （`packages/client/ui-chat/src/client/conversation-nodes/command.ts:166-208`），
   所以**关掉页面再回来，看到的是这次真压掉了多少条、省了多少 token**，插件一行界面都没加。
6. 事后那一趟的结论只进日志（`compactRunning` 里摘掉这条会话 + 一句 info / warn）：
   命令早已收口，插件不再补第二套说法；跑砸的原因在 `compaction/end` 自带的 error 链里，
   界面上那张卡已经说得清。
7. 卸载或退实例：`compactPending` 里那一趟要等它结算完（`compaction/start` 是宿主的压缩锁，
    没配对的 start 会让下次压缩直接被拒，`packages/compaction/compaction-basic/src/region.ts:309-319`）；
    插件先退场则逐条 `dispose()` 收回遮蔽，这些会话随后又走宿主的 `/compact`。
8. 说出口的话**只有三句，三句都是宿主的原话**（口径与全部出处写在 `src/compact.ts` 头注「文案口径」一节）：
   ① 参数写错 → `HOST_USAGE_TEXT`（逐字抄 `command-compact/src/index.ts:15`）；② 现在压不成 →
   `HOST_NOT_NOW_TEXT`（逐字抄 `:30`；"已经有一趟在压"、"这一轮还没收口"、"这台没装压缩"三种拦法共用它
   —— 原版就把它们揉进同一句里的 "or the agent is not idle"，谁拦的只写进日志 `refuse(agent, why)`）；
   ③ 宿主处理器抛意外 → 原因原样贴，只有原因空白时才退回②（error 回执不许空 text，宿主
   `normalizeResult` 会抛，`packages/interaction/commands/src/index.ts:249-253`）。
   **半秒内定论就整份转交宿主的 `CommandResult`**（连 `sourceEventSeq` 都不丢），插件一个字不加；
  要等模型就回一个带状态话 `COMPACT_RUNNING_TEXT`（「正在压缩上下文」）的 `success` —— 这是这条命令上
  **唯一一句插件自己的话**：不带它，那一行就退回宿主的兜底词「已完成」（中文界面如此），
  而那句说的是命令收口、不是历史压完。用词跟着宿主自己的 `message.compaction.running`
  （`locale.ts:166` 与 `:395`：「正在压缩…」/「Compacting context…」）。
   为什么不自己写句子：宿主服务端读不到界面语言（整套 DSH 里 `accept-language` 零命中；语言偏好只有用户
   显式选过才写进 host user-settings，否则每个浏览器自己按 `navigator.languages` 现算，
   `packages/client/locale/README.md:90`）、`CommandResult` 只有一句成品话
   （`packages/interaction/commands/src/types.ts:34-41`）、界面也不翻译日志里的文本
   （`conversation-nodes/command.ts:50-69` 的 :67 原样贴）—— **不自写就不必在语言之间做选择**。
   曾经加过的 `COMPACT_COPY`、`compactText()`、`COMPACT_ECHO_ZH`、`compactEchoText()` 与这条命令上的
   中英并列都已删掉，别按编辑那一路的口径把它们加回来。命令**说明**与 `definitionId` 仍然逐字照抄宿主
   那份（`:103-105`）：说明那行是客户端按 `definitionId` 认出来的第一方 face，宿主早按界面语言画好了
   （实测中文界面显的是「压缩 · 压缩以上对话内容」）；漏了 `definitionId`，那张 face 与 `/压缩`
   这个中文别名会**一起**丢掉（`packages/interaction/commands/src/builtin.ts:4-30` 与 `:43-48`、
   `packages/client/ui-commands/src/client/presentation.ts:57-64` 与 `resolution.ts:13`）。
   说明与身份既然与原版一模一样，"在岗"的证据就落在别处：当场自查比处理器函数身份；接口层钉"交给后台
   那一步回执是那句状态话、宿主自己给的定论就是它的原文"；浏览器层钉"`/压缩` 仍解析成 compact 这条第一方
   命令、拒词与原版同一句"，最后再加一条"那一行写的是「正在压缩上下文」，既不是「已完成」也还不是结果卡"。

## 修改影响范围

- 改 `foldEvent` 的字段或语义 → 必须递增 `src/index.ts:stateVersion` 并改 `stateSchema`（持久缓存按版本作废）；
  测试：`tests/state.test.mjs`。**只改 `view` 不用升**（现仍为 3）。
- 想改**手动压缩那一层** → 四条命门别动：①只换 `signal`、其余字段原样交回宿主的处理器
  （改成插件自己压 = 白做，引擎在 `isolate` 组里读不到）；②处理器只等 `COMPACT_GRACE_MS`，
  不许超过那 0.5 秒（死等会被宿主那场赛跑写成假 error，完全不等又会把"没得压"糊弄成"已交后台"）；
  ③遮蔽登记**之前**先 `ctx.commands.find` 抓宿主那份定义；④命令说明与 `definitionId` 逐字照搬宿主那份，
  于是"顶没顶掉"只能比处理器函数身份（比文案的判据已经失效，别再改回去）。
  四条都由 `tests/compact.test.mjs` 钉着（含两条直接对源码形状的）。另外这几处得同时改：
  `src/compact.ts` 的 `HOST_USAGE_TEXT`、`HOST_NOT_NOW_TEXT` 与 `COMPACT_HOST_DEFINITION_ID`、
  `src/index.ts` 的三份账
  （`compactHost` / `compactArmed` / `compactRunning`）与那本拦下原因的账（`refuse` 收哪三种）、
  接口层钉的"那行与宿主原文一致 + 宿主给的定论**整份原样**转交 + 交给后台那一步回执**恰好是**
  「正在压缩上下文」（这才是岗上的行为证据：宿主自己的成功回执只会是它两句原文之一）+ 忙线那句逐字等于宿主 :30"，
  以及浏览器层钉的"`/压缩` 别名仍解析成 compact、拒词与原版同一句、那一行写的是状态话而不是「已完成」"；
  改一句文案就得回去改那些判据，漏改就是一句假绿。把 `{ global: true }` 或
  `agent.ctx.inject(['commands'], …)` 拿掉都会变成**静默不生效**（不抛、不报、命令表里仍是宿主那份），
  所以别按"看起来能跑"就简化 —— 这两条都是真机一轮一轮量出来的。
- 改 `SessionEditView` 形状 → 同步 `viewSchema`、`src/types.ts` 的 `sessionEdit` 表项、`src/client.ts` 的
  `normalizeView`/`readView`/`viewForSession`/`lastPromptOf`/`rolledBackAhead`；动到 `quiet` 还要同步
  `quietRowKeys` 与两个真机脚本（`api-e2e.mjs` 对账 id 与日志、`browser-e2e.mjs` 断言那一行 `display: none`）。
  只动**读数**也要把 `stateVersion` 抬一级：缓存里的旧读数缺新字段，界面上那一行会认不出来。
- `lastPrompt.seq` 用的是这条提问的**位置号**（它最初那条记录的序号），不是站在有效会话里的替换记录号：
  对话里每一行用户提问的身份就是位置号（`positions` 按它键、行容器带着 `data-dshsession-seq`、
  那颗「编辑」按钮送出的 token 也是它），两处同号用户才不会看到两个数字。正文与"会退回几条"仍按
  **最新一版**算（`positions[...].versions` 末项）。`planEdit` 两种号都认（沿 `latestCopy` 接上最新一版），
  所以这条只是显示口径，不是语义分支；改它要同步 `src/state.ts` 的 `viewOf`、`src/client.ts` 的
  `lastPromptOf`（换 anchor）、`tests/state.test.mjs` 那两条、`api-e2e.mjs` 那两条与浏览器层的序号对照。
- 改 `planEdit` 的守卫、区间或 `mergedContent` 的块序 → 同步 `src/edit-route.ts` 的码表 `EDIT_ROUTE_CODES`、
  `src/client.ts` 的 `EDIT_ROUTE_CODE_LIST`/`REFUSAL_KEYS` 与两份字典的 `editReason*`、
  `tests/edit.test.mjs`（块序与附件合并）、`tests/edit-route.test.mjs`（守门与码）、
  `tests/command.test.mjs`（路由接线与附件落库），以及 `api-e2e.mjs` 里"附件在前、正文在后"与"原图不重传"两项。
- 改**任何一条拒绝的说法** → 只改一处：`src/client.ts` 两份字典里的 `editReason*`（中英各一份）。
  宿主半区不回句子，别再往 `src/edit.ts` 加文案表（`REFUSAL_COPY` 那套已退役，来由写在文件尾注）。
- **别再登记回宿主目录**：`src/index.ts` 里出现 `ctx.commands.register` 带 `edit` 字样，就等于菜单里
  多一行裸的。`tests/command.test.mjs`（"全局那层为空"）与 `api-e2e.mjs`（"目录里没有编辑行"）各钉了一条，
  改回去当场红。同理那行贡献的名字也不能与宿主目录里任何一行同名。
  `src/client.ts` 两份字典里对应的 `editReason*` 键。只改一处不会崩，但界面认不回那句、只能贴双语；
  这条对案由 `tests/client-copy.test.mjs` 逐字钉住。新增拒绝码要动三处：`EditRefusalCode` 的 union、
  `REFUSAL_COPY`、`REFUSAL_KEYS` 加两份字典的键 —— 漏哪一处都有测试当场红，不再像早先那样
  手写一份码表漏掉 `invalid_keep` 还照样绿。措辞上的雷记一笔：`invalid_keep` 原先写成
  「需要一串非空的附件 id」，把**合法的空清单** `[]`（意思是这次一个都不带）说成了非法。
- 改**设置页那一节**的任何一块 → 各按这几处对齐：座位 `id`/`order`/`label` 变了要跟着改
  `tests/client-render.test.mjs` 的座位普查（现为八处）与 `tests/live/browser-e2e.mjs` 里点导航那句
  （按文字认「会话管理 / Sessions」，不按 id 认）；面板新加一件宿主零件就要在
  `PRIMITIVES` 替身里补同名导出，否则 `require`  destructuring 拿到 undefined；
  新增文案键必须中英各写一份，`client-copy` 双向对账会当场红。
- 想改**列表的行来源或过滤口径**（比如把子智能体也列出来、或改成只列当前工作区）→
  连带范围那句就得同时改：`src/session-delete.ts` 的 `buildDeleteTree`、README「连带只认
  `origin === 'subagent'`」那条约束、`tests/session-delete.test.mjs` 与接口层的分叉现场、
  以及两份使用说明里那句边界说明。只改面板会出现"列表里删不掉、菜单里已经没了"。
- 想改**空白会话（`blank === true`）进不进台账** → 一起动四处：`src/client.ts` 里 `readMgmt()` 那条
  `continue`、`tests/client-render.test.mjs` 的「还没发过言的空白会话不占一行」那条（替身清单里那条
  `session-m-e` 就是它的靶子）、`tests/live/browser-e2e.mjs` 里与宿主 `session/list` 的集合对账
  （两条都是按"非空白、非子智能体"这个集合算的），以及两份使用说明里那句说明。**别改用名字长短或
  有没有标题来筛**：名字是宿主 `displayTitle` 退出来的结果，不是判据；宿主写明筛选归消费方
  （`client/sessions/service.ts:44-51`），要筛就筛它给的字段。
- 想让批量删除**一次请求删一串** → 那要在宿主半区加批处理动词并改那条路由的入参与回执，
  属于"改已定型的删除实现"；现在逐条串行是刻意的（各自的 fail-closed 与各自 `retired` 点名都算得清）。
- 面板要加"新建会话 / 打开会话"那颗 → 用 `ctx.uiWorkspace.startSession()` / `openSession(id)`
  （与删掉正看着那条时跳过去用的是同一批宿主动词），不要自己调 `ctx.sessions.create()` 再去拼导航。
  但先定清楚形态：这一节现在是一张台账，行上只有状态与归档 / 删除，打开归侧栏。
- 改那行的名字（`src/client.ts:EDIT_CLAIM_NAME = 'edit'`）→ 一起动：菜单贡献的 `name` 与芯片的认领名
  （同一个常量，两件事共用）、`EDIT_SPELLINGS` 里手敲那两种拼法（`/edit` 与旧的 `/edit-message`）、
  `src/types.ts:EDIT_COMMAND_NAME`（那是**旧**命令名，只用来认旧日志里那对留痕；改它等于放弃老会话里
  那一行的收起）、`src/index.ts:COMMAND_NAME` 那行导出、`tests/state.test.mjs` 认留痕用的命令名、
  `tests/command.test.mjs` 与 `api-e2e.mjs` 里「目录里没有编辑行」那两条、
  `tests/client-render.test.mjs`（按 `'edit'` 取贡献、认 claim 名那几条）、`docs/DETAIL{,.zh}.md` 两份详情页。
  宿主目录里那条命令已经撤了：**别把它登记回去**（见上面「别再登记回宿主目录」那条命门）。
- 改芯片 token 形状（`EDIT_TOKEN_BASE` / `EDIT_TOKEN_BASES` / `parseEditToken` / 字典里的 `tokenBase`）
  → 一起动：`src/client.ts` 的 `editToken` / `editLine` / `tokenBase()` / `restoreBackup` 判据、
  `DICT.zh` 与 `DICT.en` 两份 `tokenBase`（少一份就是某种语言下显示成键名，`client-copy.test.mjs`
  双向对账 + 中英键集相等会当场红）、`tests/client-render.test.mjs`（进芯片、裁决、两种主干互认那几条）、
  `tests/client-props.test.mjs`（钉两种主干、`tokenBase()` 取干与兜底、纯数字解析）、
  `browser-e2e.mjs`（芯片文本按 `TOKEN_HEAD` 认两种主干，另钉一条"当前语言用的是哪一种"）。
  token 里必须带**草稿自己能说明**的定位信息，否则刷新后认不出这是编辑；**主干换语言时旧写法必须继续认**，
  否则带着旧标记的草稿会被当成一条普通新消息发出去。
- 改贴芯片的时机或判据（`takeChip` / `verifyChip` / `CHIP_SETTLE_DELAYS_MS`）→ 替身那边必须同时改：
  `requestDraftInitialization` 的 `initializationLandsLater` 开关（宿主的写入晚一帧）与
  `composerCalls` 的记账口径；回归钉是 `tests/client-render.test.mjs` 的「重复点『编辑』不吃正文」与
  「换一条接着编辑（写入延后）」两条，加上 `browser-e2e.mjs` 的「重复点『编辑』不吃正文（点前点后
  一模一样）」。别只用同步替身验这类改动 —— 那个 bug 正是同步替身演不出来的。
- 去掉 `input.attachments` 或 `claim.attachments` 任一处 → 宿主就把发送框里的图片/文件拒了
  （命令侧 `commands/src/index.ts:391-393`、composer 侧 `facade.ts:484-487`），
  回归：`tests/command.test.mjs` 钉登记形状、`api-e2e.mjs` 钉真落库。
- 改附件的处置口径（`armAttachments` 挑哪几件、`dockItems` 谁进清单、`stageOriginalAttachments`
  搬哪些、`editPayload` 什么时候不带字段）→ 一起动：`src/edit.ts`（`keptAttachments` /
  `attachmentIdOf` / `invalid_keep` 码表）、`src/types.ts`（`EditInput.keepAttachments`）、
  `src/client.ts`（`armAttachments` / `dockItems` / `editPayload` / `composerFileInput` /
  `stageOriginalAttachments` / `fetchStoredFileBytes` / `markUnstaged` / `AttachmentDock`）、
  `src/attachment-route.ts`（文件字节那条路由）、`src/index.ts`（登记那条路由与 `inject`）、
  `docs/DETAIL{,.zh}.md` 的「附件」一节、README 第 13 条。
  回归：`tests/edit.test.mjs`（筛法与缺省）、`tests/attachment-route.test.mjs`（那条路由的守卫与流式）、
  `tests/client-render.test.mjs`（两件都进栏、那一排只列没搬成的、命令 JSON 逐字、不退化作图、
  重复 arm 只留一份）、`api-e2e.mjs`（空清单去图、只去引用、形状不对拒绝、缺省不回填，
  加那条路由的七项真机核对）、`browser-e2e.mjs`（图片与 txt 都出现在宿主栏、宿主 HTTP 层看到
  路由答 200、在宿主栏里点掉哪件这次就真的不带哪件）。命令是公开入口：`keepAttachments` 缺省
  必须仍是"一律保留"。
- 搬进宿主附件栏这条路依赖两样东西，任一不通都只是"这件搬不进栏"，仍会照原样带上并提示一句，
  不丢附件（不做退化作图）：
  1. 宿主的 DOM：那个隐藏 `input[type=file]` 与它的 `change` 处理（`InputBar.tsx:525-533`）。
  2. 本插件自登记的只读路由 `/session-expand/attachment`：改路径或改参数名就得同时改
     `src/client.ts:ATTACHMENT_ROUTE` 与两个真机脚本；`api-e2e.mjs` 盯它的鉴权与守卫，
     `browser-e2e.mjs` 盯它真的答了 200。**这条路由属于宿主半区**：改了它（含 `inject` 多出的
     `'attachments'` / `'webServer'`）必须重启被测实例，只刷新页面没用。
- 真要彻底并回宿主栏（不用插件自己取字节），得等宿主开一个"durable 附件 → 草稿附件"的公开动词
  （`createDrafts` 在宿主内部、那份 `addFiles` 契约标着 package-private，`contract/slots.ts:621-633`；
  已入库**文件**更没有公开取回接口：`session/attachment` 只收 `ImageAttachmentRef`，
  `ctx.fileUploads` 只有上传方向的动词）。插件不自己调宿主的 `createDrafts(`、也不碰
  `uiConversation.seedImageUrl` 与宿主的附件栏座位（`tests/client-props.test.mjs` 反向钉着），
  搬运只走"用户选文件"那条宿主入口；也不许绕过宿主的附件服务去读它的存储目录（同一处反向钉着
  `attachments/v1`、`node:fs`、`createReadStream`）。

- 新增界面文案键 → 必须同时进 `src/client.ts` 的 `DICT.zh` 与 `DICT.en`，否则 `tests/client-copy.test.mjs` 红
  （它双向对账：用到的键要在字典里、字典里不许有用不到的键）。
- 改 `positions` / `turns` / 版本窗口口径 → 同步 `src/client.ts` 的 `pickVersion`、`collectHides`
  与隐藏白名单 `HIDE_KINDS`，以及两个真机脚本；折叠字段一变还要升 `src/index.ts:stateVersion`。
- 想再用徽标 / 折叠块而不是版本切换器 → 那是回退到已被否掉的形态（用户实测后嫌杂乱）；
  要隐藏别人的行只能靠样式与宿主行钩子，宿主没给插件设 `visibility` 的接口。
- 改用户行外观 → 零件只能来自宿主通用组件包（不许自绘图标 / 胶囊 / 按钮），CSS 只用
  `--dsw-alias-*`、`--dsw-radius-*`、`--dsh-content-font-*` 这几族宿主公开变量（白名单在
  `tests/client-copy.test.mjs`；`--dsh-composer-*` 仍允许但目前源码里已不用；
  `--dsw-specific-*` 这一族本轮起放行，因为发送框那颗加号的底色 `--dsw-specific-selector` 就在
  这一族里，取消那颗要跟它同一颗）；
  悬停显隐借宿主样式钩子 `data-chat-flow-kind`（改名只退化成常显，不破功能）。
  与宿主样式同优先级时会输给插入顺序 —— 加元素名提高优先级，别用 `!important`（现全仓 0 处）。
- 想把常驻界面挂回 `conversation.input.overlay` → 只能挂**会自己 portal 到 body 的宿主组件**
  （现在只有那个 `Modal`）。块级面板放进去会被输入卡片图层盖住，表现就是"点了没反应"
  （`ui-conversation/src/client/skeleton/InputBar.module.css:134-140` 写明条目要自定位）。
- 想在宿主发送框那一行里挪一颗控件的位置（例：把取消按钮放到模型框右侧）→ 宿主**没有**"模型框之后"
  那个座位：`conversation.input.right` 与 `conversation.input.model` 被渲染进同一个 flex 行且 right 在前
  （`skeleton/InputBar.tsx:543-548`），model 与 activity 又都是 `single`（抢了就把宿主自己的控件挤掉，
  `contract/slots.ts:320-331`）。可行做法只有一条：在**插件自己的元素**上写 `order`（座位外壳
  `display:contents` ⇒ 按钮就是那一行的弹性子项），不去给宿主的 CSS 模块哈希类名做手术、
  也不塞内联 `style`。想让间距跟行内节奏一致还得补那道被空壳吃掉的 gap（`margin-right: -12px`）。
  现场证据在真浏览器层：`cancel.left ≥ model.right - 1`、`submit.left - cancel.right
  === cancel.left - model.right`、与宿主那颗加号**同尺寸同底色**。
- 想把**官方图标调粗/调细**（例：让 ✕ 的笔画跟发送键的实心箭头一样粗）→ 做不到，别试：官方图标都经
  document sprite 渲染（`<svg><use href="#dsw-icon-…">`，`ui-primitives/src/client/icons/index.tsx:17-25`），
  `stroke-width` 挂在 `<symbol>` 根的表现属性上（`ui-theme/src/client/icon-sprite.ts:14-23` 只丢掉
  width/height/xmlns/class/aria-hidden），在外层 `<svg>` 上写 `stroke-width` 甚至加 `!important`
  **都穿不过** `<use>` 的影子实例（现场把四种写法各栅格化量过，只有改 symbol 自己才变）；
  字形还带 `vector-effect="non-scaling-stroke"`，缩放与旋转都不改描边粗细。可用的粗细分档只有
  regular 1px 与 medium 1.3px（`icons/artwork.ts:8-12`），而发送键那颗箭头是宿主**自己内联**画的
  实心 path（`InputBar.tsx:592-594`，实测墨宽 2px）—— 所以要"跟发送键一样粗"只能自绘实心字形，
  或者改用别的官方控件形态（当前那颗就是照 `.add` 转 45° 来的）。
- 想让编辑框回到消息行里（不再用发送框）→ 必须一并回答三件事：宿主发送前拦截只有"行首是触发字符"
  这一条路（`controller.ts:386-393`）、默认发言不带 surfaceOp（`session.ts:271-324`）、
  补全菜单得重新锚（上一轮那套 `menuAnchorRule` 已删）。回归：`tests/client-props.test.mjs`
  现在反向钉着"源码里没有 textarea / `menuAnchorRule` / `revSeed` / `data-dshsession-menu` / `!important`"。
- 编辑框要用**新的宿主服务或座位** → 三处同步：`src/client.ts` 的 `inject` 数组、`package.json` 的
  `dsh.client.inject`（页面模块表里得有那一行）、`tests/live/api-e2e.mjs`（核对在册）。
  漏声明的后果是 cordis 装配期直接抛错、整个浏览器半区不激活，不会静默半套。
  只用别处的服务面（如 `ctx.conversation`）时不必加模块行：它随 `ui-chat` 传递进表，
  但要在 `api-e2e.mjs` 的来路清单里点名核对。
- 改发送框流程（arm / chip / cancel / 覆盖）→ 必须重跑真浏览器层：`beginCommand` 的 CAS、
  芯片是不是真被宿主渲染成原子块、那颗 ✕ 与发送键 / 模型框 / 加号的相对位置与间距与尺寸与配色
  （那颗的落位与形状只有浏览器量得出来：靠 `order` + `margin-right`，不在宿主的座位清单里）、
  `@` 采纳后芯片还在不在、
  正文里原有引用能不能贴回芯片（`[data-composer-chip="reference"]` 有、`[data-composer-text-ref]` 归零），
  离线替身只测得出接线形状（替身是照 `facade.ts` / `machine.ts` / `projection.ts` 的门槛写死的）。
  另外「模型重新回答」的等待判据要同时看"出现新词"与"不再深度求索中"，否则会在这一轮没收完时放行。
- 想**改"送下台"这一步**（活会话的退场）→ 它已经是用户明确授权借的**唯一一处**宿主内部能力
  （存储条目上的 `detach()`，实现只写在 `src/index.ts:retire()` 那几行，别的一处不摸）。
  宿主升级时最先可能碎的就是它，但碎了不会误删：`ctx.sessions.get(id)` 复查仍在 → 整单拒
  `session-live` → 界面上说原因、并给出「先归档，再删一次」那步兜底。**别**顺手推广成
  "改宿主的 Agent 表 / 摘它的 scope / 调它的私有 finalizer"：那些要么实测打不通，要么越界。
  也**别**删掉那次整单拒兜底——它是"不许留半态"这条红线的守卫（产物删了而清单里那一行还在，
  就是真机量出来的那个半态），`tests/session-delete.test.mjs` 里四条活会话检查钉的就是它。
- 想靠**归档**代替退场 → 代替不了：`workspace/archiveSession(id, { stopActivity: true })` 会把这一行
  从列表里收走（宿主的归档过滤器），但存储条目**照样活着**——只归档之后再删仍会撞见
  `session-live`（这条曾在接口层现场钉着三条）。今天"当前这条也删得掉"靠的是 `retire` 那一步，
  不是归档。所以界面上那颗「先归档，再删一次」是**退场失败时的兜底**：归档成、删不成时报
  `deleteArchivedOnly` 那句「已归档…记录还在盘上…重启之后再删」，绝不冒充已删除
  （`deleteDone` 只在真删成时发，且不带上归档那次的刷新）。
- 改删除的**判据或顺序**（活会话检查、路径核验、停活复查）→ 同步 `src/types.ts:DeleteCode`、
  `src/client.ts:DELETE_REASONS`（少一个码 `client-props` 那三条跨文件核对就红）、
  `src/client.ts` 字典里那句文案（中英两份都要）、`tests/session-delete.test.mjs`、
  两个真机脚本里的现场核对。顺序上只有一种错法要盯：**任何"先删了再说"都会造半态**，
  接口层"活会话被拒时目录必须还在、清单必须还在"那两条会当场红。
- 想扩大**连带范围**（让分叉也跟着消失）→ 判据只有一处：`src/session-delete.ts:buildDeleteTree()`，
  条件是 `origin === 'subagent'` **并且** `parentSession` 的父链能追到被删那条。松成"只看
  `parentSession`"就会把 `side` 聊天一起吃掉（它带 `parentSession` 指回来源，但 `origin` 是
  `'side'`；普通分叉连 `parentSession` 都不带，见
  `packages/api/session-controller/src/commands.ts:305-307`）。用户明确要的是"分叉不连带"，
  要改先改这条判据 + `tests/session-delete.test.mjs` 那两条分叉检查 + 两层真机的分叉现场 +
  确认框那句 `deleteBody` 与详情页的说明，四处一起动。
- 想改成**批量删**（按时间 / 按工作区清一批）→ 别在界面侧自己凑列表：清单归宿主的 `sessionQuery`
  与 `session/list` 管，插件只认 `sessionPersistence` 的快照；批量就是逐条 POST，
  但每条活会话都会被单独拒（今天的行为），要批量清的是"这台 DSH 开机后没碰过"的那些存量。
  真要加批量路由记得串行发（宿主的账本写在同一条域写链上，并发摘账本只会互相挤）。
- 删除那条路由属于**宿主半区** → 改了必须**重启实例**才生效（不重启就是 404 或旧行为，
  接口层那几条当场红，很容易被误判成插件逻辑错）；只改浏览器半区与样式则 `pnpm run build`
  再刷新页面即可（两种改法本轮都实测过）。
- 想再往会话菜单加一行、或换图标 → 只用 `ctx.contextMenus.register` 与 keyed 槽 `contextMenu.icon`，
  **别**去挂 legacy 座位 `sidebar.workspaces.session.menu.item`（那份已被菜单服务取代，两处都挂
  会出现两行删除）；要排在宿主那几行之后就用比 600（「归档」）更大的 order。新用到 `contextMenus`
  服务必须同时加 `src/client.ts` 的 `inject` 与 `package.json` 的 `dsh.client.inject`
  （缺后者的话页面模块表里没那一行，服务永远不存在，整个浏览器半区不激活 ——
  `api-e2e.mjs` 会核对来路清单）。

## 测试位置

- `tests/state.test.mjs` — 折叠、读数、连续编辑、轮次与退出条数口径、压缩替换不被误认成编辑；
  `turn/start` 标记折叠（重复标记不产生新状态）、版本清单（各版正文、窗口相接、轮次互不重叠）；
  两行操作提示的身份记账：成功命令进 `commandIds`、失败只从待配对里摘掉、别人的命令与
  用户自己按「继续生成」发的回执都不进清单、多次编辑逐次记、未编辑会话 `quiet` 是两份空清单。
- `tests/edit.test.mjs` — 入参解析、区间计算、**原附件保留 / 新附件排在前、正文在后**、
  非图片非文件块不混进记录、`mergedContent` 空正文不写空 text 块、全部拒绝分支、落账调用形态
  （假 session/agent，含带附件那条）。
  本轮补上 `keepAttachments` 的**形状对案**（此前离线层零覆盖，只有真机接口层一条在守）：
  七种畸形写法逐条点名拒（`"all"`、`null`、`[""]`、`[123]`、数组套数组、对象、布尔），
  三种合法写法各按其意思收（不写＝一律保留、`[]`＝一个都不带、点名＝只留点过的），
  并在 `planEdit` 里现场比一遍"空清单只剩正文、不写时那张原图仍在"。
  拒绝文案那条改了口径：这一层**只回码**，判据变成"冒出来的码都在清单里"
  （`busy`/`empty_surface`/`invalid_json`/`missing_text` 这批都要被这批例子覆盖到），
  不再验"中英并列那两句"——那套文案表已退役。
- `tests/edit-route.test.mjs` — 改提问那条写路由的门面（假 deps，不碰宿主）：只接 POST 吃 405 带 Allow、
  跨源与非本人都是 403 + `forbidden` 且日志把两种原因分开点名、超限 400、`parseEditRequest` 的
  外壳与附件形状逐项（少了 `args`、`sessionId` 过长、清单不是数组、项不是对象、类型不认识、
  图片少了 data、空串、凭据空串、一次带 17 件）、十个编辑码原样上抛、成功回执只有三个序号、
  意外收成 `internal_failed` 且把原因留给日志、`EDIT_ROUTE_CODES` 十五项无重复且十条编辑码在前。
- `tests/command.test.mjs` — 宿主半区的接线：全局那层**一条命令都不登记**（从前是 `/edit-message`，
  登记形状那批判据已换成"目录里不该有编辑行"）、登记的是三条路由且都 `kind:'exact'` + `auth:'required'`、
  编辑那条的守门梯子、图片 base64 原样进 `saveImages`（字节不重新编码）、文件按凭据取回引用、
  块序仍是"原附件 → 新附件 → 正文"、忙时回 `busy` 且一条记录都不落、会话不在回 `session_gone`
  且**不先把图片落库**（不留孤儿字节）、四种附件收不下的情形都回 `attachment_invalid` 并留日志、
  没装 `fileUploads` 时带文件拒、带图片仍能成、`peer.signal` 已 abort 也照样落账
  （关掉浏览器不等于取消编辑）、投影单元键与 `stateVersion` 没被顺手改。
  假 `ctx` 现在这些面：`sessionProjections` / `commands`（`register` 之外还按宿主的分层口径补了
  `find` 与 `list`，全局那层预先装着宿主自己那条 /compact）/ `agents`（`turnBoundaryOf` 与 `list`）/
  `sessions` / `attachments` / `webServer` / `get` / `logger` / `on` / `inject`，假 agent 带
  `ctx.inject(['commands'], cb)`；其中一条专门钉：宿主半区登记了
  `/session-expand/attachment` 这条只读路由（`kind:'exact'` + `auth:'required'`、只此一条、
  参数不全时 400 且**不惊动存储**），以及 `inject` 里那两项都在。
- `tests/compact.test.mjs` — 手动压缩那一层（28 项，全靠假宿主，不起 DSH）。
  替身造的是**分层命令表**：全局那层装着宿主那条 `/compact`（英文说明与 `definitionId` 都照原文），
  `find` / `list` 按"最近的 scope 占住名字"合并 —— 这样"顶没顶掉"与"抓到的是谁的"都是看得见的，
  而不是只看登记有没有抛错（真机那两轮无声失败就是只能这样才逮得住）。
  钉住：带参数当场拒且不叫宿主的处理器；**只等一眼**——宿主的处理器迟迟不结算时命令在
  `COMPACT_GRACE_MS + 700ms` 内就收口（现场计时断言，不是只断文字）、那一趟仍记在 track 账上；
  宿主瞬间给结论的**照它原话**回（"No compactable history yet." 与引擎深处的忙线各一条），
  不许换成我们那句后台承诺；晚到的失败只进日志、命令早已收口；
  **递给宿主处理器的只有 `signal` 被换掉**，agent / commandId / rawInput / attachments 全原样，
  且把请求 abort 掉之后那份 signal 仍不 abort；这条会话上已有一趟就当场拒；这一轮没收口也当场拒；
  没抓住宿主定义就如实说没装；同步意外照原文报且不 track；几种收尾都收成结论；
  **文案口径钉死**：`HOST_USAGE_TEXT` 与 `HOST_NOT_NOW_TEXT` 逐字等于宿主的 `:15` 与 `:30`；
  交给后台那一路断言 `kind === 'success'` **且 `text` 恰好是 `COMPACT_RUNNING_TEXT`（「正在压缩上下文」）**
  —— 钉住"插件只有这一句自己的话"这件事本身；
  半秒内定论的两条断言 `deepEqual` 到宿主那份结果对象**一字未改**，其中一条专门钉
  `sourceEventSeq` 也照样转交；三种拦法断言共用同一句、且日志各自点名是哪一种
  （`refuse` 收到 `'no-host-compact' | 'already-running' | 'turn-open'`）；意外那条断言贴的是原因原文，
  原因空白才退回②；那份定义的 `description` 与 `definitionId` 逐字等于宿主那条 —— 补全菜单那张本地化
  face 与 `/压缩` 别名都按身份认，抄漏了这两样会一起丢（face 那行的中文是宿主按界面语言画的）。
  源码形状那一条还钉着：超时出口写死 `return { kind: 'success', text: COMPACT_RUNNING_TEXT }`
  （不带 text 就退回宿主的「已完成」，多带一句就是在自写结论）、定论出口写死 `return early.result`，
  并且 `COMPACT_COPY` / `compactText(` / `COMPACT_ECHO_ZH` / `compactEchoText` / `REFUSAL_JOIN`
  这几个名字在 `src/compact.ts` 里**一概不许出现**（自写文案那套别想悄悄回来）。
  接线侧钉住顶名落在 agent 那一层、**先开 `ctx.inject(['commands'])` 再登记**（被闸门挡掉那种读法
  不许回来）、同一个 id 不登记两次、退场收回遮蔽、`agent/disposed` 清账后能重新顶、
  两条事件都带 `{ global: true }`、这台装配没有 /compact 就不顶也不假装、
  "登记进去了但眼里那份的处理器不是我们的那一个"必须 warn（判据是函数身份，不比文案）、卸载要等那一趟结算、跑砸只 warn、
  连按两下只真跑一趟（用 gate 让第一趟真的悬着，才验得出记账拦得住）；
  最后两条直接对源码形状：换取消源那一行、`Promise.race([settled, sleep(COMPACT_GRACE_MS)` 那眼
  有界、不许出现 `await task` / `await host.handler`、抓定义排在登记之前、两条事件都带 global。
- `tests/attachment-route.test.mjs` — 那条只读路由本身（假响应记下状态码 / 头 / 写出的字节，
  假存储记下它收到什么引用）：只认 GET（其余 405 + `Allow`）、非本人一律 403、
  参数缺一与 id 形状不对 / 名字带分隔符或控制字符或超长 / 字节数不是安全整数一律 400 且
  一条都不去读存储、查询串超长也是 400、正常读时把 `id`/`name`/`bytes` **原样**交回宿主存储并把
  连接的取消信号带上、分块按序拼回原字节、`content-length` 照引用报且 `cache-control` 带
  `immutable`、零字节文件也算读成、第一块就拿不到时改口 500、开流之后才失败就断掉响应不再补 JSON、
  客户端已取消时不记 500。
- `tests/session-delete.test.mjs` — 删除这件事本身（36 项，全靠假宿主，不起 DSH）。
  替身把宿主那几样接缝做成可控开关：清单里有哪些会话（`snapshots`）、谁活着（`live`）、
  谁有一个没收口的轮（`running`）、哪家还有活（`activity`）、停不停得下来（`stopKeepsRunning`）、
  盘上哪条是真目录 / 符号链接 / 不存在（`dirs`）、哪一次 `rm` 要抛错（`removeThrows`）、
  哪几个收尾动词要假装失败（`missing: ['detach'|'unarchive'|'unpin']`）、删完 `stat` 还认不认得（`statAfter`）。
  钉的是"什么时候坚决不删"：守门先后（非 POST → 405 + `Allow`；先同源再本人；两条都不问引擎）、
  跨源只比 host:port（不带 `Origin` 算同源，只换协议不算外站，端口不同才算）、
  请求体只认一个形状合适的 id（带斜杠与控制字符、超长、空、非对象各自 400）、
  服务层的拒绝回 200 而不是 HTTP 错误、引擎自己抛意外也收成一条 `internal-failed`
  （不让一次删除在浏览器控制台里冒成 error）、没装存储 / 清单读不出都拒且不碰盘、
  活会话的三种现场：**没给退场能力**时排在停活之前整单拒（一条都不许多做：不停手、不问活、不删、
  不摘账本）；**给了且送得走**就照删，并把这几条点名进 `retired`（不冒充公开能力）；
  **给了但送不走**仍然整单拒且不碰盘（试过才拒，没试就不假装）。一棵树里有一条送不走则整棵不删。
  多个会话共用一个库文件的后端整单拒、`parentSession` 串成环不死循环、
  `encodeSegment` 与宿主的目录编码一致。路由与引擎之间只传 id，路径全在半区自己算。
- `tests/client-copy.test.mjs` — 客户端用到的 `t()` 键与中英字典双向对账 + 经典脚本形状约束 +
  CSS 变量白名单（`--dsw-alias-*` / `--dsw-radius-*` / `--dsh-content-font-*` / `--dsh-composer-*`，
  本轮起再放行 `--dsw-specific-*` —— 宿主那颗加号的底色就在这一族）；现在钉的是「取消那颗的**底色**用
  `--dsw-specific-selector`、悬停用 `--dsw-alias-interactive-bg-hover-solid`、笔画用
  `--dsw-alias-state-error-primary`，且一条里 `order: 1`、`margin-right: -12px`、
  `width: 32px; height: 32px`、`border: none; border-radius: 999px` 都不缺，svg 那条里还有
  `transform: rotate(45deg)`」「弹窗正文用 `--dsh-content-font-size`」「点亮用
  `--dsw-alias-brand-primary`」，并新增「样式表里不许出现 `!important`」。写死色值那条与变量白名单
  现在只看**去掉注释之后**的声明（注释里全是宿主的出处行号，不该算违规）。
  设置页那一节带来 47 个键（`mgmtNav` … `mgmtArchivedSkipped`，复刻形态下改成一整台账口的措辞：
  两颗下拉的"全部工作区 / 未关联工作区 / 全部会话"、表头三列、"已选择 N 个"、"归档已选 / 删除已选"、
  "暂无会话 / 没有匹配的会话 / 无法读取会话列表"与重试），中英两份必须同时有 —— 双向对账与
  "不留死文案"两条都会盯着；面板新增的那批样式同样只准用上面那族宿主 token
  （外框与分隔用 `--dsw-alias-border-l2`、trigger 边框用 `-l4` 悬停 `-l3`、卡片与表头底用
  `--dsw-alias-bg-layer-1`、状态三档用 `--dsw-alias-state-{success,warn,business}-primary`、
  文字用 `--dsw-alias-label-secondary` / `-tertiary`、圆角 `--dsw-radius-md`、
  focus 环 `--dsw-focus-ring-*`，红只在悬停且 `:not(:disabled)` 时上）。
  删除确认框这边另加三条（这一轮）：
  ① `deleteTitle` / `deleteBody` 的**中英两份逐字对账**——用户定下的是「要删除会话吗？」／
  「此操作将永久删除该会话及其子智能体聊天。删除后无法恢复。」，改一个字就红（这句原先是
  「记录、它名下的子会话都一起没了」，"子会话"会被读成分叉，所以才值得钉）；
  ② 界面文案里不许再出现「子代理」——宿主的中文界面就叫**子智能体**
  （`packages/subagent/*/locale/zh.json`、`ui-workspace/src/client/locales.ts`），一台 DSH 里不该有两种称呼；
  ③ 字典里每条值都不许含 `**`：宿主 `Modal` 的标题与正文按纯文本渲染，星号会原样显示。
- `tests/client-props.test.mjs` — 源码级契约钉：注入成员↔组件属性对账、`use名字()` 不许空调用、
  四处**会话级**座位登记各带 `inject`/`locale`（用户行还要负 priority 且不声明 children），
  整页一份的四处（删除确认框、菜单那行的 keyed 图标槽、设置页那一节、设置导航那枚字形）
  也逐个点名，普查现在是八处登记；字形那几条另钉「登记的 id 必须等于那一节的 id」、
  「只用宿主官方字形，`SettingsNavIcon` 本体里不许出现自画的 `<svg>`」、以及"图标颜色跟着那一格走"；
  设置页那一节的注入面成员从 `MgmtFace` 声明里现读（`hooks` 舱只许一份源 → `useMgmt`），
  宿主给一节的 owner props 只有 `close`，所以面板的数据与动词必须由条目自己带；
  另钉这一节只用公开登记面、两份 store、宿主公开动词与既有那条路由，且源码里不许出现第三方仓库的痕迹词，
  子组件之间的键（`attachment` / `loadUrl` / `peekUrl`）单独认下来，不混进"必须有宿主来源"那条账，
  编辑只用宿主门面（`composer.setDraft/beginCommand/addAttachments/removeAttachment/focus/notify`
  与 `ctx.conversation.input.requestDraftInitialization`）、编辑态只认 `claim.name` 与宿主的三个冻结相位、
  token 主干与纯数字解析、`/` 源名唯一且五条入口都在、旧编辑器的五类残留（textarea、
  `menuAnchorRule`、`revSeed`、`data-dshsession-menu`、`!important`）都不许回来、
  卸载要清 `blockLinks`/`claimLinks`/`draftBackups`/`stagedAttachments`/`faces`；这一轮另加一条正向钉住
  `composer.insertReference(` / `composer.canInsertReferences()` / `ctx.remote.workspaceFiles.stat(`、
  `CHIP_DETECT_WIDTH` 与 `chipLive ? CHIP_DETECT_WIDTH : token.length` 的两种前缀宽度、
  `source: 'reference'` 与 `ReferenceInsert` 字段齐全，反向钉住不写宿主没有的动词
  （`insertMention` / `setDraftDocument`）、也不 import 未声明的包。
  这一轮又加一条：附件那一排必须坐 `conversation.input.dock`（格子 id + `order: 5`）、
  只用宿主授权地址 `ctx.uiConversation.imageUrl(` / `peekImageUrl(`、半区 `inject` 里得有
  `'uiConversation'`；搬运正向钉住 `new DataTransfer()` + `input[type="file"]` +
  `dispatchEvent(new Event('change'` + `readAttachment(item.ref)`（图片）、
  `const ATTACHMENT_ROUTE = 'session-expand/attachment'` 与用它拼 fetch 那一行、
  那三个 `params.set(...)`（已入库文件）、以及文件那个 `File`
  **不带 MIME** 那一行；反向钉住不去调宿主的内部方法（`createDrafts(`、`.files =` 之外的
  `seedImageUrl`、`ctx.uiConversation.binding(`、`conversation.input.attachments` 座位都不许出现），
  不许把宿主还没提供的动词当存在（`adoptAttachments`、`input.addAttachments([item`、`seedFileUrl`），
   宿主半区也不许绕过附件服务去摸它的存储目录（`attachments/v1`、`readFile(`、`createReadStream`、
   `node:fs`、`DSH_HOME`）——写路由收附件走的也是 `ctx.attachments` / `ctx.fileUploads` 这两个公开面，
   不是存储目录；以及 `keepAttachments` 不许和 `session.append`
   混在同一行（保留名单只随那次提交送出去，不进日志）。
  修"重复点编辑吃正文"这一轮又加一批：芯片主干两种都在字典里（`tokenBase: '/编辑#'` 与
  `'/edit#'`）、`editToken(seq, tokenBase())` 用当前语言取干、`EDIT_TOKEN_BASES.includes(value)`
  的兜底（不许把键名写进草稿）、**`composer.beginCommand(` 全仓只许一处出手**、
  「行首已是我们的活芯片就 return」与「行首不是字面 token 就 return」两条观测判据、
  `CHIP_SETTLE_DELAYS_MS` 与那段"正文是想要正文的后缀"的事后核对。
  本轮（编辑改走自有写路由、菜单那行改由浏览器注册）再加一批：`src/client.ts` 必须有
  `ctx.commandUi as CommandUiLike).register({` 紧跟 `name: EDIT_CLAIM_NAME`、`icon: IconEditOutlineRegular`、
  `label: () => t('editMenuLabel')`、`available: (session) => lastPromptOf(session.sessionId) !== undefined`、
  `kind: 'action'`；提交口径正向钉 `await fetch(EDIT_ROUTE, {` + `method: 'POST'`，反向钉住浏览器半区
  不再出现 `ctx.remote.commands.execute`；按码说话钉 `REFUSAL_KEYS_BY_CODE[code]`、认不出码退
  `commandUnresolved`、字典缺句退 `editFailed` 那三条判断都在；码表对案钉
  `EDIT_ROUTE_CODE_LIST` / `REFUSAL_KEYS` 与 `EDIT_ROUTE_CODES` 按位对齐（`tests/client-copy.test.mjs`），
  反向钉住 `localizeRefusal`、`REFUSAL_KEYS_BY_TEXT`、`REFUSAL_JOIN`、`REFUSAL_COPY` 都不许回来。
  取消那颗换到「模型框右侧、发送键左侧」这一轮再加两条：反向钉住不去 `inject` 宿主的
  `conversation.input.model` / `conversation.input.activity`（两份 single 座位，抢了就挤掉宿主自己的控件），
  正向钉住那颗按钮的 Tooltip 带 `portal: true`。改照加号那一轮又把"官方件必须被用上"的匹配放宽到
  允许名字出现在 `h(…)` 参数位（附件开关是 `h(kept ? IconCloseOutlineRegular : IconCheckOutlineRegular, {})`
  这种三元挑法），并把 `IconPlusOutlineMedium` 加进官方件名单（不加就是"require 进来没用上"）。
- `tests/client-render.test.mjs` — 替身 React + 替身宿主官方件 + **按宿主口径行事的发送框替身**：
  `setDraft` 同步推 `draftRev` 并发布读数（`setDraft` 写纯文本 ⇒ 芯片一起没了 ⇒ 相位退回 plain），
  `beginCommand` 认相位 / CAS / 行首空白 / 拼法，`requestDraftInitialization` 认 `keep`/`replace` 三种结果，
  并且**可以按宿主那样晚一帧才落地**（`initializationLandsLater = true`：真实宿主的换正文要等 React 提交，
  替身早先是同步生效的，所以"重复点编辑吃正文"那条 bug 在离线层完全看不出来）；语言替身
  `ctx.locale.bind(ns)` 返回跟着 `ctx.locale.tokenBase` 走的翻译函数，可以把界面切成中文主干 `/编辑#`。
  本轮这个替身多一个开关 `ctx.locale.serve`：默认只回**键名**（等于字典缺项），
  往里面塞"键 → 文案"就模拟出"当前界面语言真的会说那一句"，拒绝对案那几条靠它验本地化。
  那颗取消按钮在渲染层只钉接线与官方件用法：Tooltip 必须带 `portal`（就是会被发送框卡片盖住的那种坑）、
  按钮必须带 `className: 'dshsession-cancel'` 且**没有内联 `style`**（形状与落位都归样式表；
  替身量不出几何，只能在真浏览器层证明）。字形那一条现在钉的是**官方 `IconPlusOutlineMedium`、
  `size: 14`**（宿主那颗加号用的就是这一枚、这个尺寸），不是 close 叉叉 —— 转 45° 由样式做，
  所以渲染层不钉角度、也不该自绘 `<svg>`。
  行渲染：显示态（官方工厂 + 官方图标 + 官方时间口径）、编辑过的行（`< 2/2 >`、切换器在时间左侧、
  点 `<` 带上阻挡文案）、切版本后的隐藏规则只覆盖白名单且限定本会话、点名隐藏这两行
  （`7:command…` / `13:input-message…`，回看时仍在、未编辑时一条都不产生）、未选中分支的行返回 null、
  读数为空也照常渲染。流程：进芯片（span/rev/hint/attachments 都断）、点亮那一行、非空先弹确认
  （取消一字不动、Esc 等同取消、覆盖才写）、取消还回正文与附件、换编辑目标不弹第二次确认、
  删芯片即退出且 ✕ 消失、空框进编辑不弹确认、忙线 `sending` 与 `blocked` 都只提示、
  冷会话不动发送框、`beginCommand` 失败仍有 `matchEnter` 兜底、宿主命令拒绝时草稿与备份都留着、
  命令出口那句被**认回当前语言**（喂英文句 → 界面说中文句；喂中英并列整串 → 只留一份；
  认不回的与字典缺项的都原样贴，另钉 `invalid_keep` 那句在界面上不再提"非空"）、
  补全源五条入口的认领与让位（别人的 `/goal` 不抢）、刷新只凭 token 复原认领、
  卸载只还在原稿（已被用户改掉的下一条不抢）。替身 `boundSource` 照宿主口径拒绝无 selector 的调用。
  发送框替身现在**同时管两套坐标**（`stubDoc` 片段模型：detect 里芯片算一格 U+FFFC、剪贴板里展开成
  `clipboardText`，芯片切不开），并实现 `insertReference`（相位 plain/claimed + span CAS +
  后面不是空格就补空格，照 `runtime.ts:315-324`）与 `canInsertReferences`，`occurrences` 只投影真芯片；
  `ctx.remote.workspaceFiles.stat` 有 present / 不是普通文件 / 找不到 / 问不出结论 / 抛错五种应答
  （默认找不到，每条测试自己点名）。新增 8 条覆盖：芯片显示文件名而非长路径、detect 前缀按一格起算、
  两处引用从后往前贴且每枚重读 rev、目录引用也算芯片、路径不在就不贴、问不出结论不缓存（第二次
  问到答案就贴）、用户抢先改正文就整批停手且一次都不调插入、宿主不受理就不硬贴；
  取消与卸载那两条另断「用户自己贴的引用芯片按原位还原」（`stubUserEdits` 模拟用户中途打字）。
  这一轮改成 11 条「两件都该在发送框里」的联动：图片与文件都交给宿主入口（图片带原 MIME、
  文件**不带 MIME**，宿主的 `createDrafts` 才按通用文件卡片处理）、两件都进栏后那一排整排不渲染、
  取文件字节那次 fetch 的 URL 三项参数逐一对得上（`name` 要能还原成 `说明.pdf`、走文档相对写法）、
  都交进栏后送出的命令 JSON 逐字钉成 `{"seq":8,"text":"…","keepAttachments":[]}`、
  文件读不到字节时那一排只列它、以"名字 + 体积"显示、不画缩略图、文案键 `stageSkipped`、
  关掉那一件后 `keepAttachments` 为空、图片读不到字节时那一排列的是图片且仍照原样带上、
  在宿主栏里点掉图片不算"搬不进"（那一排不冒出来）、重复 arm 每件只留一份（`draft-3`/`draft-4`）、
  取消时两件一起撤走、durable 引用里没带 `bytes` 就根本不发那次 fetch、
  换编辑目标与重新 arm 都从"全部带上"重新算（`unstaged` 也重新算）。
  配套口径：替身补了 `ctx.uiConversation`（`urls` / `peekOn` / `imageUrlCalls` 三件可调），
  以及一条容易踩的替身事实 —— **假 React 不展开函数组件**，要看子组件 `AttachmentThumb` 画了什么
  必须自己 `node.type(node.props)` 调一次（`dockThumbs()` 就是干这个的）。
  搬运那条路有两套字节替身，最后都汇入同一个宿主入口：图片走 `ctx.sessions.binding()` 上的
  `session.readAttachment`（`ctx.sessions.readable` 这个 Map 决定哪些 durable id 读得出字节，
  默认一个都不给）；已入库文件走 `globalThis.fetch` 替身（`fileBytes` 这个 Map 决定哪些 id 答 200，
  交回来的字节刻意是**一个大 buffer 上的视图**，用来逮"没截出正确那一段"的错；不在 Map 里的答 403，
  `fetches[]` 记下每次请求的 URL）。`globalThis.document.querySelector` 认
  `[data-conversation-session=…]`（返回 null，走整页兜底）
  与 `input[type="file"]`（返回假入口），假入口的 `dispatchEvent('change')` 照宿主 intake 的做法
  把文件收进 `rails[]` 并往发送框替身加一个 `draft-<n>`；`globalThis.DataTransfer` 是替身
  （Node 没有这个类）。于是能断言：两件都交给了宿主入口、`keepAttachments` 算得对、
  读不出字节时不退化作图且仍从记录里带上、宿主栏里删掉就等于这次不带、重复 arm 只留一份、
  取消时一起撤掉。注意这几条附件测试都排在**消耗 disposer 的卸载测试之前**：`disposed` 一旦置真
  就不回头，晚写的异步搬运测试会静默什么都不做（踩过）。这一轮新增 3 条盯着贴芯片的时机：
  「宿主换正文晚一拍落地时，重复点『编辑』不吃正文」（写入延后 → 点之前之后那一行一模一样、芯片与
  编辑态都还在 —— 这就是那条真机 bug 的离线回归钉）、「换一条接着编辑（写入延后）：新那条正文一字
  不少，芯片与编辑态跟过来」、「芯片主干按界面语言显示：中文 `/编辑#8`、英文 `/edit#8`，且英文界面
  照样认中文主干的 token（`/编辑#x` 仍因序号不纯数字被拒）」。这几条要 `await` 真计时器
  （`waitChips()` ≈ 420ms，覆盖到最后一轮 80ms 的核对），只 `settle()` 若干轮微任务是不够的。
  本轮把设置页那一节的 13 条重写成 19 条（复刻形态）：行就是宿主清单那份账（`ctx.sessions.list` 替身可 publish，
  按更新时间倒排、子智能体那条不单列、**一次 fetch 都不多发**）、每行两行文字（名字 +
  `工作区名 · 2026-12-09`，日期形状单独断言）、状态那一格只写一个词且三档之一、操作只有归档与删除两枚、
  搜索只匹配看得见的名字且改一次查询就清勾选、工作区那颗下拉的选项（全部 / 按名字排的目录 /
  只有真有落单会话时才给"未关联"）与选没了那档要自动退回全部、状态那颗三档跟着归档集当场变（靠触发
  订阅验）、表头那一格的半选与整批全选只作用看得见的行、没勾时批量按钮**根本不画**、
  批量删除逐条串行（`deleteCalls[]` 记下每次 POST 的请求体，断言只有 `sessionId` 一个键、顺序照勾选）
  且删成的行**当场**不再画、中途被拒就停下并点名到会话名与 `deleteReasonLive` 且那一行问题可关、
  上一条连带带走下一条时只认一次且删掉正看着那条会跳新会话、删别家时不抢着报通知、
  「归档已选」逐条调宿主动词且跳过已归档的、单条归档失败钉在问题条上而不报"已归档"、
  三种画法（在读 / 没有匹配的 / 读不出加重试）、单条删除立的是菜单那一路同一个待确认、
  批量框用宿主 `Modal` 且删除那颗复用既有的 `dshsession-delete-action`。
  其中「先停再归档」那两条是这一轮补的：替身里 `ctx.activeIds` 让宿主的 `archiveSession(id)` 照真宿主那样
  拒成 `workspace/session-active` 并在 `rpcError.details.activity` 里给出五种活（`turn` / `subagent` ×2 /
  `job` / `schedule` / 一个插件不认识的 `probe`），断言第一次调用**不带** stopActivity、那个框立起来、
  五种活各有说法且未知的照数报（`mgmtActOther` 里带着 `kind`）、点「停止并归档」才带上 `stopActivity`
  再问一次；另一条断言点「取消」后 `ctx.archives` 长度不再涨、也没报任何"已归档"。
  批量归档那条另钉「正在跑的只跳过、不算失败、也不停下整批」（`{done:1, skipped:1}`）。
  另有一条专盯**空白会话**：清单里那条 `blank: true` 的（宿主 displayTitle 会退成 `default-workspace`
  这种没头没尾的字）既不进表、也不算进 `total`，把它的 `blank` 改成 false 就当场排到最前 ——
  这一条来自用户的实测（台账里多出一行 `default-workspace`）。
  替身这边为此补了 `ctx.sessions.list`（publish 会通知订阅者）、`ctx.get('workspaces')` 的软取
  （现在一并喂 `items` 与 `archivedSessionIds`）与监听清单、`uiWorkspace.unarchiveSession`，
  以及 `PRIMITIVES` 里的 `Input` / `Menu` / 两枚字形——
  **少一件就会在解构时拿到 undefined**，这也是为什么普查要断言注册数与每座的选项形状。
- `tests/live-session.test.mjs` — 起宿主真实 `Session`（`@deepseek-ai/dsh-session`，仅测试用）：
  断言替换记录被宿主接受、`deriveMessages()` 只剩「A → 模型 A → 改后的 B」、原记录仍在流水账里、
  `foldEvent` 的成员表与 `session.surface.nodes` / `foldSurface` 逐次对齐；读数里的块序按
  「附件在前、正文在后」断言。
- `tests/live/api-e2e.mjs` — 真机接口层（现 114 项）：新建会话 → 发问 → 用界面同一份形状
  （`POST /session-expand/edit`，`args` 是 `{"seq":…,"text":"…"}` 那段 JSON，附一张内联 base64 的 1×1 PNG）→
  核对宿主收下带附件的命令、图片被落成 durable 附件、替换记录块序、区间与 `sourceEventSeqs`、
  模型重新回答、追问只记得新内容、读数 `statuses`/`quiet`/`positions` 与日志逐条对账；
  再编辑一次不带附件 → 原图不重传仍在、日志里两条替换记录、版本清单三版、两次命令留痕都被点名；
  最后核 `__DSH_BOOT__` 模块表：本插件在列且 `dsh.client.inject` 声明齐全，
  `ui-conversation` / `input-trigger` / `session-controller` / 通用组件包都在表里，
  产物是经典脚本且**既有**新流程要的宿主依赖（三处座位名、`requestDraftInitialization`、
  `beginCommand`、`registerSource`，以及这一轮复原引用芯片用的 `insertReference`、
  `canInsertReferences`、`ctx.remote.workspaceFiles.stat`）、**又没有**旧编辑器残留
  （textarea、`menuAnchorRule`、`revSeed`、`data-dshsession-menu`）与未声明就 import 的包
  （`@deepseek-ai/dsh-client-ui-reference`）。
  这一轮多的九条落在插件那条只读路由上（它是宿主半区的东西，实例没重启过就当场红）：
  没登录的连接被 webServer 挡在外面（401）、登录了但不给参数答 400 并说明原因、
  `id` 不是内容寻址形状答 400 且把该长什么样写进原因、名字带 `../` 答 400（不许拿它探存储目录）、
  POST 答 405、形状对但对象不存在答 500 且不返回假字节、这条路由不会被当成 SPA 页面（不是 404）、
  产物里既有 `session-expand/attachment` 又**没有** `adoptAttachments(`。
  再前面四条是附件保留清单的：`keepAttachments: []` 提交的替换记录只剩正文（块序 `["text"]`）、
  更早那一版的块里图还在（去掉的是引用不是对象）、`keepAttachments: "all"` 被命令拒绝且一条记录都不落、
  不写这个字段时不会把已去掉的图又塞回来。等空闲的超时给到 900 秒：这一轮之后每次编辑都要等模型
  收完才能做下一次，而这里的模型偶尔会跑去用工具、十几分钟才回（撞到超时先重跑，别当成插件坏了）。
  最后十一条盯**手动压缩那一层**（都是宿主半区的东西，实例没重启过就当场红）：命令表里 `/compact`
  那行的说明与 `definitionId` **跟原版一字不差**（也正因如此这条证明不了在岗，只证明没把菜单 face 与
  `/压缩` 别名弄丢）、**宿主在半秒内给的定论整份原样转交**（拿一条还没发言的新会话演"没得压"：回执必须
  恰好是它那一句 `No compactable history yet.`，一个字都没被改写，且一次模型调用都不烧）、
  `/compact` 当场回 success 且**远快于一整趟压缩**（实测 512ms 对 6 秒以上）、
  交给后台那一步的回执**恰好是「正在压缩上下文」**（这才是"走的确实是本插件的处理器"的行为证据 ——
  宿主自己的成功回执只会是它两句原文之一，而这句话只存在于宿主的界面词条里、不会作为回执落进日志）、
  响应回来那一刻这次还没有 `compaction/end`
  （活儿已经不在那条请求手里）、还在跑时再按一次**当场**如实拒（不假装又排了一趟，那句是宿主原文）、
  命令留痕收的是真 success（不是 `withAbort` 那场赛跑写出来的假 error）、`compaction/start`
  在响应之后才开张且带着这次的命令 id、`compaction/end` 不带 error、让位条数与省下 token 都 > 0、
  压完这条会话还能接着对话。这一层不在这里验"插件自己会压"：引擎被隔离在它自己的组里，
  接口能看到的只有宿主自己写的那份账。
  接口形状：`POST /api/<ns>/<method>` + `{type:'client-request',rpcId,method,payload:{args}}`；
  查找参数在 wire 上写 `agentId`；事件页要 `request.address = {kind:'session',sessionId}`；
  编辑提交的 wire 形状是 `POST /session-expand/edit` + `{sessionId,args,attachments}`，
  `attachments` 里两件仍是宿主的线格式 `{type:'image',mediaType,data,name?}` / `{type:'file',receiptId}`
  （落成 durable 块现在是**插件**做的事，见 `src/index.ts:admitAttachments`）；回执只有码没有 text。
  启动页里的模块表 JSON 只认 `window["__DSH_BOOT__"] = {…}` 这一处，名字后要跨过 `"`、`]`、空白与
  `=`，再按括号配对切（`extractBootJson`）——"第一个 `{` 到最后一个 `}`"的切法换一次实例启动就切到 CSS 上。
- `tests/live/browser-e2e.mjs` — 真浏览器层（现 174 项：清单里有没有旧会话可删会让那几条冷删除核对换分支，
  总数会在 174~178 之间动；`--pw-root` 指能 require 到 playwright 的检出、
  `--workspace` 指那条 DSH 的会话工作区，脚本会放一个 `dshsession-mention-target.txt` 当 `@` 的靶文件、跑完删掉）：
  走「发问 → 在发送框里先打一句草稿 → 点编辑 → 弹确认（取消不动草稿）→ 再点编辑 → 覆盖 →
  芯片进发送框 → 点 ✕ → 草稿被还回来 → 清空 → 再点编辑 → 打 `@` 采纳引用 → 追加新问法 →
  点宿主发送键 → 痕迹全清、原位换正文、旧分支收起、模型重新回答 → 回看 / 切回最新 →
  回看时点编辑自动回最新 → 编辑结束后底部输入框的 `/` 菜单回宿主默认位置」。
  数字断言：芯片在 DOM 上找得到且文本按 `TOKEN_HEAD` 认（两种主干都算对），并单独钉一条"这台实例是
  中文界面，标记就该显示 `/编辑#<序号>`"；**再点一次「编辑」：点之前与点之后发送框里那一行必须一模
  一样**（本 bug 的真机现场证据），另钉"重复点之后行首仍是宿主的命令芯片"；
  ✕ 的 `right` ≤ 发送键 `left` 且中心线相差 ≤ 10px；✕ 的 `left` ≥ 模型框那一段的 `right - 1`
  （这一条钉的就是样式里那个 `order` 真生效了：宿主把这一行渲染成 right 在前、model 在后）；
  模型框的位置取宿主给那个座位的地址 `[data-slot="conversation.input.model"]` 之下所有**有盒子**元素的
  并集（座位外壳 `display:contents`，直接量它是个零；`box()` 因此还带上了 `height`）；
  到发送键的间距**等于**到模型框的间距（现场实测两边都是 12px；改之前是 12 与 24 并排 ——
  那个 24 是宽 0 的 activity 壳多吃的一道 gap）；它与宿主那颗加号**同尺寸同底色**
  （`button[class*="add"]` 现场比对，不写死数），且底色**等于**现场用 `var(--dsw-specific-selector)`
  探出来的灰；笔画 `color` **等于**现场用 `var(--dsw-alias-state-error-primary)` 探出来的红；
  字形的 computed transform 反解出**正好 45°**（`markAngle()` 从 `matrix(a,b,…)` 里算
  `atan2(b, a)`，证明那真是官方加号转出来的 ✕，而不是换了个图标）；正在编辑那条的编辑图标
  带 `data-dshsession-state="active"`；`@` 采纳后正文里有宿主给的引用文本而芯片还在（相位没被顶掉）；
  这一轮再加五条：气泡里那条 `@` 引用是宿主的文件名芯片（`[data-ref-chip="file"]`，基线）、
  再编辑同一条时发送框里也有芯片（`[data-composer-chip="reference"]`，文本是文件名且不含 `\`）、
  `[data-composer-text-ref]` 数量归零（就是用户报的"变成一条链接"）、贴芯片不影响
  `/编辑#序号`（英文界面是 `/edit#序号`）/ 正文 / ✕、取消之后三者一起清零；「模型重新回答」的等待同时要求出现新词与
  不再显示"深度求索中"（只看前者会在这一轮还没收完时放行，实测踩过 49 秒那一轮）。
  附件那一大批（约 20 项）是这一轮的主角，口径改成"两件都该在发送框内部"：初次发送前先往宿主自己的
  `input[type=file]` 塞一张 1×1 探针图**和一个 txt**（宿主栏里图片是缩略图、txt 是名字 + 体积）
  → 气泡里有宿主的 `[data-message-attachments]`、两件都在，当基线 → 没在编辑与还在问要不要覆盖时
  `[data-dshsession-role="attachments"]` 都不出现 → 点编辑后**图片与 txt 都回到宿主栏**：
  txt 的字节是从 `/session-expand/attachment` 取回的，脚本用 `page.on('response')` 记下这条 HTTP
  事实并断言它答了 200、一次都没失败；两件都配着宿主自己的删除按钮；而
  `[data-dshsession-role="attachments"]` 那一排**整排不出现** → 点 ✕ 取消时两件一起从栏里撤走、
  那一排也不出现 → 清空再进编辑又各归一位（宿主栏里图片始终只有一份，不堆两份）→
  在宿主的栏里点掉图片：图从栏里走了、txt 仍在、那一排也不因为"用户自己删了一件"就冒出来 →
  发送后气泡里 txt 还在、图片为 0（在宿主栏里点掉就真的不带）→ 编辑结束那一排收起 →
  再编辑同一条时 txt 又被搬回宿主栏（这一版它是这条消息自带的附件）、那一排仍不出现。
  探针图、探针 txt 与 `@` 靶文件都在 `finally` 里删掉。
  编辑结束后 `style[data-dshsession-menu]` 残留 0、底部菜单下沿 = 卡片上沿 - 4；
  那两行操作提示在 DOM 里但 `display: none` 且点名规则只作用本会话；控制台零未捕获异常。
  截图：`browser-overwrite-direct.png`（框里有正文时点编辑：不弹框、直接换）、`browser-editing-composer.png`、`browser-at-menu-in-composer.png`、
  `browser-editing-typed.png`、`browser-user-row.png`、`browser-viewing-old.png`、
  `browser-composer-menu.png`、`browser-hand-typed-refusal.png`（本轮新增：手敲命令被拒那一行）、
  `browser-after-send.png`。`shoot(tag)` 会自动加 `browser-` 前缀，所以下文提到截图都按落盘名写。
  注意：宿主半区（`src/edit.ts`、`src/index.ts` 的折叠与命令、`src/attachment-route.ts` 那条路由）
  **和 `package.json` 的 `dsh.client.inject`**
  改动都必须**重启被测实例**才生效 —— 浏览器半区是静态文件，重新 build + 刷新就换；
  只跑接口验收会把"进程里还是旧的"误判成读数缺失、模块表少行，或那条路由压根 404。
  本轮实测：忘了重启时 `keepAttachments` 被旧进程里的旧命令**静默忽略** —— 命令照样 success、
  界面一切正常、只有筛选不生效，很容易被误判成插件的 bug。改完宿主半区先重启实例再跑真机层。
  这一段现在 10 条，专演**"页面真死过一次"这一种**（其中两条盯中文别名 `/压缩`：那是照搬宿主第一方身份
  才保住的能力，见上面「文案口径」）。四个坑都是真机踩出来的，别再踩：
  ① 先垫两轮问答，而且**"这一轮收完了"要看宿主权威的 `session/state.running`** ——
  按界面上"有没有非空的助手行"猜会把上一轮的回答算成本轮的，于是在真没收口时按下 /compact，
  被本层的忙线守卫当场拒掉（现象像"压缩没跑"，其实守卫是对的）；
  ② 命令**从页面里 `fetch('/api/commands/execute')` 发**，不靠键盘敲：敲 `/` 会拉起宿主的补全菜单，
  这时候按 Enter 多半只是"采纳菜单那一条"，命令根本没交出去（日志里连 `command/run` 都没有），
  而且从页面里发才有那条真会被 reload 掐死的连接；
  ③ 读事件要用 `value.records` —— 宿主 `session/events` 的页回的是 `{ cursor, records, hasMore }`，
  只认 `events` 会一直读到空表，看着像插件没干活。
  ④ 要核对**这一次**那张卡，就得按命令 id 点名：宿主把节点身份写在 `data-chat-node-key` 上
  （`packages/client/ui-chat/src/client/chat/ChatNodeSeat.tsx:167`，键的算法是 `${kind 长度}${kind}${id}`）。
  这一段还会用 `/压缩` 再画一张卡，抓"最后一张 `manual-compaction`"抓到的是别名那张的忙线话 ——
  真机就这么红过一次，看着像"插件说话没生效"，其实挑错了卡。
  流程：等这次的 `compaction/start` 落账 → 趁这一趟还在后台跑，在发送框里**手敲** `/压缩` 交出去，
  核对日志里多出一条 `name=compact` 的 `command/run`、且它的回执**恰好等于**宿主 `:30` 那句原文
  （别名仍被认成第一方命令，走的也是同一条规则，一次摘要调用都没多烧）→
  按这次的命令 id 找到那一张卡，核对那一行写的是状态话「正在压缩上下文」—— 既不是宿主的兜底词「已完成」，
  也还不是结果卡「已压缩 N 条…」 →
  `page.reload()`（页面与那条在飞的连接一起死）→
  重开后按同一个命令 id 核对 `compaction/end` 出现且不带 error、让位条数与省下 token 都 > 0、
  界面上 `[data-chat-flow-kind="manual-compaction"]` 那张卡多了一张。
  **留痕那条核对故意写成两分支**：命令通常在半秒内就回了 → 留痕是 success；但关掉页面正好落在
  这半秒里时，宿主那场 `withAbort` 赛跑仍会把留痕写成 error，而那一趟照样压完（真机量到过一次）。
  判据因此是"这一趟压没压完"，不是"留痕好不好看"。截图多一张 `browser-compact-after-reload.png`。
- 删除这件事在各层的落点：`tests/session-delete.test.mjs`（引擎与路由，见上）；
  `client-props` 六条（菜单只用宿主登记面 / 只交 id 且路径不从界面来 / `DeleteCode` 每个码都有一句话 / 退场那一步只许借一处 / 归档那颗按钮不常驻 / 不许绕开 `uiWorkspace` 自己搭归档调用）；
  `client-render` 十四条（菜单注册形状、没待确认不画、宿主 `Modal` 与初始焦点、POST 体只有 `sessionId`、
  删成才收框并刷新加通知、被拒 / 断线 / 非 JSON 都留着框且不报喜，以及归档那三步：
  归档用 `uiWorkspace.archiveSession(id,{stopActivity:true})` 且随后只重试一次删除、
  只归档成时报 `deleteArchivedOnly` 不发 `deleteDone` 也不刷新、连归档都没成就不打第二次删除）；
  `client-copy` 里钉住删除框那两行样式用宿主错误色 token、CSS 模板串里不许出现反引号，
  还把**确认框的标题与正文按用户口径逐字钉住**（改一个字就红）、界面文案不许退回「子代理」、
  也不许混进 Markdown 星号（宿主弹窗按纯文本渲染，星号会原样显示出来）；
接口层现 114 项：上一轮新增 12 条 = 写路由守门梯子 5（405+Allow / 没登录 / 跨源 / 请求体不是 JSON / 少了 args）、
  回执只回码不回文案 1、宿主目录里没有编辑行 1、读数给出「最后一条真人提问」2（编辑后换成替换版、
  连续编辑后取最新一版）、编辑不再产生命令留痕 1、点名续写那行仍对账 1、码不是 not_found 就是 not_editable 且不多记录 1、
  压缩前先养厚历史 1、第二次编辑不带附件仍收下 1。本轮再把**产物依赖名单**换一遍血：覆盖确认去掉后不再要求
  `'conversation.input.overlay'` 出现在浏览器脚本里，换成 `commandUi`、`session-expand/edit` 与
  `IconEditOutlineRegular` 三条（净 +2）。其中压缩那 11 条见上面 api-e2e 那条；删除这 26 条：守门 6（鉴权 / 405+Allow / 空体 / 带分隔符的 id / 跨源 / 认不出）、
  现场一**活会话删得成** 6（回执点名 `deleted` 与 `retired`、产物目录当场没了、清单不再认得、
  过 3 秒不复活、宿主 `session/events` 回 `session/not-found`、重复删回 `unknown-session`）、
  **分叉不被连带删 6**（先给母会话分叉出普通分叉与 side 分叉各一条：回执里 `deleted` 只有一条且
  `subagents` 为空、两条分叉都还在清单与盘上、状态照常读得出、最后各自单独删得掉）、
  现场二冷删除 7（有靶子、删成、目录当场没了、过 3 秒不复活、重复删回找不到、恰好删成一条、
  主会话还在）——**其中有六条是 `fs.existsSync` 直接看盘**，不信界面说法。
  界面层现 174 项（清单里有没有旧会话可删会让总数在 174~178 之间动）。上一轮围绕菜单那一行共 7 条判据：
  候选里只有一行与编辑有关、那行带官方图标（同一次探针里宿主自己那行「压缩 compact」也有图标当基线）、
  标题是本地化「编辑」且 `edit` 并排当别名、右侧说明是新那句、真实点击采纳后进编辑态（宿主的采纳挂在
  mousedown，DOM 的 `el.click()` 与没高亮时的 Enter 都不中）、默认目标就是屏里序号最大的那条提问
  （行上带着 `data-dshsession-seq`；对照不能按 DOM 顺序捞，宿主会卸载视口外的行），
  再加手敲那两条（界面上是当前语言那一句、日志里不多出一行留痕），两条分支各净增 6 条（168~173 → 174~178）。
  本轮把覆盖确认那一段（原先 10 条：宿主 Modal、两段预览、两个按钮、取消不动草稿、再点覆盖、
  清单不先长出来等）并成 7 条：点完「编辑」**对话框数为 0**、框里正文被直接换成那条提问、芯片是宿主
  认领机制贴的、中文显示 `/编辑#序号`、点亮那一行、取消原样还回草稿与附件、空框进编辑也不问 ——
  一减一增总数仍是 174；另给删除计数那一条加了"先等那一行真从侧栏消失再数"（清单是宿主 `refresh()`
  之后异步刷新的，抢在刷新前数会把"还没刷"当成"没删掉"，实测红过一次）。
  末尾压缩那 10 条见上面 browser-e2e 那条；删除这一段占 44 条（分叉边界新增 15 条、
  删完跳新会话与删别家不跳新增 8 条）。
  删除段之后的「设置页」一段占 33 条：先给当前会话发一句话当素材（清单常被前几轮验收删空，
  而空白会话按口径不进表），再核宿主导航里有这一节且点得开、表格列的是宿主清单里的会话、
  每行是"名字 + `工作区名 · 日期`"两行文字且日期写成 `2026-12-09`、状态一格只写一个词并按
  `dshsession-mgmt-status-*` 三档上色、操作只有归档与删除两枚（没有多余的打开）、正看着那条也在列表里、
  行上是看得见的名字（没起过名字的才退成 id）、搜索与清空（**取词要挑一个恰好只剩一行的前缀**：这台机器上
  前几轮验收留下的会话名常常同头，随手切三个字符会让"筛完必须变少"根本不可能成立 —— 真机红过一次；
  同名到挑不出唯一前缀时只断"筛出来的就是该匹配的那些"，不硬要求变少）、两颗下拉点开后是宿主自己的菜单
  （`role=menu` + `role=menuitem`）且选项与 trigger 上的字都跟着选中项走、表头那一格整批勾选与放开
  会带着计数行和批量按钮出现/消失、一条没勾时那两颗按钮根本不画、「归档已选」当场把状态变成已归档
  再取消归档回来、勾几条就点几条既有删除路由（HTTP 层记的 `asked` 逐条对账）、删掉的行不等刷新就走、
  通知条报句数、删别家视图不动、关掉设置面板仍回到原来那条会话。
  其中两条是**硬对账**：在页面里 POST 宿主的 `session/list`，断言面板行的 id 集合正好等于清单里
  `blank !== true && origin !== 'subagent'` 的那一集合，并断言清单里 `blank === true` 的空白会话
  一条都没进表（就是用户实测指出的那行 `default-workspace`）；
  字段形状与"筛选归消费方"的口径见 `packages/api/session-controller/src/types.ts:145-159` 与
  `client/sessions/service.ts:44-51`、`lineage.ts:22-31`。
  最后两条盯「归档正在跑的会话要先问一句」：屏里真有运行中的行时断言那个框立起来、
  框里的活非空、点取消就一次都不再调宿主动词；没有这种行就当场说明走的是一般归档，
  框本身由离线渲染层两条检查钉住。**没靶子就不假装通过**这条口径也写在批量删除与
  批量归档的"没可动的行"分支上：明细里如实写"清单已被前几轮验收删空"
  （这台实例的会话会被一轮轮验收吃掉），硬证据在接口层那 26 条与离线渲染层。
  截图 `browser-settings-sessions-panel.png`。两条实测教训写在这里：宿主那颗 `Checkbox` 的可见文字在
  `label` 的**另一个** span 里
  （`ui-primitives/src/client/Checkbox.tsx:28-36` 是 `label > span.control > input`，旁边还有一个 span），
  从 input 只往上走一层读到的是空串 —— 要认 `box.closest('label')`。
  本轮另加两条**手敲命令**的现场证据（在编辑那一段末尾，截图 `browser-hand-typed-refusal.png`）：
  在发送框里直接敲一条 `keepAttachments` 形状不对的 `/edit-message`、点宿主发送键，
  界面上留下的那一行必须**中英两句都在**（这条路没有插件界面翻译）且不再出现"非空"那种说法。
  两条都读**那张命令卡元素**的 `textContent`（`[data-chat-flow-kind="command"]` 里最后一条可见的），
  不读视觉宽度：宿主把**参数原文**与**回执那句话**拆成好几个元素、谁排最后按渲染顺序会变（真机红过两次，
  那时抓的是"最后一片含 `keepAttachments` 的叶子"，捞回来的往往是参数那片 —— 是判据不稳，不是文案坏了）；
  宿主又按自身宽度省略号截断（截图里只显到前半句中文，后半句在文本里），所以"看得全"不是这里的判据，
  截图只当目视材料。
  从界面上点「编辑」那一路的**单语**显示不在这里验 —— 那要靠替身真的说出另一种语言，归渲染层。
  差的那三条就是冷删除分支里的「点了那条旧会话的「删除」／那一行从侧栏走了／只少了这一条」——
  没有冷靶子时它们不跑，脚本会当场说明；本轮两次运行正好各撞到一种，现场对得上。
  覆盖这几件事：菜单那一行的字形 / 红色 / 排位 / 分隔线，确认框是宿主 `Modal` 且焦点在「取消」、
  取消时一次请求都不发，**删母会话而两种分叉都原样留着**（侧栏多出一行独立的新行、宿主的分叉
  不动当前视图、母会话那一行走了而分叉那一行还在、总数只少 1、路由只被点名一次且只提母会话 id、
  点开分叉视图切得过去、发送框照常能用 `contenteditable=true`），**删掉当前正开着的那条**
  （那一行走了、只少这一条、POST 200 且只交 id、通知条报「已删除会话「…」」、框跟着收掉、
  而且**界面跟着跳到一条新会话**（会话区根上的 id 换成一条谁都不在列表里的新 id、发送框
  `contenteditable=true`，不再停在宿主 removed 那副锁定样子上）、**删别家会话时视图一步都不动**
  （前后同一条 id、发送框照常能用），以及旧会话那条（环境没冷会话时只执行"当场上话说清"那一条）。
  跑这两层的环境前提：**改了宿主半区或 `dsh.client.inject` 必须重启实例**；冷删除要挑
  "这台 DSH 开机后没打开过"的会话，跑一次用掉一条（脚本会逐条试，撞上退场没做成或还有活的就换下一条）；
  侧栏会把旧会话折在「展开更多会话」那道水位后面，界面层脚本先要点开它才挑得到靶子。
- 真实环境验收（需要装好的 DSH）：仓库根 `dsh plugin --profile <name> add ./session-expand` 后在 Web 界面里跑
  「编辑 B → 回退 model B/C/model C → 重新回答」，并核对上下文读数。见 CONTRIBUTING「版本与安装验证」。
  自动化判不了的几项要手动过一遍：中文输入法组词中按 Enter（宿主自己处理，应只上字）、
  编辑模式下点宿主 `/` 菜单里的**别的**命令（那是宿主的正常行为，会顶掉编辑芯片，
  此时 ✕ 消失、草稿留着）、发送框里被我们保留的用户原有附件是否要随编辑发出去这一形态能否接受
  （宿主"换正文"不清附件，插件不越权替用户删）。

## 变更记录（兼容 DSH 0.3.0-rc.2）

- 本节记 0.2.3-alpha.3 → 0.3.0-rc.2 的适配；正文各处引用的 0.2.3 `file:line` 已普遍漂移，以本节结论为准。
- 逐字段核对确认**编辑所依赖的宿主契约在 0.3.0 未变**：`SurfaceOp {op:'replace',startSeq,endSeq}` 逐字节相同；
  `requestDraftInitialization`(`applied|preserved|blocked`)、`beginCommand`/`insertReference`/`canInsertReferences`、
  `registerSource`/`matchEnter`/`matchClaim`/`matchSpace`、`conversation.input.right`/`.dock`/`conversation.chat.user.content`/
  `conversation.chat.node` 座位、`chatNodeKey=${kind.length}:${kind}${id}`、`sessionProjections.register`、webServer
  `register({kind,auth})` + `peer.principal.kind==='owner'`、`ui-primitives` 图标与 `useClipboardCopy`——都在，落盘与提交路径未改。
- **失效真因 = 编辑入口被 CSS 藏住**：插件手绘的用户行行动条 `.dshsession-actions`（版本切换器 / 时间 / 复制 / 编辑）原本复刻
  宿主的「后面还跟着用户消息时悬停才显形」，用 `:has(~ [data-chat-flow-kind='user'|'steering'])` 把条压成 `opacity:0`。0.3.0 把 Chat 流
  按 group part 重排、并把用户消息行动作改挂到**新增的 `conversation.chat.user-actions`（list）座位**（`UserMessageNodeView` 新增
  `renderSlot('conversation.chat.user-actions',{messageId})`，`ChatNodeSeat` 改发 `data-chat-group-part`/`data-chat-anchor-key`），
  复刻选择器在新结构下失配 → 肉眼看不到「编辑」。运行时已确认插件 `conversation.chat.node`/`user` 的 `priority:-1` 条目仍 active、
  正文仍由宿主画（气泡在），即「存在但被藏」；Playwright 对 `opacity:0` 仍判可见照点，故旧真浏览器验收没抓到这条。
- **修复**：`src/client.ts` 去掉那条淡出复刻规则，行动条常显（见该文件内联说明）。**待办（更耐久）**：不再整条手绘行动条，把「编辑 /
  版本切换」贡献进宿主那个 `conversation.chat.user-actions` 座位、交宿主自己的 reveal 管；正文仍接管 keyed `user` node。
- **版本门**：`engines.dsh` 由 `>=0.2.3-alpha.3 <0.3.0` 改为 `^0.3.0-rc.2`（预发布版要落在 `0.3.0` 这一
  tuple 上带预发布比较符才认，单把上界改 `<0.4.0`/`<0.4.0-0` 仍进不来 `0.3.0-rc.2`）；peer 同步；devDeps 与类型基准钉到 `0.3.0-rc.2`（含 cordis `4.2.0`）。
- **离线集成测试跟着搬家**：`tests/live-session.test.mjs` 原先从 `@deepseek-ai/dsh-session` 取 `Session`、从 `@deepseek-ai/dsh-session/surface` 取
  `foldSurface`——0.3.0 把可实例化的 `Session` 类移到 `@deepseek-ai/dsh-session-store`，`Session.create(id)` 换成
  `Session.fromData(new ArraySessionData(checkSessionLog(...), new MemorySessionDataService(new Context())), {mode:'create'})`；`foldSurface` 不再从
  `dsh-session` 公开、`./surface` 子路径也从导出表撤了。改为读宿主权威的 `session.surface.nodes` 直接对账。新增 test-only devDeps
  `@deepseek-ai/dsh-session-store`、`@deepseek-ai/dsh-session-data`、`@deepseek-ai/dsh-agent-loop-testkit`（均不进 `files`/运行期，用户安装不受影响）。
  testkit 带入 `koffi` 原生件，干净 `pnpm install` 会提示批准其构建脚本（离线门禁不依赖它）。
