// The web app's Calm look (SF-195), as the window draws it (SF-183, SF-184, SF-182): a session's state in a word and a dot
// (core/session-state.js), who it is as the role, bolder, then what it is on (core/roles.js, filled in by the service), and
// the chip around the name in the active pane (styles.css: data-chip, data-who-name).
import clsx from 'clsx'
import type { CSSProperties } from 'react'
import { SAYS, groupWord, toneHex } from '@core/session-state.js'
import { needsYou, waitingTasks } from '@shared/needs-you.ts'
import type { Place, PlaceTab, Say, Snapshot, Who } from '@shared/types.ts'

/** A tab's one word (mods/tabs-tasks/tab-words.js): its session's own; the Assistant's adds what waits in its space, each
 *  unless its count is off in Settings › Window */
export function tabSay(snap: Snapshot, place: Place, t: { assistant: boolean; say?: Say | null; more?: Say[] }): Say | null {
  const more = t.more ?? []
  if (!t.assistant) return groupWord([t.say, ...more]) as Say | null
  const waits = needsYou(snap)
  const red = snap.look?.red === false ? [] : waits.filter((w) => w.place === place.id).map((w) => (BROKE.has(w.kind) ? SAYS.error : SAYS.question))
  const held = waitingTasks(waits)
  const green = snap.look?.green === false ? [] : snap.tasks.filter((x) => x.place === place.id && !x.archived && x.status === 'ready' && !held.has(x.id)).map(() => SAYS.ready)
  // "2 ready" counts tasks to accept, not the Assistant that told of them
  const own = t.say?.kind === 'ready' && green.length ? null : t.say
  return groupWord([...red, ...green, own, ...more]) as Say | null
}
/** the waits that are no question (core/waits.js kinds), as the window's inbox.js items */
const BROKE = new Set(['provider', 'stopped', 'attention'])

/** Who a space's pane header says: the Assistant on its space, another tab's role or what its agent is on. null: keep
 *  the header's own name (Calm look off, or a plain terminal, which is named for the program in it) */
export function headerWho(place: Place, tab?: PlaceTab): Who | null {
  if (!tab) return place.assistantTab?.who ? { role: place.assistantTab.who.role, on: place.name } : null
  return tab.who && (tab.who.role || tab.agent || tab.cli) ? tab.who : null
}

/** A state's word: a dot in its colour and the word in the text's own; work is the grey word alone */
export function StateWord({ say, capital, className }: { say: Say; capital?: boolean; className?: string }) {
  const word = capital ? say.word[0].toUpperCase() + say.word.slice(1) : say.word
  return (
    <span className={clsx('flex shrink-0 items-center gap-1.5 whitespace-nowrap', say.tone === 'quiet' ? 'text-fg2' : 'text-fg', className)}>
      {say.tone === 'quiet' ? null : (
        <span aria-hidden data-dot className="size-[7px] shrink-0 rounded-full bg-(--dot) dark:bg-(--dot-dark)"
          style={{ '--dot': toneHex(say.tone, false), '--dot-dark': toneHex(say.tone, true) } as CSSProperties} />
      )}
      {word}
    </span>
  )
}

/** Who a session is: the role, bolder, then in grey what it is on; with no room that is cut first. data-chip: what the
 *  active pane's chip goes around */
export function WhoWords({ who, tight, className }: { who: Who; tight?: boolean; className?: string }) {
  const { role, on } = who
  return (
    <span className={clsx('flex min-w-0 items-center', tight ? 'gap-[7px]' : 'gap-3', className)}>
      {role ? <span data-chip className={clsx('max-w-full shrink-0 truncate', tight ? 'font-medium' : 'font-semibold')}>{role}</span> : null}
      {on ? <span {...(role ? {} : { 'data-chip': true })} className={clsx('min-w-0 truncate', role && 'font-normal text-fg2')}>{on}</span> : null}
    </span>
  )
}
