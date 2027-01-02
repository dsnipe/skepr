// An outsider's card (SF-325), in the Plan's place: who wrote it, its whole text with what its own page hides, what
// changed since it was read, and the person's own words on what to do. Confirm gives back the version on screen; when
// its author changed it meanwhile, the new one is shown. It starts nothing. The window's is mods/plan/read.js.
import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { act } from '@client/kernel.ts'
import { field, Ghost, Primary } from '@client/ui.tsx'
import { NO_TODO, readWords } from '@core/plan-view.js'
import type { ReadCard, ReadPiece } from '@shared/types.ts'
import type { Row } from './model.ts'

type Said = { title: string; who: string; where: string; hidden: string; changed: string; all: string; todo: string; note: string; button: string }
type Answer = { ok?: boolean; error?: string; card?: ReadCard }

const label = 'flex flex-col gap-1.5 text-[0.75rem] text-fg3 phone:text-[0.8125rem]'
const paper = 'rounded-box bg-bubble p-3 font-mono text-[0.78125rem] leading-[1.55] whitespace-pre-wrap text-fg [overflow-wrap:anywhere]'

/** A text as it was written: no markdown, no link, no picture */
function Pieces({ of }: { of: ReadPiece[] }) {
  return <>{of.map((p, i) => (p.kind === 'text' ? p.text : <mark key={i} data-hidden={p.kind} className="rounded-[3px] bg-sel box-decoration-clone px-0.5 text-work-fg">{p.text}</mark>))}</>
}

/** The view, drawn. card: null while it is read */
export function ReadView({ row, card, todo, error, busy, onTodo, onConfirm, onCancel }: {
  row: Pick<Row, 'ref' | 'title'>; card: ReadCard | null; todo: string; error: string; busy: boolean
  onTodo: (text: string) => void; onConfirm: () => void; onCancel: () => void
}) {
  const w = card ? (readWords(card) as Said) : null
  return (
    <form data-plan-read aria-label={w?.title ?? 'Read the card'} className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); onConfirm() }}>
      <div className="min-h-0 flex-1 touch-pan-y overflow-x-hidden overflow-y-auto overscroll-contain px-4 py-4">
        <div className="mx-auto flex w-full max-w-[640px] flex-col gap-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold">{w?.title ?? 'Read the card'}</h3>
            <p className="truncate text-[0.75rem] text-fg3">{row.ref} · {row.title}</p>
          </div>
          {!card || !w ? <p role={error ? 'alert' : 'status'} className={clsx('py-6 text-center [overflow-wrap:anywhere]', error ? 'text-need-fg' : 'text-fg3')}>{error || 'Reading the card…'}</p> : (
            <>
              <div data-read-who className="flex flex-col gap-0.5 rounded-box border border-work p-3 text-[0.8125rem] text-fg2 [overflow-wrap:anywhere]">
                <span className="text-[0.875rem] font-semibold text-work-fg">{w.who}</span>
                <span>{w.where}</span>
                <span data-read-hidden className={card.hidden ? 'text-work-fg' : 'text-fg3'}>{w.hidden}</span>
              </div>
              {card.again ? <p role="status" data-read-why className="text-[0.8125rem] text-work-fg">{card.again}</p> : null}
              {card.changes?.length ? (
                <section className={label}>{w.changed}
                  <div data-read-changes className={paper}>
                    {card.changes.map((c, i) => (
                      <div key={i} className="flex gap-2">
                        <span aria-label={c.kind === 'gone' ? 'removed' : 'added'} className={clsx('shrink-0', c.kind === 'gone' ? 'text-need-fg' : 'text-ready-fg')}>{c.kind === 'gone' ? '−' : '+'}</span>
                        <span className="min-w-0"><Pieces of={c.pieces} /></span>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
              <section className={label}>{w.all}
                <div data-read-text className={paper}>
                  <div className="pb-2 font-semibold"><Pieces of={card.title} /></div>
                  <Pieces of={card.text} />
                  {card.left_out ? <div className="pt-2 text-work-fg">{card.left_out}</div> : null}
                </div>
              </section>
              <label className={label}>{w.todo}
                <textarea data-read="todo" rows={3} value={todo} placeholder="What the agent should do about it"
                  className={clsx(field, 'field-sizing-content max-h-60 min-h-20 w-full shrink-0 resize-none rounded-row bg-bg px-2.5 py-2 text-[0.875rem] text-fg phone:text-base')}
                  onChange={(e) => onTodo(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onConfirm() } }} />
              </label>
              {error ? <p role="alert" className="text-[0.8125rem] text-need-fg [overflow-wrap:anywhere]">{error}</p> : null}
            </>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t border-line px-4 py-3 phone:pb-[max(env(safe-area-inset-bottom),--spacing(3))]">
        <span role="status" className="min-w-0 flex-1 text-[0.75rem] text-fg3">{busy && card ? 'Saving…' : w?.note}</span>
        <Ghost type="button" data-read-cancel className="h-[34px] text-sm! phone:h-11 phone:text-base!" onClick={onCancel}>Cancel</Ghost>
        {w ? <Primary type="submit" data-read-go disabled={busy}>{w.button}</Primary> : null}
      </div>
    </form>
  )
}

/** The view at work: reads the card, and closes once herdr-task took the person's word for exactly that version. */
export function ReadPanel({ row, onDone }: { row: Row; onDone: () => void }) {
  const [card, setCard] = useState<ReadCard | null>(null)
  const [todo, setTodo] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const open = useRef(true)
  const at = { ref: row.ref, folder: row.list.folder, machine: row.list.machine }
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
    void ask({ type: 'plan-read', ...at }, (r) => {
      if (!r.card) return setError("herdr-task didn't show the card.")
      setCard(r.card)
      setTodo(r.card.todo)
    })
    // Esc goes back to the Plan, before the app's own keys would close it
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      e.stopImmediatePropagation()
      onDone()
    }
    addEventListener('keydown', on, true)
    return () => { open.current = false; removeEventListener('keydown', on, true) }
  }, [])
  const confirm = () => {
    if (busy || !card) return
    if (!todo.trim()) return setError(NO_TODO)
    void ask({ type: 'plan-read-confirm', ...at, rev: card.rev, todo }, (r) => (r.card ? setCard(r.card) : onDone())) // the words typed stay
  }
  return <ReadView row={row} card={card} todo={todo} error={error} busy={busy} onTodo={(text) => { setTodo(text); setError('') }} onConfirm={confirm} onCancel={onDone} />
}
