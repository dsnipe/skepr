// The plan pill and the context ring in a chat's box. The pill (SF-122, the designer's variant B) is the window's
// (mods/chat planPart); its detail opens above the box (the box is the positioned parent): the one period closest to its limit, percent used; a press opens the detail. The numbers and
// words are core/machines.js planMeter(): fresh as it is, grey with a clock when stale (over 15 min), the word Plan from 24 h; no pill with no reading.
import { clsx } from 'clsx'
import { memo, useState } from 'react'
import { chatPlace, useSnap, useStore } from '@client/kernel.ts'
import * as MC from '@core/machines.js'

type Level = 'ok' | 'busy' | 'over'
type PlanWin = { name: string; short: string; used: number; level: Level; words: string; refill: string }
type Plan = { cli: string; state: 'fresh' | 'stale' | 'old'; level: Level; shown: PlanWin | null; windows: PlanWin[]; age: string; updated: string }
const { planMeter, planMeterWords, readWords, planFeed } = MC as unknown as { planMeter: (s: unknown, cli: string) => Plan | null; planMeterWords: (m: Plan) => string; readWords: (m: Plan) => string; planFeed: (cli: string) => string }

const WORD = { ok: 'text-fg3', busy: 'text-work-fg', over: 'text-need-fg' }

/** The details a press on the pill opens (a bottom sheet on a phone is the same box, kept inside the chat's width). */
export function PlanDetail({ m, kind }: { m: Plan; kind: string }) {
  return (
  <div data-plan-detail role="dialog" aria-label="Plan usage" className="absolute right-1.5 bottom-full z-20 mb-2 w-72 max-w-[calc(100%-0.75rem)] rounded-2xl bg-bg p-3 text-sm shadow-menu">
    <div className="mb-2 flex justify-between"><span className="font-medium">Plan usage</span><span className="text-fg3">{kind === 'codex' ? 'Codex' : 'Claude'}</span></div>
    <div data-plan-updated className="mb-2 text-fg3">{readWords(m)}</div>
    {m.windows.map((w) => (
      <div key={w.short} className="flex justify-between gap-3 border-t border-line2 py-1.5">
        <div><div>{w.name}</div><div className="text-xs text-fg3">{w.refill}</div></div>
        <div className={clsx('whitespace-nowrap', WORD[w.level])}>{w.words}</div>
      </div>
    ))}
    <div className="border-t border-line2 pt-1.5 text-xs text-fg3">{planFeed(kind)}</div>
  </div>
  )
}

/** The plan pill: ring, period, percent used. Hidden unless the number is fresh. */
export const PlanPill = memo(function PlanPill({ chatKey, cli }: { chatKey: string; cli: string }) {
  const snap = useSnap()
  const [open, setOpen] = useState(false)
  if (!snap) return null
  const kind = /codex/i.test(cli) ? 'codex' : /claude/i.test(cli) ? 'claude' : null
  if (!kind) return null
  const at = chatPlace(snap, chatKey)
  const place = snap.places.find((p) => p.id === at)
  // a chat whose place isn't in the snapshot has no known machine: no pill, never this computer's numbers
  if (!place) return null
  const machine = snap.machines.find((m) => m.machine === place.machine)
  const m = planMeter(machine?.stats, kind)
  if (!m) return null
  const used = m.shown?.used ?? 0
  // stale (SF-128): grey, a clock hand in the ring; old: the clock and the word Plan, no number
  const dim = m.state !== 'fresh'
  return (
    <span className="flex shrink-0">
      <button type="button" data-plan-pill aria-label={planMeterWords(m)} aria-expanded={open} onClick={() => setOpen(!open)}
        className={clsx('flex h-[34px] shrink-0 items-center gap-1.5 rounded-full bg-hover px-2.5 text-[0.6875rem] tabular-nums phone:h-9', dim ? 'text-fg3' : WORD[m.level])}>
        <svg aria-hidden viewBox="0 0 16 16" className="size-4 -rotate-90">
          <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2.5" className="stroke-line2" />
          {m.state === 'old' ? <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2" className="stroke-current" /> : <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2.5" pathLength="100" strokeDasharray={`${Math.max(used, 3)} 100`} className="stroke-current" />}
          {dim ? <path data-clock d="M8 4.8V8l2.2 1.4" transform="rotate(90 8 8)" fill="none" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" className="stroke-current" /> : null}
        </svg>
        {m.shown ? <><span className="text-fg3">{m.shown.short}</span><span className="font-medium">{used}%</span></> : <span className="font-medium">Plan</span>}
      </button>
      {open ? (
        <PlanDetail m={m} kind={kind} />
      ) : null}
    </span>
  )
})

/** How full the agent's context window is, as a small ring by the model button (the window's: mods/chat ringPart); a
 *  press shows the percent and the tokens (no hover tooltips, SHEP-25) */
export const ContextRing = memo(function ContextRing({ chatKey }: { chatKey: string }) {
  const fill = useStore((s) => s.chats[chatKey]?.agent?.context)
  const [said, setSaid] = useState(false)
  if (!fill) return null
  return (
    <button type="button" data-context-ring aria-label={fill.words} onClick={() => setSaid(!said)}
      className={clsx('flex h-[34px] shrink-0 items-center gap-1 rounded-full px-1 text-[0.6875rem] tabular-nums hover:bg-hover phone:-mx-1 phone:h-11 phone:px-0.5', WORD[fill.level])}>
      <svg aria-hidden viewBox="0 0 16 16" className="size-4 -rotate-90">
        <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2.5" className="stroke-line2" />
        <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2.5" pathLength="100" strokeDasharray={`${Math.max(fill.pct, 3)} 100`} className="stroke-current" />
      </svg>
      {said ? <span className="whitespace-nowrap">{fill.said}</span> : null}
    </button>
  )
})
