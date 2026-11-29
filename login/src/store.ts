/**
 * The two durable records this plugin owns, and every read and write of an account.
 *
 * Both live in the Harness credential store, addressed `login/<id>`, because the
 * store's whole rule is that configuration carries references and never secrets.
 * That rule matters more here than in most plugins: an account list is exactly the
 * thing a settings screen wants to display, and a list that carried passwords would
 * carry them into a synced, human-readable file. What is stored instead is a salted
 * scrypt digest — not a secret, but still nothing a repository should diffuse — and
 * a 32-byte signing key.
 *
 * A damaged record fails loudly rather than being reset. Silently minting a fresh
 * secret would invalidate every signed-in browser at once, and silently treating an
 * unreadable account list as empty would lock everyone out with a message that says
 * the opposite. The reader gets the record key and the field that broke.
 *
 * @module @jie2gg/dsh-plugin-login/store
 */

import { credentialKey } from '@deepseek-ai/dsh-credentials'
import type { CredentialProvider, CredentialRecord } from '@deepseek-ai/dsh-credentials'
import { decodeBase64Url, randomToken } from './base64url.ts'
import { DEFAULT_SCRYPT_PARAMS, hashPassword, normalizeUsername, validatePassword, verifyPassword } from './password.ts'
import { LoginError } from './types.ts'
import type { AccountView, ScryptParams, StoredAccount } from './types.ts'

/** The account list, in the grammar the seam gives this plugin: `<scope>/<id>`. */
export const ACCOUNTS_KEY = credentialKey('login', 'accounts')

/** The session-cookie signing key. */
export const SECRET_KEY = credentialKey('login', 'session-secret')

/** Format version of the account payload this version writes and accepts. */
const ACCOUNTS_VERSION = 1

/** Format version of the secret payload this version writes and accepts. */
const SECRET_VERSION = 1

/** Signing key length in bytes, matching the default Token provider's. */
const SECRET_BYTES = 32

/** Whether a value is a plain object, and not an array or null. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** One safe-to-name reason a payload is unreadable. */
function corrupt(what: string): LoginError {
  return new LoginError('storage-error', `The stored ${what} is not in a format this version can read.`, {
    hint: 'Fix or remove the record in the credential store; this plugin will not rewrite it on its own.',
  })
}

/** Validate and copy one stored account out of a JSON payload. */
function parseAccount(value: unknown): StoredAccount {
  if (!isRecord(value)) throw corrupt('login account list')
  const { username, salt, hash, params, createdAt, updatedAt } = value
  if (typeof username !== 'string' || !/^[a-z0-9._@-]{2,64}$/u.test(username)) throw corrupt('login account list')
  if (typeof salt !== 'string' || decodeBase64Url(salt) === undefined) throw corrupt('login account list')
  if (typeof hash !== 'string' || decodeBase64Url(hash) === undefined) throw corrupt('login account list')
  if (!isRecord(params)) throw corrupt('login account list')
  const { N, r, p, keylen } = params
  if (
    typeof N !== 'number' || typeof r !== 'number' || typeof p !== 'number' || typeof keylen !== 'number'
    || !Number.isSafeInteger(N) || !Number.isSafeInteger(r) || !Number.isSafeInteger(p) || !Number.isSafeInteger(keylen)
    || N < 2 || (N & (N - 1)) !== 0 || r < 1 || p < 1 || keylen < 16
  ) {
    throw corrupt('login account list')
  }
  if (typeof createdAt !== 'string' || typeof updatedAt !== 'string') throw corrupt('login account list')
  const params_: ScryptParams = { N, r, p, keylen }
  return { username, salt, hash, params: params_, createdAt, updatedAt }
}

/** Read the account array out of a stored record, treating an absent record as an empty list. */
function parseAccounts(record: CredentialRecord | undefined): StoredAccount[] {
  if (record === undefined) return []
  if (record.kind !== 'grant' || !isRecord(record.payload)) throw corrupt('login account list')
  const payload = record.payload as { version?: unknown; accounts?: unknown }
  if (payload.version !== ACCOUNTS_VERSION || !Array.isArray(payload.accounts)) throw corrupt('login account list')
  const accounts = payload.accounts.map(parseAccount)
  const seen = new Set<string>()
  for (const account of accounts) {
    if (seen.has(account.username)) throw corrupt('login account list')
    seen.add(account.username)
  }
  return accounts
}

/** Project one stored account into the only shape a reader may see. */
function viewOf(account: StoredAccount): AccountView {
  return { username: account.username, createdAt: account.createdAt, updatedAt: account.updatedAt }
}

/** Reads and writes this plugin's accounts and its signing secret. */
export class AccountStore {
  private readonly credentials: CredentialProvider
  /** Serializes this process's writes, so two page actions cannot interleave a read-modify-write. */
  private queue: Promise<unknown> = Promise.resolve()

  /** @param credentials - the Host credential provider (`ctx.credentials`). */
  constructor(credentials: CredentialProvider) {
    this.credentials = credentials
  }

  /**
   * Read every stored account.
   * @returns the accounts, sorted by name for a stable page.
   */
  async list(): Promise<StoredAccount[]> {
    let record: CredentialRecord | undefined
    try {
      record = await this.credentials.readRecord(ACCOUNTS_KEY)
    } catch (error: unknown) {
      throw this.refused('read', error)
    }
    return parseAccounts(record).sort((left, right) => left.username.localeCompare(right.username))
  }

  /**
   * How many accounts can sign in right now.
   * @returns the account count.
   */
  async count(): Promise<number> {
    return (await this.list()).length
  }

  /**
   * Create one account.
   * @param usernameInput - the name as typed; normalized here.
   * @param password - the secret as typed; never stored as-is.
   * @returns the new account's view.
   */
  async add(usernameInput: unknown, password: unknown): Promise<AccountView> {
    const username = normalizeUsername(usernameInput)
    const secret = validatePassword(password)
    const digest = await hashPassword(secret)
    return this.write(accounts => {
      if (accounts.some(account => account.username === username)) {
        throw new LoginError('exists', `The account “${username}” already exists.`, {
          field: 'username',
          hint: 'Set its password instead, or choose another name.',
        })
      }
      const created: StoredAccount = { username, ...digest }
      return { accounts: [...accounts, created], result: viewOf(created) }
    })
  }

  /**
   * Remove one account, and with it its ability to sign in.
   * @param usernameInput - the name as typed.
   * @returns the removed account's view.
   */
  async remove(usernameInput: unknown): Promise<AccountView> {
    const username = normalizeUsername(usernameInput)
    return this.write(accounts => {
      const found = accounts.find(account => account.username === username)
      if (found === undefined) throw new LoginError('not-found', `No account named “${username}” is stored.`, { field: 'username' })
      return { accounts: accounts.filter(account => account.username !== username), result: viewOf(found) }
    })
  }

  /**
   * Replace one account's password, leaving its name and creation time in place.
   * @param usernameInput - the name as typed.
   * @param password - the new secret.
   * @returns the account's view with a fresh `updatedAt`.
   */
  async setPassword(usernameInput: unknown, password: unknown): Promise<AccountView> {
    const username = normalizeUsername(usernameInput)
    const secret = validatePassword(password)
    const digest = await hashPassword(secret)
    return this.write(accounts => {
      const found = accounts.find(account => account.username === username)
      if (found === undefined) throw new LoginError('not-found', `No account named “${username}” is stored.`, { field: 'username' })
      const updated: StoredAccount = {
        ...found,
        salt: digest.salt,
        hash: digest.hash,
        params: digest.params,
        updatedAt: digest.updatedAt,
      }
      return { accounts: accounts.map(account => (account.username === username ? updated : account)), result: viewOf(updated) }
    })
  }

  /**
   * Check one sign-in attempt.
   *
   * An unknown username still pays one scrypt derivation, so a caller cannot tell a
   * missing account from a wrong password by how long the answer took.
   * @param usernameInput - the name as submitted.
   * @param passwordInput - the secret as submitted.
   * @returns the matching account, or `undefined` when the pair does not.
   * @throws {LoginError} `bad-input` when either value is unusable as submitted.
   */
  async authenticate(usernameInput: unknown, passwordInput: unknown): Promise<StoredAccount | undefined> {
    const username = normalizeUsername(usernameInput)
    const password = validatePassword(passwordInput)
    const accounts = await this.list()
    const found = accounts.find(account => account.username === username)
    if (found === undefined) {
      await hashPassword(password, DEFAULT_SCRYPT_PARAMS).catch(() => undefined)
      return undefined
    }
    return (await verifyPassword(password, found)) ? found : undefined
  }

  /**
   * Load, or mint once, the signing key for session cookies.
   * @returns the 32-byte key this activation holds in memory for every synchronous verification.
   */
  async initializeSecret(): Promise<Buffer> {
    const generated = { version: SECRET_VERSION, secret: randomToken(SECRET_BYTES) }
    let record: CredentialRecord | undefined
    try {
      record = await this.credentials.modifyRecord(SECRET_KEY, (current) => {
        if (current !== undefined) {
          // Reading it here is the validation: a damaged key must fail activation
          // rather than be replaced behind the browsers that still hold its cookies.
          this.secretFrom(current)
          return Promise.resolve(undefined)
        }
        return Promise.resolve({ kind: 'grant', payload: generated })
      })
    } catch (error: unknown) {
      if (error instanceof LoginError) throw error
      throw this.refused('read or create', error)
    }
    const secret = record === undefined ? undefined : this.secretFrom(record)
    if (secret === undefined) throw corrupt('login session signing key')
    return secret
  }

  /** Decode the stored signing key, refusing a format this version cannot read. */
  private secretFrom(record: CredentialRecord): Buffer | undefined {
    if (record.kind !== 'grant' || !isRecord(record.payload)) throw corrupt('login session signing key')
    const payload = record.payload as { version?: unknown; secret?: unknown }
    if (payload.version !== SECRET_VERSION) throw corrupt('login session signing key')
    if (typeof payload.secret !== 'string') throw corrupt('login session signing key')
    const decoded = decodeBase64Url(payload.secret)
    if (decoded === undefined) throw corrupt('login session signing key')
    if (decoded.byteLength !== SECRET_BYTES) throw corrupt('login session signing key')
    return decoded
  }

  /**
   * One serialized read-modify-write of the account list.
   * @param decide - given the accounts as they stand at the moment the write is exclusive, return the next list and the value to hand back.
   * @returns whatever `decide` produced.
   */
  private write<T>(decide: (accounts: StoredAccount[]) => { accounts: StoredAccount[]; result: T }): Promise<T> {
    const run = this.queue.then(async (): Promise<T> => {
      const current = await this.list()
      const { accounts, result } = decide(current)
      const payload = { version: ACCOUNTS_VERSION, accounts }
      try {
        await this.credentials.modifyRecord(ACCOUNTS_KEY, async () => ({ kind: 'grant', payload } as CredentialRecord))
      } catch (error: unknown) {
        throw this.refused('save', error)
      }
      return result
    })
    // A failure must not poison the chain: every later write still runs.
    this.queue = run.catch(() => undefined)
    return run
  }

  /** Name a credential-store failure without repeating its message verbatim into a page. */
  private refused(action: string, error: unknown): LoginError {
    const message = error instanceof Error ? error.message : String(error)
    return new LoginError('storage-error', `The plugin could not ${action} its stored accounts.`, {
      hint: message.slice(0, 512),
    })
  }
}
