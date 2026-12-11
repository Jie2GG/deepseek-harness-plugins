/**
 * 折叠与读数的离线测试：用真实事件形状验证「替换原消息 + 回退后续」的口径。
 * 跑法：`pnpm test`（先 build 再 node --test）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY_STATE, foldEvent, viewOf, textOf, nonTextBlocksOf } from '../lib/state.js'

/** 一条 `user/message` 事件；`op` 为 'append' 或 {op:'replace',startSeq,endSeq}。 */
function user(seq, { text, kind = 'user', op = 'append', blocks, sourceEventSeqs }) {
  return {
    type: 'user/message',
    seq,
    time: 1_000 + seq,
    data: {
      id: `m${String(seq)}`,
      role: 'user',
      source: { kind },
      content: blocks ?? [{ type: 'text', text }],
    },
    ...(op === 'append' ? { surfaceOp: 'append' } : { surfaceOp: { op: 'replace', startSeq: op.startSeq, endSeq: op.endSeq } }),
    ...(sourceEventSeqs === undefined ? {} : { sourceEventSeqs }),
  }
}

/** 一条 `assistant/message` 事件：只需要成员表用到的一部分外壳。 */
function assistant(seq, text) {
  return {
    type: 'assistant/message',
    seq,
    time: 1_000 + seq,
    data: { turn: 1, step: 1, message: { id: `a${String(seq)}`, role: 'assistant', content: [{ type: 'text', text }], source: { kind: 'model', provider: 'p', model: 'm' } }, stream: [] },
    surfaceOp: 'append',
  }
}

/** 一条系统提示事件（surface 的 0 号位）。 */
function system(seq, text) {
  return {
    type: 'system/message',
    seq,
    time: 1_000 + seq,
    data: { turn: 0, step: 0, message: { id: `s${String(seq)}`, role: 'system', content: [{ type: 'text', text }], source: { kind: 'system-prompt' } } },
    surfaceOp: 'append',
  }
}

/** 与需求里的例子一致：系统 → 用户 A → 模型 A → 用户 B → 模型 B → 用户 C → 模型 C。 */
function baseLog() {
  let state = EMPTY_STATE
  for (const event of [
    system(0, 'prompt'),
    user(1, { text: 'A' }),
    assistant(2, 'model A'),
    user(3, { text: 'B' }),
    assistant(4, 'model B'),
    user(5, { text: 'C' }),
    assistant(6, 'model C'),
  ]) {
    state = foldEvent(state, event)
  }
  return state
}

/** 把 B 改成 B'：替换版消息顶掉 3～6。 */
function editB(state, text = "B'", startSeq = 3, endSeq = 6, seq = 7) {
  return foldEvent(state, user(seq, {
    text,
    op: { op: 'replace', startSeq, endSeq },
    sourceEventSeqs: state.nodes.slice(state.nodes.indexOf(startSeq), state.nodes.indexOf(endSeq) + 1),
  }))
}

/**
 * 命令生命周期事件：宿主每执行一条命令都无条件写这一对（界面上就是「edit-message …」那一行）。
 * 顺序照真机日志：`command/run` 在前，插件的替换记录在中间，`command/done` 在后。
 */
function commandRun(seq, commandId, name = 'edit-message') {
  return { type: 'command/run', seq, time: 1_000 + seq, data: { commandId, name, source: { kind: 'user' } } }
}

function commandDone(seq, commandId, kind = 'success', sourceEventSeq) {
  return {
    type: 'command/done',
    seq,
    time: 1_000 + seq,
    data: {
      commandId,
      kind,
      ...(sourceEventSeq === undefined ? {} : { sourceEventSeq }),
      ...(kind === 'success' ? {} : { text: '会话正在生成回复' }),
    },
  }
}

/** 一轮收口：过了这个点再出现的空正文 retry 就是用户自己按「继续生成」发的。 */
function turnEnd(seq, turn) {
  return { type: 'turn/end', seq, time: 1_000 + seq, data: { turn, reason: 'end-turn' } }
}

/** 唤醒模型那条续写消息（正文为空、来源 retry）：宿主把它画成「已请求继续生成」那一行。 */
function wake(seq) {
  return user(seq, { text: '', kind: 'retry', blocks: [] })
}

test('折叠前的有效会话就是全部消息，没有替换状态', () => {
  const state = baseLog()
  assert.deepEqual(state.nodes, [0, 1, 2, 3, 4, 5, 6])
  const view = viewOf(state)
  assert.deepEqual(view.statuses, {})
  assert.equal(view.effectiveTurns, 3)
  assert.equal(view.rolledBackCount, 0)
  assert.equal(view.edited, false)
})

test('编辑 B：新内容站到 B 的位置上，B 之后全部退出有效会话', () => {
  const view = viewOf(editB(baseLog()))
  assert.deepEqual(view.nodes, [0, 1, 2, 7])
  assert.deepEqual(view.statuses['3'], {
    state: 'replaced',
    content: [{ type: 'text', text: "B'" }],
    editSeq: 7,
    time: 1_007,
  })
  for (const seq of ['4', '5', '6']) {
    assert.equal(view.statuses[seq].state, 'rolled-back')
    assert.equal(view.statuses[seq].editSeq, 7)
  }
  // 有效轮次只算还在有效会话里的用户轮：A 与被替换后的 B 位置。
  assert.equal(view.effectiveTurns, 2)
  assert.equal(view.rolledBackCount, 3)
  assert.equal(view.edited, true)
})

test('编辑后模型重新回答：新回复进入有效会话，轮次仍按有效内容计', () => {
  let state = editB(baseLog())
  state = foldEvent(state, assistant(8, "model B'"))
  const view = viewOf(state)
  assert.deepEqual(view.nodes, [0, 1, 2, 7, 8])
  assert.equal(view.effectiveTurns, 2)
  assert.equal(view.rolledBackCount, 3)
})

test('同一条消息连改两次：只占一个位置，界面显示最新正文', () => {
  let state = editB(baseLog())
  state = foldEvent(state, assistant(8, 'model B first try'))
  // 第二次编辑接在上一次的替换版（序号 7）之后，仍然改写原消息 3。
  state = editB(state, 'B second', 7, 8, 9)
  const view = viewOf(state)
  assert.deepEqual(view.nodes, [0, 1, 2, 9])
  assert.equal(view.statuses['3'].state, 'replaced')
  assert.equal(view.statuses['3'].editSeq, 9)
  assert.equal(textOf(view.statuses['3'].content), 'B second')
  assert.equal(view.statuses['7'].state, 'rolled-back')
  assert.equal(view.statuses['8'].state, 'rolled-back')
  assert.equal(view.effectiveTurns, 2)
  assert.equal(view.rolledBackCount, 5)
})

test('编辑最后一条消息：区间就是它自己，没有后续被回退', () => {
  const state = foldEvent(baseLog(), user(7, {
    text: 'C changed',
    op: { op: 'replace', startSeq: 5, endSeq: 6 },
    sourceEventSeqs: [5, 6],
  }))
  const view = viewOf(state)
  assert.deepEqual(view.nodes, [0, 1, 2, 3, 4, 7])
  assert.equal(view.statuses['5'].state, 'replaced')
  assert.equal(view.statuses['6'].state, 'rolled-back')
  assert.equal(view.effectiveTurns, 3)
  assert.equal(view.rolledBackCount, 1)
})

test('空正文的续写消息与注入上下文都不算一轮真人提问', () => {
  let state = baseLog()
  state = foldEvent(state, user(7, { text: '', kind: 'retry', blocks: [] }))
  state = foldEvent(state, user(8, { text: 'runtime context', kind: 'runtime-context' }))
  const view = viewOf(state)
  assert.equal(view.effectiveTurns, 3)
  assert.deepEqual(Object.keys(view.statuses), [])
})

test('压缩的替换不当成本插件的编辑，但成员表照宿主动作变化', () => {
  const state = foldEvent(baseLog(), {
    type: 'user/message',
    seq: 7,
    time: 1_007,
    data: {
      id: 'checkpoint',
      role: 'user',
      source: { kind: 'compact-checkpoint', compactionId: 'c1' },
      content: [{ type: 'text', text: 'summary' }],
    },
    surfaceOp: { op: 'replace', startSeq: 3, endSeq: 6 },
    sourceEventSeqs: [3, 4, 5, 6],
  })
  const view = viewOf(state)
  assert.deepEqual(view.nodes, [0, 1, 2, 7])
  assert.deepEqual(view.statuses, {})
  assert.equal(view.edited, false)
  // 压缩摘要是一条用户轮消息，但不算「真人提问」：还在有效会话里的真人提问只剩 A 那一个位置。
  assert.equal(view.effectiveTurns, 1)
})

test('与本插件无关的事件原样返回旧状态引用（宿主要求零下游开销）', () => {
  const state = baseLog()
  for (const event of [
    { type: 'step/end', seq: 8, time: 1_008, data: { turn: 4, step: 1 } },
    { type: 'command/run', seq: 9, time: 1_009, data: { commandId: 'x', name: 'goal' } },
    { type: 'assistant/attempt', seq: 10, time: 1_010, data: { turn: 4, step: 1, stream: [] } },
  ]) {
    assert.equal(foldEvent(state, event), state)
  }
})

/** 带官方轮次标记（turn/start）的日志：turn 1 开在 seq 1，turn 2 开在 seq 4。 */
function logWithTurns() {
  let state = EMPTY_STATE
  for (const event of [
    system(0, 'prompt'),
    { type: 'turn/start', seq: 1, time: 1_001, data: { turn: 1 } },
    user(2, { text: 'A' }),
    assistant(3, 'model A'),
    { type: 'turn/start', seq: 4, time: 1_004, data: { turn: 2 } },
    user(5, { text: 'B' }),
    assistant(6, 'model B'),
  ]) {
    state = foldEvent(state, event)
  }
  return state
}

test('轮次标记进状态：turn/start 的序号与轮次按顺序记下，重复的不再产生新状态', () => {
  const state = logWithTurns()
  assert.deepEqual(state.turnStarts, [[1, 1], [4, 2]])
  const again = foldEvent(state, { type: 'turn/start', seq: 4, time: 1_004, data: { turn: 2 } })
  assert.equal(again, state, '同一条 turn/start 重复折叠要原样返回旧引用')
})

test('版本清单：每个被编辑的位置给出版本顺序、窗口与各自占用的轮次', () => {
  // 这条日志里 B 在 seq 5、它的回答在 seq 6：替换区间就是 (5,6)，替换记录落在 seq 7。
  let state = editB(logWithTurns(), "B'", 5, 6, 7)
  // 编辑后唤醒开的新轮（seq 8 之后）要归到最新那一版的窗口里。
  state = foldEvent(state, { type: 'turn/start', seq: 8, time: 1_008, data: { turn: 3 } })
  const group = viewOf(state).positions['5']
  assert.ok(group !== undefined, '被编辑的位置要进版本清单')
  assert.equal(group.at, 5)
  assert.equal(group.versions.length, 2, '改过一次就是两版：原文 + 改后')
  const [first, second] = group.versions
  assert.equal(textOf(first.blocks), 'B', '第 1 版就是原始正文')
  assert.equal(textOf(second.blocks), "B'", '第 2 版是改后的正文')
  assert.deepEqual([first.seq, second.seq], [5, 7])
  // 窗口都是开区间：第 1 版接管 5 之后到替换记录之前；第 2 版一直延续到末尾。
  assert.deepEqual([first.rowFrom, first.rowTo], [5, 7])
  assert.equal(second.rowTo, Number.MAX_SAFE_INTEGER)
  // 轮次：第 1 版占它当时那一轮（turn 2 开在被编辑那条之前不远，是它的宿主轮次）；
  // 第 2 版占编辑之后新开的 turn 3。两边互不重叠。
  assert.deepEqual(first.turns, [2], '第 1 版要带上它存活期间的轮次')
  assert.deepEqual(second.turns, [3], '第 2 版要带上编辑之后新开的轮次')
})

test('没编辑过的会话：版本清单为空，界面不会产生任何隐藏规则', () => {
  const view = viewOf(logWithTurns())
  assert.deepEqual(view.positions, {})
  assert.deepEqual(view.quiet, { commandIds: [], wakeIds: [] }, '没编辑过就不该有任何点名隐藏')
})

test('一次编辑产生的两行提示：命令留痕与续写回执的行身份都记下（界面按行键点名隐藏）', () => {
  // 真机日志的顺序是：command/run → 替换记录 → turn/start → command/done → 续写消息。
  let state = foldEvent(logWithTurns(), commandRun(7, 'cmd-a9e4b53d-2'))
  state = editB(state, "B'", 5, 6, 8)
  state = foldEvent(state, { type: 'turn/start', seq: 9, time: 1_009, data: { turn: 3 } })
  state = foldEvent(state, commandDone(10, 'cmd-a9e4b53d-2', 'success', 8))
  state = foldEvent(state, wake(11))
  const view = viewOf(state)
  assert.deepEqual(view.quiet.commandIds, ['cmd-a9e4b53d-2'], '成功落定的那条命令留痕要点名')
  assert.deepEqual(view.quiet.wakeIds, ['m11'], '我们自己发的续写回执要点名')
  assert.deepEqual(state.openCommands, [], '命令已落定，不再等它的 done')
  assert.equal(view.edited, true)
})

test('编辑没改成：命令留痕那一行留着当反馈，只把它从待配对里摘掉', () => {
  let state = foldEvent(logWithTurns(), commandRun(7, 'cmd-busy-1'))
  state = foldEvent(state, commandDone(8, 'cmd-busy-1', 'error'))
  assert.deepEqual(viewOf(state).quiet.commandIds, [])
  assert.deepEqual(state.openCommands, [])
})

test('点名只认自己的：别人的命令、以及用户自己按「继续生成」发的回执都不进清单', () => {
  let state = foldEvent(logWithTurns(), commandRun(7, 'cmd-mine-1'))
  state = editB(state, "B'", 5, 6, 8)
  state = foldEvent(state, { type: 'turn/start', seq: 9, time: 1_009, data: { turn: 3 } })
  state = foldEvent(state, commandDone(10, 'cmd-mine-1', 'success', 8))
  state = foldEvent(state, wake(11))
  // 我们的续写消息被消费掉之后，同一轮里再多一条也不算我们的。
  state = foldEvent(state, wake(12))
  // 一轮收口后用户自己按了宿主的「继续生成」：那行回执必须留着。
  state = foldEvent(state, turnEnd(13, 3))
  state = foldEvent(state, { type: 'turn/start', seq: 14, time: 1_014, data: { turn: 4 } })
  state = foldEvent(state, wake(15))
  // 宿主自己的 /goal 命令留痕也不在清单里。
  state = foldEvent(state, commandRun(16, 'cmd-goal-1', 'goal'))
  state = foldEvent(state, commandDone(17, 'cmd-goal-1'))
  const view = viewOf(state)
  assert.deepEqual(view.quiet.wakeIds, ['m11'], '只点名我们发的那一条续写回执')
  assert.deepEqual(view.quiet.commandIds, ['cmd-mine-1'], '别人的命令不进清单')
})

test('多次编辑同一条消息：每一次产生的两行都各自记下', () => {
  let state = foldEvent(logWithTurns(), commandRun(7, 'cmd-1'))
  state = editB(state, "B'", 5, 6, 8)
  state = foldEvent(state, { type: 'turn/start', seq: 9, time: 1_009, data: { turn: 3 } })
  state = foldEvent(state, commandDone(10, 'cmd-1', 'success', 8))
  state = foldEvent(state, wake(11))
  // 第二次编辑接在 seq 8 那条替换版之后（顶掉 8 之后到日志末尾）。
  state = foldEvent(state, commandRun(12, 'cmd-2'))
  state = editB(state, 'B again', 8, 11, 13)
  state = foldEvent(state, { type: 'turn/start', seq: 14, time: 1_014, data: { turn: 4 } })
  state = foldEvent(state, commandDone(15, 'cmd-2', 'success', 13))
  state = foldEvent(state, wake(16))
  const view = viewOf(state)
  assert.deepEqual(view.quiet.commandIds, ['cmd-1', 'cmd-2'])
  assert.deepEqual(view.quiet.wakeIds, ['m11', 'm16'])
})

test('续写消息先来、命令后落定也不串位：命令 id 与回执各自独立记账', () => {
  let state = foldEvent(logWithTurns(), commandRun(7, 'cmd-late'))
  state = editB(state, "B'", 5, 6, 8)
  state = foldEvent(state, wake(9))
  state = foldEvent(state, commandDone(10, 'cmd-late', 'success', 8))
  const view = viewOf(state)
  assert.deepEqual(view.quiet.wakeIds, ['m9'])
  assert.deepEqual(view.quiet.commandIds, ['cmd-late'])
})

test('同一状态的读数复用同一引用（宿主按 Object.is 抑制重复下发）', () => {
  const state = editB(baseLog())
  assert.equal(viewOf(state), viewOf(state))
})

test('正文与非文本块的拆分口径：编辑不会把图片弄丢', () => {
  const blocks = [
    { type: 'text', text: 'first ' },
    { type: 'image', attachment: { attachmentId: 'att-1', mediaType: 'image/png', bytes: 1, width: 1, height: 1 } },
    { type: 'text', text: 'second' },
  ]
  assert.equal(textOf(blocks), 'first second')
  assert.equal(nonTextBlocksOf(blocks).length, 1)
  assert.equal(nonTextBlocksOf(blocks)[0].type, 'image')
})

// —— 读数里的「最后一条真人提问」：它是 `/edit` 那条菜单行的默认目标，也是那行能否出现的判据 ——

test('默认目标是最后一条真人提问，正文与时间都取它自己', () => {
  assert.deepEqual(
    viewOf(baseLog()).lastPrompt,
    { seq: 5, blocks: [{ type: 'text', text: 'C' }], time: 1_005 },
  )
})

test('编辑过之后：默认目标换成站在会话里那条替换版，正文是改后的字', () => {
  const view = viewOf(editB(baseLog()))
  assert.deepEqual(view.nodes, [0, 1, 2, 7], 'B 的原消息与它之后的都退出了')
  assert.deepEqual(
    view.lastPrompt,
    // 号用**位置号** 3（原消息那条），正文取站在会话里的最新一版：界面上那一行的身份、
    // 行上那颗「编辑」按钮送出的 token，用的都是这个号，两处数字才一致。
    { seq: 3, blocks: [{ type: "text", text: "B'" }], time: 1_007 },
    "替换版的正文既不在 human 表里、也不在 statuses 的键下（那张表的键是被顶掉的原消息）",
  )
})

test('同一条连改两次：默认目标是最新那一版，不是最初那条也不是上一版', () => {
  let state = editB(baseLog())
  state = foldEvent(state, assistant(8, 'model B first try'))
  state = editB(state, 'B second', 7, 8, 9)
  const view = viewOf(state)
  assert.deepEqual(view.nodes, [0, 1, 2, 9])
  assert.deepEqual(
    view.lastPrompt,
    // 连改两次：号仍是这条提问的位置号（3），正文是第二次改完那一版
    { seq: 3, blocks: [{ type: 'text', text: 'B second' }], time: 1_009 },
  )
})

test('压缩把末尾提问折掉之后：默认目标退回还活着的那条提问', () => {
  const state = foldEvent(baseLog(), {
    type: 'user/message',
    seq: 7,
    time: 1_007,
    data: {
      id: 'checkpoint',
      role: 'user',
      source: { kind: 'compact-checkpoint', compactionId: 'c1' },
      content: [{ type: 'text', text: 'summary' }],
    },
    surfaceOp: { op: 'replace', startSeq: 3, endSeq: 6 },
    sourceEventSeqs: [3, 4, 5, 6],
  })
  assert.deepEqual(
    viewOf(state).lastPrompt,
    { seq: 1, blocks: [{ type: 'text', text: 'A' }], time: 1_001 },
    '压缩摘要是一条用户轮消息但不算真人提问，不能被当默认目标',
  )
})

test('没有真人提问时可编辑目标是 null：菜单里那一行就不该出现', () => {
  assert.equal(viewOf(EMPTY_STATE).lastPrompt, null)
  assert.equal(viewOf(foldEvent(EMPTY_STATE, system(0, 'prompt'))).lastPrompt, null)
  // 空正文的续写与注入上下文都长得像用户轮，但都不是真人提问
  let state = foldEvent(EMPTY_STATE, system(0, 'prompt'))
  state = foldEvent(state, user(1, { text: '', kind: 'retry', blocks: [] }))
  state = foldEvent(state, user(2, { text: 'runtime context', kind: 'runtime-context' }))
  assert.equal(viewOf(state).lastPrompt, null)
})
