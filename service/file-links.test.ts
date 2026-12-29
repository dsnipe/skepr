import { afterEach, expect, mock, test } from 'bun:test'
import { fakeHerdr } from './fake-herdr.ts'
import { fakeGpuiBase, fakeGpuiKit, byId, handler } from './fake-gpui.ts'

const commands: [string, string[]][] = []
const dialogs: any[] = []
const opened: string[] = []
const copied: string[] = []
const spawned: Promise<unknown>[] = []
let result = { status: 'ok', path: '/repo/report.md' }
mock.module('herdr', () => fakeHerdr({
  appHome: () => '/app', home: () => '/home/demo', theme: () => ({}),
  exec: async (cmd: string, args: string[]) => { commands.push([cmd, args]); return { code: 0, stdout: JSON.stringify(result) } },
}))
mock.module('gpui-kit', () => fakeGpuiKit())
mock.module('gpui-base', () => fakeGpuiBase())
const { clickLink, linkedMarkdown } = await import('../mods/chat/file-links.js')
const { Compat } = await import('./compat.ts')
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

test('web chat knows the originating machine and session folder, even for an ended task', () => {
  const compat = new Compat() as any
  const reader = { conv: null, start: 0, machine: 'vm-demo', addr: 'vm-demo/t1', kind: 'codex' }
  const live = compat.chat('vm-demo:SHOP-1/worker', reader, { cwd: '/repo', foreground: { cwd: '/repo/sub' } })
  expect(live.fileSource).toEqual({ machine: 'vm-demo', folder: '/repo/sub' })
  compat.tasks.set('vm-demo:SHOP-1', { where: { folder: '/worktrees/shop-1', machine: 'vm-demo' } })
  const ended = compat.chat('vm-demo:SHOP-1/worker', reader, null)
  expect(ended.fileSource).toEqual({ machine: 'vm-demo', folder: '/worktrees/shop-1' })
})
