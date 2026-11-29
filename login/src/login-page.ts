/**
 * The anonymous sign-in document this plugin serves at `/login`.
 *
 * The page is a plain HTML form rather than a piece of the application, on purpose:
 * an unauthenticated browser has no Client bundle, no Remote connection, and no
 * session to render against, and signing in is the one thing it must be able to do
 * before any of that exists. So the form works with scripts blocked, in a text
 * browser, and with cookies refused — where it just says so.
 *
 * The copy is rendered on the server from the request's `Accept-Language`, and it is
 * chosen by failure **code**, never by the Host's own English message: a reader who
 * typed a Chinese password into the wrong field deserves to be told in the language of
 * the page they are looking at.
 *
 * One document serves two postures, and the difference is stated before the reader
 * types anything. On a host that already has an account this is a sign-in. On a host
 * with none — the first run, or a deployment that cleared its accounts — the same card
 * becomes a **setup** form that says plainly what completing it means: whoever creates
 * the first account holds this host, the window closes as soon as one account exists,
 * and the machine's own launch token still reaches it either way.
 *
 * The visual rules come from the product's own anonymous document — the same font
 * stack, the same `light-dark()` surfaces, the same 44-pixel controls, the same content
 * security policy — so the two sign-in pages that exist on one host read as one window.
 * Nothing the reader types travels anywhere but this Host.
 *
 * @module @jie2gg/dsh-plugin-login/login-page
 */

import type { LoginFailure } from './types.ts'

/** The two languages this document renders in, matching the shipped sign-in page. */
export type PageLanguage = 'en' | 'zh'

/** One language's worth of page copy. */
export interface PageCopy {
  title: string
  heading: string
  description: string
  username: string
  usernamePlaceholder: string
  password: string
  submit: string
  otherMethods: string
  insecure: string
  signedOut: string
  /** Nothing usable arrived in the form. */
  missing: string
  /** The two passwords a first-run setup asked for differ. */
  mismatch: string
  /** The pair did not match, worded so it does not say which half was wrong. */
  denied: string
  /** Self-service setup is switched off while no account exists. */
  refused: string
  /** Another visitor claimed the empty host between opening the form and submitting it. */
  closed: string
  /** Too many attempts for this account. */
  locked: (seconds: number) => string
  /** The Host could not answer the question at all. */
  unavailable: string
  /** No account exists and no window is open, so no attempt can succeed. */
  noAccounts: string
  /** The heading of the first-run form. */
  setupHeading: string
  /** What the first-run form asks for. */
  setupDescription: string
  /** The consequence of completing the form while the host is empty, stated up front. */
  setupNotice: string
  confirm: string
  submitSetup: string
  /** The address itself was refused before any credential was read. */
  refusalHeading: string
  refusalBody: (host: string) => string
  refusalHint: string
  refusalOrigin: (origin: string) => string
  refusalRetry: string
  /** The one-line echo of what this Host received, so a `forbidden` can be read back. */
  received: (parts: string) => string
}

/** The shipped dictionaries. */
export const PAGE_COPY: Record<PageLanguage, PageCopy> = {
  en: {
    title: 'Sign in',
    heading: 'Sign in',
    description: 'Enter an account and password to open this DeepSeek Harness host in this browser.',
    username: 'Account',
    usernamePlaceholder: 'admin',
    password: 'Password',
    submit: 'Sign in',
    otherMethods: 'Use a launch token or a pairing code instead',
    insecure: 'This connection is plain HTTP: the password and the session cookie travel unencrypted.',
    signedOut: 'You have been signed out of this browser.',
    missing: 'Enter both the account and the password.',
    mismatch: 'The two passwords do not match.',
    denied: 'That account and password do not match.',
    refused: 'This host does not accept self-service setup, and no account is stored yet.',
    closed: 'The first account was created by someone else just now. Sign in with it instead.',
    locked: seconds => `Too many failed attempts for this account. Try again in ${String(seconds)} seconds.`,
    unavailable: 'This host could not check the password just now. Try again shortly.',
    noAccounts: 'No account is stored on this host yet. Sign in with the launch token or a pairing code and add one under Settings.',
    setupHeading: 'Set the first account',
    setupDescription: 'This host has no login account yet. Choose the account and password that will open it from outside.',
    setupNotice: 'Whoever completes this form holds the first account of this host. The window closes as soon as one account exists, and the launch token this host printed still opens it.',
    confirm: 'Repeat password',
    submitSetup: 'Create account and sign in',
    refusalHeading: 'This address is not accepted by the host',
    refusalBody: host => `The host refused the request before it looked at any credential: it answers to its loopback address, to the address it bound (${host}), and to authorities named at startup with --trusted-host.`,
    refusalHint: 'Your password was never checked, so nothing is wrong with the account. Use the address above, or start the host with --trusted-host set to the address you are typing.',
    refusalOrigin: origin => `The request also carried an Origin of ${origin}, which must name the same authority.`,
    refusalRetry: 'Try the address the host listens on',
    received: parts => `This host received: ${parts}`,
  },
  zh: {
    title: '登录',
    heading: '登录',
    description: '输入账号与密码，在本浏览器中打开这台 DeepSeek Harness 主机。',
    username: '账号',
    usernamePlaceholder: 'admin',
    password: '密码',
    submit: '登录',
    otherMethods: '改用启动 token 或配对码登录',
    insecure: '当前是明文 HTTP：密码与会话 cookie 都未加密传输。',
    signedOut: '本浏览器的登录已退出。',
    missing: '请填写账号与密码。',
    mismatch: '两次输入的密码不一致。',
    denied: '账号或密码不正确。',
    refused: '这台主机不开放自助设置，而且当前还没有任何账号。',
    closed: '第一个账号刚刚由别人建立了。请改用该账号登录。',
    locked: seconds => `该账号失败次数过多，请在 ${String(seconds)} 秒后重试。`,
    unavailable: '主机此刻无法校验密码，请稍后重试。',
    noAccounts: '这台主机还没有存储任何账号。请先用启动 token 或配对码登录，再到设置里添加。',
    setupHeading: '设置第一个账号',
    setupDescription: '这台主机还没有登录账号。请现在选定要从外部打开它所用的账号与密码。',
    setupNotice: '完成这个表单的人就成为这台主机第一个账号的持有者。一旦有账号存在，此窗口立即关闭；本机启动时打印的 token 无论如何都还能进去。',
    confirm: '重复密码',
    submitSetup: '创建账号并登录',
    refusalHeading: '这台主机不接受你正在访问的地址',
    refusalBody: host => `主机在读任何凭据之前就拒绝了这个请求：它只回答回环地址、它自己绑定的地址（${host}），以及启动时用 --trusted-host 明确点名的 authority。`,
    refusalHint: '你的密码根本没被校验，所以问题不在账号。请改用上面的地址，或在启动参数里加上 --trusted-host 并写明你正在输入的地址。',
    refusalOrigin: origin => `这个请求还带了 Origin：${origin}，它必须与同一个 authority 相符。`,
    refusalRetry: '改用主机监听的地址',
    received: parts => `主机收到：${parts}`,
  },
}

/**
 * Choose the document language from a request.
 * @param acceptLanguage - the raw `Accept-Language` header, if any.
 * @returns `zh` for any Chinese tag, and `en` for everything else.
 */
export function pickLanguage(acceptLanguage: string | undefined): PageLanguage {
  if (acceptLanguage === undefined) return 'en'
  return acceptLanguage.toLowerCase().includes('zh') ? 'zh' : 'en'
}

/**
 * Escape text for an HTML text node or a quoted attribute.
 * @param value - the text, possibly a fragment of a request the reader controls.
 * @returns the same text with the characters that could end its context replaced.
 */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** How the page reads when it is rendered. */
export interface LoginPageOptions {
  /** Document language. */
  language: PageLanguage
  /** Mount-relative path to return to after a success, already sanitized; empty means the application root. */
  next?: string
  /** Why the previous attempt failed, when one did. */
  error?: LoginFailure
  /** Whether any account can sign in. */
  accountsConfigured: boolean
  /** Whether the first-account window is open, which turns an empty host into a setup form. */
  setupOpen: boolean
  /** Whether the listener is serving plain HTTP, which a password page should say out loud. */
  plainHttp: boolean
  /** Whether another sign-in method is reachable at the root, which decides the alternative link. */
  otherMethods: boolean
  /** Set after a sign-out, so the reader sees why the page came back. */
  signedOut?: boolean
  /**
   * What this Host actually received, echoed in one quiet line.
   *
   * A `forbidden` on this host is always about the authority carried by the request —
   * `Host`, `Origin`, `Sec-Fetch-Site`, and the listener's own scheme — and none of those
   * are visible from the address bar. Showing what the Host saw turns "it keeps saying
   * forbidden" into one readable line. No cookie value and no credential belongs here.
   */
  received?: {
    host: string
    origin?: string
    secFetchSite?: string
    /** The authority this listener answers, spelled as a reader would type it. */
    listener?: string
    /** Whether that listener serves TLS, which is what decides a `Secure` cookie. */
    secure: boolean
  }
}

/** The document's own stylesheet, mirroring the product's anonymous page so this one still reads as part of the window. */
const PAGE_STYLE = `
:root{color-scheme:light dark;font-family:var(--dsw-font-family,-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei','Helvetica Neue',Helvetica,Arial,sans-serif);-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;background:light-dark(#fafafa,#171717);color:light-dark(#222,#eee)}
body{margin:0;min-height:100dvh}
.page{display:flex;align-items:center;justify-content:center;box-sizing:border-box;min-height:100dvh;padding:max(24px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))}
.card{display:flex;flex-direction:column;gap:12px;box-sizing:border-box;min-width:0;width:100%;max-width:360px;padding:24px;border:.5px solid color-mix(in srgb,currentColor 16%,transparent);border-radius:var(--dsw-radius-lg,12px);background:light-dark(#fff,#232324)}
h1{margin:0;font-size:20px;line-height:1.3;font-weight:500}
p{margin:0;font-size:14px;line-height:1.5;overflow-wrap:anywhere}
.description,.hint{color:color-mix(in srgb,currentColor 72%,transparent)}
form{display:flex;flex-direction:column;gap:12px;min-width:0}
label{font:inherit;color:inherit;font-size:14px;line-height:1.5;font-weight:500}
input,button{box-sizing:border-box;min-width:0;min-height:44px;padding:8px 12px;font:inherit;font-size:14px;line-height:1.5;border-radius:8px}
input{width:100%;color:inherit;background:light-dark(#fafafa,#1b1b1c);border:.5px solid color-mix(in srgb,currentColor 16%,transparent);outline:none}
input::placeholder{color:var(--dsw-alias-label-caption,light-dark(#adb2b8,#81858c));opacity:1}
input:focus{border-color:var(--dsw-alias-state-business-primary,light-dark(#4176e6,#7aaaff))}
input[aria-invalid='true']{border:1px solid light-dark(#ec1313,#f25a5a)}
.notice{display:flex;flex-direction:column;gap:8px;padding:12px;border:.5px solid color-mix(in srgb,currentColor 16%,transparent);border-radius:8px;background:light-dark(#f5f5f5,#2a2a2b)}
.notice[hidden]{display:none}
.notice[data-state='error']{color:light-dark(#a10c0c,#ffb3b3);border-color:light-dark(#f5b5b5,#8c3030);background:light-dark(#fff3f3,#381e1e)}
.notice[data-state='warn']{color:light-dark(#7a4b00,#ffd591);border-color:light-dark(#f0c674,#6b4a12);background:light-dark(#fff8e8,#2d2412)}
button{cursor:pointer;font-weight:500;color:light-dark(#fff,#222);background:light-dark(#222,#eee);border:0}
a{color:inherit;text-underline-offset:3px;font-size:14px;line-height:1.5;padding:8px 0}
button:focus-visible,a:focus-visible{outline:2px solid currentColor;outline-offset:2px}
@media(hover:hover){button:not(:disabled):hover{background:light-dark(#3c3c3d,#d4d4d4)}}
@media(pointer:coarse){input{font-size:16px;line-height:24px}}
`

/** The policy the shipped anonymous page states, restated because this document owns its route. */
export const PAGE_CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'self'; frame-ancestors 'none'"

/** Response headers every login document and redirect out of it carries. */
export const PAGE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'content-security-policy': PAGE_CSP,
})

/**
 * The root-path query that reaches the other plugin's sign-in document.
 *
 * The root document belongs to the pairing and QR provider, whose own route answers a
 * request carrying a `login` parameter; any *other* value selects its ordinary token
 * page. Naming the parameter is therefore the honest way back, and this plugin's
 * challenge leaves a root request carrying one exactly as it found it.
 */
export const ALTERNATIVE_METHOD_PATH = './?login=token'

/**
 * The sentence a failure deserves on this page, chosen by its code.
 * @param copy - the page's language.
 * @param error - what the attempt returned.
 * @returns localized copy; the Host's own English message never reaches a reader here.
 */
export function pageErrorText(copy: PageCopy, error: LoginFailure): string {
  switch (error.code) {
    case 'locked':
      return copy.locked(Math.max(1, Math.ceil(error.retryAfterSeconds ?? 1)))
    case 'storage-error':
    case 'internal':
      return copy.unavailable
    case 'forbidden':
      return copy.refused
    case 'conflict':
      return copy.closed
    case 'denied':
      return copy.denied
    case 'bad-input':
      return error.field === 'confirm' ? copy.mismatch : copy.missing
    default:
      return copy.unavailable
  }
}

/**
 * Whether this render is a first-run setup or an ordinary sign-in.
 * @param options - the host's posture, as the route read it.
 * @returns `setup` only for an empty host whose window is open.
 */
export function pageMode(options: Pick<LoginPageOptions, 'accountsConfigured' | 'setupOpen'>): 'setup' | 'sign-in' {
  return !options.accountsConfigured && options.setupOpen ? 'setup' : 'sign-in'
}

/**
 * Render the explanatory document for a request the source fence refused.
 *
 * The status stays 403 and the cache and security headers stay the fence's own — this is
 * a clearer answer, not a softer one. What it adds is the only thing a reader can act on:
 * which address the host does accept, and the startup flag that would accept theirs.
 * @param options - language, the authority the host listens on, and what the request sent.
 * @returns a complete, self-contained HTML document.
 */
export function renderRefusalPage(options: {
  language: PageLanguage
  /** The authority this listener answers, as a reader would type it. */
  listener: string
  /** The `Host` the refused request carried. */
  host: string
  /** The `Origin` it carried, when it carried one. */
  origin?: string
  /** The `Sec-Fetch-Site` it carried, when the browser attached one. */
  secFetchSite?: string
  /** How the request arrived, so a refused form submit is not mistaken for a refused page. */
  method?: string
  /** The path the reader was asking for. */
  path?: string
}): string {
  const copy = PAGE_COPY[options.language]
  const originLine = options.origin === undefined || options.origin === ''
    ? ''
    : `<p class="hint">${escapeHtml(copy.refusalOrigin(options.origin))}</p>`
  const mismatch = options.host !== '' && options.host !== options.listener
  // Everything the source fence actually looked at, in one line the reader can read back.
  const seen: string[] = [`Host: ${options.host}`]
  if (options.origin !== undefined && options.origin !== '') seen.push(`Origin: ${options.origin}`)
  if (options.secFetchSite !== undefined && options.secFetchSite !== '') seen.push(`Sec-Fetch-Site: ${options.secFetchSite}`)
  if (options.method !== undefined && options.path !== undefined) seen.push(`${options.method} ${options.path}`)
  else if (options.path !== undefined) seen.push(`GET ${options.path}`)
  return `<!doctype html>
<html lang="${options.language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex"><title>${escapeHtml(copy.refusalHeading)}</title><style>${PAGE_STYLE}</style></head><body><main class="page"><section class="card" aria-labelledby="heading"><h1 id="heading">${escapeHtml(copy.refusalHeading)}</h1><p class="description">${escapeHtml(copy.refusalBody(options.listener))}</p><div class="notice" data-state="warn"><p>${escapeHtml(seen.join('  ·  '))}</p>${originLine}</div>${mismatch ? `<p class="hint"><a href="//${escapeHtml(options.listener)}/">${escapeHtml(copy.refusalRetry)}: ${escapeHtml(options.listener)}</a></p>` : ''}<p class="hint">${escapeHtml(copy.refusalHint)}</p></section></main></body></html>`
}

/**
 * Render the sign-in document, in whichever posture the host is in.
 * @param options - language, return path, the outcome of the last attempt, and the host's posture.
 * @returns a complete, self-contained HTML document.
 */
export function renderLoginPage(options: LoginPageOptions): string {
  const copy = PAGE_COPY[options.language]
  const next = options.next ?? ''
  const error = options.error
  const mode = pageMode(options)
  const setup = mode === 'setup'
  const invalidField = error?.code === 'bad-input' ? error.field : undefined
  const notices: string[] = []
  if (options.signedOut === true) {
    notices.push(`<div class="notice" role="status"><p>${escapeHtml(copy.signedOut)}</p></div>`)
  }
  if (error !== undefined) {
    notices.push(`<div class="notice" data-state="error" role="alert"><p>${escapeHtml(pageErrorText(copy, error))}</p></div>`)
  }
  if (setup) {
    notices.push(`<div class="notice" data-state="warn"><p>${escapeHtml(copy.setupNotice)}</p></div>`)
  } else if (!options.accountsConfigured) {
    notices.push(`<div class="notice" role="status"><p>${escapeHtml(copy.noAccounts)}</p></div>`)
  }
  if (options.plainHttp) {
    notices.push(`<div class="notice" data-state="warn"><p>${escapeHtml(copy.insecure)}</p></div>`)
  }
  const seen = options.received
  const receivedLine = seen === undefined
    ? ''
    : `<p class="hint">${escapeHtml(copy.received([
        `Host=${seen.host}`,
        ...(seen.origin === undefined || seen.origin === '' ? [] : [`Origin=${seen.origin}`]),
        ...(seen.secFetchSite === undefined || seen.secFetchSite === '' ? [] : [`Sec-Fetch-Site=${seen.secFetchSite}`]),
        `listening=${seen.listener ?? 'unknown'} (${seen.secure ? 'https' : 'http'})`,
      ].join(' · ')))}</p>`
  const alternative = options.otherMethods
    ? `<p class="hint"><a href="${ALTERNATIVE_METHOD_PATH}">${escapeHtml(copy.otherMethods)}</a></p>`
    : ''
  const confirmField = setup
    ? `\n<label for="confirm">${escapeHtml(copy.confirm)}</label>\n<input id="confirm" name="confirm" type="password" autocomplete="new-password" required${invalidField === 'confirm' ? ' aria-invalid="true"' : ''}>`
    : ''
  const form = `<form action="./login" method="post" autocomplete="on" novalidate${setup ? ' data-mode="setup"' : ''}>
<input type="hidden" name="next" value="${escapeHtml(next)}">
<label for="username">${escapeHtml(copy.username)}</label>
<input id="username" name="username" type="text" placeholder="${escapeHtml(copy.usernamePlaceholder)}" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" required${invalidField === 'username' ? ' aria-invalid="true"' : ''}>
<label for="password">${escapeHtml(copy.password)}</label>
<input id="password" name="password" type="password" autocomplete="${setup ? 'new-password' : 'current-password'}" required${invalidField === 'password' ? ' aria-invalid="true"' : ''}>${confirmField}
<button type="submit">${escapeHtml(setup ? copy.submitSetup : copy.submit)}</button>
</form>`
  const heading = setup ? copy.setupHeading : copy.heading
  const description = setup ? copy.setupDescription : copy.description
  return `<!doctype html>
<html lang="${options.language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex"><title>${escapeHtml(setup ? copy.setupHeading : copy.title)}</title><style>${PAGE_STYLE}</style></head><body><main class="page"><section class="card" aria-labelledby="heading"><h1 id="heading">${escapeHtml(heading)}</h1><p class="description">${escapeHtml(description)}</p>${notices.join('')}${form}${alternative}${receivedLine}</section></main></body></html>`
}
