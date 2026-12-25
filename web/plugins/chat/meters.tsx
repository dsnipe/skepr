// The plan pill with its popup, and the context ring, in a chat's box. The pill and popup (SF-122, SF-203) are the window's
// (mods/chat planPart, mods/chat-models/plan-popup.js); the numbers, words and states are core/machines.js planMeter().
import { clsx } from 'clsx'
import { memo, useEffect, useRef, useState, type CSSProperties } from 'react'
import { chatPlace, registry, useSnap, useStore } from '@client/kernel.ts'
import { Floating, useDismiss } from '@client/ui.tsx'
import * as MC from '@core/machines.js'

type Level = 'ok' | 'busy' | 'over'
const WORD = { ok: 'text-fg3', busy: 'text-work-fg', over: 'text-need-fg' }

type Kind = 'limit' | 'paused' | 'used' | 'plan'
type PlanPillLook = { kind: Kind; ring: number | null; clock: boolean; strong: boolean; text: string; narrow: string }
type PlanLimit = { short: string; used: number | null; strong: boolean; mark: number | null; says: string; sub: string; updated: string }
type Plan = { cli: string; pill: PlanPillLook; popup: { title: string; limits: PlanLimit[]; note: string; updated: string } }
const { planMeter, planMeterWords } = MC as unknown as { planMeter: (s: unknown, cli: string, now?: number) => Plan | null; planMeterWords: (m: Plan) => string }

function Ring({ pill }: { pill: PlanPillLook }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-4 shrink-0">
      {pill.kind === 'paused' ? <path data-pause d="M5.75 4.5v7M10.25 4.5v7" fill="none" strokeWidth="2" strokeLinecap="round" className="stroke-current" />
        : pill.kind === 'plan' ? <circle cx="8" cy="8" r="6" fill="none" strokeWidth="1.5" strokeDasharray="2.6 2.1" className="stroke-current" />
        : <>
          <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2.5" className="stroke-line2" />
          <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2.5" pathLength="100" strokeDasharray={`${Math.max(pill.ring ?? 0, 3)} 100`} transform="rotate(-90 8 8)" className="stroke-current" />
        </>}
      {pill.clock ? <path data-clock d="M8 4.8V8l2.2 1.4" fill="none" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" className="stroke-current" /> : null}
    </svg>
  )
}

function Limit({ l }: { l: PlanLimit }) {
  return (
    <div data-plan-limit={l.short} className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-semibold">{l.short}</span>
        <span className={clsx('tabular-nums', l.used === null && 'text-xs text-fg2')}>{l.says}</span>
      </div>
      <div className="relative h-2.5">
        <div className="absolute inset-x-0 top-[3px] h-1 rounded-full bg-line2" />
        {l.used ? <div className={clsx('absolute top-[3px] left-0 h-1 w-(--fill) rounded-full', l.strong ? 'bg-fg' : 'bg-fg2')} style={{ '--fill': `${Math.max(1, l.used)}%` } as CSSProperties} /> : null}
        {l.mark !== null ? <div data-plan-mark className="absolute top-0 left-(--at) h-2.5 w-0.5 -translate-x-1/2 bg-fg" style={{ '--at': `${l.mark}%` } as CSSProperties} /> : null}
      </div>
      {l.sub ? <div className="text-xs text-fg2">{l.sub}</div> : null}
      {l.updated ? <div className="text-xs text-fg2">{l.updated}</div> : null}
    </div>
  )
}

/** The popup over the message box (the box is the positioned parent), as the window's (mods/chat-models/plan-popup.js):
 *  it moves nothing and covers no typed word. `onMachine`: the machine's details, where the web has them. */
export function PlanDetail({ m, onMachine }: { m: Plan; onMachine?: () => void }) {
  return (
    <div data-plan-detail role="dialog" aria-label={m.popup.title} tabIndex={-1} className="absolute right-0 bottom-full z-20 mb-2 flex max-h-[60dvh] w-[19rem] max-w-full flex-col overflow-hidden rounded-[10px] border border-line bg-bg text-left text-sm font-normal text-fg shadow-menu outline-none">
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-3.5 py-3">
        <div className="font-semibold">{m.popup.title}</div>
        {m.popup.limits.map((l) => <Limit key={l.short} l={l} />)}
        {m.popup.note ? <p data-plan-note>{m.popup.note}</p> : null}
      </div>
      <div className="flex min-h-9 shrink-0 items-center justify-between gap-2 border-t border-line px-3.5 text-xs phone:min-h-[45px]">
        <span data-plan-updated className="min-w-0 truncate text-fg2">{m.popup.updated}</span>
        {onMachine ? <button type="button" data-plan-machine onClick={onMachine} className="relative shrink-0 self-stretch font-medium after:absolute after:-inset-x-3 after:inset-y-0">Machine details ›</button> : null}
      </div>
    </div>
  )
}

/** While open it has the keyboard (Esc closes it and never reaches the agent); a press outside or on the pill closes it,
 *  and typing goes on in the box it was opened over. */
function OpenPlan({ m, pill, onClose, onMachine }: { m: Plan; pill: HTMLButtonElement | null; onClose: () => void; onMachine?: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useDismiss(ref, onClose)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const had = document.activeElement
    // looked up now: by the time it closes the pill may be gone
    const typing = pill?.closest('[data-composer]')?.querySelector('textarea')
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      close.current()
    }
    // a resized window (not a phone's keyboard going, which only changes the height) just closes it
    const width = innerWidth
    const resize = () => innerWidth !== width && close.current()
    addEventListener('keydown', key, true)
    addEventListener('resize', resize)
    ref.current?.querySelector<HTMLElement>('[data-plan-detail]')?.focus({ preventScroll: true })
    return () => {
      removeEventListener('keydown', key, true)
      removeEventListener('resize', resize)
      // once it is gone: unless the focus went somewhere else by the person's own press, the box takes it again (on a
      // touch screen only if it had it, or the keyboard would jump up)
      setTimeout(() => {
        const now = document.activeElement
        // a press on the pill left the focus on it
        if ((now === document.body || now === null || now === pill) && typing?.isConnected && (had === typing || !matchMedia('(pointer: coarse)').matches)) typing.focus({ preventScroll: true })
      })
    }
  }, [pill])
  return <div ref={ref} className="contents"><PlanDetail m={m} onMachine={onMachine} /></div>
}

/** The plan pill: a ring and the limit closest to its end, or that tasks are paused or the plan is used up
 *  (core/machines.js planMeter). None with no reading. */
export const PlanPill = memo(function PlanPill({ chatKey, cli }: { chatKey: string; cli: string }) {
  const snap = useSnap()
  const [open, setOpen] = useState(false)
  const [machineShown, setMachineShown] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const kind = /codex/i.test(cli) ? 'codex' : /claude/i.test(cli) ? 'claude' : null
  const at = snap && chatPlace(snap, chatKey)
  const place = snap?.places.find((p) => p.id === at)
  // a chat whose place isn't in the snapshot has no known machine: no pill, never this computer's numbers
  const machine = place && snap?.machines.find((m) => m.machine === place.machine)
  const m = kind && place ? planMeter(machine?.stats, kind) : null
  // the reading gone: what was open over it is closed, not waiting to open again by itself
  const gone = !m
  useEffect(() => {
    if (!gone) return
    setOpen(false)
    setMachineShown(false)
  }, [gone])
  if (!m) return null
  const { pill } = m
  const Details = registry.machinePopup
  return (
    <span className="flex shrink-0 phone:@max-[401px]:mr-1">
      <button ref={button} type="button" data-plan-pill={pill.kind} aria-label={planMeterWords(m)} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}
        className={clsx('relative flex h-[34px] shrink-0 items-center gap-1.5 rounded-full border border-transparent bg-hover px-2.5 text-[0.6875rem] font-medium phone:@max-[401px]:px-2 whitespace-nowrap tabular-nums after:absolute after:inset-x-0 after:-inset-y-[5px] aria-expanded:border-fg2 phone:h-9', pill.strong ? 'text-fg' : 'text-fg2')}>
        <Ring pill={pill} />
        {pill.text === pill.narrow ? <span>{pill.text}</span> : <><span className="@max-[456px]:hidden">{pill.text}</span><span className="hidden @max-[456px]:inline">{pill.narrow}</span></>}
      </button>
      {open ? (
        <OpenPlan m={m} pill={button.current} onClose={() => setOpen(false)}
          onMachine={Details && machine?.stats?.health ? () => { setOpen(false); setMachineShown(true) } : undefined} />
      ) : null}
      {machineShown && Details && machine ? (
        <Floating anchor={button.current} place="below-end" gap={4} onClose={() => setMachineShown(false)}>
          <Details m={machine} onClose={() => setMachineShown(false)} />
        </Floating>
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
