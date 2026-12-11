/**
 * 浏览器半区的渲染与流程检查：把编译好的 `lib/client.js` 当经典脚本执行，
 * 用替身 react、替身宿主官方件、替身宿主座位上下文，再加一个**按宿主口径行事的发送框替身**，
 * 把用户行与"编辑走发送框"这条流程真跑一遍。
 *
 * 这一层是前几轮事故的补漏：
 * - 组件读了一个不存在的注入属性（`props.face`）→ 整类用户气泡消失；
 * - 固定名 hooks 的调用漏了 selector（`useDraft()`）→ 同样的消失，只在浏览器里暴露。
 * 所以替身必须**照宿主的挑剔程度**来：少参数就当场抛，别把问题留给浏览器。
 * 发送框替身照 `SessionInput` 的公开契约实现：`setDraft` 同步推进 `draftRev` 并发布读数，
 * `beginCommand` 认 CAS 与相位（facade.ts:602-623），提交机在芯片消失时把相位退回 plain
 * （machine.ts:99-104）——插件那枚芯片接不上就该看得见。
 *
 * 属性来源核对：packages/client/ui-chat/src/client/chat/AssistantNodeView.tsx:20（平铺取用）、
 * packages/client/ui-slots/src/client/index.ts:601-625（hooks 舱绑定成 use<名字>）、
 * packages/client/ui-renderer/src/client/bind.ts:20-25（固定名源的 selector 必填）、
 * packages/client/ui-conversation/src/client/contract/input.ts:185-238（发送框控制面）。
 *
 * 跑法：`pnpm test`（先 build 再 node --test）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { fileURLToPath } from 'node:url'

// ---- 替身：宿主页面提供的模块表与 React ------------------------------------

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
    /** 弹窗的 footer 用 React.Fragment 拼两个按钮：给一个能当节点类型认的替身。 */
    Fragment: function Fragment() {
      return null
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
/** 宿主 Modal 被调用时收到的属性：弹窗那一半的断言全靠它。 */
const modalProps = []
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
  IconCloseOutlineRegular: function IconCloseOutlineRegular() {
    return null
  },
  IconPlusOutlineMedium: function IconPlusOutlineMedium() {
    return null
  },
  IconTrashOutlineRegular: function IconTrashOutlineRegular() {
    return null
  },
  IconCopyOutlineRegular: function IconCopyOutlineRegular() {
    return null
  },
  IconEditOutlineRegular: function IconEditOutlineRegular() {
    return null
  },
  // 设置页那一节用的宿主官方件（台账形态：搜索框 + 两颗 Menu 下拉 + 官方字形）。
  // 这里只列浏览器半区**真的解构了**的几件：多写一件用不到的替身，就会掩盖"少要了一件"的错。
  Input: function Input() {
    return null
  },
  IconArchiveOutlineRegular: function IconArchiveOutlineRegular() {
    return null
  },
  IconSearchOutlineRegular: function IconSearchOutlineRegular() {
    return null
  },
  /** 复刻形态改用宿主的 Menu 当筛选下拉，caret 用官方 chevron-down。 */
  Menu: function Menu() {
    return null
  },
  IconChevronDownOutlineRegular: function IconChevronDownOutlineRegular() {
    return null
  },
  FileTypeIcon: function FileTypeIcon() {
    return null
  },
  fileExtension: (path) => {
    const dot = String(path).lastIndexOf('.')
    return dot > 0 ? String(path).slice(dot + 1) : ''
  },
  fileSizeText: (bytes) => `${String(bytes)} B`,
  Modal: function Modal(props, children) {
    modalProps.push({ props: props ?? {}, children: children === undefined ? [] : [children].flat(Infinity).filter(Boolean) })
    return { type: 'modal', props: props ?? {}, children: children === undefined ? [] : [children].flat(Infinity).filter(Boolean) }
  },
  Tooltip: function Tooltip() {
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
// ---- 宿主"用户选文件"那条路的替身（发送框的附件栏 intake）-----------------------
// 客户端把图片字节交给宿主发送框里那个隐藏 `input[type=file]` 并派发 `change`，宿主的
// `addFiles` → `createDrafts` 会同步造出草稿附件 id 并发布读数（`apply.ts:510-546`）。
// 这里照同一形状替身：`change` 一到就把文件收进 `rails`，并往发送框替身里加一个 draft-<n>。
const rails = []
const railInput = {
  files: null,
  dispatchEvent() {
    for (const file of Array.from(this.files ?? [])) {
      rails.push({ name: file.name, size: file.size, type: file.type })
      sessionInput.addAttachments([`draft-${String(rails.length)}`])
    }
    this.files = null
    return true
  },
}
/** Node 环境没有 DataTransfer：给一个够用的替身（items.add 收进 files）。 */
class FakeDataTransfer {
  constructor() {
    this.list = []
    this.items = { add: (file) => { this.list.push(file) } }
  }
  get files() {
    return this.list
  }
  set files(value) {
    this.list = Array.from(value ?? [])
  }
}
globalThis.DataTransfer = FakeDataTransfer
// ---- 本插件那条只读附件路由的替身（宿主半区在浏览器里的对端）------------------
// 客户端取已入库文件的字节走的是 fetch('session-expand/attachment?id=…&name=…&bytes=…')。
// 这里照同一形状替身：fileBytes 里登记过的答 200 并把字节交回来（故意给成一个大 buffer 上的
// 视图，好验插件确实截出了正确那一段，不会带上多余尾部），其余答 403 —— 界面那边就当
// 「没搬成」：那一排上看得见，而且仍会从替换记录里原样带上。
const fetches = []
const fileBytes = new Map()
/**
 * 宿主半区那条删除路由的替身。默认答"删成了"；每条测试自己改 `deleteReply`：
 * 改成 `{ok:false, code:'…'}` 验拒绝，改成 `failure:'transport'` 验断线，
 * 改成 `notJson` 验回来的不是 JSON（旧宿主半区还没重启到新版本时就是这种）。
 */
let deleteReply = { ok: true }
/** 连续几次删除要答不一样的时候用这个：队列里有的先按队列答，没有就用 deleteReply。 */
const deleteQueue = []
/** 此刻这个窗口正看着哪条会话：空串表示读不到（宿主还没挂上会话区）。 */
let mountedSession = 'session-mounted'
/** 宿主的归档动词此刻是否拒绝（用来验"连归档都没成"那一条）。 */
let archiveFails = false
/** 宿主的 startSession 当场拒绝（没有可用工作区那一类）时用它。 */
let startSessionFails = false
const deleteCalls = []
/**
 * 宿主半区那条编辑写路由的替身。默认答"改成了"，回执只有三个序号、没有句子（那边只回码，
 * 话在插件字典里按当前界面语言说）。每条测试自己改 `editReply`：改成 `{ok:false, code:…}`
 * 验拒绝，改成 `failure:'transport'` 验断线，改成 `notJson` 验回来的不是 JSON（旧宿主半区
 * 还没重启到新版本时就是这种）。`editQueue` 给连续几次不一样的答复。
 */
let editReply = { ok: true, seq: 9, replacedSeq: 3, rolledBack: 2 }
const editQueue = []
/** 每次提交真正 POST 出去的东西：`body.args` 就是当年送进命令行的那一段 JSON 文本。 */
const editPosts = []
/** 宿主 `/` 指令面的替身：注册了哪几行贡献，测试按名字取。 */
const contributions = new Map()

globalThis.fetch = async (input, init) => {
  const url = String(input)
  fetches.push(url)
  const parsed = new URL(url, 'http://localhost')
  if (parsed.pathname === '/session-expand/edit') {
    const reply = editQueue.length > 0 ? editQueue.shift() : editReply
    editPosts.push({ url, method: String(init?.method ?? ''), body: JSON.parse(String(init?.body ?? '{}')) })
    if (reply.failure === 'transport') throw new TypeError('failed to fetch')
    if (reply.notJson === true) return { ok: false, status: 404, json: async () => null }
    return {
      ok: reply.ok === true,
      status: reply.ok === true ? 200 : 400,
      json: async () => reply,
    }
  }
  if (parsed.pathname === '/session-expand/delete') {

    deleteCalls.push({ url, method: String(init?.method ?? ''), body: JSON.parse(String(init?.body ?? '{}')) })
    const reply = deleteQueue.length > 0 ? deleteQueue.shift() : deleteReply
    if (reply.failure === 'transport') throw new TypeError('failed to fetch')
    if (reply.notJson === true) return { ok: false, status: 404, json: async () => null }
    return {
      ok: reply.ok === true,
      status: reply.ok === true ? 200 : 403,
      json: async () => reply,
    }
  }
  const params = parsed.searchParams
  const data = fileBytes.get(params.get('id') ?? '')
  if (data === undefined) {
    return { ok: false, status: 403, arrayBuffer: async () => new ArrayBuffer(0) }
  }
  const padded = new Uint8Array(data.byteLength + 4)
  padded.set(data, 2)
  return { ok: true, status: 200, arrayBuffer: async () => padded.subarray(2, 2 + data.byteLength) }
}

/** 按「标记 + 会话 id」索引会话级规则元素，模拟宿主 document.head 上的查询。 */
const styleElements = new Map()
globalThis.document = {
  createElement: () => {
    const el = {
      setAttribute(name, value) {
        if (typeof name === 'string' && name.startsWith('data-dshsession-')) {
          styleElements.set(`${name}#${String(value)}`, el)
        }
      },
      textContent: '',
      remove() {
        for (const [key, value] of [...styleElements.entries()]) {
          if (value === el) styleElements.delete(key)
        }
      },
    }
    return el
  },
  querySelector(selector) {
    const text = String(selector)
    // 会话区根：客户端拿它当查找范围，这里让它落到"退回整页"那条分支
    if (text.startsWith('[data-conversation-session=')) return null
    // 会话区根上的身份钩子：插件靠它认「此刻正看着哪条」，值由下面这个开关点
    if (text === '[data-conversation-session]') {
      return mountedSession === '' ? null : { getAttribute: () => mountedSession }
    }
    if (text.includes('input[type="file"]')) return railInput
    return null
  },
  head: {
    appendChild(node) {
      appended.push(node)
    },
    querySelector(selector) {
      const hit = /style\[(data-dshsession-[a-z]+)="([^"]*)"\]/u.exec(String(selector))
      return hit === null ? null : (styleElements.get(`${hit[1]}#${hit[2] ?? ''}`) ?? null)
    },
    querySelectorAll(selector) {
      const text = String(selector)
      const wanted = ['data-dshsession-style'].filter((marker) => text.includes(marker))
      if (wanted.length === 0) return []
      return [...styleElements.entries()]
        .filter(([key]) => wanted.some((marker) => key.startsWith(`${marker}#`)))
        .map(([, value]) => value)
    },
  },
}
/** 本会话当前的隐藏规则文本（切版本时会被就地改写，不会越积越多）。 */
const hideCss = () => styleElements.get('data-dshsession-style#session-render-test')?.textContent ?? ''

// ---- 宿主发送框的替身（照 SessionInput / InputState 的公开契约来） ----------

/**
 * 发送框的内部模型：一串片段。文本片段就是字；芯片片段在 **detect 坐标**里只占一格
 * （editor/projection.ts:3-4「every chip counts as one U+FFFC」），在**剪贴板坐标**里
 * 展开成自己的 clipboardText（contract/input.ts:320「chips expanded to their clipboard form」）。
 * 两套坐标必须分开算，否则插芯片的位置就会错格。
 */
const CHIP_MARK = '￼'
let stubDoc = [{ kind: 'text', text: '' }]
const detectText = () => stubDoc.map((piece) => (piece.kind === 'chip' ? CHIP_MARK : piece.text)).join('')
const clipboardText = () => stubDoc.map((piece) => (piece.kind === 'chip' ? piece.clipboardText : piece.text)).join('')
/** 此刻贴在发送框里的引用芯片（`InputState.occurrences` 口径：只投影芯片节点；命令芯片算 claim，文本引用不算芯片）。 */
function stubOccurrences() {
  const found = []
  let at = 0
  for (const piece of stubDoc) {
    if (piece.kind === 'text') {
      at += piece.text.length
      continue
    }
    if (piece.source !== undefined && piece.source !== 'command') {
      found.push({
        source: piece.source,
        ref: piece.ref,
        label: piece.label,
        ...(piece.appearance === undefined ? {} : { appearance: piece.appearance }),
        clipboardText: piece.clipboardText,
        offset: at,
        length: piece.clipboardText.length,
      })
    }
    at += piece.clipboardText.length
  }
  return found
}
/** 测试断言用的芯片清单：位置、显示名、类型。 */
const stubChips = () => stubOccurrences().map(
  ({ offset, length, label, appearance, ref, source }) => ({ offset, length, label, appearance, ref, source }),
)
/** 在 detect 坐标的给定刻度处切开片段（芯片是一整块，切不开就返回 undefined）。 */
function splitDetect(pieces, offset) {
  const out = []
  let at = 0
  for (const piece of pieces) {
    const width = piece.kind === 'chip' ? 1 : piece.text.length
    if (offset > at && offset < at + width) {
      if (piece.kind === 'chip') return undefined
      const cut = offset - at
      out.push({ kind: 'text', text: piece.text.slice(0, cut) }, { kind: 'text', text: piece.text.slice(cut) })
    } else {
      out.push(piece)
    }
    at += width
  }
  return out
}
/**
 * 按 detect 坐标把一段区间换成给定片段：先在两个刻度上切开，再丢掉落在区间里的片段。
 * 区间里混着现成的芯片就换不动（宿主同样只切文本），零宽区间就是纯插入（末尾也算）。
 */
function replaceDetectSpan(start, end, nodes) {
  const cutStart = splitDetect(stubDoc, start)
  if (cutStart === undefined) return undefined
  const pieces = splitDetect(cutStart, end)
  if (pieces === undefined) return undefined
  const kept = []
  let placed = false
  let at = 0
  for (const piece of pieces) {
    const width = piece.kind === 'chip' ? 1 : piece.text.length
    const from = at
    at += width
    if (from >= start && at <= end) {
      if (piece.kind === 'chip') return undefined
      continue
    }
    if (at > start && from < end) return undefined
    if (!placed && from >= end) {
      kept.push(...nodes)
      placed = true
    }
    kept.push(piece)
  }
  if (!placed) kept.push(...nodes)
  return kept
}

/** 一个会话的发送框：正文（剪贴板文本）、附件、修订号、相位、此刻的认领。 */
const composerStub = () => ({
  draft: '',
  attachmentIds: [],
  draftRev: 0,
  phase: 'plain',
  claim: undefined,
  occurrences: [],
})
let composer = composerStub()
/** 发送框替身被调用过的每一笔：setDraft / beginCommand / insertReference / addAttachments / focus / notify。 */
const composerCalls = []
/** 宿主此刻认的活认领（含 submit 闭包）：由 beginCommand 或 requestDraftInitialization 放进来的那份。 */
let liveClaim = undefined
/** 插件发给用户的提示（宿主 InputState.notices 那条路）。 */
const notices = []
const composerListeners = new Set()
/** 让 canInsertReferences / insertReference 故意不受理（发送框被挡、门面拒收那两种情况）。 */
let refsBlocked = false

/** 把片段模型同步成宿主那份读数；`bump` 表示这是一笔会推进 draftRev 的编辑。 */
function syncComposer(bump) {
  if (bump) composer.draftRev += 1
  composer.draft = clipboardText()
  composer.occurrences = stubOccurrences()
  publishComposer()
}
/** 文档回到只有空文本（换会话、发送成功都从这份开始）。 */
function resetComposerDoc() {
  stubDoc = [{ kind: 'text', text: '' }]
}

/** 当前这份发送框读数（订阅者必须在**通知之前**就看到新值，宿主也是这么做的）。 */
let composerSnapshot = { draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [] }
function publishComposer() {
  composerSnapshot = {
    draft: composer.draft,
    attachmentIds: [...composer.attachmentIds],
    draftRev: composer.draftRev,
    phase: composer.phase,
    ...(liveClaim === undefined ? {} : { claim: { name: liveClaim.name, token: liveClaim.token } }),
    occurrences: composer.occurrences,
  }
  for (const listener of [...composerListeners]) listener()
}
const composerState = () => composerSnapshot

/** 宿主 setDraft 的实际效果：正文换成**纯文本**（芯片一起抹掉）、修订号 +1、同步发布（facade.ts:272 → runtime.ts:222-226 → 252-255 → 770-773）。 */
function stubSetDraft(text) {
  composerCalls.push({ kind: 'setDraft', text })
  const bump = text !== composer.draft
  // 整段替换会把行首那枚命令芯片一起换掉，于是提交机的 followCommand 把相位从 claimed
  // 退回 plain（machine.ts:99-104）；行内引用芯片同理（contract/input.ts:194-195）。
  stubDoc = [{ kind: 'text', text }]
  liveClaim = undefined
  composer.phase = 'plain'
  syncComposer(bump)
}

const sessionInput = {
  setDraft: (text) => {
    stubSetDraft(text)
  },
  beginCommand: (claim, span) => {
    composerCalls.push({ kind: 'beginCommand', claim, span })
    if (rejectBegin) return false
    // 门槛照宿主 facade.ts:611-623：相位、CAS、行首只能有空白（比对的是 detectText）。
    if (composer.phase !== 'plain' && composer.phase !== 'claimed') return false
    if (span.draftRev !== composer.draftRev) return false
    const detect = detectText()
    if (detect.slice(0, span.start).trim() !== '') return false
    if (detect.slice(span.start, span.end) !== claim.token.trimEnd()) return false
    const replaced = replaceDetectSpan(span.start, span.end, [
      { kind: 'chip', source: 'command', clipboardText: claim.token.trimEnd() },
    ])
    if (replaced === undefined) return false
    stubDoc = replaced
    liveClaim = claim
    composer.phase = 'claimed'
    syncComposer(true)
    return true
  },
  /**
   * 宿主把一段 detect 区间换成一枚引用芯片（contract/input.ts:181，门槛 facade.ts:633-638）：
   * 相位只许 plain/claimed、span.draftRev 必须等于当前 rev；芯片后面不是空格就补一个空格
   * （editor/runtime.ts:315-324）。
   */
  insertReference: (ref, span) => {
    composerCalls.push({ kind: 'insertReference', ref, span })
    if (refsBlocked) return false
    if (composer.phase !== 'plain' && composer.phase !== 'claimed') return false
    if (span.draftRev !== composer.draftRev) return false
    const detect = detectText()
    if (span.start < 0 || span.end > detect.length || span.start > span.end) return false
    const nodes = [{
      kind: 'chip',
      source: ref.source,
      ref: ref.ref,
      label: ref.label,
      appearance: ref.appearance,
      clipboardText: ref.clipboardText,
    }]
    if (detect.slice(span.end, span.end + 1) !== ' ') nodes.push({ kind: 'text', text: ' ' })
    const replaced = replaceDetectSpan(span.start, span.end, nodes)
    if (replaced === undefined) return false
    stubDoc = replaced
    syncComposer(true)
    return true
  },
  canInsertReferences: () => !refsBlocked
    && !['adjudicating', 'submitting', 'sending'].includes(composer.phase),
  addAttachments: (ids) => {
    composerCalls.push({ kind: 'addAttachments', ids: [...ids] })
    if (['adjudicating', 'submitting', 'sending'].includes(composer.phase)) return false
    composer.attachmentIds = [...composer.attachmentIds, ...ids]
    publishComposer()
    return true
  },
  removeAttachment: (id) => {
    composerCalls.push({ kind: 'removeAttachment', id })
    if (['adjudicating', 'submitting', 'sending'].includes(composer.phase)) return false
    const next = composer.attachmentIds.filter((candidate) => candidate !== id)
    if (next.length === composer.attachmentIds.length) return false
    composer.attachmentIds = next
    publishComposer()
    return true
  },
  focus: () => {
    composerCalls.push({ kind: 'focus' })
  },
  notify: (level, text) => {
    composerCalls.push({ kind: 'notify', level, text })
    notices.push({ level, text })
  },
  state: {
    getSnapshot: () => composerState(),
    subscribe: (listener) => {
      composerListeners.add(listener)
      return () => {
        composerListeners.delete(listener)
      }
    },
  },
}

/** 模拟用户在发送框里接着打字：文档变了、rev 推进，芯片与相位都留着（宿主编辑器就是这么干的）。 */
function stubUserEdits(detectOffset, text) {
  const replaced = replaceDetectSpan(detectOffset, detectOffset, [{ kind: 'text', text }])
  if (replaced === undefined) return false
  stubDoc = replaced
  syncComposer(true)
  return true
}
/** 让插件那条异步链（问宿主路径在不在 → 贴芯片）跑完。 */
async function settle(rounds = 10) {
  for (let index = 0; index < rounds; index += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
  }
}

/** 把发送框回到"什么都没有"：撤芯片、清正文与附件、推进修订号（宿主 commit-draft 的效果）。 */
function commitComposer() {
  composer = composerStub()
  composer.draftRev = composerState().draftRev + 1
  liveClaim = undefined
  resetComposerDoc()
  publishComposer()
}

/** 用户直接删掉那枚芯片：正文留着，相位退回 plain（machine.ts:99-104）。 */
function dropChip() {
  liveClaim = undefined
  composer.phase = 'plain'
  publishComposer()
}

/** 让 beginCommand 那一步故意失败（模拟相位不凑巧），看退化路径。 */
let rejectBegin = false

/** 直接把发送框放进某个相位（宿主的 composer 在提交事务里就这么锁草稿）。 */
function setComposerPhase(phase) {
  composer.phase = phase
  publishComposer()
}

/** 宿主在提交里时按 `requestDraftInitialization` 会返回 blocked（facade.ts:374-376）。 */
let initializationBlocked = false
/**
 * 宿主的"换正文"其实是异步落地的（要等 React 提交那一帧）。替身默认同步生效，
 * 打开这一开关就晚一个宏任务 —— 用来重现"编辑态里重复点编辑把正文开头吃掉几个字"那条真机竞态。
 */
let initializationLandsLater = false
/** 命令侧的两种失败：宿主命令自己拒绝（settle 成 error）与 RPC 层失败。测试逐条打开。 */
let commandRefusal = null
let commandTransportFailure = null

/**
 * 宿主自己的那条"把正文交给某个补全源裁决"的路：Enter 或点发送时按
 * matchEnter → claim.submit 走。测试用它模拟"在发送框里点发送"。
 */
async function hostSend(argsText, attachments = []) {
  const outcome = await liveClaim.submit(argsText, {}, attachments)
  if (outcome.kind === 'success') commitComposer()
  return outcome
}

// ---- 替身 ctx：座位、文案、命令、会话作用域、补全服务 ----------------------

const registrations = new Map()
const executed = []
/** 本插件向宿主菜单服务登记的贡献（会话「…」菜单里那一行删除）。 */
const menuRegistrations = []
/** 宿主菜单服务那条通知条被叫到的次数与文案。 */
const menuNotices = []
/** 宿主被问过哪些路径的存在性（同一会话同一条路径只该问一次）。 */
const stats = []
/** 每条路径怎么答：present / directory / absent（默认）/ unknown / throw。 */
const statAnswers = new Map()
/** 宿主官方输入框阻挡接口的替身：记下每次登记与撤销，用来断言"看旧版不许发新消息"。 */
const blocks = []
/** 本插件向宿主登记的 `/` 补全源（宿主会按 trigger+name 去重）。 */
let registeredSource = undefined
const registeredSources = []
/** 本会话的宿主命令侧认领（模拟宿主持久化草稿后重启带回 token，问我们要认领）。 */
const sources = () => {
  if (registeredSource === undefined) throw new Error('还没有登记补全源')
  return registeredSource
}

const ctx = {
  /** 宿主登记副作用，卸载时才回收：这里把回收句柄收起来，给卸载那条测试用。 */
  disposers: [],
  effect(fn) {
    const disposer = fn()
    if (typeof disposer === 'function') this.disposers.push(disposer)
  },
  runDisposers() {
    for (const dispose of this.disposers) dispose()
    this.disposers.length = 0
  },
  conversation: {
    input: {
      for: () => sessionInput,
      requestDraftInitialization(binding, options) {
        composerCalls.push({ kind: 'requestDraftInitialization', options })
        if (initializationBlocked) return 'blocked'
        const when = options.whenDraftExists ?? (options.clearPreviousDraft === true ? 'replace' : 'keep')
        const hasDraft = composerState().draft.trim() !== ''
          || composerState().attachmentIds.length > 0
          || composerState().claim !== undefined
        let outcome = 'preserved'
        let task = null
        if (when === 'replace') {
          outcome = 'applied'
          task = () => {
            stubSetDraft(options.prompt ?? '')
            if (composerState().draft.trim() === '') dropChip()
          }
        } else if (options.prompt !== undefined && !hasDraft) {
          outcome = 'applied'
          task = () => {
            stubSetDraft(options.prompt ?? '')
          }
        }
        if (task === null) return outcome
        if (initializationLandsLater !== true) {
          task()
          return outcome
        }
        // 晚一个宏任务才落进框里：这期间行首还是**上一枚活芯片**（一枚芯片在 detect 坐标里只占
        // 一格），插件要是照"行首是字面 token"去算 span 就会吃掉正文开头几个字。
        setTimeout(task, 0)
        return outcome
      },
    },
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
    /** 芯片主干的字面值，测试可调：默认英文主干，改成 `/编辑#` 就验中文界面那一条。 */
    tokenBase: '/edit#',
    /**
     * 翻译替身：默认**只回键名**（断言只看键名在不在）。要模拟"界面真的会说这句话"时往这里塞
     * 键 → 文案，`bind` 先认这一份；拒绝对案那几条就靠它把当前语言那一句喂回插件。
     */
    serve: {},
    register(ns, language, dict) {
      this.registered.push({ ns, language, keys: Object.keys(dict) })
      return () => {}
    },
    /**
     * 宿主口径：`bind(ns)` 给出一个跟着当前语言走的翻译函数。这里除 `tokenBase` 之外都回传键名
     * （断言只看键名在不在）；`tokenBase` 要给真主干，因为它是**写进草稿文本**的那一小段字。
     */
    bind: function bindLocale(ns) {
      const self = this
      return (key, params) => {
        if (key === 'tokenBase') return self.tokenBase
        const served = self.serve[key]
        if (typeof served === 'string') {
          return params === undefined ? served : `${served}:${JSON.stringify(params)}`
        }
        return params === undefined ? key : `${key}:${JSON.stringify(params)}`
      }
    },
  },
  /** 宿主的 `/` 指令面：本插件注册菜单里那一行「编辑 edit」。 */
  commandUi: {
    register: (contribution) => {
      contributions.set(contribution.name, contribution)
      return () => { contributions.delete(contribution.name) }
    },
  },
  remote: {
    commands: {

      async execute(sessionId, line, attachments) {
        executed.push({ sessionId, line, attachments })
        if (commandTransportFailure !== null) return { ok: false, error: { message: commandTransportFailure } }
        if (commandRefusal !== null) {
          return { ok: true, value: { commandId: 'cmd-1', result: { kind: 'error', text: commandRefusal } } }
        }
        return { ok: true, value: { commandId: 'cmd-1', result: { kind: 'success', text: 'ok' } } }
      },
    },
    /**
     * 宿主的路径存在性查询（api-catalog.ts:5822）。默认一律"找不到"，让每条测试自己点名
     * 哪条路径存在 —— 插件据此决定要不要贴引用芯片（判据照 ui-reference/path-presence.ts:69-79）。
     */
    workspaceFiles: {
      async stat(sessionId, path) {
        stats.push({ sessionId, path })
        const answer = statAnswers.get(path) ?? 'absent'
        if (answer === 'throw') throw new Error('workspace-file/unavailable')
        if (answer === 'present') return { ok: true, value: { path, version: 'v1', bytes: 3 } }
        if (answer === 'directory') {
          return { ok: false, error: { code: 'workspace-file/not-regular-file', message: '不是普通文件' } }
        }
        if (answer === 'unknown') {
          return { ok: false, error: { code: 'workspace-file/not-allowed', message: '问不出结论' } }
        }
        return { ok: false, error: { code: 'workspace-file/not-found', message: '没这条路径' } }
      },
    },
  },
  /**
   * 宿主会话服务替身：把 durable 图片引用换成浏览器可显示地址（真实实现由宿主缓存、
   * 随会话绑定释放）。默认一条地址都给不出，让"取不到就退回文件卡"这条路也能断言；
   * 测试往 urls 里放一条就当场能画缩略图。
   */
  uiConversation: {
    urls: new Map(),
    peekOn: false,
    imageUrlCalls: [],
    async imageUrl(sessionId, attachment) {
      this.imageUrlCalls.push({ sessionId, id: attachment?.attachmentId })
      const url = this.urls.get(attachment?.attachmentId)
      if (url === undefined) throw new Error('attachment/not-readable')
      return url
    },
    peekImageUrl(sessionId, attachment) {
      return this.peekOn ? this.urls.get(attachment?.attachmentId)
        : undefined
    },
  },
  /** 会话绑定：发送框控制面与作用域都从这里取（本测试只用一条会话的替身）。 */
  sessions: {
    bind: true,
    /** 哪些 durable id 读得出字节；默认一个都不给（"取不回就不退化作图"那条路也要测）。 */
    readable: new Map(),
    /**
     * 每条会话的投影读数（按会话 id 存，键是读数键 `sessionEdit`）：不在 React 里的那次现取
     * 走的就是 `session.projections.faceOf(key).getSnapshot()`（宿主写法见
     * api/session-controller/src/client/sessions/directories.ts:39）。菜单里那行 `/edit` 靠它认
     * 「最后一条提问是哪条」，测试改这一份就能改那一行的开合与点击结果。
     */
    views: new Map(),
    /** 删完成功后该被叫去重新拉一次清单（宿主公开的 `ISessions.refresh`）。这里数一下被叫了几次。 */
    refreshes: 0,
    async refresh() {
      this.refreshes += 1
    },
    /**
     * 宿主那份会话清单 store 的替身（设置页那一节的数据源）：`ids` / `byId` / `phase`
     * 可写，写了就通知订阅者。面板只读这一份，不该自己去 remote 拉第二份。
     */
    list: {
      value: { ids: [], byId: {}, phase: 'ready' },
      listeners: new Set(),
      getSnapshot() {
        return this.value
      },
      subscribe(listener) {
        this.listeners.add(listener)
        return () => this.listeners.delete(listener)
      },
      publish(next) {
        this.value = next
        for (const listener of [...this.listeners]) listener()
      },
    },
    binding(id) {
      if (!this.bind) return undefined
      const readable = this.readable
      const views = this.views
      const sessionKey = String(id ?? '')
      return {
        ctx: {},
        eventSource: { getSnapshot: () => ({ entries: [] }) },
        session: {
          async readAttachment(ref) {
            const data = readable.get(String(ref?.attachmentId ?? ''))
            return data === undefined
              ? { ok: false, error: { code: 'session/attachment-invalid' } }
              : { ok: true, value: { attachment: ref, data } }
          },
          projections: {
            faceOf: (key) => ({ getSnapshot: () => views.get(`${sessionKey}#${key}`) }),
          },
        },
      }
    },
  },
  /** 宿主的补全服务：本插件只用到 registerSource（登记 `/` 源）。 */
  inputTriggers: {
    registerSource(source) {
      registeredSources.push(source)
      registeredSource = source
      return () => {
        if (registeredSource === source) registeredSource = undefined
        const at = registeredSources.indexOf(source)
        if (at >= 0) registeredSources.splice(at, 1)
      }
    },
  },
  /**
   * 宿主那份「点一个明确对象」的菜单服务（会话「…」菜单就是它）。替身只留本插件用到的两面：
   * 登记面 `register`（返回只摘掉自己那份的 disposer，照宿主口径）与通知条 `notify`。
   */
  contextMenus: {
    register(contribution) {
      menuRegistrations.push(contribution)
      return () => {
        const at = menuRegistrations.indexOf(contribution)
        if (at >= 0) menuRegistrations.splice(at, 1)
      }
    },
    notify(text, success) {
      menuNotices.push({ text, success })
    },
  },
  /**
   * 宿主的会话界面服务：「先归档，再试一次删」那步只用它公开的归档动词。
   * `archiveFails` 打开时照宿主那样拒（停不下正在跑的活就是这一类）。
   */
  archives: [],
  /** 面板上「打开」点名的会话（宿主公开动词 openSession 的现场记录）。 */
  opened: [],
  /** 取消归档被点名的会话。 */
  unarchives: [],
  /** 宿主那份 workspace store 的替身：面板从这一份读归档集与工作目录名（软取 `ctx.get('workspaces')`）。 */
  workspaceArchived: [],
  workspaceItems: [],
  /** 面板订阅归档集时登记下来的监听（软取的那路）。 */
  workspaceListeners: [],
  /** 软取服务：本插件只用 `ctx.get('workspaces')` 这一项，别的都回 undefined。 */
  get(name) {
    if (name !== 'workspaces') return undefined
    return {
      list: {
        getSnapshot: () => ({
          archivedSessionIds: ctx.workspaceArchived,
          items: ctx.workspaceItems,
        }),
        subscribe(listener) {
          ctx.workspaceListeners.push(listener)
          return () => {
            const at = ctx.workspaceListeners.indexOf(listener)
            if (at >= 0) ctx.workspaceListeners.splice(at, 1)
          }
        },
      },
    }
  },
  /** 宿主「新会话」动词被叫过几次。 */
  started: [],
  /** 这些会话被要求归档时照宿主那样拒：`rpcError.code = workspace/session-active`，
   *  并在 `details.activity` 里点名将被停的活（形状照 packages/api/workspace-controller/src/types.ts:38-46）。 */
  activeIds: [],
  /** 归档被拒时要交回的活动清单（测"框里列出将被停的活"那一条用）。 */
  activityFor: [
    { kind: 'turn' },
    { kind: 'subagent', items: [{ id: 'a' }, { id: 'b' }] },
    { kind: 'job', items: [{ id: 'j' }] },
    { kind: 'schedule', items: [{ id: 's' }] },
    { kind: 'probe', items: [{ id: 'p' }] },
  ],
  uiWorkspace: {
    async archiveSession(sessionId, options) {
      ctx.archives.push({ sessionId, stopActivity: options?.stopActivity === true })
      if (ctx.activeIds.includes(sessionId) && options?.stopActivity !== true) {
        const error = new Error('workspace session archive failed: workspace/session-active: active')
        error.rpcError = {
          code: 'workspace/session-active',
          message: 'active',
          details: { sessionId, activity: ctx.activityFor },
        }
        throw error
      }
      if (archiveFails) throw new Error('workspace/session-active')
    },
    async unarchiveSession(sessionId) {
      ctx.unarchives.push(sessionId)
      if (archiveFails) throw new Error('workspace/session-active')
    },
    openSession(sessionId) {
      ctx.opened.push(sessionId)
    },
    // 宿主那颗「新会话」按钮走的同一个公开动词；删掉正看着的那条之后该跳的就是它。
    startSession() {
      ctx.started.push(1)
      if (startSessionFails) throw new Error('draft.workspaceRequired')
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

await import(pathToFileURL(fileURLToPath(new URL('../lib/client.js', import.meta.url))).href)

assert.ok(captured !== undefined, 'lib/client.js 没有向宿主模块表注册')
assert.equal(captured.id, '@jie2gg/dsh-plugin-session-expand')
const plugin = captured.factory((specifier) => {
  const hit = modules[specifier]
  if (hit === undefined) throw new Error(`unexpected require: ${specifier}`)
  return hit
})
// 会话作用域（sessions）、发送框控制面（conversation）、补全通道（inputTriggers），
// 还有查路径在不在的 workspaceFiles 都要显式声明。
assert.deepEqual([...plugin.inject].sort(),
  ['commandUi', 'contextMenus', 'conversation', 'inputTriggers', 'locale', 'remote', 'remote.commands',
    'remote.workspaceFiles', 'sessions', 'slots', 'uiConversation', 'uiWorkspace'],
  '用到的宿主服务都要显式声明：少一项 cordis 会在装配期直接抛，不会静默少功能')

plugin.apply(ctx)

const userSeat = registrations.get('conversation.chat.node#user')
const cancelSeat = registrations.get('conversation.input.right#session-expand.cancel')
const dockSeat = registrations.get('conversation.input.dock#session-expand.attachments')
/** 删除那一行的图标与确认框：图标挂在宿主的 keyed 图标槽上，确认框挂在整帧浮层座位上。 */
const deleteSeat = registrations.get('shell.overlay#session-expand.delete-dialog')
const deleteIconSeat = registrations.get('contextMenu.icon#session-expand.delete')
/** 设置页里那一节「会话管理」：坐在宿主设置壳的 settings.section 上，id 就是它的导航键。 */
const mgmtSeat = registrations.get('settings.section#session-expand.sessions')
/** 这一节在设置导航里那枚字形：挂在宿主的 keyed 图标槽上，id 必须等于节的 id。 */
const mgmtIconSeat = registrations.get('settings.section.icon#session-expand.sessions')
assert.ok(userSeat !== undefined, `没有登记用户消息行座位，已登记：${[...registrations.keys()].join(', ')}`)
assert.ok(cancelSeat !== undefined, `没有登记发送框里的取消按钮：${[...registrations.keys()].join(', ')}`)
assert.ok(dockSeat !== undefined, `没有登记发送框上方的附件联动清单：${[...registrations.keys()].join(', ')}`)
assert.ok(deleteSeat !== undefined, `没有登记删除确认弹窗：${[...registrations.keys()].join(', ')}`)
assert.ok(deleteIconSeat !== undefined, `没有把删除那行的图标挂上宿主的 keyed 图标槽：${[...registrations.keys()].join(', ')}`)
assert.ok(mgmtSeat !== undefined, `没有登记设置页里那一节会话管理：${[...registrations.keys()].join(', ')}`)
assert.ok(mgmtIconSeat !== undefined, `没有给设置页那一节挂官方字形：${[...registrations.keys()].join(', ')}`)
// 宿主给这一格的读数只有 size / active：插件只把官方图标摆正，尺寸跟着宿主那一格走。
const drawnIcon = mgmtIconSeat.Component({ size: 16, active: true })
assert.equal(drawnIcon.type, PRIMITIVES.IconArchiveOutlineRegular,
  '那一行的图标要用宿主官方那枚归档图标，插件不自己画一笔')
assert.equal(drawnIcon.props.size, 16, '图标尺寸听宿主那一格给的')
assert.equal(mgmtIconSeat.Component({ size: 0, active: false }).props.size, 16,
  '宿主给了个不像的尺寸就退回 16，不把 0 画成一个点')
assert.equal(registrations.size, 7, `座位登记应只有这七处，实为 ${String(registrations.size)} 处`)
// 这一节只走宿主公开的登记面：id 在本插件命名空间里、导航名是可重读的 thunk（换语言要跟着换字）。
assert.equal(mgmtSeat.options.name, 'settings.section', '设置页那一节必须坐在宿主声明的 settings.section 上')
assert.equal(mgmtSeat.options.order, 12, '导航位置排在"模型"之后、"插件"之前，不与内置条目抢位')
assert.equal(mgmtSeat.options.locale, 'session', '这一节的文案走本插件的语言命名空间')
assert.equal(typeof mgmtSeat.options.label, 'function', '导航名得是 thunk，宿主换语言时才重读得到')
assert.equal(mgmtSeat.options.label(), 'mgmtNav', '导航名取自字典里"会话管理"那一条')
assert.equal(deleteIconSeat.Component, PRIMITIVES.IconTrashOutlineRegular, '图标要用宿主官方那枚垃圾桶，不自己画')
assert.equal(registeredSources.length, 1, '应当向宿主登记且只登记一个 `/` 补全源')
assert.equal(menuRegistrations.length, 1, '会话菜单里只该由本插件加一行删除')

/** 注入面的真身从这里取：宿主按会话调 faceFor，测试也照这个方式调。 */
const faceFor = userSeat.options.inject
const faceCache = new Map()
function faceOf(sessionId) {
  const face = faceFor(sessionId)
  faceCache.set(sessionId, face)
  return face
}

/** 行里可点的东西：原生按钮（图标行动条）与宿主官方 Button（取消按钮、弹窗按钮）。 */
const actionable = (tree) => find(tree, (node) => node.type === 'button' || node.type === PRIMITIVES.Button)
const actionNamed = (tree, name) => find(tree, (node) => node.props?.['data-dshsession-action'] === name)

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

/**
 * 按宿主的方式把这一会话的三个可观察源绑成 use<名字>(selector)，并把平铺动词一并给出。
 * 真实场景里这三件事都是宿主做的（ui-slots/src/client/index.ts:601-625）。
 */
function faceProps(sessionId) {
  const face = faceOf(sessionId)
  return {
    useEditMode: boundSource(() => face.hooks.editMode.getSnapshot()),
    useEditView: boundSource(() => face.hooks.editView.getSnapshot()),
    armSessionEdit: face.armSessionEdit,
    cancelSessionEdit: face.cancelSessionEdit,
    showSessionVersion: face.showSessionVersion,
    toggleSessionAttachment: face.toggleSessionAttachment,
    attachmentImageUrl: face.attachmentImageUrl,
    peekAttachmentImageUrl: face.peekAttachmentImageUrl,
    __face: face,
  }
}

/** 宿主给一个 keyed 座位组件的属性：owner + 标准 + 注入面平铺成员。 */
function rowProps(overrides = {}) {
  // 行渲染类测试都用默认那条会话；流程测试传自己的 sessionId，避免互相串状态。
  const rowSession = typeof overrides.sessionId === 'string' ? overrides.sessionId : 'session-render-test'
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
    sessionId: rowSession,
    loadImage: async () => 'data:',
    useProjection: () => PROJECTION,
    renderSlotChain: () => null,
    renderFactorySlot: (name, props) => ({ type: 'factory', props: { name, ...props }, children: [] }),
    ...faceProps(rowSession),
    // 行渲染类测试默认把这两个动词拦下来当记录器，不去真动发送框；
    // 流程测试要么直接用 faceOf(sessionId) 的真动词，要么在这里覆盖成真的。
    armSessionEdit: (input) => {
      opened.push(input)
    },
    showSessionVersion: (at, version, reason) => {
      stepped.push({ at, version, reason })
    },
  }
  return { ...base, ...overrides, __opened: opened, __stepped: stepped }
}

/** 取消按钮座位的组件属性（宿主给 session 座位的标准件 + 注入面）。 */
function cancelProps(sessionId, overrides = {}) {
  return { t: rowProps().t, sessionId, ...faceProps(sessionId), ...overrides }
}

/** 附件联动清单座位（conversation.input.dock）的组件属性。 */
function dockProps(sessionId, overrides = {}) {
  return { t: rowProps().t, sessionId, ...faceProps(sessionId), ...overrides }
}

/**
 * 宿主那个 Modal 会把 footer 渲在卡片里，替身却只能把它留在 props 上：
 * 断言按钮时要连 footer 一起摊平，别把"找不到按钮"当成插件没画。
 */
function flatDialog(node) {
  if (node === null || node === undefined) return node
  const extra = []
  for (const key of ['footer', 'children']) {
    const value = key === 'footer' ? node.props?.footer : undefined
    if (value !== undefined && value !== null) extra.push(value)
  }
  return { ...node, children: [...(node.children ?? []), ...extra] }
}

/** 官方 Button 替身把标签放在 children 数组里：按文案找按钮要读 textsOf，别去比 props.children。 */
function buttonLabeled(tree, label) {
  return find(tree, (node) => node.type === PRIMITIVES.Button).find((node) => textsOf(node)[0] === label)
}

/** 每条测试都用自己的一份发送框与会话 id，避免上一份备份、订阅、认领串到下一条。 */
let sessionSeed = 0
function freshSession(label) {
  sessionSeed += 1
  composer = composerStub()
  liveClaim = undefined
  composerCalls.length = 0
  notices.length = 0
  editPosts.length = 0
  stats.length = 0
  statAnswers.clear()
  ctx.uiConversation.urls.clear()
  ctx.uiConversation.peekOn = false
  ctx.uiConversation.imageUrlCalls.length = 0
  rails.length = 0
  ctx.sessions.readable.clear()
  fetches.length = 0
  fileBytes.clear()
  // 删除这条路的替身也回到"没点过、一次都没问、删得成"的起点。
  deleteReply = { ok: true }
  deleteQueue.length = 0
  archiveFails = false
  startSessionFails = false
  mountedSession = 'session-mounted'
  ctx.archives.length = 0
  ctx.started.length = 0
  deleteCalls.length = 0
  menuNotices.length = 0
  ctx.sessions.refreshes = 0
  // 待确认那份请求也收掉：它是整页共用的一份，上一行测试点出来的不该串到下一行。
  deleteSeat.options.inject().hooks.deleteRequest.set(null)
  refsBlocked = false
  resetComposerDoc()
  rejectBegin = false
  initializationBlocked = false
  initializationLandsLater = false
  ctx.locale.tokenBase = '/edit#'
  ctx.locale.serve = {}
  commandRefusal = null
  commandTransportFailure = null
  publishComposer()
  return `${label}-${String(sessionSeed)}`
}

/** 把发送框里此刻的"活认领"取出来（宿主提交机在 claimed 相位就是拿它执行发送的）。 */
const activeClaim = () => liveClaim

// ---- 删除会话：菜单那一行、确认框与宿主半区那条路由 -------------------------

/**
 * 宿主给一个 root 座位（`shell.overlay`）的属性：只有文案与本条目注入面平铺出来的成员，
 * 没有 sessionId —— 确认框删的是"哪一条"由菜单那一行点中的对象决定。
 */
function deleteFaceProps() {
  const face = deleteSeat.options.inject()
  return {
    t: (key, params) => `${key}${params === undefined ? '' : `:${JSON.stringify(params)}`}`,
    useDeleteRequest: (selector) => selector(face.hooks.deleteRequest.getSnapshot()),
    settleDelete: face.settleDelete,
    removeSession: face.removeSession,
    archiveThenDelete: face.archiveThenDelete,
  }
}

/** 待确认那份请求；没有就是 null。 */
const deletePending = () => deleteSeat.options.inject().hooks.deleteRequest.getSnapshot()

/** 等一轮微任务队列跑完（宿主路由那条 fetch 是异步的）。 */
const settleMicrotasks = async () => {
  for (let round = 0; round < 8; round += 1) await new Promise((resolve) => setTimeout(resolve, 0))
}

test('会话菜单里那一行：走宿主菜单服务的登记面，图标、危险色、排在归档之后都不自己来', () => {
  const contribution = menuRegistrations[0]
  assert.equal(contribution.id, 'session-expand.delete', '贡献 id 要带插件前缀，别撞宿主的')
  assert.equal(contribution.target, 'session', '这一行是加在会话「…」菜单里的')
  assert.ok(contribution.order > 600, `要排在宿主那颗「归档」（order 600）之后，实为 ${String(contribution.order)}`)
  assert.equal(typeof contribution.observe, 'function', '换界面语言时要重新裁决这一行的文字')

  const actions = contribution.resolve({ sessionId: 'session-gone-soon', displayTitle: '天空什么颜色' })
  assert.equal(actions.length, 1, '这一条贡献只加一行删除')
  const [action] = actions
  assert.equal(action?.label, 'menuDelete', '行名要走本插件字典，不写死字面词')
  assert.equal(action?.icon?.key, 'session-expand.delete', '图标要用宿主的 keyed 图标槽挂上去')
  assert.equal(action?.danger, true, '破坏性动作交给宿主打红，插件不自己调一份红')
  assert.equal(action?.separatorBefore, true, '删是最后一组动作，前面要隔开')
  assert.equal(action?.afterContent, true, '要排在宿主自己那几行之后（跟归档同一组）')

  // 点一下只是立起一次待确认：菜单一关就整个卸载，真正的框在 shell.overlay 里。
  assert.equal(deletePending(), null, '还没点就不该有待确认')
  action?.run()
  assert.deepEqual(deletePending(), {
    sessionId: 'session-gone-soon',
    displayTitle: '天空什么颜色',
    // 按下菜单那一刻就得把「正看着哪条」一起记下：删完视图会被收走，事后问来不及
    mountedSessionId: mountedSession,
  })
})

test('删除确认框：没点删除时这一座位什么都不画，画出来用的是宿主 Modal', () => {
  freshSession('se-delete-idle')
  const props = deleteFaceProps()
  assert.equal(deleteSeat.Component(props), null, '没有待确认的删除时不该渲染任何东西')

  menuRegistrations[0].resolve({ sessionId: 'session-42', displayTitle: '那条不要的会话' })[0]?.run()
  const shown = deleteSeat.Component(props)
  assert.equal(shown?.type, PRIMITIVES.Modal, '确认框要用宿主那个 Modal：遮罩、Esc、焦点归还都归它')
  const tree = flatDialog(shown)
  assert.equal(tree.props.title, 'deleteTitle')
  assert.equal(tree.props.description, 'deleteBody', '要把"删掉不能还原"讲在前面')
  assert.equal(tree.props.tone, 'warning', '这是不可逆动作，用宿主的警示语气')
  assert.equal(tree.props.closeLabel, 'deleteCancel')
  const texts = textsOf(tree)
  // 框里只有标题、正文那两句与两颗按钮：以前那行「要删掉的会话 〈名字〉」被用户当成没用的提示，
  // 已经去掉（删的是哪一条由"从哪一行开的菜单"决定，删成的通知条里也会把名字说一遍）。
  assert.ok(!texts.includes('deleteTarget') && !texts.includes('那条不要的会话'),
    `框里不该再有点名那一行，实为：${texts.join(' | ')}`)
  assert.ok(buttonLabeled(tree, 'deleteCancel') !== undefined && buttonLabeled(tree, 'deleteConfirm') !== undefined,
    '取消与删除两颗按钮都要在')
  assert.equal(buttonLabeled(tree, 'deleteCancel').props['data-modal-autofocus'], true,
    '初始焦点要放在安全的那颗（宿主的 data-modal-autofocus 口径）')
})

test('删除那一颗按下去：POST 走宿主半区那条路由，只点名会话 id', async () => {
  freshSession('se-delete-post')
  const props = deleteFaceProps()
  menuRegistrations[0].resolve({ sessionId: 'session-42', displayTitle: '那条不要的会话' })[0]?.run()
  const tree = flatDialog(deleteSeat.Component(props))
  actionNamed(tree, 'delete-confirm')[0].props.onClick()
  await settleMicrotasks()

  assert.equal(deleteCalls.length, 1, '一次确认只该问宿主半区一次')
  const [call] = deleteCalls
  assert.equal(call?.method, 'POST', '这是一次会改状态的调用，不能是 GET')
  assert.equal(new URL(call?.url ?? '', 'http://localhost').pathname, '/session-expand/delete',
    '要打到本插件自己登记的那条路由')
  assert.deepEqual(call?.body, { sessionId: 'session-42' },
    '请求体只点一个会话 id：目录、路径都不许由界面决定')
})

test('删成了：框收掉、让宿主重新拉一次会话清单、用宿主的通知条报一句', async () => {
  freshSession('se-delete-ok')
  const props = deleteFaceProps()
  menuRegistrations[0].resolve({ sessionId: 'session-42', displayTitle: '那条不要的会话' })[0]?.run()
  const tree = flatDialog(deleteSeat.Component(props))
  actionNamed(tree, 'delete-confirm')[0].props.onClick()
  await settleMicrotasks()

  assert.equal(deletePending(), null, '删成了要把待确认收掉，框跟着消失')
  assert.equal(deleteSeat.Component(props), null, '这一座位这时什么都不该画')
  assert.equal(ctx.sessions.refreshes, 1, '要用宿主公开的 refresh 让列表里的这一行走掉')
  assert.deepEqual(menuNotices.map((notice) => notice.text),
    ['deleteDone:{"name":"那条不要的会话"}'], '成功那一句要走宿主菜单服务自己的通知条')
  assert.equal(menuNotices[0]?.success, true)
})

test('宿主半区拒绝：框留着不关，也不刷新清单', async () => {
  for (const code of ['busy', 'unknown-session', 'backend-unsupported', 'location-shape', 'remove-failed']) {
    freshSession(`se-delete-${code}`)
    deleteReply = { ok: false, code, message: `technical detail for ${code}` }
    const props = deleteFaceProps()
    menuRegistrations[0].resolve({ sessionId: 'session-42', displayTitle: '那条不要的会话' })[0]?.run()
    const tree = flatDialog(deleteSeat.Component(props))
    actionNamed(tree, 'delete-confirm')[0].props.onClick()
    await settleMicrotasks()

    assert.notEqual(deletePending(), null, `${code} 这类拒绝不该把框关掉：用户还没看到原因`)
    assert.ok(deleteSeat.Component(props) !== null, `${code} 时确认框要还在场上`)
    assert.equal(ctx.sessions.refreshes, 0, `${code} 被拒之后不该去刷新会话清单`)
    assert.deepEqual(menuNotices, [], `${code} 被拒之后不该报"已删除"那条通知`)
  }
})

test('点「取消」或按 Esc 都不发请求：那条会话原样留着', () => {
  freshSession('se-delete-cancel')
  const props = deleteFaceProps()
  menuRegistrations[0].resolve({ sessionId: 'session-42', displayTitle: '那条不要的会话' })[0]?.run()
  const tree = flatDialog(deleteSeat.Component(props))
  buttonLabeled(tree, 'deleteCancel').props.onClick()
  assert.equal(deletePending(), null, '点取消要收掉待确认')
  assert.deepEqual(deleteCalls, [], '取消这一步不该碰宿主半区')

  menuRegistrations[0].resolve({ sessionId: 'session-42', displayTitle: '那条不要的会话' })[0]?.run()
  flatDialog(deleteSeat.Component(props)).props.onClose()
  assert.equal(deletePending(), null, '按 Esc 或点遮罩同样只是收起，不删')
  assert.deepEqual(deleteCalls, [], '这条路也一样不该发请求')
})

test('路由不通时也说人话：断线与回来的不是 JSON 都算没删，框留着', async () => {
  for (const broken of [{ failure: 'transport' }, { notJson: true, ok: false, status: 404 }]) {
    freshSession('se-delete-broken')
    deleteReply = broken
    const props = deleteFaceProps()
    menuRegistrations[0].resolve({ sessionId: 'session-42', displayTitle: '那条不要的会话' })[0]?.run()
    const tree = flatDialog(deleteSeat.Component(props))
    actionNamed(tree, 'delete-confirm')[0].props.onClick()
    await settleMicrotasks()

    assert.notEqual(deletePending(), null, '没连上宿主半区时不能假装删成了')
    assert.equal(ctx.sessions.refreshes, 0, '没删成就不该去刷新清单')
    assert.deepEqual(menuNotices, [], '没删成就不该报"已删除"')
  }
})

test('被「还活着」挡下之后有第二步出路：先归档（宿主公开动词、带 stopActivity），再试一次删', async () => {
  freshSession('se-archive-then-delete')
  const face = deleteSeat.options.inject()
  deleteQueue.push({ ok: true, deleted: ['session-42'], removedDirs: 1 })
  const reply = await face.archiveThenDelete({
    sessionId: 'session-42',
    displayTitle: '那条不要的会话',
    mountedSessionId: mountedSession,
  })

  assert.deepEqual(ctx.archives, [{ sessionId: 'session-42', stopActivity: true }],
    '归档要走宿主公开的 archiveSession，并带上"把还在跑的活停掉"')
  assert.equal(deleteCalls.length, 1, '归档之后要再打一次删除（这一步只重试一次）')
  assert.equal(reply.deleted, true)
  assert.deepEqual(menuNotices.map((notice) => notice.text), ['deleteDone:{"name":"那条不要的会话"}'])
})

test('归档成了但还是删不掉（这条会话仍活在这台进程里）：说的是「已归档」，不冒充「已删掉」', async () => {
  freshSession('se-archive-only')
  const face = deleteSeat.options.inject()
  deleteReply = { ok: false, code: 'session-live', liveOn: ['session-42'] }
  const reply = await face.archiveThenDelete({
    sessionId: 'session-42',
    displayTitle: '那条不要的会话',
    mountedSessionId: mountedSession,
  })

  assert.deepEqual(ctx.archives, [{ sessionId: 'session-42', stopActivity: true }])
  assert.equal(reply.deleted, false)
  assert.equal(reply.archived, true)
  assert.deepEqual(menuNotices.map((notice) => notice.text),
    ['deleteArchivedOnly:{"name":"那条不要的会话"}'],
    '这句必须点明"记录还在盘上，重启后再删"，不能说成已经删了')
  assert.ok(!menuNotices.some((notice) => String(notice.text).startsWith('deleteDone')), '没删成就不报"已删掉"')
  assert.equal(ctx.sessions.refreshes, 0, '归档由宿主自己的流发布，不该冒充删除成功去刷新')
})

test('连归档都没成：不去打第二次删除，把原因交回框里显示', async () => {
  freshSession('se-archive-failed')
  const face = deleteSeat.options.inject()
  archiveFails = true
  const reply = await face.archiveThenDelete({
    sessionId: 'session-42',
    displayTitle: '那条不要的会话',
    mountedSessionId: mountedSession,
  })

  assert.deepEqual(ctx.archives, [{ sessionId: 'session-42', stopActivity: true }], '至少试过一次')
  assert.deepEqual(deleteCalls, [], '归档都没成就不该再去删')
  assert.equal(reply.archived, false)
  assert.equal(reply.deleted, false)
  assert.match(String(reply.message), /session-active/u, '宿主拒绝归档的原因要原样带回去，由框里显示')
  assert.deepEqual(menuNotices, [], '这一步什么都没改成')
})

test('删掉的正是当前看着的那条：照宿主那颗「新会话」按钮跳过去', async () => {
  freshSession('se-jump-to-new-session')
  const face = deleteSeat.options.inject()
  deleteReply = { ok: true, deleted: ['session-mounted'], removedDirs: 1 }
  const reply = await face.removeSession({
    sessionId: 'session-mounted',
    displayTitle: '当前这条',
    mountedSessionId: mountedSession,
  })
  assert.equal(reply.ok, true)
  assert.deepEqual(ctx.started, [1], '跳就跳一次，而且只用宿主公开的 startSession 动词')
})

test('删的是别家会话：视图一步都不动（用户正在写的东西不会被顶掉）', async () => {
  freshSession('se-no-jump-for-other-session')
  const face = deleteSeat.options.inject()
  deleteReply = { ok: true, deleted: ['session-99'], removedDirs: 1 }
  await face.removeSession({ sessionId: 'session-99', displayTitle: '别家那条', mountedSessionId: mountedSession })
  assert.deepEqual(ctx.started, [], '删的不是正看着的那条，就不该替用户换视图')
  assert.equal(ctx.sessions.refreshes, 1, '清单照常刷一次，两件事分开')
})

test('正看着的是被连带删掉的子智能体：也跟着跳（判据看那份名单，不看谁是直接被点的）', async () => {
  freshSession('se-jump-for-swept-subagent')
  const face = deleteSeat.options.inject()
  deleteReply = {
    ok: true,
    deleted: ['session-mounted', 'session-parent'],
    subagents: ['session-mounted'],
    removedDirs: 2,
  }
  await face.removeSession({ sessionId: 'session-parent', displayTitle: '那条主会话', mountedSessionId: mountedSession })
  assert.deepEqual(ctx.started, [1])
})

test('读不到"正看着哪条"就一律不跳（宁可留在原地，也不乱开新会话）', async () => {
  freshSession('se-no-jump-when-unknown')
  mountedSession = ''
  const face = deleteSeat.options.inject()
  deleteReply = { ok: true, deleted: ['session-42'], removedDirs: 1 }
  await face.removeSession({ sessionId: 'session-42', displayTitle: '那条', mountedSessionId: '' })
  assert.deepEqual(ctx.started, [])
})

test('没删成不跳；宿主拒绝新建会话也只留在原地，不把已删成的事说成失败', async () => {
  freshSession('se-jump-guarded-by-outcome')
  const face = deleteSeat.options.inject()
  deleteReply = { ok: false, code: 'busy' }
  await face.removeSession({ sessionId: 'session-mounted', displayTitle: '当前这条', mountedSessionId: mountedSession })
  assert.deepEqual(ctx.started, [], '被拒就不该动人家的视图')

  freshSession('se-jump-refused-by-host')
  const face2 = deleteSeat.options.inject()
  startSessionFails = true
  deleteReply = { ok: true, deleted: ['session-mounted'], removedDirs: 1 }
  const reply2 = await face2.removeSession({
    sessionId: 'session-mounted',
    displayTitle: '当前这条',
    mountedSessionId: mountedSession,
  })
  assert.equal(reply2.ok, true, '跳转失败不能反过来说删除没成')
  assert.deepEqual(menuNotices.map((notice) => notice.text), ['deleteDone:{"name":"当前这条"}'],
    '通知照常那一句，跳转失败不另外报error')
})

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
  assert.equal(opened.length, 1, '点编辑图标没有调用注入的 armSessionEdit')
  assert.deepEqual(opened[0], { seq: 8, text: '原来的问法', rolledBack: 1, attachments: [] },
    '编辑入口只负责把这条送进宿主发送框：给序号、最新那一版正文，以及保存会退回几条')
  assert.equal(edit.props['data-dshsession-state'], undefined, '没在编辑的行不该点亮编辑按钮')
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

// ---- 编辑走宿主发送框：这一路的流程检查 -----------------------------------

test('点编辑：这条提问带着编辑芯片进了宿主的发送框', () => {
  const sessionId = freshSession('se-arm')
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '原来的问法', rolledBack: 2 })

  // 送进去的是「token + 一个分隔空格 + 正文」：芯片占了行首，正文成了参数。
  assert.equal(composerState().draft, '/edit#8 原来的问法', '发送框里的正文没按 token + 正文的形态写')
  const begin = composerCalls.find((call) => call.kind === 'beginCommand')
  assert.ok(begin !== undefined, '没有调用宿主的 beginCommand：那枚芯片贴不上')
  assert.deepEqual(begin.span, { start: 0, end: '/edit#8'.length, draftRev: composerState().draftRev - 1 },
    'CAS 要用宿主刚发布的那个修订号（setDraft 同步发布；贴成芯片后宿主又把 rev 推进一格）')
  assert.equal(begin.claim.name, 'edit', '芯片的身份要用宿主 claim 的 name')
  assert.equal(begin.claim.token, '/edit#8 ', 'token 要带参数分隔空格（宿主口径）')
  assert.equal(begin.claim.attachments, true, '不声明收附件，宿主就不把框里的图片/文件交过来')
  assert.equal(begin.claim.hint, 'claimHint:{"count":2}', '提示要说清这次会退回几条')
  // 宿主认下之后发送框就该处于 claimed 相位，编辑态是跟着这个事实走的。
  assert.equal(composerState().phase, 'claimed')
  assert.equal(composerState().claim?.name, 'edit')
  assert.deepEqual(face.hooks.editMode.getSnapshot(),
    { seq: 8, owned: [], items: [], unstaged: [], dropped: [] })
  assert.ok(composerCalls.some((call) => call.kind === 'focus'), '要把光标交回发送框，用户接着就能改')
})

test('多行正文原样进发送框（段落分隔不能被吃掉）', () => {
  const sessionId = freshSession('se-multiline')
  faceOf(sessionId).armSessionEdit({ seq: 12, text: '第一行\n第二行', rolledBack: 0 })
  assert.equal(composerState().draft, '/edit#12 第一行\n第二行')
  const begin = composerCalls.find((call) => call.kind === 'beginCommand')
  assert.equal(begin.claim.hint, 'claimHintPlain', '不知道退回几条时用不带数字的那句提示')
})

test('正在回看旧版时点编辑：先回到最新版，送进发送框的是最新那一版正文', () => {
  const sessionId = freshSession('se-latest')
  const face = faceOf(sessionId)
  // 看第 1 版（原文）时，发送框会被宿主的阻挡锁住，而且编辑替换的本来就是最新那一版。
  face.showSessionVersion(8, 1, '正在回看第 1 版')
  assert.notEqual(face.hooks.editView.getSnapshot(), null, '这一步应该还停在回看第 1 版')

  const tree = userSeat.Component(rowProps({
    sessionId,
    useProjection: () => EDITED_PROJECTION,
    useEditView: boundSource(() => face.hooks.editView.getSnapshot()),
    armSessionEdit: face.armSessionEdit,
    showSessionVersion: face.showSessionVersion,
  }))
  actionNamed(tree, 'edit')[0].props.onClick()

  assert.equal(composerState().draft, '/edit#8 改后的问法', '送进发送框的必须是最新那一版的正文')
  assert.equal(face.hooks.editView.getSnapshot(), null, '点编辑要把回看关掉，否则发送框还被挡着')
  assert.deepEqual(blocks.filter((entry) => entry.sessionId === sessionId).at(-1), { sessionId, block: undefined },
    '回看关掉后要撤掉宿主那条阻挡')
})

test('发送框里已有正文：直接换成要编辑的那条提问，不问；取消才把那份正文还回来', () => {
  const sessionId = freshSession('se-dirty')
  sessionInput.setDraft('我正要发的话')
  sessionInput.addAttachments(['att-mine'])
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '原来的问法', rolledBack: 1 })

  assert.equal(composerState().draft, '/edit#8 原来的问法', '框里那份正文被直接换成要编辑的提问')
  assert.equal(composerState().phase, 'claimed', '覆盖完当场贴上宿主的编辑芯片')
  assert.ok(composerCalls.some((call) => call.kind === 'beginCommand'), '芯片是走宿主的认领机制贴上去的')
  // 用户的正文与附件都没丢：它们进了备份，退出编辑时原样还回来。
  face.cancelSessionEdit()
  assert.equal(composerState().draft, '我正要发的话', '取消要还回用户原来那份草稿')
  assert.deepEqual(composerState().attachmentIds, ['att-mine'], '原来的附件也要还回来')
  assert.equal(composerState().phase, 'plain')
  assert.equal(composerState().claim, undefined)
  assert.equal(face.hooks.editMode.getSnapshot(), null, '编辑态要清掉')
  assert.deepEqual(editPosts, [], '取消不该送出任何编辑请求')
})

test('取消编辑：把被覆盖的那份草稿与附件原样还回发送框', () => {
  const sessionId = freshSession('se-cancel')
  sessionInput.setDraft('我正要发的话')
  sessionInput.addAttachments(['att-mine'])
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '原来的问法', rolledBack: 1 })
  assert.equal(composerState().draft, '/edit#8 原来的问法', '前置条件：已进编辑态')

  face.cancelSessionEdit()
  assert.equal(composerState().draft, '我正要发的话', '取消要还回原来那份草稿')
  assert.deepEqual(composerState().attachmentIds, ['att-mine'], '原来的附件也要还回来')
  assert.equal(composerState().phase, 'plain')
  assert.equal(composerState().claim, undefined)
  assert.equal(face.hooks.editMode.getSnapshot(), null, '编辑态要清掉')
})

test('空发送框直接进编辑；这时取消就是把发送框清空', () => {
  const sessionId = freshSession('se-empty-cancel')
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '原来的问法', rolledBack: 0 })
  assert.equal(composerState().phase, 'claimed')
  face.cancelSessionEdit()
  assert.equal(composerState().draft, '')
  assert.equal(composerState().phase, 'plain')
})

test('换一条接着编辑：一路直接覆盖，取消还的还是最初那份草稿', () => {
  const sessionId = freshSession('se-retarget')
  sessionInput.setDraft('我正要发的话')
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '第一条', rolledBack: 0 })
  assert.equal(composerState().draft, '/edit#8 第一条')

  // 第二次编辑另一条：占着发送框的是我们自己的编辑，直接覆盖过去，用户那份草稿仍在备份里。
  face.armSessionEdit({ seq: 20, text: '第二条', rolledBack: 0 })
  assert.equal(composerState().draft, '/edit#20 第二条')

  face.cancelSessionEdit()
  assert.equal(composerState().draft, '我正要发的话', '还的应当是用户编辑前那份草稿，不是上一条编辑的正文')
})

test('删掉那枚芯片也算退出编辑：取消按钮随之消失', () => {
  const sessionId = freshSession('se-drop')
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '原来的问法', rolledBack: 0 })
  assert.notEqual(cancelSeat.Component(cancelProps(sessionId)), null, '编辑态里取消按钮该在')

  dropChip()
  assert.equal(face.hooks.editMode.getSnapshot(), null, '芯片没了就要退出编辑态（跟宿主的相位退回）')
  assert.equal(cancelSeat.Component(cancelProps(sessionId)), null, '退出编辑后取消按钮不该留着')
  // 正文留在发送框里由用户继续处理：我们不该抢着清掉。
  assert.equal(composerState().draft, '/edit#8 原来的问法')
})

test('发送框里的取消按钮：只在编辑态出现，是宿主那颗红色叉叉', () => {
  const sessionId = freshSession('se-cancel-button')
  const face = faceOf(sessionId)
  assert.equal(cancelSeat.Component(cancelProps(sessionId)), null, '没在编辑时不该画任何东西')

  face.armSessionEdit({ seq: 8, text: '原来的问法', rolledBack: 0 })
  const tree = cancelSeat.Component(cancelProps(sessionId))
  assert.ok(tree !== null && tree !== undefined)
  const tooltip = find(tree, (node) => node.type === PRIMITIVES.Tooltip)[0]
  assert.ok(tooltip !== undefined, '要用宿主 Tooltip 给提示')
  // 常驻发送框里的浮层必须挂到 document.body：宿主对这一排每个座位都写了这条，
  // 它自己在这行上的提示也全带 portal（InputBar.tsx:511,553,569）。
  assert.equal(tooltip.props.portal, true, '取消按钮的提示要 portal 到 body，否则会被发送框卡片盖住')
  const button = find(tree, (node) => node.type === PRIMITIVES.Button)[0]
  assert.ok(button !== undefined, '取消按钮要用宿主官方 Button')
  assert.equal(button.props.className, 'dshsession-cancel', '红实心圆钮由插件样式挂宿主错误色 token')
  // 形状与位置都在插件样式表里镜像宿主发送键：组件不该再塞内联 style 去抢宿主的行。
  assert.equal(button.props.style, undefined, '取消按钮不该用内联样式，位置与配色都归插件样式表')
  assert.equal(button.props['aria-label'], 'cancelEdit')
  // 形态照宿主那颗加号：用同一枚官方字形（也是 14 那个尺寸），转 45° 在插件样式里做。
  assert.equal(button.props.icon?.type, PRIMITIVES.IconPlusOutlineMedium,
    '✕ 要用宿主那颗加号的同一枚官方字形（走官方 Button 的 icon 槽）')
  assert.equal(button.props.icon?.props?.size, 14, '字形尺寸也跟宿主那颗加号一致')

  button.props.onClick()
  assert.equal(face.hooks.editMode.getSnapshot(), null, '点一下就要退出编辑态')
  assert.equal(composerState().draft, '', '点一下还要把这条编辑从发送框里撤走')
})

test('正在编辑那条的用户行会把编辑按钮点亮，别条不点亮', () => {
  const sessionId = freshSession('se-row-active')
  const face = faceOf(sessionId)
  const renderRow = (seq) => userSeat.Component(rowProps({
    sessionId,
    armSessionEdit: face.armSessionEdit,
    node: {
      kind: 'user',
      key: `user-${String(seq)}`,
      data: { kind: 'user', seq, messageId: `m-${String(seq)}`, time: Date.now(), content: [{ type: 'text', text: `第 ${String(seq)} 问` }], source: { kind: 'user' } },
    },
  }))
  assert.equal(actionNamed(renderRow(8), 'edit')[0].props['data-dshsession-state'], undefined, '没在编辑时不该点亮')
  face.armSessionEdit({ seq: 8, text: '第 8 问', rolledBack: 0 })
  assert.equal(actionNamed(renderRow(8), 'edit')[0].props['data-dshsession-state'], 'active', '正在编辑那条要点亮编辑按钮')
  assert.equal(actionNamed(renderRow(20), 'edit')[0].props['data-dshsession-state'], undefined,
    '点亮只跟着那一条，别把整页都点亮')
  // 每条提问行把自己改的是**第几条记录**标在行容器上：真浏览器层要靠它点名"最后一条用户消息"，
  // 而宿主会卸载视口外的行 —— 按 DOM 顺序捞"最后一条"实测会捞到早期那一条。
  assert.deepEqual(
    find([renderRow(8), renderRow(20)], (node) => node.props?.['data-dshsession-seq'] !== undefined)
      .map((node) => node.props['data-dshsession-seq']),
    ['8', '20'],
    '行上要写着自己是第几条（`.dshsession-row[data-dshsession-seq]`）',
  )
})

test('在发送框里点发送：芯片后的正文与新加附件一起 POST 给宿主半区那条编辑路由', async () => {
  const sessionId = freshSession('se-send')
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '原来的问法', rolledBack: 2 })
  const claim = activeClaim()
  assert.ok(claim !== undefined, '宿主没收下这枚芯片')

  // 用户在框里改了正文、又加了一张图：宿主把参数与附件序列化成提交载荷交给我们。
  const outcome = await hostSend('改后的提问', [{ type: 'image', mediaType: 'image/png', data: 'AAA=' }])
  assert.deepEqual(outcome, { kind: 'success' }, '改成时要在认领里回 success，宿主才会清空发送框')
  assert.equal(editPosts.length, 1, '一次发送只发一条请求')
  assert.equal(editPosts[0]?.url, 'session-expand/edit', '文档相对写法：不自己拼前导斜杠')
  assert.equal(editPosts[0]?.method, 'POST', '这是改状态的动作，不该让 GET 也能触发')
  assert.equal(editPosts[0]?.body.sessionId, sessionId, '哪条会话要改由请求体点名')
  assert.equal(editPosts[0]?.body.args, '{"seq":8,"text":"改后的提问"}',
    '定位只用序号：刷新后也认得，且不带 messageId')
  assert.deepEqual(editPosts[0]?.body.attachments, [{ type: 'image', mediaType: 'image/png', data: 'AAA=' }],
    '宿主序列化好的附件要原样转出去，让宿主半区落库（落成块的口径见 src/index.ts 的 admitAttachments）')
  // 成功之后宿主自己清空发送框（commit-draft），我们的编辑态跟着这个事实退掉。
  assert.equal(composerState().draft, '')
  assert.equal(composerState().phase, 'plain')
  assert.equal(face.hooks.editMode.getSnapshot(), null)
})

/**
 * 走一遍「进编辑 → 发送 → 宿主半区回一个码」：那条写路由的答复里**从来没有句子**
 * （`src/edit-route.ts` 只回码），话在插件字典里按当前界面语言说。
 * `serve` 就是"此刻这一门语言手里的字典"：有这一键就说这一句，没有就走那句中性话。
 */
const refusedWith = async (code, serve, label) => {
  const sessionId = freshSession(label)
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '原来的问法', rolledBack: 0 })
  ctx.locale.serve = serve
  editQueue.push({ ok: false, code })
  const outcome = await hostSend('改后的提问')
  ctx.locale.serve = {}
  return { outcome, face, sessionId }
}

test('没改成时发送框里的内容与备份都留着：宿主不清草稿，取消仍还回原草稿', async () => {
  const sessionId = freshSession('se-refused')
  sessionInput.setDraft('我正要发的话')
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '原来的问法', rolledBack: 0 })
  ctx.locale.serve = { editReasonBusy: '会话正在生成回复，先停止本轮再编辑' }
  editQueue.push({ ok: false, code: 'busy' })

  const outcome = await hostSend('改后的提问')
  assert.equal(outcome.kind, 'error')
  assert.equal(outcome.text, '会话正在生成回复，先停止本轮再编辑', '按码说这一句')
  // 失败时宿主不清草稿（commit-draft 只在 success 之后跑）：发送框里仍是用户当时写的这份。
  assert.equal(composerState().draft, '/edit#8 原来的问法', '编辑没生效时不该清发送框，用户改完可以直接再发')
  ctx.locale.serve = {}
  face.cancelSessionEdit()
  assert.equal(composerState().draft, '我正要发的话', '失败之后点取消仍要还回原草稿')
})

test('同一个码，界面里有这一句就说这一句：宿主半区不参与说哪国话', async () => {
  const { outcome } = await refusedWith(
    'empty_surface',
    { editReasonEmptySurface: '这个会话还没有可用于替换的有效消息' },
    'se-refused-en',
  )
  assert.equal(outcome.kind, 'error')
  assert.equal(outcome.text, '这个会话还没有可用于替换的有效消息', '按码认键，再说当前界面语言那一份')
})

test('英文界面就说英文那一份：同一条拒绝两种语言各一句，不并列', async () => {
  const { outcome } = await refusedWith(
    'busy',
    { editReasonBusy: 'The session is still generating a reply - stop this turn before editing.' },
    'se-refused-joined',
  )
  assert.equal(outcome.text, 'The session is still generating a reply - stop this turn before editing.')
  assert.ok(!/[\u4e00-\u9fff]/u.test(outcome.text), '界面上不该把另一种语言一起贴出来')
})

test('字典里没这个码、或码本身不认识：退回那句中性话，绝不自己编一句', async () => {
  // 断线、路由还没登记（旧宿主半区）、以后新加的码都落在这一路。
  const unknown = await refusedWith('no_such_code', { commandUnresolved: '这次编辑没送出去。' }, 'se-refused-unknown')
  assert.equal(unknown.outcome.kind, 'error')
  assert.equal(unknown.outcome.text, '这次编辑没送出去。', '认不出的码说那句中性的，不硬编一句')
  // 码在清单里、可这一句在当前语言那份字典里缺着：也说那句中性的「这次编辑没有生效」，
  // 绝不把键名贴到界面上（真字典两份都配齐，这一路由 tests/client-copy.test.mjs 钉着）。
  const bare = await refusedWith('busy', {}, 'se-refused-bare')
  assert.equal(bare.outcome.text, 'editFailed', '替身的 t 会把缺的键原样回成键名，这里要的正是那句中性话')
})

test('联动清单那句拒绝在界面上不再说"非空"，也不带英文', async () => {
  const { outcome } = await refusedWith(
    'invalid_keep',
    { editReasonInvalidKeep: '"keepAttachments" 要写成附件 id 的数组：不写这个字段就原附件全部保留，写 [] 就一个都不带' },
    'se-refused-keep',
  )
  assert.equal(outcome.kind, 'error')
  assert.ok(!/非空/u.test(outcome.text), '界面上那句不能再说"非空"：空清单 [] 是合法的')
  assert.ok(outcome.text.includes('[]') && outcome.text.includes('不写'), '不写与写 [] 的两种意思要说全')
})

// ---- 设置页那一节「会话管理」（复刻形态）：两个下拉、表格、计数行与批量文字按钮 ----------

/**
 * 面板要看的那份宿主清单：三条能管的（一条运行中、一条没挂工作目录），
 * 加两条不该占一行的 —— 一条子智能体派出去的、一条还没发过言的空白会话。
 */
const MGMT_LIST = {
  ids: ['session-m-a', 'session-m-b', 'session-m-c', 'session-m-d', 'session-m-e'],
  byId: {
    'session-m-a': {
      id: 'session-m-a', title: '甲会话', displayTitle: '甲会话',
      cwd: 'D:/a', running: true, blank: false, updatedAt: 1765000000000,
    },
    'session-m-b': {
      id: 'session-m-b', title: '乙（派出去干活的）', displayTitle: '乙（派出去干活的）',
      origin: 'subagent', running: false, blank: false, updatedAt: 1765000600000,
    },
    'session-m-c': {
      id: 'session-m-c', displayTitle: '丙会话',
      cwd: 'D:/c', running: false, blank: false, updatedAt: 1765000300000,
    },
    'session-m-d': {
      id: 'session-m-d', displayTitle: '丁会话',
      cwd: 'D:/loose', running: false, blank: false, updatedAt: 1765000100000,
    },
    // 空白会话：DSH 给你留着的新会话草稿位，没标题也没消息，宿主那套显示名会退成工作目录名。
    'session-m-e': {
      id: 'session-m-e', displayTitle: 'default-workspace',
      cwd: 'D:/default', running: false, blank: true, updatedAt: 1765000900000,
    },
  },
  phase: 'ready',
}

/** 工作目录那份 store：哪条会话属于哪个目录、目录显示叫什么名。 */
const MGMT_WORKSPACES = [
  { workspaceId: 'ws-a', title: '甲工作区', sessionIds: ['session-m-a'] },
  { workspaceId: 'ws-c', title: '丙工作区', sessionIds: ['session-m-c', 'session-m-b'] },
]

/** 面板的 props：宿主只给 close，条目 inject 面的成员平铺成属性，hooks 舱那份源绑成 useMgmt。 */
function mgmtProps() {
  const face = mgmtSeat.options.inject()
  return {
    t: (key, params) => `${key}${params === undefined ? '' : `:${JSON.stringify(params)}`}`,
    close: () => closedSettings.push(1),
    useMgmt: (selector) => selector(face.hooks.mgmt.getSnapshot()),
    ...face,
  }
}

/** 这一节里被点开的设置页离开动作记在哪儿（「打开」已经不在面板上，这里只留个计数器）。 */
const closedSettings = []

/** 这份 store 整页只有一份：每条检查自己把清单、工作目录、归档集与勾选复位。 */
function resetMgmt(list = MGMT_LIST, archived = [], workspaces = MGMT_WORKSPACES) {
  ctx.workspaceArchived = archived
  ctx.workspaceItems = workspaces
  // 归档那几路现场也复位：这几份数组整页共用，不清就会串到下一条检查。
  ctx.archives.length = 0
  ctx.unarchives.length = 0
  ctx.activeIds = []
  ctx.sessions.list.publish(list)
  const face = mgmtSeat.options.inject()
  face.setQuery('')
  face.setFilter('all')
  face.setWorkspace('all')
  face.setOpenMenu('')
  face.setConfirming(false)
  face.dismissProblem()
  return face
}

/** 渲染一次这一节。 */
const mgmtTree = () => mgmtSeat.Component(mgmtProps())
/** 这一节里的行，按画面顺序取出行身份。 */
const mgmtRowIds = () => find(mgmtTree(), (node) => node.props?.['data-dshsession-role'] === 'mgmt-row')
  .map((node) => node.props['data-dshsession-session'])
/** 某一行的节点。 */
const mgmtRowNode = (id) => find(mgmtTree(), (node) => node.props?.['data-dshsession-session'] === id)[0]
/** 某一行的勾选框。 */
const mgmtRowCheck = (id) => find(mgmtRowNode(id), (node) => node.props?.type === 'checkbox')[0]
/** 某一行状态那一格写的字。 */
const mgmtStatusOf = (id) => JSON.stringify(find(mgmtRowNode(id),
  (node) => node.props?.['data-dshsession-role'] === 'mgmt-status')).includes('mgmtRunning')
  ? 'running'
  : (mgmtRowNode(id).props['data-dshsession-archived'] === '1' ? 'archived' : 'unarchived')
/** 某一行的读数（名字、第二行、状态、操作）。 */
const mgmtRowRead = (id) => {
  const row = mgmtRowNode(id)
  const main = find(row, (node) => node.props?.className === 'dshsession-mgmt-main')[0]
  const name = find(main, (node) => node.props?.className === 'dshsession-mgmt-name')[0]
  const meta = find(main, (node) => node.props?.className === 'dshsession-mgmt-meta')[0]
  /** 把一棵子树里的文字串起来：替身不展开组件，读数只能按节点取。 */
  const textOf = (node) => (node === undefined || node === null
    ? ''
    : (node.children ?? []).map((child) => (typeof child === 'string' || typeof child === 'number'
      ? String(child)
      : textOf(child))).join(''))
  return {
    name: textOf(name),
    meta: textOf(meta).replace(/\s+/gu, ' '),
    date: textOf(find(main, (node) => node.props?.className === 'dshsession-mgmt-date')[0]),
    status: mgmtStatusOf(id),
    archived: row.props['data-dshsession-archived'],
    running: row.props['data-dshsession-running'],
    checked: mgmtRowCheck(id)?.props?.checked,
    actions: find(row, (node) => String(node.props?.['data-dshsession-action'] ?? '').startsWith('mgmt-'))
      .map((node) => node.props['data-dshsession-action']),
  }
}
/** 面板此刻的读数。 */
const mgmtSnapshot = () => mgmtProps().useMgmt((state) => state)
/**
 * 某一颗筛选下拉的节点。假 React 不展开函数组件，所以这里读到的是传给 `FilterMenu` 那一层的
 * props（label / items / selectedId / tag），正是这一节交给下拉的内容。
 */
const mgmtMenu = (tag) => find(mgmtTree(), (node) => node.props?.tag === tag)[0]

test('这一节的行就是宿主清单那份账：两行文字、状态一格、操作两枚', () => {
  freshSession('se-mgmt-rows')
  resetMgmt()
  const calls = fetches.length
  // 按更新时间从新到旧；乙是子智能体派出去的那条，按既有边界不列（它时间最新，正好验的是过滤）。
  assert.deepEqual(mgmtRowIds(), ['session-m-c', 'session-m-d', 'session-m-a'],
    '顺序照更新时间倒排；子智能体那条与那条空白会话都不列（空白那条时间最新，正验的是过滤）')
  const read = mgmtRowRead('session-m-a')
  assert.equal(read.name.includes('甲会话'), true, '第一行就是界面上看得见的名字')
  assert.equal(read.meta.includes('甲工作区'), true, `第二行第一段该是工作目录名：${read.meta}`)
  assert.match(read.date, /^\d{4}-\d{2}-\d{2}$/u, `第二行第二段该是日期，实测：${read.date}`)
  assert.deepEqual(read.actions, ['mgmt-archive', 'mgmt-delete'], '操作列只有归档与删除两枚')
  assert.equal(fetches.length, calls, '面板不该自己去 remote 再拉一份清单')
})

/**
 * 还没发过言的空白会话不该在台账里占一行：它没标题可显，界面上只剩一行看不懂的工作目录名。
 * 判据是宿主自己那份 `blank`（它写明筛选归消费方：store 带着所有行，侧栏也只挑一条空白行显，
 * packages/api/session-controller/src/client/sessions/service.ts:44-51、lineage.ts:22-31）。
 */
test('还没发过言的空白会话不占一行，一发过言就进来', () => {
  freshSession('se-mgmt-blank')
  resetMgmt()
  assert.equal(mgmtRowIds().includes('session-m-e'), false, '空白那条不该进台账')
  assert.equal(mgmtSnapshot().total, 3, '总数也不该把它算进去')
  assert.equal(mgmtRowIds().some((id) => mgmtRowRead(id).name === 'default-workspace'), false,
    '台账里不该出现"退成工作目录名"的那种行')
  // 它一旦发过言（宿主把 blank 翻成 false），同一份清单里就该看得见它了。
  ctx.sessions.list.publish({
    ...MGMT_LIST,
    byId: { ...MGMT_LIST.byId, 'session-m-e': { ...MGMT_LIST.byId['session-m-e'], blank: false } },
  })
  assert.equal(mgmtRowIds()[0], 'session-m-e', '发言之后按时间排到最前')
  assert.equal(mgmtSnapshot().total, 4, '总数跟着加一条')
})

test('状态那一格只写一个词：运行中 / 已归档 / 未归档', () => {
  freshSession('se-mgmt-status')
  resetMgmt(MGMT_LIST, ['session-m-c'])
  assert.equal(mgmtStatusOf('session-m-a'), 'running', '正在跑的那条标运行中')
  assert.equal(mgmtStatusOf('session-m-c'), 'archived', '归档集里的那条标已归档')
  assert.equal(mgmtStatusOf('session-m-d'), 'unarchived', '其余标未归档')
  const tree = mgmtTree()
  assert.equal(find(tree, (node) => node.props?.['data-dshsession-role'] === 'mgmt-blank').length, 0,
    '这一格不再另起"还没发过言"那种标记，只写一个状态词')
})

test('搜索只匹配那一行看得见的名字：改一次查询就把勾选清掉', () => {
  freshSession('se-mgmt-search')
  const face = resetMgmt()
  face.togglePicked('session-m-a', true)
  assert.deepEqual(mgmtSnapshot().picked, ['session-m-a'])
  face.setQuery('丁')
  assert.deepEqual(mgmtRowIds(), ['session-m-d'], '显示的是名字就按名字找')
  assert.deepEqual(mgmtSnapshot().picked, [], '换了一屏就不许留着用户看不见的勾选')
  face.setQuery('session-m-c')
  assert.deepEqual(mgmtRowIds(), [], 'id 不参与匹配（那一行看不见它）')
  face.setQuery('d:/')
  assert.deepEqual(mgmtRowIds(), [], '工作目录也不参与匹配')
})

test('工作区那颗下拉：只列这份清单里真出现过的目录，没有挂上的才给"未关联"', () => {
  freshSession('se-mgmt-workspace-menu')
  const face = resetMgmt()
  const items = mgmtMenu('mgmt-filter-workspace').props.items.map((item) => item.id)
  // 按目录显示名排（丙 bǐng 在甲 jiǎ 前），末尾那档"未关联工作区"只在真有这种行时才给。
  assert.deepEqual(items, ['all', 'ws-c', 'ws-a', 'none'],
    '选项是这份清单里真出现过的工作目录，加"全部"与"未关联"')
  assert.equal(mgmtMenu('mgmt-filter-workspace').props.selectedId, 'all')
  face.setWorkspace('ws-c')
  assert.deepEqual(mgmtRowIds(), ['session-m-c'], '选一个目录就只列它的会话')
  face.setWorkspace('none')
  assert.deepEqual(mgmtRowIds(), ['session-m-d'], '未关联那一档点得动')
  // "未关联"那一档整个消失了（每条会话都挂上目录了）：退回"全部"，不许把这一页卡在空列表上。
  ctx.workspaceItems = [
    { workspaceId: 'ws-c', title: '丙工作区', sessionIds: ['session-m-a', 'session-m-b', 'session-m-c', 'session-m-d'] },
  ]
  for (const listener of [...ctx.workspaceListeners]) listener()
  assert.equal(mgmtSnapshot().workspaceFilter, 'all', '筛到没得筛的那一档要自己退回全部')
  assert.deepEqual(mgmtMenu('mgmt-filter-workspace').props.items.map((item) => item.id),
    ['all', 'ws-c'], '没有未关联的行时那一档也跟着消失')
})

test('归档状态那颗下拉跟着宿主的归档集走（订阅到就当场变）', () => {
  freshSession('se-mgmt-archive-menu')
  const face = resetMgmt()
  assert.deepEqual(mgmtMenu('mgmt-filter-archive').props.items.map((item) => item.id),
    ['all', 'unarchived', 'archived'])
  assert.deepEqual(mgmtRowIds(), ['session-m-c', 'session-m-d', 'session-m-a'], '默认"全部会话"')
  face.setFilter('archived')
  assert.deepEqual(mgmtRowIds(), [], '这会儿一条都没归档')
  ctx.workspaceArchived = ['session-m-c']
  for (const listener of [...ctx.workspaceListeners]) listener()
  assert.deepEqual(mgmtRowIds(), ['session-m-c'], '归档集一变面板当场跟着变')
  face.setFilter('unarchived')
  assert.deepEqual(mgmtRowIds(), ['session-m-d', 'session-m-a'], '仍按更新时间倒排，只是少了已归档那条')
})

test('表头那一格：半选、整屏全选都按看得见的行算', () => {
  freshSession('se-mgmt-head-check')
  const face = resetMgmt()
  const head = () => find(mgmtTree(),
    (node) => node.props?.['data-dshsession-action'] === 'mgmt-select-all')[0]
  assert.equal(head().props.checked, false, '一条都没勾')
  assert.equal(mgmtSnapshot().someSelected, false)
  face.togglePicked('session-m-a', true)
  assert.equal(mgmtSnapshot().someSelected, true, '勾了一部分是半选')
  assert.equal(mgmtSnapshot().allSelected, false)
  assert.equal(typeof head().props.ref, 'function', '半选那条线只能现场设，得留一个 ref 回调')
  face.toggleAllShown()
  assert.deepEqual(mgmtSnapshot().picked, ['session-m-a', 'session-m-c', 'session-m-d'],
    '整批勾上只作用这一屏看得见的行')
  assert.equal(mgmtSnapshot().allSelected, true)
  face.setFilter('archived')
  assert.equal(head().props.disabled, true, '这一屏一行都没有时那一格不给点')
})

test('计数行：没勾就不出批量按钮，勾了才出"归档已选 / 删除已选"', () => {
  freshSession('se-mgmt-selectbar')
  const face = resetMgmt()
  let tree = mgmtTree()
  assert.ok(JSON.stringify(find(tree,
    (node) => node.props?.['data-dshsession-role'] === 'mgmt-picked')[0].children)
    .includes('mgmtPicked'), '那一行先报选了几个')
  assert.equal(find(tree, (node) => node.props?.['data-dshsession-action'] === 'mgmt-delete-picked').length, 0,
    '一个都没勾时批量按钮根本不该画出来（也点不出空操作）')
  face.togglePicked('session-m-c', true)
  tree = mgmtTree()
  const bulk = find(tree, (node) => String(node.props?.['data-dshsession-action'] ?? '').startsWith('mgmt-archive-picked')
    || String(node.props?.['data-dshsession-action'] ?? '').startsWith('mgmt-delete-picked'))
    .map((node) => node.props['data-dshsession-action'])
  assert.deepEqual(bulk, ['mgmt-archive-picked', 'mgmt-delete-picked'])
  assert.equal(find(tree, (node) => node.props?.['data-dshsession-action'] === 'mgmt-archive-picked')[0]
    .props.disabled, false, '丙还没归档时归档已选能点')
  ctx.workspaceArchived = ['session-m-c']
  for (const listener of [...ctx.workspaceListeners]) listener()
  assert.equal(mgmtSnapshot().archivablePicked, 0, '只剩已归档的勾选时，没有还能归档的了')
  assert.equal(find(mgmtTree(), (node) => node.props?.['data-dshsession-action'] === 'mgmt-archive-picked')[0]
    .props.disabled, true, '这时"归档已选"要禁用')
})

test('批量删除就是逐条串行调那条既有路由，删成的行当场从列表里走', async () => {
  freshSession('se-mgmt-batch')
  const face = resetMgmt()
  face.togglePicked('session-m-a', true)
  face.togglePicked('session-m-c', true)
  deleteQueue.push({ ok: true, deleted: ['session-m-a'], removedDirs: 1 })
  deleteQueue.push({ ok: true, deleted: ['session-m-c'], removedDirs: 1 })
  const before = deleteCalls.length
  const out = await face.deletePicked()
  assert.deepEqual(out, { done: 2, failedName: '', detail: '' })
  const calls = deleteCalls.slice(before)
  assert.deepEqual(calls.map((call) => call.body.sessionId), ['session-m-a', 'session-m-c'],
    '顺序照勾选：一次调用就是既有的那一条删除，不加新的批处理语义')
  assert.ok(calls.every((call) => call.method === 'POST' && Object.keys(call.body).length === 1),
    '请求体只有 sessionId：路径从来不由界面交')
  assert.equal(ctx.sessions.refreshes, 1, '删完刷一次宿主清单，与菜单那一路同一步')
  assert.deepEqual(mgmtRowIds(), ['session-m-d'], '删成的两条当场就不画了，不等宿主刷新')
  assert.deepEqual(mgmtSnapshot().picked, [])
})

test('批量中途被拒就停下：那一行问题上说清删成几条、为什么', async () => {
  freshSession('se-mgmt-batch-stop')
  const face = resetMgmt()
  face.togglePicked('session-m-a', true)
  face.togglePicked('session-m-c', true)
  deleteQueue.push({ ok: true, deleted: ['session-m-a'], removedDirs: 1 })
  deleteQueue.push({ ok: false, code: 'session-live' })
  const before = deleteCalls.length
  const out = await face.deletePicked()
  assert.equal(out.done, 1, '只认已经删成的那一条')
  assert.equal(out.failedName, '丙会话', '停在哪一条要点名到界面上看得见的名字')
  assert.equal(out.detail, 'deleteReasonLive', '原因还是那一路的拒绝文案，面板不另起一套说法')
  assert.equal(deleteCalls.length - before, 2, '被拒之后不再往下删')
  const problem = find(mgmtTree(), (node) => node.props?.['data-dshsession-role'] === 'mgmt-problem')[0]
  assert.ok(JSON.stringify(problem).includes('deleteReasonLive'), '那一行问题钉在页上让用户看得见')
  const dismiss = find(mgmtTree(),
    (node) => node.props?.['data-dshsession-action'] === 'mgmt-dismiss-problem')[0]
  dismiss.props.onClick()
  assert.equal(mgmtSnapshot().problem, '', '旁边那颗 × 关得掉')
})

test('上一条的连带已经带走了下一条：只认一条；删掉正看着那条就跳新会话', async () => {
  freshSession('se-mgmt-batch-sweep')
  const face = resetMgmt()
  face.togglePicked('session-m-a', true)
  deleteQueue.push({
    ok: true,
    deleted: ['session-m-a', 'session-mounted'],
    subagents: ['session-mounted'],
    removedDirs: 2,
  })
  const before = deleteCalls.length
  const started = ctx.started.length
  const out = await face.deletePicked()
  assert.deepEqual(out, { done: 2, failedName: '', detail: '' }, '回执点名几条就算几条，被带走的不再单独删')
  assert.equal(deleteCalls.length - before, 1, '只有那一次调用')
  assert.equal(ctx.started.length, started + 1, '删掉了这个窗口正看着的那条 → 按宿主那颗「新会话」跳走')
})

test('批量删的是别家会话时不跳视图，也不抢着报通知', async () => {
  freshSession('se-mgmt-batch-other')
  const face = resetMgmt()
  face.togglePicked('session-m-d', true)
  deleteQueue.push({ ok: true, deleted: ['session-m-d'], removedDirs: 1 })
  const started = ctx.started.length
  const notices = menuNotices.length
  const out = await face.deletePicked()
  assert.deepEqual(out, { done: 1, failedName: '', detail: '' })
  assert.equal(ctx.started.length, started, '删别家不该动用户的视图')
  assert.equal(menuNotices.length, notices, '通知那句由点确认那一步去说，这里不抢')
})

test('归档已选也是逐条调宿主那个动词，已经归档的跳过', async () => {
  freshSession('se-mgmt-archive-picked')
  const face = resetMgmt(MGMT_LIST, ['session-m-c'])
  face.togglePicked('session-m-a', true)
  face.togglePicked('session-m-c', true)
  const out = await face.archivePicked()
  assert.deepEqual(out, { done: 1, skipped: 0, failedName: '', detail: '' },
    '已归档那条不该再点一次')
  assert.deepEqual(ctx.archives.map((entry) => entry.sessionId), ['session-m-a'])
  assert.deepEqual(ctx.archives.map((entry) => entry.stopActivity), [false],
    '批量归档一律不带 stopActivity：不许不打招呼就停掉用户正在跑的活')
  // 甲此刻还在跑（宿主会点名拒绝）：批量里它只被跳过，剩下的照常归档，也不钉问题条。
  const face2 = resetMgmt()
  ctx.activeIds = ['session-m-a']
  face2.togglePicked('session-m-a', true)
  face2.togglePicked('session-m-c', true)
  const out2 = await face2.archivePicked()
  assert.deepEqual(out2, { done: 1, skipped: 1, failedName: '', detail: '' },
    '跑着的那条算跳过，不算失败，也不停下整批')
  assert.deepEqual(ctx.archives.filter((entry) => entry.sessionId === 'session-m-a')
    .map((entry) => entry.stopActivity), [false], '跳过那次的尝试也没带 stopActivity，活没被动过')
  assert.equal(out2.failedName, '', '跳过不是错误：不该钉在那行问题上')
})

test('单条归档走宿主公开动词；成了报一句，拒了就钉在那行问题上', async () => {
  freshSession('se-mgmt-archive-one')
  const face = resetMgmt()
  await face.setArchived('session-m-d', true, '丁会话')
  assert.deepEqual(ctx.archives.at(-1), { sessionId: 'session-m-d', stopActivity: false },
    '没在跑的会话：一次不带 stopActivity 的归档就成，不该顺手停任何东西')
  assert.deepEqual(menuNotices.at(-1), { text: 'mgmtArchivedToast:{"name":"丁会话"}', success: true })
  archiveFails = true
  await face.setArchived('session-m-a', true, '甲会话')
  const problem = find(mgmtTree(), (node) => node.props?.['data-dshsession-role'] === 'mgmt-problem')[0]
  assert.ok(JSON.stringify(problem).includes('mgmtActionFailed'), '拒了要钉在页上，不是闪一下就没了')
  assert.equal(menuNotices.length, 1, '失败不再另报一句"已归档"，只剩那一行问题')
  archiveFails = false
})

/**
 * 归档一条**还在跑**的会话：不能偷偷停。宿主在拒绝里点名将被停的活，
 * 框要把它们一条条列出来；点「停止并归档」才带 stopActivity 再问一次，点「取消」一次都不再调。
 */
test('归档正在跑的会话先问一句，框里列出宿主点名的那些活', async () => {
  freshSession('se-mgmt-stop')
  const face = resetMgmt()
  ctx.activeIds = ['session-m-a']
  await face.setArchived('session-m-a', true, '甲会话')
  assert.deepEqual(ctx.archives, [{ sessionId: 'session-m-a', stopActivity: false }],
    '第一次只是问宿主归档，不带 stopActivity —— 停不停要用户点头')
  assert.equal(mgmtSnapshot().stopping?.id, 'session-m-a', '那条会话的确认立起来了')
  const tree = mgmtTree()
  const modal = find(tree, (node) => node.props?.title === 'mgmtStopTitle')[0]
  assert.ok(modal !== undefined, '没弹那个框，用户就不知道有活要被停')
  assert.equal(modal.props.description, 'mgmtStopBody:{"name":"甲会话"}', '正文要点名是哪条会话')
  assert.equal(modal.props.tone, 'warning', '警示语气，与两个删除框一致')
  const listed = JSON.stringify(find(tree,
    (node) => node.props?.['data-dshsession-role'] === 'mgmt-stop-activity')[0])
    .replace(/\\"/gu, '"')
  // 四种已知的活各有说法；认不出的种类也要照数报，不许因为插件不认识就漏掉一项。
  for (const key of ['mgmtActTurn', 'mgmtActSubagents', 'mgmtActJobs', 'mgmtActSchedules', 'mgmtActOther']) {
    assert.ok(listed.includes(key), `那份清单少了 ${key} 那一项`)
  }
  assert.ok(listed.includes('"count":2') && listed.includes('probe'), '数量与未知的种类都要如实写出来')
  // 那两颗按钮在 Modal 的 footer 上（不在 children 里），只能按宿主的框那样进 footer 找。
  const confirm = find(modal.props.footer,
    (node) => node.props?.['data-dshsession-action'] === 'mgmt-stop-confirm')[0]
  assert.deepEqual(confirm.children, ['mgmtStopAction'])
  await face.confirmStop()
  assert.deepEqual(ctx.archives.at(-1), { sessionId: 'session-m-a', stopActivity: true },
    '确认之后才带 stopActivity 再归档一次')
  assert.equal(mgmtSnapshot().stopping, null, '确认过就收框')
  assert.deepEqual(menuNotices.at(-1), { text: 'mgmtArchivedToast:{"name":"甲会话"}', success: true })
})

test('那个确认里点取消就一次都不再调宿主动词，那条会话的活照旧跑着', async () => {
  freshSession('se-mgmt-stop-cancel')
  const face = resetMgmt()
  ctx.activeIds = ['session-m-a']
  await face.setArchived('session-m-a', true, '甲会话')
  const attempts = ctx.archives.length
  const modal = find(mgmtTree(), (node) => node.props?.title === 'mgmtStopTitle')[0]
  assert.ok(modal !== undefined, '立起确认后这一屏就该画那个框')
  const cancel = find(modal.props.footer,
    (node) => node.props?.['data-dshsession-action'] === 'mgmt-stop-cancel')[0]
  cancel.props.onClick()
  assert.equal(mgmtSnapshot().stopping, null, '取消就收框')
  assert.equal(ctx.archives.length, attempts, '取消之后一次都不再问宿主')
  assert.deepEqual(menuNotices, [], '取消也没报任何"已归档"')
})

test('三种画法：在读、这一屏没有符合的、读不出清单加重试', () => {
  freshSession('se-mgmt-states')
  resetMgmt({ ...MGMT_LIST, ids: [], byId: {}, phase: 'pending' })
  let tree = mgmtTree()
  assert.equal(find(tree, (node) => node.props?.['data-dshsession-role'] === 'mgmt-loading').length, 1,
    '宿主清单还没到就说"正在载入"，不画一张空表')
  resetMgmt()
  const face = mgmtSeat.options.inject()
  face.setQuery('查不到的名字')
  tree = mgmtTree()
  assert.ok(JSON.stringify(find(tree,
    (node) => node.props?.['data-dshsession-role'] === 'mgmt-nomatch')[0].children)
    .includes('mgmtNoMatches'), '有会话但这一屏筛空了：说"没有匹配的会话"')
  face.setQuery('')
  resetMgmt({ ids: [], byId: {}, phase: 'ready' })
  tree = mgmtTree()
  assert.ok(JSON.stringify(find(tree,
    (node) => node.props?.['data-dshsession-role'] === 'mgmt-empty')[0].children)
    .includes('mgmtEmpty'), '确实一条都没有：说"暂无会话"')
  const read = ctx.sessions.list.getSnapshot.bind(ctx.sessions.list)
  ctx.sessions.list.getSnapshot = () => {
    throw new Error('store-offline')
  }
  try {
    resetMgmt()
    tree = mgmtTree()
    const failed = find(tree, (node) => node.props?.['data-dshsession-role'] === 'mgmt-failed')[0]
    assert.ok(failed !== undefined, '读不出要说"无法读取会话列表"，不挂着在读骗人')
    const retry = find(tree, (node) => node.props?.['data-dshsession-action'] === 'mgmt-retry')[0]
    assert.ok(JSON.stringify(retry.children ?? []).includes('mgmtRetry'), '那一格还要给一颗重试')
  } finally {
    ctx.sessions.list.getSnapshot = read
  }
})

test('面板里点「删除」立起的是同一个待确认：同一个框，当场记下正看着哪条', () => {
  freshSession('se-mgmt-single')
  mountedSession = 'session-m-a'
  const face = resetMgmt()
  face.askDeleteRow('session-m-c', '丙会话')
  const request = deleteSeat.options.inject().hooks.deleteRequest.getSnapshot()
  assert.deepEqual(request, {
    sessionId: 'session-m-c',
    displayTitle: '丙会话',
    mountedSessionId: 'session-m-a',
  }, '复用菜单那一路的确认框与判据：这里只交 id，正看着哪条当场记下')
  deleteSeat.options.inject().hooks.deleteRequest.set(null)
  mountedSession = 'session-mounted'
})

test('批量确认框：标题点名几条、正文是那句永久与不可恢复，删除那颗用既有的红', () => {
  freshSession('se-mgmt-confirm')
  const face = resetMgmt()
  face.togglePicked('session-m-a', true)
  face.togglePicked('session-m-c', true)
  face.setConfirming(true)
  const modal = find(mgmtTree(), (node) => node.type === PRIMITIVES.Modal)[0]
  assert.ok(modal !== undefined, '开了确认框就要画得出来')
  assert.equal(modal.props.title, 'mgmtPickedTitle:{"count":2}')
  assert.equal(modal.props.description, 'mgmtPickedBody')
  assert.equal(modal.props.tone, 'warning', '警示语气照单条删除那一个框')
  const buttons = find(modal.props.footer,
    (node) => String(node.props?.['data-dshsession-action'] ?? '').startsWith('mgmt-confirm'))
    .map((node) => [node.props['data-dshsession-action'], node.props.className ?? ''])
  assert.deepEqual(buttons, [['mgmt-confirm-cancel', ''],
    ['mgmt-confirm-delete', 'dshsession-delete-action']],
    '删除那颗复用既有的红色口径类，不另调一份色')
  face.setConfirming(false)
  face.togglePicked('session-m-a', false)
  face.togglePicked('session-m-c', false)
  assert.equal(find(mgmtTree(),
    (node) => node.props?.['data-dshsession-action'] === 'mgmt-delete-picked').length, 0,
    '勾光了就没按钮，也就开不出一个空的批量删除')
})

test('提交半路断了也照实报出来，不静默当成编辑成功', async () => {
  const sessionId = freshSession('se-rpc-fail')
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '原来的问法', rolledBack: 0 })
  ctx.locale.serve = { commandUnresolved: '这次编辑没送出去。' }
  // 断网这一类：fetch 直接抛。界面上说的是那句中性话，不是 transport 那个英文码。
  editQueue.push({ failure: 'transport' })
  let outcome = await hostSend('改后的提问')
  assert.equal(outcome.kind, 'error', '断了就说没改成，别把发送框清空当成成了')
  assert.equal(outcome.text, '这次编辑没送出去。')
  // 回来的不是 JSON：宿主半区还没重启到带这条路由的版本时就是这种（404 一张 HTML 页）。
  editQueue.push({ notJson: true })
  outcome = await hostSend('改后的提问')
  assert.equal(outcome.kind, 'error', '回来的不是 JSON 同样算没改成')
  assert.equal(outcome.text, '这次编辑没送出去。')
  ctx.locale.serve = {}
  assert.equal(face.hooks.editMode.getSnapshot()?.seq, 8, '失败不算编辑完成，编辑态仍在')
})

test('补全源登记在宿主的 / 上，只有正在编辑时才列一条候选', async () => {
  const sessionId = freshSession('se-source')
  const source = sources()
  assert.equal(source.trigger, '/')
  assert.equal(source.name, 'session-expand.edit', '名字必须带插件前缀：宿主按 trigger + name 去重，撞名直接抛错')

  assert.deepEqual(await source.candidates({ sessionId }), [], '没在编辑时不该往宿主菜单里塞东西')
  faceOf(sessionId).armSessionEdit({ seq: 8, text: '原来的问法', rolledBack: 0 })
  const listed = await source.candidates({ sessionId })
  assert.equal(listed.length, 1)
  assert.equal(listed[0].name, '/edit#8', '候选的名字就是 token：宿主选中时按它找回认领')
  assert.equal(listed[0].label, 'tokenLabel:{"seq":8}')
  assert.equal(listed[0].section, 'menuSection')
})

test('在宿主菜单里选中这一条 = 重新贴上编辑标记', () => {
  const sessionId = freshSession('se-pick')
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '原来的问法', rolledBack: 0 })
  dropChip()
  const outcome = sources().onPick({ candidate: { name: '/edit#8' }, session: { sessionId } })
  assert.equal(outcome?.claim?.name, 'edit')
  assert.equal(outcome?.claim?.token, '/edit#8 ')
})

// ---- 菜单里那一行 `/edit`：注册形状、可用性、点一下的结果（这一轮的主角） ----

/** 给某条会话塞一份读数，重点是里面那条「最后一条真人提问」。 */
const withLastPrompt = (sessionId, seq = 20, blocks = [{ type: 'text', text: '最后这一问' }], nodes = [1, 8, 20]) => {
  ctx.sessions.views.set(`${sessionId}#sessionEdit`, {
    positions: {},
    nodes,
    effectiveTurns: 3,
    quiet: { commandIds: [], wakeIds: [] },
    lastPrompt: { seq, blocks, time: 1_020 },
  })
}

test('注册进宿主 `/` 指令面的是名字 edit 的一行：带图标，标题与说明都从字典取', () => {
  const row = contributions.get('edit')
  assert.ok(row !== undefined, `没注册 /edit 那一行，注册的是：${[...contributions.keys()].join(', ')}`)
  assert.equal(row.ui.kind, 'action', '选中就是进编辑态：不吃参数，也不提交任何东西')
  assert.equal(typeof row.icon, 'function', '图标要用宿主官方那枚编辑字形 —— 第三方目录行画不出图标')
  ctx.locale.serve = { editMenuLabel: '编辑', editMenuDescription: '修改本会话中用户发送的消息' }
  assert.equal(row.label(), '编辑')
  assert.equal(row.description(), '修改本会话中用户发送的消息')
  ctx.locale.serve = { editMenuLabel: 'Edit', editMenuDescription: 'Edit the last message you sent in this session' }
  assert.equal(row.label(), 'Edit', 'label 每次开菜单都重读，界面语言一变、下一句就对')
  ctx.locale.serve = {}
})

test('那一行的开合跟着读数走：没有可编辑的提问就不出现在菜单里', () => {
  const sessionId = freshSession('se-menu-none')
  const row = contributions.get('edit')
  assert.equal(row.available({ sessionId }), false, '一条提问都没有的会话里，那行不该占位')
  withLastPrompt(sessionId)
  assert.equal(row.available({ sessionId }), true)
  // 旧版缓存里的读数没有 lastPrompt 这一项：按"没得编辑"处理，别猜一个目标
  ctx.sessions.views.set(`${sessionId}#sessionEdit`, {
    positions: {}, nodes: [1], effectiveTurns: 1, quiet: { commandIds: [], wakeIds: [] },
  })
  assert.equal(row.available({ sessionId }), false)
})

test('选中那一行 = 把最后一条提问送进发送框：芯片、正文、附件接管一起跟上', () => {
  const sessionId = freshSession('se-menu-arm')
  const face = faceOf(sessionId)
  withLastPrompt(sessionId, 20, [
    { type: 'text', text: '最后这一问' },
    { type: 'image', attachment: { attachmentId: 'sha256:img-9', mediaType: 'image/png', bytes: 3, width: 2, height: 2 } },
  ])
  contributions.get('edit')?.ui.run({ sessionId })
  const claim = activeClaim()
  assert.ok(claim !== undefined, '选中之后发送框上要出现那枚芯片')
  assert.equal(claim?.name, 'edit')
  assert.equal(claim?.token, '/edit#20 ', 'token 里的序号就是那条提问的记录号')
  assert.equal(composerState().draft, '/edit#20 最后这一问')
  assert.equal(face.hooks.editMode.getSnapshot()?.seq, 20)
  assert.deepEqual(face.hooks.editMode.getSnapshot()?.owned, ['sha256:img-9'],
    '那条提问自带的附件一起接管，联动清单才筛得动')
})

test('菜单那一行用**位置号**：与行上那颗「编辑」按钮送出的 token 一致，正文取最新一版', () => {
  const sessionId = freshSession('se-menu-anchor')
  const face = faceOf(sessionId)
  // 这条提问被改过两次：成员表里站着的是替换版 19，位置号还是 8。
  // 读数给的是位置号（与这一行的身份一致），"会退回几条"却必须按站在表里那一版算。
  ctx.sessions.views.set(`${sessionId}#sessionEdit`, {
    positions: {
      8: {
        at: 8,
        versions: [
          { seq: 8, blocks: [{ type: 'text', text: '第一版' }], time: 1008, rowFrom: 8, rowTo: 19, turns: [1] },
          { seq: 19, blocks: [{ type: 'text', text: '最新一版' }], time: 1019, rowFrom: 19, rowTo: Number.MAX_SAFE_INTEGER, turns: [2] },
        ],
      },
    },
    nodes: [1, 19, 21],
    effectiveTurns: 1,
    quiet: { commandIds: [], wakeIds: [] },
    lastPrompt: { seq: 8, blocks: [{ type: 'text', text: '最新一版' }], time: 1019 },
  })
  contributions.get('edit')?.ui.run({ sessionId })
  const claim = activeClaim()
  assert.equal(claim?.token, '/edit#8 ', '用位置号：与这条提问行上那颗「编辑」按钮送出的 token 一字不差')
  assert.equal(face.hooks.editMode.getSnapshot()?.seq, 8, '编辑态记的也是位置号')
})

test('没有可编辑提问时点那一行：不动草稿，只说一句为什么没反应', () => {
  const sessionId = freshSession('se-menu-nothing')
  faceOf(sessionId)
  sessionInput.setDraft('用户正写的话')
  contributions.get('edit')?.ui.run({ sessionId })
  assert.equal(composerState().draft, '用户正写的话', '没得编辑就不该动框里的字')
  assert.ok(notices.some((item) => String(item.text).includes('editMenuNothing')),
    `要给一句交代，实际通知：${JSON.stringify(notices.map((item) => item.text))}`)
})

test('手敲整段 JSON 两种拼法都认：新拼法 /edit 与旧拼法 /edit-message 走同一条路', async () => {
  const sessionId = freshSession('se-handtyped')
  for (const spelling of ['/edit', '/edit-message']) {
    const picked = await sources().matchEnter?.({ sessionId }, `${spelling} {"seq":8,"text":"手敲的新问法"}`)
    assert.ok(picked?.claim !== undefined, `${spelling} 没被认下来`)
    assert.equal(picked?.claim.token, `${spelling} `, '芯片画的就该是用户敲的那一小段拼法')
    editPosts.length = 0
    const outcome = await picked?.claim.submit('{"seq":8,"text":"手敲的新问法"}')
    assert.deepEqual(outcome, { kind: 'success' })
    assert.equal(editPosts[0]?.body.args, '{"seq":8,"text":"手敲的新问法"}',
      '手敲那段 JSON 原样转发，不再二次包装成 payload')
  }
  // 裸一个 /edit 不在这里兜：那一下归菜单那一行的 action（先进编辑态才算数）
  assert.equal(await sources().matchEnter?.({ sessionId }, '/edit'), undefined)
})

test('裁决只认我们的 token：别人的 /goal 照旧归宿主的指令目录', async () => {
  const sessionId = freshSession('se-adjudicate')
  const source = sources()
  assert.notEqual(await source.matchEnter?.({ sessionId }, '/edit#8 随便改点'), undefined,
    '行首是我们的 token 就要认领这一行')
  assert.equal(await source.matchEnter?.({ sessionId }, '/goal 尽快发布'), undefined,
    '别人的 /goal 不能抢：那会破坏宿主的指令菜单')
  assert.equal(await source.matchEnter?.({ sessionId }, 'edit#8 少个斜杠'), undefined)
  assert.equal(await source.matchEnter?.({ sessionId }, '/edit# 没序号'), undefined)
  assert.equal(await source.matchEnter?.({ sessionId }, '/edit#abc 怪序号'), undefined)
  // 空格补全那条同步入口同一条解析口径。
  assert.notEqual(source.matchSpace?.({ sessionId }, '/edit#8')?.claim, undefined)
  assert.equal(source.matchSpace?.({ sessionId }, '/goal'), undefined)
})

test('刷新回来：宿主只凭 token 问我们要认领，编辑态能复原', async () => {
  const sessionId = freshSession('se-reload')
  // 宿主的草稿留存把芯片的 clipboard 形态带了回来：行首就是那段 token 文本。
  sessionInput.setDraft('/edit#8 改到一半')
  const claim = await sources().matchClaim?.({ sessionId }, '/edit#8')
  assert.equal(claim?.name, 'edit')
  assert.equal(claim?.token, '/edit#8 ')
  assert.equal(claim?.attachments, true)
  // 宿主重建芯片时会带着当前修订号来 CAS：这时没有插件侧的 arm 记录也应该接得上。
  assert.equal(sessionInput.beginCommand(claim, { start: 0, end: '/edit#8'.length, draftRev: composerState().draftRev }), true)
  assert.equal(composerState().phase, 'claimed')
  // 备份随刷新丢了：这时点取消就把这条编辑从发送框里清掉，不猜用户原来写了什么。
  faceOf(sessionId).cancelSessionEdit()
  assert.equal(composerState().draft, '')
})

test('正在发送时点编辑：只提示一句，不动发送框', () => {
  const sessionId = freshSession('se-busy')
  sessionInput.setDraft('我正要发的话')
  setComposerPhase('sending')
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '原来的问法', rolledBack: 0 })
  assert.deepEqual(notices, [{ level: 'error', text: 'sendBusy' }])
  assert.equal(composerState().draft, '我正要发的话', '提交事务里不许改草稿')
  assert.equal(face.hooks.editMode.getSnapshot(), null)
})

test('宿主说这份草稿此刻不能换（blocked）：同样只提示，不进编辑态', () => {
  const sessionId = freshSession('se-blocked')
  initializationBlocked = true
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '原来的问法', rolledBack: 0 })
  assert.deepEqual(notices, [{ level: 'error', text: 'sendBusy' }])
  assert.equal(composerState().draft, '')
  assert.equal(face.hooks.editMode.getSnapshot(), null)
  initializationBlocked = false
})

test('接不上芯片也不影响语义：正文留着 token，发送时由 matchEnter 兜底认领', async () => {
  const sessionId = freshSession('se-degraded')
  rejectBegin = true
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '原来的问法', rolledBack: 0 })
  rejectBegin = false
  assert.equal(composerState().draft, '/edit#8 原来的问法', '正文该照常写进发送框')
  assert.equal(composerState().claim, undefined, '芯片这一步确实没接上')
  assert.deepEqual(face.hooks.editMode.getSnapshot(),
    { seq: 8, owned: [], items: [], unstaged: [], dropped: [] }, '接不上芯片也算进入编辑态，取消按钮要能出现')

  // 用户在这样一份草稿里点发送：宿主按行首 token 把这行交给我们，语义完全一致。
  const claimed = await sources().matchEnter?.({ sessionId }, composerState().draft)
  assert.notEqual(claimed?.claim, undefined)
  const outcome = await claimed.claim.submit('原来的问法', {}, [])
  assert.equal(outcome.kind, 'success')
  assert.equal(editPosts[0]?.body.args, '{"seq":8,"text":"原来的问法"}')
})

test('冷会话（拿不到发送框控制面）点编辑：不炸、不进编辑态', () => {
  const sessionId = freshSession('se-cold')
  ctx.sessions.bind = false
  try {
    const face = faceOf(sessionId)
    face.armSessionEdit({ seq: 8, text: '原来的问法', rolledBack: 0 })
    assert.deepEqual(composerCalls, [], '拿不到控制面时不该对发送框做任何事')
    assert.equal(face.hooks.editMode.getSnapshot(), null)
    assert.deepEqual(notices, [])
  } finally {
    ctx.sessions.bind = true
  }
})

test('正文里的 @ 文件引用：编辑时也是宿主的引用芯片，不再是一长条路径文字', async () => {
  const sessionId = freshSession('se-chip-file')
  const note = '@C:\\work\\note.txt'
  statAnswers.set('C:\\work\\note.txt', 'present')
  const text = `只回答两个字：好的。参考 ${note} 后面还有话`
  faceOf(sessionId).armSessionEdit({ seq: 8, text, rolledBack: 0 })
  await settle()

  assert.equal(composerState().draft, `/edit#8 ${text}`, '贴芯片不能改正文一个字')
  const chips = stubChips()
  assert.equal(chips.length, 1, '没把 @ 引用换成宿主的引用芯片：用户看到的还是一长条 @绝对路径')
  assert.deepEqual(chips[0], {
    offset: text.indexOf(note) + '/edit#8 '.length,
    length: note.length,
    label: 'note.txt',
    appearance: 'file',
    ref: note,
    source: 'reference',
  }, '芯片要落在原来那段 @路径 上，显示名用文件名')

  const inserted = composerCalls.filter((call) => call.kind === 'insertReference')
  assert.equal(inserted.length, 1, '只该贴一枚引用芯片')
  // 行首那枚「编辑」芯片在宿主的 detect 坐标里只占一格 U+FFFC，不是 7 个字符（projection.ts:3-4）。
  assert.equal(inserted[0].span.start, 1 + 1 + text.indexOf(note),
    'detect 坐标要把行首芯片算成一格再加分隔空格，否则芯片会错到别的位置上')
  assert.equal(inserted[0].span.end, inserted[0].span.start + note.length)
  assert.deepEqual(inserted[0].ref, {
    source: 'reference', ref: note, label: 'note.txt', appearance: 'file', clipboardText: note,
  }, '芯片内容要照宿主自己插引用的那份数据（source 用宿主的 @ 源名 reference）')
  assert.deepEqual(stats, [{ sessionId, path: 'C:\\work\\note.txt' }], '要先问过宿主这条路径还在不在')
})

test('两处 @ 引用从后往前贴，每贴一枚都重新读宿主的修订号', async () => {
  const first = '@C:\\work\\a.txt'
  const second = '@C:\\work\\b.txt'
  const sessionId = freshSession('se-chip-two')
  // 存在性要在 freshSession 之后写：换会话时测试会把宿主的答案清单清空。
  statAnswers.set('C:\\work\\a.txt', 'present')
  statAnswers.set('C:\\work\\b.txt', 'present')
  const text = `参考 ${first} 和 ${second} 两个文件`
  faceOf(sessionId).armSessionEdit({ seq: 8, text, rolledBack: 0 })
  await settle()

  const chips = stubChips()
  assert.equal(chips.length, 2, '两处引用都要换成芯片')
  assert.deepEqual(chips.map((chip) => chip.label), ['a.txt', 'b.txt'], '顺序要跟着正文走')
  assert.deepEqual(chips.map((chip) => chip.offset),
    [text.indexOf(first) + '/edit#8 '.length, text.indexOf(second) + '/edit#8 '.length],
    '从后往前贴也不能挪动前面那段的位置')
  const inserted = composerCalls.filter((call) => call.kind === 'insertReference')
  assert.equal(inserted.length, 2)
  assert.ok(inserted[0].span.start > inserted[1].span.start, '要先贴右边那一枚，左边的偏移才不受影响')
  assert.equal(inserted[1].span.draftRev, inserted[0].span.draftRev + 1,
    '每贴一枚都要用宿主最新的修订号过 CAS（facade.ts:636），不能拿旧号连插两次')
  assert.equal(stats.length, 2, '两条路径各问一次')
})

test('目录引用也是芯片：宿主答"不是普通文件"就算存在', async () => {
  const dir = '@C:\\work\\docs/'
  const sessionId = freshSession('se-chip-dir')
  statAnswers.set('C:\\work\\docs/', 'directory')
  const text = `看看 ${dir} 里的东西`
  faceOf(sessionId).armSessionEdit({ seq: 8, text, rolledBack: 0 })
  await settle()
  const chips = stubChips()
  assert.equal(chips.length, 1, '目录引用也该换成芯片')
  assert.deepEqual(chips[0], {
    offset: text.indexOf(dir) + '/edit#8 '.length,
    length: dir.length,
    label: 'docs/',
    appearance: 'folder',
    ref: dir,
    source: 'reference',
  }, '目录芯片的显示名与类型照宿主口径（末段加斜杠、appearance 为 folder）')
})

test('路径不存在就不贴芯片：留着宿主的文本引用形态，正文一个字不改', async () => {
  const gone = '@C:\\work\\gone.txt'
  const sessionId = freshSession('se-chip-absent')
  const text = `参考 ${gone} 后面还有话`
  faceOf(sessionId).armSessionEdit({ seq: 8, text, rolledBack: 0 })
  await settle()
  assert.equal(stubChips().length, 0, '已经不存在的文件不该被贴成芯片')
  assert.equal(composerState().draft, `/edit#8 ${text}`, '不贴芯片时正文也不许多出别的东西')
  assert.equal(stats.length, 1)
})

test('问不出结论就不下结论：这次不贴芯片，也不把这次结论留着', async () => {
  const note = '@C:\\work\\later.txt'
  const sessionId = freshSession('se-chip-unknown')
  statAnswers.set('C:\\work\\later.txt', 'unknown')
  const text = `参考 ${note} 后面还有话`
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text, rolledBack: 0 })
  await settle()
  assert.equal(stubChips().length, 0, '问不出结论时保持文本引用形态')
  assert.equal(stats.length, 1)

  // 同一条路径再问一次就有了答案：说明插件没把"问不出结论"当成结论缓存下来。
  statAnswers.set('C:\\work\\later.txt', 'present')
  face.armSessionEdit({ seq: 8, text, rolledBack: 0 })
  await settle()
  assert.equal(stats.length, 2, '上次没结论的路径要重新问，不能一口咬定不存在')
  assert.equal(stubChips().length, 1, '这回存在就贴上芯片')
})

test('用户抢先改了正文：停手，不去动他正在写的东西', async () => {
  const note = '@C:\\work\\race.txt'
  const sessionId = freshSession('se-chip-race')
  statAnswers.set('C:\\work\\race.txt', 'present')
  const text = `参考 ${note} 后面还有话`
  faceOf(sessionId).armSessionEdit({ seq: 8, text, rolledBack: 0 })
  // 芯片要等宿主答"路径在不在"才贴，这一空档里用户接着打字（宿主改了文档、推进 rev）。
  assert.equal(stubUserEdits(3, '喂，'), true, '替身没能模拟用户在正文中间插字')
  await settle()
  assert.equal(stubChips().length, 0, '左边被改过就整批停手，别把芯片贴错位置')
  assert.equal(composerCalls.filter((call) => call.kind === 'insertReference').length, 0,
    '停手 = 连宿主那一步都不调用')
  assert.match(composerState().draft, /喂，/u, '用户刚打的字必须还在')
})

test('发送框不受理插入时不贴芯片（宿主 canInsertReferences 给 false）', async () => {
  const note = '@C:\\work\\blocked.txt'
  const sessionId = freshSession('se-chip-refused')
  statAnswers.set('C:\\work\\blocked.txt', 'present')
  const text = `参考 ${note} 后面还有话`
  refsBlocked = true
  faceOf(sessionId).armSessionEdit({ seq: 8, text, rolledBack: 0 })
  await settle()
  assert.equal(stubChips().length, 0, '宿主不受理就不该硬贴')
  assert.equal(composerState().draft, `/edit#8 ${text}`, '贴不上也不影响正文与发送')
})

test('取消编辑：用户草稿里原有的引用芯片按原位还回去', async () => {
  const sessionId = freshSession('se-chip-cancel')
  const mine = '@C:\\work\\mine.txt'
  const held = `我正要发的话 ${mine}`
  sessionInput.setDraft(held)
  // 用户自己从 @ 菜单里选的：发送框里是一枚芯片（剪贴板文本仍是那段 @路径）。
  assert.equal(sessionInput.insertReference(
    { source: 'reference', ref: mine, label: 'mine.txt', appearance: 'file', clipboardText: mine },
    { start: 7, end: 7 + mine.length, draftRev: composerState().draftRev },
  ), true, '替身没能贴出用户自己的引用芯片')
  assert.equal(stubChips().length, 1)
  // 芯片后面宿主会补一个参数分隔空格（editor/runtime.ts:315-324），所以照"贴完之后的样子"取备份基准。
  const heldNow = composerState().draft

  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '要编辑的正文', rolledBack: 0 })
  assert.equal(composerState().draft, '/edit#8 要编辑的正文', '覆盖后发送框里是这次编辑')
  assert.equal(stubChips().length, 0, '这次编辑的正文里没有引用，本来就不该有芯片')

  face.cancelSessionEdit()
  assert.equal(composerState().draft, heldNow, '取消要把用户那份草稿原样还回去（连宿主补的那个分隔空格）')
  assert.deepEqual(stubChips(), [{
    offset: 7, length: mine.length, label: 'mine.txt', appearance: 'file', ref: mine, source: 'reference',
  }], '还回去的不只是文本：用户自己贴的引用芯片也要按原位复原')
})

// ---- 编辑阶段的附件：图片交给宿主的附件栏，进不去的列在发送框上方那一排 --------

const IMAGE_BLOCK = {
  type: 'image',
  attachment: { attachmentId: 'sha256:img-1', mediaType: 'image/png', bytes: 90, width: 8, height: 6, name: '草地.png' },
}
const FILE_BLOCK = {
  type: 'file',
  attachment: { attachmentId: 'sha256:file-1', name: '说明.pdf', bytes: 2048 },
}
const TWO_ITEMS = [
  { id: 'sha256:img-1', kind: 'image', name: '草地.png', mediaType: 'image/png', bytes: 90, width: 8, height: 6, ref: IMAGE_BLOCK.attachment },
  { id: 'sha256:file-1', kind: 'file', name: '说明.pdf', bytes: 2048, ref: FILE_BLOCK.attachment },
]
const dockItems = (tree) => find(tree, (node) => String(node.props?.className ?? '') === 'dshsession-attach')
/** 替身 React 不展开函数组件：要看子组件画了什么，得照宿主那样自己调一次。 */
const dockThumbs = (tree) => find(tree, (node) => typeof node.type === 'function' && node.type.name === 'AttachmentThumb')
  .map((node) => node.type(node.props))
  .filter((node) => node !== null && node !== undefined)
const dockToggles = (tree) => find(tree, (node) => node.props?.['data-dshsession-action'] === 'toggle-attachment')

test('图片与文件都交给宿主自己的附件栏：那一排不再出现', async () => {
  const sessionId = freshSession('se-stage-both')
  ctx.sessions.readable.set('sha256:img-1', new Uint8Array([1, 2, 3]))
  fileBytes.set('sha256:file-1', new Uint8Array([4, 5, 6, 7]))
  faceOf(sessionId).armSessionEdit({ seq: 8, text: '带图和文件的问法', rolledBack: 0, attachments: TWO_ITEMS })
  await settle()
  assert.deepEqual(rails, [
    { name: '草地.png', size: 3, type: 'image/png' },
    { name: '说明.pdf', size: 4, type: '' },
  ], '两件都要交给宿主发送框自己的选文件入口；文件不带 MIME，宿主的 createDrafts 才按通用文件卡片处理')
  assert.deepEqual(composerState().attachmentIds, ['draft-1', 'draft-2'], '宿主 intake 生成的草稿附件都挂在发送框上')
  assert.equal(dockSeat.Component(dockProps(sessionId)), null, '两件都进了发送框内部，那一排就该整排不出现')
})

test('已入库文件的字节走本插件那条只读路由，图片仍走宿主的公开读取接口', async () => {
  const sessionId = freshSession('se-stage-fetch')
  ctx.sessions.readable.set('sha256:img-1', new Uint8Array([1, 2, 3]))
  fileBytes.set('sha256:file-1', new Uint8Array([4, 5, 6, 7]))
  faceOf(sessionId).armSessionEdit({ seq: 8, text: '带图和文件的问法', rolledBack: 0, attachments: TWO_ITEMS })
  await settle()
  assert.equal(fetches.length, 1, '只有文件需要走这条路由：图片有宿主公开的 readAttachment')
  assert.ok(fetches[0].startsWith('session-expand/attachment?'),
    `要用文档相对写法取宿主半区登记的那条路由，实际：${fetches[0]}`)
  const url = new URL(fetches[0], 'http://localhost')
  assert.equal(url.searchParams.get('id'), 'sha256:file-1')
  assert.equal(url.searchParams.get('name'), '说明.pdf', '名字要照 durable 引用原样给回去：宿主按它定位那份只读硬链接')
  assert.equal(url.searchParams.get('bytes'), '2048', '字节数是宿主读取时要核对的一项')
  assert.equal(rails[1].size, 4, '交给宿主栏的是路由读回来的字节，不是引用里记的那个数字')
})

test('两件都搬进栏就不再从记录里带；同一件不会两份', async () => {
  const sessionId = freshSession('se-stage-keep')
  ctx.sessions.readable.set('sha256:img-1', new Uint8Array([1, 2, 3]))
  fileBytes.set('sha256:file-1', new Uint8Array([4, 5, 6, 7]))
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '带图和文件的问法', rolledBack: 0, attachments: TWO_ITEMS })
  await settle()
  assert.deepEqual(face.hooks.editMode.getSnapshot()?.owned, ['sha256:img-1', 'sha256:file-1'],
    '接管名单要记下这条自带的每一件，交出去哪些随后才算得清')
  assert.deepEqual(face.hooks.editMode.getSnapshot()?.unstaged, [], '两件都搬成了，没有需要点名保留的')
  // 宿主提交时把栏里的东西交回来：两件都作为新附件进命令
  await hostSend('带图和文件的问法', [
    { type: 'file', receiptId: 'draft-1' },
    { type: 'file', receiptId: 'draft-2' },
  ])
  assert.equal(editPosts[0]?.body.args, '{"seq":8,"text":"带图和文件的问法","keepAttachments":[]}',
    '已经交进宿主栏的都不再从记录里带，否则同一件会两份')
  assert.deepEqual(editPosts[0]?.body.attachments, [
    { type: 'file', receiptId: 'draft-1' },
    { type: 'file', receiptId: 'draft-2' },
  ])
})

test('文件字节取不回时不做退化作图：那一排列它、仍从记录里带上，并用宿主通知条说明', async () => {
  const sessionId = freshSession('se-stage-file-failed')
  ctx.sessions.readable.set('sha256:img-1', new Uint8Array([1, 2, 3]))
  // fileBytes 里不放：这条路由答非 2xx，界面就当没搬成
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '带图和文件的问法', rolledBack: 0, attachments: TWO_ITEMS })
  await settle()
  assert.deepEqual(rails.map((item) => item.name), ['草地.png'], '读不出字节就不该往宿主栏里塞东西')
  const tree = dockSeat.Component(dockProps(sessionId))
  assert.deepEqual(dockItems(tree).map((node) => node.props['data-dshsession-attachment']), ['sha256:file-1'],
    '那一排只列没搬成的那件')
  assert.match(textIn(tree), /2048 B/u, '按宿主页的口径显示名字与体积（只有图片能预览）')
  assert.deepEqual(find(dockThumbs(tree), (node) => node.type === 'img').length, 0, '文件不画成缩略图')
  assert.ok(notices.some((item) => item.level === 'info' && String(item.text).includes('stageSkipped')),
    `要用宿主自己的通知条说明一句，实际：${JSON.stringify(notices)}`)
  face.toggleSessionAttachment('sha256:file-1')
  assert.deepEqual(dockItems(dockSeat.Component(dockProps(sessionId)))
    .map((node) => node.props['data-dshsession-state']), ['dropped'], '关掉的那件要标出来')
  await hostSend('带图和文件的问法', [{ type: 'file', receiptId: 'draft-1' }])
  assert.equal(editPosts[0]?.body.args, '{"seq":8,"text":"带图和文件的问法","keepAttachments":[]}',
    '图片交在栏里、文件被关掉：保留名单就是空的')
})

test('图片取不回字节时那一排列图片：仍从记录里带上，一件不凭空少', async () => {
  const sessionId = freshSession('se-stage-failed')
  fileBytes.set('sha256:file-1', new Uint8Array([4, 5, 6, 7]))
  // 一个 readable 都不放：宿主说这张图读不出来
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '带图和文件的问法', rolledBack: 0, attachments: TWO_ITEMS })
  await settle()
  assert.deepEqual(rails.map((item) => item.name), ['说明.pdf'], '读不出字节就不该往宿主栏里塞东西')
  const tree = dockSeat.Component(dockProps(sessionId))
  assert.deepEqual(dockItems(tree).map((node) => node.props['data-dshsession-attachment']), ['sha256:img-1'],
    '读失败的图片要在那一排上看得见（它没进栏）')
  assert.equal(dockThumbs(tree).length, 1, '那一排上每件配一个记号，但不作退化作图')
  assert.deepEqual(find(dockThumbs(tree), (node) => node.type === 'img').length, 0,
    '搬不成的图片不画插件自己的缩略图')
  await hostSend('带图和文件的问法', [{ type: 'file', receiptId: 'draft-1' }])
  assert.equal(editPosts[0]?.body.args,
    '{"seq":8,"text":"带图和文件的问法","keepAttachments":["sha256:img-1"]}',
    '没交进栏里的都得从记录里带上：一张都不能凭空少')
})

test('用户在宿主栏里把这张图点掉，这次编辑就真的不带它', async () => {
  const sessionId = freshSession('se-stage-removed')
  ctx.sessions.readable.set('sha256:img-1', new Uint8Array([1, 2, 3]))
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '带图的问法', rolledBack: 0, attachments: [TWO_ITEMS[0]] })
  await settle()
  assert.equal(sessionInput.removeAttachment('draft-1'), true, '宿主栏里的删除要能用')
  assert.equal(dockSeat.Component(dockProps(sessionId)), null, '在栏里删掉不算"没搬成"，那一排不该冒出来')
  await hostSend('带图的问法')
  assert.equal(editPosts[0]?.body.args, '{"seq":8,"text":"带图的问法","keepAttachments":[]}',
    '已经交进栏里的不再从记录里带：用户在栏里删掉就等于这次编辑不要它（也不会又冒出一份）')
})

test('同一条重新进编辑：先把上次搬进栏里的摘掉，不堆两份同样的一件', async () => {
  const sessionId = freshSession('se-stage-rearm')
  ctx.sessions.readable.set('sha256:img-1', new Uint8Array([1, 2, 3]))
  fileBytes.set('sha256:file-1', new Uint8Array([4, 5, 6, 7]))
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '带图和文件的问法', rolledBack: 0, attachments: TWO_ITEMS })
  await settle()
  face.armSessionEdit({ seq: 8, text: '带图和文件的问法', rolledBack: 0, attachments: TWO_ITEMS })
  await settle()
  for (const id of ['draft-1', 'draft-2']) {
    assert.ok(composerCalls.some((call) => call.kind === 'removeAttachment' && call.id === id),
      `重新 arm 要先撤销上一次搬进去的那份 ${id}`)
  }
  assert.deepEqual(composerState().attachmentIds, ['draft-3', 'draft-4'], '栏里每件只剩一份，不该堆出两份')
  assert.equal(rails.length, 4, '两次 arm 各交给宿主两件')
})

test('取消编辑：搬进宿主栏的图片与文件一起作废，草稿与附件回到编辑前', async () => {
  const sessionId = freshSession('se-stage-cancel')
  ctx.sessions.readable.set('sha256:img-1', new Uint8Array([1, 2, 3]))
  fileBytes.set('sha256:file-1', new Uint8Array([4, 5, 6, 7]))
  sessionInput.setDraft('用户原来写的草稿')
  sessionInput.addAttachments(['att-mine'])
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '带图和文件的问法', rolledBack: 0, attachments: TWO_ITEMS })
  await settle()
  await settle()
  assert.deepEqual(composerState().attachmentIds, ['att-mine', 'draft-1', 'draft-2'], '编辑中：两件都在宿主栏里')
  face.cancelSessionEdit()
  assert.deepEqual(composerState().attachmentIds, ['att-mine'], '取消要把搬进去的两件都从栏里撤掉，只留用户自己那份')
  assert.equal(dockSeat.Component(dockProps(sessionId)), null, '那一排跟着编辑态一起收起')
})

test('这条本来没带附件：不接管任何东西，那一排不出现，命令也不带保留名单', async () => {
  const sessionId = freshSession('se-stage-none')
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '原来的问法', rolledBack: 0 })
  await settle()
  assert.equal(dockSeat.Component(dockProps(sessionId)), null, '没东西可管就不长这一排')
  assert.deepEqual(rails, [])
  assert.deepEqual(fetches, [], '没文件就不该去取那条路由')
  await hostSend('原来的问法')
  assert.equal(editPosts[0]?.body.args, '{"seq":8,"text":"原来的问法"}',
    '没接管过原附件就不送 keepAttachments：命令侧一律保留，刷新恢复与手敲命令都不会因此丢东西')
})

test('durable 引用里没带字节数就不去取路由：按没搬成处理，仍从记录里带上', async () => {
  const sessionId = freshSession('se-stage-no-bytes')
  const face = faceOf(sessionId)
  face.armSessionEdit({
    seq: 8,
    text: '带文件的问法',
    rolledBack: 0,
    attachments: [{ id: 'sha256:file-1', kind: 'file', name: '说明.pdf', ref: FILE_BLOCK.attachment }],
  })
  await settle()
  assert.deepEqual(fetches, [], '点不清字节数就不发这次读取')
  assert.deepEqual(dockItems(dockSeat.Component(dockProps(sessionId)))
    .map((node) => node.props['data-dshsession-attachment']), ['sha256:file-1'])
  await hostSend('带文件的问法')
  assert.equal(editPosts[0]?.body.args, '{"seq":8,"text":"带文件的问法","keepAttachments":["sha256:file-1"]}')
})

test('换一条接着编辑：接管名单换成那一条的，从全部带上重新算', async () => {
  const sessionId = freshSession('se-stage-retarget')
  ctx.sessions.readable.set('sha256:img-1', new Uint8Array([1, 2, 3]))
  const face = faceOf(sessionId)
  // 第一条：文件这次取不到字节，所以它在那一排上，并被关掉
  face.armSessionEdit({ seq: 8, text: '第一条', rolledBack: 0, attachments: TWO_ITEMS })
  await settle()
  dockToggles(dockSeat.Component(dockProps(sessionId)))[0].props.onClick()
  assert.deepEqual(face.hooks.editMode.getSnapshot()?.dropped, ['sha256:file-1'], '先关掉没搬成的那一件')
  // 清空发送框又点了一次「编辑」：这是一次新的接管，开关与"没搬成"名单都不该偷偷沿用
  fileBytes.set('sha256:file-1', new Uint8Array([4, 5, 6, 7]))
  face.armSessionEdit({ seq: 20, text: '第二条', rolledBack: 0, attachments: [TWO_ITEMS[1]] })
  await settle()
  assert.deepEqual(face.hooks.editMode.getSnapshot()?.owned, ['sha256:file-1'])
  assert.deepEqual(face.hooks.editMode.getSnapshot()?.unstaged, [], '这次文件搬得进去了')
  assert.equal(dockSeat.Component(dockProps(sessionId)), null, '搬成了就不该再出现在那一排')
  assert.deepEqual(composerState().attachmentIds, ['draft-2'], '上一次搬进去的那份已经撤掉，这次只留一份')
  assert.deepEqual(face.hooks.editMode.getSnapshot()?.dropped, [],
    '重新进编辑要从"全部带上"重新算：那一排上看得见的状态要跟实际送出去的一致')
  await hostSend('第二条', [{ type: 'file', receiptId: 'draft-2' }])
  assert.equal(editPosts[0]?.body.args, '{"seq":20,"text":"第二条","keepAttachments":[]}')
})


/** 宿主的写入晚落地时，插件那边还要核对几轮（40ms × 5）；测试跟着等一小会儿再判。 */
const waitChips = async () => {
  await new Promise((resolve) => { setTimeout(resolve, 420) })
  await settle(4)
}

test('宿主换正文晚一拍落地时，重复点「编辑」不吃正文（真浏览器里实测到的那个 bug）', async () => {
  const sessionId = freshSession('se-rearm-late')
  initializationLandsLater = true
  const face = faceOf(sessionId)
  const body = '你只回答一个词：天空是什么颜色？'
  face.armSessionEdit({ seq: 8, text: body, rolledBack: 0 })
  await settle()
  assert.equal(composerState().claim?.name, 'edit', '第一次进编辑：芯片要贴上')
  // 再点一次「编辑」：这是一次新的接管，可此刻框里行首还是上一枚**活芯片**（detect 里只占一格）。
  face.armSessionEdit({ seq: 8, text: body, rolledBack: 0 })
  assert.equal(composerState().draft, `/edit#8 ${body}`,
    '再点一次「编辑」的当下就不该碰正文（早先这里当场把「你只回答一」五个字吃掉了）')
  await waitChips()
  assert.equal(composerState().draft, `/edit#8 ${body}`, '晚落地的那次写入也不许改动正文')
  assert.equal(composerState().claim?.name, 'edit', '宿主的写入把芯片顶掉之后要把它贴回来')
  assert.equal(face.hooks.editMode.getSnapshot()?.seq, 8, '编辑态也要一起回来，界面上才有红色 ✕')
})

test('换一条接着编辑（宿主写入延后落地）：新那条正文一字不少，芯片与编辑态都跟过来', async () => {
  const sessionId = freshSession('se-retarget-late')
  initializationLandsLater = true
  const face = faceOf(sessionId)
  face.armSessionEdit({ seq: 8, text: '第一条的正文', rolledBack: 0 })
  await settle()
  face.armSessionEdit({ seq: 20, text: '第二条的正文', rolledBack: 0 })
  await waitChips()
  assert.equal(composerState().draft, '/edit#20 第二条的正文',
    '换目标时正文一个字都不能少｜calls=' + JSON.stringify(composerCalls.map((call) => call.kind)))
  assert.equal(composerState().claim?.name, 'edit', '新那条的芯片要贴上')
  assert.equal(face.hooks.editMode.getSnapshot()?.seq, 20, '编辑态要跟到新那条上')
})

test('芯片主干按界面语言显示：中文是 /编辑#8，英文仍是 /edit#8，两种写法都认', async () => {
  const zh = freshSession('se-token-zh')
  ctx.locale.tokenBase = '/编辑#'
  faceOf(zh).armSessionEdit({ seq: 8, text: '中文界面的问法', rolledBack: 0 })
  await settle()
  assert.equal(composerState().draft, '/编辑#8 中文界面的问法', '中文界面不该还顶着一串英文')
  assert.equal(composerState().claim?.name, 'edit', '换主干不影响芯片贴得上')
  assert.equal(composerState().claim?.token, '/编辑#8 ', '交给宿主的 token 是"拼法 + 一个参数分隔"')
  // 换回英文界面：中文写法仍要认得 —— 草稿可能带着它刷新回来，也可能被复制粘贴过来。
  const en = freshSession('se-token-en')
  const source = sources()
  sessionInput.setDraft('/编辑#8 上次留下的中文标记')
  assert.notEqual(await source.matchEnter?.({ sessionId: en }, '/编辑#8 上次留下的中文标记'), undefined,
    '英文界面也要认中文主干的 token，不然那次编辑就当成普通新消息发出去了')
  assert.notEqual(source.matchSpace?.({ sessionId: en }, '/编辑#9')?.claim, undefined)
  assert.equal(await source.matchEnter?.({ sessionId: en }, '/编辑#x 怪序号'), undefined,
    '认两种主干不等于放开形状：序号仍要纯数字')
  assert.equal(composerState().draft, '/编辑#8 上次留下的中文标记', '认 token 不改草稿一个字')
})
test('卸载收尾：还回还停在编辑态的草稿、撤掉阻挡、扫走样式与补全源', () => {
  // 发送框是全页面共用的一份：两条会话前后各编辑一次，卸载时才看得出"该还哪一份"。
  const keep = freshSession('se-teardown-keep')
  sessionInput.setDraft('用户原来写的草稿')
  const first = faceOf(keep)
  first.armSessionEdit({ seq: 8, text: '第一条编辑', rolledBack: 0 })
  assert.equal(composerState().draft, '/edit#8 第一条编辑')
  // 用户后来把正文改成别的了：这条会话的备份这时不该再被还回去。
  sessionInput.setDraft('用户后来自己写的发言')
  // 用户那份草稿里还带着他自己挑的一枚 `@` 引用芯片：卸载时要连芯片一起还回去。
  const mine = '@C:\\work\\keep.txt'
  const at = composerState().draft.length
  assert.equal(sessionInput.insertReference(
    { source: 'reference', ref: mine, label: 'keep.txt', appearance: 'file', clipboardText: mine },
    { start: at, end: at, draftRev: composerState().draftRev },
  ), true, '替身没能把用户自己的引用芯片贴进草稿')
  const held = composerState().draft
  assert.deepEqual(stubChips().map((chip) => chip.label), ['keep.txt'])

  // 第二条会话：发送框里仍停在这次编辑的内容上（行首 token 还在），卸载要把编辑前的草稿还回来。
  const restored = 'se-teardown-back'
  const second = faceOf(restored)
  second.armSessionEdit({ seq: 9, text: '要编辑的正文', rolledBack: 0 })
  assert.equal(composerState().draft, '/edit#9 要编辑的正文')

  ctx.runDisposers()

  assert.equal(composerState().draft, held,
    '停在自己的编辑内容上时，卸载要把用户的原草稿还回去；已经改成别的就不抢')
  assert.deepEqual(stubChips().map((chip) => chip.label), ['keep.txt'],
    '还回去的不只是文本：用户草稿里那枚引用芯片也要按原位复原')
  const settled = blocks.filter((entry) => entry.sessionId === restored)
  assert.ok(settled.length > 0 && settled.at(-1).block === undefined, '卸载要撤掉发送框阻挡')
  for (const sessionId of [keep, restored]) {
    assert.equal(styleElements.get(`data-dshsession-style#${sessionId}`), undefined, '卸载要扫走本会话的样式')
  }
  assert.equal(registeredSources.length, 0, '卸载要把登记的补全源撤掉')
})

// ---- 编辑时把正文里的 @ 文件引用换回宿主的引用芯片 --------------------------
