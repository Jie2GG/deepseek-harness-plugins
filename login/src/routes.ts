/**
 * The HTTP this plugin owns: the anonymous sign-in routes, the sign-out route, the
 * page-shaped challenge in front of the application, and its advertised entry.
 *
 * Three rules shape this module, and each one exists because a login page can be
 * subverted in exactly that way.
 *
 * 1. **Every path this module emits is relative.** Behind a prefix-stripping proxy
 *    the Host sees `/login` while the browser believes it is at `/ui/login`, so a
 *    `Location` of `/login` would leave the mount behind. The form action, the
 *    redirect targets, and the links are all written against the document's own
 *    directory, which is the mount.
 * 2. **`next` is a path, never a URL.** A reader controls it, and an unchecked
 *    `Location` is an open redirect that hands a freshly signed-in browser to someone
 *    else's host. Only a relative path of ordinary characters survives; `//evil.example`
 *    and `https://evil.example` both fall back to the application root.
 * 3. **A success is a 303 to a clean URL.** The credential travels in a response
 *    header, never in a query string, so no bookmark, log line, or `Referer` ever
 *    holds this plugin's session value.
 *
 * One route owns `/login` for both methods, because the webserver's route table
 * treats a path as a composition-level contract and refuses a second registration of
 * the same one.
 *
 * @module @jie2gg/dsh-plugin-login/routes
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { PeerAdmission, PeerScope } from '@deepseek-ai/dsh-client-connection'
import type { WebEntryUrl } from '@deepseek-ai/dsh-host-webserver'
import { COOKIE_PREFIX, cookieName, expireCookieHeader, requestAuthority, sessionCookieHeader, signSessionCookie } from './cookie.ts'
import { LoginError } from './types.ts'
import type { LoginFailure, LoginRefusal } from './types.ts'
import type { AccountStore } from './store.ts'
import type { SessionTable } from './sessions.ts'
import type { FailureWindow, Pacer } from './limiter.ts'
import { PAGE_HEADERS, pickLanguage, renderLoginPage } from './login-page.ts'
import { renderRefusalPage } from './login-page.ts'
import type { LoginConfig } from './config.ts'

/** The cookie-name prefix the default Token provider mints, so sign-out can name it. */
const TOKEN_COOKIE_PREFIX = 'dsh-auth-'

/** The whole form budget for one sign-in attempt. */
const MAX_FORM_BYTES = 64 * 1024

/**
 * What a redirect sends: every header the document sends, minus a content type.
 *
 * A 303 and a 302 answer with a location and no body, so promising `text/html`
 * would describe a document that never arrives. The cache, referrer, sniffing, and
 * content-security decisions still belong on the answer.
 */
const REDIRECT_HEADERS: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(Object.entries(PAGE_HEADERS).filter(([name]) => name !== 'content-type')),
)

/** What the routes need from the plugin scope. */
export interface LoginRouteDeps {
  /** Tuned behavior of this activation. */
  config: LoginConfig
  /** Where the accounts are. */
  store: AccountStore
  /** Which sessions are live. */
  sessions: SessionTable
  /** Who is currently held out. */
  limiter: FailureWindow
  /** How fast one account may try. */
  pacer: Pacer
  /** This activation's cookie-signing key. */
  secret: Buffer
  /** Whether the receiving listener serves TLS; only that decides the cookie's audience and `Secure` flag. */
  secure: () => boolean
  /** Credential-only admission across every registered provider, which is how "already signed in?" is answered. */
  authenticate: (request: IncomingMessage) => PeerAdmission
  /**
   * Full admission — the source fence first, then the provider chain.
   *
   * The challenge asks *this* question rather than the credential-only one, because a
   * request the fence will refuse has no business being redirected to a sign-in form: the
   * form's own route is refused too, and the reader is left holding a one-word `forbidden`
   * with nothing about their password in it. Asking the fence first is what lets the answer
   * name the address the host accepts.
   */
  admit: (request: IncomingMessage) => PeerAdmission
  /**
   * The authority this listener answers, spelled as a reader would type it, or `null`
   * when the bind has no URL form (a non-loopback zoned address).
   */
  listenerOrigin: () => string | null
  /**
   * Ask, in process, what this host would serve at a path for the given Peer.
   *
   * The webserver answers this without a cookie, a `Host` check, or a network hop, which
   * makes it the honest way to learn whether a landing target exists at all: this host
   * serves the application shell from the mount root and answers a client-side route such
   * as `/session/<id>` with a bare 404 even for a fully signed-in browser. A composition
   * that carries no reader simply keeps the path the reader asked for.
   */
  readResource?: (request: Request, peer: PeerScope) => Promise<Response>
  /** Whether another sign-in method is reachable at the root, which decides the page's alternative link. */
  otherMethodsAtRoot: () => boolean
  /**
   * Report one fact worth keeping in the Host log, used for the moment an empty host
   * gains its first account. Optional: a composition that carries no logger still signs
   * people in.
   * @param message - the line to record.
   */
  log?: (message: string) => void
  /**
   * Report an address the source fence refused, so the settings page can show what the Host
   * actually saw. Called with the headers as received — never with a credential.
   */
  refused?: (event: LoginRefusal) => void
}

/**
 * Read one request header.
 * @param request - the incoming request.
 * @param name - the lowercase header name.
 * @returns the joined value, or `undefined`.
 */
function header(request: IncomingMessage, name: string): string | undefined {
  const value = request.headers[name]
  if (value === undefined) return undefined
  return Array.isArray(value) ? value.join(', ') : value
}

/**
 * What this Host saw of a request, spelled the way a reader needs to see it.
 * @param request - the incoming request.
 * @param deps - the plugin's facts, for the listener's own address and scheme.
 * @returns the echo the login page renders in one quiet line.
 */
function receivedBy(request: IncomingMessage, deps: LoginRouteDeps) {
  const origin = header(request, 'origin')
  const secFetchSite = header(request, 'sec-fetch-site')
  const listener = deps.listenerOrigin()
  return {
    host: header(request, 'host') ?? '',
    ...(origin === undefined ? {} : { origin }),
    ...(secFetchSite === undefined ? {} : { secFetchSite }),
    // A bind with no URL form is stated by its absence, which the page reads as "unknown".
    ...(listener === null ? {} : { listener }),
    secure: deps.secure(),
  }
}

/**
 * Decide whether a submitted `next` may become a redirect target.
 *
 * Accepted: a relative path of ordinary characters, optionally with a query.
 * Refused, in favor of the application root: anything absolute-looking (`//host`,
 * `http://host`, `\host`), anything with an empty or dot segment, anything carrying a
 * character an authority could hide in, and anything longer than 512 characters.
 * @param raw - the value the form or the query supplied, if any.
 * @returns the safe relative form without its leading slash; empty means the root.
 */
export function safeNext(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const value = raw.trim()
  if (value === '' || value === '/' || value.length > 512) return ''
  const parts = value.split('?')
  const path = parts[0] as string
  if (parts.length > 2 || path === '') return ''
  if (!/^[A-Za-z0-9][A-Za-z0-9._~!$&'()*+,;=:@/-]*$/u.test(path)) return ''
  if (path.split('/').some(segment => segment === '' || segment === '.' || segment === '..')) return ''
  if (parts.length === 2) {
    const query = parts[1] as string
    if (!/^[A-Za-z0-9._~!$&'()*+,;=:@/?[\]-]*$/u.test(query)) return ''
    return `${path}?${query}`
  }
  return path
}

/**
 * Turn a sanitized `next` into a redirect target beside this document.
 * @param next - the relative path {@link safeNext} accepted, or empty.
 * @returns the `Location` value.
 */
export function nextTarget(next: string): string {
  return next === '' ? './' : `./${next}`
}

/**
 * The climb from an app-visible path back to the mount root, as a relative URL.
 *
 * A `Location` is resolved by the browser against the URL of the request that was
 * answered, not against the mount. So a redirect spelled `./login` from a deep path like
 * `/session/01HQ…` lands on `/session/login`: the reader never sees the sign-in page, and
 * because that answer is itself a page path the challenge redirects again, the browser
 * spins until it gives up on too many redirects. Climbing one `../` per path segment the
 * Host was asked for is what makes the answer mean the mount root — and it stays correct
 * behind a prefix-stripping proxy, because the proxy's own prefix is not part of those
 * segments, so the climb leaves it exactly where the browser put it.
 * @param pathname - the path as the Host sees it, mount prefix already removed.
 * @returns a relative prefix that ends at the mount root; empty for the root itself.
 */
export function upToMount(pathname: string): string {
  const segments = pathname.split('/').filter(segment => segment !== '').length
  return '../'.repeat(segments)
}

/**
 * The login page's address, spelled so a browser lands on it from any depth.
 * @param pathname - the path the reader was actually asking for.
 * @returns the relative Location prefix plus `login`.
 */
export function loginTarget(pathname: string): string {
  return `${upToMount(pathname)}login`
}

/**
 * Choose where a signed-in browser actually goes.
 *
 * A reader bounced from `/session/01HQ…` reasonably expects to come back there, and the
 * redirect would take them there — except that this host serves the application shell from
 * the mount root and answers a client-side route with a bare 404, for a token session
 * exactly as for a password one. Landing a *successful* login on that 404 reads precisely
 * like the login having failed. So a carried path is honoured only when the host really
 * serves it, and otherwise the answer is the home page — the thing the reader was trying to
 * reach in the first place.
 * @param deps - the plugin's facts, including the in-process resource reader when mounted.
 * @param peer - the session's own Peer, which is what the probe asks as.
 * @param next - the sanitized mount-relative path the reader was bounced from.
 * @returns the path to land on; empty means the mount root.
 */
async function resolveLanding(deps: LoginRouteDeps, peer: PeerScope, next: string): Promise<string> {
  if (next === '' || deps.readResource === undefined) return next
  const [path] = next.split('?')
  try {
    const probe = await deps.readResource(new Request(`http://dsh.invalid/${next}`), peer)
    if (probe.status === 200 || probe.status === 204 || probe.status === 304) return next
    deps.log?.(`login: /${path ?? next} is not served by this host (it answers ${String(probe.status)} even for a signed-in browser), so the session lands on the application root instead`)
  } catch (error: unknown) {
    // A probe that could not run says nothing about the path. Keeping it is the choice that
    // cannot turn a working host into a detour.
    deps.log?.(`login: could not probe the landing path /${path ?? next} (${error instanceof Error ? error.message : String(error)}); keeping it`)
    return next
  }
  return ''
}

/**
 * Read a request body under a hard ceiling.
 * @param request - the incoming request.
 * @param limit - maximum bytes to accept before refusing.
 * @returns the body as text.
 * @throws {LoginError} `bad-input` when the body exceeds the ceiling.
 */
async function readBody(request: IncomingMessage, limit: number): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const part of request) {
    const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part as string)
    size += chunk.byteLength
    if (size > limit) throw new LoginError('bad-input', 'The submitted form is too large.', { field: 'form' })
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/**
 * Own one response.
 * @param response - the response this handler holds.
 * @param status - the HTTP status.
 * @param headers - the headers to write.
 * @param body - the body, omitted for a redirect and for `HEAD`.
 */
function send(response: ServerResponse, status: number, headers: Record<string, string | string[]>, body?: string): void {
  response.writeHead(status, headers)
  response.end(body)
}

/**
 * Render the sign-in document as this Host sees the request.
 * @param request - the incoming request.
 * @param deps - the plugin's facts.
 * @param options - the return path, the last failure, and whether the reader just signed out.
 * @returns the document text.
 */
async function renderDocument(
  request: IncomingMessage,
  deps: LoginRouteDeps,
  options: { next: string; error?: LoginFailure; signedOut?: boolean },
): Promise<string> {
  // An unreadable account list is shown as "no account yet" rather than as a stack
  // trace: the reader cannot fix storage, and the sign-in attempt will say so anyway.
  const accounts = await deps.store.count().catch(() => 0)
  return renderLoginPage({
    language: pickLanguage(header(request, 'accept-language')),
    next: options.next,
    ...(options.error === undefined ? {} : { error: options.error }),
    ...(options.signedOut === undefined ? {} : { signedOut: options.signedOut }),
    accountsConfigured: accounts > 0,
    setupOpen: deps.config.firstRunSetup,
    plainHttp: !deps.secure(),
    otherMethods: deps.otherMethodsAtRoot(),
    // What this Host saw of the reader's own request, echoed so a `forbidden` can be read
    // back as a fact: the authority in `Host`, the `Origin` and `Sec-Fetch-Site` the browser
    // attached, and the address and scheme the listener actually answers.
    received: receivedBy(request, deps),
  })
}

/**
 * Open a session for an account that just proved itself, and leave on a clean URL.
 *
 * Both doors lead here — a password that matched, and the first account this host ever
 * stored — so the cookie's shape, its audience binding, and the redirect are stated once
 * rather than twice. A request with no usable `Host` cannot be given a cookie at all:
 * the value would be signed for an audience nobody could present again.
 * @param request - the request that earned the session.
 * @param response - the owned response.
 * @param deps - the plugin's facts.
 * @param username - the account the new session speaks for.
 * @param next - the sanitized mount-relative path to land on.
 * @returns resolution once the response is complete.
 */
async function establishSession(
  request: IncomingMessage,
  response: ServerResponse,
  deps: LoginRouteDeps,
  username: string,
  next: string,
): Promise<void> {
  const authority = requestAuthority(request.headers, deps.secure())
  if (authority === undefined) {
    send(response, 400, { ...REDIRECT_HEADERS, 'content-type': 'text/plain; charset=utf-8' }, 'The request carried no usable Host header.\n')
    return
  }
  const now = Date.now()
  const lifetimeMs = deps.config.sessionLifetimeHours * 60 * 60 * 1000
  const { session } = await deps.sessions.create(username, now)
  const landing = await resolveLanding(deps, session.peer, next)
  const value = signSessionCookie({ v: 1, authority, sid: session.sid, iat: now, exp: session.expiresAt }, deps.secret)
  send(response, 303, {
    ...REDIRECT_HEADERS,
    location: nextTarget(landing),
    'set-cookie': sessionCookieHeader(cookieName(authority), value, session.expiresAt, Math.floor(lifetimeMs / 1000), deps.secure()),
  })
}

/**
 * Answer `POST /login` on a host that stores no account yet: the first-run window.
 *
 * The window is one-shot by construction rather than by a flag that could be forgotten:
 * it is open exactly while the account list is empty, and the account that lands first is
 * the one that closes it. A submission that arrives after somebody else won the race is
 * refused as a conflict and answered with the ordinary sign-in page, because at that point
 * the reader has a real account to try — and pretending otherwise would let a second
 * visitor create a second name for the same host.
 * @param request - the incoming request, whose form this reads.
 * @param response - the owned response.
 * @param deps - the plugin's facts.
 * @param attempt - the normalized values the form carried.
 * @returns resolution once the response is complete.
 */
async function firstRunSetup(
  request: IncomingMessage,
  response: ServerResponse,
  deps: LoginRouteDeps,
  attempt: { username: string; password: string; confirm: string; next: string },
): Promise<void> {
  if (!deps.config.firstRunSetup) {
    send(response, 403, PAGE_HEADERS, await renderDocument(request, deps, {
      next: attempt.next,
      error: { code: 'forbidden', message: 'Self-service setup is disabled on this host.' },
    }))
    return
  }
  if (attempt.confirm !== attempt.password) {
    send(response, 401, PAGE_HEADERS, await renderDocument(request, deps, {
      next: attempt.next,
      error: { code: 'bad-input', message: 'The two passwords do not match.', field: 'confirm' },
    }))
    return
  }
  let account: Awaited<ReturnType<AccountStore['add']>>
  try {
    account = await deps.store.add(attempt.username, attempt.password)
  } catch (error: unknown) {
    if (error instanceof LoginError && error.code === 'exists') {
      // The window closed between opening the form and submitting it.
      send(response, 409, PAGE_HEADERS, await renderDocument(request, deps, {
        next: attempt.next,
        error: { code: 'conflict', message: 'The first account already exists.' },
      }))
      return
    }
    const failure: LoginFailure = error instanceof LoginError
      ? error.toFailure()
      : { code: 'storage-error', message: 'The stored accounts could not be written.' }
    send(response, failure.code === 'bad-input' ? 401 : 500, PAGE_HEADERS, await renderDocument(request, deps, {
      next: attempt.next,
      error: failure,
    }))
    return
  }
  deps.limiter.clear(attempt.username.trim().toLowerCase() || 'unknown')
  deps.log?.(`login: the first account “${account.username}” was created through the first-run window at ${account.createdAt}`)
  await establishSession(request, response, deps, account.username, attempt.next)
}

/**
 * Answer `POST /login`: either open the first-run window or verify the pair, then mint a
 * session and its cookie.
 * @param request - the incoming request, whose body this handler reads.
 * @param response - the owned response.
 * @param deps - the plugin's facts.
 * @returns resolution once the response is complete.
 */
async function submitLogin(request: IncomingMessage, response: ServerResponse, deps: LoginRouteDeps): Promise<void> {
  const contentType = header(request, 'content-type') ?? ''
  if (!contentType.toLowerCase().includes('application/x-www-form-urlencoded')) {
    send(response, 400, { ...REDIRECT_HEADERS, 'content-type': 'text/plain; charset=utf-8' }, 'Expected an application/x-www-form-urlencoded form.\n')
    return
  }
  /* v8 ignore next -- node:http always supplies url on server requests. */
  const url = new URL(request.url ?? '/', 'http://dsh.invalid')
  const queryNext = safeNext(url.searchParams.get('next'))
  let username = ''
  let password = ''
  let confirm = ''
  let next = queryNext
  try {
    const form = new URLSearchParams(await readBody(request, MAX_FORM_BYTES))
    username = form.get('username') ?? ''
    password = form.get('password') ?? ''
    // Only the first-run form sends this half; a sign-in never asks for a repeat.
    confirm = form.get('confirm') ?? ''
    // The hidden field carries the path the challenge noticed; a query parameter the
    // reader typed themselves outranks it.
    if (next === '') next = safeNext(form.get('next'))
  } catch (error: unknown) {
    const failure: LoginFailure = error instanceof LoginError
      ? error.toFailure()
      : { code: 'bad-input', message: 'The form could not be read.' }
    send(response, 400, PAGE_HEADERS, await renderDocument(request, deps, { next, error: failure }))
    return
  }

  const key = username.trim().toLowerCase() || 'unknown'
  const held = deps.limiter.state(key)
  if (held.retryAfterMs > 0) {
    const seconds = Math.max(1, Math.ceil(held.retryAfterMs / 1000))
    send(response, 429, { ...PAGE_HEADERS, 'retry-after': String(seconds) }, await renderDocument(request, deps, {
      next,
      error: { code: 'locked', message: 'Too many failed attempts for this account.', retryAfterSeconds: seconds },
    }))
    return
  }

  await deps.pacer.wait(key)

  let accounts = -1
  try {
    accounts = await deps.store.count()
  } catch (error: unknown) {
    const failure: LoginFailure = error instanceof LoginError
      ? error.toFailure()
      : { code: 'storage-error', message: 'The stored accounts could not be read.' }
    send(response, 500, PAGE_HEADERS, await renderDocument(request, deps, { next, error: failure }))
    return
  }
  if (accounts === 0) {
    // An empty host has nothing to verify against, so this is the window speaking.
    await firstRunSetup(request, response, deps, { username, password, confirm, next })
    return
  }

  let account: Awaited<ReturnType<AccountStore['authenticate']>>
  try {
    account = await deps.store.authenticate(username, password)
  } catch (error: unknown) {
    if (error instanceof LoginError && error.code === 'bad-input') {
      send(response, 401, PAGE_HEADERS, await renderDocument(request, deps, { next, error: error.toFailure() }))
      return
    }
    const failure: LoginFailure = error instanceof LoginError
      ? error.toFailure()
      : { code: 'storage-error', message: 'The stored accounts could not be read.' }
    send(response, 500, PAGE_HEADERS, await renderDocument(request, deps, { next, error: failure }))
    return
  }

  if (account === undefined) {
    const after = deps.limiter.record(key)
    const seconds = after.retryAfterMs > 0 ? Math.max(1, Math.ceil(after.retryAfterMs / 1000)) : undefined
    const failure: LoginFailure = seconds === undefined
      ? { code: 'denied', message: 'That account and password do not match.' }
      : { code: 'locked', message: 'Too many failed attempts for this account.', retryAfterSeconds: seconds }
    send(response, seconds === undefined ? 401 : 429, {
      ...PAGE_HEADERS,
      ...(seconds === undefined ? {} : { 'retry-after': String(seconds) }),
    }, await renderDocument(request, deps, { next, error: failure }))
    return
  }

  deps.limiter.clear(key)
  await establishSession(request, response, deps, account.username, next)
}

/**
 * Answer the `/login` route, both the document and the submission.
 * @param deps - the plugin's facts.
 * @returns the registered handler.
 */
export function makeLoginHandler(deps: LoginRouteDeps) {
  return async function handleLogin(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const method = request.method ?? 'GET'
    if (method === 'POST') {
      await submitLogin(request, response, deps)
      return
    }
    if (method !== 'GET' && method !== 'HEAD') {
      send(response, 405, { ...PAGE_HEADERS, 'content-type': 'text/plain; charset=utf-8', allow: 'GET, HEAD, POST' }, 'This route accepts GET, HEAD, and POST.\n')
      return
    }
    /* v8 ignore next -- node:http always supplies url on server requests. */
    const url = new URL(request.url ?? '/', 'http://dsh.invalid')
    const admission = deps.authenticate(request)
      if ('peer' in admission) {
        // Already signed in by some provider: the form would only invite a second
        // credential into a browser that does not need one. The same landing rule applies,
        // so a stale link cannot send a signed-in reader to a 404 either.
        const target = safeNext(url.searchParams.get('next'))
        send(response, 303, { ...REDIRECT_HEADERS, location: nextTarget(await resolveLanding(deps, admission.peer, target)) })
        return
      }
    const html = await renderDocument(request, deps, {
      next: safeNext(url.searchParams.get('next')),
      ...(url.searchParams.has('out') ? { signedOut: true } : {}),
    })
    send(response, 200, PAGE_HEADERS, method === 'HEAD' ? undefined : html)
  }
}

/**
 * Answer `/logout`: retire this browser's session, then clear the credentials its
 * request still carries.
 *
 * A session of this plugin is revoked in the Host's table, which makes the refusal
 * immediate. The launch-Token cookie has no revocation list for anyone to write to,
 * so clearing its browser-side copy is the strongest sign-out that exists; the
 * address the Host printed still works, exactly as the product documents it.
 * @param deps - the plugin's facts.
 * @returns the registered handler.
 */
export function makeLogoutHandler(deps: LoginRouteDeps) {
  return async function handleLogout(request: IncomingMessage, response: ServerResponse, peer?: PeerScope): Promise<void> {
    if (peer !== undefined) {
      const sid = deps.sessions.sidOfPeer(peer.id)
      if (sid !== undefined) await deps.sessions.revoke(sid)
    }
    const cookies = [...new Set(presentedCredentialNames(request))].map(name => expireCookieHeader(name, deps.secure()))
    send(response, 303, {
      ...REDIRECT_HEADERS,
      location: './login?out=1',
      ...(cookies.length === 0 ? {} : { 'set-cookie': cookies }),
    })
  }
}

/**
 * The credential cookie names this browser actually holds for this authority.
 *
 * The Token provider's name is a digest of the authority, reproducible without its
 * signing key, but a browser that signed in to several ports of one host carries
 * several such names and sends them all. Naming only what the request presents is
 * what keeps the answer honest: an expired cookie for a name the browser never sent
 * would be noise, and the ones it did send are the ones that could authenticate it
 * again.
 * @param request - the incoming request.
 * @returns the names to expire.
 */
function presentedCredentialNames(request: IncomingMessage): string[] {
  const raw = header(request, 'cookie') ?? ''
  const names: string[] = []
  for (const segment of raw.split(';')) {
    const at = segment.indexOf('=')
    if (at === -1) continue
    const name = segment.slice(0, at).trim()
    if (name.startsWith(COOKIE_PREFIX) || name.startsWith(TOKEN_COOKIE_PREFIX)) names.push(name)
  }
  return names
}

/**
 * Whether a pathname is a page a reader would stand in front of, rather than a route
 * someone else owns or a file a page loads.
 *
 * The distinction matters because some of those routes answer an unauthenticated
 * browser *successfully* — the client bundle route, the pairing script, an asset — and
 * sending one of them to a sign-in form would break a page rather than rescue it. A
 * last segment carrying a dot is a file: an asset, a manifest, a download.
 * @param pathname - the request path as the Host sees it, mount prefix already removed.
 * @returns true when only a sign-in can answer this request.
 */
export function isPageNavigation(pathname: string): boolean {
  if (pathname === '/login' || pathname === '/logout' || pathname === '/connect') return false
  if (pathname.startsWith('/api/') || pathname.startsWith('/pairing/') || pathname.startsWith('/plugins/')) return false
  const last = pathname.slice(pathname.lastIndexOf('/') + 1)
  return !last.includes('.')
}

/**
 * Register everything this plugin puts in front of a browser.
 * @param ctx - the plugin scope, already carrying `webServer`.
 * @param deps - the plugin's facts.
 */
export function registerLoginRoutes(ctx: Context, deps: LoginRouteDeps): void {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/login', auth: 'anonymous', handler: makeLoginHandler(deps),
  }), 'login: /login')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/logout', auth: 'required', handler: makeLogoutHandler(deps),
  }), 'login: /logout')
  if (deps.config.redirectUnauthenticated) {
    ctx.effect(() => ctx.on('webserver/request', async (request, response, next) => {
      const method = request.method ?? 'GET'
      /* v8 ignore next -- node:http always supplies url on server requests. */
      const url = new URL(request.url ?? '/', 'http://dsh.invalid')
      // A sign-in form submit is the one POST this plugin speaks for. The source fence
      // refuses it *after* route matching, with a single word as the whole answer, which is
      // exactly what a reader who just pressed 登录 is left staring at. Asking the fence
      // before the body is read keeps that answer readable, and records what was seen.
      const submitting = method === 'POST' && url.pathname === '/login'
        && (header(request, 'content-type') ?? '').toLowerCase().includes('application/x-www-form-urlencoded')
      if (method !== 'GET' && method !== 'HEAD' && !submitting) {
        await next()
        return
      }
      const wantsHtml = (header(request, 'accept') ?? '').includes('text/html')
      if (!wantsHtml && !submitting) {
        // An API caller or a page-load subresource keeps the answers it already expects;
        // nothing below this line applies to it.
        await next()
        return
      }
      const admission = deps.admit(request)
      if ('peer' in admission) {
        // Signed in by any provider — including one that is not this plugin's. The route
        // that owns this path decides what the peer may see.
        await next()
        return
      }
      if (admission.rejection === 403) {
        // The address itself was refused before any credential was read, and that answer
        // arrives on *every* path — including `/login` itself, which would otherwise hand a
        // reader the word "forbidden" as their sign-in page. Naming the address the host
        // does answer, and the flag that would accept theirs, is the whole value here.
        const listener = deps.listenerOrigin()
        if (method === 'HEAD' || listener === null) {
          await next()
          return
        }
        const refusedHost = header(request, 'host') ?? listener
        const refusedOrigin = header(request, 'origin')
        const secFetchSite = header(request, 'sec-fetch-site')
        deps.refused?.({
          at: new Date().toISOString(),
          method,
          path: url.pathname,
          host: refusedHost,
          ...(refusedOrigin === undefined ? {} : { origin: refusedOrigin }),
          ...(secFetchSite === undefined ? {} : { secFetchSite }),
          listener,
        })
        deps.log?.(`login: refused ${method} ${url.pathname} with 403 from the source fence; Host=${refusedHost}${refusedOrigin === undefined ? '' : ` Origin=${refusedOrigin}`}${secFetchSite === undefined ? '' : ` Sec-Fetch-Site=${secFetchSite}`} — this listener answers ${listener} (start with --trusted-host ${refusedHost} to accept this one)`)
        send(response, 403, PAGE_HEADERS, renderRefusalPage({
          language: pickLanguage(header(request, 'accept-language')),
          listener,
          host: refusedHost,
          ...(refusedOrigin === undefined ? {} : { origin: refusedOrigin }),
          ...(secFetchSite === undefined ? {} : { secFetchSite }),
          method,
          path: url.pathname,
        }))
        return
      }
      if (admission.rejection !== 401) {
        // A 503 says a verifier failed: that is the Host's problem to answer, and a form
        // cannot fix it.
        await next()
        return
      }
      if (submitting) {
        // No credential, no refusal: this is the ordinary "sign in first" case, and the
        // route that owns `/login` answers it with the form and its own status.
        await next()
        return
      }
      // A token exchange and a QR exchange own their own documents, and neither is
      // this plugin's business.
      if (url.searchParams.has('token') || url.searchParams.has('login')) {
        await next()
        return
      }
      if (!isPageNavigation(url.pathname)) {
        await next()
        return
      }
      if (url.pathname === '/' && !deps.config.claimRoot) {
        await next()
        return
      }
      const path = url.pathname.slice(1)
      const query = url.search === '' ? '' : url.search.slice(1)
      const target = safeNext(query === '' ? path : `${path}?${query}`)
      // The climb is what makes this mean "the sign-in page of this mount" rather than
      // "a page called login somewhere under the path the reader asked for".
      const login = loginTarget(url.pathname)
      send(response, 302, {
        ...REDIRECT_HEADERS,
        location: target === '' ? login : `${login}?next=${encodeURIComponent(target)}`,
      })
    }), 'login: page challenge')
  }
  ctx.effect(() => ctx.on('webserver/entry-url', (baseUrl: string, entries: WebEntryUrl[]) => {
    entries.push({ label: 'login', url: new URL('./login', baseUrl).href, open: false })
  }), 'login: entry url')
}
