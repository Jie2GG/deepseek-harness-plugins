/**
 * session-expand（会话增强）— 浏览器半区：用户消息行的版本切换 + 把编辑交给 DSH 官方发送框。
 *
 * 为什么要插件自己画这一行：要在原位显示改后的正文就必须接管 —— `conversation.chat.node` 是
 * keyed 座位，人看的对话记录又只画 append-origin 事件（宿主声明见
 * packages/client/ui-chat/src/client/contract/slots.ts:465-477 与
 * packages/client/ui-chat/src/client/conversation-nodes/message.ts:87），替换版消息不会自己长出气泡。
 * 接管会顶掉宿主那一行的外壳与行动条，所以本半区的口径是「外壳与零件一律贴官方」：
 *
 * 1. 正文交回宿主的 `conversation.chat.user.content` 工厂渲染 —— 气泡本体是宿主画的。
 * 2. 行动条按宿主官方尺寸口径拼（`chat/MessageItem.module.css:3-21` 与
 *    `chat/MessageIconActions.module.css:5-108`），零件取自宿主通用组件包（官方图标、
 *    `Tooltip`、`Button`、`Modal`、`useClipboardCopy`）。官方行动条组件本身没导出，只能照口径拼。
 * 3. 版本切换器 `< i/n >` 在行动条**时间左侧**：一条消息被改过几版就有几版，第 1 版是原文。
 *    切换是纯视图：不写日志、不改会话，模型看到的仍是最新版。
 * 4. 切换时下方历史同步切换。机制分两条，都不动宿主实现：
 *    - 我们拥有的 `user` 行：属于未选中分支的直接不渲染（空行由宿主按无内容处理）。
 *    - 别人家的行（助手、进程、上下文等）：宿主没给插件设可见性的接口
 *      （节点的 `visibility` 只有产出该行的 definition 能设），所以插件写自己的样式，
 *      按宿主行上已有的 `data-chat-turn` / `data-chat-flow-kind` / `data-chat-group-key` 钩子，
 *      并用 `[data-conversation-session="<id>"]` 限定到本会话，隐藏未选中版本占用的轮次。
 *      只隐藏**分支专属**的行（白名单），宿主的系统提示与继承历史一律不动；
 *      没有编辑过的会话不会产生任何隐藏规则。哪天宿主改了这些钩子，退化后果只是"不隐藏"。
 *    - 本插件自己产生的两行杂项（编辑成功的命令留痕、「已请求继续生成」的续跑回执）：
 *      这两条记录是走宿主接口的必然产物（不记就等于改宿主），只在界面上不显示。
 *      命令行没有 `data-chat-turn`（实测），按轮次盖不住；而按类别批量隐藏又会把别人的
 *      `/goal`、`/compact` 留痕一起吃掉，所以改成按宿主挂在行上的 `data-chat-node-key`
 *      **逐行点名**（身份清单来自读数 `quiet`，里面只有我们自己的 id）。
 * 5. 编辑：点「编辑」不再原地换编辑框，而是把这条提问**送进 DSH 官方发送框** ——
 *    行首一枚宿主渲染的「编辑」芯片（宿主的命令认领机制），后面是消息正文，
 *    发送框照常能补 `/`、`@`、加图片文件，位置也不用插件管（菜单本来就长在发送框上方）。
 * 6. 为什么必须有那枚芯片：宿主只在「行首是某个补全源的触发字符」时才把这行交给源裁决
 *    （packages/client/ui-input-trigger/src/client/controller.ts:386-393：
 *    `if (src.matchEnter === undefined || !line.startsWith(src.trigger)) continue`），
 *    而它自己的默认发言 `session.prompt(content, mode, signal, requestId)` 不带 surfaceOp
 *    （packages/api/session-controller/src/client/sessions/session.ts:271-324）。
 *    所以纯正文草稿拦不住"再发一条新消息"，只有事后改写日志一条满是竞态的退路。
 *    芯片占了行首，发送就走我们认领的 `claim.submit`：一次编辑只落一条替换记录。
 * 7. 编辑模式的一切状态都跟着宿主的事实走，插件不私藏判断：
 *    - 载入：`ctx.conversation.input.for(会话作用域 ctx)` 取 `SessionInput`（公开门面），
 *      先问 `requestDraftInitialization(binding, { prompt, whenDraftExists: 'keep' })`
 *      ——'applied' 就是空框、宿主已把正文写进去；'preserved' 就是框里已有正文，**直接覆盖、不再弹窗**
 *      （那份正文先进 `draftBackups`，点红色 ✕ 退出编辑会原样还回去）；'blocked' 就是上一条正在发送
 *      （提示一下，不进编辑态）。见 facade.ts:357-376。
 *    - 成芯片：`setDraft` 走的是宿主的离散更新，正文和修订号是**同步**发布的
 *      （facade.ts:272 → runtime.ts:222-226 discrete → facade.ts:252-255 rev+1 → 770-773 publish），
 *      所以紧接着读 `state.getSnapshot().draftRev` 就是宿主此刻认的号，
 *      `beginCommand(claim, { start: 0, end: token 长度, draftRev })` 当场能过 CAS
 *      （facade.ts:602-623）。没接上也不影响正确性：正文前的字面 token 在发送时会被
 *      我们自己的 `matchEnter` 认领，语义一致，只是那一秒少个芯片外观。
 *    - 正文里的 `@` 文件/目录引用：预填走 `setDraft`，而宿主对这个动词的定义就是
 *      「换成纯文本，抹掉行内引用芯片」（contract/input.ts:194-195），所以引用会先变成
 *      一长段 `@绝对路径` 的文本引用。插件随后用公开的 `insertReference`（同文件 178-181，
 *      门槛 facade.ts:633-638）把这些位置原地换回宿主自己的引用芯片，外观就跟初次发送
 *      那一行一致。只有宿主确认路径还存在的引用才换（判定口径照
 *      ui-reference/src/client/path-presence.ts:69-79）；芯片的剪贴板文本就是原来那段
 *      `@路径`，所以换与不换**都不改正文一个字**，发出去的消息与模型输入完全相同。
 *    - 发送：宿主提交机把「芯片后面的正文 + 发送框里的附件」交给 `claim.submit`
 *      （facade.ts:918-924：声明了 `attachments: true` 才序列化附件），我们在里面调
 *      `/edit-message` 命令；成功由宿主自己清空发送框（`commit-draft`）。
 *    - 取消：发送按钮**左侧**那颗红色 ✕ —— 座位 `conversation.input.right`，
 *      宿主自己的定义就是"Compact controls before the composer submit action"
 *      （contract/slots.ts:320-325）。用户直接把芯片删掉也算取消：提交机会把相位从
 *      `claimed` 退回 `plain`（machine.ts:99-104），我们订阅到这个事实就清掉编辑态。
 *      被我们覆盖掉的发送框草稿备份一份，取消时原样还回去。
 *      这颗排到模型选择框**右边**、发送键左边（宿主没有那个座位，靠 flex `order` 实现，
 *      还要补掉宿主那一行里多出来的一道 gap，见下面 CSS 里的 `button.dshsession-cancel`）；
 *      整颗照宿主自己那颗加号（同一枚官方字形、同一颗 32px 灰底圆钮），只是转了 45° 当 ✕、
 *      笔画用宿主主题的错误色。
 *    - 刷新：宿主的草稿留存会把芯片带回来，`resolveClaim` 问到我们的 `matchClaim`，
 *      按 token 里的序号重新认领，编辑态照旧（备份丢了，取消就只剩清空）。
 * 8. 顺手也给会话列表加了一行「删除会话」：坐在宿主自己的会话「…」菜单里
 *    （`ctx.contextMenus.register({ target: 'session' })`，宿主那几行的同一份扩展点），
 *    图标走宿主的 keyed 图标槽 `contextMenu.icon`，破坏性的红色由宿主自己的 `danger` 口径给。
 *    点它只立起一次「待确认」，真正的确认框长在整帧浮层座位 `shell.overlay`——菜单点完就整个卸载，
 *    撑不住一个要比它活得更久的弹窗（宿主自己的改名/归档确认框也是这么分的，
 *    packages/client/ui-workspace/src/client/index.ts:412-421）。
 *    确认框用宿主的 `Modal` + `Button`，那颗「删除」照宿主「删除工作目录」弹窗的口径：
 *    还是描边按钮，只把文字染成主题错误色（rows/WorkspaceDialogs.tsx:115-139 与
 *    rows/WorkspaceBrowser.module.css:594-609）。为什么非得插件自己删：这版 DSH **没有删除会话这个动词**
 *    （存储侧只有 create/open/flush/stat/list，人机接口侧只有归档/置顶/改名/分叉），
 *    所以这一下走宿主半区那条 `POST /session-expand/delete`，依据与全部取舍见 src/session-delete.ts 头注。
 *
 * 状态从宿主来：版本清单、有效成员、轮数与退出条数都读宿主投影 `sessionEdit` 的读数
 * （`useProjection`），浏览器不自己折叠事件。
 *
 * 文件写成宿主要求的经典脚本形状：`window.__ModuleLoader__.load({ id, factory })`。
 * 运行期依赖只有页面模块表里的两份共享模块：`react` 与宿主通用组件包
 * `@deepseek-ai/dsh-client-ui-primitives/client`（模块表基座成员，见
 * packages/client/web/src/platform.ts:12-19；`<id>/client` 与裸包名解析到同一份导出，见
 * packages/client/modules/src/client/manifest.ts:271-279）。样式只用宿主主题与字号变量。
 *
 * @module @jie2gg/dsh-plugin-session-expand/client
 */

import type { BlockLike } from './types.ts'

window.__ModuleLoader__.load({
  id: '@jie2gg/dsh-plugin-session-expand',
  factory(require: (specifier: string) => unknown) {
    const React = require('react') as any
    const h = React.createElement

    /**
     * 宿主官方零件。取不到就让整个客户端半区不激活：用户行会退回宿主官方渲染、
     * 编辑入口消失，并在启动审计里点名——比一行空白好得多，也更早在验收里暴露。
     */
    const {
      Button, IconCheckOutlineRegular, IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular,
      IconCloseOutlineRegular, IconCopyOutlineRegular, IconEditOutlineRegular, IconPlusOutlineMedium,
      IconTrashOutlineRegular,
      Modal, Tooltip, useClipboardCopy,
      FileTypeIcon, fileExtension, fileSizeText,
      // 设置页那一节的零件：搜索框与那颗筛选下拉用的宿主官方 Menu，外加两枚字形。
      Input, Menu, IconArchiveOutlineRegular, IconChevronDownOutlineRegular, IconSearchOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives/client') as {
      Button: any
      /** 取消那颗的笔画：就用宿主那颗加号的同一枚官方字形，转 45° 当 ✕（推导见 CSS 那一大段）。 */
      IconPlusOutlineMedium: any
      /** 删除这一行右边的垃圾桶：宿主自己那几行破坏性动作用的就是这一枚官方字形。 */
      IconTrashOutlineRegular: any
      IconCheckOutlineRegular: any
      IconChevronLeftOutlineRegular: any
      IconChevronRightOutlineRegular: any
      IconCloseOutlineRegular: any
      IconCopyOutlineRegular: any
      IconEditOutlineRegular: any
      /** 宿主的文件图标与"文件卡"那套口径参数（附件联动清单照宿主 UserContent 的画法）。 */
      FileTypeIcon: any
      fileExtension: (path: string) => string
      fileSizeText: (bytes: number) => string
      Modal: any
      Tooltip: any
      useClipboardCopy: (text: string) => { readonly copied: boolean; readonly onCopy: () => void }
      /** 设置页面板用的宿主官方件（导出名见 packages/client/ui-primitives/src/client/index.ts）。 */
      Input: any
      /** 宿主那份下拉/菜单的共用实现：这一节的两颗筛选用它，卡片自己 portal 到 body。 */
      Menu: any
      /** 这一节在设置导航里那枚字形：用宿主官方的归档图标，把默认那枚齿轮换掉。 */
      IconArchiveOutlineRegular: any
      IconChevronDownOutlineRegular: any
      IconSearchOutlineRegular: any
    }

    /** 本插件文案命名空间。 */
    const NS = 'session'
    /** 宿主投影读数键；与 src/index.ts 的 PROJECTION_KEY 一致。 */
    const PROJECTION_KEY = 'sessionEdit'
    /**
     * 编辑落盘那条写路由的**文档相对**路径（不带前导斜杠，与 DELETE_ROUTE、ATTACHMENT_ROUTE 同一口径）。
     * 请求体是 `{sessionId, args, attachments}`：`args` 就是从前送进命令行的那一段 JSON 文本
     * （`{"seq":…,"text":"…","keepAttachments":[…]}`），一个字没改 —— 定位与正文的解析口径、
     * 那十个拒绝码，都还是宿主半区 `parseRequest` 一处说了算。
     * 为什么不再是 `/edit-message` 这条宿主命令：依据写在 src/edit-route.ts 头注
     * （图标与本地化标题只有浏览器这侧画得出来，而浏览器的贡献不许与宿主目录行同名）。
     */
    const EDIT_ROUTE = 'session-expand/edit'
    /**
     * 设置页那一节的身份与排布。宿主把 `settings.section` 的条目投影成设置面板的导航行，
     * 条目的 `id` 同时是 `settings.section.view` 的过滤键与可选图标槽的键
     * （`packages/client/ui-settings/src/client/contract/slots.ts:67-88`）。
     * 内置条目占着 account -10、general 0、models 10、plugins 15、remote-connection 25，
     * 这一节坐 12：紧跟「模型」、在「插件」之前，不与任何内置项抢位。
     */
    const SETTINGS_SECTION_ID = 'session-expand.sessions'
    const SETTINGS_SECTION_ORDER = 12
    /** 面板上那三档归档状态筛选的取值（宿主没有"会话状态"这个概念，归档集就是它的口径）。 */
    type MgmtFilter = 'all' | 'unarchived' | 'archived'
    /** 最后一版的窗口上界：与 src/types.ts 的 OPEN_WINDOW 一致（读数走 JSON，这里本地复制）。 */
    const OPEN_WINDOW = Number.MAX_SAFE_INTEGER
    /**
     * 「编辑」芯片的身份：就是菜单里那一行的名字（`ctx.commandUi.register` 用的也是它，同一件事两面共用）。
     * 宿主只把 `claim.name` 当认领方的身份用 —— 画在芯片的 DOM 上
     * （packages/client/ui-conversation/src/client/input/editor/command-chip-node.tsx:75）
     * 与输入栏那侧读一下（skeleton/InputBar.tsx:423），**不去宿主目录里查有没有这条命令**，
     * 所以目录行撤走之后这一句照样成立。界面也据此认出"现在这枚芯片是我们的编辑模式"，
     * 芯片被删、被别的命令顶掉都算退出编辑。从前它写的是宿主命令名 `edit-message`。
     */
    const EDIT_CLAIM_NAME = 'edit'
    /**
     * 芯片 token 的字面主干**兜底值**：行首 `<主干><提问序号>`，序号就是那条提问的记录序号。
     * 中文界面用的是语言字典里的 `tokenBase`（显示成 `/编辑#8`）；这一份是字典取不到时的兜底，
     * 也是英文界面用的那一份。解析时两种主干都认（见 `EDIT_TOKEN_BASES`）。
     */
    const EDIT_TOKEN_BASE = '/edit#'
    /** token 与正文之间的参数分隔（宿主口径：命令 spelling 后跟一个分隔空格，见 CommandClaim.token）。 */
    const ARG_SEPARATOR = ' '
    /** 宿主的 detect 坐标里一枚芯片只算一个 U+FFFC（src/client/input/editor/projection.ts:3-4「the opaque-reference invariant」）。 */
    const CHIP_DETECT_WIDTH = 1
    /**
     * 贴芯片之后还要再核对几轮：宿主的"换正文"是异步落地的，晚到的那次写入可能把刚贴上的芯片顶掉。
     * 盯的表是**递增**的：头两轮贴着写入的节拍走（宿主落地那一帧之后立刻补芯片，别让"编辑态在、
     * 芯片还没上"的空档拉长），后面几轮兜住更慢的情况；有界，过完就收手的 —— 那时行首留着字面
     * token，发送语义仍然对（宿主的 `matchEnter` 认它），只是界面上不显示编辑态。
     */
    const CHIP_SETTLE_DELAYS_MS: readonly number[] = [0, 0, 20, 40, 80]
    /**
     * `@` 文件/目录引用的字面语法。宿主把正文里的引用认成芯片的规则在
     * packages/client/ui-reference/src/client/user-text-rules.ts:28-41：`@` 前面不能紧跟非空白，
     * 要么 `@"带空格的路径"` 整段引号，要么 `@` 一路到空白为止，句尾读点不算进引用，
     * 以 `/` 结尾的是目录。这两个规则值宿主**没有导出**（同包 client 入口只有
     * `export type {} from './user-text-rules.ts'`，见 src/client/index.ts:37），
     * 所以这里照同一口径实现一份，判定结果跟界面里那枚芯片一致。
     */
    const MENTION_TOKEN_SOURCE = '(?<!\\S)(@"[^"\\n]+"|@[^\\s]+)'
    /** 引用后面紧跟的句读不算引用本身（宿主同一份名单）。 */
    const MENTION_TAIL_PUNCT = /[.,;:!?，。；：！？]+$/u
    /** 补全源的名字；宿主按「trigger + name」去重，重名会直接抛错，所以带上插件前缀。 */
    const EDIT_SOURCE_NAME = 'session-expand.edit'
    /** 发送框里这几个相位表示草稿正被提交事务占着，别去动它。口径同宿主 facade.ts:106-108。 */
    const FROZEN_PHASES: readonly string[] = ['adjudicating', 'submitting', 'sending']
    /** 取消按钮在它那格座位里的格子键（宿主：list 座位按 id 定位条目）。 */
    const CANCEL_CELL_ID = 'session-expand.cancel'
    /** 发送框上方那条附件联动清单在 `conversation.input.dock` 里的格子键（宿主的 TodoDock 坐在 order 0）。 */
    const ATTACHMENT_CELL_ID = 'session-expand.attachments'
    /**
     * 会话「…」菜单里那颗删除行的贡献 id，同时兼作 `contextMenu.icon` 那枚 keyed 图标槽的键
     * （宿主那一行的图标就是这么挂的：ui-workspace/src/client/index.ts:330-349 用
     * `{ key: 'workspace.delete' }` + 同名 keyed 槽）。
     */
    const DELETE_MENU_ID = 'session-expand.delete'
    /** 删除确认弹窗在 `shell.overlay` 座位里的格子键（宿主的改名/归档确认弹窗也长在这，见 contract/slots.ts）。 */
    const DELETE_CELL_ID = 'session-expand.delete-dialog'
    /**
     * 宿主半区那条删除路由。**文档相对**写法，与 `ATTACHMENT_ROUTE` 同一个理由
     * （见 src/attachment-route.ts:40-46），挂在子路径下时也接得上。
     */
    const DELETE_ROUTE = 'session-expand/delete'
    /**
     * 允许被"按轮次隐藏"的行类别：都是一次分支里专属的内容行。
     * 宿主的系统提示、继承历史不在这个名单里，不按轮次批量收起，
     * 这样宿主默认会话的骨架不会因为我们切换版本而少东西。
     * 命令行也不在名单里：它没有 `data-chat-turn`，批量隐藏会把别人的 /goal、/compact 一起吃掉，
     * 所以我们自己那条命令的留痕走逐行点名。
     */
    const HIDE_KINDS: readonly string[] = [
      'assistant-step', 'turn-process', 'turn-tail', 'context', 'tool-call',
      'steering', 'turn-trigger', 'question-reply',
    ]
    /** 命令留痕行的定义 kind：宿主那一行的行键前缀就是它（conversation-nodes/command.ts:167）。 */
    const COMMAND_NODE_KIND = 'command'
    /** 提问行与续跑回执共用的定义 kind：回执行的 flow-kind 写的是 `turn-trigger`，行键却来自这里。 */
    const INPUT_MESSAGE_NODE_KIND = 'input-message'

    /**
     * 宿主给每一行挂的身份键：`${kind.length}:${kind}${id}`。
     * 算法取自宿主公开的呈现契约（packages/client/ui-conversation/src/client/contract/conversation.ts:338-340
     * 的 `conversationContextKey`；落到 DOM 见 packages/client/ui-chat/src/client/chat/ChatNodeSeat.tsx:167
     * 的 `data-chat-node-key={routedNode.key}`）。
     * `kind` 是**产出这一行的定义**的名字、`id` 是它自己的业务身份（命令 id / 消息 id）。
     * 真机实测：命令行 `7:commandcmd-…`、回执行 `13:input-message<消息id>`、被编辑的那条提问行同前缀但 id 不同
     * ——所以必须按 id 点名，按类别整片藏会把提问气泡一起删掉。
     */
    function chatNodeKey(kind: string, id: string): string {
      return `${kind.length}:${kind}${id}`
    }

    /**
     * 界面文案。中英两份都要齐：组件里出现的每个键都能在这里查到，
     * 测试会把组件用到的键与这两块逐条对账。
     */
    const DICT: Record<string, Record<string, string>> = {
      zh: {
        edit: '编辑',
        copy: '复制',
        copied: '已复制',
        stepperPrev: '看上一版（更早的正文）',
        stepperNext: '看下一版（更新的正文）',
        stepperLabel: '第 {current} 版，共 {total} 版',
        clockMd: '{m}月{d}日',
        clockYmd: '{y}年{m}月{d}日',
        historyBlocked: '正在回看第 {version} 版历史：点 > 回到最新一版后才能继续发消息。',
        cancelEdit: '取消编辑',
        claimHint: '发送即替换这条提问，并让它后面 {count} 条记录退出当前会话，模型从新内容重新回答。',
        claimHintPlain: '发送即替换这条提问，它后面的内容退出当前会话，模型从新内容重新回答。',
        tokenBase: '/编辑#',
        tokenLabel: '编辑这条提问 {seq}',
        tokenDescription: '这条提问正在发送框里编辑；选它重新贴上编辑标记。',
        menuSection: '会话增强',
        dockTitle: '搬不进发送框的附件',
        dockHint: '这条提问自带的附件本来都该待在发送框里（跟初次发送同一个位置、同一副卡片）；只有下面这些没能搬进去，只能列在这里——这次编辑仍会按原样带上它们，关掉的那件就不带。',
        dockDrop: '这次不带它',
        dockKeep: '这次带上它',
        stageSkipped: '这个附件（{name}）没能放进发送框，这次编辑仍会按原样带上它。',
        sendBusy: '上一条正在发送，等它发完再编辑。',
        editFailed: '这次编辑没有生效。',
        commandUnresolved: '这次编辑没送出去（这条路由没有回应，或这条会话已经不在）。',
        // —— `/` 菜单里那一行的三句话：本地化标题、右侧说明，以及没有可编辑提问时的那句提示。
        //    这一行是浏览器提供的（宿主给第三方目录行画不出图标与本地化标题），
        //    标题与名字不同字时宿主会并排显示名字当别名（见 ui-input-trigger/src/client/MenuView.tsx:186-189），
        //    中文界面读起来就是「编辑 edit」那样。——
        editMenuLabel: '编辑',
        editMenuDescription: '修改本会话中用户发送的消息',
        editMenuNothing: '这条会话还没有你自己发送的提问，暂时没有可编辑的消息。',
        // —— 编辑被宿主半区拒掉时的那十四句话：那边**只回码不回文案**，话在这里按当前界面语言说。——
        editReasonInvalidJson: '这条编辑需要一个 JSON 参数：{"seq":12,"text":"新的提问内容"}',
        editReasonMissingText: '缺少改后的正文',
        editReasonEmptyText: '正文不能为空：第一期只改文字，请写上新的提问内容',
        editReasonBusy: '会话正在生成回复，先停止本轮再编辑',
        editReasonQueued: '还有排队待发的消息，先处理完队列再编辑',
        editReasonNotFound: '没找到这条消息，或它已经不在当前会话记录里',
        editReasonRolledBack: '这条消息已经退出当前有效会话，不能再就地编辑',
        editReasonNotEditable: '这条消息不是你自己发送的提问，第一期不支持编辑',
        editReasonEmptySurface: '这个会话还没有可用于替换的有效消息',
        editReasonInvalidKeep: '"keepAttachments" 要写成附件 id 的数组：不写这个字段就原附件全部保留，写 [] 就一个都不带',
        editReasonForbidden: '这条请求没被接受：只有本人的、同一站点发出来的页面能改这个插件管的会话',
        editReasonBodyInvalid: '这次编辑的请求体不成形：要的是一个 JSON 对象，带 sessionId 与 args 两项',
        editReasonAttachmentInvalid: '这次编辑带的附件不成形：图片要给出类型与内容，文件要给上传凭据',
        editReasonSessionGone: '这条会话现在不在运行中的进程里，改不动了',
        editReasonInternalFailed: '这次编辑在插件内部出了意外，日志里有细节',
        // —— 删除会话：菜单那一行 + 确认框 + 每种拒绝的一句话（宿主半区只回 code，话在这里说）。——
        menuDelete: '删除会话',
        deleteTitle: '要删除会话吗？',
        deleteBody: '此操作将永久删除该会话及其子智能体聊天。删除后无法恢复。',
        deleteConfirm: '删除',
        deleteCancel: '取消',
        deletePending: '正在删除…',
        deleteDone: '已删除会话「{name}」',
        deleteReasonBusy: '这条会话里还有停不下来的活，先等它收手再删。',
        deleteReasonLive: '这条会话还开在这台 DSH 里，而这一次插件没能让它退场（DSH 没有把这个动作交成一个公开动词），所以没有删。可以先归档让它从列表里消失，等 DSH 重启之后再删。',
        deleteArchiveThenDelete: '先归档，再删一次',
        deleteArchivedOnly: '已归档「{name}」：列表里收走了。记录还在盘上——这台 DSH 重启之后再删一次，就真的删掉了。',
        deleteArchiveFailed: '归档也没成，这条会话原样留着：{detail}',
        deleteReasonUnknown: '找不到这条会话，可能已经删过了。',
        deleteReasonSubagent: '这是子智能体派出去的会话，不在会话列表里；删掉派它出来的那条主会话就会一起带走。（分叉出去的会话不一样，它是独立会话，不会被一起删。）',
        deleteReasonBackend: '这台 DSH 的会话存储不是插件能安全删除的那种（多个会话共用一个文件），这次一个字都没删。',
        deleteReasonLocation: '这条会话在盘上的位置对不上号，为了不出意外，这次一个字都没删。',
        deleteReasonRemove: '盘上没删干净；已经拿走的部分不会回来，再删一次或重启 DSH 后再试。',
        deleteReasonStop: '停不下这条会话正在跑的活，这次一个字都没删。',
        deleteReasonStore: '这台 DSH 没给出会话存储，删除用不了。',
        deleteReasonList: '读不出会话清单，这次一个字都没删。',
        deleteReasonForbidden: '只有本人的连接能删会话。',
        deleteReasonOrigin: '这条删除请求不是同一个站点发来的，没删。',
        deleteReasonInvalid: '这条删除请求没被接受，没删。',
        deleteReasonInternal: '插件在删除这一步自己出了意外，没删。',
        deleteReasonTransport: '没连上宿主的删除接口（刷新页面，或确认 DSH 已经重启后再试）。',
        deleteReasonFallback: '这次删除没成功：{detail}',
        // —— 设置页里的「会话管理」：两个筛选下拉、一张表格、计数行与批量文字按钮。——
        mgmtNav: '会话管理',
        mgmtDesc: '搜索、筛选、归档或删除会话。',
        mgmtSearchAria: '搜索会话标题',
        mgmtSearch: '搜索...',
        mgmtAllWorkspaces: '全部工作区',
        mgmtNoWorkspace: '未关联工作区',
        mgmtAllSessions: '全部会话',
        mgmtFilterActive: '未归档',
        mgmtFilterArchived: '已归档',
        mgmtColTitle: '会话标题',
        mgmtColStatus: '状态',
        mgmtColActions: '操作',
        mgmtSelectAll: '全选',
        mgmtSelectOne: '选择 {title}',
        mgmtPicked: '已选择 {count} 个',
        mgmtArchivePicked: '归档已选',
        mgmtDeletePicked: '删除已选',
        mgmtRunning: '运行中',
        mgmtLoading: '正在载入会话…',
        mgmtEmpty: '暂无会话',
        mgmtNoMatches: '没有匹配的会话',
        mgmtLoadFailed: '无法读取会话列表',
        mgmtRetry: '重试',
        mgmtCloseProblem: '关闭',
        mgmtArchive: '归档',
        mgmtUnarchive: '取消归档',
        mgmtPickedTitle: '要删除选中的 {count} 条会话吗？',
        mgmtPickedBody: '此操作将永久删除这些会话及其子智能体聊天。删除后无法恢复。',
        mgmtBusy: '正在删除（{done}/{total}）…',
        mgmtPickedDone: '已删除 {count} 条会话',
        mgmtPickedStopped: '删成 {done} 条，停在「{name}」：{detail}',
        mgmtArchivedPicked: '已归档 {count} 条会话',
        mgmtArchiveStopped: '归档了 {done} 条，停在「{name}」：{detail}',
        mgmtArchivedToast: '已归档「{name}」',
        mgmtUnarchivedToast: '已取消归档「{name}」',
        mgmtActionFailed: '「{name}」没改成：{detail}',
        // 归档一条还在跑的会话：先问一句，并把宿主点名的那些活列出来。
        mgmtStopTitle: '要停止并归档这条会话吗？',
        mgmtStopBody: '「{name}」还有正在进行的工作。归档会先把它停下，停下的工作不会自己接着跑。',
        mgmtStopActivity: '将被停止的工作',
        mgmtStopAction: '停止并归档',
        mgmtStopPending: '正在停止并归档…',
        mgmtActTurn: '进行中的回合',
        mgmtActSubagents: '{count} 个运行中的子智能体',
        mgmtActJobs: '{count} 个后台任务',
        mgmtActSchedules: '{count} 条定时提醒',
        mgmtActOther: '{count} 项其他工作（{kind}）',
        mgmtArchivedSkipped: '已归档 {count} 条会话，{skipped} 条正在运行的已跳过。',
      },
      en: {
        edit: 'Edit',
        copy: 'Copy',
        copied: 'Copied',
        stepperPrev: 'View the previous version (older text)',
        stepperNext: 'View the next version (newer text)',
        stepperLabel: 'Version {current} of {total}',
        clockMd: '{m}/{d}',
        clockYmd: '{y}/{m}/{d}',
        historyBlocked: 'Viewing version {version} of the history: press > to return to the newest version before sending.',
        cancelEdit: 'Cancel editing',
        claimHint: 'Sending replaces this prompt, moves its {count} later records out of the live conversation, and lets the model answer again.',
        claimHintPlain: 'Sending replaces this prompt, moves its later records out of the live conversation, and lets the model answer again.',
        tokenBase: '/edit#',
        tokenLabel: 'Edit this prompt {seq}',
        tokenDescription: 'This prompt is being edited in the composer; pick it to attach the edit marker again.',
        menuSection: 'Session expand',
        dockTitle: 'Attachments that could not move into the send box',
        dockHint: 'Every attachment this prompt carried belongs in the send box (same place, same cards as the first send); only the ones below failed to get there, so they are listed here — this edit still keeps them as they were, and a dropped one leaves.',
        dockDrop: 'Leave this out',
        dockKeep: 'Include this',
        stageSkipped: 'That attachment ({name}) could not be placed into the send box; this edit still keeps it as it was.',
        sendBusy: 'A message is still being sent — wait for it before editing.',
        editFailed: 'The edit did not land.',
        commandUnresolved: 'The edit never reached the Host half (no reply from this route, or the session is gone).',
        // —— The `/` menu row's three strings: localized title, right-aligned description, and the
        //    notice for "nothing to edit yet". The row is client-supplied because a third-party Host
        //    catalog row can never carry a glyph or a localized title; when the title differs from the
        //    name, the Host renders the name beside it as an alias (ui-input-trigger/src/client/MenuView.tsx:186-189). ——
        editMenuLabel: 'Edit',
        editMenuDescription: 'Edit the last message you sent in this session',
        editMenuNothing: 'This session has no prompt of yours to edit yet.',
        // —— Edit refused by the Host half: it returns a code only, never a sentence; the wording lives
        //    here, in the current interface language. ——
        editReasonInvalidJson: 'This edit needs one JSON argument: {"seq":12,"text":"the new prompt"}',
        editReasonMissingText: 'The new message text is missing.',
        editReasonEmptyText: 'The text cannot be empty: this release edits text only, so write a new prompt.',
        editReasonBusy: 'The session is still generating a reply - stop this turn before editing.',
        editReasonQueued: 'Messages are still queued for sending - clear the queue before editing.',
        editReasonNotFound: 'That message was not found, or it no longer belongs to this conversation.',
        editReasonRolledBack: 'That message already left the live conversation, so it cannot be edited in place.',
        editReasonNotEditable: 'That message is not a prompt you sent; this release edits your own prompts only.',
        editReasonEmptySurface: 'This session has no live message to replace yet.',
        editReasonInvalidKeep: '"keepAttachments" must be an array of attachment ids: leave it out to keep every original attachment, or pass [] to keep none.',
        editReasonForbidden: 'This request was not accepted: only your own page on the same origin may edit sessions this plugin owns',
        editReasonBodyInvalid: 'The edit request body is malformed: send a JSON object with sessionId and args',
        editReasonAttachmentInvalid: 'An attachment in this edit is malformed: an image needs its type and data, a file needs its upload receipt',
        editReasonSessionGone: 'This session is no longer live in the running process, so nothing can be edited',
        editReasonInternalFailed: 'The plugin hit an internal error while editing; the log has the detail',
        // —— Delete session: the menu row, the confirmation, and one sentence per refusal
        //    (the Host half answers with a code only; the wording lives here). ——
        menuDelete: 'Delete session',
        deleteTitle: 'Delete this session?',
        deleteBody: 'This permanently deletes the session and its subagent chats. It cannot be undone.',
        deleteConfirm: 'Delete',
        deleteCancel: 'Cancel',
        deletePending: 'Deleting…',
        deleteDone: 'Deleted session “{name}”',
        deleteReasonBusy: 'This session still has work that will not stop — wait for it before deleting.',
        deleteReasonLive: 'This session is still open inside this DSH process, and this time the plugin could not retire it (DSH does not expose that as a public verb), so nothing was deleted. Archive it to get it out of the list, or delete it after restarting DSH.',
        deleteArchiveThenDelete: 'Archive, then delete',
        deleteArchivedOnly: 'Archived “{name}”: it is out of the list now, but its log is still on the machine. Delete it once more after restarting DSH and it is really gone.',
        deleteArchiveFailed: 'Archiving failed too; this session is untouched: {detail}',
        deleteReasonUnknown: 'That session is gone; it may already have been deleted.',
        deleteReasonSubagent: 'That is a session a subagent spawned, so it is not in the session list; delete the session that spawned it and this one goes with it. (A fork is different: it is its own session and never gets deleted along with its source.)',
        deleteReasonBackend: 'This DSH stores sessions in a way the plugin cannot safely delete (many sessions share one file); nothing was deleted.',
        deleteReasonLocation: 'That session did not line up with its on-disk location; nothing was deleted, to be safe.',
        deleteReasonRemove: 'The disk cleanup was incomplete; what was already removed stays removed. Try again, or after restarting DSH.',
        deleteReasonStop: 'The work running in this session would not stop; nothing was deleted.',
        deleteReasonStore: 'This DSH does not expose session storage, so deletion is unavailable.',
        deleteReasonList: 'The session list could not be read; nothing was deleted.',
        deleteReasonForbidden: 'Only your own connection may delete a session.',
        deleteReasonOrigin: 'That delete request came from a different site; nothing was deleted.',
        deleteReasonInvalid: 'That delete request was not accepted; nothing was deleted.',
        deleteReasonInternal: 'The plugin hit an unexpected error while deleting; nothing was deleted.',
        deleteReasonTransport: 'Could not reach the Host delete route (reload the page, or check that DSH has restarted).',
        deleteReasonFallback: 'The delete did not go through: {detail}',
        // —— The Sessions page in Settings: two filter dropdowns, a table,
        //    a selection count line and text bulk actions. ——
        mgmtNav: 'Sessions',
        mgmtDesc: 'Search, filter, archive or delete sessions.',
        mgmtSearchAria: 'Search session titles',
        mgmtSearch: 'Search...',
        mgmtAllWorkspaces: 'All workspaces',
        mgmtNoWorkspace: 'No workspace',
        mgmtAllSessions: 'All sessions',
        mgmtFilterActive: 'Active',
        mgmtFilterArchived: 'Archived',
        mgmtColTitle: 'Session',
        mgmtColStatus: 'State',
        mgmtColActions: 'Actions',
        mgmtSelectAll: 'Select all',
        mgmtSelectOne: 'Select {title}',
        mgmtPicked: '{count} selected',
        mgmtArchivePicked: 'Archive selected',
        mgmtDeletePicked: 'Delete selected',
        mgmtRunning: 'Running',
        mgmtLoading: 'Loading sessions…',
        mgmtEmpty: 'No sessions yet',
        mgmtNoMatches: 'No sessions match',
        mgmtLoadFailed: 'The session list could not be read',
        mgmtRetry: 'Retry',
        mgmtCloseProblem: 'Close',
        mgmtArchive: 'Archive',
        mgmtUnarchive: 'Unarchive',
        mgmtPickedTitle: 'Delete the selected {count} sessions?',
        mgmtPickedBody: 'This permanently deletes these sessions and their subagent chats. It cannot be undone.',
        mgmtBusy: 'Deleting ({done}/{total})…',
        mgmtPickedDone: 'Deleted {count} sessions',
        mgmtPickedStopped: 'Deleted {done}; stopped at “{name}”: {detail}',
        mgmtArchivedPicked: 'Archived {count} sessions',
        mgmtArchiveStopped: 'Archived {done}; stopped at “{name}”: {detail}',
        mgmtArchivedToast: 'Archived “{name}”',
        mgmtUnarchivedToast: 'Unarchived “{name}”',
        mgmtActionFailed: '“{name}” did not go through: {detail}',
        // Archiving a running session asks first, listing the work the Host named.
        mgmtStopTitle: 'Stop this session and archive it?',
        mgmtStopBody: '“{name}” still has work running. Archiving stops it first, and stopped work does not resume on its own.',
        mgmtStopActivity: 'Work that will be stopped',
        mgmtStopAction: 'Stop and archive',
        mgmtStopPending: 'Stopping and archiving…',
        mgmtActTurn: 'A turn in progress',
        mgmtActSubagents: '{count} running subagents',
        mgmtActJobs: '{count} background jobs',
        mgmtActSchedules: '{count} scheduled follow-ups',
        mgmtActOther: '{count} other items ({kind})',
        mgmtArchivedSkipped: 'Archived {count}; {skipped} running sessions were skipped.',
      },
    }

    /**
     * 认 token 时接受**所有语言的合法主干**：那枚芯片的字形就写在草稿文本里，换语言、刷新恢复、
     * 复制粘贴回来都可能带着另一种写法；只认当前语言会把上一次的编辑当成一条普通新消息发出去。
     * 清单直接从字典取（模块作用域没有 `t`，也不该依赖运行时的语言）。
     */
    const EDIT_TOKEN_BASES: readonly string[] = [
      ...new Set([
        EDIT_TOKEN_BASE,
        ...Object.values(DICT).map((entry) => String(entry.tokenBase ?? EDIT_TOKEN_BASE)),
      ]),
    ]

    /**
     * 手敲一段完整 JSON 入参时认的拼法。宿主目录里那条 `edit-message` 撤走之后（为什么撤见
     * src/edit-route.ts 头注），这条路归我们自己的补全源兜：新拼法 `/edit {"seq":8,"text":"…"}` 与
     * 旧拼法 `/edit-message {…}` 走同一条路，不把已经写进文档、也写进用户手里的拼法一脚踢掉。
     * 别与上面那些主干混用：主干后面跟的是 `#序号`，这两种后面跟的是**整段 JSON**。
     */
    const EDIT_SPELLINGS: readonly string[] = ['/edit', '/edit-message']

    /**
     * `src/edit-route.ts` 的 `EDIT_ROUTE_CODES` 在这一侧的同一份抄写（走 JSON 的浏览器半区不 import 宿主半区）。
     * 顺序就是那份名单的顺序，对案测试（client-copy 那一条）钉住两边不差一个、不变一个。
     */
    const EDIT_ROUTE_CODE_LIST: readonly string[] = [
      'invalid_json', 'missing_text', 'empty_text', 'busy', 'queued', 'not_found', 'rolled_back',
      'not_editable', 'empty_surface', 'invalid_keep',
      'forbidden', 'body_invalid', 'attachment_invalid', 'session_gone', 'internal_failed',
    ]

    /**
     * 这十四个码在字典里的键，按下标与上面那份名单对齐（同一个理由：两份语言的句子分别写在
     * `DICT.zh` 与 `DICT.en` 里，对案测试钉住每一个键两份都有）。配漏一项就落到 `editFailed`
     * 那句中性话，绝不自己编一句没有的。
     */
    const REFUSAL_KEYS: readonly string[] = [
      'editReasonInvalidJson', 'editReasonMissingText', 'editReasonEmptyText', 'editReasonBusy',
      'editReasonQueued', 'editReasonNotFound', 'editReasonRolledBack', 'editReasonNotEditable',
      'editReasonEmptySurface', 'editReasonInvalidKeep',
      'editReasonForbidden', 'editReasonBodyInvalid', 'editReasonAttachmentInvalid',
      'editReasonSessionGone', 'editReasonInternalFailed',
    ]

    /** 路由回的码 → 字典键。 */
    const REFUSAL_KEYS_BY_CODE: Record<string, string> = Object.fromEntries(
      EDIT_ROUTE_CODE_LIST.map((code, index) => [code, REFUSAL_KEYS[index] as string]),
    )

    /** 两位补零，与宿主官方时钟同口径。 */
    function pad2(value: number): string {
      return String(value).padStart(2, '0')
    }

    /**
     * 消息行动条上的时间戳，规则照抄宿主官方口径（未导出，只能照做）：
     * 同一天 → `HH:mm`；同一年 → `clockMd` 模板 + 时间；跨年 → `clockYmd` 模板 + 时间。
     * 参考 packages/client/ui-chat/src/client/chat/message-chrome.ts:76-100。
     */
    function formatClock(
      time: number,
      t: (key: string, params?: Record<string, unknown>) => string,
      now: number = Date.now(),
    ): string {
      const at = new Date(time)
      const today = new Date(now)
      const clock = `${pad2(at.getHours())}:${pad2(at.getMinutes())}`
      if (at.getFullYear() === today.getFullYear()
        && at.getMonth() === today.getMonth()
        && at.getDate() === today.getDate()) {
        return clock
      }
      const params = { y: at.getFullYear(), m: at.getMonth() + 1, d: at.getDate() }
      const md = at.getFullYear() === today.getFullYear() ? t('clockMd', params) : t('clockYmd', params)
      return `${md} ${clock}`
    }

    /** 插件自己的样式：行动条、切换器与发送框那颗取消按钮按宿主官方口径摆；隐藏规则另外按会话生成。 */
    const CSS = `
.dshsession-row { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
.dshsession-actions { display: flex; align-items: center; gap: 8px; height: calc(28px + var(--dsh-content-font-delta, 0px)); }
.dshsession-stepper { display: inline-flex; align-items: center; gap: 2px; }
.dshsession-stepper-count { min-width: calc(34px + var(--dsh-content-font-delta, 0px)); text-align: center; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: calc(24px + var(--dsh-content-font-delta, 0px)); color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.dshsession-time { padding-right: 12px; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: calc(24px + var(--dsh-content-font-delta, 0px)); color: var(--dsw-alias-label-tertiary); white-space: nowrap; }
.dshsession-action { display: inline-flex; align-items: center; justify-content: center; width: calc(28px + var(--dsh-content-font-delta, 0px)); height: calc(28px + var(--dsh-content-font-delta, 0px)); padding: 6px; border: none; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; }
.dshsession-action svg { width: calc(15px + var(--dsh-content-font-delta, 0px)); height: calc(15px + var(--dsh-content-font-delta, 0px)); }
.dshsession-action:disabled { cursor: default; opacity: 0.4; }
/* 正在发送框里编辑的那条：把「编辑」这颗点亮，让人知道视线该往发送框看。 */
.dshsession-action[data-dshsession-state="active"] { color: var(--dsw-alias-brand-primary); }
/* 发送框上方那条附件联动清单：只在编辑这条提问、且它原本带附件时出现。
   一排走通（标题 + 说明 + 卡片 + 开关），左边对齐这一排的起点，不会因为父容器给发送卡片留白
   而出现"标题在左、卡片在右"的错缝；关掉的那张压暗加删除线。颜色与字号只用宿主主题变量。 */
.dshsession-dock { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; padding: 6px 12px 0; font-size: var(--dsh-content-font-size-secondary, 13px); color: var(--dsw-alias-label-secondary); }
.dshsession-dock-head { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 6px; }
.dshsession-dock-title { font-weight: 600; color: var(--dsw-alias-label-primary); }
.dshsession-dock-hint { color: var(--dsw-alias-label-tertiary); }
.dshsession-dock-items { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.dshsession-attach { display: inline-flex; align-items: center; gap: 6px; max-width: 260px; padding: 4px 6px; border: 1px solid var(--dsw-alias-border-secondary); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-primary); }
.dshsession-attach-thumb { display: block; width: 32px; height: 32px; border-radius: var(--dsw-radius-xs); object-fit: cover; }
.dshsession-attach-icon { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; color: var(--dsw-alias-label-tertiary); }
.dshsession-attach-icon svg { width: 18px; height: 18px; }
.dshsession-attach-text { display: flex; flex-direction: column; min-width: 0; }
.dshsession-attach-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-primary); }
.dshsession-attach-meta { color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.dshsession-attach[data-dshsession-state="dropped"] { border-color: var(--dsw-alias-border-primary); opacity: 0.55; }
.dshsession-attach[data-dshsession-state="dropped"] .dshsession-attach-name { text-decoration: line-through; }
@media (hover: hover) {
  .dshsession-action:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
  /* 官方口径：后面还跟着别的用户消息时，操作条要悬停或聚焦才显形。 */
  :is([data-chat-flow-kind='user'], [data-chat-flow-kind='steering']):has(~ :is([data-chat-flow-kind='user'], [data-chat-flow-kind='steering'])) .dshsession-actions { opacity: 0; transition: opacity 80ms ease; }
  :is([data-chat-flow-kind='user'], [data-chat-flow-kind='steering']):has(~ :is([data-chat-flow-kind='user'], [data-chat-flow-kind='steering'])):hover .dshsession-actions,
  :is([data-chat-flow-kind='user'], [data-chat-flow-kind='steering']):has(~ :is([data-chat-flow-kind='user'], [data-chat-flow-kind='steering'])):focus-within .dshsession-actions { opacity: 1; }
}
/* 发送框里的取消按钮：整颗照宿主自己那颗**加号**（skeleton/InputBar.tsx:511-524 用的 .add，样式在
   skeleton/InputBar.module.css:333-356：32px 圆钮、无边框、满圆角、底色 --dsw-specific-selector、
   悬停 --dsw-alias-interactive-bg-hover-solid、禁用 0.5），连图标都用同一枚官方字形
   IconPlusOutlineMedium size 14（InputBar.tsx:522）—— 只是**转 45°**，加号就成了 ✕，
   笔画换成宿主主题的错误色 --dsw-alias-state-error-primary（深色模式自己换一档红，
   design-platform.css:291,446）。既不写死色值，也不去碰宿主的图标集。
   为什么不"把官方叉叉调粗到跟发送键一样"：官方 close 只有 regular 1px / medium 1.3px 两档，
   而发送键那颗箭头实测墨宽 2px（它是宿主自己内联画的实心 path，InputBar.tsx:592-594）；
   官方图标都走 sprite（<svg><use href="#dsw-icon-…">，stroke-width 挂在 symbol 根的表现属性上），
   现场把四种写法各栅格化量过：在外层 <svg> 上写 stroke-width、甚至再加 !important，
   都穿不过 <use> 的影子实例，改不动粗细。转 45° 也不会改粗细：宿主字形带
   vector-effect="non-scaling-stroke"，描边在任何缩放下都恒定。
   位置：order 排到模型选择框**之后**、发送键之前（宿主把 right 与 model 渲染进同一个 flex 行且 right
   在前，InputBar.tsx:543-548 + InputBar.module.css:458；座位外壳是 display:contents，
   ui-renderer/src/client/scoped-slots.tsx:1357，按钮本身就是那一行的弹性子项）。
   margin-right 补掉一道 gap：那一行 .trailing 的 gap 是 12px（InputBar.module.css:312-321），
   而 standardControls 与发送键之间还夹着一个宽 0 的 activity 壳（里面永远挂着一个空 data-slot 锚，
   宿主自己的 .activity:empty 因此不成立），两道 gap 叠起来实测 24px，比行内节奏大一倍。
   不去 display:none 那个壳 —— 那会把宿主默认状态下"模型框到发送键"的间距一起改掉。
   选择器写成 button.dshsession-cancel：宿主的官方 Button 用单类 .button / .sm / .toolbar 定形定色
   （ui-primitives/src/client/Button.module.css:2-34、68-76），只写一个类名同优先级、结果看插入顺序，
   真浏览器里实测被宿主盖掉过。加元素名提高一级，顺序怎样都生效，也不需要 !important。 */
button.dshsession-cancel { order: 1; margin-right: -12px; display: grid; place-items: center; flex: none; width: 32px; height: 32px; padding: 0; border: none; border-radius: 999px; corner-shape: round; background: var(--dsw-specific-selector); color: var(--dsw-alias-state-error-primary); cursor: pointer; }
@media (hover: hover) {
  button.dshsession-cancel:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-solid); }
}
button.dshsession-cancel:disabled { opacity: 0.5; cursor: default; }
/* 官方加号转 45° 就是 ✕：笔画仍是宿主那 1.3px（non-scaling-stroke，转与不转一样粗），颜色跟按钮走。 */
button.dshsession-cancel svg { color: inherit; transform: rotate(45deg); }
.dshsession-dialog { display: flex; flex-direction: column; gap: 10px; }
/* 删除那颗确认按钮与框里那行失败原因：口径照宿主自己那台「删除工作目录」弹窗
   （ui-workspace/src/client/rows/WorkspaceBrowser.module.css:594-609）——确认那颗不改底色，
   只把文字染成主题错误色；失败那行 12px、行高 18px，同一种错误色。
   选择器都带「:not(:disabled)」：跟宿主一样，禁用时退回按钮自己的次要色。 */
.dshsession-delete-action:not(:disabled) { color: var(--dsw-alias-state-error-primary); }
.dshsession-delete-reason { margin-top: 8px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-error-primary); }
/* —— 设置页那一节：撑满设置的内容列，只有表格体滚动；颜色与圆角一律用宿主主题 token，深浅色都跟着走。
   边框刻度（--dsw-alias-border-l2 / l3 / l4）、卡片底（--dsw-alias-bg-layer-1）、
   状态色（success / warn / business）与 focus 环（--dsw-focus-ring-*）都在宿主自己的主题里
   （packages/client/ui-theme/src/styles/design-platform.css 与 focus.css），插件不自调色；
   focus 那两行的写法照宿主自己那两处（ui-primitives/src/client/ImageLightbox.module.css:54、
   MarkdownText.module.css:499）。—— */
.dshsession-mgmt { display: flex; flex-direction: column; box-sizing: border-box; height: 100%; min-height: 0; gap: 12px; max-width: 760px; color: var(--dsw-alias-label-primary); }
.dshsession-mgmt-title { margin: 0; font-size: 18px; font-weight: 600; line-height: 26px; }
.dshsession-mgmt-desc { margin: 2px 0 0; color: var(--dsw-alias-label-tertiary); font-size: 13px; line-height: 20px; }
.dshsession-mgmt-bar { display: flex; align-items: center; gap: 8px; min-width: 0; }
.dshsession-mgmt-search { flex: 1; min-width: 120px; box-sizing: border-box; }
.dshsession-mgmt-filter-wrap { flex: none; min-width: 0; }
.dshsession-mgmt-filter { display: inline-flex; align-items: center; gap: 6px; box-sizing: border-box; height: 32px; max-width: 180px; padding: 0 8px 0 10px; border: .5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 20px; text-align: left; cursor: pointer; }
.dshsession-mgmt-filter:hover { border-color: var(--dsw-alias-border-l3); }
.dshsession-mgmt-filter:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
.dshsession-mgmt-filter-label { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.dshsession-mgmt-filter-workspace { width: 150px; }
.dshsession-mgmt-filter-archive { width: 120px; }
.dshsession-mgmt-caret { display: inline-flex; flex: none; align-items: center; justify-content: center; margin-left: auto; color: var(--dsw-alias-label-tertiary); }
.dshsession-mgmt-caret svg { display: block; width: 12px; height: 12px; }
.dshsession-mgmt-menu.dshsession-mgmt-menu { min-width: 180px; max-width: 280px; }
.dshsession-mgmt-problem { display: flex; align-items: flex-start; gap: 8px; padding: 7px 9px; border: .5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent); border-radius: var(--dsw-radius-sm); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 9%, transparent); color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 18px; }
.dshsession-mgmt-problem span { flex: 1; min-width: 0; white-space: pre-wrap; }
.dshsession-mgmt-problem-close { flex: none; border: 0; background: transparent; padding: 0 2px; color: inherit; font: inherit; font-size: 14px; line-height: 18px; cursor: pointer; opacity: .7; }
.dshsession-mgmt-problem-close:hover { opacity: 1; }
.dshsession-mgmt-selectbar { display: flex; align-items: center; gap: 10px; min-height: 22px; }
.dshsession-mgmt-selectcount { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dshsession-mgmt-bulk { display: flex; align-items: center; gap: 2px; margin-left: auto; }
.dshsession-mgmt-headcheck { display: flex; align-items: center; justify-content: center; }
.dshsession-mgmt-rowcheck { justify-self: center; margin: 0; accent-color: var(--dsw-alias-state-business-primary); cursor: pointer; }
.dshsession-mgmt-headcheck input:disabled, .dshsession-mgmt-rowcheck:disabled { cursor: not-allowed; opacity: .4; }
.dshsession-mgmt-table { display: flex; flex: 1; flex-direction: column; min-height: 0; border: .5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); overflow: hidden; }
.dshsession-mgmt-tablebody { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
.dshsession-mgmt-head, .dshsession-mgmt-row { display: grid; grid-template-columns: 22px minmax(0, 1fr) 66px 112px; align-items: center; column-gap: 8px; padding: 8px 10px; }
.dshsession-mgmt-head { position: sticky; top: 0; z-index: 1; background: var(--dsw-alias-bg-layer-1); border-bottom: .5px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-tertiary); font-size: 11.5px; line-height: 18px; }
.dshsession-mgmt-headactions { padding-right: 5px; text-align: right; }
.dshsession-mgmt-row + .dshsession-mgmt-row { border-top: .5px solid var(--dsw-alias-border-l2); }
.dshsession-mgmt-row:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dshsession-mgmt-main { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.dshsession-mgmt-name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); }
.dshsession-mgmt-meta { display: flex; align-items: center; gap: 4px; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 11.5px; line-height: 17px; color: var(--dsw-alias-label-tertiary); }
.dshsession-mgmt-workspace { overflow: hidden; text-overflow: ellipsis; }
.dshsession-mgmt-sep { flex: none; opacity: .7; }
.dshsession-mgmt-date { flex: none; font-size: 11.5px; line-height: 17px; white-space: nowrap; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.dshsession-mgmt-status { font-size: 12px; line-height: 18px; white-space: nowrap; }
.dshsession-mgmt-status-running { color: var(--dsw-alias-state-success-primary); }
.dshsession-mgmt-status-unarchived { color: var(--dsw-alias-state-warn-primary); }
.dshsession-mgmt-status-archived { color: var(--dsw-alias-label-tertiary); }
.dshsession-mgmt-actions { display: flex; justify-content: flex-end; gap: 2px; min-width: 0; }
.dshsession-mgmt-link { border: 0; border-radius: var(--dsw-radius-sm); padding: 2px 4px; background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 12px; line-height: 18px; white-space: nowrap; cursor: pointer; }
.dshsession-mgmt-link:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.dshsession-mgmt-link:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
.dshsession-mgmt-link:disabled { opacity: .45; cursor: not-allowed; }
.dshsession-mgmt-link-danger:hover:not(:disabled) { color: var(--dsw-alias-state-error-primary); }
.dshsession-mgmt-empty { padding: 26px 12px; text-align: center; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-tertiary); }
.dshsession-mgmt-empty p { margin: 0 0 10px; }
/* 「先停再归档」那个框里那份活动清单：只用宿主的文字色与行高节奏，不另起一套。 */
.dshsession-mgmt-activity { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; font-size: 12.5px; line-height: 19px; color: var(--dsw-alias-label-secondary); }
/* 设置导航里那枚字形：只把官方图标摆正，尺寸与颜色都听宿主那一格的（不写死、不自调色）。 */
.dshsession-mgmt-nav-icon { display: inline-flex; flex: none; align-items: center; justify-content: center; color: inherit; }
`

    /** 宿主用户行的内容拆分口径一致：正文块拼成文本，图片/文件交给宿主的图片工厂渲染。 */
    function contentParts(content: readonly unknown[] | undefined): {
      text: string
      attachments: unknown[]
      extraBlocks: unknown[]
    } {
      const texts: string[] = []
      const attachments: unknown[] = []
      const extraBlocks: unknown[] = []
      for (const item of content ?? []) {
        const block = item as BlockLike
        if (block.type === 'text' && typeof block.text === 'string') texts.push(block.text)
        else if (block.type === 'image' && block.attachment !== undefined) {
          attachments.push({ type: 'image', image: { attachment: block.attachment } })
        } else if (block.type === 'file' && block.attachment !== undefined) {
          attachments.push({ type: 'file', file: block.attachment })
        } else extraBlocks.push(item)
      }
      return { text: texts.join(''), attachments, extraBlocks }
    }

    /**
     * 从内容块里挑出这次编辑可以管理的原附件（图片与文件）。
     * 认不出 durable id 的一律跳过：清单靠 id 点名要保留哪几件，点不出名就不该上这张清单。
     * `ref` 留着宿主块里那份引用对象原样，取缩略图时整个交回宿主的加载接口，不自己拼字段。
     */
    function armAttachments(blocks: readonly unknown[]): ArmAttachment[] {
      const found: ArmAttachment[] = []
      for (const item of blocks) {
        const block = item as BlockLike
        if (block.type !== 'image' && block.type !== 'file') continue
        const ref = block.attachment as {
          readonly attachmentId?: unknown
          readonly name?: unknown
          readonly mediaType?: unknown
          readonly bytes?: unknown
          readonly width?: unknown
          readonly height?: unknown
        } | undefined
        const id = typeof ref?.attachmentId === 'string' ? ref.attachmentId : ''
        if (id === '') continue
        const fallback = block.type === 'image' ? 'image' : 'file'
        found.push({
          id,
          kind: block.type === 'image' ? 'image' : 'file',
          name: typeof ref?.name === 'string' && ref.name !== '' ? ref.name : fallback,
          ...(typeof ref?.mediaType === 'string' ? { mediaType: ref.mediaType } : {}),
          ...(typeof ref?.bytes === 'number' ? { bytes: ref.bytes } : {}),
          ...(typeof ref?.width === 'number' ? { width: ref.width } : {}),
          ...(typeof ref?.height === 'number' ? { height: ref.height } : {}),
          ref: block.attachment,
        })
      }
      return found
    }

    /** 这次 arm 带过来的原附件清单：没带就是空数组（不列清单也就不给命令送保留名单）。 */
    function armListOf(input: ArmInput): ArmAttachment[] {
      return Array.isArray(input.attachments) ? [...input.attachments] : []
    }

    /**
     * 发送框上方那一排该显示哪些附件：**只列没能搬进宿主附件栏的那些**。
     *
     * 正常情况下这条提问自带的图片与文件都会搬进 DSH 发送框自己的附件栏（图片字节走公开的
     * `binding.session.readAttachment`，已入库文件字节走本插件那条只读路由
     * `/session-expand/attachment`，两边都交给宿主自己那个隐藏 `input[type=file]` 走它的
     * 选文件流程），卡片、上传状态、删除按钮全是宿主的，这一排因此不出现。
     * 只有取不回字节、或宿主那一刻没受理（超出图片限制、发送框被锁）的才留下点名，
     * 而且**不画退化作图**：那件仍会从替换记录里原样带上，只用宿主的通知条说明一句。
     */
    function dockItems(mode: EditMode): ArmAttachment[] {
      const off = new Set(mode.unstaged)
      return mode.items.filter((item) => off.has(item.id))
    }

    /** 附件条目第二行的说明：扩展名 + 体积，字段与算法都照宿主官方文件卡（UserContent.tsx:38-41）。 */
    function attachmentMeta(item: ArmAttachment): string {
      const ext = fileExtension(item.name).toUpperCase().slice(0, 8)
      const size = typeof item.bytes === 'number' ? fileSizeText(item.bytes) : ''
      return [ext, size].filter((part) => part !== '').join(' ')
    }

    /**
     * 提交给 `/edit-message` 的 JSON：这次编辑要从**记录里**留下哪些原附件。
     *
     * 一条原附件只有三种下场：已经搬进宿主附件栏（随提交作为新附件交回，记录里就不再带，
     * 免得同一张图出现两份）、留在清单上且用户没关掉（照 durable 引用继续带上）、
     * 被用户从栏里点掉或在清单上关掉（这次就不带）。
     *
     * 只在"这次 arm 确实接管过原附件"（`owned` 非空）时才送这个字段：刷新恢复、菜单里重新贴
     * 标记、直接敲命令这些入口没接管过任何东西，这时不送字段，命令侧的口径就是"原附件一律保留"。
     */
    function editPayload(
      seq: number,
      text: string,
      current: EditMode | null,
      moved: readonly string[],
    ): Record<string, unknown> {
      const payload: Record<string, unknown> = { seq, text }
      if (current !== null && current.seq === seq && current.owned.length > 0) {
        const off = new Set([...moved, ...current.dropped])
        payload['keepAttachments'] = current.owned.filter((id) => !off.has(id))
      }
      return payload
    }

    /** 版本清单里的一版（宿主投影 `sessionEdit` 的 positions.versions 项）。 */
    interface VersionInfo {
      readonly seq: number
      readonly blocks: readonly unknown[]
      readonly time: number
      readonly rowFrom: number
      readonly rowTo: number
      readonly turns: readonly number[]
    }

    /** 一个被编辑过的位置：原消息序号 + 按时间排列的版本。 */
    interface PositionInfo {
      readonly at: number
      readonly versions: readonly VersionInfo[]
    }

    /** 读数里要点名收起的两行身份（与 src/types.ts 的 `QuietRows` 同形）。 */
    interface QuietInfo {
      readonly commandIds: readonly string[]
      readonly wakeIds: readonly string[]
    }

    /** 读数里的字符串清单：缺失或变形按空处理（宿主读数经 JSON 下发，这里只核形状）。 */
    function stringsOf(value: unknown): string[] {
      return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
    }

    /**
     * 界面读数的形状：宿主投影 `sessionEdit` 的 view 归一化之后那几样。
     * `lastPrompt` 是菜单里那行 `/edit` 的默认目标；旧版缓存里的读数没这个字段，按"没得编辑"处理，
     * 那一行不出现 —— 比猜一个目标稳妥。
     */
    type SessionView = {
      positions: Record<string, PositionInfo>
      nodes: number[]
      effectiveTurns: number
      quiet: QuietInfo
      lastPrompt: { seq: number; blocks: unknown[]; time: number } | null
    } | undefined

    /** 把一份读数归成界面用得上的形状；拿法不论（React 钩子还是裸可观察对象）都走这一处。 */
    function normalizeView(value: unknown): SessionView {
      if (typeof value !== 'object' || value === null) return undefined
      const view = value as {
        positions?: unknown; nodes?: unknown; effectiveTurns?: unknown; quiet?: unknown; lastPrompt?: unknown
      }
      if (typeof view.positions !== 'object' || view.positions === null) return undefined
      const quiet = (typeof view.quiet === 'object' && view.quiet !== null)
        ? view.quiet as { commandIds?: unknown; wakeIds?: unknown }
        : undefined
      const prompt = (typeof view.lastPrompt === 'object' && view.lastPrompt !== null)
        ? view.lastPrompt as { seq?: unknown; blocks?: unknown; time?: unknown }
        : undefined
      return {
        positions: view.positions as Record<string, PositionInfo>,
        nodes: Array.isArray(view.nodes) ? view.nodes as number[] : [],
        effectiveTurns: typeof view.effectiveTurns === 'number' ? view.effectiveTurns : 0,
        quiet: { commandIds: stringsOf(quiet?.commandIds), wakeIds: stringsOf(quiet?.wakeIds) },
        lastPrompt: prompt !== undefined && typeof prompt.seq === 'number' && Array.isArray(prompt.blocks)
          ? { seq: prompt.seq, blocks: prompt.blocks, time: typeof prompt.time === 'number' ? prompt.time : 0 }
          : null,
      }
    }

    /** 行渲染器里那份：走宿主标准件送进来的 `useProjection` 钩子。 */
    function readView(useProjection: unknown): SessionView {
      if (typeof useProjection !== 'function') return undefined
      return normalizeView((useProjection as (key: string) => unknown)(PROJECTION_KEY))
    }

    // 「不在 React 里现取一份读数」写在 apply 里面：它要用 ctx，而顶层这份工厂函数手上没有 ctx。

    /** 要点名的两行身份 → 宿主那一行的行键清单（与切换版本的按轮次规则合进同一份会话样式）。 */
    function quietRowKeys(quiet: QuietInfo): string[] {
      const keys: string[] = []
      for (const id of quiet.commandIds) keys.push(chatNodeKey(COMMAND_NODE_KIND, id))
      for (const id of quiet.wakeIds) keys.push(chatNodeKey(INPUT_MESSAGE_NODE_KIND, id))
      return keys
    }

    /** 选中哪一版：被聚焦的那条用聚焦版本，其余一律最新（切换只影响这条消息和它下方）。 */
    function pickVersion(group: PositionInfo, selection: { at: number; version: number } | null): number {
      const total = group.versions.length
      if (selection !== null && selection.at === group.at) {
        return Math.min(Math.max(1, selection.version), total)
      }
      return total
    }

    /**
     * 当前选择下：哪些提问序号属于未选中的分支（我们自己的行不渲染），
     * 哪些轮次属于未选中的分支（别人家的行按样式隐藏）。
     * 已被某一选中分支占用的轮次/序号不隐藏，避免出现"焦点在那儿、内容却被上面那条藏掉"的矛盾。
     */
    function collectHides(
      positions: Record<string, PositionInfo>,
      selection: { at: number; version: number } | null,
    ): { turns: number[]; rowHidden: (seq: number) => boolean } {
      const shownTurns = new Set<number>()
      const hiddenTurns = new Set<number>()
      const shownRanges: Array<[number, number]> = []
      const hiddenRanges: Array<[number, number]> = []
      for (const key of Object.keys(positions)) {
        const group = positions[key]
        if (group === undefined) continue
        const picked = pickVersion(group, selection)
        group.versions.forEach((version, index) => {
          const hit = index + 1 === picked
          for (const turn of version.turns) (hit ? shownTurns : hiddenTurns).add(turn)
          const to = version.rowTo === OPEN_WINDOW ? Number.POSITIVE_INFINITY : version.rowTo
          ;(hit ? shownRanges : hiddenRanges).push([version.rowFrom, to])
        })
      }
      const inRange = (ranges: Array<[number, number]>, seq: number) =>
        ranges.some(([from, to]) => seq > from && seq < to)
      const turns: number[] = []
      for (const turn of hiddenTurns) {
        if (!shownTurns.has(turn)) turns.push(turn)
      }
      turns.sort((left, right) => left - right)
      return {
        turns,
        rowHidden: (seq: number) => inRange(hiddenRanges, seq) && !inRange(shownRanges, seq),
      }
    }

    /**
     * 会话级样式，两类规则都限定在本会话的对话内容里：
     * 1. 按轮次批量隐藏未选中分支占用的行（只有回看旧版时才多出来）；
     * 2. 按行键点名隐藏我们自己产生的两行（与正在看哪一版无关，始终生效）。
     * 两类合在一份样式里：规则文本没变时调用方不碰 DOM。
     */
    function applyHideStyles(sessionId: unknown, turns: readonly number[], nodeKeys: readonly string[]): void {
      if (typeof document === 'undefined') return
      const scope = `[data-conversation-session="${String(sessionId)}"]`
      const byTurn = turns.map((turn) => {
        const at = `[data-chat-turn="${turn}"]`
        const kinds = HIDE_KINDS.map((kind) => `${scope} [data-chat-flow-kind="${kind}"]${at}`).join(',\n')
        // 进程分组容器没有 flow-kind，但有轮次与 group 键：整组一起收起。
        const groups = `${scope} [data-chat-group-key]${at}`
        return `${kinds},\n${groups} { display: none; }`
      })
      // 行键由宿主拼出，字符集只有数字、字母、冒号、连字符（命令 id 与 uuid），内插进属性选择器安全。
      const byKey = nodeKeys.map((key) => `${scope} [data-chat-node-key="${key}"] { display: none; }`)
      writeSessionStyle(STYLE_HIDE, sessionId, [...byTurn, ...byKey].join('\n'))
    }

    /** 会话级样式元素的标记：点名隐藏那些行。 */
    const STYLE_HIDE = 'data-dshsession-style'

    /**
     * 按「标记 + 会话 id」写一份会话级样式：文本没变就不碰 DOM，空串表示撤掉这份样式。
     * 插件卸载时这个标记的样式元素会被扫走。
     */
    function writeSessionStyle(marker: string, sessionId: unknown, css: string): void {
      if (typeof document === 'undefined') return
      const el = document.head.querySelector(`style[${marker}="${String(sessionId)}"]`) as HTMLElement | null
      if (css === '') {
        el?.remove()
        return
      }
      const target = el ?? document.createElement('style')
      if (el === null) {
        target.setAttribute(marker, String(sessionId))
        document.head.appendChild(target)
      }
      if (target.textContent !== css) target.textContent = css
    }

    /* ------------------------------------------------------------------ *
     * 宿主发送框与补全源的接缝（结构声明）
     *
     * 宿主没把这些类型发到 npm 上（`@deepseek-ai/dsh-client-ui-conversation` 只到 0.0.1-rc.1，
     * 缺这一轮要用的门面），所以按源码逐条声明，来源写在各处：
     *
     * - `SessionInput`（`setDraft` / `beginCommand` / `addAttachments` / `focus` / `notify` / `state`）：
     *   packages/client/ui-conversation/src/client/contract/input.ts:185-238
     * - `InputTarget.beginCommand(claim, span)`：同文件 177-182；应用侧的相位与 CAS 门槛见
     *   src/client/input/facade.ts:602-623
     * - `SessionInputResolver.for(actx)` 与 `requestDraftInitialization`：同文件 241-269，
     *   实现与三种结果见 facade.ts:357-376
     * - `InputState`（`draft` / `attachmentIds` / `draftRev` / `phase` / `claim` / `occurrences`）：
     *   同文件 319-339，发布点 facade.ts:958-979
     * - `CommandClaim`（`name` / `token` / `hint` / `attachments` / `submit`）：同文件 40-55；
     *   `SubmitAttachment`：同文件 19-26；提交时怎么把附件交给认领方：facade.ts:918-924
     * - `TokenSpan {start,end,draftRev}`：同目录 contract/draft-editor.ts:8-12
     * - `insertReference(ref, span)` 与 `canInsertReferences()`：同文件 contract/input.ts:178-181、
     *   204-210；宿主侧门槛（相位只许 plain/claimed、`span.draftRev` 必须等于当前 rev、
     *   坐标是 detectText）见 src/client/input/facade.ts:633-638 与
     *   src/client/input/editor/projection.ts:3-4
     * - `ReferenceInsert {source,ref,label,appearance?,clipboardText}`：contract/draft-editor.ts:15-21；
     *   宿主自己怎么造这份数据：ui-conversation/src/client/apply.ts:529-535（把文件拖进发送框）、
     *   ui-reference/src/client/context-menu.ts:40-47（右键「加入对话」调 `addReferences`）
     * - `Occurrence {source,ref,label,offset,length,clipboardText,invalid?}`：同文件 137-156，
     *   `InputState.occurrences` 给的就是它（只投影芯片节点，文本引用不算芯片）
     * - `ctx.remote.workspaceFiles.stat(scope, path, signal)`：插件可见 API 目录
     *   packages/extensions/cordis-host-runner/src/api-catalog.ts:5822；宿主自带的客户端插件
     *   同款调用见 packages/client/ui-reference/src/client/index.ts:70，注入路径写法
     *   `'remote.workspaceFiles'` 见同文件 56-59 的 inject 清单
     * - 触发源契约（`trigger` / `name` / `order` / `candidates` / `onPick` / `matchSpace` /
     *   `matchEnter` / `matchClaim`）：packages/client/ui-input-trigger/src/types.ts:160-242；
     *   注册面 `ctx.inputTriggers.registerSource`：同目录 src/client/contract.ts:12-24
     * - `ctx.conversation.input` / `ctx.conversation.blocks` 门面：
     *   packages/client/ui-conversation/src/client/service.ts:40-71
     * ------------------------------------------------------------------ */

    /** 宿主给补全结果做" revision 换后写"CAS 的坐标。 */
    interface TokenSpanLike {
      readonly start: number
      readonly end: number
      readonly draftRev: number
    }

    /** 一段正文里的 `@` 文件/目录引用：偏移按**正文自己**算，不是发送框整行的偏移。 */
    interface MentionRef {
      readonly start: number
      readonly end: number
      /** 引用字面（`@路径` 或 `@"带空格的路径"`）：宿主写回正文与芯片剪贴板用的都是它。 */
      readonly ref: string
      /** 去掉 `@` 与引号后的路径。 */
      readonly path: string
      /** 芯片上显示的名字：宿主口径是路径最后一段，目录再补一个 `/`（apply.ts:531-535）。 */
      readonly label: string
      readonly appearance: 'file' | 'folder'
    }

    /** 要贴进发送框的一枚引用芯片（宿主 `ReferenceInsert`）。 */
    interface ReferenceInsertLike {
      readonly source: string
      readonly ref: string
      readonly label: string
      readonly appearance?: 'file' | 'folder' | 'session'
      readonly clipboardText: string
    }

    /** 发送框里已经存在的引用芯片（宿主 `Occurrence`；偏移是剪贴板文本坐标）。 */
    interface OccurrenceLike {
      readonly source: string
      readonly ref: string
      readonly label: string
      readonly appearance?: 'file' | 'folder' | 'session'
      readonly clipboardText: string
      readonly offset: number
      readonly length: number
      readonly invalid?: boolean
    }

    /** 随这次编辑提交的附件：图片或 base64 图片，或已上传的文件回执。 */
    interface SubmitAttachmentLike {
      readonly type: 'image' | 'file'
      readonly mediaType?: string
      readonly data?: string
      readonly name?: string
      readonly receiptId?: string
    }

    /** 本插件造出来的那枚「编辑」认领：宿主把它存进芯片，发送时调 `submit`。 */
    interface ClaimLike {
      readonly name: string
      readonly token: string
      readonly hint: string
      readonly attachments: true
      submit(
        args: string,
        actx: unknown,
        attachments: readonly SubmitAttachmentLike[],
      ): Promise<{ readonly kind: 'success' | 'error'; readonly text?: string }>
    }

    /** 补全源被问到时给的结果：认领这行、插入内容、handled，或者不接。 */
    type PickOutcomeLike =
      | { readonly claim: ClaimLike }
      | { readonly insert: unknown }
      | { readonly text: string }
      | 'handled'
      | undefined

    /** 补全菜单里的一行候选（纯展示数据，行为在 `onPick`）。 */
    interface CandidateLike {
      readonly name: string
      readonly label?: string
      readonly description?: string
      readonly section?: string
    }

    /** 补全源被调用时拿到的会话投影与选中信息。 */
    interface TriggerSessionLike {
      readonly sessionId: unknown
    }

    interface TriggerPickLike {
      readonly candidate: { readonly name: string }
      readonly session: TriggerSessionLike
    }

    /** 本插件注册的 `/` 源。方法都用属性写法（可选成员要能整体当值传递）。 */
    interface TriggerSourceLike {
      readonly trigger: '/'
      readonly name: string
      readonly order: number
      candidates: (session: TriggerSessionLike) => Promise<readonly CandidateLike[]>
      onPick: (pick: TriggerPickLike) => PickOutcomeLike
      matchSpace?: (session: TriggerSessionLike, token: string) => PickOutcomeLike
      matchEnter?: (
        session: TriggerSessionLike,
        line: string,
        signal: AbortSignal,
        envelope: { readonly attachments: number },
      ) => Promise<PickOutcomeLike>
      matchClaim?: (session: TriggerSessionLike, token: string, signal: AbortSignal) => Promise<ClaimLike | undefined>
    }

    /** 发送框此刻的状态（只声明本插件读的那几项）。 */
    interface InputStateLike {
      readonly draft: string
      readonly attachmentIds: readonly unknown[]
      readonly draftRev: number
      readonly phase: string
      readonly claim?: { readonly name: string; readonly token: string }
      readonly occurrences: readonly OccurrenceLike[]
    }

    /** `ctx.conversation.input.for(actx)` 给的发送框控制面。 */
    interface SessionInputLike {
      setDraft: (text: string) => void
      beginCommand: (claim: ClaimLike, span: TokenSpanLike) => boolean
      /** 把一段区间原地换成一枚引用芯片（相位 plain/claimed + span CAS；见 facade.ts:633-638）。 */
      insertReference: (ref: ReferenceInsertLike, span: TokenSpanLike) => boolean
      /** 这一刻能不能插引用：门面释放、提交相位、会话不许插入、发送框被挡住时都给 false。 */
      canInsertReferences: () => boolean
      addAttachments: (ids: readonly unknown[]) => boolean
      /** 从草稿里摘掉一枚附件（不销毁浏览器那侧的对象）：还草稿时要先摘干净。 */
      removeAttachment: (id: unknown) => boolean
      focus: () => void
      notify: (level: 'info' | 'error', text: string) => void
      readonly state: {
        getSnapshot: () => InputStateLike
        subscribe: (listener: () => void) => () => void
      }
    }

    /** 会话作用域 ctx 上本插件用到的一项（cordis 客户端上下文的不透明句柄）。 */
    interface ScopedContextLike {
      readonly ctx: unknown
    }

    /** 宿主浏览器侧 `ctx.conversation` 与 `ctx.sessions` 里本插件用到的成员。 */
    interface ConversationLike {
      readonly input: {
        for: (actx: unknown) => SessionInputLike
        requestDraftInitialization: (
          binding: unknown,
          options: { readonly prompt?: string; readonly clearPreviousDraft?: boolean; readonly whenDraftExists?: 'replace' | 'append' | 'keep' },
        ) => 'applied' | 'preserved' | 'blocked'
      }
      readonly blocks: {
        set: (sessionId: unknown, block: { reason: string } | undefined) => void
      }
    }

    interface ClientSessionsLike {
      binding: (id: unknown) => ScopedContextLike | undefined
    }

    /**
     * 宿主会话服务上本插件用到的两项：把一条 durable 图片引用换成浏览器能显示的地址。
     * 声明见 packages/client/ui-conversation/src/client/conversation/assembly.ts:390-413
     * （`imageUrl` / `peekImageUrl`，地址的生命周期归宿主，随会话绑定释放，插件不自己 revoke）；
     * 宿主自带的客户端插件同款用法见 packages/client/ui-reference/src/client/index.ts:58 的 inject 清单。
     */
    interface UiConversationLike {
      imageUrl: (sessionId: unknown, attachment: unknown) => Promise<string>
      peekImageUrl: (sessionId: unknown, attachment: unknown) => string | undefined
    }

    /**
     * 会话绑定上本插件多用到的一项：把 durable 图片引用读成浏览器可用的字节。
     * 声明见 packages/api/session-controller/src/client/contract/session.ts:104-111
     * （`readAttachment(attachment: ImageAttachmentRef)` → `{ok, value:{attachment,data}}`）。
     * 参数类型写死只收图片引用（同包 `types.ts:337`；宿主实现 `commands.ts:451-464` 走的是
     * `attachments.readImage`）—— 已入库的**文件**没有公开的取回接口，所以搬不进发送框。
     */
    interface SessionBindingLike extends ScopedContextLike {
      readonly session?: {
        readAttachment: (
          ref: unknown,
        ) => Promise<{ readonly ok: boolean; readonly value?: { readonly data?: Uint8Array } }>
        /**
         * 按键读那份读数的**裸**可观察对象：不在 React 里时（菜单那一行的开合与点击）现取一次用。
         * 声明见 packages/api/session-controller/src/client/contract/session.ts:56-72
         * （`ProjectionsFace.faceOf(key)`，「the identity-stable bare observable for one projection key」）；
         * 宿主自己非 React 侧的现取写法就在同包 sessions/directories.ts:39。
         */
        readonly projections?: {
          faceOf: (key: string) => { getSnapshot: () => unknown }
        }
      }
    }

    /** 宿主发送框里那个隐藏文件入口用到的三个成员（`InputBar.tsx:525-533`）。 */
    interface ComposerFileInputLike {
      files: unknown
      dispatchEvent: (event: unknown) => unknown
    }

    interface InputTriggerServiceLike {
      registerSource: (source: TriggerSourceLike) => () => void
    }

    /**
     * 宿主浏览器侧那条 `/` 指令面 `ctx.commandUi`。菜单每一行的**图标与本地化标题**只有两种来路：
     * 一方命令的 `definitionId`，或一份**客户端贡献**；第三方在宿主目录里登记的那条命令只能拿到
     * `name` 与服务端那句成品说明（packages/client/ui-commands/src/client/presentation.ts:33-64、
     * README.md:42），而贡献的名字不许与目录行同名（同包 src/client/service.ts:238-248：同名是抛错，
     * 整个 `/` 菜单都开不出来）。一方自己就用这条面挂 `/model` 与 `/file`
     * （packages/client/ui-model-selection/src/client/index.ts:133-136）。
     * 声明见 packages/client/ui-commands/src/client/contract.ts:96-109 与 :130-145。
     */
    interface CommandUiLike {
      register: (contribution: CommandContributionLike) => () => void
    }

    /** 本插件用 `action` 那一种：吃掉 `/edit` 那个 token，跑一个浏览器回调，什么都不提交。 */
    interface CommandContributionLike {
      readonly name: string
      /** 每次开菜单都重新调用，所以标题与说明跟着界面语言走（宿主 contract 写明 read on every candidate pass）。 */
      label?(): string
      description?(): string
      readonly icon?: unknown
      available(session: { readonly sessionId: unknown }): boolean
      readonly ui: { readonly kind: 'action'; run(session: { readonly sessionId: unknown }): void }
    }

    /** 这条提问自带的一件原附件（发送框上方那条联动清单上的一项）。 */
    interface ArmAttachment {
      /** durable 附件 id：命令那边靠它点名这次要不要保留。 */
      readonly id: string
      readonly kind: 'image' | 'file'
      readonly name: string
      readonly mediaType?: string
      readonly bytes?: number
      readonly width?: number
      readonly height?: number
      /** 宿主块里那份引用对象原样（取缩略图整个交回宿主的加载接口）。 */
      readonly ref: unknown
    }

    /** 点「编辑」时那一行给的信息：改哪条、正文、保存会退回几条、这条原来带了哪些附件。 */
    interface ArmInput {
      readonly seq: number
      readonly text: string
      readonly rolledBack: number
      /** 缺省＝没列（刷新恢复、手打 token 这些入口）；这时命令不带保留清单，原附件一律保留。 */
      readonly attachments?: readonly ArmAttachment[]
    }

    /** 正在发送框里编辑哪一条，以及这次编辑保留哪几件原附件。 */
    interface EditMode {
      readonly seq: number
      /** 点编辑那一刻这条提问自带的**全部**原附件 id（接管过就得送保留清单）。 */
      readonly owned: readonly string[]
      /** 这条提问自带的全部原附件，按原消息里的顺序；上面搬进发送框的不再重复显示。 */
      readonly items: readonly ArmAttachment[]
      /** 没能搬进宿主附件栏的那些 id：只有这些会出现在那一排上（搬进去的在发送框里管）。 */
      readonly unstaged: readonly string[]
      /** 那一排上被用户关掉的那些 id；不在里面的照旧带上（顺序仍照清单原序）。 */
      readonly dropped: readonly string[]
    }

    /** 被编辑覆盖掉的发送框草稿：取消编辑时原样还回去。 */
    interface DraftBackup {
      readonly text: string
      readonly attachmentIds: readonly unknown[]
      /** 备份那一刻发送框里已有的引用芯片：还草稿时按原位放回去，别把用户自己的芯片弄丢。 */
      readonly occurrences: readonly OccurrenceLike[]
      /** 这次编辑的 token（`/edit#<序号>`）：卸载时用它判断"发送框里还是不是那次编辑的内容"。 */
      readonly token: string
    }

    /** 版本视图的聚焦位置：null 表示每条都看最新。 */
    interface ViewSelection {
      readonly at: number
      readonly version: number
      /** 宿主输入框被挡住时显示的文案（由行内的翻译座位现取，避免在 apply 作用域里要语言包）。 */
      readonly reason: string
    }

    /**
     * 会话级的可观察源：编辑态、覆盖确认、版本视图。三份都是不可变替换，配合宿主的 selector hook。
     */
    function createStore<T>(): {
      /** 宿主的 `hooks` 舱要的就是 getSnapshot + subscribe 这一对（HostObservable = ObservableSnapshot）。 */
      getSnapshot: () => T
      subscribe: (listener: () => void) => () => void
      set: (next: T) => void
    } {
      let current: T = null as unknown as T
      const listeners = new Set<() => void>()
      return {
        getSnapshot: () => current,
        subscribe: (listener) => {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        },
        set: (next) => {
          current = next
          for (const listener of [...listeners]) listener()
        },
      }
    }

    /** `/edit#12` 或 `/编辑#12` → 12；不是这个形状返回 null（两种主干都认，见 `EDIT_TOKEN_BASES`）。 */
    function parseEditToken(token: string): number | null {
      const value = token.trim()
      for (const base of EDIT_TOKEN_BASES) {
        if (!value.startsWith(base)) continue
        const digits = value.slice(base.length)
        return /^\d+$/u.test(digits) ? Number(digits) : null
      }
      return null
    }

    /** 一条编辑的芯片 token（不含参数分隔空格）；主干按当前界面语言取，缺省用兜底那一份。 */
    function editToken(seq: number, base: string = EDIT_TOKEN_BASE): string {
      return `${base}${String(seq)}`
    }

    /** 写进发送框的那一行：token + 一个分隔空格 + 正文。 */
    function editLine(seq: number, text: string, base: string = EDIT_TOKEN_BASE): string {
      return `${editToken(seq, base)}${ARG_SEPARATOR}${text}`
    }

    /** 照宿主那套语法从正文里挑出 `@` 文件/目录引用（按出现顺序，互不重叠）。 */
    function mentionRefs(text: string): MentionRef[] {
      const found: MentionRef[] = []
      if (text === '') return found
      // 全局正则自带 lastIndex 游标，每次现造一份，不跟别的调用共享。
      const scanner = new RegExp(MENTION_TOKEN_SOURCE, 'gu')
      for (let match = scanner.exec(text); match !== null; match = scanner.exec(text)) {
        const token = match[0]
        // 引号包起的整段原样算；没包引号的先把句尾读点剔掉（宿主同一步）。
        const raw = token.startsWith('@"') ? token : token.replace(MENTION_TAIL_PUNCT, '')
        if (raw.length <= 1) continue
        const path = raw.slice(1).replace(/^"|"$/gu, '')
        const directory = path.endsWith('/')
        const segments = path.split(/[\\/]/u).filter((part) => part !== '')
        // 宿主用 `.at(-1)`；这里取末段用下标写，免得为一个小函数抬高整半区的编译目标。
        const name = segments.length > 0 ? segments[segments.length - 1] as string : raw.slice(1)
        found.push({
          start: match.index,
          end: match.index + raw.length,
          ref: raw,
          path,
          label: directory ? `${name}/` : name,
          appearance: directory ? 'folder' : 'file',
        })
      }
      return found
    }

    /**
     * 注入到这三个座位的操作面；每个会话一份。
     *
     * 宿主对条目 `inject` 的处理（packages/client/ui-slots/src/client/index.ts:601-625）：
     * `hooks` 舱里的每个**固定名**可观察源会被绑定成 `use<名字>(selector)`（selector 必填，
     * 见 packages/client/ui-renderer/src/client/bind.ts:20-25），其余成员**平铺**进组件属性。
     * 所以组件按 `useEditMode` / `armSessionEdit` 这些名字直接取，
     * 既不要包一层整体对象（上一轮踩过），也不要漏 selector（这一轮踩过）。
     */
    interface EditFace {
      readonly hooks: {
        readonly editMode: ReturnType<typeof createStore<EditMode | null>>
        readonly editView: ReturnType<typeof createStore<ViewSelection | null>>
      }
      /** 点「编辑」：把这条提问送进发送框并贴上芯片。 */
      readonly armSessionEdit: (input: ArmInput) => void
      /** 红色 ✕：退出编辑，并还回被覆盖掉的草稿。 */
      readonly cancelSessionEdit: () => void
      /** 联动清单上开关一件原附件：这次编辑带不带它（只改内存里的保留清单，不写日志）。 */
      readonly toggleSessionAttachment: (id: string) => void
      /** 取一张原附件的浏览器可显示地址（宿主授权加载；取不到就退回文件卡）。 */
      readonly attachmentImageUrl: (ref: unknown) => Promise<string>
      /** 已经算好的地址同步拿一次，免得缩略图闪一下。 */
      readonly peekAttachmentImageUrl: (ref: unknown) => string | undefined
      /** 切换看第几版（纯视图；看旧版时会挡住发送框）。 */
      readonly showSessionVersion: (at: number, version: number, reason: string) => void
    }

    /**
     * 接管 `conversation.chat.node` 的 `user` 座位：显示态。
     * 正文交回宿主工厂（官方气泡），行动条按官方口径拼，切换器在时间左侧。
     */
    function UserRow(props: any) {
      const node = props.node ?? {}
      const data = node.data ?? {}
      const seq = typeof data.seq === 'number' ? data.seq : -1
      const t = props.t as (key: string, params?: Record<string, unknown>) => string
      // 注入面平铺到这里：可观察源已由宿主绑定成选择器 hook，动词按名字取用。
      const useEditMode: (selector: (mode: EditMode | null) => unknown) => unknown = props.useEditMode
      const useEditView: (selector: (view: ViewSelection | null) => unknown) => unknown = props.useEditView
      const armSessionEdit: (input: ArmInput) => void = props.armSessionEdit
      const showSessionVersion: (at: number, version: number, reason: string) => void = props.showSessionVersion
      // 只订阅「这一条是不是正在发送框里编辑」与「这一行被聚焦到第几版」，别改一处就全列表重渲染。
      const editingHere = useEditMode((mode: EditMode | null) => mode !== null && mode.seq === seq) === true
      const selection = useEditView((current: ViewSelection | null) => current) as ViewSelection | null

      // 下面这些必须在任何提前 return 之前跑完：React 的 hook 调用顺序不能随渲染分支变化
      // （某一行的分支被藏起来又显示出来时，hook 数量一变就会当场抛错）。
      const view = readView(props.useProjection)
      const positions = view === undefined ? {} : view.positions
      // 回看是严格按分支来的：选中哪一版就只显示那一版的对话，其余分支收起。
      // 「正在看旧版时又发新消息」这种情况由宿主的输入框阻挡挡在前面（见 faceFor 里的 linkBlocks）。
      const hides = collectHides(positions, selection)
      const position = positions[String(seq)]
      const total = position === undefined ? 0 : position.versions.length
      const selected = position === undefined ? 0 : pickVersion(position, selection)
      /** 编辑永远替换最新那一版，所以"会退回几条"按最新版的锚点算，而不是按正在看的那一版。 */
      const liveAnchor = position === undefined
        ? seq
        : (position.versions[position.versions.length - 1]?.seq ?? seq)
      const rolledBackAhead = view === undefined || liveAnchor < 0
        ? 0
        : Math.max(0, view.nodes.length - (view.nodes.indexOf(liveAnchor) + 1))
      /** 当前这一位显示哪一版：有版本清单时按选中版本，否则按消息本体。 */
      const effectiveBlocks = position !== undefined
        ? (position.versions[Math.max(0, selected - 1)]?.blocks ?? [])
        : (Array.isArray(data.content) ? data.content : [])
      const prepared = contentParts(effectiveBlocks)
      /** 送进发送框的正文一律是最新那一版：编辑改的就是会被替换掉的那一版。 */
      const latestBlocks = position !== undefined
        ? (position.versions[Math.max(0, total - 1)]?.blocks ?? [])
        : (Array.isArray(data.content) ? data.content : [])
      const contentData = {
        text: prepared.text,
        attachments: prepared.attachments,
        extraBlocks: prepared.extraBlocks,
        ...(Array.isArray(data.referenceLabels) ? { referenceLabels: data.referenceLabels } : {}),
      }
      const textFacts = {
        ...(Array.isArray(data.referenceLabels) ? { sessionLabels: data.referenceLabels } : {}),
        ...(Array.isArray(data.skillNames) ? { skillNames: data.skillNames } : {}),
      }
      // 复制走宿主官方钩子（含 1 秒成功回显与卸载清理），与官方行动条同一实现。
      const { copied, onCopy } = useClipboardCopy(prepared.text)
      // 会话级隐藏规则：本会话里未选中分支占的轮次要收起。写在渲染之后，规则文本没变就不碰 DOM。
      const hideKey = hides.turns.join(',')
      // 点名清单来自宿主读数，跟看哪一版无关，所以另算一个键：刚编辑完读数一变就得跟上（命令行没有轮次属性，只能这么盖）。
      const quietKey = view === undefined ? '' : quietRowKeys(view.quiet).join(',')
      React.useEffect(() => {
        applyHideStyles(
          props.sessionId,
          hideKey === '' ? [] : hideKey.split(',').map((value) => Number(value)),
          quietKey === '' ? [] : quietKey.split(','),
        )
      }, [hideKey, quietKey])

      // 属于未选中分支的提问行：不渲染（宿主把空的座位条目按无内容行处理）。
      if (hides.rowHidden(seq)) return null

      // 这条提问自带的附件（图片与文件）：点编辑时一并交给发送框上方那条联动清单。
      const attachmentList = armAttachments(latestBlocks)
      const openEditor = () => {
        // 正在回看旧版时先关掉回看：发送框会被宿主的阻挡锁住，而且编辑替换的本来就是最新那一版。
        if (selected < total) showSessionVersion(seq, total, '')
        armSessionEdit({
          seq,
          text: contentParts(latestBlocks).text,
          rolledBack: rolledBackAhead,
          // 没有附件时它是空数组：清单不出现，命令也不带保留名单。
          attachments: attachmentList,
        })
      }
      const stepTo = (version: number) => {
        const target = Math.min(Math.max(1, version), total)
        // 停在最新一版就是不挡输入（reason 传空串，faceFor 里按 null 处理）。
        showSessionVersion(seq, target, target === total ? '' : t('historyBlocked', { version: target }))
      }

      const copyLabel = copied ? t('copied') : t('copy')
      const editLabel = t('edit')
      const actions = h('div', { className: 'dshsession-actions' },
      // 版本切换器：只在这条消息被编辑过之后出现，位置在时间左侧（用户定的口径）。
      position === undefined
        ? null
        : h('div', { className: 'dshsession-stepper' },
          h(Tooltip, { label: t('stepperPrev'), side: 'bottom' },
            h('button', {
              type: 'button',
              className: 'dshsession-action',
              'aria-label': t('stepperPrev'),
              onClick: () => {
                stepTo(selected - 1)
              },
              disabled: selected <= 1,
              'data-dshsession-action': 'prev',
            }, h(IconChevronLeftOutlineRegular, {})),
          ),
          h('span', {
            className: 'dshsession-stepper-count',
            'aria-label': t('stepperLabel', { current: selected, total }),
            'data-dshsession-action': 'count',
            title: t('stepperLabel', { current: selected, total }),
          }, `${selected}/${total}`),
          h(Tooltip, { label: t('stepperNext'), side: 'bottom' },
            h('button', {
              type: 'button',
              className: 'dshsession-action',
              'aria-label': t('stepperNext'),
              onClick: () => {
                stepTo(selected + 1)
              },
              disabled: selected >= total,
              'data-dshsession-action': 'next',
            }, h(IconChevronRightOutlineRegular, {})),
          ),
        ),
      typeof data.time === 'number'
        ? h('span', { className: 'dshsession-time' }, formatClock(selected > 0 && position !== undefined
          ? (position.versions[selected - 1]?.time ?? data.time)
          : data.time, t))
        : null,
      h(Tooltip, { label: copyLabel, side: 'bottom' },
        h('button', {
          type: 'button',
          className: 'dshsession-action',
          'aria-label': copyLabel,
          onClick: onCopy,
          'data-dshsession-action': 'copy',
        },
        // 复制成功后官方口径是换个字形（勾替副本），不是加一段文字。
        copied ? h(IconCheckOutlineRegular, {}) : h(IconCopyOutlineRegular, {})),
      ),
      h(Tooltip, { label: editLabel, side: 'bottom' },
        h('button', {
          type: 'button',
          className: 'dshsession-action',
          'aria-label': editLabel,
          onClick: openEditor,
          'data-dshsession-action': 'edit',
          // 正在发送框里编辑这条：点亮这颗，视线才知道该往发送框看。
          ...(editingHere ? { 'data-dshsession-state': 'active' } : {}),
        }, h(IconEditOutlineRegular, {})),
      ))

      return h('div', {
        className: 'dshsession-row',
        // 这一行改的是哪条提问，写在行上：真浏览器层要按序号点名"最后一条用户消息"，
        // 而宿主会卸载视口外的行 —— 只有行自己知道自己是第几条，比按 DOM 顺序捞可靠。
        'data-dshsession-seq': String(seq),
      },
      props.renderSlotChain
        ? props.renderSlotChain('conversation.chat.user.before', { source: data.source, kind: node.kind }, { fallback: null })
        : null,
      props.renderFactorySlot('conversation.chat.user.content', {
        content: contentData,
        loadImage: props.loadImage,
        facts: textFacts,
        interactive: true,
      }),
      actions)
    }

    /**
     * 发送框里的取消按钮：坐在 `conversation.input.right`，宿主给这个座位的定义就是
     * 「Compact controls before the composer submit action」（contract/slots.ts:320-325）。
     * 宿主在这一行里把 right 排在 model **之前**（InputBar.tsx:543-548），所以要落到
     * 「模型选择框右侧、发送键左侧」那一格得靠 flex `order`，另外补掉一道宿主那一行多出来的 gap：
     * 推导都在 CSS 里 `button.dshsession-cancel` 那一段（宿主没给那个座位，也没人在那一行用 order）。
     * 形状与配色照宿主自己那颗加号：同一枚官方 `IconPlusOutlineMedium`（宿主 .add 用的就是它、
     * 也是 14 这个尺寸）、同一颗 32px 灰底圆钮，只是把加号**转 45°** 当 ✕、笔画换成宿主主题的
     * 错误色。仍走官方 Button 的 icon 槽、仍不自绘字形 —— 官方叉叉最粗只有 1.3px，而发送键那颗
     * 箭头实测 2px 实心，sprite 的粗细从外面改不进去（CSS 那段有现场结论）。
     * 只在"这枚芯片是我们的编辑认领"时出现；芯片被删掉时宿主相位退回 plain，
     * 编辑态跟着清掉，这颗也就没了。
     */
    /**
     * 一件原附件的图样：图片用宿主那个授权地址出缩略图；取不到（或本来就是文件）就退回
     * 宿主的文件图标 —— 文件没有公开的取字节接口，能显示名字与体积已经是上限。
     */
    function AttachmentThumb(props: any) {
      const item = props.attachment as ArmAttachment
      const load: (ref: unknown) => Promise<string> = props.loadUrl
      const peek: (ref: unknown) => string | undefined = props.peekUrl
      const [url, setUrl] = React.useState(() => {
        try {
          return typeof peek === 'function' ? peek(item.ref) ?? null : null
        } catch {
          return null
        }
      })
      React.useEffect(() => {
        if (item.kind !== 'image' || url !== null) return undefined
        let live = true
        void load(item.ref).then(
          (value) => { if (live) setUrl(value) },
          // 取不到就安静地留在文件卡样子：显示不出来不代表数据没了，这次编辑照样能带它。
          () => undefined,
        )
        return () => { live = false }
      }, [item.id, item.kind, item.ref, url, load])
      if (item.kind !== 'image' || typeof url !== 'string' || url === '') {
        return h('span', { className: 'dshsession-attach-icon', 'aria-hidden': 'true' }, h(FileTypeIcon, { path: item.name }))
      }
      return h('img', { className: 'dshsession-attach-thumb', src: url, alt: item.name })
    }

    /**
     * 编辑阶段的附件联动清单：坐宿主 `conversation.input.dock`（宿主自己的 TodoDock 就坐这一排，
     * 渲染位置在发送框正上方，声明见 contract/slots.ts:305 与 ConversationContent.tsx:182）。
     * 只在"这条提问正在发送框里编辑、而且**有附件没能搬进发送框**"时出现，否则什么都不画：
     * 正常情况图片和文件都在发送框里（跟初次发送同一个位置、同一副宿主卡片），这一排整排不显示。
     *
     * 这里的开关只改内存里的保留名单，**不碰宿主的附件栏**：搬得进去的那件在栏里由用户自己
     * 点宿主的删除按钮就行；搬不进去的（字节取不回、宿主那一刻没受理）只能我们自己记账，
     * 发出去时由命令按这份名单筛替换记录里的附件块（src/edit.ts:keptAttachments）。
     */
    function AttachmentDock(props: any) {
      const t = props.t as (key: string, params?: Record<string, unknown>) => string
      const useEditMode: (selector: (mode: EditMode | null) => unknown) => unknown = props.useEditMode
      const toggle: (id: string) => void = props.toggleSessionAttachment
      const loadUrl: (ref: unknown) => Promise<string> = props.attachmentImageUrl
      const peekUrl: (ref: unknown) => string | undefined = props.peekAttachmentImageUrl
      const mode = useEditMode((current: EditMode | null) => current) as EditMode | null
      if (mode === null || mode === undefined) return null
      const listed = dockItems(mode)
      if (listed.length === 0) return null
      return h('div', { className: 'dshsession-dock', 'data-dshsession-role': 'attachments' },
      h('div', { className: 'dshsession-dock-head' },
      h('span', { className: 'dshsession-dock-title' }, t('dockTitle')),
      h('span', { className: 'dshsession-dock-hint' }, t('dockHint'))),
      h('div', { className: 'dshsession-dock-items' },
      ...listed.map((item) => {
        const kept = !mode.dropped.includes(item.id)
        const label = kept ? t('dockDrop') : t('dockKeep')
        const meta = attachmentMeta(item)
        return h('span', {
          className: 'dshsession-attach',
          key: item.id,
          'data-dshsession-attachment': item.id,
          'data-dshsession-state': kept ? 'kept' : 'dropped',
        },
        h(AttachmentThumb, { attachment: item, loadUrl, peekUrl }),
        h('span', { className: 'dshsession-attach-text' },
        h('span', { className: 'dshsession-attach-name' }, item.name),
        meta === '' ? null : h('span', { className: 'dshsession-attach-meta' }, meta)),
        h(Tooltip, { label, side: 'left' },
        h(Button, {
          variant: 'toolbar',
          size: 'sm',
          'aria-label': label,
          'data-dshsession-action': 'toggle-attachment',
          'data-dshsession-state': kept ? 'kept' : 'dropped',
          icon: h(kept ? IconCloseOutlineRegular : IconCheckOutlineRegular, {}),
          onClick: () => { toggle(item.id) },
        })))
      })))
    }

    function CancelButton(props: any) {
      const t = props.t as (key: string, params?: Record<string, unknown>) => string
      const useEditMode: (selector: (mode: EditMode | null) => unknown) => unknown = props.useEditMode
      const cancelSessionEdit: () => void = props.cancelSessionEdit
      const editing = useEditMode((mode: EditMode | null) => mode)
      if (editing === null || editing === undefined) return null
      const label = t('cancelEdit')
      // portal：宿主的口径 —— 常驻发送框里的浮层必须挂到 document.body（contract/slots.ts:321-325
      // 那一片注释反复强调这点），宿主自己在这一行上的提示也全带 portal（InputBar.tsx:511,553,569）。
      return h(Tooltip, { label, side: 'top', portal: true },
      h(Button, {
        variant: 'toolbar',
        size: 'sm',
        // 官方加号（宿主那颗 .add 用的就是这一枚、也是这个尺寸）转 45° 就当 ✕：推导见 CSS 那一段
        icon: h(IconPlusOutlineMedium, { size: 14 }),
        className: 'dshsession-cancel',
        'aria-label': label,
        onClick: () => {
          cancelSessionEdit()
        },
        'data-dshsession-action': 'cancel-edit',
      }))
    }

    /** 界面文案的取法，与本文件里其它地方一致（宿主 `locale.bind` 出来的那个函数）。 */
    type Say = (key: string, params?: Record<string, unknown>) => string

    /**
     * 一次待确认的删除。菜单那一行只负责把它立起来：菜单一点完就整个卸载，撑不住一个要比它
     * 活得更久的弹窗，所以确认框长在整帧浮层座位 `shell.overlay`（宿主自己的改名、归档确认框
     * 也是这么分的，见 packages/client/ui-workspace/src/client/index.ts:412-421）。
     */
    interface DeleteRequest {
      readonly sessionId: string
      readonly displayTitle: string
      /**
       * 按下菜单那一刻**这个窗口正看着哪条会话**。删除会把那一行连同视图一起收走，
       * 事后就来不及问了，所以当场记下。认它用的是宿主自己标在会话区根上的钩子
       * `data-conversation-session`（ui-conversation/src/client/skeleton/ConversationContent.tsx:208）——
       * 本插件的样式一直就靠这个属性限定作用域，认它不算越界，也不需要宿主的私有字段。
       */
      readonly mountedSessionId: string
    }

    /**
     * 宿主半区回的拒绝码 → 这里的一句话。码是宿主半区给的（见 src/types.ts 的 `DeleteCode`），
     * 话由界面按**当前界面语言**说：所以每个码都写成一次字面量 `t('deleteReason…')`，
     * 既不拼出字典里没有的键名，也让文案对账能认出这个键真的被用到。
     * 字典里没有这个码（多半是新宿主加了码、这份页面还没更新）就退回它带的技术细节。
     */
    const DELETE_REASONS: Record<string, (t: Say) => string> = {
      'body-invalid': (t) => t('deleteReasonInvalid'),
      'session-id-invalid': (t) => t('deleteReasonInvalid'),
      'cross-origin': (t) => t('deleteReasonOrigin'),
      forbidden: (t) => t('deleteReasonForbidden'),
      'store-unavailable': (t) => t('deleteReasonStore'),
      'list-failed': (t) => t('deleteReasonList'),
      'unknown-session': (t) => t('deleteReasonUnknown'),
      'subagent-session': (t) => t('deleteReasonSubagent'),
      'location-unknown': (t) => t('deleteReasonLocation'),
      'location-shape': (t) => t('deleteReasonLocation'),
      'backend-unsupported': (t) => t('deleteReasonBackend'),
      'stop-failed': (t) => t('deleteReasonStop'),
      busy: (t) => t('deleteReasonBusy'),
      // 实测到的那条边界：宿主没有"让一条活会话退场"的公开动词，所以插件在动手之前就拒。
      'session-live': (t) => t('deleteReasonLive'),
      'remove-failed': (t) => t('deleteReasonRemove'),
      'internal-failed': (t) => t('deleteReasonInternal'),
      /** 浏览器这一侧自己造的两个码：压根没连上、或回来的不是 JSON。 */
      transport: (t) => t('deleteReasonTransport'),
      http: (t) => t('deleteReasonTransport'),
    }

    /** 一次删除的回执：宿主半区的 `DeleteOutcome` 到了浏览器就是一份普通 JSON。 */
    interface DeleteReply {
      readonly ok?: boolean
      readonly code?: string
      readonly message?: string
      /** 真删掉的是哪几条（子智能体在前、母会话在后），跳转与否就看这份名单。 */
      readonly deleted?: readonly string[]
    }

    /**
     * 「先归档，再试一次删」的回执。两步都只用宿主公开动词与插件那条路由：归档确实能把那一行
     * 从列表里收走，但**真机实测它不会让存储条目下去**（归档之后 `agentAvailable` 仍是 true，
     * 删除照样 `session-live`），所以三种结果必须分开说：删掉了、只是归档了、两步都没成。
     */
    interface ArchiveReply {
      readonly deleted: boolean
      readonly archived: boolean
      readonly code?: string
      readonly message?: string
    }

    /**
     * 删除确认框那一处座位的注入面。宿主会把成员**平铺**成组件属性、把 `hooks` 里的可观察源
     * 绑成 `use<名字>`（packages/client/ui-slots/src/client/index.ts:601-625），所以组件里只准
     * 读 `props.useDeleteRequest` / `props.removeSession` / `props.settleDelete` 这三个名字。
     */
    interface DeleteFace {
      readonly hooks: {
        readonly deleteRequest: ReturnType<typeof createStore<DeleteRequest | null>>
      }
      /** 收掉这次待确认（删成了、或用户自己关框）。 */
      settleDelete(): void
      /** 问宿主半区删一次；成功与拒绝都回同一个形状，由框里显示。 */
      removeSession(request: DeleteRequest): Promise<DeleteReply>
      /** 退场**送不走**时的那步出路：先归档（宿主动词），再试一次删。正常路径用不到它。 */
      archiveThenDelete(request: DeleteRequest): Promise<ArchiveReply>
    }

    /** 把一份回执翻成用户能懂的一句话。 */
    function deleteReasonOf(t: Say, reply: DeleteReply): string {
      const code = typeof reply.code === 'string' ? reply.code : ''
      const line = DELETE_REASONS[code]
      if (line !== undefined) return line(t)
      const detail = typeof reply.message === 'string' ? reply.message.slice(0, 200) : ''
      return detail === '' ? t('deleteReasonInternal') : t('deleteReasonFallback', { detail })
    }

    /**
     * 删除确认框。外壳用宿主的 `Modal`（遮罩、焦点陷阱、Esc 都归它），两颗按钮照宿主自己那台
     * 「删除工作目录」弹窗的口径（同包 rows/WorkspaceDialogs.tsx:115-139）：确认那颗仍是描边
     * 按钮，只把文字染成主题错误色（rows/WorkspaceBrowser.module.css:594-609）；进行中与失败那两行
      * 也是宿主那两档字号与颜色。初始焦点放在安全的「取消」上（宿主的 `data-modal-autofocus`）。
      * 标题与正文是用户定下的口径（「要删除会话吗？」／「此操作将永久删除该会话及其子智能体聊天。
      * 删除后无法恢复。」），别再改回长句——正文只说"永久删掉什么 + 不可恢复"，
      * 连带范围由「其子智能体聊天」这一句点明（分叉不在这份名单里，见 src/session-delete.ts）。
      * 万一退场那一步送不走（宿主换了内部实现之类），框里才多出一颗出路按钮「先归档，再删一次」：
      * 归档是宿主的公开动词，能把那一行从列表里收走；删这一条要不要等重启，由那一步的结果如实报。
      */
    function DeleteDialog(props: any) {
      const t = props.t as Say
      const useDeleteRequest: (selector: (current: DeleteRequest | null) => unknown) => unknown = props.useDeleteRequest
      const removeSession: (request: DeleteRequest) => Promise<DeleteReply> = props.removeSession
      const archiveThenDelete: (request: DeleteRequest) => Promise<ArchiveReply> = props.archiveThenDelete
      const settleDelete: () => void = props.settleDelete
      /** 一次尝试的状态：忙与失败理由都属于「刚才被点掉的那一条」，换一条就要清空。 */
      const [busy, setBusy] = React.useState(false)
      const [reason, setReason] = React.useState('')
      /** 上一次是不是被"还活着"这条边界挡下的：只有那种情况才多给一步出路。 */
      const [liveBlocked, setLiveBlocked] = React.useState(false)
      const request = useDeleteRequest((current: DeleteRequest | null) => current) as DeleteRequest | null
      React.useEffect(() => {
        setBusy(false)
        setReason('')
        setLiveBlocked(false)
      }, [request])
      // 三个 hook 都要在上面无条件跑完，才能在这里收手。
      if (request === null || request === undefined) return null
      const close = (): void => {
        // 正在删的时候关不掉：那时窗口是唯一能看见结果的地方。
        if (busy) return
        settleDelete()
      }
      const confirm = (): void => {
        if (busy) return
        setBusy(true)
        setReason('')
        setLiveBlocked(false)
        void (async () => {
          const reply = await removeSession(request)
          if (reply.ok === true) {
            settleDelete()
            return
          }
          if (reply.code === 'session-live') setLiveBlocked(true)
          setReason(deleteReasonOf(t, reply))
          setBusy(false)
        })()
      }
      /** 那一步出路：归档（宿主动词）→ 再试一次删。结果里的"删掉了"与"只是归档了"由注入面分开报。 */
      const archive = (): void => {
        if (busy) return
        setBusy(true)
        setReason('')
        void (async () => {
          const reply = await archiveThenDelete(request)
          if (reply.deleted || reply.archived) {
            // 删成了、或至少归档成了：列表里那条都已收走，框留着没有意义，话由注入面那一条通知说。
            settleDelete()
            return
          }
          setReason(t('deleteArchiveFailed', { detail: typeof reply.message === 'string' && reply.message !== '' ? reply.message : t('deleteReasonInternal') }))
          setBusy(false)
        })()
      }
      return h(Modal, {
        open: true,
        title: t('deleteTitle'),
        description: t('deleteBody'),
        tone: 'warning',
        closeLabel: t('deleteCancel'),
        onClose: close,
        footer: h(React.Fragment, null,
        h(Button, {
          variant: 'outline',
          disabled: busy,
          onClick: close,
          'data-modal-autofocus': true,
          'data-dshsession-action': 'delete-cancel',
        }, t('deleteCancel')),
        liveBlocked ? h(Button, {
          variant: 'outline',
          disabled: busy,
          onClick: archive,
          'data-dshsession-action': 'delete-archive-then-delete',
        }, t('deleteArchiveThenDelete')) : null,
        h(Button, {
          variant: 'outline',
          className: 'dshsession-delete-action',
          disabled: busy,
          onClick: confirm,
          'data-dshsession-action': 'delete-confirm',
        }, busy ? t('deletePending') : t('deleteConfirm'))),
      },
      // 正文只有用户要的那两句：不再点名"要删掉的是哪一条"（从哪一行开的菜单就是哪一条，
      // 删成的通知条里也会把名字说一遍），框里只留可能出现的拒绝原因那一行。
      h('div', { className: 'dshsession-dialog' },
      reason === '' ? null : h('div', { className: 'dshsession-delete-reason', role: 'alert' }, reason)))
    }

    // —— 设置页里那一节「会话管理」的数据形状与组件。——

    /**
     * 面板的一行：宿主清单里的一行，加上 workspace 那份 store 里的归档状态与工作目录名。
     * 清单不自己拉第二份 —— 读的是 `ctx.sessions.list` 与 workspace 那份 store
     * （宿主侧出处 packages/api/session-controller/src/client/sessions/service.ts:28-71、
     * packages/api/workspace-controller/src/client/service.ts:35-92 与 types.ts:134），
     * 所以这里的行、状态与时间跟侧栏是同一本账。
     */
    interface MgmtRow {
      readonly id: string
      /** 界面上看得见的名字：宿主的 displayTitle（durable 标题 → 目录名 → id 那套取法）。 */
      readonly title: string
      /** 这条会话所在的目录，只当行上的悬停说明用，不当名字用。 */
      readonly cwd: string
      /** 所属工作目录的显示名；空串表示没挂到任何工作目录（那一格退成"未关联工作区"）。 */
      readonly workspaceTitle: string
      /** 所属工作目录的 id；空串同上（工作区那颗下拉里"未关联工作区"那一档就是它）。 */
      readonly workspaceId: string
      readonly archived: boolean
      readonly running: boolean
      readonly updatedAt: number
    }

    /** 一颗筛选下拉的选项（宿主 `Menu` 要的就是这个形状）。 */
    interface MgmtOption {
      readonly id: string
      readonly label: string
    }

    /** 面板要渲染的那份读数：行 + 两颗下拉的选项与当前档 + 勾选、批量状态与问题条。 */
    interface MgmtSnapshot {
      /** 宿主清单还没到、一行都还没有：那一格画「正在载入会话…」，不画一张空表。 */
      readonly loading: boolean
      /** 清单读不出（store 抛错或刷新失败）：那一格画「无法读取会话列表」加一颗重试。 */
      readonly loadFailed: boolean
      /** 要钉在这一页上的一条问题（旁边有 × 可关）；空串表示没有。 */
      readonly problem: string
      readonly total: number
      /** 这份清单里**能管理的**全部行（还没过筛选与搜索）：批量要点名每一条的名字。 */
      readonly rows: readonly MgmtRow[]
      /** 这一档筛选与这条查询词下看得见的行。 */
      readonly shown: readonly MgmtRow[]
      readonly query: string
      /** 归档状态那颗下拉：当前那档、画在 trigger 上的字，与三个选项。 */
      readonly filter: MgmtFilter
      readonly archiveLabel: string
      readonly archiveItems: readonly MgmtOption[]
      /** 工作区那颗下拉：当前那档、trigger 上的字，与按名字排好的选项。 */
      readonly workspaceFilter: string
      readonly workspaceLabel: string
      readonly workspaceItems: readonly MgmtOption[]
      /** 哪一颗下拉开着：同一时刻只可能开着一颗。 */
      readonly openMenu: '' | 'workspace' | 'archive'
      /**
       * 一条**还在跑**的会话要归档时立起来的"先停再归档"确认：宿主拒绝归档时会在
       * `details.activity` 里点名将被停的活（`packages/api/workspace-controller/src/types.ts:38-46`
       * 与 `SessionActivity`，kind 由各功能注册：`turn` / `subagent` / `job` / `schedule`），
       * 这里已经把它们按当前语言翻成一行行文字；null 表示这个确认没开着。
       */
      readonly stopping: {
        readonly id: string
        readonly title: string
        readonly lines: readonly string[]
      } | null
      readonly picked: readonly string[]
      /** 勾选里还能归档的条数（已经归档的再归档是空操作，那颗按钮就不给点）。 */
      readonly archivablePicked: number
      /** 表头那一格：这一屏是不是全勾上了、只勾了一部分（半选由 ref 现场设）。 */
      readonly allSelected: boolean
      readonly someSelected: boolean
      readonly busy: boolean
      readonly busyDone: number
      readonly busyTotal: number
      /** 批量删除那个确认框开没开（框用宿主 `Modal`，就长在这一节里）。 */
      readonly confirming: boolean
    }

    /** 空读数：第一次算出来之前的样子（还没读到清单，所以是"在读"）。 */
    const EMPTY_MGMT: MgmtSnapshot = {
      loading: true,
      loadFailed: false,
      problem: '',
      total: 0,
      rows: [],
      shown: [],
      query: '',
      filter: 'all',
      archiveLabel: '',
      archiveItems: [],
      workspaceFilter: 'all',
      workspaceLabel: '',
      workspaceItems: [],
      openMenu: '',
      stopping: null,
      picked: [],
      archivablePicked: 0,
      allSelected: false,
      someSelected: false,
      busy: false,
      busyDone: 0,
      busyTotal: 0,
      confirming: false,
    }

    /**
     * 这一节的操作面。宿主把条目 `inject` 面的顶层成员**平铺**成组件属性，
     * `hooks` 舱里的固定名源绑成 `use<名字>`（推导与本文件上面那几处座位一致，
     * packages/client/ui-slots/src/client/index.ts:601-625），所以组件按这些名字直接取。
     */
    interface MgmtFace {
      readonly hooks: {
        /** 宿主把 `hooks` 舱里的固定名源绑成 `useMgmt(selector)`（与其它座位同一套约定）。 */
        readonly mgmt: ReturnType<typeof createStore<MgmtSnapshot>>
      }
      /** 搜索框里那串字：只筛那一行看得见的名字；改一档或改查询就顺手清掉勾选。 */
      setQuery(value: string): void
      /** 归档状态那颗下拉。 */
      setFilter(value: MgmtFilter): void
      /** 工作区那颗下拉（'all' / 某个工作目录 id / 'none' 未关联）。 */
      setWorkspace(value: string): void
      /** 哪颗下拉开着。 */
      setOpenMenu(value: '' | 'workspace' | 'archive'): void
      /** 关掉那一行问题条。 */
      dismissProblem(): void
      togglePicked(id: string, next: boolean): void
      /** 表头那一格：把这一屏看得见的行整批勾上或整批放开（被筛掉的不顺手选）。 */
      toggleAllShown(): void
      setConfirming(next: boolean): void
      /** 清单读不出时那一颗重试：重新问宿主拉一次（`ctx.sessions.refresh`）。 */
      retry(): void
      /**
       * 逐条归档勾选里那些还没归档的。**运行中的先跳过**：停活是会被察觉的动静，
       * 批量里不打招呼就停掉一批不等于用户想停，所以只报个跳过数，让用户逐条点那一个确认框。
       */
      archivePicked(): Promise<{ done: number; skipped: number; failedName: string; detail: string }>
      /**
       * 归档一条会话：先**不带** stopActivity 问宿主 —— 没在跑的一步就成；
       * 在跑的宿主会拒成 `workspace/session-active` 并在 `details.activity` 里点名将被停的活，
       * 于是立起那个"先停再归档"的确认，绝不偷偷停用户正在跑的回合。取消归档不需要问。
       */
      setArchived(id: string, next: boolean, title: string): Promise<void>
      /** 确认框里点「停止并归档」：这次带 stopActivity 再归档一次。 */
      confirmStop(): Promise<void>
      /** 确认框里点「取消」或按 ×：什么都不做，那条会话的活照旧跑着。 */
      dismissStop(): void
      /** 单条删除：立起的是与会话菜单那一行**同一个**待确认（同一个框、同一条路由）。 */
      askDeleteRow(id: string, title: string): void
      /** 逐条串行删掉勾选里的会话：回"删成几条、停在哪一条、原因是什么"。 */
      deletePicked(): Promise<{ done: number; failedName: string; detail: string }>
      notify(text: string, success?: boolean): void
    }


    /** 工具行上那一个筛选下拉：宿主的 `Menu` 挂在一颗自己画的 trigger 上（要和搜索框等高）。 */
    function FilterMenu(props: any): any {
      const t = props.t as Say
      const label = String(props.label ?? '')
      const items = props.items as readonly { id: string; label: string }[]
      const selectedId = String(props.selectedId ?? '')
      const open = props.open === true
      const setOpen = props.setOpen as (next: boolean) => void
      const pick = props.pick as (id: string) => void
      return h(Menu, {
        open,
        // 弹层要 portal 到 body：这一节所在的选项列本身会滚，就地画会被容器剪掉。
        portal: true,
        align: props.align === 'end' ? 'end' : 'start',
        items: items.map((item) => ({ id: item.id, label: item.label })),
        selectedId,
        listClassName: 'dshsession-mgmt-menu',
        className: 'dshsession-mgmt-filter-wrap',
        onSelect: (id: string) => {
          setOpen(false)
          pick(id)
        },
        onClose: () => {
          setOpen(false)
        },
        anchor: h('button', {
          type: 'button',
          className: `dshsession-mgmt-filter ${String(props.widthClass ?? '')}`.trim(),
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          'data-dshsession-action': String(props.tag ?? 'filter'),
          onClick: () => {
            setOpen(!open)
          },
        },
        h('span', { className: 'dshsession-mgmt-filter-label', title: label }, label),
        h('span', { className: 'dshsession-mgmt-caret', 'aria-hidden': 'true' },
          h(IconChevronDownOutlineRegular, { size: 12 }))),
      })
    }

    /**
     * 这一节在设置导航里的那枚字形。宿主给这一格的读数只有 `size` 与 `active`
     * （`settings.section.icon` 的契约：`packages/client/ui-settings/src/client/contract/slots.ts:81-88`
     * 与同文件 `SettingsSectionIconOwnerProps:177-183`；登记的 id 必须等于节的 id，对不上就不画），
     * 按钮与文字都还在宿主手里，插件只交一枚官方图标，颜色跟着那一格走，深浅色都不自调。
     */
    function SettingsNavIcon(props: any): any {
      const size = Number(props.size ?? 16)
      return h(IconArchiveOutlineRegular, {
        size: Number.isFinite(size) && size > 0 ? size : 16,
        className: 'dshsession-mgmt-nav-icon',
      })
    }

    /** 更新日期：`2026-11-12` 这种写法，与宿主那一列的密度对齐；悬停看完整时刻。 */
    function mgmtDay(ms: number): string {
      if (!Number.isFinite(ms) || ms <= 0) return ''
      const at = new Date(ms)
      return `${String(at.getFullYear())}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}`
    }

    /** 悬停说明里的完整时刻（到分钟）。 */
    function mgmtFullTime(ms: number): string {
      if (!Number.isFinite(ms) || ms <= 0) return ''
      const at = new Date(ms)
      return `${mgmtDay(ms)} ${pad2(at.getHours())}:${pad2(at.getMinutes())}`
    }

    /**
     * 设置页里那一节的样子：一行标题与说明、一行工具（搜索 + 两个筛选下拉）、一条问题条、
     * 一行"已选择 N 个 + 批量文字按钮"、一张表格（粘性表头：全选格 / 会话标题 / 状态 / 操作），
     * 每行两行文字（名字 + 工作区名 · 日期）、状态一个词、操作两枚文字按钮。
     * 零件取自宿主通用组件包（`Input`、`Menu`、`Button`、`Modal`、官方 chevron），
     * 表格与 trigger 的形状由本插件样式照宿主那套刻度描（边框用 `--dsw-alias-border-l*`）。
     */
    function SessionsSection(props: any): any {
      const t = props.t as Say
      const useMgmt = props.useMgmt as (
        selector: (state: MgmtSnapshot | null) => MgmtSnapshot | null,
      ) => MgmtSnapshot | null
      const setQuery = props.setQuery as (value: string) => void
      const setFilter = props.setFilter as (value: MgmtFilter) => void
      const setWorkspace = props.setWorkspace as (value: string) => void
      const setOpenMenu = props.setOpenMenu as (value: '' | 'workspace' | 'archive') => void
      const dismissProblem = props.dismissProblem as () => void
      const togglePicked = props.togglePicked as (id: string, next: boolean) => void
      const toggleAllShown = props.toggleAllShown as () => void
      const setConfirming = props.setConfirming as (next: boolean) => void
      const retry = props.retry as () => void
      const archivePicked = props.archivePicked as MgmtFace['archivePicked']
      const confirmStop = props.confirmStop as () => Promise<void>
      const dismissStop = props.dismissStop as () => void
      const setArchived = props.setArchived as (id: string, next: boolean, title: string) => Promise<void>
      const askDeleteRow = props.askDeleteRow as (id: string, title: string) => void
      const deletePicked = props.deletePicked as MgmtFace['deletePicked']
      const notify = props.notify as (text: string, success?: boolean) => void
      const snap = useMgmt((state) => state) ?? EMPTY_MGMT
      const rows = snap.shown
      const pickedSet = new Set(snap.picked)
      /** 批量删除：跑完收框，成几条、停在哪一条都要说得出。 */
      const runBatch = (): void => {
        void deletePicked().then((out) => {
          setConfirming(false)
          if (out.failedName === '') {
            if (out.done > 0) notify(t('mgmtPickedDone', { count: out.done }), true)
            return
          }
          notify(t('mgmtPickedStopped', {
            done: out.done,
            name: out.failedName,
            detail: out.detail === '' ? t('deleteReasonInternal') : out.detail,
          }))
        })
      }
      let body: any
      if (snap.loading) {
        body = h('div', { className: 'dshsession-mgmt-empty', 'data-dshsession-role': 'mgmt-loading' }, t('mgmtLoading'))
      } else if (snap.loadFailed) {
        body = h('div', { className: 'dshsession-mgmt-empty', 'data-dshsession-role': 'mgmt-failed' },
          h('p', null, t('mgmtLoadFailed')),
          h(Button, {
            variant: 'outline',
            onClick: retry,
            'data-dshsession-action': 'mgmt-retry',
          }, t('mgmtRetry')))
      } else if (rows.length === 0) {
        body = h('div', {
          className: 'dshsession-mgmt-empty',
          'data-dshsession-role': snap.total === 0 ? 'mgmt-empty' : 'mgmt-nomatch',
        }, snap.total === 0 ? t('mgmtEmpty') : t('mgmtNoMatches'))
      } else {
        body = rows.map((row) => h('div', {
          className: 'dshsession-mgmt-row',
          key: row.id,
          role: 'row',
          'data-dshsession-role': 'mgmt-row',
          'data-dshsession-session': row.id,
          'data-dshsession-archived': row.archived ? '1' : '0',
          'data-dshsession-running': row.running ? '1' : '0',
          'data-dshsession-picked': pickedSet.has(row.id) ? 'true' : 'false',
        },
        h('input', {
          className: 'dshsession-mgmt-rowcheck',
          type: 'checkbox',
          role: 'cell',
          checked: pickedSet.has(row.id),
          disabled: snap.busy,
          'aria-label': t('mgmtSelectOne', { title: row.title }),
          onChange: (event: any) => togglePicked(row.id, event?.target?.checked === true),
        }),
        h('div', { className: 'dshsession-mgmt-main', role: 'cell' },
          h('span', { className: 'dshsession-mgmt-name', title: row.title }, row.title),
          h('span', { className: 'dshsession-mgmt-meta' },
            h('span', {
              className: 'dshsession-mgmt-workspace',
              title: row.cwd === '' ? row.workspaceTitle : row.cwd,
            }, row.workspaceTitle === '' ? t('mgmtNoWorkspace') : row.workspaceTitle),
            h('span', { className: 'dshsession-mgmt-sep', 'aria-hidden': 'true' }, '·'),
            h('time', {
              className: 'dshsession-mgmt-date',
              ...(row.updatedAt > 0 ? { dateTime: new Date(row.updatedAt).toISOString() } : {}),
              title: mgmtFullTime(row.updatedAt),
            }, mgmtDay(row.updatedAt)))),
        h('span', {
          className: `dshsession-mgmt-status dshsession-mgmt-status-${row.running ? 'running' : row.archived ? 'archived' : 'unarchived'}`,
          role: 'cell',
          'data-dshsession-role': 'mgmt-status',
        }, row.running ? t('mgmtRunning') : row.archived ? t('mgmtFilterArchived') : t('mgmtFilterActive')),
        h('div', { className: 'dshsession-mgmt-actions', role: 'cell' },
          h('button', {
            type: 'button',
            className: 'dshsession-mgmt-link',
            disabled: snap.busy,
            'data-dshsession-action': row.archived ? 'mgmt-unarchive' : 'mgmt-archive',
            onClick: () => {
              void setArchived(row.id, !row.archived, row.title)
            },
          }, row.archived ? t('mgmtUnarchive') : t('mgmtArchive')),
          h('button', {
            type: 'button',
            className: 'dshsession-mgmt-link dshsession-mgmt-link-danger',
            disabled: snap.busy,
            'data-dshsession-action': 'mgmt-delete',
            onClick: () => askDeleteRow(row.id, row.title),
          }, t('deleteConfirm')))))
      }
      return h('section', {
        className: 'dshsession-mgmt',
        'data-dshsession-role': 'sessions-manager',
      },
      h('div', null,
        h('h2', { className: 'dshsession-mgmt-title' }, t('mgmtNav')),
        h('p', { className: 'dshsession-mgmt-desc' }, t('mgmtDesc'))),
      h('div', { className: 'dshsession-mgmt-bar', 'data-dshsession-role': 'mgmt-bar' },
        h(Input, {
          className: 'dshsession-mgmt-search',
          icon: h(IconSearchOutlineRegular, { size: 14 }),
          type: 'search',
          value: snap.query,
          placeholder: t('mgmtSearch'),
          'aria-label': t('mgmtSearchAria'),
          disabled: snap.busy,
          onChange: (event: any) => setQuery(String(event?.target?.value ?? '')),
        }),
        h(FilterMenu, {
          t,
          label: snap.workspaceLabel,
          items: snap.workspaceItems,
          selectedId: snap.workspaceFilter,
          open: snap.openMenu === 'workspace',
          setOpen: (next: boolean) => setOpenMenu(next ? 'workspace' : ''),
          pick: (id: string) => setWorkspace(id),
          widthClass: 'dshsession-mgmt-filter-workspace',
          tag: 'mgmt-filter-workspace',
        }),
        h(FilterMenu, {
          t,
          label: snap.archiveLabel,
          items: snap.archiveItems,
          selectedId: snap.filter,
          open: snap.openMenu === 'archive',
          align: 'end',
          setOpen: (next: boolean) => setOpenMenu(next ? 'archive' : ''),
          pick: (id: string) => setFilter(id as MgmtFilter),
          widthClass: 'dshsession-mgmt-filter-archive',
          tag: 'mgmt-filter-archive',
        })),
      snap.problem === ''
        ? null
        : h('div', {
          className: 'dshsession-mgmt-problem',
          role: 'alert',
          'data-dshsession-role': 'mgmt-problem',
        },
        h('span', null, snap.problem),
        h('button', {
          type: 'button',
          className: 'dshsession-mgmt-problem-close',
          'aria-label': t('mgmtCloseProblem'),
          'data-dshsession-action': 'mgmt-dismiss-problem',
          onClick: dismissProblem,
        }, '×')),
      h('div', { className: 'dshsession-mgmt-selectbar', 'data-dshsession-role': 'mgmt-selectbar' },
        h('span', { className: 'dshsession-mgmt-selectcount', 'data-dshsession-role': 'mgmt-picked' },
          snap.busy
            ? t('mgmtBusy', { done: snap.busyDone, total: snap.busyTotal })
            : t('mgmtPicked', { count: snap.picked.length })),
        snap.picked.length === 0
          ? null
          : h('div', { className: 'dshsession-mgmt-bulk' },
            h('button', {
              type: 'button',
              className: 'dshsession-mgmt-link',
              disabled: snap.busy || snap.archivablePicked === 0,
              'data-dshsession-action': 'mgmt-archive-picked',
              onClick: () => {
                void archivePicked().then((out) => {
                  if (out.done > 0 && out.skipped > 0) {
                    // 批量里不停任何人的活：跑着的那些只跳过，要说清跳了几条。
                    notify(t('mgmtArchivedSkipped', { count: out.done, skipped: out.skipped }))
                  } else if (out.done > 0) {
                    notify(t('mgmtArchivedPicked', { count: out.done }), true)
                  }
                  if (out.failedName !== '') {
                    notify(t('mgmtArchiveStopped', {
                      done: out.done,
                      name: out.failedName,
                      detail: out.detail === '' ? t('mgmtActionFailed', { name: out.failedName, detail: '' }) : out.detail,
                    }))
                  }
                })
              },
            }, t('mgmtArchivePicked')),
            h('button', {
              type: 'button',
              className: 'dshsession-mgmt-link dshsession-mgmt-link-danger',
              disabled: snap.busy,
              'data-dshsession-action': 'mgmt-delete-picked',
              onClick: () => setConfirming(true),
            }, t('mgmtDeletePicked')))),
      h('div', { className: 'dshsession-mgmt-table', 'data-dshsession-role': 'mgmt-table' },
        h('div', {
          className: 'dshsession-mgmt-tablebody',
          role: 'table',
          'aria-label': t('mgmtNav'),
        },
        h('div', { className: 'dshsession-mgmt-head', role: 'row', 'data-dshsession-role': 'mgmt-head' },
          h('span', { className: 'dshsession-mgmt-headcheck', role: 'columnheader' },
            h('input', {
              type: 'checkbox',
              checked: snap.allSelected,
              // 部分勾选时那一格要画成半选（原生 input 的 indeterminate 只能现场设，
              // 所以用一个回调 ref 在挂上时按当场事实写）。
              ref: (node: any) => {
                if (node !== null && node !== undefined) node.indeterminate = snap.someSelected && !snap.allSelected
              },
              disabled: rows.length === 0 || snap.busy,
              'aria-label': t('mgmtSelectAll'),
              title: t('mgmtSelectAll'),
              'data-dshsession-action': 'mgmt-select-all',
              onChange: toggleAllShown,
            })),
          h('span', { role: 'columnheader' }, t('mgmtColTitle')),
          h('span', { role: 'columnheader' }, t('mgmtColStatus')),
          h('span', { className: 'dshsession-mgmt-headactions', role: 'columnheader' }, t('mgmtColActions'))),
        body)),
      snap.confirming ? h(Modal, {
        open: true,
        title: t('mgmtPickedTitle', { count: snap.picked.length }),
        description: t('mgmtPickedBody'),
        tone: 'warning',
        closeLabel: t('deleteCancel'),
        onClose: () => setConfirming(false),
        footer: h(React.Fragment, null,
          h(Button, {
            variant: 'outline',
            disabled: snap.busy,
            onClick: () => setConfirming(false),
            'data-modal-autofocus': true,
            'data-dshsession-action': 'mgmt-confirm-cancel',
          }, t('deleteCancel')),
          h(Button, {
            variant: 'outline',
            className: 'dshsession-delete-action',
            disabled: snap.busy,
            onClick: runBatch,
            'data-dshsession-action': 'mgmt-confirm-delete',
          }, t('deleteConfirm'))),
      }, null) : null,
      /**
       * 「先停再归档」那个确认：只在宿主说"这条还有活"时立起来，正文里逐条列出将被停的活
       * （清单来自宿主拒绝时的 `details.activity`，插件不自己猜）。点「停止并归档」才带
       * stopActivity 再问一次，点「取消」就一次都不再调宿主动词。
       */
      snap.stopping === null ? null : h(Modal, {
        open: true,
        title: t('mgmtStopTitle'),
        description: t('mgmtStopBody', { name: snap.stopping.title }),
        tone: 'warning',
        closeLabel: t('deleteCancel'),
        onClose: dismissStop,
        footer: h(React.Fragment, null,
          h(Button, {
            variant: 'outline',
            disabled: snap.busy,
            onClick: dismissStop,
            'data-modal-autofocus': true,
            'data-dshsession-action': 'mgmt-stop-cancel',
          }, t('deleteCancel')),
          h(Button, {
            variant: 'outline',
            className: 'dshsession-delete-action',
            disabled: snap.busy,
            onClick: () => {
              void confirmStop()
            },
            'data-dshsession-action': 'mgmt-stop-confirm',
          }, snap.busy ? t('mgmtStopPending') : t('mgmtStopAction'))),
      }, h('ul', {
        className: 'dshsession-mgmt-activity',
        'aria-label': t('mgmtStopActivity'),
        'data-dshsession-role': 'mgmt-stop-activity',
      }, snap.stopping.lines.map((line, index) => h('li', { key: String(index) + '-' + line }, line)))))
    }


    return {
      /**
       * 用到的浏览器侧宿主服务：座位表、文案、跑宿主命令的通道、输入框阻挡，
       * 以及这一轮的主角：`conversation`（发送框控制面 `input`）与 `inputTriggers`
       * （把「编辑」芯片挂上宿主的 `/` 补全与裁决通道）。`contextMenus` 是宿主那份
       * 「点一个明确对象」的菜单服务（会话「…」菜单就是它，packages/client/ui-context-menu），
       * 删除那一行与它的通知都走这；`sessions` 已经在列，删完成功时靠它 `refresh()`；
       * `uiWorkspace` 是「先归档，再试一次删」那一步出路用的宿主公开动词（`archiveSession`，
       * 它自己会把主视图从这条会话上收走，见 ui-workspace/src/client/navigation.ts:411-414）。
       * `commandUi` 是这一轮新加的主角：`/` 菜单里那行「编辑 edit」的图标、本地化标题与说明只有
       * 这条面上的**客户端贡献**画得出来（依据写在 `CommandUiLike` 那份声明上）。
       */
      inject: ['slots', 'locale', 'remote', 'remote.commands', 'remote.workspaceFiles', 'conversation', 'sessions', 'inputTriggers', 'uiConversation', 'contextMenus', 'uiWorkspace', 'commandUi'],
      /**
       * 登记文案、样式、用户行渲染器、发送框里的取消按钮与覆盖确认弹窗。
       * @param ctx - 浏览器侧插件上下文。
       */
      apply(ctx: any): void {
        /** 服务层的文案：宿主口径是 `const t = ctx.locale.bind(NS)`（各官方插件同款）。 */
        const t = ctx.locale.bind(NS) as (key: string, params?: Record<string, unknown>) => string
        /**
         * 芯片 token 的主干按**当前界面语言**取：中文显示 `/编辑#8`，英文仍是 `/edit#8`。
         * 字典里没有这一项（别的语言没登记）或宿主把缺键原样回传时退回兜底那份 ASCII 主干，
         * 绝不拿一个不像主干的东西去写草稿；认的时候两种主干都认（`EDIT_TOKEN_BASES`）。
         */
        const tokenBase = (): string => {
          const value = String(t('tokenBase') ?? '')
          return EDIT_TOKEN_BASES.includes(value) ? value : EDIT_TOKEN_BASE
        }

        /**
         * 宿主半区回的码 → 当前界面语言里的那一句。
         *
         * 为什么改到按码认：那条写路由的答复里**从来不带句子**（`src/edit-route.ts` 只回码），
         * 语言在浏览器这一侧，同一次拒绝在中文界面与英文界面各说一句 —— 从前宿主命令那条路上
         * 只能回一句中英并列的兜底文案再整句认回来，那套（`REFUSAL_COPY` / `localizeRefusal`）就此退役。
         * 认不出来的码（传输层断了、路由不在、以后新加的码）落到 `commandUnresolved` 那句中性话；
         * 字典里恰好缺这个键时退回 `editFailed`。宁可说一句泛的，也不自己编一句没有的话。
         */
        const refusalTextForCode = (code: string): string => {
          const key = REFUSAL_KEYS_BY_CODE[code]
          if (key === undefined) return t('commandUnresolved')
          const value = String(t(key) ?? '')
          return value === '' || value === key ? t('editFailed') : value
        }

        /**
         * 把一次编辑交给宿主半区那条写路由。哪一层不通都收成同一个形状：路由不在（宿主半区还没重启到
         * 新版本）、不是本人连接（403）、断网、回来的不是 JSON —— 全都落到 `ok:false` 加一个码，
         * 界面上只用一种失败看法。写法与 `askHostDelete` 那一处同一套。
         */
        const askHostEdit = async (
          sessionId: string,
          args: string,
          attachments: readonly unknown[],
        ): Promise<
          | { readonly ok: true; readonly seq: number; readonly replacedSeq: number; readonly rolledBack: number }
          | { readonly ok: false; readonly code: string }
        > => {
          try {
            const response = await fetch(EDIT_ROUTE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId, args, attachments }),
            })
            const payload = (await response.json().catch(() => null)) as {
              ok?: unknown; seq?: unknown; replacedSeq?: unknown; rolledBack?: unknown; code?: unknown
            } | null
            if (payload === null || typeof payload !== 'object') return { ok: false, code: 'transport' }
            if (payload.ok === true && typeof payload.seq === 'number') {
              return {
                ok: true,
                seq: payload.seq,
                replacedSeq: typeof payload.replacedSeq === 'number' ? payload.replacedSeq : 0,
                rolledBack: typeof payload.rolledBack === 'number' ? payload.rolledBack : 0,
              }
            }
            if (payload.ok === false && typeof payload.code === 'string') return { ok: false, code: payload.code }
            return { ok: false, code: 'transport' }
          } catch {
            // 断网、路由还没登记（宿主半区没重启到新版本）、JSON 不成形：都说同一句。
            return { ok: false, code: 'transport' }
          }
        }

        for (const language of Object.keys(DICT)) {
          ctx.effect(() => ctx.locale.register(NS, language, DICT[language]), `session-expand: ${language} 文案`)
        }
        ctx.effect(() => {
          const style = document.createElement('style')
          style.setAttribute('data-dsh-plugin', '@jie2gg/dsh-plugin-session-expand')
          style.textContent = CSS
          document.head.appendChild(style)
          return () => {
            style.remove()
            // 会话级隐藏规则也一并收走：宿主默认会话的显示状态不留尾巴。
            for (const el of Array.from(document.head.querySelectorAll(`style[${STYLE_HIDE}]`))) el.remove()
          }
        }, 'session-expand: 样式')

        /**
         * 每个会话一份操作面（编辑态、覆盖确认、版本视图三个可观察源 + 动词）。
         *
         * 看旧版时不许发新消息：走宿主官方的输入框阻挡接口。
         * 接口声明见 packages/client/ui-conversation/src/client/contract/composer-blocks.ts:10-17
         * （「the registry face other plugins reach through `ctx.conversation.blocks`」）；
         * 阻挡生效时宿主把输入框整体锁定、并把 reason 当占位文案显示
         * （ConversationContent.tsx:159-174、InputBar.tsx:159-175）。我们只是登记一次，不改宿主实现。
         */
        const faces = new Map<unknown, EditFace>()
        /** 每个会话一条订阅：视图选择一变，就把阻挡写回或撤掉。 */
        const blockLinks = new Map<unknown, () => void>()
        /**
         * 每个会话一条发送框订阅：芯片被删 / 被别的命令顶掉 / 发送成功后清空，
         * 编辑态都跟着宿主的事实清掉。存着当时的状态源，源换了（会话重新绑定）就重接。
         */
        const claimLinks = new Map<unknown, { source: unknown; dispose: () => void }>()
        /** 被编辑覆盖掉的发送框草稿（正文 + 附件），取消时原样还回去。 */
        const draftBackups = new Map<unknown, DraftBackup>()
        /**
         * 这次编辑**搬进宿主附件栏**的附件：原附件 id → 宿主给那份草稿附件生成的 id。
         * 图片与已入库文件都往这里记。记的就是"已经交到栏里了"这个事实：提交时这些不再从
         * 记录里带（免得同一件出现两份）；用户在栏里点掉它，就既不交回也不从记录里带 ——
         * 这次编辑真的少这一件。
         */
        const stagedAttachments = new Map<unknown, Map<string, unknown>>()

        /** 本会话的宿主发送框控制面；拿不到就返回 undefined（冷会话、作用域刚释放）。 */
        const composerFor = (sessionId: unknown): SessionInputLike | undefined => {
          try {
            const binding = ctx.sessions.binding(sessionId) as ScopedContextLike | undefined
            if (binding === undefined) return undefined
            return ctx.conversation.input.for(binding.ctx) as SessionInputLike
          } catch {
            return undefined
          }
        }

        /** 插件正在收尾：异步的存在性问答回来就不再往发送框里插东西。 */
        let disposed = false
        /**
         * 提及路径的存在性：同一（会话, 路径）只问宿主一次。判定照宿主口径
         * （ui-reference/src/client/path-presence.ts:69-79：普通文件、目录、符号链接都算存在，
         * 问不出结论的不留结果）。跟宿主一样，已确认过的路径后来被删也不回头刷新。
         */
        const presence = new Map<string, boolean>()
        const mentionPresent = async (sessionId: unknown, path: string): Promise<boolean> => {
          const key = JSON.stringify([sessionId, path])
          const known = presence.get(key)
          if (known !== undefined) return known
          try {
            const result = await ctx.remote.workspaceFiles.stat(sessionId, path, new AbortController().signal) as {
              readonly ok: boolean
              readonly error?: { readonly code?: string }
            }
            if (result.ok) {
              presence.set(key, true)
              return true
            }
            // 目录、符号链接这类"不是普通文件"的路径照样存在（宿主同一个判据）。
            if (result.error?.code === 'workspace-file/not-regular-file') {
              presence.set(key, true)
              return true
            }
            if (result.error?.code === 'workspace-file/not-found') {
              presence.set(key, false)
              return false
            }
            // 问不出结论（超时、越权、别的毛病）就不下结论：保持文本引用形态，也不缓存。
            return false
          } catch {
            return false
          }
        }

        /**
         * 把预填进发送框的正文里那些 `@` 文件/目录引用原地换成宿主的引用芯片，
         * 让「编辑中」跟初次发送那一行长得一样。
         *
         * - 只换宿主确认存在的引用；认不准的（会话标题、已经不存在的文件、带空格的目录
         *   这种引号没闭合的形态）一律留着文本引用形态。芯片的 `clipboardText` 就是原那段
         *   `@路径`，所以**正文一个字都不变**。
         * - **从后往前**换：每枚芯片只落在自己那段的位置上，不会挪动前面引用的偏移。
         * - 坐标换算两笔：宿主的 `TokenSpan` 用 detectText（芯片算一格，projection.ts:3-4），
         *   `InputState.draft` 是剪贴板文本（芯片展开成它自己的文本）。行首那枚「编辑」芯片
         *   活着时前缀在 detectText 里只占一格，没成芯片时是一段字面 token，两种都要再加分隔空格。
         * - 每插一枚都重新读 `draftRev` 过宿主那道 CAS（facade.ts:636），并核对这一段正文
         *   没被改过：用户抢先打了字就整批停手，留着能用的文本引用，绝不抢用户的输入。
         */
        const applyMentionChips = async (
          composer: SessionInputLike,
          sessionId: unknown,
          text: string,
          token: string,
        ): Promise<void> => {
          const found = mentionRefs(text)
          if (found.length === 0) return
          const linePrefix = `${token}${ARG_SEPARATOR}`
          for (const mention of [...found].reverse()) {
            if (disposed) return
            if (!(await mentionPresent(sessionId, mention.path))) continue
            if (disposed) return
            let state: InputStateLike
            try {
              state = composer.state.getSnapshot()
            } catch {
              return // 作用域已释放：这条会话的发送框不在了
            }
            // 只核对「这一段的左边」没被改过：右边的芯片与宿主补的空格都不影响这里的偏移。
            const untouched = `${linePrefix}${text.slice(0, mention.end)}`
            if (FROZEN_PHASES.includes(state.phase) || !state.draft.startsWith(untouched)) return
            const chipLive = state.claim !== undefined && state.claim.name === EDIT_CLAIM_NAME
            const offset = (chipLive ? CHIP_DETECT_WIDTH : token.length) + ARG_SEPARATOR.length
            try {
              if (!composer.canInsertReferences()) return
              const applied = composer.insertReference(
                {
                  // 落回宿主 `@` 源自己（ui-reference/src/client/index.ts:92-94：trigger `@`、
                  // name `reference`）：芯片的持久化与解析都要认这个源，插件不另立门户。
                  source: 'reference',
                  ref: mention.ref,
                  label: mention.label,
                  appearance: mention.appearance,
                  clipboardText: mention.ref,
                },
                { start: offset + mention.start, end: offset + mention.end, draftRev: state.draftRev },
              )
              if (!applied) return
            } catch {
              return
            }
          }
        }


        /**
         * 这条会话那个发送框自己的文件入口：宿主用它接住"用户选了哪些文件"
         * （`InputBar.tsx:525-533` 的隐藏 `input[type=file][multiple]`，它的 `onChange` 走宿主的
         * `addFiles` → `createDrafts` → 附件栏长出卡片）。限定在这条会话的会话区里找，免得同页
         * 有多张输入卡时搬错地方（宿主把 `data-conversation-session` 标在会话区根上，见
         * `ConversationContent.tsx:208`）。
         */
        const composerFileInput = (sessionId: unknown): ComposerFileInputLike | null => {
          try {
            const scope = (document.querySelector(`[data-conversation-session="${String(sessionId)}"]`)
              ?? document) as Document | Element
            return scope.querySelector('[data-composer-card] input[type="file"]') as ComposerFileInputLike | null
          } catch {
            return null
          }
        }

        /** 往宿主自己的通知条说明一句；发送框这一刻没挂载就算了，不为这个打断编辑。 */
        const railNotice = (composer: SessionInputLike, text: string): void => {
          try {
            composer.notify('info', text)
          } catch {
            // 没挂载：这句话没人听到，那件附件仍照原样从记录里带上
          }
        }

        /**
         * 取已入库文件字节的文档相对写法（不带前导斜杠）：宿主官方客户端取自己登记的
         * 宿主路由用的就是这种写法（`OPEN_IN_APP_APPS_ROUTE` = `path.slice(1)`，
         * packages/host/open-in-app/src/shared.ts:11-23、client/controller.ts:114）。
         */
        const ATTACHMENT_ROUTE = 'session-expand/attachment'

        /**
         * 已入库**文件**的字节：走本插件在宿主半区登记的那条只读鉴权路由
         * `/session-expand/attachment`。宿主没给「durable 文件 → 浏览器」的取回接口，
         * 只能用它已有的公开能力补这一趟运输，依据全写在 src/attachment-route.ts 的头注里。
         * 取不回（读的人不是本人、LiveShare 观看者页不转发这条路由、对象读不出来）
         * 就当没搬成：那件仍会从记录里原样带上，不丢。
         */
        const fetchStoredFileBytes = async (item: ArmAttachment): Promise<Uint8Array | undefined> => {
          // durable 引用里的字节数是宿主读取时要核对的一项，缺了点不清这件，直接按没搬成处理。
          if (typeof item.bytes !== 'number') return undefined
          try {
            const params = new URLSearchParams()
            params.set('id', item.id)
            params.set('name', item.name)
            params.set('bytes', String(item.bytes))
            const response = await fetch(`${ATTACHMENT_ROUTE}?${params.toString()}`)
            if (response.ok !== true) return undefined
            return new Uint8Array(await response.arrayBuffer())
          } catch {
            return undefined
          }
        }

        /**
         * 把这条提问自带的**每一件**附件搬进宿主发送框的附件栏，图片和文件都算，让它跟初次
         * 发送时同一副样子、长在同一个位置（宿主的卡片、宿主的上传进度、宿主的删除按钮）。
         * 全程走宿主自己的能力：
         *
         * 1. 字节从公开通道取：图片走 `ctx.sessions.binding(id).session.readAttachment(ref)`
         *    （`contract/session.ts:104-111`）；已入库文件走本插件那条只读路由
         *    （见 `fetchStoredFileBytes`，宿主那侧读字节用的是公开的 `ctx.attachments.readFileStream`）。
         * 2. 造一个同名的 `File`，塞进宿主那个隐藏 `input[type=file]` 再派发 `change`
         *    —— 也就是用户自己点 + 选文件时宿主走的那条路（`apply.ts:510-546`），卡片、上传、
         *    删除全是宿主的，插件不再自己画一份。文件刻意**不带 MIME**：宿主的 `createDrafts`
         *    按 `isImageMediaType(file.type)` 分图片还是文件（`service.ts:335-337`），空 MIME 就
         *    走宿主的通用文件卡片（只有名字与体积），而 durable 的文件块本来也只记名字与字节数。
         *    主会话那个入口不限文件类型，通用文件也没有客户端体积与数量限制（`InputBar.tsx:245-279、529`）。
         * 3. 比对新出现的草稿附件 id，记下"这件已经交进栏里"：提交时不再从记录里带它，
         *    免得同一件出现两份；用户在栏里点掉，这次编辑就真的不带。
         *
         * **不做退化**：任何一步不成都什么卡片也不画 —— 那件仍会从替换记录里原样带上
         * （`editPayload` 只把确实交进栏里的从记录里摘掉），只把它记进编辑态的 `unstaged`
         * （那一排上因此只会出现没搬成的那些），再用宿主的通知条说明一句。
         * 重新 arm 同一条时先把上一次搬进来的摘掉，免得栏里堆出两份同样的一件。
         */
        const stageOriginalAttachments = async (
          composer: SessionInputLike,
          sessionId: unknown,
          seq: number,
          items: readonly ArmAttachment[],
          onUnstaged: (id: string) => void,
        ): Promise<void> => {
          const held = stagedAttachments.get(sessionId) ?? new Map<string, unknown>()
          for (const draft of held.values()) {
            try {
              composer.removeAttachment(draft)
            } catch {
              // 宿主已经不认这个 id（发送框换过一份草稿）：没什么可摘的
            }
          }
          held.clear()
          stagedAttachments.set(sessionId, held)
          if (items.length === 0) return
          const binding = ctx.sessions.binding(sessionId) as SessionBindingLike | undefined
          for (const item of items) {
            // 插件在收尾，或这次编辑已经换了目标（用户去编辑别的行了）：别再往栏里搬东西。
            if (disposed) return
            if ((faces.get(sessionId)?.hooks.editMode.getSnapshot()?.seq ?? null) !== seq) return
            let bytes: Uint8Array | undefined
            try {
              if (item.kind === 'image') {
                const read = await binding?.session?.readAttachment(item.ref)
                if (read?.ok === true) bytes = read.value?.data
              } else {
                bytes = await fetchStoredFileBytes(item)
              }
            } catch {
              bytes = undefined
            }
            const input = composerFileInput(sessionId)
            if (bytes === undefined || input === null) {
              onUnstaged(item.id)
              railNotice(composer, t('stageSkipped', { name: item.name }))
              continue
            }
            const before = new Set(composer.state.getSnapshot().attachmentIds)
            try {
              const transfer = new DataTransfer()
              // 拷一份成独立 ArrayBuffer：宿主的字节可能是别的 buffer 上的视图，
              // 直接塞进 File 会带上多余的尾部（TS 也把 ArrayBufferLike 挡在 BlobPart 外）
              const payloadBytes = new Uint8Array(bytes).buffer
              const mimeType = item.kind === 'image' ? item.mediaType ?? 'image/png' : ''
              transfer.items.add(new File([payloadBytes], item.name, { type: mimeType }))
              input.files = transfer.files
              input.dispatchEvent(new Event('change', { bubbles: true }))
            } catch {
              onUnstaged(item.id)
              railNotice(composer, t('stageSkipped', { name: item.name }))
              continue
            }
            const added = composer.state.getSnapshot().attachmentIds.filter((id) => !before.has(id))
            const draft = added[0]
            if (draft === undefined) {
              // 宿主的 intake 这一刻没受理（被挡住、超出图片限制等）：照旧从记录里带上，并说明一句
              onUnstaged(item.id)
              railNotice(composer, t('stageSkipped', { name: item.name }))
              continue
            }
            held.set(item.id, draft)
          }
        }

        /**
         * 还草稿时把备份里那几枚引用芯片按原位放回去。此刻框里刚被写成纯文本，
         * 剪贴板坐标与 detect 坐标一致（还没插入任何芯片），所以偏移直接照搬。
         */
        const reinsertChips = (composer: SessionInputLike, occurrences: readonly OccurrenceLike[]): void => {
          if (occurrences.length === 0) return
          for (const held of [...occurrences].reverse()) {
            // 宿主标了"解析失败"的那枚别硬贴：它本来就不是芯片的样子。
            if (held.invalid === true) continue
            try {
              const state = composer.state.getSnapshot()
              if (FROZEN_PHASES.includes(state.phase) || !composer.canInsertReferences()) return
              const applied = composer.insertReference(
                {
                  source: held.source,
                  ref: held.ref,
                  label: held.label,
                  ...(held.appearance === undefined ? {} : { appearance: held.appearance }),
                  clipboardText: held.clipboardText,
                },
                { start: held.offset, end: held.offset + held.length, draftRev: state.draftRev },
              )
              if (!applied) return
            } catch {
              return
            }
          }
        }

        /**
         * 一枚「编辑」芯片的认领。`token` 里带着记录序号，所以刷新之后宿主把芯片带回来时
         * （`resolveClaim` → `matchClaim`）只凭 token 就能重新接上，不需要插件私藏状态。
         *
         * @param rolledBack 只有点「编辑」那一刻知道，用来把提示写具体；
         *   别的入口（菜单选中、刷新恢复、手打 token）传 -1，用不带条数的那句提示。
         */
        const makeClaim = (
          sessionId: unknown,
          seq: number,
          rolledBack: number,
          /**
           * 送出去之前怎么攒那一段 JSON 入参。界面上点「编辑」是**现装**：定位只用序号
           * （`parseRequest` 认 `seq`，刷新后也认得，messageId 这时已经拿不到），正文取框里的字，
           * 再按联动清单算出 `keepAttachments` —— 已经搬进宿主附件栏的那些不再从记录里带（它们随这次
           * 提交作为新附件交回来），那一排上被关掉的、以及已经在宿主栏里被点掉的也不带。
           * 手敲整段 JSON 那条路（`makeRawClaim`）传一份原样转发，不再二次包装。
           */
          buildArgs: (args: string) => string = (args) => JSON.stringify(editPayload(
            seq,
            args,
            faces.get(sessionId)?.hooks.editMode.getSnapshot() ?? null,
            [...(stagedAttachments.get(sessionId)?.keys() ?? [])],
          )),
        ): ClaimLike => ({
          name: EDIT_CLAIM_NAME,
          // 宿主要求 token 是"命令 spelling + 一个参数分隔"，芯片画 spelling、分隔留给正文（draft-editor 口径）。
          // spelling 就是按界面语言拼的那一小段（中文 `/编辑#8`，英文 `/edit#8`）。
          token: `${editToken(seq, tokenBase())}${ARG_SEPARATOR}`,
          hint: rolledBack > 0 ? t('claimHint', { count: rolledBack }) : t('claimHintPlain'),
          // 声明收附件：宿主只有在**认领方**声明 attachments 时才把发送框里的图片/文件交过来，
          // 否则会整条拒绝并提示（facade.ts:484-487 与 :919）。从前命令那侧还得同一条声明
          // （packages/interaction/commands/src/index.ts:389-393），现在目录行撤了，附件由这条路由收，
          // 落成 durable 块的口径见 src/index.ts 的 admitAttachments。
          attachments: true,
          submit: async (args, _actx, attachments) => {
            const reply = await askHostEdit(String(sessionId), buildArgs(args), attachments ?? [])
            if (!reply.ok) return { kind: 'error', text: refusalTextForCode(reply.code) }
            // 编辑落定：备份的草稿已经没必要还了（发送框由宿主自己清空），搬进栏的记录也一起作废。
            draftBackups.delete(sessionId)
            stagedAttachments.delete(sessionId)
            return { kind: 'success' }
          },
        })

        /** 由 token 造认领（菜单选中、空格补全、刷新恢复都走这里； rolledBack 未知）。 */
        const claimForToken = (sessionId: unknown, token: string): ClaimLike | undefined => {
          const seq = parseEditToken(token)
          return seq === null ? undefined : makeClaim(sessionId, seq, -1)
        }

        /** 行首那一段是不是我们的 token：是就认领这一行。 */
        const claimForLine = (sessionId: unknown, line: string): ClaimLike | undefined => {
          const first = line.trimStart().split(/\s/u)[0] ?? ''
          const byToken = claimForToken(sessionId, first)
          if (byToken !== undefined) return byToken
          // 手敲整段 JSON 那条路：`/edit {"seq":…,"text":…}` 与旧拼法 `/edit-message {…}`。
          // 裸一个 `/edit`（后面没东西）不在这儿兜 —— 那一下归菜单那一行的 action，
          // 我们若先认领它就会把 action 挤掉（两条路都得留：一个进编辑态，一个直接提交）。
          const args = line.trimStart().slice(first.length).trim()
          if (args.length === 0 || !EDIT_SPELLINGS.includes(first.toLowerCase())) return undefined
          const claim = makeClaim(sessionId, -1, -1, (raw) => raw)
          // token 就是用户敲的那一小段拼法：宿主把 spelling 画成芯片、把后面的正文当参数交回 submit。
          return { ...claim, token: `${first}${ARG_SEPARATOR}` }
        }

        /** 不在 React 里的那一次现取：按会话 id 把宿主投影读数取出来（拿法见 `SessionBindingLike.projections`）。 */
        const viewForSession = (sessionId: unknown): SessionView => {
          const binding = ctx.sessions.binding(sessionId) as SessionBindingLike | undefined
          const face = binding?.session?.projections?.faceOf(PROJECTION_KEY)
          return face === undefined ? undefined : normalizeView(face.getSnapshot())
        }

        /**
         * 菜单那一行要挑的目标：**最后一条还在有效会话里的真人提问**，由宿主半区算好随读数下发。
         * 拿不到读数（冷会话、旧版缓存里没有这一项）就当没得编辑 —— 那一行不出现，比猜一个目标稳妥。
         */
        const lastPromptOf = (
          sessionId: unknown,
        ): { seq: number; blocks: unknown[]; rolledBack: number } | undefined => {
          const view = viewForSession(sessionId)
          if (view === undefined) return undefined
          const prompt = view.lastPrompt
          if (prompt === null) return undefined
          // 读数给的是**位置号**（与行上那颗「编辑」按钮同一个号），而成员表里站着的是它的最新一版：
          // 算"这次会退回几条"要先顺着版本清单换成最新那一版的序号，跟行渲染器里 rolledBackAhead 同一条式子。
          const position = view.positions[String(prompt.seq)]
          const liveAnchor = position === undefined
            ? prompt.seq
            : (position.versions[position.versions.length - 1]?.seq ?? prompt.seq)
          const index = view.nodes.indexOf(liveAnchor)
          return {
            seq: prompt.seq,
            blocks: prompt.blocks,
            // 「这次会让几条退出有效会话」：与用户行上那颗「编辑」按钮同一个算法（行渲染器里的 rolledBackAhead）。
            rolledBack: index < 0 ? 0 : Math.max(0, view.nodes.length - (index + 1)),
          }
        }

        /**
         * 选中那一行 = 编辑最后一条自己发的提问。走的是行上那颗「编辑」按钮**同一条** arm，
         * 所以那几件事一件都不用重写：正在生成要挡、框里已有内容先问一句、正在回看旧版先关掉、
         * 原附件联动、取消时把备份草稿还回去。
         *
         * 没有可编辑提问时不动草稿，只在发送框上说一句：`available` 通常已经把那一行藏起来了，
         * 这一句是兜底 —— 菜单开着的时候可能刚好有人把最后一条提问编辑掉了。
         */
        const armLastPrompt = (sessionId: unknown): void => {
          const target = lastPromptOf(sessionId)
          const face = faces.get(sessionId)
          if (target === undefined || face === undefined) {
            composerFor(sessionId)?.notify('error', t('editMenuNothing'))
            return
          }
          face.armSessionEdit({
            seq: target.seq,
            text: contentParts(target.blocks).text,
            rolledBack: target.rolledBack,
            attachments: armAttachments(target.blocks),
          })
        }

        /**
         * 把这一行挂上宿主的 `/` 指令面。为什么必须挂在这儿而不是让宿主目录里那条命令自己好看：
         * 图标与本地化标题只有「一方命令的 definitionId」与「客户端贡献」两种来路
         * （依据全部写在 `CommandUiLike` 那份声明上），而贡献不许与目录行同名 ——
         * 于是 src/index.ts 里那条 `edit-message` 从宿主目录撤了，编辑改走 `POST /session-expand/edit`。
         *
         * `label` 与 `description` 每次开菜单都重新调用，所以中英界面各说各的，不必再并列两种语言。
         * 名字与芯片的认领名是同一个（`EDIT_CLAIM_NAME`）：标题与名字不同字时宿主把名字并排显示当别名
         * （ui-input-trigger/src/client/MenuView.tsx:186-189），中文界面读起来就是「编辑 edit」；
         * 这一行落在宿主的「指令」段里（未列出的行按登记顺序收尾，见 presentation.ts:74-84），
         * 与压缩、模型那些同一款式。
         */
        ctx.effect(() => (ctx.commandUi as CommandUiLike).register({
          name: EDIT_CLAIM_NAME,
          label: () => t('editMenuLabel'),
          description: () => t('editMenuDescription'),
          icon: IconEditOutlineRegular,
          available: (session) => lastPromptOf(session.sessionId) !== undefined,
          ui: {
            kind: 'action',
            run: (session) => { armLastPrompt(session.sessionId) },
          },
        }), 'session-expand: 菜单里的 /edit 那一行')

        /**
         * 挂上宿主的 `/` 补全通道：菜单里只在"这条会话正在编辑"时多一行，
         * 芯片被删之后还能从菜单里把标记重新贴回去；三条裁决入口共用同一段 token 解析。
         */
        ctx.effect(() => (ctx.inputTriggers as InputTriggerServiceLike).registerSource({
          trigger: '/',
          name: EDIT_SOURCE_NAME,
          // 排在官方各组之后：这行是辅助入口，不该抢宿主指令的位置。
          order: 40,
          candidates: async (session: TriggerSessionLike) => {
            const face = faces.get(session.sessionId)
            const mode = face?.hooks.editMode.getSnapshot()
            if (mode === null || mode === undefined) return []
            return [{
              name: editToken(mode.seq, tokenBase()),
              label: t('tokenLabel', { seq: mode.seq }),
              description: t('tokenDescription'),
              section: t('menuSection'),
            }]
          },
          onPick: (pick: TriggerPickLike) => {
            const claim = claimForToken(pick.session.sessionId, pick.candidate.name)
            return claim === undefined ? undefined : { claim }
          },
          matchSpace: (session: TriggerSessionLike, token: string) => {
            const claim = claimForToken(session.sessionId, token)
            return claim === undefined ? undefined : { claim }
          },
          matchEnter: async (session: TriggerSessionLike, line: string) => {
            const claim = claimForLine(session.sessionId, line)
            return claim === undefined ? undefined : { claim }
          },
          matchClaim: async (session: TriggerSessionLike, token: string) => claimForToken(session.sessionId, token),
        }), 'session-expand: 编辑芯片的补全源')

        /** 芯片被删、被别的命令顶掉、发送成功后宿主清空：编辑态一律跟着宿主清。 */
        const linkClaims = (sessionId: unknown, composer: SessionInputLike, mode: EditFace['hooks']['editMode']): void => {
          const held = claimLinks.get(sessionId)
          if (held !== undefined && held.source === composer.state) return
          held?.dispose()
          let lastClaim = composer.state.getSnapshot().claim?.name
          const sync = (): void => {
            const name = composer.state.getSnapshot().claim?.name
            if (name === lastClaim) return
            lastClaim = name
            if (name !== EDIT_CLAIM_NAME && mode.getSnapshot() !== null) mode.set(null)
          }
          claimLinks.set(sessionId, { source: composer.state, dispose: composer.state.subscribe(sync) })
        }

        const faceFor = (sessionId: unknown): EditFace => {
          const existing = faces.get(sessionId)
          if (existing !== undefined) return existing
          const mode = createStore<EditMode | null>()
          const views = createStore<ViewSelection | null>()

          /** 只在"第一次被我们接管"时备份：连续编辑几条不同消息也还的是用户最初那份草稿。 */
          const backupOf = (state: InputStateLike, seq: number): void => {
            if (draftBackups.has(sessionId)) return
            draftBackups.set(sessionId, {
              text: state.draft,
              attachmentIds: [...state.attachmentIds],
              // 用户草稿里原有的引用芯片一起备份，取消时才还得回去。
              occurrences: Array.isArray(state.occurrences) ? [...state.occurrences] : [],
              token: editToken(seq, tokenBase()),
            })
          }

          /**
           * 把备份那份草稿还回发送框：正文换成备份，附件先摘干净再挂回去。
           *
           * 宿主的 `requestDraftInitialization` 只管换正文与行内引用，发送框里挂着的附件会留下
           * （contract/input.ts:255-265 写的是"swaps the text and inline references"），
           * 所以还草稿时必须逐枚 `removeAttachment` 把当前的摘掉，否则取消一次就多出一份附件。
           */
          const restoreBackup = (backup: DraftBackup | undefined): void => {
            const composer = composerFor(sessionId)
            if (composer === undefined) return
            for (const id of composer.state.getSnapshot().attachmentIds) composer.removeAttachment(id)
            composer.setDraft(backup === undefined ? '' : backup.text)
            if (backup !== undefined && backup.attachmentIds.length > 0) composer.addAttachments(backup.attachmentIds)
            // 备份里那几枚引用芯片也照原位贴回去：宿主的 setDraft 只写纯文本，不会自己带芯片。
            if (backup !== undefined) reinsertChips(composer, backup.occurrences)
          }

          /**
           * 正文已经在发送框里了，补上那枚芯片 —— **照现场观测动手，不猜宿主的正文写入何时落地**。
           *
           * 老写法一律按"行首是字面 token"算 span（`end = token.length`）。可宿主的换正文是异步的：
           * 重复点「编辑」（或换一条接着编辑）时，我们请求写入之后立刻贴芯片，那一刻框里行首还是
           * **上一枚活芯片**，而宿主的 detect 坐标里一枚芯片只占一格（`input/editor/projection.ts:3-4`，
           * 跟 `InputState.draft` 的剪贴板坐标不是一套）—— 7 格里 1 格是旧芯片、1 格是分隔空格、
           * 剩下 5 格吃的是正文开头（真浏览器实测：掉了「你只回答一」五个字，发出去就是少字的正文）。
           *
           * 现在三条都按观测判：
           * 1. 行首已经是我们那枚活芯片 → 什么都不做（重复进编辑不必重新贴，正文一个字都不碰）；
           * 2. 行首确实是**字面** token（宿主已把正文写进来）→ 按 token 的字面长度顶掉它；
           * 3. 两种都不是（宿主的写入还在路上、行首被别的命令占着、或正被提交事务占着）→ 不抢也不赌，
           *    晚一拍再看，盯的轮数有界；这期间发送也没关系，行首的字面 token 由宿主的 `matchEnter`
           *    交回我们（见文件头注第 7 条）。
           *
           * 最后一关是把「正文一个字都不能少」当成事后要核对的不变量：晚到的写入要是把开头吃了几个字
           * （观测到的正文恰好是想要正文的一段**后缀**），就把那一行原样重写一次再贴芯片。
           * 只在"字符被吃掉"这个形状上出手，用户自己改的正文不会被抢。
           */
          const chip = (composer: SessionInputLike, input: ArmInput): void => {
            const base = tokenBase()
            const token = editToken(input.seq, base)
            const linePrefix = `${token}${ARG_SEPARATOR}`
            const wanted = `${linePrefix}${input.text}`
            const claim = makeClaim(sessionId, input.seq, input.rolledBack)
            /** 取一份此刻的读数；发送框已经不在（切会话、作用域释放）就当没这份。 */
            const peek = (): InputStateLike | undefined => {
              try {
                return composer.state.getSnapshot()
              } catch {
                return undefined
              }
            }
            /** 顶掉行首那段字面 token；已经在位或此刻不该动都算"成了"（不用再做核对）。 */
            const takeChip = (): boolean => {
              const state = peek()
              if (state === undefined) return true
              const name = state.claim?.name
              // 情形 1：行首已经是我们那枚活芯片。
              if (name === EDIT_CLAIM_NAME) return true
              // 别的命令占着行首，或正被提交事务占着：插件都不去抢（那是宿主的正常行为）。
              if (typeof name === 'string' && name !== '') return false
              if (FROZEN_PHASES.includes(state.phase)) return false
              // 情形 2 的前提：行首必须是字面 token；不是就是情形 3，等下一轮再看。
              if (!String(state.draft ?? '').startsWith(linePrefix)) return false
              try {
                return composer.beginCommand(claim, {
                  start: 0,
                  end: token.length,
                  draftRev: state.draftRev,
                }) === true
              } catch {
                // 门面拒绝（极少见）：留着字面 token，发送时宿主的 matchEnter 仍会交给我们。
                return false
              }
            }
            /** 核对「正文一个字不少」：开头被吃掉了就照原样重写这一行，再把芯片贴回去。 */
            const verifyChip = (): void => {
              const state = peek()
              if (state === undefined) return
              const draft = String(state.draft ?? '')
              if (draft === wanted || !draft.startsWith(linePrefix)) return
              const body = draft.slice(linePrefix.length)
              if (body === '' || body.length >= input.text.length || input.text.endsWith(body) !== true) return
              try {
                composer.setDraft(wanted)
              } catch {
                return
              }
              takeChip()
            }
            // 编辑态一次写全：编辑哪条、这条自带哪些原附件（一上来全部带上）。
            // 那一排只显"没能搬进发送框"的那些，所以 `unstaged` 从空开始，随搬运结果一件件补。
            const listed = armListOf(input)
            const armed: EditMode = {
              seq: input.seq,
              owned: listed.map((item) => item.id),
              items: listed,
              unstaged: [],
              dropped: [],
            }
            mode.set(armed)
            // 情形 1 或 2 当场就办掉；情形 3 交给下面有界的几轮核对。
            takeChip()
            let passes = 0
            const resettle = (): void => {
              if (disposed || passes >= CHIP_SETTLE_DELAYS_MS.length) return
              passes += 1
              // 已经不认这次编辑了才收手：芯片被宿主顶掉（linkClaims 清了编辑态）但行首还是我们的
              // 那段 token 时要继续补贴；用户已取消（行首既不是我们的芯片也不是我们的 token）就住手。
              if (mode.getSnapshot()?.seq !== input.seq) {
                const state = peek()
                const ours = state?.claim?.name === EDIT_CLAIM_NAME
                  || String(state?.draft ?? '').startsWith(linePrefix)
                if (ours !== true) return
              }
              if (takeChip()) {
                verifyChip()
                // 晚到的写入会把芯片顶掉（编辑态跟着被清）；补贴回来就把编辑态一起恢复。
                const state = peek()
                if (mode.getSnapshot() === null && state?.claim?.name === EDIT_CLAIM_NAME) mode.set(armed)
              }
              setTimeout(resettle, CHIP_SETTLE_DELAYS_MS[passes] ?? 0)
            }
            setTimeout(resettle, CHIP_SETTLE_DELAYS_MS[0] ?? 0)
            /**
             * 某件没能搬进宿主附件栏：记进 `unstaged`，让它在那一排上看得见、这次照旧带上。
             * 只在"还是这次编辑"时记（用户已经换了目标或取消了就别写），免得晚到的异步写脏。
             */
            const markUnstaged = (id: string): void => {
              const current = mode.getSnapshot()
              if (current === null || current === undefined || current.seq !== input.seq) return
              if (current.unstaged.includes(id)) return
              mode.set({ ...current, unstaged: [...current.unstaged, id] })
            }
            linkClaims(sessionId, composer, mode)
            try {
              composer.focus()
            } catch {
              // 发送框这一刻没挂载（切会话）：焦点等宿主自己回来，正文已经写进去了。
            }
            // 正文里带着 `@` 文件/目录引用时，把它们原地换回宿主的引用芯片：要先问一次宿主
            // 「这条路径还在不在」，所以是异步的，晚半拍贴上也不影响发送与正文。
            void applyMentionChips(composer, sessionId, input.text, token).catch(() => undefined)
            // 这条自带的附件——图片和文件都算——搬到宿主的附件栏里去（跟初次发送同一个位置、
            // 同一副宿主卡片）：取字节要一趟异步，晚半拍进栏也不影响发送 —— 没搬成的那件
            // 仍会从记录里带上，并在那一排上看得见。
            void stageOriginalAttachments(composer, sessionId, input.seq, listed, markUnstaged).catch(() => undefined)
          }

          /**
           * 覆盖发送框（走宿主那条正规入口），再补芯片。
           * 弹窗选「覆盖」与"换一条接着编辑"这两条路都从这里走 —— 这时发送框里那份内容
           * 已经由 `armSessionEdit` 判过一遍了，不用再问。
           */
          const replaceAndChip = (input: ArmInput): void => {
            const composer = composerFor(sessionId)
            const binding = ctx.sessions.binding(sessionId) as unknown
            if (composer === undefined || binding === undefined) return
            backupOf(composer.state.getSnapshot(), input.seq)
            try {
              ctx.conversation.input.requestDraftInitialization(binding, {
                prompt: editLine(input.seq, input.text, tokenBase()),
                clearPreviousDraft: true,
              })
            } catch {
              // 门面拒绝（极少见）：退回直接写正文，语义一致。
              composer.setDraft(editLine(input.seq, input.text, tokenBase()))
            }
            chip(composer, input)
          }

          const face: EditFace = {
            hooks: { editMode: mode, editView: views },
            armSessionEdit: (input) => {
              const composer = composerFor(sessionId)
              if (composer === undefined) return
              const state = composer.state.getSnapshot()
              if (FROZEN_PHASES.includes(state.phase)) {
                composer.notify('error', t('sendBusy'))
                return
              }
              const binding = ctx.sessions.binding(sessionId)
              let outcome: 'applied' | 'preserved' | 'blocked' = 'applied'
              try {
                outcome = ctx.conversation.input.requestDraftInitialization(
                  binding,
                  { prompt: editLine(input.seq, input.text, tokenBase()), whenDraftExists: 'keep' },
                )
              } catch {
                return
              }
              if (outcome === 'blocked') {
                composer.notify('error', t('sendBusy'))
                return
              }
              if (outcome === 'preserved') {
                // 框里已经有一份正文：**直接覆盖，不再弹窗问**（用户定的口径）。
                // 那份正文并没有丢：`replaceAndChip` 先把它备份进 `draftBackups`，点红色 ✕ 退出
                // 编辑就原样还回去；只有"覆盖着发出去"才算真的换掉。
                // 占着发送框的是我们自己的编辑还是用户的草稿，处理方式都一样，所以不必再判 `ours`。
                replaceAndChip(input)
                return
              }
              // 'applied'：空框，宿主已把正文写进去，我们只补那枚芯片。备份取改动前那份读数。
              backupOf(state, input.seq)
              chip(composer, input)
            },
            cancelSessionEdit: () => {
              const backup = draftBackups.get(sessionId)
              draftBackups.delete(sessionId)
              // 这次搬进宿主附件栏的附件也要作废：还草稿时会先把栏里现在的附件摘干净
              stagedAttachments.delete(sessionId)
              mode.set(null)
              restoreBackup(backup)
            },
            showSessionVersion: (at, version, reason) => {
              // 空原因 = 停在最新一版：不挡输入，也就不算"回看历史"。
              views.set(reason === '' ? null : { at, version, reason })
            },
            /**
             * 那一排上开关一件**没能搬进发送框**的附件：只改内存里的"这次不带"名单
             * （命令那边仍按原消息里的顺序筛剩下的那些）。已经搬进宿主栏的不在这一排上，
             * 要不用它就在栏里点宿主自己的删除按钮。没在编辑、或这一排空着，就什么都不做。
             */
            toggleSessionAttachment: (id) => {
              const current = mode.getSnapshot()
              if (current === null || current === undefined) return
              const listed = dockItems(current)
              if (listed.length === 0) return
              const off = new Set(current.dropped)
              if (off.has(id)) off.delete(id)
              else off.add(id)
              // 名单按清单原序存着，开关来回点不打乱附件先后
              mode.set({
                ...current,
                dropped: listed.map((item) => item.id).filter((item) => off.has(item)),
              })
            },
            // 缩略图走宿主自己的授权加载：地址的生命周期归宿主（随会话绑定释放），插件不 revoke。
            attachmentImageUrl: (ref) => ctx.uiConversation.imageUrl(sessionId, ref),
            peekAttachmentImageUrl: (ref) => ctx.uiConversation.peekImageUrl(sessionId, ref),
          }
          faces.set(sessionId, face)
          linkBlocks(sessionId, face.hooks.editView)
          const composer = composerFor(sessionId)
          if (composer !== undefined) linkClaims(sessionId, composer, face.hooks.editMode)
          return face
        }

        const linkBlocks = (sessionId: unknown, views: {
          getSnapshot: () => ViewSelection | null
          subscribe: (listener: () => void) => () => void
        }): void => {
          if (blockLinks.has(sessionId)) return
          const sync = (): void => {
            const current = views.getSnapshot()
            ctx.conversation.blocks.set(sessionId, current === null ? undefined : { reason: current.reason })
          }
          sync()
          blockLinks.set(sessionId, views.subscribe(sync))
        }

        // 卸载收尾：解除订阅、撤掉每个会话的输入框阻挡、把被我们覆盖掉的草稿还回去——
        // 宿主发送框和会话显示都回到没装插件时的样子，不留痕迹。
        ctx.effect(() => () => {
          disposed = true
          for (const release of blockLinks.values()) release()
          blockLinks.clear()
          for (const link of claimLinks.values()) link.dispose()
          claimLinks.clear()
          for (const [sessionId, backup] of draftBackups) {
            const composer = composerFor(sessionId)
            try {
              // 只在发送框里还是我们那次编辑的内容时才还回去：用户已经改成别的了，
              // 就别在插件卸载的一瞬间抢走他正写着的东西。
              const state = composer?.state.getSnapshot()
              if (state !== undefined && !state.draft.trimStart().startsWith(backup.token)) continue
              // 附件也先摘干净再挂回去：理由同 `restoreBackup`。
              for (const id of state?.attachmentIds ?? []) composer?.removeAttachment(id)
              composer?.setDraft(backup.text)
              if (backup.attachmentIds.length > 0) composer?.addAttachments(backup.attachmentIds)
              // 备份里的引用芯片一起贴回去，卸载后的草稿才是用户原来那份。
              if (composer !== undefined) reinsertChips(composer, backup.occurrences)
            } catch {
              // 作用域已经释放：这条会话的发送框已经不在了，没什么可还的。
            }
          }
          draftBackups.clear()
          stagedAttachments.clear()
          for (const sessionId of faces.keys()) ctx.conversation.blocks.set(sessionId, undefined)
          faces.clear()
        }, 'session-expand: 会话状态、输入框阻挡与草稿备份')

        // 接管用户消息行。两处口径都是宿主定的，而且是真浏览器里试过才确认的：
        //
        // 1. 顶替宿主的 keyed 座位必须写 priority，而且要**比宿主的 0 更低**：同 key + 同 priority
        //    宿主直接抛错，不同 priority 才算有意顶替，且最低的那个才渲染
        //    （packages/client/ui-slots/src/client/index.ts:815 与 SlotCore.register 的 1286-1292）。
        //    留默认 0 等于赌谁先注册（浏览器里抓到过碰撞报错），-1 才是明确、可重复的写法，
        //    宿主那份渲染器仍留在场上当兜底。
        // 2. 这里刻意**不**声明 `conversation.chat.user.before`：一个子座位只能被一份条目声明
        //    （同文件 1316-1321），我们再声明一份会把宿主自己的用户行登记挤到注册失败——
        //    控制台从此常驻一条 error，插件停用时用户行连兜底渲染器都没有（实测就是这个现象）。
        //    代价：装了本插件期间，别的插件挂在用户行上的装饰不显示（当前环境里没有这种在用；
        //    已知唯一的用户行装饰贡献者是实验包 LiveShare）。组件里那处 renderSlotChain 调用
        //    因此走"宿主没给"的分支，什么都不画。
        ctx.effect(() => ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
          name: 'conversation.chat.node',
          key: 'user',
          priority: -1,
          locale: NS,
          inject: faceFor,
        }, UserRow)), 'session-expand: 用户消息行')

        // 发送框正上方的附件联动清单：这条提问自带的图片与文件在这里能看、能选这次带不带。
        ctx.effect(() => ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock',
          id: ATTACHMENT_CELL_ID,
          // 宿主的 TodoDock 坐在 order 0：这条排在它后面，同一条 dock 上互不抢位。
          order: 5,
          locale: NS,
          inject: faceFor,
        }, AttachmentDock)), 'session-expand: 附件联动清单')

        // 发送框工具行里的取消按钮：宿主给这个座位的定义就是"发送动作之前"，
        // 再靠插件样式里的 order 落到模型选择框右侧、发送键左侧那一格。
        ctx.effect(() => ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
          name: 'conversation.input.right',
          id: CANCEL_CELL_ID,
          order: 10,
          locale: NS,
          inject: faceFor,
        }, CancelButton)), 'session-expand: 发送框取消按钮')

        // 编辑态不再挂任何面板或确认框：编辑器就是宿主的发送框，气泡那一行只留一个入口按钮；
        // 框里已有正文时直接换成要编辑的那条提问（先备份，取消就还回去），不再打断一次询问。

        // —— 删除会话：菜单那一行长在宿主自己的会话「…」菜单里，确认框长在整帧浮层里。——

        /**
         * 一份「待确认的删除」。整个页面共用一份就够：宿主的弹出菜单本来就是共享单例
         * （`ContextMenus.open`：the single shared popup），同一时刻也只可能开着一个菜单。
         */
        const deleteRequest = createStore<DeleteRequest | null>()

        /**
         * 问一次宿主半区。哪一层不通都收成同一个形状，界面只用一种失败看法：路由不在
         * （半区还没重启到新版本）、不是本人连接（403）、断网、回来的不是 JSON——全都落到
         * `ok:false` 加一个码，由 `DELETE_REASONS` 翻成人话。
         */
        const askHostDelete = async (sessionId: string): Promise<DeleteReply> => {
          try {
            const response = await fetch(DELETE_ROUTE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId }),
            })
            const payload = (await response.json().catch(() => null)) as DeleteReply | null
            if (payload !== null && typeof payload === 'object' && typeof payload.ok === 'boolean') return payload
            return { ok: false, code: 'http', message: `HTTP ${String(response.status)}` }
          } catch (error: unknown) {
            return { ok: false, code: 'transport', message: error instanceof Error ? error.message : String(error) }
          }
        }

        /**
         * 删成之后的两件收尾：让浏览器里这份会话清单重新拉一次（`refresh` 是宿主公开的动词，
         * packages/api/session-controller/src/client/contract/sessions.ts:124-130），再用宿主菜单服务
         * 自己的通知条报一句（`ContextMenus.notify`，同包 types.ts:159-164）。都不做任何"替宿主搬家"的事。
         */
        const afterHostDelete = (request: DeleteRequest, deleted: readonly string[]): void => {
          try {
            const sessions = ctx.sessions as { refresh?: () => unknown }
            sessions.refresh?.()
          } catch {
            // 刷不动就算了：那一行最迟在下一次列表变化时自己消失。
          }
          try {
            const menus = ctx.contextMenus as { notify?: (text: string, success?: boolean) => void }
            menus.notify?.(t('deleteDone', { name: request.displayTitle }), true)
          } catch {
            // 通知没挂上：会话已经删掉了，不该为这一句话再把界面弄成出错的样子。
          }
          /**
           * 删掉的名单里有"刚才正看着的那一条"才跳，而且跳法照用户自己按那颗按钮：
           * `ctx.uiWorkspace.startSession()`（packages/client/ui-workspace/src/client/navigation.ts:366-397）——
           * 不带工作区参数时它自己继承当前 / 最近的工作区，还会复用那条没发过言的空白会话。
           * 删的是别家会话时一步都不多做：视图留在原处，用户正在写的东西不会被顶掉。
           * 跳不动就留在宿主自己那副"会话已移除"的样子（那是删除之前的旧行为，不算坏事）。
           */
          if (request.mountedSessionId !== '' && deleted.includes(request.mountedSessionId)) {
            try {
              const ui = ctx.uiWorkspace as { startSession: () => void }
              ui.startSession()
            } catch {
              // 上面那个 catch 兜的是宿主拒绝新建会话；那时什么都不动。
            }
          }
        }

        /**
         * 这个窗口此刻正看着哪条会话：读宿主标在会话区根上的那个钩子（
         * `ui-conversation/src/client/skeleton/ConversationContent.tsx:208` 里
         * `data-conversation-session={sessionId}`）。拿不到就交空串——空串的意思是"不知道"，
         * 此时一律**不**替用户跳视图。
         */
        const viewedSessionId = (): string => {
          try {
            const root = document.querySelector('[data-conversation-session]')
            return String(root?.getAttribute('data-conversation-session') ?? '')
          } catch {
            return ''
          }
        }

        /**
         * 只归档成了、没能删掉时那一句：那一行已经从列表里收走了，但记录还在盘上，
         * 等这台 DSH 重启之后再删一次就真的没了（真机实测：归档不会让存储条目下去）。
         * 这句不带"成功"语气——它不是用户按下去要的那个结果。
         */
        const notifyArchiveOnly = (request: DeleteRequest): void => {
          try {
            const menus = ctx.contextMenus as { notify?: (text: string) => void }
            menus.notify?.(t('deleteArchivedOnly', { name: request.displayTitle }))
          } catch {
            // 通知没挂上：归档本身已经成了，不该为这一句话再出错。
          }
        }

        // 菜单那一行的图标：挂在宿主给破坏性动作准备的 keyed 图标槽上，键就是动作里写的那个
        // （宿主同款写法见 packages/client/ui-workspace/src/client/index.ts:330-338）。
        ctx.effect(() => ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
          name: 'contextMenu.icon',
          key: DELETE_MENU_ID,
        }, IconTrashOutlineRegular)), 'session-expand: 删除行图标')

        // 菜单那一行本身。order 700 排在宿主自己那颗「归档」（600，同一组 afterContent）之后：
        // 删比归档更重，就该待在最后；`danger` 是宿主自己的红色口径，插件不另调一份颜色。
        ctx.effect(() => ctx.contextMenus.register({
          id: DELETE_MENU_ID,
          target: 'session',
          order: 700,
          // 换界面语言时这一行的字要跟着换：宿主的菜单按 observe 的源重新裁决
          // （packages/client/ui-workspace/src/client/session-actions/context-menus.tsx:31-38 同款）。
          observe: () => [ctx.locale],
          resolve: (target: { sessionId: string; displayTitle: string }) => [{
            id: 'delete',
            label: t('menuDelete'),
            icon: { key: DELETE_MENU_ID },
            afterContent: true,
            separatorBefore: true,
            danger: true,
            run: () => {
              // 菜单点完就整个卸载，所以这里只立起一次待确认的删除，撑得住的那份框在 shell.overlay 里。
              // 顺手记下此刻正看着哪条：删掉它就该另开一条，删别家就不该动视图。
              deleteRequest.set({
                sessionId: target.sessionId,
                displayTitle: target.displayTitle,
                mountedSessionId: viewedSessionId(),
              })
            },
          }],
        }), 'session-expand: 会话菜单删除行')

        // 确认框本体：只有立起了待确认才画，平时这一座位什么都不渲染。
        const deleteFace: DeleteFace = {
          hooks: { deleteRequest },
          settleDelete: () => {
            deleteRequest.set(null)
          },
          removeSession: async (request: DeleteRequest): Promise<DeleteReply> => {
            const reply = await askHostDelete(request.sessionId)
            if (reply.ok === true) afterHostDelete(request, reply.deleted ?? [])
            return reply
          },
          // 被"还活着"挡下之后的出路：两步都是宿主动词与这条路由的组合，不碰宿主内部。
          archiveThenDelete: async (request: DeleteRequest): Promise<ArchiveReply> => {
            try {
              const ui = ctx.uiWorkspace as {
                archiveSession: (id: string, options?: { readonly stopActivity?: boolean }) => Promise<void>
              }
              await ui.archiveSession(request.sessionId, { stopActivity: true })
            } catch (error: unknown) {
              // 归档都没成：什么都没动，把原因交回框里显示。
              return { deleted: false, archived: false, message: error instanceof Error ? error.message : String(error) }
            }
            const reply = await askHostDelete(request.sessionId)
            if (reply.ok === true) {
              afterHostDelete(request, reply.deleted ?? [])
              return { deleted: true, archived: true }
            }
            notifyArchiveOnly(request)
            return { deleted: false, archived: true, code: typeof reply.code === 'string' ? reply.code : '' }
          },
        }
        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: DELETE_CELL_ID,
          locale: NS,
          inject: () => deleteFace,
        }, DeleteDialog)), 'session-expand: 删除确认弹窗')

        // —— 设置页里那一节「会话管理」：数据只从宿主那两份 store 拼，删除复用上面那条路由。——

        /** 面板这边的现场状态（不持久）：查询词、筛选档、勾选、批量删到哪、确认框开合。 */
        /**
         * 面板这边的现场状态（都不持久）：查询词、两颗下拉的档位与开合、勾选、批量删到哪、
         * 问题条上那一句、确认框开合。改一档就清一次勾选 —— 勾选的是"这一屏看到的"，
         * 换了一屏还留着旧勾选会让"删除已选"删到用户此刻已经看不见的东西。
         */
        let mgmtQuery = ''
        let mgmtFilter: MgmtFilter = 'all'
        let mgmtWorkspace = 'all'
        let mgmtOpenMenu: '' | 'workspace' | 'archive' = ''
        let mgmtPicked: readonly string[] = []
        let mgmtBusy = false
        let mgmtBusyDone = 0
        let mgmtBusyTotal = 0
        let mgmtConfirming = false
        let mgmtProblem = ''
        /** 「先停再归档」那个确认：立起来时带着宿主点名的那些活（已经翻成看得见的字）。 */
        let mgmtStop: { id: string; title: string; lines: readonly string[] } | null = null
        /** 读宿主那份清单本身抛的错，与最近一次刷新失败的错；两个都空才算读到了。 */
        let mgmtStoreFailed = false
        let mgmtActionFailed = false
        /** 已经删成的那些：宿主清单刷新前先把行就地藏掉，免得出现"删了还在"的一瞬。 */
        let mgmtHidden: readonly string[] = []

        /** 面板那份可观察读数：宿主 `hooks` 舱要的就是 getSnapshot + subscribe 这一对。 */
        const mgmt = createStore<MgmtSnapshot>()

        /**
         * 工作目录那份 store：归档集与"哪条会话属于哪个工作目录"都从这一份来。
         * **软取**（`ctx.get('workspaces')` 是框架文档里写的可选取法）：这份装配没挂上
         * 就只当没有归档条目、每条都退成"未关联工作区"，不因此让这一节开不出来。
         */
        const mgmtWorkspaceState = (): {
          readonly archived: ReadonlySet<string>
          readonly owners: ReadonlyMap<string, { id: string; title: string }>
        } => {
          const archived = new Set<string>()
          const owners = new Map<string, { id: string; title: string }>()
          try {
            const face = (ctx as { get?: (id: string) => unknown }).get?.('workspaces') as {
              list?: {
                getSnapshot?: () => {
                  archivedSessionIds?: readonly string[]
                  items?: readonly { workspaceId?: string, title?: string, sessionIds?: readonly string[] }[]
                } | undefined
              }
            } | undefined
            const snapshot = face?.list?.getSnapshot?.()
            for (const id of snapshot?.archivedSessionIds ?? []) archived.add(String(id))
            for (const item of snapshot?.items ?? []) {
              const id = String(item?.workspaceId ?? '')
              if (id === '') continue
              const title = typeof item?.title === 'string' ? item.title : ''
              for (const sessionId of item?.sessionIds ?? []) {
                const key = String(sessionId)
                if (key !== '' && !owners.has(key)) owners.set(key, { id, title })
              }
            }
          } catch {
            // 读不出就当没有：那一格退成"未关联工作区"，归档状态一律按未归档。
          }
          return { archived, owners }
        }

        /** 把宿主两份 store 拼成面板的读数：行仍是宿主清单那份账，插件只做筛选与展示排序。 */
        const readMgmt = (): MgmtSnapshot => {
          mgmtStoreFailed = false
          let ids: readonly string[] = []
          let byId: Record<string, any> = {}
          let pending = true
          try {
            const state = ctx.sessions.list.getSnapshot() as {
              ids?: readonly string[]
              byId?: Record<string, any>
              phase?: string
            } | undefined
            ids = state?.ids ?? []
            byId = state?.byId ?? {}
            // 宿主这份清单只有 pending / ready 两态（sessions/manager.ts:42），面板画成"在读 / 读完了"。
            pending = state?.phase !== 'ready'
          } catch {
            mgmtStoreFailed = true
            // 读不出就是读不出，别装作还在读：那一格要说「无法读取会话列表」并给重试，
            // 挂着"正在载入"会把一个坏掉的状态骗成"再等等就好"。
            pending = false
          }
          const hidden = new Set(mgmtHidden)
          const { archived, owners } = mgmtWorkspaceState()
          const rows: MgmtRow[] = []
          for (const id of ids) {
            const summary = byId[id]
            const key = String(id)
            if (summary === undefined || summary === null || hidden.has(key)) continue
            // 子智能体派出去的会话不单列：删掉派它出来的那条会一起带走 —— 与会话菜单那一路同一条边界。
            if (summary.origin === 'subagent') continue
            // 还没发过言的空白会话也不进这张台账：那只是 DSH 给你留着的一个新会话草稿位，
            // 没标题可显（宿主那套显示名会退成工作目录名），留在台账里就是一行看不懂的字。
            // 判据用的是宿主自己那份 `blank`，而它明确写着"筛选归消费方"：store 带着所有行，
            // 侧栏自己也只挑一条空白行显（packages/api/session-controller/src/client/sessions/
            // service.ts:44-51 与同目录 lineage.ts:22-31「lists hide blank sessions」）。
            if (summary.blank === true) continue
            const durable = typeof summary.title === 'string' ? summary.title.trim() : ''
            const display = typeof summary.displayTitle === 'string' ? summary.displayTitle.trim() : ''
            const owner = owners.get(key)
            rows.push({
              id: key,
              title: durable !== '' ? durable : display !== '' ? display : key,
              cwd: typeof summary.cwd === 'string' ? summary.cwd : '',
              workspaceTitle: owner?.title ?? '',
              workspaceId: owner?.id ?? '',
              archived: archived.has(key),
              running: summary.running === true,
              updatedAt: typeof summary.updatedAt === 'number' && Number.isFinite(summary.updatedAt)
                ? summary.updatedAt
                : 0,
            })
          }
          rows.sort((left, right) => right.updatedAt - left.updatedAt || left.title.localeCompare(right.title))
          // 已经不在清单里的（被删了、被别的窗口删了）从隐藏集与勾选里一起收敛掉。
          const alive = new Set(rows.map((row) => row.id))
          mgmtHidden = mgmtHidden.filter((id) => !alive.has(id) && (byId[id] === undefined || byId[id] === null))
          mgmtPicked = mgmtPicked.filter((id) => alive.has(id))

          // 工作区那颗下拉：只列这份清单里真出现过的，按名字排；有没挂上的才给"未关联"那一档。
          const titles = new Map<string, string>()
          let hasUnassigned = false
          for (const row of rows) {
            if (row.workspaceId === '') hasUnassigned = true
            else if (!titles.has(row.workspaceId)) titles.set(row.workspaceId, row.workspaceTitle)
          }
          const workspaceItems: MgmtOption[] = [
            { id: 'all', label: t('mgmtAllWorkspaces') },
            ...[...titles]
              .sort((left, right) => String(left[1]).localeCompare(String(right[1])))
              .map(([id, label]) => ({ id, label: label === '' ? id : label })),
          ]
          if (hasUnassigned) workspaceItems.push({ id: 'none', label: t('mgmtNoWorkspace') })
          // 筛的那个工作目录没了（被删空或清单刷新掉了）就退回"全部"，不许把这一页卡在空列表上。
          if (mgmtWorkspace !== 'all' && !workspaceItems.some((item) => item.id === mgmtWorkspace)) {
            mgmtWorkspace = 'all'
          }

          const needle = mgmtQuery.trim().toLocaleLowerCase()
          const shown = rows.filter((row) => {
            if (mgmtWorkspace !== 'all') {
              if (mgmtWorkspace === 'none') {
                if (row.workspaceId !== '') return false
              } else if (row.workspaceId !== mgmtWorkspace) return false
            }
            if (mgmtFilter === 'archived' && !row.archived) return false
            if (mgmtFilter === 'unarchived' && row.archived) return false
            // 搜索只匹配那一行看得见的字：显示的是名字就按名字找，不去匹配藏起来的 id 与目录。
            if (needle === '') return true
            return row.title.toLocaleLowerCase().includes(needle)
          })
          const visibleIds = shown.map((row) => row.id)
          const pickedSet = new Set(mgmtPicked)
          const archiveLabelOf = (value: MgmtFilter): string => (value === 'all'
            ? t('mgmtAllSessions')
            : value === 'archived' ? t('mgmtFilterArchived') : t('mgmtFilterActive'))

          return {
            loading: pending && rows.length === 0,
            // 一行都拼不出来，且确实读砸了（store 抛错或最近那次刷新失败）才算"读不出"。
            loadFailed: rows.length === 0 && !pending && (mgmtStoreFailed || mgmtActionFailed),
            problem: mgmtProblem,
            total: rows.length,
            rows,
            shown,
            query: mgmtQuery,
            filter: mgmtFilter,
            archiveLabel: archiveLabelOf(mgmtFilter),
            archiveItems: [
              { id: 'all', label: t('mgmtAllSessions') },
              { id: 'unarchived', label: t('mgmtFilterActive') },
              { id: 'archived', label: t('mgmtFilterArchived') },
            ],
            workspaceFilter: mgmtWorkspace,
            workspaceLabel: mgmtWorkspace === 'all'
              ? t('mgmtAllWorkspaces')
              : mgmtWorkspace === 'none'
                ? t('mgmtNoWorkspace')
                : titles.get(mgmtWorkspace) ?? t('mgmtAllWorkspaces'),
            workspaceItems,
            openMenu: mgmtOpenMenu,
            stopping: mgmtStop,
            picked: mgmtPicked,
            archivablePicked: rows.filter((row) => pickedSet.has(row.id) && !row.archived).length,
            allSelected: visibleIds.length > 0 && visibleIds.every((id) => pickedSet.has(id)),
            someSelected: visibleIds.some((id) => pickedSet.has(id)),
            busy: mgmtBusy,
            busyDone: mgmtBusyDone,
            busyTotal: mgmtBusyTotal,
            confirming: mgmtConfirming,
          }
        }
        const syncMgmt = (): void => {
          mgmt.set(readMgmt())
        }
        syncMgmt()

        /** 跟着宿主那两份 store 走：清单一变、归档集与工作目录一变，面板当场跟着变。 */
        ctx.effect(() => {
          const offs: Array<() => void> = []
          try {
            const source = ctx.sessions.list as { subscribe?: (listener: () => void) => () => void }
            if (typeof source.subscribe === 'function') offs.push(source.subscribe(syncMgmt))
          } catch {
            // 没订上：读不出会有那一格重试兜着。
          }
          try {
            const face = (ctx as { get?: (id: string) => unknown }).get?.('workspaces') as {
              list?: { subscribe?: (listener: () => void) => () => void }
            } | undefined
            if (typeof face?.list?.subscribe === 'function') offs.push(face.list.subscribe(syncMgmt))
          } catch {
            // 同上。
          }
          syncMgmt()
          return () => {
            for (const off of offs) {
              try { off() } catch { /* 宿主已经收掉了 */ }
            }
          }
        }, 'session-expand: 会话管理跟着宿主的清单走')

        /** 通知条：用宿主菜单服务那一条（与会话菜单删成时报的那句同一个出处）。 */
        const mgmtNotify = (text: string, success?: boolean): void => {
          try {
            const menus = ctx.contextMenus as { notify?: (text: string, ok?: boolean) => void }
            if (success === undefined) menus.notify?.(text)
            else menus.notify?.(text, success)
          } catch {
            // 通知没挂上：事已经办了，不该为这一句话把界面弄成出错的样子。
          }
        }

        /**
         * 宿主那份归档拒绝里点名的活，翻成一行行看得见的字。`kind` 是各功能自己注册的
         * （`turn` / `subagent` / `job` / `schedule`，见 packages/core/agent/src/types.ts:22、
         * packages/subagent/subagent/src/control-types.ts:122、packages/jobs/jobs/src/view.ts:22、
         * packages/schedule/schedule/src/types.ts:619）；认不出的种类也照数报出来 ——
         * 绝不因为"插件不认识这个 kind"就不告诉用户有活要被停。
         */
        const mgmtActivityLines = (activity: readonly any[]): readonly string[] => activity.map((item) => {
          const kind = String(item?.kind ?? '')
          const count = Array.isArray(item?.items) ? item.items.length : 1
          if (kind === 'turn') return t('mgmtActTurn')
          if (kind === 'subagent') return t('mgmtActSubagents', { count })
          if (kind === 'job') return t('mgmtActJobs', { count })
          if (kind === 'schedule') return t('mgmtActSchedules', { count })
          return t('mgmtActOther', { count, kind })
        })

        /**
         * 从宿主那个归档拒绝里读活动清单：读法照宿主自己那一处
         * （`packages/client/ui-workspace/src/client/index.ts:445-452` 认 `rpcError.code`
         * 与 `rpcError.details.activity`，出处类型 `packages/api/workspace-controller/src/types.ts:38-46`）。
         * 不是这一类拒绝就回 undefined，交给普通失败那条路。
         */
        const mgmtActiveRefusal = (error: unknown): readonly any[] | undefined => {
          const rpc = (error as {
            rpcError?: { code?: string, details?: { activity?: unknown } }
          } | undefined)?.rpcError
          if (rpc?.code !== 'workspace/session-active') return undefined
          return Array.isArray(rpc.details?.activity) ? rpc.details?.activity as readonly any[] : []
        }
        /** 把一次失败钉在页上（那一行带 × 可关）；说人话的活儿仍由既有的拒绝文案干。 */
        const mgmtSayProblem = (reply: { code?: string; message?: string }, name: string): void => {
          const detail = deleteReasonOf(t, { ok: false, code: reply.code ?? '', message: reply.message ?? '' })
          mgmtProblem = name === '' ? detail : `${detail}（${name}）`
        }

        const mgmtFace: MgmtFace = {
          hooks: { mgmt },
          setQuery: (value: string) => {
            mgmtQuery = value
            mgmtPicked = []
            mgmtOpenMenu = ''
            syncMgmt()
          },
          setFilter: (value: MgmtFilter) => {
            if (value !== mgmtFilter) mgmtPicked = []
            mgmtFilter = value
            mgmtOpenMenu = ''
            syncMgmt()
          },
          setWorkspace: (value: string) => {
            if (value !== mgmtWorkspace) mgmtPicked = []
            mgmtWorkspace = value
            mgmtOpenMenu = ''
            syncMgmt()
          },
          setOpenMenu: (value) => {
            mgmtOpenMenu = value
            syncMgmt()
          },
          dismissProblem: () => {
            mgmtProblem = ''
            syncMgmt()
          },
          togglePicked: (id: string, next: boolean) => {
            const picked = new Set(mgmtPicked)
            if (next) picked.add(id)
            else picked.delete(id)
            mgmtPicked = [...picked]
            syncMgmt()
          },
          toggleAllShown: () => {
            const snapshot = mgmt.getSnapshot() ?? EMPTY_MGMT
            const picked = new Set(mgmtPicked)
            const visible = snapshot.shown.map((row) => row.id)
            if (snapshot.allSelected) {
              for (const id of visible) picked.delete(id)
            } else {
              for (const id of visible) picked.add(id)
            }
            mgmtPicked = [...picked]
            syncMgmt()
          },
          setConfirming: (next: boolean) => {
            mgmtConfirming = next
            syncMgmt()
          },
          retry: () => {
            mgmtActionFailed = false
            void (async () => {
              try {
                await ctx.sessions.refresh()
              } catch {
                mgmtActionFailed = true
              }
              syncMgmt()
            })()
          },
          setArchived: async (id: string, next: boolean, title: string) => {
            try {
              const ui = ctx.uiWorkspace as {
                archiveSession: (id: string, options?: { readonly stopActivity?: boolean }) => Promise<void>
                unarchiveSession: (id: string) => Promise<void>
              }
              // 归档**先不带 stopActivity**：没在跑的那一步宿主直接收下；真在跑的宿主会拒成
              // workspace/session-active，并在 details.activity 里点名将被停的活 —— 我们据此
              // 立一个"先停再归档"的确认，绝不偷偷停掉用户正在跑的回合。取消归档不用问。
              if (next) await ui.archiveSession(id)
              else await ui.unarchiveSession(id)
              mgmtProblem = ''
              mgmtNotify(next
                ? t('mgmtArchivedToast', { name: title })
                : t('mgmtUnarchivedToast', { name: title }), true)
            } catch (error: unknown) {
              const active = next ? mgmtActiveRefusal(error) : undefined
              if (active !== undefined) {
                mgmtStop = { id, title, lines: mgmtActivityLines(active) }
              } else {
                mgmtProblem = t('mgmtActionFailed', {
                  name: title,
                  detail: error instanceof Error ? error.message : String(error),
                })
              }
            }
            syncMgmt()
          },
          /** 确认里点「停止并归档」：这一次带上 stopActivity，宿主先把那些活停下台。 */
          confirmStop: async () => {
            const target = mgmtStop
            if (target === null || mgmtBusy) return
            mgmtBusy = true
            syncMgmt()
            try {
              const ui = ctx.uiWorkspace as {
                archiveSession: (id: string, options?: { readonly stopActivity?: boolean }) => Promise<void>
              }
              await ui.archiveSession(target.id, { stopActivity: true })
              mgmtProblem = ''
              mgmtNotify(t('mgmtArchivedToast', { name: target.title }), true)
            } catch (error: unknown) {
              mgmtProblem = t('mgmtActionFailed', {
                name: target.title,
                detail: error instanceof Error ? error.message : String(error),
              })
            } finally {
              mgmtBusy = false
              mgmtStop = null
            }
            syncMgmt()
          },
          /** 确认里点「取消」或按 ×：一次都不再调宿主动词，那条会话的活照旧跑着。 */
          dismissStop: () => {
            mgmtStop = null
            syncMgmt()
          },
          /**
           * 批量归档：逐条调宿主那个归档动词，**不带** stopActivity ——
           * 在跑的会被拒成 session-active，这些一律**跳过**并计入跳过数：
           * 不打招呼就停掉一批不等于用户想停，要停就回到那一行自己点确认。
           */
          archivePicked: async () => {
            const snapshot = mgmt.getSnapshot() ?? EMPTY_MGMT
            const titleById = new Map(snapshot.rows.map((row) => [row.id, row.title]))
            const targets = snapshot.rows.filter((row) => snapshot.picked.includes(row.id) && !row.archived)
            let done = 0
            let skipped = 0
            const archived: string[] = []
            let failedName = ''
            let detail = ''
            if (targets.length === 0) return { done, skipped, failedName, detail }
            mgmtBusy = true
            mgmtBusyDone = 0
            mgmtBusyTotal = targets.length
            syncMgmt()
            try {
              for (const row of targets) {
                try {
                  const ui = ctx.uiWorkspace as {
                    archiveSession: (id: string, options?: { readonly stopActivity?: boolean }) => Promise<void>
                  }
                  await ui.archiveSession(row.id)
                  done += 1
                  archived.push(row.id)
                  mgmtBusyDone = done
                  syncMgmt()
                } catch (error: unknown) {
                  if (mgmtActiveRefusal(error) !== undefined) {
                    skipped += 1
                    continue
                  }
                  failedName = titleById.get(row.id) ?? row.id
                  detail = error instanceof Error ? error.message : String(error)
                  break
                }
              }
            } finally {
              mgmtBusy = false
              mgmtBusyDone = 0
              mgmtBusyTotal = 0
            }
            const stillPicked = new Set(mgmtPicked)
            // 归档成了的那些从勾选里去掉；被跳过的（还在跑的那些）留着，方便用户逐条点确认。
            for (const id of archived) stillPicked.delete(id)
            mgmtPicked = [...stillPicked]
            if (done > 0) mgmtProblem = ''
            if (failedName !== '') {
              mgmtProblem = t('mgmtActionFailed', { name: failedName, detail })
            }
            syncMgmt()
            return { done, skipped, failedName, detail }
          },
          // 单条删除：立起的是与会话菜单那一行**同一个**待确认 —— 同一个确认框、同一条宿主路由、
          // 同一路拒绝文案与出路，面板这边不另起一套说法。
          askDeleteRow: (id: string, title: string) => {
            deleteRequest.set({
              sessionId: id,
              displayTitle: title,
              mountedSessionId: viewedSessionId(),
            })
          },
          /**
           * 批量删除 = **逐条串行**调那条既有路由，不给它添新的批处理语义：每一条仍是各自那次
           * fail-closed 的删除（各自的连带范围、各自 `retired` 点名都算得清），第一条被拒就停下。
           */
          deletePicked: async () => {
            const snapshot = mgmt.getSnapshot() ?? EMPTY_MGMT
            const titleById = new Map(snapshot.rows.map((row) => [row.id, row.title]))
            const targets = snapshot.picked.slice()
            const view = viewedSessionId()
            const swept = new Set<string>()
            let failedName = ''
            let detail = ''
            let failedReply: { code?: string; message?: string } | undefined
            mgmtBusy = true
            mgmtBusyDone = 0
            mgmtBusyTotal = targets.length
            syncMgmt()
            try {
              for (const id of targets) {
                // 上一条的连带已经把它带走了（它是那条会话派出去的子智能体会话）：认一条，不再单独删一次。
                if (swept.has(id)) continue
                const reply = await askHostDelete(id)
                if (reply.ok !== true) {
                  failedName = titleById.get(id) ?? id
                  failedReply = {
                    ...(typeof reply.code === 'string' ? { code: reply.code } : {}),
                    ...(typeof reply.message === 'string' ? { message: reply.message } : {}),
                  }
                  break
                }
                for (const gone of reply.deleted ?? []) swept.add(gone)
                mgmtBusyDone = swept.size
                syncMgmt()
              }
            } finally {
              mgmtBusy = false
              mgmtBusyDone = 0
              mgmtBusyTotal = 0
            }
            detail = failedName === '' || failedReply === undefined ? '' : deleteReasonOf(t, failedReply)
            // 删成的那些当场从列表里消失（宿主清单刷新之前不留"看着删了、其实还在"的那一瞬）。
            mgmtHidden = [...new Set([...mgmtHidden, ...swept])]
            // 收尾与菜单那一路一模一样：刷一次清单；删掉了这个窗口正看着的那条就跳到一条新会话。
            try {
              const sessions = ctx.sessions as { refresh?: () => unknown }
              sessions.refresh?.()
            } catch {
              // 刷不动就算了：那一行最迟在下一次清单变化时自己消失。
            }
            if (view !== '' && swept.has(view)) {
              try {
                const ui = ctx.uiWorkspace as { startSession: () => void }
                ui.startSession()
              } catch {
                // 宿主拒绝新建会话时什么都不动（那是删除之前的旧样子，不算坏事）。
              }
            }
            mgmtPicked = mgmtPicked.filter((id) => !swept.has(id))
            if (failedName !== '') mgmtSayProblem(failedReply ?? {}, failedName)
            else mgmtProblem = ''
            syncMgmt()
            return { done: swept.size, failedName, detail }
          },
          notify: mgmtNotify,
        }

        // 这一节登记在宿主的设置壳上：一条 list 条目，导航行、进入与图标都由宿主自己投影
        // （契约见 packages/client/ui-settings/src/client/contract/slots.ts:67-88 与
        // packages/client/ui-settings-general/src/client/SettingsSectionView.tsx：条目只收到 `close`，
        // 数据必须自己带 —— 所以这里交的是 face，不是让面板去猜宿主的私有 store）。

        ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: SETTINGS_SECTION_ID,
          order: SETTINGS_SECTION_ORDER,
          // 换界面语言时导航那一行的字要跟着换：设置壳按 label 这个 thunk 重读。
          label: () => t('mgmtNav'),
          locale: NS,
          inject: () => mgmtFace,
        }, SessionsSection)), 'session-expand: 设置页会话管理')

        // 导航那一行的字形：宿主按节的 id 找对应图标，没登记就用自己的默认齿轮
        // （`settings.section.icon`，同文件 :81-88 —— 这里交的是宿主官方那枚归档图标）。
        ctx.effect(() => ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: SETTINGS_SECTION_ID,
        }, SettingsNavIcon)), 'session-expand: 设置页那一节的字形')
      },
    }
  },
})
