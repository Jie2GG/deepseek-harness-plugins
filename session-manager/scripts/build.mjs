/**
 * session-manager build: src/host → lib/index.js and src/client → lib/client.js.
 *
 * A DSH plugin is two bundles in two module worlds, and the client half has to be
 * shaped exactly the way the platform's module loader evaluates it:
 *
 *   window.__ModuleLoader__.load({ id, factory: (require) => { ... return module.exports } })
 *
 * so the client is a single CJS file wrapped in that factory (banner + footer),
 * with `react`, `react-dom`, `react/jsx-runtime` and
 * `@deepseek-ai/dsh-client-ui-primitives` kept as `require` calls — the page's
 * module table answers them, so inlining would ship a second React and a copy of
 * the shell's own controls. `@dsh-cool/ui` and `@dsh-cool/icons` are inlined at
 * source (see src/client/lib), so the bundle carries no `@dsh-cool/*` require.
 *
 * The host half is an ordinary Node ESM module: cordis loads it through the bundle
 * patch row and calls its `apply`. Only `node:*` builtins stay external.
 *
 * The client's loader `id` has to equal the package name, because that is how the
 * loader resolves `<id>` and `<id>/client`; the stylesheet ownership tag in
 * src/client/styles.ts carries the same id.
 */
import { build } from 'esbuild'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, resolve as resolvePath } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const PKG_ID = '@jie2gg/dsh-plugin-session-manager'

/**
 * The browser source imports its local modules with the `.js` extension, as
 * TypeScript's NodeNext style requires, but only `.ts`/`.tsx` exist. esbuild
 * resolves a `.js` specifier to the TypeScript beside it, yet the rule is not
 * applied to every shape, so this resolver makes it explicit: rewrite a relative
 * `.js` import to the `.ts` or `.tsx` that actually exists, else let esbuild fall
 * back to its default resolution.
 */
const jsToTs = {
  name: 'js-to-ts',
  setup(banner) {
    banner.onResolve({ filter: /^\.{1,2}(?:\/|\\).*\.js$/ }, (args) => {
      if (!args.path.startsWith('.')) return undefined
      const base = args.path.replace(/\.js$/, '')
      const dir = args.resolveDir || ROOT
      for (const ext of ['.ts', '.tsx']) {
        const candidate = resolvePath(dir, base + ext)
        if (existsSync(candidate)) return { path: candidate }
      }
      return undefined
    })
  },
}

// ---- Host: Node ESM, only node builtins external. ----
await build({
  absWorkingDir: ROOT,
  entryPoints: ['src/host/index.ts'],
  outfile: 'lib/index.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  charset: 'utf8',
  legalComments: 'none',
  logLevel: 'info',
  plugins: [jsToTs],
})

// ---- Client: browser CJS in the loader factory, platform modules external. ----
const banner = `window.__ModuleLoader__.load({
\tid: ${JSON.stringify(PKG_ID)},
\tfactory: (require) => {
\t\tvar module = { exports: {} };
\t\tvar exports = module.exports;
`
const footer = `\t\treturn module.exports;
\t}
});
`

await build({
  absWorkingDir: ROOT,
  entryPoints: ['src/client/index.ts'],
  outfile: 'lib/client.js',
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2020',
  charset: 'utf8',
  legalComments: 'none',
  logLevel: 'info',
  jsx: 'automatic',
  external: [
    'react',
    'react/jsx-runtime',
    'react-dom',
    '@deepseek-ai/dsh-client-ui-primitives',
  ],
  banner: { js: banner },
  footer: { js: footer },
  plugins: [jsToTs],
})

// ---- Self-check: both halves must match the contract they are loaded by. ----
const host = await readFile('lib/index.js', 'utf8')
const client = await readFile('lib/client.js', 'utf8')
const problems = []

if (!/\bexport\s*\{/.test(host)) problems.push('lib/index.js: 应含 ESM export（host 半区导出 name/inject/apply）')
if (/\bmodule\.exports\b/.test(host)) problems.push('lib/index.js: 不应是 CJS（host 半区须为 ESM）')
if (/require\(['"]@dsh-cool\//.test(host) || /from ['"]@dsh-cool\//.test(host)) problems.push('lib/index.js: 不应残留 @dsh-cool 依赖')
if (!host.includes('webServer') || !host.includes('/api/delete')) problems.push('lib/index.js: 缺少 webServer 删除路由')

if (!client.startsWith('window.__ModuleLoader__.load({')) problems.push('lib/client.js: 缺少 __ModuleLoader__.load 包装')
if (!client.includes(`id: ${JSON.stringify(PKG_ID)}`)) problems.push(`lib/client.js: 缺少 loader id ${PKG_ID}`)
if (!client.includes('factory: (require) =>')) problems.push('lib/client.js: 缺少 factory(require) 形式')
if (!client.includes('return module.exports;')) problems.push('lib/client.js: 缺少 return module.exports')
if (!client.includes('require("@deepseek-ai/dsh-client-ui-primitives")') && !client.includes("require('@deepseek-ai/dsh-client-ui-primitives')")) {
  problems.push('lib/client.js: primitives 应作为 external 由模块表提供')
}
if (/require\(['"]@dsh-cool\//.test(client)) problems.push('lib/client.js: 不应残留 @dsh-cool 运行时依赖')

if (problems.length > 0) {
  throw new Error(`构建自检失败:\n  ${problems.join('\n  ')}`)
}

console.log(`session-manager: 构建完成 host=${host.length}B client=${client.length}B (契约自检通过)`)
