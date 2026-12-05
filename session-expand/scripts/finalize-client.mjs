/**
 * 收尾并核验浏览器半区的产物：`lib/client.js` 必须是宿主要求的经典脚本形状。
 *
 * `src/client.ts` 里有 `import type`，TypeScript 因此按模块发射并在结尾留下
 * `export {};` 标记；宿主的模块表把 `lib/client.js` 当**经典脚本**执行，那个标记
 * 是语法错误。这一步删掉它，然后证明文件仍是经典脚本：恰好一次
 * `__ModuleLoader__.load(` 调用、没有顶层 `import` / `export` 语句、注册 id 与包名一致。
 *
 * 由 `build` 脚本在 tsc 之后运行。
 *
 * @module scripts/finalize-client
 */

import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const artifact = join(root, 'lib', 'client.js')
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))

const original = await readFile(artifact, 'utf8')
const finalized = original.replace(/^export \{\};\s*$/gmu, '').trimEnd() + '\n'

/** 浏览器经典脚本形态容不下的顶层 ES 模块语法。 */
const MODULE_SYNTAX = /^(?:import|export)[ {=(]/gmu

/** 断言只看代码本体：先把注释剥掉，否则说明文字里的写法会被当成第二处注册。 */
const stripped = finalized
  .replace(/\/\*[\s\S]*?\*\//gu, '')
  .replace(/^[ \t]*\/\/.*$/gmu, '')

const problems = []
const loads = stripped.match(/window\.__ModuleLoader__\.load\(/gu)?.length ?? 0
if (loads !== 1) problems.push(`注册了 ${String(loads)} 个模块条目，应为恰好 1 个`)
if (!new RegExp(`id:\\s*['"]${pkg.name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}['"]`, 'u').test(stripped)) {
  problems.push(`缺少 id ${pkg.name}`)
}
const leftover = stripped.match(MODULE_SYNTAX)
if (leftover !== null) problems.push(`残留模块语法：${leftover.join(', ')}`)
if (problems.length > 0) {
  problems.forEach((problem) => {
    console.error(`session-expand: lib/client.js ${problem}`)
  })
  console.error('session-expand: src/client.ts 只写类型 import，运行期依赖从 factory 的 require 里取')
  process.exit(1)
}

if (finalized !== original) await writeFile(artifact, finalized, 'utf8')
console.log(`session-expand: lib/client.js 已收尾为经典脚本（${String(finalized.length)} 字节，1 个模块条目）`)
