/**
 * model-expand（模型增强）— 浏览器半区。
 *
 * 登记的座位是模型设置页给外部插件的两个官方座位之一：`settings.models.footer`
 * （上游 `packages/client/ui-settings-models/src/client/slot-contract.ts:38-42` 写明它是
 * "after the provider rows and the add controls" 的 list 座位）。**本插件就按它的自然位置渲染**：
 * 提供商卡片与「添加模型提供商」按钮之后。曾经用过 flex `order` 把这一行抬到列表上面，
 * 用户看过后要求放回添加控件下方，于是那套 `order` / `:has()` 规则整体撤掉
 * ——现在这一行不改宿主的任何兄弟顺序，插件停用后那一页一分样式都不剩。
 *
 * 一框管四处：界面上只有一个数字输入，保存时先对本插件的 `headersTimeoutMs` 与 `bodyTimeoutMs`
 * 各暂存一次（`save()` 由上游把两条 op 合进同一个 revision 护栏的一次 `mutate`），
 * 紧接着把**同一个数**写进每一个自定义提供商的 `timeoutMs` 与 `streamIdleTimeoutMs`
 * （宿主的 pi-ai 行把用户自己声明的提供商放在 `config.providers.<id>`，
 * `packages/llm/llm-pi-ai/src/config.ts:404` 那一整块是 `.volatile()` 的字典，
 * 按路径就地写是允许的，见 `packages/settings/settings/src/schema.ts:74-79` 的 `isVolatilePath`）。
 * 两边的字段按语义配对，不是同名硬凑：响应头那项 ↔ 提供商的 `timeoutMs`（上游注释
 * "HTTP/provider SDK timeout in milliseconds"），响应体那项 ↔ `streamIdleTimeoutMs`
 * （上游注释 "Maximum provider idle time while one stream read is outstanding"）。
 *
 * **为什么在页面这一侧扇出、不在宿主半区**：配置变更事件是在宿主的 HMR 事务里同步发出的，
 * 而在事务里再写别人的配置会被直接拒 —— `packages/boot/hmr/src/index.ts:269` 的
 * `HMR transactions cannot be nested`（真机实测撞到过；那个闸是 AsyncLocalStorage 的，
 * 挪到定时器也带得出上下文）。页面这一次写是另起一发 remote 请求，本来就站在事务外面。
 * 代价要说清：**手改 profile 的 patch 文件不会扇出**，那只会改本插件自己那两个计时器；
 * 要连提供商一起改，就在这一行保存一次。
 *
 * **0 与留空都等于"没填"**（用户定的口径）：这时本插件两个字段暂存成"清除覆盖"，
 * 提供商那边也一起 unset，四处全回各自默认（提供商的 `streamIdleTimeoutMs` 上游不接受 0，
 * 最小值是正数，所以 0 只能走清除）。两个已存值不一致时（比如手写 patch 改过其中一个），
 * 提示行会把两个现值都念出来，说清保存会把它们统一成框里那个数。
 *
 * 数据不自己搬：读写走宿主的 `configForms`（`ctx.configForms.get('model-expand')`），它背后就是
 * `ctx.remote.settings.*` 与 profile patch；暂存草稿、只有保存才写、离开页面即丢弃、宿主拒收就回读
 * 这些语义都由上游的 `SettingsFormModel` 与 `SettingsForm` 两件官方件负责，本文件不重写一遍。
 *
 * 产物形态：整个文件只有**一条** `window.__ModuleLoader__?.load({ id, factory })` 调用，
 * `id` 就是包名；`require` 只从工厂参数里取（`react` 与宿主通用组件包都在页面模块表里，
 * 不 inline 第二份 React）。编译期只有 `import type`，产物里没有任何 ESM 语法。
 *
 * @module @jie2gg/dsh-plugin-model-expand/client
 */

import type { Context } from '@deepseek-ai/cordis'
// 四条 type-only import 只为把 augmentation 带进来，运行期一条都不 import：
// `ctx.slots` 由渲染器那一半声明（packages/client/ui-renderer/src/client/index.ts:42-54）、
// `ctx.configForms` 由 ui-settings 声明（config-form.ts:223-225）、`ctx.locale` 由 locale 声明
// （packages/client/locale/src/client/index.ts:84-86），模型页那两个座位由 ui-settings-models 声明。
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-models/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  SettingsFieldState, SettingsFormActions, SettingsFormLabels, SettingsFormShell,
} from '@deepseek-ai/dsh-client-ui-primitives/client'

/** 宿主通用组件包的模块面：值从工厂参数里的 `require` 取，类型从这里取，不另抄一份形状。 */
type Primitives = typeof import('@deepseek-ai/dsh-client-ui-primitives/client')
type ReactModule = typeof import('react')

/** 本插件的包名，也是浏览器模块表里这一 row 的 id。 */
const PKG = '@jie2gg/dsh-plugin-model-expand'
/** 被编辑的那一行宿主插件行的 id（也是 settings 的命名空间键）。 */
const ENTRY_ID = 'model-expand'
/** 座位登记的 id：带插件前缀，避免与别人家的贡献撞名。 */
const SECTION_ID = 'model-expand.timeouts'
/** 本插件自己的文案命名空间。 */
const LOCALE_NS = 'settings.modelExpand'
/** 两个计时器的两个配置字段名：一框同时写它们，所以两处都用得上。 */
const HEADERS_FIELD = 'headersTimeoutMs'
const BODY_FIELD = 'bodyTimeoutMs'

/** 界面文案。语言只做 en + zh（本仓库口径；DSH 自家要求八种那是它的仓库门禁）。 */
const DICT = {
  en: {
    title: 'Request timeouts',
    description: 'One number sets both HTTP timers Node applies to every fetch in this DSH process.',
    timeoutMs: 'Timeout (ms)',
    timeoutMsHint: 'One number, four places. It sets both timers this plugin owns (response headers, response body) and the matching pair on every custom provider — `timeoutMs` and `streamIdleTimeoutMs`. Empty or 0 clears all four, so each one falls back to its own default.',
    headersTimeoutMs: 'response headers',
    bodyTimeoutMs: 'response body',
    divergedHead: 'The two values currently differ: ',
    divergedTail: '. Saving sets both to the number above.',
    fanOutNote: 'Saving also writes this number into every custom provider listed below, as its `timeoutMs` and `streamIdleTimeoutMs`.',
    fanOutTargets: 'Providers it will update: ',
    fanOutNone: 'This configuration declares no custom provider yet, so the number only applies to the two timers of this plugin.',
    fanOutDone: 'Custom providers updated: ',
    fanOutCleared: 'Custom provider overrides removed: ',
    fanOutFailed: 'This plugin saved, but the custom providers were not updated — save again to retry.',
    save: 'Save',
    saving: 'Saving',
    saveFailed: 'The host did not accept this save.',
    readOnly: 'This profile stores its configuration read-only.',
    unavailable: 'model-expand is not running in this process, so these settings are not editable here.',
    overridden: 'Customized',
    reset: 'Restore default',
    invalidNumber: 'Enter a whole number of milliseconds, or leave it empty.',
  },
  zh: {
    title: '请求超时',
    description: '一个数字同时改掉这个 DSH 进程里每次 fetch 都会撞上的两个 HTTP 计时器。',
    timeoutMs: '超时时间（毫秒）',
    timeoutMsHint: '一个数管四处：既改本插件自己那两个计时器（响应头、响应体），也改下面列出的每个自定义提供商的 timeoutMs 与 streamIdleTimeoutMs。留空或填 0 就把这四处一起清掉，各自回到自己的默认值。',
    headersTimeoutMs: '响应头',
    bodyTimeoutMs: '响应体',
    divergedHead: '当前两个值不一致：',
    divergedTail: '。保存会把两者一起改成上面填的数。',
    fanOutNote: '保存时这个数还会写进下面每一个自定义提供商的 timeoutMs 与 streamIdleTimeoutMs。',
    fanOutTargets: '会被写入的提供商：',
    fanOutNone: '这份配置里还没有自定义提供商，这个数只作用于本插件自己那两个计时器。',
    fanOutDone: '自定义提供商已同步：',
    fanOutCleared: '自定义提供商的这两项已清除：',
    fanOutFailed: '本插件这一行存下了，但自定义提供商没写进去——再保存一次可以重试。',
    save: '保存',
    saving: '保存中',
    saveFailed: '宿主没收下这次保存。',
    readOnly: '这个 profile 的配置是只读的。',
    unavailable: '这个进程里没在跑 model-expand，这两项在这儿改不了。',
    overridden: '已自定义',
    reset: '恢复默认',
    invalidNumber: '请填整数毫秒，或者留空。',
  },
} as const

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** 模型页那一行超时配置的文案键表。 */
    'settings.modelExpand': keyof typeof DICT.en
  }
}

/** 被编辑的那份 config 的形状（与宿主半区的 `Config` 同源；字段可缺，缺就是没覆盖过）。 */
interface TimeoutsConfig {
  headersTimeoutMs?: number
  bodyTimeoutMs?: number
}

/** 宿主 pi-ai 那一行里我们只**读**的一块：有哪些自定义提供商。写入由宿主半区扇出去做。 */
interface PiAiShape {
  providers?: Record<string, unknown>
}

/** 提供商命名空间键与那两个字段名（宿主半区 `src/index.ts` 里是同一组字面，两边要一起改）。 */
const PROVIDER_NS = 'llm-pi-ai'
/** 提供商那边要一起写/一起清的两个字段名（一个数管两家，两边都用同一个值）。 */
const PROVIDER_FIELDS = ['timeoutMs', 'streamIdleTimeoutMs'] as const

/** 一次扇出的结果，组件拿它决定给用户看哪句话。 */
type SyncOutcome = 'none' | 'set' | 'cleared' | 'failed'

/** 从投影后的值里取提供商 id：只认合法 id 形状，别把怪键拼进提示里。 */
const providerIdsOf = (value: PiAiShape | undefined): string[] => {
  const providers = value?.providers
  if (providers === null || typeof providers !== 'object') return []
  return Object.keys(providers).filter((id) => /^[A-Za-z0-9._-]+$/u.test(id))
}

/**
 * 要发出去的路径操作：正数就两处都设成它，`0` 或留空就两处都 unset。
 * 提供商的其余配置（baseURL、模型表、密钥引用…）一个字都不碰。
 */
const providerOpsOf = (ids: readonly string[], value: number | undefined) => {
  const ops: ({ op: 'set'; path: string[]; value: number } | { op: 'unset'; path: string[] })[] = []
  for (const field of PROVIDER_FIELDS) {
    for (const id of ids) {
      ops.push(typeof value === 'number' && value > 0
        ? { op: 'set', path: ['providers', id, field], value }
        : { op: 'unset', path: ['providers', id, field] })
    }
  }
  return ops
}

/**
 * 页面要渲染的状态：官方表单的卡片状态 + 两个字段各自的草稿状态（一框同时驱动它们），
 * 外加两个**已存值**——只有拿得到已存值才说得出"两个现在不一样"这句提示。
 */
interface RowState extends SettingsFormShell {
  headersTimeoutMs: SettingsFieldState
  bodyTimeoutMs: SettingsFieldState
  storedHeaders: number | undefined
  storedBody: number | undefined
}

/**
 * 座位注入面：状态源走 `hooks`（宿主按上游约定把它绑成 `useRowForm(selector)`，
 * `ui-slots` 的 `InjectFace` 只认 `HostObservable`，写成别的形状这里会静默退化成 any），
 * 四个写动作平铺成组件属性。
 */
interface RowFace extends SettingsFormActions {
  hooks: { rowForm: HostObservable<RowState> }
  /** 当前这份配置里有哪些自定义提供商（渲染时现读，不在页面上写别的命名空间）。 */
  providers: () => string[]
  /**
   * 把框里那个数写进每一家提供商；返回这次算同步成功、清除、失败还是无处可写。
   * @param raw - 框里的草稿文本。
   * @param willOverride - 这一保存会不会在我们的配置里留下用户层（上游字段的 `overridden`）。
   *   它是"清除"与"设成默认那个数"之间唯一的区别：留着用户层就写数，不留就把提供商那两项 unset。
   */
  writeProviders: (raw: string, willOverride: boolean) => Promise<SyncOutcome>
}

type RowProps = PropsRuntime<'settings.models.footer'>
  & PropsLocale<typeof LOCALE_NS>
  & InjectFace<RowFace>

/** 这一行自己的根元素标记；样式只认它，落点判据也读它。 */
const ROOT_ATTR = 'data-modelexpand-root'

/**
 * 样式：只作用在自己那一行内部（座位的自然位置就在提供商与「添加模型提供商」之后，
 * 不再动宿主的兄弟顺序）。`<style>` 作为组件的子元素渲染，卸载即移除；
 * 颜色与圆角一律用宿主主题 token，插件不自调色。
 */
const STYLE = `
[${ROOT_ATTR}]{display:flex;flex-direction:column;gap:10px;margin-top:18px;padding-top:16px;border-top:1px solid var(--dsw-alias-border-l3)}
[${ROOT_ATTR}] h3{margin:0;font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary)}
[${ROOT_ATTR}] p{margin:0;font-size:12px;color:var(--dsw-alias-label-secondary)}
[${ROOT_ATTR}] .dshmx-note{font-size:12px;color:var(--dsw-alias-state-warn-primary)}
`

window.__ModuleLoader__?.load({
  id: PKG,
  factory(require: (specifier: string) => unknown) {
    // 运行期只问模块表要这两样：React 与宿主通用组件包（表单件与官方控件都在里面）。
    const React = require('react') as unknown as ReactModule
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives/client') as unknown as Primitives
    const { createElement: h, useCallback } = React
    const { useState } = React
    const { SettingsForm, SettingsFormModel, SettingsValueField, settingsNumberField } = primitives

    type Translate = PropsLocale<typeof LOCALE_NS>['t']

    /** 官方表单框要的那五句现成的话（键名照上游 `SettingsFormLabels`）。 */
    const labels = (t: Translate): SettingsFormLabels => ({
      unavailable: t('unavailable'),
      readOnly: t('readOnly'),
      saveFailed: t('saveFailed'),
      save: t('save'),
      saving: t('saving'),
    })

    /** 一格数值字段：草稿状态 + 提示 + 「恢复默认」，全部交给宿主官方件画。 */
    function Field(props: {
      id: string
      state: SettingsFieldState
      label: string
      hint: string
      t: Translate
      disabled: boolean
      onEdit: (text: string) => void
      onReset: () => void
    }) {
      return h(SettingsValueField, {
        id: props.id,
        label: props.label,
        hint: props.hint,
        overriddenLabel: props.t('overridden'),
        resetLabel: props.t('reset'),
        invalidLabel: props.t('invalidNumber'),
        numeric: true,
        disabled: props.disabled,
        ...props.state,
        onEdit: props.onEdit,
        onReset: props.onReset,
      })
    }

    function TimeoutsRow(props: RowProps) {
      const { t, edit, resetField } = props
      // 上游把 `hooks.rowForm` 绑成 `useRowForm(selector)`。两处显式标注是给自己这侧的契约上锁：
      // 参数与返回都锁成本插件的 RowState，哪天状态源换了形状这里当场红，而不是静默退化成 any。
      const state: RowState = props.useRowForm((snapshot: RowState) => snapshot)
      // 一个框同时驱动两个字段：两次 edit / resetField 都进同一份暂存表，
      // 保存时由上游合成一次带同一 revision 护栏的 mutate。
      // **0 等于"没填"**（用户定的口径）：这时两个字段都暂存成"清除覆盖"——
      // 提供商那边也跟着 unset，四处全回默认。
      // 留空本来就是上游数值字段的"清除"写法，与 0 归成同一条路。
      // 上一次扇出的结果只在这一屏里说一句话（改动作废它，免得读完就过期）。
      const [sync, setSync] = useState<SyncOutcome | ''>('')
      const clearBoth = useCallback((): void => {
        resetField(HEADERS_FIELD)
        resetField(BODY_FIELD)
        setSync('')
      }, [resetField])
      const onEdit = useCallback((text: string): void => {
        const trimmed = text.trim()
        const parsed = Number(trimmed)
        if (trimmed.length === 0 || (Number.isFinite(parsed) && parsed === 0)) {
          clearBoth()
          return
        }
        edit(HEADERS_FIELD, trimmed)
        edit(BODY_FIELD, trimmed)
        setSync('')
      }, [edit, clearBoth])
      const onReset = clearBoth
      const headers = state.storedHeaders
      const body = state.storedBody
      const diverged = headers !== undefined && body !== undefined && headers !== body
      // 草稿看响应头那一路（两路是同一个框写出来的，正常永远一致）；
      // 「已自定义」与「无效」要如实反映**两个**字段，所以这里取并集。
      const merged: SettingsFieldState = {
        text: state.headersTimeoutMs.text,
        overridden: state.headersTimeoutMs.overridden || state.bodyTimeoutMs.overridden,
        invalid: state.headersTimeoutMs.invalid || state.bodyTimeoutMs.invalid,
      }
      // 保存分两笔：自己那两行交回上游的 save（草稿语义与 revision 护栏都在它那边），
      // 提供商那两行是**另一个命名空间的文档**，只能由页面这边另发一次 mutate 去写。
      // 带过去的除了草稿文本还有"这一保存会不会留下用户覆盖"——那才是清除与设数的分界。
      const draft = merged.text
      const willOverride = merged.overridden
      const onSave = useCallback((): void => {
        props.save()
        void props.writeProviders(draft, willOverride).then(setSync)
      }, [props, draft, willOverride])
      const hint = diverged
        ? `${t('timeoutMsHint')} ${t('divergedHead')}${t('headersTimeoutMs')} ${String(headers)} ms / ${t('bodyTimeoutMs')} ${String(body)} ms${t('divergedTail')}`
        : t('timeoutMsHint')
      const disabled = !state.writable
      // 提供商名单是渲染时从宿主那份投影里现读的，让用户按下保存之前就知道会碰到谁。
      const providers = props.providers()
      const syncLine = sync === 'set' ? `${t('fanOutDone')}${providers.join('、')}`
        : sync === 'cleared' ? `${t('fanOutCleared')}${providers.join('、')}`
        : sync === 'failed' ? t('fanOutFailed') : ''
      return h('div', { [ROOT_ATTR]: true },
        h('style', null, STYLE),
        h('h3', null, t('title')),
        h('p', null, t('description')),
        h('p', { className: 'dshmx-note' }, providers.length > 0
          ? `${t('fanOutNote')} ${t('fanOutTargets')}${providers.join('、')}。`
          : t('fanOutNone')),
        syncLine.length > 0
          ? h('p', { className: 'dshmx-sync', role: 'status', 'aria-live': 'polite' }, syncLine)
          : null,
        // `SettingsFormProps.children` 是必填项：React 19 的类型要 children 写在 props 对象里，
        // 只靠 createElement 的第三个参数满足不了（写错就是整张卡不渲染）。
        h(SettingsForm, {
          labels: labels(t),
          state,
          onSave,
          onDiscard: props.discard,
          children: h(Field, {
            id: 'model-expand-timeout',
            state: merged,
            label: t('timeoutMs'),
            hint,
            t,
            disabled,
            onEdit,
            onReset,
          }),
        }),
      )
    }

    return {
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx: Context): void {
        ctx.effect(() => ctx.locale.register(LOCALE_NS, { en: DICT.en, zh: DICT.zh }))
        const form = ctx.configForms.get<TimeoutsConfig>(ENTRY_ID)
        // 只读提供商那一份，用来把"会被写到哪几家"讲清楚；写它归宿主半区。
        const providerForm = ctx.configForms.get<PiAiShape>(PROVIDER_NS)
        const model = new SettingsFormModel<TimeoutsConfig>(form, [
          settingsNumberField(HEADERS_FIELD),
          settingsNumberField(BODY_FIELD),
        ])
        const store: HostObservable<RowState> = model.bind((): RowState => {
          const stored = form.getSnapshot().value
          return {
            ...model.shell(),
            headersTimeoutMs: model.field(HEADERS_FIELD),
            bodyTimeoutMs: model.field(BODY_FIELD),
            storedHeaders: stored?.headersTimeoutMs,
            storedBody: stored?.bodyTimeoutMs,
          }
        })
        // 表单的订阅随插件退场收回，不留会复活的监听。
        ctx.effect(() => () => { model.dispose() })
          const face = (): RowFace => ({
            hooks: { rowForm: store },
            providers: () => providerIdsOf(providerForm.getSnapshot().value),
            /**
             * 把框里那个数写进每一家自定义提供商：正数就两处都设成它，`0` 或留空就两处都清。
             * 提供商的其余配置一个都不碰；写不成只回报失败，本插件自己那一笔该存的还是存下了。
             */
            writeProviders: async (raw: string, willOverride: boolean): Promise<SyncOutcome> => {
              const ids = providerIdsOf(providerForm.getSnapshot().value)
              if (ids.length === 0) return 'none'
              const snapshot = providerForm.getSnapshot()
              if (!snapshot.writable) return 'failed'
              const trimmed = raw.trim()
              const parsed = Number(trimmed)
              // 只有"这一保存会留下用户层"才写数；否则一律 unset。
              // 少了这个判断，「恢复默认」会被当成"把提供商设成 1800000"，
              // 而不是"把提供商那两项删掉、退回它自己的默认"（真机实测撞到）。
              const value = willOverride && trimmed.length > 0 && Number.isFinite(parsed) && parsed > 0
                ? parsed
                : undefined
              // 先带上读到时的 revision。真机实测：本插件那次保存引发的重载会推进提供商那一行的
              // revision，紧接着的"清除"就会被护栏拒一次。被拒就重试一遍，这一次不加护栏——
              // `mutate` 的契约里省略 `expectedRevision` 就是无条件写，等价于用户再点一次保存。
              const ops = providerOpsOf(ids, value)
              let accepted = false
              try {
                accepted = await providerForm.mutate(ops, snapshot.revision)
                if (!accepted) accepted = await providerForm.mutate(ops)
              } catch {
                accepted = await providerForm.mutate(ops).catch(() => false)
              }
              if (!accepted) return 'failed'
              return value === undefined ? 'cleared' : 'set'
            },
            ...model.actions(),
          })
        // 只在宿主把这一行的配置发给这个客户端时才登记：没装宿主半区的装配里，页面不该留一格空座位。
        ctx.effect(() => ctx.configForms.whileServed([ENTRY_ID], () => ctx.slots.inject('settings.models.footer', () =>
          ctx.slots.register({
            name: 'settings.models.footer',
            id: SECTION_ID,
            order: 10,
            locale: LOCALE_NS,
            inject: face,
          }, TimeoutsRow))))
      },
    }
  },
})
