// The web app's New task form (SF-67), drawn from a fixed snapshot and lists: where each entry point opens it, what a Next
// task will do, and what Add and Ask the Assistant send (a stubbed send).
import { afterAll, describe, expect, test } from 'bun:test'
import type { Snapshot } from '@shared/types.ts'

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
  history: { replaceState: noop, pushState: noop, state: null },
  document: { head: { innerHTML: '' }, visibilityState: 'visible', addEventListener: noop, documentElement: { style: {}, dataset: {} } },
}
const had = Object.keys(page).filter((k) => k in g)
for (const k of Object.keys(page)) if (!had.includes(k)) g[k] = page[k]
afterAll(() => {
  for (const k of Object.keys(page)) if (!had.includes(k)) delete g[k]
})
const { renderToStaticMarkup } = await import('react-dom/server')
const { NewTaskForm, submitTask } = await import('./new.tsx')

const place = (id: string, name: string) => ({ id, name, machine: 'mini', folder: '/w/' + name, chat: 'p:' + id })
const snap = (more: Partial<Snapshot> = {}) => ({ host: 'mini', places: [place('sp1', 'shop'), place('sp2', 'api')],
  projects: JSON.stringify({ version: 1, projects: { web: { title: 'Web shop', members: ['sp1'] } }, folders: {} }), ...more }) as unknown as Snapshot
const t = (ref: string, title: string, more = {}) => ({ ref, title, state: 'todo', priority: '', ...more })
const list = (folder: string, more = {}) => ({ machine: null, folder: '/w/' + folder, name: folder, prefix: folder === 'shop' ? 'WEB' : 'API', new_start: { full: false, hold: null }, tasks: [] as object[], ...more })
const lists = [list('shop', { tasks: [t('WEB-1', 'Cart')] }), list('api', { new_start: { full: true, hold: null }, tasks: [t('API-1', 'Limits', { state: 'queued' })] })]

const draw = (o: { key?: string; later?: boolean; lists?: object[] | null; s?: Snapshot; place?: string; phone?: boolean } = {}) =>
  renderToStaticMarkup(<NewTaskForm ask={{ preset: { key: o.key ?? '' }, later: !!o.later, at: 1 }} snap={o.s ?? snap()} phone={!!o.phone} placeId={o.place ?? 'sp1'}
    read={{ lists: (o.lists === undefined ? lists : o.lists) as never, error: '' }} />)
const picked = (html: string) => /<select aria-label="Project"[^>]*>(.*?)<\/select>/.exec(html)?.[1].match(/<option value="([^"]*)" selected="">/)?.[1]
const on = (html: string, group: string) => new RegExp(`aria-label="${group}"[^>]*>(?:(?!</div>).)*?aria-checked="true"[^>]*>([^<]*)<`).exec(html)?.[1]
const will = (html: string) => /<span data-will[^>]*>([^<]*)</.exec(html)?.[1]

describe('the form', () => {
  test('a project’s + opens on it, the Tasks menu on the current space’s; Plan has For later on', () => {
    expect(picked(draw({ key: 'p:web' }))).toBe('p:web')
    expect(picked(draw({ key: 's:api' }))).toBe('s:api')
    expect(picked(draw({ place: 'sp2' }))).toBe('s:api')
    expect(on(draw(), 'When')).toBe('Next')
    expect(on(draw({ later: true }), 'When')).toBe('For later')
  })

  test('the dim line under Next says what will happen; none under For later', () => {
    expect(will(draw({ key: 'p:web' }))).toBe('Starts now')
    expect(will(draw({ key: 's:api' }))).toBe('Queued · 1 ahead')
    expect(will(draw({ key: 's:api', later: true }))).toBe('')
  })

  test('a project whose folders aren’t read is never swapped for another: the person picks', () => {
    const s = snap({ projects: JSON.stringify({ version: 1, projects: { far: { title: 'Far', members: ['sp9'] } }, folders: {} }) })
    const html = draw({ key: 'p:far', s })
    expect(html).toContain('Choose a project…')
    expect(html).toContain('its machine may be off')
  })

  test('Goal shows unless goals are off; a phone takes the whole screen', () => {
    expect(draw()).toContain('data-new="goal"')
    expect(draw({ s: snap({ goals: 'off' }) })).not.toContain('data-new="goal"')
    expect(draw({ phone: true })).toContain('phone:h-full')
  })
})

describe('what Add sends', () => {
  const fields = { folder: '/w/shop', space: 'sp1', title: 'Fix the cart', brief: 'why', priority: 'high', after: ['WEB-1'], goal: '', later: false }
  const sends = (answer: object) => {
    const got: any[] = []
    return { got, send: async (a: never) => { got.push(a); return answer } }
  }

  test('Next and For later: one task-add on the folder’s machine', async () => {
    for (const later of [false, true]) {
      const s = sends({ ok: true, ref: 'WEB-2' })
      expect(await submitTask({ assist: false, machine: 'vm', chat: 'p:sp1', fields: { ...fields, later } }, s.send)).toEqual({ kind: 'added', ref: 'WEB-2' })
      expect(s.got).toEqual([{ type: 'task-add', ...fields, later, machine: 'vm' }])
    }
  })

  test('the Assistant gets one message and nothing is added', async () => {
    const s = sends({ ok: true })
    expect(await submitTask({ assist: true, machine: null, chat: 'p:sp1', fields }, s.send)).toEqual({ kind: 'sent' })
    expect(s.got).toHaveLength(1)
    expect(s.got[0]).toMatchObject({ type: 'send', chat: 'p:sp1' })
    expect(s.got[0].text).toContain('Turn this into a task brief and add it.')
    expect(s.got[0].text).toContain('Title: Fix the cart')
  })

  test('a refusal is thrown in its words (the form keeps the text); added but not queued gives the ref', async () => {
    await expect(submitTask({ assist: false, machine: null, chat: '', fields }, sends({ ok: false, error: 'no such task WEB-9', ref: null }).send)).rejects.toThrow('no such task WEB-9')
    expect(await submitTask({ assist: false, machine: null, chat: '', fields }, sends({ ok: false, error: 'WEB-3 was added, but couldn\'t be queued: x', ref: 'WEB-3' }).send))
      .toEqual({ kind: 'partly', ref: 'WEB-3', error: 'WEB-3 was added, but couldn\'t be queued: x' })
  })
})
