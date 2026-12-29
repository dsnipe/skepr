// Jump's sessions on the web, as the window's (mods/jump/sessions.js): every agent session, each named whole (core/roles.js
// sessionName()) and with its place in the left panel. core/search.js picks which are listed and orders them, so ⌘K, Enter
// goes back to the one visited before this one. Which were visited is this browser's own (localStorage).
import type { Snapshot } from '@shared/types.ts'
import * as R from '@core/roles.js'
import * as S from '@core/search.js'
import { projectsIn } from '@plugins/places/projects.ts'

const { remember } = S as any
const { sessionName } = R as any

export type Visit = { key: string; tab: string }
/** A session: its space's Assistant (key c:<space>) or another tab's (key t:<address>, as the tab opens by) */
export type Session = {
  key: string; tab: string; place: string; term: string | null; role: string | null; on: string | null
  /** what it is called (core/roles.js sessionName): the project and its separator drawn quieter, then the space and role */
  project: string | null; sep: string; name: string; label: string
  /** the space, for the quiet line of a lead; machine: its key, where there are others */
  space: string; open: boolean; order: number; fields: (string | null | undefined)[]; names: string[]
}

/** order: the spaces' ids as the left panel shows them, top to bottom */
export function sessionsOf(snap: Snapshot, machineName: (m?: string) => string, order: string[] = []): Session[] {
  const remote = (snap.machines ?? []).length > 1 // one machine: its name would match letters on every row
  const projects = projectsIn(snap, snap.places)
  const project = new Map(projects.flatMap((x) => x.spaces.map((s) => [s.id, x.title] as const)))
  const at = new Map(order.map((id, n) => [id, n] as const))
  return snap.places.flatMap((p, i) => {
    let n = 0
    // tab: the tab's own id, which a session started again in it keeps
    const one = (key: string, tab: string | undefined, term: string | null, who: { role: string | null; on: string | null } | undefined, tabName?: string): Session => {
      const role = who?.role ?? null, on = who?.on ?? null
      const title = project.get(p.id) ?? null
      const called = sessionName({ role, project: title, space: p.name, on: on ?? tabName })
      return {
        key, tab: tab ?? key, place: p.id, term, role, on, ...called, space: p.name, open: true,
        order: (at.get(p.id) ?? order.length + i) + n++ / 1000,
        fields: [role, on, tabName, p.name, title, remote ? machineName(p.machine) : null],
        // what it is called whole: the search puts such a match on top (a bare role names many, so it is not one)
        names: [called.label, called.name !== role ? called.name : null, on].filter(Boolean),
      }
    }
    const own = p.assistantTab
    return [
      // only one that runs or has its tab: every space carries an entry for the Assistant it could start
      ...(own?.live || own?.id ? [one(`c:${p.id}`, own.id, null, own.who ?? { role: 'Assistant', on: null })] : []),
      // a shell's tab is no session
      ...(p.tabs ?? []).filter((t) => t.agent || t.who?.role).map((t) => one(t.term, t.id, t.term, t.who, t.name)),
    ]
  })
}

/** What is on screen: a space's other tab, else its Assistant; a task's chat is no session of these */
export function hereOf(snap: Snapshot, ui: { place: string; term: string | null; task: string | null }): Visit | null {
  if (ui.task) return null
  const p = snap.places.find((x) => x.id === ui.place)
  if (!p) return null
  const t = p.tabs?.find((x) => x.term === ui.term)
  const key = t ? t.term : `c:${p.id}`
  return { key, tab: (t ? t.id : p.assistantTab?.id) ?? key }
}

const KEPT = 'jump.recent'
let held: Visit[] | null = null
export function recent(): Visit[] {
  if (!held) {
    try { held = JSON.parse(localStorage.getItem(KEPT) ?? '[]') } catch { held = [] }
  }
  return Array.isArray(held) ? held : []
}

export function visit(v: Visit | null) {
  if (!v || recent()[0]?.key === v.key) return
  held = remember(recent(), v)
  try { localStorage.setItem(KEPT, JSON.stringify(held)) } catch { /* it still holds for this page */ }
}
