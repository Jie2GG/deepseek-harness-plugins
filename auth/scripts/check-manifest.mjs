/**
 * Validate this package against the repository's plugin contract
 * (CONTRIBUTING.md: required fields, locale metadata, detail document, icon, packed files).
 *
 * This is the check that runs when an install into a *live* profile cannot be exercised —
 * it reads exactly what the Plugin Manager reads (package.json → exported locale JSON →
 * `meta.title` / `meta.description` / `meta.detail`, the declared icon, and the bundle patch),
 * so a manifest that would produce a diagnostic is caught here instead.
 *
 * Usage: `node scripts/check-manifest.mjs [--dsh-version 0.2.3-alpha.3]`
 */
import { readFileSync, existsSync, statSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const short = root.split(/[\\/]/).pop()

const flag = (name) => {
  const at = process.argv.indexOf(name)
  return at === -1 ? undefined : process.argv[at + 1]
}
/** The DSH release the plugin must install against; defaults to this checkout's own version. */
const runtimeVersion = flag('--dsh-version') ?? '0.2.3-alpha.3'

const problems = []
const notes = []
const need = (condition, message) => {
  if (condition) notes.push(message)
  else problems.push(message)
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
need(pkg.name === `@jie2gg/dsh-plugin-${short}`, `package name matches the directory short name (${pkg.name})`)
need(/^\d+\.\d+\.\d+$/.test(String(pkg.version ?? '')), `version is three-segment (${pkg.version})`)
need(pkg.type === 'module', 'type: module')
need(typeof pkg.description === 'string' && pkg.description.length > 0, 'package.json description present')
need(pkg.license === 'Apache-2.0', `license declared (${pkg.license})`)
need(typeof pkg.repository?.url === 'string' && pkg.repository.directory === short, 'repository.directory points at this plugin')

// engines.dsh is what installation and activation check against.
const range = String(pkg.engines?.dsh ?? '')
need(range.length > 0, `engines.dsh declared (${range || 'missing'})`)
const semver = (input) => /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(String(input)) ?? []
const bounds = /([<>]=?|>=|\^|~)?\s*(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/g
const lower = [...range.matchAll(bounds)]
need(lower.length > 0, `engines.dsh range parses as semver bounds (${range})`)
if (lower.length > 0) {
  const compare = (a, b) => {
    const left = semver(a), right = semver(b)
    for (const index of [1, 2, 3]) {
      const delta = Number(left[index]) - Number(right[index])
      if (delta !== 0) return delta
    }
    const preLeft = left[4] ?? '', preRight = right[4] ?? ''
    if (preLeft === preRight) return 0
    if (preLeft === '') return 1
    if (preRight === '') return -1
    return preLeft < preRight ? -1 : 1
  }
  for (const [, operator, version] of lower) {
    if (operator === '>=' || operator === '>' || operator === '^' || operator === '~' || operator === '') {
      need(compare(runtimeVersion, version) >= 0, `running DSH ${runtimeVersion} satisfies "${operator}${version}"`)
    }
    if (operator === '<') need(compare(runtimeVersion, version) < 0, `running DSH ${runtimeVersion} satisfies "<${version}"`)
  }
}

// Exports: the Plugin Manager reads locale JSON without activating the plugin.
const exportsMap = pkg.exports ?? {}
need(typeof exportsMap['.'] === 'string' || typeof exportsMap['.']?.default === 'string', 'exports "." resolves to the built host entry')
need(typeof exportsMap['./client'] === 'string' || typeof exportsMap['./client']?.default === 'string', 'exports "./client" resolves to the browser artifact')
need(exportsMap['./locale/*.json'] === './locale/*.json', 'exports "./locale/*.json" exposed for the inactive-plugin read path')
need(exportsMap['./package.json'] === './package.json', 'exports "./package.json" exposed')

const entryTarget = typeof exportsMap['.'] === 'string' ? exportsMap['.'] : exportsMap['.']?.default
const clientTarget = typeof exportsMap['./client'] === 'string' ? exportsMap['./client'] : exportsMap['./client']?.default
for (const target of [entryTarget, clientTarget]) {
  need(typeof target === 'string' && existsSync(join(root, target)), `built artifact exists for ${String(target)} (run npm run build first)`)
}

// Bundle + client manifests.
need(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'dsh.bundle.patch declares the bundle entry')
need(pkg.dsh?.client?.platform === 'web', 'dsh.client.platform is web')
need(Array.isArray(pkg.dsh?.client?.inject) && pkg.dsh.client.inject.length > 0, 'dsh.client.inject lists the host client packages it needs')
const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
need(/^- insert:\s*$/m.test(patch), 'cordis.patch.yml starts with an insert block')
const patchName = /-?\s*name:\s*'?([^'\n]+)'?/.exec(patch)?.[1]?.trim()
need(patchName === pkg.name, `patch row name is the package name (${String(patchName)})`)
const patchId = /\n\s*-?\s*id:\s*'?([^'\n]+)'?/.exec(patch)?.[1]?.trim()
need(patchId === short, `patch row id is the short name (${String(patchId)})`)

// Icon: a real image, declared and inside the package.
need(typeof pkg.icon === 'string' && pkg.icon.startsWith('./'), `icon declared as a package-relative path (${pkg.icon})`)
if (typeof pkg.icon === 'string') {
  const iconPath = join(root, pkg.icon)
  need(existsSync(iconPath), `icon file exists (${pkg.icon})`)
  if (existsSync(iconPath)) {
    const bytes = statSync(iconPath).size
    need(bytes > 0 && bytes <= 256 * 1024, `icon within 256 KiB (${String(bytes)} bytes)`)
    const markup = readFileSync(iconPath, 'utf8').trim()
    need(markup.startsWith('<svg') && markup.endsWith('</svg>') && /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(markup), 'icon is a self-contained SVG document')
    need(!/<script|xlink:href\s*=\s*"https?:|url\(\s*https?:/i.test(markup), 'icon embeds no script or remote reference')
    need(/role="img"/.test(markup) && /aria-label=/.test(markup), 'icon carries an accessible label')
  }
}

// Locale metadata and the detail document each language points at.
const detailDocs = []
for (const [language, file] of [['en', 'locale/en.json'], ['zh', 'locale/zh.json']]) {
  const path = join(root, file)
  need(existsSync(path), `${file} exists`)
  if (!existsSync(path)) continue
  const meta = JSON.parse(readFileSync(path, 'utf8')).meta ?? {}
  need(typeof meta.title === 'string' && meta.title.trim().length > 0, `${file}: meta.title`)
  need(typeof meta.description === 'string' && /[。.!?]$/.test(meta.description.trim()), `${file}: meta.description ends with sentence punctuation`)
  need(typeof meta.detail === 'string', `${file}: meta.detail`)
  if (typeof meta.detail !== 'string') continue
  const detail = meta.detail
  const shapeOk = !/^[a-z]+:/i.test(detail) && !detail.startsWith('/') && !detail.includes('\\')
    && !detail.split('/').some(part => part === '.' || part === '..' || part === '')
    && /([/]|^)([^/]+\.md|[^/]+\.markdown)$/.test(detail)
  need(shapeOk, `${file}: meta.detail is a package-relative markdown path (${detail})`)
  need(existsSync(join(root, detail)), `${file}: meta.detail target exists (${detail}) — a missing target is an "invalid" diagnostic, not a README fallback`)
  if (shapeOk && existsSync(join(root, detail))) detailDocs.push({ file, detail })
}

// Files list: everything the runtime reads must be packed.
const files = pkg.files ?? []
for (const required of ['lib/', 'cordis.patch.yml', 'locale/*.json', 'icon.svg', 'docs']) {
  need(files.includes(required), `files includes ${required}`)
}

// Detail-document images. The Host resolves each markdown destination beside its own document
// (`posix.join(dirname(document), destination)`, normalised, never leaving the package — see
// `detailImage()` in @deepseek-ai/dsh-plugin-detail) and then serves that file out of the
// installed bundle. So an image must exist on disk **and** be packed: a relative path that reads
// fine in this working tree still renders as a hole after `npm pack` if `files` omits its folder.
const covered = (target) => files.some(entry => {
  if (entry.endsWith('/')) return target.startsWith(entry)
  if (entry.includes('*')) {
    const pattern = entry.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
    return new RegExp(`^${pattern}$`).test(target)
  }
  return target === entry || target.startsWith(`${entry}/`)
})
const perDocument = []
for (const { file, detail } of detailDocs) {
  const markdown = readFileSync(join(root, detail), 'utf8')
  const destinations = [...markdown.matchAll(/!\[[^\]]*\]\(\s*([^)\s]+)/g)]
    .map(match => match[1])
    .filter(destination => !/^[a-z][a-z\d+.-]*:/i.test(destination) && !destination.startsWith('//'))
  perDocument.push(`${detail}=${String(destinations.length)} 图`)
  const base = detail.includes('/') ? detail.slice(0, detail.lastIndexOf('/')) : ''
  for (const destination of destinations) {
    const joined = destination.startsWith('/') ? destination.slice(1) : (base === '' ? destination : `${base}/${destination}`)
    const segments = []
    for (const part of joined.split('/')) {
      if (part === '' || part === '.') continue
      if (part === '..') { segments.pop(); continue }
      segments.push(part)
    }
    const resolved = segments.join('/')
    need(segments.length > 0, `${file}: image "${destination}" resolves inside the package`)
    need(segments[0] !== '..' && resolved !== '', `${file}: image "${destination}" does not escape the package root`)
    need(existsSync(join(root, resolved)), `${file}: image file exists (${resolved})`)
    need(covered(resolved), `${file}: image is covered by "files" — a packed install would lose it (${resolved})`)
  }
}
notes.push(`detail 文档图片核对：${perDocument.join('，')}`)

console.log(notes.map(line => `  ok   ${line}`).join('\n'))
if (problems.length > 0) {
  console.log(problems.map(line => `  FAIL ${line}`).join('\n'))
  console.log(`\nmanifest check failed: ${String(problems.length)} problem(s)`)
  process.exitCode = 1
} else {
  console.log(`\nmanifest check passed (${String(notes.length)} assertions, DSH ${runtimeVersion})`)
}
