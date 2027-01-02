// The Plan screen, drawn: a list, not a board. The window's words and order (mods/plan/main.js): goals, each project's
// progress this week, what is later; the only writes are Start (or Queue) and Add to plan. A phone shows a row on two
// lines, with the buttons at the first one's end.
import clsx from 'clsx'
import { BRING, dayWords, doneWords, goalCountWords, progressWords, startEnd, openWords, FIRST, GOAL_FIRST } from '@core/plan-view.js'
import { goalWords } from '@core/tasks.js'
import { BackIcon, DownloadIcon, ic, IconButton, NextIcon, OpenIcon, PlusIcon, PriorityMark, RoundButton, XIcon } from '@client/ui.tsx'
import type { Counts, Group, Part, PlanModel, Progress, Row } from './model.ts'

const day = dayWords as (iso: string | null | undefined, now?: number) => string
const start = startEnd as (row: Row) => { words: string; button: 'Read' | 'Start' | 'Queue' | null }
const done = doneWords as (p: Progress) => string
const counts = progressWords as (p: Progress) => string
const goalSaid = goalWords as (g: Group) => string
const countWords = goalCountWords as (c: Counts) => string

export type Handlers = {
  onOpen: (id: string) => void
  onStart: (row: Row) => void
  onAdd: (row: Row) => void
  /** an outsider's card: read it, before it can start or again */
  onRead: (row: Row) => void
  onShow: (row: Row) => void
  onTasks: (key: string) => void
  /** a part's "N more", or a goal's ("g:<key>") */
  onMore: (part: Part | string) => void
  /** a goal's heading pressed: its key, "" shut */
  onGoal: (key: string) => void
  /** "+ New for later" at the Later heading (SF-67) */
  onNew: () => void
  /** "Bring in issues…" beside it, where the scope has such a project (SF-326) */
  onBring?: () => void
  /** the row of the task the form just added: lit */
  isNew?: (row: Row) => boolean
}
type Props = Handlers & { model: PlanModel; phone: boolean; open: string | null; more: Partial<Record<string, boolean>>; busy: Map<string, string>; now: number; goal?: string }

/** What a row's end says: words, buttons, or both */
export function endOf(row: Row): { from?: string; words?: string; add?: 'button' | 'adding'; button?: 'Read' | 'Start' | 'Queue' } {
  const from = row.colleague ? 'from your colleague' : undefined
  const add = row.add ? (row.pending ? 'adding' as const : 'button' as const) : undefined
  const { words, button } = start(row)
  if (row.section === 'scheduled' && button !== 'Read') {
    const at = row.task.scheduled_for ? new Date(row.task.scheduled_for).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : ''
    return { from, add, words: `starts ${at}`.trim() }
  }
  return { from, add, ...(words ? { words } : {}), ...(button ? { button } : {}) }
}

const TONE = { ok: 'bg-ready', warn: 'bg-work', bad: 'bg-need', none: 'bg-line2' }
const pill = 'press-dim pointer-events-auto relative z-1 inline-flex h-6 shrink-0 items-center rounded-full bg-bubble px-2.5 text-[0.75rem] font-medium whitespace-nowrap text-fg enabled:hover:bg-sel coarse:h-11 phone:h-11 phone:px-3.5 phone:text-[0.875rem]'

function Square({ colour }: { colour: string | null | undefined }) {
  return <span aria-hidden className="size-2.5 shrink-0 rounded-[2px] bg-line2" style={colour ? { background: colour } : undefined} />
}

function RowLine({ row, ...p }: Props & { row: Row }) {
  const open = p.open === row.id
  const { from, words, add, button } = endOf(row)
  const busy = p.busy.get(row.task.taskId)
  // a long reason ("vm-a's disk is 96% full (biggest: …)", "after A-1, A-2, A-3") is cut, never the button after it
  const note = (text: string, tone = 'text-fg3') => <span className={clsx('max-w-[40%] shrink-0 truncate text-[0.75rem] tabular-nums phone:text-[0.8125rem]', tone)}>{text}</span>
  const act = (kind: 'start' | 'add' | 'read', label: string) => (
    <button type="button" data-act={kind} className={pill} onClick={() => ({ start: p.onStart, add: p.onAdd, read: p.onRead })[kind](row)}>{label}</button>
  )
  const end = (
    <>
      {!p.phone && from ? note(from) : null}
      {words ? note(words) : null}
      {busy ? note(busy) : (
        <>
          {add === 'adding' ? note('adding…') : add ? act('add', 'Add to plan') : null}
          {button ? act(button === 'Read' ? 'read' : 'start', button) : null}
        </>
      )}
    </>
  )
  const mark = <span aria-hidden className="grid w-3.5 shrink-0 place-items-center">{row.priority ? <PriorityMark p={row.priority} /> : null}</span>
  const title = <span className="min-w-0 flex-1 truncate text-[0.875rem] phone:text-base">{row.title}</span>
  return (
    <li data-row={row.id} data-new-row={p.isNew?.(row) || undefined} className={clsx('list-none rounded-row', open && 'bg-bubble', p.isNew?.(row) && 'bg-sel')}>
      <div className="relative hover:bg-hover rounded-row">
        {/* the whole row opens it in place: one button stretched under it; Start and Add sit over it */}
        <button type="button" aria-expanded={open} aria-label={`${row.label} ${row.title}`} onClick={() => p.onOpen(row.id)}
          className="absolute inset-0 cursor-pointer rounded-[inherit] outline-none keys:focus-visible:shadow-[inset_0_0_0_1.5px_var(--focus)]" />
        {p.phone ? (
          <div className="pointer-events-none relative flex min-h-14 flex-col justify-center px-2 py-1">
            <div data-line="1" className="flex min-h-7 items-center gap-2">{mark}{title}{end}</div>
            <div data-line="2" className="flex min-w-0 items-center gap-1.5 pl-5.5 text-[0.8125rem] text-fg3">
              <span className="shrink-0 font-mono text-[0.75rem]">{row.label}</span>
              <span aria-hidden>·</span>
              <Square colour={p.model.colours.get(row.bucket)} />
              <span className="min-w-0 truncate">{[row.list.name, row.due ? `due ${day(row.due, p.now)}` : null, from].filter(Boolean).join(' · ')}</span>
            </div>
          </div>
        ) : (
          <div data-line="1" className="pointer-events-none relative flex min-h-9 items-center gap-2.5 px-2 coarse:min-h-12">
            {mark}
            <span className="w-16 shrink-0 truncate font-mono text-[0.6875rem] text-fg3">{row.label}</span>
            <Square colour={p.model.colours.get(row.bucket)} />
            {title}
            {end}
          </div>
        )}
      </div>
      {open ? <Details row={row} {...p} /> : null}
    </li>
  )
}

function Details({ row, now, onShow, onRead }: Props & { row: Row }) {
  const facts = [row.ref === row.label ? null : row.ref, row.list.name, row.list.on,
    row.due ? `due ${day(row.due, now)}` : null].filter(Boolean).join(' · ')
  return (
    <div data-details className="flex flex-col gap-2 pr-3 pb-2.5 pl-7.5 text-[0.75rem] phone:text-[0.8125rem]">
      <div className="text-fg3">{facts}</div>
      {row.gone ? <p data-gone className="text-work-fg [overflow-wrap:anywhere]">{row.gone.text}</p> : null}
      {row.task.words ? <p className="text-fg2 [overflow-wrap:anywhere]">{row.task.words}</p> : null}
      <div className="flex flex-wrap gap-2">
        {/* a task finished long ago is no longer in Tasks' list */}
        {row.task.taskId ? <button type="button" data-show className={pill} onClick={() => onShow(row)}>Show in Tasks</button> : null}
        {row.outsider?.read === 'yes' && ['todo', 'scheduled'].includes(row.section) ? <button type="button" data-reread className={pill} onClick={() => onRead(row)}>Read the card again</button> : null}
        {row.gone?.url ? <a data-moved className={pill} href={row.gone.url} target="_blank" rel="noreferrer">Open {row.gone.key}</a> : null}
        {row.url && !row.gone ? <a data-issue className={pill} href={row.url} target="_blank" rel="noreferrer">Open the issue</a> : null}
      </div>
    </div>
  )
}

function Heading({ text, note, onNew, onBring }: { text: string; note: string; onNew?: () => void; onBring?: () => void }) {
  const press = 'press-dim flex shrink-0 items-center gap-1 self-center rounded-row px-1.5 text-[0.75rem] text-fg2 hover:bg-hover hover:text-fg coarse:min-h-11 phone:min-h-11 phone:text-[0.875rem]'
  return (
    <div className="flex min-w-0 items-baseline gap-1.5 px-2 pb-1">
      <h3 className="shrink-0 text-[0.875rem] font-semibold text-fg">{text}</h3>
      <span className="min-w-0 truncate text-[0.75rem] text-fg3">{note}</span>
      {onBring ? (
        <button type="button" data-plan-bring-open onClick={onBring} className={clsx(press, 'ml-auto')}>
          <DownloadIcon aria-hidden className="size-3.5" />{BRING.button}
        </button>
      ) : null}
      {onNew ? (
        <button type="button" data-plan-new onClick={onNew} className={clsx(press, !onBring && 'ml-auto')}>
          <PlusIcon aria-hidden className="size-3.5" />New for later
        </button>
      ) : null}
    </div>
  )
}

function Section({ part, heading, note, rows, empty, add, ...p }: Props & { part: Part; heading: string; note: string; rows: Row[]; empty?: string; add?: boolean }) {
  const open = !!p.more[part]
  const shown = open ? rows : rows.slice(0, FIRST)
  return (
    <section data-part={part}>
      <Heading text={heading} note={note} onNew={add ? p.onNew : undefined} onBring={add && p.model.picks.length ? p.onBring : undefined} />
      {rows.length ? <ul>{shown.map((r) => <RowLine key={r.id} row={r} {...p} />)}</ul>
        : empty ? <p className="px-2 py-1 text-[0.75rem] text-fg3 phone:text-[0.875rem]">{empty}</p> : null}
      {rows.length > FIRST ? (
        <button type="button" data-more={part} aria-expanded={open} onClick={() => p.onMore(part)}
          className="press-dim flex min-h-7 w-full items-center rounded-row px-2 text-left text-[0.75rem] text-fg3 hover:bg-hover hover:text-fg coarse:min-h-11 phone:min-h-11 phone:text-[0.875rem]">
          {open ? 'Show less' : `${rows.length - FIRST} more`}
        </button>
      ) : null}
    </section>
  )
}

/** A card per project: done this week of what there is, a bar (later is its empty rest), the counts */
function ProgressCards({ progress, colours, phone, onTasks }: { progress: PlanModel['progress']; colours: PlanModel['colours']; phone: boolean; onTasks: Props['onTasks'] }) {
  return (
    <section data-progress>
      <Heading text="Progress" note="this week" />
      <div className="flex flex-col gap-2 px-2">
        {progress.map((p) => (
          <div key={p.key} data-project={p.key} className="flex flex-col gap-2 rounded-box bg-bubble p-3">
            <div className="flex min-w-0 items-center gap-2">
              <Square colour={colours.get(p.key)} />
              <span className="min-w-0 flex-1 truncate font-semibold">{p.label}</span>
              <span className="shrink-0 text-[0.75rem] text-fg2 tabular-nums">{done(p)}</span>
            </div>
            <span aria-hidden className="flex h-1.5 overflow-hidden rounded-full bg-line2">
              {([['bg-ready', p.done], ['bg-work', p.working], ['bg-fg3', p.queued]] as const).map(([tone, n]) => (
                <span key={tone} className={clsx('h-full', tone)} style={{ width: `${(100 * n) / p.total}%` }} />
              ))}
            </span>
            <div className="flex min-w-0 items-center gap-2 text-[0.75rem] text-fg3">
              <span className="min-w-0 flex-1 truncate">{counts(p)}</span>
              {/* a phone's Tasks has no scope to open it to */}
              {phone ? null : <button type="button" data-open-tasks className="press-dim shrink-0 hover:text-fg" onClick={() => onTasks(p.key)}>open in Tasks ›</button>}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

/** A goal in Later: its row (square, name, how far, a stacked bar, the counts, the target), then its To do by priority;
 *  opened: At work (read-only: a click opens it, Show in Tasks follows), Later (Start / Queue) and the done ones folded last */
function GoalSection({ group, ...p }: Props & { group: Group }) {
  const id = `g:${group.key}`, open = !!group.key && p.goal === group.key, more = !!p.more[id]
  const doneId = `d:${group.key}`, doneOpen = !!p.more[doneId]
  const rows = more ? group.rows : group.rows.slice(0, GOAL_FIRST)
  const hidden = group.rows.length - GOAL_FIRST
  const c = group.counts, b = group.bar
  const head = (
    <>
      <Square colour={group.colour} />
      <span className={clsx('truncate text-[0.875rem] font-semibold', group.key ? 'max-w-[60%] shrink-0' : 'min-w-0 text-fg3')}>{group.name}</span>
      <span className="shrink-0 text-[0.75rem] text-fg3 tabular-nums">{group.key ? goalSaid(group) : group.rows.length}</span>
      {group.key && b ? (
        <span aria-hidden data-bar className="flex h-1 w-24 shrink-0 overflow-hidden rounded-full bg-line2 phone:w-14">
          {([['bg-ready', b.done], ['bg-work', b.working], ['bg-fg3', b.queued]] as const).map(([tone, n]) => (
            <span key={tone} className={clsx('h-full', tone)} style={{ width: `${(100 * n) / b.size}%` }} />
          ))}
        </span>
      ) : null}
      {/* a phone has no room for the counts */}
      {group.key && countWords(c) ? <span data-counts className="min-w-0 truncate text-[0.75rem] text-fg3 phone:hidden">{countWords(c)}</span> : null}
      {group.key && group.target ? <span data-target className="shrink-0 text-[0.75rem] text-fg3 phone:hidden">by {day(group.target, p.now)}</span> : null}
    </>
  )
  const moreBtn = (key: string, on: boolean, words: string, less: string) => (
    <button type="button" data-more={key} aria-expanded={on} onClick={() => p.onMore(key)}
      className="press-dim flex min-h-7 w-full items-center rounded-row px-2 text-left text-[0.75rem] text-fg3 hover:bg-hover hover:text-fg coarse:min-h-11 phone:min-h-11 phone:text-[0.875rem]">
      {on ? less : words}
    </button>
  )
  const sub = (text: string) => <h4 className="px-2 pt-1 pb-0.5 text-[0.75rem] font-semibold text-fg3">{text}</h4>
  return (
    <section data-goal={group.key} aria-label={group.name}>
      {group.key ? (
        <button type="button" data-goal-head aria-expanded={open} onClick={() => p.onGoal(open ? '' : group.key)}
          className="press-dim flex min-h-8 w-full min-w-0 items-center gap-2 rounded-row px-2 text-left hover:bg-hover coarse:min-h-11 phone:min-h-11">
          {head}
          <span className="flex-1" />
          <NextIcon aria-hidden className={clsx('size-3.5 shrink-0 text-fg3', open && 'rotate-90')} />
        </button>
      ) : <div className="flex min-h-8 items-center gap-2 px-2">{head}</div>}
      {open ? (
        <>
          {group.atWork.length ? <div data-at-work>{sub('At work')}<ul>{group.atWork.map((r) => <RowLine key={r.id} row={r} {...p} />)}</ul></div> : null}
          {group.rows.length ? <div data-later>{sub('Later')}<ul>{group.rows.map((r) => <RowLine key={r.id} row={r} {...p} />)}</ul></div> : null}
          {group.doneRows.length ? (
            <>
              {moreBtn(doneId, doneOpen, `${group.doneRows.length} done ›`, 'Hide done')}
              {doneOpen ? <ul data-done>{group.doneRows.map((r) => <RowLine key={r.id} row={r} {...p} />)}</ul> : null}
            </>
          ) : null}
        </>
      ) : (
        <>
          {rows.length ? <ul>{rows.map((r) => <RowLine key={r.id} row={r} {...p} />)}</ul> : null}
          {hidden > 0 ? moreBtn(id, more, `${hidden} more`, 'Show less') : null}
        </>
      )}
      {open && group.url ? (
        <a data-initiative href={group.url} target="_blank" rel="noreferrer" className={clsx(pill, 'mx-2 mt-1')}>{openWords(group)}</a>
      ) : null}
    </section>
  )
}

/** Every live goal is a row; those with nothing open fold into one line; No goal last */
function GoalList(p: Props & { groups: Group[] }) {
  const live = p.groups.filter((g) => g.key && !g.finished), finished = p.groups.filter((g) => g.finished), none = p.groups.filter((g) => !g.key)
  const open = !!p.more.finished
  return (
    <>
      {live.map((g) => <GoalSection key={g.key} group={g} {...p} />)}
      {finished.length ? (
        <>
          <button type="button" data-more="finished" aria-expanded={open} onClick={() => p.onMore('finished')}
            className="press-dim flex min-h-8 w-full items-center rounded-row px-2 text-left text-[0.75rem] text-fg3 hover:bg-hover hover:text-fg coarse:min-h-11 phone:min-h-11 phone:text-[0.875rem]">
            {open ? 'Hide finished goals' : `${finished.length} finished goal${finished.length === 1 ? '' : 's'} ›`}
          </button>
          {open ? finished.map((g) => <GoalSection key={g.key} group={g} {...p} />) : null}
        </>
      ) : null}
      {none.map((g) => <GoalSection key={g.key} group={g} {...p} />)}
    </>
  )
}

const LATER = 'by priority · Start runs it now, Queue once its turn comes'

/** Goals, progress, the parts, and what there is to say instead of them */
export function PlanBody(p: Props) {
  const { model } = p, rows = model.rows
  if (!rows) return <p data-reading className="px-2 py-6 text-center text-fg3">Reading the plan…</p>
  return (
    <div className="flex flex-col gap-4">
      {model.error ? <p role="alert" className="px-2 text-[0.875rem] text-need-fg [overflow-wrap:anywhere]">{model.error}</p> : null}
      {model.progress.length ? <ProgressCards progress={model.progress} colours={model.colours} phone={p.phone} onTasks={p.onTasks} /> : null}
      {model.groups ? (
        <>
          <Heading text="Later" note="grouped by goal" onNew={p.onNew} onBring={model.picks.length ? p.onBring : undefined} />
          <GoalList {...p} groups={model.groups} />
        </>
      ) : model.configured ? (
        <>
          <Section {...p} add part="plan" heading="From the plan" note={LATER} rows={rows.plan} empty="Nothing in the plan waits to be started." />
          {rows.here.length ? <Section {...p} part="here" heading="Only here" note="tasks not in the plan" rows={rows.here} /> : null}
        </>
      ) : (
        <Section {...p} add part="later" heading="Later" note={LATER} rows={rows.later} empty="Nothing for later." />
      )}
    </div>
  )
}

/** The screen: its header (the scope menu is the caller's), the body and the link's health. A phone has a back arrow. */
export function PlanFrame({ onClose, scope, sending, onBack, ...p }: Props & { onClose: () => void; scope: React.ReactNode; sending?: React.ReactNode; onBack?: () => void }) {
  const { model, phone } = p
  const board = model.board ? (
    <a data-board href={model.board} target="_blank" rel="noreferrer" aria-label="Open the board"
      className="press-dim flex h-8 shrink-0 items-center gap-1.5 rounded-row px-2 text-[0.75rem] text-fg2 hover:bg-hover hover:text-fg phone:h-11">
      <span className="max-[359px]:hidden">Open the board</span>
      <OpenIcon aria-hidden className="size-3.5 shrink-0" />
    </a>
  ) : null
  // "Add to plan" (send.tsx), an outsider's card (read.tsx) and the issues to bring in (bring.tsx) take the rows' place; Back and Cancel return to them
  return (
    <section data-plan-screen aria-label="Plan" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className={clsx('flex shrink-0 items-center gap-2 border-b border-line px-3', phone ? 'pt-[calc(env(safe-area-inset-top)+6px)] pb-1.5' : 'h-12')}>
        {phone ? <RoundButton label="Back" onClick={sending && onBack ? onBack : onClose}><BackIcon className={ic} /></RoundButton> : null}
        <h2 className="shrink-0 font-semibold">Plan</h2>
        {sending ? null : scope}
        <span className="flex-1" />
        {sending ? null : board}
        {phone ? null : <IconButton label="Close" onClick={onClose}><XIcon className={ic} /></IconButton>}
      </header>
      {sending ?? (<>
      <div className="min-h-0 flex-1 touch-pan-y overflow-x-hidden overflow-y-auto overscroll-contain px-1.5 py-3">
        <PlanBody {...p} />
      </div>
      <footer data-health={model.health.tone} className={clsx('flex shrink-0 items-center gap-2 border-t border-line px-4 text-[0.75rem]', phone ? 'min-h-9 pt-1 pb-[max(env(safe-area-inset-bottom),--spacing(1))]' : 'min-h-9 py-1.5')}>
        <span aria-hidden className={clsx('size-2 shrink-0 rounded-full', TONE[model.health.tone])} />
        <span className={clsx('min-w-0 flex-1', model.health.tone === 'bad' ? 'text-need-fg [overflow-wrap:anywhere]' : 'truncate text-fg3')}>{model.health.text}</span>
        {phone ? null : <span className="shrink-0 text-fg3">P to open · Esc to close</span>}
      </footer>
      </>)}
    </section>
  )
}
