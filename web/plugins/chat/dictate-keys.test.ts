// Finish and send with one key, in the web app on a keyboard (docs/web.md): Enter while recording sends what was typed
// and said as one message, Ctrl+Shift+D keeps it in the box, Esc cancels; a phone's keys stay as they were.
import { afterAll, beforeEach, expect, test } from 'bun:test'
import { parseHTML } from 'linkedom'

// kernel.ts and React read the page as they load, and dictation its microphone: small ones, for this file only
const g = globalThis as Record<string, any>
const noop = () => {}
const dom = parseHTML('<html><head></head><body></body></html>') as any
let heard = 'and merge it.'
const storage = { getItem: () => null, setItem: noop, removeItem: noop }
class Recorder {
  state = 'inactive'; mimeType = 'audio/webm'; ondataavailable: any = null; onstop: any = null
  start() { this.state = 'recording' }
  stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['sound']) }); this.onstop?.() }
}
class Audio {
  createAnalyser() { return { getByteTimeDomainData: noop, fftSize: 0, connect: noop } }
  createMediaStreamSource() { return { connect: noop } }
  close() { return Promise.resolve() }
  resume() { return Promise.resolve() }
}
const page: Record<string, unknown> = {
  window: dom.window, document: dom.document, CSS: { escape: (s: string) => s }, location: new URL('http://app.test/'), localStorage: storage, sessionStorage: storage,
  navigator: { userAgent: 'test', mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } },
  addEventListener: noop, removeEventListener: noop, innerWidth: 1280, innerHeight: 800, history: { replaceState: noop, pushState: noop, back: noop, state: null },
  matchMedia: () => ({ matches: false, addEventListener: noop }), requestAnimationFrame: (f: () => void) => setTimeout(f),
  WebSocket: undefined, MediaRecorder: Recorder, AudioContext: Audio,
  fetch: async (url: string) => new Response(JSON.stringify(String(url) === 'api/dictate' ? { text: heard } : {})),
}
const before = new Map(Object.keys(page).map((k) => [k, Object.getOwnPropertyDescriptor(g, k)]))
for (const [k, v] of Object.entries(page)) Object.defineProperty(g, k, { value: v, configurable: true, writable: true })
afterAll(() => {
  for (const [k, d] of before) d ? Object.defineProperty(g, k, d) : delete g[k]
})

const chat = await import('./client.tsx')
const { openSubagent } = await import('./activity.tsx')
const { getState, setUI, setDraft, getDraft } = await import('@client/kernel.ts')

const keys: { order: number; handle: (a: any) => boolean }[] = []
const slot: any = new Proxy({ keys, views: {}, composerAbove: [], composerLive: [], overlays: [], messageParts: [] }, { get: (t: any, k) => (k in t ? t[k] : (t[k] = [])) })
chat.default.setup(slot)
const snap = { places: [{ id: 'p1', chat: 'c1', tabs: [] }, { id: 'p2', chat: 'c2', tabs: [] }], tasks: [], off: [] }
const press = (key: string, over: object = {}) => {
  let used = false
  const e = { key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0, target: null, preventDefault: () => { used = true }, ...over }
  keys[0]!.handle({ e, ui: getState().ui, snap })
  return used
}
const settle = () => new Promise((r) => setTimeout(r, 20))
let sent: [string, boolean][] = []
let drop = noop
const record = async (typed = 'Check the tests') => {
  setDraft('c1', typed)
  chat.toggleDictation('c1')
  await settle()
}

beforeEach(() => {
  chat.cancelDictation()
  sent = []
  heard = 'and merge it.'
  drop()
  drop = chat.dictSender('c1', (words, hold) => { sent.push([words, hold]); setDraft('c1', '') })
  setUI({ device: 'desktop', place: 'p1', term: null, task: null, plan: false, menu: false, plus: null, reply: {}, files: {} })
})

test('Enter finishes and sends what was typed and said as one message', async () => {
  await record()
  expect(press('Enter')).toBe(true)
  await settle()
  expect(sent).toEqual([['Check the tests and merge it.', false]])
  expect(getDraft('c1') ?? '').toBe('')
})

test('Ctrl+Enter holds it', async () => {
  await record('')
  press('Enter', { ctrlKey: true })
  await settle()
  expect(sent).toEqual([['and merge it.', true]])
})

test('Ctrl+Shift+D and Done keep it in the box; Enter while that writes sends it', async () => {
  await record()
  chat.toggleDictation('c1')
  await settle()
  expect([sent, getDraft('c1')]).toEqual([[], 'Check the tests and merge it.'])
  await record()
  chat.finishDictation()
  press('Enter')
  await settle()
  expect(sent).toEqual([['Check the tests and merge it.', false]])
})

test('Esc cancels, while recording and while writing: the box as it was', async () => {
  await record()
  expect(press('Escape')).toBe(true)
  await record()
  press('Enter')
  press('Escape')
  await settle()
  expect([sent, getDraft('c1'), getState().ui.dict]).toEqual([[], 'Check the tests', null])
})

test('nothing heard sends nothing', async () => {
  await record()
  heard = ''
  press('Enter')
  await settle()
  expect([sent, getDraft('c1')]).toEqual([[], 'Check the tests'])
})

test.each([
  ['changed the text', () => setDraft('c1', 'typed more')],
  ['went elsewhere', () => setUI({ place: 'p2' })],
  ['replied to a message', () => setUI({ reply: { c1: { id: 'm' } as any } })],
  ['closed the box', () => drop()],
])('the person %s meanwhile: into the box, not sent', async (_n, moved) => {
  await record()
  press('Enter')
  moved()
  await settle()
  expect(sent).toEqual([])
  expect(getDraft('c1')).toContain('and merge it.')
})

test('an open menu, an input method composing and another chat keep their keys; Shift+Enter only finishes', async () => {
  await record()
  expect(press('Enter', { isComposing: true })).toBe(false)
  setUI({ menu: true })
  expect(press('Enter')).toBe(false)
  setUI({ menu: false, place: 'p2' })
  expect(press('Escape')).toBe(false)
  setUI({ place: 'p1' })
  press('Enter', { shiftKey: true })
  await settle()
  expect([sent, getDraft('c1')]).toEqual([[], 'Check the tests and merge it.'])
})

// whichever box the mic was in: a space's other tab, a subagent's sheet, the Assistant beside an open task
test.each([['a tab chat', 't:t9', {}], ["a subagent's sheet", 'sub:1', { subs: ['sub:1'] }], ['the chat beside a task', 'c1', { task: 'WEB-1' }]])('%s has the keys it records with', async (_n, key, screen) => {
  setUI(screen as any)
  if (key === 'sub:1') openSubagent({ id: 'j', chat: key } as any)
  const off = chat.dictSender(key, (words) => { sent.push([words, false]); setDraft(key, '') })
  setDraft(key, '')
  chat.toggleDictation(key)
  await settle()
  expect(press('Enter')).toBe(true)
  await settle()
  off()
  expect(sent).toEqual([['and merge it.', false]])
  openSubagent(null)
  setUI({ subs: [], task: null })
})

test.each([
  ['clicked into another chat', { focus: 'c2' }],
  ['looked at another place and came back', { place: 'p2' }],
])('the person %s while it writes: not sent', async (_n, moved) => {
  await record()
  press('Enter')
  setUI(moved as any)
  setUI({ place: 'p1' })
  await settle()
  expect(sent).toEqual([])
  setUI({ focus: null })
})

test("a subagent's sheet opened while it writes: not sent", async () => {
  await record()
  press('Enter')
  openSubagent({ id: 'j', chat: 'sub:1' } as any)
  await settle()
  expect(sent).toEqual([])
  openSubagent(null)
})

test('a helper row opened or a split resized is not going elsewhere', async () => {
  await record()
  setUI({ subs: ['sub:1'] })
  setUI({ split: { ...getState().ui.split, sizes: [2, 1] } as any })
  expect(press('Enter')).toBe(true)
  setUI({ subs: [] })
  await settle()
  expect(sent).toEqual([['Check the tests and merge it.', false]])
})

test("a phone's Enter puts it in the box, as before", async () => {
  await record()
  setUI({ device: 'phone' })
  press('Enter')
  await settle()
  expect([sent, getDraft('c1')]).toEqual([[], 'Check the tests and merge it.'])
})
