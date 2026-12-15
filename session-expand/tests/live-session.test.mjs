/**
 * 用宿主真实的会话对象校验落账形状：本插件写的替换记录会不会被宿主接受、
 * 模型可见历史与会话成员表是不是真的按「有效会话」走。
 *
 * 这里起的是 DeepSeek Harness 自己的 `Session`（不连 Web、不起模型）——0.3.0 起该类住在
 * `@deepseek-ai/dsh-session-store`，经 testkit 的内存 provider 用 `Session.fromData(..., { mode: 'create' })` 构造。
 * 所以它是离线证据，不等于验收第 5 步的安装后手工验证。
 * 跑法：`pnpm test`（先 build 再 node --test）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildSessionHeader, checkSessionLog } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { Session } from '@deepseek-ai/dsh-session-store'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { Context } from '@deepseek-ai/cordis'
import { createAssistantMessage, createSystemMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { EMPTY_STATE, foldEvent, viewOf } from '../lib/state.js'
import { parseRequest, runEdit } from '../lib/edit.js'

// DSH 0.3.0：可实例化的 `Session` 类从 @deepseek-ai/dsh-session 移到 @deepseek-ai/dsh-session-store，
// 且 `Session.create(id)` 换成 `Session.fromData(data, { mode })`。这里用宿主 testkit 的内存 provider 造一个
// 脱离存储、可 append 的 ephemeral Session，构造口径与 dsh-session-data 自己的测试一致。
const ephemeralSessionData = new MemorySessionDataService(new Context())
function newSession(id) {
  const log = checkSessionLog(id, buildSessionHeader(id), [], undefined, 'snapshot')
  return Session.fromData(new ArraySessionData(log, ephemeralSessionData), { mode: 'create' })
}

const IMAGE = { attachmentId: 'att-live', mediaType: 'image/png', bytes: 8, width: 4, height: 4 }

function userEvent(session, text, blocks) {
  return session.append('user/message', createUserMessage({
    content: blocks ?? [{ type: 'text', text }],
    source: { kind: 'user' },
  }), { surfaceOp: 'append' })
}

function assistantEvent(session, text, turn, step) {
  return session.append('assistant/message', {
    turn,
    step,
    message: createAssistantMessage({
      content: [{ type: 'text', text }],
      source: { provider: 'fixture', model: 'fixture' },
    }),
    stream: [],
  }, { surfaceOp: 'append' })
}

function systemEvent(session, text) {
  return session.append('system/message', {
    turn: 0,
    step: 0,
    message: createSystemMessage(text),
  }, { surfaceOp: 'append' })
}

/** 需求里的例子：系统提示 → A → 模型 A → B（带一张图）→ 模型 B → C → 模型 C。 */
function buildSession() {
  const session = newSession('session-edit-live')
  const events = [systemEvent(session, 'prompt')]
  events.push(userEvent(session, 'A'))
  events.push(assistantEvent(session, 'model A', 1, 1))
  events.push(userEvent(session, 'B', [{ type: 'text', text: 'B' }, { type: 'image', attachment: IMAGE }]))
  events.push(assistantEvent(session, 'model B', 2, 1))
  events.push(userEvent(session, 'C'))
  events.push(assistantEvent(session, 'model C', 3, 1))
  return { session, events }
}

/** 把同一批事件喂给插件的折叠单元，得到插件自己那份有效会话视图。 */
function foldAll(events) {
  let state = EMPTY_STATE
  for (const event of events) state = foldEvent(state, event)
  return state
}

test('宿主接受本插件写的替换记录', async () => {
  const { session, events } = buildSession()
  const target = events[3]
  const state = foldAll(events)
  const seen = []
  const agent = {
    id: session.id,
    session,
    followup: (message) => {
      seen.push(message)
    },
    inbox: { nextTurn: [], nextStep: [] },
  }

  const result = await runEdit(
    { agent, state, turnOpen: false, flush: async () => true },
    parseRequest(JSON.stringify({ messageId: target.data.id, text: 'B 改后' })),
  )
  assert.equal(result.ok, true)
  assert.equal(result.outcome.replacedSeq, target.seq)
  assert.equal(result.outcome.rolledBack, 3)
  assert.equal(result.outcome.seq, session.seq - 1, '替换版消息就是新追加的那一条记录')

  // 唤醒用的空正文消息只排队，不追加到会话里（由宿主循环在开轮时落）。
  assert.equal(seen.length, 1)
  assert.deepEqual(seen[0].content, [])
  assert.equal(seen[0].source.kind, 'retry')
})

test('替换后模型可见历史就是「A → 模型 A → 改后的 B」，后续内容不再参与', async () => {
  const { session, events } = buildSession()
  const target = events[3]
  const state = foldAll(events)
  const agent = {
    id: session.id,
    session,
    followup: () => {},
    inbox: { nextTurn: [], nextStep: [] },
  }
  await runEdit(
    { agent, state, turnOpen: false, flush: async () => true },
    parseRequest(JSON.stringify({ messageId: target.data.id, text: 'B 改后' })),
  )
  // 把唤醒消息按宿主循环的做法落进会话，再看模型这次能看到什么。
  session.append('user/message', createUserMessage({
    content: [],
    source: { kind: 'retry', rpcId: 'live-wake' },
  }), { surfaceOp: 'append' })

  const texts = session.deriveMessages()
    .filter((message) => message.role !== 'system')
    .map((message) => message.content.filter((block) => block.type === 'text').map((block) => block.text).join(''))
  assert.deepEqual(texts, ['A', 'model A', 'B 改后', ''])
  for (const gone of ['model B', 'C', 'model C']) {
    assert.ok(!texts.includes(gone), `${gone} 应该已经退出模型可见历史`)
  }

  // 日志没被涂改：原消息与后续记录仍在，只是不在有效会话里。
  assert.equal(session.eventAt(target.seq).data.content[0].text, 'B')
  assert.ok(session.seq >= 9, '被回退的记录仍留在流水账里')
})

test('插件折叠出的成员表与宿主一致，读数不会与真实上下文脱节', async () => {
  const { session, events } = buildSession()
  const target = events[3]
  const folded = foldAll(events)
  // 折叠前先对齐：插件自己算的成员表必须与宿主的 surface 一模一样。
  assert.deepEqual(folded.nodes, [...session.surface.nodes])

  const agent = {
    id: session.id,
    session,
    followup: () => {},
    inbox: { nextTurn: [], nextStep: [] },
  }
  await runEdit(
    { agent, state: folded, turnOpen: false, flush: async () => true },
    parseRequest(JSON.stringify({ messageId: target.data.id, text: 'B 改后' })),
  )
  const afterEvents = session.snapshotEvents()
  const afterFold = foldAll(afterEvents)
  assert.deepEqual(afterFold.nodes, [...session.surface.nodes], '编辑之后两侧仍要一模一样')

  const view = viewOf(afterFold)
  assert.deepEqual(view.nodes, [...session.surface.nodes])
  assert.equal(view.statuses[String(target.seq)].state, 'replaced')
  // 块序照宿主发送框自己的口径（附件在前、正文在后），编辑出来的消息跟正常发出去的长得一样。
  assert.equal(view.statuses[String(target.seq)].content[0].type, 'image', '原消息里的图片跟着新正文一起留在有效会话里')
  assert.equal(view.statuses[String(target.seq)].content[1].text, 'B 改后')
  assert.equal(view.rolledBackCount, 3)
  // 有效轮次 = 还在有效会话里的真人提问位置数：A 与被替换后的 B。
  assert.equal(view.effectiveTurns, 2)
  assert.equal(view.edited, true)
})
