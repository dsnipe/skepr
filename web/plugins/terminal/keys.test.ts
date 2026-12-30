import { afterAll, expect, test } from 'bun:test'

// kernel.ts reads the page as it loads (as plugins/plan's test)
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

// the rule of where the focus is has its own tests (shown.test.ts): here the terminal is in plain view
const doc = page.document as Record<string, unknown>
const beside = { closest: () => null }
const screen = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), contains: (x: unknown) => x !== beside, closest: () => null }
const inView = { querySelector: () => null, querySelectorAll: (q: string) => (q.startsWith('[data-term-inplace') ? [screen] : []), elementFromPoint: () => screen }

const plugin = (await import('./client.tsx')).default
// what the terminal sends goes nowhere
const real = globalThis.fetch
globalThis.fetch = (async () => new Response('{}')) as unknown as typeof fetch
afterAll(() => { globalThis.fetch = real })

// SF-280: keys used in Jump must not reach the agent's terminal behind it
const keys: { handle: (a: any) => boolean }[] = []
plugin.setup({ placeMenu: [], placeHeader: [], taskPanel: [], chatBody: [], keys } as any)

const press = (ui: object, over: object = {}) => {
  let used = false
  const e = { key: 'Enter', code: 'Enter', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false,
    target: null, preventDefault: () => { used = true }, ...over }
  const real = g.document
  g.document = { ...doc, ...inView }
  keys[0].handle({ e, ui: { device: 'desktop', term: 't:t6', ...ui }, snap: { places: [], tasks: [] } })
  g.document = real
  return used
}

test('a terminal on screen takes the keys, but none while Jump is open or one already used', () => {
  expect(press({})).toBe(true)
  expect(press({ search: true })).toBe(false)
  expect(press({ search: true }, { key: 'l', code: 'KeyL' })).toBe(false)
  expect(press({}, { defaultPrevented: true })).toBe(false)
})

// SF-286: the handler asks where the focus is
test('a key with the focus beside the terminal is not taken', () => {
  expect(press({}, { target: beside })).toBe(false)
})
