/** The anonymous sign-in document: language, escaping, and which sentence a code earns. */
import assert from 'node:assert/strict'
import test from 'node:test'

import { PAGE_CSP, PAGE_HEADERS, escapeHtml, pageErrorText, pickLanguage, renderLoginPage } from '../lib/login-page.js'

/** The smallest set of options every case shares. */
function page(options = {}) {
  return renderLoginPage({
    language: 'en',
    accountsConfigured: true,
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
  assert.match(html, /rel="noopener|<a href="\.\/"/u, 'the alternative sign-in link is relative too')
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
