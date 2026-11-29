/**
 * The credential verifier this plugin adds to the connection's provider chain.
 *
 * It answers one question — "does this request carry a live session cookie of mine?"
 * — and stays out of everything else. The verifier is synchronous, because
 * `ConnectionAuthentication` tries providers in order and the caller must not await
 * storage: the signing key is loaded once at activation, the session table lives in
 * memory, and the account list never enters this path.
 *
 * Returning `undefined` is the common answer and means "try the next provider",
 * which is precisely how the launch-Token and pairing providers keep working
 * untouched. Only a request carrying a well-formed `dsh-login-*` cookie of *this*
 * authority ever reaches this plugin's decision, so a stale or foreign cookie can
 * neither authenticate nor throw the others off.
 *
 * @module @jie2gg/dsh-plugin-login/provider
 */

import type { AuthenticationProvider, ConnectionTrustRequest } from '@deepseek-ai/dsh-client-connection'
import { cookieName, readCookie, requestAuthority, verifySessionCookie } from './cookie.ts'
import type { SessionTable } from './sessions.ts'

/** What the verifier needs, all of it already in memory by the time a request arrives. */
export interface SessionProviderDeps {
  /** The signing key this activation loaded from the credential record. */
  secret: Buffer
  /** The live sessions of this process. */
  sessions: SessionTable
  /** Whether the receiving listener serves TLS; only that decides the cookie audience. */
  secure: () => boolean
  /** Opportunistically retire sessions that have run out, so a quiet host still releases its peers. */
  prune?: () => void
}

/**
 * Build the provider registration.
 * @param deps - the key, the table, and the transport fact.
 * @returns a provider the connection registry can hold.
 */
export function createSessionProvider(deps: SessionProviderDeps): AuthenticationProvider {
  return {
    authenticate(request: ConnectionTrustRequest) {
      const secure = deps.secure()
      const authority = requestAuthority(request.headers, secure)
      if (authority === undefined) return undefined
      const raw = readCookie(request.headers, cookieName(authority))
      if (raw === undefined) return undefined
      const now = Date.now()
      const payload = verifySessionCookie(raw, deps.secret, authority, now)
      if (payload === undefined) {
        // A cookie that no longer verifies is the usual sign of a session that ran
        // out since the last request, so this is where an idle table gets retired.
        deps.prune?.()
        return undefined
      }
      const session = deps.sessions.resolve(payload.sid, now)
      if (session === undefined) {
        deps.prune?.()
        return undefined
      }
      return session.peer
    },
  }
}
