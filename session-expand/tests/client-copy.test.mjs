/**
 * 浏览器半区的离线对账：文案键中英齐平、每个键都被用到、脚本形状符合宿主要求。
 * 跑法：`pnpm test`（先 build 再 node --test）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const source = await readFile(new URL('src/client.ts', root), 'utf8')
const editSource = await readFile(new URL('src/edit.ts', root), 'utf8')
const routeSource = await readFile(new URL('src/edit-route.ts', root), 'utf8')
const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))

/** 组件里用到的文案键。 */
const used = new Set([...source.matchAll(/\bt\('([A-Za-z]\w*)'/gu)].map((match) => match[1] ?? ''))

/**
 * 那十五句拒绝说明是按码**在运行时**取的（`refusalTextForCode` 里 `t(key)` 是动态的），
 * 源码里没有 `t('editReason…')` 这一写死的样子，所以上面那条静态正则看不见它们。
 * 把两份清单里点过名的键一起算作"用到"。
 */
 const refusalKeysBlock = source.slice(
   source.indexOf('const REFUSAL_KEYS:'),
   source.indexOf('const REFUSAL_KEYS_BY_CODE:'),
 )
 assert.ok(refusalKeysBlock.length > 0, '找不到拒绝文案的键清单 REFUSAL_KEYS')
 for (const match of refusalKeysBlock.matchAll(/'([A-Za-z]\w*)'/gu)) used.add(match[1] ?? '')

const dictStart = source.indexOf('const DICT')
const dictEnd = source.indexOf('/** 插件自己的样式')
assert.ok(dictStart >= 0 && dictEnd > dictStart, '找不到文案字典')
const dict = source.slice(dictStart, dictEnd)
const zhStart = dict.indexOf('zh: {')
const enStart = dict.indexOf('en: {')
assert.ok(zhStart >= 0 && enStart > zhStart, '字典必须按 zh、en 两块排列')

const keysOf = (block) => new Set([...block.matchAll(/^\s{8}([A-Za-z]\w*):/gmu)].map((match) => match[1] ?? ''))
const zhKeys = keysOf(dict.slice(zhStart, enStart))
const enKeys = keysOf(dict.slice(enStart))

test('字典非空，中英两份的键完全一致', () => {
  assert.ok(zhKeys.size >= 10, `中文文案键过少：${String(zhKeys.size)}`)
  assert.deepEqual([...zhKeys].sort(), [...enKeys].sort())
})

test('组件用到的每个键都在两份字典里', () => {
  const missing = [...used].filter((key) => !zhKeys.has(key))
  assert.deepEqual(missing, [], `字典缺键：${missing.join(', ')}`)
})

test('字典里没有用不到的键（不留死文案）', () => {
  const dead = [...zhKeys].filter((key) => !used.has(key))
  assert.deepEqual(dead, [], `未使用的文案键：${dead.join(', ')}`)
})

test('浏览器半区按宿主的经典脚本形状写：一次模块注册、只 import 类型', () => {
  // 只看代码本体：说明文字里也会提到这个入口，不能算成第二处注册。
  const code = source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^[ \t]*\/\/.*$/gmu, '')
  assert.equal((code.match(/window\.__ModuleLoader__\.load\(/gu) ?? []).length, 1)
  assert.ok(
    code.includes(`id: '${pkg.name}'`) || code.includes(`id: "${pkg.name}"`),
    `注册 id 必须等于包名 ${pkg.name}`,
  )
  for (const line of source.split(/\r?\n/u)) {
    if (/^import\b/u.test(line)) assert.ok(/^import type\b/u.test(line), `运行期 import 会破坏经典脚本形状：${line}`)
  }
  assert.equal((source.match(/^export\b/gmu) ?? []).length, 0, '浏览器半区不留顶层 export')
})

test('样式只用宿主主题变量，不写死颜色', () => {
  const cssStart = source.indexOf('const CSS = `')
  const cssEnd = source.indexOf('`', cssStart + 'const CSS = `'.length)
  const css = source.slice(cssStart, cssEnd)
  // 样式是一大段模板串：里面混进一个反引号就会**提前截断**整段样式（真踩过一次：只在浏览器里显形，
  // 类型检查与离线渲染都发现不了）。收尾只认"行首那枚反引号"，并回头确认整段里没有反引号。
  const cssClose = source.indexOf('\n`\n', cssStart)
  assert.ok(cssClose > 0, '找不到样式表的收尾反引号（样式模板串大概被中途截断了）')
  const cssBlock = source.slice(cssStart + 'const CSS = `'.length, cssClose)
  assert.ok(!cssBlock.includes('`'), '样式文本里不许出现反引号：那会把整段样式提前截断')
  // 注释里讲的是宿主的出处行号与口径，那里出现色值字样、!important、hex 都不算违规：
  // 只钉真正的声明。
  const cssCode = css.replace(/\/\*[\s\S]*?\*\//gu, '')
  assert.ok(css.includes('var(--dsw-alias-'), '样式应引用宿主主题变量')
  const literals = [...cssCode.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\(/gu)]
  assert.deepEqual(literals.map((match) => match[0]), [], '插件样式里不写死颜色值')
  // 白名单：宿主公开的色板别名、圆角刻度、内容字号轴，加上宿主给输入框定的口径变量。
  // 编辑器搬到宿主发送框之后，插件自己的样式只剩行动条、切换器、那颗红色取消与弹窗预览；
  // --dsh-composer-* 先留着允许（宿主把输入框滚动上限定义在会话根上，
  // 见 packages/client/ui-conversation/src/client/skeleton/ConversationRoot.module.css:431），
  // 万一将来还要在行内画输入件，也不必回来改白名单。--dsw-specific-* 也放行：宿主发送框那颗加号
  // 的底色就定在这一族（InputBar.module.css:342 用 --dsw-specific-selector），我们要跟它同一颗。
  const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)/gu)].map((match) => match[1] ?? ''))
  assert.ok(used.size >= 6, `插件样式引用的宿主变量过少：${String(used.size)}`)
  const offList = [...used].filter((name) =>
    !name.startsWith('--dsw-alias-') && !name.startsWith('--dsw-radius-') && !name.startsWith('--dsw-specific-')
    && !name.startsWith('--dsh-content-font-') && !name.startsWith('--dsh-composer-')
    // --dsw-focus-ring-* 放行：那是宿主自己那族焦点口径（packages/client/ui-theme/src/styles/focus.css:3），
    // 宿主组件里也用同一写法画 focus-visible（ui-primitives/src/client/ImageLightbox.module.css:54）。
    && !name.startsWith('--dsw-focus-'))
  assert.deepEqual(offList, [], `引用了宿主公开口径之外的 CSS 变量：${offList.join(', ')}`)
  // 取消那颗整颗照宿主发送框自己那颗加号（.add：32px 圆钮、无边框、满圆角、灰底、悬停换一档灰），
  // 红色只用在笔画上，而且必须是宿主主题的错误色（深色模式下要跟着变档）。
  assert.match(css, /button\.dshsession-cancel \{[^}]*background: var\(--dsw-specific-selector\)/u,
    '取消那颗的底色要跟宿主那颗加号同一个 token')
  assert.match(css, /button\.dshsession-cancel \{[^}]*color: var\(--dsw-alias-state-error-primary\)/u,
    '取消那颗的红要用宿主错误色 token')
  assert.match(css, /button\.dshsession-cancel:hover:not\(:disabled\) \{ background: var\(--dsw-alias-interactive-bg-hover-solid\)/u,
    '悬停也要用宿主那颗加号的同一档底色')
  // 落位：order 排到模型选择框之后；margin-right 补掉宿主那一行里那个宽 0 的 activity 壳多吃的一道 gap。
  assert.match(css, /button\.dshsession-cancel \{ order: 1; margin-right: -12px;[^}]*width: 32px; height: 32px;[^}]*border: none; border-radius: 999px/u,
    '取消那颗要跟加号同尺寸同形状，并用 order + 补 gap 落到模型框右侧、发送键左侧')
  // ✕ 是把官方加号转 45° 得到的（不是自绘字形、也不是换图标集）：转只看插件样式，宿主字形不动。
  assert.match(css, /button\.dshsession-cancel svg \{[^}]*transform: rotate\(45deg\)/u,
    '那颗的 ✕ 要用官方加号转 45°，转动写在插件样式里')
  // 压过宿主官方 Button 的样式靠选择器多一个元素名，不靠 !important 硬压。
  assert.ok(!cssCode.includes('!important'), '插件样式不该用 !important 压宿主')
  // 行上的次要文字（时间、清单标题、计数）字号要跟随设置里的字号偏好，别写死。
  // —— 从前这三行盯的是覆盖确认弹窗的预览字号；那台弹窗已去掉，口径挪到仍在的那些行上。
  assert.match(css, /\.dshsession-time \{[^}]*font-size: var\(--dsh-content-font-size-secondary/u,
    '行动条上的时间字号要用宿主内容字号变量')
  assert.match(css, /\.dshsession-stepper-count \{[^}]*font-size: var\(--dsh-content-font-size-secondary/u,
    '版本切换器的计数也用宿主内容字号变量')
  // 删除确认框那两颗与那行原因：口径照宿主自己那台「删除工作目录」弹窗（描边按钮 + 主题错误色），
  // 不自配色、也不加 !important（上面那条已经管住）。
  assert.match(css, /\.dshsession-delete-action:not\(:disabled\) \{ color: var\(--dsw-alias-state-error-primary\)/u,
    '删除那颗要用宿主错误色口径，且只在没禁用时才染红')
  assert.match(css, /\.dshsession-delete-reason \{[^}]*color: var\(--dsw-alias-state-error-primary\)/u,
    '框里那行拒绝原因也用宿主错误色')
  assert.match(css, /\.dshsession-action\[data-dshsession-state="active"\] \{ color: var\(--dsw-alias-brand-primary\)/u,
    '正在编辑那条要点亮，颜色用宿主品牌色')
  // 设置页那一节的复刻口径：整节撑满内容列、只有表格体滚；表头粘性；四列网格；
  // 状态一格三档颜色与 trigger 的 32px 都只用宿主 token，插件不自调色、也不用 !important。
  assert.match(css, /\.dshsession-mgmt \{ display: flex; flex-direction: column; box-sizing: border-box; height: 100%; min-height: 0;[^}]*max-width: 760px/u,
    '这一节要撑满设置的内容列（只有表格体滚动），宽度跟着宿主那一列的节奏封顶')
  assert.match(css, /\.dshsession-mgmt-head, \.dshsession-mgmt-row \{ display: grid; grid-template-columns: 22px minmax\(0, 1fr\) 66px 112px/u,
    '表头与行必须是同一套四列网格：勾选 22px、名字占满、状态 66px、操作 112px')
  assert.match(css, /\.dshsession-mgmt-head \{ position: sticky; top: 0;[^}]*background: var\(--dsw-alias-bg-layer-1\)/u,
    '表头要钉住，颜色用宿主那层卡片底（深浅色都跟着主题走）')
  assert.match(css, /\.dshsession-mgmt-table \{[^}]*border: \.5px solid var\(--dsw-alias-border-l2\); border-radius: var\(--dsw-radius-md\)/u,
    '表格外框用宿主的边框刻度与圆角，不自调灰')
  assert.match(css, /\.dshsession-mgmt-filter \{[^}]*height: 32px;[^}]*border: \.5px solid var\(--dsw-alias-border-l4\)/u,
    '那颗筛选 trigger 要和搜索框同高同边框，三个控件排在一条线上')
  assert.match(css, /\.dshsession-mgmt-status-running \{ color: var\(--dsw-alias-state-success-primary\)/u,
    '状态那一格：运行中用宿主成功色')
  assert.match(css, /\.dshsession-mgmt-status-unarchived \{ color: var\(--dsw-alias-state-warn-primary\)/u,
    '未归档用宿主警示色')
  assert.match(css, /\.dshsession-mgmt-status-archived \{ color: var\(--dsw-alias-label-tertiary\)/u,
    '已归档退回宿主三级文字色（不再是重点）')
  assert.match(css, /\.dshsession-mgmt-link \{[^}]*color: var\(--dsw-alias-label-tertiary\)[^}]*font-size: 12px/u,
    '行上与批量的操作都是文字按钮，颜色用宿主三级文字')
  assert.match(css, /\.dshsession-mgmt-link-danger:hover:not\(:disabled\) \{ color: var\(--dsw-alias-state-error-primary\)/u,
    '删除那颗只在悬停时染宿主错误色，且禁用时不染')
  assert.match(css, /\.dshsession-mgmt-rowcheck \{[^}]*accent-color: var\(--dsw-alias-state-business-primary\)/u,
    '勾选框用宿主业务主色（原生 checkbox 的官方配色口径）')
  assert.match(css, /\.dshsession-mgmt-problem \{[^}]*color: var\(--dsw-alias-state-error-primary\)/u,
    '那一行问题是宿主错误色的描边与底色')
  assert.match(css, /\.dshsession-mgmt-date \{[^}]*font-variant-numeric: tabular-nums/u,
    '那一列日期要用等宽数字，不然整列对不齐')
})

/** 从字典里按 key 取出中英两份的值（值里没有 ASCII 单引号，这条约束由下面第三条测试守着）。 */
function valuesOf(key) {
  return [...dict.matchAll(new RegExp(`^ {8}${key}: '([^']*)',$`, 'gmu'))].map((match) => match[1] ?? '')
}

test('删除确认框的标题与正文就是用户定下的那两句话，一字不改', () => {
  // 用户给的口径：标题问一句，正文只说"永久删掉什么 + 不可恢复"，连带范围由「其子智能体聊天」点明。
  // 这句被钉死是有原因的：先前那句「记录、它名下的子会话都一起没了」里的"子会话"会被读成分叉。
  assert.deepEqual(valuesOf('deleteTitle'), ['要删除会话吗？', 'Delete this session?'],
    'deleteTitle 被改动了（中英两份都要跟着用户口径）')
  assert.deepEqual(valuesOf('deleteBody'),
    ['此操作将永久删除该会话及其子智能体聊天。删除后无法恢复。',
      'This permanently deletes the session and its subagent chats. It cannot be undone.'],
    'deleteBody 被改动了（中英两份都要跟着用户口径）')
  assert.ok(!/deleteTarget/.test(source),
    '框里那行「要删掉的会话」用户嫌没用，已经去掉；这个键不许再长回来')
})

/** 拒绝码 → 字典键：invalid_keep → editReasonInvalidKeep（每一段都起大写，前缀是 editReason）。 */
function refusalKeyOf(code) {
  const tail = code.split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
  return `editReason${tail}`
}

/** `src/edit-route.ts` 那份码表：宿主半区回给浏览器的全部可能码，顺序就是清单的顺序。 */
const routeCodes = (() => {
  const open = routeSource.indexOf('= [', routeSource.indexOf('export const EDIT_ROUTE_CODES'))
  assert.ok(open > 0, '找不到 EDIT_ROUTE_CODES 那份清单')
  const block = routeSource.slice(open, routeSource.indexOf(']', open))
  return [...block.matchAll(/'([a-z_]+)'/gu)].map((match) => match[1] ?? '')
})()

/**
 * 编辑被拒的那几句话：**只有界面这一份**。宿主半区回的是码，句子在这里按当前界面语言取，
 * 所以不再需要"两处逐字同步"那套中英并列的写法（退役的理由写在 src/edit-route.ts 与 src/edit.ts 尾注）。
 * 码表不手写：从 `src/edit-route.ts` 的 `EDIT_ROUTE_CODES` 里取，那种手写清单漏一条照样绿的坑不再踩。
 */
test('编辑被拒的每一句都在字典里两份齐着，码表与键表按位对齐', () => {
  assert.equal(routeCodes.length, 15, `路由的码表变了：${routeCodes.join(', ')}`)
  assert.equal(new Set(routeCodes).size, routeCodes.length, '同一个码不该出现两次')

  for (const code of routeCodes) {
    const key = refusalKeyOf(code)
    assert.ok(zhKeys.has(key) && enKeys.has(key), `字典缺这一条拒绝的文案：${key}`)
    assert.equal(valuesOf(key).length, 2, `${key}：中英两份都要在`)
    const [zh, en] = valuesOf(key)
    assert.ok(/[\u4e00-\u9fff]/u.test(zh), `${key}：第一份要是中文`)
    assert.ok(!/[\u4e00-\u9fff]/u.test(en), `${key}：第二份不能有汉字，否则英文界面读到的是中文`)
  }

  // 这一侧那份抄写必须与宿主半区一字不差、顺序一致：按下标换成键，错一位就说错话。
  const listStart = source.indexOf('= [', source.indexOf('const EDIT_ROUTE_CODE_LIST'))
  assert.ok(listStart > 0, '找不到 src/client.ts 里那份码的抄写')
  const clientList = source.slice(listStart, source.indexOf(']', listStart))
  assert.deepEqual([...clientList.matchAll(/'([a-z_]+)'/gu)].map((match) => match[1] ?? ''), routeCodes,
    'src/client.ts 里那份码的抄写与 src/edit-route.ts 的 EDIT_ROUTE_CODES 不再一致')
  const keysStart = source.indexOf('= [', source.indexOf('const REFUSAL_KEYS:'))
  assert.ok(keysStart > 0, '找不到 src/client.ts 里那份键表')
  const keyList = source.slice(keysStart, source.indexOf(']', keysStart))
  assert.deepEqual([...keyList.matchAll(/'([A-Za-z]\w*)'/gu)].map((match) => match[1] ?? ''),
    routeCodes.map(refusalKeyOf), '键表与码表按位对不上：某个码会说不出话')
})

test('中英并列那套退役了：宿主半区只回码，界面不再整句反查', () => {
  // 那几个名字**允许**留在解释性的注释里（退役的来由就写在那儿），要钉的是别再有一份**声明**。
  assert.doesNotMatch(editSource, /^export (?:const|function|interface) (?:REFUSAL_COPY|REFUSAL_JOIN|refusalText|successText|RefusalCopy)\b/gmu,
    'src/edit.ts 还留着一份并列文案的声明：那边只该回码')
  assert.doesNotMatch(source, /^\s*const (?:REFUSAL_KEYS_BY_TEXT|localizeRefusal|REFUSAL_JOIN)\b/gmu,
    '界面还在按整句反查语言：那是命令通道时代的写法')
  // 别再给这条路径攒一句现成的话：回执里多一个 text 字段，就会与字典漂字、界面上出现双语或错话。
  assert.doesNotMatch(routeSource, /readonly text\??:/u,
    'src/edit-route.ts 的回执里不该有 text 这一栏：回给浏览器的只有码')
})

test('invalid_keep 那句要说准：空清单合法、不写才是全部保留', () => {
  const values = valuesOf('editReasonInvalidKeep')
  assert.equal(values.length, 2, '这条中英两份都要在')
  for (const value of values) {
    assert.ok(!/非空|non-empty/iu.test(value), `还在说"非空"，会把合法的空清单 [] 说成非法：${value}`)
    assert.ok(value.includes('keepAttachments'), '要点名是哪个字段写错了')
    assert.ok(value.includes('[]'), '要说清空清单的意思是这次一个都不带')
  }
})

test('界面文案用宿主自己的说法「子智能体」，不许退回「子代理」', () => {
  // 宿主的中文界面就叫子智能体（packages/subagent/*/locale/zh.json 与 ui-workspace 的 locales.ts），
  // 插件跟着它说，用户在一台 DSH 里不会看到两种称呼。
  const stale = [...dict.matchAll(/^ {8}([A-Za-z]\w*): '([^']*)',$/gmu)]
    .filter(([, , value]) => value.includes('子代理'))
    .map(([, key]) => key)
  assert.deepEqual(stale, [], `这些文案还写着"子代理"：${stale.join(', ')}`)
})

test('字典里每一条都是纯文本：宿主弹窗按文字渲染，不许混进 Markdown 星号', () => {
  const starred = [...dict.matchAll(/^ {8}([A-Za-z]\w*): '([^']*)',$/gmu)]
    .filter(([, , value]) => value.includes('**'))
    .map(([, key]) => key)
  assert.deepEqual(starred, [], `这些文案里有 Markdown 星号，界面上会原样显示：${starred.join(', ')}`)
})
