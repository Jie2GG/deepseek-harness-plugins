/**
 * 编辑计划与落账的离线测试：区间计算、守卫分支、附件保留、宿主调用顺序。
 * 跑法：`pnpm test`（先 build 再 node --test）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY_STATE, foldEvent } from '../lib/state.js'
import {
  mergedContent, parseRequest, planEdit, runEdit,
} from '../lib/edit.js'

const IMAGE = { attachmentId: 'att-1', mediaType: 'image/png', bytes: 8, width: 4, height: 4 }
/** 编辑时在发送框里新加的一张图：随命令提交进来，由宿主落库后交给我们。 */
const EXTRA_IMAGE = { type: 'image', attachment: { attachmentId: 'att-2', mediaType: 'image/png', bytes: 9, width: 3, height: 3 } }
/** 随命令提交进来的一个文件。 */
const NEW_FILE = { type: 'file', attachment: { attachmentId: 'att-3', name: 'report.md', bytes: 12 } }

function user(seq, { text, kind = 'user', blocks, op = 'append', sourceEventSeqs }) {
  return {
    type: 'user/message',
    seq,
    time: 1_000 + seq,
    data: { id: `m${String(seq)}`, role: 'user', source: { kind }, content: blocks ?? [{ type: 'text', text }] },
    ...(op === 'append' ? { surfaceOp: 'append' } : { surfaceOp: { op: 'replace', startSeq: op.startSeq, endSeq: op.endSeq } }),
    ...(sourceEventSeqs === undefined ? {} : { sourceEventSeqs }),
  }
}

function assistant(seq, text) {
  return {
    type: 'assistant/message',
    seq,
    time: 1_000 + seq,
    data: { turn: 1, step: 1, message: { id: `a${String(seq)}`, role: 'assistant', content: [{ type: 'text', text }], source: { kind: 'model', provider: 'p', model: 'm' } }, stream: [] },
    surfaceOp: 'append',
  }
}

/** 系统 → A → 模型 A → B（带一张图）→ 模型 B → C → 模型 C。 */
function baseState() {
  let state = EMPTY_STATE
  for (const event of [
    { type: 'system/message', seq: 0, time: 1_000, data: { turn: 0, step: 0, message: { id: 's0', role: 'system', content: [{ type: 'text', text: 'prompt' }], source: { kind: 'system-prompt' } } }, surfaceOp: 'append' },
    user(1, { text: 'A' }),
    assistant(2, 'model A'),
    user(3, { text: 'B', blocks: [{ type: 'text', text: 'B' }, { type: 'image', attachment: IMAGE }] }),
    assistant(4, 'model B'),
    user(5, { text: 'C' }),
    assistant(6, 'model C'),
  ]) {
    state = foldEvent(state, event)
  }
  return state
}

const LIVE_NODES = [0, 1, 2, 3, 4, 5, 6]
const IDLE = { turnOpen: false, pendingInbox: 0 }

/** 造一套假的宿主对象：只实现本插件用到的那几个动作，并记录调用顺序。 */
function fakeHarness({ nodes = LIVE_NODES, appendSeq = 7, turnOpen = false, pending = 0 } = {}) {
  const calls = []
  const session = {
    id: 'session-1',
    surface: { nodes, replaceGeneration: 0 },
    append: (type, data, opts) => {
      calls.push({ kind: 'append', type, data, opts })
      return { seq: appendSeq, time: 1_000 + appendSeq }
    },
  }
  const agent = {
    id: 'session-1',
    session,
    followup: (message) => {
      calls.push({ kind: 'followup', message })
    },
    inbox: { nextTurn: new Array(pending).fill({}), nextStep: [] },
  }
  const flush = async (target) => {
    calls.push({ kind: 'flush', target })
    return true
  }
  return { agent, calls, flush, session }
}

test('解析命令参数：只接受带定位信息的 JSON 对象', () => {
  assert.deepEqual(parseRequest('{"messageId":"m3","text":"新内容"}'), { messageId: 'm3', text: '新内容' })
  assert.deepEqual(parseRequest(' {"seq":3,"text":"新内容"} '), { seq: 3, text: '新内容' })
  assert.deepEqual(parseRequest(''), { ok: false, code: 'missing_text' })
  assert.deepEqual(parseRequest('not json'), { ok: false, code: 'invalid_json' })
  assert.deepEqual(parseRequest('[]'), { ok: false, code: 'invalid_json' })
  assert.deepEqual(parseRequest('{"messageId":"m3"}'), { ok: false, code: 'missing_text' })
  assert.deepEqual(parseRequest('{"text":"没有定位信息"}'), { ok: false, code: 'not_found' })
})

/**
 * 联动清单那一条是这一轮补上的：原先整个形状校验只有真机接口层一条在守，离线层没网。
 * 判据很窄（要么不写、要么是一串非空字符串），但它的**代价不对称**——静默把用户的附件丢了
 * 比拒一条命令严重得多，所以四种写错的样子都必须当场拒，且拒得清红皂白。
 */
test('联动清单的形状：写错形状明确拒绝，不写＝一律保留、写 []＝一个都不带', () => {
  const base = '{"seq":3,"text":"x","keepAttachments":'
  assert.deepEqual(parseRequest(`${base}"all"}`), { ok: false, code: 'invalid_keep' }, '写成字符串')
  assert.deepEqual(parseRequest(`${base}null}`), { ok: false, code: 'invalid_keep' }, '写成 null')
  assert.deepEqual(parseRequest(`${base}[""]}`), { ok: false, code: 'invalid_keep' }, '数组里一项是空串')
  assert.deepEqual(parseRequest(`${base}[123]}`), { ok: false, code: 'invalid_keep' }, '数组里一项是数字')
  assert.deepEqual(parseRequest(`${base}[["sha256:a"]]}`), { ok: false, code: 'invalid_keep' }, '数组里套了数组')
  assert.deepEqual(parseRequest(`${base}{}}`), { ok: false, code: 'invalid_keep' }, '写成对象')
  assert.deepEqual(parseRequest(`${base}true}`), { ok: false, code: 'invalid_keep' }, '写成布尔')

  // 三种合法写法各有各的意思，不能一概当成"没写"。
  assert.deepEqual(parseRequest('{"seq":3,"text":"x"}'), { seq: 3, text: 'x' }, '不写这个字段＝原附件一律保留')
  assert.deepEqual(parseRequest(`${base}[]}`), { seq: 3, text: 'x', keepAttachments: [] }, '空清单合法＝这次一个都不带')
  assert.deepEqual(parseRequest(`${base}["sha256:a","sha256:b"]}`),
    { seq: 3, text: 'x', keepAttachments: ['sha256:a', 'sha256:b'] }, '点名保留照原顺序收下')
})

test('空清单真的把原附件都去掉，缺省时一条不少', () => {
  const state = baseState()
  const dropped = planEdit(state, LIVE_NODES, { seq: 3, text: '不带图', keepAttachments: [] }, IDLE)
  assert.equal(dropped.ok, true)
  assert.deepEqual(dropped.content, [{ type: 'text', text: '不带图' }], '空清单只剩正文')
  const keptAll = planEdit(state, LIVE_NODES, { seq: 3, text: '全部保留' }, IDLE)
  assert.equal(keptAll.ok, true)
  assert.deepEqual(keptAll.content, [{ type: 'image', attachment: IMAGE }, { type: 'text', text: '全部保留' }],
    '不写这个字段时那张原图仍在')
})

test('计划：改 B 会把 B 到最新一条全部请出有效会话', () => {
  const plan = planEdit(baseState(), LIVE_NODES, { messageId: 'm3', text: 'B 改后' }, IDLE)
  assert.equal(plan.ok, true)
  assert.equal(plan.startSeq, 3)
  assert.equal(plan.endSeq, 6)
  assert.deepEqual(plan.shadowed, [3, 4, 5, 6])
  assert.equal(plan.replacedSeq, 3)
  assert.equal(plan.rolledBack, 3)
  // 块序照宿主发送框自己的口径：附件在前、正文在后（service.ts:307），编辑出来的消息要跟正常发的一致。
  assert.deepEqual(plan.content, [{ type: 'image', attachment: IMAGE }, { type: 'text', text: 'B 改后' }])
})

test('计划：原消息里的图片保留，正文只留新的那份', () => {
  const plan = planEdit(baseState(), LIVE_NODES, { seq: 3, text: '只要这一句' }, IDLE)
  assert.equal(plan.content.find((block) => block.type === 'text')?.text, '只要这一句')
  assert.equal(plan.content.filter((block) => block.type === 'text').length, 1)
  assert.equal(plan.content.filter((block) => block.type === 'image').length, 1)
  assert.equal(plan.content.at(-1).type, 'text', '正文排在最后：跟宿主发送框发出的形状一致')
})

test('计划：随编辑提交进来的附件排在原附件之后、正文之前', () => {
  const plan = planEdit(baseState(), LIVE_NODES, { seq: 3, text: '带上新附件' }, IDLE, [EXTRA_IMAGE, NEW_FILE])
  assert.equal(plan.ok, true)
  assert.deepEqual(plan.content.map((block) => block.type), ['image', 'image', 'file', 'text'])
  assert.deepEqual(plan.content[1].attachment, EXTRA_IMAGE.attachment, '新加的图排在原图之后')
  assert.deepEqual(plan.content[2].attachment, NEW_FILE.attachment)
})

test('计划：只有图片与文件块会被当作附件，别的块不会混进替换记录', () => {
  const plan = planEdit(baseState(), LIVE_NODES, { seq: 3, text: 'x' }, IDLE, [{ type: 'text', text: '不该多一份正文' }, EXTRA_IMAGE])
  assert.deepEqual(plan.content.filter((block) => block.type === 'text'), [{ type: 'text', text: 'x' }])
  assert.equal(plan.content.filter((block) => block.type === 'image').length, 2, '原图 + 新图')
})

test('合并内容块：正文为空就不留空 text 块', () => {
  assert.deepEqual(mergedContent([{ type: 'image', attachment: IMAGE }], [], ''), [{ type: 'image', attachment: IMAGE }])
  assert.deepEqual(mergedContent([], [], '只有正文'), [{ type: 'text', text: '只有正文' }])
})

test('守卫：正在生成、有排队消息、空正文、没有有效消息都拒绝', () => {
  const input = { messageId: 'm3', text: 'x' }
  assert.deepEqual(planEdit(baseState(), LIVE_NODES, input, { turnOpen: true, pendingInbox: 0 }), { ok: false, code: 'busy' })
  assert.deepEqual(planEdit(baseState(), LIVE_NODES, input, { turnOpen: false, pendingInbox: 2 }), { ok: false, code: 'queued' })
  assert.deepEqual(planEdit(baseState(), LIVE_NODES, { messageId: 'm3', text: '   ' }, IDLE), { ok: false, code: 'empty_text' })
  assert.deepEqual(planEdit(baseState(), [], input, IDLE), { ok: false, code: 'empty_surface' })
})

test('守卫：不存在的消息、非提问的消息、已回退的消息都拒绝', () => {
  const state = baseState()
  assert.deepEqual(planEdit(state, LIVE_NODES, { messageId: 'nope', text: 'x' }, IDLE), { ok: false, code: 'not_found' })
  // 序号 4 是模型回复：不是真人提问，第一期不能改。
  assert.deepEqual(planEdit(state, LIVE_NODES, { seq: 4, text: 'x' }, IDLE), { ok: false, code: 'not_editable' })
  // 序号 0 是系统提示。
  assert.deepEqual(planEdit(state, LIVE_NODES, { seq: 0, text: 'x' }, IDLE), { ok: false, code: 'not_editable' })

  const edited = foldEvent(state, user(7, {
    text: 'B 改后',
    op: { op: 'replace', startSeq: 3, endSeq: 6 },
    sourceEventSeqs: [3, 4, 5, 6],
  }))
  // C（序号 5）已被上面的编辑请出有效会话，不能再就地改。
  assert.deepEqual(planEdit(edited, [0, 1, 2, 7], { messageId: 'm5', text: 'x' }, IDLE), { ok: false, code: 'rolled_back' })
})

test('计划：再编辑同一条消息接在最新的替换版之后，仍只占原消息的位置', () => {
  let state = baseState()
  state = foldEvent(state, user(7, {
    text: 'B 第一次',
    blocks: [{ type: 'text', text: 'B 第一次' }, { type: 'image', attachment: IMAGE }],
    op: { op: 'replace', startSeq: 3, endSeq: 6 },
    sourceEventSeqs: [3, 4, 5, 6],
  }))
  state = foldEvent(state, assistant(8, 'model 第一次'))
  const plan = planEdit(state, [0, 1, 2, 7, 8], { messageId: 'm3', text: 'B 第二次' }, IDLE)
  assert.equal(plan.ok, true)
  assert.equal(plan.startSeq, 7, '替换区起点是上一次的替换版，而不是已经离开有效会话的原消息')
  assert.equal(plan.endSeq, 8)
  assert.deepEqual(plan.shadowed, [7, 8])
  assert.equal(plan.replacedSeq, 3, '状态仍然记在原消息那一格')
  assert.equal(plan.content.filter((block) => block.type === 'image').length, 1, '第一次保留下来的图片继续保留')
  assert.equal(plan.content.filter((block) => block.type === 'text').length, 1)
  assert.equal(plan.content.find((block) => block.type === 'text')?.text, 'B 第二次')
})

test('落账：先追加替换版消息、再落盘、最后唤醒模型', async () => {
  const harness = fakeHarness()
  const result = await runEdit(
    { agent: harness.agent, state: baseState(), turnOpen: false, flush: harness.flush },
    parseRequest('{"messageId":"m3","text":"B 改后"}'),
  )
  assert.equal(result.ok, true)
  assert.deepEqual(result.outcome, { seq: 7, replacedSeq: 3, rolledBack: 3 })
  assert.deepEqual(harness.calls.map((call) => call.kind), ['append', 'flush', 'followup'])

  const append = harness.calls[0]
  assert.equal(append.type, 'user/message')
  assert.equal(append.data.role, 'user')
  assert.equal(append.data.source.kind, 'user')
  assert.deepEqual(append.data.content, [{ type: 'image', attachment: IMAGE }, { type: 'text', text: 'B 改后' }])
  assert.equal(typeof append.data.id, 'string')
  assert.ok(append.data.id.length > 0)
  assert.deepEqual(append.opts.surfaceOp, { op: 'replace', startSeq: 3, endSeq: 6 })
  assert.deepEqual(append.opts.sourceEventSeqs, [3, 4, 5, 6], '被顶掉的每一条都要点出来，这是「已回退」的日志依据')

  const wake = harness.calls[1 + 1].message
  assert.deepEqual(wake.content, [])
  assert.equal(wake.source.kind, 'retry')
  assert.equal(typeof wake.source.rpcId, 'string')
})

test('落账：附件跟正文一起写进替换记录，唤醒那一条不受影响', async () => {
  const harness = fakeHarness()
  const result = await runEdit(
    { agent: harness.agent, state: baseState(), turnOpen: false, flush: harness.flush },
    parseRequest('{"messageId":"m3","text":"B 改后"}'),
    [EXTRA_IMAGE],
  )
  assert.equal(result.ok, true)
  assert.deepEqual(harness.calls[0].data.content.map((block) => block.type), ['image', 'image', 'text'])
  assert.deepEqual(harness.calls.map((call) => call.kind), ['append', 'flush', 'followup'])
})

test('落账：正在生成时不落任何一条记录', async () => {
  const harness = fakeHarness()
  const result = await runEdit(
    { agent: harness.agent, state: baseState(), turnOpen: true, flush: harness.flush },
    parseRequest('{"messageId":"m3","text":"B 改后"}'),
  )
  assert.deepEqual(result, { ok: false, code: 'busy' })
  assert.deepEqual(harness.calls, [])
})

test('落账：入参解析失败直接返回拒绝，不碰会话', async () => {
  const harness = fakeHarness()
  const result = await runEdit(
    { agent: harness.agent, state: baseState(), turnOpen: false, flush: harness.flush },
    parseRequest('{"messageId":"m3"}'),
  )
  assert.deepEqual(result, { ok: false, code: 'missing_text' })
  assert.deepEqual(harness.calls, [])
})

/**
 * 这一层只回**码**，回的是哪个码必须数得出来。
 *
 * 从前这里验的是"十条拒绝各有中英两份文案、出口并列回显"——那是因为编辑走宿主目录里那条命令，
 * 回执只有 `kind`/`text` 可回、宿主半区又读不到界面语言。现在编辑走 `POST /session-expand/edit`，
 * 那边只回码，句子在 src/client.ts 的中英字典里按当前语言取（对案在 tests/client-copy.test.mjs 与
 * tests/edit-route.test.mjs，退役的来由写在 src/edit-route.ts 与 src/edit.ts 尾注）。
 * 所以这里要钉的是：**冒出来的码都在清单里** —— 多一个码，界面上就说不出那句话。
 */
test('计划层与落账层的拒绝都只回清单里的码', async () => {
  const codes = [
    'invalid_json', 'missing_text', 'empty_text', 'busy', 'queued', 'not_found', 'rolled_back',
    'not_editable', 'empty_surface', 'invalid_keep',
  ]
  const seen = []
  /** 收下一个结果里的码（或成功），顺手核对它在清单里。 */
  const note = (result) => {
    assert.equal(result.ok, false, '这一例本该被拒')
    if (result.ok) return
    assert.ok(codes.includes(result.code), `码不在清单里：${result.code}（界面上说不出一句话）`)
    seen.push(result.code)
  }
  const empty = fakeHarness({ nodes: [] })
  note(await runEdit(
    { agent: empty.agent, state: baseState(), turnOpen: false, flush: empty.flush },
    parseRequest('{"messageId":"m3","text":"x"}'),
  ))
  const busy = fakeHarness()
  note(await runEdit(
    { agent: busy.agent, state: baseState(), turnOpen: true, flush: busy.flush },
    parseRequest('{"messageId":"m3","text":"x"}'),
  ))
  for (const raw of ['', '{not json', '{"seq":3}', '{"seq":3,"text":"x","keepAttachments":"all"}', '[]']) {
    const parsed = parseRequest(raw)
    assert.ok('code' in parsed, `${raw}：这一例本该在解析层就拒`)
    if (!('code' in parsed)) continue
    assert.ok(codes.includes(parsed.code), `${raw}：解析层的码不在清单里：${parsed.code}`)
    seen.push(parsed.code)
  }
  // 覆盖到的码要看得见：一个都没冒出来就说明上面那些例子根本没走到拒绝分支。
  const distinct = [...new Set(seen)]
  assert.ok(distinct.length >= 4, `这批例子只覆盖到 ${String(distinct.length)} 个码：${distinct.join(', ')}`)
  for (const code of ['busy', 'empty_surface', 'invalid_json', 'missing_text']) {
    assert.ok(distinct.includes(code), `这个码该被这批例子覆盖到：${code}`)
  }
})
