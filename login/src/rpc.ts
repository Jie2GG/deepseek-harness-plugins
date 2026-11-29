/**
 * The browser-facing route handler behind the settings page: one JSON-RPC-shaped
 * endpoint on the shared `/api` channel.
 *
 * A third-party bundle has no Typert generator run, so the page does not get a
 * generated `ctx.remote` namespace; it calls this exact route instead. The channel
 * already carries the Host's trust fence and its authentication policy, and answers
 * 403 to every non-owner Peer, so only a signed-in browser — a launch token, a
 * pairing code, or one of this plugin's own sessions — can reach it at all. The
 * route therefore adds no credential check of its own; it adds a method allowlist.
 *
 * Values cross this boundary in one direction only for a secret: a password goes in,
 * and no answer carries it or its digest back out.
 *
 * @module @jie2gg/dsh-plugin-login/rpc
 */

import type { AccountView, LoginFailure, LoginStatus, RpcMethod } from './types.ts'
import { LoginError, RPC_METHODS, STATUS_OF } from './types.ts'
import type { AccountStore } from './store.ts'
import type { SessionTable } from './sessions.ts'

/** The methods a GET may invoke, since a GET carries no body. */
const READ_ONLY: readonly string[] = ['status', 'list']

/** The operations this channel exposes. */
export interface RpcDeps {
  /** Where the accounts live. */
  store: AccountStore
  /** Which sessions are live right now. */
  sessions: SessionTable
  /** The posture of this activation, assembled by the plugin scope that owns the config and its records. */
  status: () => LoginStatus | Promise<LoginStatus>
}

/**
 * Read the method and parameters out of one request.
 * @param request - the incoming Fetch request on the shared channel.
 * @returns the allowlisted method and the parameters object it asked for.
 * @throws {LoginError} `bad-input` for anything else.
 */
async function decode(request: Request): Promise<{ method: RpcMethod; params: Record<string, unknown> }> {
  if (request.method === 'GET' || request.method === 'HEAD') {
    const name = new URL(request.url).searchParams.get('method') ?? 'list'
    if (!READ_ONLY.includes(name)) {
      throw new LoginError('bad-input', `GET is only accepted for the read-only methods: ${READ_ONLY.join(', ')}.`)
    }
    return { method: name as RpcMethod, params: {} }
  }
  if (request.method !== 'POST') {
    throw new LoginError('bad-input', 'This route accepts GET, HEAD, and POST only.')
  }
  let body: unknown
  try {
    body = await request.json()
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message.slice(0, 256) : undefined
    throw new LoginError('bad-input', 'The request body is not JSON.', detail === undefined ? {} : { hint: detail })
  }
  const record = (body ?? {}) as Record<string, unknown>
  const name = typeof record.method === 'string' ? record.method : ''
  if (!(RPC_METHODS as readonly string[]).includes(name)) {
    throw new LoginError('bad-input', `Unknown method “${name}”. Expected one of: ${RPC_METHODS.join(', ')}.`, { field: 'method' })
  }
  const params = typeof record.params === 'object' && record.params !== null ? record.params as Record<string, unknown> : {}
  return { method: name as RpcMethod, params }
}

/**
 * Call one operation by name.
 * @param deps - the store, the sessions, and the status reader.
 * @param method - an already-allowlisted method.
 * @param params - its parameters.
 * @returns the JSON result for the page.
 */
async function dispatch(deps: RpcDeps, method: RpcMethod, params: Record<string, unknown>): Promise<unknown> {
  switch (method) {
    case 'status':
      return await deps.status()
    case 'list':
      return {
        accounts: (await deps.store.list()).map(
          account => ({ username: account.username, createdAt: account.createdAt, updatedAt: account.updatedAt } satisfies AccountView),
        ),
        sessions: deps.sessions.views(),
      }
    case 'add':
      return await deps.store.add(params.username, params.password)
    case 'remove':
      return await deps.store.remove(params.username)
    case 'setPassword':
      return await deps.store.setPassword(params.username, params.password)
    case 'revoke': {
      // A row addresses its session by the identifier the page was shown, because that
      // is the only handle a page has. An ambiguous prefix is refused rather than
      // guessed at: ending the wrong browser's session is not a rounding error.
      const id = typeof params.id === 'string' ? params.id.trim() : ''
      const outcome = await deps.sessions.revokePrefix(id)
      if (outcome.kind === 'revoked') return { username: outcome.username, id }
      if (outcome.kind === 'ambiguous') {
        throw new LoginError('bad-input', `More than one live session starts with “${id}”. Reload the page and try again.`, { field: 'id' })
      }
      throw new LoginError('not-found', `No live session starts with “${id}”. It may have ended on its own.`, { field: 'id' })
    }
  }
}

/**
 * Build the Fetch handler that dispatches to {@link RpcDeps}.
 * @param deps - the operations this channel serves.
 * @returns a handler for one request.
 */
export function createRpcHandler(deps: RpcDeps): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    const answer = (body: unknown, status: number, headers: Record<string, string> = {}): Response =>
      new Response(JSON.stringify(body), {
        status,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          ...headers,
        },
      })
    try {
      const { method, params } = await decode(request)
      const result = await dispatch(deps, method, params)
      return answer({ ok: true, result }, 200)
    } catch (error: unknown) {
      if (error instanceof LoginError) {
        const failure: LoginFailure = error.toFailure()
        return answer({ ok: false, error: failure }, STATUS_OF[error.code])
      }
      const message = error instanceof Error ? error.message : String(error)
      return answer({ ok: false, error: { code: 'internal', message: `login: ${message}`.slice(0, 512) } satisfies LoginFailure }, 500)
    }
  }
}
