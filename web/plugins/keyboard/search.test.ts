// Jump's rows on the web, by the groups of core/search.js: made from a made-up snapshot.
import { afterAll, expect, test } from 'bun:test'
import { parseHTML } from 'linkedom'

// kernel.ts and React read the page as they load: a small one, for this file only
const g = globalThis as Record<string, any>
const noop = () => {}
const dom = parseHTML('<html><head></head><body></body></html>') as any
class Socket { onopen = noop; send = noop; close = noop }
const storage = { getItem: () => null, setItem: noop, removeItem: noop }
const page: Record<string, unknown> = {
  window: dom.window, document: dom.document, navigator: { userAgent: 'test' }, location: new URL('http://app.test/'), localStorage: storage, sessionStorage: storage,
  addEventListener: noop, removeEventListener: noop, innerWidth: 390, innerHeight: 800, history: { replaceState: noop, pushState: noop, back: noop, state: null },
  matchMedia: () => ({ matches: false, addEventListener: noop }), WebSocket: Socket, requestAnimationFrame: (f: () => void) => setTimeout(f),
}
const before = new Map(Object.keys(page).map((k) => [k, Object.getOwnPropertyDescriptor(g, k)]))
for (const [k, v] of Object.entries(page)) Object.defineProperty(g, k, { value: v, configurable: true, writable: true })
afterAll(() => {
  for (const [k, d] of before) d ? Object.defineProperty(g, k, d) : delete g[k]
})
const { groupsOf } = await import('./search.tsx')

const task = (id: string, status: string, more: any = {}) => ({ id, name: 'Shop page', status, place: 'a', listName: 'shop-site', ...more })
const snap = {
  host: 'here', machines: [], places: [], artifacts: [],
  tasks: [task('SF-1', 'need'), task('SF-2', 'ready'), task('SF-3', 'work'), task('SF-4', 'todo'), task('SF-5', 'done'),
    task('vm:SF-12', 'done'), task('SF-9', 'done', { archived: 1 })],
} as any
const shape = (q: string) => groupsOf(snap, q, { place: 'a' } as any, false, { here: null, recent: [] })
  .map((g) => [g.group, g.items.map((x) => x.row.kind === 'task' ? x.row.ref : x.row.key)])

test('tasks by who has to act; done only when typed, archived never', () => {
  expect(shape('')).toEqual([['need', ['SF-1', 'SF-2']], ['work', ['SF-3']], ['queued', ['SF-4']]])
  expect(shape('shop').at(-1)).toEqual(['done', ['SF-5', 'vm:SF-12']])
  expect(shape('SF-9')).toEqual([])
})

test("another machine's task is found on top by the id a person types", () => {
  expect(shape('sf-12')).toEqual([['best', ['vm:SF-12']]])
})
