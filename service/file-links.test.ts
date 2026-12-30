import { afterEach, expect, mock, test } from 'bun:test'
import { fakeHerdr } from './fake-herdr.ts'
import { fakeGpuiBase, fakeGpuiKit, byId, handler, built } from './fake-gpui.ts'

const commands: [string, string[]][] = []
const dialogs: any[] = []
const opened: string[] = []
const copied: string[] = []
const spawned: Promise<unknown>[] = []
let result = { status: 'ok', path: '/repo/report.md' }
mock.module('herdr', () => fakeHerdr({
  appHome: () => '/app', home: () => '/sandbox', theme: () => ({}),
  terminals: () => [], hc: async () => ({ code: 0, stdout: '{}' }),
  exec: async (cmd: string, args: string[]) => { commands.push([cmd, args]); return { code: 0, stdout: JSON.stringify(result) } },
}))
mock.module('gpui-kit', () => fakeGpuiKit())
mock.module('gpui-base', () => fakeGpuiBase())
const { clickLink, linkedMarkdown, openFilePath } = await import('../mods/chat/file-links.js')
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
function noticeWindow() {
  ;(globalThis as any).window = { open_dialog: (render: () => any) => dialogs.push(render()), close_dialog() {} }
}
afterEach(() => {
  commands.length = dialogs.length = opened.length = copied.length = spawned.length = 0
  result = { status: 'ok', path: '/repo/report.md' }
  ;(globalThis as any).window = oldWindow
})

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
})

test('a resolved media path is forwarded verbatim, including # and %', async () => {
  const path = '/repo/C#/a%20b.mp4'
  openFilePath(path, cx, { folder: '/repo' })
  await Promise.all(spawned)
  expect(commands).toEqual([['python3', ['/app/mods/chat/open-file-link.py', path, '/repo']]])
})

test('remote or missing paths present Copy path, and remote links never invoke the opener', async () => {
  noticeWindow()
  clickLink('docs/guide.md#L12', cx, { machine: 'vm-demo', folder: '/repo' })
  expect(commands.length).toBe(0)
  expect(dialogs[0].kids[0].kids).toEqual(['This file is on vm-demo. /repo/docs/guide.md'])
  handler(byId('file-link-Copy path')!, 'on_click')!({}, cx)
  expect(copied).toEqual(['/repo/docs/guide.md'])
  result = { status: 'missing', path: '/repo/report.md' }
  clickLink('report.md', cx, { folder: '/repo' })
  await Promise.all(spawned)
  expect(dialogs[1].kids[0].kids).toEqual(['File not found. /repo/report.md'])
  expect(commands.length).toBe(1)
})

test('a chat file-links row opens a dialog from clickRow, then uses the safe opener', async () => {
  noticeWindow()
  const c: any = Object.assign(Object.create(Chat.prototype), { addr: 't1', t: { cwd: '/repo' }, opened: new Set() })
  const rows = c.withFileLinks([{ id: 'm', kind: 'agent', text: '[Report](report.md:12) and [Program](run.sh)', blk: 'm' }])
  expect(rows.map((r: any) => r.kind)).toEqual(['agent', 'filelinks'])
  const action = rows[1]
  expect(action.source).toEqual({ folder: '/repo', machine: undefined })
  built.length = 0
  c.clickRow(action.id, rows, { ...cx, notify() {} })
  expect(dialogs.length).toBe(1)
  const view = built.find((e) => e.kind === 'TextView')!
  const click = handler(view, 'on_link_click')!
  click('report.md:12', cx)
  click('run.sh', cx)
  click('javascript:alert(1)', cx)
  await Promise.all(spawned)
  expect(commands).toEqual([
    ['python3', ['/app/mods/chat/open-file-link.py', 'report.md', '/repo']],
    ['python3', ['/app/mods/chat/open-file-link.py', 'run.sh', '/repo']],
  ])
  // The dialog for another machine offers Copy path, preserving its originating folder.
  c.machine = 'vm-demo'
  const news = c.withFileLinks([{ id: 'q', kind: 'tasknews', ask: true, text: '[Report](report.md)', task: { worktree: '/worktrees/shop' } }])
  built.length = 0
  c.clickRow(news[1].id, news, { ...cx, notify() {} })
  handler(built.find((e) => e.kind === 'TextView')!, 'on_link_click')!('report.md', cx)
  expect(commands.length).toBe(2)
  expect(dialogs.at(-1).kids[0].kids).toEqual(['This file is on vm-demo. /worktrees/shop/report.md'])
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
