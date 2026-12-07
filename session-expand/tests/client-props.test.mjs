/**
 * 钉住「条目注入面 → 组件取用属性」与「编辑走宿主发送框」这两层契约。
 *
 * 前一半防的是上一轮那类崩溃：宿主把条目 `inject` 的成员**平铺**进组件属性，
 * `hooks` 舱里的可观察源绑定成 `use<名字>`（packages/client/ui-slots/src/client/index.ts:601-625；
 * 官方用法见 packages/client/ui-chat/src/client/chat/AssistantNodeView.tsx:20）。
 * 组件若去读一个不存在的整体对象（例如 `props.face`），整行会当场抛错，
 * 宿主保险丝把它换成空占位（packages/client/ui-renderer/src/client/scoped-slots.tsx:481-487），
 * 表现就是消息气泡凭空消失。
 *
 * 后一半钉的是这次的形态：编辑器不在气泡里，而是宿主的发送框；
 * 编辑态、附件、菜单位置都只经宿主公开门面（`ctx.conversation.input` 与 `ctx.inputTriggers`），
 * 插件不碰宿主的内部实现，也不给自己造接口。
 *
 * 跑法：`pnpm test`（先 build 再 node --test）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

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
for (const verb of ['toggleSessionAttachment', 'attachmentImageUrl', 'peekAttachmentImageUrl']) {
  assert.ok(source.includes(`${verb}:`), `注入面少了 ${verb}：清单上的开关与缩略图就没来源了`)
}

/** `hooks: { editMode: mode, … }` → 宿主绑定成 `useEditMode`；其余成员原样平铺。 */
const hooksBlock = (() => {
  const start = faceBody.indexOf('hooks: {')
  if (start < 0) return ''
  return faceBody.slice(start, faceBody.indexOf('}', start))
})()
const hookNames = [...hooksBlock.matchAll(/([A-Za-z]\w*):\s*(?:mode|pending|views|store)\b/gu)]
  .map((match) => `use${(match[1] ?? '').charAt(0).toUpperCase()}${(match[1] ?? '').slice(1)}`)
assert.ok(hookNames.includes('useEditMode') && hookNames.includes('usePendingOverwrite') && hookNames.includes('useEditView'),
  `hooks 舱要给出编辑态、覆盖确认与版本视图三份可观察源，实为：${hookNames.join(', ')}`)
const derivedProps = new Set([...faceKeys.filter((key) => key !== 'hooks'), ...hookNames])

/**
 * 插件自己子组件之间的属性（不是宿主座位给的）：联动清单把每件附件交给画图的子组件时用这三个键。
 * 它们不出现在座位注入面里，所以要从"必须有来源"的检查里单独认下来，别把内部接线当成宿主契约。
 */
const INTERNAL_PROPS = new Set(['attachment', 'loadUrl', 'peekUrl'])

/** 组件实际读到的属性：`props.<名字>`。 */
const readProps = new Set(
  [...source.matchAll(/\bprops\.([A-Za-z]\w*)/gu)].map((match) => match[1] ?? ''),
)

test('注入面的成员都以平铺属性出现，组件不会去读一个整体对象', () => {
  assert.ok(hookNames.length >= 1, 'hooks 舱至少要有一个可观察源')
  assert.ok(!readProps.has('face'), '组件仍在读 props.face：注入面是平铺的，不会有这个键')
  for (const name of hookNames) {
    assert.ok(readProps.has(name), `组件应当通过 ${name} 取用注入的可观察源（宿主绑定的名字）`)
  }
})

test('组件读到的每个属性都有明确来源：宿主标准属性或本插件注入成员', () => {
  const unexplained = [...readProps]
    .filter((name) => !HOST_PROPS.has(name) && !derivedProps.has(name) && !INTERNAL_PROPS.has(name))
  assert.deepEqual(unexplained, [], `这些属性没有任何来源，运行时会拿到 undefined：${unexplained.join(', ')}`)
})

test('固定名 hooks 舱的调用都带 selector（宿主绑定不接受空调用）', () => {
  // 宿主把条目 inject.hooks 里的**固定名**源绑成 use<Name>(selector, equal?)，绑定函数直接把它
  // 交给 useSyncExternalStoreWithSelector 调用（packages/client/ui-renderer/src/client/bind.ts:20-25）。
  // 少传 selector 就是 "selector is not a function"：整条座位条目被保险丝换成空占位。
  const bare = [...source.matchAll(/\buse[A-Z]\w*\(\s*\)/gu)].map((match) => match[0])
  assert.deepEqual(bare, [], `这些 hook 调用没有传 selector：${bare.join(', ')}`)
  assert.match(source, /useProjection as \(key: string\)/u, '投影读数要走 keyed 家族的取键口径')
})

test('登记三处座位：用户行、发送框里的取消按钮、覆盖确认弹窗', () => {
  const registrations = [...source.matchAll(/ctx\.slots\.register\(\{([\s\S]*?)\}, (UserRow|CancelButton|OverwriteDialog|AttachmentDock)\)/gu)]
  const names = registrations.map((match) => match[2]).sort()
  assert.deepEqual(names, ['AttachmentDock', 'CancelButton', 'OverwriteDialog', 'UserRow'],
    '这四处缺一不可：编辑入口、取消按钮、覆盖确认、发送框上方的附件联动清单')
  for (const match of registrations) {
    const options = match[1] ?? ''
    assert.ok(/inject:\s*faceFor/u.test(options), `${match[2]} 的登记没有带上注入面`)
    assert.ok(/locale: NS/u.test(options), `${match[2]} 的登记没有声明文案命名空间`)
  }
  // keyed 座位的顶替口径：同 key 同 priority 宿主会抛错，最低 priority 才渲染，
  // 所以必须显式写一个比宿主 0 更低的值，而不是赌注册顺序。
  const userRow = registrations.find((match) => match[2] === 'UserRow')?.[1] ?? ''
  const priority = /priority:\s*(-?\d+)/u.exec(userRow)?.[1]
  assert.ok(priority !== undefined && Number(priority) < 0,
    `用户行登记要用负 priority 顶掉宿主的 0，实为 ${String(priority)}`)
  assert.match(userRow, /key: 'user'/u, "用户行登记要盯住 key: 'user'")
  // 反过来：一个子座位只能被一份条目声明（ui-slots/src/client/index.ts:1316-1321）。
  // 我们重复声明 `conversation.chat.user.before` 会把宿主自己的用户行登记挤到注册失败：
  // 控制台从此常驻一条 error，插件停用后用户行连兜底渲染器都没有（真机浏览器实测）。
  assert.ok(!userRow.includes('conversation.chat.user.before'),
    '用户行登记不该重复声明宿主的子座位 conversation.chat.user.before')
  assert.ok(!userRow.includes('children:'), '顶替 keyed 座位时不要再声明 children：声明权只有一份')

  // 取消按钮：宿主给这个座位的定义就是"发送动作之前的紧凑控件"（contract/slots.ts:320-325）。
  // 但宿主把那一行渲染成 right 在前、model 在后（InputBar.tsx:543-548），所以要落到
  // 「模型框右侧、发送键左侧」得靠插件样式里的 flex order —— 座位外壳是 display:contents
  // （scoped-slots.tsx:1357），按钮本身就是那一行的弹性子项，宿主那一行没人用 order。
  const cancel = registrations.find((match) => match[2] === 'CancelButton')?.[1] ?? ''
  assert.match(cancel, /name: 'conversation\.input\.right'/u, '取消按钮要坐宿主那个"发送键之前"的座位')
  assert.match(cancel, /id: CANCEL_CELL_ID/u, 'list 座位按 id 定位格子，必须给出自己的 id')
  // 换个座位不行：model 是 single（一份就被宿主自己的模型选择框占了），activity 也是 single，
  // 宿主没有"模型框之后"那个格子。所以只准坐 right + 用 order，不许去抢别人的座位。
  assert.ok(!/inject\('conversation\.input\.(model|activity)'/u.test(source),
    '不许去抢宿主模型选择框 / activity 那两份 single 座位')
  assert.match(source, /portal: true/u, '常驻发送框里的提示要 portal 到 body（宿主对这一排的口径）')
  // 弹窗：挂在 composer 卡片的浮层座位上，由宿主 Modal 自己 portal 到 body（常驻面板才会被卡片图层盖住）。
  const dialog = registrations.find((match) => match[2] === 'OverwriteDialog')?.[1] ?? ''
  assert.match(dialog, /name: 'conversation\.input\.overlay'/u, '覆盖确认要挂输入区浮层座位')
  assert.match(dialog, /id: DIALOG_CELL_ID/u, 'list 座位按 id 定位格子，必须给出自己的 id')
})

test('编辑就在宿主的发送框里：没有插件自己的 textarea，也不再有原地编辑气泡', () => {
  assert.ok(!source.includes('textarea'), '浏览器半区又长出插件自己的 textarea 了')
  assert.ok(!/EditBubble|dshsession-edit\b/u.test(source), '原地编辑气泡的残留没清干净')
  assert.ok(!source.includes('EditPanel'), '原地编辑面板的残留没清干净')
  // 送进发送框、贴芯片、加附件、提示、聚焦：全部走宿主 SessionInput 那个公开门面。
  for (const call of [
    'composer.setDraft(', 'composer.beginCommand(', 'composer.addAttachments(',
    'composer.notify(', 'composer.focus(',
    'ctx.conversation.input.requestDraftInitialization(',
  ]) {
    assert.ok(source.includes(call), `没有用到宿主发送框门面的 ${call}`)
  }
  assert.match(source, /ctx\.conversation\.input\.for\(/u, '控制面要从 ctx.conversation.input.for(会话作用域 ctx) 取')
})

test('编辑态只用宿主已有的 claim 事实与相位口径，不自造判据', () => {
  // 芯片的身份就是宿主 CommandClaim 的 name（contract/input.ts:40-55），token 里带记录序号。
  assert.match(source, /const EDIT_CLAIM_NAME = 'edit-message'/u, '编辑态要靠宿主 claim 的 name 认')
  assert.match(source, /state\.claim[\s\S]{0,80}name === EDIT_CLAIM_NAME/u, '没有按宿主 claim 判编辑态')
  assert.match(source, /name !== EDIT_CLAIM_NAME && mode\.getSnapshot\(\) !== null/u,
    '芯片被删时要跟着宿主的相位退回清掉编辑态（见 machine.ts:99-104）')
  // 哪几个相位算"正被提交事务占着"照抄宿主 facade.ts:106-108，不自己发明。
  assert.match(source, /const FROZEN_PHASES[^=]*= \[\s*'adjudicating', 'submitting', 'sending',?\s*\]/u,
    '冻结相位清单要跟宿主 facade.ts:106-108 核对')
  // token 形状只有一个来源：序号必须是纯数字，别让手打的怪串混进来。
  assert.match(source, /const EDIT_TOKEN_BASE = '\/edit#'/u, 'token 主干要跟实现一致')
  assert.match(source, /\/\^\\d\+\$\/u/u, 'token 里的序号要按纯数字核')
  // 芯片主干按界面语言显示（中文是 `/编辑#8`），但**认**的时候几种主干都认：草稿里那段 token
  // 可能跨语言刷新回来、也可能被复制粘贴过来，只认当前语言会把那次编辑当成一条普通新消息发出去。
  assert.match(source, /const EDIT_TOKEN_BASES/u, '要有一张"所有合法主干"的清单，解析按它逐项认')
  assert.match(source, /tokenBase: .\/编辑#./u, '中文界面要显示 /编辑#…')
  assert.match(source, /tokenBase: .\/edit#./u, '英文界面仍是 /edit#…')
  assert.match(source, /editToken\(seq, tokenBase\(\)\)/u, '拼 token 要用当前界面语言的主干')
  assert.match(source, /EDIT_TOKEN_BASES\.includes\(value\)/u,
    '字典取不到主干就退回 ASCII 兜底，别把键名当主干写进草稿')
  // 顶行首那一格只能有一处出手点，而且必须先看清框里此刻是什么：宿主的"换正文"是异步落地的，
  // 照字面长度硬顶会把正文开头吃掉（真浏览器实测掉过五个字）。
  const claims = [...source.matchAll(/composer\.beginCommand\(/gu)]
  assert.equal(claims.length, 1, 'beginCommand 只该在 takeChip 那一处出手，别在别处再按字面长度顶一次')
  assert.match(source, /if \(name === EDIT_CLAIM_NAME\) return true/u,
    '行首已经是我们的活芯片就什么都不做（重复点「编辑」不该再顶一次）')
  assert.match(source, /startsWith\(linePrefix\)\) return false/u,
    '行首不是字面 token 就不许顶：那是宿主的写入还没落地，等下一轮再看')
  assert.match(source, /const CHIP_SETTLE_DELAYS_MS/u, '晚落地的写入把芯片顶掉之后还要有界地核对几轮')
  assert.match(source, /input\.text\.endsWith\(body\)/u,
    '事后修正只在"开头被吃掉几个字"这个形状上出手，用户自己改的正文不抢')

})

test('附件联动清单坐宿主的 conversation.input.dock，不去模拟宿主的附件栏', () => {
  const dock = /ctx\.slots\.register\(\{([\s\S]*?)\}, AttachmentDock\)/u.exec(source)?.[1] ?? ''
  assert.ok(dock !== '', '没找到附件联动清单的座位登记')
  assert.match(dock, /name: 'conversation\.input\.dock'/u,
    '清单要坐宿主那条 dock（渲染在发送框正上方，contract/slots.ts:305 与 ConversationContent.tsx:182）')
  assert.match(dock, /id: ATTACHMENT_CELL_ID/u, 'list 座位按 id 定位格子，必须给出自己的 id')
  assert.match(dock, /order: 5/u, '排在宿主 TodoDock（order 0）之后，不抢它的位置')
  // 正向：只用宿主给的授权地址画缩略图（地址生命周期归宿主，插件不 revoke、不自己拼 data:）
  assert.ok(source.includes('ctx.uiConversation.imageUrl(sessionId'), '缩略图要走宿主授权的图片地址接口')
  assert.ok(source.includes('ctx.uiConversation.peekImageUrl(sessionId'), '已有地址要能同步拿到，免得闪一下')
  assert.match(source, /inject: \[[^\]]*'uiConversation'/u, '用了宿主的会话服务就得声明，缺一项装配期直接抛错')
  // 反向：不越界碰宿主的内部服务与别的座位件（宿主那份 addFiles 是 package-private，
  // contract/slots.ts:621），也不许自己造宿主的服务面。
  for (const forbidden of ['createDrafts(', 'uiConversation.seedImageUrl', 'ctx.uiConversation.binding(', 'conversation.input.attachments']) {
    assert.ok(!source.includes(forbidden), `附件这一排不该碰宿主没给的东西（发现 ${forbidden}）`)
  }
  // 清单只是视图状态：不该因此多写一条日志或改宿主草稿
  assert.ok(!/keepAttachments[^\n]*session\.append/u.test(source), '保留名单不进日志，只在提交时随命令送出去')
})

test('复原 @ 引用芯片只用宿主公开的动词：insertReference、canInsertReferences、workspaceFiles.stat', () => {
  for (const call of [
    // 把一段 detect 区间换成宿主自己的引用芯片（contract/input.ts:181，门槛 facade.ts:633-638）。
    'composer.insertReference(', 'composer.canInsertReferences()',
    // 先问一条路径还在不在（判据照 ui-reference/src/client/path-presence.ts:69-79）。
    'ctx.remote.workspaceFiles.stat(',
  ]) {
    assert.ok(source.includes(call), `没有用到宿主的公开接口 ${call}`)
  }
  // 坐标口径：detectText 里一枚芯片只算一格（editor/projection.ts:3-4），不能按剪贴板文本长度算偏移。
  assert.match(source, /const CHIP_DETECT_WIDTH = 1/u, '芯片在 detect 坐标里占几格要有明确常量')
  assert.match(source, /chipLive \? CHIP_DETECT_WIDTH : token\.length/u,
    '行首芯片活着与没成芯片要分两种前缀宽度，不然贴错位置')
  // 芯片数据是宿主 ReferenceInsert 的形状，源名用宿主 `@` 源自己的 'reference'，不另立门户。
  assert.match(source, /source: 'reference',/u, "引用芯片要挂回宿主的 @ 源")
  assert.match(source, /interface ReferenceInsertLike \{[\s\S]{0,260}clipboardText: string/u,
    '芯片字段照宿主 contract/draft-editor.ts:15-21，缺字段就是接口没对齐')
  // 宿主的 user-text-rules 只导出了类型，没导出规则值，所以提及语法在插件内自己实现；
  // 但没声明的包一律不许 import，也不许顺手写一个宿主没有的动词。
  assert.ok(!/dsh-client-ui-reference/u.test(source), '没在 dsh.client.inject 里声明的包不能 import')
  assert.ok(!/insertMention|setDraftDocument|composer\.addReference\(/u.test(source), '别顺手写宿主没有的动词')
  // 存在性判定要跟宿主同一份判据：目录/符号链接也算存在，明确的"找不到"才缓存，问不出结论的不缓存。
  assert.match(source, /'workspace-file\/not-regular-file'/u, '不是普通文件也算存在')
  assert.match(source, /new DataTransfer\(\)/u, '图片要走宿主自己的选文件入口：造 DataTransfer 塞 files')
  assert.match(source, /input\[type="file"\]/u, '入口就是宿主发送框里那个隐藏 input[type=file]（InputBar.tsx:525-533）')
  assert.match(source, /dispatchEvent\(new Event\('change'/u, '派发 change 让宿主自己的 intake 接手（addFiles → createDrafts）')
  assert.match(source, /readAttachment\(item\.ref\)/u, '图片字节走公开的 session.readAttachment，只有图片有这条路')
  assert.match(source, /'workspace-file\/not-found'/u, '只有明确的找不到才下结论')
})

test('挂上宿主的 / 补全通道：源名唯一、认领走 CommandClaim，不再自己转发事件', () => {
  // 宿主的注册面是 ctx.inputTriggers.registerSource（ui-input-trigger/src/client/contract.ts:12-24），
  // 「重复 trigger + name 直接抛错」，所以名字必须带插件前缀。
  assert.match(source, /const EDIT_SOURCE_NAME = 'session-expand\.edit'/u, '补全源名要带插件前缀，避免撞宿主已占的名字')
  assert.match(source, /ctx\.inputTriggers as InputTriggerServiceLike\)\.registerSource\(\{/, '登记补全源要用宿主门面')
  assert.match(source, /trigger: '\/',/u, "这一轮只挂 '/' 源")
  // 四条裁决入口都是宿主 types.ts:160-242 上有的方法名，拼错就是静默失灵。
  for (const verb of ['candidates', 'onPick', 'matchSpace', 'matchEnter', 'matchClaim']) {
    assert.ok(new RegExp(`\\b${verb}:`, 'u').test(source), `补全源少了 ${verb}：宿主那条路走不到我们`)
  }
  // 上一轮那套"事件接力"随气泡编辑器一起下线：现在发送框就是宿主的，宿主的监听自己会应用。
  for (const event of ['slash/input-insert-text', 'slash/input-insert-reference', 'slash/input-consume-token']) {
    assert.ok(!source.includes(`'${event}'`), `${event} 的转发已经不需要了`)
  }
  assert.ok(!source.includes('revSeed'), '自有修订号偏移那套接力已经随气泡编辑器下线')
  // 会话作用域与补全服务都要显式注入（漏一项 cordis 装配期直接抛错，不会静默少功能）。
  assert.match(source, /inject: \[[^\]]*'sessions'[^\]]*'inputTriggers'[^\]]*\]/u,
    '浏览器半区没声明 sessions 与 inputTriggers')
  assert.match(source, /inject: \[[^\]]*'conversation'[^\]]*\]/u, '发送框控制面在 ctx.conversation 上，必须声明')
  // 来路也要写在包声明里：页面模块表必须有这两行，那两个服务才可能存在。
  const declared = pkg.dsh?.client?.inject ?? []
  for (const mod of ['@deepseek-ai/dsh-api-session-controller', '@deepseek-ai/dsh-client-ui-input-trigger']) {
    assert.ok(declared.includes(mod), `dsh.client.inject 没声明 ${mod}`)
  }
})

test('行里的零件来自宿主官方件，不再由插件自绘外观', () => {
  const SPECIFIER = '@deepseek-ai/dsh-client-ui-primitives/client'
  assert.ok(source.includes(`require('${SPECIFIER}')`), `浏览器半区没有向模块表要 ${SPECIFIER}`)
  const OFFICIAL_COMPONENTS = [
    'Button', 'IconCheckOutlineRegular', 'IconCopyOutlineRegular', 'IconEditOutlineRegular',
    'IconChevronLeftOutlineRegular', 'IconChevronRightOutlineRegular', 'IconCloseOutlineRegular',
    'IconPlusOutlineMedium', 'Modal', 'Tooltip',
  ]
  for (const name of OFFICIAL_COMPONENTS) {
    // 允许出现在 h(…) 的参数位上：附件那个开关是在三元里挑 ✕ / ✓
    // （`h(kept ? IconCloseOutlineRegular : IconCheckOutlineRegular, {})`），不是自绘外观。
    assert.ok(new RegExp(String.raw`\bh\([^)]*\b${name}\b`, 'u').test(source), `官方件 ${name} 取进来了却没被用上`)
  }
  // 复制要用宿主官方钩子，不能再去碰 navigator。
  assert.ok(!/navigator\.clipboard/u.test(source), '复制要走宿主官方 useClipboardCopy')
  assert.ok(/\buseClipboardCopy\(/u.test(source), '没有调用宿主官方复制钩子')
  // 弹窗必须用宿主那个（遮罩、Esc、焦点归还都归它），不自己拼一层 DOM。
  assert.ok(!/dshsession-dialog-mask|position: fixed/u.test(source), '别自己造弹窗外壳，用宿主 Modal')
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

test('样式只剩一份会话级规则、一处 !important 都不需要（补全菜单归宿主自己摆）', () => {
  // 编辑器搬到发送框之后，"把菜单锚到这条消息"整套都已下线：只剩点名隐藏那一类规则。
  assert.ok(!source.includes('data-dshsession-menu'), '补全菜单锚定的样式标记应该已经下线')
  assert.ok(!source.includes('menuAnchorRule'), '补全菜单锚定的实现应该已经下线')
  // 数的是**真写进 CSS 的那一条**（带分号或右花括号收尾）：样式注释里提到这个词不算。
  const important = source.match(/!important\s*[;}]/gu) ?? []
  assert.deepEqual(important, [],
    '编辑器搬到发送框之后一处 !important 都不该留（宿主那处内联 max-height 已随锚定代码下线）')
  assert.ok(!/_[A-Za-z0-9]{6}_(menu|surface|card|overlayAnchor)/u.test(source),
    '别把宿主的 CSS 模块哈希类名写进选择器')
  // 卸载要把这份会话级样式扫走，宿主界面回到没装插件时的样子。
  assert.match(source, /querySelectorAll\(`style\[\$\{STYLE_HIDE\}\]`\)/u, '卸载时要扫走会话级样式')
})

test('卸载要把借来的东西全部还回去：阻挡、订阅、草稿备份', () => {
  // 三类订阅/备份都在一个 ctx.effect 的回收里清掉，漏一项就是"插件停了、界面还按插件的样子动"。
  const teardown = source.slice(source.indexOf("'session-expand: 会话状态、输入框阻挡与草稿备份'") - 1400,
    source.indexOf("'session-expand: 会话状态、输入框阻挡与草稿备份'"))
  assert.ok(teardown.length > 600, '找不到卸载收尾那段')
  for (const name of ['blockLinks', 'claimLinks', 'draftBackups', 'stagedAttachments', 'faces']) {
    assert.match(teardown, new RegExp(`${name}\\.(values\\(\\)|clear\\(\\)|keys\\(\\))`, 'u'), `卸载时没处理 ${name}`)
  }
  assert.match(teardown, /ctx\.conversation\.blocks\.set\(sessionId, undefined\)/u, '卸载要撤掉发送框阻挡')
  assert.match(teardown, /composer\?\.setDraft\(backup\.text\)/u, '卸载要把被覆盖掉的发送框草稿还回去')
})

test('文件也搬进宿主发送框：图片走宿主公开接口，已入库文件走本插件那条只读路由', async () => {
  const hostSource = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8')
  const routeSource = await readFile(new URL('../src/attachment-route.ts', import.meta.url), 'utf8')
  // 正向：两件都要经宿主自己的选文件入口进栏，差别只在字节从哪儿取。
  assert.match(source, /item\.kind === 'image' \? item\.mediaType \?\? 'image\/png' : ''/u,
    '文件要交一个不带 MIME 的 File：宿主的 createDrafts 靠 isImageMediaType(file.type) 分图片还是文件')
  assert.match(source, /bytes = await fetchStoredFileBytes\(item\)/u, '已入库文件走这条路由取字节')
  assert.match(source, /const ATTACHMENT_ROUTE = 'session-expand\/attachment'/u,
    '浏览器侧要用文档相对写法取这条路由（跟官方 open-in-app 客户端同一写法）')
  assert.match(source, /fetch\(`\$\{ATTACHMENT_ROUTE\}\?/u, '这次读取就是 fetch 那条路由')
  for (const call of ["params.set('id', item.id)", "params.set('name', item.name)", "params.set('bytes', String(item.bytes))"]) {
    assert.ok(source.includes(call), `取文件字节要把 durable 引用的三项原样给回去，少了 ${call}`)
  }
  // 那一排只显"没能搬进发送框"的那些：名单来自搬运结果，不再按类型一刀切。
  assert.match(source, /const off = new Set\(mode\.unstaged\)\s*\n\s*return mode\.items\.filter/u,
    '那一排要按没搬成的名单筛，而不是按"非图片"这种类型一刀切')
  assert.match(source, /readonly unstaged: readonly string\[\]/u, '编辑态要记得哪些没搬成')
  assert.match(source, /const listed = dockItems\(mode\)\s*\n\s*if \(listed\.length === 0\) return null/u,
    '全都搬成时那一排整排不出现')
  // 反向：不假设宿主有还没提供的动词，也不把 durable id 当草稿 id 塞回发送框。
  for (const forbidden of ['adoptAttachments', 'input.addAttachments([item', 'addAttachments([String(', 'seedFileUrl']) {
    assert.ok(!source.includes(forbidden), `宿主没给这个能力，别当它存在（发现 ${forbidden}）`)
  }
  // 宿主半区：只用公开能力补这趟运输，不碰宿主的存储目录与内部实现。
  assert.match(hostSource, /^export const inject = \[[^\]]*'attachments'[^\]]*'webServer'/mu,
    '要用这两个宿主服务就得声明，缺一项装配期直接抛错')
  assert.match(hostSource, /ctx\.webServer\.register\(\{/, '路由要用宿主公开的 webServer.register 登记')
  assert.match(hostSource, /attachmentHandler\(\{ attachments: ctx\.attachments \}\)/u, '处理器接的是宿主的附件存储')
  assert.match(routeSource, /attachments\.readFileStream\(parsed\.ref, peer\.signal\)/u,
    '读文件走宿主公开的 readFileStream：它会在读取中校验摘要与字节数')
  assert.match(routeSource, /peer\?\.principal\?\.kind !== 'owner'/u, '这条路由只开给本人')
  assert.match(routeSource, /req\.method !== 'GET'/u, '只读')
  for (const forbidden of ['attachments/v1', 'readFile(', 'createReadStream', 'node:fs', 'DSH_HOME']) {
    assert.ok(!routeSource.includes(forbidden), `别绕过宿主的附件服务去碰它的存储目录（发现 ${forbidden}）`)
  }
})
