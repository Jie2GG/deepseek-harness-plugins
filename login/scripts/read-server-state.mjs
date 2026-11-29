/**
 * Read back what the live host recorded, through the settings channel.
 *
 * This is the server side of a supervised test: the reader clicks 登录 in their own browser,
 * and this script — signing in as its own session — asks the host what it has seen. It answers
 * the question a screenshot cannot: was the reader's request refused on its address, and which
 * `Host`, `Origin`, and `Sec-Fetch-Site` did the host actually receive?
 */
const base = (process.argv[2] ?? 'http://10.100.1.2:3080').replace(/\/+$/u, '')
const username = process.argv[3] ?? 'admin'
const password = process.argv[4] ?? 'Adm1n-Login-2026'

/**
 * One request against a small cookie jar.
 * @param method - the HTTP method.
 * @param path - the request path.
 * @param options - headers, body, and the jar to carry.
 * @returns the answer, with the headers a reader checks.
 */
async function call(method, path, options = {}) {
  const headers = { accept: '*/*', origin: base, 'sec-fetch-site': 'same-origin', ...options.headers }
  if (options.jar?.length) headers.cookie = options.jar
  const response = await fetch(`${base}${path}`, { method, headers, redirect: 'manual', ...(options.body === undefined ? {} : { body: options.body }) })
  return {
    status: response.status,
    retryAfter: response.headers.get('retry-after') ?? '',
    setCookie: response.headers.getSetCookie(),
    body: await response.text().catch(() => ''),
  }
}

console.log(`reading ${base}\n`)

// The failure window belongs to the account, so a script that arrives straight after a burst
// of probes waits it out rather than reporting a refusal that is really a queue.
let answer = null
for (let attempt = 0; attempt < 4; attempt += 1) {
  const login = await call('POST', '/login', {
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}`,
  })
  if (login.status === 303) {
    answer = login
    break
  }
  if (login.status === 429) {
    const wait = Number(login.retryAfter || '5')
    console.log(`  sign-in queued: too many recent attempts on “${username}”, waiting ${String(wait)}s for the window to clear`)
    await new Promise(resolve => {
      setTimeout(resolve, (wait + 1) * 1000)
    })
    continue
  }
  console.log(`  sign-in answered ${String(login.status)} — the credentials on this host are not the ones this script holds`)
  console.log(`  body: ${login.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)}`)
  break
}
if (answer === null) process.exit(1)

const jar = answer.setCookie.map(line => line.split(';')[0]).join('; ')
const status = await call('POST', '/api/login/rpc', {
  jar,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ method: 'status' }),
})
const parsed = JSON.parse(status.body)
const result = parsed.result
console.log(`\nstatus ${String(status.status)}  accounts=${String(result.accounts)} sessions=${String(result.sessions)} secure=${String(result.cookieSecure)} authority=${result.authority} firstRunSetup=${String(result.firstRunSetup)}`)
console.log(`blocked accounts: ${result.blockedAccounts.length === 0 ? 'none' : result.blockedAccounts.map(row => `${row.username} (${String(row.retryAfterSeconds)}s)`).join(', ')}`)
console.log(`refused addresses (newest first, kept for this activation):`)
if (result.refusals.length === 0) console.log('  none — every request that reached the sign-in flow came from an accepted address')
for (const refusal of result.refusals) {
  console.log(`  ${refusal.at}  ${refusal.method} ${refusal.path}`)
  console.log(`     Host=${refusal.host}${refusal.origin === undefined ? '' : `  Origin=${refusal.origin}`}${refusal.secFetchSite === undefined ? '' : `  Sec-Fetch-Site=${refusal.secFetchSite}`}`)
  console.log(`     this listener answers: ${refusal.listener}`)
}
const list = await call('POST', '/api/login/rpc', { jar, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method: 'list' }) })
const rows = JSON.parse(list.body).result
console.log(`\nsessions live now: ${rows.sessions.map(row => `${row.id}/${row.username}${row.live ? '' : ' (idle)'}`).join(', ') || 'none'}`)
console.log(`accounts: ${rows.accounts.map(account => `${account.username} (password set ${account.updatedAt})`).join(', ')}`)
await call('GET', '/logout', { jar })
console.log(`\nsigned this reading session out; ${String(result.sessions)} other session(s) were left untouched`)
