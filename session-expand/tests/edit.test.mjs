/**
 * 编辑计划与落账的离线测试：区间计算、守卫分支、附件保留、宿主调用顺序。
 * 跑法：`pnpm test`（先 build 再 node --test）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY_STATE, foldEvent } from '../lib/state.js'
import {
  mergedContent, parseRequest, planEdit, REFUSAL_COPY, REFUSAL_JOIN, refusalText, runEdit, successText,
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

test('拒绝码与文案一一对应：十条都齐，命令出口中英并列回显', async () => {
  // 码表直接从文案表取键：早先这里手写一份清单，漏了 invalid_keep 也照样绿，等于没守。
  const codes = Object.keys(REFUSAL_COPY)
  assert.equal(codes.length, 10, '十条拒绝码都要有文案（少一条就是新增拒绝忘了写话术）')
  for (const code of codes) {
    const copy = REFUSAL_COPY[code]
    assert.ok(copy.zh.length > 0 && copy.en.length > 0, code)
    const halves = refusalText(code).split(REFUSAL_JOIN)
    assert.equal(halves.length, 2, `${code}：命令出口必须正好并列两句`)
    assert.match(halves[0], /[\u4e00-\u9fff]/u, `${code}：前半是中文`)
    assert.ok(!/[\u4e00-\u9fff]/u.test(halves[1] ?? ''), `${code}：后半不能有汉字，否则英文用户读不到`)
    assert.equal(halves[1], copy.en, `${code}：并列的就是字典里那份英文`)
  }
  // 计划层与落账层出现的拒绝码都必须有文案。
  const harness = fakeHarness({ nodes: [] })
  const result = await runEdit(
    { agent: harness.agent, state: baseState(), turnOpen: false, flush: harness.flush },
    parseRequest('{"messageId":"m3","text":"x"}'),
  )
  assert.equal(result.ok, false)
  assert.ok(codes.includes(result.code))
  assert.ok(refusalText(result.code).length > 0)
})

/**
 * 这一条钉的是措辞事故本身：原先写成「需要一串非空的附件 id」，把合法的空清单 [] 说得像非法
 * （[] 的意思恰恰是"这次一个原附件都不带"）。字段名要留着——真机接口层就靠它在报错里认出是哪条。
 */
test('invalid_keep 的说法要准：不提"非空清单"，把不写与写 [] 的两种意思说全', () => {
  const copy = REFUSAL_COPY.invalid_keep
  assert.ok(!/非空/u.test(copy.zh), '中文不能再写成"一串非空的附件 id"')
  assert.ok(!/non-empty/iu.test(copy.en), '英文同理')
  assert.ok(copy.zh.includes('keepAttachments') && copy.en.includes('keepAttachments'), '点名是哪个字段写错了')
  assert.ok(copy.zh.includes('[]') && copy.en.includes('[]'), '要说清空清单合法、意思是全部不带')
  assert.match(copy.zh, /不写/u)
  assert.match(copy.en, /leave it out/iu)
  assert.equal(refusalText('invalid_keep'), `${copy.zh}${REFUSAL_JOIN}${copy.en}`)
})

test('命令文案：有回退与没有回退两种说法', () => {
  assert.match(successText(3), /3 条记录退出当前会话/u)
  assert.match(successText(0), /已替换这条提问/u)
})
