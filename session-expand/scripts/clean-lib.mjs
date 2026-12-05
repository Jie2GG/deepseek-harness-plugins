/**
 * Empty the compiled output before a build, so `lib/` can only ever hold what the
 * `src/` beside it produced: `tsc` writes and overwrites but never forgets, and this
 * package ships `lib/`, so a stale artifact would ride into every install that follows.
 *
 * The directory is removed rather than pruned file by file — the point is to make every
 * byte in `lib/` a byte the current compiler put there. `tsc` recreates it in the same build.
 *
 * @module scripts/clean-lib
 */

import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const lib = join(here, '..', 'lib')

rmSync(lib, { recursive: true, force: true })
process.stdout.write('session-expand: lib/ cleared for a build from the current src/\n')
