// The Tasks panel's calm line and one done count (SF-47), the web's side of the window's (service/tasks-waits.test.ts).
import { afterAll, describe, expect, test } from 'bun:test'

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
const { renderToStaticMarkup } = await import('react-dom/server')
const { scopeNow, rowGoal, goalsOn, GoalEnd, phoneLines, buckets, Calm, DoneLine, entryOf, HeldGlyph, isHeld, lineShows, nextLine, PlanButton, phoneRest, planCount, headerPlanCount, Summary, ListWarnings } = await import('./panel.tsx')
const { filteredGroups, getState, setUI, shownGroups } = await import('@client/kernel.ts')
const { BoardCard, WordsCard, answerOf, answersInPlace } = await import('./words.tsx')
const { BriefText } = await import('./brief.tsx')
const { namedPath, readLink } = await import('@core/file-links.js')
const text = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/<[^>]*>/g, '')

test('a Brief link uses its task’s remote machine and checkout, even without a worker chat', () => {
  const task = { id: 'vm-demo:SHOP-1', on: 'vm-demo', taskFolder: '/repo/shop', worktreeFolder: '/worktrees/shop-1' }
  const message = '[Source](src/main.rs:12)'
  const props = BriefText({ text: message, task: task as never }).props
  expect(props.text).toBe(message)
  expect(props.source).toEqual({ machine: 'vm-demo', folder: '/worktrees/shop-1' })
  const link = readLink('src/main.rs:12')
  expect(link?.kind === 'file' && namedPath(link.path, props.source.folder)).toBe('/worktrees/shop-1/src/main.rs')
  const unstarted = BriefText({ text: message, task: { ...task, worktreeFolder: undefined } as never }).props
  expect(unstarted.source.folder).toBe('/repo/shop')
})

// SF-136: a damaged or lost task list is said on top of the panel
test('lists that can not be read are said, nothing when all can', () => {
  expect(renderToStaticMarkup(<ListWarnings warnings={undefined} />)).toBe('')
  const said = renderToStaticMarkup(<ListWarnings warnings={['The task list a.json is damaged', 'vm: The task list b.json is lost']} />)
  expect(said).toContain('role="alert"')
  expect(said).toContain('a.json is damaged')
  expect(said).toContain('vm: The task list b.json is lost')
})

describe('nothing waits', () => {
  test('one dim line, no dot, with the last answer on it only when known', () => {
    const quiet = renderToStaticMarkup(<Calm at={0} />)
    expect(text(<Calm at={0} />)).toBe('Nothing waits on you')
    expect(text(<Calm at={Date.now() - 12 * 60000} />)).toBe('Nothing waits on you · last answer 12 m ago')
    // no status dot, the empty icon column stays, the line is dim
    expect(quiet).not.toMatch(/data-s=|bg-ready|bg-done/)
    expect(quiet).toContain('w-3.5')
    expect(quiet).toContain('text-fg3')
    expect(quiet).not.toContain('text-fg"')
  })
})

// the header's Plan button (SF-57), the window's same cases (service/tasks-waits.test.ts)
describe('the Plan button', () => {
  const task = (id: string, status: string, over: object = {}) => ({ id, status, name: id, planIssue: { key: id, url: 'u' }, ...over })
  const plan = [
    task('T-20', 'todo'), task('T-21', 'todo'), task('T-22', 'scheduled'), task('T-23', 'todo', { after: ['T-20'] }),
    task('T-24', 'work'), task('T-25', 'queued'), task('T-26', 'done'), task('T-27', 'todo', { planIssue: undefined }),
    task('T-28', 'need', { taskState: 'queued' }), task('T-29', 'todo', { archived: 1 }),
  ] as never[]
  test('counts the To do tasks, linked to the plan or not: none scheduled, none archived', () => {
    // T-20, T-21, T-23 (held: still To do), T-27 (not in the plan)
    expect(planCount(plan)).toBe(4)
    // a noted one is Needs you here, its list's own state still To do
    expect(planCount([...plan, task('T-30', 'need', { taskState: 'todo' }) as never])).toBe(5)
    expect(planCount([task('T-1', 'scheduled') as never])).toBe(0)
  })
  test('the header counts over its scope and Only this space, and a project view has no button', () => {
    const at = (id: string, place: string) => ({ ...(task(id, 'todo') as object), place })
    const snap = { tasks: [at('A-1', 'sp1'), at('A-2', 'sp1'), at('B-1', 'sp2')], places: [{ id: 'sp1', machine: 'm' }, { id: 'sp2', machine: 'n' }] } as never
    const all = { scope: '', has: () => true }
    expect(headerPlanCount(snap, [], all)).toBe(3)
    // Only this space, and a machine's chip
    expect(headerPlanCount(snap, ['sp1'], all)).toBe(2)
    expect(headerPlanCount(snap, ['m:n'], all)).toBe(1)
    expect(headerPlanCount(snap, [], { scope: '', has: (t) => t.id !== 'A-1' })).toBe(2)
    expect(headerPlanCount(snap, [], { scope: 'p:a', has: () => true })).toBeNull()
  })
  test('the word and the number: none at 0', () => {
    expect(text(<PlanButton count={3} open={false} />)).toBe('Plan3')
    expect(text(<PlanButton count={0} open={false} />)).toBe('Plan')
  })
  test('lit while the Plan screen is open; a click opens it, the next closes it', () => {
    const closed = renderToStaticMarkup(<PlanButton count={0} open={false} />)
    const lit = renderToStaticMarkup(<PlanButton count={0} open />)
    expect(closed).toContain('aria-pressed="false"')
    expect(closed).not.toContain('bg-sel')
    expect(lit).toContain('aria-pressed="true"')
    expect(lit).toContain('bg-sel')
    expect(lit).toContain('aria-label="Plan · P"')
    expect(renderToStaticMarkup(<PlanButton count={3} open={false} />)).toContain('aria-label="Plan · P, 3 to do"')
    // 44 px on a phone
    expect(lit).toContain('phone:h-11')
    const click = (open: boolean) => (PlanButton({ count: 0, open }) as React.ReactElement<{ onClick: () => void }>).props.onClick()
    setUI({ plan: false })
    click(false)
    expect(getState().ui.plan).toBe(true)
    click(true)
    expect(getState().ui.plan).toBe(false)
  })
})

describe('one done count', () => {
  const line = (total: number, today: number) => text(<DoneLine total={total} today={today} onClick={noop} />)
  test('the done line says it: some today, none today, all today', () => {
    expect(line(106, 3)).toBe('Done · 3 today · 106 in all')
    expect(line(106, 0)).toBe('Done · 106')
    expect(line(3, 3)).toBe('Done · 3 today')
  })
  const e = (over: object) => ({ id: ':T-1', list: ':/a', space: 'sp1', folder: '/a', name: 'a', state: 'todo', ...over })
  test('the dim line says it only while the rest is folded', () => {
    const rest = [e({ state: 'queued' }), e({ state: 'done' })]
    expect(nextLine(rest, [['Done', 3]], { done: 3 })).toBe('Next 1 · 3 done today')
    expect(nextLine(rest, [['Done', 3]], { done: 3, open: true })).toBe('Next 1')
  })
  test("the phone's line the same way", () => {
    const parts: [string, number][] = [['Working', 2], ['Queued', 1]]
    expect(phoneRest(parts, 106, 3, false)).toBe('Working 2 · Queued 1 · 3 done today')
    expect(phoneRest(parts, 106, 0, false)).toBe('Working 2 · Queued 1 · Done 106')
    expect(phoneRest(parts, 106, 3, true)).toBe('Working 2 · Queued 1')
    expect(phoneRest([], 106, 3, true)).toBe('Show less')
    // folded with nothing to count (the one working task pinned): no words, never "Show less"
    expect(phoneRest([['Working', 0]], 0, 0, false)).toBe('')
  })
})

// SF-59: Tasks shows now and next; To do is Plan's (the window's same cases, service/tasks-waits.test.ts)
describe('now and next, no To do', () => {
  const place = { id: 'p:vm:a', name: 'a', machine: 'vm', level: 2, chat: 'c:a', tabs: [] }
  const task = (n: number, status: string, over: object = {}) => ({ id: `vm:A-${n}`, name: `t${n}`, status, place: place.id, on: 'vm', listName: 'a', age: '', created: '', at: n, ...over })
  const tasks = [task(1, 'work'), task(2, 'queued', { after: ['vm:A-1'] }), task(3, 'scheduled'), task(4, 'todo'), task(5, 'todo', { pinned: true }), task(6, 'done', { doneAt: 1 })]
  const snap = { host: 'vm', machines: [{ machine: 'vm', name: 'vm', id: 'm:vm' }], places: [place], tasks, needs: [], alerts: [], automations: {}, last: {}, read: {}, settings: [], artifacts: [], asks: {} } as never
  const list = { key: '*', search: '*', chips: [] as string[], level: 0 as const }
  const shown = (by: 'status' | 'place') => shownGroups(snap, list, { groups: by, allDone: [], shut: [] })
  const ids = (gs: { key: string; tasks: { id: string }[] }[]) => gs.map((g) => [g.key, g.tasks.map((t) => t.id)])

  test('no To do in any group but Pinned, by status and by place; the counts leave it out', () => {
    for (const by of ['status', 'place'] as const) {
      const gs = shown(by)
      expect(gs.flatMap((g) => g.tasks.map((t) => t.id))).not.toContain('vm:A-4')
      expect(gs.find((g) => g.key === 'pinned')?.tasks.map((t) => t.id)).toEqual(['vm:A-5'])
      expect(gs.some((g) => g.key === 'todo' || g.key === 'later')).toBe(false)
    }
    expect(shown('place').find((g) => g.key === 'p:vm:a')?.count).toBe(3)
    // a shut group's count leaves it out too
    expect(shownGroups(snap, list, { groups: 'place', allDone: [], shut: ['*|p:vm:a'] }).find((g) => g.key === 'p:vm:a')?.count).toBe(3)
  })
  test('search finds them last, under Later · in Plan, after the archived; no words, no heading', () => {
    const withOld = { ...(snap as object), tasks: [...tasks, task(7, 'done', { archived: 5 })] } as never
    const gs = filteredGroups(withOld, list, 't', { groups: 'status' })
    expect(ids(gs).at(-1)).toEqual(['later', ['vm:A-4']])
    expect(gs.at(-1)?.label).toBe('Later · in Plan')
    expect(gs.at(-2)?.key).toBe('archived')
    expect(filteredGroups(snap, list, 't4', { groups: 'place' }).map((g) => g.key)).toEqual(['later'])
    expect(filteredGroups(snap, list, 'nothing', { groups: 'status' })).toEqual([])
  })
  test('a held queued row has the lock, a free or working one its own mark', () => {
    expect(renderToStaticMarkup(<HeldGlyph t={tasks[1] as never} />)).toContain('data-held')
    expect(HeldGlyph({ t: tasks[0] as never })).toBeNull()
    expect(isHeld(tasks[1] as never)).toBe(true)
    expect(isHeld(task(9, 'queued') as never)).toBe(false)
    expect(isHeld(task(9, 'scheduled', { after: ['vm:A-1'] }) as never)).toBe(false)
  })
})

// the card of a reply, question or review row (SF-61): the window's same cases (service/tasks-waits.test.ts)
describe('the words card', () => {
  type Props = Parameters<typeof WordsCard>[0]
  const card = (over: Partial<Props> = {}): Props => ({ taskRef: 'SF-56', kind: 'reply', wait: {}, text: '', onText: noop, onSend: noop, onRound: noop, onOpen: noop, ...over })
  const html = (p: Props) => renderToStaticMarkup(<WordsCard {...p} />)
  const words = (p: Props) => html(p).replace(/<[^>]*>/g, ' ')
  // the card calls no hooks: its element tree is read, and a button's click run
  const find = (node: unknown, match: (props: Record<string, any>) => boolean): Record<string, any> | null => {
    if (Array.isArray(node)) return node.reduce((got, n) => got ?? find(n, match), null)
    const props = (node as { props?: Record<string, any> } | null)?.props
    return props ? (match(props) ? props : find(props.children, match)) : null
  }
  const review = card({ kind: 'review', wait: { want: 'review-more', rounds: { used: 3, of: 3 }, findings: '1 Major: the cache is never cleared', text: 'One more round?' } })

  test('out of review rounds: the rounds used, the findings, the words and One more round', () => {
    const seen = words(review)
    for (const part of ['SF-56 used all its review rounds (3).', 'Last round: 1 Major: the cache is never cleared', 'One more round?', 'One more round', 'Open chat', 'Send', 'ready needs a reviewed final commit']) expect(seen).toContain(part)
    expect(seen).not.toContain('It waits for your reply.')
    expect(words(card())).not.toContain('One more round')
  })
  test('a review card: a yes adds the round, anything else is sent with the rule, any other card sends as typed (SF-75)', () => {
    const ask = { want: 'review-more' }
    expect(answerOf('review', 'Yes, one more', null, ask)).toEqual({ round: true })
    expect(answerOf('review', 'yes', null, {})).toEqual({ send: 'yes' }) // a plain question while out of rounds: not a round
    expect(answerOf('review', 'Use the second endpoint', null, {})).toEqual({ send: 'Use the second endpoint' })
    const no = answerOf('review', 'no, ready as it is', null, ask) as { send: string }
    expect(no.send.startsWith('no, ready as it is')).toBe(true)
    expect(no.send).toContain('ready still refuses a final commit nobody reviewed')
    expect(answerOf('review', 'Yes, add one more round (no new Majors)', 'Yes, add one more round (no new Majors)', ask)).toEqual({ round: true })
    expect(answerOf('question', 'yes', null)).toEqual({ send: 'yes' })
  })
  test('a phone answers a review round in the card, as the board does; other cards in the chat (SF-75)', () => {
    expect(answersInPlace(true, 'review')).toBe(true)
    expect(answersInPlace(true, 'board')).toBe(true)
    expect(answersInPlace(true, 'question')).toBe(false)
    expect(answersInPlace(false, 'question')).toBe(true)
  })
  test("a question that asks into the task's browser has Open browser (SF-291)", () => {
    expect(words(card({ wait: { text: 'Please sign in.' }, onBrowser: noop }))).not.toContain('Open browser')
    let opened = 0
    const p = card({ wait: { text: 'Please sign in.', browser: true }, onBrowser: () => { opened++ } })
    find(WordsCard(p), (x) => x.children === 'Open browser')!.onClick()
    expect(opened).toBe(1)
  })
  test('One more round calls its own action', () => {
    let rounds = 0
    find(WordsCard({ ...review, onRound: () => { rounds++ } }), (p) => p.children === 'One more round')!.onClick()
    expect(rounds).toBe(1)
  })
  test('the suggested answer is a chip that sends exactly those words', () => {
    const sent: string[] = []
    const p = card({ kind: 'question', wait: { text: 'Keep it?', suggest: 'Yes, keep it', source: 'to the Assistant' }, onSend: (w) => sent.push(w) })
    expect(words(p)).toContain('Send &quot;Yes, keep it&quot;')
    expect(words(p)).toContain('Sent to the Assistant')
    find(WordsCard(p), (x) => x['data-suggest'])!.onClick()
    expect(sent).toEqual(['Yes, keep it'])
  })
  test('a wait card passes links and the originating chat to the common renderer', () => {
    const message = '[Guide](docs/guide.md)'
    const props = find(WordsCard(card({ chat: 'vm-demo:SHOP-1/worker', wait: { text: message } })), (x) => x['data-ask-text'] !== undefined)!
    expect(props.children.props).toMatchObject({ text: message, chat: 'vm-demo:SHOP-1/worker' })
  })
  test('the words fall back: the waiting text, the row\'s words, the generic line only when nothing is known', () => {
    expect(words(card({ wait: { text: 'Which form?' }, said: 'row words' }))).toContain('Which form?')
    expect(words(card({ wait: {}, said: 'Needs one more review round' }))).toContain('Needs one more review round')
    expect(words(card({ wait: null }))).toContain('It waits for your reply.')
    expect(words(card({ wait: undefined }))).toContain('Reading what it said')
  })
})

// the card of a board row (SF-66), the window's in the web's
describe('the board card', () => {
  type Props = Parameters<typeof BoardCard>[0]
  const card = (over: Partial<Props> = {}): Props => ({ taskRef: 'SF-7', ask: { kind: 'accept', text: 'Accept from the planner?' }, text: '', onText: noop, onYes: noop, onNo: noop, onPick: noop, onOpen: noop, ...over })
  const words = (p: Props) => renderToStaticMarkup(<BoardCard {...p} />).replace(/<[^>]*>/g, ' ')

  test('the board card passes a linked question and its chat to the renderer', () => {
    const message = '[Guide](docs/guide.md)'
    const el = BoardCard(card({ chat: 'vm-demo:SHOP-1/worker', ask: { kind: 'accept', text: message } }))
    const content = el.props.children[0].props.children.props
    expect(content).toMatchObject({ text: message, chat: 'vm-demo:SHOP-1/worker' })
  })
  test('an accept offers Accept and Keep in review; a send-back a box and Send back', () => {
    for (const part of ['Accept from the planner?', 'Accept', 'Keep in review']) expect(words(card())).toContain(part)
    const back = renderToStaticMarkup(<BoardCard {...card({ ask: { kind: 'sendback', text: 'Say what to change.' } })} />)
    expect(back).toContain('What to change')
    expect(back).toContain('Send back')
  })
  test('a closed issue brings its own answers, the main one last, and no yes or no beside them', () => {
    const choices = [{ id: 'go', label: 'Keep working' }, { id: 'open', label: 'Open the issue again' }, { id: 'cancel', label: 'Cancel task' }]
    const html = words(card({ ask: { kind: 'closed', text: '#12 was closed on GitHub by hand.', choices } }))
    expect(html.replace(/\s+/g, ' ').trim()).toBe('#12 was closed on GitHub by hand. Open chat Cancel task Open the issue again Keep working')
  })
})

// SF-70: a summary line for every space or project with work under way
describe('the summary', () => {
  const task = (id: string, status: string, over: object = {}) => ({ id, status, name: id, on: 'mm', listName: 'Apricot', ...over }) as never
  const lines = (...tasks: never[]) => buckets(tasks.map(entryOf), '', {}).filter(lineShows)
  const words = (...tasks: never[]) => {
    const found = lines(...tasks)
    return found.length ? renderToStaticMarkup(<Summary lines={found} more="" open={false} onLine={() => {}} onAdd={() => {}} onMore={() => {}} />) : ''
  }
  test('a ready one in checks: its line, though it reads Working, and no 0/3', () => {
    const html = words(task('APR-409', 'work', { taskState: 'ready', readyIn: 'checks', slots: 3 }))
    expect(html).toContain('1 in checks')
    expect(html).not.toContain('0/3')
    expect(html).toContain('class="dot merging"')
  })
  test('each line has a "+" that adds a task in that project (SF-67)', () => {
    const html = words(task('A-1', 'queued'), task('B-1', 'queued', { listName: 'Shop', on: 'vm' }))
    expect(html).toContain('aria-label="New task in Apricot"')
    expect(html).toContain('aria-label="New task in Shop"')
    expect(html.match(/data-line-add/g)).toHaveLength(2)
  })
  test('merging, ready and queued; a queued one noted in Needs you is still queued', () => {
    expect(words(task('A-1', 'work', { taskState: 'ready', readyIn: 'merging' }))).toContain('1 merging')
    expect(words(task('A-2', 'ready'))).toContain('1 ready')
    expect(words(task('A-3', 'queued'))).toContain('Next 1')
    expect(words(task('A-4', 'need', { taskState: 'queued' }))).toContain('Next 1')
  })
  test('the phone lists the same: each space with work under way, only those', () => {
    expect(phoneLines([task('A-7', 'work', { taskState: 'ready', readyIn: 'checks' }), task('B-1', 'todo', { listName: 'Etl' })], (t) => t.listName!)).toEqual([['Apricot', '1 in checks']])
  })
  test('To do and done alone: none', () => {
    expect(words(task('A-5', 'todo'), task('A-6', 'done'))).toBe('')
  })
})

// goals (SF-62): the window's same cases (service/tasks-goals.test.ts)
describe('goals', () => {
  const task = (n: number, over: object = {}) => ({ id: `SF-${n}`, name: `task ${n}`, on: 'h', taskFolder: '/w/shop', listName: 'shop', space: 'sp1', status: 'queued', state: 'queued', ...over })
  const view = { projects: [{ project: 'MKT', folder: '/w/shop', machine: '' }], here: '',
    goals: [{ project: 'MKT', folder: '/w/shop', machine: '', title: 'Plan section', url: 'https://p/initiatives/10', service: 'itsaplan', status: 'active', done: 0, total: 0 }] }
  const snap = (over: object = {}) => ({ host: 'h', machines: [], places: [], planGoals: { view, via: null },
    tasks: [task(1, { goal: 'Chat improvements' }), task(2, { goal: 'A very long goal name for the tag' }), task(3)], ...over }) as never
  test('a row is tagged while goals show; the tag is cut at 18 characters', () => {
    const s = snap() as any
    expect(s.tasks.map((t: never) => rowGoal(s, t))).toEqual(['Chat improvements', 'A very long goal…', ''])
    expect(goalsOn(snap({ tasks: [task(3)] }) as never)).toBe(false)
  })
  test("a project's goals, with the planner's empty one; a picked goal narrows the scope to its tasks", () => {
    const s = snap() as any
    const all = scopeNow(s, '')
    expect(all.goals.map((g) => [g.name, g.open, g.total]).sort()).toEqual([['A very long goal name for the tag', 1, 1], ['Chat improvements', 1, 1], ['Plan section', 0, 0]])
    const bucket = all.goals[0].bucket
    const chat = scopeNow(s, `${bucket}::goal::chat improvements`)
    expect(s.tasks.filter(chat.has).map((t: { id: string }) => t.id)).toEqual(['SF-1'])
    expect([chat.scope, chat.goalOf?.name, chat.hasAt('sp1', 'shop')]).toEqual([bucket, 'Chat improvements', false])
    // gone since it was picked: the project
    expect(scopeNow(s, `${bucket}::goal::nope`).goal).toBe('')
  })
  test('a goal counts its finished tasks the snapshot no longer keeps, and goals show for them', () => {
    const old = { machine: null, folder: '/w/shop', ref: 'SF-9', goal: 'Old theme', space: 'sp1', title: 'long done' }
    const s = snap({ planGoals: { view, via: null, done: [old, { ...old, ref: 'SF-8', goal: 'Chat improvements' }] } }) as any
    const counts = new Map(scopeNow(s, '').goals.map((g) => [g.name, [g.done, g.total]]))
    expect(counts.get('Chat improvements')).toEqual([1, 2])
    expect(counts.get('Old theme')).toEqual([1, 1])
    expect(goalsOn(snap({ tasks: [task(3)], planGoals: { view: null, via: null, done: [old] } }) as never)).toBe(true)
  })
  test('a goal with no tasks says so and links to its page', () => {
    const g = scopeNow(snap() as never, '').goals.find((x) => x.name === 'Plan section')!
    const out = renderToStaticMarkup(<GoalEnd goal={g} empty />)
    expect(out).toContain('No tasks yet')
    expect(out).toContain('href="https://p/initiatives/10"')
    expect(out).toContain('Open in itsaplan')
  })
})
