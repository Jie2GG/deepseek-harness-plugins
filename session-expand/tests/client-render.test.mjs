/**
 * 浏览器半区的渲染冒烟检查：把编译好的 `lib/client.js` 当经典脚本执行，
 * 用替身 react、替身宿主官方件与替身宿主座位上下文，把用户行的三种情形真的渲染一遍：
 * 普通行、编辑过的行（版本切换器）、正在编辑的行（原地编辑框）。
 *
 * 这一层是前两轮事故的补漏：
 * - 组件读了一个不存在的注入属性（`props.face`）→ 整类用户气泡消失；
 * - 固定名 hooks 的调用漏了 selector（`useDraft()`）→ 同样的消失，只在浏览器里暴露。
 * 所以替身必须**照宿主的挑剔程度**来：少参数就当场抛，别把问题留给浏览器。
 *
 * 属性来源核对：packages/client/ui-chat/src/client/chat/AssistantNodeView.tsx:20（平铺取用）、
 * packages/client/ui-slots/src/client/index.ts:601-625（hooks 舱绑定成 use<名字>）、
 * packages/client/ui-renderer/src/client/bind.ts:20-25（固定名源的 selector 必填）、
 * packages/client/ui-chat/src/client/contract/slots.ts:238-257（用户行座位收到的 owner props）、
 * packages/client/ui-chat/src/client/chat/MessageIconActions.tsx:45-89（官方行动条的顺序与零件）。
 *
 * 跑法：`pnpm test`（先 build 再 node --test）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { fileURLToPath } from 'node:url'

// ---- 替身：宿主页面提供的模块表与 React ------------------------------------

/** 收集 createElement 产出的节点，便于按属性查找。 */
function makeReact() {
  const useState = (initial) => [typeof initial === 'function' ? initial() : initial, () => {}]
  let effects = 0
  return {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity).filter((item) => item !== null && item !== undefined && item !== false) }
    },
    memo(fn) {
      return fn
    },
    useState,
    useRef(initial) {
      return { current: initial }
    },
    useEffect(fn) {
      effects += 1
      if (typeof fn === 'function') fn()
    },
    useSyncExternalStore(_subscribe, getSnapshot) {
      return getSnapshot()
    },
    /** 只在断言 effect 有没有被调用时用。 */
    get effectCalls() {
      return effects
    },
  }
}

/** 在替身树里按属性找节点。 */
function find(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const item of node) find(item, predicate, out)
    return out
  }
  if (predicate(node)) out.push(node)
  for (const child of node.children ?? []) find(child, predicate, out)
  return out
}

const textsOf = (node) => find(node, () => true).flatMap((item) => item.children.filter((child) => typeof child === 'string'))

function textIn(node) {
  const parts = []
  const walk = (value) => {
    if (typeof value === 'string') parts.push(value)
    else if (Array.isArray(value)) value.forEach(walk)
    else if (value !== null && typeof value === 'object') {
      if (typeof value.props?.className === 'string') parts.push(value.props.className)
      value.children?.forEach(walk)
    }
  }
  // 从根节点本身开始走：行容器的 className 就在根上，只走子节点会漏掉它。
  walk(node)
  return parts.join(' ')
}

// ---- 装载插件的浏览器半区 --------------------------------------------------

/** 宿主官方零件的替身：形状对就行，外观归宿主。 */
const copies = []
const PRIMITIVES = {
  Button: function Button() {
    return null
  },
  IconCheckOutlineRegular: function IconCheckOutlineRegular() {
    return null
  },
  IconChevronLeftOutlineRegular: function IconChevronLeftOutlineRegular() {
    return null
  },
  IconChevronRightOutlineRegular: function IconChevronRightOutlineRegular() {
    return null
  },
  IconCopyOutlineRegular: function IconCopyOutlineRegular() {
    return null
  },
  IconEditOutlineRegular: function IconEditOutlineRegular() {
    return null
  },
  Tooltip: function Tooltip() {
    return null
  },
  UserMessageBubble: function UserMessageBubble() {
    return null
  },
  useClipboardCopy: (text) => ({ copied: false, onCopy: () => copies.push(text) }),
}

const modules = { react: makeReact(), '@deepseek-ai/dsh-client-ui-primitives/client': PRIMITIVES }
let captured = undefined
globalThis.window = {
  __ModuleLoader__: {
    load(entry) {
      captured = entry
    },
  },
}
// apply() 会往 document.head 挂样式（固定样式 + 每个会话一份隐藏规则）：给一个最小替身。
const appended = []
/** 按 `data-dshsession-style` 的值索引会话级规则元素，模拟宿主 document.head 上的查询。 */
const styleElements = new Map()
globalThis.document = {
  createElement: () => {
    const el = {
      setAttribute(name, value) {
        if (name === 'data-dshsession-style') styleElements.set(String(value), el)
      },
      textContent: '',
      remove() {},
    }
    return el
  },
  head: {
    appendChild(node) {
      appended.push(node)
    },
    querySelector(selector) {
      const hit = /style\[data-dshsession-style="([^"]*)"\]/u.exec(selector)
      return hit === null ? null : (styleElements.get(hit[1] ?? '') ?? null)
    },
    querySelectorAll(selector) {
      return selector.includes('data-dshsession-style') ? [...styleElements.values()] : []
    },
  },
}
/** 本会话当前的隐藏规则文本（切版本时会被就地改写，不会越积越多）。 */
const hideCss = () => styleElements.get('session-render-test')?.textContent ?? ''

await import(pathToFileURL(fileURLToPath(new URL('../lib/client.js', import.meta.url))).href)

assert.ok(captured !== undefined, 'lib/client.js 没有向宿主模块表注册')
assert.equal(captured.id, '@jie2gg/dsh-plugin-session-expand')
const plugin = captured.factory((specifier) => {
  const hit = modules[specifier]
  if (hit === undefined) throw new Error(`unexpected require: ${specifier}`)
  return hit
})
assert.deepEqual([...plugin.inject].sort(), ['conversation', 'locale', 'remote', 'remote.commands', 'slots'])

// 用替身 ctx 跑一遍 apply，收下座位登记。
const registrations = new Map()
const executed = []
/** 宿主官方输入框阻挡接口的替身：记下每次登记与撤销，用来断言"看旧版不许发新消息"。 */
const blocks = []
const ctx = {
  effect(fn) {
    const disposer = fn()
    if (typeof disposer === 'function') disposer()
  },
  conversation: {
    blocks: {
      set(sessionId, block) {
        blocks.push({ sessionId, block })
      },
      storeFor: () => ({ getSnapshot: () => undefined, subscribe: () => () => {} }),
      forget() {},
    },
  },
  locale: {
    registered: [],
    register(ns, language, dict) {
      this.registered.push({ ns, language, keys: Object.keys(dict) })
      return () => {}
    },
  },
  remote: {
    commands: {
      async execute(sessionId, line, attachments) {
        executed.push({ sessionId, line, attachments })
        return { ok: true, value: { commandId: 'cmd-1', result: { kind: 'success', text: 'ok' } } }
      },
    },
  },
  slots: {
    inject(name, build) {
      build()
      return () => {}
    },
    register(options, Component) {
      registrations.set(`${options.name}#${options.key ?? options.id}`, { options, Component })
      return () => {}
    },
  },
}
plugin.apply(ctx)

const userSeat = registrations.get('conversation.chat.node#user')
assert.ok(userSeat !== undefined, `没有登记用户消息行座位，已登记：${[...registrations.keys()].join(', ')}`)
assert.equal(registrations.get('conversation.input.overlay#session-edit'), undefined,
  '编辑器不该又挂回输入区浮层：那是宿主的零高自定位弹层锚，常驻面板在那里看不见')
assert.equal(registrations.size, 1, `座位登记应只剩用户行一处，实为 ${String(registrations.size)} 处`)

/** 行里可点的东西：原生按钮（图标行动条）与宿主官方 Button（取消 / 发送）。 */
const actionable = (tree) => find(tree, (node) => node.type === 'button' || node.type === PRIMITIVES.Button)
const actionNamed = (tree, name) => find(tree, (node) => node.props?.['data-dshsession-action'] === name)
/** 组件节点：替身 React 不会自己调用函数组件，要渲染编辑框就得手动调一次。 */
const editBubbleNode = (tree) => find(tree, (node) => typeof node.type === 'function' && node.type.name === 'EditBubble')[0]

// ---- 组件的真实渲染 --------------------------------------------------------

/** 一条被编辑过两版的消息在读数里的样子：第 1 版是原文（seq 8），第 2 版是改后的（seq 30）。 */
const EDITED_POSITIONS = {
  8: {
    at: 8,
    versions: [
      { seq: 8, blocks: [{ type: 'text', text: '原来的问法' }], time: 1_700_000_000_000, rowFrom: 8, rowTo: 30, turns: [1] },
      { seq: 30, blocks: [{ type: 'text', text: '改后的问法' }], time: 1_700_000_009_000, rowFrom: 30, rowTo: Number.MAX_SAFE_INTEGER, turns: [2] },
    ],
  },
}

const PROJECTION = {
  statuses: {},
  positions: {},
  nodes: [0, 8, 17],
  effectiveTurns: 1,
  rolledBackCount: 0,
  edited: false,
}

const EDITED_PROJECTION = {
  ...PROJECTION,
  positions: EDITED_POSITIONS,
  nodes: [0, 8, 30, 33],
  edited: true,
  // 本插件自己产生的两行：读数只给 id，界面按宿主行键算法点名。
  quiet: { commandIds: ['a9e4b53d-2'], wakeIds: ['29e845de-2a75'] },
}

/**
 * 宿主把条目 `hooks` 舱里的**固定名**源绑成 `use<Name>(selector, equal?)`，selector 是必填的：
 * 绑定函数直接把它交给 useSyncExternalStoreWithSelector 调用
 * （packages/client/ui-renderer/src/client/bind.ts:20-25）。替身必须照这个口径来——
 * 上一轮就是漏传 selector：离线全绿、浏览器里整条座位条目被保险丝换成空占位，
 * 表现成「点一下编辑，用户气泡全没了」。
 */
function boundSource(getSnapshot) {
  return (selector, _equal) => {
    if (typeof selector !== 'function') {
      throw new TypeError('固定名 hooks 舱的绑定要求必传 selector（bind.ts:23）')
    }
    return selector(getSnapshot())
  }
}

/** 宿主给一个 keyed 座位组件的属性：owner + 标准 + 注入面平铺成员。 */
function rowProps(overrides = {}) {
  const opened = []
  const stepped = []
  const base = {
    node: {
      kind: 'user',
      key: 'user-8',
      data: {
        kind: 'user',
        seq: 8,
        messageId: 'm-8',
        // 当天：官方时钟口径下只显示 HH:mm。
        time: Date.now(),
        content: [{ type: 'text', text: '原来的问法' }],
        source: { kind: 'user' },
      },
    },
    t: (key, params) => `${key}${params === undefined ? '' : `:${JSON.stringify(params)}`}`,
    sessionId: 'session-render-test',
    loadImage: async () => 'data:',
    useProjection: () => PROJECTION,
    renderSlotChain: () => null,
    renderFactorySlot: (name, props) => ({ type: 'factory', props: { name, ...props }, children: [] }),
    useDraft: boundSource(() => null),
    useEditView: boundSource(() => null),
    openSessionEditor: (input) => {
      opened.push(input)
    },
    showSessionVersion: (at, version, reason) => {
      stepped.push({ at, version, reason })
    },
    closeSessionEditor: () => {},
    setSessionEditorText: () => {},
    submitSessionEditor: async () => {},
  }
  return { ...base, ...overrides, __opened: opened, __stepped: stepped }
}

test('普通用户消息行：正文交回宿主官方工厂，行动条用宿主官方图标与复制钩子，没有版本切换器', () => {
  const props = rowProps()
  const opened = props.__opened
  const tree = userSeat.Component(props)
  assert.ok(tree !== null && tree !== undefined, '用户行没有渲染任何内容')
  assert.match(textIn(tree), /dshsession-row/u, '缺少行容器')
  const factories = find(tree, (node) => node.type === 'factory')
  assert.equal(factories[0]?.props.name, 'conversation.chat.user.content', '正文没有交回宿主的内容工厂')
  assert.equal(factories[0]?.props.content.text, '原来的问法')

  // 没编辑过就不该出现切换器；有编辑才出现。
  assert.equal(actionNamed(tree, 'prev').length, 0, '未编辑的行不该有版本切换器')
  assert.equal(actionNamed(tree, 'count').length, 0)
  assert.equal(actionNamed(tree, 'next').length, 0)

  const edit = actionNamed(tree, 'edit')[0]
  assert.ok(edit !== undefined, '没有出现编辑入口')
  assert.deepEqual(textsOf(edit), [], '接管用户行时不该再用文字按钮冒充官方行动条')
  assert.equal(edit.children[0]?.type, PRIMITIVES.IconEditOutlineRegular, '编辑按钮要用宿主官方字形')
  assert.equal(edit.props['aria-label'], 'edit')
  assert.ok(find(tree, (node) => node.type === PRIMITIVES.Tooltip).length >= 2, '行动条按钮要套宿主官方 Tooltip')

  const copy = actionNamed(tree, 'copy')[0]
  assert.ok(copy !== undefined, '复制入口丢了：接管用户行时要把它补回来')
  assert.equal(copy.children[0]?.type, PRIMITIVES.IconCopyOutlineRegular, '复制按钮要用宿主官方字形')
  copy.props.onClick()
  assert.deepEqual(copies.at(-1), '原来的问法', '复制没走宿主官方钩子')

  const time = find(tree, (node) => node.props?.className === 'dshsession-time')[0]
  assert.match(String(time?.children[0]), /^\d{2}:\d{2}$/u, '当天时间要按官方口径显示 HH:mm')

  edit.props.onClick()
  assert.equal(opened.length, 1, '点编辑图标没有调用注入的 openSessionEditor')
  assert.deepEqual(opened[0], {
    seq: 8,
    messageId: 'm-8',
    text: '原来的问法',
    originalText: '原来的问法',
    rolledBack: 1,
    turns: 1,
    version: 0,
    total: 0,
  })
})

test('跨年与当天之外的时间按宿主官方日期感知口径补日期', () => {
  const tree = userSeat.Component(rowProps({
    node: {
      kind: 'user',
      key: 'user-8',
      data: {
        kind: 'user',
        seq: 8,
        messageId: 'm-8',
        time: Date.now() - 400 * 24 * 60 * 60 * 1000,
        content: [{ type: 'text', text: '原来的问法' }],
        source: { kind: 'user' },
      },
    },
  }))
  const time = find(tree, (node) => node.props?.className === 'dshsession-time')[0]
  assert.match(String(time?.children[0]), /^clockYmd:\{.*\} \d{2}:\d{2}$/u, '跨年要带上年份模板 + 时间')
})

test('编辑过的行：时间左侧出现 < 2/2 > 版本切换器，正文是最新版，不再有徽标与原文折叠', () => {
  const stepped = []
  const tree = userSeat.Component(rowProps({
    useProjection: () => EDITED_PROJECTION,
    showSessionVersion: (at, version, reason) => {
      stepped.push({ at, version, reason })
    },
  }))
  const factory = find(tree, (node) => node.type === 'factory')[0]
  assert.equal(factory.props.content.text, '改后的问法', '默认要显示最新那一版')
  assert.equal(find(tree, (node) => node.type === 'details').length, 0, '原文折叠已取消，不该回来')
  assert.ok(!textIn(tree).includes('dshsession-tags'), '徽标行已取消，不该回来')
  // 默认看最新版：旧分支占的那一轮要收起，本轮（最新版占的）不能收。
  assert.match(hideCss(), /\[data-chat-turn="1"\]/u, '默认视图要把旧分支的轮次收起来')
  assert.ok(!/\[data-chat-turn="2"\]/u.test(hideCss()), '正在看的最新版那一轮不该被藏')

  const count = actionNamed(tree, 'count')[0]
  assert.deepEqual(textsOf(count), ['2/2'], '切换器要显示 当前版/总版数')
  assert.equal(count.props['aria-label'], 'stepperLabel:{"current":2,"total":2}')
  // 切换器必须在时间**左边**（用户指定的位置）。
  const order = textIn(tree)
  assert.ok(order.indexOf('dshsession-stepper') < order.indexOf('dshsession-time'), '切换器要在时间左侧')

  const prev = actionNamed(tree, 'prev')[0]
  const next = actionNamed(tree, 'next')[0]
  assert.equal(prev.children[0]?.type, PRIMITIVES.IconChevronLeftOutlineRegular, '箭头要用宿主官方 chevron')
  assert.equal(next.children[0]?.type, PRIMITIVES.IconChevronRightOutlineRegular, '箭头要用宿主官方 chevron')
  assert.equal(next.props.disabled, true, '已在最新版，右箭头该禁用')
  assert.equal(prev.props.disabled, false)
  prev.props.onClick()
  assert.deepEqual(stepped, [{ at: 8, version: 1, reason: 'historyBlocked:{"version":1}' }],
    '点左箭头没有切到第 1 版，也没带上挡住发送的原因文案')
  // 停在最新一版时不带原因，那才是不挡发送的状态。
  next.props.onClick()
  assert.deepEqual(stepped.at(-1), { at: 8, version: 2, reason: '' }, '回到最新版时要撤掉阻挡')
})

test('切到第 1 版：气泡显示原文与该版的时间，其它版本占的轮次被隐藏', () => {
  const first = { at: 8, version: 1 }
  const tree = userSeat.Component(rowProps({
    useProjection: () => EDITED_PROJECTION,
    useEditView: boundSource(() => ({ ...first, reason: '回看第 1 版' })),
  }))
  const factory = find(tree, (node) => node.type === 'factory')[0]
  assert.equal(factory.props.content.text, '原来的问法', '看第 1 版就该显示原始正文')
  assert.deepEqual(textsOf(actionNamed(tree, 'count')[0]), ['1/2'])
  assert.equal(actionNamed(tree, 'prev')[0].props.disabled, true, '已在最早一版，左箭头该禁用')
  assert.equal(actionNamed(tree, 'next')[0].props.disabled, false)
  // 未选中的第 2 版占着 turn 2 → 该被隐藏；选中的第 1 版占 turn 1 → 不隐藏。
  const css = hideCss()
  assert.match(css, /\[data-chat-turn="2"\]/u, '未选中版本的轮次要进隐藏规则')
  assert.ok(!/\[data-chat-turn="1"\]/u.test(css), '正在看的那一版的轮次不该隐藏')
  assert.match(css, /\[data-conversation-session="session-render-test"\]/u, '隐藏规则要限定在本会话')
  assert.match(css, /\[data-chat-flow-kind="assistant-step"\]/u, '隐藏只针对分支专属的行')
  assert.ok(!css.includes('system-prompt'), '宿主的系统提示这类共用行绝不能被我们藏掉')
})

test('点名隐藏这两行：命令留痕与续跑回执都按宿主行键写进本会话样式', () => {
  // 宿主行键算法：`${kind.length}:${kind}${id}`（conversation.ts:338-340）。
  // 命令那一行的定义 kind 是 command；续跑回执行出自 input-message 定义（flow-kind 才是 turn-trigger）。
  const commandRule = '[data-conversation-session="session-render-test"] [data-chat-node-key="7:commanda9e4b53d-2"] { display: none; }'
  const wakeRule = '[data-conversation-session="session-render-test"] [data-chat-node-key="13:input-message29e845de-2a75"] { display: none; }'
  userSeat.Component(rowProps({ useProjection: () => EDITED_PROJECTION }))
  const css = hideCss()
  assert.ok(css.includes(commandRule), `缺命令留痕的点名隐藏规则：${css}`)
  assert.ok(css.includes(wakeRule), `缺续跑回执的点名隐藏规则：${css}`)

  // 回看旧版时两类规则并存：点名隐藏跟看哪一版无关，不能因为切版本就丢了。
  userSeat.Component(rowProps({
    useProjection: () => EDITED_PROJECTION,
    useEditView: boundSource(() => ({ at: 8, version: 1, reason: '回看第 1 版' })),
  }))
  const browsing = hideCss()
  assert.ok(browsing.includes(commandRule) && browsing.includes(wakeRule), '回看时点名规则要仍在')
  assert.match(browsing, /\[data-chat-turn="2"\]/u, '回看时未选中分支仍按轮次收起')

  // 没编辑过的会话：点名清单为空，一条点名规则都不该写。
  userSeat.Component(rowProps())
  assert.ok(!hideCss().includes('data-chat-node-key'), '没有编辑就不该产生点名隐藏')
})

test('属于未选中分支的提问行不渲染；选中分支里的行照旧渲染', () => {
  const positions = {
    8: {
      at: 8,
      versions: [
        { seq: 8, blocks: [{ type: 'text', text: '原来的问法' }], time: 1, rowFrom: 8, rowTo: 40, turns: [1] },
        { seq: 40, blocks: [{ type: 'text', text: '改后的问法' }], time: 2, rowFrom: 40, rowTo: Number.MAX_SAFE_INTEGER, turns: [2] },
      ],
    },
  }
  const projection = { ...PROJECTION, positions, nodes: [0, 8, 40, 44] }
  const rowAt = (seq) => userSeat.Component(rowProps({
    useProjection: () => projection,
    node: {
      kind: 'user',
      key: `user-${String(seq)}`,
      data: {
        kind: 'user',
        seq,
        messageId: `m-${String(seq)}`,
        time: Date.now(),
        content: [{ type: 'text', text: `第 ${String(seq)} 条提问` }],
        source: { kind: 'user' },
      },
    },
  }))
  // seq 20 落在旧分支窗口 (8,40) 内：默认看最新版时它已经退出，不该再占一格。
  assert.equal(rowAt(20), null, '未选中分支里的提问行仍在渲染')
  // seq 44 在新分支窗口里：正常渲染。
  const later = rowAt(44)
  assert.ok(later !== null)
  assert.equal(find(later, (node) => node.type === 'factory')[0].props.content.text, '第 44 条提问')
  // 切回旧分支后：seq 20 回来了，seq 44 反而退出画面。
  const oldBranch = userSeat.Component(rowProps({
    useProjection: () => projection,
    useEditView: boundSource(() => ({ at: 8, version: 1, reason: '回看第 1 版' })),
    node: {
      kind: 'user',
      key: 'user-20',
      data: { kind: 'user', seq: 20, messageId: 'm-20', time: Date.now(), content: [{ type: 'text', text: '第 20 条提问' }], source: { kind: 'user' } },
    },
  }))
  assert.ok(oldBranch !== null, '切回旧版本后这一行仍被藏着')
  assert.equal(find(oldBranch, (node) => node.type === 'factory')[0].props.content.text, '第 20 条提问')
})

test('回看严格按分支：看旧版时最新分支的新提问会收起，回到最新又出现', () => {
  const positions = {
    8: {
      at: 8,
      versions: [
        { seq: 8, blocks: [{ type: 'text', text: '原来的问法' }], time: 1, rowFrom: 8, rowTo: 40, turns: [1] },
        { seq: 40, blocks: [{ type: 'text', text: '改后的问法' }], time: 2, rowFrom: 40, rowTo: Number.MAX_SAFE_INTEGER, turns: [2] },
      ],
    },
  }
  // 编辑之后又新发了一条提问（seq 50）：它属于最新那一版的分支。
  const projection = { ...PROJECTION, positions, nodes: [0, 8, 40, 44, 50] }
  const row = (seq) => userSeat.Component(rowProps({
    useProjection: () => projection,
    useEditView: boundSource(() => ({ at: 8, version: 1, reason: '回看第 1 版' })),
    node: {
      kind: 'user',
      key: `user-${String(seq)}`,
      data: {
        kind: 'user',
        seq,
        messageId: `m-${String(seq)}`,
        time: Date.now(),
        content: [{ type: 'text', text: `第 ${String(seq)} 条提问` }],
        source: { kind: 'user' },
      },
    },
  }))
  const carrier = row(8)
  assert.ok(carrier !== null, '被编辑的那条自己必须一直在画面里')
  assert.deepEqual(textsOf(actionNamed(carrier, 'count')[0]), ['1/2'], '切换器要停在被看的那一版')
  // 回看严格按分支：50 属于最新那一版的对话，看第 1 版时它不在这一版里。
  assert.equal(row(50), null, '看旧版时，属于最新分支的新提问仍在渲染')
  assert.match(hideCss(), /\[data-chat-turn="2"\]/u, '未选中的那一版占的轮次要收起')
  assert.ok(!/\[data-chat-turn="1"\]/u.test(hideCss()), '正在看的那一版占的轮次不该收起')
  // 回到最新（store 里是 null）：新提问重新出现，改为收起旧分支的轮次。
  const fresh = userSeat.Component(rowProps({
    useProjection: () => projection,
    node: {
      kind: 'user',
      key: 'user-50',
      data: { kind: 'user', seq: 50, messageId: 'm-50', time: Date.now(), content: [{ type: 'text', text: '第 50 条提问' }], source: { kind: 'user' } },
    },
  }))
  assert.ok(fresh !== null, '回到最新后这条新提问没出现')
  assert.equal(find(fresh, (node) => node.type === 'factory')[0].props.content.text, '第 50 条提问')
  assert.match(hideCss(), /\[data-chat-turn="1"\]/u, '默认视图要收起旧分支占的轮次')
})

test('宿主读数缺席时（冷会话或旧版本）用户行仍能渲染，不炸也不丢正文', () => {
  const props = rowProps({ useProjection: () => undefined })
  const tree = userSeat.Component(props)
  assert.equal(find(tree, (node) => node.type === 'factory')[0].props.content.text, '原来的问法')
  assert.equal(actionNamed(tree, 'edit').length, 1)
})

test('替身必须像宿主一样挑剔：漏了 selector 就得当场抛，别到浏览器才炸', () => {
  assert.throws(() => boundSource(() => null)(), /必传 selector/u)
})

test('点编辑：这条气泡原地变成编辑框（官方外壳、通宽、下方取消 / 发送）', () => {
  const typed = []
  const calls = []
  const draft = {
    seq: 8,
    messageId: 'm-8',
    text: '改后的问法',
    originalText: '原来的问法',
    rolledBack: 2,
    turns: 1,
    version: 2,
    total: 2,
    busy: false,
    error: undefined,
  }
  const useDraft = boundSource(() => draft)
  const withDraft = (next) => boundSource(() => next)
  const editProps = (draftSource = useDraft) => ({
    ...rowProps({ useDraft: draftSource }),
    closeSessionEditor: () => calls.push('close'),
    setSessionEditorText: (value) => {
      typed.push(value)
    },
    submitSessionEditor: async () => {
      calls.push('submit')
    },
  })

  // 用户行本身：显示气泡被整个顶掉，就地换成 EditBubble。
  const tree = userSeat.Component(editProps())
  assert.equal(find(tree, (node) => node.type === 'factory').length, 0, '编辑态还在画显示气泡')
  const editNode = editBubbleNode(tree)
  assert.ok(editNode !== undefined, '用户行没有就地换成 EditBubble')

  const editor = editNode.type(editProps())
  const bubbles = find(editor, (node) => node.type === PRIMITIVES.UserMessageBubble)
  assert.equal(bubbles.length, 1, '编辑框要用宿主官方气泡外壳')
  assert.equal(bubbles[0]?.props['data-dshsession-role'], 'edit-bubble')
  assert.ok(textIn(editor).includes('dshsession-edit'), '编辑态缺少自己的容器（通宽靠它）')
  const area = find(editor, (node) => node.type === 'textarea')[0]
  assert.ok(area !== undefined, '没有出现可编辑的输入区')
  assert.equal(area.props.value, '改后的问法', '编辑框要预填当前正文')
  area.props.onChange({ currentTarget: { value: '再改一次' } })
  assert.ok(typed.includes('再改一次'), '输入没有回写到草稿')

  // 下方两个动作：取消 + 发送，都是宿主官方 Button 的两档外观。
  assert.equal(actionable(editor).length, 2, '编辑态下方应当只有取消与发送两个动作')
  const cancel = actionNamed(editor, 'cancel')[0]
  const send = actionNamed(editor, 'send')[0]
  assert.equal(cancel?.type, PRIMITIVES.Button, '取消要用宿主官方 Button')
  assert.equal(cancel?.props.variant, 'outline')
  assert.deepEqual(textsOf(cancel), ['editorCancel'])
  assert.equal(send?.type, PRIMITIVES.Button, '发送要用宿主官方 Button')
  assert.equal(send?.props.variant, 'primary')
  assert.deepEqual(textsOf(send), ['editorSend'])
  assert.equal(send?.props.disabled, false)
  // 按钮上方的说明文字要说清会退回几条、当前几轮。
  const note = find(editor, (node) => node.props?.className === 'dshsession-edit-note')[0]
  assert.ok(textsOf(note).join('').includes('editorHint'), '编辑框下方缺少后果说明')
  assert.ok(textsOf(note).join('').includes('editorTurns'), '编辑框下方缺少有效轮数说明')
  assert.ok(!textsOf(note).join('').includes('editorViewingOld'), '看的是最新版时不该提示旧版')

  // 看旧版时发起编辑：要说清保存替换的是最新那一版（避免改错版本）。
  const fromOld = editNode.type(editProps(withDraft({ ...draft, version: 1, total: 2 })))
  const oldNote = textsOf(find(fromOld, (node) => node.props?.className === 'dshsession-edit-note')[0]).join('')
  assert.ok(oldNote.includes('editorViewingOld'), '从旧版发起编辑时缺少提醒')
  assert.ok(oldNote.includes('"version":1') && oldNote.includes('"total":2'), '提醒里要写清是哪一版')

  // 键盘：Esc 取消、Ctrl+Enter 发送，都要挡住继续冒泡（免得被宿主全局快捷键抢走）。
  const stopped = []
  const key = (init) => ({
    ...init,
    preventDefault: () => {},
    stopPropagation: () => stopped.push(init.key),
  })
  area.props.onKeyDown(key({ key: 'Escape' }))
  area.props.onKeyDown(key({ key: 'Enter', ctrlKey: true }))
  assert.deepEqual(stopped, ['Escape', 'Enter'], '两个快捷键都要止住冒泡')
  assert.deepEqual(calls, ['close', 'submit'])

  // 正文只剩空白：发送禁用并给出原因。提交中：两个按钮都禁用。
  const cleared = editNode.type(editProps(withDraft({ ...draft, text: '  ' })))
  assert.equal(actionNamed(cleared, 'send')[0].props.disabled, true, '正文为空时发送该禁用')
  const busyTree = editNode.type(editProps(withDraft({ ...draft, busy: true })))
  assert.equal(actionNamed(busyTree, 'send')[0].props.disabled, true, '提交中发送该禁用')
  assert.equal(actionNamed(busyTree, 'cancel')[0].props.disabled, true, '提交中取消该禁用')

  // 草稿被关掉（store 里是 null）时这个组件不占位。
  assert.equal(editNode.type(editProps(withDraft(null))), null, '没有草稿时编辑框不该占位')
})

test('编辑态只影响那一条：同会话其它用户行照旧显示官方气泡', () => {
  const draft = {
    seq: 8, messageId: 'm-8', text: '改后的问法', originalText: '', rolledBack: 0,
    turns: 1, version: 2, total: 2, busy: false, error: undefined,
  }
  const useDraft = boundSource(() => draft)
  const other = userSeat.Component(rowProps({
    useDraft,
    useProjection: () => EDITED_PROJECTION,
    node: {
      kind: 'user',
      key: 'user-33',
      data: {
        kind: 'user',
        seq: 33,
        messageId: 'm-33',
        time: Date.now(),
        // 33 落在最新那一版的窗口里（30 之后），不该被收起。
        content: [{ type: 'text', text: '编辑之后又问的一条' }],
        source: { kind: 'user' },
      },
    },
  }))
  assert.equal(find(other, (node) => node.type === 'factory')[0].props.content.text, '编辑之后又问的一条')
  assert.equal(editBubbleNode(other), undefined, '别的用户行不该也变成编辑框')
})

test('发送走宿主注入面与人机命令：命令参数带着被编辑消息的 id', async () => {
  const submitted = []
  const fakeCtx = {
    ...ctx,
    remote: {
      commands: {
        async execute(sessionId, line, attachments) {
          submitted.push({ sessionId, line, attachments })
          return { ok: true, value: { commandId: 'c', result: { kind: 'success', text: 'ok' } } }
        },
      },
    },
  }
  // 换一份 ctx 再 apply：registrations 会被新替身接管，避免与前面的会话状态互相串。
  const local = new Map()
  fakeCtx.slots = {
    inject: (_name, build) => {
      build()
      return () => {}
    },
    register: (options, Component) => {
      local.set(`${options.name}#${options.key ?? options.id}`, { options, Component })
      return () => {}
    },
  }
  plugin.apply(fakeCtx)
  const seat = local.get('conversation.chat.node#user')
  // 走宿主真正会用的那条路：登记的注入面 → 打开草稿 → 行内编辑框 → 点「发送」。
  const face = seat.options.inject('session-api')
  face.openSessionEditor({
    seq: 8,
    messageId: 'm-8',
    text: '新问法',
    originalText: '原来的问法',
    rolledBack: 0,
    turns: 1,
    version: 2,
    total: 2,
  })
  const store = face.hooks.draft
  const views = face.hooks.editView
  const rowInput = {
    useDraft: boundSource(store.getSnapshot),
    useEditView: boundSource(views.getSnapshot),
    closeSessionEditor: face.closeSessionEditor,
    setSessionEditorText: face.setSessionEditorText,
    submitSessionEditor: face.submitSessionEditor,
    showSessionVersion: face.showSessionVersion,
  }
  const tree = seat.Component(rowProps(rowInput))
  const editNode = editBubbleNode(tree)
  assert.ok(editNode !== undefined, '注入面里的草稿没有把这一行带进编辑态')
  const editor = editNode.type(rowProps(rowInput))
  assert.equal(find(editor, (node) => node.type === 'textarea')[0].props.value, '新问法',
    '编辑框没有用注入面里的草稿正文')
  // 点「发送」：提交是 fire-and-forget 的，等一个短延时让那条 promise 走完。
  await actionNamed(editor, 'send')[0].props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(submitted.length, 1, '提交没有调到宿主命令')
  assert.equal(submitted[0].sessionId, 'session-api')
  assert.match(submitted[0].line, /^\/edit-message \{/u)
  assert.deepEqual(JSON.parse(submitted[0].line.slice('/edit-message '.length)), { messageId: 'm-8', text: '新问法' })
  // 提交成功后草稿收起，并且版本视图回到最新（不该停在旧版上）。
  assert.equal(store.getSnapshot(), null, '提交成功后没有关掉编辑态')
  assert.equal(views.getSnapshot(), null, '提交成功后没有把版本视图回到最新')
  // 注入面的动词能切版本：写进会话级 store，供其它行一起换算。
  face.showSessionVersion(8, 1, '回看第 1 版')
  assert.deepEqual(views.getSnapshot(), { at: 8, version: 1, reason: '回看第 1 版' })
  // 看旧版要挡住宿主输入框（走官方 ctx.conversation.blocks），回到最新就撤销。
  const blocked = blocks.filter((entry) => entry.sessionId === 'session-api')
  assert.deepEqual(blocked.at(-1), { sessionId: 'session-api', block: { reason: '回看第 1 版' } },
    '看旧版时没有通过宿主接口挡住发送')
  face.showSessionVersion(8, 2, '')
  assert.deepEqual(blocks.filter((entry) => entry.sessionId === 'session-api').at(-1),
    { sessionId: 'session-api', block: undefined }, '回到最新版后没有撤销阻挡')
})

test('样式随登记写入，只引用宿主变量并按官方口径摆尺寸', () => {
  assert.ok(appended.length >= 1, '登记时没有安装插件样式')
  const css = appended.map((node) => node.textContent).join('\n')
  assert.match(css, /var\(--dsw-alias-/u, '样式要引用宿主主题变量')
  assert.ok(!/#(?:[0-9a-fA-F]{3,8})\b|rgba?\(/u.test(css), '插件样式不写死颜色')
  // 官方行动条的尺寸口径：28px 方块按钮、15px 字形、次级字号与 tertiary 墨都跟字号轴联动。
  assert.match(css, /--dsh-content-font-delta/u, '按钮尺寸要随宿主内容字号轴联动')
  assert.match(css, /--dsh-content-font-size-secondary/u, '时钟与计数要用宿主的次级内容字号')
  assert.match(css, /--dsw-radius-sm/u, '圆角要用宿主官方圆角刻度')
  // 官方行为：较早的消息悬停或聚焦才显出操作条。
  assert.match(css, /\[data-chat-flow-kind='user'\]/u, '要照抄官方按对话行类型显隐操作条的规则')
  assert.match(css, /:focus-within \.dshsession-actions/u, '键盘聚焦也要显出操作条')
})
