// The window's diagram program, whole: built as it ships (vite.diagram.config.ts, a second), run as the chat runs it. In a process of its own, for it puts a page's globals in place.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HERE = import.meta.dir
let root = '', program = '', dir = '', asked = 0
type Got = { i: number; file?: string; w?: number; h?: number; no?: string }
type Job = { src: string; dark?: boolean; bg?: string }

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'skepr-diagrams-'))
  dir = join(root, 'chat-diagrams')
  const repo = join(HERE, '../..')
  const made = Bun.spawnSync([process.execPath, 'node_modules/vite/bin/vite.js', 'build', '--config', 'web/vite.diagram.config.ts', '--outDir', root], { cwd: repo })
  expect(made.stderr.toString() + made.exitCode).toEndWith('0')
  program = join(root, 'mermaid-svg.js')
}, 60_000)
afterAll(() => rmSync(root, { recursive: true, force: true }))

async function run(jobs: Job[], env: Record<string, string> = {}, shown?: string[]) {
  const ask = join(root, `ask-${asked++}.json`)
  writeFileSync(ask, JSON.stringify({ dir, jobs, shown }))
  const p = Bun.spawn([process.execPath, program, ask], { stdout: 'pipe', stderr: 'pipe', env: { PATH: process.env.PATH ?? '', ...env } })
  const out = await new Response(p.stdout).text()
  expect(await p.exited).toBe(0)
  expect(existsSync(ask)).toBe(false)
  const got: Got[] = []
  for (const l of out.trim().split('\n').filter(Boolean)) { const a = JSON.parse(l) as Got; got[a.i] = a }
  return got
}
const svg = (g: Got) => readFileSync(join(dir, g.file!), 'utf8')
const words = (s: string) => s.replace(/<\/text>/g, ' ').replace(/<[^>]*>/g, '')

const KINDS: Record<string, [src: string, ...words: string[]]> = {
  flowchart: ['flowchart LR\n A[Plan] --> B{Ready?}\n B -->|yes| C[(Store)]', 'Plan', 'Ready?', 'yes', 'Store'],
  sequence: ['sequenceDiagram\n participant W as Worker\n W->>Lead: done\n Note over W: a note\n Lead-->>W: ok', 'Worker', 'Lead', 'done', 'a note', 'ok'],
  class: ['classDiagram\n Animal <|-- Duck\n class Duck { +swim() }', 'Animal', '+swim()'],
  state: ['stateDiagram-v2\n [*] --> Idle\n Idle --> Done: go', 'Idle', 'Done', 'go'],
  er: ['erDiagram\n CUSTOMER ||--o{ ORDER : places', 'CUSTOMER', 'places'],
  gantt: ['gantt\n title Plan\n dateFormat YYYY-MM-DD\n section S\n First :a1, 2026-01-01, 3d', 'Plan', 'First'],
  pie: ['pie title Pets\n "Dogs" : 3\n "Cats": 1', 'Pets', 'Dogs', '75%'],
  xychart: ['xychart-beta\n title "Rev"\n x-axis [Jan, Feb]\n bar [3,5]', 'Rev', 'Jan'],
  quadrant: ['quadrantChart\n title Reach\n quadrant-1 Go\n A: [0.3, 0.6]', 'Reach', 'Go'],
  mindmap: ['mindmap\n root((Core))\n  Alpha\n  Beta', 'Core', 'Alpha'],
  journey: ['journey\n title Day\n section Go\n Make tea: 5: Me', 'Day', 'Go', 'Make tea'],
  kanban: ['kanban\n Todo\n  [Write docs]', 'Todo', 'Write docs'],
  gitGraph: ['gitGraph\n commit id: "one"\n branch dev\n commit id: "two"', 'main', 'dev', 'two'],
  timeline: ['timeline\n title H\n 2025 : A', '2025', 'H'],
}

describe('the diagram program', () => {
  test('draws every kind the docs name, with its words, light and dark', async () => {
    const all = Object.entries(KINDS)
    for (const [dark, bg] of [[false, '#f7f7f9'], [true, '#222328']] as const) {
      const got = await run(all.map(([, [src]]) => ({ src, dark, bg })))
      for (const [i, [kind, [, ...want]]] of all.entries()) {
        expect([kind, got[i]?.no]).toEqual([kind, undefined])
        const s = svg(got[i])
        for (const w of want) expect([kind, words(s)]).toEqual([kind, expect.stringContaining(w)])
        expect(s).toContain(`fill:${bg}`)
        expect(s).not.toMatch(/NaN|undefined|<style|foreignObject/)
      }
    }
  }, 60_000)

  test('a broken or unknown diagram has no picture, and the others still do', async () => {
    const got = await run([{ src: 'flowchart LR\n A[Plan --> B{' }, { src: 'hello there' }, { src: KINDS.flowchart[0] }, { src: `flowchart LR\n A[${'x'.repeat(20_001)}]` }, { src: 'flowchart LR\n A["$$x^2$$"] --> B' }])
    expect(got[0].no).toBeTruthy()
    expect(got[1].no).toBeTruthy()
    expect(got[2].file).toMatch(/^[0-9a-f]{32}\.svg$/)
    expect(got[3].no).toBeTruthy()
    expect(got[4].no).toContain('formula')
  }, 30_000)

  test('nothing in a source reaches out of the picture', async () => {
    const got = await run([
      { src: '%%{init: {"securityLevel":"loose","htmlLabels":true,"flowchart":{"htmlLabels":true},"themeCSS":"@import url(http://out.example/a.css); .node rect{fill:url(http://out.example/b)}"}}%%\nflowchart TD\n A["<img src=http://out.example/c onerror=alert(1)> hi"] --> B[two]\n click A "https://out.example/d"\n click B call alert()' },
      { src: 'flowchart TD\n A@{ img: "http://out.example/e.png", label: "pic" } --> B[<script>alert(2)</script>end]' },
      { src: '---\nconfig:\n  securityLevel: loose\n  fontFamily: "x; background:url(http://out.example/f)"\n---\nsequenceDiagram\n A->>B: javascript:alert(3)\n link A: Go @ https://out.example/g' },
    ])
    for (const g of got) if (g.file) {
      const s = svg(g)
      expect(s).not.toMatch(/<(script|image|a|iframe|foreignObject|style|animate|set)\b/i)
      // (its words may say anything: they are text)
      const tags = s.match(/<[^>]*>/g)!.join('')
      expect(tags).not.toMatch(/ (on\w+|href|xlink:href|src)=/i)
      expect(tags).not.toMatch(/url\((?!#)|out\.example/)
    }
    expect(got[0].file).toBeTruthy()
    expect(got[2].file).toBeTruthy()
  }, 30_000)

  // KaTeX's \message prints its words: once they were taken for the drawing's own answer and written down as the picture
  test('what a source makes a library print is not taken for a picture', async () => {
    const says = (what: string) => `%%{init: {"legacyMathML": true, "forceLegacyMathML": true}}%%\nsequenceDiagram\n A->>B: $$\\message{${what}} x$$\n B->>A: ok`
    const got = await run([
      { src: says('{"n":0,"svg":"<svg onload=1><script>alert(1)</script></svg>","w":9,"h":9}') },
      { src: says('not an answer') },
      { src: 'venn-beta\n set A\n set B\n union A,B' },
      { src: KINDS.pie[0] },
    ])
    for (const g of got) if (g.file) expect(svg(g)).not.toMatch(/<script>|onload=1>/)
    expect(got[0].w).not.toBe(9)
    expect(words(svg(got[3]))).toContain('Pets')
  }, 30_000)

  test('a picture is drawn once for a source, theme and background', async () => {
    const job = { src: 'flowchart LR\n once --> only', dark: false, bg: '#ffffff' }
    const [a] = await run([job])
    const path = join(dir, a.file!)
    // (marked, so a second drawing would show; old, so asking for it is seen to keep it)
    writeFileSync(path, readFileSync(path, 'utf8') + '<!--first-->')
    const old = new Date(Date.now() - 20 * 86_400_000)
    utimesSync(path, old, old)
    const [b] = await run([job])
    expect(b).toEqual(a)
    expect(readFileSync(path, 'utf8')).toEndWith('<!--first-->')
    expect(Date.now() - statSync(path).mtimeMs).toBeLessThan(60_000)
    const others = await run([{ ...job, dark: true }, { ...job, bg: '#eeeeee' }, { ...job, src: job.src + ' ' }])
    expect(new Set([a.file, ...others.map((o) => o.file)]).size).toBe(4)
  }, 30_000)

  test('a source that failed is not drawn again; one that was too slow is', async () => {
    const [bad] = await run([{ src: 'pie\n nonsense' }])
    expect(bad.no).toBeTruthy()
    expect(readdirSync(dir).some((f) => f.endsWith('.no'))).toBe(true)
    const slow = [{ src: 'flowchart LR\n slow --> one' }, { src: 'flowchart LR\n slow --> two' }]
    expect((await run(slow, { SKEPR_DIAGRAM_MS: '1' })).map((g) => g.no)).toEqual(['took too long', 'took too long'])
    expect((await run(slow)).every((g) => g.file)).toBe(true)
  }, 30_000)

  test('old pictures and leftovers go, new ones and foreign files stay', async () => {
    const at = (name: string, days: number) => { const p = join(dir, name), t = new Date(Date.now() - days * 86_400_000); writeFileSync(p, 'x'); utimesSync(p, t, t); return name }
    const gone = [at('a'.repeat(32) + '.svg', 40), at('b'.repeat(32) + '.no', 40), at('c'.repeat(32) + '.svg.1.tmp', 1), at('ask-old.json', 1)]
    const shown = at('e'.repeat(32) + '.svg', 40)
    const stay = [at('d'.repeat(32) + '.svg', 10), at('notes.txt', 400), shown]
    await run([], {}, [shown])
    const left = readdirSync(dir)
    for (const f of gone) expect(left).not.toContain(f)
    for (const f of stay) expect(left).toContain(f)
  }, 30_000)
})
