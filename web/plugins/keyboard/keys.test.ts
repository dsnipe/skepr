// The web app's keys list: dictation's and the call's keys each follow their own switch (lib/addons.json's "web" names).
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
const { webKeys } = await import('./client.tsx')

const names = (off: string[], calls: boolean) => webKeys(off, calls).flatMap((g) => g.rows.map((r) => r.name))

test("calls off (the plugin 'voice' left out) keeps the dictation key; Dictation off takes it", () => {
  expect([names(['voice'], false).includes('Dictate'), names(['voice'], false).includes('Start a call')]).toEqual([true, false])
  expect(names(['dictation', 'voice'], false)).not.toContain('Dictate')
  expect(names(['voice'], false)).toContain('Finish and send')
  expect(names(['dictation', 'voice'], false)).not.toContain('Finish and send')
  expect(names([], true)).toContain('Start a call')
})
