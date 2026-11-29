/**
 * The session Cookie this plugin mints and reads.
 *
 * The format deliberately mirrors the default Token provider's v2 API cookie —
 * `v1.<base64url body>.<base64url HMAC-SHA256>` — because the properties that make
 * that cookie safe are the ones an outside browser needs here too: the value is
 * signed, it is bound to one *authority* (scheme plus host plus port), and it
 * carries a fixed issue and expiry time that validation never renews.
 *
 * The name is deliberately **not** the Token provider's name. Cookie names are
 * derived from the authority, so one browser signed in to several Harness homes on
 * one hostname holds several cookies; a distinct `dsh-login-` prefix keeps this
 * plugin's credential out of the Token provider's cleanup pass, and keeps the two
 * signing secrets — one per credential record — from ever being read by the wrong
 * verifier.
 *
 * @module @jie2gg/dsh-plugin-login/cookie
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { ConnectionTrustRequest } from '@deepseek-ai/dsh-client-connection'
import { decodeBase64Url, encodeBase64Url } from './base64url.ts'

/** Name prefix of this plugin's cookie, chosen so it cannot collide with `dsh-auth-`. */
export const COOKIE_PREFIX = 'dsh-login-'

/** The payload version this version writes, and the only one it accepts. */
export const COOKIE_VERSION = 1

/** One signed session: which authority it belongs to, which session it names, and its fixed lifetime. */
export interface SessionCookie {
  /** Format version. */
  v: number
  /** The signed-in audience: `host:port` over HTTP, full origin over HTTPS. */
  authority: string
  /** The session id this cookie presents, which the live session table resolves. */
  sid: string
  /** Issue time, milliseconds since the epoch. */
  iat: number
  /** Absolute expiry, milliseconds since the epoch. */
  exp: number
}

/**
 * Read one request header from either carrier shape.
 * @param headers - a Fetch `Headers` or a node:http header record.
 * @param name - the header to read, lowercased as both carriers store it.
 * @returns the single string value, or `undefined`.
 */
function header(headers: ConnectionTrustRequest['headers'], name: string): string | undefined {
  if (headers instanceof Headers) return headers.get(name) ?? undefined
  const value = headers[name]
  return typeof value === 'string' ? value : undefined
}

/**
 * The authority a cookie is bound to, under the same rule the Token provider uses.
 *
 * HTTPS names the full origin, so an HTTP cookie can never authenticate to a TLS
 * listener on the same host and port. HTTP keeps the bare `host:port` spelling it
 * already used, so a deployment that stays plain HTTP is unaffected by scheme
 * normalization.
 * @param headers - the request headers carrying `Host`.
 * @param secure - whether the receiving listener serves TLS; only that decides.
 * @returns the audience, or `undefined` when no usable `Host` arrived.
 */
export function requestAuthority(headers: ConnectionTrustRequest['headers'], secure: boolean): string | undefined {
  const host = header(headers, 'host')
  if (host === undefined) return undefined
  try {
    const url = new URL(`${secure ? 'https:' : 'http:'}//${host}`)
    return secure ? url.origin : url.host
  } catch {
    return undefined
  }
}

/**
 * The cookie name for one authority.
 * @param authority - the audience {@link requestAuthority} produced.
 * @returns the prefixed, digest-named cookie key.
 */
export function cookieName(authority: string): string {
  return COOKIE_PREFIX + encodeBase64Url(createHash('sha256').update(authority).digest())
}

/**
 * The cookie pairs a request presents, without reimplementing cookie decoding.
 * @param headerValue - the raw `Cookie` header.
 * @returns each `name=value` split into its two parts.
 */
function cookiePairs(headerValue: string): [string, string][] {
  const pairs: [string, string][] = []
  for (const segment of headerValue.split(';')) {
    const at = segment.indexOf('=')
    if (at !== -1) pairs.push([segment.slice(0, at).trim(), segment.slice(at + 1).trim()])
  }
  return pairs
}

/**
 * Read one cookie off a request.
 * @param headers - the request headers.
 * @param name - the exact cookie name to find.
 * @returns the first value of that name, or `undefined`.
 */
export function readCookie(headers: ConnectionTrustRequest['headers'], name: string): string | undefined {
  const raw = header(headers, 'cookie')
  if (raw === undefined) return undefined
  return cookiePairs(raw).find(([candidate]) => candidate === name)?.[1]
}

/**
 * Sign a session payload.
 * @param payload - the session facts to bind.
 * @param secret - this activation's signing key.
 * @returns the cookie value: version, body, and signature, each base64url where it needs to be.
 */
export function signSessionCookie(payload: SessionCookie, secret: Buffer): string {
  const body = encodeBase64Url(Buffer.from(JSON.stringify(payload), 'utf8'))
  return `v${String(payload.v)}.${body}.${encodeBase64Url(createHmac('sha256', secret).update(body).digest())}`
}

/**
 * Verify a cookie value, its signature, its authority binding, and its lifetime.
 * @param value - the cookie value the browser presented.
 * @param secret - this activation's signing key.
 * @param authority - the audience the request is speaking to.
 * @param now - the current time, so a test can place a cookie either side of expiry.
 * @returns the payload, or `undefined` for anything malformed, unsigned, mis-bound, or expired.
 */
export function verifySessionCookie(
  value: string,
  secret: Buffer,
  authority: string,
  now: number,
): SessionCookie | undefined {
  const parts = value.split('.')
  const [version, body, encodedSignature] = parts
  if (parts.length !== 3 || version !== `v${String(COOKIE_VERSION)}` || body === undefined || encodedSignature === undefined) {
    return undefined
  }
  const actual = decodeBase64Url(encodedSignature)
  if (actual === undefined) return undefined
  const expected = createHmac('sha256', secret).update(body).digest()
  if (actual.byteLength !== expected.byteLength || !timingSafeEqual(actual, expected)) return undefined
  const bodyBytes = decodeBase64Url(body)
  if (bodyBytes === undefined) return undefined
  let decoded: unknown
  try {
    decoded = JSON.parse(bodyBytes.toString('utf8'))
  } catch {
    return undefined
  }
  const record = decoded as Partial<SessionCookie> | null
  if (
    record === null
    || typeof record !== 'object'
    || record.v !== COOKIE_VERSION
    || typeof record.authority !== 'string'
    || typeof record.sid !== 'string'
    || record.sid.length === 0
    || typeof record.iat !== 'number'
    || !Number.isSafeInteger(record.iat)
    || typeof record.exp !== 'number'
    || !Number.isSafeInteger(record.exp)
  ) {
    return undefined
  }
  // The signature alone would let a cookie minted for one authority be replayed on
  // another port of the same host, which is exactly the shape a browser's shared
  // cookie jar makes easy.
  if (record.authority !== authority) return undefined
  if (record.iat > now || record.exp <= now || record.exp <= record.iat) return undefined
  return { v: COOKIE_VERSION, authority: record.authority, sid: record.sid, iat: record.iat, exp: record.exp }
}

/**
 * Serialize the fixed session-cookie attributes.
 * @param name - the authority-derived cookie name.
 * @param value - the signed value.
 * @param expiresAt - absolute expiry in milliseconds.
 * @param maxAgeSeconds - the same lifetime in seconds, for `Max-Age`.
 * @param secure - whether the receiving listener serves TLS.
 * @returns one `Set-Cookie` line.
 */
export function sessionCookieHeader(
  name: string,
  value: string,
  expiresAt: number,
  maxAgeSeconds: number,
  secure: boolean,
): string {
  const attributes = `${name}=${value}; Max-Age=${String(maxAgeSeconds)}; Path=/; Expires=${new Date(expiresAt).toUTCString()}; HttpOnly; SameSite=Strict`
  return secure ? `${attributes}; Secure` : attributes
}

/**
 * Serialize the deletion of one cookie name on this authority.
 * @param name - the cookie to drop.
 * @param secure - whether the receiving listener serves TLS; a `Secure` cookie needs a `Secure` deletion.
 * @returns one `Set-Cookie` line with an empty value and zero lifetime.
 */
export function expireCookieHeader(name: string, secure: boolean): string {
  const attributes = `${name}=; Max-Age=0; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Strict`
  return secure ? `${attributes}; Secure` : attributes
}
