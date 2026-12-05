/**
 * 钉住「条目注入面 → 组件取用属性」这层契约，防止上一轮那类崩溃再发生：
 * 宿主把条目 `inject` 的成员**平铺**进组件属性，`hooks` 舱里的可观察源绑定成 `use<名字>`
 * （packages/client/ui-slots/src/client/index.ts:601-625；官方用法见
 * packages/client/ui-chat/src/client/chat/AssistantNodeView.tsx:20）。
 * 组件若去读一个不存在的整体对象（例如 `props.face`），整行会当场抛错，
 * 宿主保险丝把它换成空占位（packages/client/ui-renderer/src/client/scoped-slots.tsx:481-487），
 * 表现就是消息气泡凭空消失。
 *
 * 跑法：`pnpm test`（先 build 再 node --test）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const source = await readFile(new URL('../src/client.ts', import.meta.url), 'utf8')
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

/** 宿主在这一类座位上平铺给组件的标准属性（本插件用到的那一小块）。 */
const HOST_PROPS = new Set([
  'node', 't', 'sessionId', 'useProjection', 'useAccess', 'useChat',
  'renderFactorySlot', 'renderSlotChain', 'renderSlot', 'loadImage',
  'openFile', 'forkAt', 'inspectCall', 'inspectRequest', 'cwd',
  'turnProcess', 'stepRunsGrouped', 'useInput', 'inputActions', 'useConversation',
])

/** 注入面的顶层成员名（`const face: EditFace = { … }` 那段对象字面量的键）。 */
const faceBody = (() => {
  const start = source.indexOf('const face: EditFace = {')
  assert.ok(start >= 0, '找不到注入面 faceFor 里的对象字面量')
  const end = source.indexOf('\n          }', start)
  return source.slice(start, end)
})()
const faceKeys = [...faceBody.matchAll(/^ {12}([A-Za-z]\w*):/gmu)].map((match) => match[1] ?? '')
assert.ok(faceKeys.length >= 2, `注入面成员异常：${faceKeys.join(', ')}`)

/** `hooks: { draft: store, editView: views }` → 宿主绑定成 `useDraft` / `useEditView`；其余成员原样平铺。 */
const hooksBlock = (() => {
  const start = faceBody.indexOf('hooks: {')
  if (start < 0) return ''
  return faceBody.slice(start, faceBody.indexOf('}', start))
})()
const hookNames = [...hooksBlock.matchAll(/([A-Za-z]\w*):\s*(?:store|views)\b/gu)]
  .map((match) => `use${(match[1] ?? '').charAt(0).toUpperCase()}${(match[1] ?? '').slice(1)}`)
assert.ok(hookNames.includes('useDraft') && hookNames.includes('useEditView'),
  `hooks 舱要同时给出草稿与版本视图两个可观察源，实为：${hookNames.join(', ')}`)
const derivedProps = new Set([...faceKeys.filter((key) => key !== 'hooks'), ...hookNames])

/** 组件实际读到的属性：`props.<名字>`。 */
const readProps = new Set(
  [...source.matchAll(/\bprops\.([A-Za-z]\w*)/gu)].map((match) => match[1] ?? ''),
)

test('注入面的成员都以平铺属性出现，组件不会去读一个整体对象', () => {
  assert.ok(hookNames.length >= 1, 'hooks 舱至少要有一个可观察源')
  assert.ok(!readProps.has('face'), '组件仍在读 props.face：注入面是平铺的，不会有这个键')
  for (const name of hookNames) {
    assert.ok(readProps.has(name), `组件应当通过 ${name} 取用草稿状态（宿主绑定的名字）`)
  }
})

test('组件读到的每个属性都有明确来源：宿主标准属性或本插件注入成员', () => {
  const unexplained = [...readProps].filter((name) => !HOST_PROPS.has(name) && !derivedProps.has(name))
  assert.deepEqual(unexplained, [], `这些属性没有任何来源，运行时会拿到 undefined：${unexplained.join(', ')}`)
})

test('只登记用户行一处座位，并带上注入面', () => {
  const registrations = [...source.matchAll(/ctx\.slots\.register\(\{([\s\S]*?)\}, (UserRow|EditorPanel|EditBubble)\)/gu)]
  assert.equal(registrations.length, 1, `应只有用户消息行一处登记，实为 ${String(registrations.length)} 处`)
  for (const match of registrations) {
    const options = match[1] ?? ''
    assert.ok(/inject:\s*faceFor/u.test(options), `${match[2]} 的登记没有带上注入面`)
    assert.ok(/locale: NS/u.test(options), `${match[2]} 的登记没有声明文案命名空间`)
  }
  // keyed 座位的顶替口径：同 key 同 priority 宿主会抛错，最低 priority 才渲染，
  // 所以必须显式写一个比宿主 0 更低的值，而不是赌注册顺序。
  const priority = /priority:\s*(-?\d+)/u.exec(registrations[0]?.[1] ?? '')?.[1]
  assert.ok(priority !== undefined && Number(priority) < 0,
    `用户行登记要用负 priority 顶掉宿主的 0，实为 ${String(priority)}`)
  const userRegistration = registrations.find((match) => match[2] === 'user' || (match[1] ?? '').includes("key: 'user'"))
  assert.ok(userRegistration !== undefined, "没有找到 key: 'user' 的登记")
  // 反过来：一个子座位只能被一份条目声明（ui-slots/src/client/index.ts:1316-1321）。
  // 我们重复声明 `conversation.chat.user.before` 会把宿主自己的用户行登记挤到注册失败：
  // 控制台从此常驻一条 error，插件停用后用户行连兜底渲染器都没有（真机浏览器实测）。
  // 所以接管这一行时**不带** children 声明，让宿主保持完整。
  assert.ok(!(userRegistration[1] ?? '').includes('conversation.chat.user.before'),
    '用户行登记不该重复声明宿主的子座位 conversation.chat.user.before')
  assert.ok(!(userRegistration[1] ?? '').includes('children:'),
    '顶替 keyed 座位时不要再声明 children：声明权只有一份')
})

test('编辑器不再挂到输入区浮层，而是就在用户行里原地展开', () => {
  // conversation.input.overlay 是宿主的零高自定位弹层锚（条目要自己 bottom:100% 定位），
  // 常驻面板放那里会被输入卡片图层盖住：这就是「点了编辑却什么都不出来」的成因。
  assert.ok(!source.includes("'conversation.input.overlay'"), '又把编辑器挂回输入区浮层了')
  assert.ok(/if \(editingHere\) return h\(EditBubble, props\)/u.test(source),
    '用户行没有在编辑态就地换成 EditBubble')
})

test('固定名 hooks 舱的调用都带 selector（宿主绑定不接受空调用）', () => {
  // 宿主把条目 inject.hooks 里的**固定名**源绑成 use<Name>(selector, equal?)，绑定函数直接把它
  // 交给 useSyncExternalStoreWithSelector 调用（packages/client/ui-renderer/src/client/bind.ts:20-25）。
  // 少传 selector 就是 "selector is not a function"：整条座位条目被保险丝换成空占位，
  // 表现成「点一下编辑，用户气泡全没了」。keyed 家族（宿主的 useProjection）才允许只给键。
  const bare = [...source.matchAll(/\buse[A-Z]\w*\(\s*\)/gu)].map((match) => match[0])
  assert.deepEqual(bare, [], `这些 hook 调用没有传 selector：${bare.join(', ')}`)
  assert.match(source, /useProjection as \(key: string\)/u, '投影读数要走 keyed 家族的取键口径')
})

/**
 * 宿主官方零件：接管用户行时被顶掉的外观都要从这里拿。组件走 `h(名字, …)`。
 * 徽标改成版本切换器后不再用 `Tag`；箭头用宿主官方 chevron，不自绘 `<` `>` 文本。
 */
const OFFICIAL_COMPONENTS = [
  'Button', 'IconCheckOutlineRegular', 'IconCopyOutlineRegular', 'IconEditOutlineRegular',
  'IconChevronLeftOutlineRegular', 'IconChevronRightOutlineRegular', 'Tooltip', 'UserMessageBubble',
]

test('行里的零件来自宿主官方件，不再由插件自绘外观', () => {
  const SPECIFIER = '@deepseek-ai/dsh-client-ui-primitives/client'
  assert.ok(source.includes(`require('${SPECIFIER}')`), `浏览器半区没有向模块表要 ${SPECIFIER}`)
  for (const name of OFFICIAL_COMPONENTS) {
    assert.ok(new RegExp(`\\bh\\(${name},`, 'u').test(source), `官方件 ${name} 取进来了却没被用上`)
  }
  // 复制要用宿主官方钩子，不能再去碰 navigator。
  assert.ok(!/navigator\.clipboard/u.test(source), '复制要走宿主官方 useClipboardCopy')
  assert.ok(/\buseClipboardCopy\(/u.test(source), '没有调用宿主官方复制钩子')
  // 用了宿主的包就得声明：宿主提供的包走 peer，类型核对走 dev 钉版。
  assert.ok(typeof pkg.peerDependencies?.['@deepseek-ai/dsh-client-ui-primitives'] === 'string',
    'peerDependencies 没声明宿主通用组件包')
})

test('点名隐藏只用宿主已有的行身份钩子，不自己造接口、也不按类别批量藏命令行', () => {
  // 宿主把每行的身份挂在 data-chat-node-key 上（ui-chat/src/client/chat/ChatNodeSeat.tsx:167），
  // 键的算法是 `${kind.length}:${kind}${id}`（ui-conversation/src/client/contract/conversation.ts:338-340）。
  assert.match(source, /data-chat-node-key/u, '没有按宿主挂在行上的身份键点名隐藏')
  assert.ok(/return `\$\{kind\.length\}:\$\{kind\}\$\{id\}`/u.test(source),
    '宿主行键算法被改动：要跟 conversationContextKey 重新核对')
  assert.match(source, /\$\{scope\} \[data-chat-node-key="/u, '点名规则要限定在本会话里，不能全局生效')
  // 身份清单来自宿主读数 quiet：浏览器半区不自己扫事件、不自己猜 id。
  assert.ok(!source.includes("'command/run'"), '浏览器半区不该自己去扫命令事件认身份')
  const at = source.indexOf('const HIDE_KINDS')
  const hideKinds = source.slice(at, source.indexOf(']', at))
  assert.ok(!hideKinds.includes("'command'"),
    '命令行不能按类别批量隐藏：那会把别人的 /goal、/compact 留痕一起吃掉')
})
