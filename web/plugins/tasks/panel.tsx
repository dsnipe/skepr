// Tasks' minimal panel (SF-39), on a tablet or a desktop (the phone is as before): the header's scope menu, the line when
// nothing waits and the summary under Waits on you. What they count is lib/panel-summary.js, the window's too.
import { LockClosedIcon } from '@heroicons/react/16/solid'
import clsx from 'clsx'
import { Fragment, useState, type ReactNode } from 'react'
import { inList, listView, openPlan, setGroup, setUI, useSnap, useStore, useUI } from '@client/kernel.ts'
import { BackIcon, CheckIcon, DownIcon, ic, IconButton, Menu, MenuItem, MenuSeparator, NextIcon, PlanIcon, PlusIcon, rowClass, TaskDot } from '@client/ui.tsx'
import { needsYou } from '@shared/needs-you.ts'
import type { Snapshot, Task } from '@shared/types.ts'
import * as PS from '../../../lib/panel-summary.js'
import * as PV from '@core/project-view.js'
import * as WT from '@core/waits.js'
import * as TK from '@core/tasks.js'
import * as PL from '@core/plan-view.js'
import { colourHex } from '../../../lib/project-colour.js'
import { listsOf } from '../plan/model.ts'

export type Entry = {
  id: string; list: string; space: string | null; folder: string | null; name: string; state: string; colour?: string
  holds?: boolean; held?: string | null; after?: string[]; slots?: number | null; doneToday?: boolean; answeredAt?: number
  /** the project view (SF-40, core/project-view.js) */
  readyIn?: Task['readyIn']; merging?: boolean; priority?: string | null; position?: number; queuedAt?: number; startsAt?: number; startedAt?: number; reopenedAt?: number; firstReadyAt?: number; readyAt?: number; doneAt?: number
}
export type QueueRow = { entry: Entry; kind: 'next' | 'blocked' | 'scheduled'; n: number | null; words: string; urgent: boolean }
export type Bucket = { key: string; label: string; colour: string | null; running: number; slots: number | null; waiting: number; full: boolean; merging: number; ready: number; checks: number; working: number; waits: number; next: number; blocked: number }

export const unblocks = PS.unblocks as (e: Entry[]) => Map<string, number>
export const bucketOf = PS.bucketOf as (e: Pick<Entry, 'space' | 'folder' | 'name'>, projects: string, on?: boolean, fold?: Fold) => string
/** the spaces in no project that keep their own line; null: none fold into "No project" (SF-41) */
export type Fold = Set<string> | null
export const scopeOf = PS.scopeOf as (kept: string, e: Entry[], projects: string) => { scope: string; fold: Fold }
export const currentScope = PS.currentScope as (here: Pick<Entry, 'space' | 'folder' | 'name'> | null, e: Entry[], projects: string) => string
export const menuOrder = PS.menuOrder as (b: Bucket[], current: string) => Bucket[]
export const buckets = PS.buckets as (e: Entry[], projects: string, o?: { dark?: boolean; fold?: Fold }) => Bucket[]
export const nextLine = PS.nextLine as (e: Entry[], extra?: [string, number][], o?: { open?: boolean; done?: number }) => string
const doneWords = PS.doneWords as (total: number, today: number) => string
export const lastAnswer = PS.lastAnswer as (e: Entry[]) => number
export const lineShows = PS.lineShows as (b: Bucket) => boolean
export const lineWords = PS.lineWords as (b: Bucket) => string
const lineSection = PS.lineSection as (b: Bucket) => string
/** the summary's marks (lineSection), as TaskDot names them */
const DOT = { working: 'work', merging: 'merging', ready: 'ready', needs: 'need', queued: 'queued' } as const
const fullWords = PS.fullWords as (b: Bucket) => string
const scopeHint = PS.scopeHint as (b: Partial<Bucket>, waits: number) => string
const waited = WT.waited as (ms: number) => string
export const usualTime = PV.usualTime as (e: Entry[], now?: number) => number | null
export const workingTime = PV.workingTime as (e: Entry, usual: number | null, now?: number) => { text: string; late: boolean }
export const working = PV.working as (e: Entry[], waiting: Set<string>) => Entry[]
export const queueRows = PV.queueRows as (e: Entry[], waiting: Set<string>) => QueueRow[]
export const queueWords = PV.queueWords as (row: QueueRow, rows: QueueRow[], all: Entry[], waiting: Set<string>, usual: number | null) => string
export const doneToday = PV.doneToday as (e: Entry[]) => Entry[]
const foldLine = WT.foldLine as (parts: [string, number][]) => string
const slotWords = PV.slotWords as (b?: Bucket) => string
export const waitsLine = PV.waitsLine as (sinces: number[]) => { label: string; oldest: string }

/** a task's id as panel-summary.js keys it: "<machine>:<ref>", this computer's with no machine */
export const entryId = (id: string) => (id.includes(':') ? id : `:${id}`)
const isToday = (ms?: number) => !!ms && new Date(ms).toDateString() === new Date().toDateString()
const NOT_STARTED = ['queued', 'scheduled', 'todo', 'done', 'ready']

export const entryOf = (t: Task): Entry => ({
  id: entryId(t.id), list: `${t.on}:${t.taskFolder ?? t.listName ?? ''}`, space: t.space ?? null, folder: t.taskFolder ?? null, name: t.listName ?? '', colour: t.colour,
  // the list's own state where the row's differs (a ready one in checks reads Working)
  state: NOT_STARTED.includes(t.taskState ?? t.status) ? t.taskState ?? t.status : 'running', holds: t.holds, held: t.held, after: t.after?.map(entryId), slots: t.slots,
  doneToday: t.status === 'done' && isToday(t.doneAt), answeredAt: t.answeredAt, merging: t.status === 'merging', readyIn: t.readyIn,
  priority: t.priority, position: t.position, queuedAt: t.queuedAt, startsAt: t.startsAt, startedAt: t.started, reopenedAt: t.reopenedAt, firstReadyAt: t.firstReadyAt, readyAt: t.readyAt, doneAt: t.doneAt,
})

/** a goal of a project (core/plan-view.js goalsOf) */
export type Goal = { key: string; name: string; bucket: string; open: number; done: number; total: number; live: boolean; url: string | null; service: string | null }
const goalName = TK.goalName as (v: unknown) => string
const goalKey = TK.goalKey as (v: unknown) => string
export const goalWords = TK.goalWords as (g: Goal) => string
const goalTag = TK.goalTag as (name: string) => string
const goalScope = TK.goalScope as (bucket: string, key: string) => string
export const splitScope = TK.splitScope as (picked: string) => { bucket: string; goal: string }
const goalsShow = TK.goalsShow as (tasks: unknown[]) => boolean
const goalsOf = PL.goalsOf as (o: unknown) => Goal[]
const byGoal = PL.byGoal as (a: Goal, b: Goal) => number

// once a snapshot: every row asks
const shownGoals = new WeakMap<Snapshot, boolean>()
/** whether goals show (once a task has one): rows carry their tag, the scope menu lists them */
export function goalsOn(snap: Snapshot) {
  let on = shownGoals.get(snap)
  if (on === undefined) shownGoals.set(snap, (on = goalsShow([...snap.tasks, ...(snap.planGoals?.done ?? []).filter((d) => !d.archived)])))
  return on
}
/** a row's goal tag: '' when goals don't show */
export const rowGoal = (snap: Snapshot, t: Task) => (goalsOn(snap) ? goalTag(goalName(t.goal)) : '')

/** each project's goals, with the planner's numbers; none when goals don't show */
function goalsIn(snap: Snapshot, projects: string, fold: Fold): Goal[] {
  if (!goalsOn(snap)) return []
  const named = new Map(snap.places.map((p) => [p.id, p.name])) // a task's own space names it, as the Plan's
  return goalsOf({ lists: listsOf(snap, snap.planGoals?.done), view: snap.planGoals?.view ?? null, via: snap.planGoals?.via ?? null,
    bucket: (e: Pick<Entry, 'space' | 'folder' | 'name'>) => bucketOf({ ...e, name: (e.space && named.get(e.space)) || e.name }, projects, true, fold) })
}

const dark = () => document.documentElement.dataset.theme === 'dark'
const entriesOf = (snap: Snapshot) => snap.tasks.filter((t) => !t.archived).map(entryOf)

/** what the kept pick ("<project>" or "<project>::goal::<goal>") means now: the project's scope ('' all), and the goal
 *  narrowing it, while goals show and it is still there (not read yet: kept) */
export function scopeNow(snap: Snapshot, kept: string) {
  const projects = snap.projects ?? '', picked = splitScope(kept)
  // from every task, so a part of them (a view, a scope) folds as the whole does
  const { scope, fold } = scopeOf(picked.bucket, entriesOf(snap), projects)
  const goals = goalsIn(snap, projects, fold)
  const goalOf = goals.find((g) => g.bucket === scope && g.key === picked.goal) ?? null
  const goal = goalsOn(snap) && scope && (goalOf || !snap.planGoals?.view) ? picked.goal : ''
  const inIt = (bucket: string, key: string) => (!scope || bucket === scope) && (!goal || key === goal)
  return {
    scope,
    goal,
    goalOf: goal ? goalOf : null,
    goals,
    projects,
    fold,
    has: (t: Task) => inIt(bucketOf(entryOf(t), projects, true, fold), goalKey(t.goal)),
    // an automation has no goal
    hasAt: (space: string, name: string) => !goal && inIt(bucketOf({ space, folder: null, name }, projects, true, fold), ''),
  }
}

/** the scope that holds now and whether a task or automation is in it */
export function useScope(snap: Snapshot) {
  return scopeNow(snap, useUI((u) => (u.device === 'phone' ? '' : u.taskScope)))
}

/** The header's scope menu: All projects ("All spaces" with none), each with its colour, running/slots and what waits; then
 *  the grouping and Search, which left the list's top with it */
export function ScopeMenu() {
  const snap = useSnap()!
  const { scope, goal, goals, projects, fold } = useScope(snap)
  const current = goal ? goalScope(scope, goal) : scope
  const by = useUI((u) => u.groups)
  const [open, setOpen] = useState<false | 'scope' | 'group'>(false)
  const all = buckets(entriesOf(snap), projects, { dark: dark(), fold })
  const counts = new Map<string, number>()
  const tasks = new Map(snap.tasks.map((t) => [t.id, t]))
  const waiting = new Set([...needsYou(snap).map((w) => w.task), ...snap.tasks.filter((t) => t.status === 'ready' && !t.archived).map((t) => t.id)])
  for (const id of waiting) {
    const t = tasks.get(id)
    if (t) { const k = bucketOf(entryOf(t), projects, true, fold); counts.set(k, (counts.get(k) ?? 0) + 1) }
  }
  const everything = all.some((b) => b.key.startsWith('p:')) ? 'All projects' : 'All spaces'
  const label = goals.find((g) => goalScope(g.bucket, g.key) === current)?.name ?? all.find((b) => b.key === scope)?.label ?? everything
  const pick = (key: string) => { setOpen(false); setUI({ taskScope: key, cur: 0 }) }
  const check = (on: boolean) => (on ? <CheckIcon className={ic} /> : null)
  const total = [...counts.values()].reduce((n, x) => n + x, 0)
  return (
    <div className="relative min-w-0">
      <button type="button" data-scope aria-haspopup="menu" aria-expanded={!!open} aria-label={`Show: ${label}`} onClick={() => setOpen(open ? false : 'scope')}
        className={clsx('press flex h-7 max-w-[13rem] min-w-0 items-center gap-1 rounded-full pr-2 pl-3 text-[0.75rem] hover:bg-hover hover:text-fg aria-expanded:bg-hover coarse:h-9', scope ? 'bg-sel text-fg' : 'text-fg2')}>
        <span className="truncate">{label}</span>
        <DownIcon aria-hidden className="size-3.5 shrink-0 text-fg3" />
      </button>
      {open ? (
        <Menu label="Show tasks of" onClose={() => setOpen(false)} className="absolute top-full right-0 z-21 mt-1.5 max-h-[70vh] w-72 max-w-[calc(100vw-24px)] origin-top-right overflow-y-auto">
          {open === 'group' ? (
            <>
              {(['status', 'place'] as const).map((k) => (
                <MenuItem key={k} role="menuitemradio" aria-checked={by === k} icon={check(by === k)} onClick={() => { setOpen(false); setGroup(k) }}>
                  {k === 'status' ? 'Status' : 'Place'}
                </MenuItem>
              ))}
            </>
          ) : (
            <>
              <MenuItem role="menuitemradio" aria-checked={!scope} icon={check(!scope)} hint={total ? scopeHint({ running: 0 }, total) : undefined} onClick={() => pick('')}>{everything}</MenuItem>
              {/* under a project with goals: "All of <project>", then its goals with what is open in each */}
              {all.map((b) => {
                const mine = goals.filter((g) => g.bucket === b.key && g.live).sort(byGoal)
                return (
                  <Fragment key={b.key}>
                    <MenuItem role="menuitemradio" aria-checked={current === b.key} hint={scopeHint(b, counts.get(b.key) ?? 0) || undefined} onClick={() => pick(b.key)}
                      icon={current === b.key ? check(true) : b.colour ? <span className="size-2.5 rounded-[2px]" style={{ background: b.colour }} /> : null}>
                      {mine.length ? `All of ${b.label}` : b.label}
                    </MenuItem>
                    {mine.map((g) => {
                      const key = goalScope(b.key, g.key), colour = colourHex(g.key, dark(), '') ?? undefined
                      return (
                        <MenuItem key={key} role="menuitemradio" aria-checked={current === key} hint={g.open ? String(g.open) : goalWords(g)} onClick={() => pick(key)}
                          icon={current === key ? check(true) : null}>
                          <span data-menu-goal className="flex min-w-0 items-center gap-2 pl-3">
                            <span aria-hidden className="size-2.5 shrink-0 rounded-[2px] bg-line2" style={colour ? { background: colour } : undefined} />
                            <span className="truncate">{g.name}</span>
                          </span>
                        </MenuItem>
                      )
                    })}
                  </Fragment>
                )
              })}
              <MenuSeparator />
              <MenuItem onClick={() => setOpen('group')}>Group by space or machine…</MenuItem>
              <MenuItem hint="F" onClick={() => { setOpen(false); setUI({ taskSearch: true }) }}>Search</MenuItem>
            </>
          )}
        </Menu>
      ) : null}
    </div>
  )
}

/** the To do tasks, as the window's header counts them (SF-57, SF-59), in the plan or not: the list's own state (a noted
 *  one is Needs you here) */
export const planCount = (tasks: Task[]) => tasks.filter((t) => !t.archived && (t.taskState ?? t.status) === 'todo').length

/** a queued task another task holds: the lock, as in the project view (SF-59); its status line says after what */
export const isHeld = (t: Task) => t.status === 'queued' && !!t.after?.length && !t.archived
export function HeldGlyph({ t }: { t: Task }) {
  return isHeld(t) ? <LockClosedIcon data-held aria-hidden className="size-3.5 text-fg3" /> : null
}

/** What the header's Plan button counts, or null where the header gets none (a project's view). Over what the header's
 *  list shows: the scope, and Only this space's chips */
export const headerPlanCount = (snap: Snapshot, chips: string[], scope: { scope: string; has: (t: Task) => boolean }) =>
  scope.scope ? null : planCount(snap.tasks.filter((t) => scope.has(t) && inList(snap, chips, t.place)))

/** The header's Plan button: opens the Plan screen (?plan), lit while it is open, and a second click closes it. In a
 *  narrow side panel the word goes first, then the number */
export function PlanButton({ count, open }: { count: number; open: boolean }) {
  return (
    <button type="button" data-plan aria-label={count > 0 ? `Plan · P, ${count} to do` : 'Plan · P'} aria-pressed={open} onClick={() => (open ? setUI({ plan: false }) : openPlan())}
      className={clsx('press flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 @max-[22rem]/pane:px-1 text-[0.75rem] hover:bg-hover hover:text-fg coarse:h-9 phone:h-11 phone:text-[0.875rem]', open ? 'bg-sel text-fg' : 'text-fg2')}>
      <PlanIcon className="size-3.5" />
      <span className="@max-[20rem]/side:hidden @max-[26rem]/pane:hidden">Plan</span>
      {count > 0 ? <span className="text-fg3 tabular-nums @max-[17rem]/side:hidden @max-[20rem]/pane:hidden">{count}</span> : null}
    </button>
  )
}

/** the header's title: a scoped panel is its project's view (SF-40), "‹ Project A", and ‹ goes back to all of them */
export function TasksTitle({ children }: { children: ReactNode }) {
  const snap = useSnap()!
  const { scope, goal, goalOf, projects, fold } = useScope(snap)
  if (!scope) return <>{children}</>
  const project = buckets(entriesOf(snap), projects, { dark: dark(), fold }).find((b) => b.key === scope)?.label
  const label = goalOf?.name ?? project
  return (
    <span data-project-head className="-ml-1.5 flex min-w-0 items-center gap-1">
      <IconButton label={goal ? `All of ${project}` : 'All projects'} onClick={() => setUI({ taskScope: goal ? scope : '', cur: 0 })}>
        <BackIcon className={ic} />
      </IconButton>
      <span className="truncate">{label}</span>
    </span>
  )
}

/** the header's right end in a project view: "3 of 3 slots" */
export function Slots() {
  const snap = useSnap()!
  const view = useStore((s) => listView(s.ui, snap))
  const { scope, goalOf, projects, fold } = useScope(snap)
  // a goal's view says how far it is; a project's, its slots, counted over what the view shows (Only this space), as the window's header
  const words = goalOf ? goalWords(goalOf) : slotWords(buckets(entriesOf({ ...snap, tasks: snap.tasks.filter((t) => inList(snap, view.chips, t.place)) }), projects, { fold }).find((b) => b.key === scope))
  return <span data-slots className="shrink-0 pr-2 text-[0.75rem] text-fg3 tabular-nums">{words}</span>
}

/** what waits on the person in a project, folded into one line that unfolds into the Waits on you rows */
/** SF-136: the task lists that are damaged, unreadable or lost, on top of the panel: their tasks don't show below. */
export function ListWarnings({ warnings }: { warnings?: string[] }) {
  if (!warnings?.length) return null
  return (
    <div role="alert" data-list-warnings className="mx-1.5 mt-2 flex flex-col gap-1 rounded-card border border-line bg-raised p-3 text-[0.8125rem] text-need-fg [overflow-wrap:anywhere]">
      {warnings.map((w) => <p key={w}>{w}</p>)}
    </div>
  )
}

export function WaitsLine({ sinces, open, onToggle }: { sinces: number[]; open: boolean; onToggle: () => void }) {
  const { label, oldest } = waitsLine(sinces)
  const Icon = open ? DownIcon : NextIcon
  return (
    <div data-flip="project:waits" className="px-1.5 pt-1.5">
      <button type="button" data-waits aria-expanded={open} onClick={onToggle} className={clsx(rowClass(), 'w-full gap-3 text-left text-[0.875rem]')}>
        <span aria-hidden className="grid w-3.5 shrink-0 place-items-center"><TaskDot s="need" /></span>
        <span className="min-w-0 flex-1 truncate text-fg">{label}</span>
        <span className="shrink-0 text-[0.75rem] text-fg3 tabular-nums">{oldest}</span>
        <Icon aria-hidden className={clsx(ic, 'text-fg3')} />
      </button>
    </div>
  )
}

/** "Working 3", "Next in order" over the project view's rows */
export function PartHeading({ label, note }: { label: string; note: ReactNode }) {
  return (
    <div data-flip={`part:${label}`} className="flex items-baseline gap-1.5 pt-3 pr-4 pb-1 pl-10">
      <h3 className="text-[0.875rem] font-semibold text-fg">{label}</h3>
      <span className="text-[0.75rem] text-fg3">{note}</span>
    </div>
  )
}

/** what a goal's view ends with: no tasks yet, and its page in the planner */
export function GoalEnd({ goal, empty }: { goal: Goal; empty: boolean }) {
  return (
    <div data-goal-end className="flex flex-col items-center gap-2 px-4 py-3 text-[0.875rem] text-fg3">
      {empty && !goal.total ? <span>No tasks yet</span> : null}
      {goal.url ? <a className="press-dim rounded-full bg-bubble px-3 py-1 text-[0.75rem] font-medium text-fg hover:bg-sel coarse:min-h-11" href={goal.url} target="_blank" rel="noreferrer">{PL.openWords(goal)}</a> : null}
    </div>
  )
}

/** "Done today 3" at a project view's end, folded */
export function DoneToday({ count, open, onToggle }: { count: number; open: boolean; onToggle: () => void }) {
  const Icon = open ? DownIcon : NextIcon
  return (
    <div data-flip="project:done" className="mt-2 border-t border-line px-1.5 pt-1.5">
      <button type="button" data-done-today aria-expanded={open} onClick={onToggle}
        className="press flex min-h-8 w-full items-center gap-3 rounded-row px-2 text-left text-[0.75rem] text-fg3 outline-none hover:bg-hover hover:text-fg2 keys:focus-visible:shadow-[inset_0_0_0_1.5px_var(--color-focus)] coarse:min-h-11">
        <span aria-hidden className="w-3.5 shrink-0" />
        <span className="flex-1">Done today {count}</span>
        <Icon aria-hidden className={ic} />
      </button>
    </div>
  )
}

/** Nothing waits: one dim line, no dot (a green one read as a finished task, SF-47), with when the person last answered on it
 *  where that is known */
export function Calm({ at }: { at: number }) {
  return (
    <div data-calm data-flip="calm" className="flex items-center gap-3 px-3.5 pt-3 pb-1">
      <span aria-hidden className="w-3.5 shrink-0" />
      <span className="min-w-0 truncate text-[0.875rem] text-fg3">{`Nothing waits on you${at ? ` · last answer ${waited(Date.now() - at)} ago` : ''}`}</span>
    </div>
  )
}

/** Done, shut, under the unfolded rest: the one done count there (SF-47), a tap shows them */
export function DoneLine({ total, today, onClick }: { total: number; today: number; onClick: () => void }) {
  return (
    <div data-flip="group:done" className="px-1.5 pt-2 phone:px-2">
      <button type="button" aria-expanded={false} onClick={onClick}
        className="press flex min-h-8 w-full items-center gap-3 rounded-row px-2 text-left text-[0.75rem] text-fg3 outline-none hover:bg-hover hover:text-fg2 keys:focus-visible:shadow-[inset_0_0_0_1.5px_var(--color-focus)] coarse:min-h-11 phone:min-h-11 phone:px-3 phone:text-[0.875rem]">
        <NextIcon aria-hidden className={clsx(ic, '-mx-px phone:mx-0')} />
        <span className="tabular-nums">{doneWords(total, today)}</span>
      </button>
    </div>
  )
}

/** the phone's lines under its folded one: each space with work under way and the summary's words */
export const phoneLines = (tasks: Task[], nameOf: (t: Task) => string): [string, string][] =>
  buckets(tasks.filter((t) => !t.archived).map((t) => ({ ...entryOf(t), name: nameOf(t) })), '').filter(lineShows).map((l) => [l.label, lineWords(l)])

/** the phone's folded line: "Working 6 · Queued 7 · 3 done today"; unfolded its done line says the count, so it says none here */
export function phoneRest(parts: [string, number][], done: number, today: number, open: boolean) {
  const tail = open ? '' : today ? `${today} done today` : done ? `Done ${done}` : ''
  return [foldLine(parts), tail].filter(Boolean).join(' · ') || (open ? 'Show less' : '')
}

/** Under Waits on you: a line per project with work under way (amber once its slots are all taken and tasks queue), then the
 *  dim line that unfolds everything else */
export function Summary({ lines, more, open, onLine, onAdd, onMore }: { lines: Bucket[]; more: string; open: boolean; onLine: (key: string) => void; onAdd: (line: Bucket) => void; onMore: () => void }) {
  return (
    // first in the list (nothing waits, no calm line): the header's rule is above already
    <div data-summary data-flip="group:rest" className="mt-2 border-t border-line px-1.5 pt-1.5 first:mt-0 first:border-t-0">
      {lines.map((l) => (
        <div key={l.key} className="group/line flex items-center gap-0.5">
        <button type="button" data-line={l.key} onClick={() => onLine(l.key)} className={clsx(rowClass(), 'min-w-0 flex-1 gap-3 text-left text-[0.875rem]')}>
          <span aria-hidden className="grid w-3.5 shrink-0 place-items-center"><TaskDot s={DOT[lineSection(l) as keyof typeof DOT]} /></span>
          <span className="flex min-w-0 flex-1 items-baseline gap-2">
            <span className={clsx('truncate', l.full ? 'text-work-fg' : 'text-fg')}>{l.label}</span>
            {l.full ? <span className="shrink-0 text-[0.75rem] text-work-fg">{fullWords(l)}</span> : null}
          </span>
          <span className="shrink-0 text-[0.75rem] text-fg3 tabular-nums">{lineWords(l)}</span>
          <NextIcon aria-hidden className={clsx(ic, 'text-fg3')} />
        </button>
        {/* a new task in this project (SF-67): on hover, always on touch */}
        <IconButton label={`New task in ${l.label}`} data-line-add={l.key} onClick={() => onAdd(l)}
          className="opacity-0 group-hover/line:opacity-100 focus-visible:opacity-100 coarse:opacity-100">
          <PlusIcon className={ic} />
        </IconButton>
        </div>
      ))}
      {more ? (
        <button type="button" data-more aria-expanded={open} onClick={onMore}
          className="press flex min-h-8 w-full items-center gap-3 rounded-row px-2 text-left text-[0.75rem] text-fg3 outline-none hover:bg-hover hover:text-fg2 keys:focus-visible:shadow-[inset_0_0_0_1.5px_var(--color-focus)] coarse:min-h-11">
          <span aria-hidden className="w-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate tabular-nums">{more}</span>
          {open ? <DownIcon aria-hidden className={ic} /> : <NextIcon aria-hidden className={ic} />}
        </button>
      ) : null}
    </div>
  )
}
