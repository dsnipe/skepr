// SF-201: the chat's two lists offer sessions, and a picked one goes as its exact target.
import { afterAll, expect, test } from 'bun:test'
import type { Sessions } from './mentions.tsx'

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
  document: { head: { innerHTML: '' }, visibilityState: 'visible', addEventListener: noop, documentElement: { style: {}, dataset: {} } },
}
const had = Object.keys(page).filter((k) => k in g)
for (const k of Object.keys(page)) if (!had.includes(k)) g[k] = page[k]
afterAll(() => {
  for (const k of Object.keys(page)) if (!had.includes(k)) delete g[k]
})
const { expandPicked, mentionItems, pickable, takeItem } = await import('./mentions.tsx')

const snap = { places: [{ id: 'sp1', name: 'shop-site', chat: 'p:sp1' }], tasks: [{ id: 'SHOP-2', name: 'Design the cart', status: 'work', place: 'sp1' }] } as any
const got = { from: 'mini', checked: 1, spaces: [{ id: 'sp1', name: 'shop-site', route: '', machine: 'mini', target: 'sp1', assistant: true }] }
const all: Sessions = { own: 't1', sessions: [
  { title: 'Assistant · shop-site', target: 'c1/sp1/~assistant', role: 'Assistant', space: 'shop-site', address: 't1' },
  { title: 'Designer · shop-site', target: 'c1/sp1/Look?c=abc', role: 'Designer', tab: 'Look', space: 'shop-site', about: 'how the shop looks', address: 't2' },
] }
const names = (text: string, s: Sessions | null = all) => mentionItems(snap, 'p:sp1', text, got, s).map((i) => i.key)

test('sessions are in both lists, under the spaces, first in @ once a name is typed; never the chat itself', () => {
  expect(names('#shop')).toEqual(['s:sp1', 'c:c1/sp1/Look?c=abc'])
  expect(names('ask @des')).toEqual(['c:c1/sp1/Look?c=abc', 't:SHOP-2'])
  expect(names('ask @')).toEqual(['t:SHOP-2', 'c:c1/sp1/Look?c=abc'])
  expect(names('ask @des', null)).toEqual(['t:SHOP-2'])
})

test('a pick shows the name and sends the target', () => {
  const [i] = pickable(mentionItems(snap, 'p:sp1', 'pass this to @des', got, all))
  const box = takeItem('p:sp1', 'pass this to @des', i)
  expect(box).toBe('pass this to @Designer · shop-site ')
  expect(expandPicked('p:sp1', box + 'please')).toBe('pass this to [@Designer · shop-site](session:c1/sp1/Look?c=abc) please')
  // the next message starts clean
  expect(expandPicked('p:sp1', '@Designer · shop-site')).toBe('@Designer · shop-site')
})
