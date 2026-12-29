// A Codex on its shared server (SF-283): the notice's pick list belongs to one chat.
import { afterAll, expect, mock, test } from 'bun:test'

// the chat's Markdown cleans HTML with the page's DOM, and there is none here
mock.module('dompurify', () => ({ default: { addHook: () => {}, sanitize: (s: string) => s } }))

// kernel.ts reads the page as it loads (see web/src/needs-you.test.ts)
const g = globalThis as Record<string, unknown>
const noop = () => {}
const page: Record<string, unknown> = {
  location: new URL('http://app.test/'),
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  addEventListener: noop,
  removeEventListener: noop,
  innerWidth: 1280,
  innerHeight: 800,
  history: { replaceState: noop, pushState: noop, back: noop, state: null },
  document: { head: { innerHTML: '' }, visibilityState: 'visible', addEventListener: noop, querySelector: () => ({ setAttribute: noop }), createElement: () => ({ setAttribute: noop, style: {} }), documentElement: { style: {}, dataset: {} } },
}
const had = Object.keys(page).filter((k) => k in g)
for (const k of Object.keys(page)) if (!had.includes(k)) g[k] = page[k]
afterAll(() => {
  for (const k of Object.keys(page)) if (!had.includes(k)) delete g[k]
})
const { renderToStaticMarkup } = await import('react-dom/server')
const { Notice } = await import('./rows.tsx')

test('once Codex has quit, the words on what to run stay and there is nothing to restart', () => {
  const html = (codexHere?: object) => renderToStaticMarkup(<Notice chat={{ key: 't1', cli: 'codex', messages: [], notice: 'daemon', codexHere } as never} />)
  expect(html()).toContain('data-codex-here')
  const gone = html({ error: 'run codex resume', quit: true })
  expect(gone).toContain('Codex quit')
  expect(gone).toContain('run codex resume')
  expect(gone).not.toContain('data-codex-here')
})

test("each chat's notice is its own: a pick list never carries over to another one", () => {
  const keyOf = (key: string) => {
    let el: React.ReactElement | null = null
    const Probe = () => { el = Notice({ chat: { key, cli: 'codex', messages: [], notice: 'daemon' } as never }); return null }
    renderToStaticMarkup(<Probe />)
    return el!.key
  }
  expect(keyOf('t1')).toBe('t1')
  expect(keyOf('t2')).toBe('t2')
})
