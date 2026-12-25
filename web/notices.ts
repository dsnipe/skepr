// THIRD-PARTY-NOTICES: the licence texts of everything in the web app, the artifact viewer and the window's diagram program that isn't ours.
//   bun web/notices.ts          writes it: builds them (into a throwaway folder) to see what really goes in
//   bun web/notices.ts --check  fails when the file in the repository is not what that gives
// The same plugin runs in every build: it fails on a package the file doesn't list, and puts the notices into what
// is built. A package with no licence text, or a licence not listed here, fails too.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const FILE = join(ROOT, 'THIRD-PARTY-NOTICES')
const GENERATING = 'SKEPR_NOTICES_GENERATING'

const ALLOWED = ['MIT', 'ISC', 'Apache-2.0', 'BSD-3-Clause', 'BSD-2-Clause', '0BSD', 'OFL-1.1', '(MPL-2.0 OR Apache-2.0)', 'EPL-2.0 OR GPL-3.0-or-later']
/** a package.json with no licence field, checked by hand against the licence file beside it */
const UNSTATED: Record<string, string> = { khroma: 'MIT' }
/** in the output without being a module of it: the styles' base (tailwindcss), the loader Vite adds, the emoji data */
const ALWAYS = ['tailwindcss', 'vite', 'emojibase-data']
/** packed into another package's prebuilt files (mermaid's), so not installed here: text in licenses/<name>.txt */
const INSIDE: Record<string, [license: string, source: string]> = {
  'chevrotain-allstar': ['MIT', 'https://github.com/langium/chevrotain-allstar'],
  fastdom: ['MIT', 'https://github.com/wilsonpage/fastdom'],
  'js-yaml': ['MIT', 'https://github.com/nodeca/js-yaml'],
  langium: ['MIT', 'https://github.com/eclipse-langium/langium'],
  'vscode-jsonrpc': ['MIT', 'https://github.com/microsoft/vscode-languageserver-node'],
  'vscode-languageserver-protocol': ['MIT', 'https://github.com/microsoft/vscode-languageserver-node'],
  'vscode-languageserver-textdocument': ['MIT', 'https://github.com/microsoft/vscode-languageserver-node'],
  'vscode-languageserver-types': ['MIT', 'https://github.com/microsoft/vscode-languageserver-node'],
  'vscode-uri': ['MIT', 'https://github.com/microsoft/vscode-uri'],
}

type Entry = { name: string; version: string; license: string; source: string; text: string }

const read = (...p: string[]) => readFileSync(join(...p), 'utf8').replace(/\r/g, '').trim()

/** what was copied into the repository by hand */
function copied(): Entry[] {
  const [lucide, feather] = read(ROOT, 'licenses', 'Lucide.txt').split('\n---\n').map((t) => t.trim())
  if (!feather) throw new Error('licenses/Lucide.txt: no Feather part after ---')
  return [
    { name: 'Lucide', version: 'copied', license: 'ISC', source: 'https://lucide.dev (icons in mods/ and in web/)', text: lucide },
    { name: 'Feather', version: 'copied', license: 'MIT', source: 'https://feathericons.com (some Lucide icons come from it)', text: feather },
    { name: 'LobeHub', version: 'copied', license: 'MIT', source: 'https://github.com/lobehub/lobe-icons (web/public/agents)', text: read(ROOT, 'web', 'public', 'agents', 'LICENSE-LobeHub.txt') },
    // Inter beside it (the launch film's own copy) is listed by the inter-ui package
    { name: 'JetBrains Mono', version: 'copied', license: 'OFL-1.1', source: 'https://github.com/JetBrains/JetBrainsMono (assets/film/fonts)', text: read(ROOT, 'assets', 'film', 'fonts', 'JetBrainsMono-OFL.txt') },
    { name: 'qrcode-generator', version: 'copied', license: 'MIT', source: 'http://www.d-project.com/ (service/vendor/qrcode.cjs)', text: read(ROOT, 'licenses', 'qrcode-generator.txt') },
  ]
}

/** the installed package in folder `dir` */
function installed(dir: string): Entry {
  const p = JSON.parse(read(dir, 'package.json'))
  const license: string | undefined = typeof p.license === 'string' ? p.license : UNSTATED[p.name]
  if (!license || !ALLOWED.includes(license)) throw new Error(`${p.name}@${p.version}: unknown licence ${JSON.stringify(p.license)}: check it, then web/notices.ts`)
  const files = readdirSync(dir).filter((f) => /^(licen[sc]e|copying|notice|thirdpartynotices)/i.test(f) && !/\.([cm]?[jt]s|json)$/.test(f)).sort()
  if (!files.length) throw new Error(`${p.name}@${p.version}: no licence text in the package`)
  let text = files.map((f) => read(dir, f)).join('\n\n')
  // Vite's file goes on with what its own tools carry, none of which gets into ours
  if (p.name === 'vite') text = text.split('\n# Licenses of bundled dependencies')[0].trim()
  const repo = typeof p.repository === 'string' ? p.repository : p.repository?.url
  const source = String(repo ?? p.homepage ?? `https://www.npmjs.com/package/${p.name}`)
    .replace(/^git\+/, '').replace(/^(git|ssh):\/\/(git@)?/, 'https://').replace(/^github:/, '').replace(/\.git$/, '')
  return { name: p.name, version: p.version, license, source: source.includes('://') ? source : `https://github.com/${source}`, text }
}

/** the folder of the package a file is in, or null */
function packageDir(path: string) {
  const at = path.lastIndexOf('node_modules/')
  if (at < 0) return null
  const parts = path.slice(at + 13).split('/')
  const name = parts.slice(0, parts[0].startsWith('@') ? 2 : 1).join('/')
  return path.slice(0, at + 13) + name
}

/** every package in a bundle: its modules, the files copied into it, and what those modules carry inside them */
export function bundled(modules: string[], assets: string[]): Entry[] {
  const dirs = new Set<string>(ALWAYS.map((n) => join(ROOT, 'node_modules', n)))
  const inside = new Map<string, string>()
  for (const id of [...modules, ...assets.map((a) => join(ROOT, 'web', a))]) {
    const path = id.split('?')[0].replace(/^\0/, '')
    const dir = packageDir(path)
    if (!dir) continue
    if (!existsSync(join(dir, 'package.json'))) throw new Error(`no package.json for ${path}`)
    dirs.add(dir)
    if (!/\.[cm]?js$/.test(path) || !existsSync(path)) continue
    // a prebuilt file names where each piece of it came from
    for (const [, name, version] of readFileSync(path, 'utf8').matchAll(/^\s*\/\/ .*?node_modules\/\.pnpm\/(?:[^/\s]+\/node_modules\/)?((?:@[^@/\s]+\+)?[^@/\s+]+)@([^_/\s]+)/gm)) {
      inside.set(name.replace('+', '/'), version)
    }
  }
  const found = new Map([...dirs].map(installed).map((e) => [`${e.name} ${e.version}`, e]))
  for (const [name, version] of inside) {
    if (found.has(`${name} ${version}`)) continue
    // the same version is installed here too: its own text; any other needs one in licenses/
    const dir = join(ROOT, 'node_modules', name)
    if (existsSync(join(dir, 'package.json')) && JSON.parse(read(dir, 'package.json')).version === version) {
      found.set(`${name} ${version}`, installed(dir))
      continue
    }
    const known = INSIDE[name]
    if (!known) throw new Error(`${name}@${version} is inside a prebuilt package: add it to INSIDE in web/notices.ts and its text to licenses/`)
    found.set(`${name} ${version}`, { name, version, license: known[0], source: known[1], text: read(ROOT, 'licenses', `${name}.txt`) })
  }
  return [...found.values()]
}

function page(entries: Entry[]) {
  const all = [...new Map(entries.map((e) => [`${e.name} ${e.version}`, e])).values()]
    .sort((a, b) => (a.name + ' ' + a.version < b.name + ' ' + b.version ? -1 : 1))
  return `Third-party notices

What the web app, the artifact viewer, the window's diagram program and the copied files of this repository carry that
other people wrote, each with its licence. Written by web/notices.ts: don't edit. The parts that come from the Herdr app: NOTICE.

elkjs is used unchanged under the Eclipse Public License 2.0; its source code is at https://github.com/kieler/elkjs
(it compiles the Eclipse Layout Kernel, https://github.com/eclipse-elk/elk). DOMPurify is used under Apache-2.0.

${all.map((e) => `  ${e.name} ${e.version} (${e.license})`).join('\n')}

` + all.map((e) => `## ${e.name} ${e.version} — ${e.license}\nSource: ${e.source}\n\n${e.text.replace(/[ \t]+$/gm, '')}\n`).join('\n')
}

/** what a build saw */
const collect = (ctx: { getModuleIds(): IterableIterator<string> }, bundle: Record<string, { type: string; originalFileNames?: string[] }>) =>
  bundled([...ctx.getModuleIds()], Object.values(bundle).flatMap((f) => (f.type === 'asset' ? (f.originalFileNames ?? []) : [])))

/** In a build: nothing unlisted goes in, and what is built carries the notices ('viewer', 'diagram': inside their one file). */
export function notices(target: 'app' | 'viewer' | 'diagram'): Plugin {
  const generating = !!process.env[GENERATING]
  const carried = () => ['LICENSE', 'LICENSE-herdr', 'NOTICE', 'THIRD-PARTY-NOTICES'].map((name) => ({ name, text: read(ROOT, name) }))
  return {
    name: 'notices',
    transformIndexHtml() {
      if (generating) return
      if (target === 'app') return [{ tag: 'meta', attrs: { name: 'third-party-notices', content: './THIRD-PARTY-NOTICES.txt' }, injectTo: 'head' }]
      const text = carried().map((f) => `===== ${f.name} =====\n\n${f.text}`).join('\n\n')
      return [{ tag: 'script', attrs: { type: 'text/plain', id: 'licences' }, children: text.replace(/<\/script/gi, '<\\/script'), injectTo: 'body' }]
    },
    generateBundle(_options, bundle) {
      if (generating) return
      const listed = new Set(read(FILE).split('\n## ')[0].match(/^  \S+ \S+(?= \()/gm)?.map((l) => l.trim()))
      const missing = collect(this, bundle).map((e) => `${e.name} ${e.version}`).filter((k) => !listed.has(k))
      if (missing.length) this.error(`THIRD-PARTY-NOTICES lacks ${missing.join(', ')}: run bun web/notices.ts`)
      if (target === 'diagram') {
        const text = carried().map((f) => `===== ${f.name} =====\n\n${f.text}`).join('\n\n').replaceAll('*/', '* /')
        for (const f of Object.values(bundle)) if (f.type === 'chunk') (f as unknown as { code: string }).code += `\n/*\n${text}\n*/\n`
      }
      if (target === 'app') for (const f of carried()) this.emitFile({ type: 'asset', fileName: `${f.name}.txt`, source: f.text + '\n' })
    },
  }
}

async function generate() {
  process.env[GENERATING] = '1'
  const { build } = await import('vite')
  const out = mkdtempSync(join(tmpdir(), 'notices-'))
  const entries = copied()
  const see: Plugin = {
    name: 'notices-see',
    enforce: 'pre',
    generateBundle(_options, bundle) {
      entries.push(...collect(this, bundle))
    },
  }
  try {
    for (const config of ['vite.config.ts', 'vite.viewer.config.ts', 'vite.diagram.config.ts']) {
      await build({ configFile: join(ROOT, 'web', config), plugins: [see], logLevel: 'error', build: { outDir: join(out, config), emptyOutDir: true } })
    }
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
  return page(entries)
}

if (import.meta.main) {
  const made = await generate()
  if (!process.argv.includes('--check')) {
    writeFileSync(FILE, made)
    console.log(`THIRD-PARTY-NOTICES: ${made.split('\n## ').length - 1} entries`)
  } else if (!existsSync(FILE) || readFileSync(FILE, 'utf8') !== made) {
    console.error('THIRD-PARTY-NOTICES is out of date: run bun web/notices.ts')
    process.exit(1)
  }
}
