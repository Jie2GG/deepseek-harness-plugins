/**
 * The login plugin's shared vocabulary: the failure codes every layer speaks, the
 * views the browser page is allowed to see, and the shape of its own RPC channel.
 *
 * Nothing here imports a Harness package, so every module under `src/` stays
 * testable on its own and the browser half can type-check against the same names.
 *
 * @module @jie2gg/dsh-plugin-login/types
 */

/** What went wrong, in the one vocabulary the routes, the page, and the RPC share. */
export type LoginErrorCode =
  /** A submitted value is unusable as given: missing, malformed, or out of range. */
  | 'bad-input'
  /** The credentials did not match, or the browser holds no usable session. */
  | 'denied'
  /** The host refuses this attempt as a matter of policy, not because a value was wrong. */
  | 'forbidden'
  /** The attempt lost a race with another one that changed the same state first. */
  | 'conflict'
  /** Too many failed attempts inside the window; try again later. */
  | 'locked'
  /** Named an account that does not exist. */
  | 'not-found'
  /** Named an account that already exists. */
  | 'exists'
  /** The stored record could not be read or written, or holds a format this version cannot parse. */
  | 'storage-error'
  /** Anything else; the message is the available detail and never a secret. */
  | 'internal'

/** HTTP status each code answers with on the RPC channel and the login page. */
export const STATUS_OF: Record<LoginErrorCode, number> = {
  'bad-input': 400,
  denied: 401,
  forbidden: 403,
  conflict: 409,
  locked: 429,
  'not-found': 404,
  exists: 409,
  'storage-error': 500,
  internal: 500,
}

/** The RPC methods the browser page may call; anything else is refused unread. */
export const RPC_METHODS = ['status', 'list', 'add', 'remove', 'setPassword', 'revoke'] as const

/** One admitted {@link RPC_METHODS} entry. */
export type RpcMethod = (typeof RPC_METHODS)[number]

/**
 * One account as the page sees it. A salt, a digest, and a password are never part
 * of this shape, so no read path can carry one back to a browser.
 */
export interface AccountView {
  /** The normalized login name. */
  username: string
  /** Creation time, canonical UTC. */
  createdAt: string
  /** When the password was last written, canonical UTC. */
  updatedAt: string
}

/** One live session as the page sees it, with the session id truncated for display. */
export interface SessionView {
  /** First eight characters of the session id, enough to tell two browsers apart and never enough to reuse. */
  id: string
  /** The account that signed in. */
  username: string
  /** Absolute expiry of the cookie and of the peer behind it, canonical UTC. */
  expiresAt: string
  /** When a request last presented this session, canonical UTC. */
  lastSeenAt: string
  /** Whether the peer is still answering forwarded events, which a closed page is not. */
  live: boolean
}

/** What `status` answers: the posture of this activation, never a credential. */
export interface LoginStatus {
  /** Whether the plugin is applying at all. */
  enabled: boolean
  /** How many accounts can currently sign in. */
  accounts: number
  /** Whether the first-account setup window is open: true only while no account is stored. */
  firstRunSetup: boolean
  /** How many sessions are live in this process. */
  sessions: number
  /** Configured ceiling on concurrent sessions. */
  maxSessions: number
  /** Configured absolute session lifetime, in hours. */
  sessionLifetimeHours: number
  /** Whether this listener marks its cookies `Secure`, which is what HTTPS on the listener decides. */
  cookieSecure: boolean
  /** The authority signed into this activation's cookies, or `null` before the listener is bound. */
  authority: string | null
  /** Whether the configured bootstrap account landed on this startup. */
  bootstrapApplied: boolean
  /** The recent addresses this Host refused, newest first; empty when none were refused. */
  refusals: LoginRefusal[]
  /** How many sign-in attempts are currently inside the failure window, per account. */
  blockedAccounts: { username: string; retryAfterSeconds: number }[]
}

/**
 * One request this Host refused on address grounds.
 *
 * No credential belongs in this shape: it records the authority headers the fence looked at,
 * which is exactly what a reader needs to read back, and nothing a bystander should learn.
 */
export interface LoginRefusal {
  /** When it happened, canonical UTC. */
  at: string
  /** The HTTP method of the refused request. */
  method: string
  /** The path, as the Host saw it (mount prefix already removed). */
  path: string
  /** The `Host` header the request carried. */
  host: string
  /** The `Origin` it carried, when it carried one. */
  origin?: string
  /** The `Sec-Fetch-Site` it carried, when the browser attached one. */
  secFetchSite?: string
  /** The authority this listener does answer. */
  listener: string
}

/** The failure body both the page and the RPC channel return. */
export interface LoginFailure {
  code: LoginErrorCode
  /** Human-readable, safe to show, and never a credential value. */
  message: string
  /** The field a form control should mark invalid, when one applies. */
  field?: string
  /** What the reader can do about it, when that is not obvious from `message`. */
  hint?: string
  /** How long to wait, for the codes that are a wait rather than a fix. */
  retryAfterSeconds?: number
}

/** Parameters a stored digest was derived with, kept beside it so a default change never strands an account. */
export interface ScryptParams {
  /** CPU/memory cost. */
  N: number
  /** Block size. */
  r: number
  /** Parallelization. */
  p: number
  /** Derived key length in bytes. */
  keylen: number
}

/** One stored account exactly as the credential record holds it. */
export interface StoredAccount {
  /** Normalized login name, unique in the record. */
  username: string
  /** Unpadded base64url salt. */
  salt: string
  /** Unpadded base64url digest of the password under {@link ScryptParams}. */
  hash: string
  /** The parameters {@link hash} was derived with. */
  params: ScryptParams
  /** Creation time, canonical UTC. */
  createdAt: string
  /** When the password was last written, canonical UTC. */
  updatedAt: string
}

/** A thrown login failure; the route that catches it chooses the status. */
export class LoginError extends Error {
  /** The code this failure carries. */
  readonly code: LoginErrorCode
  /** The form field at fault, when one is. */
  readonly field: string | undefined
  /** The suggested remedy, when one is worth naming. */
  readonly hint: string | undefined
  /** Seconds of wait a caller owes before retrying, for the codes that are a wait. */
  readonly retryAfterSeconds: number | undefined

  /**
   * @param code - the vocabulary entry the reader acts on.
   * @param message - safe-to-show detail.
   * @param options - the field at fault, the remedy, and the remaining wait, all optional.
   */
  constructor(
    code: LoginErrorCode,
    message: string,
    options: { field?: string; hint?: string; retryAfterSeconds?: number } = {},
  ) {
    super(message)
    this.name = 'LoginError'
    this.code = code
    this.field = options.field
    this.hint = options.hint
    this.retryAfterSeconds = options.retryAfterSeconds
  }

  /**
   * Project this failure into the body both transports answer with.
   * @returns the code, the message, and whichever optional detail was set.
   */
  toFailure(): LoginFailure {
    return {
      code: this.code,
      message: this.message,
      ...(this.field === undefined ? {} : { field: this.field }),
      ...(this.hint === undefined ? {} : { hint: this.hint }),
      ...(this.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: this.retryAfterSeconds }),
    }
  }
}
