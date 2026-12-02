#!/usr/bin/env node
// 仓库根目录文档一致性检查。
//
// 只核对能静态验证的规则：不解析整篇 Markdown、不装依赖、不碰插件源码。
// 规范的权威在 CONTRIBUTING.md，本脚本的作用是防止根目录文档与仓库实况漂移。
//
// 用法：node scripts/check-repo-docs.mjs   （从仓库内任意目录运行都可以）
// 退出码：0 = 通过（可能有 WARN）；1 = 至少一条 FAIL。

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const fails = [];
const warns = [];
const fail = (msg) => fails.push(msg);
const warn = (msg) => warns.push(msg);

const join = (...parts) => path.join(ROOT, ...parts);
const exists = (p) => fs.existsSync(p);
const isDir = (p) => exists(p) && fs.statSync(p).isDirectory();
const isFile = (p) => exists(p) && fs.statSync(p).isFile();
const read = (rel) => {
  try {
    return fs.readFileSync(join(rel), 'utf8');
  } catch {
    return null;
  }
};
const readJson = (rel) => {
  try {
    return JSON.parse(fs.readFileSync(join(rel), 'utf8'));
  } catch {
    return null;
  }
};

// ---------------------------------------------------------------- Markdown 工具

const FENCE_RE = /^(\s{0,3})(`{3,}|~{3,})(.*)$/;
const LINK_RE = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const unquote = (s) => decodeURIComponent(s.trim());

/** 标题文本 → GitHub 风格锚点：小写、去掉除字母数字 / `_` / `-` / 空格外的字符、空格转 `-`。 */
const slug = (text) =>
  text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}_\s-]/gu, '')
    .replace(/\s+/g, '-');

/** 围栏外的正文行，返回 { line, n }（n 为 1-based 行号）。 */
function bodyLines(text) {
  const out = [];
  let marker = null;
  text.split(/\r?\n/).forEach((line, i) => {
    const m = FENCE_RE.exec(line);
    if (marker) {
      if (m && m[2][0] === marker[0] && m[2].length >= marker.length && m[3].trim() === '') marker = null;
      return;
    }
    if (m) {
      marker = m[2];
      return;
    }
    out.push({ line, n: i + 1 });
  });
  return out;
}

/** 一份 Markdown 的标题锚点集合（围栏内的 `#` 不算标题）。 */
const headingsOfText = (text) => {
  const set = new Set();
  for (const { line } of bodyLines(text)) {
    const m = /^#{1,6}\s+(.+?)\s*#*$/.exec(line.trim());
    if (m) set.add(slug(m[1]));
  }
  return set;
};

/** 去掉围栏与行内代码后的正文，避免把示例文本里的 `[x](y)` 当成链接。 */
const proseOf = (text) =>
  bodyLines(text)
    .map(({ line }) => line)
    .join('\n')
    .replace(/`[^`\n]*`/g, '');

const linkTargets = (text) => [...proseOf(text).matchAll(LINK_RE)].map((m) => m[1]);

/** 取文档里第一张以 headerPrefix 开头的表，返回行 × 单元格数组（跳过 `---` 分隔行）。 */
function firstTable(text, headerPrefix) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trimStart().startsWith(headerPrefix));
  if (start < 0) return null;
  const rows = [];
  for (let i = start; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line.startsWith('|')) break;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length && cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
    rows.push(cells);
  }
  return rows.length >= 2 ? rows : null;
}

const bare = (cell = '') => cell.replace(/`/g, '').trim();

// -------------------------------------------------------- 1. 必需的根目录文件

for (const rel of ['README.md', 'CONTRIBUTING.md', 'AGENTS.md', 'CLAUDE.md', 'LICENSE', '.gitignore']) {
  if (!isFile(join(rel))) fail(`缺少必需的根目录文件：${rel}`);
}

// ------------------------------------------------- 2. CLAUDE.md 是 AGENTS 的符号链接

function git(args) {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    return null;
  }
}

const indexLines = git(['ls-files', '-s', '--', 'AGENTS.md', 'CLAUDE.md']);
if (indexLines === null) {
  warn('无法调用 git（不在仓库内或无权限），已跳过 Git 模式检查');
} else {
  const entries = new Map();
  for (const line of indexLines.split('\n')) {
    const m = /^(\d{6}) ([0-9a-f]{4,40}) \d+\t(.+)$/.exec(line);
    if (m) entries.set(m[3], { mode: m[1], sha: m[2] });
  }
  const agents = entries.get('AGENTS.md');
  const claude = entries.get('CLAUDE.md');
  if (!agents) fail('Git 索引里没有 AGENTS.md');
  else if (agents.mode !== '100644') fail(`AGENTS.md 在 Git 里应为 100644 普通文件，实际 ${agents.mode}`);
  if (!claude) fail('Git 索引里没有 CLAUDE.md');
  else if (claude.mode !== '120000') {
    fail(`CLAUDE.md 在 Git 里应为 120000 符号链接，实际 ${claude.mode}：应改成指向 AGENTS.md 的相对符号链接，不要复制正文`);
  } else {
    const target = git(['cat-file', '-p', claude.sha]);
    if (target !== 'AGENTS.md') fail(`CLAUDE.md 符号链接指向「${target}」，应为 AGENTS.md`);
  }
}

// 工作树侧：真符号链接必须指向 AGENTS.md；core.symlinks=false 时 Git 会落成内容为 “AGENTS.md”
// 的普通文件，那是本机检出配置，不是仓库问题，所以只 WARN。
const claudeStat = (() => {
  try {
    return fs.lstatSync(join('CLAUDE.md'));
  } catch {
    return null;
  }
})();
if (claudeStat?.isSymbolicLink()) {
  const target = fs.readlinkSync(join('CLAUDE.md'));
  if (path.resolve(path.dirname(join('CLAUDE.md')), target) !== join('AGENTS.md')) {
    fail(`CLAUDE.md 工作树符号链接指向「${target}」，应为 AGENTS.md`);
  }
} else if (claudeStat) {
  if (bare(read('CLAUDE.md') ?? '') === 'AGENTS.md') {
    warn('CLAUDE.md 在工作树里是内容为 “AGENTS.md” 的普通文件（本机 core.symlinks=false）；Git 内模式仍应是 120000');
  } else {
    fail('CLAUDE.md 在工作树里既不是指向 AGENTS.md 的符号链接，也不是 Git 记录的链接目标文本');
  }
}

// ---------------------------------------- 3. README 插件索引 ↔ 仓库实况 ↔ AGENTS 描述

const readme = read('README.md');
const contributing = read('CONTRIBUTING.md');
const agentsDoc = read('AGENTS.md');
const indexedDirs = new Set();

/** 合法状态取自 CONTRIBUTING「插件状态取值」，脚本不另立枚举。 */
function statusEnum() {
  const table = contributing ? firstTable(contributing, '| 状态 |') : null;
  if (!table) return null;
  const values = new Set();
  for (const row of table.slice(1)) {
    const value = bare(row[0]);
    if (value) values.add(value);
  }
  return values.size ? values : null;
}

const allowedStatus = statusEnum();
if (!allowedStatus) fail('CONTRIBUTING.md 里找不到「插件状态取值」的状态定义表');

/** AGENTS.md 描述的索引字段必须与 README 表头逐字一致、顺序一致。 */
function checkAgentsFields(header) {
  const flat = (agentsDoc ?? '').replace(/\s+/g, ' ');
  const listed = [...flat.matchAll(/（([^（）]*\|[^（）]*)）/g)]
    .map((m) => m[1])
    .find((c) => c.includes('插件') && c.includes('详细文档'));
  if (!listed) {
    fail('AGENTS.md 里找不到插件索引字段列表（应写成 “（插件 | … | 详细文档）”）');
    return;
  }
  const fields = listed.split('|').map((f) => f.trim()).filter(Boolean);
  if (fields.join(' | ') !== header.join(' | ')) {
    fail(`AGENTS.md 的索引字段描述与 README 表头不一致：AGENTS「${fields.join(' | ')}」/ README「${header.join(' | ')}」`);
  }
}

function checkIndex() {
  const table = readme ? firstTable(readme, '| 插件 |') : null;
  if (!table) {
    fail('README.md 里找不到「插件索引」表格');
    return;
  }
  const header = table[0];
  checkAgentsFields(header);

  for (const row of table.slice(1)) {
    const [nameCell, , statusCell, versionCell, rangeCell, docsCell] = row;
    const label = bare(nameCell) || '(首列无法解析)';
    if (row.length !== header.length) {
      fail(`README 索引行 ${label} 有 ${row.length} 列，表头是 ${header.length} 列`);
      continue;
    }
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(nameCell.trim());
    if (!link) {
      fail(`README 索引首列应是 [短名](短名/) 链接，实际：${nameCell}`);
      continue;
    }
    const [, shortName, dirLink] = link;
    if (dirLink !== `${shortName}/`) fail(`README 索引 ${shortName} 的目录链接应是 ${shortName}/，实际 ${dirLink}`);
    if (indexedDirs.has(shortName)) fail(`README 索引重复登记 ${shortName}`);
    indexedDirs.add(shortName);

    if (!isDir(join(shortName))) {
      fail(`README 索引登记的目录不存在：${shortName}/`);
      continue;
    }
    const pkg = readJson(path.join(shortName, 'package.json'));
    if (!pkg) {
      fail(`${shortName}/package.json 缺失或不是合法 JSON`);
    } else {
      if (pkg.name !== `@jie2gg/dsh-plugin-${shortName}`) {
        fail(`${shortName} 的包名 ${pkg.name} 与目录短名不符（CONTRIBUTING 要求 @jie2gg/dsh-plugin-${shortName}）`);
      }
      const version = bare(versionCell);
      if (version !== pkg.version) fail(`${shortName} 索引版本 ${version} 与 package.json 的 ${pkg.version} 不一致`);
      const range = bare(rangeCell);
      const declared = pkg.engines?.dsh ?? '(未声明 engines.dsh)';
      if (range !== declared) fail(`${shortName} 索引兼容范围 ${range} 与 engines.dsh 的 ${declared} 不一致`);
    }

    const status = bare(statusCell);
    if (allowedStatus && !allowedStatus.has(status)) {
      fail(`${shortName} 的状态 ${status} 不在 CONTRIBUTING「插件状态取值」枚举内`);
    }

    for (const m of (docsCell ?? '').matchAll(LINK_RE)) {
      const target = m[1];
      if (/^(https?:|mailto:)/.test(target)) continue;
      if (!exists(join(unquote(target.split('#')[0])))) fail(`${shortName} 索引「详细文档」链接失效：${target}`);
    }
  }

  // 每个顶层目录都得登记；`.` 开头的目录与根 scripts/ 不是插件（见 CONTRIBUTING「仓库形态」）。
  const NOT_PLUGINS = new Set(['scripts', 'node_modules']);
  for (const entry of fs.readdirSync(ROOT, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || NOT_PLUGINS.has(entry.name)) continue;
    if (!indexedDirs.has(entry.name)) fail(`顶层目录 ${entry.name}/ 未登记进 README 插件索引`);
  }
}

if (readme) checkIndex();

// --------------------------- 4. 登记插件的必需文件与 locale meta.detail 指向

for (const shortName of indexedDirs) {
  if (!isDir(join(shortName))) continue;
  const required = [
    'package.json',
    'cordis.patch.yml',
    'icon.svg',
    'README.md',
    'CHANGELOG.md',
    'docs/DETAIL.md',
    'docs/DETAIL.zh.md',
    'locale/en.json',
    'locale/zh.json',
  ];
  for (const rel of required) {
    if (!isFile(join(shortName, ...rel.split('/')))) {
      fail(`${shortName}/${rel} 缺失（CONTRIBUTING「标准目录结构」列为必须）`);
    }
  }
  for (const locale of ['en', 'zh']) {
    const detail = readJson(path.join(shortName, 'locale', `${locale}.json`))?.meta?.detail;
    if (typeof detail !== 'string' || !detail) continue;
    if (!detail.includes('/')) {
      fail(`${shortName}/locale/${locale}.json 的 meta.detail 指向包根的 ${detail}，DSH 要求它在子目录内`);
    } else if (!isFile(join(shortName, ...detail.split('/')))) {
      fail(`${shortName}/locale/${locale}.json 的 meta.detail 指向不存在的 ${detail}`);
    }
  }
}

// ----------------------------------- 5. 根目录文档里的相对链接与章节锚点

const headingCache = new Map();
function headingsFor(rel) {
  if (!headingCache.has(rel)) {
    const text = read(rel);
    headingCache.set(rel, text ? headingsOfText(text) : null);
  }
  return headingCache.get(rel);
}

const ROOT_DOCS = ['README.md', 'CONTRIBUTING.md', 'AGENTS.md'];
for (const doc of ROOT_DOCS) {
  const text = read(doc);
  if (!text) continue;
  const own = headingsOfText(text);
  for (const target of linkTargets(text)) {
    if (/^(https?:|mailto:)/.test(target)) continue;
    const rawPath = target.split('#')[0];
    const anchor = target.includes('#') ? target.slice(target.indexOf('#') + 1) : '';
    if (!rawPath) {
      if (anchor && !own.has(slug(unquote(anchor)))) fail(`${doc} 内部锚点失效：#${anchor}`);
      continue;
    }
    const resolved = path.resolve(path.dirname(join(doc)), unquote(rawPath));
    const rel = path.relative(ROOT, resolved).split(path.sep).join('/');
    if (!exists(resolved)) {
      fail(`${doc} 相对链接失效：${rawPath}`);
      continue;
    }
    if (!anchor || !rel.endsWith('.md')) continue;
    const remote = headingsFor(rel);
    if (remote && !remote.has(slug(unquote(anchor)))) fail(`${doc} 锚点失效：${rawPath}#${anchor}`);
  }
}

// ------------------------------------------- 6. 根目录文档的代码围栏与表格规范

for (const doc of ROOT_DOCS) {
  const text = read(doc);
  if (!text) continue;
  let marker = null;
  let openLine = 0;
  text.split(/\r?\n/).forEach((line, i) => {
    const m = FENCE_RE.exec(line);
    if (!m) return;
    if (marker) {
      if (m[2][0] === marker[0] && m[2].length >= marker.length && m[3].trim() === '') marker = null;
      return;
    }
    marker = m[2];
    openLine = i + 1;
    if (m[3].trim() === '') fail(`${doc}:${i + 1} 代码围栏未声明语言（应写 \`\`\`text、\`\`\`json、\`\`\`sh 等）`);
  });
  if (marker) fail(`${doc}:${openLine} 代码围栏未闭合`);

  // 表格：连续的 `|` 行算一张表，列数必须与表头一致（单元格里不再出现裸 `|`，本仓库的表都满足）。
  const lines = bodyLines(text);
  let block = [];
  const flush = () => {
    if (block.length >= 2) {
      const expected = block[0].cells;
      for (const row of block.slice(1)) {
        if (row.cells !== expected) {
          fail(`${doc}:${row.n} 表格有 ${row.cells} 列，表头（${block[0].n} 行）是 ${expected} 列`);
        }
      }
    }
    block = [];
  };
  lines.forEach(({ line, n }) => {
    if (!line.trimStart().startsWith('|')) {
      flush();
      return;
    }
    block.push({ n, cells: line.trim().split('|').slice(1, -1).length });
  });
  flush();
}

// ------------------------------------------------------------------------ 输出

console.log('check-repo-docs：核对根目录文档与仓库实况');
console.log(`仓库根 ${ROOT}`);
console.log(`已核对：必需根文件、CLAUDE.md 链接模式、插件索引 ${indexedDirs.size} 行、插件必需文件、相对链接与锚点、代码围栏与表格列数`);
for (const message of fails) console.log(`FAIL  ${message}`);
for (const message of warns) console.log(`WARN  ${message}`);
if (!fails.length) console.log(`OK    检查通过${warns.length ? `（${warns.length} 条 WARN，仅为本机检出说明）` : ''}`);
process.exit(fails.length ? 1 : 0);
