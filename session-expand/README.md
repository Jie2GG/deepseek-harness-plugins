# 会话增强（Session Expand）

中文名**会话增强**、英文名 **Session Expand** 的 DeepSeek Harness（DSH）插件：让用户编辑自己已经发出去的消息，
改后的内容**替换**原消息，原消息之后的内容**退出当前有效会话**，模型从改后的内容重新回答。

第一期（`0.0.1`）只做这一件事。

> **短名为什么不是 `session`**：DSH 基础包已有一行 `id: session`，它就是会话存储本体
> （`@deepseek-ai/dsh-session`）。插件行按 id 认身份，同名会在组合时把宿主那一行顶掉——
> 实测结果不是功能缩水，而是装了插件的 profile 整个起不来（22 个插件等不到 `sessions`）。
> 仓库规范要求行 id = 目录短名，所以短名取 `session-expand`；界面里显示的名字来自
> `locale/*.json` 的 `meta.title`，与短名无关。

## 功能

- 用户消息的行动条上出现「编辑」图标（接管宿主 `conversation.chat.node` 的 `user` 座位，正文仍交回
  宿主 `conversation.chat.user.content` 工厂渲染，气泡本体就是宿主画的；接管时被顶掉的官方
  「时间 + 复制」由插件按官方口径补回，零件取自宿主通用组件包，所以整行观感与原生一致）。
- 点编辑后**这条气泡当场变成可编辑的气泡**：借宿主官方气泡外壳（`UserMessageBubble`），宽度铺满
  对话列，正文可直接改；下面一行写清会退回几条、当前几轮，再给「取消」与「发送」两个按钮
  （Ctrl / Cmd + Enter 发送，Esc 取消）。编辑器不再另找位置。
- 提交经 `ctx.remote.commands.execute` 跑宿主侧的 `/edit-message` 人机命令：界面动作与宿主操作
  只有一份实现，命令记录 `command/run` / `command/done` 由宿主写进日志（两者都不进模型）。
- 落账只用宿主公开能力：`session.append('user/message', …, { surfaceOp: { op: 'replace',
  startSeq, endSeq }, sourceEventSeqs })` 追加替换版消息并作废「原消息到最新一条」这一段有效会话
  内容；`agent.followup(空正文消息)` 排一个后续轮并唤醒模型（空正文不进模型请求，
  见 `packages/llm/llm-deepseek/src/serialize.ts:123`）。
- 状态由插件自登记的投影单元 `sessionEdit` 折叠得出（`ctx.sessionProjections.register`）：
  每条消息是**有效 / 已替换 / 已回退**、当前有效会话由哪些记录组成、有效提问轮数、已退出条数；
  以及每个被编辑位置的**版本清单**（各版正文、时间、所占的序号窗口与轮次）。
  宿主把算好的读数下发给界面（`wire.view`），浏览器不自己折叠事件。
- 改过的消息**用版本切换器回看**：行动条时间左侧出现 `< 2/2 >`（当前第几版 / 共几版，第 1 版就是原文），
  箭头是宿主官方 chevron 图标。选中哪一版，这一行就显示那一版的正文，**下方对话同步切成那一版当时
  进行的内容**，其它分支的行不占位；默认停在最新版，此时画面里只剩当前有效会话的内容，旧分支的问答
  不再混在中间。切换纯属"看"：不写日志、不改会话，模型看到的仍是最新版。
- 回看旧版时**不许发新消息**：走宿主官方的输入框阻挡接口 `ctx.conversation.blocks.set(sessionId,
  { reason })`（`packages/client/ui-conversation/src/client/contract/composer-blocks.ts:10-17`）。
  阻挡生效时宿主自己把输入框锁住、并把原因显示成占位文案；切回最新版即解除，插件卸载也即解除。
- 编辑框的发送与取消用宿主官方 `Button`（`primary` / `outline`），复制走宿主官方 `useClipboardCopy`。
  旧形态的「已替换 / 已回退」徽标与「查看原消息」折叠已取消：原文就是第 1 版，用箭头看。
- 界面上**不再出现**那两行操作提示：「edit-message · 已替换这条提问…」的命令留痕行，
  以及「已请求继续生成」的续跑回执行。两条记录都留在日志里（不记就得改宿主），插件只把
  **自己产生的**那两条在界面上收起：别人的 `/goal`、`/compact` 留痕、用户自己按「继续生成」
  产生的回执都不受影响；编辑**没改成**时那一行命令留着当反馈。插件卸载，两行照旧出现。

## 环境要求

- DSH `>=0.2.3-alpha.3 <0.3.0`（`engines.dsh` 是唯一的兼容性判据；已在 0.2.3-alpha.3 上开发）。
- Node 22+（跟随宿主运行时；本包不单独声明 `engines.node`）。
- 只有 Web 界面有效：界面半区依赖 DSH 的浏览器模块表与会话区座位。
- 宿主提供的包按 `peerDependencies` 声明、按 `devDependencies` 钉版本做类型检查；
  `zod` 随包发布（投影单元的状态与读数模式要用它）。
- 运行期只从宿主取两样：Host 半区 import `@deepseek-ai/dsh-llm`（消息构造），浏览器半区向页面
  模块表 `require` `@deepseek-ai/dsh-client-ui-primitives/client`（官方图标、Tooltip、Tag、Button、
  复制钩子）。它是宿主通用组件包、也是模块表基座成员（`packages/client/web/src/platform.ts:12-19`）；
  取不到时浏览器半区整体不激活，用户行退回宿主官方渲染，不会留下半套界面。
- 测试期额外用 `@deepseek-ai/dsh-session`、`@deepseek-ai/dsh-llm` 的**真宿主对象**做离线集成校验
  （只进 `devDependencies`，不进用户安装）。

## 安装

见仓库根 [README.md](../README.md) 的「Quick Start」：本目录 `pnpm install && pnpm run build`，
然后在 DSH 插件页「添加插件」填本目录绝对路径（或 `dsh plugin --profile <name> add ./session-expand`）。
装完在对应行上启用，刷新页面即生效。

## 使用

见 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)（DSH 插件详情页显示的就是它）。要点：只能改**自己发送的
普通提问的文字**；正在生成回复、有排队消息、以及已经「已回退」的消息都不答应编辑。

## 开发

```sh
pnpm install
pnpm run check          # 两套 tsconfig 类型检查 + scripts/check-manifest.mjs 契约检查
pnpm run build          # clean → tsc(host) → tsc(client) → finalize-client（核验经典脚本形状）
pnpm test               # build 之后 node --test tests/*.test.mjs（离线，不起 DSH、不碰浏览器）
```

真机验收（需要一份正在运行的 DSH；会真发三次模型请求，不在离线门禁里）：

```sh
node tests/live/api-e2e.mjs --url "http://127.0.0.1:<端口>/?token=…"
```

`--url` 用那份 DSH 启动时打印的「dsh web: http://…?token=…」整行。脚本会新建一条会话，跑完
「发问 → 编辑 → 回退 → 重新回答 → 追问」，再从事件流水账、投影读数与页面模块表里逐条核对，
包括读数点名要收起的那两行身份（命令 id 与续写消息 id）是否与日志逐条对得上，
最后打印每项 PASS/FAIL。它留下的那条会话可以继续在 Web 界面里打开，目视核对版本切换与历史收起的效果。

界面层验收（第三层：真的开一个浏览器点一遍，用 Playwright + chromium）：

```sh
node tests/live/browser-e2e.mjs --url "http://127.0.0.1:<端口>/?token=…" \
  --pw-root "<能 require 到 playwright、且对应 chromium 已下载的目录>"
```

它会走「选工作区 → 发问 → 等回答 → 点编辑 → 编辑框出现 → 改正文 → 发送 → 版本切换器出现」，
按实测像素判定"编辑框是否铺满整行、显示态是否仍按官方上限"，并要求控制台**一条未捕获异常都没有**；
还要判定「edit-message」命令留痕行与「已请求继续生成」回执行**在 DOM 里但已被收起**
（`display: none`），以及点名规则只作用于本会话。
截图写到 `artifacts/0.0.1/browser-*.png`。前两次事故（气泡整体消失、点了没反应）都只在浏览器里暴露，
接口层是绿的——所以这一层不是锦上添花，是补的必备一环。

改代码前先读 [CODEMAP.md](CODEMAP.md)，定位之后再打开源码核对（仓库常设规则）。

### 关键设计约束（改代码前先读）

1. **只用 DSH 接口**：消息读写、有效会话控制、状态推导、唤醒模型、落盘全部走宿主服务；
   不直接读写它的存储文件或内部数据结构。
2. **不新增事件类型**：宿主对未知且未标 `ignorable` 的存量事件会拒绝重开会话
   （`skills/dsh-doc` 的 `references/practices.md`「Stability」条明确禁止）。本插件复用
   `user/message`，靠 `surfaceOp` 与 `source.kind` 区分身份，因此日志能被宿主与以后版本读懂。
3. **不新增内容类型也能说明来源**：替换版消息用宿主既有的 `source.kind: 'user'`（它确实是一个
   真人提问的新版本），唤醒消息用宿主既有的 `source.kind: 'retry'`（它确实是一次空正文续写）。
   只在 `MessageSourceMap` 上开一个**自己的表项**描述后者（不带浏览器请求关联号），不去改宿主的形状。
4. **有效会话是模型上下文的唯一来源**：宿主的 `deriveMessages()` 只读当前 surface 成员，
   被替换与被回退的记录自动不再进入模型与上下文统计——插件不改这条链路，也不该改。
5. **状态必须由日志重算**：投影单元的 `apply` 是纯函数，`view` 同引用才不发帧；不订阅事件自己扫库，
   也不把状态存在宿主之外。
6. **座位注入的成员是平铺进组件属性的**：条目 `inject` 返回的对象里，只有 `hooks` / `keyedHooks`
   这两个舱会被宿主绑定成 `use<名字>` 形式的选择器 hook，其余成员一律原样直通成组件属性
   （核对 `packages/client/ui-slots/src/client/index.ts:601-625`）。所以注入面要写成
   `hooks: { draft }` + 带插件前缀的动词名，组件按 `useDraft` / `openSessionEditor` 直接取；
    把注入面当整体对象读（`props.face`）会拿到 undefined，组件抛错后被宿主保险丝换成空占位——
    表现就是整类消息气泡凭空消失（`0.0.1` 开发过程中实测踩过）。
   还有一条要记住：**`hooks` 舱里的固定名源绑成的 `use名字(selector, equal?)`，`selector` 是必填的**——
   宿主把该参数直接交给 `useSyncExternalStoreWithSelector` 调用
   （`packages/client/ui-renderer/src/client/bind.ts:20-25`），空调用就是
   `selector is not a function`，整行当场没了（`0.0.1` 实测踩过）。只有 `keyedHooks` 家族与宿主的
   `useProjection(key)` 才允许只给键。本插件取整份草稿一律写 `useDraft((current) => current)`。
7. **接管官方行就得把官方那一圈补回来，而且零件要来自宿主**：`conversation.chat.node` 是 keyed
   座位，要顶掉宿主的用户行渲染器必须**显式写一个比宿主 0 更低的 `priority`**（本插件用 `-1`）：
   同 key + 同 priority 宿主直接抛错，不同 priority 才算有意顶替，且**最低的那个才渲染**
   （`packages/client/ui-slots/src/client/index.ts:815` 与 `SlotCore.register` 的 1286-1292）。
   留默认 0 等于赌谁先注册，两种错法都在真浏览器里抓到过。顶掉之后宿主的渲染器不再画这一行，
   它的「时间 + 复制」图标行动条也一起没了（`packages/client/ui-chat/src/client/contract/slots.ts:465-477`）；
   而人看的对话记录只画 append-origin 事件
   （`packages/client/ui-chat/src/client/conversation-nodes/message.ts:87`），替换版消息不会自己长出
   一个气泡，所以要原位显示改后的正文就绕不开接管。接管后行内一律用宿主官方件（图标、`Tooltip`、
   `Tag`、`Button`、`useClipboardCopy`），尺寸口径照宿主的 `chat/MessageItem.module.css:3-21` 与
   `chat/MessageIconActions.module.css:5-108` 复刻，CSS 只用宿主公开变量三族（`--dsw-alias-*`、
   `--dsw-radius-*`、`--dsh-content-font-*`），时间戳照官方日期感知规则（当天 `HH:mm`、跨年带年份）。
   官方行动条组件 `MessageIconActions` 本身没经 ui-chat 的 `./client` 导出，属宿主内部件，不能 import。
   悬停显隐借了宿主对话行的样式钩子 `data-chat-flow-kind`：宿主哪天改名，退化的只是「操作条常显」，
   不影响功能。
   **接管时不要再声明宿主的子座位**：`conversation.chat.user.before` 的声明权只有一份
   （`ui-slots/src/client/index.ts:1316-1321`），我们再声明一份会让宿主自己的用户行登记注册失败——
   控制台从此常驻一条 error，且插件停用时用户行连兜底渲染器都没有（真浏览器里实测就是这个现象）。
   本插件因此不声明：装了它期间，别的插件挂在用户行上的装饰不显示（当前环境里没这种东西在用，
   已知的用户行装饰贡献者只有实验包 LiveShare）。这是明确取舍，不是漏做：要换回"我们声明、
   保住装饰"的形态，把 `children` 加回来即可，那时让位的是宿主那份登记。
8. **`conversation.input.overlay` 不是"输入框上方的一块位置"**：它是宿主轴上给**自定位弹层**用的
   零高绝对定位锚（`packages/client/ui-conversation/src/client/skeleton/InputBar.module.css:134-140`
   写明条目要自己按 `bottom: 100% + gap` 定位，宿主自己的斜杠菜单与命令弹窗就是这么做的，反馈弹窗
   还走 body portal）。把常驻面板当普通块级元素放进去，会因为锚点高度 0 且排在输入区之前而被输入
    卡片自己的图层盖住：状态变了、界面看不见（`0.0.1` 开发过程中实测踩过）。因此编辑器一律做在消息行
    内部，需要"就地改"的东西优先想"就地"，不要外挂浮层。
9. **回看版本怎么"同步切换下方对话"**：分两条路，都不改宿主实现。
   - 我们拥有的 `user` 行：属于未选中分支的直接不渲染（宿主把空的座位条目按无内容行处理，官方行为）。
   - 别人家的行（助手、进程、上下文…）：宿主**没有**给插件设可见性的接口 —— 节点的
     `visibility: 'visible' | 'hidden'` 只有产出该行的 definition 能设
     （`packages/client/ui-chat/src/client/contract/chat-nodes.ts:13`），而 definition 按 kind 注册、
     同名再注册会抛错（`ui-conversation/src/client/conversation/definition-registry.ts:49`）。
     所以插件写自己的样式，按宿主行上已有的钩子隐藏：`[data-conversation-session="<本会话>"]` 限定范围
     （`ui-conversation/src/client/skeleton/ConversationContent.tsx:208`），按 `data-chat-turn` 对上
     "那一版占用的轮次"，并只作用于分支专属的 `data-chat-flow-kind` 白名单
     （assistant-step、turn-process、turn-tail、context、tool-call、steering、turn-trigger、
     question-reply）与进程分组容器 `data-chat-group-key`。宿主的系统提示与继承历史永远不按类别收起；
     命令行也不按类别批量隐藏（那会把别人的 `/goal`、`/compact` 留痕一起吃掉），
     它走下面第 11 条的**逐行点名**。
   - 轮次从哪来：宿主在每轮开始前写官方事件 `turn/start`（`packages/core/session/src/types.ts:309`），
     插件折叠它得到「序号 → 轮次」的换算，不猜界面行的内部编号。
   - 退化：这些属性是宿主的样式/锚点钩子，哪天改名，后果只是"不隐藏"，正文与切换仍正常。
10. **回看旧版时不许发新消息，走的是宿主的阻挡接口**：`ctx.conversation.blocks.set(sessionId, { reason })`
    （`ui-conversation/src/client/contract/composer-blocks.ts:10-17`，插件侧经 `inject: ['conversation']`
    取到）。不要自己去拦键盘事件或禁用宿主的发送按钮：宿主收到阻挡后会统一锁定输入框
    （`ConversationContent.tsx:159-174`、`InputBar.tsx:159-175`），文案作为占位显示，撤除即恢复。
    卸载本插件时订阅解除并逐会话 `set(sessionId, undefined)`，不给宿主留状态。
11. **去掉「edit-message」与「已请求继续生成」这两行提示：只能隐藏，不能不产生**。
    两条记录都是走宿主接口的必然产物，且都有官方出处：宿主每执行一条命令都无条件写一对
    `command/run` / `command/done`（`packages/interaction/commands/src/index.ts:360-431`，
    只有 `recordInput` 能省掉入参，**没有**「别记这条命令」的开关）；改完正文必须再排一条
    空正文消息才能唤醒模型，而宿主对「空正文 + `source.kind: 'retry'`」的正规呈现就是
    一行轻量续跑回执（`ui-chat/src/client/conversation-nodes/message.ts:141` →
    `chat/turn-trigger.ts:46` → 文案 `locale.ts:190`「已请求继续生成」）。
    也不给这条续写消息自带身份：宿主的 `createUserMessage` 明确写着 `id?: never`
    （`packages/llm/llm/src/message.ts:271`），身份只能事后从日志认。
    - 认法：投影折叠时记下**本插件**这两条记录的业务身份 —— `command/run` 里
      `name === 'edit-message'` 的 `commandId`（要等 `command/done` 且 `kind === 'success'`
      才收，失败那次留着当反馈），以及编辑之后、同轮收口（`turn/end`）之前出现的**第一条**
      空正文 retry 的 `data.id`（过了这个时间窗就是用户按宿主「继续生成」发的，不算我们的）。
      两者都在宿主公开的事件载荷里声明（`packages/interaction/commands/src/types.ts:105`）。
    - 藏法：宿主把行身份写在 DOM 上 —— `data-chat-node-key`（`ui-chat/src/client/chat/ChatNodeSeat.tsx:167`），
      键的算法是 `${kind.length}:${kind}${id}`（`ui-conversation/src/client/contract/conversation.ts:338-340`）。
      界面按它写点名规则，仍用 `[data-conversation-session="<本会话>"]` 限定范围。
      **注意 kind 取的是产出这一行的 definition 名字**：命令行的 flow-kind 是 `command`、
      续跑回执行的 flow-kind 是 `turn-trigger`，但后者出自 `input-message` 定义，
      与被编辑的那条提问行同前缀 —— 所以必须按 id 点名，按类别整片藏会把提问气泡一起删掉。
      实测（真浏览器读 DOM）：命令行 `7:command<commandId>`、回执行 `13:input-message<消息 id>`。
    - 为什么不接管整类行：keyed 座位顶替是按 key 整体的，接管 `command` / `turn-trigger`
      会把这一类**所有**行都变没（别人的 `/goal`、定时任务唤醒、子代理完成回执都被吃掉），
      而宿主没导出这些行的渲染器供我们复用 —— 那等于自己重写宿主呈现，风险更大。
    - 退化：这两条宿主钩子哪天改名，后果只是"这两行又显示出来"，编辑与回看不受影响。

## 项目结构

```text
session-expand/
├── package.json              # 包元数据与 DSH 声明（peer/dev 分工、engines.dsh、dsh.client）
├── cordis.patch.yml          # bundle 入口：一行 Host 插件
├── icon.svg
├── src/
│   ├── index.ts              # 宿主半区：登记投影单元 + /edit-message 命令
│   ├── state.ts              # 纯折叠：事件流水账 → 已替换/已回退/有效轮次/版本清单 + 要点名的两行身份（离线可测）
│   ├── edit.ts               # 纯计划 + 落账：定位、替换区间、flush、followup 唤醒
│   ├── types.ts              # 宿主接缝结构声明 + 投影读数形状 + 两处 declare module
│   ├── client.ts             # 浏览器半区：接管 user 行渲染，编辑态原地换成编辑框（经典脚本形状）
│   └── client-globals.d.ts   # window.__ModuleLoader__ 的局部声明
├── scripts/
│   ├── clean-lib.mjs         # 构建前清空 lib/
│   ├── finalize-client.mjs   # 剥掉 export {} 并断言经典脚本形状
│   └── check-manifest.mjs    # CONTRIBUTING 必需字段的可执行断言
├── tests/
│   ├── state.test.mjs        # 折叠与读数：替换/回退/连续编辑/轮次口径
│   ├── edit.test.mjs         # 计划与守卫：区间、附件保留、拒绝分支、落账调用
│   ├── client-copy.test.mjs  # 界面用到的文案键与中英字典逐条对账
│   ├── client-props.test.mjs # 钉住「注入成员 ↔ 组件取用属性」的契约，防整类渲染崩溃
│   ├── client-render.test.mjs# 用替身 React 真渲染用户行两态：显示态 + 原地编辑框（冒烟）
│   ├── live-session.test.mjs # 用宿主真实 Session 类校验：记录被接受、模型可见历史按有效会话、成员表与宿主一致
│   └── live/
│       ├── api-e2e.mjs       # 真机接口验收：走完整流程并核对事件、读数与页面模块表
│       └── browser-e2e.mjs   # 界面层验收：Playwright 开真浏览器点一遍 + 像素判定通宽 + 零未捕获异常
├── locale/{en,zh}.json       # 展示元信息（meta.title / description / detail）
├── docs/DETAIL.md            # 插件详情页（英文）
├── docs/DETAIL.zh.md         # 插件详情页（中文）
├── tsconfig.host.json        # NodeNext，tsc 发射 lib/{index,state,edit,types}.js
├── tsconfig.client.json      # DOM + bundler，tsc 发射 lib/client.js
├── CODEMAP.md                # AI 专用代码地图
├── README.md                 # 本文件
└── CHANGELOG.md
```

## 相关文档

- 仓库规范：[CONTRIBUTING.md](../CONTRIBUTING.md)（结构、字段、版本、验收八步）、[AGENTS.md](../AGENTS.md)。
- 宿主机制权威：DSH 的 `docs/subsystems/session.md`（surface 与 `SurfaceOp`）、
  `packages/core/session/README.md`（Derived history、人读 transcript 与有效会话的分工）、
  `docs/cookbook/adding-a-remote-api.zh.md`（宿主操作怎么被界面调用）。

## 许可证与致谢

- 本插件随仓库以 [Apache-2.0](../LICENSE) 许可。
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（MIT）——宿主；本插件只用它公开的接口，
  不含 vendored 代码。
