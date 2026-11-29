/**
 * Account-and-password sign-in for a DeepSeek Harness host reached from outside the
 * machine.
 *
 * The plugin adds exactly one credential of its own to the connection's provider
 * chain — a signed, authority-bound session cookie minted by the form at `/login` —
 * and retires nothing that was already there. The launch token keeps its own cookie
 * name, its own signing key, its own root exchange, and its own place first in the
 * provider order, so a browser on the machine that started this Host continues to
 * sign in the way the product printed at startup. What changes is only what an
 * outside browser can do: it types a name and a password instead of being handed a
 * tokenized address.
 *
 * A signed-in outside browser speaks as `{ kind: 'owner' }`, which is the same
 * principal the token and pairing providers hand out. That is a deliberate
 * consequence of how access is decided here rather than a shortcut: the owner is
 * never consulted by the RemoteAccess policy, and the shared `/api` Fetch channel —
 * the one a third-party page has to use — answers 403 to every other principal. A
 * reduced principal would mean a policy over every resource kind *and* a per-route
 * access rule for each Fetch route, which is a different feature than "let me in".
 *
 * Three lifetimes are worth stating plainly, because each one surprises someone:
 *
 * - a **session** lives in this process, so signing out is immediate and a Host
 *   restart asks everyone to sign in again;
 * - the **cookie** carries a fixed issue and expiry that verification never renews,
 *   so a session ends at its deadline rather than sliding along with use;
 * - the **password** lives only as a salted scrypt digest in the credential record
 *   `login/accounts`, which is why no read path — page, log, or configuration — can
 *   show one.
 *
 * @module @jie2gg/dsh-plugin-login
 */

import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage } from 'node:http'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
// `Config` is re-exported below for the loader; only its type is used here.
import type { LoginConfig } from './config.ts'
import { AccountStore } from './store.ts'
import { SessionTable } from './sessions.ts'
import { FailureWindow, Pacer } from './limiter.ts'
import { createSessionProvider } from './provider.ts'
import { registerLoginRoutes } from './routes.ts'
import { createRpcHandler } from './rpc.ts'
import { LoginError } from './types.ts'
import type { LoginRefusal, LoginStatus } from './types.ts'

/** Cordis plugin name used by loader diagnostics, and the credential scope this plugin's records live under. */
export const name = 'login'

/** The path the settings page calls, on the shared authenticated `/api` channel. */
export const RPC_ROUTE_PATH = '/api/login/rpc'

/**
 * The plugin's configuration, re-exported from `config.ts` so the bundle row's
 * `config:` keys are validated against it: a lifetime, a ceiling, and a limit are
 * deployment facts, not a code release.
 */
export { Config } from './config.ts'

/**
 * Services this plugin needs. Each is hard rather than opportunistic for one
 * reason: without the provider registry the plugin can mint no usable credential,
 * and without the credential store it has neither a signing key nor an account to
 * check against. In such a composition it does nothing at all, which is the honest
 * answer, rather than half-registering a login nobody can complete.
 */
export const inject = ['connection', 'connection.authentication', 'credentials'] as const

/**
 * Activate the plugin: load its records, open its tables, then register the one
 * credential and the HTTP that mints it.
 * @param ctx - Host plugin context carrying `connection`, `connection.authentication`,
 *   and `credentials`, and `webServer` where a browser carrier exists.
 * @param config - this plugin's validated configuration for this activation.
 * @returns resolution once every registration is in place.
 */
export async function apply(ctx: Context, config: LoginConfig): Promise<void> {
  if (!config.enabled) {
    ctx.logger.debug('login: disabled by configuration, so no provider, route, or page is registered')
    return
  }

  const store = new AccountStore(ctx.credentials)
  const secret = await store.initializeSecret()
  const lifetimeMs = config.sessionLifetimeHours * 60 * 60 * 1000
  const sessions = new SessionTable({
    lifetimeMs,
    maxSessions: config.maxSessions,
    // The Peer belongs to this scope, so unloading the plugin retires every session
    // it holds and closes the streams hanging off them.
    createPeer: () => ctx.connection.createPeer({ principal: { kind: 'owner' } }),
  })
  const limiter = new FailureWindow(config.maxFailures, config.failureWindowSeconds * 1000)
  const pacer = new Pacer(config.minLoginIntervalMs)

  // The last few addresses this Host refused. Kept in memory, like the sessions: a reader
  // asking "why does it say forbidden" needs what the request carried, not a history of it.
  const refusals: LoginRefusal[] = []
  const noteRefusal = (event: LoginRefusal): void => {
    refusals.push(event)
    while (refusals.length > 8) refusals.shift()
  }

  ctx.effect(() => async () => {
    await sessions.disposeAll()
  }, 'login: live sessions')

  /** Whether the listener serving this request speaks TLS, which decides the cookie audience and its `Secure` flag. */
  const secure = (): boolean => ctx.get('webServer')?.protocol === 'https:'

  // Registration order is the provider order, and this plugin deliberately lands
  // last: a request that already carries a token or pairing cookie is answered by the
  // provider that minted it, and only an unclaimed credential reaches this table.
  ctx.effect(() => ctx.connection.authentication.register(createSessionProvider({
    secret,
    sessions,
    secure,
    prune: () => void sessions.prune(),
  })), 'login: session provider')

  /** Credential-only admission across every provider, which is how the page answers "already signed in?". */
  const authenticate = (request: IncomingMessage) => ctx.connection.authentication.authenticate(request)

  /**
   * Full admission — source fence first, then every provider in order. The challenge uses
   * this so an address the host will not answer is refused with its own explanation rather
   * than bounced to a sign-in form that the fence refuses too.
   */
  const admit = (request: IncomingMessage) => ctx.connection.admit(request)

  /**
   * The authority this listener answers, spelled as a reader would type it.
   * @returns the `host:port` form, or `null` before the port is bound and for a bind with
   * no URL form at all (a non-loopback zoned address).
   */
  const listenerOrigin = (): string | null => {
    const webServer = ctx.get('webServer')
    if (webServer === undefined) return null
    try {
      return new URL(webServer.getOrigin()).host
    } catch {
      return null
    }
  }

  // Whether the optional first account landed on this startup: a deployment whose
  // operator is not sitting in front of this machine's browser can still be signed in
  // on the first try, and the settings page says which startup did that.
  let bootstrapApplied = false
  const { username: bootstrapName, passwordRef: bootstrapRef } = config.bootstrap
  if (bootstrapName !== '' && bootstrapRef !== '') {
    const existing = await store.count().catch(() => 0)
    if (existing === 0) {
      try {
        const resolved = await ctx.credentials.resolve(credentialRef(bootstrapRef))
        if (resolved === undefined) {
          ctx.logger.warn(`login: bootstrap reference ${bootstrapRef} resolved to nothing, so no account was created`)
        } else {
          await store.add(bootstrapName, resolved.value)
          bootstrapApplied = true
          ctx.logger.info(`login: bootstrapped the account “${bootstrapName.trim().toLowerCase()}” from credential reference ${bootstrapRef}`)
        }
      } catch (error: unknown) {
        const detail = error instanceof LoginError ? `${error.code}: ${error.message}` : error instanceof Error ? error.message : String(error)
        ctx.logger.warn(`login: the bootstrap account was not created (${detail})`)
      }
    }
  }

  /** The posture of this activation, which is what the settings page reads before it offers anything. */
  const status = (): LoginStatus => {
    const authority = listenerOrigin()
    return {
      enabled: true,
      accounts: -1,
      // The window the page should reflect: allowed by configuration, and still open
      // because no account exists. A deployment that landed a bootstrap account sees it
      // closed without any further bookkeeping.
      firstRunSetup: config.firstRunSetup,
      sessions: sessions.size,
      maxSessions: config.maxSessions,
      sessionLifetimeHours: config.sessionLifetimeHours,
      cookieSecure: secure(),
      authority,
      bootstrapApplied,
      refusals: [...refusals].reverse(),
      blockedAccounts: limiter.held(),
    }
  }

  ctx.effect(() => {
    const api = ctx.connection.fetch
    if (api === undefined) {
      ctx.logger.warn(`login: this transport exposes no /api fetch channel, so ${RPC_ROUTE_PATH} stays unavailable`)
      return () => undefined
    }
    return api.register({
      path: RPC_ROUTE_PATH,
      methods: ['GET', 'HEAD', 'POST'],
      requestBody: 'buffered',
      fetch: createRpcHandler({
        store,
        sessions,
        // The account count is read live: a page that showed a cached number would tell a
        // reader their new account is not there yet, and the first-run window is derived
        // from the very same read, so the two can never disagree.
        status: async () => {
          const accounts = await store.count().catch(() => -1)
          return { ...status(), accounts, firstRunSetup: config.firstRunSetup && accounts === 0 }
        },
      }),
    })
  }, `login: ${RPC_ROUTE_PATH}`)

  ctx.inject(['webServer'], webCtx => {
    registerLoginRoutes(webCtx, {
      config,
      store,
      sessions,
      limiter,
      pacer,
      secret,
      secure,
      authenticate,
      admit,
      listenerOrigin,
      // Ask this host, in process, whether a landing path exists — the shell is served
      // from the mount root, and a client-side route answers 404 even when signed in.
      readResource: (request, peer) => webCtx.webServer.readResource(request, peer),
      // The root document belongs to whoever mounted a sign-in page there. Only that
      // plugin knows, and the service it registers is the observable fact.
      otherMethodsAtRoot: () => webCtx.get('remoteConnection') !== undefined,
      log: message => ctx.logger.info(message),
      refused: noteRefusal,
    })
  })
}
