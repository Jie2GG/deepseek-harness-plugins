/**
 * Verify the first-run window on a host that stores no login account yet.
 *
 * This is the sequence the steady-state script cannot exercise: with the account list
 * empty, the sign-in page is a different document, and submitting it *creates* the
 * credential instead of checking one. Run it against a host whose `login/accounts`
 * record is absent, and it will leave that host holding exactly one account — the one it
 * just created — which is the state a real first run ends in.
 *
 *   node scripts/verify-first-run.mjs --base http://10.100.1.2:3080 --username admin --password <chosen>
 *
 * Every case carries an expected status; the script exits non-zero if any answer differs,
 * so a run that looks fine to the eye still fails a build.
 */
const argv = process.argv.slice(2)
const flag = (name, fallback) => {
  const at = argv.indexOf(`--${name}`)
  return at === -1 ? fallback : (argv[at + 1] ?? fallback)
}
const base = flag('base', 'http://10.100.1.2:3080')
const username = flag('username', 'admin')
const password = flag('password', 'Adm1n-Login-2026')
const confirm = flag('confirm', password)

const jar = new Map()
const results = []

/**
 * One request, keeping this script's single browser session.
 * @param method - the HTTP method.
 * @param path - the request path.
 * @param options - the case label, headers, and body.
 * @returns status, body, and the headers a reader checks.
 */
async function call(method, path, options) {
  const headers = { ...options.headers }
  // A probe that means "a visitor who holds nothing" must not carry this script's own
  // session, or the host answers it as a signed-in browser and the check proves the wrong
  // thing — which is how three of these expectations first read wrong.
  if (!options.anon && jar.size > 0) headers.cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
  const response = await fetch(`${base}${path}`, { method, headers, redirect: 'manual', ...(options.body === undefined ? {} : { body: options.body }) })
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(';')
    const at = pair.indexOf('=')
    const name = pair.slice(0, at).trim()
    const value = pair.slice(at + 1).trim()
    if (value === '') jar.delete(name)
    else jar.set(name, value)
  }
  const summary = {
    case: options.case,
    status: response.status,
    body: await response.text().catch(() => ''),
    location: response.headers.get('location') ?? '',
    setCookie: response.headers.getSetCookie(),
  }
  results.push(summary)
  return summary
}

/**
 * Report one case.
 * @param summary - the answer.
 * @param detail - what the body proves beyond the number.
 */
function show(summary, detail = '') {
  console.log(`${summary.case.padEnd(38, ' ')} ${String(summary.status).padStart(3)}  ${detail}`)
}

/**
 * The form body a browser would send.
 * @param fields - the name/value pairs.
 * @returns an urlencoded body.
 */
function form(fields) {
  return new URLSearchParams(fields).toString()
}

const html = { accept: 'text/html' }
const urlForm = { accept: 'text/html', 'content-type': 'application/x-www-form-urlencoded' }

/** The status each case must answer. */
const EXPECTED = new Map([
  ['GET / anonymous', 302],
  ['GET /login anonymous', 200],
  ['POST /login mismatch', 401],
  ['GET /login after mismatch', 200],
  ['POST /login first account', 303],
  ['GET / with the session', 200],
  ['GET /login once claimed', 200],
  ['POST /login re-run the triple', 303],
  ['rpc status', 200],
  ['rpc list', 200],
  ['GET /?login=token', 401],
  ['GET /?login=token signed in', 200],
  ['GET /?token=invalid', 401],
  ['GET /logout', 303],
])

console.log(`\nfirst-run verification against ${base}   account to create: ${username}\n`)

const root = await call('GET', '/', { case: 'GET / anonymous', headers: html })
show(root, `an outside visitor arriving at the root is sent to ${root.location || '(no redirect)'}`)

const setup = await call('GET', '/login', { case: 'GET /login anonymous', headers: html })
show(
  setup,
  `setup heading=${/Set the first account|设置第一个账号/u.test(setup.body)} confirm-field=${setup.body.includes('name="confirm"')} new-password=${setup.body.includes('autocomplete="new-password"')} states-the-stake=${/holds the first account|第一个账号的持有者/u.test(setup.body)} way-back=${setup.body.includes('<a href="./?login=token">')}`,
)

const mismatch = await call('POST', '/login', {
  case: 'POST /login mismatch',
  headers: urlForm,
  body: form({ username, password, confirm: `${confirm}-but-different` }),
})
show(mismatch, `the two halves must agree before anything is written; confirm flagged=${/id="confirm"[^>]*aria-invalid="true"/u.test(mismatch.body)}`)

const stillSetup = await call('GET', '/login', { case: 'GET /login after mismatch', headers: html })
show(stillSetup, `the window is still open because nothing was created=${stillSetup.body.includes('name="confirm"')}`)

const created = await call('POST', '/login', {
  case: 'POST /login first account',
  headers: urlForm,
  body: form({ username, password, confirm }),
})
show(created, `-> ${created.location || '(no redirect)'}; cookie minted=${created.setCookie.some(line => line.startsWith('dsh-login-'))}`)

const index = await call('GET', '/', { case: 'GET / with the session', headers: html })
show(index, `the application opened for the account that just claimed the host=${/__DSH_BOOT__|<base href/u.test(index.body)}`)

const claimed = await call('GET', '/login', { case: 'GET /login once claimed', headers: html, anon: true })
show(claimed, `the window closed behind itself: setup field gone=${!claimed.body.includes('name="confirm"')} and it is a sign-in page again=${/name="password"/u.test(claimed.body)}`)

const again = await call('POST', '/login', {
  case: 'POST /login re-run the triple',
  headers: urlForm,
  body: form({ username, password, confirm }),
  anon: true,
})
show(again, `-> ${again.location}: the same triple is now answered as a sign-in, and the count below shows nothing second was created`)

const status = await call('POST', '/api/login/rpc', {
  case: 'rpc status',
  headers: { accept: 'application/json', 'content-type': 'application/json' },
  body: JSON.stringify({ method: 'status' }),
})
let posture = {}
try {
  posture = JSON.parse(status.body).result ?? {}
} catch {
  posture = {}
}
show(status, `accounts=${String(posture.accounts)} firstRunSetup=${String(posture.firstRunSetup)} sessions=${String(posture.sessions)}`)

const list = await call('POST', '/api/login/rpc', {
  case: 'rpc list',
  headers: { accept: 'application/json', 'content-type': 'application/json' },
  body: JSON.stringify({ method: 'list' }),
})
let names = []
try {
  names = (JSON.parse(list.body).result?.accounts ?? []).map(account => account.username)
} catch {
  names = []
}
show(list, `stored accounts: ${names.join(', ') || '(none)'}; no digest or salt in the body=${!list.body.includes('"hash"') && !list.body.includes('"salt"')}`)

const wayBack = await call('GET', '/?login=token', { case: 'GET /?login=token', headers: html, anon: true })
show(wayBack, `title="${(wayBack.body.match(/<title>([^<]*)</u) ?? [])[1] ?? ''}" — asked without a session, so its owner still answers it`)
const wayBackSignedIn = await call('GET', '/?login=token', { case: 'GET /?login=token signed in', headers: html })
show(wayBackSignedIn, `title="${(wayBackSignedIn.body.match(/<title>([^<]*)</u) ?? [])[1] ?? ''}" — the same address opened by a signed-in browser is the application, which is the rule that was there before this plugin`)
const badToken = await call('GET', '/?token=not-a-real-token-xxxxxxxxxxxxxxxxxxxxxxx', { case: 'GET /?token=invalid', headers: html })
show(badToken, `"${badToken.body.trim().slice(0, 56)}" — the token middleware still owns that answer`)

const out = await call('GET', '/logout', { case: 'GET /logout', headers: html })
show(out, `-> ${out.location}`)

const ruled = results.filter(entry => EXPECTED.has(entry.case))
const misses = ruled.filter(entry => EXPECTED.get(entry.case) !== entry.status)
const unruled = results.filter(entry => !EXPECTED.has(entry.case))
console.log(`\nchecks with a rule: ${String(ruled.length)}   as expected: ${String(ruled.length - misses.length)}   wrong: ${String(misses.length)}   unruled: ${String(unruled.length)}`)
for (const miss of misses) console.log(`  MISMATCH ${miss.case}: ${String(miss.status)}, expected ${String(EXPECTED.get(miss.case))}`)
for (const other of unruled) console.log(`  no rule  ${other.case}: ${String(other.status)}`)
if (posture.accounts !== 1 || posture.firstRunSetup !== false) {
  console.log('  FINDING the window should read as closed with exactly one account stored')
}
process.exitCode = misses.length === 0 && unruled.length === 0 ? 0 : 1
