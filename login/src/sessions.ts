/**
 * The live sessions of one activation.
 *
 * A session is a name, an expiry, and the Peer the browser speaks as. The Peer is
 * created through `ctx.connection.createPeer` with the `{ kind: 'owner' }`
 * principal — the same principal the launch-Token and pairing providers hand out —
 * so a signed-in outside browser is not a reduced caller: the RemoteAccess policy
 * never consults the owner, and the shared `/api` Fetch channel answers 403 to
 * every non-owner Peer.
 *
 * The table is process-local on purpose. Revocation is then synchronous and exact:
 * logging out removes the entry and disposes its Peer, so the very next request
 * presenting that cookie is refused even though the cookie is still a well-signed
 * credential. The cost of the same choice is that a Host restart ends every
 * session, which is why the plugin also mints an authority-bound cookie: the reader
 * is asked to sign in again rather than silently holding a dead credential.
 *
 * @module @jie2gg/dsh-plugin-login/sessions
 */

import { randomToken } from './base64url.ts'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionView } from './types.ts'

/** One live session, as the table holds it. */
export interface LoginSession {
  /** Random identifier carried, signed, in the cookie. */
  readonly sid: string
  /** The account that signed in. */
  readonly username: string
  /** The Peer every request through this session speaks as. */
  readonly peer: PeerScope
  /** Absolute expiry in milliseconds; the cookie and the entry expire together. */
  readonly expiresAt: number
  /** When a request last presented this session, which decides eviction order. */
  lastSeenAt: number
}

/** How a table mints and retires sessions, supplied by the plugin scope that owns the Peers. */
export interface SessionTableOptions {
  /** Absolute session lifetime in milliseconds. */
  lifetimeMs: number
  /** Ceiling on simultaneous sessions; the least recently used gives way above it. */
  maxSessions: number
  /** Create the Peer for one signed-in account. */
  createPeer: (username: string) => PeerScope
  /**
   * Mint a session identifier. Defaults to 16 random bytes, which is what a deployment
   * wants; a seam is offered because the identifier is also the handle a page addresses
   * a row by, and a test that cares about a prefix must be able to fix one.
   */
  mintSid?: () => string
}

/** A session that gave way to a newer one, returned so the caller can say so out loud. */
export interface EvictedSession {
  /** The evicted session's owner. */
  username: string
  /** Its identifier, truncated for a log line. */
  sid: string
}

/** The live session table. */
export class SessionTable {
  private readonly sessions = new Map<string, LoginSession>()
  private readonly sidByPeer = new Map<string, string>()
  private readonly options: SessionTableOptions

  /** @param options - lifetime, ceiling, and the Peer factory. */
  constructor(options: SessionTableOptions) {
    this.options = options
  }

  /** How many sessions this process is holding, expired ones included until the next touch. */
  get size(): number {
    return this.sessions.size
  }

  /**
   * Open one session for an authenticated account.
   * @param username - the account that just proved its password.
   * @param now - the current time in milliseconds.
   * @returns the new session.
   */
  async create(username: string, now: number = Date.now()): Promise<{ session: LoginSession; evicted: EvictedSession[] }> {
    const mint = this.options.mintSid ?? (() => randomToken(16))
    let sid = mint()
    // A 128-bit identifier cannot realistically collide, and a collision is still
    // worth a retry rather than a silent takeover of an existing browser.
    for (let tries = 0; tries < 3 && this.sessions.has(sid); tries += 1) sid = mint()
    const session: LoginSession = {
      sid,
      username,
      peer: this.options.createPeer(username),
      expiresAt: now + this.options.lifetimeMs,
      lastSeenAt: now,
    }
    this.sessions.set(sid, session)
    this.sidByPeer.set(session.peer.id, sid)
    const evicted: EvictedSession[] = []
    while (this.sessions.size > this.options.maxSessions) {
      const oldest = [...this.sessions.values()].sort((left, right) => left.lastSeenAt - right.lastSeenAt)[0]
      if (oldest === undefined) break
      if (await this.revoke(oldest.sid)) {
        evicted.push({ username: oldest.username, sid: oldest.sid.slice(0, 8) })
      }
      // A revoke that found nothing must not spin; drop the entry to guarantee progress.
      this.sessions.delete(oldest.sid)
      this.sidByPeer.delete(oldest.peer.id)
    }
    return { session, evicted }
  }

  /**
   * Resolve a presented session id, retiring it if it has expired.
   * @param sid - the identifier inside a verified cookie.
   * @param now - the current time in milliseconds.
   * @returns the live session, refreshed for eviction order, or `undefined` when it is gone or spent.
   */
  resolve(sid: string, now: number = Date.now()): LoginSession | undefined {
    const session = this.sessions.get(sid)
    if (session === undefined) return undefined
    if (session.expiresAt <= now || session.peer.signal.aborted) {
      void this.revoke(sid)
      return undefined
    }
    session.lastSeenAt = now
    return session
  }

  /**
   * Which session a Peer belongs to, so a logout on an authenticated route can find
   * the entry to retire.
   * @param peerId - the admitted Peer's identifier.
   * @returns the session id, or `undefined` for a Peer this plugin did not mint.
   */
  sidOfPeer(peerId: string): string | undefined {
    return this.sidByPeer.get(peerId)
  }

  /**
   * Retire the session a page is showing, addressed by the identifier prefix it can see.
   *
   * A page is handed eight characters, not a whole session id: enough to name one
   * browser in a list of a handful, and not the value a caller would rather have read
   * back out of the Host. An ambiguous prefix is refused rather than guessed at, so a
   * page can never end the wrong browser's session.
   * @param prefix - the identifier the row shows.
   * @returns `revoked` with the account name, `not-found`, or `ambiguous`.
   */
  async revokePrefix(prefix: string): Promise<{ kind: 'revoked'; username: string } | { kind: 'not-found' } | { kind: 'ambiguous' }> {
    if (prefix === '' || prefix.length < 8) return { kind: 'not-found' }
    const matches = [...this.sessions.values()].filter(session => session.sid.startsWith(prefix))
    if (matches.length === 0) return { kind: 'not-found' }
    if (matches.length > 1) return { kind: 'ambiguous' }
    const [session] = matches as [LoginSession]
    await this.revoke(session.sid)
    return { kind: 'revoked', username: session.username }
  }

  /**
   * Retire one session: forget it first, so a later cookie cannot be admitted, and
   * then release its Peer.
   * @param sid - the session to end.
   * @returns true when an entry was removed.
   */
  async revoke(sid: string): Promise<boolean> {
    const session = this.sessions.get(sid)
    if (session === undefined) return false
    this.sessions.delete(sid)
    this.sidByPeer.delete(session.peer.id)
    // The Peer's abort signal is what ends its streams, so awaiting the disposal is
    // what makes "logged out" mean "no connection left", not "no connection soon".
    await session.peer.dispose().catch(() => undefined)
    return true
  }

  /**
   * Drop every session whose lifetime has run out.
   * @param now - the current time in milliseconds.
   * @returns how many sessions ended.
   */
  async prune(now: number = Date.now()): Promise<number> {
    const spent = [...this.sessions.values()].filter(session => session.expiresAt <= now)
    for (const session of spent) await this.revoke(session.sid)
    return spent.length
  }

  /**
   * The sessions as a page may show them.
   * @param now - the current time in milliseconds.
   * @returns one row per live session, oldest expiry first.
   */
  views(now: number = Date.now()): SessionView[] {
    return [...this.sessions.values()]
      .sort((left, right) => left.expiresAt - right.expiresAt)
      .map(session => ({
        id: session.sid.slice(0, 8),
        username: session.username,
        expiresAt: new Date(session.expiresAt).toISOString(),
        lastSeenAt: new Date(session.lastSeenAt).toISOString(),
        live: !session.peer.signal.aborted && session.expiresAt > now,
      }))
  }

  /** Retire every session, which the plugin scope does on unload. */
  async disposeAll(): Promise<void> {
    for (const sid of [...this.sessions.keys()]) await this.revoke(sid)
  }
}
