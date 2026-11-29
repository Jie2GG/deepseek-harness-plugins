/**
 * What a deployment may tune about this plugin, and the defaults it gets otherwise.
 *
 * Every field has a default, because the honest default for an authentication
 * plugin is the one that changes nothing until someone asks it to: the launch-Token
 * path keeps working, no account exists yet, and the only visible additions are an
 * empty `/login` page and one settings section.
 *
 * Nothing here is secret. A password never enters configuration — it is derived into
 * the credential record {@link ./store.ts} owns — and `bootstrap.passwordRef` names a
 * credential reference rather than holding a value, which is the same rule the rest
 * of the product follows for a key.
 *
 * Fields are read when the plugin activates, so editing one restarts the plugin and
 * retires its live sessions: a session minted under an older lifetime is not
 * silently re-dated by a new number.
 *
 * @module @jie2gg/dsh-plugin-login/config
 */

import z from '@deepseek-ai/schemastery'

/** One declared login account: a name, and where its password comes from. */
export interface BootstrapAccount {
  /** The login name, normalized on use. Empty means no bootstrap. */
  username: string
  /** Credential reference holding the bootstrap password. Empty means no bootstrap. */
  passwordRef: string
}

/** The plugin's own configuration, after validation. */
export interface LoginConfig {
  /** Master switch. Off, the plugin registers no provider, no route, and no page, and its stored records stay untouched. */
  enabled: boolean
  /** Absolute session lifetime in hours; a session is asked to sign in again when it runs out, and is never renewed in place. */
  sessionLifetimeHours: number
  /** Ceiling on simultaneous sessions in this process; the least recently used gives way above it. */
  maxSessions: number
  /** Failed attempts one username may accumulate inside the window before it is held. */
  maxFailures: number
  /** How long a failed attempt keeps counting, in seconds. */
  failureWindowSeconds: number
  /** Floor on the interval between attempts for one username, in milliseconds; it also spaces out successes. */
  minLoginIntervalMs: number
  /** Whether an unauthenticated browser navigation to a page path is redirected to the login page instead of answering 401. */
  redirectUnauthenticated: boolean
  /**
   * Whether the root path is claimed too, which is what makes an outside visitor land on
   * the password page instead of on a 401 or on another plugin's token-and-pairing page.
   *
   * On by default, because a host that mounted a login plugin expects a reader at `/` to be
   * asked for a password. Three answers deliberately stay with their owner and are never
   * redirected: the printed `?token=` launch URL, the `?login=qr` exchange, and a browser
   * that already holds any credential. The token-and-pairing page remains reachable at
   * `/?login=token`, which is where the login page links.
   */
  claimRoot: boolean
  /**
   * Whether the first account may be created by the first visitor to reach an empty host.
   *
   * This is a bootstrap window, not an open registration: while the stored account list is
   * empty the sign-in page becomes a "set the first account" form, and the window closes the
   * moment one account exists. Off, an empty host says so and only an already-signed-in owner
   * (launch token, pairing, QR) or a `bootstrap` reference can create an account.
   */
  firstRunSetup: boolean
  /** Optional first account, so a deployment with no browser session yet can get one without the settings page. */
  bootstrap: BootstrapAccount
}

/** A bounded positive integer; the ceiling is a sanity limit, not the policy. */
const positiveBounded = (max: number) => z.natural().min(1).max(max)

/** Validate the shape, then the one cross-field rule the schema cannot state. */
export const Config: z<LoginConfig> = z.object({
  enabled: z.boolean().default(true),
  sessionLifetimeHours: positiveBounded(8760).default(12),
  maxSessions: positiveBounded(128).default(16),
  maxFailures: positiveBounded(100).default(8),
  failureWindowSeconds: positiveBounded(86_400).default(60),
  minLoginIntervalMs: z.natural().max(10_000).default(200),
  redirectUnauthenticated: z.boolean().default(true),
  claimRoot: z.boolean().default(true),
  firstRunSetup: z.boolean().default(true),
  bootstrap: z
    .object({
      username: z.string().default(''),
      passwordRef: z.string().default(''),
    })
    .default({ username: '', passwordRef: '' }),
})
