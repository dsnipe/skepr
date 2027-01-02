// The card a reply, question or review row opens (SF-61), the window's (mods/tasks replyCard) in the web's: the same
// words (core/waits.js cardSays), a tap for the suggested answer, One more round for a review, and a box for anything else.
import { useEffect, useState } from 'react'
import * as WT from '@core/waits.js'
import { act, openBrowser, openTask, getState, registry, useDraft } from '@client/kernel.ts'
import { enterHint, sendsNow } from '@client/enter.ts'
import { field, LinkButton, Primary, TextBox } from '@client/ui.tsx'
import type { Need, Task } from '@shared/types.ts'
import clsx from 'clsx'
import { MarkdownWords } from '@plugins/chat/markdown.tsx'

export type WaitWords = { text?: string; source?: string; suggest?: string; rounds?: { used: number; of: number }; findings?: string; want?: string; browser?: boolean }
type Says = { rule: string; head: string; findings: string; text: string; from: string; suggest: string; chip: string; whole: string }
type BoardAsk = Task['planAsk']
const boardSays = WT.boardSays as (ask: BoardAsk) => { text: string; yes: string | null; no: string; note: boolean; buttons: { id: string; label: string }[] | null }
const cardSays = WT.cardSays as (ref: string, kind: string, w: WaitWords | null | undefined, said?: string) => Says

/** What the person's words to a card do (SF-75): a review card's yes adds the round itself, as One more round does (round),
 *  anything else goes to the worker as typed, a review card's with the rule that ready needs a reviewed final commit. */
/** a phone answers in the task's chat, except what the planner board asks (no chat holds that card, SF-66) and a review
 *  round's card (SF-75): the chat has no way to add the round, the card does */
export const answersInPlace = (phone: boolean, kind: string) => !phone || kind === 'board' || kind === 'review'

export function answerOf(kind: string, words: string, suggest: string | null, wait?: WaitWords | null): { round: true } | { send: string } {
  if (kind !== 'review' || !(WT.asksRound as (w: unknown) => boolean)(wait)) return { send: words }
  return (WT.roundAnswer as (s: string, g: string | null) => string)(words, suggest) === 'round' ? { round: true } : { send: (WT.withRule as (s: string) => string)(words) }
}

const box = clsx('min-h-10 w-full resize-none rounded-row bg-transparent px-3 py-[9px] placeholder:text-fg3 coarse:min-h-11 phone:min-h-11 phone:text-[1rem]', field)

export function WordsCard({ taskRef, chat, kind, wait, said, busy, error, text, onText, onSend, onRound, onOpen, onBrowser }: {
  taskRef: string; chat?: string; kind: string; wait: WaitWords | null | undefined; said?: string; busy?: boolean; error?: string
  text: string; onText: (v: string) => void
  /** words: the suggested answer's chip, else the box's */
  onSend: (words: string, chip?: boolean) => void; onRound: () => void; onOpen: () => void; onBrowser?: () => void
}) {
  const says = cardSays(taskRef, kind, wait, said)
  const review = kind === 'review'
  const typed = text.trim()
  const reading = wait === undefined && !says.head
  return (
    <div data-words-card={kind} className="flex flex-col gap-2 rounded-card border border-line bg-raised p-3 text-[0.875rem] phone:text-[1rem]">
      {says.head ? <div data-words-head>{says.head}</div> : null}
      {says.findings ? <div className="line-clamp-3 text-fg2"><MarkdownWords text={says.findings} chat={chat} /></div> : null}
      {says.rule ? <div data-round-rule className="text-[0.75rem] text-fg3">{says.rule}</div> : null}
      {reading || says.text ? <div data-ask-text className="max-h-48 overflow-y-auto break-words whitespace-pre-wrap">{reading ? 'Reading what it said…' : <MarkdownWords text={says.text} chat={chat} />}</div> : null}
      {says.from ? <div className="text-[0.75rem] text-fg3">{says.from}</div> : null}
      {says.whole ? <div data-suggest-whole className="break-words whitespace-pre-wrap"><MarkdownWords text={says.whole} chat={chat} /></div> : null}
      {says.chip ? (
        <div>
          <button type="button" data-suggest disabled={busy} onClick={() => onSend(says.suggest, true)}
            className="press-dim max-w-full break-words rounded-full bg-bubble px-3 py-1.5 text-left text-[0.8125rem] font-medium text-fg enabled:hover:bg-sel disabled:opacity-60 phone:min-h-11 phone:text-[0.9375rem]">
            {says.chip}
          </button>
        </div>
      ) : null}
      <TextBox name="reply" data-kept label={`Reply to ${taskRef}`} className={box} placeholder="Your reply to the worker…" value={text} onChange={onText} enterKeyHint={enterHint()}
        onKeyDown={(e) => { if (sendsNow(e, getState().ui.keyboard)) { e.preventDefault(); if (!busy && typed && !(review && !wait)) onSend(typed) } }} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        {error ? <span role="alert" className="mr-auto text-[0.75rem] text-need phone:text-[0.8125rem]">{error}</span> : null}
        {wait?.browser && onBrowser ? <LinkButton onClick={onBrowser}>Open browser</LinkButton> : null}
        <LinkButton onClick={onOpen}>Open chat</LinkButton>
        <Primary soft={review} disabled={busy || !typed || (review && !wait)} onClick={() => onSend(typed)}>Send</Primary>
        {review ? <Primary disabled={busy} onClick={onRound}>One more round</Primary> : null}
      </div>
    </div>
  )
}

/** a row's card, open under it: reads the words (action waits), sends the reply, gives the round */
export function WordsRow({ need, t, kind, onDone }: { need: Need; t: Task; kind: string; onDone: () => void }) {
  const [read, setRead] = useState<{ wait: WaitWords | null; why: string } | null>(null)
  const [text, setText] = useDraft(`card-reply:${need.chat}:words`)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    act({ type: 'waits', task: t.id }).then(
      (r) => { if (live) setRead({ wait: r?.wait ?? null, why: r?.why ?? '' }) },
      () => { if (live) setRead({ wait: null, why: '' }) })
    return () => { live = false }
  }, [t.id, t.needsSince])
  const run = async (a: Parameters<typeof act>[0], after?: () => void) => {
    setBusy(true)
    setError('')
    try {
      const r = await act(a)
      if (r?.ok === false) setError(r.error ?? "That didn't go through.")
      else {
        after?.()
        onDone()
      }
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "That didn't go through.")
    } finally {
      setBusy(false)
    }
  }
  // the chip sends its own words, the box stays as typed; the box's words clear once sent
  return (
    <WordsCard chat={need.chat} taskRef={t.id.split(':').pop()!} kind={kind} wait={read ? read.wait : undefined} said={read?.why || t.sub} busy={busy} error={error}
      text={text} onText={setText} onOpen={() => openTask(t.id)} onBrowser={registry.taskPanel.some((i) => i.id === 'browser') ? () => openBrowser(t.id) : undefined}
      // a review card (SF-75): a yes adds the round itself, as One more round does; anything else goes with the rule
      onSend={(words, chip) => {
        const clear = () => { if (words === text.trim()) setText('') }
        const how = answerOf(kind, words, chip ? words : null, read?.wait)
        if ('round' in how) void run({ type: 'review-more', task: t.id }, clear)
        else void run({ type: 'send', chat: need.chat, text: how.send, human: true }, clear)
      }}
      onRound={() => void run({ type: 'review-more', task: t.id })} />
  )
}

/** what the planner board asks: the yes and the no, or (a send-back with no comment) the words to send back with */
export function BoardCard({ ask, taskRef, chat, busy, error, text, onText, onYes, onNo, onPick, onOpen }: {
  ask: BoardAsk; taskRef: string; chat?: string; busy?: boolean; error?: string
  text: string; onText: (v: string) => void
  /** note: what to change, for a send-back */
  onYes: (note?: string) => void; onNo: () => void; onOpen: () => void
  /** one of the question's own answers */
  onPick: (id: string) => void
}) {
  const says = boardSays(ask)
  const typed = text.trim()
  return (
    <div data-board-card={ask?.kind} className="flex flex-col gap-2 rounded-card border border-line bg-raised p-3 text-[0.875rem] phone:text-[1rem]">
      <div data-ask-text className="break-words"><MarkdownWords text={says.text} chat={chat} /></div>
      {says.note ? (
        <TextBox name="reply" data-kept label={`What to change in ${taskRef}`} className={box} placeholder="What to change…" value={text} onChange={onText} enterKeyHint={enterHint()}
          onKeyDown={(e) => { if (sendsNow(e, getState().ui.keyboard)) { e.preventDefault(); if (!busy && typed) onYes(typed) } }} />
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {error ? <span role="alert" className="mr-auto text-[0.75rem] text-need phone:text-[0.8125rem]">{error}</span> : null}
        <LinkButton onClick={onOpen}>Open chat</LinkButton>
        {/* the main one last, as everywhere on the web */}
        {says.buttons?.map((b, i) => <Primary key={b.id} soft={i > 0} disabled={busy} onClick={() => onPick(b.id)}>{b.label}</Primary>).reverse()}
        {says.buttons ? null : <Primary soft disabled={busy} onClick={onNo}>{says.no}</Primary>}
        {says.buttons ? null : says.note ? <Primary disabled={busy || !typed} onClick={() => onYes(typed)}>Send back</Primary>
          : says.yes ? <Primary disabled={busy} onClick={() => onYes()}>{says.yes}</Primary> : null}
      </div>
    </div>
  )
}

export function BoardRow({ t, onDone }: { t: Task; onDone: () => void }) {
  const [text, setText] = useDraft(`card-reply:${t.id}:board`)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const answer = async (said: { keep: boolean; note?: string } | { answer: string }) => {
    setBusy(true)
    setError('')
    try {
      const r = await act({ type: 'plan-answer', task: t.id, ...said, ...(t.planAsk?.at ? { asked: t.planAsk.at } : {}) })
      if (r?.ok === false) setError(r.error ?? "That didn't go through.")
      else {
        setText('')
        onDone()
      }
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "That didn't go through.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <BoardCard chat={`${t.id}/worker`} ask={t.planAsk} taskRef={t.id.split(':').pop()!} busy={busy} error={error} text={text} onText={setText}
      onOpen={() => openTask(t.id)} onYes={(note) => void answer({ keep: false, ...(note ? { note } : {}) })} onNo={() => void answer({ keep: true })} onPick={(id) => void answer({ answer: id })} />
  )
}
