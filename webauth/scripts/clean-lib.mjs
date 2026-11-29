/**
 * Empty `lib/` before a build, so the shipped artifacts can only ever be what the `src/`
 * beside them produced.
 *
 * `tsc` writes and overwrites but never forgets: a module that stopped existing stays in
 * `lib/` forever, and `package.json` ships `lib/`, so a stale artifact rides into every
 * install that follows. `tsc` recreates the directory in the same build; the client
 * bundler (`scripts/bundle-client.mjs`) then adds `lib/client.js` and `lib/passkey-browser.js`.
 *
 * @module scripts/clean-lib
 */

import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const lib = join(here, '..', 'lib')

rmSync(lib, { recursive: true, force: true })
process.stdout.write('webauth: lib/ cleared for a build from the current src/\n')
