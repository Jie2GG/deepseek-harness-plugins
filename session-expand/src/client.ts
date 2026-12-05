/**
 * session-expand（会话增强）— 浏览器半区：用户消息行的版本切换与就地编辑。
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
 *    `Tooltip`、`Button`、`useClipboardCopy`）。官方行动条组件本身没导出，只能照口径拼。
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
 * 5. 就地编辑：点编辑后这条气泡原地变成编辑框（官方 `UserMessageBubble` 外壳 + 通宽 textarea +
 *    说明文字 + 官方 `Button` 的取消 / 发送）。不再挂 `conversation.input.overlay` —— 那是宿主的
 *    零高自定位弹层锚（`ui-conversation/src/client/skeleton/InputBar.module.css:134-140`），
 *    常驻面板放进去会被输入卡片自己的图层盖住：状态变了、界面看不见（实测踩过）。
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
      IconCopyOutlineRegular, IconEditOutlineRegular, Tooltip, UserMessageBubble, useClipboardCopy,
    } = require('@deepseek-ai/dsh-client-ui-primitives/client') as {
      Button: any
      IconCheckOutlineRegular: any
      IconChevronLeftOutlineRegular: any
      IconChevronRightOutlineRegular: any
      IconCopyOutlineRegular: any
      IconEditOutlineRegular: any
      Tooltip: any
      UserMessageBubble: any
      useClipboardCopy: (text: string) => { readonly copied: boolean; readonly onCopy: () => void }
    }

    /** 本插件文案命名空间。 */
    const NS = 'session'
    /** 宿主投影读数键；与 src/index.ts 的 PROJECTION_KEY 一致。 */
    const PROJECTION_KEY = 'sessionEdit'
    /** 提交时送给人机命令的前缀。 */
    const COMMAND_LINE = '/edit-message '
    /** 最后一版的窗口上界：与 src/types.ts 的 OPEN_WINDOW 一致（读数走 JSON，这里本地复制）。 */
    const OPEN_WINDOW = Number.MAX_SAFE_INTEGER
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
        editorHint: '保存后会替换原消息，它后面的 {count} 条记录退出当前会话，模型从新内容重新回答。',
        editorHintLast: '保存后会替换原消息，模型从新内容重新回答。',
        editorTurns: '当前有效提问：{count} 轮',
        editorViewingOld: '你正在看第 {version} 版；保存会替换最新的第 {total} 版。',
        historyBlocked: '正在回看第 {version} 版历史：点 > 回到最新一版后才能继续发消息。',
        editorBusy: '正在提交…',
        editorSend: '发送',
        editorCancel: '取消',
        editorEmpty: '正文不能为空：第一期只改文字。',
        editorFailed: '编辑没有生效：{reason}',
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
        editorHint: 'Saving replaces the original message, moves its {count} later records out of the live conversation, and lets the model answer again.',
        editorHintLast: 'Saving replaces the original message and lets the model answer again.',
        editorTurns: 'Active prompts now: {count}',
        editorViewingOld: 'You are viewing version {version}; saving replaces the newest version {total}.',
        historyBlocked: 'Viewing version {version} of the history: press > to return to the newest version before sending.',
        editorBusy: 'Saving…',
        editorSend: 'Send',
        editorCancel: 'Cancel',
        editorEmpty: 'The text cannot be empty: phase one edits text only.',
        editorFailed: 'The edit did not land: {reason}',
      },
    }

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

    /** 插件自己的样式：行动条与切换器按宿主官方口径摆尺寸；隐藏规则另外按会话生成。 */
    const CSS = `
.dshsession-row { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
.dshsession-actions { display: flex; align-items: center; gap: 8px; height: calc(28px + var(--dsh-content-font-delta, 0px)); }
.dshsession-stepper { display: inline-flex; align-items: center; gap: 2px; }
.dshsession-stepper-count { min-width: calc(34px + var(--dsh-content-font-delta, 0px)); text-align: center; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: calc(24px + var(--dsh-content-font-delta, 0px)); color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.dshsession-time { padding-right: 12px; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: calc(24px + var(--dsh-content-font-delta, 0px)); color: var(--dsw-alias-label-tertiary); white-space: nowrap; }
.dshsession-action { display: inline-flex; align-items: center; justify-content: center; width: calc(28px + var(--dsh-content-font-delta, 0px)); height: calc(28px + var(--dsh-content-font-delta, 0px)); padding: 6px; border: none; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; }
.dshsession-action svg { width: calc(15px + var(--dsh-content-font-delta, 0px)); height: calc(15px + var(--dsh-content-font-delta, 0px)); }
.dshsession-action:disabled { cursor: default; opacity: 0.4; }
@media (hover: hover) {
  .dshsession-action:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
  /* 官方口径：后面还跟着别的用户消息时，操作条要悬停或聚焦才显形（编辑态不画操作条，不受这条影响）。 */
  :is([data-chat-flow-kind='user'], [data-chat-flow-kind='steering']):has(~ :is([data-chat-flow-kind='user'], [data-chat-flow-kind='steering'])) .dshsession-actions { opacity: 0; transition: opacity 80ms ease; }
  :is([data-chat-flow-kind='user'], [data-chat-flow-kind='steering']):has(~ :is([data-chat-flow-kind='user'], [data-chat-flow-kind='steering'])):hover .dshsession-actions,
  :is([data-chat-flow-kind='user'], [data-chat-flow-kind='steering']):has(~ :is([data-chat-flow-kind='user'], [data-chat-flow-kind='steering'])):focus-within .dshsession-actions { opacity: 1; }
}
/* 编辑态：这一条气泡原地变成编辑框。通宽靠 align-self: stretch —— 官方正文那一列有 70% 上限，
   编辑态要铺满对话列才改得动，所以不套宿主的内容工厂，只借它的官方气泡外壳。 */
.dshsession-edit { align-self: stretch; display: flex; flex-direction: column; align-items: stretch; gap: 8px; width: 100%; box-sizing: border-box; }
.dshsession-edit-bubble { align-self: stretch; }
.dshsession-edit textarea { display: block; box-sizing: border-box; width: 100%; min-height: calc(24px + var(--dsh-content-font-delta, 0px)); max-height: 40vh; overflow-y: auto; padding: 0; border: none; background: transparent; color: inherit; font: inherit; line-height: inherit; resize: none; }
.dshsession-edit textarea:focus { outline: none; }
.dshsession-edit-note { margin: 0; color: var(--dsw-alias-label-tertiary); font-size: var(--dsh-content-font-size-secondary, 13px); line-height: 1.5; }
.dshsession-edit-note[data-dshsession-tone="error"] { color: var(--dsw-alias-state-error-primary); }
.dshsession-edit-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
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

    /** 界面读数：宿主投影 `sessionEdit` 的 view。缺失（冷会话或旧版本）按没有编辑处理。 */
    function readView(useProjection: unknown): {
      positions: Record<string, PositionInfo>
      nodes: number[]
      effectiveTurns: number
      quiet: QuietInfo
    } | undefined {
      if (typeof useProjection !== 'function') return undefined
      const value = (useProjection as (key: string) => unknown)(PROJECTION_KEY)
      if (typeof value !== 'object' || value === null) return undefined
      const view = value as { positions?: unknown; nodes?: unknown; effectiveTurns?: unknown; quiet?: unknown }
      if (typeof view.positions !== 'object' || view.positions === null) return undefined
      const quiet = (typeof view.quiet === 'object' && view.quiet !== null)
        ? view.quiet as { commandIds?: unknown; wakeIds?: unknown }
        : undefined
      return {
        positions: view.positions as Record<string, PositionInfo>,
        nodes: Array.isArray(view.nodes) ? view.nodes as number[] : [],
        effectiveTurns: typeof view.effectiveTurns === 'number' ? view.effectiveTurns : 0,
        quiet: { commandIds: stringsOf(quiet?.commandIds), wakeIds: stringsOf(quiet?.wakeIds) },
      }
    }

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
      const css = [...byTurn, ...byKey].join('\n')
      const marker = `data-dshsession-style`
      let el = document.head.querySelector(`style[${marker}="${String(sessionId)}"]`) as HTMLElement | null
      if (el === null) {
        el = document.createElement('style')
        el.setAttribute(marker, String(sessionId))
        document.head.appendChild(el)
      }
      if (el.textContent !== css) el.textContent = css
    }

    /** 一条会话的编辑器状态：草稿对象不可变替换，配合 useSyncExternalStore。 */
    interface Draft {
      readonly seq: number
      readonly messageId: string
      readonly text: string
      readonly originalText: string
      readonly rolledBack: number
      /** 打开编辑器时当前有效会话里的真人提问轮数。 */
      readonly turns: number
      /** 打开时看的是第几版、共几版（看旧版时要提醒保存替换的是最新版）。 */
      readonly version: number
      readonly total: number
      readonly busy: boolean
      /** 上一次提交失败的原因；没有失败时是 undefined（字段始终存在，配合 exactOptionalPropertyTypes）。 */
      readonly error: string | undefined
    }

    /** 版本视图的聚焦位置：null 表示每条都看最新。 */
    interface ViewSelection {
      readonly at: number
      readonly version: number
      /** 宿主输入框被挡住时显示的文案（由行内的翻译座位现取，避免在 apply 作用域里要语言包）。 */
      readonly reason: string
    }

    /** 会话级的可观察源：草稿 + 版本视图。两份都是不可变替换，配合宿主的 selector hook。 */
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

    /** 打开编辑器时需要的信息：由用户行提供。 */
    interface OpenDraftInput {
      readonly seq: number
      readonly messageId: string
      readonly text: string
      readonly originalText: string
      readonly rolledBack: number
      readonly turns: number
      readonly version: number
      readonly total: number
    }

    /**
     * 注入给用户行的操作面；每个会话一份。
     *
     * 宿主对条目 `inject` 的处理（packages/client/ui-slots/src/client/index.ts:601-625）：
     * `hooks` 舱里的每个**固定名**可观察源会被绑定成 `use<名字>(selector)`（selector 必填，
     * 见 packages/client/ui-renderer/src/client/bind.ts:20-25），其余成员**平铺**进组件属性。
     * 所以组件按 `useDraft` / `useEditView` / `openSessionEditor` 这些名字直接取，
     * 既不要包一层整体对象（上一轮踩过），也不要漏 selector（这一轮踩过）。
     */
    interface EditFace {
      readonly hooks: {
        readonly draft: ReturnType<typeof createStore<Draft | null>>
        readonly editView: ReturnType<typeof createStore<ViewSelection | null>>
      }
      readonly openSessionEditor: (input: OpenDraftInput) => void
      readonly closeSessionEditor: () => void
      readonly setSessionEditorText: (text: string) => void
      readonly submitSessionEditor: () => Promise<void>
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
      // 注入面平铺到这里：两个可观察源已由宿主绑定成选择器 hook，动词按前缀取用。
      const useDraft: (selector: (draft: Draft | null) => unknown) => unknown = props.useDraft
      const useEditView: (selector: (view: ViewSelection | null) => unknown) => unknown = props.useEditView
      const openSessionEditor: (input: OpenDraftInput) => void = props.openSessionEditor
      const showSessionVersion: (at: number, version: number, reason: string) => void = props.showSessionVersion
      // 只订阅「这一行是不是正在编辑」与「这一行被聚焦到第几版」，别改一处就全列表重渲染。
      const editingHere = useDraft((draft: Draft | null) => draft !== null && draft.seq === seq) === true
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
      /** 保存永远替换最新那一版，所以"会退回几条"按最新版的锚点算，而不是按正在看的那一版。 */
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
      const originalText = contentParts(Array.isArray(data.content) ? data.content : []).text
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

      // 编辑态：整行原地换成编辑框。只有 EditBubble 随击键重渲染，别的用户行不受影响。
      if (editingHere) return h(EditBubble, props)
      // 属于未选中分支的提问行：不渲染（宿主把空的座位条目按无内容行处理）。
      if (hides.rowHidden(seq)) return null

      const openEditor = () => {
        openSessionEditor({
          seq,
          messageId: typeof data.messageId === 'string' ? data.messageId : '',
          text: prepared.text,
          originalText,
          rolledBack: rolledBackAhead,
          turns: view === undefined ? 0 : view.effectiveTurns,
          version: selected,
          total,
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
        }, h(IconEditOutlineRegular, {})),
      ))

      return h('div', { className: 'dshsession-row' },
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
     * 编辑态的那一行：官方气泡外壳里换成 textarea，下面给说明文字与「取消 / 发送」。
     *
     * 单独成一个组件是有意的：用户行只订阅「这一行是不是正在编辑」这个布尔值，草稿每改一个字
     * 只有这个组件重渲染。textarea 的高度跟着内容长，到 40vh 封顶后内部滚动。
     */
    function EditBubble(props: any) {
      const t = props.t as (key: string, params?: Record<string, unknown>) => string
      const useDraft: (selector: (draft: Draft | null) => unknown) => unknown = props.useDraft
      const closeSessionEditor: () => void = props.closeSessionEditor
      const setSessionEditorText: (text: string) => void = props.setSessionEditorText
      const submitSessionEditor: () => Promise<void> = props.submitSessionEditor
      // 条目 hooks 舱里的固定名源绑成 use名字(selector, equal?)，selector 必填：宿主把该参数直接
      // 交给 useSyncExternalStoreWithSelector 调用（packages/client/ui-renderer/src/client/bind.ts:20-25）。
      // 取整份草稿就用恒等选择器（keyed 家族的 useProjection(key) 才允许只给键）。
      const draft = useDraft((current: Draft | null) => current) as Draft | null
      const areaRef = React.useRef(null)
      const text = draft === null ? '' : draft.text
      const busy = draft !== null && draft.busy
      const empty = text.trim().length === 0
      const note = draft === null
        ? ''
        : (draft.error !== undefined
          ? t('editorFailed', { reason: draft.error })
          : (busy
            ? t('editorBusy')
            : (empty
              ? t('editorEmpty')
              : [
                draft.rolledBack > 0
                  ? t('editorHint', { count: draft.rolledBack })
                  : t('editorHintLast'),
                t('editorTurns', { count: draft.turns }),
                ...(draft.version > 0 && draft.total > 0 && draft.version < draft.total
                  ? [t('editorViewingOld', { version: draft.version, total: draft.total })]
                  : []),
              ].join(' '))))
      // 进入编辑态就聚焦、光标放文末，并保证这行在视口里；换一条消息编辑时同样要跟上。
      React.useEffect(() => {
        const area = areaRef.current
        if (area === null || typeof area.focus !== 'function') return
        area.focus()
        if (typeof area.value === 'string' && typeof area.setSelectionRange === 'function') {
          try {
            area.setSelectionRange(area.value.length, area.value.length)
          } catch {
            // 浏览器偶尔会拒绝在非文本态设置光标：不影响编辑本身。
          }
        }
        if (typeof area.scrollIntoView === 'function') area.scrollIntoView({ block: 'nearest' })
      }, [draft === null, draft?.seq])
      // 自动增高：先收回 auto 再按内容高度撑起来。
      React.useEffect(() => {
        const area = areaRef.current
        if (area === null || typeof area.scrollHeight !== 'number' || area.style === undefined) return
        area.style.height = 'auto'
        area.style.height = `${area.scrollHeight}px`
      }, [text])

      if (draft === null) return null
      const node = props.node ?? {}
      const data = node.data ?? {}
      return h('div', { className: 'dshsession-edit', 'data-dshsession-panel': 'edit' },
      props.renderSlotChain
        ? props.renderSlotChain('conversation.chat.user.before', { source: data.source, kind: node.kind }, { fallback: null })
        : null,
      h(UserMessageBubble, { className: 'dshsession-edit-bubble', 'data-dshsession-role': 'edit-bubble' },
        h('textarea', {
          ref: areaRef,
          value: text,
          disabled: busy,
          rows: 1,
          'aria-label': t('edit'),
          onInput: (event: any) => {
            setSessionEditorText(event.currentTarget.value)
          },
          onChange: (event: any) => {
            setSessionEditorText(event.currentTarget.value)
          },
          onKeyDown: (event: any) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              if (!busy) closeSessionEditor()
              return
            }
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault()
              event.stopPropagation()
              if (!busy && !empty) void submitSessionEditor()
            }
          },
        }),
      ),
      h('p', {
        className: 'dshsession-edit-note',
        'data-dshsession-tone': draft.error !== undefined ? 'error' : undefined,
      }, note),
      h('div', { className: 'dshsession-edit-actions' },
        // 取消与发送都用宿主官方 Button：outline / primary 两档，28px 小尺寸。
        h(Button, {
          variant: 'outline',
          size: 'sm',
          disabled: busy,
          onClick: closeSessionEditor,
          'data-dshsession-action': 'cancel',
        }, t('editorCancel')),
        h(Button, {
          variant: 'primary',
          size: 'sm',
          disabled: busy || empty,
          onClick: () => {
            void submitSessionEditor()
          },
          'data-dshsession-action': 'send',
        }, t('editorSend'))),
      )
    }

    return {
      /** 用到的浏览器侧宿主服务：座位表、文案、以及跑宿主命令的通道。 */
      inject: ['slots', 'locale', 'remote', 'remote.commands', 'conversation'],
      /**
       * 登记文案、样式与用户行渲染器：版本切换与编辑态都在这一行里原地完成，不另找座位。
       * @param ctx - 浏览器侧插件上下文。
       */
      apply(ctx: any): void {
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
            for (const el of Array.from(document.head.querySelectorAll('style[data-dshsession-style]'))) el.remove()
          }
        }, 'session-expand: 样式')

        /** 每个会话一份草稿、一份版本视图选择，以及基于它们的操作面。 */
        /**
         * 看旧版时不许发新消息：走宿主官方的输入框阻挡接口。
         * 接口声明见 packages/client/ui-conversation/src/client/contract/composer-blocks.ts:10-17
         * （「the registry face other plugins reach through `ctx.conversation.blocks`」）；
         * 阻挡生效时宿主把输入框整体锁定、并把 reason 当占位文案显示
         * （ConversationContent.tsx:159-174、InputBar.tsx:159-175）。我们只是登记一次，不改宿主实现。
         */
        const faces = new Map<unknown, EditFace>()
        /** 每个会话一条订阅：视图选择一变，就把阻挡写回或撤掉。 */
        const blockLinks = new Map<unknown, () => void>()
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
        const faceFor = (sessionId: unknown): EditFace => {
          const existing = faces.get(sessionId)
          if (existing !== undefined) return existing
          const store = createStore<Draft | null>()
          const views = createStore<ViewSelection | null>()
          const face: EditFace = {
            hooks: { draft: store, editView: views },
            openSessionEditor: (input) => {
              store.set({
                seq: input.seq,
                messageId: input.messageId,
                text: input.text,
                originalText: input.originalText,
                rolledBack: input.rolledBack,
                turns: input.turns,
                version: input.version,
                total: input.total,
                busy: false,
                error: undefined,
              })
            },
            closeSessionEditor: () => {
              store.set(null)
            },
            setSessionEditorText: (text) => {
              const current = store.getSnapshot()
              if (current === null) return
              store.set({ ...current, text, error: undefined })
            },
            showSessionVersion: (at, version, reason) => {
              // 空原因 = 停在最新一版：不挡输入，也就不算"回看历史"。
              views.set(reason === '' ? null : { at, version, reason })
            },
            submitSessionEditor: async () => {
              const current = store.getSnapshot()
              if (current === null || current.busy) return
              store.set({ ...current, busy: true, error: undefined })
              const line = `${COMMAND_LINE}${JSON.stringify({ messageId: current.messageId, text: current.text })}`
              const result = await ctx.remote.commands.execute(sessionId, line, [])
              if (!result.ok) {
                const error = result.error as { message?: string; code?: string } | undefined
                store.set({ ...current, busy: false, error: error?.message ?? error?.code ?? 'unknown' })
                return
              }
              const execution = result.value as { result?: { kind?: string; text?: string } } | undefined
              if (execution === undefined) {
                store.set({ ...current, busy: false, error: 'command-unresolved' })
                return
              }
              if (execution.result !== undefined && execution.result.kind === 'error') {
                store.set({ ...current, busy: false, error: execution.result.text ?? 'rejected' })
                return
              }
              store.set(null)
              // 编辑生效后这条的最新版就是刚保存的内容，视图回到最新，不留旧版聚焦。
              views.set(null)
            },
          }
          faces.set(sessionId, face)
          linkBlocks(sessionId, face.hooks.editView)
          return face
        }
        // 卸载收尾：解除订阅、撤掉每个会话的输入框阻挡、丢掉会话状态——
        // 宿主输入框和会话显示都回到没装插件时的样子，不留痕迹。
        ctx.effect(() => () => {
          for (const release of blockLinks.values()) release()
          blockLinks.clear()
          for (const sessionId of faces.keys()) ctx.conversation.blocks.set(sessionId, undefined)
          faces.clear()
        }, 'session-expand: 会话状态与输入框阻挡')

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
        // 输入区浮层那条登记已删：那是宿主的零高自定位弹层锚，常驻面板在那里会被输入卡片盖住。
      },
    }
  },
})
