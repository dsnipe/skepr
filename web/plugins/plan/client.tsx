// The Plan screen (SF-56): what the plan gives Skepr to do, as the window's Plan (mods/plan), so the person sees it
// on the phone too. Opened by "Plan" in the Tasks panel's menu, P while the Tasks list has the keyboard, or ?plan in the
// address; Esc or Back closes it. The server reads `herdr-task planner view` only while a page has it open.
// Its own plugin (not part of tasks): a screen of its own with its own scope, keys and data.
import clsx from 'clsx'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { act, definePlugin, openPlan, openTask, placeOf, setThisSpace, setUI, useSnap, useStore, useUI } from '@client/kernel.ts'
import { CheckIcon, DownIcon, ic, Menu, MenuItem } from '@client/ui.tsx'
import { toast } from '../alerts/toasts.tsx'
import { planModel, settled, type Busy, type Part, type Picks, type Row } from './model.ts'
import { menuOrder } from '../tasks/panel.tsx'
import { startEnd } from '@core/plan-view.js'
import { PlanFrame } from './view.tsx'
import { BringPanel } from './bring.tsx'
import { ReadPanel } from './read.tsx'
import { SendPanel } from './send.tsx'
import { isAdded, openNewTask, useAdded } from '../tasks/new.tsx'
import { FIRST, GOAL_FIRST } from '@core/plan-view.js'

const OPEN = 'skepr.plan.open'
const MORE = 'skepr.plan.more'
const GOAL = 'skepr.plan.goal'
const readMore = (): Partial<Record<string, boolean>> => { try { return JSON.parse(read(MORE) || '{}') || {} } catch { return {} } }
/** how long after herdr-task said ok the snapshot has to show the change */
const SHOWS_BY = 10_000
const read = (key: string) => { try { return localStorage.getItem(key) ?? '' } catch { return '' } }
const keep = (key: string, value: string) => { try { localStorage.setItem(key, value) } catch { /* private window */ } }

/* Start and Add pressed, by the task's id: kept while the screen is closed, so a second press does nothing */
let busy = new Map<string, Busy>()
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => { listeners.add(l); return () => void listeners.delete(l) }
function setBusy(id: string, value: Busy | null) {
  busy = new Map(busy)
  if (value) busy.set(id, value)
  else busy.delete(id)
  listeners.forEach((l) => l())
}

/** done, yet the lists may show nothing of it (a planner that gave up at once): the button comes back */
function free(id: string) {
  const mine = busy.get(id)
  setTimeout(() => { if (mine && busy.get(id) === mine) setBusy(id, null) }, SHOWS_BY)
}

async function start(row: Row) {
  const id = row.task.taskId
  if (busy.has(id)) return
  const queues = (startEnd as (r: Row) => { button: string | null })(row).button === 'Queue'
  setBusy(id, { kind: 'start', words: queues ? 'Queueing…' : 'Starting…' })
  const failed = (why: string) => {
    setBusy(id, null)
    toast({ level: 'error', title: `Couldn't start ${row.ref}`, body: why })
  }
  try {
    const r = (await act({ type: 'plan-start', ref: row.ref, folder: row.list.folder, machine: row.list.machine })) as { ok?: boolean; error?: string }
    if (r?.ok === false) return failed(r.error ?? 'herdr-task refused it.')
    free(id)
  } catch (e) {
    failed((e as Error).message)
  }
}

/** the time, moved on every 30 s: how long a task has run, how long ago the planner synced */
function useNow() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  return now
}

function PlanScreen() {
  const snap = useSnap()!
  const data = useStore((s) => s.plan)
  const phone = useUI((u) => u.device === 'phone')
  // the menu's pick, for as long as the screen is open: else ?plan=<key>'s, else the current space's (SF-64)
  const [picked, setPicked] = useState<string | null>(null)
  const linked = useUI((u) => u.planScope)
  const place = useUI((u) => u.place)
  const [open, setOpen] = useState(() => read(OPEN) || null)
  const [menu, setMenu] = useState(false)
  const [more, setMore] = useState(readMore)
  const [goal, setGoal] = useState(() => read(GOAL))
  const pressed = useSyncExternalStore(subscribe, () => busy)
  const now = useNow()
  // Add to plan pressed: what would go out is shown in the Plan's place first (SF-324)
  const [sending, setSending] = useState<Row | null>(null)
  // Read pressed: an outsider's card in the Plan's place (SF-325)
  const [reading, setReading] = useState<Row | null>(null)
  // "Bring in issues…" pressed: the picker in the Plan's place (SF-326), of the projects in the scope then
  const [bringing, setBringing] = useState<Picks[] | null>(null)
  const sent = (row: Row, yes: boolean) => {
    setSending(null)
    if (!yes) return
    setBusy(row.task.taskId, { kind: 'add', words: 'Adding…' })
    free(row.task.taskId)
  }
  // the snapshot shows what a press did: its button is free again
  useEffect(() => {
    for (const [id, b] of busy) if (settled(b, snap.tasks.find((t) => t.id === id))) setBusy(id, null)
  }, [snap, pressed])
  const dark = document.documentElement.dataset.theme === 'dark'
  const model = planModel(snap, data, picked, { dark, now: Math.max(now, Date.now()), place: placeOf(snap, place), linked })
  const pick = (key: string) => { setMenu(false); setPicked(key); setUI({ planScope: null }) }
  // the task the form just added (SF-67): its part unfolded so its row, lit, is on screen
  const added = useAdded()
  const isNew = (row: Row) => isAdded(added, row.list.machine, row.list.folder, row.ref)
  useEffect(() => {
    if (!added?.later || !model.rows) return
    const parts: [string, Row[], number][] = model.groups ? model.groups.map((g) => [`g:${g.key}`, g.rows, GOAL_FIRST]) : Object.entries(model.rows).map(([id, rows]) => [id, rows, FIRST])
    const hit = parts.find(([, rows]) => rows.some(isNew))
    if (hit && hit[1].findIndex(isNew) >= hit[2] && !more[hit[0]]) setMore((m) => ({ ...m, [hit[0]]: true }))
  }, [added, snap])
  const label = model.scopes.find((b) => b.key === model.scope)?.label ?? model.everything
  const check = (on: boolean) => (on ? <CheckIcon className={ic} /> : null)
  const scope = (
    <div className="relative min-w-0">
      <button type="button" data-plan-scope aria-haspopup="menu" aria-expanded={menu} aria-label={`Show: ${label}`} onClick={() => setMenu(!menu)}
        className={clsx('press flex h-7 max-w-[13rem] min-w-0 items-center gap-1 rounded-full pr-2 pl-3 text-[0.75rem] hover:bg-hover hover:text-fg aria-expanded:bg-hover coarse:h-9 phone:h-11 phone:text-[0.875rem]', model.scope ? 'bg-sel text-fg' : 'text-fg2')}>
        <span className="truncate">{label}</span>
        <DownIcon aria-hidden className="size-3.5 shrink-0 text-fg3" />
      </button>
      {menu ? (
        <Menu label="Show the plan of" onClose={() => setMenu(false)} className="absolute top-full left-0 z-21 mt-1.5 max-h-[70vh] w-64 max-w-[calc(100vw-80px)] origin-top-left overflow-y-auto">
          <MenuItem role="menuitemradio" aria-checked={!model.scope} icon={check(!model.scope)} onClick={() => pick('')}>{model.everything}</MenuItem>
          {menuOrder(model.scopes, model.current).map((b) => (
            <MenuItem key={b.key} role="menuitemradio" aria-checked={model.scope === b.key} hint={b.key === model.current ? '· this space' : undefined} onClick={() => pick(b.key)}
              icon={model.scope === b.key ? check(true) : b.colour ? <span className="size-2.5 rounded-[2px]" style={{ background: b.colour }} /> : null}>
              {b.label}
            </MenuItem>
          ))}
        </Menu>
      ) : null}
    </div>
  )
  return (
    <PlanFrame model={model} phone={phone} open={open} now={now} scope={scope}
      busy={new Map([...pressed].map(([id, b]) => [id, b.words]))}
      onClose={() => setUI({ plan: false })}
      onOpen={(id) => { const next = open === id ? null : id; setOpen(next); keep(OPEN, next ?? '') }}
      onStart={(row) => void start(row)}
      onAdd={(row) => { if (!busy.has(row.task.taskId)) setSending(row) }}
      onRead={(row) => { if (!busy.has(row.task.taskId)) setReading(row) }}
      onBring={() => setBringing(model.picks)}
      sending={bringing ? <BringPanel from={bringing} onDone={() => setBringing(null)} /> : reading ? <ReadPanel key={reading.id} row={reading} onDone={() => setReading(null)} /> : sending ? <SendPanel key={sending.id} row={sending} onDone={(yes) => sent(sending, yes)} /> : null}
      onBack={() => { setSending(null); setReading(null); setBringing(null) }}
      onShow={(row) => openTask(row.task.taskId)}
      onNew={() => openNewTask({ key: model.scope }, true)}
      isNew={isNew}
      onTasks={(key) => {
        // that project's list, on screen: every space (Only this space could leave it empty), the side on Tasks and open
        setThisSpace(false)
        setUI({ plan: false, taskScope: key, cur: 0, side: 'tasks', sideShut: false })
      }}
      more={more}
      goal={goal}
      onGoal={(key) => { setGoal(key); keep(GOAL, key) }}
      onMore={(part) => { const next = { ...more, [part]: !more[part] }; setMore(next); keep(MORE, JSON.stringify(next)) }}
    />
  )
}

export default definePlugin({
  name: 'plan',
  setup(reg) {
    reg.views.plan = PlanScreen
    reg.keys.push({
      order: 20,
      // P while the Tasks list has the keyboard: the focus is in it, or nowhere while it is on screen (a click doesn't
      // focus a button in every browser)
      handle: ({ e, ui }) => {
        if (document.querySelector('[data-new-task]') || (e.key !== 'p' && e.key !== 'P') || e.ctrlKey || e.metaKey || e.altKey) return false
        if (ui.plan || ui.search || ui.settings || ui.viewer || ui.photo || ui.menu || ui.plus || ui.pick) return false
        const at = e.target as HTMLElement | null
        if (at?.closest?.('input, textarea, select, [contenteditable=true], [role=menu], [role=dialog]')) return false
        const inList = !!at?.closest?.('[data-tasks-list]') || ((!at || at === document.body) && !!document.querySelector('[data-tasks-list]'))
        if (!inList) return false
        e.preventDefault()
        openPlan()
        return true
      },
    })
  },
})
