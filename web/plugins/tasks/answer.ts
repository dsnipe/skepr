// A wait answered in its Tasks row (SF-37): which cards a row has, when an answered row leaves the list, and where the
// selection goes next. The cards are the chat's own (plugins/needs NeedCard); this is what the list keeps about them.
import type { Need } from '../../shared/types.ts'

/** task id -> the needs answered here, and when */
export type Answered = Map<string, { ids: string[]; at: number }>

/** an answered row stays out this long at most: still waiting after that, it comes back */
export const ANSWERED_MS = 30_000

/** a task's waits that have something to show, oldest first: one for each agent asking (its worker, a reviewer). From the
 *  snapshot's needs: the Needs you list (needsYou) keeps one a task */
export const cardsOf = (needs: Need[], task: string, since?: number): Need[] =>
  needs.filter((n) => n.task === task).sort((a, b) => a.at - b.at)
    // a wait with no card is as old as its task says, so a later one of the same agent is another
    .map((n) => (n.id === 'attention' && since ? { ...n, at: since } : n))

/** what an answered card is remembered by: its id (a card's and a secret's are their own), with its time for a wait with no card */
export const markOf = (n: Need) => (n.id === 'attention' ? `attention:${n.at}` : n.id)

/** the cards still to answer: those answered here are out already */
export function openCards(answered: Answered, task: string, needs: Need[], now = Date.now()): Need[] {
  const a = answered.get(task)
  return a && now - a.at < ANSWERED_MS ? needs.filter((n) => !a.ids.includes(markOf(n))) : needs
}

/** whether a task's row leaves Waits on you: everything it waited for was answered here, just now */
export function gone(answered: Answered, task: string, needs: Need[], now = Date.now()) {
  const a = answered.get(task)
  return !!a && now - a.at < ANSWERED_MS && needs.every((n) => a.ids.includes(markOf(n)))
}

export function markAnswered(answered: Answered, task: string, need: Need, now = Date.now()): Answered {
  const a = answered.get(task)
  const ids = a && now - a.at < ANSWERED_MS ? a.ids : []
  return new Map(answered).set(task, { ids: [...ids, markOf(need)], at: now })
}

/** the row the selection moves to when `current` leaves: the next in the list, else the one before */
export function nextRow(rows: string[], current: string): string | null {
  const i = rows.indexOf(current)
  return i < 0 ? rows[0] ?? null : rows[i + 1] ?? rows[i - 1] ?? null
}
