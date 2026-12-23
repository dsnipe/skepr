import { afterAll, expect, test } from 'bun:test'
import type { Snapshot } from '@shared/types.ts'
import { doneToMark } from './read-marks.ts'

// kernel.ts reads the page as it loads (as no-spaces.test.ts)
const g = globalThis as Record<string, unknown>
const noop = () => {}
const page: Record<string, unknown> = {
  location: new URL('http://app.test/'),
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  addEventListener: noop,
  removeEventListener: noop,
  innerWidth: 1280,
  innerHeight: 800,
  history: { replaceState: noop, pushState: noop, state: null },
  document: { head: { innerHTML: '' }, visibilityState: 'visible', addEventListener: noop, documentElement: { style: {}, dataset: {} } },
}
const had = Object.keys(page).filter((k) => k in g)
for (const k of Object.keys(page)) if (!had.includes(k)) g[k] = page[k]
afterAll(() => {
  for (const k of Object.keys(page)) if (!had.includes(k)) delete g[k]
})
const { visibleChats, goChat, setUI, getState } = await import('./kernel.ts')

const place = (state: string, turn: number) => ({
  id: 'sp1', name: 'shop', machine: 'vm', level: 2, status: 'idle', mode: 'regular', chat: 'p:sp1',
  assistantTab: { name: 'Assistant', named: false, live: true, state, ...(state === 'done' ? { turn } : {}) },
  tabs: [{ term: 't:t5', name: 'Research', state: 'idle' }],
})
const snap = (state = 'done', turn = 4) => ({ host: 'vm', places: [place(state, turn)], machines: [], tasks: [] }) as unknown as Snapshot

// SF-84: another tab's terminal covers the Assistant's chat: the chat is not read, so its done dot stays
test("a tab's terminal on screen hides the Assistant's chat", () => {
  for (const device of ['desktop', 'phone']) {
    const ui = (term: string | null, tabView: Record<string, string>) => ({ device, tab: 'chat', place: 'sp1', term, tabView, split: { panes: [], pane: -1 }, sidebars: {}, lists: { chips: [] } }) as any
    expect(visibleChats(ui(null, {}), snap())).toContain('p:sp1')
    expect(visibleChats(ui('t:t5', {}), snap())).not.toContain('p:sp1')
    expect(visibleChats(ui('t:t5', { 't:t5': 'terminal' }), snap())).not.toContain('p:sp1')
    expect(visibleChats(ui('t:t5', { 't:t5': 'chat' }), snap())).toEqual(['t:t5'])
    // (a tab of another space covers it as well: nothing clears term when the space changes)
    expect(visibleChats(ui('t:elsewhere', {}), snap())).not.toContain('p:sp1')
  }
})

// a muted space (Notify: Off) is never unread, so its Assistant's dot needs the done mark of its own
test("the Assistant's done dot is marked by its chat, whatever the space's Notify says", () => {
  const asked = new Map<string, number>()
  expect(doneToMark(snap(), ['p:sp1'], asked)).toEqual({ 'p:sp1': 4 })
  expect(doneToMark(snap(), ['p:sp1'], asked)).toEqual({})
  expect(doneToMark(snap('working'), ['p:sp1'], asked)).toEqual({})
  expect(doneToMark(snap('done', 5), ['p:sp1'], asked)).toEqual({ 'p:sp1': 5 })
})

test('split: a place pane shows what its tab shows', () => {
  const ui = (term: string | null, tabView: Record<string, string>) => ({ device: 'desktop', tab: 'chat', place: 'sp1', term, tabView, split: { panes: [{ kind: 'place', id: 'sp1' }], pane: 0 }, sidebars: {}, lists: { chips: [] } }) as any
  expect(visibleChats(ui(null, {}), snap())).toEqual(['p:sp1'])
  expect(visibleChats(ui('t:t5', {}), snap())).toEqual([])
  expect(visibleChats(ui('t:t5', { 't:t5': 'chat' }), snap())).toEqual(['t:t5'])
})

test("going to a space's chat leaves the tab's terminal that covered it", () => {
  setUI({ term: 't:t5' })
  goChat('p:sp1')
  expect(getState().ui.term).toBeNull()
})
