/**
 * Run the package's offline regression suite.
 *
 * Every step here is self-contained: it drives the built artifacts in `lib/` with a
 * scripted Cordis host (a fake `webServer` / `connection` pair), real crypto, and the
 * policy fixtures — no DSH installation, no browser, and no network. That is what makes
 * it a gate a contributor can run before touching a live instance; the end-to-end checks
 * against a real DSH live in `tests/live/` and are driven manually.
 *
 * Steps run in dependency order, and the first failure stops the run so the report points
 * at the actual break rather than at the cascade behind it.
 *
 * Usage: `npm test` (builds first), or `node scripts/test.mjs [--skip-build]`.
 *
 * @module scripts/test
 */

import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const skipBuild = process.argv.includes('--skip-build')

/** Build plus syntax checks, then the behavioral suites. Each entry is one process. */
const STEPS = [
  { name: 'build', argv: ['run', 'build', '--silent'], npm: true },
  { name: 'syntax: lib/index.js', argv: ['--check', 'lib/index.js'] },
  { name: 'syntax: lib/webauthn.js', argv: ['--check', 'lib/webauthn.js'] },
  { name: 'syntax: lib/client.js', argv: ['--check', 'lib/client.js'] },
  { name: 'syntax: lib/passkey-browser.js', argv: ['--check', 'lib/passkey-browser.js'] },
  { name: 'syntax: lib/modern-gateway.js', argv: ['--check', 'lib/modern-gateway.js'] },
  { name: 'syntax: lib/modern-policy.js', argv: ['--check', 'lib/modern-policy.js'] },
  { name: 'crypto vectors (PBKDF2 / AES-GCM /信封)', argv: ['tests/crypto-vectors.cjs'] },
  { name: 'TOTP RFC 6238 向量', argv: ['tests/totp-vectors.mjs'] },
  { name: '登录页鲸鱼美术与节奏', argv: ['node', '--test', 'tests/whale-artwork.test.mjs'] },
  { name: 'client bundle smoke', argv: ['tests/client-smoke.cjs'] },
  { name: 'host plugin smoke', argv: ['tests/host-smoke.mjs'] },
  { name: '登录页 / 注册页渲染', argv: ['tests/login-page-check.mjs'] },
  { name: '安全套件（分类矩阵）', argv: ['tests/security-suite.mjs'] },
  { name: 'modern policy 单测', argv: ['node', '--test', 'tests/modern-policy.test.mjs'] },
  { name: 'profile 加密单测', argv: ['node', '--test', 'tests/profile-crypto.test.mjs'] },
  { name: 'profile 信封单测', argv: ['node', '--test', 'tests/profile-envelope.test.mjs'] },
  { name: 'profile service 单测', argv: ['node', '--test', 'tests/profile-service.test.mjs'] },
  { name: 'profile 键表单测', argv: ['node', '--test', 'tests/profile-keys.test.mjs'] },
  { name: 'user routes 单测', argv: ['node', '--test', 'tests/user-routes.test.mjs'] },
  { name: 'gateway 响应桥单测', argv: ['node', '--test', 'tests/modern-gateway-response.test.mjs'] },
  { name: '提问应答的 Peer 归属（mux 代理端到端）', argv: ['node', '--test', 'tests/ask-answer-peer.test.mjs'] },
  { name: 'i18n 词典与替换单测', argv: ['node', '--test', 'tests/i18n.test.mjs'] },
  { name: '独立状态目录（0.7.2 行为）', argv: ['node', '--test', 'tests/state-directory.test.mjs'] },
  { name: '更名迁移（webauth → auth）回归', argv: ['node', '--test', 'tests/namespace-migration.test.mjs'] },
]

/** npm itself must be launched through the shell on Windows; plain node steps run directly. */
const started = skipBuild ? STEPS.filter(step => step.name !== 'build') : STEPS
const results = []
for (const step of started) {
  const [command, ...rest] = step.npm
    ? ['npm', ...step.argv]
    : step.argv[0] === 'node'
      ? [process.execPath, ...step.argv.slice(1)]
      : [process.execPath, ...step.argv]
  const run = spawnSync(command, rest, {
    cwd: root,
    encoding: 'utf8',
    shell: process.platform === 'win32' && step.npm,
    env: { ...process.env, DSH_AUTH_TEST: '1' },
  })
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}`
  const ok = run.status === 0
  results.push({ name: step.name, ok })
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${step.name}\n`)
  if (!ok) {
    process.stdout.write(output.replace(/^/gm, '      ') + '\n')
    if (run.error) process.stdout.write(`      ${String(run.error)}\n`)
    break
  }
}

const failed = results.filter(result => !result.ok)
const passed = results.length - failed.length
process.stdout.write(`\n${passed}/${results.length} steps passed${failed.length === 0 ? '' : `, ${failed.length} failed`}\n`)
if (failed.length > 0) process.exitCode = 1
