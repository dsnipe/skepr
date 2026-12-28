// The web list by project (SF-242): which spaces stand under which project heading. Who belongs where is the window's own
// rule, lib/project-groups.js (the sidebar contract, sections 8 and 18), asked once for every machine's spaces, so a
// project on two machines is one group here.
import type { Place, PlaceTab, Say, Snapshot } from '@shared/types.ts'
import { readRoot } from '../../../lib/lead-icons.js'
import { projectGroups } from '../../../lib/project-groups.js'

export interface Project {
  slug: string
  title: string
  /** its spaces: the lead's first, then as the file lists them, each with its repo's worktree spaces after it */
  spaces: Place[]
  /** the space its lead is in and the name of the lead's tab (null: that space's Assistant leads) */
  lead: { space: Place; tab: string | null } | null
}

type Found = {
  groups: { project: string; title: string; lead: { space: string; tab: string | null } | null; members: string[] }[]
  /** what to draw, top to bottom (SB-66): the projects in the order of their first spaces, then the other spaces */
  layout: ({ group: string } | { id: string })[]
}

/** The projects of these spaces (given in the sidebar's order, which orders the projects); none while the Projects add-on
 *  is off (the snapshot then has no file), the file can't be read, or it names no open space. */
export function projectsIn(snap: Pick<Snapshot, 'projects' | 'host' | 'machines'>, places: Place[]): Project[] {
  const text = snap.projects
  if (!text) return []
  // the file writes this computer's spaces under its core's name, which the page does not otherwise know
  const local: string = (readRoot(text) as { machine?: string } | null)?.machine || snap.host
  const key = (p: Place) => (p.id.includes('/') ? p.id : `${local}/${p.id}`)
  // a worktree space goes where its repo's own space goes, as its row does in the window
  const mainOf = (p: Place) => (p.git === 'linked' ? places.find((m) => m.git === 'main' && m.repo === p.repo && m.machine === p.machine) : undefined)
  const blocks = places.filter((p) => !mainOf(p))
  const byKey = new Map(blocks.map((p) => [key(p), p]))
  const machines = Object.fromEntries((snap.machines ?? []).filter((m) => !m.here).map((m) => [m.machine, m.status !== 'off' && !m.connecting]))
  const window = { rows: places.map((p) => [key(p), p.name, p.folder ?? '']), complete: places.some((p) => !p.id.includes('/')), machines }
  const { groups, layout } = projectGroups(text, local, [...byKey.keys()], window) as Found
  const drawn = layout.flatMap((x) => ('group' in x ? groups.filter((g) => g.project === x.group) : []))
  return drawn.map((g) => {
    const ids = [...(g.lead ? [g.lead.space] : []), ...g.members]
    const own = ids.flatMap((id) => byKey.get(id) ?? [])
    const at = g.lead && byKey.get(g.lead.space)
    return {
      slug: g.project,
      title: g.title,
      spaces: own.flatMap((p) => [p, ...places.filter((k) => mainOf(k) === p)]),
      lead: g.lead && at ? { space: at, tab: g.lead.tab } : null,
    }
  })
}

/** What the heading's Lead button opens, and what the lead says for itself: its tab's chat (term), else the space's
 *  Assistant (term null); null: nobody leads here now, so no button. */
export function leadOf(lead: Project['lead']): { place: string; term: string | null; say: Say | null } | null {
  if (!lead) return null
  const { space, tab } = lead
  const to = (t: PlaceTab) => ({ place: space.id, term: t.term, say: t.say ?? null })
  // the session the window marked as leading (core/roles.js), wherever in the space it is
  const marked = space.tabs?.find((t) => t.who?.role === 'Lead')
  if (marked) return to(marked)
  const assistant = { place: space.id, term: null, say: space.assistantTab?.say ?? null }
  if (!tab || space.assistantTab?.who?.role === 'Lead') return assistant
  const named = space.tabs?.find((t) => t.name.trim().normalize('NFC') === tab)
  return named ? to(named) : null
}
