// Smoke test: load lib/client.js through a mock of the client module loader,
// then run apply() against mock ctxs to verify:
//   - the settings.section「用户管理」registration path,
//   - the models-page lock for non-admin users (priority -1, nav-hide rule),
//   - button text color uses the on-primary token (readability regression guard).
const fs = require('fs')
const path = require('path')

const registrations = []
const mockReact = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  useEffect: () => {},
}

const window = {
  __ModuleLoader__: {
    load(reg) { registrations.push(reg) },
  },
}

// 路径必须相对本文件解析：CI（GitHub Actions）上没有作者本机的绝对路径。
const code = fs.readFileSync(path.join(__dirname, '..', 'lib', 'client.js'), 'utf8')
new Function('window', code)(window)

if (registrations.length !== 1) {
  console.error('FAIL: expected exactly 1 __ModuleLoader__.load registration, got', registrations.length)
  process.exit(1)
}
const reg = registrations[0]
console.log('registration id:', reg.id)

const seed = new Map(Object.entries({ 'react': mockReact }))
const exp = reg.factory((spec) => {
  if (seed.has(spec)) return seed.get(spec)
  throw new Error('require("' + spec + '") missed the module table')
})

if (exp.name !== 'auth' || typeof exp.apply !== 'function') {
  console.error('FAIL: bundle did not export the cordis plugin face')
  process.exit(1)
}

let failures = 0
function check(label, cond, extra) {
  if (cond) { console.log('PASS ' + label) } else { failures++; console.error('FAIL ' + label + (extra !== undefined ? ' :: ' + extra : '')) }
}

// ---- scenario helpers ----
function makeCtx() {
  const recorded = []
  const slots = {
    inject(key, cb) { cb() },
    register(opts, render) { recorded.push({ opts, render }) },
  }
  return {
    ctx: { get: (n) => (n === 'slots' ? slots : undefined) },
    recorded,
  }
}
function stubFetch(meJson) {
  global.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => meJson,
  })
}
const tick = () => new Promise((r) => setTimeout(r, 20))

// ---- 1) ADMIN: auth-users only, models lock NOT registered ----
;(async () => {
  stubFetch({ ok: true, me: { username: 'admin', role: 'admin' } })
  const s1 = makeCtx()
  exp.apply(s1.ctx)
  await tick()
  check('admin: auth-users registered', s1.recorded.some((r) => r.opts.id === 'auth-users'))
  check('admin: models lock NOT registered', !s1.recorded.some((r) => r.opts.id === 'models'))
  check('admin: auth-shares section gone (分享已下线)', !s1.recorded.some((r) => r.opts.id === 'auth-shares'))
  {
    const authReg = s1.recorded.find((r) => r.opts.id === 'auth-users')
    const inner = authReg.render().type()
    check('admin: auth-users renders dshua root', inner.props.className === 'dshua')
  }

  // ---- 2) USER: auth-users + models lock (priority -1) ----
  stubFetch({ ok: true, me: { username: 'test1', role: 'user' } })
  const s2 = makeCtx()
  exp.apply(s2.ctx)
  await tick()
  check('user: auth-users registered', s2.recorded.some((r) => r.opts.id === 'auth-users'))
  check('user: still no shares section', !s2.recorded.some((r) => r.opts.id === 'auth-shares'))
  check('user: plugin-manager read-only guard present', code.includes('dshuaReadonly') && code.includes('仅部署者可以安装'))
  check('user: read-only guard skips the plugin\'s own DOM (.dshua)', code.includes('closest(".dshua")'))
  const modelsReg = s2.recorded.find((r) => r.opts.id === 'models')
  check('user: models lock registered', modelsReg !== undefined)
  if (modelsReg !== undefined) {
    check('user: models priority -1 (content winner)', modelsReg.opts.priority === -1, 'priority=' + modelsReg.opts.priority)
    check('user: models label', modelsReg.opts.label() === '模型')
    const texts = []
    const walk = (node) => {
      if (node === null || node === undefined) return
      if (typeof node === 'string') { texts.push(node); return }
      if (Array.isArray(node)) { node.forEach(walk); return }
      if (node.props && node.props.children !== undefined) walk(node.props.children)
      if (Array.isArray(node.children)) node.children.forEach(walk)
    }
    walk(modelsReg.render().type())
    check('user: per-user panel renders', texts.some((t) => t.includes('查余额（全部配置）')), texts.join('|'))
    check('user: panel shows profiles as a table', texts.includes('名称') && texts.includes('余额'), texts.join('|'))
    check('user: panel states the no-config block (Q2)', texts.some((t) => t.includes('会被拒绝')), texts.join('|'))
  check('user: no account section is injected (the deployment has none either)', !s2.recorded.some((r) => r.opts.id === 'account'))
  }

  // ---- 静态断言 ----
  check('nav-hide hack removed (0.2.0 settings-shell owns the nav)',
    !code.includes('webauth-navhide') && !code.includes('auth-navhide') && !code.includes('nth-child(2)'))
  check('button color uses on-primary token', code.includes('--dsw-alias-label-primary-foreground'))
  check('button no longer uses contrast-fill', !code.includes('--dsw-alias-button-contrast-fill'))
  check('danger button uses on-primary token', /\.dshua button\.danger\{[^}]*--dsw-alias-label-primary-foreground/.test(code))
  check('inputs use box-sizing:border-box (width stays inside container, equal side margins)', /\.dshua input, \.dshua select\{[^}]*box-sizing:border-box/.test(code))
  {
    const inputRule = (code.match(/\.dshua input, \.dshua select\{[^}]*\}/) || [''])[0]
    check('input rule: width 100% + padding + border-box (never exceeds parent right edge)', inputRule.includes('width:100%') && inputRule.includes('padding:8px 10px') && inputRule.includes('box-sizing:border-box'))
  }
  check('TOTP card present (两步验证)', code.includes('两步验证（TOTP）') && code.includes('totpGenerate') && code.includes('totpVerify'))
  check('TOTP QR image rendering present', code.includes('TOTP 二维码') && code.includes('tQrUrl') && code.includes('src: tQrUrl'))
  check('TOTP login reminder present (showTotpReminder)', code.includes('showTotpReminder') && code.includes('建议开启两步验证') && code.includes('totpIgnore'))
  check('TOTP reminder once per session (sessionStorage gate + logout clear)', code.includes('dshua-totp-reminded') && code.includes('sessionStorage'))
  // 产物由 esbuild 生成，引号风格会被规范化（单引号→双引号），因此该断言不绑定引号风格。
check('2FA toggle is a switch (not checkbox)', /className: ['"]switch['"]/.test(code) && code.includes('dshua .switch input:checked + .track'))
  // 自助注册与邀请码已下线（0.0.3）：管理员面板不再出现邀请码卡片，
  // 但「创建用户」这条唯一入口必须仍在，否则删掉注册后就没有任何建号路径。
  check('invite card gone (邀请码管理已随注册下线)',
    !code.includes('邀请码管理（管理员）') && !code.includes('inviteCreate') && !code.includes('inviteList'))
  check('admin panel still creates users (唯一建号入口保留)',
    code.includes('createUser') && code.includes('创建用户'))
  // 改密的校验点在「点击修改密码」这一步：客户端不再有「失焦先验证当前密码才解锁」的前置门，
  // 所以产物里不该再出现 verifyPassword；原密码随 changePassword 一起提交，由服务端 403 判定。
  check('change-password: 原密码只在提交时校验（客户端不再前置调 verifyPassword）',
    !code.includes('verifyPassword') && code.includes('changePassword') && code.includes('oldPassword'))

  // ---- 通行密钥（Passkey，0.6.4）----
  check('Passkey card present (通行密钥)', code.includes('通行密钥（Passkey）') && code.includes('passkeyList') && code.includes('passkeyStepUp'))
  check('Passkey add flows: local device + phone QR', code.includes('本机通行密钥') && code.includes('手机扫码添加') && code.includes('localDevice') && code.includes('remoteDevice'))
  check('Passkey ceremonies use the community library (startRegistration/startAuthentication)',
    code.includes('startRegistration') && code.includes('startAuthentication') && code.includes('@simplewebauthn/browser'))
  check('Passkey step-up dialog present (改动登录因子前确认身份)', code.includes('确认身份') && code.includes('passkeyAddVerify') && code.includes('passkeyStepUp'))
  check('Passkey rename/remove wired', code.includes('passkeyRename') && code.includes('passkeyRemove') && code.includes('重命名') && code.includes('删除通行密钥'))
  check('Admin passkey recovery wired (清除通行密钥)', code.includes('passkeyReset') && code.includes('清除通行密钥'))
  check('Passkey origin hint surfaced (IP 字面量需改用 localhost)', code.includes('suggestedHost') && code.includes('无法使用通行密钥'))
  check('2FA switch label reflects the factor in use (动态码 / 通行密钥)', code.includes('登录需密码 + 动态码') && code.includes('登录需密码 + 通行密钥'))
  check('Passkey login reminder only when no factor exists', code.includes('passkeyCount') && code.includes('totpEnabled !== true'))

  // Issue #11: exercise the real built client observer with a minimal DOM.
  // Host dialogs must stay outside its roots; React-style updates to Text nodes
  // and attributes inside .dshua must become the new translation baseline.
  {
    const hostText = { nodeValue: '加载中' }
    const ownText = { nodeValue: '用户名' }
    const attrs = new Map([['placeholder', '昵称（显示名）'], ['aria-label', '用户名']])
    const ownField = {
      hasAttribute: (name) => attrs.has(name),
      getAttribute: (name) => attrs.get(name) ?? null,
      setAttribute: (name, value) => attrs.set(name, value),
    }
    const ownRoot = { textNodes: [ownText], querySelectorAll: () => [ownField] }
    const hostRoot = { textNodes: [hostText], querySelectorAll: () => [] }
    const observers = []
    const queriedRoots = []
    global.NodeFilter = { SHOW_TEXT: 4 }
    global.MutationObserver = class {
      constructor(callback) { observers.push(callback) }
      observe() {}
    }
    global.document = {
      body: {}, documentElement: { lang: 'zh' }, head: { appendChild() {} },
      querySelector: () => null,
      createElement: () => ({ dataset: {}, textContent: '' }),
      createTreeWalker(root) {
        let index = 0
        return { nextNode: () => root.textNodes[index++] ?? null }
      },
      querySelectorAll(selector) {
        queriedRoots.push(selector)
        return selector.includes('[role=dialog]') ? [ownRoot, hostRoot] : selector === '.dshua' ? [ownRoot] : []
      },
    }
    let onLocaleChange
    const localeCtx = makeCtx().ctx
    localeCtx.on = (name, callback) => { if (name === 'locale/change') onLocaleChange = callback }
    exp.apply(localeCtx)
    check('locale observer installed', observers.length === 1 && typeof onLocaleChange === 'function')
    check('locale observer scans only plugin roots', queriedRoots.length > 0 && queriedRoots.every((s) => s === '.dshua'))

    // Simulate React mutating existing nodes after the observer's first pass.
    hostText.nodeValue = '工作区内修改'
    ownText.nodeValue = '昵称'
    attrs.set('placeholder', '用户名')
    attrs.set('aria-label', '昵称')
    observers[0]()
    check('host dialog update survives observer', hostText.nodeValue === '工作区内修改')
    check('plugin text update survives observer in zh', ownText.nodeValue === '昵称')
    check('plugin attribute updates survive observer in zh', attrs.get('placeholder') === '用户名' && attrs.get('aria-label') === '昵称')

    global.document.documentElement.lang = 'en'
    onLocaleChange()
    check('updated plugin text translates to en', ownText.nodeValue === 'Display name')
    check('updated attributes translate to en', attrs.get('placeholder') === 'Username' && attrs.get('aria-label') === 'Display name')
    check('host dialog is still untouched in en', hostText.nodeValue === '工作区内修改')

    ownText.nodeValue = '解锁'
    attrs.set('placeholder', '删除')
    observers[0]()
    observers[0]() // our own translated write must not replace the original
    check('external plugin updates translate without snapping back', ownText.nodeValue === 'Unlock' && attrs.get('placeholder') === 'Delete')
    global.document.documentElement.lang = 'zh'
    onLocaleChange()
    check('locale switch restores latest originals', ownText.nodeValue === '解锁' && attrs.get('placeholder') === '删除')
    delete global.document
    delete global.NodeFilter
    delete global.MutationObserver
  }

  // ---- locale service shaped like DSH 0.2.3: a CLASS whose dictionary table lives on this.dicts ----
  // 上游 0.2.0 时代 `const register = locale.register` 后裸调是可用的；0.2.2 起宿主实现改成类，
  // 裸调会丢 receiver 并抛 `Cannot read properties of undefined (reading 'dicts')`。
  // 这一段是那条回归的锁：apply 必须成功、词典必须落到 auth 命名空间，
  // 且热重载形状（未先 dispose 就再次 apply）不得再把整个插件崩掉。
  {
    class Locale023 {
      constructor() { this.dicts = new Map(); this.applied = [] }
      register(ns, dicts) {
        let locales = this.dicts.get(ns)
        if (!locales) { locales = new Map(); this.dicts.set(ns, locales) }
        for (const [locale, entries] of Object.entries(dicts)) {
          if (locales.has(locale)) throw new Error(`locale namespace "${ns}" already has locale "${locale}"`)
          locales.set(locale, entries)
        }
        this.applied.push(ns)
        return () => { this.dicts.get(ns).clear() }
      }
      bind(ns) {
        const locales = this.dicts.get(ns)
        return (key) => String(locales?.get('zh')?.[key] ?? key)
      }
      getSnapshot() { return { active: 'zh' } }
    }
    const locale = new Locale023()
    const slots = { inject: (key, cb) => cb(), register: () => {} }
    const ctx = {
      get: (n) => (n === 'slots' ? slots : n === 'locale' ? locale : undefined),
      effect(fn) { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose() } },
    }
    let thrown
    try { exp.apply(ctx) } catch (error) { thrown = error }
    check('0.2.3 locale service: apply does not throw', thrown === undefined, String(thrown && thrown.message))
    check('0.2.3 locale service: dictionary registered under auth (zh + en)',
      locale.dicts.get('auth')?.has('zh') === true && locale.dicts.get('auth')?.has('en') === true,
      'registrations=' + JSON.stringify(locale.applied))
    let second
    try { exp.apply(ctx) } catch (error) { second = error }
    check('0.2.3 locale service: duplicate apply falls back instead of crashing',
      second === undefined, String(second && second.message))
  }
  console.log(failures === 0 ? '\nCLIENT BUNDLE SMOKE TEST PASSED' : `\n${failures} FAILURES`)
  process.exit(failures === 0 ? 0 : 1)
})()
