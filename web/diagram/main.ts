// The window's diagram program: mermaid sources in, SVG files out (mods/chat/diagrams.js runs it with Bun, as dictation
// runs its own). Built into one file, web/dist/mermaid-svg.js, by web/vite.diagram.config.ts; the installer puts it in the
// chat mod. One run for a batch: starting costs more (a third of a second) than drawing most diagrams.
//   bun mermaid-svg.js <request.json>    {"dir", "jobs": [{"src", "dark", "bg"}], "shown": [file]}; the file is
//                                      removed once read, the shown pictures are not cleaned up
// It prints a line for each job as soon as it is done: {"i", "file", "w", "h"}, or {"i", "no": why}.
// A file's name comes from everything it depends on, so a diagram drawn once is only looked up after that.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { version } from '../../node_modules/mermaid/package.json'

type Job = { src: string; dark?: boolean; bg?: string }
export type Answer = { i: number; file: string; w: number; h: number } | { i: number; no: string }

/** part of a picture's name: a change of how it is drawn here makes new ones (mermaid's version is another part) */
const REVISION = 1
/** one diagram's time: past it the drawing is stopped and its block stays code */
const MOST_MS = Number(process.env.SKEPR_DIAGRAM_MS) || 15_000
const KEEP_MS = 30 * 86_400_000, KEEP_FILES = 500

const nameOf = (j: Job) => createHash('sha256').update(JSON.stringify([REVISION, version, !!j.dark, j.bg ?? '', j.src])).digest('hex').slice(0, 32)

/** a file written whole or not at all: a window may be looking for it */
function put(path: string, text: string) {
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, text)
  renameSync(tmp, path)
}

/** an answer from an earlier run; asking for it keeps it from being cleaned up */
function kept(dir: string, i: number, name: string): Answer | null {
  const now = new Date()
  try {
    const svg = join(dir, `${name}.svg`)
    if (existsSync(svg)) {
      const [, w, h] = /^<svg [^>]*?width="(\d+)" height="(\d+)"/.exec(readFileSync(svg, 'utf8').slice(0, 300)) ?? []
      if (w && h) { utimesSync(svg, now, now); return { i, file: `${name}.svg`, w: Number(w), h: Number(h) } }
    }
    const no = join(dir, `${name}.no`)
    if (existsSync(no)) { utimesSync(no, now, now); return { i, no: readFileSync(no, 'utf8') } }
  } catch { /* unreadable: drawn again */ }
  return null
}

/** pictures nobody asked for in a month, and the oldest past a few hundred */
export function prune(dir: string, shown: string[] = [], now = Date.now()) {
  const used = new Set(shown)
  const files = readdirSync(dir).filter((f) => !used.has(f) && /^[0-9a-f]{32}\.(svg|no)$|\.tmp$|^ask-.*\.json$/.test(f))
    .flatMap((f) => { try { return [{ f, at: statSync(join(dir, f)).mtimeMs }] } catch { return [] } })
    .sort((a, b) => b.at - a.at)
  let n = 0
  for (const { f, at } of files) {
    const left = /\.(tmp|json)$/.test(f)
    if (left ? now - at > 3_600_000 : ++n > KEEP_FILES || now - at > KEEP_MS) rmSync(join(dir, f), { force: true })
  }
}

/** Draws in a process of its own, which can be stopped: a diagram may loop, or ask for more memory than is sane. What it
 *  prints goes into files as it is, and a source can make a library print a line of its choice (KaTeX's \message): only a
 *  line that starts with this run's key, which no source can know, is an answer, and it names its diagram. */
async function drawAll(dir: string, jobs: { i: number; name: string; job: Job }[], say: (a: Answer) => void) {
  for (let todo = jobs; todo.length;) {
    const key = randomUUID()
    const child = Bun.spawn([process.execPath, import.meta.path, '--draw', key], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' })
    let timer = setTimeout(() => child.kill(9), MOST_MS)
    child.stdin.write(todo.map((t) => JSON.stringify(t.job)).join('\n') + '\n')
    child.stdin.end()
    let done = 0, rest = ''
    const read = new TextDecoder()
    for await (const chunk of child.stdout as unknown as AsyncIterable<Uint8Array>) {
      const lines = (rest + read.decode(chunk, { stream: true })).split('\n')
      rest = lines.pop()!
      for (const line of lines) {
        if (!line.startsWith(key)) continue
        const { n, ...got } = JSON.parse(line.slice(key.length)) as { n: number } & ({ svg: string; w: number; h: number } | { no: string })
        const { i, name } = todo[n]
        done = n + 1
        if ('no' in got) { put(join(dir, `${name}.no`), got.no); say({ i, no: got.no }) }
        else { put(join(dir, `${name}.svg`), got.svg); say({ i, file: `${name}.svg`, w: got.w, h: got.h }) }
        clearTimeout(timer)
        timer = setTimeout(() => child.kill(9), MOST_MS)
      }
    }
    clearTimeout(timer)
    // it ended early: the diagram it was at is to blame. Not written down: a busy machine may only have been slow
    if (done < todo.length) say({ i: todo[done++].i, no: 'took too long' })
    todo = todo.slice(done)
  }
}

export async function answer(request: string, say: (a: Answer) => void) {
  const { dir, jobs, shown } = JSON.parse(readFileSync(request, 'utf8')) as { dir: string; jobs: Job[]; shown?: string[] }
  rmSync(request, { force: true })
  mkdirSync(dir, { recursive: true })
  const todo = []
  for (const [i, job] of jobs.entries()) {
    const name = nameOf(job), was = kept(dir, i, name)
    if (was) say(was)
    else todo.push({ i, name, job })
  }
  await drawAll(dir, todo, say)
  prune(dir, shown)
}

const out = (o: unknown, key = '') => new Promise<void>((done) => { process.stdout.write(key + JSON.stringify(o) + '\n', () => done()) })
if (import.meta.main) {
  if (process.argv[2] === '--draw') {
    const jobs = (await Bun.stdin.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l) as Job)
    for (const say of ['log', 'info', 'debug', 'warn', 'error', 'trace', 'dir', 'table'] as const) console[say] = () => {}
    const { draw } = await import('./draw.ts')
    for (const [n, { src, dark, bg }] of jobs.entries()) {
      let got
      try { got = await draw(src, { dark, bg }) } catch (e) { got = { no: String((e as Error)?.message ?? e).split('\n')[0].slice(0, 200) || "can't be drawn" } }
      await out({ n, ...got }, process.argv[3])
    }
    process.exit(0)
  }
  await answer(process.argv[2], (a) => void out(a))
}
