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
- 点编辑后**这条提问被送进 DSH 官方发送框**：行首一枚宿主渲染的「编辑」芯片（就是宿主 `/目标`
  那套命令认领机制，token 形如 `/编辑#12`——**中文界面就是这几个字，英文界面是 `/edit#12`**，
  数字都是这条提问在会话里的记录序号；两种写法都认，换语言、刷新回来都认得），后面就是这条提问的正文。
  于是改正文、加图片文件、`/` 与 `@` 补全、输入法、粘贴、撤回全部用宿主发送框现成的能力，
  插件不再自己造一套编辑框。正在编辑的那条会把行上的「编辑」图标点亮，提示该往发送框看。
- 编辑模式下，**发送键左边、模型选择框右边多一颗红色 ✕**：形态整颗照宿主自己长在发送框左侧那颗
  **加号**——同一颗 32px 灰底圆钮（底色 `--dsw-specific-selector`、悬停换
  `--dsw-alias-interactive-bg-hover-solid`、禁用 0.5），连图标都用同一枚官方字形
  `IconPlusOutlineMedium`（也是 14 那个尺寸），只是把它**转 45°** 就当 ✕，笔画换成宿主主题的错误色
  token（`--dsw-alias-state-error-primary`）：不自配色、不自绘字形、也不改宿主一个字节。
  座位仍是宿主的 `conversation.input.right`（它的定义就是"Compact controls before the composer submit
  action"），但宿主把那一行渲染成 right 在前、model 在后，所以落位靠插件样式里的 `order` 与一道
  补掉的 gap，推导见「关键设计约束」。点它退出编辑，并把编辑前发送框里那份草稿（正文与附件）
  原样还回去。直接把那枚芯片删掉也算退出编辑。
  一个已知的取舍（宿主既有行为，不是本插件另定的）：这颗与模型选择框同处宿主那一行的"普通控件"组，
  组里被展开的是宿主的 `activity` 座位（`skeleton/InputBar.tsx:543-548`：`hidden={activity}`）时整组收起，
  环境里占用那个座位的是实验包「语音输入」（`packages/experimental/client-ui-voice-input`）那类控件，
  也就是说那种控件展开时这颗取消也一起收起，收起的那会儿照样可以直接删行首那枚芯片退出编辑。
- 发送框里**已经有正文时点「编辑」就直接换**（不再弹一句确认）：那份正文先进备份，
  点红色 ✕ 退出编辑就原样还回来（附件也一起还），一路发出去才算真的换掉。
  换法仍走宿主自己的 `requestDraftInitialization`：它回 `preserved` 就说明框里有正文（这时改按
  `clearPreviousDraft` 覆盖），回 `blocked` 就说明"此刻正在发送，不能换草稿"（提示一句，不进编辑态）。
- 在发送框里点发送 = 提交这次编辑：宿主把它认的这条 claim 交回插件，插件经
  `POST /session-expand/edit` 交给宿主半区那条写路由（界面动作与宿主操作只有一份实现）。
  成功由宿主自己清空发送框。编辑的权威记录就是那条 `user/message` 替换事件，日志里**不再有**
  `command/run` / `command/done` 那对命令留痕（从前它是登记成宿主命令时的必然产物；
  旧会话里已经躺着的那一行仍按第 11 条点名收起）。编辑没改成时宿主把失败原因显示成发送框上方的提示，
  草稿留着可改可重试。那句失败原因是**按你界面当前语言说的那一句**：那边只回一个码（语言运行时
  没有插件界面参与），界面上再把它整句认回来、只留当前语言那一份，见「关键设计约束」第 15 条。
- 用户在发送框里**新加的图片 / 文件会跟着这次编辑一起进去**：认领声明了 `attachments`，
  宿主把附件落库后交给命令，插件把它们与原消息自带的附件一并写进替换记录
  （块序照宿主发送框自己的口径：附件在前、正文在后）。原消息自带的附件一律原样保留（按 durable 引用，
  不重新上传）。
- 正文里的 **`@` 文件 / 目录引用在编辑时仍是宿主的文件名芯片**：预填走宿主的 `setDraft`，而契约里
  写明了它只写纯文本、会抹掉行内引用芯片（`contract/input.ts:194-195`），所以插件紧接着用宿主公开的
  `insertReference` 把这些位置原地贴回芯片，跟初次发送那一行长得一样，不再是一长条 `@绝对路径`
  （就是"附件变成了链接"那个观感）。只有宿主确认这条路径还在的引用才贴：问一次
  `ctx.remote.workspaceFiles.stat`，判据照宿主自己的 `path-presence.ts:69-79`（目录、符号链接也算在）；
  认不出的（会话标题、已经删掉的文件、引号没闭合的带空格目录）保持宿主那套文本引用形态。
  芯片的剪贴板文本就是原来那段 `@路径`，所以**贴与不贴都不改正文一个字**，发出去的消息与模型输入
  完全相同。取消编辑、以及卸载插件时还草稿，用户自己贴进去的引用芯片也按原位一起还原。
- **编辑阶段就在宿主的发送框里管理附件**：点编辑后，这条提问自带的**图片与文件都会被搬进 DSH
  发送框自己的附件栏**——同一个位置、同一副宿主卡片（宿主的缩略图、上传进度、删除按钮），
  跟初次发送一模一样。字节先取回浏览器（图片走公开接口 `binding.session.readAttachment`；
  已入库文件没有公开取回接口，就走本插件在宿主半区登记的那条只读鉴权路由
  `/session-expand/attachment`，里面用的是公开的 `ctx.attachments.readFileStream`），
  再交给宿主那个隐藏的 `input[type=file]`，让宿主自己的选文件流程接手
  （`addFiles` → `createDrafts`），插件不画一份替代。
  **只有搬不进栏的才列在发送框上方那一排**（宿主的 `conversation.input.dock`）：读不出字节、
  宿主这一刻没受理，才会出现在那里，只显示文件名与体积，每件一个「这次不带它」的开关。
  **不做退化作图**：搬不进也不在插件这边另画卡片，仍照 durable 引用从记录里带上，
  并用宿主自己的通知条说明一句。这次编辑最终带哪些附件 = 栏里现在有的 + 那一排上没被关掉的，
  写进替换记录时走命令 JSON 的 `keepAttachments`，所以同一件不会有两份。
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
  正在回看旧版时点编辑，会先自动回到最新版再送进发送框（编辑替换的本来就是最新那一版）。
- 回看旧版时**不许发新消息**：走宿主官方的输入框阻挡接口 `ctx.conversation.blocks.set(sessionId,
  { reason })`（`packages/client/ui-conversation/src/client/contract/composer-blocks.ts:10-17`）。
  阻挡生效时宿主自己把输入框锁住、并把原因显示成占位文案；切回最新版即解除，插件卸载也即解除。
- 行内的取消按钮、删除会话的确认框与复制都用宿主官方件（`Button`、`Modal`、官方图标、
  `useClipboardCopy`）。旧形态的「已替换 / 已回退」徽标与「查看原消息」折叠已取消：原文就是第 1 版，用箭头看。
  - 菜单里那行 `/edit` 也是这么来的：图标与本地化标题只有「一方命令的 `definitionId`」与
    「客户端贡献」两种来路（`ui-commands/src/client/presentation.ts:33-64`、README.md:42），
    第三方登记进宿主目录的命令只能显示 `name` 与服务端那句成品说明。所以这一行由浏览器注册，
    宿主目录里那条 `edit-message` 撤走 —— 选中它就编辑**最后一条**用户发送的消息。
- 界面上**不再出现**那两行操作提示：旧会话里「edit-message · 已替换这条提问…」的命令留痕行，
  以及「已请求继续生成」的续跑回执行。两条记录都留在日志里（不记就得改宿主），插件只把
  **自己产生的**那两条在界面上收起：别人的 `/goal`、`/compact` 留痕、用户自己按「继续生成」
  产生的回执都不受影响；编辑**没改成**时那一行命令留着当反馈。插件卸载，两行照旧出现。
- 输入功能不用对齐了：**编辑器就是 DSH 那个发送框**。Enter 发送、Shift+Enter 换行、输入法组词、
  按住不连发、↑ / ↓ 召回这条会话发过的提问、粘贴、图片文件、`/` 与 `@` 补全菜单及其位置，
  全是宿主发送框自带的行为，插件一行都没重写。上一版为了让气泡内编辑框像发送框而做的
  键位复刻、补全事件转发、把菜单锚到这条消息上那三套东西，都随编辑器搬家一起删掉了。
- **顺手能删掉不要的会话**：会话列表那一行的「…」菜单里多一行「删除会话」，图标用宿主官方那枚
  垃圾桶（挂在宿主给破坏性动作准备的 keyed 图标槽 `contextMenu.icon` 上），红色、分隔线、排在
  宿主自己那颗「归档」之后，全部由宿主的菜单服务给（`ctx.contextMenus.register`，
  `target: 'session'`），插件没画一个菜单、没调一份颜色。点它只立起一次「待确认」，
  确认框长在宿主整帧的浮层座位 `shell.overlay`（菜单点完就整个卸载，撑不住一个要比它活得更久的框），
  框用宿主的 `Modal`：确认那颗仍是描边按钮、只把文字染成主题错误色，进行中与失败那两行
  也是宿主那两档字号颜色，初始焦点停在安全的「取消」上——这套口径跟宿主自己那台「删除工作目录」
  弹窗一模一样。
- **删除是真删盘**：这条会话（连同它自己**派出去干活的子智能体会话**）在盘上的产物目录被拿走，
  并从属主工作目录的账本里摘掉、顺手清掉归档集与置顶集里的残留。删完不能还原。
  **连带范围只有这一种**：从这条会话**分叉**出去的会话不会被一起吃掉——普通分叉在宿主抬头里
  连 `parentSession` 都不写（只写 `isSeeded`），`side` 聊天虽然写了 `parentSession`、`origin` 却是
  `'side'`（`packages/api/session-controller/src/commands.ts:305-307`），两者都是独立会话。
  真机现场量过：删掉母会话之后两条分叉仍在清单里、产物目录仍在、照常能打开。
  为什么要插件自己做：这版 DSH **没有删除会话这个动词**——存储侧只有 create / open / flush /
  stat / list，人机接口侧只有归档 / 置顶 / 改名 / 分叉，唯一的 `delete` 是删工作目录。
  所以插件只用宿主公开给到的线索定位（`sessionPersistence` 快照里那份后端自己算出来的
  `location`），**路径从不来自请求**：浏览器只交一个会话 id。
- **正在用的会话也删得掉**：这条会话此刻还活在这台 DSH 的内存里（这个窗口正看着它，或者它今天
  被打开过），插件会先把它送下台再删。为什么非要"送下台"：产物目录当场删得掉，可宿主内存里那份
  还在，清单上这一行不会走，界面就成了「看着删了、其实没删干净」的半态——这是真机量出来的。
  而这版 DSH 没把"让一条活会话退场"交成一个公开动词，所以**用户已授权只借一处**宿主内部能力：
  存储条目上那个宿主自己声明过的 `detach()`（`packages/core/session/src/index.ts:180-181`）。
  借来的那几条**单独列进回执的 `retired`**，不冒充公开能力的功劳；送不走就**整单拒**，界面上给
  一句人话说明为什么、并给出路（先归档，或等 DSH 重启之后再删）——绝不留下半态。装配上连这一步
  都没给时拒得更早：连"请它停手"都不做，用户正在用的会话一次扰动都没有。其余拒绝同理：
  认不出这条会话、它是子智能体派出去的会话、存储后端是多个会话共用一个文件的那种、
  盘上位置对不上号、目录是符号链接、还有停不下来的活，全部**一个字节都不碰**就回话。
- **删掉正看着的那条，界面跟着跳到一条新会话**：不再停在宿主那副"会话已移除"的锁定样子（发送框灰掉、
  写着「会话不可用」），而是接着按一次 DSH 自己那颗「新会话」——`ctx.uiWorkspace.startSession()`
  （`packages/client/ui-workspace/src/client/navigation.ts:366-397`：不带参数时它自己继承当前 / 最近的
  工作区，还会复用那条没发过言的空白会话，与用户手动按键走同一条路）。跳不跳只看两件事实：按下菜单
  那一刻正看着哪条（读宿主标在会话区根上的 `data-conversation-session`，
  `ui-conversation/src/client/skeleton/ConversationContent.tsx:208`，本插件的样式一直就认这个钩子，
  用不着宿主的私有字段），以及宿主回执里那份真删掉的名单 `deleted`（被连带删掉的子智能体也在里面，
  所以看着子智能体删母会话同样会跳）。**删列表里别家会话时视图一步都不动**：你正看着的那条、
  写到一半的草稿都不会被顶走。读不到"正看着哪条"就一律不跳——宁可留在原地，不乱开新会话；
  `startSession` 被宿主拒绝时也只留在原地，不把已经删成的事改口成失败。
  真被"送不走"挡下时，框里再多一颗**「先归档，再删一次」**：归档走宿主自己的公开动词
  （`ctx.uiWorkspace.archiveSession(id, { stopActivity: true })`，它还顺带把主视图从这条会话上收走），
  归档之后立刻再试一次删。**这一步的结果按实测说**：只归档并不会让存储条目退场（现场量过：
  归档之后再删仍是 `session-live`、产物目录还在），所以它的价值是把那一行先从列表里收走；
  这时通知条说的是「已归档…记录还在盘上…重启之后再删一次就真的删掉了」，不冒充"已删除"。

- **设置页里另有一节「会话管理」**：宿主的设置壳把每一节投影成导航里的一行（座位
  `settings.section`，契约见 `packages/client/ui-settings/src/client/contract/slots.ts:67-88`），本插件那一节
  坐在 `id: 'session-expand.sessions'`、`order: 12`——紧跟「模型」(10)、排在「插件」(15) 之前，
  不与内置条目抢位。这一节长得像一张会话台账：标题下一句「搜索、筛选、归档或删除会话。」、
  一行工具、一整张卡片式表格，**只有表格体滚动**（标题、工具行与"已选择 N 个"那行都钉住）。
- **工具行是一枚搜索框加两颗下拉**：左边那颗挑**工作区**（「全部工作区」+ 这份清单里真出现过的工作目录，
  按名字排；真有没挂目录的会话才多一档「未关联工作区」），右边那颗挑**状态**
  （全部会话 / 未归档 / 已归档）。两颗都用宿主自己的 `Menu`（`portal` 到 body，不然会被滚动的容器剪掉），
  trigger 是插件按宿主边框刻度描的一颗 32px 按钮，与搜索框排在同一条线上。
  **表格里**：表头是「全选格 + 会话标题 / 状态 / 操作」四列网格（勾了一部分时那一格画成半选，
  原生 `indeterminate` 只能现场设，所以留一个 ref 回调）；每行两行文字（界面上看得见的名字 +
  `工作区名 · 2026-12-09`）、状态只写一个词并按宿主三档状态色上色（运行中 success / 未归档 warn /
  已归档 tertiary）、操作只有「归档 / 取消归档」与「删除」两枚文字按钮（删除悬停才染错误色）。
  零件全部取自 `@deepseek-ai/dsh-client-ui-primitives/client`（`Input`、`Menu`、`Button`、`Modal`、
  `IconSearchOutlineRegular`、`IconChevronDownOutlineRegular`），插件只排布与描自己那一层表格。
- **只有勾了东西才出批量**：「已选择 N 个」右边才会出现**归档已选**与**删除已选**两颗文字按钮
  ——一个都没勾时连按钮都不画，点不出空操作。改一档筛选或改一次搜索都会把勾选清掉
  （不许一不留删掉此刻已经看不见的会话）；表头那一格只作用**这一屏看得见的**行。
- **归档一条还在跑的会话会先问一句**：按「归档」时插件**不带** `stopActivity` 问宿主 —— 没在跑的一步就成；
  真在跑的宿主会拒成 `workspace/session-active`，并在 `details.activity` 里点名将被停的活
  （`packages/api/workspace-controller/src/types.ts:38-46`），于是立一个「要停止并归档这条会话吗？」的框，
  把那些活一条条列出来（进行中的回合 / N 个运行中的子智能体 / N 个后台任务 / N 条定时提醒；
  插件不认识的种类也照数报，不因为不认识就漏掉一项），点「停止并归档」才带 `stopActivity` 再问一次，
  点「取消」就一次都不再调宿主动词。批量归档更保守：**一条都不停**，只跳过运行中的，并报
  「已归档 N 条，M 条正在运行的已跳过。」活动清单的读法照宿主自己那一处
  （`packages/client/ui-workspace/src/client/index.ts:445-452`），插件不自己猜有哪些活。
- **这一节的数据不自己拉第二份**：清单读宿主那份 `ctx.sessions.list`（`ids` / `byId` / `phase`，
  出处 `packages/api/session-controller/src/client/sessions/service.ts:28-71`），工作目录名与归档状态读
  workspace 那份 store 的 `items` 与 `archivedSessionIds`（**软取** `ctx.get('workspaces')`：这份装配没挂上
  就只当没有归档条目、每条退成"未关联工作区"，不写成硬依赖，也不自己去拼 remote 调用）。
  两份都订了变化，所以别的窗口删一条、归档一条，这边当场跟着变。读不出清单时那一格说
  「无法读取会话列表」并给一颗**重试**，不挂着"正在载入"糊弄人；确实没有是「暂无会话」，
  被筛空了是「没有匹配的会话」。搜索只匹配那一行看得见的名字——界面上显示什么就搜什么，
  不去匹配藏起来的 id 与工作目录。列表仍然**不列子智能体派出去的会话**（与菜单那一路同一条边界），
  也**不列还没发过言的空白会话**（那是 DSH 留着的新会话草稿位，没标题可显，只会变成一行看不懂的
  工作目录名；判据是宿主条目自己的 `blank`，它写明"筛选归消费方"）。
  否则会出现"列表里删不掉、菜单里它又已经没了"两种说法。
- **批量删除 = 逐条串行调既有那条路由**：一次点击就是一条 `POST /session-expand/delete`，
  各自的 fail-closed、各自的连带范围、各自 `retired` 点名都还算得清；不给它新造批处理语义。
  第一条被拒就停下，那一行问题上写「删成 N 条，停在「某条」：原因」，那句原因用的还是菜单那一路
  同一份拒绝文案（`deleteReason*`），面板不另起一套说法；旁边一颗 × 关得掉。上一条的连带已经带走的
  （比如它派出去的子智能体会话）不再单独删一次；删成的行**当场**从列表里消失，不等宿主刷新。
  批量归档同样逐条调宿主那个 `archiveSession(id, { stopActivity: true })`，已经归档的不再点一次。
  删的都是别家会话时这个窗口的视图一步都不动；勾到了正看着那条也照既有规则跳到一条新会话。
  单条删除点起来的是**同一个确认框**（`shell.overlay` 那一个，标题、正文、那颗「先归档，再删一次」
  的出路全都一样），面板里只多一个点名条数的批量框（同样用宿主 `Modal`，删除那颗复用既有的红）。

- **手动压缩不再被"关掉浏览器"砍断**：输入 `/compact` 之后这条命令**当场就收口**，压缩交给 DSH
  在后台跑完 —— 中途关页、刷新、或换台设备看这条会话，都不会把这一趟打断。
  为什么要插件来改：这版 DSH 把命令处理器跟**发起它的那次浏览器请求**绑在一起（那份 signal 的官方
  注释就是 "cancellation signal owned by the UI request"，`packages/interaction/commands/src/index.ts:356`；
  浏览器一关，宿主就在 `res` 的 close 事件上 abort，`packages/host/webserver/src/index.ts:619-629`），
  而宿主那条 `/compact` 要等整趟压缩（含一次摘要模型调用）才返回，于是断连那一刻
  **历史一条没压、摘要那次模型调用的 token 白花**，界面上还留一条写着"失败"的留痕。
  对照着看就更清楚：发消息只做受理就返回（`packages/api/session-controller/src/commands.ts:343-398`），
  正文生成从来不怕断连；上下文压力下的自动压缩也在宿主循环里跑 —— 只有手动这一条挂在连接上。
  插件的做法只有三步：①在这个会话自己的**作用域**里重新登记同名 `/compact`，顶掉全局那条
  （宿主的命令表是分层合并的，"the nearest scope's entry wins a name"，
  `packages/core/scope/src/store.ts:201-217`）；②**登记的还是宿主那份实现**，只是把递给它的
  取消信号换成一份不会因为断连而 abort 的 —— 压哪一段、写哪些事件、怎么落盘全是宿主自己的账，
  插件一行都没重写（为什么不能插件自己压：压缩引擎被 DSH 关在它自己的隔离组里，
  `packages/bundle/web-app/presets/standard.patch.yml:69-81` 写着 `isolate: { compaction: true }`，
  组外的插件 `ctx.get('compaction')` 与 `ctx.inject(['compaction'], …)` 都拿不到，真机量过）；
  ③处理器**只等一眼**（0.5 秒）：半秒内能定论的照 DSH 原话当场回（"这条会话没东西可压"就是这种），
  要等模型的这一趟就此交回后台、命令当场收口 —— 既不能死等（那就是原毛病：命令占着连接几十秒，
  一关页就被宿主那场赛跑写成一条假 error），也不能完全不等（那会把"压根没得压"糊弄成"已交给后台"）。
  还剩一个窄缝要认：**关掉页面正好落在这半秒里**时，宿主那场赛跑仍会把这条留痕写成 error ——
  但那一趟照样压完（真机实测过这种一次），界面上那张压缩卡显示的是真实结果，没有半态。
  **界面一行都没改**：压缩的过程与结果照旧由日志里的 `compaction/start / summary / end` 说话，
   宿主那张压缩卡本来就按命令 id 折叠它们
   （`packages/client/ui-chat/src/client/conversation-nodes/command.ts:166-208`），
   所以回来看到的是这一次真压掉了多少条、省了多少 token。
   **拒答只有三句，全是 DSH 自己的话**（宿主那条命令的拒答本来也只有这三种）：
   ① 参数写错 → 宿主的 `Usage: /compact (no arguments)`（`packages/compaction/command-compact/src/index.ts:15`）；
   ② 现在压不成 → 宿主的忙线原话（同文件 `:30`，它本来就把"已经有一趟在压"和"这个 Agent 不空闲"
   写进同一句，所以三种拦法共用这一句，区别只写进日志）；③ 宿主处理器抛了意外 → 抛出的原因原样贴。
   宿主在半秒内给出结论的，把它的 `CommandResult` **整份原样转交**（连它的 `text` 与 `sourceEventSeq`
   都不动，一个字不加）。**插件自己的话只有一句**：要等模型的那一趟交回宿主后台、命令当场收口时，
   回执带一句状态话 `COMPACT_RUNNING_TEXT` =「正在压缩上下文」。为什么非要有这一句：回执不带 text 时
   卡片会退回宿主自己的兜底词「已完成」（`GenericCommandCard.tsx:18-27` 取 `t('command.done')`），
   那句本意是"这条命令办完了"，读起来却像"历史已经压完了"。用词跟着宿主自己那张表
   （`message.compaction.running` 中文「正在压缩…」、英文「Compacting context…」，`locale.ts:166` 与 `:395`）；
   等替换记录落地，卡片会自己换成宿主按界面语言画好的「已压缩 N 条历史记录（约 M tokens）」，
   所以这一行只在中间那几十秒有效，不会留下一句说错的话。
   **为什么只写这一句、不再多写**：宿主服务端读不到界面语言（整套 DSH 里 `accept-language` 零命中；语言偏好
   只有用户显式选过才写进 host user-settings，否则每个浏览器自己按 `navigator.languages` 现算，
   `packages/client/locale/README.md:90`），命令出口又只有一句成品话
   （`packages/interaction/commands/src/types.ts:34-41`），而界面又不翻译日志里的文本
   （`conversation-nodes/command.ts:50-69` 的 :67 就是原样贴）—— 每多自写一句就得替它选一种语言，
   所以只补这一句必要的话，其余一律交给宿主的账。
   命令说明与第一方身份 `definitionId` 仍逐字照抄（`:103-105`）：客户端按 `definitionId` 认第一方命令，
   补全菜单里那张本地化 face（标签、说明、图标）与中文别名 `/压缩` 都靠它
   （`packages/interaction/commands/src/builtin.ts:4-30` 与 `:43-48`、
   `packages/client/ui-commands/src/client/presentation.ts:57-64`），漏了这个身份这两样会一起丢掉；
   而菜单那一行的中文本来就是宿主按界面语言画的，我们一个字都不用替它翻译。
   字面既然与原版再也分不出来，"遮蔽到底有没有上岗"就只能比**处理器函数身份**当场自查，
   真机层则由"交给后台那一步回执是那句状态话、而宿主自己回的那句是它的原文"来钉住。
   两条要说清的代价：①「关掉浏览器」从此**不是**取消手段，想中止就点「停止生成」
   （宿主会 abort 这个维护任务，`packages/core/agent/src/runtime-types.ts:228`）或退出这条会话；
   ②宿主的原话（"No compactable history yet." 这类）在非英文界面仍是英文，因为它不翻译日志文本；
   插件那一句状态话也一样只写了一种语言（这次是中文），换界面语言不会跟着变。
   另外这是**给当前这版 DSH 打的插件层补丁**：没装本插件的人照旧会被断连砍断，宿主哪天自带
   "断开不取消"这一项就该把这层撤掉。这台装配连 `/compact` 都没有时（没装压缩那一组）
   插件**一条都不顶**，绝不凭空造一条只会报错的同名命令。

## 环境要求

- DSH `^0.3.0-rc.2`（`engines.dsh` 是唯一的兼容性判据）；已在 **0.3.0-rc.2** 上适配与验证（此前在 0.2.3-alpha.3 上开发，本版起面向 0.3 线）。注意 SemVer 预发布规则：`^0.3.0-rc.2` 即 `>=0.3.0-rc.2 <0.4.0`——比较符带上了 `0.3.0` 这一 tuple 的预发布，才认 `0.3.0-rc.2`；只把上界写成 `<0.4.0` 或 `<0.4.0-0` 仍进不来 0.3.x 预发布。
- Node 22+（跟随宿主运行时；本包不单独声明 `engines.node`）。
- 只有 Web 界面有效：界面半区依赖 DSH 的浏览器模块表与会话区座位。
- 宿主提供的包按 `peerDependencies` 声明、按 `devDependencies` 钉版本做类型检查；
  `zod` 随包发布（投影单元的状态与读数模式要用它）。
- 运行期只从宿主取两样：Host 半区 import `@deepseek-ai/dsh-llm`（消息构造），浏览器半区向页面
  模块表 `require` `@deepseek-ai/dsh-client-ui-primitives/client`（官方图标、Tooltip、Tag、Button、
  复制钩子）。它是宿主通用组件包、也是模块表基座成员（`packages/client/web/src/platform.ts:12-19`）；
  取不到时浏览器半区整体不激活，用户行退回宿主官方渲染，不会留下半套界面。
- 编辑这条流程**依赖宿主 web 客户端装着这几件**：`@deepseek-ai/dsh-client-ui-conversation`
  （发送框控制面 `ctx.conversation.input`、`conversation.input.right` / `.overlay` 座位、输入框阻挡、
  引用芯片的 `insertReference`）、
  `@deepseek-ai/dsh-client-ui-input-trigger`（补全与命令认领通道 `ctx.inputTriggers`）、
  `@deepseek-ai/dsh-client-ui-commands`（`/` 的候选）、`@deepseek-ai/dsh-client-ui-reference`
  （`@` 文件引用的候选与芯片外观），外加 `@deepseek-ai/dsh-api-session-controller`（取会话作用域），
  以及宿主 Remote 的 `workspaceFiles`（问一条路径还在不在）。编辑的提交走插件自己那条
  `POST /session-expand/edit`，不再跑宿主命令（`remote.commands` 已经不在依赖清单里）。
  两条声明机制不同，都要写全：要 **import** 的包进 `dsh.client.inject`（四行：`ui-chat`、`ui-locale`、
  `api-session-controller`、`ui-input-trigger`；`ui-conversation` 随 `ui-chat` 一起进模块表，
  `ui-commands` / `ui-reference` 是宿主自带的客户端插件，本插件不 import 它们）；要**用的服务**进
  浏览器半区的 `inject` 清单（`'slots'`、`'locale'`、`'remote'`、`'remote.commands'`、
  `'remote.workspaceFiles'`、`'conversation'`、`'sessions'`、`'inputTriggers'`）。
  清单里少一项服务，宿主在装配期就直接点名报错，不会静默少功能；只缺 `/`、`@` 的候选来源时退化成
  "菜单少一项、引用不贴芯片"，编辑、发送、回看照常。真机验收会逐条核对页面模块表里确实有那些行，
  也会核对产物里确实用到了这些入口。
- 附件搬运还依赖 **Host 半区的两项宿主能力**：`ctx.webServer`（登记那条只读路由
  `/session-expand/attachment`）与 `ctx.attachments`（读已入库文件的字节，读取中由宿主校验摘要与
  字节数）。两项都已写进 `src/index.ts` 的 `inject`，少一项装配期直接抛错。这条路由只存在于
  `dsh web` 这类带浏览器 HTTP 载体的组合里，纯 CLI 会话没有界面也不需要它；它只认本人连接、只认 GET。
  改了宿主半区（`inject`、命令、折叠、这条路由）必须**重启实例**才生效；只改浏览器半区
  重新构建 + 刷新页面就够（见 CODEMAP 的「修改影响范围」）。
- 测试期额外用 `@deepseek-ai/dsh-session`、`@deepseek-ai/dsh-llm` 的**真宿主对象**做离线集成校验
  （只进 `devDependencies`，不进用户安装）。

## 安装

已经上架 npm（`@jie2gg/dsh-plugin-session-expand`，当前 `0.0.1`），两条路都行：

- **从 npm 装**：`dsh plugin --profile <name> add @jie2gg/dsh-plugin-session-expand`，然后到 DSH 的
  **插件**页在本插件那一行上**启用**、刷新页面即生效（那条 CLI 就是把参数原样转给 pnpm，所以包名直接
  有效；实测按包名装只会进 `dependencies`，不会自动写进 profile 的 `dsh.profile.bundles`——按本地目录
  装才会顺手加进去，所以这一步得点一下）。npm 那份产物自带构建好的 `lib/`，不用先 `pnpm run build`。
- **从本地目录装**（开发时改代码要的是这条）：见仓库根 [README.md](../README.md) 的「Quick Start」——
  本目录 `pnpm install && pnpm run build`，然后在 DSH 插件页「添加插件」填本目录绝对路径
  （或 `dsh plugin --profile <name> add ./session-expand`）。装完在对应行上启用，刷新页面即生效。
  `lib/` 不入库：按本地目录或 git 地址装之前**必须先构建**，否则到手缺 `lib/` 会加载失败。

发布这件事有两道关（`0.0.1` 这次实测换来的，写下来免得下次再撞）：账号开了 2FA 时，网页登录换来的
那种 token 发不动，会被 403 挡回「需要二次验证，或带 bypass 2FA 的 granular token」——要用 **Automation**
类型的 token，或勾上 **Bypass two-factor authentication** 的 granular token；另外 scoped 包的那个 scope
必须**先在 npm 上存在**，`@jie2gg` 是先在 npmjs.com 建好的同名免费 org（免费 org 发公开包够用；
org 只能在网页上建，token 打那几条建 org 的 REST 入口一律回 404）。

## 使用

见 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)（DSH 插件详情页显示的就是它）。要点：只能改**自己发送的
普通提问的文字**；正在生成回复、有排队消息、以及已经「已回退」的消息都不答应编辑。
删会话有两个入口，用的是同一套实现：会话「…」菜单里那行「删除会话」，以及**设置页里那一节
「会话管理」**（整台 DSH 的会话列在一处：按名字搜、按归档状态筛、就地归档或打开、勾几条一起删；
批量是逐条串行调那条路由，第一条删不动就停下来说清）。

## 开发

```sh
pnpm install
pnpm run check          # 两套 tsconfig 类型检查 + scripts/check-manifest.mjs 契约检查
pnpm run build          # clean → tsc(host) → tsc(client) → finalize-client（核验经典脚本形状）
pnpm test               # build 之后 node --test tests/*.test.mjs（离线，不起 DSH、不碰浏览器）
```

真机验收（需要一份正在运行的 DSH；会真发几次模型请求，不在离线门禁里）：

```sh
node tests/live/api-e2e.mjs --url "http://127.0.0.1:<端口>/?token=…"
```

`--url` 用那份 DSH 启动时打印的「dsh web: http://…?token=…」整行。脚本走的是界面那条路的**同一份接口形状**：
新建一条会话 → 发问 → 用 `{sessionId, args:"{\"seq\":…,\"text\":\"…}"}` 加一张内联 base64 图片
POST 给 `/session-expand/edit`（就是发送框里那颗「编辑」芯片提交时发的东西）→ 回退 → 重新回答 →
追问 → 再编辑一次不带附件。核对项包括：插件是否把请求里的附件落成 durable 附件（图片入库、
文件按上传凭据取回）、替换记录的块序（附件在前、正文在后）、
第二次编辑不重新上传仍保住原图、版本清单多出第 3 版、读数点名要收起的那两行身份与日志逐条对得上，
以及发送框流程的来路（`ui-conversation`、`input-trigger`、`session-controller`）确实在页面模块表里、
本插件把该声明的都写进了 `dsh.client.inject`、产物里既有新流程要的几处宿主依赖也没有旧气泡编辑器的残留。
这一轮还额外钉住复原引用芯片要用的三个入口（`insertReference`、`canInsertReferences`、
`ctx.remote.workspaceFiles.stat`）都在产物里，以及**没有** import 未声明的包
（产物里必须找不到 `@deepseek-ai/dsh-client-ui-reference`）。
最后打印每项 PASS/FAIL（当前 114 项，含手动压缩那 11 条，以及这一轮新加的写路由守门、只回码的回执、
目录里没有编辑行、读数里的「最后一条提问」，还有**产物依赖名单**那一组（浏览器脚本里必须看得见
`commandUi`、`session-expand/edit` 与 `IconEditOutlineRegular`，而覆盖确认去掉后**不再要求**
`'conversation.input.overlay'` 出现在产物里）。附件保留清单 `keepAttachments` 那四条也在这里：空清单真的去掉
  原图、去掉的只是这条新记录里的引用而更早那一版仍带着那张图、字段形状不对时明确拒绝且一条记录都不落、
  不写这个字段时不会把已去掉的图又塞回来。这一节不再干等模型 —— 这个环境里模型有时会跑去用工具、
  一轮十几分钟，改成走公开接口 `session/cancel`（参数要整包写成 `{request:{sessionId}}`）主动收掉当前轮。
本插件那条只读路由也在这一层钉死（它是宿主半区的东西，实例没重启过就当场红）：没登录的连接被
webServer 挡在外面（401）、不给参数答 400 并把该给什么写进原因、`id` 不是内容寻址的形状答 400、
名字带 `../` 答 400（不许拿这条路由去探宿主的存储目录）、POST 答 405、形状对但存储里没这件答 500
且不返回假字节、也不会被当成 SPA 页面（不是 404）；产物里既要有 `session-expand/attachment`，
又不能出现宿主还没给的 `adoptAttachments(`。
  它留下的那条会话可以继续在 Web 界面里打开，目视核对版本切换与历史收起的效果。

删除那条路由也在同一层验，而且是**到现场去核对**（`fs.existsSync` 看产物目录在不在，不靠界面说法）：
没登录进不来（401）、GET 吃 405 并带 `Allow`、空请求体与带路径分隔符的 id 各答 400 并给出对应的码、
来历不对地的页面 POST 被拒在门外（403；具体报 `cross-origin` 还是 `forbidden` 取决于宿主 webServer
先判掉哪一层，判定顺序本身由离线门禁钉死）、认不出的会话回 200 + `unknown-session`；
然后两条现场：
**现场一**拿一条这台进程**正握着**的会话去删——它得**删得成**：回执 `ok:true`、点名 `deleted`，
并且**单独点名 `retired`**（这几条是靠借来的那一步退场才送走的，不冒充公开能力的功劳）；现场核对
产物目录**当场没了**、清单里这一行**真的走了**（不留"产物没了但行还在"的半态）、过 3 秒也不复活、
再去读它的流水账宿主直接回 `session/not-found`（是真没了，不是只从列表里藏起来）、重复删回
`unknown-session`。
**现场二**拿一条这台进程开机后没碰过的存量会话去删（撞上别的就换下一条，逐条试到删成为止），
必须 `removedDirs ≥ 1`、**盘上目录当场没了且过 3 秒没复活**、清单不再认得它、再删一次回
`unknown-session`，同时本次验收那条主会话还在清单里（没顺手多删别家）。
删母会话之前先给它**分叉两条**（普通分叉 + side 分叉，各自都有产物）：删完之后两条分叉必须还在清单里、
产物目录还在、状态照常读得出，且回执里 `deleted` 只有母会话一条、`subagents` 是空的——这条边界是
用户点名的，所以去看现场，不是只写在注释里。

界面层验收（第三层：真的开一个浏览器点一遍，用 Playwright + chromium）：

```sh
node tests/live/browser-e2e.mjs --url "http://127.0.0.1:<端口>/?token=…" \
  --pw-root "<能 require 到 playwright、且对应 chromium 已下载的目录>" \
  --workspace "<那条 DSH 的会话工作区目录，用来放 @ 引用的靶文件>"
```

它会走「选工作区 → 发问 → 等回答 → 在发送框里先打一句草稿 → 点编辑（**不弹确认**：草稿被直接换成
那条提问，且当场断言界面上没有任何对话框）→ 点红色 ✕ → 草稿被原样还回来 → 再点编辑 →
芯片在发送框里 → 清空 → 再点编辑 → 在发送框里打 `@`
采纳一个文件引用 → 追加新问法 → 点宿主发送键 → 芯片与 ✕ 一起消失、原位换成新正文、旧分支收起、
模型重新回答 → 回看 / 切回最新 → 编辑结束后底部输入框的 `/` 菜单照旧」，
其中「回看旧版时点编辑」那一步顺手把这一轮的新能力验了：那条提问的正文里已经带着
`参考 @绝对路径`，点编辑之后发送框里要重新长出宿主的**引用芯片**，取消时连它一起收走。
按实测数字判定这几件事（不看像素看数字不算修好）：
先钉基线：正文里的 `@` 文件引用在**气泡里**是宿主的文件名芯片（`[data-ref-chip="file"]`）。
再看编辑时：发送框里同样得有芯片（`[data-composer-chip="reference"]`，文本是文件名且不含 `\`），
而那条 `@绝对路径` 的文本引用（`[data-composer-text-ref]`）数量要归零 —— 用户报的
"附件变成一条链接"就是这一项；行首的 `/编辑#序号`、正文与 ✕ 都不受影响；
取消之后引用芯片、文本引用、命令块一起清零。
  发送框里那枚芯片是宿主的**原子命令块**（DOM 上找得到，正文是 `/编辑#序号 + 这条提问`，
  英文界面是 `/edit#序号`）；
取消那颗的 `right` 在发送键 `left` 之前且两者中心线相差 ≤ 10px；它的 `left` 还得**不小于**宿主模型
选择框那一段的 `right`（证明样式里那个 `order` 真的把它送到了模型框右侧、发送键左侧那一格）；
它到发送键的间距必须**等于**它到模型框的间距（现场实测都是 12px；补掉宿主那道多出来的 gap 之前是
12 与 24 并排）；它与宿主那颗加号**同尺寸同底色**，且那个底色现场等于用 `var(--dsw-specific-selector)`
探出来的值（灰是宿主的，不是插件调的）；它的笔画颜色现场等于用 `var(--dsw-alias-state-error-primary)`
探出来的红；它的字形 computed transform 反解出**正好 45°**（证明那确实是宿主那颗加号转过来的，
不是换了个图标）；
正在编辑那条的「编辑」图标带 `data-dshsession-state="active"`；`@` 采纳后引用文本进了发送框且芯片仍在
（说明补全归宿主、编辑态没被顶掉）；编辑结束后 `style[data-dshsession-menu]` 残留为 0、
底部输入框的菜单下沿 = 卡片上沿 - 4（宿主默认位置）。
还判定**编辑不再产生那一行留痕**（界面上根本找不到「edit-message」行），而「已请求继续生成」回执行仍是
"在 DOM 里但被点名收起"（`display: none`）；收起规则按宿主挂在行上的身份键点名、一律限定在本会话，
且**只在界面上真有那一行时才要求命令行的规则存在**（旧会话里躺着历史留痕的那种仍要收起，
新日志里根本没这行就不该硬要求），别人的 `/goal`、`/compact` 留痕一概不动，
点名规则只作用于本会话，并要求控制台**一条未捕获异常都没有**。
「模型重新回答」这一步的判据要两件事同时成立：答案里出现了新词，且不再显示"深度求索中"——
只看前者会过早放行：那一轮还在跑，后面按分支显示的检查就抓不到那一行（实测踩过 49 秒那一轮）。
  最后打印每项 PASS/FAIL（这一轮 174 项；清单里有没有旧会话可删会让那几条冷删除核对换分支，
  总数就在 174~178 之间动 —— 两条分支都算通过，只是核对的东西不同）。
  这一轮为菜单那一行新加的判据是：候选里**只有一行**与编辑有关（宿主目录那条裸行不再出现）、
  那一行**带官方图标**（同一次探针里宿主自己那行「压缩 compact」也有图标，做基线）、标题是本地化的
  「编辑」并把 `edit` 当别名并排显示、右侧说明是新那句；选中它之后**真实点击**（宿主的采纳挂在
  mousedown 上，`MenuView.tsx:170-173`）会贴出编辑芯片，且默认目标与点最后一条提问行上的「编辑」
  按钮完全一致；手敲那条路被拒时界面上是当前语言那一句、日志里**不多出一行命令留痕**。
末尾那 10 条是手动压缩那一层：先垫两轮问答（收完了没按宿主的 `session/state.running` 判），
再从页面里把 `/compact` 发出去，等这次的 `compaction/start` 落账后**趁这一趟还在后台跑**在发送框里手敲
一句 `/压缩`（宿主的中文别名，靠的是照搬过来的那份第一方身份）—— 它必须仍被认成 `compact` 并被
同一句宿主忙线原文当场拒；再**按这次的命令 id 点名那一张压缩卡**，核对那一行写的是插件那一句状态话
「正在压缩上下文」——既不是宿主那个读起来像压完了的兜底词「已完成」，也还不是结果卡「已压缩 N 条…」
（这里踩过：抓"最后一张卡"会抓到别名那一下的卡，看着像文案没生效，其实是挑错了卡；
点名要靠宿主写在 DOM 上的节点身份 `data-chat-node-key`，见 `ChatNodeSeat.tsx:167`）；
然后把页面 reload（那条在飞的连接随之死掉），重开后按同一个命令 id 核对 `compaction/end` 不带 error、
让位条数与省下 token 都 > 0、界面上那张压缩卡多了一张；命令留痕那条写成两分支（半秒内被掐断时宿主
那场赛跑会把它写成 error，但那一趟仍压完 —— 判据是"压完没有"，不是"留痕好不好看"）。
这一轮新增的两条钉的是**提交与显示**这条路：在发送框里直接敲一条 `keepAttachments` 形状不对的
`/edit-message`（新拼法 `/edit` 同样认，都由插件自己的补全源兜）再点宿主发送键，界面上说的是
**当前界面语言那一句**通知（那边只回码），而且**日志里不多出一行命令留痕**；也不再出现"非空"那种
说法——空清单 `[]` 是合法的，意思是这次一个都不带。判定读的是**那张命令卡元素**的
`textContent`（`[data-chat-flow-kind="command"]` 里最后一条可见的）：宿主把**参数原文**与**回执那句话**
拆成好几个元素，谁排在最后按渲染顺序会变 —— 真机就红过两次，那时抓的是"最后一片含 `keepAttachments`
的叶子"，捞回来的往往是参数那片，看着像文案坏了，其实是判据不稳。省略号只影响肉眼所见，`textContent`
里两句都完整，所以这一条只断言"两句都在这一张卡里"，不断言一次看全。写死的 `seq:8` 不影响这条：
那句拒绝在**参数形状**那一步就出了（`src/edit.ts:104-110` 先查 `keepAttachments` 是不是数组），
落在哪条记录上都回同一句。
从界面上点「编辑」那一路"只贴当前语言那一份"是在离线渲染层钉的（那里的替身会真的说出另一种语言）。

**设置页那一节**占 33 条现场核对（排在删除那一段之后，截图 `browser-settings-sessions-panel.png`）：
先给当前会话发一句话当素材（验收跑到这儿清单常被前几轮删空，而空白会话按口径不进表），然后
导航里有点得开的「会话管理」、表格列的是宿主清单里的会话、每行是"名字 + `工作区名 · 2026-12-10`"两行文字、
状态那一格只写一个词并按 `dshsession-mgmt-status-{running|archived|unarchived}` 三档上色、
操作只有归档与删除两枚（**没有**多余的打开）、行上是看得见的名字（只有从没起过名字的会话才退成 id）；
**两行与宿主清单硬对账**：在页面里直接 POST 宿主的 `session/list`，断言"面板行 id 的集合"
正好等于"清单里 `blank !== true` 且 `origin !== 'subagent'` 的那一集合"，并断言清单里那些
`blank === true` 的空白会话**一条都没进表**（这正是用户实测指出的那行 `default-workspace`）；
搜索按名字筛、搜不出来时说「没有匹配的会话」而不是画空表、
清空就把整份列表带回来；**两颗下拉**点开后是宿主自己的菜单（`role=menu` + `role=menuitem`）：
工作区那颗列"全部工作区 / 真出现过的目录 / 未关联工作区"，选一个就只列它的会话、trigger 上的字跟着换，
状态那颗三档齐全、切「已归档」只显示已归档的、切回「全部会话」列表回来；表头那一格点一下整屏勾上
（计数行立刻写「已选择 2 个」并长出两颗批量按钮）、再点一下整批放开、按钮跟着收回去；
一条都没勾时那两颗按钮**根本不画**；「归档已选」逐条点宿主动词、那一行状态当场变「已归档」，
「取消归档」也当场回来；勾几条就点名调既有那条删除路由几次（HTTP 层记下的 `asked` 逐条对账，
 顺序与内容都以现场记录为准）、删掉的行**不等宿主刷新**就从面板里走了、通知条报「已删除 N 条会话」、
  删的都是别家会话时视图一步没动、关掉设置面板仍回到原来那条会话。最后两条盯「归档一条正在跑的会话要先问一句」：
 这一刻屏里要真有正在跑的行，就断言那个确认框立起来、框里列出的活非空、点「取消」之后既没归档也没多调
 一次宿主动词；屏里没有运行中的行时（验收跑到这一步通常那一轮已经答完），当场说明"这一刻走的是直接归档"，
 那个框本身由离线渲染层两条检查钉死。
 同样的实话也写在批量删除与批量归档那几条的"没靶子"分支上：**没靶子就不假装通过**，明细里写清
 "清单已被前几轮验收删空" —— 这台测试实例的会话会被一轮轮验收吃掉（面板与前面的删除段都在删），
 硬证据在接口层那 26 条删除核对与离线渲染层。
复刻过程中量到的两条现场事实记在这儿，免得下次又照错：宿主那颗 `Checkbox` 的可见文字在 `label` 的
**另一个** span 里（`ui-primitives/src/client/Checkbox.tsx:28-36`），从 input 只往上走一层读到的是空串；
中文标题按显示名排时 V8 的 `localeCompare` 走拼音序（丙 bǐng 在甲 jiǎ 之前），别按笔画猜顺序。

取消那颗改成"照宿主那颗加号、转 45°、笔画描红"这一轮把判定换成
现场比对（一律不写死像素与色值）：**与加号同尺寸同底色**、**底色等于宿主 token 探出来的灰**、
**笔画等于宿主 token 探出来的红**、**左右两段间距相等**、**字形真的被转了 45°**（模型框的位置取
宿主给那个座位的地址 `[data-slot="conversation.input.model"]` 之下所有"有盒子"元素的**并集**——
座位外壳是 `display:contents`，直接量它是个零）。
 上一轮新加的三条也还在里面：**这台实例是中文界面，那枚标记就得显示 `/编辑#序号`**（英文界面才是
 `/edit#…`）、**已经在编辑态里再点一次「编辑」，发送框里那一行前后一模一样**（宿主换正文是异步落地的，
 早先这里会当场吃掉正文开头五个字）、重复点之后行首仍是宿主的命令芯片。
 「删除会话」那一批同样按现场证据判，不认类名认数字：菜单里那一行的**图标取自宿主 sprite 的哪一枚**
 （读 `<use href>`，要认得出是 `trash` 那枚官方字形）、这一行的 computed 文字色**等于**用
 `var(--dsw-alias-state-error-primary)` 现场探出来的红、它在宿主的**最后一组**里且排在「归档」那一行
 之后（比 top 更大）、前面有 `role="separator"` 的分隔线；确认框要认得出是宿主 `Modal`
（`role="dialog"` + 警示语气类）、框里**就是标题与正文那两句**（多出来的一行点名提示已按用户意见去掉）、两颗按钮齐全、初始焦点停在
 `data-modal-autofocus` 那颗「取消」上；点「取消」一次请求都不发（`page.on('response')` 记下的删除
**删掉正看着的那条**要当场删成并**把界面带走**：那一行真的从侧栏走了（排除跳转新建的那条空白会话之后
总数正好少 1）、删除路由被打一次且请求里只点名 id（POST、回 200）、宿主自己的通知条报
「已删除会话「…」」，而**界面跟着跳到一条新会话**——会话区根上的 `data-conversation-session` 变成了一条
谁都不在列表里的新 id，发送框当场 `contenteditable=true` 能打字，用户不用再点一次「新会话」。
（加跳转之前这里量到的是宿主自己的那副"会话已移除"锁定样子 `contenteditable=false`，
来自 `api-session/removed` → `ui-conversation/src/client/skeleton/InputBar.tsx:159-165`；
现在它只在跳走前一闪而过。）
**删列表里别家会话时视图不许动**：此刻正看着的是刚跳过去的那条，去删另一条（分叉那条或存量旧会话），
要求那一行消失、总数只少 1、而**会话区根上的 id 前后是同一条**、发送框照常能用——
这条正是用户要的另一半：只有删到自己正看着的那条才跳。
**分叉不被连带删**也在界面上量过：先点宿主的「分叉会话」（顺带记一条实测：它**不动当前视图**，
所以分叉的身份只能从侧栏多出来的那一行认），再删母会话——那一行走了、**分叉那一行还在**、
删除路由只被点名过一次且只提母会话 id；然后点开分叉：视图切得过去、发送框照常能用。
**删一条不要的旧会话**同样要看到那一行真的消失、总数只少 1；这条检查依赖环境里还留着
"开机后没碰过"的会话（一台进程里只有那种是冷的，跑一轮用掉一条），没有候选时脚本**当场说明**
而不是悄悄跳过——那种情况下冷删除的硬证据在接口层那七条 `fs` 现场核对里。
 附件那一大批的口径是"两件都该在发送框里面"：
初次发送前图片与 txt 都先塞进宿主自己的附件栏（宿主对 txt 只显示名字与体积）→ 发出去后气泡里两件都在
  当基线 → 没在编辑时，发送框上方那一排不出现 → 点编辑后**图片与 txt 都回到 DSH
发送框自己的附件栏**：两件都是宿主的卡片（图片的缩略图地址来自宿主 `blob:`、txt 是宿主那张名字 + 体积
的卡片、删除按钮也都是宿主的），而那一排**整排不出现**；txt 的字节是从 `/session-expand/attachment`
取回的，脚本用 `page.on('response')` 记下这条 HTTP 事实并断言每一次都答 200、一次都没失败（本轮现场 4 次）→
点 ✕ 取消时两件一起从栏里撤走、那一排也不出现 → 清空再进编辑又各归一位（栏里每件仍只有一份，
上一次搬进去的已撤销）→ 在宿主栏里点删除那张图 → 这次编辑发出后气泡里只剩 txt、图片真的没了 →
在栏里点掉一件不算"搬不进"，那一排不会因此冒出来 → 编辑结束与再编辑同一条时那一排都不出现，
栏里跟着这条消息的实际附件走。探针图片、探针 txt 与 `@` 靶文件都在收尾 `finally` 里删掉。
截图写到 `artifacts/0.0.1/browser-*.png`（`overwrite-direct`、`editing-composer`、`at-menu-in-composer`、
`editing-typed`、`viewing-old`、`composer-menu`、`after-send`）。前几轮的事故（气泡整体消失、
点了没反应、菜单离消息太远、颜色被宿主盖掉）都只在浏览器里暴露、接口层是绿的——
所以这一层不是锦上添花，是补的必备一环。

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
    `hooks: { editMode }` + 带插件前缀的动词名，组件按 `useEditMode` / `armSessionEdit` 直接取；
    把注入面当整体对象读（`props.face`）会拿到 undefined，组件抛错后被宿主保险丝换成空占位——
    表现就是整类消息气泡凭空消失（`0.0.1` 开发过程中实测踩过）。
   还有一条要记住：**`hooks` 舱里的固定名源绑成的 `use名字(selector, equal?)`，`selector` 是必填的**——
    宿主把该参数直接交给 `useSyncExternalStoreWithSelector` 调用
    （`packages/client/ui-renderer/src/client/bind.ts:20-25`），空调用就是
    `selector is not a function`，整行当场没了（`0.0.1` 实测踩过）。只有 `keyedHooks` 家族与宿主的
    `useProjection(key)` 才允许只给键。本插件取整份编辑态一律写 `useEditMode((current) => current)`。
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
   `chat/MessageIconActions.module.css:5-108` 复刻，CSS 只用宿主公开的那几族变量（`--dsw-alias-*`、
   `--dsw-radius-*`、`--dsh-content-font-*`，加上发送框那颗取消要照宿主加号同底色时用到的
   `--dsw-specific-*`），时间戳照官方日期感知规则（当天 `HH:mm`、跨年带年份）。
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
    现在这一座位本插件**什么都不挂**（覆盖确认那一步去掉了：框里有正文就直接换成那条提问，
    备份留着，取消还回）。真要挂，也只能挂**会自己 portal 到 document.body 的宿主组件**
    （像删除确认那样用官方 `Modal`，遮罩 / Esc / 焦点归还都归宿主）；块级常驻面板仍然放不得。
    编辑器本体已经搬到宿主发送框里，不再需要给插件找位置。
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
    **这一轮之后只剩一行要收**：编辑不再登记成宿主命令（改走 `POST /session-expand/edit`），
    新日志里不再有那对命令记录，于是这套收起机制只管**旧会话里躺着的历史留痕**（别删这段折叠，
    删了老会话就会把那一行重新露出来）。剩下的续写回执仍是必然产物。
    两条记录都出自走宿主接口的那一刻，且都有官方出处：宿主每执行一条命令都无条件写一对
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
      会把这一类**所有**行都变没（别人的 `/goal`、定时任务唤醒、子智能体完成回执都被吃掉），
      而宿主没导出这些行的渲染器供我们复用 —— 那等于自己重写宿主呈现，风险更大。
    - 退化：这两条宿主钩子哪天改名，后果只是"这两行又显示出来"，编辑与回看不受影响。
12. **编辑交给宿主的发送框：那枚「编辑」芯片是唯一的发送前拦截点**。
    - 为什么不另做编辑框，也不"隐形直发"：宿主只在"行首是某个补全源的触发字符"时才把这行交给源裁决
      （`ui-input-trigger/src/client/controller.ts:386-393`：`!line.startsWith(src.trigger)` 直接跳过），
      而它自己的默认发言 `session.prompt(content, mode, signal, requestId)` 不带 surfaceOp，也没有
      "这次是替换"的意图槽位（`packages/api/session-controller/src/client/sessions/session.ts:271-324`
      与同文件 244-257 的 `beginSubmission`）。所以纯正文草稿拦不住"再发一条新消息"，只能等宿主按普通
      发言发出去之后插件再补一条替换记录改写日志 —— 那要跟宿主已经启动的那一轮抢时间（模型按回滚前的
      上下文开始回答、那一轮还在往日志里写落在替换区间之后的行），故选定芯片形态。
    - 用到的宿主门面（都在 `./client` 导出面上，没碰内部件）：`ctx.conversation.input.for(会话作用域 ctx)`
      给的 `SessionInput`（`setDraft` / `beginCommand` / `addAttachments` / `removeAttachment` / `focus` /
      `notify` / `state`，声明 `ui-conversation/src/client/contract/input.ts:185-238`）、
      同面的 `requestDraftInitialization`（`contract/input.ts:241-269`，返回 applied / preserved / blocked，
      实现 `input/facade.ts:357-376`）、`CommandClaim` 与它的 `submit(args, actx, attachments)`
      （`contract/input.ts:40-55`；提交机怎么把参数与附件交出来：`input/facade.ts:918-924`，
      没声明 `attachments` 时怎么拒绝：同文件 484-487）、`ctx.inputTriggers.registerSource`
      （`ui-input-trigger/src/client/contract.ts:12-24`，源契约 `src/types.ts:160-242`，
      宿主按 trigger + name 去重、重名直接抛）、座位 `conversation.input.right`（宿主定义：
      "Compact controls before the composer submit action"，`contract/slots.ts:320-325`）与
      `conversation.input.overlay`（会 portal 的浮层位），以及 session 级座位自带的标准件
      `useInput` / `inputActions`（`ui-conversation/src/client/apply.ts:318-334`）。
    - 芯片怎么贴上去：宿主的 `setDraft` 走 Lexical 离散更新，正文与修订号是**同步**发布的
      （`input/facade.ts:272` → `input/editor/runtime.ts:218-226` `{ discrete: true }` →
      `facade.ts:246-262` `rev += 1` 并派发事件 → 同文件 770-773 执行完 effects 就 `publish()` →
      958-979 写进 `state`）。所以插件写完正文立刻读 `state.getSnapshot().draftRev`，
      就是宿主此刻认的号，紧跟着 `beginCommand(claim, { start: 0, end: token 长度, draftRev })`
      当场能过它的 CAS（门槛：相位只能 plain / claimed、span 前只能有空白、拼法要对得上，
      `facade.ts:602-623`）。接不上也不影响正确性：正文前留着字面 token，发送时宿主的 `matchEnter`
      仍会把这行交给我们，只是那一秒少个芯片外观。
    - 编辑态判据不私藏：只认 `state.claim.name === 'edit'`（宿主的 claim 身份）。
      这个名字现在就是菜单里那一行的名字：宿主只把 `claim.name` 当认领方的身份用
      （画在芯片的 DOM 上，`ui-conversation/src/client/input/editor/command-chip-node.tsx:75`），
      **不去宿主目录里查有没有这条命令**，所以目录行撤走之后这套判据照样成立。
      芯片被删、被别的命令顶掉、发送成功后宿主自己清空草稿（`commit-draft`，
      `input/machine.ts:193` 与 211）—— 提交机都会把相位从 `claimed` 退回 `plain`
      （`machine.ts:99-104`），插件订阅这个事实清掉自己的编辑态，红色 ✕ 随之消失。
      刷新也一样：宿主的草稿留存把 token 带回来，`resolveClaim` 问到我们的 `matchClaim`，按序号重新认领。
    - token 里为什么带记录序号：编辑目标得由**草稿自己说得清**，否则插件不在场（刷新、换标签页）就认不出
      这是编辑。序号在日志与投影里都稳定，替换版消息又始终占原消息那一格，所以 `/编辑#12` 任何时候都
      指向同一条提问；命令侧因此收 `{"seq":12,"text":"…"}`（`parseRequest` 仍兼容 `messageId`，
      界面不再用它）。芯片是一整块，数字改不动（只能整块删或重新贴）；要是没贴成芯片、而是在发送框里
      **手打**了一个不存在序号的 `/编辑#…`（或 `/edit#…`），宿主命令会照实拒绝并给出原因，
      不会静默变成一条新发言。
    - token 的主干**按界面语言显示**：中文 `/编辑#`、英文 `/edit#`，取值走宿主正规的语言字典
      （`ctx.locale.bind(NS)` 里的 `tokenBase` 键），字典取不到就退回 ASCII 主干，绝不把键名写进草稿。
      但**认**的时候几种主干都认（清单 `EDIT_TOKEN_BASES` 由字典推出来）：那段字写在草稿文本里，
      可能带着另一种语言刷新回来、或被复制粘贴过来，只认当前语言会把那次编辑当成一条普通新消息发出去。
    - 贴芯片只在一处出手，而且**先照现场观测再动手**：宿主的"换正文"是异步落地的，请求之后立刻
      `beginCommand` 时行首可能还是**上一枚活芯片**，而 detect 坐标里一枚芯片只占一格
      （`input/editor/projection.ts:3-4`）—— 照字面 token 长度顶就会把正文开头吃掉几个字
      （真浏览器实测掉了五个字，发出去就是少字的正文）。现在只认三种现场：行首已是我们的活芯片
      → 什么都不做；行首确实是字面 token → 按字面长度顶；都不是 → 不抢不赌，按
      `CHIP_SETTLE_DELAYS_MS` 有界地再看几轮。最后一关是把「正文一个字都不能少」当事后不变量核对：
      观测到的正文恰好是想要正文的一段后缀（就是"开头被吃掉"的形状）才重写一次，用户自己改的正文不抢。
    - 附件怎么跟着这次编辑走：认领声明 `attachments: true` → 宿主把发送框里的图片编成 base64、
      文件按上传回执序列化成 `SubmitAttachment[]` 交给我们的 `submit` → 原样转给
      `ctx.remote.commands.execute` 的第三个参数 → 宿主 `admitCommandAttachments` 落成 durable 块再交给
      命令处理器（`packages/interaction/commands/src/index.ts:389-421`）→ 插件把它们与原消息自带的附件
      一并写进替换记录。命令定义必须声明 `input.attachments: true`，否则宿主整条拒绝（同文件 391-393）。
      内容块顺序照宿主发送框自己的口径：附件在前、正文在后（`ui-conversation/src/client/service.ts:307`）。
    - 正文里的 `@` 文件引用为什么在编辑时会变成"一条链接"，以及怎么修：宿主的 `setDraft` 契约写明了
      「Replace the whole draft with plain text, removing inline reference chips」
      （`ui-conversation/src/client/contract/input.ts:194-195`），所以预填之后引用只剩一段
      `@绝对路径` 文本；宿主把它扫成文本引用（`input/editor/text-ref.ts:55-57` 的
      `data-composer-text-ref`，样式是引用色，而 `openable` 只给 `/` 开头的那种）—— 用户看到的
      "附件变成了链接"就是它。贴回芯片只有公开的 `insertReference(ref, span)`
      （`contract/input.ts:178-181`，门槛 `input/facade.ts:633-638`：相位只许 `plain`/`claimed`、
      `span.draftRev` 必须等于当前 rev）；`ReferenceInsert` 字段照宿主自己插引用的两处抄
      （`ui-conversation/src/client/apply.ts:529-535` 拖文件进发送框、
      `ui-reference/src/client/context-menu.ts:40-47` 右键「加入对话」调 `addReferences`），
      `source` 必须填宿主 `@` 源自己的名字 `'reference'`（`ui-reference/src/client/index.ts:92-94`
      的 `trigger: '@'` + `name: 'reference'`），否则芯片日后解析不回它的源。
    - **两套坐标别混，这是这一轮最容易错的地方**：宿主的 `TokenSpan` 用 detectText 坐标，一枚芯片只算
      一个 U+FFFC（`input/editor/projection.ts:3-4`「every chip counts as one U+FFFC」），而
      `InputState.draft` 是剪贴板坐标、芯片展开成自己的 `clipboardText`（`contract/input.ts:320`）。
      所以行首那枚「编辑」芯片活着时，正文里的引用要按 `1 格 + 分隔空格` 起算；没贴成芯片（退化路径）时
      按字面 token 长度起算 —— 差一点就是差七格，芯片会贴到别的位置上。多个引用必须**从后往前**贴
      （右边的芯片不动左边的偏移），并且每贴一枚都重新读一次 rev 过宿主的 CAS，不能拿旧号连插两次。
    - 只贴宿主确认还在的引用：贴之前问一次 `ctx.remote.workspaceFiles.stat(sessionId, path, signal)`
      （插件可见 API 目录 `packages/extensions/cordis-host-runner/src/api-catalog.ts:5822`，服务路径
      `'remote.workspaceFiles'` 已写进半区 `inject` 清单），判据照宿主自己的
      `ui-reference/src/client/path-presence.ts:69-79`：`ok` 与 `workspace-file/not-regular-file`
      都算存在（目录、符号链接），只有 `not-found` 算不存在，问不出结论的不缓存、这次不贴。
      宿主的提及规则只导出了类型、没导出规则值（`ui-reference/src/client/index.ts:37` 是
      `export type {} from './user-text-rules.ts'`），所以语法在插件内按同一口径实现了一份，
      也没有 import 未声明的包。贴与不贴都不改正文一个字：芯片的 `clipboardText` 就是原来那段 `@路径`，
      发出去的消息与模型输入完全一致（真机日志里两版正文逐字节相同）。
    - 引用也算草稿的一部分：`draftBackups` 连 `occurrences` 一起备份（宿主
      `InputState.occurrences`，`contract/draft-editor.ts:137-156`，剪贴板坐标、只投影芯片节点），
      取消编辑与卸载还草稿时按原位 `insertReference` 放回去，用户自己贴的引用芯片不会因编辑一次就丢。
    - 边界（都是宿主语义，不是本插件另定的）：发送框里**原有的**附件不会因为编辑被丢掉，它们仍挂在草稿上
      随这次提交进去；被用户从附件栏删掉就不写进记录。还草稿时要先逐枚 `removeAttachment` 再挂回备份那份，
      因为宿主的"替换正文"只管正文与行内引用、不清附件（`contract/input.ts:255-265` 写的是
      "swaps the text and inline references"），否则取消一次就多出一份。刷新后取消只能还回正文，
      编辑前那份草稿的附件还不住（宿主那套附件 id 属浏览器侧，不随草稿留存）。
    - 卸载不抢话：还草稿只在这条会话的发送框**仍停在这次编辑的内容上**（行首还是我们的 token）时做，
      用户已经改成别的就留着不动；阻挡、状态订阅、补全源、点名样式一律在回收时清掉，不给宿主留状态。
    - 取消那颗**整颗照宿主自己那颗加号**（用户定的形态）：`skeleton/InputBar.tsx:511-524` 的 `.add`
      就是"32px 圆钮 + 官方 `IconPlusOutlineMedium size 14`"，样式在
      `skeleton/InputBar.module.css:333-356`（底色 `--dsw-specific-selector`、悬停
      `--dsw-alias-interactive-bg-hover-solid`、禁用 0.5、无边框、`border-radius: 999px`）。
      插件把这些值原样镜像进自己那一条 `button.dshsession-cancel`，图标也用同一枚官方字形、
      同一个尺寸，只在样式里给它 `transform: rotate(45deg)` —— **加号转 45° 就是 ✕**，
      笔画颜色换成宿主主题的错误色 `--dsw-alias-state-error-primary`（深色模式自己换一档红）。
      于是既不写死色值、也不自绘字形、更没改宿主一行代码。
    - 为什么不是"把官方那枚叉叉调粗到跟发送键一样"（现场验证过，此路不通）：官方 close 字形只有
      regular **1px** 与 medium **1.3px** 两档（`ui-primitives/src/client/icons/artwork.ts:44-45`、
      `ICON_REGULAR_STROKE` / `ICON_MEDIUM_STROKE`），而发送键那颗箭头是宿主**自己内联画的实心 path**
      （`InputBar.tsx:592-594`），把它的 SVG 栅格化数墨实测墨宽 **2px**（16 CSS px 口径）。
      官方图标都经 sprite 渲染（`<svg><use href="#dsw-icon-…">`，`stroke-width` 挂在 symbol 根的
      表现属性上，见 `ui-theme/src/client/icon-sprite.ts:14-23`），把四种写法各栅格化对比过：
      在外层 `<svg>` 上写 `stroke-width: 3px` 与加 `!important` **都穿不过** `<use>` 的影子实例
      （只有改 symbol 自己才变），所以"用 CSS 改粗官方图标"在这个机制下做不到。另外宿主字形都带
      `vector-effect="non-scaling-stroke"`，描边在任何缩放下都恒定，放大也不会变粗。
    - 选择器写成带元素名的 `button.dshsession-cancel`：宿主的官方 `Button` 用单类 `.button` / `.sm`
      / `.toolbar` 定形定色（`ui-primitives/src/client/Button.module.css:2-34`、`68-76`），插件只写
      一个类名就跟它们同优先级，谁生效取决于样式表插入顺序 —— 真浏览器里实测被宿主盖掉过。
      加元素名提高一级优先级，既不用 `!important`，也不去碰宿主的 CSS 模块哈希类名。
    - 那颗要落在「模型选择框右侧、发送键左侧」，可宿主**没有这个座位**：`conversation.input.right`
      与 `conversation.input.model` 都被渲染进同一个 flex 行，且 right 在前（`skeleton/InputBar.tsx:543-548`），
      而 model 与 activity 两个座位都是 `single`，插件抢不得（`contract/slots.ts:320-331`）。
      所以只在插件自己的按钮上写 `order: 1`：座位外壳是 `display:contents`
      （`ui-renderer/src/client/scoped-slots.tsx:1357`），按钮本身就是那一行的弹性子项，宿主那一行又没人用
      `order`，一条声明就够，不改宿主的样式表、也不给按钮塞内联样式。
    - 还要补一道 gap：宿主那一行 `.trailing` 的 `gap` 是 12px（`InputBar.module.css:312-321`），
      但 `standardControls` 与发送键之间夹着一个**宽 0 的 activity 壳**——里面永远挂着一个空的
      `data-slot` 锚（`InputBar.tsx:549-551`），所以宿主自己那条 `.activity:empty{display:none}`
      不成立，空壳照样吃一道 gap，实测"取消那颗 → 发送键"是 **24px**，比行内节奏大一倍（用户提的就是
      这一条）。做法是在插件自己那颗上写 `margin-right: -12px`，左右各 12px。
      **没有**去把那个空壳 `display:none`：那会连宿主默认状态下"模型框 → 发送键"的间距一起改掉，
      等于动了宿主的默认外观（本插件的红线）。
    - 提示气泡带 `portal`：宿主对发送框里每一个座位都写明"fixed overlays must portal to the document body
      because the docked composer contains them"（`contract/slots.ts:306-331`），它自己在这一行上的
      三处提示也全带 portal（`InputBar.tsx:511`、`553`、`569`）。

13. **编辑阶段的附件：图片与文件都交给宿主自己的附件栏，只有搬不进的才列在发送框上方那一排**。
    - 宿主没有把"durable 附件装进发送框"开放成动词（逐条读过源码）：公开的 `ctx.conversation` 面
      只有 `input` / `blocks` / `send` / `updateQueue` / `cancel` / `loadOlder`
      （`ui-conversation/src/client/service.ts:40-71`）；造草稿附件的 `createDrafts` 是宿主
      ConversationService 的方法（同文件 335），只被宿主自己的选文件 / 拖放 / 粘贴入口调用
      （`src/client/apply.ts:510-546`），而那份 `addFiles` 在契约里标着 **package-private**
      （`src/client/contract/slots.ts:621-633`）；`SessionInput.addAttachments(ids)` 只认宿主自己
      生成的 `DraftAttachmentId`（`contract/input.ts:298-303`），插件无从生成。
    - 进栏这一路是**驱动宿主自己的控件**，不是调接口，也不是改宿主：先把字节取回浏览器，
      造一个同名 `File` 塞进宿主那个隐藏 `input[type=file][multiple]`
      （`ui-conversation/src/client/skeleton/InputBar.tsx:525-533`，它的 `onChange` 就是宿主的
      `addFiles` → `createDrafts` → 附件栏长卡片），再派发一个冒泡的 `change`。
      卡片外观、上传进度、删除按钮、超限判断全是宿主自己的，跟初次发送完全同一副样子。
      主会话下那个入口**不限文件类型**（`accept` 只在子会话 continuable 时才限图片，同文件 529），
      通用文件也没有客户端体积与数量限制（`InputBar.tsx:245-279` 的注释写明"选中即上传"），
      所以图片与文件都塞得进去。交进去的 `File` 里图片带上原 MIME、**文件刻意不带 MIME**：
      宿主的 `createDrafts` 按 `isImageMediaType(file.type)` 分图片还是文件
      （`ui-conversation/src/client/service.ts:335-337`），空 MIME 就走宿主那张通用文件卡片
      （只有名字与体积），而 durable 的文件块本来也只记名字与字节数
      （`FileAttachmentRef = { attachmentId, name, bytes }`，没有 mediaType）。
    - **图片字节**走客户端公开接口 `binding.session.readAttachment(ref)`
      （`api/session-controller/src/client/contract/session.ts:104-111` → `{ok, value:{attachment,data}}`；
      字节要先拷成独立 `ArrayBuffer`，否则 TS 的 `ArrayBufferLike` 进不了 `BlobPart`）。
    - **已入库文件的字节**没有公开取回接口 —— `session/attachment` 的参数类型写死只收
      `ImageAttachmentRef`（`api/session-controller/src/types.ts:337`，宿主实现走
      `attachments.readImage`，`commands.ts:451-464`），`ctx.fileUploads` 只有上传方向的动词
      （upload / uploadStream / uploadImageStream / resolve / bindPrompt / retirePrompt），
      宿主也没有附件的 GET 路由。于是插件在宿主半区用**两个公开能力**补这趟运输：
      `ctx.webServer.register` 登记一条只读 GET 路由 `/session-expand/attachment`
      （`auth: 'required'` + 处理器再要求 `peer.principal.kind === 'owner'`，写法照官方
      `packages/host/open-in-app/src/index.ts:170-224`），处理器用
      `ctx.attachments.readFileStream(ref)` 分块读，由宿主在读取中校验摘要与字节数
      （`attachment-local/src/file-store.ts:60-66、142-183`）。三个查询参数就是 durable 引用的
      原样字段（`id`、`name`、`bytes`），**名字必须照原样给回去**：宿主按 `<digest>/<name>`
      那条只读硬链接定位，改一个字就读不出。浏览器侧用**文档相对**写法 fetch（跟官方
      `ui-open-in-app` 客户端取宿主路由同一个写法：`shared.ts:11-23` 与 `controller.ts:114`）。
      这条路由的权限口径与宿主自己读图片一致（`commands.ts:446-448` 注释写明不查会话历史）：
      要点名哪件就得知道它的内容摘要。
    - **代价要写清**：这趟搬运依赖宿主的 DOM（那个 input 的存在与 change 处理）和这条自登记路由，
      两者任一不通，表现都是"这件搬不进栏"，而按下一条的口径仍会照原样带上，不会丢附件。
      宿主半区改了 `inject` 与新路由，**测试实例必须重启**才生效（浏览器半区只需重新构建 + 刷新）。
      读取要整份走一趟浏览器，但存储按内容寻址，同一件不会多存对象。LiveShare 的观看者页面只转发
      白名单路由（`liveshare-protocol/src/viewer-carrier.ts:136`），那边文件因此搬不进栏。
    - **不做退化**：任何一件只要读不出字节、找不到那个文件入口、或宿主这一刻没受理这次插入，
      就什么插件卡片也不画 —— 那件仍会从记录里原样带上（`editPayload` 只把"确实交进栏里的"
      从记录里摘掉），并用宿主自己的通知条 `composer.notify('info', …)` 说明一句，同时把它记进
      编辑态的 `unstaged`：**只有这些没搬成的**才会出现在发送框上方那一排，正常情况下这一排
      整排不出现。那一排坐 `conversation.input.dock`（`contract/slots.ts:305`，渲染在发送框正上方，
      `ConversationContent.tsx:182`；宿主的 TodoDock 在 order 0，我们用 order 5），显示
      **名字 + 扩展名 + 体积**（与宿主的 `ui-attachment/src/FileCard.tsx:33-38` 同一口径：
      只有图片能预览），每件带一个「这次不带它」的开关，布局是一整排 `flex-wrap` 行内流
      （竖排会跟发送卡片自己的对齐切出错缝，真机实测）。不会出现"一半在宿主栏、
      一半在插件画的图"那种混着的样子。
    - 语义只有一条：**这次带什么 = 栏里现在有的 + 那一排上没被关掉的**。写进命令 JSON 的
      `keepAttachments` 是"还要从记录里留下的 id"：缺省（这条没接管过任何东西 —— 刷新恢复、
      菜单里贴标记、直接敲命令）＝一律保留；给了就只留那些，**顺序仍按原消息**，认不出 id 的块
      不动；形状不是非空字符串数组就直接拒绝（`invalid_keep`），绝不静默丢附件。
      `src/edit.ts:keptAttachments` 做筛选。重新 arm 同一条会先把上一次搬进栏里的草稿附件摘掉
      （不堆两份），取消与卸载也一起撤（`restoreBackup` 先摘干净栏里现在的、再挂回备份那份）。
      存储不会翻倍：附件按 sha256 内容寻址（`attachment-local/src/store.ts:237`），
      同一张图重传得到同一个 `attachmentId`；被去掉的引用今天也不回收对象，但宿主注释写着
      将来可能有保留策略（`attachment/attachment/src/index.ts:97`），别当成永久保证。
    - 要宿主补的那一个动词（框架演进点，不改宿主）：`ctx.conversation.input` 上给一个
      "把已入库附件收进草稿"的公开入口，图片与文件都能收（例如 `adoptAttachments(refs)`）。
      有了它，这套"自己取字节 + 驱动宿主那个隐藏 input"的搬运就能并进宿主自己的接口，
      插件也不用自己记 `stagedAttachments`、也不用为文件字节自登记一条路由了。

14. **删除会话：宿主没有这个动词，插件只用公开线索自己删；活会话要先送下台（已授权借一处）**。
    - 缺口是硬事实，不是没找到：存储抽象基类只有 `create` / `open` / `flush` / `stat` / `list`
      （`packages/session/session-persistence/src/index.ts:160-236`），**没有 remove**；
      给人机界面那层只有 `rename` / `fork` / `archive` / `pin` / `prompt` / `cancel`（
      `packages/api/session-controller/src/index.ts` 那份 `@Remote` 清单），
      工作目录那层唯一的 `delete` 是删**工作目录**（`packages/api/workspace-controller/src/index.ts:129`）。
      所以「删一条会话」只能插件自己做，做在宿主半区一条自登记的
      `POST /session-expand/delete` 上（守门口径与那条只读路由一致：只认 POST、先同源再本人；
      真机上跨源请求宿主的 webServer 会先一步拒掉，所以我们这层只是把原因说准）。
    - 路径**不从请求来**：浏览器只交一个会话 id，产物目录取自宿主自己给的位置——
      `sessionPersistence.list()` 快照里那份后端算出来的 `location = { kind: 'jsonl', path }`
      （`packages/session/session-persistence/src/index.ts:62-67` 与
      `session-persistence-jsonl/src/index.ts:600、637`）。插件再核三件事才动手：
      `kind` 必须是 jsonl（SQLite 那种多会话共用一个库文件的后端当场拒，删它等于砸掉所有会话）、
      日志文件名必须像 `session.v<N>.jsonl[.zstd]`、**目录名必须就是这条会话自己**
      （编码前后两种写法都认）。任何一条不合格就整单拒，一个字节都不删。
    - 收尾只用宿主公开的三个动词：从属主工作目录账本里 `detachSession(id)`
      （`packages/workspace/workspace/src/types.ts:142-150`，幂等、注释明确写着不碰日志本身），
      再清掉归档集与置顶集里的残留（`unarchiveSession` / `unpinSession`，不在集合里就是空操作）。
      停活与问活走宿主**声明过的事件**：`workspace/session-stop`（并行）与
      `workspace/session-activity`（瀑布）——宿主自己归档 `stopActivity` 用的就是这一对。
    - **连带只认 `origin === 'subagent'` 这一条关系**：判据是宿主自己的字段口径（
      `packages/core/session/src/types.ts:109-127` 的注释明确写着「光有 `parentSession` 不算子智能体，
      要看 `origin`」），所以两个条件都要。**别**哪天松成"只看 `parentSession`"——那样 `side` 聊天
      （带 `parentSession` 指回来源）会被误当成下属一起删掉。这条边界钉在
      `tests/session-delete.test.mjs`（删除树与引擎现场各一条）与接口层现场（普通分叉 + side 分叉
      都原样留着），界面层还钉了"删掉母会话之后分叉那一行还在、还照常打得开"。
    - **活会话为什么要先送下台**：本进程里还活着（`ctx.sessions.get` 有值）的会话带着宿主的写句柄与
      那份内存副本。产物**当场删得掉**（Windows 那把写锁是按路径命名的内核信号量，不拦目录删除，
      `session-persistence-jsonl/src/lease.ts:1-27`），可条目还在：清单里那一行 15 秒后仍在——
      就是"看着删了、其实没删干净"的半态，这条是真机量出来的。而宿主没把"让一条活会话退场"交成
      公开动词：存储条目的 disposer 只在属主手里（`packages/core/session/src/index.ts:977-1009`，
      实际调它的是 agentLoop 的建场流程，`packages/core/agent-loop/src/index.ts:627`），
      `AgentHandle.dispose()` 的文档也写明那是属主的能力（`packages/core/agent/src/index.ts:158-173`），
      只用宿主对 `Agent` 声明过的公开成员（`cancel` / `whenIdle` / `ctx.fiber.dispose`，
      `packages/core/agent/src/runtime-types.ts:191-221`）实测送不走。
    - **用户已授权只借一处**：`src/index.ts` 的 `retire()` 借存储条目上那个宿主自己声明过的
      `detach()`（`packages/core/session/src/index.ts:180-181`；条目表 `store` 是它的私有字段 :823）。
      借完立刻用公开的 `ctx.sessions.get(id)` 复查，送不走就返回 false。别的一处一律不摸
      （不改宿主的 Agent 表、不去碰它的 scope）。借成功的每一条都点名列进回执的 `retired`，
      不冒充公开能力的功劳；这一步排在"请它停活"与复查之后、删盘之前——照宿主自己退场的路数来
      （先停机器，再摘条目，最后才碰盘）。
    - **送不走仍然是整单拒**（`session-live`）：这是不留半态的守卫，不因授权而放宽。
      装配上连 `retire` 这一步都没给时拒得**更早**——排在验路径之后、请它停活之前，
      用户没删成的那次连停手都没被搅动。界面上那句拒绝同时给出路（先归档，或等 DSH 重启之后再删），
      框里再多一颗「先归档，再删一次」；实测只归档不会让条目退场，所以那种情况下如实说
      「已归档、记录还在盘上、重启之后再删一次」。
    - 删完不吹牛：回执会写清删了哪几条（`deleted`，子智能体会话在前、母会话在后）、拿走了几个目录
      （`removedDirs`），并复查一次宿主清单还认不认得它——又认得就在 `warnings` 里点名"又出现了"。
      产物已经没了、只是账本收尾没做成的那些（工作目录登记处缺席、`detachSession` / 归档 / 置顶
      写失败）一律降级成 `warnings` 而不是"删了一半"：那时重删一次只会更误导。
    - 有意**不碰**的两处家当：附件对象存储（按内容寻址、可能跨会话共享，且宿主没给回收动词）
      和投影缓存 `session_projcache` 的行（同样没有公开删除动词；行按会话身份校验，
    留着只会多占一点盘，不会把别的会话读错）。宿主的会话索引本来也不回收任何东西
    （`sessionQuery` 也只有读侧动词），我们不自作主张替它清。

15. **编辑被拒时说的话：宿主半区只回码，界面上说当前界面语言那一句**。
    - 从前这条路是登记在宿主目录里的一条人机命令，那时确实没有更好的做法：宿主的
      `CommandResult` 只有 `kind` 与 `text` 两项（`packages/interaction/commands/src/types.ts:34-41`），
      **没有 code**，界面拿不到码也就无从按语言翻；而宿主半区手上没有语言读数——
      语言运行时在浏览器半区（`packages/client/locale/src/client/index.ts`），
      宿主侧那份只有一个可跟随浏览器的 `locale.preference` 配置段
      （`packages/client/locale/src/index.ts:17-25`），命令 handler 不在它里面。
      于是只能回一句中英并列、界面再把整句认回来。
    - **现在没有这个两难了**：编辑的答复来自插件自己那条写路由，回话的人只有插件界面，
      所以那边**只回码、不回句子**（`src/edit-route.ts` 的回执里没有 text 这一栏），
      话只在浏览器字典里按当前界面语言说一份。从前那套「宿主半区拼一句中英并列 + 界面整句反查」
      （`REFUSAL_COPY` / `REFUSAL_JOIN` / `refusalText` / `localizeRefusal`）已整体退役，
      别再为这条路径加整句文案（来由写在 `src/edit.ts` 尾注与 `src/edit-route.ts` 头注）。
    - 手敲那条路（`/edit {json}` 与旧拼法 `/edit-message {json}`）也不再经宿主目录裁决：
      由插件自己的补全源认领，提交仍走同一条路由，所以那一路同样只有码。
    - 代价换了一种：码表与字典必须**按位对齐**——`src/edit-route.ts` 的 `EDIT_ROUTE_CODES`（十五项）
      对上 `src/client.ts` 的 `EDIT_ROUTE_CODE_LIST` 与 `editReason*` 十五键（中英各一份）。
      对案由 `tests/client-copy.test.mjs` 钉住，那份码表是从 `EDIT_ROUTE_CODES` 里现取的，不手写清单
      ——早先手写那份漏了 `invalid_keep` 也照样绿，等于没守，这个坑不再踩第二回。
      认不出的码（断线、路由还没登记、以后新加的）一律落到那句中性的「这次编辑没送出去」，
      绝不自己编一句没有的话。

16. **设置页那一节「会话管理」：只借宿主公开的登记面，删除一行都不新造**。
    - 座位是宿主的 `settings.section`（一条 list 条目）：条目带 `id` / `order` / `label` / `locale` / `inject`，
      宿主把它投影成导航那一行并按 `settings.section.view` 的 `only` 过滤渲染
      （`packages/client/ui-settings/src/client/contract/slots.ts:67-88`；官方示例同文件 :5519；
      内置排布 account -10、general 0、models 10、plugins 15、remote-connection 25，本插件取 12）。
    - **宿主给一节的只有 `close`**：契约里写明 owner props 就这一项
      （`SettingsSectionOwnerProps`，同文件 :165-175「a section's data arrives through its own inject
      faces and stores」），所以清单、归档集、动词都得由条目自己带进来 —— 不能指望宿主喂数据。
      `label` 必须是 thunk：宿主换语言时重读 label，不会重读拼死的字符串（本插件写成 `() => t('mgmtNav')`）。
    - 数据两份、来源都是宿主的公开 store：`ctx.sessions.list`（硬依赖，已在 inject 清单里）与
      `ctx.get('workspaces')` 那份 store 的 `items` 与 `archivedSessionIds`（**可选**取法，框架文档就是这么写的；
      没挂上就当没有归档条目、每条都退成"未关联工作区"）。两者都订阅变化，订不上或读砸了有那一格的
      **重试**兜着（`ctx.sessions.refresh()`）——
      面板不自己攒一份清单或归档账，也不绕去 `ctx.remote.*` 拼调用。
    - 归档只用宿主公开动词：`ctx.uiWorkspace.archiveSession(id, options?)` / `unarchiveSession(id)`
      （出处 `packages/client/ui-workspace/src/client/navigation.ts` 与运行时 API 目录里 `uiWorkspace`
      那份清单），与菜单那一路的归档是同一个动词，不新造第二条路。**两步走**：先不带 `stopActivity` 问，
      宿主回 `workspace/session-active` 时读它的 `rpcError.details.activity`（读法照宿主自己那一处
      `packages/client/ui-workspace/src/client/index.ts:445-452`）立「要停止并归档这条会话吗？」的确认，
      用户点头才带 `stopActivity` 再问一次 —— **绝不偷偷停用户正在跑的回合**；批量归档干脆一条都不停，
      只跳过运行中的并报数。活动清单里的 `kind` 是各功能自己注册的（`turn` / `subagent` / `job` /
      `schedule`，见 `packages/core/agent/src/types.ts:22` 等），认不出的照数报，不漏项。
      这一节**不做"打开会话"**：台账那一行只给状态与归档 / 删除，切会话仍走侧栏（照既定的界面形态）。
    - 两颗筛选下拉用宿主的 `Menu`（`portal` 到 body）：就地画会被滚动的选项列剪掉。trigger 是插件按
      宿主边框刻度（`--dsw-alias-border-l4` / `-l3`）自己描的 32px 按钮，与宿主 `Input` 排在同一条线上。
      表格、状态色、focus 环、半选这些都不自创口径：边框与卡片底用
      `--dsw-alias-border-l2` / `--dsw-alias-bg-layer-1`（`packages/client/ui-theme/src/styles/design-platform.css:182-202`），
      三档状态色用 `--dsw-alias-state-{success,warn,business}-primary`（同文件 :280-298），
      focus 那两行的写法照宿主自己那两处（`ui-primitives/src/client/ImageLightbox.module.css:54`），
      原生 checkbox 的半选只能现场设（`indeterminate` 没有属性写法），所以留一个 ref 回调。
    - 设置导航里那一行的字形用宿主公开的 `settings.section.icon`（登记的 id 必须等于那一节的 id，
      对不上就不画；`packages/client/ui-settings/src/client/contract/slots.ts:81-88、177-183`）：
      按钮、文字与选中态都还在宿主手里，插件只交一枚**宿主官方**的归档字形、尺寸听宿主那一格给的
      （拿不到合理尺寸就退回 16，不画成一个点），颜色 `inherit` 跟着那一格走，不自己描一笔 svg。
    - 删除这件事**一行都不新造**：单条删除立的是 `shell.overlay` 里那**同一个**待确认
      （`deleteRequest` 那份 store），批量是逐条 `await askHostDelete(id)` —— 既有那条
      `POST /session-expand/delete` 没有批处理动词，插件也不假装有一个；
      于是 fail-closed、连带范围、`retired` 点名、送不走时那句人话与出路全都还是同一套。
    - 列表**照同一条边界过滤**：`origin === 'subagent'` 的行不单列（菜单那一路会随母会话一起带走），
      `blank === true` 的行也不单列 —— 那是宿主给"还没发过言的新会话"留的草稿位，没有标题，
      留在台账里只会显成一行工作目录名。两个判据都用宿主自己清单里的字段：
      `packages/api/session-controller/src/client/sessions/service.ts:44-51`（"Filtering stays with
      the consumer：store 带着所有行，侧栏自己也只挑一条空白行显"）与同目录 `lineage.ts:22-31`
      （"lists hide blank sessions"），接口那侧的字段形状见 `types.ts:145-159`。
      **不要改成按名字长短筛**：名字是宿主 displayTitle 退出来的，不是判据。
      分叉出去的会话是独立一行。**读不出宿主那份清单**时面板说"读不出"（读失败不当成"还在读"），
      既不挂着"在读"骗人，也不画一张空表当"没有会话"。
17. **手动压缩这一层：顶掉宿主的 `/compact`，但压的一行都不重写**。
    - **借实现，不自建**：压缩引擎被 DSH 关在它自己的隔离组里 ——
      `packages/bundle/web-app/presets/standard.patch.yml:69-81` 写的是 `id: compaction` 那个组
      `group: true` 且 `isolate: { compaction: true }`，组里才是 `compaction-basic` 与 `command-compact`。
      隔离过的服务名在组外解析到另一个标签，所以插件**拿不到引擎**：真机实测
      `ctx.get('compaction')` 恒回 `undefined`，`ctx.inject(['compaction'], 回调)` 的回调根本不跑。
      但同一组把 `/compact` 登记进了**全局命令表**（`ctx.commands` 没被隔离），于是插件在顶名之前
      先 `ctx.commands.find(agent, 'compact')` 把那份定义抓下来，再拿**换过取消源的调用参数**去跑
      它的处理器（`src/compact.ts:startCompact`）：压哪一段、写哪些 `compaction/*` 事件、怎么落盘，
      全是宿主自己的账。**别退回"插件自己调 `ctx.compaction.compactNow`"那种写法**，它在组外必然落空。
    - 顶名字靠宿主自己的分层登记：命令表先放全局、再按作用域链覆盖，"the nearest scope's entry
      wins a name"（`packages/core/scope/src/store.ts:201-217`；`CommandRuntime.view()` 用的就是
      这份合并结果，`packages/interaction/commands/src/index.ts:469-472`）。宿主那条在全局层，
      **往全局再登记一次同名会直接抛**（同文件 :102-104），所以只能往这个 Agent 那一层登记。
    - 而从 `agent.ctx` 那一层登记，还得**先在那个作用域里开一层 commands 注入**：
      直接读 `agent.ctx.commands` 会被 cordis 的注入闸门挡掉，真机实测回的是
      `cannot get property "commands" without inject` —— 现象最坏：这一层**静默不生效**，
      命令表里仍是宿主那份。宿主的每-Agent 挂载用的就是这条写法
      （`packages/subagent/subagent-dsh-sdk/tests/fixtures/loader/scoped-tool-subagent.ts:18-27`），
      本插件照它写 `agent.ctx.inject(['commands'], (scoped) => scoped.commands.register(...))`。
      注入来的子上下文沿原型链继承作用域键，所以登记的还是这个 Agent 那一层；
      子 fiber 随这条会话一起收，遮蔽的寿命就是它活着的时间。
    - 挂哪条会话：`agent/created`（带 `{ global: true }`，照宿主自己那条写法，
      `packages/api/session-controller/src/state/listener.ts:46`）+ 对**已经活着的**补一次
      `ctx.agents.list()`；`agent/disposed` 用来清账，同一条会话以后再打开还能重新顶一次。
      这条事件是**串行**派发、监听者抛错会把这条会话的创建一起判失败
      （`packages/core/agent/src/index.ts:570-583`），所以本层的监听器一次都不许抛。
    - 四条不许改的写法：①交回宿主处理器时**只换 `signal`**（一份永不因断连 abort 的），
      其余字段原样，否则就不是宿主的账了；②本层处理器**只等 `COMPACT_GRACE_MS`（0.5 秒）**：
      到点就回一个**带状态话的 `success`**（「正在压缩上下文」）、把那一趟留在宿主手里。死等就是原毛病（那场
      `withAbort` 赛跑会在
      断连时把 `command/done` 写成假 error，而活儿其实还在跑）；完全不等又会在"这条会话压根没东西
      可压"时连宿主几十毫秒就给的那句原话都拿不到，界面只会剩一句状态话，用户以为还在压、其实什么都没压
      （真机实测过这种会话）；③遮蔽登记之前
      **先抓定义**，登记之后合并视图里只剩我们那份，再也抓不到宿主的了。
      ④命令说明与 `definitionId` 都**逐字照搬宿主那份**，所以登记之后的自查比的是
      `ctx.commands.find(agent, 'compact')` 回的那一份的 `handler` 是不是我们那个函数本身
      （宿主把 handler 原样存进 normalized 那份，`packages/interaction/commands/src/index.ts:210-224`）；
      比说明与身份不行 —— 那两处与宿主一模一样，正是这次要的口径。
      四条都钉在 `tests/compact.test.mjs`（含两条直接对源码形状的）。
    - 即时反馈留着：四道当场判据 —— 带参数拒（与宿主同判据，
      `packages/compaction/command-compact/src/index.ts:64-66`）、没抓住宿主定义就说压不成（宿主那句）、
      这条会话上已经有一趟我们派出去的在跑就拒、这一轮还没收口就拒（用宿主给编辑功能那把同一尺子
      `ctx.agents.turnBoundaryOf(...).openTurnStartSeq`）。藏在引擎深处的忙线（例如自动压缩正占着）
      由那"一眼"接住：宿主回什么就照原话回界面，插件不另编说法。
    - 文案口径：**拒答三句全是宿主的原话**（`HOST_USAGE_TEXT` = `:15`、`HOST_NOT_NOW_TEXT` = `:30`、
      第三种是宿主抛出来的原因原样贴）。三种"现在压不成"（没宿主定义 / 已有一趟在跑 / 这一轮没收口）
      **共用宿主那一句**——原版本来就把它们揉进同一句里的 "or the agent is not idle"；分不清是谁拦的就在
      日志里点名（`CompactRunDeps.refuse` 收 `'no-host-compact' | 'already-running' | 'turn-open'`）。
      半秒内宿主给了结论就**整份原样转交**它的 `CommandResult`（含 `sourceEventSeq`），一个字不加。
      **插件自己的话只有一句**：`COMPACT_RUNNING_TEXT` =「正在压缩上下文」，用在交回后台、命令当场收口那一刻。
      它不是装饰：回执不带 text 时宿主卡片会退回兜底词「已完成」（`GenericCommandCard.tsx:18-27` 取
      `t('command.done')`），那句读起来像"已经压完了"；用词跟着宿主自己的表
      （`message.compaction.running` 中文「正在压缩…」、英文「Compacting context…」，`locale.ts:166` 与 `:395`），
      而替换记录一落地卡片就自己换成宿主的「已压缩 N 条…」，这一行只在中间那几十秒有效。
      为什么只写这一句、不再多写：宿主服务端读不到界面语言
      （整套 DSH 里 `accept-language` 零命中；语言偏好只有用户显式选过才写进 host user-settings，
      否则每个浏览器自己按 `navigator.languages` 现算，`packages/client/locale/README.md:90`），
      命令出口又只有一句成品话（`packages/interaction/commands/src/types.ts:34-41`），界面还不翻译日志里的
      文本（`conversation-nodes/command.ts:50-69` 的 :67）—— 每多自写一句就得替它挑一种语言。
      所以 `COMPACT_COPY`、`compactText()`、`COMPACT_ECHO_ZH`、`compactEchoText()` 和这条命令上的
      中英并列**全部删掉了**（状态话也只写中文一种），别按编辑那一路的口径把它们加回来。
      命令**说明**那行本来就有中文：它是宿主按界面语言画的 face（实测中文界面显的是「压缩 · 压缩以上对话内容」）。
    - 退场要等后台那一趟结算完（`src/index.ts` 最后那条 effect）：`compaction/start` 是宿主的
      压缩锁，留下一条没配对的 start 会让下一次压缩直接被拒
      （`packages/compaction/compaction-basic/src/region.ts:309-319`）。插件先退场则逐条收回遮蔽，
      这些会话随后又走宿主的 `/compact`。
    - 代价三条要认：①那句状态话只写了一种语言（中文），换界面语言不会跟着变 —— 这是"尽量少自写"的
      必然结果；②宿主自己回的那几句（`No compactable history yet.` 这类）在非英文界面仍是英文，
      因为它不翻译日志文本；③这台装配连 `/compact` 都没有时（没装压缩那一组）本层一条都不顶，
      绝不凭空造一条只会报错的同名命令。

18. **`/` 菜单里那一行的款式与号码：图标与本地化标题只有两种来路，号码用位置号**。
    - 来路只有两条（`packages/client/ui-commands/src/client/presentation.ts:33-64` 与其 README.md:42）：
      ①`definitionId` 是那 6 个一方命令之一（goal/plan/feedback/compact/permission/export），face 是宿主
      按界面语言写死的一整套；②一份**客户端贡献**（`ctx.commandUi.register`，
      `src/client/contract.ts:96-109`），`label()` / `description()` / `icon` 自己给，
      **每次开菜单都重读**，所以跟着界面语言变。第三方登记进宿主目录的命令只能显示 `name` 与服务端
      存好的那句成品字符串（界面不翻译目录里的说明）——这就是从前那一行"跟别人不一样"的原因。
      `/model`、`/file` 那两行地道的是②，本插件这一行也是②。
    - 贡献的名字**不许**与宿主目录里任何一行同名：撞名发生在生成候选项那一步，是抛错，
      整个 `/` 菜单都开不出来（同包 `src/client/service.ts:238-248`）。所以宿主目录里那条
      `edit-message` 必须撤走，编辑改走 `POST /session-expand/edit`（见 15 与 src/edit-route.ts 头注）。
    - 号码口径：那一行选中后用的 token 与行上那颗「编辑」按钮**同一个位置号**（`/编辑#8`），
      正文与"会退回几条"按最新一版算；别把站在成员表里那条替换记录的号当身份用，
      那样同一消息在两个入口会显示成两个数字。行容器带 `data-dshsession-seq` 就是给真浏览器层
      按序号点名用的——宿主会卸载视口外的行，按 DOM 顺序捞"最后一条"实测会捞错。

## 项目结构

```text
session-expand/
├── package.json              # 包元数据与 DSH 声明（peer/dev 分工、engines.dsh、dsh.client）
├── cordis.patch.yml          # bundle 入口：一行 Host 插件
├── icon.svg
├── src/
│   ├── index.ts              # 宿主半区：登记投影单元 + 自登记的三条 HTTP 路由（读附件字节、删会话、改提问）
│   │                         #   + 把请求里的新附件落成 durable 块（saveImages / fileUploads.resolve）
│   │                         #   + 在每个会话自己的作用域里顶掉宿主的 /compact（借它的处理器、只换取消信号）
│   ├── attachment-route.ts   # 已入库文件的字节交回浏览器：只读 GET 路由的解析与守卫
│   ├── route-http.ts         # 两条写路由共用的 HTTP 外壳：只认 POST、同源判定、JSON 收发、有界请求体
│   ├── edit-route.ts         # 改提问那条写路由的门面：守门 + 解析（args 沿用命令行那段 JSON）+ 附件形状 + 只回码不回文案
│   ├── session-delete.ts     # 删除会话：核对位置、整树顺序、停活与活会话的拒、删盘与账本收尾（纯逻辑，盘上动作由 index.ts 注入）
│   ├── compact.ts            # 顶掉宿主的 /compact：借它那份定义、只换取消信号，命令只等半秒就交回后台；拒答三句全是宿主原话，交回后台只带一句状态话「正在压缩上下文」（纯逻辑，不碰 ctx）
│   ├── state.ts              # 纯折叠：事件流水账 → 已替换/已回退/有效轮次/版本清单 + 要点名的两行身份（离线可测）
│   ├── edit.ts               # 纯计划 + 落账：定位、替换区间、附件保留清单筛选、flush、followup 唤醒
│   ├── types.ts              # 宿主接缝结构声明 + 投影读数形状 + 两处 declare module
│   ├── client.ts             # 浏览器半区：接管 user 行渲染 + 把编辑送进宿主发送框（芯片认领、取消、框里有正文时直接覆盖、正文 @ 引用复原成芯片、把这条自带的图片与文件搬进宿主附件栏、只列没搬成的那一排）+ 往宿主 `/` 指令面注册那行带图标的「编辑 edit」（选中即编辑最后一条提问）+ 会话菜单里的「删除会话」与它的确认框（经典脚本形状）
│   └── client-globals.d.ts   # window.__ModuleLoader__ 的局部声明
├── scripts/
│   ├── clean-lib.mjs         # 构建前清空 lib/
│   ├── finalize-client.mjs   # 剥掉 export {} 并断言经典脚本形状
│   └── check-manifest.mjs    # CONTRIBUTING 必需字段的可执行断言
├── tests/
│   ├── state.test.mjs        # 折叠与读数：替换/回退/连续编辑/轮次口径/要点名的两行身份
│   ├── command.test.mjs      # 宿主侧命令登记与处理器：收附件声明、附件与原附件合并、拒绝分支、投影单元形状、那条只读路由的登记
│   ├── attachment-route.test.mjs # 那条只读路由本身：方法限定、本人限定、参数守卫、分块流式、读不出时怎么答
│   ├── session-delete.test.mjs # 删除这件事本身：守门先后、整树顺序、活会话整单拒、路径不合格不碰盘、删一半怎么说、收尾降级
│   ├── compact.test.mjs     # 手动压缩那一层：顶没顶掉（比处理器身份）、抓到的是谁的定义、只换了取消信号、只等半秒、拒答三句全是宿主原话 + 一句状态话「正在压缩上下文」（定论整份转交）、退场等结算
│   ├── edit.test.mjs         # 计划与守卫：区间、原附件保留、新附件合并、联动清单形状、拒绝分支、落账调用顺序
│   ├── edit-route.test.mjs   # 改提问那条写路由的门面（假 deps，不碰宿主）：只认 POST、同源与本人、有界请求体、外壳与附件形状逐项、只回码不回文案、码表十五项无重复
│   ├── client-copy.test.mjs  # 界面用到的文案键与中英字典逐条对账（含确认框那句逐字钉住）；样式只用宿主变量
│   ├── client-props.test.mjs # 钉住「注入成员 ↔ 组件取用属性」与「编辑只用宿主门面和座位」，防整类渲染崩溃
│   ├── client-render.test.mjs# 替身 React + **按宿主口径行事的发送框替身**（含 detect/剪贴板两套坐标、引用芯片、宿主选文件入口与两条取字节的路）：行渲染两态 + 编辑进发送框全流程
│   ├── live-session.test.mjs # 用宿主真实 Session 类校验：记录被接受、模型可见历史按有效会话、成员表与宿主一致
│   └── live/
│       ├── api-e2e.mjs       # 真机接口验收：走完整流程核对事件、读数与页面模块表；再当场拒一条活会话、真删一条冷会话（盘上目录与清单都现场核对）
│       └── browser-e2e.mjs   # 界面层验收：Playwright 点一遍芯片/确认框/红色 ✕ + 会话菜单里那行删除（图标、红色、排位、确认框、被拒时的人话）+ 数字判定 + 零未捕获异常
├── locale/{en,zh}.json       # 展示元信息（meta.title / description / detail）
├── docs/DETAIL.md            # 插件详情页（英文）
├── docs/DETAIL.zh.md         # 插件详情页（中文）
├── tsconfig.host.json        # NodeNext，tsc 发射 lib/{index,attachment-route,state,edit,types}.js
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
