// Tasks, as Skepr 3's Tasks panel (mods/tasks): every task on every machine, grouped by the toggle under the search
// box (kept on this device, SHEP-182). Status, the default: what needs the person first (Needs you, Ready), then Working,
// Queued and the rest, each row saying its machine and space, Done hidden behind its count at the end. Place: each
// machine, its spaces inside it, every status mixed (a row's icon says which). Pinned tasks first in both. Each group
// folds. ⋯ narrows it all to the space picked. A Ready row has Review. A row's menu only pins it (core/menus.js taskMenu,
// the window's too); the Assistant does the rest. Done tasks archive themselves: the Archived row at the bottom opens them.
import clsx from 'clsx'
import { CalendarIcon, DocumentTextIcon, LockClosedIcon } from '@heroicons/react/16/solid'
import { BriefView } from './brief.tsx'
import { openAccept, useAccepting } from '@client/screens/Accept.tsx'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react'
import {
  archivedIn,
  closeTask,
  definePlugin,
  DONE_OPEN,
  keepTasks,
  LATER,
  matches,
  filteredGroups,
  setThisSpace,
  act,
  inList,
  tasksIn,
  filterOf,
  getState,
  listView,
  openPlan,
  openBrowser,
  openTask,
  openSplit,
  panesHere,
  splitClick,
  pinTask,
  placeOf,
  scheduleTask,
  registry,
  setFilter,
  setGroup,
  setUI,
  toggleAllDone,
  toggleShut,
  shownGroups,
  taskOf,
  useSnap,
  useStore,
  useUI,
  type GroupBy,
  type ListView,
  type TaskGroup,
} from '@client/kernel.ts'
import { keysMoved } from '@client/focus.ts'
import {
  ArchivedIcon,
  BackIcon,
  CheckIcon,
  ClockIcon,
  DownIcon,
  Empty,
  FilterBox,
  HashIcon,
  ic,
  IconButton,
  List,
  LinkButton,
  Menu,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  Meta,
  MonitorIcon,
  MoreIcon,
  PlusIcon,
  NextIcon,
  PinTaskIcon,
  PlayIcon,
  Primary,
  RoundButton,
  rowClass,
  ServerIcon,
  TaskDot,
  quietWords,
  UnpinIcon,
  XIcon,
  field,
  PriorityMark,
} from '@client/ui.tsx'
import { needsYou, taskKind, type Waiting } from '@shared/needs-you.ts'
import { doneNewestFirst, machineName, type Automation, type Machine, type Need, type Place, type Snapshot, type Task } from '@shared/types.ts'
import { useFlip } from '@client/motion.ts'
import { Dialog, RowMenu, useRowMenu, type RowMenuState } from '@client/rowmenu.tsx'
import * as CF from '@core/confirm.js'
import * as MN from '@core/menus.js'
import * as TK from '@core/tasks.js'
import * as ND from '@core/needs.js'
import * as WT from '@core/waits.js'
import { NeedCard } from '@plugins/needs/client.tsx'
import { answersInPlace, BoardRow, WordsRow } from './words.tsx'
import { AskedIn, CardShell, openTerminal } from '@plugins/chat/client.tsx'
import { bucketOf, buckets, GoalEnd, rowGoal, splitScope, Calm, DoneToday, doneToday as doneTodayOf, entryId, entryOf, DoneLine, HeldGlyph, headerPlanCount, isHeld, lastAnswer, lineShows, nextLine, PartHeading, phoneLines, phoneRest, PlanButton, queueRows, queueWords, ScopeMenu, Slots, Summary, TasksTitle, unblocks, usualTime, useScope, WaitsLine, ListWarnings, working as workingOf, workingTime, scopeNow, type QueueRow } from './panel.tsx'
import { dismissAdded, isAdded, NewTaskHost, openNewTask, useAdded } from './new.tsx'
import { ANSWERED_MS, cardsOf, gone, markAnswered, nextRow, openCards, type Answered } from './answer.ts'

// the window's words for a row (core/tasks.js, core/needs.js): every second line starts with a capital and is at most
// 40 characters, cut at a word (the whole of it in the row's label); an automation's next run as "9:00", "Tue 9:00", "Nov 12 9:00"
const capital = TK.capital as (s: string) => string
const fit = ND.fit as (s: string) => string
const day = TK.day as (ms: number) => string
// the Waits on you list's words (core/waits.js, as the window's): a row's kind and how long, the heading's count and oldest, the folded line
const waitText = WT.waitText as (kind: string, since: number, now?: number) => string
const headLine = WT.headLine as (sinces: number[], now?: number) => string
/** the summary's dim line unfolded, kept with the other folds (kernel toggleShut): in the list's shut keys means unfolded, as Done's */
const REST_OPEN = 'rest:open'
const NOTHING_NOW = 'Nothing running or queued. Later work is in Plan.'
/** the statuses a phone's line lists: what needs the person or waits for Accept is in Waits on you, above */
const UNDER_WAY: Task['status'][] = ['work', 'merging', 'queued', 'scheduled']
const STATUS = TK.STATUS as Record<string, string>
/** a task's id as its row shows it: its list's ref, without the machine ("SHEP-7"; the machine is in where it is) */
const refOf = (id: string) => id.slice(id.lastIndexOf(':') + 1)
/** the waits whose row opens words and a reply box (core/waits.js WORDS_KINDS) */
const WORDS = WT.WORDS_KINDS as string[]

/** the window's automation mark (mods/tasks/repeat.svg, lucide's repeat) */
function RepeatIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="m17 2 4 4-4 4" />
      <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
      <path d="m7 22-4-4 4-4" />
      <path d="M21 13v1a4 4 0 0 1-4 4H3" />
    </svg>
  )
}

/** a folder of a summary line's tasks, where the form can't tell it from the line's key ("No project") */
function folderIn(snap: Snapshot, key: string) {
  const projects = snap.projects ?? ''
  const open = snap.tasks.filter((t) => !t.archived && t.taskFolder)
  const fold = scopeNow(snap, key).fold
  const t = open.find((x) => bucketOf(entryOf(x), projects, true, fold) === key)
  return t ? { machine: t.on === snap.host ? null : t.on, folder: t.taskFolder! } : {}
}

/** what an Answer row does besides opening its task (SF-37) */
type RowAnswer = {
  open: boolean
  toggle: () => void
  /** a permission the row shows whole, with its Allow */
  line?: string
  button?: { label: string; primary?: boolean; run: () => Promise<unknown> | void }
}

function AnswerAction({ a }: { a: RowAnswer }) {
  const [busy, setBusy] = useState(false)
  const b = a.button
  if (!b) return null
  return (
    <button type="button" data-answer={b.label} disabled={busy}
      onClick={() => { setBusy(true); void Promise.resolve(b.run()).finally(() => setBusy(false)) }}
      className={clsx('press-dim pointer-events-auto relative z-1 h-6 shrink-0 rounded-full px-2.5 text-[0.75rem] font-medium whitespace-nowrap after:absolute after:-inset-x-1 after:-inset-y-2.5 disabled:opacity-60 phone:px-3 phone:text-[0.8125rem]',
        b.primary ? 'bg-fg text-bg enabled:hover:opacity-90' : 'bg-bubble text-fg enabled:hover:bg-sel')}>
      {b.label}
    </button>
  )
}

/** A row's waits, open under it: each agent's own card, answered here as in its chat; Esc closes the row */
function AnswerCards({ needs, snap, kinds, onDone, onClose, taskId }: { needs: Need[]; snap: Snapshot; kinds: (n: Need) => string; onDone: (need: Need) => void; onClose: () => void; taskId: string }) {
  return (
    <li data-answer-cards={taskId} className="list-none px-2 pb-2 phone:px-3"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() } }}>
      <div className="flex flex-col gap-2">
        {needs.map((n) => <RowCard key={`${n.chat}:${n.id}`} need={n} snap={snap} kind={kinds(n)} onDone={onDone} taskId={taskId} />)}
        {/* the words card has its own */}
        {needs.some((n) => n.id === 'attention' && (WORDS.includes(kinds(n)) || kinds(n) === 'board')) ? null : (
          <div className="flex justify-end gap-3 px-1">
            <LinkButton onClick={() => openTask(taskId)}>Open chat</LinkButton>
          </div>
        )}
      </div>
    </li>
  )
}

function RowCard({ need, snap, kind, onDone, taskId }: { need: Need; snap: Snapshot; kind: string; onDone: (need: Need) => void; taskId: string }) {
  const t = snap.tasks.find((x) => x.id === taskId)
  if (need.id === 'attention' && t?.planAsk && kind === 'board') return <BoardRow t={t} onDone={() => onDone(need)} />
  if (need.id === 'attention' && t && WORDS.includes(kind)) return <WordsRow need={need} t={t} kind={kind} onDone={() => onDone(need)} />
  if (need.id === 'attention')
    return (
      <CardShell title="It waits in its terminal">
        <span className="text-fg2">No card holds its question.</span>
        <div><Primary soft onClick={() => openTerminal(need.chat)}>Answer in the terminal</Primary></div>
      </CardShell>
    )
  return (
    <AskedIn.Provider value={{ done: () => onDone(need) }}>
      <NeedCard need={need} snap={snap} bare />
    </AskedIn.Provider>
  )
}

/**
 * A task, with one line under its title (taskLine). Working, its pie fills with the % done its agent reported and the time
 * left sits short under it ("2h"); Ready, Review sits at the row's end.
 */
/** a row of the project view (SF-40): its own mark, its id and a short note, its time at the end */
type ProjectRow = { glyph?: ReactNode; meta?: string; late?: boolean; note?: string; tone?: string }

/** SF-52: a working agent with no tool call for 3 minutes or more says so first ("Quiet 3 m · Writing tests"), as the window's row */
const rowSub = (t: Task) => (t.status === 'work' && t.quiet && !t.archived ? `${quietWords(t.quiet)}${t.sub ? ' · ' + t.sub : ''}` : t.sub)

function TaskRow({ t, ix, where, wait, answer, holds, as }: { t: Task; ix: number; where?: string[]; wait?: { kind: string; since: number }; answer?: RowAnswer; holds?: number; as?: ProjectRow }) {
  const snap = useSnap()!
  // the open task, or the focused pane's in split view
  const sel = useUI((u) => u.task === t.id || (panesHere(u)[u.split.pane]?.kind === 'task' && panesHere(u)[u.split.pane].id === t.id))
  const kb = useUI((u) => u.kb && !u.task && u.cur === ix)
  const fresh = useAdded()
  const isNew = isAdded(fresh, t.on === snap.host ? null : t.on, t.taskFolder, refOf(t.id))
  // its menu (Pin or Unpin) on a right click, or a finger held on it, as the window's right click (not an archived
  // task's: archived ones drop out of Pinned)
  const menu = useRowMenu()
  const busy = useAccepting(t.id) || !!t.accepting
  // Review (opens the Accept card) at a Ready row's end, soft as the chat header's Review: one per Ready row, so never the
  // filled look; "Accepting…" while its accept runs
  // a Waits on you > Answer row (SF-37): Allow for a permission it shows whole, else what its card is (Reply, Terminal)
  const act_ = answer ? <AnswerAction a={answer} /> : null
  // SF-71: checks that don't start on GitHub: the words in red, what's queued under them, and the checks page
  const stuck = t.status === 'need' && !as ? t.stuck : null
  const checks = stuck?.url ? (
    <a data-checks href={stuck.url} target="_blank" rel="noreferrer"
      className="press-dim pointer-events-auto relative z-1 flex h-6 shrink-0 items-center rounded-full bg-bubble px-2.5 text-[0.75rem] font-medium whitespace-nowrap text-fg after:absolute after:-inset-x-1 after:-inset-y-2.5 hover:bg-sel phone:px-3 phone:text-[0.8125rem]">
      Open checks
    </a>
  ) : null
  const accept =
    (t.status === 'ready' || stuck?.ready) && !t.archived ? (
      <button type="button" disabled={busy} onClick={() => openAccept(t.id)}
        className="press-dim pointer-events-auto relative z-1 h-6 shrink-0 rounded-full bg-bubble px-2.5 text-[0.75rem] font-medium whitespace-nowrap text-fg after:absolute after:-inset-x-1 after:-inset-y-2.5 enabled:hover:bg-sel disabled:opacity-60 phone:px-3 phone:text-[0.8125rem]">
        {busy ? 'Accepting…' : 'Review'}
      </button>
    ) : null
  useEffect(() => { if (sel) dismissAdded() }, [sel])
  return (
    <Line
      flip={t.id}
      sel={sel || isNew}
      kb={kb}
      // its pie: the % done, while it works; an archived one is a done task's check
      glyph={as?.glyph ?? (isHeld(t) ? <HeldGlyph t={t} /> : <TaskDot s={t.archived ? 'done' : t.status} w={t.archived || !t.report ? undefined : { ...t.report, eta: undefined }} />)}
      ref_={refOf(t.id)}
      goal={rowGoal(snap, t)}
      priority={t.priority}
      plan={t.planIssue?.key}
      title={t.name}
      // Waits on you (SF-36): a Ready row's "Ready 2h ago" is its age at the end ("ready · 2 h"), and a question nothing holds says where to answer it
      sub={as || answer?.line ? undefined : wait?.kind === 'ready' && wait.since && !t.planNote ? undefined : wait?.kind === 'terminal' ? 'Answer in the terminal' : rowSub(t)}
      long={answer?.line}
      open={answer?.open}
      meta={as ? as.meta : wait ? waitText(wait.kind, wait.since) : undefined}
      late={as?.late}
      // Scheduled (SHEP-38): its time until it starts ("6h") in the same place, counted live, in grey
      left={as || t.archived ? undefined : t.status === 'work' ? t.left : t.status === 'scheduled' && t.startsAt ? (TK.untilShort as (ms: number) => string)(t.startsAt) : undefined}
      leftQuiet={t.status === 'scheduled'}
      dim={t.status === 'done'}
      where={where?.join(' · ')}
      note={as ? as.note : holds ? `unblocks ${holds}` : undefined}
      tone={as?.tone}
      action={accept && checks ? <span className="flex shrink-0 gap-1.5">{accept}{checks}</span> : accept ?? checks ?? act_}
      warn={!!stuck}
      detail={stuck?.detail}
      // with ⌘ (Ctrl off a Mac), beside the focused pane in split view; an Answer row opens in place (SF-37)
      onOpen={(e) => !menu.held() && (splitClick(e) ? openSplit({ kind: 'task', id: t.id }) : answer ? answer.toggle() : openTask(t.id))}
      onEscape={answer?.open ? answer.toggle : undefined}
      menu={t.archived ? undefined : menu}
    >
      {menu.open && !t.archived ? <TaskMenu t={t} menu={menu} /> : null}
    </Line>
  )
}


/**
 * One row, as the window's (mods/tasks line()). Three parts, each with one job:
 * - the glyph, level with the title, and under it, level with the second line, the time left ("2h", "<1m": short, in the
 *   working colour, centred on the glyph; wider than it, it overflows evenly, so the column and the titles never move);
 * - the text: the title owns the first line; under it one quiet line read left to right, never pushed apart: the
 *   task's id (dim, monospace), what it says now (why it needs you, what its agent does: at most 40 characters, the
 *   whole of it in the row's label), then where it is after a dot, whole or not at all (it gives way first);
 * - the end, centred on the row (in a narrow list, at the second line's end): the one thing to act on or watch:
 *   Review or an automation's next run (`meta`).
 * A row with nothing under its title is one line. `tip`: more for its button's label only (an automation's error).
 */
function Line({ flip, sel = false, kb = false, glyph, priority, plan, ref_, goal, title, sub, long, left, leftQuiet, dim, meta, late, where, note, tone, action, warn, detail, tip, open, onOpen, onEscape, menu, children }: {
  flip?: string; sel?: boolean; kb?: boolean; glyph: ReactNode; priority?: Task['priority']; plan?: string; ref_?: string; /** its goal's tag (SF-62) */ goal?: string; title: string; sub?: string; left?: string; leftQuiet?: boolean; dim?: boolean; meta?: string
  where?: string; action?: ReactNode; tip?: string;
  /** the second line in the warning colour, and more under it */
  warn?: boolean; detail?: string; onOpen?: (e: MouseEvent) => void; menu?: RowMenuState; children?: ReactNode
  /** how many tasks this wait holds up ("unblocks 2"), amber after where it is; in the project view, its note */
  note?: string
  /** the note's colour, amber if not said */
  tone?: string
  /** the time at the end is much longer than usual: amber */
  late?: boolean
  /** a permission's whole request, wrapped under the row, never cut: its Allow must show all of it */
  long?: string
  /** its card is open under it (SF-37) */
  open?: boolean
  onEscape?: () => void
}) {
  const said = long ?? (sub ? capital(sub) : undefined)
  const shown = long ?? (said ? fit(said) : undefined)
  // the rows under the title: REF · where (always, the same on every status), then the status line on its own line
  const second = !!(ref_ || where)
  const rows = 1 + (second ? 1 : 0) + (shown ? 1 : 0) + (detail ? 1 : 0)
  const two = rows > 1
  const statusRow = second ? 'row-start-3' : 'row-start-2'
  const metaEl = meta ? <span className={clsx('shrink-0 text-[0.75rem] whitespace-nowrap tabular-nums phone:text-[0.8125rem]', late ? 'text-work-fg' : 'text-fg3')}>{meta}</span> : null
  // a Ready row's Review sits after how long it has waited
  // under a detail the buttons get a line of their own (SF-71: two of them would cut the status line short)
  const below = detail ? action : undefined
  const act = detail ? undefined : action
  const end = act && metaEl ? <span className="flex items-center gap-2">{metaEl}{act}</span> : (act ?? metaEl)
  return (
    <li data-flip={flip} className={clsx(rowClass(sel, kb), 'group @container relative p-0! select-none [-webkit-touch-callout:none]', menu?.open && !sel && 'bg-hover')} {...(menu?.press ?? {})}>
      {/* the whole row opens it: one button stretched under it; Review sits over it, a button of its own */}
      {onOpen ? (
        <button
          type="button"
          aria-current={sel || undefined}
          aria-expanded={open}
          onKeyDown={(e) => { if (e.key === 'Escape' && onEscape) { e.preventDefault(); e.stopPropagation(); onEscape() } }}
          aria-label={`${ref_ ? `${ref_} ` : ''}${title}${goal ? `, goal ${goal}` : ''}${plan ? `, plan ${plan}` : ''}${priority ? `, ${priority} priority` : ''}${said ? `, ${said}` : ''}${detail ? `, ${detail}` : ''}${left ? (leftQuiet ? `, in ${left}` : `, ${left} left`) : ''}${meta ? `, ${meta}` : ''}${note ? `, ${note}` : ''}${tip ? `, ${tip}` : ''}`}
          onClick={onOpen}
          className="absolute inset-0 cursor-pointer rounded-[inherit] outline-none keys:focus-visible:shadow-[inset_0_0_0_1.5px_var(--focus)]"
        />
      ) : null}
      {/* what the row shows is said by its button's label: only Review is read on its own. A grid: the glyph, the title
          and the end on the first line (the end centred on the row); in a narrow list (a phone, a tablet's panel) the
          end sits at the second line's end, so the title has the whole first line */}
      <div className={clsx('pointer-events-none relative grid min-h-[inherit] w-full min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-2 phone:px-3', two && 'gap-y-0.5 py-2')}>
        <span aria-hidden className="col-start-1 row-start-1 grid h-5 w-3.5 place-items-center phone:h-6 phone:w-4">{glyph}</span>
        {/* the time left under the glyph, as tall as the second line so it sits level with it */}
        {two && left ? (
          <span aria-hidden className={clsx('col-start-1 row-start-2 flex h-5 w-3.5 items-center justify-center font-mono text-[0.6875rem] font-semibold whitespace-nowrap tabular-nums phone:h-6 phone:w-4 phone:text-[0.75rem]', leftQuiet ? 'text-fg3' : 'text-work-fg')}>{left}</span>
        ) : null}
        <span aria-hidden={!!onOpen} className={clsx('col-start-2 row-start-1 min-w-0 truncate text-[0.875rem]/5 phone:text-base/6', dim ? 'text-fg2' : 'text-fg', two && (detail ? 'col-end-4' : '@max-[24rem]:col-end-4'))}>{title}</span>
        {second ? (
          <span aria-hidden={!!onOpen} className="col-start-2 row-start-2 flex h-5 min-w-0 items-center gap-1.5 phone:h-6 text-[0.75rem]/4 phone:h-6 phone:text-[0.8125rem]/5">
            {priority ? <PriorityMark p={priority} /> : null}
            {ref_ ? <span className="shrink-0 font-mono text-[0.6875rem] text-fg3 phone:text-[0.75rem]">{ref_}</span> : null}
            {goal ? <span data-goal-tag className="min-w-0 shrink-0 rounded-[4px] border border-line bg-bubble px-1 text-[0.6875rem] text-fg3 phone:text-[0.75rem]">{goal}</span> : null}
            {plan ? <span data-plan className="shrink-0 rounded-[4px] bg-bubble px-1 font-mono text-[0.6875rem] text-fg2 phone:text-[0.75rem]">{plan}</span> : null}
            {ref_ && where ? <span aria-hidden className="shrink-0 text-fg3">·</span> : null}
            {/* where it is: its machine and space, whole as long as the row has room */}
            {where ? <span className="min-w-0 truncate text-fg3">{where}</span> : null}
            {note ? <><span aria-hidden className="shrink-0 text-fg3">·</span><span className={clsx('min-w-0 truncate', tone ?? 'text-work-fg')}>{note}</span></> : null}
          </span>
        ) : null}
        {shown ? (
          <span aria-hidden={!!onOpen} data-sub className={clsx('col-start-2 flex min-w-0 items-center text-[0.75rem]/4 phone:text-[0.8125rem]/5', long ? '' : 'h-5 phone:h-6', statusRow,
            // narrow, the end sits on the line above: this one has the row's whole width
            end && rows >= 3 && '@max-[24rem]:col-end-4')}>
            <span className={clsx('min-w-0', warn ? 'text-need-fg' : 'text-fg2', long ? 'font-mono text-[0.6875rem] break-all whitespace-pre-wrap phone:text-[0.75rem]' : 'truncate')}>{shown}</span>
          </span>
        ) : null}
        {detail ? (
          <span aria-hidden={!!onOpen} data-detail className={clsx('col-start-2 min-w-0 text-[0.75rem]/4 text-fg3 phone:text-[0.8125rem]/5', second && shown ? 'row-start-4' : 'row-start-3', 'col-end-4')}>{detail}</span>
        ) : null}
        {below ? (
          <span data-actions className={clsx('col-start-2 col-end-4 flex gap-1.5 pt-1.5', second && shown ? 'row-start-5' : 'row-start-4')}>{below}</span>
        ) : null}
        {end ? <span className={clsx('col-start-3 row-start-1 flex items-center', two && (rows === 4 ? 'row-span-4' : rows === 3 ? 'row-span-3' : 'row-span-2'), detail && 'row-start-2! row-span-1!', two && '@max-[24rem]:row-span-1 @max-[24rem]:row-start-2')}>{end}</span> : null}
      </div>
      {children}
    </li>
  )
}

type MenuEntry = { id?: string; label?: string; icon?: string; heading?: string; sep?: boolean; at?: string; in?: string; typed?: boolean }
const OTHER = MN.SCHEDULE_OTHER as { placeholder: string; label: string; button: string }

/** A task's one menu, in its row's ⋯ and its chat's, as 3.0's (core/menus.js taskMenu): Pin or Unpin; a task not started
 *  yet also Start later (SHEP-38): a few times, or one typed in herdr-task's words (Other time…), and a scheduled one
 *  Start now and Unschedule. What herdr-task refuses (a time it doesn't know) shows under it, the menu kept open. */
function TaskActions({ task: t, close }: { task: Task; close: () => void }) {
  const [typing, setTyping] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const go = async (when: Parameters<typeof scheduleTask>[1]) => {
    setBusy(true)
    setError(null)
    const r = await scheduleTask(t, when).catch((e: Error) => ({ ok: false, error: e.message }))
    setBusy(false)
    if (r?.ok === false) setError(r.error ?? "Couldn't schedule it.")
    else close()
  }
  const watch = !!t.browser?.open && registry.taskPanel.some((i) => i.id === 'browser')
  const items = (MN.taskMenu as (o: object) => MenuEntry[])({ pinned: !!t.pinned, status: t.archived ? null : t.status, browser: watch })
  return (
    <>
      {items.map((it, i) => {
        if (it.sep) return <MenuSeparator key={`sep${i}`} />
        if (it.heading) return <MenuLabel key={it.heading}>{t.status === 'scheduled' && t.sub ? `${it.heading} · ${capital(t.sub)}` : it.heading}</MenuLabel>
        if (it.id === 'schedule')
          return <MenuItem key={it.label} disabled={busy} icon={<ClockIcon className={ic} />} onClick={() => void go(it.in ? { in: it.in } : { at: it.at })}>{it.label}</MenuItem>
        if (it.id === 'schedule-other')
          return typing ? (
            <div key="other">
            <form className="flex items-center gap-2 px-2 py-1 phone:px-3" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void go({ at: text }) }}>
              <input name="when" aria-label={OTHER.label} autoFocus placeholder={OTHER.placeholder} value={text} disabled={busy}
                onChange={(e) => { setText(e.target.value); setError(null) }}
                className={clsx(field, 'h-7 min-w-0 flex-1 rounded-md bg-bg px-2 text-[0.8125rem] max-sm:text-base/6 phone:h-9')} />
              <button type="submit" disabled={busy || !text.trim()} className="press-dim h-7 shrink-0 rounded-md bg-bubble px-2.5 text-[0.75rem] font-medium text-fg enabled:hover:bg-sel disabled:opacity-40 phone:h-9 phone:px-3 phone:text-[0.8125rem]">{OTHER.button}</button>
            </form>
            {/* what herdr-task refused, under the field, never widening the menu */}
            {error ? <p role="alert" className="w-0 min-w-full px-2 pb-1.5 text-[0.75rem]/4 text-need-fg phone:px-3 phone:text-[0.8125rem]/5">{error}</p> : null}
            </div>
          ) : (
            <MenuItem key="other" disabled={busy} icon={<ClockIcon className={ic} />} onClick={() => setTyping(true)}>{it.label}</MenuItem>
          )
        if (it.id === 'start-now') return <MenuItem key="now" disabled={busy} icon={<PlayIcon className={ic} />} onClick={() => void go({ now: true })}>{it.label}</MenuItem>
        if (it.id === 'unschedule') return <MenuItem key="off" disabled={busy} icon={<XIcon className={ic} />} onClick={() => void go({ off: true })}>{it.label}</MenuItem>
        if (it.id === 'browser') return <MenuItem key="browser" icon={<MonitorIcon className={ic} />} onClick={() => { close(); openBrowser(t.id) }}>{it.label}</MenuItem>
        if (it.id === 'done') return <MenuItem key="done" icon={<CheckIcon className={ic} />} onClick={() => { close(); setMarking(t) }}>{it.label}</MenuItem>
        return (
          <MenuItem key={it.label} icon={t.pinned ? <UnpinIcon className={ic} /> : <PinTaskIcon className={ic} />} onClick={() => { close(); void pinTask(t, !t.pinned).catch(() => undefined) }}>
            {it.label}
          </MenuItem>
        )
      })}
      {error && !typing ? <p role="alert" className="w-0 min-w-full px-2 pt-1 pb-1.5 text-[0.75rem]/4 text-need-fg phone:px-3 phone:text-[0.8125rem]/5">{error}</p> : null}
    </>
  )
}

/** #1157: Mark done…, asked first (its words core/confirm.js MARK_DONE): done as it is, nothing merged */
let marking: Task | null = null
const markListeners = new Set<() => void>()
function setMarking(t: Task | null) {
  marking = t
  for (const l of markListeners) l()
}

function ConfirmDone() {
  const t = useSyncExternalStore(
    (l) => {
      markListeners.add(l)
      return () => void markListeners.delete(l)
    },
    () => marking,
  )
  return t ? <DoneBox key={`${t.place}:${t.id}`} t={t} /> : null
}

function DoneBox({ t }: { t: Task }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const go = async () => {
    setBusy(true)
    setError(null)
    const r = await closeTask(t).catch((e: Error) => ({ ok: false, error: e.message }))
    setBusy(false)
    if (r?.ok === false) return setError(r.error || "Couldn't mark it done.")
    setMarking(null)
  }
  return (
    <Dialog
      title={CF.MARK_DONE.title(t.id)}
      safe
      onCancel={() => setMarking(null)}
      buttons={
        <Primary disabled={busy} onClick={go}>
          {CF.MARK_DONE.verb}
        </Primary>
      }
    >
      <p>{CF.MARK_DONE.detail}</p>
      {t.branch ? <p className="mt-1.5">{CF.MARK_DONE.branch(t.branch)}</p> : null}
      {error ? <p role="alert" className="mt-1.5 text-need-fg">{error}</p> : null}
    </Dialog>
  )
}

/** The row's menu: the task's own (Pin or Unpin) */
function TaskMenu({ t, menu }: { t: Task; menu: RowMenuState }) {
  const Actions = registry.views.taskActions ?? TaskActions
  return (
    <RowMenu menu={menu} label={t.id}>
      <Actions task={t} close={menu.close} />
    </RowMenu>
  )
}

/** where a task is, as its row says it: its machine and space, each only where neither the view nor its group's
 *  heading says it ("vm-web · gtm") */
function whereOf(snap: Snapshot, t: Task, names: TaskGroup['names']) {
  const p = placeOf(snap, t.place)
  // the machine is the task's own (t.on), not its space's: a task whose space isn't listed falls back to the home
  // space, on the main machine, and would show that machine's name
  const m = names.machine ? machineName(snap.machines, t.on) : undefined
  return [m, names.project ? (t.listName || p.name) : undefined].filter((x): x is string => !!x)
}

/** a list's automations: snap.automations holds them by place id (a list no space works in: by its own key, in
 *  every list but one narrowed to places); within the scope menu's pick */
function autosIn(snap: Snapshot, chips: string[], inScope: (space: string, name: string) => boolean) {
  return Object.entries(snap.automations ?? {}).filter(([k]) => inList(snap, chips, k)).flatMap(([k, v]) => v.filter((a) => inScope(k.replace(/^p:/, ''), a.listName ?? '')))
}

/** a task in Needs you as its row shows it: one there for its agent's alert (working all the same) shows red, with the
 *  alert's words */
function waitingRow(t: Task, ws: Waiting[]): Task {
  const w = ws.find((x) => x.task === t.id)
  if (w?.type !== 'alert' || !w.alert) return t
  const cut = w.alert.title.indexOf(' · ')
  return { ...t, status: 'need', sub: fit(cut < 0 ? w.alert.title : w.alert.title.slice(cut + 3)) }
}

/** a task the search finds, as the window's (mods/tasks found()): by its id, title, status line or pull request's
 *  number, or where it is: its space or list, and machine */
function found(snap: Snapshot, t: Task, q: string) {
  const p = placeOf(snap, t.place)
  return matches(q, refOf(t.id), t.name, t.sub, t.report?.msg, t.pr && `#${t.pr.number}`, t.listName, p.name, machineName(snap.machines, t.on))
}

/** what an automation's row says of where it is: its machine (with more than one) and space, whatever the grouping,
 *  as the Automations group sits under no machine or space heading (core/tasks.js autoWhere) */
function autoWhere(snap: Snapshot, a: Automation) {
  return (TK.autoWhere as (m: string, s?: string, multi?: boolean) => string | null)(machineName(snap.machines, a.machine || snap.host), a.listName, multiMachine(snap)) ?? undefined
}

/** an automation set off by another folder's task events (--from): by what and where ("On merges in vm-b · skepr") */
function autoFrom(snap: Snapshot, a: Automation) {
  const f = a.from
  return f ? (TK.fromLine as (e: string[], w: string) => string)(f.events, `${machineName(snap.machines, f.machine || snap.host)} · ${f.place}`) : undefined
}

/** An automation (herdr-task auto), as the window's row (mods/tasks autoRow): its mark, its name (no id), when it runs
 *  next at the first line's end; on the second line why it won't run as planned (Didn't start, the error in its
 *  label; Paused), else what sets it off from another folder (--from). A tap opens the task it added last. Only agents
 *  add or change automations. */
function AutoRow({ a, where, from }: { a: Automation; where?: string; from?: string }) {
  return (
    <Line
      glyph={<RepeatIcon className={clsx('size-3.5', a.error ? 'text-need' : 'text-fg3')} />}
      title={a.name}
      dim={!a.on}
      sub={a.error ? (a.failed === 'from' ? a.error : "Didn't start") : !a.on ? 'Paused' : from}
      meta={a.nextAt ? day(a.nextAt) : undefined}
      where={where}
      tip={a.error}
      onOpen={a.task ? () => openTask(a.task!) : undefined}
    />
  )
}

/** The toggle under the search box: group by status or by place (SHEP-182), kept on this device */
function ByToggle() {
  const by = useUI((u) => u.groups)
  const opt = (k: GroupBy, label: string) => (
    <button key={k} type="button" role="radio" aria-checked={by === k} onClick={() => setGroup(k)}
      className="press inline-flex h-6 items-center rounded-full px-3 text-[0.75rem] text-fg2 hover:text-fg aria-checked:bg-sel aria-checked:text-fg coarse:h-8 phone:h-8 phone:px-4 phone:text-[0.875rem]">
      {label}
    </button>
  )
  return (
    <div role="radiogroup" aria-label="Group by" className="flex items-center gap-0.5 px-2.5 pt-2 phone:px-3.5">
      <span className="pr-1.5 text-[0.75rem] text-fg3 phone:text-[0.875rem]">Group by</span>
      {opt('status', 'Status')}
      {opt('place', 'Place')}
    </div>
  )
}

function TaskList(_: { placeId: string }) {
  const snap = useSnap()!
  const view = useStore((s) => listView(s.ui, snap))
  const key = view.key
  const by = useUI((u) => u.groups)
  const allDone = useUI((u) => u.allDone)
  const shut = useUI((u) => u.shut)
  const archived = useUI((u) => u.archived === key)
  const here = useUI((u) => u.thisSpace && view.chips.length === 1 && view.chips[0] === u.place)
  const q = useUI((u) => filterOf(u, view.search, 'tasks'))
  const place = placeOf(snap, getState().ui.place)
  const asked = useUI((u) => u.taskSearch)
  const scoped = useScope(snap)
  // the Waits on you row open in place, and what was answered in one (SF-37)
  // the phone is as before (SF-37): a tap opens the task
  const phone = useUI((u) => u.device === 'phone')
  const openRow = useUI((u) => u.taskRow)
  const setOpenRow = (id: string | null) => setUI({ taskRow: id })
  const [answered, setAnswered] = useState<Answered>(() => new Map())
  // a task moving to another group glides there; a new one fades in; what a filter, Show more or a fold leaves just shows
  const list = useRef<HTMLDivElement>(null)
  useFlip(list, `${key}|${by}|${q}|${allDone.join()}|${shut.join()}`)
  // headings stay on screen while their group scrolls under the search field (it is sticky too): --stick is its height
  useLayoutEffect(() => {
    const el = list.current
    const box = el?.parentElement?.querySelector<HTMLElement>('[data-filter]')
    if (!el) return
    el.style.setProperty('--stick', '0px')
    if (!box) return
    const seen = new ResizeObserver(() => el.style.setProperty('--stick', `${box.offsetHeight}px`))
    seen.observe(box)
    return () => seen.disconnect()
  }, [archived, asked, !!q])
  const [, setMinute] = useState(0)
  const projectNow = !useUI((u) => u.device === 'phone') && !!scoped.scope && !q && !archived
  // running times move on by the minute; Esc goes back to all projects, once nothing open is left to close
  useEffect(() => {
    if (!projectNow) return
    const every = setInterval(() => setMinute((n) => n + 1), 60000)
    const on = (e: KeyboardEvent) => {
      const u = getState().ui
      if (e.key !== 'Escape' || e.defaultPrevented || u.task || u.search || (e.target as HTMLElement)?.closest?.('input, textarea, [role=menu], [role=dialog]')) return
      e.preventDefault()
      // a row open under the folded waits isn't on screen: Esc goes back at once
      // a goal's view goes back to its project, as its ‹ does
      const { bucket, goal } = splitScope(u.taskScope)
      setUI(u.taskRow && u.shut.includes(`project|waits:${bucket}`) ? { taskRow: null } : { taskScope: goal ? bucket : '', cur: 0 })
    }
    addEventListener('keydown', on)
    return () => { clearInterval(every); removeEventListener('keydown', on) }
  }, [projectNow])
  if (archived) return <ArchivedList list={view} />
  const loaded = !!snap.places.length || !!snap.tasks.length
  // what the search field holds: only what matches it shows, in its group (the window's matches())
  // Needs you, one rule for every view (SHEP-250): only tasks (SHEP-255), in its group (kernel taskGroups)
  // the scope menu (SF-39): a project's tasks only, its waits and summary included
  // a scoped panel is its project's view (SF-40), however the list is grouped; searching, its tasks show as a list
  const project = !phone && !!scoped.scope && !q
  // all of the view holds to Only this space, as the window's does: its waits, what runs and the queue alike
  const mine = scoped.scope ? { ...snap, tasks: snap.tasks.filter((t) => scoped.has(t) && (!project || inList(snap, view.chips, t.place))) } : snap
  const ws = needsYou(mine)
  const waitsOf = (id: string) => cardsOf(snap.needs, id, snap.tasks.find((x) => x.id === id)?.needsSince)
  const live = tasksIn(mine, view).filter((t) => !q || found(snap, t, q))
  const autos = autosIn(snap, view.chips, scoped.hasAt).filter((a) => !q || matches(q, a.name, a.listName, a.machine ? machineName(snap.machines, a.machine) : undefined))
  const footer = q ? null : registry.tasksFooter.map((F, i) => <F key={i} place={place} list={view} />)
  // searching, Done and archived tasks are in it too, each group whole and open, folded shut or not
  // the search field: only on demand (F, the scope menu), or while it holds words; the phone's is always there
  const searching = phone || !!q || asked
  const grouping = project ? 'status' : by
  const all = q
    ? filteredGroups(mine, view, '', { groups: by }).map((g) => keepTasks(g, (t) => found(snap, t, q))).filter((g) => g.tasks.length)
      .map((g) => ({ ...g, count: g.tasks.length, more: 0, less: false, shut: false }))
    : shownGroups(mine, view, { groups: grouping, allDone, shut })
  // a row answered here leaves at once, not when the list hears of it (SF-37)
  const groups = all.map((g) => (g.key.startsWith('you:') && g.key !== 'you:accept'
    ? { ...g, tasks: g.tasks.filter((t) => !gone(answered, t.id, waitsOf(t.id))), waits: g.waits?.filter((w) => !gone(answered, w.task, waitsOf(w.task))) }
    : g)).filter((g) => !g.key.startsWith('you:') || g.tasks.length).map((g) => (g.key.startsWith('you:') ? { ...g, count: g.tasks.length } : g))
  // what a wait holds up, over every task: it goes first in its group and says how many (SF-39); else as they came,
  // oldest first. Sorted here, once, so the rows drawn, the keys and the row after an answer agree.
  const held = unblocks(snap.tasks.filter((t) => !t.archived).map(entryOf))
  const holdsOf = (t: Task) => held.get(entryId(t.id)) ?? 0
  if (!phone) for (const g of groups) if (g.key.startsWith('you:')) g.tasks = [...g.tasks].sort((a, b) => Number(holdsOf(b) > 0) - Number(holdsOf(a) > 0))
  // the project view's folds, remembered: its waits, its Done today
  const waitsOpen = project && shut.includes(`project|waits:${scoped.scope}`)
  const doneOpen = project && shut.includes(`project|done:${scoped.scope}`)
  const answerRows = phone || (project && !waitsOpen) ? [] : groups.find((g) => g.key === 'you:answer')?.tasks.filter((t) => waitsOf(t.id).length).map((t) => t.id) ?? []
  const toggleRow = (id: string) => setUI((u) => ({ taskRow: u.taskRow === id ? null : id }))
  const answer = (t: Task, need: Need) => {
    const now = markAnswered(answered, t.id, need)
    setAnswered(now)
    // still waiting after all, it comes back by itself
    setTimeout(() => setAnswered((a) => new Map(a)), ANSWERED_MS + 100)
    if (!gone(now, t.id, waitsOf(t.id))) return
    setOpenRow(null)
    const next = nextRow(answerRows, t.id)
    if (next) requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-flip="${CSS.escape(next)}"] > button`)?.focus())
  }
  const inPlace = (kind: string) => answersInPlace(phone, kind)
  // what a row of the Answer section does in place; nothing for one with no card (it opens its task, as before)
  const answerOf = (t: Task, kind: string): RowAnswer | undefined => {
    const cards = openCards(answered, t.id, waitsOf(t.id))
    if (!cards.length) return undefined
    const [first] = cards
    const line = cards.length === 1 ? first.question?.line : undefined
    const button: RowAnswer['button'] = line
      ? { label: 'Allow', primary: true, run: () => act({ type: 'answer', chat: first.chat, question: first.id, choice: 0, from: 'tasks' }).then((r) => (r?.ok === false ? toggleRow(t.id) : answer(t, first)), () => toggleRow(t.id)) }
      : kind === 'terminal' ? { label: 'Terminal', run: () => openTerminal(first.chat) }
        : WORDS.includes(kind) ? { label: 'Reply', run: () => toggleRow(t.id) }
          : kind === 'board' ? { label: 'Answer', run: () => toggleRow(t.id) } : undefined
    return { open: openRow === t.id, toggle: () => toggleRow(t.id), line, button }
  }
  // Waits on you (SF-36, Status): its sections first, then Pinned; under them the summary (SF-39): a line per project with
  // work running, and one dim line that unfolds everything else (the rest groups, Automations, Archived). Searching, everything
  // shows as before; the phone keeps SF-36's folded line.
  const folded = !q && grouping === 'status'
  const youGroups = groups.filter((g) => g.key.startsWith('you:'))
  const restGroups = folded ? groups.filter((g) => !g.key.startsWith('you:') && g.key !== 'pinned' && g.key !== 'archived') : []
  const unfolded = shut.includes(`${key}|${REST_OPEN}`)
  const entries = mine.tasks.filter((t) => !t.archived).map(entryOf)
  const lines = phone ? [] : buckets(entries, scoped.projects, { dark: document.documentElement.dataset.theme === 'dark', fold: scoped.fold }).filter(lineShows)
  // the phone's folded line, as SF-36 left it: what is under way in each space (the summary's words), a tap lists it
  const [phoneLoad, setPhoneLoad] = useState<string | null>(null)
  const spaceOf = (t: Task) => t.listName || placeOf(snap, t.place).name
  const loads = !phone ? [] : phoneLines(mine.tasks, spaceOf)
  const listing = folded && phone && unfolded && loads.some(([n]) => n === phoneLoad) ? phoneLoad : null
  const restOpen = !folded || (unfolded && !listing)
  const listed = !listing ? [] : live.filter((t) => UNDER_WAY.includes(t.status) && !t.archived && spaceOf(t) === listing)
  const hidden = project ? groups.filter((g) => !waitsOpen || !g.key.startsWith('you:')) : restOpen ? [] : restGroups
  const waitOf = (g: TaskGroup, t: Task) => g.waits?.find((w) => w.task === t.id)
  const countOf = (k: string) => restGroups.find((g) => g.key === k)?.count ?? 0
  const doneToday = live.filter((t) => t.status === 'done' && !t.archived && !t.pinned && isToday(t.doneAt)).length
  const more = nextLine(entries, [[STATUS.working, countOf('work')], [STATUS.merging, countOf('merging')], ['Done', countOf('done')],
    ['Automations', autos.length], ['Archived', archivedIn(mine, view).length]], { open: restOpen, done: doneToday })
  // nothing at all of its own to sum up
  const bare = !entries.length && !autos.length
  const restParts: [string, number][] = [['Working', countOf('work')], ['Merging', countOf('merging')], ['Queued', countOf('queued')], ['Scheduled', countOf('scheduled')]]
  const restWords = phoneRest(restParts, countOf('done'), doneToday, restOpen)
  // the project view (SF-40): what waits (its you: groups), then running, then the queue in order, then done today
  const waitIds = youGroups.flatMap((g) => g.tasks.map((t) => entryId(t.id)))
  const waiting = new Set([...waitIds, ...ws.map((w) => entryId(w.task))])
  const byId = new Map(mine.tasks.map((t) => [entryId(t.id), t]))
  const usual = project ? usualTime(mine.tasks.map(entryOf)) : null
  const running = project ? workingOf(entries, waiting) : []
  const queue = project ? queueRows(entries, waiting) : []
  const done = project ? doneTodayOf(entries) : []
  const everyone = project ? snap.tasks.filter((t) => !t.archived).map(entryOf) : []
  const tasksAt = (es: { id: string }[]) => es.flatMap((e) => byId.get(e.id) ?? [])
  // what the keyboard walks: the rows on screen
  const order = project
    ? [...youGroups.filter((g) => !hidden.includes(g)).flatMap((g) => g.tasks), ...tasksAt(running), ...tasksAt(queue.map((r) => r.entry)), ...(doneOpen ? tasksAt(done) : [])]
    : [...groups.filter((g) => !hidden.includes(g)).flatMap((g) => g.tasks), ...listed]
  const nothing = !project && !groups.length && !autos.length
  // searching, the archived tasks that match come last, after the automations
  const archivedGroup = groups.find((g) => g.key === 'archived')
  // and after them To do, which only a search shows (SF-59)
  const laterGroup = groups.find((g) => g.key === LATER)
  const autoShut = !q && shut.includes(`${key}|automations`)
  const autoGroup = autos.length ? (
    <div key="automations" data-flip="automations">
      <GroupHeading label="Automations" count={autos.length} flip="group:automations" fold={q ? undefined : { shut: autoShut, toggle: () => toggleShut(key, 'automations') }} />
      {autoShut ? null : <List>{autos.map((a) => <AutoRow key={`${a.machine ?? ''}:${a.listName}:${a.name}`} a={a} where={autoWhere(snap, a)} from={autoFrom(snap, a)} />)}</List>}
    </div>
  ) : null
  let lastOn: string | undefined
  const renderGroup = (g: ReturnType<typeof shownGroups>[number]) => {
        const fold: Fold | undefined = q || g.key.startsWith('you:') ? undefined : { shut: g.shut, toggle: (all) => toggleShut(key, g.key, all ? groups.filter((x) => x !== g).map((x) => x.key) : []) }
        const row = (t: Task) => <TaskRow key={t.id} t={g.key === 'need' ? waitingRow(t, ws) : t} ix={order.indexOf(t)} where={whereOf(snap, t, g.names)} wait={waitOf(g, t)} answer={g.key === 'you:answer' && inPlace(waitOf(g, t)?.kind ?? '') ? answerOf(t, waitOf(g, t)?.kind ?? '') : undefined} holds={g.key.startsWith('you:') && !phone ? holdsOf(t) : undefined} />
        // Needs you: oldest first, as the phone lists them
        const rank = (k: string) => { const i = ws.findIndex((w) => w.task === k); return i < 0 ? ws.length : i }
        const rows = <List>{g.key === 'need'
          ? g.tasks.map((t) => ({ r: rank(t.id), el: row(t) })).sort((a, b) => a.r - b.r).map((x) => x.el)
          : g.tasks.flatMap((t) => (g.key === 'you:answer' && inPlace(taskKind(t)) && openRow === t.id && waitsOf(t.id).length
              ? [row(t), <AnswerCards key={`cards:${t.id}`} taskId={t.id} needs={openCards(answered, t.id, waitsOf(t.id))} snap={snap}
                  kinds={(n) => (n.id === 'attention' ? taskKind(t) : 'card')} onDone={(n) => answer(t, n)} onClose={() => toggleRow(t.id)} />]
              : [row(t)]))}</List>
        // by place: a space's work under its name, under its machine's name where more show; both fold
        if (g.on !== undefined) {
          const mShut = !q && shut.includes(`${key}|m:${g.on}`)
          const first = g.on !== lastOn
          lastOn = g.on
          const mine = groups.filter((x) => x.on === g.on)
          const head = view.level === 0 && first ? <MachineHeading name={g.machine ?? g.on} machine={snap.machines?.find((x) => x.machine === g.on)} count={mine.reduce((n, x) => n + x.count, 0)} fold={q ? undefined : { shut: mShut, toggle: () => toggleShut(key, `m:${g.on}`) }} /> : null
          if (view.level === 0 && mShut) return head ? <div key={g.key}>{head}</div> : null
          return (
            <div key={g.key}>
              {head}
              <SpaceHeading group={g} count={g.count} fold={fold} />
              {/* its tasks indented under the space's heading */}
              {g.shut ? null : <div className="pl-5 phone:pl-6">{rows}</div>}
            </div>
          )
        }
        // Done, shut: only its count, a quiet line, until opened
        if (g.key === 'done' && g.shut) {
          return <DoneLine key="done" total={g.count} today={doneToday} onClick={() => toggleShut(key, DONE_OPEN)} />
        }
        const doneFold: Fold | undefined = g.key === 'done' && !q ? { shut: false, toggle: () => toggleShut(key, DONE_OPEN) } : fold
        return (
          <div key={g.key}>
            {g === youGroups[0] && !project ? <YouHeading note={headLine(youGroups.flatMap((x) => x.waits?.map((w) => w.since) ?? []))} /> : null}
            <GroupHeading label={g.label} note={g.note} count={g.count} flip={`group:${g.key}`} fold={doneFold} />
            {g.shut ? null : rows}
            {g.more || g.less ? (
              <div data-flip={`more:${g.key}`}>
                <DoneToggle more={g.more} onClick={() => toggleAllDone(key, g.key)} />
              </div>
            ) : null}
          </div>
        )
  }
  const projectRow = (t: Task, as: ProjectRow) => <TaskRow key={t.id} t={t} ix={order.indexOf(t)} as={as} />
  const queued = (r: QueueRow, t: Task) => {
    const words = queueWords(r, queue, everyone, waiting, usual)
    const at = r.kind === 'scheduled' && t.startsAt ? day(t.startsAt) : ''
    const Glyph = r.kind === 'scheduled' ? CalendarIcon : r.kind === 'blocked' ? LockClosedIcon : null
    return projectRow(t, {
      glyph: Glyph ? <Glyph aria-hidden className={clsx('size-3.5', r.kind === 'scheduled' ? 'text-focus' : r.urgent ? 'text-need-fg' : 'text-fg3')} /> : <span className="text-[0.75rem] text-fg3 tabular-nums">{r.n}</span>,
      note: [at, words].filter(Boolean).join(' · ') || undefined,
      tone: r.urgent ? 'text-need-fg' : r.kind === 'scheduled' ? 'text-focus' : 'text-fg3',
    })
  }
  const projectView = () => (
    <>
      {running.length ? (
        <div key="running">
          <PartHeading label="Working" note={running.length} />
          <List>{running.flatMap((e) => {
            const t = byId.get(e.id)
            if (!t) return []
            const time = workingTime(e, usual)
            return [projectRow(t, { meta: time.text || undefined, late: time.late, tone: 'text-fg3' })]
          })}</List>
        </div>
      ) : null}
      {queue.length ? (
        <div key="queue">
          <PartHeading label="Next" note="in order" />
          <List>{queue.flatMap((r) => { const t = byId.get(r.entry.id); return t ? [queued(r, t)] : [] })}</List>
        </div>
      ) : null}
      {done.length ? (
        <div key="done-today">
          <DoneToday count={done.length} open={doneOpen} onToggle={() => toggleShut('project', `done:${scoped.scope}`)} />
          {doneOpen ? <List>{tasksAt(done).map((t) => <TaskRow key={t.id} t={t} ix={order.indexOf(t)} />)}</List> : null}
        </div>
      ) : null}
      {loaded && !waitIds.length && !running.length && !queue.length && !done.length && !(scoped.goalOf && !scoped.goalOf.total) ? <Empty className="pt-3 text-fg3">{NOTHING_NOW}</Empty> : null}
      {/* a goal: its page in the planner; "No tasks yet" for one with none */}
      {loaded && scoped.goalOf ? <GoalEnd goal={scoped.goalOf} empty={!running.length && !queue.length && !done.length} /> : null}
    </>
  )
  return (
    <>
      {searching ? (
        <TaskFilter listKey={view.search} order={order} onEnter={(t) => (answerRows.includes(t.id) ? (toggleRow(t.id), true) : false)} />
      ) : (
        // F (plugins/keyboard) finds no field: it opens one through this
        <button type="button" hidden data-filter-open onClick={() => setUI({ taskSearch: true })} />
      )}
      {phone ? <ByToggle /> : null}
      <div ref={list} data-tasks-list="" className="relative">
        <ListWarnings warnings={snap.listWarnings} />
        {!loaded ? <Empty className="pt-3 text-fg3">Reading tasks…</Empty> : null}
        {/* nothing waits (SF-39): one line, then only the summary */}
        {loaded && folded && !phone && !project && !youGroups.length && !bare && !lines.length ? <Calm at={lastAnswer(entries)} /> : null}
        {project && waitIds.length ? <WaitsLine sinces={youGroups.flatMap((x) => x.waits?.map((w) => w.since) ?? [])} open={waitsOpen} onToggle={() => toggleShut('project', `waits:${scoped.scope}`)} /> : null}
        {/* Waits on you (SF-36): its sections, Pinned, then the summary */}
        {groups.filter((g) => g !== archivedGroup && g !== laterGroup && !hidden.includes(g) && !restGroups.includes(g)).map(renderGroup)}
        {project ? projectView() : null}
        {folded && phone && (restGroups.length || loads.length) ? <RestLine words={restWords} loads={loads} open={unfolded} loadKey={listing} onToggle={() => toggleShut(key, REST_OPEN)} onLoad={(k) => { setPhoneLoad(phoneLoad === k ? null : k); if (!unfolded) toggleShut(key, REST_OPEN) }} /> : null}
        {folded && !phone && !project && loaded && (lines.length || more) ? (
          <Summary lines={lines} more={more} open={restOpen} onLine={(k) => setUI({ taskScope: k, cur: 0 })} onAdd={(l) => openNewTask({ key: l.key, ...(l.key === 'none' ? folderIn(snap, l.key) : {}) })} onMore={() => toggleShut(key, REST_OPEN)} />
        ) : null}
        {listing ? (
          <div key="listing" data-flip="group:listing">
            <GroupHeading label={`${listing} · under way`} count={listed.length} flip="group:listing" fold={{ shut: false, toggle: () => setPhoneLoad(null) }} />
            {listed.length
              ? <List>{listed.map((t) => <TaskRow key={t.id} t={t} ix={order.indexOf(t)} where={whereOf(snap, t, { machine: view.level === 0, project: false })} />)}</List>
              : <Empty className="pt-0.5 text-fg3">Its tasks wait on you, above.</Empty>}
          </div>
        ) : null}
        {restOpen && !project ? restGroups.map(renderGroup) : null}
        {/* Automations: their own group, last */}
        {(restOpen && !project) || phone ? autoGroup : null}
        {/* nothing at all: said once, never "yet" (3.0's) */}
        {loaded && nothing && !q ? <Empty className="pt-3 text-fg3">{live.some((t) => t.status === 'todo') ? NOTHING_NOW : here ? `Nothing in ${place.name}.` : snap.tasks.length ? 'Nothing to do.' : 'No tasks on any machine. Ask an Assistant to plan some.'}</Empty> : null}
        {archivedGroup ? (
          <div key="archived">
            <GroupHeading label="Archived" count={archivedGroup.tasks.length} flip="group:archived" />
            <List>
              {archivedGroup.tasks.map((t) => <TaskRow key={t.id} t={t} ix={order.indexOf(t)} where={whereOf(snap, t, { machine: view.level === 0, project: true })} />)}
            </List>
          </div>
        ) : null}
        {laterGroup ? renderGroup(laterGroup) : null}
        {q && !groups.length && !autos.length ? <Empty className="pt-3 text-fg3">No tasks match “{q}”.</Empty> : null}
        {(restOpen && !project) || phone ? footer : null}
      </div>
    </>
  )
}

/** By place: a machine's name over its spaces (when more than one machine has tasks); folds them all */
/** a machine's heading in Place: its mark (emoji, a monitor for this computer, a server) and its name, muted and regular,
 *  as the Spaces sidebar's machine rows; the hierarchy is the icon and the indent, not weight */
function MachineHeading({ name, machine, count, fold }: { name: string; machine?: Machine; count: number; fold?: Fold }) {
  return (
    <FoldHeading name={name} fold={fold} flip={`machine:${name}`} count={count} className="pt-4" sticky>
      <span className="flex min-w-0 items-center gap-1.5 text-[0.8125rem] text-fg2 phone:text-base">
        <MachineGlyph m={machine} />
        <h3 className="min-w-0 truncate font-normal">{name}</h3>
      </span>
    </FoldHeading>
  )
}

/** a machine's mark, as the Spaces sidebar draws it */
function MachineGlyph({ m }: { m?: Machine }) {
  if (m?.emoji) return <span data-icon="emoji" aria-hidden className="-mr-0.5 grid w-[15px] shrink-0 place-items-center text-[0.9375rem] leading-none phone:w-4 phone:text-base">{m.emoji}</span>
  const Plain = m?.here ? MonitorIcon : ServerIcon
  return <Plain className="size-[15px] shrink-0 -mr-0.5 text-fg3 phone:size-4" />
}

/** a heading's fold: shut or open, and what a tap does (all: Alt/Option held, its siblings go the same way) */
type Fold = { shut: boolean; toggle: (all: boolean) => void }

/**
 * A heading that folds what is under it away, as the sidebar's tree does: the whole heading is the button, the
 * sidebar's chevron where the rows' dots are, its count at the end, shut or open. Alt/Option-click takes its siblings
 * with it. Without a fold (filtering: every match shows) it is just the heading, in the same place.
 */
function FoldHeading({ name, fold, flip, className, children, count, sticky }: { name: string; fold?: Fold; flip?: string; className?: string; children: ReactNode; count?: number; sticky?: boolean }) {
  const Icon = fold?.shut ? NextIcon : DownIcon
  const inner = (
    <>
      {fold ? <Icon aria-hidden className={clsx(ic, '-mx-px text-fg3 group-hover/h:text-fg phone:mx-0')} /> : <span aria-hidden className={clsx(ic, '-mx-px phone:mx-0')} />}
      {children}
      {/* its count right by its name ("Ready 2"), not across the panel */}
      {count ? <span className="shrink-0 text-[0.75rem] text-fg3 tabular-nums phone:text-[0.875rem]">{count}</span> : null}
    </>
  )
  const look = 'flex min-h-8 w-full items-center gap-3 rounded-row px-2 text-left phone:min-h-11 phone:px-3'
  return (
    <div data-flip={flip} data-heading={name} className={clsx('px-1.5 phone:px-2', sticky && 'sticky top-(--stick,0px) z-1 bg-bg', className)}>
      {fold ? (
        <button
          type="button"
          aria-expanded={!fold.shut}
          onClick={(e) => fold.toggle(e.altKey)}
          className={clsx(look, 'press group/h cursor-pointer outline-none select-none hover:bg-hover keys:focus-visible:shadow-[inset_0_0_0_1.5px_var(--color-focus)] coarse:min-h-11')}
        >
          {inner}
        </button>
      ) : (
        <div className={look}>{inner}</div>
      )}
    </div>
  )
}

/** A group's label (Working, Done, a space): folds its tasks away, and its Show all with them */
function GroupHeading({ label, note, count, flip, fold }: { label: string; note?: string; count: number; flip?: string; fold?: Fold }) {
  return (
    <FoldHeading name={label} fold={fold} flip={flip} count={count} className="pt-3">
      <span className="min-w-0 truncate text-[0.75rem] font-medium text-fg2 phone:text-[0.875rem]">
        {label}
        {/* by space on All machines, the machine it is on */}
        {note ? <span className="font-normal opacity-75"> · {note}</span> : null}
      </span>
    </FoldHeading>
  )
}

/** By place: a space's name over its work, its emoji beside it if it has one; the whole heading folds it */
function SpaceHeading({ group: g, count, fold }: { group: Pick<TaskGroup, 'label' | 'emoji' | 'key'>; count: number; fold?: Fold }) {
  return (
    // indented under its machine's heading, its icon (the space's emoji, else #) level with the machine's name's room
    <FoldHeading name={g.label} fold={fold} flip={`group:${g.key}`} count={count} className="pt-2 pl-5 phone:pl-6" sticky>
      <span className="flex min-w-0 items-center gap-1.5 text-[0.8125rem] text-fg2 phone:text-base">
        {g.emoji ? <span data-icon="emoji" aria-hidden className="-mr-0.5 grid w-[15px] shrink-0 place-items-center text-[0.9375rem] leading-none phone:w-4 phone:text-base">{g.emoji}</span> : <HashIcon className="size-[15px] shrink-0 -mr-0.5 text-fg3 phone:size-4" />}
        <span className="min-w-0 truncate">{g.label}</span>
      </span>
    </FoldHeading>
  )
}

/** Waits on you (SF-36): the heading over its sections, with how many wait and the oldest ("5 wait · oldest 2 h 10 m") */
function YouHeading({ note }: { note: string }) {
  return (
    <div data-flip="you" className="px-1.5 pt-3 phone:px-2">
      <div className="flex min-h-8 items-center gap-3 px-2 phone:min-h-11 phone:px-3">
        <span aria-hidden className={clsx(ic, '-mx-px phone:mx-0')} />
        <h2 className="min-w-0 truncate text-[0.875rem] font-semibold text-fg phone:text-base">Waits on you</h2>
        {note ? <span className="shrink-0 text-[0.75rem] text-fg3 tabular-nums phone:text-[0.875rem]">{note}</span> : null}
      </div>
    </div>
  )
}

/** Everything else in one line, "Working 6 · Queued 7 · 12 done today" (a tap unfolds it), and under it what is under way in
 *  each space ("2/3 · Next 4"); a tap on one lists that space's tasks (a second tap puts it away) */
function RestLine({ words, loads, open, loadKey, onToggle, onLoad }: { words: string; loads: [string, string][]; open: boolean; loadKey: string | null; onToggle: () => void; onLoad: (name: string) => void }) {
  const Icon = open ? DownIcon : NextIcon
  return (
    <div data-flip="group:rest" className="px-1.5 pt-2 phone:px-2">
      {/* nothing folded to say (all that is under way waits above): the lines alone */}
      {words ? <button type="button" aria-expanded={open} onClick={onToggle}
        className="press flex min-h-8 w-full items-center gap-3 rounded-row px-2 text-left text-[0.75rem] text-fg3 outline-none hover:bg-hover hover:text-fg2 keys:focus-visible:shadow-[inset_0_0_0_1.5px_var(--color-focus)] coarse:min-h-11 phone:min-h-11 phone:px-3 phone:text-[0.875rem]">
        <Icon aria-hidden className={clsx(ic, '-mx-px phone:mx-0')} />
        <span className="tabular-nums">{words}</span>
      </button> : null}
      {loads.length ? (
        <p aria-label="Work under way per space" className="flex flex-col items-start pr-2 pl-[2.375rem] text-[0.75rem] text-fg3 phone:pl-[3.125rem] phone:text-[0.875rem]">
          {loads.map(([name, words]) => (
            <span key={name} className="inline-flex items-center">
              <button type="button" aria-pressed={loadKey === name} onClick={() => onLoad(name)}
                className={clsx('press rounded px-1 text-left tabular-nums hover:text-fg coarse:py-1.5', loadKey === name ? 'font-semibold text-fg' : 'text-fg3')}>
                {name} {words}
              </button>
            </span>
          ))}
        </p>
      ) : null}
    </div>
  )
}

/** a Done time today, on this device's clock */
const isToday = (ms?: number) => !!ms && new Date(ms).toDateString() === new Date().toDateString()

/** Filter tasks: by id, title, status line or summary, as you type; ↑ ↓ pick one of what is left and Enter opens it */
function TaskFilter({ listKey, order, onEnter }: { listKey: string; order: Task[]; onEnter?: (t: Task) => boolean }) {
  // asked for (F, the scope menu), it takes the keyboard; Esc with nothing in it puts it away
  const asked = useUI((u) => u.taskSearch)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (asked) box.current?.querySelector('input')?.focus() }, [asked])
  const value = useUI((u) => u.filter[`${listKey}|tasks`] ?? '')
  const cur = useUI((u) => (u.kb ? u.cur : -1))
  // its key, where there is a keyboard
  const keys = useUI((u) => u.device === 'desktop' || u.kb)
  return (
    <div ref={box} className="contents">
    <FilterBox
      label="Filter tasks"
        hint={keys ? 'F' : undefined}
      value={value}
      onChange={(q) => setFilter(listKey, 'tasks', q)}
      onKey={(e) => {
        if (e.key === 'Escape' && !value && asked) {
          e.preventDefault()
          e.stopPropagation()
          setUI({ taskSearch: false })
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          keysMoved('cursor')
          setUI({ kb: true, cur: Math.max(0, Math.min(order.length - 1, cur + (e.key === 'ArrowDown' ? 1 : -1))) })
        } else if (e.key === 'Enter' && order[Math.max(0, cur)]) {
          e.preventDefault()
          const t = order[Math.max(0, cur)]
          if (!onEnter?.(t)) openTask(t.id)
        }
      }}
    />
    </div>
  )
}

/** Under a group cut to its latest Done tasks, "Show 91 more"; once they all show, "Show less": a quiet row, not a call to act */
function DoneToggle({ more, onClick }: { more: number; onClick: () => void }) {
  return (
    <div className="px-1.5 phone:px-2">
      <button
        type="button"
        aria-expanded={!more}
        className="press flex min-h-8 items-center gap-1 rounded-full px-2.5 text-[0.75rem] font-medium text-fg3 hover:text-fg2 keys:focus-visible:shadow-[inset_0_0_0_1.5px_var(--color-focus)] focus-visible:outline-none coarse:min-h-11 phone:min-h-11 phone:px-3 phone:text-[0.875rem]"
        onClick={onClick}
      >
        {more ? `Show ${more} more` : 'Show less'}
        <DownIcon aria-hidden className={clsx('size-3.5 shrink-0', !more && 'rotate-180')} />
      </button>
    </div>
  )
}

/** At the very bottom of a list's tasks, once it has archived ones: "Archived · 12", opening them */
function ArchivedLink({ list }: { place: Place; list?: ListView }) {
  const snap = useSnap()!
  const scoped = useScope(snap)
  const n = list ? archivedIn(snap, list).filter(scoped.has).length : 0
  if (!n) return null
  return (
    // a button, not a list row: it opens a view, it is not a task
    <div data-flip="archived" className="mt-2 border-t border-line px-1.5 pt-1.5 phone:px-2">
      <button type="button" className={clsx(rowClass(), 'w-full text-left')} onClick={() => setUI({ archived: list!.key, cur: 0 })}>
        <span className="flex min-w-0 flex-1 items-center gap-2 text-fg2">
          <ArchivedIcon aria-hidden className={`${ic} text-fg3`} />
          <span className="truncate">Archived</span>
        </span>
        <Meta>{n}</Meta>
        <NextIcon aria-hidden className={`${ic} text-fg3`} />
      </button>
    </div>
  )
}

/** The Archived view, as the window's: the search field stays (it narrows them too; no filter row), Back to the
 *  tasks (Esc too), its heading and count, then the archived tasks, the latest archived first */
function ArchivedList({ list: view }: { list: ListView }) {
  const snap = useSnap()!
  const q = useUI((u) => filterOf(u, view.search, 'tasks'))
  const scoped = useScope(snap)
  const list = archivedIn(snap, view).filter((t) => scoped.has(t) && (!q || found(snap, t, q)))
  const back = () => setUI({ archived: null, cur: 0 })
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || (e.target as HTMLElement)?.closest?.('input, textarea, [role=menu], [role=dialog]')) return
      e.preventDefault()
      back()
    }
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  }, [])
  return (
    <>
      <TaskFilter listKey={view.search} order={list} />
      <div>
        {/* one header row, as a group's: Back to the tasks, its name and how many */}
        <div className="flex min-h-9 items-center gap-1 pt-2 pr-4 pl-1.5 text-[0.75rem] font-medium text-fg3 phone:pt-2.5 phone:pr-5 phone:pl-2 phone:text-[0.875rem]">
          <IconButton label="Back to tasks" onClick={back}>
            <BackIcon className={ic} />
          </IconButton>
          <h3 className="min-w-0 flex-1 truncate">Archived</h3>
          {list.length ? <span className="shrink-0 tabular-nums">{list.length}</span> : null}
        </div>
        {list.length ? (
          <List>
            {list.map((t, i) => (
              <TaskRow key={t.id} t={t} ix={i} where={whereOf(snap, t, { machine: true, project: true })} />
            ))}
          </List>
        ) : (
          <Empty className="pt-0.5 text-fg3">{q ? `No archived tasks match “${q}”.` : 'No archived tasks. Done tasks come here on their own.'}</Empty>
        )}
        <Empty className="pt-3 text-fg3">Archived tasks keep their chat and summary. Search finds them too.</Empty>
      </div>
    </>
  )
}

/** more than one machine has tasks or automations: only then can the list go by machine (the window's `multi`) */
function multiMachine(snap: Snapshot) {
  return new Set([...snap.tasks.map((t) => t.on), ...Object.values(snap.automations ?? {}).flat().map((a) => a.machine || snap.host)]).size > 1
}

/** The Tasks header's ⋯: narrow the list to the space picked (the one thing the old chip row had that the toggle doesn't) */
function TasksMenu(_: { place: Place }) {
  const plan = !!registry.views.plan
  const here = useUI((u) => u.thisSpace)
  const phone = useUI((u) => u.device === 'phone')
  const snap = useSnap()!
  const scoped = useScope(snap)
  const { scope } = scoped
  const view = useStore((s) => listView(s.ui, snap))
  const planCount = headerPlanCount(snap, view.chips, scoped)
  const planOpen = useUI((u) => u.plan)
  const [open, setOpen] = useState(false)
  const B = phone ? RoundButton : IconButton
  return (
    <div className="relative flex min-w-0 items-center gap-1">
      {phone ? null : scope ? (
        <>
          <Slots />
          <IconButton label="New task here" data-new-task-open onClick={() => openNewTask({ key: scope })}><PlusIcon className={ic} /></IconButton>
        </>
      ) : <ScopeMenu />}
      {/* the project view's header gets none (SF-57) */}
      {plan && planCount !== null ? <PlanButton count={planCount} open={planOpen} /> : null}
      {<B
        label="Tasks options"
        aria-haspopup="menu"
        aria-expanded={open}
        className={clsx('rounded-full!', phone ? 'aria-expanded:bg-line2' : 'aria-expanded:bg-hover')}
        onClick={() => setOpen(!open)}
      >
        <MoreIcon className={ic} />
      </B>}
      {open ? (
        <Menu label="Tasks options" onClose={() => setOpen(false)} className="absolute top-full right-0 z-21 mt-1.5 max-w-[calc(100vw-24px)] origin-top-right">
          <MenuItem icon={null} hint={phone ? undefined : 'N'} onClick={() => { setOpen(false); openNewTask({ key: scope }) }}>New task</MenuItem>
          {plan ? (
            <MenuItem icon={null} hint={phone ? undefined : 'P'} onClick={() => { setOpen(false); openPlan() }}>Plan</MenuItem>
          ) : null}
          {!scope || here ? (
            <MenuItem role="menuitemcheckbox" aria-checked={here} icon={here ? <CheckIcon className={ic} /> : null} onClick={() => { setOpen(false); setThisSpace(!here) }}>
              Only this space
            </MenuItem>
          ) : null}
        </Menu>
      ) : null}
    </div>
  )
}

export default definePlugin({
  name: 'tasks',
  setup(reg) {
    // a task's brief, the tab right after its chat (SF-292)
    reg.taskPanel.push({ id: 'brief', order: 5, label: 'Brief', Icon: DocumentTextIcon, View: BriefView })
    reg.views.tasks = TaskList
    reg.views.tasksMenu = TasksMenu
    reg.views.tasksTitle = TasksTitle
    reg.views.taskActions = TaskActions
    reg.overlays.push(ConfirmDone)
    reg.overlays.push(NewTaskHost)
    reg.keys.push({
      order: 19,
      // N while the Tasks list has the keyboard, as P for the Plan (plugins/plan)
      handle: ({ e, ui }) => {
        if (document.querySelector('[data-new-task]') || (e.key !== 'n' && e.key !== 'N') || e.ctrlKey || e.metaKey || e.altKey) return false
        if (ui.plan || ui.search || ui.settings || ui.viewer || ui.photo || ui.menu || ui.plus || ui.pick) return false
        const at = e.target as HTMLElement | null
        if (at?.closest?.('input, textarea, select, [contenteditable=true], [role=menu], [role=dialog]')) return false
        const inList = !!at?.closest?.('[data-tasks-list]') || ((!at || at === document.body) && !!document.querySelector('[data-tasks-list]'))
        if (!inList) return false
        e.preventDefault()
        openNewTask({ key: scopeNow(getState().snap!, ui.taskScope).scope })
        return true
      },
    })
    // the window's Automations group is the list's own (last, before Archived): only the Archived row is a footer
    reg.tasksFooter.push(ArchivedLink)
  },
})
