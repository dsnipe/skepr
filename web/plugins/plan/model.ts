// The Plan screen's rows: core/plan-view.js's, as the window's Plan (mods/plan) builds them, from the snapshot's tasks
// (their state as the Tasks panel has it), what a Start would wait for and `herdr-task planner view` as the service read
// them. Pure.
import { boardUrl, linkHealth, picksOf, planRows } from '@core/plan-view.js'
import { colourHex } from '../../../lib/project-colour.js'
import { machineName, type Place, type PlanData, type Snapshot, type Task } from '@shared/types.ts'
import { bucketOf, buckets, currentScope, entryOf, scopeOf, type Bucket } from '../tasks/panel.tsx'

export type PlanList = { machine: string | null; /** the machine's name, as the sidebar says it */ on: string | null; folder: string; prefix: string; name: string; tasks: Record<string, unknown>[] }
export type Row = {
  id: string; list: PlanList; ref: string; title: string; label: string; url: string | null; priority: Task['priority'] | null
  due: string | null; after: string[]; held: boolean; own: boolean; wait: string | null; known: boolean; ahead: number
  outsider: Task['outsider'] | null; colleague: boolean; pending: boolean; add: boolean; bucket: string; section: string
  /** its issue isn't where it was: the words, and its new address ("" where nobody can tell) */
  gone?: { text: string; url: string; key: string } | null
  /** the snapshot's task behind it */
  task: { taskId: string; scheduled_for?: number; words?: string }
}
/** a goal's heading in Later (core/plan-view.js groups); key "": No goal. rows: its To do; all: every task of it */
export type Counts = { done: number; working: number; ready: number; queued: number; later: number }
export type Group = { key: string; name: string; done: number; total: number; url: string | null; service: string | null; target: string | null; counts: Counts
  /** nothing open: folded into "N finished goals" */
  finished: boolean
  /** the stacked bar's parts, of size (done is "N of M"'s): null for No goal */
  bar: { done: number; working: number; queued: number; size: number } | null
  /** its To do and Scheduled (Start / Queue), what runs, is ready or queued (read-only), what is done; all: those in that order */
  rows: Row[]; atWork: Row[]; doneRows: Row[]; all: Row[]; colour: string | null }
/** a project whose issues come in as the person picks them (core/plan-view.js picksOf); machine: where the link runs */
export type Picks = { project: string; name: string; service: string; machine: string | null }
export type Part = 'plan' | 'here' | 'later'
export type Progress = { key: string; done: number; working: number; queued: number; later: number; total: number }
export type PlanModel = {
  /** what there is to draw: null while the first read is on its way */
  rows: Record<Part, Row[]> | null
  /** Later grouped by goal, when goals show; else null */
  groups: Group[] | null
  /** a card per project, in the scope menu's order */
  progress: (Progress & { label: string })[]
  scope: string
  /** the bucket of the space the page has open (SF-64); '' with none of its own */
  current: string
  /** the scope menu's choices, and what "" is called */
  scopes: Bucket[]
  everything: string
  /** a bucket's colour, for a row's square */
  colours: Map<string, string | null>
  board: string | null
  /** what "Bring in issues…" lists, in the scope; none: no button */
  picks: Picks[]
  configured: boolean | undefined
  error: string | null
  health: { tone: 'ok' | 'warn' | 'bad' | 'none'; text: string }
}

/** "vm:SF-12" as its list's prefix and the task's number */
const split = (ref: string) => /^(.*)-(\d+)$/.exec(ref.slice(ref.lastIndexOf(':') + 1))

/** The snapshot's tasks as core/plan-view.js reads lists: one per machine's folder; and the finished linked tasks the
 *  snapshot no longer keeps (the event's `done`), which say what a blocker waits for */
export function listsOf(snap: Snapshot, done: PlanData['done'] = []): PlanList[] {
  const lists = new Map<string, PlanList>()
  const listOf = (machine: string | null, folder: string, prefix: string, name?: string) => {
    const k = `${machine ?? ''}|${folder}|${prefix}`
    let l = lists.get(k)
    if (!l) lists.set(k, (l = { machine, on: machine && machineName(snap.machines, machine), folder, prefix, name: name ?? folder.split('/').filter(Boolean).pop() ?? folder, tasks: [] }))
    return l
  }
  const seen = new Set<string>()
  for (const t of snap.tasks) {
    const m = split(t.id)
    if (!m || !t.taskFolder) continue
    const machine = t.on === snap.host ? null : t.on
    seen.add(`${machine ?? ''}:${t.taskFolder}:${m[0]}`)
    const list = listOf(machine, t.taskFolder, m[1], t.listName)
    if (!t.space && t.listName) list.name = t.listName // what a task without a space of its own is called
    list.tasks.push({
      id: Number(m[2]), taskId: t.id, title: t.name, state: t.taskState ?? t.state, space: t.space ?? null,
      priority: t.priority, goal: t.goal, archived: !!t.archived, done_at: t.doneAt,
      outsider: t.outsider,
      planner: t.planIssue ? { issue: true, key: t.planIssue.key, url: t.planIssue.url, colleague: t.planIssue.colleague } : t.planPending ? { pending: true } : undefined,
      // already only what it still waits for, this machine's without the leading ":" (service/compat.ts)
      after_ext: (t.after ?? []).map((ref) => ({ ref: ref.includes(':') ? ref : `:${ref}`, state: 'todo' })),
      scheduled_for: t.startsAt, words: t.lastWords,
    })
  }
  for (const d of done) {
    const m = split(d.ref)
    if (m && !seen.has(`${d.machine ?? ''}:${d.folder}:${d.ref}`)) listOf(d.machine, d.folder, m[1]).tasks.push({ id: Number(m[2]), taskId: '', title: d.title ?? '', state: 'done',
      space: d.space ?? null, goal: d.goal, archived: !!d.archived, ...(d.issue ? { planner: { issue: d.linked ?? true, key: d.issue } } : {}) })
  }
  return [...lists.values()]
}

/** A space as the tasks' entries are */
function hereOf(snap: Snapshot, place: Place | null) {
  if (!place?.id) return null
  // its own name once tasks are its own (compat.ts names a task by its space), else the first space's in its folder
  const mine = snap.tasks.some((t) => t.space === place.id)
  const first = !mine && place.folder ? snap.places.find((p) => p.machine === place.machine && p.folder === place.folder) : null
  return { space: place.id, folder: place.folder ?? null, name: (first ?? place).name }
}

/** `picked`: the menu's pick ('' all); null: ?plan=<key>'s, `linked`, while it names something, else the current
 *  space's, `place` */
export function planModel(snap: Snapshot, data: PlanData | null, picked: string | null, { dark = false, now = Date.now(), place = null as Place | null, linked = null as string | null } = {}): PlanModel {
  const projects = snap.projects ?? ''
  const entries = snap.tasks.filter((t) => !t.archived).map(entryOf)
  const current = currentScope(hereOf(snap, place), entries, projects)
  const known = linked ? scopeOf(linked, entries, projects).scope : ''
  const { scope, fold } = scopeOf(picked ?? (known || current), entries, projects)
  const scopes = buckets(entries, projects, { dark, fold })
  // core/plan-view.js asks with a list's name: a task's own space names it (a list can hold two spaces' tasks)
  const named = new Map(snap.places.map((p) => [p.id, p.name]))
  const bucket = (e: { folder: string; space: string | null; name: string }) => bucketOf({ ...e, name: (e.space && named.get(e.space)) || e.name }, projects, true, fold)
  const view = data?.view ?? null, via = (data?.via ?? null) as null, error = (data?.error ?? null) as null
  const lists = listsOf(snap, data?.done)
  // read, or failed with nothing read: the To do tasks can still be shown
  const built = data && (view || error)
    ? planRows({ lists, view, via, bucket, scope, waits: (data.waits ?? null) as null, now })
    : null
  const order = new Map(scopes.map((b, i) => [b.key, i]))
  const progress = ((built?.progress ?? []) as Progress[])
    .sort((a, b) => (order.get(a.key) ?? scopes.length) - (order.get(b.key) ?? scopes.length))
    .map((p) => ({ ...p, label: scopes.find((b) => b.key === p.key)?.label ?? (p.key === 'none' ? 'No project' : p.key.slice(2)) }))
  return {
    rows: built?.rows ?? null,
    groups: (built?.groups as Omit<Group, 'colour'>[] | null | undefined)?.map((g) => ({ ...g, colour: g.key ? colourHex(g.key, dark, '') : null })) ?? null,
    progress,
    scope,
    current,
    scopes,
    everything: scopes.some((b) => b.key.startsWith('p:')) ? 'All projects' : 'All spaces',
    colours: new Map(scopes.map((b) => [b.key, b.colour])),
    board: boardUrl(view, scope, lists, bucket, via),
    picks: picksOf(view, scope, lists, bucket, via) as Picks[],
    configured: view?.configured,
    error,
    health: linkHealth(view, error, now) as PlanModel['health'],
  }
}

/** A press of Start or Add, until the snapshot shows what became of it */
export type Busy = { kind: 'start' | 'add'; words: string }

/** the snapshot shows the press's change: a started task is no longer To do; an added one is linked or on its way */
export function settled(busy: Busy, task: Task | undefined) {
  if (!task) return true
  return busy.kind === 'start' ? (task.taskState ?? task.state) !== 'todo' : !!(task.planIssue || task.planPending)
}
