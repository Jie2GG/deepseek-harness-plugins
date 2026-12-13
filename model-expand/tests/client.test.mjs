/**
 * 浏览器半区的离线检查：把 `lib/client.js` 放进 `node:vm` 沙箱，用模块表替身喂它
 * `window.__ModuleLoader__` 与 `require`，跑一遍它的 `apply()`，再**真的渲染一次**那一行。
 * 不起 DSH、不开浏览器：验的是我们自己的接线（登记哪格座位、一个框是不是同时驱动两个 config 字段、
 * 状态与动作怎么传、只读与不可用怎么退化、退场收不收干净）；表单框与控件本身归宿主，不在这儿重写。
 *
 * @module tests/client
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const PKG = '@jie2gg/dsh-plugin-model-expand'
const clientSource = readFileSync(join(root, 'lib/client.js'), 'utf8')
/** 那一行自己的根元素标记，样式与落点判据都认它。 */
const ROOT_ATTR_KEY = 'data-modelexpand-root'

const READY = {
  status: 'ready',
  writable: true,
  value: { headersTimeoutMs: 1_800_000, bodyTimeoutMs: 1_800_000 },
  base: undefined,
  user: undefined,
  revision: 3,
}

/** 在沙箱里跑产物，抓它登记进模块表的那份 manifest。 */
const loadArtifact = () => {
  /** @type {{ id: string; factory: (require: (spec: string) => unknown) => unknown }|undefined} */
  let registration
  vm.runInNewContext(clientSource, { window: { __ModuleLoader__: { load: (manifest) => { registration = manifest } } } })
  if (registration === undefined) throw new Error('产物没有登记 __ModuleLoader__.load')
  return registration
}

/** 一格的草稿状态（上游 SettingsFieldState 的三件）。 */
const cell = (text) => ({ text, overridden: false, invalid: false })

/** 渲染出的元素树里按渲染标记找节点。 */
const findAll = (node, name, out = []) => {
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, name, out)
    return out
  }
  if (node === null || typeof node !== 'object') return out
  if (node.rendered === name) out.push(node)
  findAll(node.props?.children, name, out)
  return out
}

/**
 * 通用组件包替身：只实现我们用到的成员，形状照上游。
 * @param snapshot - `configForms.get()` 那份表单要返回的状态。
 * @param created - 用来把 new 出来的 model 与它 bind 出的状态源交回给断言。
 */
const makePrimitives = (snapshot, created) => {
  // `overridden` 按上游语义算：用户层里有这一项，保存就会留下覆盖——那才是要把数写进提供商的信号。
  const fieldOf = (name) => cell(String(snapshot.value?.[name] ?? snapshot.user?.[name] ?? ''))
  const fields = {
    headersTimeoutMs: { ...fieldOf('headersTimeoutMs'), overridden: snapshot.user?.headersTimeoutMs !== undefined },
    bodyTimeoutMs: { ...fieldOf('bodyTimeoutMs'), overridden: snapshot.user?.bodyTimeoutMs !== undefined },
  }
  const seen = { specs: [], scopes: [] }
  class SettingsFormModel {
    constructor(scope, specs) {
      this.scope = scope
      seen.specs = specs.map((spec) => spec.field)
      seen.scopes.push(scope)
      this.disposed = false
      created.model = this
    }
    shell() {
      const current = this.scope.getSnapshot()
      return {
        available: current.status === 'ready',
        writable: current.writable,
        dirty: false,
        invalid: false,
        saving: false,
        failed: false,
      }
    }
    field(name) { return fields[name] ?? cell('') }
    bind(project) {
      // 状态源按上游 SnapshotStore 的样子给：getSnapshot 就是本插件自己写的那份投影。
      const store = { getSnapshot: project, subscribe: () => () => {} }
      created.store = store
      return store
    }
    actions() {
      return {
        edit: (field, text) => { created.edited.push([field, text]) },
        resetField: (field) => { created.reset.push(field) },
        save: () => { created.saved += 1 },
        discard: () => { created.discarded += 1 },
      }
    }
    dispose() { this.disposed = true }
  }
  const SettingsForm = (props) => ({ rendered: 'SettingsForm', props })
  const SettingsValueField = (props) => ({ rendered: 'SettingsValueField', props })
  const settingsNumberField = (field) => ({
    field,
    format: (value) => String(value ?? ''),
    parse: (text) => ({ kind: 'set', value: Number(text) }),
  })
  return { module: { SettingsForm, SettingsFormModel, SettingsValueField, settingsNumberField }, seen }
}

/** 造一份客户端 ctx，把登记、注册、订阅三件事都记下来。 */
const makeClient = (snapshot, providers, options = {}) => {
  const disposers = []
  /** @type {string[]} */
  const formIds = []
  const calls = { locale: [], injected: [], registered: [], served: [], formIds, providerMutates: [] }
  const form = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    mutate: async () => true,
    set: async () => true,
    unset: async () => true,
  }
  // 提供商那一行是**另一个命名空间的文档**：页面这边要单独往它写，所以替身把每一笔都记下来。
  const providerForm = {
    getSnapshot: () => ({
      status: 'ready',
      writable: options.providerWritable ?? true,
      value: { providers },
      base: undefined,
      user: undefined,
      revision: 1,
    }),
    subscribe: () => () => {},
    mutate: async (ops, expectedRevision) => {
      // 替身跑在 vm 那个 realm 里，交回来的数组是外来的；用 Array.from 现拷一份成本地的，
      // 否则 deepEqual 会因为原型不同判不等（这个坑前面已经踩过一次）。
      calls.providerMutates.push({
        ops: Array.from(ops ?? [], (op) => ({ op: op.op, value: op.value, path: Array.from(op.path ?? []) })),
        expectedRevision,
      })
      // providerFailFirst：模拟"带护栏的那一次被拒"，看它会不会改用无条件重试。
      if (options.providerFailFirst === true && calls.providerMutates.length === 1) return false
      return options.providerAccepted ?? true
    },
    set: async () => true,
    unset: async () => true,
  }
  const ctx = {
    effect: (setup) => {
      const dispose = setup()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    locale: { register: (ns, dicts) => { calls.locale.push([ns, dicts]); return () => {} } },
    configForms: {
      get: (id) => { formIds.push(id); return id === 'model-expand' ? form : providerForm },
      whileServed: (names, callback) => { calls.served.push(names); callback(); return () => {} },
    },
    slots: {
      inject: (seat, callback) => { calls.injected.push(seat); callback() },
      register: (options, component) => { calls.registered.push({ options, component }); return () => {} },
    },
  }
  return { ctx, calls, dispose: () => { for (const dispose of disposers.splice(0)) dispose() } }
}

/** 把浏览器半区整个跑起来：模块表替身 → 工厂 → apply。 */
const boot = (snapshot, providers = { cu: {}, ollama: {} }, options = {}) => {
  const created = { model: undefined, store: undefined, edited: [], reset: [], saved: 0, discarded: 0, written: [] }
  const registration = loadArtifact()
  const primitives = makePrimitives(snapshot, created)
  const react = {
    // 替身不实现 React 的渲染调度：函数组件**当场展开**，断言看到的就是最终元素树。
    createElement: (type, props, ...children) => {
      const merged = { ...(props ?? {}) }
      if (children.length > 0) merged.children = children.length === 1 ? children[0] : children
      if (typeof type === 'function') return type(merged)
      return { type, props: merged }
    },
    useCallback: (fn) => fn,
    // 组件用 useState 记"上一次扇出的结果"：替身给固定值就够，那句话由另外的测试盯。
    useState: (initial) => [initial, () => {}],
  }
  const required = new Set()
  const requireStub = (specifier) => {
    required.add(specifier)
    if (specifier === 'react') return react
    if (specifier === '@deepseek-ai/dsh-client-ui-primitives/client') return primitives.module
    throw new Error(`产物 require 了替身没准备的说明符：${specifier}`)
  }
  const module = registration.factory(requireStub)
  const client = makeClient(snapshot, providers, options)
  module.apply(client.ctx)
  return { created, module, client, primitives, required, registration }
}

/** 组件那侧够用的 props：状态源走本插件自己写的那份投影，四个写动作记下调用顺序。 */
const rowProps = (created, providers = ['cu', 'ollama']) => ({
  t: (key) => key,
  useRowForm: (selector) => selector(created.store.getSnapshot()),
  providers: () => providers,
  writeProviders: async (raw, willOverride) => {
    created.written.push([raw, willOverride])
    return 'set'
  },
  edit: (field, text) => { created.edited.push([field, text]) },
  resetField: (field) => { created.reset.push(field) },
  save: () => { created.saved += 1 },
  discard: () => { created.discarded += 1 },
})

/** READY 没有用户覆盖层：保存时该走"清除"那一档；带覆盖的用这一份。 */
const WITH_OVERRIDE = {
  ...READY,
  value: { headersTimeoutMs: 45_000, bodyTimeoutMs: 45_000 },
  user: { headersTimeoutMs: 45_000, bodyTimeoutMs: 45_000 },
}

test('产物是模块表登记脚本：id 就是包名，外部只 require 那两份', () => {
  const registration = loadArtifact()
  assert.equal(registration.id, PKG, '浏览器半区的 row id 必须等于包名')
  assert.equal(typeof registration.factory, 'function')
  const { required } = boot(READY)
  assert.deepEqual([...required].sort(), ['@deepseek-ai/dsh-client-ui-primitives/client', 'react'])
})

test('登记的是模型页那格座位，一个框背后仍是宿主的两个 config 字段', () => {
  const { module, client, primitives } = boot(READY)
  assert.deepEqual([...module.inject], ['slots', 'locale', 'configForms'], '客户端要的服务得声明出来，少一项宿主装配期就抛')
  assert.deepEqual(client.calls.served.map((names) => [...names]), [['model-expand']],
    '只在宿主把这一行的配置发过来时才登记')
  assert.deepEqual([...client.calls.injected], ['settings.models.footer'], '上游给外部插件加界面用的那格座位')
  const registered = client.calls.registered
  assert.equal(registered.length, 1)
  const { options, component } = registered[0] ?? {}
  assert.equal(options?.name, 'settings.models.footer')
  assert.equal(options?.id, 'model-expand.timeouts', '座位 id 带插件前缀，不与别人家撞')
  assert.equal(options?.order, 10)
  assert.equal(options?.locale, 'settings.modelExpand')
  assert.equal(typeof component, 'function')
  assert.deepEqual([...primitives.seen.specs], ['headersTimeoutMs', 'bodyTimeoutMs'],
    '暂存表里必须两项都在：合并的是一个框，不是把字段砍掉')
  assert.deepEqual([...client.calls.formIds], ['model-expand', 'llm-pi-ai'],
    '本插件那一行是写的那份，提供商那份只读来列名字')
})

test('文案注册：en 与 zh 键表成对，一个都不许留空', () => {
  const { client } = boot(READY)
  const entry = client.calls.locale[0]
  assert.equal(entry?.[0], 'settings.modelExpand')
  const dicts = entry?.[1] ?? {}
  const keys = (dict) => Object.keys(dict).sort()
  assert.ok(dicts.en !== undefined && dicts.zh !== undefined, '两份文案都要给')
  assert.deepEqual(keys(dicts.en), keys(dicts.zh), '两份文案的键必须成对，漏一个界面上就是生词')
  for (const [language, dict] of Object.entries(dicts)) {
    for (const [key, value] of Object.entries(dict)) {
      assert.ok(typeof value === 'string' && value.length > 0, `${language} 的 ${key} 是空的`)
    }
  }
})

test('渲染出来只有一个框，它一次写两个字段、一次清两个字段', () => {
  const { client, created } = boot(READY)
  const component = client.calls.registered[0]?.component
  const props = rowProps(created)
  const tree = component(props)
  assert.equal(tree.props?.[ROOT_ATTR_KEY], true, '根元素要带自己的属性：样式只认它')

  // 这一保存会碰到哪几家提供商，要在页面上说清楚（写它们是宿主半区的事）。
  const paragraphs = (tree.props?.children ?? []).filter((node) => node?.type === 'p')
  const note = paragraphs.map((node) => String(node?.props?.children ?? ''))
  assert.ok(note.some((line) => line.includes('fanOutNote') && line.includes('cu') && line.includes('ollama')),
    `现场：${JSON.stringify(note)}`)

  const forms = findAll(tree, 'SettingsForm')
  assert.equal(forms.length, 1, '整页只该有一张官方表单框')
  const fields = findAll(tree, 'SettingsValueField')
  assert.equal(fields.length, 1, '用户要的是**一个**框同时改两项，不许再摆两格')
  const [only] = fields
  assert.equal(only?.props.id, 'model-expand-timeout')
  assert.equal(only?.props.label, 'timeoutMs')
  assert.equal(only?.props.numeric, true, '数值格由官方件自己处理草稿与校验')
  assert.equal(only?.props.disabled, false)
  assert.equal(only?.props.text, '1800000', '框里显的是当前生效值')
  assert.match(String(only?.props.hint), /timeoutMsHint/u, '提示要说清这是一次写两个计时器')

  only?.props.onEdit?.('45000')
  assert.deepEqual(created.edited.map((entry) => [...entry]), [
    ['headersTimeoutMs', '45000'],
    ['bodyTimeoutMs', '45000'],
  ], '一次输入要同时暂存两个字段，保存才是一次原子写')
  only?.props.onReset?.()
  assert.deepEqual([...created.reset], ['headersTimeoutMs', 'bodyTimeoutMs'],
    '「恢复默认」要把两项一起清回 bundle 默认')
  // 0 等于"没填"：不该把 0 写进配置，而是清掉覆盖（宿主半区看到空覆盖层会连提供商那两项一起 unset）。
  created.edited.length = 0
  created.reset.length = 0
  only?.props.onEdit?.('0')
  assert.deepEqual(created.edited, [], '填 0 不该暂存成一次 set')
  assert.deepEqual([...created.reset], ['headersTimeoutMs', 'bodyTimeoutMs'], '填 0 要两项一起清除覆盖')
  created.reset.length = 0
  only?.props.onEdit?.('')
  assert.deepEqual([...created.reset], ['headersTimeoutMs', 'bodyTimeoutMs'], '留空同样两项一起清除覆盖')

  const form = forms[0]
  // 保存与丢弃要原样接到注入面的动作上（只有那两个带 revision 护栏与离开页面丢弃的语义）。
  assert.equal(form?.props.onDiscard, props.discard, 'onDiscard 要接注入面给的 discard')
  assert.equal(form?.props.labels.save, 'save', '话术由我们的字典给，不写死在组件里')
  assert.equal(form?.props.state.available, true)
  form?.props.onSave?.()
  form?.props.onDiscard?.()
  // 保存这一按要**两笔都发**：自己那两行交回上游 save，提供商那两行另发一次 mutate（带着框里的草稿值）。
  assert.deepEqual([created.saved, created.discarded], [1, 1], '两个动作都要真的转出去')
  assert.deepEqual(created.written.map((entry) => [...entry]), [['1800000', false]],
    '保存时要把框里的草稿值与"会不会留下覆盖"一起送去写提供商（READY 没有用户层，所以是 false）')
})

test('有覆盖才把数写进提供商；没覆盖就是清除', async () => {
  const withOverride = boot(WITH_OVERRIDE)
  const form = findAll(withOverride.client.calls.registered[0]?.component(rowProps(withOverride.created)), 'SettingsForm')[0]
  form?.props.onSave?.()
  assert.deepEqual(withOverride.created.written.map((entry) => [...entry]), [['45000', true]],
    '留下用户层的那次保存，要把数写进提供商')
  const face = withOverride.client.calls.registered[0]?.options.inject()
  assert.equal(await face?.writeProviders('1800000', false), 'cleared',
    '没有用户层时哪怕框里显的就是默认那个数，也要 unset 提供商那两项，而不是写进去')
})

test('扇出到提供商：一个正数写两家、两家各两个字段，带着那一行的 revision', async () => {
  const { client } = boot(READY)
  const face = client.calls.registered[0]?.options.inject()
  const outcome = await face?.writeProviders('45000', true)
  assert.equal(outcome, 'set')
  assert.equal(client.calls.providerMutates.length, 1, '一次保存只发一次提供商那边的写')
  const write = client.calls.providerMutates[0]
  assert.equal(write?.expectedRevision, 1, '写别人那份文档要带上它的 revision 护栏')
  assert.deepEqual(write?.ops.map((op) => [op.op, op.path.join('.'), op.value]), [
    ['set', 'providers.cu.timeoutMs', 45_000],
    ['set', 'providers.ollama.timeoutMs', 45_000],
    ['set', 'providers.cu.streamIdleTimeoutMs', 45_000],
    ['set', 'providers.ollama.streamIdleTimeoutMs', 45_000],
  ], '两家、每家两个字段，一个数统一写进去')
})

test('0 与留空都是清除：两家那两个字段一起 unset', async () => {
  for (const raw of ['0', '', '  ']) {
    const { client } = boot(READY)
    const face = client.calls.registered[0]?.options.inject()
    const outcome = await face?.writeProviders(raw, true)
    assert.equal(outcome, 'cleared', `「${raw}」应当算清除`)
    const ops = client.calls.providerMutates.at(-1)?.ops
    assert.deepEqual(ops?.map((op) => [op.op, op.path.join('.')]), [
      ['unset', 'providers.cu.timeoutMs'],
      ['unset', 'providers.ollama.timeoutMs'],
      ['unset', 'providers.cu.streamIdleTimeoutMs'],
      ['unset', 'providers.ollama.streamIdleTimeoutMs'],
    ], '提供商的其余配置一个都不该碰')
  }
})

test('扇出的退路：没提供商、不能写、被拒，都各归一句', async () => {
  const empty = boot(READY, {})
  const emptyFace = empty.client.calls.registered[0]?.options.inject()
  assert.equal(await emptyFace?.writeProviders('45000', true), 'none')
  assert.deepEqual(empty.client.calls.providerMutates, [], '一家都没有就别空跑一次 mutate')

  const readOnly = boot(READY, { cu: {} }, { providerWritable: false })
  const readOnlyFace = readOnly.client.calls.registered[0]?.options.inject()
  assert.equal(await readOnlyFace?.writeProviders('45000', true), 'failed')
  assert.deepEqual(readOnly.client.calls.providerMutates, [], '只读的文档不该发起写')

  const refused = boot(READY, { cu: {} }, { providerAccepted: false })
  const refusedFace = refused.client.calls.registered[0]?.options.inject()
  assert.equal(await refusedFace?.writeProviders('45000', true), 'failed', '宿主拒收要说失败，别假报已同步')
  // 带护栏那次被拒会补一次无条件写，两次都没收才算失败。
  assert.deepEqual(refused.client.calls.providerMutates.map((entry) => entry.expectedRevision), [1, undefined])
})

test('带护栏那一次被拒就无条件重试一次（真机撞到的 revision 过期）', async () => {
  const { client } = boot(READY, { cu: {} }, { providerFailFirst: true })
  const face = client.calls.registered[0]?.options.inject()
  assert.equal(await face?.writeProviders('45000', true), 'set', '重试成功就该报已同步')
  assert.equal(client.calls.providerMutates.length, 2, '第一次被拒后应补发一次')
  assert.equal(client.calls.providerMutates[0]?.expectedRevision, 1, '第一次带读到时的 revision')
  assert.equal(client.calls.providerMutates[1]?.expectedRevision, undefined, '重试那次不带护栏，等价于用户再点一次保存')
})

test('两个已存值不一致时，提示行会把它们念出来', () => {
  const { client, created } = boot({
    ...READY,
    value: { headersTimeoutMs: 45_000, bodyTimeoutMs: 1_800_000 },
  })
  const component = client.calls.registered[0]?.component
  const fields = findAll(component(rowProps(created)), 'SettingsValueField')
  const hint = String(fields[0]?.props.hint ?? '')
  assert.match(hint, /divergedHead/u, '不一致要显式说明，别让一个框悄悄改掉另一个')
  assert.match(hint, /45000/u)
  assert.match(hint, /1800000/u)
  assert.match(hint, /divergedTail/u)
  assert.equal(fields[0]?.props.text, '45000', '框里仍以响应头那一路的草稿为准')
})

test('宿主标记只读时：那一框禁用', () => {
  const { client, created } = boot({ ...READY, writable: false })
  const component = client.calls.registered[0]?.component
  const fields = findAll(component(rowProps(created)), 'SettingsValueField')
  assert.equal(fields.length, 1)
  assert.equal(fields[0]?.props.disabled, true, '只读的 profile 里不该给出能改的控件')
})

test('没有自定义提供商时，提示改口说只作用于本插件那两个计时器', () => {
  const { client, created } = boot(READY, {})
  const component = client.calls.registered[0]?.component
  const tree = component(rowProps(created, []))
  const paragraphs = (tree.props?.children ?? []).filter((node) => node?.type === 'p')
  const note = paragraphs.map((node) => String(node?.props?.children ?? ''))
  assert.ok(note.some((line) => line.includes('fanOutNone') && !line.includes('fanOutTargets')),
    `现场：${JSON.stringify(note)}`)
})

test('样式不再动宿主兄弟顺序：座位落在它自己的位置上', () => {
  const { client, created } = boot(READY)
  const component = client.calls.registered[0]?.component
  const tree = component(rowProps(created))
  const style = (tree.props?.children ?? []).find((node) => node?.type === 'style')
  const css = String(style?.props?.children ?? '')
  assert.ok(css.length > 0, '那一行要自带样式元素，卸载即移除')
  assert.doesNotMatch(css, /order:/u, '抬到列表上面用的 order 已经撤掉：现在按座位的自然位置渲染')
  assert.doesNotMatch(css, /:has\(/u, ':has() 那套按兄弟排序的规则也一并撤了')
  assert.match(css, new RegExp(`\\[${ROOT_ATTR_KEY}\\]\\{[^}]*margin-top`, 'u'), '块与上方内容之间靠自己的外边距与分隔线')
})

test('退场把表单订阅收回：不留会复活的监听', () => {
  const { client, created } = boot(READY)
  assert.equal(created.model.disposed, false)
  client.dispose()
  assert.equal(created.model.disposed, true, 'model.dispose() 必须挂在 effect 的退场路径上')
})
