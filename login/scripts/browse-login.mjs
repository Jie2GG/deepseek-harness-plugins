/**
 * A miniature browser, because "did the login land on the home page?" is a question about a
 * *chain*: a 303 whose relative `Location` must be resolved against the request that earned
 * it, a `Set-Cookie` that must be kept from an intermediate hop, and only then the document
 * at the other end. A single `fetch` with `redirect: 'follow'` reports only the final
 * response and silently drops the cookies of the hops it followed, which is how an earlier
 * version of this check read a working login as a loop.
 *
 *   node scripts/browse-login.mjs [base] [username] [password]
 */
const base = (process.argv[2] ?? 'http://10.100.1.2:3080').replace(/\/+$/u, '')
const username = process.argv[3] ?? 'admin'
const password = process.argv[4] ?? 'Adm1n-Login-2026'
const maxHops = 10

/** One browsing context's cookie store, name to value. */
const store = new Map()

/**
 * The Cookie header this context would send.
 * @returns the joined header value, or an empty string when it holds nothing.
 */
function cookieHeader() {
  return [...store].map(([name, value]) => `${name}=${value}`).join('; ')
}

/**
 * Absorb every `Set-Cookie` line, keeping only the name and value.
 * @param response - the response that carried them.
 */
function absorb(response) {
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(';')
    const at = pair.indexOf('=')
    if (at === -1) continue
    const name = pair.slice(0, at).trim()
    const value = pair.slice(at + 1).trim()
    if (value === '') store.delete(name)
    else store.set(name, value)
  }
}

/**
 * Classify a document the way a reader would name it.
 * @param body - the HTML.
 * @returns a short, honest description of what is on screen.
 */
function identify(body) {
  if (body === '') return 'an empty answer'
  if (/<title>[^<]*Connect to this Host/u.test(body)) return 'the token-and-pairing page (another plugin’s document)'
  if (/data-mode="setup"/u.test(body)) return 'THE LOGIN PAGE — first-run setup form'
  if (/<title>[^<]*(Sign in|登录)/u.test(body)) return 'THE LOGIN PAGE — sign-in form'
  if (/not accepted by the host/u.test(body)) return 'the refused-address explanation'
  if (body.includes('__DSH_BOOT__')) return 'DSH HOME — the application shell, with its boot graph'
  // DSH serves the shell from the mount root; a path like /session/<id> is a client-side
  // route the static fallback answers 404 for — for a token session exactly as for a
  // password one, so this is the host's routing shape, not a property of the login.
  if (/^<!doctype|<title>/iu.test(body) === false && body.trim() === '') return 'an empty 404 (this host serves the shell from /, not from a deep route)'
  return 'something else'
}

/**
 * Walk one navigation the way a browser would, hop by hop.
 * @param start - the path to open.
 * @param options - method, headers, and body for the first request.
 * @returns the chain of hops and the final document.
 */
async function navigate(start, options = {}) {
  const chain = []
  let url = new URL(start, `${base}/`)
  let method = options.method ?? 'GET'
  let body = options.body
  let headers = { accept: 'text/html,*/*', ...(options.headers ?? {}) }
  for (let hop = 0; hop <= maxHops; hop += 1) {
    const cookie = cookieHeader()
    const response = await fetch(url, {
      method,
      headers: cookie === '' ? headers : { ...headers, cookie },
      redirect: 'manual',
      ...(body === undefined ? {} : { body }),
    })
    absorb(response)
    const location = response.headers.get('location')
    chain.push({
      hop,
      method,
      path: `${url.pathname}${url.search}`,
      status: response.status,
      location: location ?? '',
      cookies: [...store.keys()],
    })
    if (response.status >= 300 && response.status < 400 && location !== null && location !== '') {
      // A browser resolves a relative Location against the URL of the request that was
      // answered, and turns a 303 into a GET.
      url = new URL(location, url)
      method = 'GET'
      body = undefined
      headers = { accept: 'text/html,*/*' }
      continue
    }
    const text = await response.text().catch(() => '')
    return { chain, final: { path: `${url.pathname}${url.search}`, status: response.status, body: text } }
  }
  return { chain, final: { path: `${url.pathname}${url.search}`, status: 0, body: '' }, loop: true }
}

/**
 * Print the chain and its landing.
 * @param label - what the reader did.
 * @param answer - the walk to report.
 */
function report(label, answer) {
  console.log(`\n${label}`)
  for (const hop of answer.chain) {
    console.log(`  ${String(hop.hop)}. ${hop.method.padEnd(4, ' ')} ${hop.path.padEnd(42, ' ')} ${String(hop.status).padStart(3)}${hop.location === '' ? '' : ` → ${hop.location}`}  cookies: ${hop.cookies.join(',') || '-'}`)
  }
  console.log(`  landing: ${answer.final.path} ${String(answer.final.status)}  ${identify(answer.final.body)}${answer.loop ? '  ⚠ redirect limit hit' : ''}`)
}

console.log(`browsing ${base}; every hop resolves Location the way a browser does and keeps Set-Cookie`)

// 1. Cold visit to the root: the reader should be taken to the sign-in page.
report('1. open / with nothing held', await navigate('/'))

// 2. The form submit: the chain must end on the application, not back on the form.
store.clear()
const submit = await navigate('/login', {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate' },
  body: `username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}`,
})
report('2. submit the sign-in form', submit)

// 3. A deep link the reader was bounced from: they should land back on that link.
store.clear()
const bounced = await navigate('/session/0123456789abcdef')
report('3. open a deep link with nothing held', bounced)
// The *first* hop is the one that carried the bounce's Location; the last hop is the login
// page itself and answers 200 with no Location. Reading the wrong hop is how an earlier run
// of this check threw away the `next` the host had just handed over.
const bounceLocation = bounced.chain[0]?.location ?? ''
const climbed = /^(\.\.\/)+login\?next=/u.test(bounceLocation) || bounceLocation === 'login' || /^\.\.\/login/u.test(bounceLocation)
console.log(`  bounce Location: ${bounceLocation || '(none)'}  climbs to this mount’s login page: ${String(climbed)}`)
const next = decodeURIComponent(bounceLocation.replace(/^.*login\?next=/u, ''))
const resumed = await navigate(`/login?next=${encodeURIComponent(decodeURIComponent(next))}`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, 'sec-fetch-site': 'same-origin' },
  body: `username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&next=${encodeURIComponent(next)}`,
})
report('4. sign in from that bounce — the deep link should come back', resumed)

// 5. The already-signed-in reader who opens the form again is sent on, not re-asked.
report('5. open /login while still signed in', await navigate('/login'))

// 6. Signing out: the reader is left where they can start again, not in a loop.
const signedOut = await navigate('/logout')
report('6. sign out', signedOut)
report('7. open / after signing out', await navigate('/'))
