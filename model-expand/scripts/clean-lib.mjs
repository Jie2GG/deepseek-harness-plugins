/**
 * 构建前清空 lib/，让产物里只可能放着本次 src/ 编出来的字节：tsc 只写不记仇，
 * 而本包随包发布 lib/，一个过时的产物会一路跟着之后每次安装。
 *
 * 整目录删掉，不逐个文件清理——要的就是「lib/ 里每一个字节都是本次编译器放的」。
 * tsc 会在同一次构建里把这个目录重新建出来。
 *
 * @module scripts/clean-lib
 */

import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const lib = join(here, '..', 'lib')

rmSync(lib, { recursive: true, force: true })
process.stdout.write('model-expand: lib/ cleared for a build from the current src/\n')
