# 更新日志

本插件的版本变更按 [SemVer](https://semver.org/lang/zh-CN/) 记录；开发期的累计变更先记进 `Unreleased`，
定版时才折叠成版本小节（口径见仓库 [CONTRIBUTING.md](../CONTRIBUTING.md)「版本管理」）。

## [Unreleased]

## 0.0.2 - 2026-12-16

### Fixed

- 在 DSH **0.3.0-rc.2** 上「用户消息行上看不到「编辑」按钮」。插件手绘的行动条（版本切换器 / 时间 / 复制 / 编辑）
  原本复刻宿主的「后面还跟着别的用户消息时，操作条要悬停或聚焦才显形」——靠宿主 flow item 上的
  `[data-chat-flow-kind='user'|'steering']` 兄弟结构用 `:has(~ …)` 把 `.dshsession-actions` 淡成 `opacity:0`。
  0.3.0 把 Chat 流按 group part 重排、并把用户消息行的动作改挂到新增的 `conversation.chat.user-actions`（list）
  座位上，这条复刻选择器在新结构下把本该显形的行也压成隐藏——于是肉眼看不到「编辑」。而 Playwright 对
  `opacity:0` 仍判「可见」照点不误，所以旧的真浏览器验收漏掉了这一条。现去掉这条淡出、行动条常显，
  各版本都稳定露出「编辑」。

### Changed

- 兼容到 DSH **0.3.0-rc.2**：`engines.dsh` 由 `>=0.2.3-alpha.3 <0.3.0` 改为 `^0.3.0-rc.2`（即 `>=0.3.0-rc.2 <0.4.0`；预发布版要落在
  `0.3.0` 这一 tuple 上带预发布比较符才认，单把上界改成 `<0.4.0` / `<0.4.0-0` 仍进不来 `0.3.0-rc.2`），本版起面向 0.3 线；
  `peerDependencies` 同步；`devDependencies` 与类型检查基准钉到 `0.3.0-rc.2`。逐字段核对确认编辑所依赖的宿主契约在 0.3.0 **未变**，落盘与提交路径无需改动：
  `SurfaceOp {op:'replace',startSeq,endSeq}`、`requestDraftInitialization`（`applied|preserved|blocked`）、
  `beginCommand` / `insertReference` / `canInsertReferences`、`registerSource` / `matchEnter` / `matchClaim` /
  `matchSpace`、`sessionProjections.register`、webServer `register({kind,auth})` + `peer.principal.kind==='owner'`、
  `chatNodeKey=${kind.length}:${kind}${id}`、以及 `ui-primitives` 的 `IconEditOutlineRegular` / chevron /
  `useClipboardCopy`——全部原样保留。

- 本插件上架到 npm 了（`@jie2gg/dsh-plugin-session-expand@0.0.1`）：装它不必再 clone 这个仓库，
  `dsh plugin --profile <name> add @jie2gg/dsh-plugin-session-expand` 就行，npm 那份自带构建好的 `lib/`，
  不用先跑 `pnpm run build`（实测到：按包名装只写进 `dependencies`，不会自动进 profile 的
  `dsh.profile.bundles`，所以还要在 DSH 插件页那一行上**启用**——按本地目录装才会顺手加进去）；
  开发时改代码仍旧走本地目录那条。
  顺带把发布要过的两道关写进 README（账号开 2FA 时只有 Automation 或勾了"绕过 2FA"的 token 发得动；
  scoped 包的那个 scope 必须先在 npm 上存在，`@jie2gg` 是先在网页上建好的免费 org）。

## 0.0.1 - 2026-12-11

首个版本：已发布到 npm（`@jie2gg/dsh-plugin-session-expand@0.0.1`，2026-12-11；registry 上这份 tarball 的
`dist.shasum` 与本地 `npm pack` 逐字节一致），并在 Git 打上 tag `session-expand@0.0.1`（一个仓库多个插件，
tag 带短名才不会撞）。
下面这一节把从骨架到本轮的全部改动一次列全：开头几段交代这几轮的主线，之后按 Fixed / Changed / Added 分类。

（这几步都围绕同一件事：编辑已经发出去的提问时，一切以 DSH 官方发送框为准。
  正文里的 `@` 文件引用在编辑时仍是宿主的文件名芯片；这条自带的**图片与文件**都会被搬进
  DSH 发送框自己的附件栏（同一个位置、同一副宿主卡片），只有真搬不进的才列在发送框上方那一排、
  逐件选择这次带不带。
  退出编辑那颗按钮也照发送框自己的东西来：整颗照宿主长在发送框左侧那颗**加号**（同尺寸、同底色），
  只是把加号转 45° 当 ✕、笔画描上宿主主题的错误色；落在模型选择框右侧、发送键紧贴的左边，
  两侧间距都是那一行自己的节奏 12px。
  这一轮还添了一件独立的事：会话「…」菜单里能**删掉不要的会话**——连带只带走它自己**派出去干活
  的子智能体会话**，从它**分叉**出去的会话（含 side 聊天）一律原样留着。这版 DSH 没有删除会话
  这个动词，所以定位只用宿主自己公开出来的产物位置、请求里从不带路径，收尾只用宿主公开的三个动词；
  而**还活在这台 DSH 进程里的会话要先送下台才动手**——宿主也没把"让一条活会话退场"交成公开动词
  （真机量过：产物当场删得掉、清单里那一行 15 秒后还在，就是个半态），所以这一步是**用户明确
  授权、只借一处**的宿主内部能力（存储条目上那个 `detach()`），借来的每一条都点名记进回执的
  `retired`；送不走仍然整单拒，界面上那句拒绝同时给出路（先归档，或等重启后再删）。
  删掉的若是这个窗口正看着的那条，界面还会跟着跳到一条新会话（用宿主自己那颗「新会话」的动词），
  删列表里别家会话则视图一步都不动。
  最后收掉了编辑被拒时那句提示的两个毛病：把**合法的空清单**说成非法、英文界面下也贴中文。
  命令侧十条拒绝现在有中英两份说法，界面上说的是你界面那种语言的那一句。
  这一轮又把参考形态搬过来一件新事：**设置页里多一节「会话管理」**——整台 DSH 的会话列在一处，
  能搜、能按归档状态筛、能就地归档或打开、能勾几条一起删；删除这件事**一行都没新写**，
  单条点的是菜单那一路同一个确认框与同一条路由，批量是逐条串行调它（各自 fail-closed、各自连带范围
  都还算得清，第一条删不动就停下来说清）。已定型的编辑与删除行为这轮一个字没改。
  离线 208 项、真机接口 89 项、真浏览器 162 项全绿（侧栏里挑得到旧会话时是 165 项），控制台零未捕获异常；
  （这几项到本轮末了又各自涨到 237 / 98 / 166，见下面那段。）
  等用户目视验收后再定版。）

（这一轮又治了一件老毛病：**输入 `/compact` 之后可以马上关浏览器**。原来这版 DSH 把这条命令挂在
  "发起它的那次浏览器请求"上，要等整趟压缩（含一次写摘要的模型调用）才回话 —— 于是关页或刷新会把
  这一趟当场取消：历史一条没压、写摘要那次调用的 token 白花，界面上还留一条写着"失败"的记录。
  插件在每个会话自己的作用域里顶掉那条 `/compact`，**但一行都不重写宿主的压缩实现**：登记遮蔽之前
  先抓住宿主自己那份定义，只把递给它的取消信号换成一份不会因为断连而 abort 的；命令本身当场收口，
  压缩留在 DSH 手里跑完，压掉多少条、省多少 token 仍由日志里的压缩事件说，界面那张卡照宿主的画法。
  过程里量出两条框架事实（都写进了代码地图）：压缩引擎被隔离在它自己的组里，组外的插件
  `ctx.get('compaction')` 恒为 undefined、`ctx.inject(['compaction'], 回调)` 的回调根本不跑；
  而从 `agent.ctx` 那一层登记命令，必须先 `agent.ctx.inject(['commands'], …)` 开一层注入，
  否则被 cordis 的闸门挡成 `cannot get property "commands" without inject`。两种情况都**不抛到外面、
  也不报 warn**，只是静默不生效 —— 所以这一层登记完还当场自查一次：`ctx.commands.find` 回来的那份
  `handler` 是不是我们那个函数**本身**（这份定义连说明带第一方身份都照抄宿主，文案层面已经分不出来）。
  **这一层的拒答只有三句，全是 DSH 自己的原话**：参数写错 → `Usage: /compact (no arguments)`
  （`packages/compaction/command-compact/src/index.ts:15`）；现在压不成 → 宿主的忙线原文（`:30`；
  "已经有一趟在压"、"这一轮还没收口"、"这台没装压缩"三种拦法共用它，谁拦的只写进日志）；
  宿主处理器抛了意外 → 抛出的原因原样贴（原因空白才退回忙线那句，因为 error 回执不许空 text）。
  DSH 在半秒内给出结论就把它的 `CommandResult` **整份原样转交**（连 `sourceEventSeq` 都不丢）。
  **插件自己的话只有一句**：要等模型的那一趟交回后台、命令当场收口时，回执带一句状态话
  「正在压缩上下文」（实测那一行就从宿主的兜底词「已完成」变成了这句），压完再自动换成宿主那句
  按界面语言画的「已压缩 N 条…」。为什么必须补这一句：回执不带 text 时卡片会退回宿主自己的兜底词
  「已完成」（`GenericCommandCard.tsx:18-27` 取 `t('command.done')`），它说的是命令收口了，
  读起来却像历史已经压完。为什么只补这一句、不多写：DSH 服务端**读不到界面语言**（整套代码里
  `accept-language` 零命中；语言偏好只有用户显式选过才写进 host user-settings，否则每个浏览器自己按
  `navigator.languages` 现算，`packages/client/locale/README.md:90`），命令出口又只有一句成品话会落进
  会话日志，而界面不翻译日志里的文本（`conversation-nodes/command.ts:50-69` 的 :67）——
  自写就得在语言之间挑一种，**不自写就不用挑**。中途加过的 `COMPACT_COPY`、`compactText()`、
  `COMPACT_ECHO_ZH`、`compactEchoText()` 与这条命令上的中英并列**全部删掉**：宿主自己回的那几句现在是
  纯原样转交，真机实测回执恰好是 `No compactable history yet.`，一个字都没被改写。命令说明与
  `definitionId` 仍逐字照抄 —— 补全菜单里那一行（标签、说明、图标）本来就是宿主按界面语言画的，
  中文别名 `/压缩` 也靠这个身份才在（真机对照过：不带这个身份时两样会一起丢，`/压缩` 会被当成普通消息
  发给模型）。两条要说清：中间那几十秒那一行是插件那一句状态话，它只写了一种语言（中文），
  换界面语言不会跟着变；宿主自己回的话（`No compactable history yet.` 这类）在非英文界面仍是英文。
  离线 236 项、真机接口 100 项、真浏览器 173 项全绿，控制台零未捕获异常。
  已定型的编辑、删除与设置页那三件事这轮一个字没改。等用户目视验收后再定版。）

（这一轮改的是**这条指令在菜单里的样子**：从前它裸着。DSH 的 `/` 菜单里，图标与本地化标题只有两种来路
  ——一方命令的 `definitionId`，或者一份**客户端贡献**（地道的 `/model`、`/file` 就是后者）；第三方登记进
  宿主目录的命令只能拿到 `name` 与服务端存好的那句成品说明（`ui-commands/src/client/presentation.ts:33-64`
  与 README.md:42），所以 `/edit-message` 那一行既没图标也没中文标题，跟旁边八行地道行摆在一起一眼看出来
  （逐行探过现场 DOM：那八行都带字形，只有我们和另一家插件的两行不带）。现在菜单里是一行
  「【编辑图标】编辑 edit 修改本会话中用户发送的消息」，中英界面各说各的——`label()` 与 `description()`
  每次开菜单都重读，语言一变下一句就对。选中它默认挑中**最后一条用户发送的消息**，走的正是那条提问行上
  「编辑」按钮**同一条** arm：正在生成要挡、框里已有内容先问一句、正在回看旧版先关掉、原附件联动、
  取消还回草稿，一件都没重写。
  代价说清楚：**宿主目录里那条命令撤掉了**（贡献不许与目录行同名，撞名是整个 `/` 菜单开不出来），
  编辑改由插件自己那条 `POST /session-expand/edit` 落盘，守门与已有的删除路由同一套（只认 POST、要登录、
  拒跨源、有界请求体）。语义一点没动——编辑的权威记录本来就是那条 `user/message` 替换事件
  （`surfaceOp:'replace'` + `sourceEventSeqs`），版本链、撤销、载入上一版全折自它；少的是宿主为每条命令
  都写的那对 `command/run`/`command/done` 留痕（那行本来就被我们点名收起，现在根本不产生），以及
  **编辑没改成时不再往日志里留一行**，改成发送框上当场说一句。顺带两件：宿主半区从此**只回码不回文案**，
  从前那句「中文 / English」并列的兜底写法连同界面里的整句反查一起退役（语言运行时只在浏览器半区），
  路由层新加的五个码（拒跨源、请求体不成形、附件不成形、会话不在、插件内部意外）都配了中英两份说法；
  **关掉浏览器不再等于取消这次编辑**（命令那层是拿发起它的那次请求的 signal 跑的，与压缩那次是同款毛病）。
  图片与文件的落库改成插件自己做（`ctx.attachments.saveImages`、`ctx.fileUploads.resolve`，两个方法都在
  宿主插件 API 目录里列着），字节原样送进存储，块序仍照宿主发送框口径「原附件 → 新附件 → 正文」。
  投影读数多带一条 `lastPrompt`（最后一条真人提问，正文取界面上当前显示那一版），那一行的开合与默认目标
  都由它定，所以 `stateVersion` 3→4。手敲那两种拼法都还认（`/edit {json}` 与旧拼法 `/edit-message {json}`），
  由插件自己的补全源兜。压缩那一层一个字没改。
  `lastPrompt` 报出去的是这条提问的**位置号**（它最初那条记录的序号），不是站在有效会话里那条替换记录的号：
  对话里每一行用户提问的身份就是位置号（版本清单按它键、行上新带的 `data-dshsession-seq` 也是它），
  行上那颗「编辑」按钮送出的 token 写作 `/编辑#8` —— 菜单里那一行选中后用同一个号，**两处显示的数字才一致**，
  回看停在旧版也不会突然换一个号；正文与"这次会退回几条"仍按最新那一版算（宿主半区 `planEdit` 两种号都认，
  沿 `latestCopy` 接到最新一版）。真机浏览器层就按这个序号点名"最后一条用户消息"，不靠 DOM 顺序捞
  （宿主会卸载视口外的行，实测按 `.last()` 去点会捞到早期那一条，看着像目标挑错了）。
  离线 261 项、真机接口 112 项、真浏览器 174 项全绿，控制台零未捕获异常。等用户目视验收后再定版。）

（这一轮按你的要求把**编辑的覆盖确认整个去掉**：从前在发送框里先写了一段话，再点消息行上的「编辑」
  或在菜单里采纳 `/edit`，会弹一句「发送框里已经有内容……要编辑就覆盖，想留着原文就取消」——这一步没道理，
  因为此刻框里那份正文正是要被换掉的对象，而你的来意本来就是"用那条提问覆盖它"。现在一步到位：那条提问
  直接换成发送框的正文，换之前先把它备份进 `draftBackups`（连附件与你自己贴的 `@` 引用芯片一起存），
  点红色 ✕ 退出编辑就原样还回来；只有真把这条编辑发出去，那段正文才算被替换掉。
  随之拆掉的是那台弹窗本身：`conversation.input.overlay` 这一格本插件**不再占用**——`OverwriteDialog`
  组件、`pendingOverwrite` 这份可观察源、`resolveOverwrite` 这个动词、六条 `overwrite*` 文案（中英各三份）、
  预览专用的三条样式（`-row`/`-label`/`-text`）与 `previewText` 全部删除；座位登记从五处变四处，
  会话级 store 从三份变两份，`client-props` 反过来钉住「不许再往宿主那个浮层座位挂编辑用的东西」，
  字号那条样式判据挪到仍在用的行上（时间、版本计数）。
  判据跟着换：离线渲染层把"先弹确认 → 取消不动 → 再点覆盖"三步并成"直接覆盖 + 取消还回原草稿"，
  真浏览器层新增一条**现场断言点完「编辑」后对话框数为 0**（哪天把确认加回来不会没人发现），
  截图改名 `browser-overwrite-direct.png`；顺手修掉删除那一段一条判据的竞态——侧栏清单是宿主
  异步刷新的，抢在刷新前数会把"还没刷"当成"没删掉"，现在先等那一行真消失再数。
  离线 260 项、真机接口 114 项、真浏览器 174 项全绿（产物依赖名单里那一格浮层座位换成 `commandUi`、
  `session-expand/edit` 与官方编辑字形三条），控制台零未捕获异常。
  压缩那一层与菜单里那行 `/edit` 这轮一个字没改。等用户目视验收后再定版。）

### Fixed

- 装上插件后「自己发送的消息」这一类气泡整体消失。原因：本插件接管宿主的用户消息行时，
  按「一个整体对象」去读座位注入的操作面，而宿主是把注入的成员**平铺**成组件属性
  （只有 `hooks` 舱会被绑定成 `use<名字>` 的选择器 hook）。属性取空 → 组件当场抛错 →
  宿主的座位保险丝把出错条目换成一个空占位，于是每条用户消息都只剩空壳；
  编辑弹层同理，所以「编辑」入口也出不来。现按宿主约定改成 `hooks: { draft }` → `useDraft()`，
  动词改用带前缀的名字（`openSessionEditor` 等），并补了两道离线检查：注入成员与组件取用的
  契约对账、以及用替身 React 把三个行状态与编辑器真的渲染一遍的冒烟检查。
- 切换到另一条消息编辑时，输入框焦点现在会跟过去（此前只在开/合变化时聚焦）。
- 用户行只订阅「这一行是不是正在编辑」，打开编辑器不再让会话里每条用户行都重渲染一次。
- 点「编辑」之后界面上没有反应：编辑器其实打开了，只是看不见。原因：我们把编辑器登记在宿主的
  `conversation.input.overlay` 座位上，而那个座位不是「输入框上方的一块位置」，是宿主给**自定位弹层**
  用的零高绝对定位锚（`packages/client/ui-conversation/src/client/skeleton/InputBar.module.css:134-140`
  写明条目要自己按 `bottom: 100% + gap` 定位，宿主的斜杠菜单就是这么做的，反馈弹窗还另走 body portal）。
  一个块级面板放进去，锚点高度 0、又排在输入区前面，于是被输入卡片自己的图层盖住：状态确实变了
  （按钮变禁用），但看不见也点不到。本轮按你定的形态改成**就地编辑**，这条依赖直接删掉。
- 点「编辑」之后**用户气泡全部消失**。根因：编辑框组件里取草稿写成了不带参数的 `useDraft()`，
  而宿主把条目 `hooks` 舱里的固定名源绑成 `use名字(selector, equal?)`，是把该参数直接交给
  `useSyncExternalStoreWithSelector` 调用的（`packages/client/ui-renderer/src/client/bind.ts:20-25`）——
  少一个参数就是 `selector is not a function`，整条座位条目被保险丝换成空占位，于是这一类气泡全没了。
  现在取整份草稿一律写 `useDraft((current) => current)`；离线的渲染替身也改成跟宿主一样挑剔
  （不给 selector 就当场抛），再加一条源码级检查盯这种空调用，避免只有浏览器里才暴露。
- 顶替宿主 keyed 座位靠的是注册顺序，没写 `priority`：同 key 同 priority 宿主会直接抛错，
  不同 priority 才算有意顶替且最低的那个才渲染（`packages/client/ui-slots/src/client/index.ts:815`
  与 `SlotCore.register` 的 1286-1292）。现在显式用 `priority: -1` 顶掉宿主的 0，宿主那份登记
  留在场上当兜底；这条改动的证据是浏览器控制台里那条 key 碰撞的报错。
- 我们重复声明了宿主拥有的子座位 `conversation.chat.user.before`（一个子座位只有一份声明权，
  同文件 1316-1321），后果是宿主自己的用户行登记注册失败：控制台常驻一条 error，插件停用时
  用户行连兜底渲染器都没有。现在不再声明，宿主保持完整；相应取舍见 README「关键设计约束」第 7 条。
- 就地编辑框里打 `/` 或 `@`，补全菜单离正在编辑的那条消息太远（用户实测反馈；真机量到差 466px：
  菜单停在底部输入卡片上方，气泡在页面顶上）。现在按当前几何把菜单**锚到这条消息上**：上沿与编辑框
  上沿对齐、左沿与宽度也对齐；编辑框贴近输入卡片、向下放不下时自动改成下沿对齐、向上展开。
  做法只有一条 CSS 规则（靠宿主自己的钩子 `[data-composer-card] [data-trigger-menu]` 定位）：
  不改宿主的 `position`、不搬 DOM 节点、不给宿主元素加属性 —— 菜单仍是输入卡片的后代，
  所以宿主"点外面就关闭"的判据、动画、内滚、面包屑、下钻都不受影响。
   焦点离开编辑框或关掉它时立即撤规则、摘掉 `scroll` / `resize` 监听：那时打 `/` 弹的是底部输入框
   自己的候选，位置回到宿主默认（实测核对过，无残留）。取舍：上沿对齐会盖住编辑框下方的
   「取消 / 发送」按钮，按 Esc 或点菜单外就让开（用户选定的形态）。
- 发送框里那颗红色取消按钮实测显示成了正文色（按钮 `rgb(15, 17, 21)`，而宿主错误色 token 是
  `rgb(236, 19, 19)`）。原因：宿主的官方 `Button` 用单类 `.button{color:…}` 定色
  （`ui-primitives/src/client/Button.module.css:2-16`），插件只写 `.dshsession-cancel` 是同一优先级，
  谁生效取决于样式表插入顺序，结果被宿主盖掉。现在写成 `button.dshsession-cancel`（多一个元素名，
  优先级高一级），顺序怎样都是红——不用 `!important`，也不去碰宿主的 CSS 模块哈希类名。
  验收跟着改成数字判定：按钮的 `color` 必须**等于**现场用 `var(--dsw-alias-state-error-primary)`
  探出来的那个色值，不再只看类名在不在。
- 编辑消息时，正文里的 `@` 文件引用在发送框里变成**一条长长的蓝色路径**（用户反馈的
  「附件会变成链接」）。实测两条路定位清楚：走附件栏的真附件（图片缩略图、文件卡片）在编辑前后都完好
  （替换记录里 `image`/`file` 块按 durable 引用原样带走，实测两版块形状一致）；出问题的是
  `@` 文件引用这条路 —— 它本来就是**正文里的一段 `@绝对路径` 文本**（宿主日志里 seq=8 与 seq=21
  的正文逐字节相同可以证明），而预填走的 `setDraft` 契约写明只写纯文本、会抹掉行内引用芯片
  （`ui-conversation/src/client/contract/input.ts:194-195`），于是宿主把它扫成文本引用形态
  （`input/editor/text-ref.ts:55-57` 的 `data-composer-text-ref`，`openable` 只给 `/` 开头的那种，
  看着像链接还点不动）。现在预填之后接着用宿主公开的 `insertReference(ref, span)`
  （`contract/input.ts:178-181`，门槛 `input/facade.ts:633-638`）把这些位置原地贴回芯片，
  编辑中与初次发送同一副样子（都是文件名芯片）。两处坑都实测过：宿主的 `TokenSpan` 用 detectText
  坐标、一枚芯片只算一个 U+FFFC（`input/editor/projection.ts:3-4`），跟 `InputState.draft`
  的剪贴板坐标**不是一套**，按 token 字面长度算就差了七格；多个引用必须从后往前贴，
  并每贴一枚重读一次 `draftRev` 过 CAS。只有宿主确认路径还在的引用才贴
  （问一次 `ctx.remote.workspaceFiles.stat`，判据照 `ui-reference/src/client/path-presence.ts:69-79`，
  目录与符号链接也算在）；认不出的保持文本引用形态，**贴与不贴都不改正文一个字**。

- 点「编辑」后，这条提问自带的**文件**（txt / pdf 这类非图片附件）仍列在发送框**外面**新长的一排里，
  跟初次发送不一致（用户反馈：「我想要的效果和初次发送时一致」）。上一轮只把图片交给了宿主的附件栏，
  文件留在外面，卡点是宿主没有「把已入库文件交回浏览器」的公开接口：`session/attachment` 的参数类型
  写死只收 `ImageAttachmentRef`（`api/session-controller/src/types.ts:337`，实现走
  `attachments.readImage`，`commands.ts:451-464`），`ctx.fileUploads` 只有上传方向的动词，
  也没有附件的 GET 路由。而宿主那个隐藏 `input[type=file]` 在**主会话下不限文件类型**
  （`InputBar.tsx:529`：只有子会话 continuable 时才限图片），通用文件也没有客户端体积与数量限制、
  选中即上传（`InputBar.tsx:245-279`）—— 也就是说**缺的只有字节**。于是插件在宿主半区用两项
  **公开的宿主能力**补这趟运输：`ctx.webServer.register` 登记一条只读 GET 路由
  `/session-expand/attachment`（`auth: 'required'`，处理器再要求 `peer.principal.kind === 'owner'`，
  写法照官方 `packages/host/open-in-app/src/index.ts:170-224`；权限口径与宿主自己读图片一致，
  `commands.ts:446-448` 注释写明不查会话历史），处理器用公开的 `ctx.attachments.readFileStream`
  分块读，由宿主在读取中校验摘要与字节数（`attachment-local/src/file-store.ts:60-66、142-183`），
  参数不合规就 400 且**不惊动存储**。浏览器拿到字节后走的仍是"用户选文件"那条宿主入口。
  现在图片与文件都长在发送框内部、同一副宿主卡片（图片是宿主的缩略图、文件是宿主的
  名字 + 体积卡片），**那一排只在真有东西搬不进时才出现**，正常情况下整排不渲染。
- 已经在编辑态里**再点一次「编辑」**（重复点同一条，或换一条接着编辑）会**吃掉正文开头几个字**
  （真浏览器实测：`/编辑#8 你只回答一个词：…` 第二次点完变成 `/编辑#8 个词：…`，掉了五个字，
  发出去就是少字的正文）。根因是坐标与写入时机两件事叠在一起：宿主的"换正文"要等 React 提交那一帧
  才落进发送框，插件却在这之前就用 `end = token.length` 去顶行首；那一刻行首还是**上一枚活芯片**，
  而宿主的 detect 坐标里一枚芯片只占一格（`input/editor/projection.ts:3-4`，与 `InputState.draft`
  的剪贴板坐标不是一套），于是 7 格里 1 格是旧芯片、1 格是分隔空格、剩下 5 格吃的是正文开头。
  现在改成**先照现场观测再动手**：行首已是我们的活芯片就什么都不做；行首确实是字面 token 才按字面
  长度顶；都不是就不抢不赌，按 `CHIP_SETTLE_DELAYS_MS` 有界地再看几轮。最后一关是把「正文一个字都
  不能少」当事后不变量核对：观测到的正文恰好是想要正文的一段后缀（"开头被吃掉"那个形状）才重写一次，
  用户自己改的正文一律不抢。**离线替身之前没抓到这条**，因为它把宿主的换正文实现成了同步生效 ——
  现在替身能按宿主口径延后一拍（开关 `initializationLandsLater`），并补了回归断言。

- 编辑被命令侧拒掉时那句提示有两个毛病，本轮一起收掉。
  一是**把合法写法说成非法**：`keepAttachments` 那条原先写「需要一串非空的附件 id」，可空清单 `[]`
  完全合法，意思就是"这次一个原附件都不带"。现在写成
  「"keepAttachments" 要写成附件 id 的数组：不写这个字段就原附件全部保留，写 [] 就一个都不带」，
  三种写法的意思都说全（那句里仍留着字段名，接口层就靠它在回执里认出是哪一条）。
  二是**这句只在宿主半区存了一份中文，英文界面下也贴中文**。原因不是漏翻，是宿主手上没有可依据的东西：
  命令结果只有 `kind` 与 `text` 两项、没有 code（`packages/interaction/commands/src/types.ts:34-41`），
  语言运行时又只在浏览器半区（`packages/client/locale/src/client/index.ts`），
  宿主半区读不到当前界面语言。现在命令出口回**中英并列那一句**（`src/edit.ts` 的 `REFUSAL_COPY` 两份文案
  加 `REFUSAL_JOIN`），界面再把整句认回字典键、只贴当前语言那一份：从界面上点「编辑」发出去的那一次
  永远是单语；只有自己在发送框里手敲 `/edit-message …` 时（那条路没有插件界面参与）才看到并列那一句，
  落进日志的也是它。两种表现都是有意的，文档里写明了。
  并列那一句在界面上会被宿主的命令行样式**按宽度省略号截断**（本轮截图实测：只显示到中文那半句），
  整句仍在会话记录里、删不掉；所以真机那条检查判的是整行文本，不判"两种语言一次看全"。
  顺带补这条检查网的洞：`keepAttachments` 的形状校验此前**只有真机接口层一条**在守，离线层零覆盖；
  而 `tests/edit.test.mjs` 那份手写码表漏了 `invalid_keep` 也照样绿。现在离线补了 10 条测试
  （七种畸形写法都拒、三种合法写法各按其意思收，界面显示、两份文案对案、并列整句认回各占几条），
  码表改成从 `EditRefusalCode` 的 union 现取，宿主半区与界面字典逐字一致另有对案钉住。

### Changed

- 插件短名与包名定为 `session-expand`（中文名「会话增强」，英文名 Session Expand）。原因：DSH 基础包
  已有一行编号 `session`，它就是你看到的「会话」功能的存储本体；插件行与它同名会把那一行顶掉，
  实测结果不是功能少了，而是装了插件的环境整个起不来（22 个插件等不到会话服务）。
  界面里显示的名字来自语言文件，与短名无关，仍按你指定的「会话增强」显示。
- 用户消息行的外观退回宿主官方口径。气泡本体一直是宿主自己画的（正文交回
  `conversation.chat.user.content` 工厂）；这一轮把插件自加的那一圈换掉：「编辑 / 复制」文字按钮改成
  宿主官方图标按钮 + 官方 Tooltip，状态胶囊改成官方 `Tag`（已替换 `info`、已回退 `quiet`），
  编辑器的两个按钮改成官方 `Button`（`primary` / `outline`），复制改成官方 `useClipboardCopy`，
  时间戳按官方日期感知规则显示（当天只有 `HH:mm`，跨年补年份），行间距与按钮尺寸照宿主官方行动条的
  口径复刻，并补上官方那条「后面还有用户消息时，操作条要悬停或聚焦才显形」的行为。
- 已回退的消息也保留官方的复制与时间（此前那一行只剩徽标）。
- 编辑形态：从「输入区上方的独立面板」改成「这条消息的气泡原地变成编辑框」。编辑框借宿主官方气泡
  外壳（`UserMessageBubble`），宽度铺满对话列（官方显示态那一列有 70% 上限，编辑态靠 `align-self: stretch`
  越过去才改得动），高度跟着内容长、到 40vh 封顶后内部滚动；下面一行说明 + 两个按钮：「取消」
  （官方 `outline`）与「发送」（官方 `primary`）。快捷键不变：Ctrl / Cmd + Enter 发送、Esc 取消，
  两个都拦住冒泡，免得被宿主全局快捷键抢走。座位登记从两处减到一处（只剩用户行）。
- 文案随形态调整：新增 `editorSend`（zh「发送」/ en「Send」），删掉编辑态下不再出现的 `editorTitle`、
  `editorClose`、`editing`（不留死文案）。主按钮从「保存并重新生成」改叫「发送」，**行为不变**
  （仍是替换原消息并重答），后果说明仍在按钮上方那行小字里写清楚。
- 回看改动的形态改成**版本切换器**（你实测后提的意见）：去掉「已替换」「已回退」徽标与「查看原消息」
  折叠块，改成行动条**时间左侧**的 `< 2/2 >`（当前第几版 / 共几版，第 1 版就是原文），箭头用宿主官方
  chevron 图标。选中哪一版，这一行就显示那一版正文，**下方对话同步切成那一版当时的内容**，其它分支的
  行不占位；默认停在最新版，此时画面里只剩当前有效会话，旧分支的问答不再混在中间。切换纯属"看"：
  不写日志、不改会话，模型看到的仍是最新版。
- 回看旧版时**不许发新消息**：走宿主官方的输入框阻挡接口 `ctx.conversation.blocks.set(sessionId,
  { reason })`（浏览器半区新增 `inject: ['conversation']`）；宿主收到阻挡后自己锁定输入框并把原因
  显示成占位文案，切回最新或卸载插件即撤销。原先设想的"发了新消息就自动跳回最新版"已弃用——
  那会让回看变成新旧混排，而且刚才那条真机验收证明：锁输入框就够了。
- 界面上不再出现那两行操作提示：编辑留下的「edit-message · 已替换这条提问…」命令行，
  以及唤醒模型的「已请求继续生成」回执行。两条记录**照旧写进日志**（不写就得改宿主），
  只是界面点名收起；插件卸载后两行照旧显示。取舍与依据见 README「关键设计约束」第 11 条。
- 编辑框的**发送快捷键改成宿主的口径**：以前是「Enter 换行、Ctrl / ⌘+Enter 发送」，现在按默认发送框那样
  「Enter 发送、Shift+Enter 换行、Ctrl / ⌘+Enter 也是发送」。改成这样是因为两者不一致会让人在编辑框里
  按 Enter 时预期落空（宿主全局都是 Enter 发）。想换行就多按一个 Shift。
- Esc 的含义分层：补全菜单开着时 Esc 只关菜单（编辑框不动），菜单没开时 Esc 才关编辑框 —— 与宿主
   composer 的 Esc 顺序一致。
- 编辑框的字号、行高与滚动上限改用宿主的输入框口径：`--dsh-content-font-size` 与
   `--dsh-content-font-delta`（跟随设置里的字号偏好）、`--dsh-composer-text-max-height`
   （宿主定在会话根上，= 336px；宿主的输入框与审批面板都读这一个），不再用插件自定的 40vh。
- 浏览器半区新注入两项宿主服务：`sessions`（取会话作用域与已加载事件窗口）与
  `inputTriggers`（宿主的 `/`、`@` 触发器引擎）；`dsh.client.inject` 同步声明
  `@deepseek-ai/dsh-api-session-controller` 与 `@deepseek-ai/dsh-client-ui-input-trigger`。
- **编辑形态换成"交给 DSH 官方发送框"**（用户提的新方向）：点「编辑」把这条提问送进宿主发送框，
  行首一枚宿主渲染的命令芯片 `/编辑#<记录序号>`（跟宿主 `/目标` 同一套 claim 机制；主干按界面语言
  显示，中文 `/编辑#8`、英文 `/edit#8`，两种写法都认），后面就是正文；
  在发送框里点发送才提交这次编辑。为什么必须有那枚芯片：宿主只在"行首是某个补全源的触发字符"时
  才把这行交给插件裁决（`ui-input-trigger/src/client/controller.ts:386-393`），而它的默认发言
  `session.prompt(content, mode, signal, requestId)` 不带 surfaceOp、也没有"这次是替换"的意图槽位
  （`packages/api/session-controller/src/client/sessions/session.ts:271-324`）——纯正文草稿拦不住
  "再发一条新消息"，只能事后改写日志并与宿主已启动的那一轮抢时间。
- 随这次搬家**删掉三套上一轮的实现**：气泡内的编辑框本体（含借官方 `UserMessageBubble` 外壳那套）、
  宿主补全引擎的事件转发（四个 `slash/input-*` 监听 + 从 `2 ** 31` 起步的修订号接力）、
  把补全菜单锚到这条消息上的整套（`menuAnchorRule`、`MENU_*` 口径、`menuOwners` 焦点接管、
  `style[data-dshsession-menu]`，以及全仓唯一那处 `!important`）。编辑器就是宿主发送框，
  输入手感、`/` 与 `@` 补全、附件、粘贴、↑↓ 召回、菜单位置全部自带，插件一行都没重写；
  浏览器半区从 1460 行降到 1310 行。
- 替换记录的内容块顺序改成**附件在前、正文在后**，照宿主发送框自己的口径
  （`ui-conversation/src/client/service.ts:307`），这样编辑出来的消息跟正常发出去的形状一致。
- 命令入参从按 `messageId` 定位改成按 `seq` 定位（`{"seq":12,"text":"…"}`）：芯片 token 里带的就是
  序号，刷新后插件不在场也认得这条编辑属于谁；`parseRequest` 仍兼容 `messageId`（人机直接敲命令时用）。
- 正在回看旧版时点「编辑」会先自动回到最新版再送进发送框：旧版会把发送框挡住（宿主的 blocks），
  而编辑替换的本来就是最新那一版。
- 文案键随形态换掉：删 `editorHint` / `editorHintLast` / `editorTurns` / `editorViewingOld` /
  `editorBusy` / `editorSend` / `editorCancel` / `editorEmpty` / `editorFailed`，新增 `cancelEdit`、
  `claimHint` 与 `claimHintPlain`、`tokenLabel` / `tokenDescription` / `menuSection`、
  `overwrite*` 五个、`sendBusy` / `editFailed` / `commandUnresolved`；中英各 24 键，逐条对账不留死文案。
- 投影 `stateVersion` 保持 3：折叠口径没动，只换了界面交互形态（改 `view` 不必升版本这条仍然成立）。
- **取消编辑那颗按钮：挪进「模型选择框右侧、发送键左侧」那一格，形态改成照宿主自己那颗加号**
  （用户三轮逐步定下来的：先要它挪位并与发送键同款红色实心，再指出现场两处观感不对——
  与发送键间距过大、笔画粗细与发送键不一致，最后定为"就用那颗加号、转 45°、底色跟加号一致、
  线条改红"）：
  座位不动，仍坐宿主的 `conversation.input.right`（它的声明就是"Compact controls before the composer
  submit action"，`contract/slots.ts:320-325`）。但宿主把这一行渲染成 right 在前、model 在后
  （`skeleton/InputBar.tsx:543-548`），**没有**"模型框之后"那个格子，而 model 与 activity 两份都是
  `single` 座位（抢了就把宿主的模型选择框挤掉），所以落位只写在插件自己的按钮上：`order: 1` 排到
  model 之后，再 `margin-right: -12px` 补掉一道 gap —— 现场量到那一行 `.trailing` 的 gap 是 12px
  （`InputBar.module.css:312-321`），而 `standardControls` 与发送键之间夹着一个**宽 0 的 activity 壳**
  （`InputBar.tsx:549-551` 那个 div 里永远挂着一个空 `data-slot` 锚，宿主自己那条
  `.activity:empty{display:none}` 因此不成立），两道 gap 叠起来实测 24px，就是用户看到的"间距过大"。
  **没有**去把那个壳 `display:none`：那会连宿主默认状态下"模型框 → 发送键"的间距一起改掉，
  等于动了宿主默认外观。能一条声明就够是因为座位外壳是 `display:contents`
  （`ui-renderer/src/client/scoped-slots.tsx:1357`），按钮本身就是那一行的弹性子项，宿主那一行又没人用
  `order` —— 不改宿主样式表、不给按钮塞内联样式。
  形状与底色照宿主那颗加号（`skeleton/InputBar.tsx:511-524` 用的 `.add`，样式在
  `InputBar.module.css:333-356`）：32px 圆钮、无边框、满圆角、底色 `--dsw-specific-selector`、
  悬停 `--dsw-alias-interactive-bg-hover-solid`、禁用 0.5；图标也用**同一枚官方字形**
  `IconPlusOutlineMedium`、同为 14 那个尺寸，只在插件样式里给它 `transform: rotate(45deg)` ——
  **加号转 45° 就是 ✕**，笔画颜色用宿主主题的错误色 `--dsw-alias-state-error-primary`（深色模式自己
  变档）。不写死色值、不自绘字形、不用 `!important`（压宿主官方 Button 的单类靠选择器多一个元素名）。
  为什么放弃上一稿的"发送键同款红色实心 + 官方叉叉"：官方 close 字形最粗只有 1.3px
  （`icons/artwork.ts:44-45` 那两档 regular 1 / medium 1.3），而发送键那颗箭头是宿主自己内联画的实心
  path（`InputBar.tsx:592-594`），把它的 SVG 栅格化数墨**实测 2px**；官方图标都经 sprite 渲染
  （`<svg><use href="#dsw-icon-…">`，`stroke-width` 挂在 symbol 根的表现属性上，见
  `ui-theme/src/client/icon-sprite.ts:14-23`），把四种写法各栅格化对比过：在外层 `<svg>` 上写
  `stroke-width: 3px`、甚至再加 `!important`，**都穿不过** `<use>` 的影子实例（只有改 symbol 自己才变）；
  而字形自带 `vector-effect="non-scaling-stroke"`，描边在任何缩放下都恒定，放大也不会变粗。
  两头都够不到"跟发送键一样粗的实心"，就退回宿主那一行里现成的另一档形态（加号那颗），转 45° 取 ✕。
  提示气泡补上 `portal`：宿主对发送框里每个座位都写明"fixed overlays must portal to the document
  body"（`contract/slots.ts:306-331`），它自己在这一行上的三处提示也都带
  （`InputBar.tsx:511`、`553`、`569`）。

### Added

- **手动压缩不再被"关掉浏览器"砍断**：输入 `/compact` 之后这条命令**最多只等 0.5 秒就收口**（真机：12ms 返回，
  而整趟压缩要 6 秒以上），这一趟由 DSH 在后台跑完 —— 中途关页、刷新页面、或换台设备看这条会话，
  都不会打断它。原来的毛病：这版 DSH 把命令处理器挂在"发起它的那次浏览器请求"上
  （那份 signal 的官方注释就是 "cancellation signal owned by the UI request"，
  `packages/interaction/commands/src/index.ts:356`；浏览器一关宿主就在 `res` 的 close 上 abort，
  `packages/host/webserver/src/index.ts:619-629`），而 `/compact` 要等整趟压缩（含一次写摘要的模型
  调用）才回话，于是断连那一刻**历史一条没压、写摘要那次调用的 token 白花**，界面上还留一条
  写着"失败"的命令留痕。
  做法是**顶掉而不重写**：在每一个会话自己的作用域里登记同名 `/compact` 顶掉全局那条
  （宿主命令表分层合并，"the nearest scope's entry wins a name"，`packages/core/scope/src/store.ts:201-217`），
  登记之前先用 `ctx.commands.find(agent, 'compact')` 抓住宿主那份定义，然后把**只换了取消信号**的
  调用参数原样交回它的处理器 —— 压哪一段、写哪些 `compaction/*` 事件、怎么落盘全是 DSH 自己的账，
  插件一行都没重写，界面那张压缩卡也没改一笔（它本来就按命令 id 折叠这些事件）。
  为什么不自己拿引擎：它被隔离在它自己的组里（`packages/bundle/web-app/presets/standard.patch.yml:69-81`
  写着 `isolate: { compaction: true }`），组外 `ctx.get('compaction')` 恒回 `undefined`、
  `ctx.inject(['compaction'], 回调)` 的回调根本不跑（真机量过）。登记要落进那一层还得先
  `agent.ctx.inject(['commands'], …)` 开一层注入，否则被 cordis 的闸门挡成
  `cannot get property "commands" without inject` —— 这两种失败都**不抛到外面也不报 warn**，
  只是静默不生效，所以登记完当场自查一次：`ctx.commands.find` 回的那一份，`handler` 是不是我们那个
  函数**本身**（宿主把 handler 原样存进 normalized 那份，`packages/interaction/commands/src/index.ts:210-224`），
  不是就 warn。不能比说明与身份 —— 那两处逐字照抄宿主那份（口径见下面「文案口径」）。
  行为差异两条要说清：**「关掉浏览器」从此不是取消手段**（要中止点「停止生成」或退出这条会话）；
  以及这条命令**只等一眼**（0.5 秒）：要等模型的那一趟交回后台、命令当场收口，回执带一句状态话
  「正在压缩上下文」—— 这是这一层**唯一一句插件自己的话**；不带它，那一行会退回宿主自己的兜底词
  「已完成」（实测如此），那句话说的是命令收口了，读起来却像历史已经压完。**压掉多少条仍由压缩事件
  自己说**：压完那一行自动换成宿主按界面语言画的「已压缩 N 条…」。
  半秒内就能定论的（例如这条会话压根没东西可压、或引擎深处报了忙线）把宿主那份 `CommandResult`
  **整份原样转交**（连它的 `sourceEventSeq` 都不丢），不拿一句后台承诺糊弄人 —— 这批结论都在模型调用
  **之前**给出，几十毫秒就有答案（实测回执恰好是 `No compactable history yet.`，一个字都没被改写）。
  还在压的时候再按一次**当场**拒（不排第二趟），这一轮还没收口时也一样当场拒，这台装配连 `/compact`
  都没有时（没装压缩那一组）本层一条都不顶、绝不凭空造一条只会报错的同名命令：这三种拦法共用 DSH
  原版的忙线句 `Compaction is unavailable because this process has an active compaction, or the agent
  is not idle.`（`:30`，原版就把这几种情况写进同一句），一字未改；到底是谁拦的写进 DSH 日志
  （`refuse(agent, 'no-host-compact' | 'already-running' | 'turn-open')`）。
  **文案口径：拒答三句全是宿主的原话，另加一句状态话。** ①参数写错 → `Usage: /compact (no arguments)`
  （`:15`）；②现在压不成 → 上面那句忙线原文；③宿主处理器抛了意外 → 抛出的原因原样贴（原因空白才退回②，
  因为 error 回执不许空 text）。状态话 `COMPACT_RUNNING_TEXT`「正在压缩上下文」用词跟着宿主自己的表
  （`message.compaction.running`：中文「正在压缩…」、英文「Compacting context…」，
  `packages/client/ui-chat/src/client/locale.ts:166` 与 `:395`）。除此之外一个字不加：宿主服务端
  **读不到界面语言**
  （整套 DSH 里 `accept-language` 零命中；语言偏好只有用户显式选过才写进 host user-settings，
  否则每个浏览器自己按 `navigator.languages` 现算，`packages/client/locale/README.md:90`），
  命令出口只有一句成品话会落进日志，界面又不翻译日志文本（`conversation-nodes/command.ts:50-69` 的 :67）
  —— 每多自写一句就得替它挑一种语言，所以只留这一句必要的。因此中途加过的 `COMPACT_COPY`、`compactText()`、
  `COMPACT_ECHO_ZH`、`compactEchoText()` 与这条命令上的中英并列**全部删掉**，`src/compact.ts` 只剩两个
  逐字抄来的常量 `HOST_USAGE_TEXT` / `HOST_NOT_NOW_TEXT` 加一句状态话。命令说明与第一方身份 `definitionId`
  （`:103-105`）仍逐字照抄：客户端按 `definitionId` 认第一方命令，补全菜单里那张本地化 face
  （标签、说明、图标，`packages/client/ui-commands/src/client/presentation.ts:57-64`）与中文别名 `/压缩`
  （`packages/interaction/commands/src/builtin.ts:43-48` 经
  `packages/client/ui-commands/src/client/resolution.ts:13`）都靠它 —— 真机对照过，遮蔽那份不带身份时
  这两样会**一起**丢掉：菜单里只剩我们自己的说明，`/压缩` 也不再被当成命令而是当普通消息发给模型。
  说明与身份既然与原版一模一样，真机层的"遮蔽在岗"就只能由行为钉：接口层钉"交给后台那一步回执恰好是
  「正在压缩上下文」、宿主自己给的定论就是它的原文"；浏览器层钉 `/压缩` 仍解析成 compact、拒词与原版
  一字不差，再加一条"按命令 id 点名那张卡，那一行写的是状态话，既不是「已完成」也还不是结果卡"。
  这是给当前这版 DSH 打的插件层补丁：没装本插件的人照旧会被断连砍断，宿主哪天自带"断开不取消"
  就该把这层撤掉。新增 `src/compact.ts` 与 `tests/compact.test.mjs`（28 项离线），
  接口层加 11 项真机核对、浏览器层加 10 项（含"压缩进行中把页面关掉重开"与"`/压缩` 别名仍被认成
  compact 这条第一方命令"）。
- **设置页里多了一节「会话管理」**（这一轮的主角）：坐在宿主设置壳的 `settings.section` 座位上
  （`id: 'session-expand.sessions'`、`order: 12`，导航排在「模型」之后、「插件」之前；
  内置条目占的位子是 account -10、general 0、models 10、plugins 15、remote-connection 25，
  出处 `packages/client/ui-settings/src/client/contract/slots.ts:67-88`）。
  这一节做成**一张会话台账**：标题下一句「搜索、筛选、归档或删除会话。」、一行工具、
  一整张卡片式表格，整节撑满设置的内容列且**只有表体滚动**（标题、工具行、"已选择 N 个"那行都钉住）。
  工具行是一枚搜索框加**两颗下拉**：左边那颗挑**工作区**（「全部工作区」+ 这份清单里真出现过的目录，
  按名字排；真有没挂目录的会话才多一档「未关联工作区」），右边那颗挑**状态**
  （全部会话 / 未归档 / 已归档）。两颗都用宿主自己的 `Menu`（`portal` 到 body——那一列本身会滚，
  就地画会被容器剪掉），trigger 是插件按宿主边框刻度描的一颗 32px 按钮，与搜索框排在同一条线上。
  **表格**是四列网格（`22px | minmax(0,1fr) | 66px | 112px`）：表头最左一格是原生全选 checkbox
  （勾了一部分时靠 ref 现场设 `indeterminate` 画半选，CSS 里没有属性写法），后三格是
  「会话标题 / 状态 / 操作」；每行两行文字（界面上看得见的名字 + `工作区名 · 2026-12-09`），
  状态那一格只写一个词并按宿主三档状态色上色（运行中 `state-success` / 未归档 `state-warn` /
  已归档 `label-tertiary`），操作只有「归档 / 取消归档」与「删除」两枚文字按钮
  （删除只在悬停时染 `state-error`，禁用时不染）。零件全部取自宿主通用组件包：`Input`、`Menu`、
  `Button`、`Modal`、`IconSearchOutlineRegular`、`IconChevronDownOutlineRegular`；颜色一律用宿主
  token（边框 `--dsw-alias-border-l2/-l3/-l4`、卡片与表头底 `--dsw-alias-bg-layer-1`、
  圆角 `--dsw-radius-md`、focus 环 `--dsw-focus-ring-*`，那两行的写法照宿主自己的
  `ui-primitives/src/client/ImageLightbox.module.css:54`），插件不自调色、也不用 `!important`。
  设置导航里那一行也照台账那一格给了**一枚宿主官方归档图标**：登记在宿主的 `settings.section.icon` 上
  （登记的 id 必须等于那一节的 id，对不上就不画；契约
  `packages/client/ui-settings/src/client/contract/slots.ts:81-88、177-183`），按钮、文字与选中态
  仍在宿主手里，插件只交字形、颜色跟着那一格走（`color: inherit`），不自己描一笔 svg。
- **归档一条正在跑的会话先问一句，并列出将被停的活**（用户点名的复刻项）：按「归档」时**不带**
  `stopActivity` 问宿主，宿主回 `workspace/session-active` 并点名那些活（类型
  `packages/api/workspace-controller/src/types.ts:38-46`；读法照宿主自己那一处
  `packages/client/ui-workspace/src/client/index.ts:445-452`），于是立起「要停止并归档这条会话吗？」
  的确认框（宿主 `Modal`，正文点名是哪条），把将被停的一行行列出来：进行中的回合、N 个运行中的子智能体、
  N 个后台任务、N 条定时提醒 —— `kind` 是各功能自己注册的（`turn` / `subagent` / `job` / `schedule`，
  见 `packages/core/agent/src/types.ts:22`、`packages/subagent/subagent/src/control-types.ts:122`、
  `packages/jobs/jobs/src/view.ts:22`、`packages/schedule/schedule/src/types.ts:619`），
  **插件不认识的种类也照数报出来**，绝不因为不认识就漏一项。点「停止并归档」才带 `stopActivity` 再问一次；
  点「取消」一次都不再调宿主动词，那条会话的活照旧跑着。批量归档更保守：**一条都不停**，
  运行中的只跳过，并报「已归档 N 条，M 条正在运行的已跳过。」
- **这一页的数据不自己拉第二份**：清单读宿主那份 `ctx.sessions.list`（`ids` / `byId` / `phase`，
  `packages/api/session-controller/src/client/sessions/service.ts:28-71`），工作目录名与归档状态读
  workspace 那份 store 的 `items` 与 `archivedSessionIds`（**软取** `ctx.get('workspaces')`：
  这份装配没挂上就只当没有归档条目、每条都退成"未关联工作区"，不做成硬依赖，也不绕去 `ctx.remote.*`
  自己拼调用）。两份都订阅变化，别的窗口删一条、归档一条，这里当场跟着变；读砸了的出路是那一格里
  明说的**重试**（`ctx.sessions.refresh()`）。搜索只匹配那一行看得见的名字（id 与工作目录不参与匹配）；
  读不出宿主清单时说「无法读取会话列表」——**读失败不当成"还在读"**（`catch` 里刻意把 pending 关掉），
  也不画一张空表当结论：确实没有是「暂无会话」，被筛空了是「没有匹配的会话」。
- **只有勾了东西才画批量**：「已选择 N 个」右边才会出现**归档已选**与**删除已选**两颗文字按钮——
  一个都没勾时按钮根本不画，也就点不出空操作；改一次搜索或换一档筛选会把勾选清掉
  （不许一不留删掉此刻已经看不见的行），表头那一格只作用这一屏看得见的行。批量归档同样**逐条**调
  宿主那个 `archiveSession(id, { stopActivity: true })`，已经归档的跳过（那是空操作，
  这时「归档已选」直接禁用）。这一节**不做"打开会话"**：行上只有状态与归档 / 删除，切会话仍走侧栏。
- **批量删除 = 逐条串行调既有那条路由**，刻意不给它新造批处理动词：一次点击就是一条
  `POST /session-expand/delete`，各自的 fail-closed、各自的连带范围、各自 `retired` 点名都保持算得清；
  上一条回执里被连带带走的（比如它派出去的子智能体会话）不再单独删一次，第一条被拒就停下，
  那一行问题上写「删成 N 条，停在「某条」：原因」，原因仍取自菜单那一路同一份拒绝文案
  （`deleteReason*`），面板不另起一套说法，旁边一颗 × 关得掉。勾选里被别的窗口删掉的行当场从勾选里剔掉；
  删成的那些**当场**从列表里消失（进 `mgmtHidden`，不等宿主清单刷新）。单条删除点的是
  `shell.overlay` 里那**同一个**确认框（标题、正文、被"还活着"挡下时那颗「先归档，再删一次」全共用），
  面板只多一个点名条数的批量框，删除那颗复用既有的 `dshsession-delete-action` 红。
- **列表照同一条边界过滤**：`origin === 'subagent'` 的会话不单列（删母会话时它们会被一起带走），
  分叉出去的会话是独立一行、不会被连带删——与会话菜单那一路同一个判据，改一处就得同时改几处
  （详见 README「关键设计约束」第 14、16 条）。
- **还没发过言的空白会话也不占一行**（用户实测指出的一处观感问题）：DSH 新建一条会话、还没发出
  消息时，宿主给它的是 `blank: true` 且没有 durable 标题，台账里那一行就只剩一行看不懂的
  工作目录名（现场就是 `default-workspace`）。现在这种行直接不进台账：判据用宿主自己清单里的
  `blank` 字段（`packages/api/session-controller/src/types.ts:145-159` 的条目形状），
  而且宿主本来就写明"筛选归消费方"——store 带着所有行，侧栏自己也只挑一条空白行显
  （`packages/api/session-controller/src/client/sessions/service.ts:44-51`，
  同目录 `lineage.ts:22-31` 那句 "lists hide blank sessions"）。**不是按名字长短筛**：
  名字是宿主 displayTitle 退出来的，不能当判据。等那条会话发出第一句话，`blank` 一变 false，
  它就自己出现在台账里，不用刷新；真要删一条没发言的空白会话，走侧栏那一行的「…」菜单。
  台账与清单的对账也因此能在真机上证死：面板行 id 集合 == 宿主 `session/list` 里
  `blank !== true && origin !== 'subagent'` 的那一集合（两条现场检查直接比集合）。
- **删除与归档在设置页同样成立**（真浏览器现场，那 33 条）：表格里列的是宿主清单里那几行、
  每行是"名字 + `工作区名 · 日期`"两行文字、状态一格写一个词并按
  `dshsession-mgmt-status-*` 三档上色、操作只有归档与删除两枚；搜索与清空、两颗下拉点开后是宿主自己的
  菜单（`role=menu` + `role=menuitem`，选项与 trigger 上的字都跟着选中项走）、表头那一格整批勾选与放开
  会带着计数行和批量按钮出现/消失，都当场生效；归档与取消归档**不用刷新**就变；勾两条一起删 →
  既有那条路由被点名两次（HTTP 层记的 `asked` 逐条对上）、两行**不等刷新**就从面板里走了、
  通知条报「已删除 2 条会话」、而这个窗口的视图一步没动；关掉设置页仍回到原来那条会话。
  两条现场事实记在这儿，免得下次又照错：宿主那颗 `Checkbox` 的可见文字在 `label` 的**另一个** span 里
  （`ui-primitives/src/client/Checkbox.tsx:28-36`），从 input 只往上走一层读到的是空串；
  按显示名排会话时 V8 的 `localeCompare` 走拼音序（丙 bǐng 在甲 jiǎ 之前），别按笔画猜顺序。


- **编辑被拒时那句说明跟着界面语言走**：命令侧十条拒绝各备好中英两份说法（`src/edit.ts` 的
  `REFUSAL_COPY`），界面上这十句也进了插件的中英文字典（两份各十键 `editReason*`），并多了一步
  `localizeRefusal`——把命令出口回的整句认回字典键（单句中文、单句英文、中英并列那一串都认），
  再说当前界面语言那一份。认不回来就原样贴，包括宿主把缺键当文案回传那一种：
  宁可贴一句外语，也不自己编一句没有的话。

- **连带删除只认"子智能体"这一条关系**（用户点名要的边界）：删一条会话会带走它自己，加上它**派出去
  干活的子智能体聊天**（宿主里标成 `subagent` 的那些）；从这条会话**分叉**出去的会话一律原样留着，
  side 聊天也算独立会话。判据照的是
  宿主自己的字段口径，不是我们猜的：普通分叉的抬头里连 `parentSession` 都不写（只写 `isSeeded: true`），
  `side` 分叉写了 `parentSession` 指回来源、`origin` 却是 `'side'`
  （`packages/api/session-controller/src/commands.ts:305-307`），而宿主那行注释写着「光有
  `parentSession` 不算子智能体，要看 `origin`」（`packages/core/session/src/types.ts:109-127`）。
  所以要 `origin === 'subagent'` **并且**父链能追到被删那条，两个条件缺一不可。
  两种分叉都去现场量过：**接口层**删掉母会话之后，普通分叉与 side 分叉都还在清单里、产物目录都在、
  状态照常读得出，回执里 `deleted` 只有母会话一条且 `subagents` 为空；**界面层**也量了一遍——
  侧栏里分叉是独立的一行（顺带记一条实测：宿主的「分叉会话」**不动当前视图**，所以分叉的身份只能
  从侧栏多出来的那一行认，拿"会话区根上的 id"当分叉 id 会当场认错靶子），删掉母会话只少一行、
  分叉那一行还在，点开它视图切得过去、发送框照常能用（`contenteditable=true`）。
  确认框的措辞按用户定下的口径改定（这一轮）：原先那句「记录、它名下的**子会话**都一起没了」里，"子会话"
  三个字容易被读成分叉；现在标题是**「要删除会话吗？」**、正文是**「此操作将永久删除该会话及其子智能体聊天。删除后无法恢复。」**
  （用户先给了"、其"的版本，之后自己把它改成"及其"，代码与测试都按后一版逐字钉住）；
  单独删子智能体会话时那句
  拒绝仍把两种关系分清：它是被派出去的（删主会话会一起带走），而分叉是独立会话、不会被一起删。
  同时把插件里全部中文称呼统一成宿主自己用的**「子智能体」**（先前写的是「子代理」，界面文案、
  详情页、README、代码地图、CHANGELOG 与测试名一共 31 处）——宿主的中文界面就是这么叫的
  （`packages/subagent/*/locale/zh.json`、`packages/client/ui-workspace/src/client/locales.ts`），
  同一台 DSH 里不该有两种说法；代码里判断用的字段仍是宿主的 `origin === 'subagent'`，没改名。

- **会话「…」菜单里能删掉不要的会话**（连带只带走它自己派出去的子智能体聊天，分叉不受影响），
  整条链只用宿主公开的能力，缺的那个动词写在代码里而不是假装它存在：
  - 缺接口是硬事实。存储抽象基类只有 `create` / `open` / `flush` / `stat` / `list`，**没有 remove**
    （`packages/session/session-persistence/src/index.ts:160-236`）；给人机界面那层只有
    `create` / `rename` / `fork` / `prompt` / `cancel` / `attachment` / `updateQueue`
    （`packages/api/session-controller/src/index.ts` 那份 `@Remote` 清单）；工作目录那层唯一的 `delete`
    是删**工作目录**（`packages/api/workspace-controller/src/index.ts:129`）；会话存储本体
    （`packages/core/session/src/index.ts:822-1221`）也没有退场动词——`enter()` 给的 `detach` 能力
    只交到创建它的那一方手里，条目表本身是私有字段。于是这一下只能插件自己做：
    宿主半区自登记一条 `POST /session-expand/delete`（守门：只认 POST、先同源再本人；
    真机上跨源的请求宿主的 webServer 会先一步挡掉，我们这层只是把原因说准）。
  - **路径从不来自请求**：浏览器只交一个会话 id；产物目录取自宿主后端自己算出来、
    并公开在快照里的 `location = { kind, path }`（`session-persistence/src/index.ts:62-67` 与
    `session-persistence-jsonl/src/index.ts:600、637`）。插件再核三件事才动手：`kind` 必须是 jsonl
    （SQLite 那种多个会话共用一个库文件的后端当场拒——删它等于砸掉所有会话）、日志文件名必须像
    `session.v<N>.jsonl[.zstd]`、**目录名必须就是这条会话自己的**（编码前后两种写法都认）；
    目录还得是真目录、不是符号链接。任何一条不合格就**一个字节都不删**。
  - 顺序是**先验后动**：先算出整棵删除树（母会话 + 它 `origin === 'subagent'` 的后代，
    先深后浅、根最后——普通**分叉**不带 `origin`，是独立会话，不会被一起吃掉），逐条验完路径，
    再请宿主停活（声明事件 `workspace/session-stop`；问活用 `workspace/session-activity`——
    宿主自己归档带 `stopActivity` 用的就是这一对），停不下来按 `busy` 整单拒，之后才动手删目录。
    收尾只用三个公开动词：从属主工作目录账本里 `detachSession(id)`
    （`packages/workspace/workspace/src/types.ts:142-150`，幂等、注释明确写着不碰会话自己的日志）、
    `unarchiveSession`、`unpinSession`（不在集合里就是空操作）。产物已经没了、只是收尾没做成的那些
    一律降级成 `warnings`——那时候再报"没删"只会更误导。删完还按公开的 `stat` 复查一眼，
  - **还活在这台进程里的会话要先送下台再删**（**用户已授权只借一处**宿主内部能力）。绕不开的理由是量出来的：
    本进程里活着（`ctx.sessions.get` 有值）的会话带着宿主的写句柄与那份内存副本，而产物**当场删得掉**
    （Windows 那把写锁是按路径命名的内核信号量，不拦读、搜、删目录，`session-persistence-jsonl/src/lease.ts:1-27`），
    条目却还在——真机试过只用宿主对 `Agent` 声明过的公开成员退场（`cancel` / `whenIdle` /
    `ctx.fiber.dispose`，`packages/core/agent/src/runtime-types.ts:191-221`）：条目没下去，产物没了、
    清单里那一行 15 秒后仍在，就是"看着删了、其实没删干净"的半态。而存储条目的 disposer 只在属主手里
    （`packages/core/session/src/index.ts:977-1009`，调它的是 agentLoop 的建场流程，
    `packages/core/agent-loop/src/index.ts:627`），`AgentHandle.dispose()` 的文档也写明那是属主的能力
    （`packages/core/agent/src/index.ts:158-173`）。于是借条目上那个宿主自己声明过的 `detach()`
    （`packages/core/session/src/index.ts:180-181`；条目表 `store` 是它的私有字段 :823）——实现只写在
    `src/index.ts` 的 `retire()` 那几行，借完立刻用公开的 `ctx.sessions.get(id)` 复查是否真的下去了，
    别的一处一律不摸（不改宿主的 Agent 表、不碰它的 scope）。顺序照宿主自己退场的路数：先停机器、
    再摘条目、最后才碰盘。借来的每一条都点名列进回执的 `retired`，不冒充公开能力的功劳。
    **送不走仍然整单拒**（`session-live`）：那是不留半态的守卫，不因授权而放宽；装配上连这一步都没给时
    拒得**更早**——排在验路径之后、请它停活之前，用户没删成的那一次连停手都不被搅动。
  - 真**送不走**（退场那一步失败）时，框里不是只丢一句拒绝：还多一颗「先归档，再删一次」——它是退场
    失败时的**兜底**，不是主路。归档走宿主公开的 `ctx.uiWorkspace.archiveSession(id,
    `{ stopActivity: true })`（它顺带把主视图从这条会话上收走 ——
    `packages/client/ui-workspace/src/client/navigation.ts:411-414`；插件不去碰那个私有的 `clearMain`，
    也不替用户另开一条会话），成功后**只重试一次**删除。**实测过才这么写**：只归档并不会让存储条目
    退场（本轮在接口层现场量过：只归档之后再删仍是 `session-live`、产物目录一点没动；退场成为主路之后
    那组检查已撤下，结论留在这里），所以那一步的结果通常是「归档成了、记录还在盘上」，通知条就照这么说，绝不冒充已删除——只有真删成才发
    `deleteDone`；连归档都没成时一次删除都不发，把宿主的拒绝原样留在框里（`role="alert"`）。
    为此浏览器半区多声明一个宿主服务 `uiWorkspace`，包声明里同步补上模块行
    `@deepseek-ai/dsh-client-ui-workspace`。
  - **删掉正看着的那条之后，界面跟着跳到一条新会话**：不再停在宿主自己那副"会话已移除"的锁定样子
    （发送框灰掉、写着「会话不可用」），而是接着按一次 DSH 那颗「新会话」——
    `ctx.uiWorkspace.startSession()`（`packages/client/ui-workspace/src/client/navigation.ts:366-397`：
    不带参数时它自己继承当前 / 最近的工作区，还会复用那条没发过言的空白会话，跟用户手动按键走同一条路）。
    跳不跳只认两件事实：按下菜单那一刻正看着哪条（`viewedSessionId()` 读宿主标在会话区根上的
    `data-conversation-session`，`ui-conversation/src/client/skeleton/ConversationContent.tsx:208`——
    本插件的样式一直就认这个钩子，用不着宿主的私有字段；之所以要**当场**记下，是因为删完视图就被收走，
    事后再问就来不及），以及宿主回执里那份真删掉的名单 `deleted`（被连带删掉的子智能体也在里面，
    所以看着子智能体删母会话同样会跳）。**删列表里别家会话时视图一步都不动**：正看着的那条与写到一半
    的草稿都不被顶走；读不到"正看着哪条"也一律不跳，`startSession` 被宿主拒绝时同样只留在原地，
    不把已经删成的事改口成失败。两种情形都在真浏览器里量过：删正看着的那条 → 那一行消失、会话区根上的
    id 换成一条新的、发送框当场 `contenteditable=true`；删另一条 → 前后是同一条 id、发送框照常能用。
    顺带修正一处总数判据（本轮自己撞出来的）：跳过去新建的那条空白会话**本身也是列表里的一行**，
    比总数要先把它排除，否则会把"删掉一条"误读成"没删干净"。
    为此新增渲染层 5 条（跳一次、不跳、被连带删的子智能体也算、读不到就不跳、宿主拒绝新建时仍说删成）
    与契约层 5 条静态钉（只调 `ui.startSession()`、判据看 `deleted.includes(mountedSessionId)`、
    按下菜单时就记 `mountedSessionId`、认的是宿主自己标的钩子、不许碰私有的 `clearMain`）。
    文案层再加 3 条：标题与正文**逐字**对账（改一个字就红）、界面里不许再出现「子代理」、
    字典每条值都不许含 `**`（宿主弹窗按纯文本渲染，星号会原样显示出来）。

  - 有意**不碰**两处宿主家当：附件对象存储（内容寻址、可能跨会话共享，宿主没给回收动词）与
    投影缓存 `session_projcache` 的行（同样没有删除动词；那些行按会话身份校验，留着只多占一点盘，
    不会把别的会话读错）。宿主的清单本来也不回收任何东西，插件不自作主张替它清。
  - 界面上没画一个新控件：那一行走宿主的菜单服务（`ctx.contextMenus.register`，`target: 'session'`，
    `order: 700` 排在宿主那颗「归档」（600，同组 `afterContent`）之后，分隔线与红色由宿主的
    `separatorBefore` / `danger` 给），图标挂在宿主给破坏性动作准备的 keyed 图标槽 `contextMenu.icon` 上，
    用宿主通用组件包里那枚官方 `IconTrashOutlineRegular`。点它只立起一次"待确认"，真正的确认框长在
    整帧浮层座位 `shell.overlay`——菜单点完就整个卸载，撑不住一个要比它活得更久的框
    （宿主自己的改名 / 归档确认框也是这么分的，`ui-workspace/src/client/index.ts:412-421`）。
    框用宿主的 `Modal`，那颗确认照宿主「删除工作目录」弹窗的口径：还是描边按钮、只把文字染成主题错误色
    （`rows/WorkspaceDialogs.tsx:115-139` 与 `rows/WorkspaceBrowser.module.css:594-609`），
    失败那行挂 `role="alert"`、进行中那行用次要色，初始焦点停在安全的「取消」上
    （宿主的 `data-modal-autofocus`）。删成之后走宿主菜单服务自己的通知条报一句，
    列表用公开的 `ctx.sessions.refresh()` 重拉；不自动切走视图、不替宿主搬家当。
    宿主自己那套 legacy 座位 `sidebar.workspaces.session.menu.item` 一律没碰，免得同一行出现两遍。
- 编辑已发送的用户消息：消息的行动条里有「编辑」图标入口，保存后新内容**替换**原消息，原消息之后的
  内容全部退出当前有效会话，模型从新内容重新回答。
- 编辑时的 `@` 文件 / 目录引用复原成宿主的引用芯片：贴之前先问一次宿主这条路径还在不在
  （`ctx.remote.workspaceFiles.stat`，服务路径 `'remote.workspaceFiles'` 已写进半区 `inject` 清单），
  判据与宿主自己渲染气泡时同一套。芯片挂回宿主 `@` 源自己（`source: 'reference'`），
  字段照宿主自己插引用的两处（拖文件进发送框、右键「加入对话」）抄，不发明接口也不 import
  未声明的包（宿主的 `user-text-rules` 只导出类型，提及语法在插件内按同口径实现一份）。
  草稿备份 `draftBackups` 多存一份 `occurrences`（宿主 `InputState.occurrences`）：取消编辑与卸载还
  草稿时，用户自己贴进去的引用芯片也按原位一起还原。
- **编辑阶段直接在宿主的发送框里管附件（图片与文件都算）**：点「编辑」后，这条提问自带的**每一件**
  附件都被搬进 DSH 发送框自己的附件栏，跟初次发送同一个位置、同一副宿主卡片（宿主的缩略图、
  上传进度、删除按钮）。搬之前先把字节取回浏览器，两条来源：图片走公开接口
  `binding.session.readAttachment`（`contract/session.ts:104-111`）；已入库文件没有公开取回接口，
  走本插件在宿主半区登记的那条只读路由（缘由见上面 Fixed 那一条）。之后交给宿主那个隐藏
  `input[type=file][multiple]`（`InputBar.tsx:525-533`）派发 `change` —— 也就是用户自己点 + 选文件
  那条路（`apply.ts:510-546` 的 `addFiles` → `createDrafts`），卡片、上传与删除全是宿主的，
  插件不画替代版本。交给宿主的 `File` 里图片带原 MIME、**文件刻意不带 MIME**：宿主的 `createDrafts`
  按 `isImageMediaType(file.type)` 分图片还是文件（`service.ts:335-337`），空 MIME 就走宿主那张
  通用文件卡片（只有名字与体积），而 durable 的文件块本来也只记名字与字节数
  （`FileAttachmentRef = {attachmentId, name, bytes}`，没有 mediaType）。附件按内容寻址
  （`attachment-local/src/store.ts:237`）存，所以不会因为搬一次多出一份。
- **只有真搬不进的才列在发送框上方那一排**（座位 `conversation.input.dock`，`contract/slots.ts:305`、
  渲染点 `ConversationContent.tsx:182`；格子 id `session-expand.attachments`、`order: 5` 排在宿主
  TodoDock 之后）：正常情况下这一排**整排不渲染**（图片与文件都已经在发送框里面了）。真出现时
  只显示**名字 + 扩展名 + 体积**，口径跟宿主的文件卡片一致
  （`ui-attachment/src/FileCard.tsx:33-38`：只有图片能预览），每件一个
  「这次不带它 / 这次带上它」开关；图样用宿主官方零件 `FileTypeIcon` / `fileExtension` /
  `fileSizeText`。预览地址仍只用宿主授权的 `ctx.uiConversation.imageUrl` / `peekImageUrl`
  （生命周期归宿主，插件不 revoke、不拼 `data:`），插件自己不画一份缩略图。
- **不做退化作图**：任何一件读不出字节、找不到那个文件入口、或那一刻宿主没受理插入时，
  插件什么都不画，那件仍会从替换记录里原样带上（`editPayload` 只把"确实交进栏里的"从记录里摘掉），
  并用宿主自己的通知条 `composer.notify('info', …)` 说明一句（文案键改成通用的 `stageSkipped`，
  原先只说图片的 `stageImageSkipped` 已并入）。不会出现"一半在宿主栏、一半在插件画的图"。
- 命令 JSON 新增可选字段 `keepAttachments: string[]`（缺省＝一律保留，兼容手敲命令与
  "没接管过任何东西"的入口：刷新恢复、菜单里贴标记）。给了清单就按 `attachmentId` 点名筛掉
  这次不带的原附件块，**顺序仍按原消息**，认不出 id 的块一律不动；形状不是非空字符串数组就
  明确拒绝（新增 `invalid_keep` 码与文案）。筛选在 `src/edit.ts:keptAttachments`。
- 编辑态 `editMode` 扩成 `{seq, owned, items, unstaged, dropped}`：`owned` 是这条自带的全部原附件 id
  （接管过就得送保留清单），`items` 是这些附件本体（按原消息里的顺序），`unstaged` 是**没能搬进
  宿主栏**的那些 id（那一排只列它们），`dropped` 是用户在那一排上关掉的那些。仍是纯视图状态，
  不写日志、不进投影读数；`stagedAttachments` 记"哪些已经交进宿主栏"（图片与文件都算），重新 arm
  先撤销上一次搬进去的草稿附件（不堆两份），取消与卸载也一并撤（`restoreBackup` 会先把栏里现在的
  附件摘干净再挂回备份那份）。浏览器半区 `inject` 清单新增 `'uiConversation'`（服务路径，不是模块行；
  缺声明会在装配期点名报错）。
- 新增 `src/attachment-route.ts`：那条只读路由本身——查询解析与逐项校验、只认 GET、只认本人连接、
  参数不合规 400 且不惊动存储、先拿到第一块才落响应头、开流之后失败只能断流、`content-length`
  照 durable 引用报、内容寻址所以 `cache-control: private, …, immutable`。注册点在 `src/index.ts`
  的一个 effect 里，随插件卸载回收；Host 半区 `inject` 因此新增 `'attachments'` 与 `'webServer'`
  两项（**改了宿主半区必须重启实例**）。
- **编辑标记的主干按界面语言显示**（用户提的形态）：中文界面是那枚 `/编辑#8` 芯片，英文界面仍是
  `/edit#8`。取值走宿主正规的语言字典（`ctx.locale.bind(NS)` 里的 `tokenBase` 键，中英各一份），
  字典取不到就退回 ASCII 主干，绝不把键名当主干写进草稿。**认**的时候几种主干都认
  （`EDIT_TOKEN_BASES` 由字典推出）：那段字写在草稿文本里，可能带着另一种语言刷新回来，也可能被
  复制粘贴过来，只认当前语言会把那次编辑当成一条普通新消息发出去。序号仍要求纯数字，形状不对照旧拒绝。

- 会话状态可读：被改过的消息在原位置显示当前生效的正文，并带一组 `< i/n >` 版本切换器；
  回看哪一版，下方对话就同步切成那一版当时进行的内容，其它分支的行不占位（默认停在最新版，
  画面只剩当前有效会话）。
- 有效口径随状态下发：当前有效会话的记录清单、有效提问轮数与已退出条数都由宿主侧推导后送给界面，
  上下文统计与模型实际收到的内容一致。
- 宿主命令 `/edit-message`：界面按钮与命令走同一个宿主操作，命令记录写进日志便于追溯。
- 卸载不留数据：本插件不在会话之外另存东西；卸载后已生效的替换继续有效，只是不再有编辑入口、
  版本切换器与回看时对输入框的阻挡。
- 运行期取宿主官方零件：浏览器半区向页面模块表 `require` `@deepseek-ai/dsh-client-ui-primitives/client`
  （宿主通用组件包，模块表基座成员）。依赖声明按仓库口径分成 peer 范围 + dev 钉版；取不到该模块时
  浏览器半区整体不激活，用户行退回宿主官方渲染，不会留下半套界面。
- 检查补强：渲染冒烟现在断言行里的零件确实来自宿主官方件（图标 / Tooltip / Tag / Button / 复制钩子），
  不再出现自绘文字按钮；CSS 只允许宿主公开变量三族（色板别名、圆角刻度、内容字号轴）；真机验收多查
  两项——模块表里有宿主通用组件包、构建产物按声明的说明符取它。
- 界面层验收脚本 `tests/live/browser-e2e.mjs`：用 Playwright 开真浏览器走一遍「选工作区 → 发问 →
  等回答 → 点编辑 → 编辑框出现 → 改正文 → 发送 → 版本切换器出现」，按实测像素判定编辑框是否铺满整行
  （编辑态 680px / 整行 680px；显示态官方气泡 256px），并要求控制台一条未捕获异常都没有；截图写进
  `artifacts/0.0.1/`。这一层是补的必备一环：上面两次事故（气泡全没、点了没反应）接口层都是绿的，
  只有浏览器里才暴露。
- 投影新增版本口径，`stateVersion` 升到 2（折叠字段变了，宿主按版本作废缓存）：折叠时记下宿主官方
  `turn/start` 事件的「序号 → 轮次」换算（`packages/core/session/src/types.ts:309`），读数新增
  `positions`：每个被编辑的位置给出各版正文、时间、所占的提问序号窗口与轮次集合。
- 隐藏别人家的行只用样式与宿主已有钩子（`[data-conversation-session]` + `data-chat-turn` +
  `data-chat-flow-kind` 白名单 + `data-chat-group-key`），且只收起"未选中版本占的轮次"；
  宿主的系统提示与继承历史永远不按类别隐藏；命令行也不按类别动（那会连别人的 `/goal`、
  `/compact` 一起吃掉），改走下面那条逐行点名。
- 逐行点名隐藏这两行：投影折叠时认出**本插件自己**产生的两条记录的业务身份 —— 成功的
  `edit-message` 命令 id（`command/run` 认领、`command/done` 判成功才收，失败那次留行当反馈），
  以及编辑之后、`turn/end` 之前出现的**第一条**空正文 `retry` 消息 id（这个时间窗之外的是用户
  按宿主「继续生成」发的，不算我们的，避免误藏）。读数新增 `quiet` 下发这两串 id。
- 界面按宿主挂在行上的身份键写点名规则：`data-chat-node-key`（`ui-chat/src/client/chat/ChatNodeSeat.tsx:167`），
  键算法 `${kind.length}:${kind}${id}` 取自宿主契约（`ui-conversation/src/client/contract/conversation.ts:338-340`），
  并仍用 `[data-conversation-session="<本会话>"]` 限定范围。踩过的坑：续跑回执行的 `data-chat-flow-kind`
  是 `turn-trigger`，行键前缀却是它所属定义的 `input-message`，与被编辑的提问行同前缀——
  所以必须按 id 点名，按类别藏会把提问气泡一起删掉。
- 投影新增点名口径，`stateVersion` 升到 3（折叠字段变了，宿主按版本作废缓存）：状态多出
  `openCommands` / `commandIds` / `wakeIds` / `wakeArmed` 四项，读数多出 `quiet` 一项。
- 检查补强：离线新增 7 条（点名记账 5 条 + 界面点名隐藏 1 条 + 宿主行键契约钉死 1 条，共 57 条）；
  真机接口层新增一条把 `quiet` 里的 id 与日志里的 `commandId` / 消息 id 逐条对账（共 20 项）；
  真浏览器层新增三条断言那两行「在 DOM 里但 `display: none`」且点名规则限定本会话（共 24 项）。
- 界面层验收扩到版本切换与输入框锁定：断言发送后出现 `2/2`、默认视图里旧分支回答不可见、切到 `1/2`
  后互换可见性、回看时 `contenteditable` 变成 false 且显示我们的原因文案、切回最新后解锁。
- **编辑框的输入功能与 DSH 默认发送框对齐**（不含输入框下方那排按钮与选择框）。宿主的富文本输入器
  长在 composer 内部、不从 `./client` 导出（`draft-editor.ts:67-102` 的注释就写明不跨插件边界），
  所以行为按宿主口径实现、出处逐条写进注释：Enter 发送 / Shift+Enter 换行 / Ctrl(Cmd)+Enter 发送、
  输入法组词中的 Enter 归输入法（`isComposing`、`keyCode 229`、合成结束后 10ms 尾巴三条判据照抄）、
  按住 Enter 不连发、↑ / ↓ 在光标位于正文末尾时召回历史提问（只能从空草稿开始浏览、草稿一改就结束、
  越过最新一条回到空草稿）、Apple 平台 Home / End 走视觉行首尾、粘贴只收纯文本。
  历史提问直接读宿主为这条会话保留的事件窗口（`ctx.sessions.binding(id).eventSource`），
  过滤口径照抄宿主：只认 `source.kind === 'user'`、跳过空正文、相邻重复折叠成一条。
- **编辑框里可以用宿主的 `/` 与 `@` 补全菜单**：候选、过滤、分组、高亮、菜单外观全是宿主的
  （插件只把「正文 + 光标 + 修订号」喂给 `ctx.inputTriggers.sessionOf(会话作用域)` 的
  `track` / `arbitrate` / `onSpace`，菜单仍由宿主画，位置由本插件锚到这条消息上，见上面那条修复）。
- **采纳的补全结果能回到编辑框**，靠的是宿主自己的修订护栏：控制器经四个 scoped bail 事件派发结果
  （`slash/input-insert-text` / `-insert-reference` / `-begin-command` / `-consume-token`），
  宿主 composer 只在"自己应用了"时才应答 true，而能否应用要看 `TokenSpan.draftRev`；
  插件喂进去的修订号从 `2 ** 31` 起步，宿主必然拒收，事件就接力到插件在同一作用域注册的监听。
  插件只对"自己发出去的修订号"认领，其余一律让位，绝不抢宿主输入框的补全。
- 实测确认的两条宿主口径（已写进文档）：`/` 采纳插入的是宿主**当前语言的命令拼法**（中文界面里
  `/g` 补出 `/目标`，后面自带一个参数分隔空格）；`@` 采纳插入的是宿主给的**绝对路径 mention**。
  两者都以字面文本进正文 —— 编辑框保存的是消息正文，行首 `/目标 …` 不会被当命令执行。
- 检查补强：离线新增 12 条（喂引擎与修订号偏移、四种候选结果接力写回、不是我们的修订号就让位、
  裁决顺序、Enter / 长按 / 输入法三种情形、合成尾巴、空格采纳、Esc 分层、历史召回两条完整路径、
  Apple Home / End、宿主服务与事件名不许自造），共 69 条全绿；真机接口层新增 4 项核对补全菜单的
  来路在页面模块表里且已被声明，共 24 项；真浏览器层新增 7 项实点宿主菜单（打 `/` 弹出、Esc 只关菜单、
  换查询重新武装、Enter 采纳落进编辑框且底部输入框草稿仍为空、打 `@` 列出工作区文件并采纳成
  绝对路径 mention、Shift+Enter 只换行），共 31 项，控制台零未捕获异常。
  菜单开着的画面另存 `browser-slash-menu.png` 与 `browser-at-menu.png`。
- 会话级样式写入抽成共用工具 `writeSessionStyle(标记, 会话 id, css)`：点名隐藏那一份
  （`style[data-dshsession-style]`）与新加的菜单锚定那一份（`style[data-dshsession-menu]`）
  各管各的生命周期，规则文本没变都不碰 DOM；插件卸载把两份一起扫走。
  锚定规则随开框、每次输入与光标移动、`scroll`（**捕获阶段**：会话区自己就是滚动容器）、
  `resize`、编辑框变高一起重算；高度上限沿用宿主自己的 `MAX_HEIGHT = 400` 与头部净空 84。
  宿主把 `max-height` 写在内联样式上，全仓仅此一处用 `!important` 压它（测试钉死，防滥用）。
- 检查补强（锚定这一轮）：离线新增 5 条（上沿对齐的实测数值、贴近卡片时自动翻成下沿对齐、
  量不到编辑框或卡片就不写规则、交还焦点与关框时撤规则并摘掉 scroll / resize、
  只用宿主已有钩子且 `!important` 只许一处），共 74 条全绿；真浏览器层新增 5 条几何与交还断言
  （菜单与编辑框对应边相差 ≤ 6px、左右同宽、整张在视口内、`@` 菜单同样贴着、
  关掉编辑框后底部输入框的菜单回到"卡片上沿 - 4"），共 36 项，控制台零未捕获异常；
  真机接口层 24 项不变。交还后的宿主默认位置另存 `browser-composer-menu.png`。
- **发送框里的取消按钮**：坐宿主的 `conversation.input.right`（宿主定义就是"发送动作之前的紧凑控件"），
  只在宿主的 claim 是我们那枚「编辑」芯片时渲染；官方 `Button`（`toolbar` / `sm`）+ 官方叉叉图标 +
  宿主主题错误色。点它退出编辑，并把编辑前那份草稿还回去：正文直接换，附件先逐枚 `removeAttachment`
  再挂回备份那批（宿主的"替换正文"只管正文与行内引用、不清附件，见 `contract/input.ts:255-265`），
  否则取消一次就多一份附件。删掉芯片同样算退出编辑（宿主相位退回 plain，按钮随之消失）。
- **覆盖确认弹窗**：坐 `conversation.input.overlay`，用宿主官方 `Modal`（`tone: 'warning'`，
  遮罩 / Esc / 焦点归还都归宿主），两段预览写清「要编辑的提问」与「将被替换的内容」，
  按钮只有「覆盖 / 取消」。判据走宿主自己的 `requestDraftInitialization(whenDraftExists: 'keep')`：
  `preserved` 就是框里已有内容、`blocked` 就是正在发送（只提示不进编辑态），插件不自造判据。
- **`/` 补全源登记**：`ctx.inputTriggers.registerSource`（`trigger: '/'`、唯一名 `session-expand.edit`、
  `order: 40` 排在官方各组之后），`candidates` / `onPick` / `matchSpace` / `matchEnter` / `matchClaim`
  共用一段 token 解析：只有正在编辑时列一行候选（芯片被删后还能从菜单里把标记贴回去）、
  别人的 `/goal …` 一律不抢、刷新后只凭 token 就能复原认领。
- **附件跟着这次编辑走**：命令定义声明 `input.attachments: true`，认领声明 `attachments: true`；
  宿主把发送框里的图片编成 base64、文件按上传回执序列化后交给 `claim.submit`，插件原样转给
  `/edit-message`，宿主 `admitCommandAttachments` 落成 durable 块再交给处理器
  （`packages/interaction/commands/src/index.ts:389-421`）写进替换记录。
  原消息自带的附件按 durable 引用原样保留，不重新上传。
- **检查补强（本轮）**：离线 74 → 90 项。渲染层的替身换成"按宿主口径行事的发送框"——`setDraft` 同步推进
  `draftRev` 并发布读数、`beginCommand` 认 CAS 与拼法、芯片被删就退回 plain（`machine.ts:99-104`），
  流程 17 条覆盖：进芯片、点亮那一行、非空先弹确认（取消不动草稿）、覆盖才写、取消还回正文与附件、
  删芯片即退出、菜单候选只在编辑中、裁决只认我们的 token、刷新只凭 token 复原、忙线与 blocked 只提示、
  接不上芯片仍能被 `matchEnter` 兜住、卸载只还在原稿。props 层 11 条钉住宿主座位名/标准件/token 口径，
  并反向钉住旧实现（textarea、`menuAnchorRule`、`revSeed`、`data-dshsession-menu`、`!important`）不再回来；
  copy 层改钉错误色 token 与字号变量；新增 `tests/command.test.mjs` 6 条钉命令登记形状
  （`input.attachments: true`、`recordInput: false`、附件与原附件合并、拒绝分支、投影单元形状）。
  真机接口层 24 → 40 项（带附件的命令被宿主接受、图片落成 durable 附件、块序附件在前、
  第二次编辑保住原图且不重传、版本清单多出第 3 版、点名两行都对得上、产物里新依赖齐旧残留空）。
  真浏览器层 36 → 42 项（芯片是宿主渲染的原子块、发送框正文是 token + 提问、红色 ✕ 在发送键左侧同一行、
  颜色等于宿主错误色 token、取消还回用户草稿、确认框两段预览与两个按钮且取消一字不动、覆盖才接管、
  编辑态下打 `@` 仍出宿主菜单且采纳后芯片还在、发送后痕迹全清、回看时点编辑自动回最新、
  编辑结束后底部输入框的 `/` 菜单停在宿主默认位置且锚定样式残留为 0）。
  截图新增 `browser-overwrite-dialog.png`、`browser-editing-composer.png`、
   `browser-at-menu-in-composer.png`、`browser-editing-typed.png`。

- **检查补强（这一轮：@ 引用在编辑时复原成芯片）**：离线 90 → 99 项。发送框替身升级成
  **同时管两套坐标**的模型（detect 里芯片算一格、剪贴板里展开成 clipboardText，芯片切不开），
  补上宿主的 `insertReference` / `canInsertReferences` 两条动词与 `workspaceFiles.stat` 应答
  （present / 不是普通文件 / 找不到 / 问不出结论 / 抛错五种，默认找不到，让每条测试自己点名）。
  新增 8 条流程检查：芯片显示文件名而非长路径、detect 前缀按一格算（钉死那七格的教训）、
  两处引用从后往前贴且每枚重读 rev、目录引用也算芯片（"不是普通文件"即存在）、路径没了就不贴、
  问不出结论不缓存（第二次问到答案就贴上）、用户抢先改正文就整批停手且一次都不调宿主插入、
  宿主不受理插入时不硬贴；取消与卸载两条把「用户自己的芯片也原样还原」钉住。props 层新增 1 条
  正向钉住 `composer.insertReference(` / `composer.canInsertReferences()` /
  `ctx.remote.workspaceFiles.stat(` 与 `CHIP_DETECT_WIDTH`、`source: 'reference'`，反向钉住
  不写宿主没有的动词、不 import 未声明的包。真机接口层 40 → 44 项（产物里有那三个入口、
  且找不到 `@deepseek-ai/dsh-client-ui-reference`）。真浏览器层 42 → 47 项（先钉气泡里
  `[data-ref-chip="file"]` 是文件名芯片这条基线，再验编辑时发送框里
  `[data-composer-chip="reference"]` 有文件名、不含反斜杠，`[data-composer-text-ref]` 归零，
  `/edit#序号` 与正文不受影响，取消后三者一起清零）；另修一处判据：「模型重新回答」要同时满足
  出现新词与不再"深度求索中"，只看前者会在这一轮还没收完时就放行（实测 49 秒那一轮导致分支显示
  两条检查抓不到答案）。诊断用的四条路线实测截图留在 `artifacts/0.0.1/diag-*.png`
  （附件栏路 2 张、`@` 引用路 4 张），是"定位为什么不改代码"那一轮的证据。

- **检查补强（这一轮：附件按宿主的发送框来管）**：离线 99 → 109 项。渲染层补了三样替身：
  宿主会话服务 `uiConversation`（可放地址、可断言"已经 peek 到就不再去问"）、宿主的
  `session.readAttachment`（`ctx.sessions.readable` 决定哪些 durable id 读得出字节，默认一个都不给，
  好让"读不出就不退化作图"那条路也能测）、宿主发送框那个隐藏文件入口（假 `input[type=file]`
  收到 `change` 就照宿主 intake 的做法把文件收进 `rails[]` 并往发送框加一个 `draft-<n>`），
  再加一个 Node 侧的 `DataTransfer` 替身。新增 9 条流程检查：图片交给宿主入口且名字与 MIME 一致、
  栏里有了就不再从记录里带（命令 JSON 逐字钉住）、进不去栏的 txt 才列在清单上（只有名字与体积、
  不画缩略图）、清单上关掉 txt 后 `keepAttachments` 变空、图片读不出字节时不退化作图且仍带上并用
  宿主通知条说明、在宿主栏里删掉就等于这次不带、重复 arm 先撤销上次搬进去的（栏里只留一份）、
  取消编辑把搬进去的一起撤掉、没接管过附件就不送 `keepAttachments`。props 层从"反向钉住不模拟
  选文件"改成**正向钉住**这条宿主入口（`new DataTransfer()`、`input[type="file"]`、
  `dispatchEvent(new Event('change'`、`readAttachment(item.ref)` 都必须在），反向只留真越界的
  （`createDrafts(`、`uiConversation.seedImageUrl`、`ctx.uiConversation.binding(`、抢宿主附件栏座位
  `conversation.input.attachments`），并把子组件之间的键（`attachment` / `loadUrl` / `peekUrl`）
  单独认下来，不混进"必须有宿主来源"那条账。
  真机接口层 44 → 53 项（三个新入口都在产物里，`keepAttachments` 那四条见上一条），并且改用公开
  接口 `session/cancel` 主动收掉当前轮：这个环境的模型有时会跑去用工具、一轮十几分钟，干等会把
  验收拖成半小时以上；参数要整包写成 `{request:{sessionId}}`，铺平会被网关判 `arguments-invalid`。
  真浏览器层 47 → 67 项：初次发送前图片与 txt 都在宿主附件栏里（txt 只有名字与体积）→ 发出去后
  气泡里两件都在当基线 → 没在编辑与还在问要不要覆盖时上方那一排不出现 → 点编辑后**图片搬进宿主
  发送框自己的附件栏**（宿主卡片带 `blob:` 缩略图与宿主自己的删除按钮）→ txt 列在那一排且状态是
  带上 → 那一排不重复列图片 → 开关可以来回改 → 重新 arm 后栏里仍只有一份 → 在宿主栏里点删除 →
  这次编辑发出后气泡里只剩 txt（`images: 0`）→ 编辑结束与再编辑同一条时那一排跟着这条消息的实际
  附件走。真机脚本自己也有两条教训：**外层 `catch` 不报失败会骗人**（一个名字在使用之后才定义，
  `ReferenceError` 被吞掉，汇总照样印"验收通过 45 项"；现在补一条「整条流程跑到底」），以及
  **判"当前分支在显示"不能死盯答案里那个词**（宿主会把已收口那一轮的过程行撤出 DOM，行上带着
  `hidden="until-found"` 与分页锚点），改成按 `data-chat-turn` 看轮次可见性加有没有可见助手内容。
  前面两轮那两条教训仍然生效：改完宿主半区必须重启被测实例（否则旧命令静默忽略 `keepAttachments`），
  以及替身 React 不展开函数组件、要看子组件画了什么就得自己调一次。
- **检查补强（这一轮：文件也搬进发送框内部）**：离线 109 → 123 项。新增
  `tests/attachment-route.test.mjs` 一条一路（11 条：只认 GET 且 405 带 `Allow`、非本人一律 403、
  四类参数问题各自 400 且**一次都不惊动存储**、超长查询串、把 `id`/`name`/`bytes` **原样**交回宿主
  存储并带上连接的取消信号、分块按序拼回原字节、零字节文件也算读成、第一块拿不到时改口 500、
  开流之后才失败只断掉响应不再补 JSON、客户端已取消不记 500）；`tests/command.test.mjs` 的假 `ctx`
  补上 `attachments` 与 `webServer` 两个面，钉住"宿主半区只登记这一条路由、`kind:'exact'` +
  `auth:'required'`、参数不全时 400 且不猜"。渲染层那批附件检查从 9 条改成 11 条，口径从
  "图片进栏、文件进清单"改成"两件都该在发送框里"；替身再加一套 `globalThis.fetch`
  （`fileBytes` 决定哪些 id 答 200，交回来的字节刻意是**一个大 buffer 上的视图**，用来逮
  "没截出正确那一段"的错），并钉死几处容易回退的细节：文件那个 `File` **不带 MIME**（否则宿主的
  `createDrafts` 就不把它当通用文件卡片）、两件都进栏后那一排整排不渲染、durable 引用里没带
  `bytes` 就压根不发那次 fetch、在宿主栏里点掉一件不算"搬不进"所以那一排不该冒出来。
  props 层同时正向钉住这条路由的两端（客户端 `ATTACHMENT_ROUTE` 与那次 fetch、三个 `params.set`，
  宿主半区的 `readFileStream` 与 `webServer.register`），反向新增"不许把宿主还没给的动词当存在"
  （`adoptAttachments`、`input.addAttachments([item`）与"不许绕过宿主的附件服务去摸它的存储目录"
  （`attachments/v1`、`node:fs`、`createReadStream`、`DSH_HOME`）。
  真机接口层 53 → 62 项，九条落在那条路由与产物上：没登录被 webServer 挡在外面（401）、
  登录了不给参数答 400、`id` 形状不对答 400 且原因里写着该长什么样（**文案里的引号会被 JSON
  转义成 `\"id\"`**，断言别按 `"id"` 找——第一次真机跑就红在这一条）、名字带 `../` 答 400、
  POST 答 405、形状对但对象不存在答 500 且不返回假字节、这条路由不会被当成 SPA 页面（不是 404）、
  产物里既要有 `session-expand/attachment` 又不能出现 `adoptAttachments(`。
  真浏览器层 67 → 76 项，最硬的一条是 HTTP 层的现场证据：脚本用 `page.on('response')` 记下对
  `/session-expand/attachment` 的每一次请求，断言三次都答 200（第一次 arm、取消后重新 arm、
  编辑完再编辑同一条）且一次都没失败；界面侧断言图片与 txt 都在宿主栏里（txt 是宿主那张
  名字 + 体积卡片）、两件都配着宿主自己的删除按钮、那一排**整排不出现**、
  在宿主栏里点掉图片后 txt 仍在。这一轮又印证两条：**改完宿主半区还是得重启实例**
  （那条路由与 `inject` 都在宿主半区，没重启就是 404，很容易被误判成"插件没登记上"）；
  以及用户的验收口径是"跟初次发送长在同一个地方"，只有浏览器层的 DOM 断言能证明这一点，
  数据侧全对也不算过。
- **检查补强（这一轮：修吃正文的 bug + 标记本地化）**：离线 123 → 126 项。先把替身修得**更像宿主**：
  `requestDraftInitialization` 增加 `initializationLandsLater` 开关，打开时写入晚一个宏任务才落地
  （宿主就是这一帧之后才改进 contenteditable 的）；语言替身改成 `bind(ns)` 返回跟着当前语言的函数，
  并把 `tokenBase` 回成真主干。新增 3 条流程检查：重复点「编辑」前后那一行**一模一样**（本 bug 的
  回归钉）、换一条接着编辑（写入延后落地）时新那条正文一字不少且芯片与编辑态都跟回来、中文界面显示
  `/编辑#8` 而英文界面下**中文主干的 token 照样认**（`/编辑#x` 仍因序号不纯数字被拒）。props 层新增
  一批钉：两种主干都在字典里、`editToken(seq, tokenBase())`、`EDIT_TOKEN_BASES.includes(value)` 的
  兜底、`composer.beginCommand(` 全仓**只许一处**出手、"行首已是我们的活芯片就 return"与"行首不是
  字面 token 就 return"两条观测判据、`CHIP_SETTLE_DELAYS_MS` 与那段后缀核对。真浏览器层 76 → 79 项：
  新增"这台实例是中文界面，标记就该显示 `/编辑#序号`"与"重复点「编辑」不吃正文（点前点后一模一样）"
  两条现场证据，其余芯片断言改成两种主干都认（`TOKEN_HEAD`）。真机接口层 62 项照旧全绿 ——
  **这一轮只改了浏览器半区，按 CODEMAP 的口径不用重启实例**（重新构建 + 刷新即可，这条规则被反过来
  验证了一次）。替身与真实宿主的两处差异这次都写进 CODEMAP：**写入时机**（同步 vs 晚一帧）与
  **坐标口径**（detect 里一格 vs 剪贴板里一串字）—— 凡是"往发送框里贴东西"的改动，替身必须在这两处
   跟宿主一致，否则离线全绿也照样漏真 bug。
- **检查补强（这一轮：取消那颗挪位、补 gap、形态改成"官方加号转 45° + 红笔画"）**：真浏览器层
  79 → 84 项，五条都落在现场量的数字上——取消那颗的 `left` 不小于宿主模型选择框那一段的 `right`
  （证明 `order` 真生效、没被宿主的行顺序压住）；**与发送键的间距 == 与模型框的间距**（实测都是 12px，
  改动前是 12 与 24 并排）；与宿主那颗加号**同尺寸同底色**（32×32、`rgb(245, 246, 247)`），
  且那个底色现场等于用 `var(--dsw-specific-selector)` 探出来的值（证明灰是宿主的、不是插件调的）；
  笔画颜色现场等于 `var(--dsw-alias-state-error-primary)`（`rgb(236, 19, 19)`）；
  字形 computed transform 反解出**正好 45°**（证明 ✕ 真的是那颗官方加号转过来的，不是换的图标）。
  模型框的位置取宿主给那个座位的地址 `[data-slot="conversation.input.model"]` 之下所有有盒子元素的
  **并集**——座位外壳是 `display:contents`，直接量它是个零；`box()` 因此还带上了 `height`。
  离线仍是 126 项，但钉得更紧：copy 层钉 `order: 1` + `margin-right: -12px` + 32px + 无边框满圆角 +
  底色与悬停两个宿主 token + `transform: rotate(45deg)`，并新增"插件样式表里不许出现 `!important`"
  （这条以前只在注释里说过）；CSS 变量白名单放行 `--dsw-specific-*`（宿主那颗加号的底色就在这一族）；
  render 层把那颗的字形断言改成"官方 `IconPlusOutlineMedium`、尺寸 14"，Tooltip 带 `portal`、
  组件不许用内联 `style`；props 层钉"不许去抢 model / activity 那两份 single 座位"，并把
  "官方件必须被用上"的匹配放宽到允许名字出现在 `h(…)` 参数位（附件开关是在三元里挑 ✕ / ✓）。
  替身不校验几何与配色，所以这几条只能在浏览器层证明——按用户的验收口径，界面形态必须在真机上看数字、
  并留一张截图。另外两处**一次性现场验证**没进回归（记在这儿免得以后被当成已钉住的账）：
  "CSS 改粗 sprite 图标穿不过 `<use>` 影子实例"与"发送键箭头实测墨宽 2px"都是当场栅格化量出来的，
  宿主哪天换了图标渲染方式就得重量。这一轮也只动了**浏览器半区与样式**（宿主半区一行没改，那条只读
  路由与 `inject` 都没碰），所以按 CODEMAP 的口径**不用重启实例**：重新构建 + 刷新页面就生效。

- **检查补强（这一轮：会话菜单里能删掉不要的会话）**：离线 126 → 177 项，真机接口 62 → 89 项，
  真浏览器 84 → 122 项（挑得到旧会话时 125 项）。
  新增 `tests/session-delete.test.mjs`（36 项）把"什么时候坚决不删"钉成可回归的账：守门先后
  （非 POST 吃 405 带 `Allow` → 先同源再本人，两条都不问引擎）、请求体只认一个形状合适的 id、
  服务层的拒绝回 200 而不是 HTTP 错误、引擎自己抛意外也收成一条拒绝（不让浏览器控制台冒 error）、
  整棵树只带走 `origin === 'subagent'` 且父链能到根的那些（**side 分叉带 `parentSession` 也不算**、
  普通分叉更不算、`parentSession` 串成环也不死循环）、活会话的三种现场各钉一条
  （没给退场能力时在停活之前就拒、给了且送得走就照删且点名 `retired`、给了但送不走仍然整单拒且不碰盘）、
  位置形状不对（不是 jsonl 后端、路径不绝对、日志名不像、目录名跟会话对不上、是符号链接）一律不碰盘、
  请了停活之后按有界窗口复查、仍忙就整单拒、删一半时说清已删与剩余、产物已没了之后收尾失败只降级成
  `warnings`、删完复查"又出现了"要点名。引擎现场那条**分叉不被连带删**还多问了三个动作：
  分叉的产物连 `lstat` 都没被验过、工作目录账本没替它摘、连"请它停手"都没被做过。
  props 层新增 6 条：菜单那一行只用宿主登记面（`target: 'session'`、`order: 700`、`afterContent` /
  `separatorBefore` / `danger`、图标走 keyed 槽）＋ 服务与模块行都声明齐；删除只交一个会话 id、
  路径不从界面来；退场那一步**只许借一处**（`retire` 单独成一步、只调条目上的 `detach`、借完用公开的
  `ctx.sessions.get` 复查、不许顺手改宿主的 Agent 表）；跨文件核对 `src/types.ts` 里每个 `DeleteCode`
  都有一句 `t('deleteReason…')`，漏一个码就红。copy 层新增硬断言：CSS 模板串里不许出现反引号
  （这一轮就踩了——注释里一个反引号把整段样式提前截断，浏览器里才炸），并钉住删除框那两行样式
  用的是宿主错误色 token。render 层新增 14 条：菜单行的注册形状、没有待确认时那一座位什么都不画、
  确认框用宿主 `Modal` 且焦点在「取消」、POST 的请求体只有 `sessionId`、删成才收框 + 刷新 + 通知、
  被拒 / 断线 / 回来的不是 JSON 都留着框且不刷新不通知，加上归档兜底那三条
  （`uiWorkspace.archiveSession(id, { stopActivity: true })` 之后只重试一次、只归档成时报
  `deleteArchivedOnly` 不发 `deleteDone`、连归档都没成就不打第二次删除）。
  真机接口层新增 27 项（删除那条路由与两种现场共 26 条），其中**六项是去盘上看现场**
  （`fs.existsSync` 直接核对产物目录，不信界面说法）：
  活会话**删得成**的现场——回执点名 `deleted` 与 `retired`（借来的那一步单独记档）、产物目录当场没了、
  清单里那一行真的走了、过 3 秒不复活、再读它的流水账宿主直接回 `session/not-found`（是真没了，
  不是只从列表里藏起来）、重复删回 `unknown-session`；**分叉现场 6 项**（先给这条会话分叉出普通分叉
  与 side 分叉各一条：`deleted` 只有一条且 `subagents` 为空、两条分叉都还在清单里且目录还在、
  被分叉那条照常读得出宿主状态、最后各自单独删得掉）；冷会话删完 `removedDirs ≥ 1`、目录当场没了、
  过 3 秒不复活、清单不再认得它、再删回 `unknown-session`，且本次验收的主会话还在。
  真浏览器层新增 38–41 项（冷删除那三条只在侧栏挑得到旧会话时跑，其余每次都跑）：
  菜单里那一行的字形读 `<use href>`（现场认出是官方
  `#dsw-icon-trash-outline-regular`）、文字色现场等于 `var(--dsw-alias-state-error-primary)`
  （`rgb(236, 19, 19)`）、在宿主最后一组里 top 比「归档」那行更大、前面有 `role="separator"`；
  确认框是 `role="dialog"` 且带宿主警示语气类、框里就是标题与正文那两句（那行「要删掉的会话」的
  点名提示按用户意见去掉，并有两条检查钉住它不许长回来：文案层不许再有 `deleteTarget` 键、
  渲染层与界面层都断言框里没有那一行）、两颗按钮、焦点在
  `data-modal-autofocus` 那颗上、点「取消」一次请求都不发；**删母会话而分叉原样留着**这一组 12 项
  （分叉在侧栏是多出来的一行独立行、宿主的分叉不动当前视图、母会话那一行走了而分叉那一行还在、
  总数只少 1、删除路由只被点名一次且只提母会话 id、点开分叉视图切得过去、发送框照常能用）；
  **删当前正开着的那条**当场删成：那一行真的从侧栏消失、路由只点名 id、宿主通知条报「已删除会话「…」」，
  而**界面跟着跳到一条新会话**（会话区根上的 id 换成一条新的、发送框当场 `contenteditable=true`）；
  接着删另一条时**前后 id 是同一条**（删别家不许动视图）。加跳转之前这里量到的是宿主自己那副
  "会话已移除"的锁定样子（`contenteditable=false`，从前只能从源码推断），现在它只在跳走前一闪而过。
  环境坑一并记下免得下次误判：侧栏会把旧会话折在「展开更多会话」那道水位后面
  （`data-row-key="overflow:<组>"`，宿主 `WorkspaceBrowser.tsx:629-649`），脚本得先把那个按钮点掉
  才挑得到靶子；一台进程里"冷会话"只有开机前就在盘上的那些，跑一轮用掉一条，界面层那条冷删除
  因此会**当场说明**"没有候选"而不是静默通过；HTTP 与浮层都有异步——`response` 事件比页面更新慢
  半拍、宿主的 `Modal` 有关闭动画、Toast 会自己收走，这三处都要**等到现场出现**再判（本轮就是这么
  从假失败里挖出来的）。这一轮**改了宿主半区**（新增一条自登记路由 + 两个可选服务按次取 + 退场那
  一步），所以实例必须重启才生效；不重启时接口层那几条会当场红。

- 插件骨架（起步那次记的）：`package.json` 契约、`cordis.patch.yml` 入口、双语展示元信息、图标、
  两套 tsconfig 与构建收尾脚本、manifest 契约检查脚本。
