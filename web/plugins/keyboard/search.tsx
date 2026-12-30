// Jump (Ctrl+K), as the window's: one box over sessions, tasks, spaces and artifacts (and machines, once there are others).
// What is listed, in which groups and order, is core/search.js, the window's rule: each group with its count, eight rows
// and then "Show N more"; done tasks only when something is typed, folded into one line "Done · N". Every word typed is
// in the row somewhere, in either keyboard layout.
import clsx from 'clsx'
import { useEffect, useMemo, useState } from 'react'
import { goPlace, openArtifact, openTask, setUI, useSnap, useUI, getState, listView, type UI } from '@client/kernel.ts'
import { Sheet } from '@client/Stack.tsx'
import { sectionOf } from '@client/Settings.tsx'
import { Dot, ic, PageIcon, SearchIcon, ServerIcon } from '@client/ui.tsx'
import { showInPanel } from '@plugins/artifacts/client.tsx'
import type { Snapshot, TaskStatus } from '@shared/types.ts'
import * as S from '@core/search.js'
import { listOrder } from '@plugins/places/client.tsx'
import { hereOf, recent, sessionsOf, type Visit } from './sessions.ts'

const { search, haystack, arrange, listSessions } = S as any

type Kind = 'session' | 'space' | 'task' | 'artifact' | 'machine'
const SHOWN = 8
const STATUS: Record<TaskStatus, string> = { need: 'Needs you', work: 'Working', merging: 'Merging', ready: 'Ready', queued: 'Queued', scheduled: 'Scheduled', todo: 'To do', done: 'Done' } as Record<TaskStatus, string>

type Item = { kind: Kind; key: string; label: string; sub: string; icon?: string; ref?: string; status?: TaskStatus; pct?: number; active?: boolean; go: () => void
  /** a session in a project: label is project + sep + name, the project drawn quieter and cut first */
  project?: string | null; sep?: string; name?: string }
/** what core/search.js arrange() reads of a row */
type Entry = { group: string; hay: string; row: Item; names?: string[]; archived?: number; order?: number; visited?: number; at?: number }
type Group = { group: string; label: string; count: number; items: Entry[] }
type Line = { head: string; label: string; count: number } | { fold: string; label: string; count: number; open: boolean } | { more: string; count: number } | Item

// another machine's task id is "<machine>:<ref>": what a person types is the ref
const refOf = (id: string) => id.slice(id.lastIndexOf(':') + 1)
const groupOfTask = (s: TaskStatus) => (s === 'done' ? 'done' : s === 'need' || s === 'ready' ? 'need' : s === 'work' || s === 'merging' ? 'work' : 'queued')

const capital = (s: string) => (/^[a-z](?![A-Z])/.test(s) ? s[0].toUpperCase() + s.slice(1) : s)
/** "now", "5m ago", "3h ago", "2d ago", else the date */
function ago(at: number) {
  if (!at) return null
  const m = Math.floor((Date.now() - at) / 60000)
  if (m < 1) return 'now'
  if (m < 60) return `${m}m ago`
  if (m < 1440) return `${Math.floor(m / 60)}h ago`
  if (m < 10080) return `${Math.floor(m / 1440)}d ago`
  return new Date(at).toLocaleDateString()
}

export function groupsOf(snap: Snapshot, q: string, ui: UI, fromChat: boolean, visited: { here: Visit | null; recent: Visit[] }): Group[] {
  const out: Entry[] = []
  const find = q ? search(q) : null // the query is read once, not once a row
  const machines = snap.machines ?? []
  const remote = machines.length > 1
  const machineName = (m?: string) => machines.find((x) => x.machine === m)?.name ?? m ?? 'This computer'
  const placeName = (id: string) => snap.places.find((p) => p.id === id)?.name
  for (const s of listSessions(sessionsOf(snap, machineName, listOrder(snap)), { q, ...visited })) {
    const p = snap.places.find((x) => x.id === s.place)!
    // the quiet line has what the name doesn't say
    const sub = [s.group === 'previous' ? 'Previous' : null, s.on && !s.name.includes(s.on) ? s.on : null,
      s.quiet, remote ? machineName(p.machine) : null].filter(Boolean).join(' · ')
    out.push({
      group: s.group, hay: haystack(...s.fields), names: s.names, order: s.order, visited: s.visited,
      row: { kind: 'session', key: `p:${s.key}`, label: s.label, project: s.project, sep: s.sep, name: s.name, icon: p.emoji ?? '#', sub,
        go: () => {
          goPlace(s.place)
          setUI({ term: s.term, task: null, kb: true })
        } },
    })
  }
  for (const p of snap.places) {
    // 3.0's Jump: "<folder>", with "<machine> · " first where there are other machines
    const where = [remote ? machineName(p.machine) : null, p.where || '~'].filter(Boolean).join(' · ')
    out.push({ group: 'space', hay: haystack(p.name, machineName(p.machine), p.where), names: [p.name], at: p.changedAt ?? 0,
      row: { kind: 'space', key: `s:${p.id}`, label: p.name, icon: p.emoji ?? '#', sub: where, active: p.id === ui.place, go: () => goPlace(p.id) } })
  }
  for (const t of snap.tasks) {
    if (t.archived) continue
    const place = [t.listName || placeName(t.place), remote ? machineName(snap.places.find((p) => p.id === t.place)?.machine) : null].filter(Boolean).join(' · ')
    const line = t.sub ?? t.said ?? ''
    out.push({
      group: groupOfTask(t.status), hay: haystack(t.id, t.name, line, place), names: [refOf(t.id)], at: Math.max(t.doneAt ?? 0, t.at ?? 0),
      row: { kind: 'task', key: `t:${t.id}`, ref: t.id, label: t.name, status: t.status, pct: t.report?.progress,
        sub: [STATUS[t.status], line && capital(line.split('\n')[0]), place].filter(Boolean).join(' · '), go: () => openTask(t.id) },
    })
  }
  for (const a of snap.artifacts ?? []) {
    // the space in its folder, else its folder's name
    const place = placeName(a.place) || a.folderName
    const on = a.machine ?? snap.host
    out.push({
      group: 'artifact', hay: haystack(a.title, a.id, a.task, place, a.folder, remote ? machineName(on) : null), at: a.at ?? 0,
      row: { kind: 'artifact', key: `a:${a.machine ?? ''}:${a.id}`, label: a.title || a.id, sub: [a.task, place, remote ? machineName(on) : null, `v${a.v}`, ago(a.at)].filter(Boolean).join(' · '),
        // over the chat the keyboard was in, as its card opens it; else in the Artifacts list beside it
        go: () => (fromChat ? openArtifact(a.id) : showInPanel(a.id)) },
    })
  }
  if (remote)
    for (const m of machines) {
      const n = snap.places.filter((p) => p.machine === m.machine).length
      const first = snap.places.find((p) => p.machine === m.machine)
      out.push({
        group: 'machine', hay: haystack(m.name),
        row: { kind: 'machine', key: `m:${m.machine}`, label: m.name, sub: [`${n} space${n === 1 ? '' : 's'}`, m.status === 'off' ? 'Offline' : null].filter(Boolean).join(' · '),
          // its first space, else Settings › Machines
          go: () => {
            if (first) return goPlace(first.id)
            const { ui } = getState()
            setUI({ settings: { section: Math.max(0, sectionOf('Machines', snap.settings, { ...ui, settings: { section: 0 } } as UI)) } })
          } },
      })
    }
  return arrange(out, { q, find })
}

export function Search({ onClose }: { onClose: () => void }) {
  const snap = useSnap()
  const place = useUI((u) => u.place)
  // the keyboard was in a chat's box as Jump opened: an artifact opens over that chat, as its card there would
  const [fromChat] = useState(() => !!document.activeElement?.closest('[data-composer]'))
  // where the person was as it opened: the session before it is the first row
  const [visited] = useState(() => {
    const { snap, ui } = getState()
    return { here: snap ? hereOf(snap, ui) : null, recent: recent() }
  })
  const [q, setQ] = useState('')
  const [more, setMore] = useState<Set<string>>(new Set())
  // whether "Done · N" shows its rows
  const [opened, setOpened] = useState(false)
  const [sel, setSel] = useState<string | null>(null)
  const query = q.trim()
  const rows = useMemo(() => {
    if (!snap) return []
    const list: Line[] = []
    for (const g of groupsOf(snap, query, { ...getState().ui, place }, fromChat, visited)) {
      if (g.group === 'done') {
        list.push({ fold: g.group, label: g.label, count: g.count, open: opened })
        if (!opened) continue
      } else if (g.label) list.push({ head: g.group, label: g.label, count: g.count })
      const shown = more.has(g.group) ? g.items : g.items.slice(0, SHOWN)
      list.push(...shown.map((x) => x.row))
      if (g.count > shown.length) list.push({ more: g.group, count: g.count - shown.length })
    }
    return list
  }, [snap, query, more, opened, place, fromChat, visited])
  // task ids in a column of one width, so titles line up (the window's monospace id column)
  const idWidth = Math.max(0, ...rows.map((r) => ('ref' in r && r.ref ? r.ref.length : 0)))
  const pickable = rows.filter((r) => !('head' in r)) as Exclude<Line, { head: string }>[]
  const keyOf = (r: Exclude<Line, { head: string }>) => ('more' in r ? `more:${r.more}` : 'fold' in r ? `fold:${r.fold}` : r.key)
  const at = Math.max(0, pickable.findIndex((r) => keyOf(r) === sel))
  const cur = pickable[at]
  useEffect(() => { if (cur) document.getElementById(`jump-${keyOf(cur)}`)?.scrollIntoView({ block: 'nearest' }) }, [cur && keyOf(cur)])
  const go = (r?: Exclude<Line, { head: string }>) => {
    if (!r) return
    if ('fold' in r) {
      setOpened(!opened)
      // "Done" stays selected, so Enter again folds it
      setSel(keyOf(r))
      return
    }
    if ('more' in r) {
      setMore(new Set([...more, r.more]))
      setSel(null)
      return
    }
    onClose()
    r.go()
  }
  const move = (d: number) => {
    if (!pickable.length) return
    setSel(keyOf(pickable[Math.max(0, Math.min(pickable.length - 1, at + d))]))
  }
  return (
    <Sheet label="Jump" onClose={onClose} panel="max-w-[640px]">
      <div className="flex shrink-0 items-center gap-2.5 border-b border-line px-4">
        <SearchIcon className={clsx(ic, 'text-fg3')} />
        <input
          autoFocus
          name="search"
          role="combobox"
          aria-expanded="true"
          aria-controls="jump-list"
          aria-activedescendant={cur ? `jump-${keyOf(cur)}` : undefined}
          aria-label="Search sessions, spaces, tasks, artifacts"
          placeholder="Search sessions, spaces, tasks, artifacts"
          value={q}
          onChange={(e) => { setQ(e.target.value); setSel(null); setMore(new Set()); setOpened(false) }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || (e.key === 'n' && e.ctrlKey)) { e.preventDefault(); move(1) }
            else if (e.key === 'ArrowUp' || (e.key === 'p' && e.ctrlKey)) { e.preventDefault(); move(-1) }
            // stopped here: the window's own keys must not see them once Jump is closed (a terminal's Enter, Esc)
            else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); go(cur) }
            else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() }
          }}
          className="h-12 min-w-0 flex-1 bg-transparent outline-none placeholder:text-fg3 phone:h-14 phone:text-[1rem]"
        />
      </div>
      <div id="jump-list" role="listbox" aria-label="Results" className="max-h-[60vh] min-h-0 overflow-y-auto overscroll-contain p-1.5 phone:max-h-none phone:flex-1 phone:pb-[calc(env(safe-area-inset-bottom)+8px)]">
        {!rows.length ? (
          <p className="grid h-30 place-items-center text-[0.8125rem] text-fg3 phone:text-[0.9375rem]">{!snap ? 'Reading tasks and artifacts…' : query ? 'Nothing found. Try fewer words.' : 'Nothing here.'}</p>
        ) : (
          rows.map((r) => {
            if ('head' in r)
              return (
                <h3 key={`h:${r.head}`} className="flex gap-1.5 px-2.5 pt-2.5 pb-1 text-[0.75rem] font-medium text-fg3 tabular-nums phone:text-[0.8125rem]">
                  {r.label}
                  <span>{r.count}</span>
                </h3>
              )
            const k = keyOf(r)
            if ('fold' in r)
              return (
                <button key={k} id={`jump-${k}`} type="button" role="option" aria-selected={cur && keyOf(cur) === k} aria-expanded={r.open} onClick={() => go(r)}
                  className="flex h-9 w-full items-center gap-1.5 rounded-row px-2.5 text-[0.75rem] font-medium text-fg3 tabular-nums hover:bg-hover aria-selected:bg-hover phone:h-11 phone:text-[0.8125rem]">
                  {r.label} · {r.count}
                  <span aria-hidden>{r.open ? '▾' : '▸'}</span>
                </button>
              )
            if ('more' in r)
              return (
                <button key={k} id={`jump-${k}`} type="button" role="option" aria-selected={cur && keyOf(cur) === k} onClick={() => go(r)}
                  className="flex h-9 w-full items-center rounded-row px-2.5 text-[0.8125rem] text-focus hover:bg-hover aria-selected:bg-hover phone:h-11 phone:text-[0.9375rem]">
                  Show {r.count} more
                </button>
              )
            return (
              <div key={k} id={`jump-${k}`} role="option" tabIndex={-1} aria-selected={cur && keyOf(cur) === k} onClick={() => go(r)}
                className="flex min-h-12 cursor-pointer items-center gap-2.5 rounded-row px-2.5 py-1.5 hover:bg-hover aria-selected:bg-hover phone:min-h-14">
                <span className="grid w-4 shrink-0 place-items-center text-fg3">
                  {r.kind === 'task' ? <Dot s={r.status ?? 'todo'} p={r.status === 'work' ? r.pct : undefined} />
                    : r.kind === 'artifact' ? <PageIcon className={ic} />
                      : r.kind === 'machine' ? <ServerIcon className={ic} />
                        : <span className="text-[0.9375rem]">{r.icon}</span>}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex min-w-0 items-baseline gap-2">
                    {r.ref ? <span className="shrink-0 font-mono text-[0.6875rem] text-fg3" style={{ width: `${idWidth}ch` }}>{r.ref}</span> : null}
                    {r.project ? (
                      // the project quieter, and cut first; the space and role never
                      <span className="flex min-w-0 text-[0.875rem] phone:text-[1rem]">
                        <span className="min-w-0 truncate text-fg3">{r.project}</span>
                        <span className="shrink-0 whitespace-pre text-fg3">{r.sep}</span>
                        <span className="max-w-full shrink-0 truncate">{r.name}</span>
                      </span>
                    ) : (
                      <span className={clsx('truncate text-[0.875rem] phone:text-[1rem]', r.active && 'font-semibold')}>{r.label}</span>
                    )}
                  </span>
                  {r.sub ? <span className="truncate text-[0.75rem] text-fg3 phone:text-[0.8125rem]">{r.sub}</span> : null}
                </span>
              </div>
            )
          })
        )}
      </div>
    </Sheet>
  )
}
