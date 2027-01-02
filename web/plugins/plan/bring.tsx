// "Bring in issues…" (SF-326), in the Plan's place: a repository's open issues that aren't here yet, newest first, each with
// its author (amber when that isn't somebody known to have a say in the project). The picked ones become To dos; none of
// them starts. The window's is mods/plan/bring.js.
import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { act } from '@client/kernel.ts'
import { field, Ghost, Primary } from '@client/ui.tsx'
import { BRING, bringButton, byWords, foundIssues, pickedWords } from '@core/plan-view.js'
import type { IssueList, ListedIssue } from '@shared/types.ts'
import type { Picks } from './model.ts'

type Answer = { ok?: boolean; error?: string; list?: IssueList; failed?: string[] }
const by = byWords as (i: ListedIssue) => { text: string; tone: 'plain' | 'warn' }
const found = foundIssues as (issues: ListedIssue[], q: string) => ListedIssue[]
const said = pickedWords as (issues: ListedIssue[]) => string

/** The picker, drawn. list: null while it is read */
export function BringView({ from, at, list, picked, q, failed, error, busy, onFrom, onFind, onPick, onBring, onCancel }: {
  from: Picks[]; at: Picks; list: IssueList | null; picked: Set<string>; q: string; failed: string[]; error: string; busy: boolean
  onFrom: (p: Picks) => void; onFind: (q: string) => void; onPick: (key: string) => void; onBring: () => void; onCancel: () => void
}) {
  const all = list?.issues ?? [], shown = found(all, q), chosen = all.filter((i) => picked.has(i.key)), warn = said(chosen)
  const quiet = (text: string) => <p role="status" className="py-6 text-center text-fg3">{text}</p>
  return (
    <form data-plan-bring aria-label={BRING.title} className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); onBring() }}>
      <div className="min-h-0 flex-1 touch-pan-y overflow-x-hidden overflow-y-auto overscroll-contain px-4 py-4">
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-semibold">{BRING.title}</h3>
            <p className="truncate text-[0.75rem] text-fg3">{at.name} · {at.service}</p>
          </div>
          {from.length > 1 ? (
            <div role="radiogroup" aria-label="Repository" className="flex flex-wrap gap-1.5">
              {from.map((p) => (
                <button key={p.project} type="button" role="radio" aria-checked={p.project === at.project} data-bring-from={p.project} onClick={() => onFrom(p)}
                  className={clsx('press-dim h-7 rounded-full px-3 text-[0.75rem] coarse:h-11 phone:h-11 phone:text-[0.875rem]', p.project === at.project ? 'bg-sel text-fg' : 'bg-bubble text-fg2 hover:text-fg')}>{p.name}</button>
              ))}
            </div>
          ) : null}
          {all.length ? <input type="search" data-bring="find" aria-label={BRING.find} placeholder={BRING.find} value={q} onChange={(e) => onFind(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}
            className={clsx(field, 'h-9 w-full rounded-row bg-bg px-2.5 text-[0.875rem] text-fg phone:h-11 phone:text-base')} /> : null}
          {(list?.notes ?? []).map((x) => <p key={x} data-bring-note className="text-[0.8125rem] text-work-fg">{x}</p>)}
          {failed.map((x) => <p key={x} role="alert" data-bring-failed className="text-[0.8125rem] text-work-fg [overflow-wrap:anywhere]">Not brought in: {x}</p>)}
          {!list ? (error ? <p role="alert" className="py-6 text-center text-need-fg [overflow-wrap:anywhere]">{error}</p> : quiet(BRING.reading))
            : !all.length ? quiet(BRING.none) : !shown.length ? quiet(BRING.noMatch) : (
              <ul className="-mx-2">
                {shown.map((i) => {
                  const who = by(i), on = picked.has(i.key)
                  return (
                    <li key={i.key} className="list-none">
                      <label data-issue={i.key} className={clsx('flex min-h-9 cursor-pointer items-center gap-2.5 rounded-row px-2 hover:bg-hover coarse:min-h-12 phone:min-h-14', on && 'bg-sel')}>
                        <input type="checkbox" checked={on} onChange={() => onPick(i.key)} className="size-4 shrink-0 accent-(--fg)" />
                        <span className="flex min-w-0 flex-1 items-center gap-2.5 phone:flex-col phone:items-stretch phone:gap-0 phone:py-1">
                          <span className="w-12 shrink-0 truncate font-mono text-[0.6875rem] text-fg3 phone:hidden">{i.key}</span>
                          <span className="min-w-0 flex-1 truncate text-[0.875rem] phone:flex-none phone:text-base">{i.words}</span>
                          <span className="flex min-w-0 shrink-0 items-center gap-2.5 text-[0.75rem] phone:gap-1.5 phone:text-[0.8125rem]">
                            <span className="hidden shrink-0 font-mono text-[0.75rem] text-fg3 phone:inline">{i.key}</span>
                            {i.column ? <span className="shrink-0 text-fg3">{i.column}</span> : null}
                            <span data-by={who.tone} className={clsx('max-w-52 min-w-0 truncate', who.tone === 'warn' ? 'text-work-fg' : 'text-fg2')}>{who.text}</span>
                          </span>
                        </span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            )}
          {list?.cut?.length ? <p className="text-[0.75rem] text-fg3">{BRING.cut}</p> : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t border-line px-4 py-3 phone:pb-[max(env(safe-area-inset-bottom),--spacing(3))]">
        <span role="status" data-bring-said className={clsx('min-w-0 flex-1 text-[0.75rem] [overflow-wrap:anywhere]', list && error ? 'text-need-fg' : warn ? 'text-work-fg' : 'text-fg3')}>
          {(list && error) || (busy && list ? 'Bringing them in…' : warn || BRING.note)}
        </span>
        <Ghost type="button" data-bring-cancel className="h-[34px] text-sm! phone:h-11 phone:text-base!" onClick={onCancel}>Cancel</Ghost>
        <Primary type="submit" data-bring-go disabled={busy || !chosen.length}>{bringButton(chosen.length)}</Primary>
      </div>
    </form>
  )
}

/** The picker at work: what came in closes it; one that couldn't is said, and the list is read again. */
export function BringPanel({ from, onDone }: { from: Picks[]; onDone: () => void }) {
  const [at, setAt] = useState(from[0]!)
  const [list, setList] = useState<IssueList | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [q, setQ] = useState('')
  const [failed, setFailed] = useState<string[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const turn = useRef(0) // another repository picked, or closed: the answer on its way counts for nothing
  const ask = async (body: Parameters<typeof act>[0], then: (r: Answer) => void) => {
    const n = ++turn.current
    setBusy(true)
    setError('')
    let r: Answer
    try { r = (await act(body)) as Answer } catch (e) { r = { ok: false, error: (e as Error).message } }
    if (n !== turn.current) return
    setBusy(false)
    if (r?.ok === false) setError(r.error ?? 'herdr-task refused it.')
    else then(r)
  }
  const read = (p: Picks) => void ask({ type: 'plan-issues', project: p.project, machine: p.machine }, (r) => {
    if (!r.list) return setError("herdr-task didn't list the issues.")
    setList(r.list)
  })
  useEffect(() => {
    read(at)
    // Esc goes back to the Plan, before the app's own keys would close it
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      e.stopImmediatePropagation()
      onDone()
    }
    addEventListener('keydown', on, true)
    return () => { turn.current++; removeEventListener('keydown', on, true) }
  }, [])
  const choose = (p: Picks) => { setAt(p); setList(null); setPicked(new Set()); setFailed([]); setQ(''); read(p) }
  const bring = () => {
    if (busy || !picked.size) return
    void ask({ type: 'plan-bring', project: at.project, machine: at.machine, issues: [...picked] }, (r) => {
      if (!r.failed?.length) return onDone()
      setFailed(r.failed)
      setPicked(new Set())
      read(at)
    })
  }
  const pick = (key: string) => setPicked((had) => { const next = new Set(had); if (!next.delete(key)) next.add(key); return next })
  return <BringView from={from} at={at} list={list} picked={picked} q={q} failed={failed} error={error} busy={busy} onFrom={choose} onFind={setQ} onPick={pick} onBring={bring} onCancel={onDone} />
}
