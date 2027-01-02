// The web app's Plan screen (SF-56), drawn from a fixed snapshot and view (service/plan-window.test.ts's fixture, as the
// window's Plan is tested): the parts and their order, the window's words, the scope, a held row, the busy words, no
// planner, and a phone's two lines.
import { afterAll, describe, expect, test } from 'bun:test'
import type { PlanData, Snapshot, Task } from '@shared/types.ts'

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
const { listsOf, planModel, settled } = await import('./model.ts')
const { PlanFrame, endOf } = await import('./view.tsx')
const { SendView } = await import('./send.tsx')
const { ReadView } = await import('./read.tsx')
const { BringView } = await import('./bring.tsx')
const { screenOf, screenOfUrl, urlOf, decide, stepKey } = await import('../../src/nav.ts')

const task = (n: number, name: string, more: Partial<Task> = {}): Task => ({ id: `SF-${n}`, name, status: 'todo', state: 'todo', place: 'sp1', on: 'mini', created: '', age: '', taskFolder: '/r/shop', listName: 'shop', ...more })
const linked = (key: string, more = {}) => ({ planIssue: { key, url: `https://p/acme/issue/${key}`, ...more } })
const now = Date.parse('2026-12-14T12:00:00Z')
const tasks = [
  task(1, 'Login fails', { priority: 'urgent', ...linked('MKT-1', { colleague: true }) }),
  task(2, 'Keyboard map', { after: ['SF-1'], ...linked('MKT-2') }),
  task(3, 'Settings store', { status: 'work', state: 'working', taskState: 'running', started: now - 82 * 60000, ...linked('MKT-3') }),
  task(4, 'Clean the cache'),
]
const snap = (list = tasks, more: Partial<Snapshot> = {}) => ({ host: 'mini', machines: [], places: [], tasks: list, ...more }) as unknown as Snapshot
const view = { configured: true, runs_here: true, machine: '', here: '', root: 'https://p', outbox: 0,
  health: { ok: true, last_sync: now - 20000 },
  projects: [{ project: 'MKT', name: 'Project A', folder: '/r/shop', machine: '', board: 'https://p/acme/MKT' }],
  goals: [{ project: 'MKT', folder: '/r/shop', machine: '', title: 'Settings v2', target: '2026-12-20', done: 4, total: 9 }],
  issues: { ':/r/shop:SF-1': { due: '2026-12-31', after: [] } } }
const data = (more: Partial<PlanData> = {}): PlanData => ({ view, via: null, error: null, done: [], waits: { ':/r/shop#1': null, ':/r/shop#2': 'after SF-1', ':/r/shop#4': null }, ...more })

const draw = (o: { phone?: boolean; open?: string | null; more?: Record<string, boolean>; busy?: Map<string, string>; d?: PlanData | null; s?: Snapshot; scope?: string; goal?: string } = {}) => {
  const model = planModel(o.s ?? snap(), o.d === undefined ? data() : o.d, o.scope ?? '', { now })
  return renderToStaticMarkup(<PlanFrame model={model} phone={!!o.phone} open={o.open ?? null} now={now} busy={o.busy ?? new Map()} scope={null}
    more={o.more ?? {}} onClose={noop} onOpen={noop} onStart={noop} onAdd={noop} onRead={noop} onShow={noop} onTasks={noop} onMore={noop} goal={o.goal} onGoal={noop} onNew={noop} />)
}
const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')
const count = (html: string, what: string) => html.split(what).length - 1
const rowOf = (html: string, title: string) => html.split('<li ').find((x) => x.includes(title)) ?? ''

describe('a task of its own space (SF-284)', () => {
  // the space's folder was renamed since it was made: only the space id ties the two
  const places = [{ id: 'sp1', name: 'Shop', machine: 'mini', folder: '/r/old-name' }]
  test('a queued task and a started one count in one place', () => {
    const list = [task(1, 'Queued one', { status: 'queued', state: 'queued', taskState: 'queued', space: 'sp1', listName: 'Shop' }),
      task(2, 'To do one', { space: 'sp1', listName: 'Shop' })]
    const model = planModel(snap(list, { places } as never), data({ view: { configured: false }, waits: {} } as never), '', { now })
    expect(model.scopes.map((b) => b.key)).toEqual(['s:Shop'])
    expect((model.progress as { key: string }[]).map((p) => p.key)).toEqual(['s:Shop'])
  })
  test('two spaces of one folder stay apart, in whichever order the tasks come', () => {
    const two = [...places.map((p) => ({ ...p, folder: '/r/shop' })), { id: 'sp2', name: 'Shop two', machine: 'mini', folder: '/r/shop' }]
    const list = [task(1, 'Second', { space: 'sp2', listName: 'Shop two' }), task(2, 'First', { space: 'sp1', listName: 'Shop' }),
      task(3, 'Old', { listName: 'Shop' })]
    const model = planModel(snap(list, { places: two } as never), data({ view: { configured: false }, waits: {} } as never), '', { now })
    expect((model.progress as { key: string; total: number }[]).map((p) => [p.key, p.total]).sort()).toEqual([['s:Shop two', 1], ['s:Shop', 2]])
  })
})

describe('the Plan screen', () => {
  test('progress, what is later with Start or Queue, what is only here, and the link’s health, in that order', () => {
    const html = draw()
    const all = text(html)
    for (const said of ['Plan', 'Progress', 'this week', '0 done of 4', '1 working · 3 later', 'open in Tasks ›',
      'From the plan', 'by priority · Start runs it now, Queue once its turn comes', 'MKT-1', 'Login fails', 'from your colleague', 'Start', 'after MKT-1', 'Queue',
      'Only here', 'tasks not in the plan', 'Clean the cache', 'Add to plan', 'Open the board', 'Planner synced 20 s ago', 'P to open · Esc to close']) expect(all).toContain(said)
    // no task has a goal: the planner's goals show nothing here
    expect(all).not.toContain('Settings v2')
    const at = ['Progress', 'From the plan', 'Login fails', 'Keyboard map', 'Only here', 'Clean the cache'].map((w) => all.indexOf(w))
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(all).not.toContain('In work')
    expect(all).not.toContain('Settings store')
    expect(html).toContain('href="https://p/acme/MKT"')
    expect(html).toContain('data-health="ok"')
    // the priority mark is the Tasks rows'
    expect(rowOf(html, 'Login fails')).toContain('data-priority="urgent"')
  })

  test('the Later heading offers "+ New for later" (SF-67), with no lists or goals as with them', () => {
    for (const html of [draw(), draw({ s: snap([task(1, 'Login fails')]), d: data({ view: { configured: false }, waits: {} }) })]) {
      expect(html.match(/data-plan-new/g)).toHaveLength(1)
      expect(text(html)).toContain('New for later')
    }
    expect(draw({ s: snap([task(1, 'Cart', { goal: 'Settings v2' })]) }).match(/data-plan-new/g)).toHaveLength(1)
  })

  test('a row whose Start would wait offers Queue, with the reason; the planner’s own blocker takes the button', () => {
    const html = draw()
    expect(rowOf(html, 'Keyboard map')).toContain('after MKT-1')
    expect(rowOf(html, 'Keyboard map')).toMatch(/data-act="start"[^>]*>Queue</)
    expect(rowOf(html, 'Login fails')).toMatch(/data-act="start"[^>]*>Start</)
    const held = draw({ d: data({ view: { ...view, issues: { ':/r/shop:SF-1': { after: ['OPS-9'] } } } }) })
    expect(rowOf(held, 'Login fails')).toContain('after OPS-9')
    expect(rowOf(held, 'Login fails')).not.toContain('data-act')
  })

  test('a long list shows 12, then “N more”; opened, all of it', () => {
    const list = Array.from({ length: 15 }, (_, i) => task(i + 1, `Thing ${i + 1}`))
    const d = data({ view: { configured: false }, waits: {} })
    const shut = draw({ s: snap(list), d })
    expect(text(shut)).toContain('3 more')
    expect(text(shut)).not.toContain('Thing 15')
    const open = text(draw({ s: snap(list), d, more: { later: true } }))
    expect(open).toContain('Thing 15')
    expect(open).toContain('Show less')
  })

  test('progress counts what was accepted this week, and a phone has no “open in Tasks”', () => {
    const list = [task(1, 'Shipped', { status: 'done', state: 'done', doneAt: now - 3600000 }), task(2, 'Waiting')]
    expect(text(draw({ s: snap(list) }))).toContain('1 done of 2')
    expect(draw({ s: snap(list) })).toContain('data-open-tasks')
    expect(draw({ s: snap(list), phone: true })).not.toContain('data-open-tasks')
  })

  test('a blocker done long ago, gone from the snapshot, holds nothing', () => {
    const d = data({ view: { ...view, issues: { ':/r/shop:SF-4': { after: ['MKT-9'] }, ':/r/shop:SF-1': { after: ['MKT-9'] } } }, done: [{ machine: null, folder: '/r/shop', ref: 'SF-9', issue: 'MKT-9' }] })
    expect(rowOf(draw({ d }), 'Login fails')).toContain('data-act="start"')
    expect(rowOf(draw({ d: { ...d, done: [] } }), 'Login fails')).toContain('after MKT-9')
  })

  test('a scheduled one says when it starts; a not-started one that needs you stays in Later', () => {
    const list = [task(1, 'Login fails', { state: 'needs', taskState: 'todo', ...linked('MKT-1') }),
      task(5, 'Nightly', { state: 'scheduled', status: 'scheduled', startsAt: now + 86400000, ...linked('MKT-5') })]
    const html = draw({ s: snap(list) })
    expect(text(html)).toMatch(/starts \w{3},? \d/)
    expect(rowOf(html, 'Login fails')).toContain('data-act="start"')
    expect(rowOf(html, 'Nightly')).not.toContain('data-act')
  })

  test('a row opened: its id, project, due date, last words, Show in Tasks and Open the issue', () => {
    const html = draw({ open: ':/r/shop#2', s: snap(tasks.map((t) => (t.id === 'SF-2' ? { ...t, lastWords: 'Writing the store' } : t))) })
    const open = text(rowOf(html, 'Keyboard map'))
    for (const said of ['SF-2 · shop', 'Writing the store', 'Show in Tasks', 'Open the issue']) expect(open).toContain(said)
    expect(html).toContain('href="https://p/acme/issue/MKT-2"')
    expect(count(html, 'data-details')).toBe(1)
    expect(text(draw({ open: ':/r/shop#1' }))).toContain('SF-1 · shop · due 31 Dec')
  })

  test('pressed: its words instead of the button, until the snapshot shows the change', () => {
    const html = draw({ busy: new Map([['SF-1', 'Starting…'], ['SF-2', 'Queueing…'], ['SF-4', 'Adding…']]) })
    expect(text(html)).toContain('Starting…')
    expect(text(html)).toContain('Adding…')
    expect(html).not.toContain('data-act=')
    const start = { kind: 'start', words: 'Starting…' } as const, add = { kind: 'add', words: 'Adding…' } as const
    expect([settled(start, tasks[0]), settled(start, { ...tasks[0], state: 'queued', taskState: 'queued' }), settled(start, undefined)]).toEqual([false, true, true])
    // Needs you with the list still To do: not started yet
    expect(settled(start, { ...tasks[0], state: 'needs', taskState: 'todo' })).toBe(false)
    expect([settled(add, tasks[3]), settled(add, { ...tasks[3], planPending: true }), settled(add, { ...tasks[3], ...linked('MKT-9') })]).toEqual([false, true, true])
  })

  test('the add on its way reads "adding…"', () => {
    const list = [task(4, 'Clean the cache', { planPending: true })]
    expect(text(draw({ s: snap(list) }))).toContain('adding…')
    expect(draw({ s: snap(list) })).not.toContain('data-act="add"')
  })

  test('the scope narrows rows, as the Tasks scope does', () => {
    const projects = JSON.stringify({ version: 1, projects: { a: { title: 'Project A', members: ['sp9'] } }, folders: { sp9: '/r/shop' } })
    const list = [...tasks, task(7, 'Another thing', { taskFolder: '/r/other', listName: 'other' })]
    const s = snap(list, { projects })
    const model = planModel(s, data(), '', { now })
    expect(model.scopes.length).toBeGreaterThan(1)
    const other = model.scopes.find((b) => b.label.includes('other'))!
    const narrowed = planModel(s, data(), other.key, { now })
    // a project that isn't mirrored: its To do, under Only here, with no Add to plan
    expect(Object.values(narrowed.rows!).flat().map((r) => [r.title, r.add])).toEqual([['Another thing', false]])
    expect(narrowed.groups).toBeNull()
    const own = model.scopes.find((b) => b.label === 'Project A')!
    expect(planModel(s, data(), own.key, { now }).rows!.plan.map((r) => r.title)).toEqual(['Login fails', 'Keyboard map'])
    // a scope gone from the tasks: everything again, never an empty screen
    expect(planModel(s, data(), 'p:gone', { now }).scope).toBe('')
  })

  test('no planner linked: progress, one Later list, and the footer says the plan is this list', () => {
    const html = draw({ d: data({ view: { configured: false } }) })
    const all = text(html)
    expect(all).toContain('No planner linked: the plan is this list.')
    expect(all).toContain('Progress')
    expect(all).toContain('Later')
    expect(all.indexOf('Login fails')).toBeLessThan(all.indexOf('Clean the cache'))
    for (const gone of ['From the plan', 'Only here', 'Open the board', 'Add to plan']) expect(all).not.toContain(gone)
  })

  test('reading, and a read that failed: its words, and the rows that can still be built', () => {
    expect(text(draw({ d: null }))).toContain('Reading the plan…')
    const all = text(draw({ d: data({ view: null, error: 'planner view: unknown command' }) }))
    expect(all).toContain('planner view: unknown command')
    expect(all).toContain('Login fails')
    expect(all).not.toContain('No planner linked')
    // the last view stays under the error
    expect(text(draw({ d: data({ error: 'timed out' }) }))).toContain('From the plan')
  })

  test('a phone: two lines a row, the button at the first one’s end; a back arrow', () => {
    const html = draw({ phone: true })
    const row = rowOf(html, 'Login fails')
    const [first, second] = [row.split('data-line="1"')[1].split('data-line="2"')[0], row.split('data-line="2"')[1]]
    expect(first).toContain('Login fails')
    expect(first).toContain('data-act="start"')
    expect(first).not.toContain('MKT-1')
    expect(text(second)).toContain('MKT-1')
    expect(text(second)).toContain('shop · due 31 Dec · from your colleague')
    expect(first).toContain('phone:h-11')
    expect(html).toContain('aria-label="Back"')
    expect(text(html)).not.toContain('P to open')
  })

  test('goals: Later is grouped under headings with progress, No goal last; none set, as before', () => {
    const list = [task(1, 'Login fails', { goal: 'Settings v2', priority: 'urgent', ...linked('MKT-1') }), task(2, 'Keyboard map', { goal: 'Chat' }),
      task(3, 'Clean the cache'), task(5, 'Done before', { goal: 'Chat', state: 'done', status: 'done', taskState: 'done' })]
    const s = snap(list)
    const html = draw({ s })
    const all = text(html)
    for (const said of ['Settings v2 4 of 9', 'Chat 1 of 2', 'No goal 1', 'Progress']) expect(all).toContain(said)
    expect(all).not.toContain('From the plan')
    expect(all).not.toContain('Only here')
    expect(all).not.toContain('Done before')
    const at = ['Settings v2', 'Login fails', 'Chat', 'Keyboard map', 'No goal', 'Clean the cache'].map((w) => all.lastIndexOf(w))
    expect(at).toEqual([...at].sort((a, b) => a - b))
    // opened: every task of the goal, and its page in the planner
    const withPage = data({ view: { ...view, goals: [{ ...view.goals[0], url: 'https://p/acme/MKT/initiatives/8', service: 'itsaplan' }] } })
    const open = draw({ s, d: withPage, goal: 'settings v2' })
    expect(open).toContain('href="https://p/acme/MKT/initiatives/8"')
    expect(text(open)).toContain('Open in itsaplan')
    expect(text(draw({ s, goal: 'chat' }))).toContain('1 done ›')
    expect(text(draw({ s, goal: 'chat', more: { 'd:chat': true } }))).toContain('Done before')
  })

  const rework = [task(30, 'Queue it', { goal: 'Tasks rework', status: 'work', state: 'working', taskState: 'queued' }),
    task(31, 'Build it', { goal: 'Tasks rework', status: 'work', state: 'working', taskState: 'running' }),
    task(32, 'Done it', { goal: 'Tasks rework', state: 'done', status: 'done', taskState: 'done' })]

  test('a goal with only at-work tasks is a row with a bar and counts; opened, At work, then Later and the done folded (SF-85)', () => {
    const s = snap(rework)
    const html = draw({ s, d: data({ view: { ...view, goals: [] } }) })
    const all = text(html)
    for (const said of ['Later', 'Tasks rework 1 of 3', '1 working · 1 queued']) expect(all).toContain(said)
    expect(html).toContain('data-bar')
    expect(all).not.toContain('Build it')
    const open = draw({ s, goal: 'tasks rework', d: data({ view: { ...view, goals: [] } }) })
    const t = text(open)
    expect(t).toContain('At work')
    expect(t.indexOf('Build it')).toBeLessThan(t.indexOf('Queue it'))
    expect(t).toContain('1 done ›')
    expect(t).not.toContain('Done it')
    expect(count(open, 'data-act="start"')).toBe(0)
    expect(text(draw({ s, goal: 'tasks rework', more: { 'd:tasks rework': true } }))).toContain('Done it')
    // a row opened: Show in Tasks
    expect(draw({ s, goal: 'tasks rework', open: ':/r/shop#31' })).toContain('data-show')
  })

  test('goals with nothing open fold into one line (SF-85)', () => {
    const s = snap([task(1, 'Old', { goal: 'Alpha', state: 'done', status: 'done', taskState: 'done' }), ...rework])
    expect(text(draw({ s }))).toContain('1 finished goal ›')
    expect(text(draw({ s }))).not.toContain('Alpha')
    expect(text(draw({ s, more: { finished: true } }))).toContain('Alpha')
  })

  test('a goal past its first five To do says how many more', () => {
    const list = Array.from({ length: 8 }, (_, i) => task(10 + i, `Step ${i}`, { goal: 'Chat' }))
    expect(text(draw({ s: snap(list) }))).toContain('3 more')
    expect(text(draw({ s: snap(list), more: { 'g:chat': true } }))).toContain('Show less')
  })

  test('a machine’s list is its own, named as the sidebar names it', () => {
    const s = snap([task(1, 'Far', { id: 'vm:SF-1', on: 'vm' })], { machines: [{ machine: 'vm', name: 'Test box' }] as any })
    expect(listsOf(s)).toMatchObject([{ machine: 'vm', on: 'Test box', folder: '/r/shop', prefix: 'SF', tasks: [{ id: 1, taskId: 'vm:SF-1' }] }])
  })

  test('a row’s end', () => {
    const row = (more: object) => ({ section: 'todo', after: [], held: false, own: false, wait: null, known: true, ahead: 0, colleague: false, pending: false, add: false, task: { taskId: 'x' }, ...more }) as any
    expect(endOf(row({ wait: '2 tasks are running (2 at once)', ahead: 2 }))).toEqual({ from: undefined, add: undefined, words: 'full · 2 ahead', button: 'Queue' })
    expect(endOf(row({ add: true, pending: true }))).toEqual({ from: undefined, add: 'adding', button: 'Start' })
  })
})

describe('the current space (SF-64)', () => {
  const place = (id: string, folder: string, name: string) => ({ id, folder, name, machine: 'mini' }) as any
  const places = [place('sp1', '/r/shop', 'shop'), place('sp2', '/r/docs', 'docs'), place('sp3', '/r/empty', 'empty')]
  const two = [...tasks, task(5, 'Write the guide', { id: 'DO-1', taskFolder: '/r/docs', listName: 'docs', place: 'sp2' })]
  const projects = JSON.stringify({ version: 1, folders: { sp1: '/r/shop' }, projects: { shop: { title: 'Project Shop', members: ['sp1'] } } })
  const s = snap(two, { places, projects })
  const at = (here: any, picked: string | null = null) => planModel(s, data(), picked, { now, place: here })

  test('its project, else its own line; with no tasks and no project, or no space, all', () => {
    expect(at(places[0]).scope).toBe('p:shop')
    expect(at(places[1]).scope).toBe('s:docs')
    expect(at(places[2]).scope).toBe('')
    expect(at(null).scope).toBe('')
    expect(at(places[1]).rows!.here.map((r) => r.title)).toEqual(['Write the guide'])
  })
  test('a pick holds over it, "All projects" too; the current one is still known', () => {
    expect(at(places[0], '')).toMatchObject({ scope: '', current: 'p:shop' })
    expect(at(places[0], 's:docs')).toMatchObject({ scope: 's:docs', current: 'p:shop' })
  })
  test('?plan=<key> holds over it while it names something; a gone one is the current space', () => {
    const linked = (key: string) => planModel(s, data(), null, { now, place: places[0], linked: key }).scope
    expect(linked('s:docs')).toBe('s:docs')
    expect(linked('p:gone')).toBe('p:shop')
  })
  test('a space folded into "No project" opens on that', () => {
    const lists = ['a', 'b', 'c', 'd', 'e']
    const many = lists.flatMap((n) => Array.from({ length: n === 'e' ? 1 : 3 }, (_, i) => task(i + 1, `${n} ${i}`, { id: `${n.toUpperCase()}-${i + 1}`, taskFolder: `/r/${n}`, listName: n })))
    const quiet = place('sp5', '/r/e', 'e')
    const elsewhere = JSON.stringify({ version: 1, projects: { shop: { title: 'Project Shop', members: ['sp9'] } } })
    expect(planModel(snap(many, { places: [quiet], projects: elsewhere }), data(), null, { now, place: quiet }).scope).toBe('none')
  })
  test('a second space in a folder is named as the list is, so it finds its tasks', () => {
    const twice = [...places, place('sp4', '/r/docs', 'docs two')]
    expect(planModel(snap(two, { places: twice, projects }), data(), null, { now, place: twice[3] }).scope).toBe('s:docs')
  })
})

describe('its address', () => {
  test('?plan=<scope key> names the scope and stays in the address; ?plan and ?plan=1 name none', () => {
    const read = (q: string) => screenOfUrl(q, true, () => 'chat')
    expect(read('?plan=p%3Ashop').planScope).toBe('p:shop')
    expect(read('?plan').planScope).toBe(null)
    expect(read('?plan=1').planScope).toBe(null)
    expect(urlOf({ ...screenOf({ place: 'sp1', task: null, tab: 'chat', sheet: null, viewer: null, plan: true, planScope: 'p:shop' } as any) }, false, '/')).toBe('/?place=sp1&plan=p%3Ashop')
  })
  test('closing forgets the linked scope', async () => {
    const { getState, openPlan, setUI } = await import('../../src/kernel.ts')
    const history = g.history as { back?: () => void }
    history.back ??= noop
    openPlan()
    setUI({ planScope: 'p:shop' })
    setUI({ plan: false })
    expect(getState().ui.planScope).toBe(null)
    await new Promise((r) => setTimeout(r, 650))
  })
  const at = { place: 'sp1', task: null, tab: 'chat', sheet: null, viewer: null, settings: null, search: false, drawer: false, photo: null, adding: false, archived: null, plan: true } as any
  test('?plan opens it, is written while open, and a task wins over it', () => {
    expect(screenOfUrl('?place=sp1&plan', true, () => 'chat').plan).toBe(true)
    expect(screenOfUrl('?plan&task=SF-1', true, () => 'chat').plan).toBe(false)
    expect(urlOf(screenOf(at), false, '/')).toBe('/?place=sp1&plan=1')
  })
  test('opening it is a step, so Back closes it', () => {
    const before = screenOf({ ...at, plan: false })
    expect(decide({ shep: 1, key: stepKey(before), prev: null, screen: before }, at)).toBe('push')
    expect(decide({ shep: 1, key: stepKey(at), prev: stepKey(before), screen: at }, before)).toBe('back')
  })
})

describe('what the screen covers', () => {
  test('a terminal under it takes no keys', async () => {
    const { keysTerm } = await import('../terminal/shown.ts')
    expect(keysTerm({ term: 'c:vm:shop', plan: true })).toBe(null)
    expect(keysTerm({ term: 't:t6', plan: true })).toBe(null)
    expect(keysTerm({ term: 't:t6', plan: false })).toBe('t:t6')
  })
  test('going to the space already shown closes it', async () => {
    const { getState, goPlace, openPlan } = await import('../../src/kernel.ts')
    const history = g.history as { back?: () => void } // closing is a step back in the browser
    history.back ??= noop
    openPlan()
    expect(getState().ui.plan).toBe(true)
    goPlace(getState().ui.place)
    expect(getState().ui.plan).toBe(false)
    await new Promise((r) => setTimeout(r, 650)) // the history's fallback write, before this page is taken away
  })
})

describe('Add to plan (SF-324)', () => {
  const card = (visibility: 'public' | 'private' | 'unknown', more = {}) => ({ ref: 'SF-4', title: 'Clean the cache', text: 'Old pages stay <b>.', redacted: false,
    shown: { place: { service: 'GitHub', project: 'shop', name: 'mira/shop-site', visibility, account: 'mira-shop' }, labels: ['bug'], priority: 'none', goal: '', ...more } })
  const view = (c: ReturnType<typeof card> | null, more = {}) => renderToStaticMarkup(<SendView row={{ ref: 'SF-4', title: 'Clean the cache' } as never} card={c}
    words={{ title: c?.title ?? '', text: c?.text ?? '' }} why="" error="" busy={false} onWords={noop} onSend={noop} onCancel={noop} {...more} />)

  test('a public place: who reads it, where, as whom, the words in fields, what goes and what stays', () => {
    const html = view(card('public'))
    for (const said of ['This will be public', 'Anyone on the internet will see this', 'mira/shop-site · GitHub · as mira-shop', 'Labels: bug', 'Stays here', 'Publish', 'Cancel']) expect(text(html)).toContain(said)
    expect(text(html)).toContain("The task's brief")
    expect(html).toContain('value="Clean the cache"')
    expect(html).toContain('Old pages stay &lt;b&gt;.')
    expect(html).toContain('data-send-place="public"')
  })
  test('unknown counts as public; private is calm', () => {
    expect(text(view(card('unknown')))).toContain('treat it as public')
    const calm = view(card('private', { priority: 'high', goal: 'Checkout' }))
    for (const said of ['Only people let into this project can read it', 'Priority: High', 'Goal: Checkout']) expect(text(calm)).toContain(said)
    expect(text(calm)).not.toContain('Publish')
  })
  test('nothing can be sent before the words are read; a change and a refusal are said', () => {
    expect(view(null)).not.toContain('data-send-go')
    expect(text(view(null))).toContain('Reading what would be sent…')
    expect(text(view(null, { error: 'vm is offline' }))).toContain('vm is offline')
    expect(text(view(card('public'), { why: 'Read it again.' }))).toContain('Read it again.')
    expect(view(card('public'), { busy: true })).toMatch(/<button[^>]*disabled[^>]*>Publish/)
  })
  test('it takes the rows’ place in the Plan, and Back is back to them', () => {
    const model = planModel(snap(), data(), '', { now })
    const html = renderToStaticMarkup(<PlanFrame model={model} phone open={null} now={now} busy={new Map()} scope={<i>scope</i>} more={{}} sending={<b>the card</b>} onBack={noop}
      onClose={noop} onOpen={noop} onStart={noop} onAdd={noop} onRead={noop} onShow={noop} onTasks={noop} onMore={noop} onGoal={noop} onNew={noop} />)
    expect(text(html)).toContain('the card')
    for (const gone of ['Login fails', 'scope', 'Open the board']) expect(text(html)).not.toContain(gone)
  })
})

describe("an outsider's card (SF-325)", () => {
  const from = (read: string) => ({ outsider: { who: 'mira-k', read } }) as Partial<Task>
  const name = 'mira-k (outsider): “Login page is slow”'
  const rowWith = (more: Partial<Task>) => rowOf(draw({ s: snap([task(1, name, { ...linked('#4'), ...more })]) }), 'Login page is slow')

  test('unread or changed it offers Read in place of Start, also when it has a time; read, Start', () => {
    for (const more of [from('no'), { ...from('no'), status: 'scheduled', state: 'scheduled', taskState: 'scheduled' } as Partial<Task>]) {
      expect(rowWith(more)).toContain('data-act="read"')
      expect(text(rowWith(more))).not.toContain('Start')
    }
    expect(text(rowWith(from('changed')))).toContain('changed since you read it')
    expect(rowWith(from('yes'))).not.toContain('data-act="read"')
    expect(text(rowWith(from('yes')))).toContain('Start')
  })

  const card = (more = {}) => ({ ref: 'SF-1', who: 'mira-k', known: true, key: '#4', url: 'https://p/4', rev: 'r1', read: 'no', title: [{ kind: 'text', text: 'Login page is slow' }],
    text: [{ kind: 'text', text: 'See [the log](https://p/log) <b>now</b>\n' }, { kind: 'hidden', text: '<!-- a note -->' }], left_out: '', hidden: 1, changes: null, read_at: null, todo: '', ...more }) as never
  const view = (c: never | null, more = {}) => renderToStaticMarkup(<ReadView row={{ ref: 'SF-1', title: name } as never} card={c} todo="" error="" busy={false}
    onTodo={noop} onConfirm={noop} onCancel={noop} {...more} />)

  test('the whole text as plain words, with what its page hides marked', () => {
    const html = view(card())
    for (const said of ['mira-k is an outsider', '1 hidden or invisible part', 'What to do, in your own words', 'Confirm starts nothing']) expect(text(html)).toContain(said)
    expect(html).toContain('See [the log](https://p/log) &lt;b&gt;now&lt;/b&gt;')
    expect(html).toMatch(/<mark data-hidden="hidden"[^>]*>&lt;!-- a note --&gt;<\/mark>/)
    for (const gone of ['<a ', '<b>', '<img', 'data-read-changes']) expect(html).not.toContain(gone)
  })
  test('a change is shown beside the whole text; a refusal is said; nothing to confirm before it is read', () => {
    const html = view(card({ read: 'changed', again: 'It changed while you read it.', changes: [{ kind: 'gone', pieces: [{ kind: 'text', text: 'old line' }] }, { kind: 'new', pieces: [{ kind: 'text', text: 'new line' }] }] }))
    for (const said of ['read it again', 'It changed while you read it.', 'old line', 'new line', 'What changed since you read it']) expect(text(html)).toContain(said)
    expect(view(null)).not.toContain('data-read-go')
    expect(text(view(null, { error: 'vm is offline' }))).toContain('vm is offline')
    expect(view(card(), { busy: true })).toMatch(/<button[^>]*disabled[^>]*>Confirm/)
  })
})

describe('Bring in issues… (SF-326)', () => {
  const at = { project: 'mira/shop-site', name: 'mira/shop-site', service: 'github', machine: null }
  const hub = { ...view, projects: [{ ...at, folder: '/r/shop', machine: '', board: 'https://g/i', picks: true, reads_only: true }] }
  const issue = (n: number, words: string, who: string, outsider = false, known = false) => ({ key: `#${n}`, words, who, outsider, known, column: 'Backlog', url: `https://g/i/${n}`, created: n })
  const list = { project: at.project, issues: [issue(12, 'Dark <b>mode</b>', 'lee', true, true), issue(9, 'Cart totals', 'mira')], cut: [], notes: ['It is archived.'] }
  const pick = (more = {}) => renderToStaticMarkup(<BringView from={[at]} at={at} list={list} picked={new Set()} q="" failed={[]} error="" busy={false}
    onFrom={noop} onFind={noop} onPick={noop} onBring={noop} onCancel={noop} {...more} />)

  test('the button is there only with such a project in the scope', () => {
    const screen = (v: unknown) => renderToStaticMarkup(<PlanFrame model={planModel(snap(), data({ view: v as never }), '', { now })} phone={false} open={null} now={now} busy={new Map()} scope={null}
      more={{}} onClose={noop} onOpen={noop} onStart={noop} onAdd={noop} onRead={noop} onShow={noop} onTasks={noop} onMore={noop} onGoal={noop} onNew={noop} onBring={noop} />)
    expect(screen(hub)).toContain('data-plan-bring-open')
    expect(screen(hub)).not.toContain('Add to plan')
    expect(screen(view)).not.toContain('data-plan-bring-open')
  })

  test('each issue has its author; an outsider’s is marked, and its title is plain words', () => {
    const html = pick({ picked: new Set(['#12']) })
    for (const said of ['mira/shop-site · github', '#12', 'lee · outsider', 'Cart totals', 'Bring in 1', 'It is archived.', 'It is by an outsider: you read it before it can start.']) expect(text(html)).toContain(said)
    expect(html).toContain('Dark &lt;b&gt;mode&lt;/b&gt;')
    expect([count(html, 'data-by="warn"'), count(html, 'data-by="plain"')]).toEqual([1, 1])
  })

  test('nothing picked: nothing to press; an error and what couldn’t come in are said', () => {
    expect(pick()).toMatch(/data-bring-go[^>]*disabled/)
    expect(text(pick({ list: null, error: 'GitHub doesn&#x27;t answer.' }))).toContain('GitHub doesn')
    expect(text(pick({ failed: ['#9 is closed.'] }))).toContain('Not brought in: #9 is closed.')
    expect(text(pick({ q: 'zzz' }))).toContain('No issue with these words.')
  })

  test('an issue that moved shows its new address', () => {
    const gone = { text: '#1 was moved to mira/other#1.', url: 'https://g/other/1', key: 'mira/other#1' }
    const html = draw({ open: ':/r/shop#1', d: data({ view: { ...view, issues: { ':/r/shop:SF-1': { after: [], gone } } } }) })
    expect(html).toContain('href="https://g/other/1"')
    expect(text(html)).toContain('#1 was moved to mira/other#1.')
    expect(html).not.toContain('data-issue')
  })
})
