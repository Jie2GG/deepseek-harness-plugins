/**
 * Password digests and the two validation gates every account write passes.
 *
 * The digest is scrypt — a memory-hard function in `node:crypto`, so this plugin
 * ships no native dependency and no hash library. The salt, the cost parameters,
 * and the digest all travel together in the stored record, which is what lets a
 * later release raise the cost without stranding an account: verification
 * re-derives with the parameters that are recorded beside the digest, not with
 * whatever this version happens to default to.
 *
 * A password never leaves this module as a value. {@link verifyPassword} answers
 * a boolean, and the comparison is `timingSafeEqual` over fixed-length digests, so
 * neither the caller nor a timing observer reads back anything about the secret.
 *
 * @module @jie2gg/dsh-plugin-login/password
 */

import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { decodeBase64Url, encodeBase64Url, randomToken } from './base64url.ts'
import { LoginError } from './types.ts'
import type { ScryptParams, StoredAccount } from './types.ts'

/** The cost this plugin derives new digests with: 16 MiB of working memory, one thread. */
export const DEFAULT_SCRYPT_PARAMS: ScryptParams = Object.freeze({ N: 16384, r: 8, p: 1, keylen: 64 })

/** Salt length in bytes for a new digest. */
const SALT_BYTES = 16

/** A normalized login name: lowercase, and only characters that survive a form, a URL, and a copy. */
export const USERNAME_PATTERN = /^[a-z0-9._@-]{2,64}$/u

/** Shortest accepted password. A single sign in per day does not deserve a 64-character rule, but 8 is the floor. */
export const MIN_PASSWORD_LENGTH = 8

/** Longest accepted password, bounded so one form field cannot ask scrypt for an arbitrarily large input. */
export const MAX_PASSWORD_LENGTH = 128

/**
 * Derive a password digest.
 * @param password - the secret, used once and stored nowhere.
 * @param salt - the per-account salt.
 * @param params - the cost to pay.
 * @returns the digest bytes.
 */
function derive(password: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, params.keylen, { N: params.N, r: params.r, p: params.p }, (error, derived) => {
      if (error !== null) reject(error)
      else resolve(derived)
    })
  })
}

/**
 * Normalize and validate a login name.
 *
 * Trimming and lowercasing happen here, so the stored record holds exactly one
 * spelling of one name and a reader typing `Admin` reaches the account `admin`.
 * @param input - whatever the form or the page sent.
 * @returns the normalized name.
 * @throws {LoginError} `bad-input` when it is empty, over-long, or carries a character the pattern refuses.
 */
export function normalizeUsername(input: unknown): string {
  if (typeof input !== 'string') throw new LoginError('bad-input', 'A username is required.', { field: 'username' })
  const name = input.trim().toLowerCase()
  if (name === '') throw new LoginError('bad-input', 'A username is required.', { field: 'username' })
  if (!USERNAME_PATTERN.test(name)) {
    throw new LoginError('bad-input', 'A username must be 2 to 64 characters of lowercase letters, digits, and “._@-”.', {
      field: 'username',
      hint: 'Try: admin, ops, or you@example.com',
    })
  }
  return name
}

/**
 * Validate a password exactly as submitted, without trimming it.
 *
 * A password keeps its spaces: trimming one would silently change the secret a
 * user believes they set.
 * @param input - whatever the form or the page sent.
 * @returns the password as submitted.
 * @throws {LoginError} `bad-input` when it is missing, shorter than {@link MIN_PASSWORD_LENGTH}, or longer than {@link MAX_PASSWORD_LENGTH}.
 */
export function validatePassword(input: unknown): string {
  if (typeof input !== 'string' || input === '') {
    throw new LoginError('bad-input', 'A password is required.', { field: 'password' })
  }
  if (input.length < MIN_PASSWORD_LENGTH) {
    throw new LoginError('bad-input', `A password must be at least ${String(MIN_PASSWORD_LENGTH)} characters.`, {
      field: 'password',
      hint: 'Length is the only rule this plugin enforces.',
    })
  }
  if (input.length > MAX_PASSWORD_LENGTH) {
    throw new LoginError('bad-input', `A password must be at most ${String(MAX_PASSWORD_LENGTH)} characters.`, {
      field: 'password',
    })
  }
  return input
}

/**
 * Hash a new password into the shape the credential record stores.
 * @param password - the secret, already validated.
 * @param params - the cost, defaulting to {@link DEFAULT_SCRYPT_PARAMS}.
 * @param now - the timestamp to record, so a test can fix it.
 * @returns one stored account without its name, ready to be placed beside one.
 */
export async function hashPassword(
  password: string,
  params: ScryptParams = DEFAULT_SCRYPT_PARAMS,
  now: string = new Date().toISOString(),
): Promise<Pick<StoredAccount, 'salt' | 'hash' | 'params' | 'createdAt' | 'updatedAt'>> {
  const salt = randomBytes(SALT_BYTES)
  const digest = await derive(password, salt, params)
  return {
    salt: encodeBase64Url(salt),
    hash: encodeBase64Url(digest),
    params: { ...params },
    createdAt: now,
    updatedAt: now,
  }
}

/**
 * Check a candidate password against one stored account.
 * @param password - the candidate, exactly as submitted.
 * @param account - the stored account, whose recorded parameters decide the cost.
 * @returns true only when the recomputed digest equals the stored one.
 */
export async function verifyPassword(password: string, account: StoredAccount): Promise<boolean> {
  const salt = decodeBase64Url(account.salt)
  const expected = decodeBase64Url(account.hash)
  if (salt === undefined || expected === undefined || expected.byteLength !== account.params.keylen) return false
  let actual: Buffer
  try {
    actual = await derive(password, salt, account.params)
  } catch {
    // A cost parameter scrypt refuses — an N that is not a power of two, a cost
    // above the memory ceiling — is a damaged record, not a wrong password. Answering
    // false keeps one broken entry from throwing inside the provider chain, where the
    // connection would read a 503 for every request on the host.
    return false
  }
  // Equal length first: timingSafeEqual throws on a length mismatch, and a wrong
  // cost parameter in a damaged record is a mismatch, not a crash.
  return actual.byteLength === expected.byteLength && timingSafeEqual(actual, expected)
}

/**
 * A digest-shaped placeholder for a failed lookup, so an unknown username costs the
 * same scrypt work as a wrong password and cannot be told apart by timing alone.
 * @returns a random token that will not match any stored digest.
 */
export function decoyToken(): string {
  return randomToken(20)
}
