import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { fakeHerdr } from './fake-herdr.ts'
import { fakeGpuiBase, fakeGpuiKit, byId, handler, built } from './fake-gpui.ts'

const commands: [string, string[]][] = []
const overlays: any[] = []
const notes: any[] = []
const closed: string[] = []
let shownProps: any = {}
let refuses: boolean | 'nothing' = false
const opened: string[] = []
const copied: string[] = []
const spawned: Promise<unknown>[] = []
let result = { status: 'ok', path: '/repo/report.md' }
mock.module('herdr', () => fakeHerdr({
  appHome: () => '/app', home: () => '/sandbox', theme: () => ({}),
  openOverlay: (spec: any) => { if (refuses === true) throw new Error('no such mod'); if (refuses) return undefined; overlays.push(spec); return 'o1' },
  closeOverlay: (id: string) => closed.push(id), notify: (n: any) => notes.push(n), props: () => shownProps,
  terminals: () => [], hc: async () => ({ code: 0, stdout: '{}' }),
  exec: async (cmd: string, args: string[]) => { commands.push([cmd, args]); return { code: 0, stdout: JSON.stringify(result) } },
}))
mock.module('gpui-kit', () => fakeGpuiKit())
mock.module('gpui-base', () => fakeGpuiBase())
const { clickLink, linkedMarkdown, openFilePath } = await import('../mods/chat/file-links.js')
const { existsSync } = await import('node:fs')
const { default: FileLinks } = await import('../mods/file-links/main.js')
;(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} }
const { default: Chat } = await import('../mods/chat/main.js')
commands.length = 0 // The chat module reads its paths at import, before a link is clicked.
const { Compat } = await import('./compat.ts')
const { AskCards } = await import('../mods/chat/cards.js')
const { strip } = await import('../mods/chat/strips.js')
const { words } = await import('../core/asks.js')
const cx = {
  stop_propagation() {}, open_url: (url: string) => opened.push(url),
  spawn: (fn: () => Promise<unknown>) => spawned.push(fn()), write_to_clipboard: (path: string) => copied.push(path),
}
const oldWindow = (globalThis as any).window
// Herdr doesn't draw a gpui dialog for a mod (SF-301): nothing may rely on one again.
beforeEach(() => {
  ;(globalThis as any).window = { open_dialog: () => { throw new Error('window.open_dialog shows nothing in Herdr') }, close_dialog() {} }
})
afterEach(() => {
  commands.length = overlays.length = notes.length = closed.length = opened.length = copied.length = spawned.length = 0
  shownProps = {}
  refuses = false
  result = { status: 'ok', path: '/repo/report.md' }
  ;(globalThis as any).window = oldWindow
})

// The window the spec asks for: its mod is there, and is drawn with those props.
function draw(spec: any) {
  expect(spec.kind).toBe('dialog')
  expect(existsSync(new URL(`../mods/${spec.mod}/mod.json`, import.meta.url))).toBe(true)
  shownProps = { ...JSON.parse(JSON.stringify(spec.props)), overlay: 'o1' }
  built.length = 0
  return new (FileLinks as any)().render({})
}
const text = (e: any): string => typeof e === 'string' ? e : (e.kids ?? []).map(text).join('\n')
const chat = (more: any = {}) => Object.assign(Object.create(Chat.prototype), { addr: 't1', t: { cwd: '/repo' }, opened: new Set(), width: 900, ...more })
const read = (c: any, list: any[]) => { c.withFileLinks(list); while (c.unread?.size) c.readLinks(); return c.withFileLinks(list) }
// A press on the line's words (or `off` px from the side they are on).
const press = (c: any, rows: any[], off = 30) => {
  c.press = { x: rows[1].right ? c.edges().right - off : c.edges().left + off, at: Date.now() }
  c.clickRow(rows[1].id, rows, { ...cx, notify() {} })
}

test('native TextView sets its link callback and forwards only HTTP(S) or a path argument', async () => {
  const view = linkedMarkdown('link', '[report](report.md:12)', { folder: '/repo' })
  const click = handler(view, 'on_link_click')!
  click('report.md:12', cx)
  await Promise.all(spawned)
  expect(commands).toEqual([['python3', ['/app/mods/chat/open-file-link.py', 'report.md', '/repo']]])
  click('https://example.com', cx)
  click('javascript:alert(1)', cx)
  expect(opened).toEqual(['https://example.com'])
  expect(commands.length).toBe(1)
  expect(overlays).toEqual([])
})

test('a resolved media path is forwarded verbatim, including # and %', async () => {
  const path = '/repo/C#/a%20b.mp4'
  openFilePath(path, cx, { folder: '/repo' })
  await Promise.all(spawned)
  expect(commands).toEqual([['python3', ['/app/mods/chat/open-file-link.py', path, '/repo']]])
})

test('the notice is a window: another machine or a missing file, with Copy path and Close', async () => {
  clickLink('docs/guide.md#L12', cx, { machine: 'vm-demo', folder: '/repo' })
  expect(commands.length).toBe(0)
  expect(text(draw(overlays[0]))).toContain('This file is on vm-demo. /repo/docs/guide.md')
  handler(byId('file-link-Copy path')!, 'on_click')!({}, cx)
  expect([copied, closed]).toEqual([['/repo/docs/guide.md'], ['o1']])
  result = { status: 'missing', path: '/repo/report.md' }
  clickLink('report.md', cx, { folder: '/repo' })
  await Promise.all(spawned)
  expect(text(draw(overlays[1]))).toContain('File not found. /repo/report.md')
  handler(byId('file-link-Close')!, 'on_click')!({}, cx)
  expect([closed, copied.length, commands.length]).toEqual([['o1', 'o1'], 1, 1])
})

test('a failed opening is said, and a window that will not open is said by a notification', async () => {
  result = { status: 'failed', path: '/repo/report.md' }
  openFilePath('report.md', cx, { folder: '/repo' })
  await Promise.all(spawned)
  expect(overlays[0].props).toEqual({ message: 'Could not open this file.', path: '/repo/report.md' })
  refuses = 'nothing'
  openFilePath('report.md', cx, { folder: '/repo' })
  await Promise.all(spawned)
  expect(notes.pop().body).toContain('Herdr opened no window')
  refuses = true
  openFilePath('report.md', cx, { folder: '/repo' })
  await Promise.all(spawned)
  expect(notes).toEqual([{ title: 'Could not open this file.', body: '/repo/report.md (Error: no such mod)', level: 'error' }])
  const c: any = chat()
  press(c, read(c, [{ id: 'm', kind: 'agent', text: '[A](a.md) [B](b.md)', blk: 'm' }]))
  expect(notes.at(-1)).toEqual({ title: 'Could not show the file links.', body: 'Error: no such mod', level: 'error' })
})

test('a row with one file link opens it at once, with no list', async () => {
  const c: any = chat()
  const rows = read(c, [{ id: 'm', kind: 'agent', text: '[Report](report.md:12), [again](report.md) and [site](https://example.com)', blk: 'm' }])
  expect(rows.map((r: any) => r.kind)).toEqual(['agent', 'filelinks'])
  press(c, rows)
  await Promise.all(spawned)
  expect(commands).toEqual([['python3', ['/app/mods/chat/open-file-link.py', 'report.md', '/repo']]])
  expect(overlays).toEqual([])
})

test('a row with several file links opens the list, then uses the safe opener', async () => {
  const c: any = chat()
  press(c, read(c, [{ id: 'm', kind: 'agent', text: '[Report](report.md:12) and [Program](run.sh)', blk: 'm' }]))
  expect([commands.length, overlays.length]).toEqual([0, 1])
  draw(overlays[0])
  const click = handler(built.find((e) => e.kind === 'TextView')!, 'on_link_click')!
  click('report.md:12', cx)
  click('run.sh', cx)
  click('javascript:alert(1)', cx)
  await Promise.all(spawned)
  expect(commands).toEqual([
    ['python3', ['/app/mods/chat/open-file-link.py', 'report.md', '/repo']],
    ['python3', ['/app/mods/chat/open-file-link.py', 'run.sh', '/repo']],
  ])
  handler(byId('file-links-close')!, 'on_click')!({}, cx)
  expect(closed).toEqual(['o1'])
})

test('a press beside the words of the line does nothing', async () => {
  for (const kind of ['agent', 'user']) {
    const c: any = chat(), rows = read(c, [{ id: 'm', kind, text: '[Report](report.md)', blk: 'm' }])
    press(c, rows, 400)
    expect(commands).toEqual([])
    press(c, rows)
    await Promise.all(spawned)
    expect(commands.length).toBe(1)
    commands.length = 0
  }
})

test('a row keeps its originating machine and folder', () => {
  const c: any = chat({ machine: 'vm-demo' })
  press(c, read(c, [{ id: 'q', kind: 'tasknews', ask: true, text: '[Report](report.md)', task: { worktree: '/worktrees/shop' } }]))
  expect(commands.length).toBe(0)
  expect(overlays[0].props).toEqual({ message: 'This file is on vm-demo.', path: '/worktrees/shop/report.md' })
  const sender = c.receivedLinkSource({ from: 'vm-other/t2 worker', assistant: { machine: 'vm-other' } })
  expect(sender).toEqual({ machine: 'vm-other', folder: undefined })
})

test('web chat knows the originating machine and session folder, even for an ended task', () => {
  const compat = new Compat() as any
  const reader = { conv: null, start: 0, machine: 'vm-demo', addr: 'vm-demo/t1', kind: 'codex' }
  const live = compat.chat('vm-demo:SHOP-1/worker', reader, { cwd: '/repo', foreground: { cwd: '/repo/sub' } })
  expect(live.fileSource).toEqual({ machine: 'vm-demo', folder: '/repo/sub' })
  compat.tasks.set('vm-demo:SHOP-1', { where: { folder: '/worktrees/shop-1', machine: 'vm-demo' } })
  const ended = compat.chat('vm-demo:SHOP-1/worker', reader, null)
  expect(ended.fileSource).toEqual({ machine: 'vm-demo', folder: '/worktrees/shop-1' })
})

test('permission commands and diffs stay literal, even if they look like links', () => {
  const cards = new AskCards({}, {})
  const cmd = "sed -E 's/[0-9](px)/x/'"
  const reqs = [
    { tool_name: 'Bash', tool_input: { command: cmd } },
    { tool_name: 'Edit', tool_input: { file_path: '/repo/guide.md', old_string: '[install](https://a.example)', new_string: '[install](https://b.example)' } },
  ]
  const text = (e: any): string => typeof e === 'string' ? e : e.kids.map(text).join('\n')
  for (const req of reqs) {
    const w = words(req)
    const detail = cards.strips({ id: req.tool_name, req, words: w }, { source: { folder: '/repo' }, terminal: false }).find((s: any) => s.kind === 'detail')!
    expect((detail as { source?: unknown }).source).toBeUndefined()
    built.length = 0
    const rendered = strip({}, detail, false, false)
    expect(text(rendered)).toBe(w.detail)
    expect(built.some((e) => e.kind === 'TextView')).toBe(false)
    const q = new Compat().question({ id: req.tool_name, req, words: w }, 'SHOP-1/worker')
    expect(q.other).toBeUndefined() // only real questions may render their title as Markdown
    expect(q.plan).toContain(w.detail)
  }
  const plan = words({ tool_name: 'ExitPlanMode', tool_input: { plan: '[Guide](docs/guide.md)\n```sh\n' + cmd + '\n```' } })
  const detail = cards.strips({ id: 'plan', words: plan }, { source: { folder: '/repo' }, terminal: false }).find((s: any) => s.kind === 'detail')!
  built.length = 0
  const rendered = strip({}, detail, false, false, '', () => {})
  expect(built.filter((e) => e.kind === 'TextView' && handler(e, 'on_link_click')).length).toBe(1)
  expect(rendered.kids[0].kids[2].kids).toEqual([cmd])
  const question = words({ tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Choose', options: [{ label: 'One', preview: 'handlers[key](arg)' }] }] } })
  const preview = cards.strips({ id: 'preview', words: question }, { source: { folder: '/repo' }, terminal: false }).find((s: any) => s.kind === 'detail')!
  built.length = 0
  const shown = strip({}, preview, false, false)
  expect(shown.kids[0].kids[0].kids).toEqual(['handlers[key](arg)'])
  expect(built.some((e) => e.kind === 'TextView')).toBe(false)
})

// Herdr gives a render about 50 ms and reads words far slower than bun (SF-299), so this counts, not times: how often a
// message's words are read for file links, and how often a render asks for a link's source.
test('a render of a long chat never reads its words for links, and each is read once', () => {
  // hasFileLinks() at work on one message is its split by code fences (other readers of the words split so too)
  const split = String.prototype.split
  let reads = 0
  ;(String.prototype as any).split = function (this: string, by: any, limit?: number) {
    if (by?.source?.startsWith('(^ {0,3}(?:') && new Error().stack!.includes('hasFileLinks')) reads++
    return split.call(this, by, limit)
  }
  try {
    let sources = 0, status = 'idle'
    const items: any[] = []
    for (let i = 0; i < 20; i++) items.push(
      { kind: 'agent', id: `a${i}`, text: `[Report](report-${i}.md)` },
      { kind: 'agent', id: `p${i}`, text: `Plain words ${i}, with \`code\` and [a note].` },
      { kind: 'user', id: `f${i}`, from: 't2 worker', text: `[Sent](sent-${i}.md)` })
    const c: any = Object.assign(Object.create(Chat.prototype), {
      start: 1, addr: 't1', t: { cwd: '/repo' }, opened: new Set(), unfolded: new Set(), asSource: new Set(), results: new Map(), views: {}, width: 900,
      conv: { items }, status: () => status, resolveArts: () => new Map(), newsLines: () => ({ extra: [], inline: new Map() }),
      loadAskEnds() {}, askEnds: [], workerTasks: () => new Map(), pills: () => [], mentioned: () => [], findQuery: () => '',
      brief: (x: any) => (x.from ? 'Message' : null), sender: () => 'SHOP-1', names: () => ({}), replied: [], pending: [],
      timelineCards: () => [{ id: 'card:plan', strips: [{ key: 'detail', kind: 'detail', source: {}, lines: ['[Plan](plan.md)'] }] }],
      linkSource: () => { sources++; return {} }, receivedLinkSource: () => { sources++; return {} },
    })
    const render = () => { for (let i = 0; i < 4; i++) c.rows(); return c.rows() }
    const lines = (rows: any[]) => rows.filter((r) => r.kind === 'filelinks').length
    expect(lines(render())).toBe(0)
    expect(reads).toBe(0)
    while (c.unread?.size) c.readLinks()
    // only the words that could link are read at all, each once
    expect(reads).toBe(21)
    expect(lines(render())).toBe(20)
    // the card's line too
    expect(render().filter((r: any) => r.s?.key === 'detail-files').length).toBe(1)
    expect([reads, sources]).toEqual([21, 0])
    // the reply being written isn't read on each piece; it is once, when it is done
    status = 'working'
    items.push({ kind: 'agent', id: 'now', text: '[Now](now.md)' })
    for (let i = 0; i < 5; i++) { items.at(-1).text += ' more'; render(); c.readLinks() }
    expect(reads).toBe(21)
    status = 'idle'
    render()
    while (c.unread?.size) c.readLinks()
    expect([reads, lines(render()), sources]).toEqual([22, 21, 0])
  } finally { String.prototype.split = split }
})

test('the words are read after the render, and the chat is drawn again when a line comes', () => {
  const c: any = Object.assign(Object.create(Chat.prototype), { opened: new Set() })
  const rows = [{ id: 'm', kind: 'agent', text: '[Report](report.md)', blk: 'm' }]
  const due: any[] = []
  let drawn = 0
  const later = { notify: () => { drawn++ }, timer: { after: (_ms: number, f: any) => due.push(f) } }
  c.withFileLinks(rows)
  c.readLinksSoon(later)
  c.readLinksSoon(later)
  expect(due.length).toBe(1)
  due.shift()(later)
  expect([drawn, due.length, c.withFileLinks(rows).length]).toEqual([1, 0, 2])
  // changed words keep their line until they are read again
  rows[0].text = '[Report](report.md) and more'
  expect(c.withFileLinks(rows).length).toBe(2)
  c.readLinksSoon(later)
  due.shift()(later)
  expect(drawn).toBe(1)
})

test('the cards are made without asking whose folder, and a linked question is read after the render too', () => {
  let sources = 0
  const w = words({ tool_name: 'ExitPlanMode', tool_input: { plan: '[Guide](docs/guide.md)' } })
  const c: any = Object.assign(Object.create(Chat.prototype), {
    asks: [{ id: 'own', words: w }], cards: new AskCards({}, {}), workerCards: new AskCards({}, {}), secretCards: { items: () => [] },
    wasks: [{ id: 'theirs', ref: 'SHOP-1', title: 'Cart', terminal: 't9', words: w }],
    codexCard: () => null, cli: () => 'Claude', workerTasks: () => new Map(), afterNews: (_ref: string, at: number) => at,
    linkSource: () => { sources++; return {} },
  })
  const cards = c.timelineCards()
  const details = cards.map((card: any) => card.strips.find((s: any) => s.kind === 'detail'))
  expect(details.map((s: any) => [s.source.id, s.source.terminal])).toEqual([['own', undefined], ['theirs', 't9']])
  expect(sources).toBe(0)
})
