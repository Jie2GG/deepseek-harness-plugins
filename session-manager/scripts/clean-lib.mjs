/**
 * Empty `lib/` before a build, so the shipped artifacts can only ever be what the
 * `src/` beside them produced.
 *
 * A bundler writes and overwrites but never forgets: a module that stopped
 * existing stays in `lib/` forever, and `package.json` ships `lib/`, so a stale
 * artifact rides into every install that follows. `scripts/build.mjs` recreates
 * the directory as it writes `lib/index.js` and `lib/client.js`.
 *
 * @module scripts/clean-lib
 */

import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const lib = join(here, '..', 'lib')

rmSync(lib, { recursive: true, force: true })
process.stdout.write('session-manager: lib/ cleared for a build from the current src/\n')
