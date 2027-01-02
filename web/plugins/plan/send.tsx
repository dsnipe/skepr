// "Add to plan" (SF-324), in the Plan's place: the title, text and labels that would go, where, under which account and
// who can read it there, as `herdr-task plan --preview` says them (after redaction, never before it). The words can be
// changed here. Send gives back exactly what is on screen; when that no longer holds, or redaction changes what was
// typed, nothing goes and the new words are shown. The window's is mods/plan/send.js.
import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { act } from '@client/kernel.ts'
import { field, Ghost, Primary } from '@client/ui.tsx'
import { REDACTED, sendWords } from '@core/plan-view.js'
import type { PlanCard } from '@shared/types.ts'
import type { Row } from './model.ts'

type Words = { title: string; text: string }
type Said = { open: boolean; title: string; who: string; where: string; textLabel: string; goes: string[]; stays: string[]; note: string; button: string }
type Answer = { ok?: boolean; error?: string; preview?: PlanCard; again?: PlanCard }

const input = clsx(field, 'w-full shrink-0 rounded-row bg-bg px-2.5 text-[0.875rem] text-fg phone:text-base')
const label = 'flex flex-col gap-1.5 text-[0.75rem] text-fg3 phone:text-[0.8125rem]'

function List({ heading, tone, lines, ...data }: { heading: string; tone: string; lines: string[] }) {
  return (
    <div {...data} className="flex min-w-0 flex-1 flex-col gap-1 rounded-box bg-bubble p-3 text-[0.8125rem]">
      <h4 className={clsx('font-semibold', tone)}>{heading}</h4>
      <ul className="flex flex-col gap-1 text-fg2">{lines.map((x) => <li key={x} className="[overflow-wrap:anywhere]">{x}</li>)}</ul>
    </div>
  )
}

/** The dialog, drawn. card: null while it is read */
export function SendView({ row, card, words, why, error, busy, onWords, onSend, onCancel }: {
  row: Pick<Row, 'ref' | 'title'>; card: PlanCard | null; words: Words; why: string; error: string; busy: boolean
  onWords: (w: Words) => void; onSend: () => void; onCancel: () => void
}) {
  const w = card ? (sendWords(card) as Said) : null
  return (
    <form data-plan-send aria-label={w?.title ?? 'Add to plan'} className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); onSend() }}>
      <div className="min-h-0 flex-1 touch-pan-y overflow-x-hidden overflow-y-auto overscroll-contain px-4 py-4">
        <div className="mx-auto flex w-full max-w-[640px] flex-col gap-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold">{w?.title ?? 'Add to plan'}</h3>
            <p className="truncate text-[0.75rem] text-fg3">{row.ref} · {row.title}</p>
          </div>
          {!card || !w ? <p role={error ? 'alert' : 'status'} className={clsx('py-6 text-center [overflow-wrap:anywhere]', error ? 'text-need-fg' : 'text-fg3')}>{error || 'Reading what would be sent…'}</p> : (
            <>
              <div data-send-place={card.shown.place.visibility} className={clsx('flex flex-col gap-0.5 rounded-box border p-3', w.open ? 'border-work' : 'border-line')}>
                <span className={clsx('font-semibold', w.open && 'text-work-fg')}>{w.who}</span>
                <span className="text-[0.8125rem] text-fg2 [overflow-wrap:anywhere]">{w.where}</span>
              </div>
              <label className={label}>Title
                <input data-send="title" autoFocus maxLength={500} value={words.title} className={clsx(input, 'h-9 phone:h-11')} onChange={(e) => onWords({ ...words, title: e.target.value })} />
              </label>
              <label className={label}>{w.textLabel}
                <textarea data-send="text" rows={4} value={words.text} className={clsx(input, 'field-sizing-content max-h-72 min-h-24 resize-none py-2')}
                  onChange={(e) => onWords({ ...words, text: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSend() } }} />
              </label>
              {why ? <p role="status" data-send-why className="text-[0.8125rem] text-work-fg">{why}</p> : null}
              <div className="flex gap-2.5 phone:flex-col">
                <List data-send-goes heading="Goes out" tone="text-ready-fg" lines={w.goes} />
                <List data-send-stays heading="Stays here" tone="text-fg3" lines={w.stays} />
              </div>
              {error ? <p role="alert" className="text-[0.8125rem] text-need-fg [overflow-wrap:anywhere]">{error}</p> : null}
            </>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t border-line px-4 py-3 phone:pb-[max(env(safe-area-inset-bottom),--spacing(3))]">
        <span role="status" className="min-w-0 flex-1 text-[0.75rem] text-fg3">{busy && card ? 'Sending…' : w?.note}</span>
        <Ghost type="button" data-send-cancel className="h-[34px] text-sm! phone:h-11 phone:text-base!" onClick={onCancel}>Cancel</Ghost>
        {w ? <Primary type="submit" data-send-go disabled={busy}>{w.button}</Primary> : null}
      </div>
    </form>
  )
}

/** The dialog at work: reads what would go, and closes once herdr-task took exactly that. */
export function SendPanel({ row, onDone }: { row: Row; onDone: (sent: boolean) => void }) {
  const [card, setCard] = useState<PlanCard | null>(null)
  const [words, setWords] = useState<Words>({ title: '', text: '' })
  const [why, setWhy] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const open = useRef(true)
  const at = { ref: row.ref, folder: row.list.folder, machine: row.list.machine }
  const show = (p: PlanCard) => {
    setCard(p)
    setWords({ title: p.title, text: p.text })
    setWhy(p.why ?? (p.redacted ? REDACTED : ''))
  }
  const ask = async (body: Parameters<typeof act>[0], then: (r: Answer) => void) => {
    setBusy(true)
    setError('')
    try {
      const r = (await act(body)) as Answer
      if (!open.current) return
      if (r?.ok === false) setError(r.error ?? 'herdr-task refused it.')
      else then(r)
    } catch (e) {
      if (open.current) setError((e as Error).message)
    }
    if (open.current) setBusy(false)
  }
  useEffect(() => {
    open.current = true
    void ask({ type: 'plan-preview', ...at }, (r) => (r.preview ? show(r.preview) : setError("herdr-task didn't say what would be sent.")))
    // Esc goes back to the Plan, before the app's own keys would close it
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      e.stopImmediatePropagation()
      onDone(false)
    }
    addEventListener('keydown', on, true)
    return () => { open.current = false; removeEventListener('keydown', on, true) }
  }, [])
  const send = () => {
    if (busy || !card) return
    if (!words.title.trim()) return setError('Give the card a title.')
    void ask({ type: 'plan-add', ...at, ...words, shown: card.shown }, (r) => (r.again ? show(r.again) : onDone(true)))
  }
  return <SendView row={row} card={card} words={words} why={why} error={error} busy={busy} onWords={(w) => { setWords(w); setError('') }} onSend={send} onCancel={() => onDone(false)} />
}
