/**
 * 浏览器半区产物的收尾核验：宿主要求这一半是**一条** `window.__ModuleLoader__.load` 登记、
 * 一个自包含脚本（顶层不许有 import / export，也不许 require 相对路径），而且外部 `require`
 * 只能是要么在模块表基座里、要么在 `dsh.client.inject` 声明过的那几个说明符。
 * 半区任一不对，构建当场失败——不要等到浏览器里才发现整行插件没挂上。
 *
 * 用法：`node scripts/finalize-client.mjs`（在 `pnpm run build` 里紧跟 tsc 之后跑）。
 *
 * @module scripts/finalize-client
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const artifact = join(root, 'lib', 'client.js')
const PKG = '@jie2gg/dsh-plugin-model-expand'
/** 允许在工厂里 `require` 的说明符：页面模块表里已有的那两份。 */
const ALLOWED = new Set(['react', '@deepseek-ai/dsh-client-ui-primitives/client'])

/** @type {string[]} */
const failures = []
const expect = (ok, message) => {
  if (!ok) failures.push(message)
}

let built
try {
  built = readFileSync(artifact, 'utf8')
} catch {
  process.stderr.write('model-expand: 找不到 lib/client.js —— tsconfig.client.json 没跑还是编译失败了？\n')
  process.exit(1)
}

// 注释里出现的说明符不算数（源码头注会写"不 inline 第二份 React"这类话）。
const code = built.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '').trim()

// tsc 会给"只有类型 import"的模块补一行尾缀 `export {};`（保住模块身份）。
// 模块表要的是经典脚本，所以这一种残留先摘掉；除此之外顶层不许有任何 import / export。
const script = code.replace(/^export\s*\{\s*\};?\s*$/mu, '').trim()

expect(/__ModuleLoader__\??\.load\(/u.test(code), '产物里没有 window.__ModuleLoader__.load 登记')
expect(code.includes(`'${PKG}'`) || code.includes(`"${PKG}"`), `登记的 id 必须是包名 ${PKG}`)
expect(/factory\s*\(\s*require/u.test(code), 'factory 必须以 require 为参数（模块表就是这么调它的）')
expect(!/^(?:import|export)[\s{*(]/mu.test(script), '产物顶层不许残留 ESM 的 import / export')
expect(!/require\(['"]\./u.test(code), '产物不许 require 相对路径：浏览器半区必须是单个自包含文件')

const required = [...code.matchAll(/require\(['"]([^'"]+)['"]\)/gu)].map((match) => match[1] ?? '')
expect(required.includes('react'), '产物必须从模块表 require react（不要 inline 第二份）')
expect(required.includes('@deepseek-ai/dsh-client-ui-primitives/client'), '产物必须从模块表 require 宿主通用组件包')
for (const specifier of required) {
  expect(ALLOWED.has(specifier), `产物 require 了未声明的模块表说明符：${specifier}`)
}

if (failures.length > 0) {
  for (const message of failures) {
    process.stderr.write(`model-expand: client ${message}\n`)
  }
  process.stderr.write(`model-expand: 浏览器半区产物核验未通过（${String(failures.length)} 项）\n`)
  process.exit(1)
}

// 定型：在文件最前面压一行产物说明，装出去打开 devtools 一眼就知道这是模块表登记脚本。
const banner = `/* ${PKG} 的浏览器半区：单文件经典脚本，只登记一条 __ModuleLoader__.load */\n`
writeFileSync(artifact, `${banner}${script}\n`, 'utf8')
process.stdout.write(
  `model-expand: lib/client.js 核验通过（登记 id ${PKG}，外部 require ${String(required.length)} 处）\n`,
)
