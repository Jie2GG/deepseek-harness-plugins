/**
 * Base64url without padding: the alphabet every credential this plugin mints or
 * reads is written in, so a Cookie value, a salt, and a digest all stay cookie-safe
 * and comparable byte for byte.
 *
 * The decoder round-trips before it accepts a value, so a string that only *looks*
 * like base64url — a padded spelling, a stray `+`, a length no byte sequence could
 * produce — is refused instead of silently decoding to different bytes.
 *
 * @module @jie2gg/dsh-plugin-login/base64url
 */

import { randomBytes } from 'node:crypto'

/** The unpadded base64url alphabet, and nothing else. */
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/u

/**
 * Encode bytes as unpadded base64url.
 * @param value - the bytes to write.
 * @returns the cookie-safe spelling of those bytes.
 */
export function encodeBase64Url(value: Uint8Array): string {
  return Buffer.from(value)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/u, '')
}

/**
 * Decode an unpadded base64url string, rejecting any spelling that is not canonical.
 * @param value - the candidate text.
 * @returns the bytes, or `undefined` when the text is not canonical base64url.
 */
export function decodeBase64Url(value: string): Buffer | undefined {
  if (!BASE64URL_PATTERN.test(value) || value.length % 4 === 1) return undefined
  const padding = '='.repeat((4 - (value.length % 4)) % 4)
  const decoded = Buffer.from(value.replaceAll('-', '+').replaceAll('_', '/') + padding, 'base64')
  return encodeBase64Url(decoded) === value ? decoded : undefined
}

/**
 * Mint one random credential in its transport spelling.
 * @param bytes - how many random bytes to draw.
 * @returns those bytes as unpadded base64url.
 */
export function randomToken(bytes: number): string {
  return encodeBase64Url(randomBytes(bytes))
}
