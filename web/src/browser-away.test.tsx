// SF-291: the task's Browser has no tab. Open, its row says so and leads back to the chat; a saved "browser" is never the
// side panel's; split, the task leaves its pane for the right, where views are drawn.
import { afterAll, describe, expect, mock, test } from 'bun:test'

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
  matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
  document: { querySelector: () => null, head: { innerHTML: '', appendChild: noop, append: noop }, createElement: () => ({ setAttribute: noop, style: {} }), visibilityState: 'visible', addEventListener: noop, documentElement: { style: {}, dataset: {} } },
}
const had = Object.keys(page).filter((k) => k in g)
for (const k of Object.keys(page)) if (!had.includes(k)) g[k] = page[k]
afterAll(() => {
  for (const k of Object.keys(page)) if (!had.includes(k)) delete g[k]
})
const { renderToStaticMarkup } = await import('react-dom/server')
const { getState, openBrowser, registry, setUI } = await import('./kernel.ts')
const { AwayRow, awayItem, tabsFor } = await import('./Panel.tsx')

// the voice plugin loads the chat's markdown renderer, which needs a real DOM
mock.module('../plugins/chat/markdown.tsx', () => ({ Markdown: () => null, MarkdownWords: ({ text }: { text: string }) => text }))
const { voiceNav } = await import('../plugins/voice/client.tsx')

const Icon = () => null
const item = (id: string, label: string, hidden?: boolean) => ({ id, label, Icon, View: () => null, order: 0, hidden })
const before = [...registry.taskPanel]
registry.taskPanel.push(item('artifacts', 'Artifacts'), item('browser', 'Browser', true))
afterAll(() => {
  registry.taskPanel.splice(0, registry.taskPanel.length, ...before)
})
const task = { id: 'WEB-12', agent: { running: true } } as never

describe('no Browser tab', () => {
  test('the tabs have no Browser; open, its row is the way back to the chat', () => {
    expect(tabsFor(task).map((i) => i.id)).toEqual(['artifacts'])
    expect(awayItem(task, null)).toBeUndefined()
    expect(awayItem(task, 'artifacts')).toBeUndefined()
    const row = renderToStaticMarkup(<AwayRow item={awayItem(task, 'browser')!} />)
    expect(row).toContain('data-away="browser"')
    expect(row).toContain('Chat')
    expect(row).not.toContain('role="tab"')
  })

  test('split: the pane\'s task moves to the right, with its browser', () => {
    setUI({ device: 'desktop', task: null, sheet: null, split: { panes: [{ kind: 'place', id: 'sp1' }, { kind: 'task', id: 'WEB-12' }], pane: 1, sizes: [1, 1] } } as never)
    openBrowser('WEB-12')
    const ui = getState().ui
    expect(ui.split.panes.some((p) => p.kind === 'task')).toBe(false)
    expect([ui.task, ui.sheet]).toEqual(['WEB-12', 'browser'])
    setUI({ split: { panes: [], pane: -1, sizes: [] }, task: null, sheet: null } as never)
  })

  test("asked for by voice on a desktop, it opens over the chat, never as the side panel's item", async () => {
    const was = getState().snap
    getState().snap = { places: [], tasks: [{ id: 'WEB-12', place: 'sp1' }], machines: [], needs: [] } as never
    await voiceNav({ kind: 'task', task: 'WEB-12', tab: 'browser' } as never)
    const ui = getState().ui
    expect([ui.task, ui.sheet]).toEqual(['WEB-12', 'browser'])
    expect(ui.sidebars.item).not.toBe('browser')
    getState().snap = was
    setUI({ task: null, sheet: null })
  })
})
