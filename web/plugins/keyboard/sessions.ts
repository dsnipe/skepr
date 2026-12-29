// Jump's sessions on the web, as the window's (mods/jump/sessions.js): Assistants, leads and the roles the person gave, and
// the session visited before this one, so ⌘K, Enter goes back. Which were visited is this browser's own (localStorage).
// core/search.js orders them.
import type { Snapshot } from '@shared/types.ts'
import * as S from '@core/search.js'
import { projectsIn } from '@plugins/places/projects.ts'

const { remember } = S as any

export type Visit = { key: string; tab: string }
/** A session: its space's Assistant (key c:<space>) or another tab's (key t:<address>, as the tab opens by) */
export type Session = { key: string; tab: string; place: string; term: string | null; named: boolean; role: string | null; on: string | null; label: string; project: string | null; fields: (string | null | undefined)[] }

const NOT_NAMED = ['Worker', 'Reviewer']

export function sessionsOf(snap: Snapshot, machineName: (m?: string) => string): Session[] {
  const remote = (snap.machines ?? []).length > 1 // one machine: its name would match letters on every row
  const project = new Map(projectsIn(snap, snap.places).flatMap((x) => x.spaces.map((s) => [s.id, x.title] as const)))
  return snap.places.flatMap((p) => {
    // tab: the tab's own id, which a session started again in it keeps
    const one = (key: string, tab: string | undefined, term: string | null, who: { role: string | null; on: string | null } | undefined, name?: string): Session => {
      const role = who?.role ?? null, on = who?.on ?? null
      return {
        key, tab: tab ?? key, place: p.id, term, role, on, named: !!role && !NOT_NAMED.includes(role), project: project.get(p.id) ?? null,
        label: [role, on].filter(Boolean).join(' · ') || name || 'Agent',
        fields: [role, on, name, p.name, project.get(p.id), remote ? machineName(p.machine) : null],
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
