/**
 * Login account manager — browser half, mounted as a Settings section.
 *
 * The web module table executes this file as a classic script, so everything below
 * the `window.__ModuleLoader__.load` call is the registered factory: the only runtime
 * import is `react`, taken from the page's baseline module table, and there is no
 * value import at the top for the compiler to keep. Controls and their stylesheet are
 * local to this plugin and styled exclusively from host theme tokens, so light and
 * dark both read as the settings window the page is injected into.
 *
 * What the page can and cannot learn is a property of the Host route beside it, not a
 * choice made here: an account list arrives with names and timestamps and never with a
 * salt or a digest, and a password travels in one direction only. That is why every
 * password field on this page is write-only — the page cannot ask "what is my password
 * today", and a reader should not expect it to.
 *
 * The page reaches the Host over the shared `/api` channel, which already carries the
 * trust fence and the authentication policy and refuses every non-owner Peer. So this
 * page is visible to a signed-in browser and unreachable to anyone else.
 *
 * @module @jie2gg/dsh-plugin-login/client
 */

window.__ModuleLoader__.load({
  id: '@jie2gg/dsh-plugin-login',
  factory(require: (specifier: string) => any) {
    const React = require('react')
    const h = React.createElement

    /** Namespace this page's copy is registered under. */
    const NS = 'settings.login'
    /** The plugin's own route on the shared `/api` channel. */
    const ROUTE = '/api/login/rpc'
    /** The Host route that ends this browser's session. */
    const LOGOUT = '/logout'

    /**
     * Browser-facing copy. Both baseline locales are required by the locale service;
     * every other language falls back to English.
     */
    const DICT: Record<string, Record<string, string>> = {
      en: {
        nav: 'Login accounts',
        heading: 'Login accounts',
        description: 'Accounts that can sign a browser into this host with a name and a password. Signing in this way is for reaching the host from another machine; the launch token this host printed keeps working unchanged.',
        statusTitle: 'Sign-in posture',
        statusEnabled: 'Password sign-in',
        statusOn: 'On',
        statusOff: 'Off',
        statusAccounts: 'Accounts',
        statusSessions: 'Live sessions',
        statusLifetime: 'Session lifetime',
        statusHours: '{hours} h',
        statusSecure: 'Cookie marked Secure',
        statusAuthority: 'Listening authority',
        statusSetup: 'First-account window',
        statusSetupOpen: 'Open — the sign-in page is a setup form',
        statusSetupClosed: 'Closed by the first account',
        statusSetupOff: 'Disabled by configuration',
        statusBootstrap: 'Bootstrap account',
        statusBootstrapApplied: 'Landed on this startup from a credential reference.',
        statusBootstrapSkipped: 'Not used: accounts were already stored, or the reference was empty.',
        refusalsTitle: 'Addresses this host refused recently',
        refusalsNone: 'None. Every request that reached the sign-in page came from an accepted address.',
        refusalRow: '{method} {path} · Host={host}{origin}{sec} · the host answers {listener}',
        refusalWithOrigin: ' · Origin={origin}',
        refusalWithSec: ' · Sec-Fetch-Site={sec}',
        refusalsNote: 'A refusal here means the request was rejected on its address, before any password was read. Use the address the host answers, or start it with --trusted-host set to yours.',
        blockedTitle: 'Accounts currently rate limited',
        blockedRow: '{name} · {seconds}s left',
        blockedNone: 'None.',
        plaintextNotice: 'This host is serving plain HTTP, so passwords and session cookies travel unencrypted. Put TLS on the listener or behind a proxy for any address outside this machine.',
        accountsTitle: 'Accounts',
        noAccounts: 'No account is stored yet, so nothing can sign in with a password. Add one below; sign-in with the launch token still works.',
        colAccount: 'Account',
        colUpdated: 'Password last changed',
        colSessions: 'Signed-in browsers',
        remove: 'Remove',
        addTitle: 'Add an account',
        addHint: 'A name of 2 to 64 characters — lowercase letters, digits, and “._@-” — and a password of at least 8 characters. The password is stored only as a salted digest, and this page never reads it back.',
        username: 'Account',
        password: 'Password',
        confirm: 'Repeat password',
        add: 'Add account',
        changeTitle: 'Change a password',
        changeHint: 'Replaces the stored digest at once. This browser stays signed in; a Host restart signs everyone out.',
        change: 'Set password',
        mismatch: 'The two passwords do not match.',
        emptyFields: 'Fill in every field.',
        saving: 'Saving…',
        reload: 'Reload',
        listLoadFailed: 'The settings page could not reach the plugin on this host.',
        added: 'Account added: {name}',
        removed: 'Account removed: {name}',
        changed: 'Password updated for {name}',
        sessionsTitle: 'Live sessions',
        sessionsHint: 'One row per browser holding a password-signed session on this host. Signing out clears this browser’s cookies, including the launch-token copy it holds.',
        sessionRow: '{name} · expires {at} · {state}',
        sessionLive: 'connected',
        sessionIdle: 'idle',
        revoke: 'End this browser',
        revoked: 'Ended the session of {name}',
        revokeGone: 'That session had already ended.',
        signOut: 'Sign out of this browser',
        loginPage: 'Open the sign-in page',
        hintBadInput: 'Check the highlighted field.',
        hintNotFound: 'That account is not stored on this host.',
        hintExists: 'That account name is already taken.',
        hintStorage: 'The plugin could not read or write its stored accounts; the credential store owns that file.',
        hintInternal: 'The plugin reported an unexpected failure.',
        lockedNotice: 'Too many failed attempts for this account.',
      },
      zh: {
        nav: '登录账号',
        heading: '登录账号',
        description: '可以用账号与密码把浏览器登录到这台主机的账号。这种方式用于从别的机器访问；本主机启动时打印的 token 登录照旧可用。',
        statusTitle: '登录状态',
        statusEnabled: '密码登录',
        statusOn: '已开启',
        statusOff: '已关闭',
        statusAccounts: '账号数',
        statusSessions: '在线会话',
        statusLifetime: '会话有效期',
        statusHours: '{hours} 小时',
        statusSecure: 'Cookie 标记 Secure',
        statusAuthority: '监听 authority',
        statusSetup: '首账号窗口',
        statusSetupOpen: '开放中 — 登录页当前是设置表单',
        statusSetupClosed: '已因第一个账号关闭',
        statusSetupOff: '已被配置关闭',
        statusBootstrap: '初始账号',
        statusBootstrapApplied: '本次启动已从凭据引用落地一个账号。',
        statusBootstrapSkipped: '未使用：已存有账号，或引用为空。',
        refusalsTitle: '最近被这台主机拒绝的地址',
        refusalsNone: '没有。所有到达登录页的请求都来自被接受的地址。',
        refusalRow: '{method} {path} · Host={host}{origin}{sec} · 主机实际回答 {listener}',
        refusalWithOrigin: ' · Origin={origin}',
        refusalWithSec: ' · Sec-Fetch-Site={sec}',
        refusalsNote: '这里出现记录，说明请求是被「地址」挡下的，根本没读到密码。请改用主机实际回答的地址，或在启动参数里加 --trusted-host 并写明你在用的地址。',
        blockedTitle: '当前被限流的账号',
        blockedRow: '{name} · 还需 {seconds} 秒',
        blockedNone: '无。',
        plaintextNotice: '当前主机以明文 HTTP 提供服务，密码与会话 cookie 都未加密传输。对外地址请启用监听器 TLS 或前置 HTTPS 代理。',
        accountsTitle: '账号',
        noAccounts: '还没有任何账号，因此无人能用密码登录。请在下方添加；token 登录不受影响。',
        colAccount: '账号',
        colUpdated: '密码最近修改',
        colSessions: '已登录的浏览器',
        remove: '删除',
        addTitle: '添加账号',
        addHint: '账号名 2 到 64 个字符（小写字母、数字与 “._@-”），密码至少 8 个字符。密码只以加盐摘要保存，本页不会读回。',
        username: '账号',
        password: '密码',
        confirm: '重复密码',
        add: '添加账号',
        changeTitle: '修改密码',
        changeHint: '立即替换保存的摘要。当前浏览器保持登录；主机重启会让所有人重新登录。',
        change: '设置密码',
        mismatch: '两次输入的密码不一致。',
        emptyFields: '请填写全部字段。',
        saving: '保存中…',
        reload: '重新读取',
        listLoadFailed: '设置页无法联系本主机上的插件。',
        added: '已添加账号：{name}',
        removed: '已删除账号：{name}',
        changed: '已更新 {name} 的密码',
        sessionsTitle: '在线会话',
        sessionsHint: '每行代表一个以密码会话登录到本主机的浏览器。退出会清掉本浏览器的这些 cookie，其中也包括启动 token 的那一份。',
        sessionRow: '{name} · {at} 过期 · {state}',
        sessionLive: '已连接',
        sessionIdle: '空闲',
        revoke: '结束该浏览器',
        revoked: '已结束 {name} 的会话',
        revokeGone: '那个会话早已结束。',
        signOut: '退出本浏览器',
        loginPage: '打开登录页',
        hintBadInput: '请检查高亮的字段。',
        hintNotFound: '这台主机上没有这个账号。',
        hintExists: '该账号名已被占用。',
        hintStorage: '插件无法读写保存的账号，对应文件由凭据库管理。',
        hintInternal: '插件报告了未预期的失败。',
        lockedNotice: '该账号失败次数过多。',
      },
    }

    /** English copy is the fallback the component uses before the dictionary lands. */
    const FALLBACK: Record<string, string> = DICT['en'] ?? {}

    /** Failure code → the dictionary key explaining what to do. */
    const FAILURE_HINT_KEY: Record<string, string> = {
      'bad-input': 'hintBadInput',
      'not-found': 'hintNotFound',
      exists: 'hintExists',
      'storage-error': 'hintStorage',
      internal: 'hintInternal',
      denied: 'hintBadInput',
      locked: 'lockedNotice',
    }

    /**
     * Fill `{name}`-style placeholders.
     * @param text - the template.
     * @param params - the values to substitute.
     * @returns the finished sentence.
     */
    function format(text: string, params?: Record<string, string | number>): string {
      if (params === undefined) return text
      return text.replace(/\{([a-zA-Z0-9_]+)\}/gu, (_match, key: string) =>
        Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : `{${key}}`,
      )
    }

    /**
     * Build the translator this page renders through.
     * @param props - the seat props, whose `t` follows the active locale.
     * @returns a `t(key, params?)` reader with an English fallback.
     */
    function translator(props: any): (key: string, params?: Record<string, string | number>) => string {
      const raw: unknown = typeof props?.t === 'function' ? props.t : undefined
      return (key: string, params?: Record<string, string | number>): string => {
        const value = raw === undefined ? undefined : (raw as (name: string) => unknown)(key)
        const text = typeof value === 'string' && value !== '' ? (value as string) : (FALLBACK[key] ?? key)
        return params === undefined ? text : format(text, params)
      }
    }

    /**
     * Call one operation on the plugin's route.
     * @param method - an operation name the Host route allowlists.
     * @param params - its parameters, a password included and never read back.
     * @returns the decoded result.
     */
    async function rpc(method: string, params?: Record<string, unknown>): Promise<any> {
      let response: Response
      try {
        response = await fetch(ROUTE, {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(params === undefined ? { method } : { method, params }),
        })
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error)
        throw { code: 'internal', message: `${ROUTE}: ${message}` }
      }
      let body: any
      try {
        body = await response.json()
      } catch {
        body = undefined
      }
      if (body?.ok === true) return body.result
      const failure = body?.error ?? { code: 'internal', message: `HTTP ${String(response.status)}` }
      throw failure
    }

    /**
     * Normalize anything thrown by {@link rpc} into one failure shape.
     * @param error - the thrown value.
     * @returns the failure the page renders.
     */
    function toFailure(error: unknown): { code: string; message: string; field?: string; retryAfterSeconds?: number } {
      if (typeof error === 'object' && error !== null && 'code' in error) return error as any
      return { code: 'internal', message: error instanceof Error ? error.message : String(error) }
    }

    /**
     * Show an instant the way a settings reader expects.
     * @param iso - the stored timestamp.
     * @returns local date and time text.
     */
    function when(iso: string): string {
      const date = new Date(iso)
      return Number.isNaN(date.getTime()) ? iso : date.toLocaleString()
    }

    /**
     * The page's own stylesheet. Every value is a host theme token, so light and dark
     * both read as the settings window this page is injected into.
     */
    const STYLE = `
.dshlogin-root{display:flex;flex-direction:column;gap:16px;min-width:0}
.dshlogin-card{display:flex;flex-direction:column;gap:10px;min-width:0;box-sizing:border-box;padding:12px 16px;border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill)}
.dshlogin-card-title{margin:0;font-size:14px;line-height:1.5;font-weight:600}
.dshlogin-hint{margin:0;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-caption)}
.dshlogin-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:8px 16px;margin:0}
.dshlogin-grid>div{display:flex;flex-direction:column;gap:2px;min-width:0}
.dshlogin-dt{font-size:12px;line-height:1.4;color:var(--dsw-alias-label-caption)}
.dshlogin-dd{margin:0;font-size:14px;line-height:1.5;overflow-wrap:anywhere}
.dshlogin-fields{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;min-width:0}
.dshlogin-field{display:flex;flex-direction:column;gap:4px;min-width:min(100%,180px);flex:1 1 180px}
.dshlogin-label{font-size:12px;line-height:1.4;color:var(--dsw-alias-label-caption)}
.dshlogin-input{box-sizing:border-box;width:100%;min-height:28px;padding:4px 8px;font:inherit;font-size:13px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-fill-transparent-primary);border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-m)}
.dshlogin-input[aria-invalid="true"]{border:1px solid var(--dsw-alias-state-error-primary)}
.dshlogin-btn{box-sizing:border-box;min-height:28px;padding:4px 10px;font:inherit;font-size:13px;font-weight:500;cursor:pointer;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-fill-transparent-primary);border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-m)}
.dshlogin-btn:disabled{opacity:.6;cursor:default}
.dshlogin-btn-danger{color:var(--dsw-alias-state-error-primary)}
.dshlogin-row{display:flex;gap:8px;align-items:center;justify-content:space-between;min-width:0;padding:6px 0;border-top:.5px solid var(--dsw-alias-settings-card-stroke)}
.dshlogin-row:first-child{border-top:0}
.dshlogin-name{font-size:14px;font-weight:500;overflow-wrap:anywhere}
.dshlogin-time{font-size:12px;color:var(--dsw-alias-label-caption)}
.dshlogin-msg{margin:0;font-size:13px;line-height:1.5}
.dshlogin-msg-ok{color:var(--dsw-alias-state-success-primary)}
.dshlogin-msg-err{color:var(--dsw-alias-state-error-primary)}
.dshlogin-msg-warn{color:var(--dsw-alias-state-warning-primary)}
.dshlogin-link{color:var(--dsw-alias-label-link);font-size:13px}
`

    /**
     * One label/value pair of the posture card.
     * @param props - the label key, the finished value, and an optional tone.
     * @returns the row element.
     */
    function Bound(props: { label: string; value: string; tone?: string }) {
      return h('div', {},
        h('dt', { class: 'dshlogin-dt' }, props.label),
        h('dd', { class: 'dshlogin-dd', style: props.tone === 'err' ? { color: 'var(--dsw-alias-state-error-primary)' } : undefined }, props.value),
      )
    }

    /**
     * The failure line one of the page's actions produced.
     * @param props - the failure, the reader, and the field the failure named.
     * @returns the notice, or null.
     */
    function Notice(props: { failure: any; t: (key: string, params?: Record<string, string | number>) => string }) {
      const { failure, t } = props
      if (failure == null) return null
      const hintKey = FAILURE_HINT_KEY[String(failure.code ?? 'internal')] ?? 'hintInternal'
      return h('div', {},
        h('p', { class: 'dshlogin-msg dshlogin-msg-err', role: 'alert' }, String(failure.message ?? t('hintInternal'))),
        h('p', { class: 'dshlogin-hint' }, t(hintKey)),
      )
    }

    /**
     * The add-account form. Password fields are cleared on success, because nothing on
     * this page can read a stored password back.
     * @param props - the reader, the reload command, and the busy reporter.
     * @returns the form element.
     */
    function AddAccount(props: {
      t: (key: string, params?: Record<string, string | number>) => string
      onDone: (message: string) => void
      onBusy: (busy: boolean) => void
      reload: () => void
    }) {
      const { t } = props
      const [username, setUsername] = React.useState('')
      const [password, setPassword] = React.useState('')
      const [confirm, setConfirm] = React.useState('')
      const [failure, setFailure] = React.useState(null as any)
      const [busy, setBusy] = React.useState(false)

      React.useEffect(() => () => props.onBusy(false), [props.onBusy])

      const submit = async (event: any): Promise<void> => {
        event.preventDefault()
        setFailure(null)
        if (username.trim() === '' || password === '') {
          setFailure({ code: 'bad-input', message: t('emptyFields') })
          return
        }
        if (password !== confirm) {
          setFailure({ code: 'bad-input', message: t('mismatch'), field: 'confirm' })
          return
        }
        setBusy(true)
        props.onBusy(true)
        try {
          const result = await rpc('add', { username, password })
          setUsername('')
          setPassword('')
          setConfirm('')
          props.onDone(format(t('added'), { name: String(result?.username ?? username.trim().toLowerCase()) }))
          props.reload()
        } catch (error: unknown) {
          setFailure(toFailure(error))
        } finally {
          setBusy(false)
          props.onBusy(false)
        }
      }

      return h('form', { class: 'dshlogin-card', onSubmit: (event: any) => void submit(event), 'aria-labelledby': 'dshlogin-add-title' },
        h('h3', { id: 'dshlogin-add-title', class: 'dshlogin-card-title' }, t('addTitle')),
        h('p', { class: 'dshlogin-hint' }, t('addHint')),
        h('div', { class: 'dshlogin-fields' },
          h('label', { class: 'dshlogin-field' }, h('span', { class: 'dshlogin-label' }, t('username')),
            h('input', {
              class: 'dshlogin-input', type: 'text', value: username, autocomplete: 'username',
              'aria-invalid': failure?.field === 'username' ? 'true' : undefined,
              onInput: (event: any) => setUsername(event.target.value),
            })),
          h('label', { class: 'dshlogin-field' }, h('span', { class: 'dshlogin-label' }, t('password')),
            h('input', {
              class: 'dshlogin-input', type: 'password', value: password, autocomplete: 'new-password',
              'aria-invalid': failure?.field === 'password' ? 'true' : undefined,
              onInput: (event: any) => setPassword(event.target.value),
            })),
          h('label', { class: 'dshlogin-field' }, h('span', { class: 'dshlogin-label' }, t('confirm')),
            h('input', {
              class: 'dshlogin-input', type: 'password', value: confirm, autocomplete: 'new-password',
              'aria-invalid': failure?.field === 'confirm' ? 'true' : undefined,
              onInput: (event: any) => setConfirm(event.target.value),
            })),
          h('button', { class: 'dshlogin-btn', type: 'submit', disabled: busy }, busy ? t('saving') : t('add')),
        ),
        h(Notice, { failure, t }),
      )
    }

    /**
     * The change-password form. It names an account and replaces its digest.
     * @param props - the reader, the done reporter, and the reload command.
     * @returns the form element.
     */
    function ChangePassword(props: {
      t: (key: string, params?: Record<string, string | number>) => string
      accounts: string[]
      onDone: (message: string) => void
    }) {
      const { t } = props
      const [username, setUsername] = React.useState('')
      const [password, setPassword] = React.useState('')
      const [confirm, setConfirm] = React.useState('')
      const [failure, setFailure] = React.useState(null as any)
      const [busy, setBusy] = React.useState(false)

      const submit = async (event: any): Promise<void> => {
        event.preventDefault()
        setFailure(null)
        if (username.trim() === '' || password === '') {
          setFailure({ code: 'bad-input', message: t('emptyFields') })
          return
        }
        if (password !== confirm) {
          setFailure({ code: 'bad-input', message: t('mismatch'), field: 'confirm' })
          return
        }
        setBusy(true)
        try {
          await rpc('setPassword', { username, password })
          setPassword('')
          setConfirm('')
          props.onDone(format(t('changed'), { name: username.trim().toLowerCase() }))
        } catch (error: unknown) {
          setFailure(toFailure(error))
        } finally {
          setBusy(false)
        }
      }

      return h('form', { class: 'dshlogin-card', onSubmit: (event: any) => void submit(event), 'aria-labelledby': 'dshlogin-change-title' },
        h('h3', { id: 'dshlogin-change-title', class: 'dshlogin-card-title' }, t('changeTitle')),
        h('p', { class: 'dshlogin-hint' }, t('changeHint')),
        h('div', { class: 'dshlogin-fields' },
          h('label', { class: 'dshlogin-field' }, h('span', { class: 'dshlogin-label' }, t('username')),
            h('input', {
              class: 'dshlogin-input', type: 'text', value: username, list: 'dshlogin-account-names', autocomplete: 'username',
              onInput: (event: any) => setUsername(event.target.value),
            })),
          h('label', { class: 'dshlogin-field' }, h('span', { class: 'dshlogin-label' }, t('password')),
            h('input', { class: 'dshlogin-input', type: 'password', value: password, autocomplete: 'new-password', onInput: (event: any) => setPassword(event.target.value) })),
          h('label', { class: 'dshlogin-field' }, h('span', { class: 'dshlogin-label' }, t('confirm')),
            h('input', { class: 'dshlogin-input', type: 'password', value: confirm, autocomplete: 'new-password', onInput: (event: any) => setConfirm(event.target.value) })),
          h('button', { class: 'dshlogin-btn', type: 'submit', disabled: busy }, busy ? t('saving') : t('change')),
        ),
        props.accounts.length === 0 ? null : h('datalist', { id: 'dshlogin-account-names' },
          props.accounts.map(name => h('option', { key: name, value: name }))),
        h(Notice, { failure, t }),
      )
    }

    /**
     * The account list, each row with its own remove action.
     * @param props - the reader, the rows, the busy reporter, and the done reporter.
     * @returns the list card, or the empty-state notice.
     */
    function Accounts(props: {
      t: (key: string, params?: Record<string, string | number>) => string
      accounts: { username: string; updatedAt: string }[]
      onBusy: (busy: boolean) => void
      onDone: (message: string) => void
      reload: () => void
    }) {
      const { t, accounts } = props
      const [failure, setFailure] = React.useState(null as any)
      const [busyName, setBusyName] = React.useState('')

      const remove = async (name: string): Promise<void> => {
        setFailure(null)
        setBusyName(name)
        props.onBusy(true)
        try {
          await rpc('remove', { username: name })
          props.onDone(format(t('removed'), { name }))
          props.reload()
        } catch (error: unknown) {
          setFailure(toFailure(error))
        } finally {
          setBusyName('')
          props.onBusy(false)
        }
      }

      return h('section', { class: 'dshlogin-card', 'aria-labelledby': 'dshlogin-accounts-title' },
        h('h3', { id: 'dshlogin-accounts-title', class: 'dshlogin-card-title' }, t('accountsTitle')),
        accounts.length === 0
          ? h('p', { class: 'dshlogin-hint' }, t('noAccounts'))
          : h('div', {},
          h('div', { class: 'dshlogin-dt' }, `${t('colAccount')} · ${t('colUpdated')}`),
          ...accounts.map(account => h('div', { key: account.username, class: 'dshlogin-row' },
            h('div', { class: 'dshlogin-name' }, account.username),
            h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', minWidth: 0 } },
              h('span', { class: 'dshlogin-time' }, when(account.updatedAt)),
              h('button', {
                class: 'dshlogin-btn dshlogin-btn-danger', type: 'button',
                disabled: busyName !== '', onClick: () => void remove(account.username),
              }, t('remove')),
            ),
          )),
        ),
        h(Notice, { failure, t }),
      )
    }

    /**
     * The container: one owner of the fetches, one reload, and one notice line, so a
     * region never holds both the whole state and the whole page.
     * @param props - the seat props the settings shell hands a section.
     * @returns the page.
     */
    function LoginSection(props: any) {
      const t = React.useMemo(() => translator(props), [props])
      const style = React.useMemo(() => h('style', {}, STYLE), [])
      const [status, setStatus] = React.useState(null as any)
      const [accounts, setAccounts] = React.useState([] as { username: string; updatedAt: string }[])
      const [sessions, setSessions] = React.useState([] as any[])
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState('')
      const [failure, setFailure] = React.useState(null as any)
      const [revoking, setRevoking] = React.useState('')

      const reload = React.useCallback(() => {
        void (async () => {
          try {
            const [nextStatus, nextList] = await Promise.all([rpc('status'), rpc('list')])
            setStatus(nextStatus)
            setAccounts(Array.isArray(nextList?.accounts) ? nextList.accounts : [])
            setSessions(Array.isArray(nextList?.sessions) ? nextList.sessions : [])
            setFailure(null)
          } catch (error: unknown) {
            setFailure({ code: toFailure(error).code, message: `${t('listLoadFailed')} ${toFailure(error).message}` })
          }
        })()
      }, [t])

      React.useEffect(reload, [reload])

      /**
       * End one other browser's session, addressed by the row the page shows.
       * @param id - the truncated session identifier a row carries.
       */
      const revokeSession = React.useCallback((id: string) => {
        setRevoking(id)
        void (async () => {
          try {
            const result = await rpc('revoke', { id })
            setNotice(format(t('revoked'), { name: String(result?.username ?? '') }))
            setFailure(null)
          } catch (error: unknown) {
            const outcome = toFailure(error)
            // A session that ended on its own is not a failure worth an error tone: the
            // row the reader clicked was already stale.
            if (outcome.code === 'not-found') setNotice(t('revokeGone'))
            else setFailure(outcome)
          } finally {
            setRevoking('')
            reload()
          }
        })()
      }, [t, reload])

      const onDone = React.useCallback((message: string) => {
        setNotice(message)
        reload()
      }, [reload])

      const hours = status?.sessionLifetimeHours
      return h('div', { class: 'dshlogin-root' },
        style,
        h('header', {},
          h('h2', { style: { margin: '0', fontSize: '16px' } }, t('heading')),
          h('p', { class: 'dshlogin-hint' }, t('description')),
        ),
        failure == null ? null : h('p', { class: 'dshlogin-msg dshlogin-msg-err', role: 'alert' },
          String(failure.message),
          h(' ', {}),
          h('button', { class: 'dshlogin-btn', type: 'button', onClick: reload }, t('reload')),
        ),
        notice === '' ? null : h('p', { class: 'dshlogin-msg dshlogin-msg-ok', role: 'status' }, notice),
        status == null ? null : h('section', { class: 'dshlogin-card', 'aria-labelledby': 'dshlogin-status-title' },
          h('h3', { id: 'dshlogin-status-title', class: 'dshlogin-card-title' }, t('statusTitle')),
          h('dl', { class: 'dshlogin-grid' },
            h(Bound, { label: t('statusEnabled'), value: status.enabled === true ? t('statusOn') : t('statusOff') }),
            h(Bound, { label: t('statusAccounts'), value: String(status.accounts) }),
            h(Bound, { label: t('statusSessions'), value: `${String(status.sessions)} / ${String(status.maxSessions)}` }),
            h(Bound, { label: t('statusLifetime'), value: hours === undefined ? '—' : format(t('statusHours'), { hours: String(hours) }) }),
            h(Bound, { label: t('statusSecure'), value: status.cookieSecure === true ? t('statusOn') : t('statusOff') }),
            h(Bound, { label: t('statusAuthority'), value: String(status.authority ?? '—') }),
            h(Bound, {
              label: t('statusSetup'),
              value: status.firstRunSetup === true
                ? t('statusSetupOpen')
                : (Number(status.accounts) === 0 ? t('statusSetupOff') : t('statusSetupClosed')),
            }),
          ),
          status.bootstrapApplied === true
            ? h('p', { class: 'dshlogin-hint' }, t('statusBootstrapApplied'))
            : h('p', { class: 'dshlogin-hint' }, t('statusBootstrapSkipped')),
          status.cookieSecure === true ? null : h('p', { class: 'dshlogin-msg dshlogin-msg-warn' }, t('plaintextNotice')),
          // Why a browser saw "forbidden" without ever touching a password, in the host's own
          // words: the authority headers it received, beside the one it answers.
          Array.isArray(status.refusals) && status.refusals.length > 0
            ? h('div', { class: 'dshlogin-bound' },
              h('h4', { class: 'dshlogin-card-title' }, t('refusalsTitle')),
              ...status.refusals.map((refusal: any) => h('p', { key: `${refusal.at}-${refusal.path}`, class: 'dshlogin-time' },
                format(t('refusalRow'), {
                  method: String(refusal.method ?? 'GET'),
                  path: String(refusal.path ?? '/'),
                  host: String(refusal.host ?? ''),
                  origin: refusal.origin === undefined ? '' : format(t('refusalWithOrigin'), { origin: String(refusal.origin) }),
                  sec: refusal.secFetchSite === undefined ? '' : format(t('refusalWithSec'), { sec: String(refusal.secFetchSite) }),
                  listener: String(refusal.listener ?? ''),
                }),
              )),
              h('p', { class: 'dshlogin-hint' }, t('refusalsNote')),
            )
            : null,
          Array.isArray(status.blockedAccounts) && status.blockedAccounts.length > 0
            ? h('div', { class: 'dshlogin-bound' },
              h('h4', { class: 'dshlogin-card-title' }, t('blockedTitle')),
              ...status.blockedAccounts.map((row: any) => h('p', { key: String(row.username), class: 'dshlogin-time' },
                format(t('blockedRow'), { name: String(row.username), seconds: String(row.retryAfterSeconds) }),
              )),
            )
            : null,
        ),
        h(Accounts, { t, accounts, onBusy: setBusy, onDone, reload }),
        h(ChangePassword, { t, accounts: accounts.map((account: { username: string }) => account.username), onDone }),
        h(AddAccount, { t, onDone, onBusy: setBusy, reload }),
        h('section', { class: 'dshlogin-card', 'aria-labelledby': 'dshlogin-sessions-title' },
          h('h3', { id: 'dshlogin-sessions-title', class: 'dshlogin-card-title' }, t('sessionsTitle')),
          h('p', { class: 'dshlogin-hint' }, t('sessionsHint')),
          sessions.length === 0
            ? h('p', { class: 'dshlogin-time' }, '—')
            : h('div', {}, ...sessions.map((session: any) => h('div', { key: session.id, class: 'dshlogin-row' },
              h('span', { class: 'dshlogin-time' }, format(t('sessionRow'), {
                name: String(session.username),
                at: when(String(session.expiresAt)),
                state: session.live === true ? t('sessionLive') : t('sessionIdle'),
              })),
              h('button', {
                class: 'dshlogin-btn dshlogin-btn-danger', type: 'button',
                disabled: revoking !== '', onClick: () => revokeSession(String(session.id)),
              }, revoking === String(session.id) ? t('saving') : t('revoke')),
            ))),
          h('div', { class: 'dshlogin-fields', style: { justifyContent: 'flex-start' } },
            h('a', { class: 'dshlogin-link', href: LOGOUT }, t('signOut')),
            h('span', { class: 'dshlogin-time' }, '·'),
            h('a', { class: 'dshlogin-link', href: '/login', target: '_blank', rel: 'noopener noreferrer' }, t('loginPage')),
          ),
        ),
        busy ? h('p', { class: 'dshlogin-time' }, t('saving')) : null,
      )
    }

    /**
     * The navigation glyph: a door with a key, the same subject the plugin's icon
     * draws, so the row and the plugin list read as one thing.
     * @returns the icon element.
     */
    function LoginIcon() {
      return h('svg', {
        width: 16, height: 16, viewBox: '0 0 32 32', fill: 'none', stroke: 'currentColor',
        'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
      },
        h('rect', { x: 6, y: 4, width: 14, height: 24, rx: 2 }),
        h('circle', { cx: 24.5, cy: 20, r: 4.5 }),
        h('path', { d: 'M21 20H15M16.5 20v3M18.6 20v2.4' }),
      )
    }

    return {
      /** The client services this module needs from the page. */
      inject: ['slots', 'locale'],
      /**
       * Register the dictionaries and the one page this plugin contributes, with its
       * navigation icon.
       * @param ctx - the browser plugin context.
       */
      apply(ctx: any): void {
        for (const language of Object.keys(DICT)) {
          ctx.effect(() => ctx.locale.register(NS, language, DICT[language]), `login: ${language} dictionary`)
        }
        ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'login',
          order: 26,
          label: () => ctx.locale.bind(NS)('nav'),
          locale: NS,
        }, LoginSection)), 'login: settings section')
        ctx.effect(() => ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: 'login',
        }, LoginIcon)), 'login: settings section icon')
      },
    }
  },
})
