/** The anonymous sign-in document: language, escaping, and which sentence a code earns. */
import assert from 'node:assert/strict'
import test from 'node:test'

import { ALTERNATIVE_METHOD_PATH, PAGE_CSP, PAGE_HEADERS, escapeHtml, pageErrorText, pageMode, pickLanguage, renderLoginPage } from '../lib/login-page.js'

/** The smallest set of options every case shares. */
function page(options = {}) {
  return renderLoginPage({
    language: 'en',
    accountsConfigured: true,
    setupOpen: false,
    plainHttp: false,
    otherMethods: true,
    ...options,
  })
}

test('the document language follows Accept-Language, and anything unknown is English', () => {
  assert.equal(pickLanguage('zh-CN,zh;q=0.9'), 'zh')
  assert.equal(pickLanguage('en-US,en;q=0.9'), 'en')
  assert.equal(pickLanguage('ZH'), 'zh')
  assert.equal(pickLanguage('de,zh-Hans;q=0.5'), 'zh')
  assert.equal(pickLanguage(undefined), 'en')
  assert.equal(pickLanguage(''), 'en')
})

test('the document is a form this Host owns, with no JavaScript required to submit it', () => {
  const html = page()
  assert.match(html, /^<!doctype html>/u)
  assert.match(html, /<html lang="en"/u)
  assert.match(html, /<form action="\.\/login" method="post"/u, 'relative, so a prefix-stripping proxy keeps the mount')
  assert.match(html, /name="username"/u)
  assert.match(html, /name="password"[^>]*type="password"/u)
  assert.match(html, /<input type="hidden" name="next"/u)
  assert.match(html, /name="password"[^>]*autocomplete="current-password"/u)
  assert.equal(html.includes('<script'), false, 'a login page must work with scripts blocked')
  assert.match(html, /<a href="\.\/\?login=token">/u, 'the alternative sign-in link is relative, and names the root request the other plugin answers')
})

test('the response headers say the same thing the shipped anonymous page says', () => {
  assert.equal(PAGE_HEADERS['cache-control'], 'no-store')
  assert.equal(PAGE_HEADERS['x-content-type-options'], 'nosniff')
  assert.equal(PAGE_HEADERS['referrer-policy'], 'no-referrer')
  assert.equal(PAGE_HEADERS['content-security-policy'], PAGE_CSP)
  assert.match(PAGE_CSP, /form-action 'self'/u)
  assert.match(PAGE_CSP, /frame-ancestors 'none'/u)
  assert.match(PAGE_CSP, /default-src 'none'/u)
})

test('reader-controlled text cannot escape its context', () => {
  assert.equal(escapeHtml(`<img src=x onerror=alert(1)>"'&`), '&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;')
  const html = page({ next: 'a"><script>alert(1)</script', error: { code: 'denied', message: 'x <b>y</b>' } })
  assert.equal(html.includes('<script>alert'), false, 'the next value is attribute-escaped, not markup')
  assert.match(html, /value="a&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script/u)
  assert.equal(page({ language: 'zh' }).includes('<html lang="zh"'), true)
})

test('a failure earns localized copy, never the Host’s own English message', () => {
  const copy = {
    denied: 'That account and password do not match.',
    missing: 'Enter both the account and the password.',
    unavailable: 'This host could not check the password just now. Try again shortly.',
    locked: seconds => `Too many failed attempts for this account. Try again in ${String(seconds)} seconds.`,
  }
  assert.equal(pageErrorText(copy, { code: 'denied', message: 'That account and password do not match.' }), copy.denied)
  assert.equal(pageErrorText(copy, { code: 'bad-input', message: 'A password is required.' }), copy.missing)
  assert.equal(pageErrorText(copy, { code: 'storage-error', message: 'The plugin could not save' }), copy.unavailable)
  assert.equal(pageErrorText(copy, { code: 'internal', message: 'login: boom' }), copy.unavailable)
  assert.match(pageErrorText(copy, { code: 'locked', message: 'later', retryAfterSeconds: 7 }), /7 seconds/u)
  assert.match(pageErrorText(copy, { code: 'locked', message: 'later' }), /1 seconds/u, 'a wait is never shown as zero')
  assert.equal(page({ error: { code: 'storage-error', message: 'The stored login accounts are not in a format this version can read.' } }).includes('format this version'), false, 'a reader cannot fix the credential store from a form')
  assert.equal(page({ error: { code: 'internal', message: 'login: EACCES permission denied' } }).includes('EACCES'), false)
})

test('the Chinese page speaks Chinese in every state, including the locked notice', () => {
  const zh = page({ language: 'zh', error: { code: 'locked', message: 'later', retryAfterSeconds: 30 } })
  assert.match(zh, /该账号失败次数过多/u)
  assert.match(zh, /30 秒后重试/u)
  assert.match(zh, /type="password"/u)
  assert.equal(page({ language: 'zh', error: { code: 'denied', message: 'nope' } }).includes('账号或密码不正确'), true)
  assert.equal(page({ language: 'zh', accountsConfigured: false }).includes('还没有存储任何账号'), true)
})

test('a host with no account says so, and a plain HTTP listener says that too', () => {
  assert.match(page({ accountsConfigured: false }), /No account is stored/u)
  assert.match(page({ plainHttp: true }), /plain HTTP/u)
  assert.equal(page({ plainHttp: false }).includes('plain HTTP'), false)
  assert.equal(page({ otherMethods: false }).includes('launch token'), false, 'no link to a page nobody serves')
  assert.match(page({ signedOut: true }), /signed out/iu)
})

test('a named field is the field the page marks invalid', () => {
  const username = page({ error: { code: 'bad-input', message: 'A username is required.', field: 'username' } })
  assert.match(username, /id="username"[^>]*aria-invalid="true"/u)
  assert.equal(username.includes('id="password" aria-invalid'), false)
  const password = page({ error: { code: 'bad-input', message: 'A password is required.', field: 'password' } })
  assert.match(password, /id="password"[^>]*aria-invalid="true"/u)
})

test('the return path travels in the form, and only in the form', () => {
  const html = page({ next: 'session/12?tab=files' })
  assert.match(html, /name="next" value="session\/12\?tab=files"/u)
  assert.equal(html.includes('action="./login?next='), false, 'the action stays clean; the credential never rides a URL')
})

test('the page echoes what the host received, and never a credential', () => {
  const html = page({
    received: { host: '10.100.1.2:3080', origin: 'http://10.100.1.2:3080', secFetchSite: 'same-origin', listener: '10.100.1.2:3080', secure: false },
  })
  assert.match(html, /This host received: Host=10\.100\.1\.2:3080 · Origin=http:\/\/10\.100\.1\.2:3080 · Sec-Fetch-Site=same-origin · listening=10\.100\.1\.2:3080 \(http\)/u)
  assert.equal(/set-cookie/iu.test(html), false, 'the echo names headers, never a cookie value')
  assert.equal(html.includes('password='), false, 'and no submitted secret is echoed back')

  const minimal = page({ language: 'zh', received: { host: 'dsh.internal', secure: true } })
  assert.match(minimal, /主机收到：Host=dsh\.internal · listening=unknown \(https\)/u)
  assert.match(minimal, /<label for="password">密码</u, 'the echo sits below the form, not instead of it')
})

test('an empty host with the window open is a setup form, not an invitation to guess', () => {
  const html = page({ accountsConfigured: false, setupOpen: true })
  assert.match(html, /<title>Set the first account<\/title>/u)
  assert.match(html, /<h1 id="heading">Set the first account<\/h1>/u)
  assert.match(html, /data-mode="setup"/u)
  assert.match(html, /name="confirm"[^>]*type="password"/u)
  assert.match(html, /autocomplete="new-password"/u)
  assert.match(html, /Create account and sign in/u)
  assert.match(html, /holds the first account/u)
  assert.equal(html.includes('No account is stored'), false, 'the window explains itself instead of only reporting emptiness')
  assert.equal(pageMode({ accountsConfigured: false, setupOpen: true }), 'setup')
})

test('an empty host with the window closed is the plain page again, and says the host is empty', () => {
  const html = page({ accountsConfigured: false, setupOpen: false })
  assert.equal(html.includes('name="confirm"'), false)
  assert.match(html, /No account is stored/u)
  assert.match(html, /autocomplete="current-password"/u, 'a returning reader gets their password manager back')
  assert.equal(pageMode({ accountsConfigured: false, setupOpen: false }), 'sign-in')
  assert.equal(pageMode({ accountsConfigured: true, setupOpen: true }), 'sign-in', 'an account closes the window whatever the configuration says')
})

test('the way back to the token and pairing page is the root request that other plugin answers', () => {
  assert.equal(ALTERNATIVE_METHOD_PATH, './?login=token')
  assert.equal(page().includes(`<a href="${ALTERNATIVE_METHOD_PATH}">`), true)
  assert.equal(page({ otherMethods: false }).includes('<a href='), false, 'no link when nothing else is mounted')
})

test('a first-run answer is localized by code, like every other', () => {
  const copy = {
    mismatch: 'The two passwords do not match.',
    refused: 'This host does not accept self-service setup, and no account is stored yet.',
    closed: 'The first account was created by someone else just now. Sign in with it instead.',
    missing: 'Enter both the account and the password.',
  }
  assert.equal(pageErrorText(copy, { code: 'bad-input', message: 'The two passwords do not match.', field: 'confirm' }), copy.mismatch)
  assert.equal(pageErrorText(copy, { code: 'bad-input', message: 'A password is required.', field: 'password' }), copy.missing)
  assert.equal(pageErrorText(copy, { code: 'forbidden', message: 'Self-service setup is disabled on this host.' }), copy.refused)
  assert.equal(pageErrorText(copy, { code: 'conflict', message: 'The first account already exists.' }), copy.closed)

  const zh = page({ language: 'zh', accountsConfigured: false, setupOpen: true, error: { code: 'bad-input', message: 'mismatch', field: 'confirm' } })
  assert.match(zh, /两次输入的密码不一致/u)
  assert.match(zh, /设置第一个账号/u)
  assert.match(zh, /重复密码/u)
  assert.match(zh, /完成这个表单的人/u)
  assert.equal(page({ language: 'zh', error: { code: 'forbidden', message: 'refused' } }).includes('不开放自助设置'), true)
  assert.equal(page({ language: 'zh', error: { code: 'conflict', message: 'closed' } }).includes('刚刚由别人建立'), true)
})

test('the setup form keeps the reader’s path and its own mode when an answer comes back wrong', () => {
  const html = page({
    language: 'en',
    accountsConfigured: true,
    setupOpen: true,
    next: 'workspaces',
    error: { code: 'conflict', message: 'The first account already exists.' },
  })
  assert.match(html, /name="next" value="workspaces"/u)
  assert.equal(html.includes('name="confirm"'), false, 'the window closed under the reader, so the page closed it too')
  const stillEmpty = page({
    accountsConfigured: false,
    setupOpen: true,
    error: { code: 'bad-input', message: 'The two passwords do not match.', field: 'confirm' },
  })
  assert.equal(stillEmpty.includes('name="confirm"'), true, 'a host that is still empty keeps offering the setup form')
  assert.match(stillEmpty, /id="confirm"[^>]*aria-invalid="true"/u)
})
