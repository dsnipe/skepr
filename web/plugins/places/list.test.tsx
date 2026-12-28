// The space list by project (SF-242): the real list drawn from a made-up snapshot, with the Projects add-on on and off.
import { afterAll, describe, expect, test } from 'bun:test'
import { parseHTML } from 'linkedom'
import type { Snapshot } from '@shared/types.ts'
import { leadOf, projectsIn } from './projects.ts'

// kernel.ts and React read the page as they load: a small one, for this file only
const g = globalThis as Record<string, any>
const noop = () => {}
const dom = parseHTML('<html><head></head><body></body></html>') as any
const sockets: { onmessage?: (e: { data: string }) => void }[] = []
class Socket { onopen = noop; onmessage?: (e: { data: string }) => void; constructor() { sockets.push(this) } send = noop; close = noop }
const kept: Record<string, string> = {}
const storage = { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => void (kept[k] = v), removeItem: (k: string) => void delete kept[k] }
const page: Record<string, unknown> = {
  window: dom.window, document: dom.document, navigator: { userAgent: 'test' }, location: new URL('http://app.test/'), localStorage: storage, sessionStorage: storage,
  addEventListener: noop, removeEventListener: noop, innerWidth: 390, innerHeight: 800, history: { replaceState: noop, pushState: noop, back: noop, state: null },
  matchMedia: () => ({ matches: false, addEventListener: noop }), WebSocket: Socket, requestAnimationFrame: (f: () => void) => setTimeout(f), IS_REACT_ACT_ENVIRONMENT: true,
}
const before = new Map([...Object.keys(page), 'fetch'].map((k) => [k, Object.getOwnPropertyDescriptor(g, k)]))
for (const [k, v] of Object.entries(page)) Object.defineProperty(g, k, { value: v, configurable: true, writable: true })
afterAll(() => {
  for (const [k, d] of before) d ? Object.defineProperty(g, k, d) : delete g[k]
})

const place = (id: string, name: string, more: Record<string, unknown> = {}) => ({ id, name, machine: id.includes('/') ? 'vm-demo' : 'mini', folder: `/w/${name}`, level: 2, status: 'idle', mode: 'regular', chat: `c:${id}`, tabs: [], ...more })
const PLACES = [
  place('sp0', 'notes'), place('sp1', 'shop-site', { assistantTab: { name: 'Assistant', named: false, state: 'working', live: true, who: { role: 'Lead', on: null }, say: { kind: 'working', word: 'working', tone: 'quiet' } } }),
  place('sp2', 'shop-api'), place('sp3', 'scratch'), place('vm-demo/sp7', 'shop-worker'), place('vm-demo/sp8', 'billing'),
]
const FILE = { version: 1, machine: 'mini', projects: { 'project-a': { title: 'Project A', lead: 'sp1', members: ['sp2', 'vm-demo/sp7'] } } }
const SNAP = {
  name: 'Skepr', host: 'mini', user: 'you', places: PLACES, tasks: [{ id: 'SF-1', name: 'Pick a colour', status: 'need', place: 'sp2', space: 'sp2', listName: 'shop-api', on: 'mini' }], automations: {}, artifacts: [], asks: {}, settings: [],
  needs: [],
  machines: [{ id: 'm:mini', machine: 'mini', name: 'This computer', status: 'idle', here: true }, { id: 'm:vm-demo', machine: 'vm-demo', name: 'vm-demo', status: 'idle' }],
  sections: [{ id: 'pinned', name: 'Pinned', spaces: ['sp0'] }, { id: 's:read', name: 'Reading', machine: 'mini', spaces: ['sp3', 'sp2'] }],
  projects: JSON.stringify(FILE),
} as unknown as Snapshot

const kernel = await import('../../src/kernel.ts')
const { act } = await import('react')
const { createRoot } = await import('react-dom/client')
const places = (await import('./client.tsx')).default
const reg = { views: {} as Record<string, any>, overlays: [] as unknown[], keys: [] as unknown[] }
places.setup(reg as never)
kernel.connect()

const box = dom.document.createElement('div')
dom.document.body.appendChild(box)
const root = createRoot(box)
/** the list as drawn, top to bottom: "= Pinned" a section, "# Project A" a project (with its words), "-- No project",
 *  "@ This computer" a machine's line, else a space's name, "[vm-demo]" its machine's tag */
async function drawn(snap: Snapshot) {
  await act(async () => {
    sockets.at(-1)!.onmessage!({ data: JSON.stringify({ type: 'snapshot', snapshot: snap }) })
    root.render(<reg.views.places />)
  })
  return [...box.querySelectorAll('li')].map((li: any) => {
    const h = li.getAttribute('data-heading')
    const text = (q: string) => li.querySelector(q)?.textContent ?? ''
    if (li.hasAttribute('data-no-project')) return '-- No project'
    if (li.hasAttribute('data-project-heading')) return [`# ${text('h2')}`, text('[data-waits]'), text('[aria-label^="Open the lead"]')].filter(Boolean).join(' | ')
    if (h) return `${h.startsWith('m:') ? '@' : '='} ${text('h2')}`
    const tag = text('[data-machine-tag]')
    const name = snap.places.find((p) => p.id === li.getAttribute('data-project'))?.name
    return name ? name + (tag ? ` [${tag}]` : '') : ''
  }).filter(Boolean)
}
const press = async (q: string) => act(async () => { box.querySelector(q).dispatchEvent(new dom.window.Event('click', { bubbles: true })) })
/** Alt+Shift+an arrow on a space's row, which moves it among its own */
const move = async (id: string, key: 'ArrowUp' | 'ArrowDown') => act(async () => {
  const e = Object.assign(new dom.window.Event('keydown', { bubbles: true }), { key, altKey: true, shiftKey: true, metaKey: false, ctrlKey: false })
  box.querySelector(`li[data-project="${id}"] button`).dispatchEvent(e)
})
/** what the page told the service */
const posted: any[] = []
Object.defineProperty(g, 'fetch', { value: async (_: string, o?: { body?: string }) => { if (o?.body) posted.push(JSON.parse(o.body)); return new Response('{"ok":true}') }, configurable: true, writable: true })

describe('the space list by project', () => {
  test('Pinned, the project with its spaces on both machines, your sections, then the rest, and a line per machine', async () => {
    expect(await drawn(SNAP)).toEqual(['= Pinned', 'notes', '# Project A | 1 waiting | Lead', 'shop-site', 'shop-api', 'shop-worker [vm-demo]',
      '= Reading', 'scratch', '-- No project', 'billing [vm-demo]', '@ This computer', '@ vm-demo'])
  })

  test('a folded project keeps its heading, what waits in it and the Lead button', async () => {
    await press('[data-project-heading] h2 button')
    expect((await drawn(SNAP)).slice(2, 4)).toEqual(['# Project A | 1 waiting | Lead', '= Reading'])
    await press('[data-project-heading] h2 button')
    expect(await drawn(SNAP)).toContain('shop-api')
  })

  test('with one machine there are no tags and only its own line', async () => {
    const one = { ...SNAP, places: PLACES.slice(0, 4), machines: SNAP.machines.slice(0, 1) } as Snapshot
    expect(await drawn(one)).toEqual(['= Pinned', 'notes', '# Project A | 1 waiting | Lead', 'shop-site', 'shop-api', '= Reading', 'scratch', '@ This computer'])
  })

  test('a pinned space of a project stays in Pinned, and its wait still counts on the project', async () => {
    const pinned = { ...SNAP, sections: [{ id: 'pinned', name: 'Pinned', spaces: ['sp2'] }] } as Snapshot
    expect((await drawn(pinned)).slice(0, 5)).toEqual(['= Pinned', 'shop-api', '# Project A | 1 waiting | Lead', 'shop-site', 'shop-worker [vm-demo]'])
  })

  test('the projects come in the order of their first spaces in the list, not of the file', async () => {
    const two = { ...SNAP, projects: JSON.stringify({ ...FILE, projects: { 'project-b': { title: 'Project B', members: ['sp3'] }, ...FILE.projects } }) } as Snapshot
    expect((await drawn(two)).filter((x) => x.startsWith('#')).map((x) => x.split(' |')[0])).toEqual(['# Project A', '# Project B'])
  })

  test('a folded project still shows the space you are in; ready tasks say so when none wait', async () => {
    await act(async () => kernel.setUI({ place: 'sp1' }))
    await press('[data-project-heading] h2 button')
    const ready = { ...SNAP, tasks: [{ ...SNAP.tasks[0]!, status: 'ready' }] } as Snapshot
    expect((await drawn(ready)).slice(2, 4)).toEqual(['# Project A | 1 ready | Lead', 'shop-site'])
    await press('[data-project-heading] h2 button')
    await act(async () => kernel.setUI({ place: 'sp0' }))
  })

  test('a tap on what waits opens Tasks on the project; Lead opens the lead', async () => {
    await drawn(SNAP)
    await act(async () => kernel.setUI({ sideShut: true, side: 'files' }))
    await press('[data-waits]')
    expect(kernel.getState().ui).toMatchObject({ taskScope: 'p:project-a', sideShut: false })
    await press('[aria-label^="Open the lead"]')
    expect(kernel.getState().ui).toMatchObject({ place: 'sp1', term: null })
  })

  test('the Projects add-on off, or no project with an open space: the machines and their spaces, as before', async () => {
    const off = ['= Pinned', 'notes', '@ This computer', 'shop-site', '= Reading', 'scratch', 'shop-api', '@ vm-demo', 'shop-worker', 'billing']
    expect(await drawn({ ...SNAP, projects: undefined } as Snapshot)).toEqual(off)
    expect(await drawn({ ...SNAP, projects: JSON.stringify({ ...FILE, projects: {} }) } as Snapshot)).toEqual(off)
  })

  // last: the order it asks for stays shown until a snapshot has it
  test('moving a row in a list that a project took spaces from keeps them in the list', async () => {
    const snap = { ...SNAP, places: [...PLACES, place('sp4', 'shop-docs')], sections: [{ id: 's:read', name: 'Reading', spaces: ['sp3', 'sp2', 'sp4'] }] } as Snapshot
    await drawn(snap)
    posted.length = 0
    await move('sp4', 'ArrowUp')
    expect(posted.find((x) => x.type === 'order')).toMatchObject({ under: 's:read' })
    // sp2 stands under its project: its place in the section stays
    expect(posted.find((x) => x.type === 'order').ids).toEqual(['sp4', 'sp2', 'sp3'])
    expect((await drawn(snap)).slice(0, 4)).toContain('shop-api')
  })
})

describe('the grouping', () => {
  const of = (file: Record<string, any>, list: any[] = PLACES) => projectsIn({ ...SNAP, projects: JSON.stringify(file) } as Snapshot, list as never)
  const names = (file: Record<string, any>, list?: any[]) => of(file, list).map((x) => [x.title, x.spaces.map((p) => p.name)])

  test('a space closed and opened again, same name and folder, is still the project\'s', () => {
    const file = { ...FILE, projects: { 'project-a': { title: 'Project A', members: ['old'] } }, names: { old: 'scratch' }, folders: { old: '/w/scratch' } }
    expect(names(file)).toEqual([['Project A', ['scratch']]])
  })

  test('a worktree space goes where its repo\'s space goes', () => {
    const list = [place('sp1', 'shop-site', { git: 'main', repo: 'r' }), place('sp9', 'shop-fix', { git: 'linked', repo: 'r' }), place('sp3', 'scratch')]
    expect(names(FILE, list)).toEqual([['Project A', ['shop-site', 'shop-fix']]])
  })

  test('a file that names no machine means this one', () => {
    const { machine: _, ...file } = FILE
    expect(names(file)).toEqual([['Project A', ['shop-site', 'shop-api', 'shop-worker']]])
  })

  test('the Lead button: the marked tab, a tab of the lead\'s name, the Assistant; nobody: no button', () => {
    const tab = (name: string, role: string | null) => ({ name, term: `t:${name}`, who: { role, on: null } })
    const space = (more: Record<string, unknown>) => place('sp1', 'shop-site', more) as never
    expect(leadOf({ space: space({ tabs: [tab('a', 'Lead')] }), tab: 'coord' })?.term).toBe('t:a')
    expect(leadOf({ space: space({ tabs: [tab('coord', null)] }), tab: 'coord' })?.term).toBe('t:coord')
    expect(leadOf({ space: space({}), tab: null })).toEqual({ place: 'sp1', term: null, say: null })
    expect(leadOf({ space: space({}), tab: 'coord' })).toBeNull()
    expect(leadOf(null)).toBeNull()
  })
})
