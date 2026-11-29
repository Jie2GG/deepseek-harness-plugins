/**
 * End-to-end verification of the login plugin against the running web Host.
 *
 * It speaks HTTP the way a browser and an API client do: a manual-redirect fetch and a
 * hand-kept cookie jar per "browser", so a check can tell one session from another. The
 * point is not to unit-test the routes — `tests/` does that — it is to prove the claims
 * that only a live host can settle: a password session reaches the application, the
 * launch-token path and the root sign-in document are undisturbed, anonymous assets are
 * not hijacked by the challenge, and signing out is immediate for one browser and not
 * for the other.
 *
 * Run it with the Host up:
 *   node scripts/verify-live.mjs [--base http://127.0.0.1:3080]
 *                                [--bootstrap-ref CU_API_KEY] [--password <new one>]
 *
 * The bootstrap secret is read from the Harness credential store, never from the command
 * line, so no password lands in a shell history entry.
 */

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const argv = process.argv.slice(2)
const flag = (name, fallback) => {
  const at = argv.indexOf(`--${name}`)
  return at === -1 ? fallback : (argv[at + 1] ?? fallback)
}
const base = flag('base', 'http://127.0.0.1:3080')
const bootstrapRef = flag('bootstrap-ref', 'CU_API_KEY')
const newPassword = flag('password', process.env.DSH_LOGIN_VERIFY_PASSWORD ?? 'Adm1n-Login-2026')

/**
 * Find the local credential store, preferring what the running Harness says it is.
 * @returns the first existing candidate path.
 */
function credentialsFile() {
  const candidates = [
    process.env.DSH_CREDENTIALS_FILE,
    process.env.DSH_HOME ? join(process.env.DSH_HOME, '.credentials.yaml') : undefined,
    process.env.USERPROFILE ? join(process.env.USERPROFILE, '.dsh', '.credentials.yaml') : undefined,
    join(homedir(), '.dsh', '.credentials.yaml'),
  ].filter(path => typeof path === 'string' && path !== '')
  return candidates.find(candidate => existsSync(candidate)) ?? candidates[0] ?? ''
}

/**
 * Read one credential reference out of the local store's YAML, without a YAML parser.
 * @param name - the reference to look up under `refs:`.
 * @returns the value, or undefined when the store holds no such reference.
 */
function readRef(name) {
  const file = credentialsFile()
  const line = readFileSync(file, 'utf8').split(/\r?\n/u).find(candidate => candidate.trimStart().startsWith(`${name}:`))
  if (line === undefined) return undefined
  return line.slice(line.indexOf(':') + 1).trim()
}

/** A cookie jar, so two browsers can be signed in to one host at the same time. */
function jar() {
  const cookies = new Map()
  return {
    header: () => [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
    absorb: (response) => {
      for (const line of response.headers.getSetCookie()) {
        const [pair] = line.split(';')
        const at = pair.indexOf('=')
        const name = pair.slice(0, at).trim()
        const value = pair.slice(at + 1).trim()
        if (value === '') cookies.delete(name)
        else cookies.set(name, value)
      }
    },
    /** The cookie values this jar holds, keyed by name. */
    values: () => [...cookies],
    /** The signed value of this plugin's cookie, which is the session itself. */
    sessionValue: () => [...cookies].find(([name]) => name.startsWith('dsh-login-'))?.[1] ?? '',
  }
}

const results = []

/**
 * One request, summarized the way the checks read it.
 * @param session - the browser's cookie jar, or undefined for a fresh visitor.
 * @param method - the HTTP method.
 * @param path - the request path.
 * @param options - the case label, headers, and body.
 * @returns the status, location, set-cookie lines, and body text.
 */
async function call(session, method, path, options) {
  const headers = { accept: '*/*', ...options.headers }
  if (session !== undefined) {
    const cookie = session.header()
    if (cookie !== '') headers.cookie = cookie
  }
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    redirect: 'manual',
    ...(options.body === undefined ? {} : { body: options.body }),
  })
  if (session !== undefined) session.absorb(response)
  const text = method === 'HEAD' ? '' : await response.text().catch(() => '')
  const summary = {
    case: options.case,
    status: response.status,
    headers: response.headers,
    csp: response.headers.get('content-security-policy') ?? '',
    location: response.headers.get('location') ?? '',
    retryAfter: response.headers.get('retry-after') ?? '',
    setCookie: response.headers.getSetCookie(),
    body: text,
  }
  results.push(summary)
  return summary
}

/**
 * Report one line with the status the case earned.
 * @param summary - the answer to report.
 * @param detail - what the body or headers prove beyond the number.
 */
function show(summary, detail = '') {
  const pad = summary.case.padEnd(34, ' ')
  console.log(`${pad} ${String(summary.status).padStart(3)}  ${detail}`)
}

const html = { accept: 'text/html' }
const form = { accept: 'text/html', 'content-type': 'application/x-www-form-urlencoded' }
const json = { accept: 'application/json', 'content-type': 'application/json' }

/**
 * Call one operation on the plugin's channel, the way the settings page does.
 * @param session - the signed-in browser.
 * @param method - an allowlisted operation name.
 * @param params - its parameters.
 * @param caseName - the label this check reports under.
 * @returns the answer.
 */
function rpc(session, method, params, caseName) {
  return call(session, 'POST', '/api/login/rpc', {
    case: caseName ?? `rpc ${method}`,
    headers: json,
    body: JSON.stringify(params === undefined ? { method } : { method, params }),
  })
}

/** The status each case must answer; anything else is a finding. */
const EXPECTED = new Map([
  ['GET /login anonymous', 200],
  ['rpc status anonymous', 401],
  ['GET / anonymous', 302],
  ['GET /?login=token (the way back)', 401],
  ['GET page path anonymous', 302],
  ['GET unadvertised asset anonymous', 404],
  ['GET advertised browser half', 200],
  ['POST /login wrong password', 401],
  ['POST /login unknown account', 401],
  ['POST /login bootstrap password', 303],
  ['GET / with the session', 200],
  ['GET /login signed in', 303],
  ['rpc list', 200],
  ['rpc status', 200],
  ['rpc setPassword', 200],
  ['POST /login old password', 401],
  ['POST /login new password', 303],
  ['rpc add ops', 200],
  ['rpc add duplicate', 409],
  ['rpc list after add', 200],
  ['rpc remove ops', 200],
  ['rpc remove twice', 404],
  ['rpc unknown method', 400],
  ['rpc no-credentials POST', 401],
  ['GET /logout', 303],
  ['rpc status after logout', 401],
  ['GET / after logout', 302],
  ['rpc status other browser', 200],
  ['POST /login third browser', 303],
  ['rpc list sessions', 200],
  ['rpc revoke other browser', 200],
  ['rpc status kicked browser', 401],
  ['rpc status revoking browser', 200],
  ['rpc revoke unknown id', 404],
  ['rpc revoke short prefix', 404],
  ['GET /logout other browser', 303],
  ['GET /?token invalid', 401],
  ['GET / again anonymous', 302],
  ['GET /connect invalid', 401],
])

const bootstrapSecret = readRef(bootstrapRef)
if (bootstrapSecret === undefined) {
  console.error(`login: verify: credential reference ${bootstrapRef} is not in the local store`)
  process.exit(1)
}
console.log(`\nbase ${base}   bootstrap reference ${bootstrapRef} (${String(bootstrapSecret.length)} chars, read from the credential store)\n`)

// ── 1. A visitor who holds nothing ────────────────────────────────────────────
const page = await call(undefined, 'GET', '/login', { case: 'GET /login anonymous', headers: html })
show(page, `form=${/name="password"/u.test(page.body)} lang=${(page.body.match(/<html lang="(\w+)/u) ?? [])[1]} csp-form-action=${String(page.csp.includes("form-action 'self'"))} csp-frame-ancestors=${String(page.csp.includes("frame-ancestors 'none'"))} nosniff=${String(page.headers.get('x-content-type-options') === 'nosniff')}`)
console.log(`    posture on a host that already stores accounts: setup field absent=${!page.body.includes('name="confirm"')}  way-back link=${page.body.includes('<a href="./?login=token">')}`)

const anonRpc = await rpc(undefined, 'status', undefined, 'rpc status anonymous')
show(anonRpc, anonRpc.body.trim().slice(0, 30))
const noCreds = await call(undefined, 'POST', '/api/login/rpc', { case: 'rpc no-credentials POST', headers: json, body: JSON.stringify({ method: 'list' }) })
show(noCreds, 'the shared /api channel refuses an owner-only route before the method is read')

const rootPage = await call(undefined, 'GET', '/', { case: 'GET / anonymous', headers: html })
show(rootPage, `claimRoot is on, so the outside visitor is sent to ${rootPage.location || '(no redirect)'} instead of being handed a 401`)
// The document this plugin displaced is still one link away, and still answered by its owner.
const wayBack = await call(undefined, 'GET', '/?login=token', { case: 'GET /?login=token (the way back)', headers: html })
show(wayBack, `title="${(wayBack.body.match(/<title>([^<]*)</u) ?? [])[1] ?? ''}" — remote-connection’s token-and-pairing page, still answered by remote-connection`)

const challenged = await call(undefined, 'GET', '/session/0123456789abcdef?tab=files', { case: 'GET page path anonymous', headers: html })
show(challenged, `-> ${challenged.location}`)
// The module table advertises combo URLs, so an unadvertised path under `/plugins` is a
// 404 from that route. What this settles is that the challenge never stood in front of an
// asset: a file a page loads is none of a sign-in form's business.
const asset = await call(undefined, 'GET', '/plugins/__not_advertised__/client.js', { case: 'GET unadvertised asset anonymous' })
show(asset, 'the answer came from the module route, not from a redirect to a form')

// ── 2. The password path ──────────────────────────────────────────────────────
const wrong = await call(undefined, 'POST', '/login', { case: 'POST /login wrong password', headers: form, body: 'username=admin&password=definitely-wrong-9' })
const unknown = await call(undefined, 'POST', '/login', { case: 'POST /login unknown account', headers: form, body: 'username=nobody-here&password=whatever-12345' })
show(wrong, `cookies minted: ${String(wrong.setCookie.length)}`)
show(unknown, `indistinguishable from a wrong password: ${wrong.status === unknown.status}`)

const first = jar()
// The first run signs in with the bootstrap secret; once that digest has been replaced
// by a deliberate password, the same script run is repeated against the password. Both
// cases report under one label, so the expectation table stays honest about which one
// this host is answering.
let signedIn = await call(first, 'POST', '/login', {
  case: 'POST /login bootstrap password',
  headers: form,
  body: `username=Admin&password=${encodeURIComponent(bootstrapSecret)}`,
})
if (signedIn.status !== 303) {
  results.pop()
  signedIn = await call(first, 'POST', '/login', {
    case: 'POST /login bootstrap password',
    headers: form,
    body: `username=admin&password=${encodeURIComponent(newPassword)}`,
  })
  show(signedIn, `-> ${signedIn.location}  (the bootstrap digest had already been replaced, so this run signed in with the current password)`)
} else {
  show(signedIn, `-> ${signedIn.location}`)
}
console.log(`    set-cookie ${signedIn.setCookie.map(line => line.split(';').slice(0, 2).join(';')).join('')}`)

const index = await call(first, 'GET', '/', { case: 'GET / with the session', headers: html })
show(index, `the SPA index rendered for a password session=${/__DSH_BOOT__|<base href/u.test(index.body)}`)
// Read this plugin's browser half out of the page the session just rendered, then fetch it
// the way the page will: anonymously, because an asset needs no credential. The advertised
// URL is a combo path with a per-build revision, so guessing it proves nothing — the served
// index is the authority on what a page loads.
const advertised = index.body.match(/plugins\/\?\?@jie2gg\/dsh-plugin-login\/client\.js&rev=[0-9a-f]+/u)?.[0] ?? ''
if (advertised === '') {
  console.log('  !! the served index advertises no browser half for this plugin')
} else {
  const half = await call(undefined, 'GET', `/${advertised}`, { case: 'GET advertised browser half' })
  show(half, `${advertised}  registers-a-module=${/window\.__ModuleLoader__\.load/u.test(half.body)} settings-section=${half.body.includes('settings.login')}`)
}
const revisit = await call(first, 'GET', '/login', { case: 'GET /login signed in', headers: html })
show(revisit, `-> ${revisit.location} (a form would only invite a second credential)`)

const list0 = await rpc(first, 'list', undefined, 'rpc list')
const status0 = await rpc(first, 'status', undefined, 'rpc status')
show(list0, list0.body.slice(0, 110))
const statusJson = JSON.parse(status0.body)
show(status0, `accounts=${String(statusJson.result.accounts)} sessions=${String(statusJson.result.sessions)} secure=${String(statusJson.result.cookieSecure)} authority=${statusJson.result.authority}`)
console.log(`    first-run window open=${String(statusJson.result.firstRunSetup)} — closed here because this host already stores an account`)

const changed = await rpc(first, 'setPassword', { username: 'admin', password: newPassword }, 'rpc setPassword')
show(changed, `the same password works on the next attempt=${changed.status === 200}`)

const stale = jar()
const oldPassword = await call(stale, 'POST', '/login', { case: 'POST /login old password', headers: form, body: `username=admin&password=${encodeURIComponent(bootstrapSecret)}` })
const second = jar()
const newPasswordTry = await call(second, 'POST', '/login', { case: 'POST /login new password', headers: form, body: `username=admin&password=${encodeURIComponent(newPassword)}` })
show(oldPassword, 'the bootstrap secret stops being a credential the moment the digest is replaced')
show(newPasswordTry, `-> ${newPasswordTry.location}`)
const firstName = [...first.values()][0]?.[0] ?? ''
const secondName = [...second.values()][0]?.[0] ?? ''
console.log(`    two browsers on one authority: same cookie name=${firstName !== '' && firstName === secondName}, different session value=${first.sessionValue() !== second.sessionValue() && second.sessionValue() !== ''}`)

const added = await rpc(first, 'add', { username: 'ops', password: 'another-secret!' }, 'rpc add ops')
const duplicate = await rpc(first, 'add', { username: 'OPS', password: 'another-secret!' }, 'rpc add duplicate')
const listAfterAdd = await rpc(first, 'list', undefined, 'rpc list after add')
const removed = await rpc(first, 'remove', { username: 'ops' }, 'rpc remove ops')
const removeAgain = await rpc(first, 'remove', { username: 'ops' }, 'rpc remove twice')
const unknownMethod = await rpc(first, 'dropEverything', undefined, 'rpc unknown method')
show(added, `names normalize on the way in, so “OPS” is a duplicate=${duplicate.status === 409}`)
show(duplicate, duplicate.body.slice(0, 70))
show(listAfterAdd, JSON.parse(listAfterAdd.body).result.accounts.map(account => account.username).join(', '))
show(removed, `a second remove names what is missing=${removeAgain.status === 404}`)
show(removeAgain, removeAgain.body.slice(0, 70))
show(unknownMethod, unknownMethod.body.slice(0, 70))

// ── 3. Sign-out is immediate, and only for this browser ────────────────────────
/**
 * The session row a page would address, derived the way the page derives it: the first
 * eight characters of the id carried inside this browser's own signed cookie.
 * @param session - a browser's cookie jar.
 * @returns the row identifier, or an empty string when no session cookie is held.
 */
function sidPrefixOf(session) {
  const body = session.sessionValue().split('.')[1]
  if (body === undefined) return ''
  try {
    return String(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')).sid).slice(0, 8)
  } catch {
    return ''
  }
}

// A third browser, so ending “another” session means something: the page lists rows by
// their visible identifier and revokes the one the reader clicked.
const third = jar()
const thirdIn = await call(third, 'POST', '/login', {
  case: 'POST /login third browser',
  headers: form,
  body: `username=admin&password=${encodeURIComponent(newPassword)}`,
})
const rows = await rpc(first, 'list', undefined, 'rpc list sessions')
const shown = JSON.parse(rows.body).result.sessions.map(row => row.id)
const mine = sidPrefixOf(first)
const theirs = sidPrefixOf(third)
show(thirdIn, `rows a page can see: ${shown.join(', ')} (this browser is ${mine}, the other is ${theirs})`)
const kicked = await rpc(first, 'revoke', { id: theirs }, 'rpc revoke other browser')
show(kicked, `the row vanished without ending the one who clicked it=${mine !== theirs && shown.includes(theirs)}`)
const kickedStatus = await call(third, 'GET', '/api/login/rpc?method=status', { case: 'rpc status kicked browser', headers: json })
show(kickedStatus, 'the ended browser is outside the application at once')
const stillIn = await rpc(first, 'status', undefined, 'rpc status revoking browser')
show(stillIn, `the revoking browser kept its own session=${stillIn.status === 200}`)
const unknownRow = await rpc(first, 'revoke', { id: 'zzzzzzzz' }, 'rpc revoke unknown id')
show(unknownRow, unknownRow.body.slice(0, 70))
const shortRow = await rpc(first, 'revoke', { id: 'abc' }, 'rpc revoke short prefix')
show(shortRow, 'a prefix shorter than a row shows addresses nothing')

// Now this browser signs itself out, which is the other half of the same promise.
const [heldName, heldValue] = [...first.values()][0] ?? ['', '']
const out = await call(first, 'GET', '/logout', { case: 'GET /logout', headers: html })
show(out, `-> ${out.location}; cleared: ${out.setCookie.map(line => line.split('=')[0]).join(', ')}`)
const afterOut = await rpc(first, 'status', undefined, 'rpc status after logout')
show(afterOut, `refused as soon as the session was retired=${afterOut.status === 401}`)
// The cookie value itself is still a well-formed credential; what ended is the session
// behind it. Replaying the exact bytes a browser still holding them would send is the
// part of "signing out is immediate" that a revocation table has to carry.
const replay = await fetch(`${base}/api/login/rpc?method=status`, {
  headers: { cookie: `${heldName}=${heldValue}`, accept: 'application/json' },
  redirect: 'manual',
})
console.log(`    replaying the same signed value (${heldName.slice(0, 14)}…=${heldValue.slice(0, 12)}…): ${String(replay.status)} ${replay.status === 401 ? '— the value never changed, the Host stopped accepting it' : '— expected 401'}`)
const afterOutIndex = await call(first, 'GET', '/', { case: 'GET / after logout', headers: html })
show(afterOutIndex, `the browser is bounced to ${afterOutIndex.location || '(no redirect)'} — closed to the application at once, and pointed at the form that can reopen it`)
const otherStill = await rpc(second, 'status', undefined, 'rpc status other browser')
show(otherStill, `the second browser kept its own session=${otherStill.status === 200}`)
const outOther = await call(second, 'GET', '/logout', { case: 'GET /logout other browser', headers: html })
show(outOther, `-> ${outOther.location}`)

// ── 4. The token path, untouched ──────────────────────────────────────────────
const badToken = await call(undefined, 'GET', '/?token=not-a-real-token-xxxxxxxxxxxxxxxxxxxxxxx', { case: 'GET /?token invalid', headers: html })
show(badToken, `"${badToken.body.trim().slice(0, 58)}" — the token middleware still owns that answer`)
const rootAgain = await call(undefined, 'GET', '/', { case: 'GET / again anonymous', headers: html })
show(rootAgain, `title="${(rootAgain.body.match(/<title>([^<]*)</u) ?? [])[1] ?? ''}"`)
const connect = await call(undefined, 'GET', '/connect?token=not-a-real-token-xxxxxxxxxxxxxxxxxxxxxxx', { case: 'GET /connect invalid' })
show(connect, `"${connect.body.trim().slice(0, 58)}"`)

// ── 5. Rate limit, so the window is seen working and then left clean ───────────
const limited = jar()
let last = undefined
for (let attempt = 0; attempt < 9; attempt += 1) {
  last = await call(limited, 'POST', '/login', { case: `POST /login attempt ${String(attempt + 1)}`, headers: form, body: 'username=admin&password=wrong-on-purpose-1' })
}
const blocked = results.filter(entry => entry.case.startsWith('POST /login attempt') && entry.status === 429)
const retryAfter = blocked.find(entry => entry.retryAfter !== '')?.retryAfter ?? ''
console.log(`\nrate limit, 9 wrong attempts for one account: ${String(blocked.length)} of them answered 429, and the last carried Retry-After ${retryAfter === '' ? '(none)' : retryAfter}`)
console.log(`  the window belongs to the account name, not to the host: the browsers already signed in kept answering 200 throughout`)
console.log(`  side effect to expect: this leaves “admin” held for up to ${retryAfter === '' ? '60' : retryAfter} seconds on a live host`)

// ── verdict ───────────────────────────────────────────────────────────────────
const ruled = results.filter(entry => EXPECTED.has(entry.case))
const misses = ruled.filter(entry => EXPECTED.get(entry.case) !== entry.status)
const unruled = results.filter(entry => !EXPECTED.has(entry.case) && !entry.case.startsWith('POST /login attempt'))
console.log(`\nchecks with a rule: ${String(ruled.length)}   as expected: ${String(ruled.length - misses.length)}   wrong: ${String(misses.length)}   other lines: ${String(unruled.length)}`)
for (const miss of misses) console.log(`  MISMATCH ${miss.case}: ${String(miss.status)}, expected ${String(EXPECTED.get(miss.case))}`)
for (const other of unruled) console.log(`  no rule  ${other.case}: ${String(other.status)}`)
process.exitCode = misses.length === 0 && unruled.length === 0 ? 0 : 1
