/**
 * A bounded failure window, so one network caller cannot spend an evening trying
 * passwords.
 *
 * The key is a username, not an address. Behind a reverse proxy every remote browser
 * arrives from the proxy's own address, which would make an address-keyed limit a
 * lockout of the whole deployment for the price of one guessing script; a username
 * key punishes the guesser and, in exchange, tells the reader plainly that a named
 * account is temporarily resting.
 *
 * State is process-local and holds timestamps, not counters, so the window is exact:
 * a blocked name frees itself at the moment its oldest failure falls out of it, with
 * no cleanup job to forget to run.
 *
 * @module @jie2gg/dsh-plugin-login/limiter
 */

/** Whether a name may try now, and how long it must wait if it may not. */
export interface AttemptState {
  /** Failures still inside the window. */
  failures: number
  /** Milliseconds until the window frees this name; zero when it is free now. */
  retryAfterMs: number
}

/** Counts failures per key inside a sliding window. */
export class FailureWindow {
  private readonly stamps = new Map<string, number[]>()

  /**
   * @param maxFailures - failures allowed inside the window before the key is held.
   * @param windowMs - how long a failure keeps counting.
   * @param maxKeys - ceiling on tracked keys, so a caller spraying names cannot grow memory without bound.
   */
  constructor(
    private readonly maxFailures: number,
    private readonly windowMs: number,
    private readonly maxKeys = 512,
  ) {}

  /**
   * The failures of one key that still count.
   * @param key - the tracked name.
   * @param now - the current time in milliseconds.
   * @returns the surviving timestamps, written back so the next read is cheaper.
   */
  private recent(key: string, now: number): number[] {
    const stored = this.stamps.get(key)
    if (stored === undefined) return []
    const live = stored.filter(stamp => stamp > now - this.windowMs)
    if (live.length === 0) this.stamps.delete(key)
    else this.stamps.set(key, live)
    return live
  }

  /**
   * Ask whether a key may attempt now.
   * @param key - the tracked name.
   * @param now - the current time in milliseconds.
   * @returns the failure count and, when the key is held, the remaining wait.
   */
  state(key: string, now: number = Date.now()): AttemptState {
    const live = this.recent(key, now)
    if (live.length < this.maxFailures) return { failures: live.length, retryAfterMs: 0 }
    const oldest = live.reduce((earliest, stamp) => (stamp < earliest ? stamp : earliest), live[0] as number)
    const retryAfterMs = oldest + this.windowMs - now
    return { failures: live.length, retryAfterMs: retryAfterMs > 0 ? retryAfterMs : 0 }
  }

  /**
   * Whether a key is currently held.
   * @param key - the tracked name.
   * @param now - the current time in milliseconds.
   * @returns true when the window is already full.
   */
  blocked(key: string, now: number = Date.now()): boolean {
    return this.state(key, now).retryAfterMs > 0
  }

  /**
   * Record one failure.
   * @param key - the tracked name.
   * @param now - the current time in milliseconds.
   * @returns the state after the failure landed.
   */
  record(key: string, now: number = Date.now()): AttemptState {
    const live = this.recent(key, now)
    live.push(now)
    this.stamps.set(key, live)
    if (this.stamps.size > this.maxKeys) {
      // Evict the key whose most recent failure is oldest: the one nobody is
      // currently being refused for.
      let coldest: { key: string; last: number } | undefined
      for (const [candidate, stamps] of this.stamps) {
        const last = stamps[stamps.length - 1] ?? 0
        if (coldest === undefined || last < coldest.last) coldest = { key: candidate, last }
      }
      if (coldest !== undefined && coldest.key !== key) this.stamps.delete(coldest.key)
    }
    return this.state(key, now)
  }

  /**
   * Forget a key, which is what a success does to its own failures.
   * @param key - the tracked name.
   */
  clear(key: string): void {
    this.stamps.delete(key)
  }

  /** How many keys are being watched, for the status view. */
  get tracked(): number {
    return this.stamps.size
  }

  /**
   * The keys currently held out, with how long each still waits.
   *
   * A reader who is told "too many attempts" and then succeeds on the next try deserves an
   * answer to why: this is the state the page shows, read off the same window that decides
   * the refusal, so the two cannot disagree.
   * @param now - the current time in milliseconds.
   * @returns one row per held key, longest wait first.
   */
  held(now: number = Date.now()): { username: string; retryAfterSeconds: number }[] {
    const rows: { username: string; retryAfterSeconds: number }[] = []
    for (const key of [...this.stamps.keys()]) {
      const state = this.state(key, now)
      if (state.retryAfterMs > 0) rows.push({ username: key, retryAfterSeconds: Math.ceil(state.retryAfterMs / 1000) })
    }
    return rows.sort((left, right) => right.retryAfterSeconds - left.retryAfterSeconds)
  }
}

/** Wait out a delay. */
function sleep(milliseconds: number): Promise<void> {
  return new Promise(resolve => {
    setTimeout(resolve, milliseconds)
  })
}

/**
 * Spaces the attempts one account may make, so a script cannot ask this Host to run
 * scrypt as fast as it can open requests.
 *
 * The wait lands on the response, not on the caller: a legitimate reader who
 * mistypes twice in a row just gets a slightly slower answer, and no attempt is ever
 * refused for arriving too soon.
 */
export class Pacer {
  private readonly last = new Map<string, number>()

  /** @param intervalMs - the minimum spacing between attempts for one key. */
  constructor(private readonly intervalMs: number) {}

  /**
   * Take this key's turn, waiting if the previous turn has not finished spacing out.
   * @param key - usually the normalized username.
   * @returns resolution once the attempt may proceed.
   */
  async wait(key: string): Promise<void> {
    if (this.intervalMs <= 0) return
    const now = Date.now()
    const previous = this.last.get(key) ?? 0
    const start = Math.max(now, previous)
    if (this.last.size > 512) this.last.clear()
    this.last.set(key, start + this.intervalMs)
    const delay = start - now
    if (delay > 0) await sleep(delay)
  }

  /** How many keys are being spaced. */
  get tracked(): number {
    return this.last.size
  }
}
