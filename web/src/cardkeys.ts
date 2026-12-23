import { useEffect, useRef } from 'react'

// A question card answered from the keyboard (SF-50; the window's mods/chat/cards.js does the same): 1-9 pick a
// choice, Up/Down move a cursor, Enter sends, Esc in the message box leaves it for the card (a second Esc dismisses
// the card, as Esc on a card always did). Only while the card has the focus or the chat's message box is empty, never
// over typing (the listener runs first, in the capture phase, so the box's own Enter doesn't take the key). Only a CLI's questions (not the folder-trust dialog, a permission or a plan): their cards don't register.

export type Decision =
  | { do: 'cur'; cur: number }
  | { do: 'pick'; k: number }
  | { do: 'pickSend'; k: number }
  | { do: 'send' }
  | { do: 'step'; step: number }

export type Where = {
  /** the questions on the card, and the one shown (n: the step that checks the answers) */
  n: number
  step: number
  /** its choices, the one the cursor is on (null: not shown yet) and where it starts (the recommended one) */
  len: number
  cur: number | null
  start: number
  /** this question has an answer; all of them do */
  had: boolean
  done: boolean
  multi: boolean
  preview: boolean
}

/** what a key does on a card: arrows move the cursor (the first only shows it), digits pick, Enter sends. A first Enter
 *  on an unanswered question only shows the cursor, so a stray Enter never answers; the next picks the one under it, and
 *  a plain single question then goes off at once. */
export function decide(key: string, w: Where): Decision | null {
  if (/^[1-9]$/.test(key)) return w.step < w.n && Number(key) <= w.len ? { do: 'pick', k: Number(key) - 1 } : null
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    if (w.step >= w.n) return null
    return { do: 'cur', cur: w.cur === null ? w.start : Math.max(0, Math.min(w.len - 1, w.cur + (key === 'ArrowDown' ? 1 : -1))) }
  }
  if (key === 'ArrowRight' && w.n > 1) return { do: 'step', step: Math.min(w.step + 1, w.n) }
  if (key === 'ArrowLeft' && w.n > 1) return { do: 'step', step: Math.max(w.step - 1, 0) }
  if (key !== 'Enter') return null
  if (w.step >= w.n) return w.done ? { do: 'send' } : null
  if (w.had) return w.n > 1 ? { do: 'step', step: w.step + 1 } : w.done ? { do: 'send' } : null
  if (w.cur === null) return { do: 'cur', cur: w.start }
  return w.n === 1 && !w.multi && !w.preview ? { do: 'pickSend', k: w.cur } : { do: 'pick', k: w.cur }
}

/** where a key was pressed */
export type Target =
  | { kind: 'message'; chat: string; empty: boolean; holds?: boolean; attached?: boolean } // the chat's message box; holds: Esc there has a job first (a reply to drop)
  | { kind: 'field' } // any other text field
  | { kind: 'card'; id: string; control?: boolean } // inside a card; control: on one of its buttons (Next, Dismiss...)
  | { kind: 'none' }

export type Open = { id: string; chat: string }

/** the card a key is for (leave: Esc in the empty box, which only moves the keyboard to the card), or null */
export function route(key: string, mods: { ctrl?: boolean; alt?: boolean; meta?: boolean; shift?: boolean; repeat?: boolean }, t: Target, open: Open[]): { to: string; leave: boolean } | null {
  // Shift+Enter is the box's new line; a held Enter would show the cursor, then answer
  if (mods.ctrl || mods.alt || mods.meta || mods.shift || (mods.repeat && key === 'Enter')) return null
  if (t.kind === 'card') {
    // Enter on a button (an option too) presses it, as the browser does; it is not ours
    if (t.control && key === 'Enter') return null
    return key === 'Escape' ? null : { to: t.id, leave: false }
  }
  if (t.kind !== 'message') return null
  const ids = [...new Set(open.filter((c) => c.chat === t.chat).map((c) => c.id))]
  if (ids.length !== 1) return null
  // like every key: only an empty box; and not while Esc has a reply to drop
  // an attachment is typing too: Enter sends it
  if (!t.empty || t.attached) return null
  if (key === 'Escape') return t.holds ? null : { to: ids[0], leave: true }
  return { to: ids[0], leave: false }
}

type Card = { id: string; chat: string; handle: (key: string) => boolean }
let escHolds: (chat: string) => boolean = () => false
/** the chat's Esc has something to do before leaving the box (a reply to drop): the app says so */
export const holdEsc = (f: (chat: string) => boolean, files?: (chat: string) => boolean) => { escHolds = f; if (files) hasFiles = files }
let hasFiles: (chat: string) => boolean = () => false

const cards = new Set<Card>()
let listening = false

const FIELD = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'

function targetOf(el: Element | null): Target {
  if (!el?.closest) return { kind: 'none' }
  const box = el.closest<HTMLTextAreaElement>('textarea[name=message]')
  if (box) return { kind: 'message', chat: box.dataset.chat ?? '', empty: box.value === '', holds: escHolds(box.dataset.chat ?? ''), attached: hasFiles(box.dataset.chat ?? '') }
  if (el.closest(FIELD)) return { kind: 'field' }
  const card = el.closest<HTMLElement>('[data-qcard]')
  if (card) return { kind: 'card', id: card.dataset.qcard!, control: !!el.closest('button, a, summary') }
  return { kind: 'none' }
}

function onKey(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) return
  const r = route(e.key, { ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey, shift: e.shiftKey, repeat: e.repeat }, targetOf(e.target as Element | null), [...cards])
  if (!r) return
  if (r.leave) {
    const el = document.querySelector<HTMLElement>(`[data-qcard="${CSS.escape(r.to)}"]`)
    if (!el) return
    e.preventDefault()
    e.stopPropagation()
    el.focus()
    return
  }
  const card = [...cards].find((c) => c.id === r.to)
  if (card?.handle(e.key)) { e.preventDefault(); e.stopPropagation() }
}

/** a card takes the keys while it is open (a stable id, its chat's key); handle(key) says whether it used the key */
export function useCardKeys(id: string, chat: string, on: boolean, handle: (key: string) => boolean) {
  const latest = useRef(handle)
  latest.current = handle
  useEffect(() => {
    if (!on) return
    const card: Card = { id, chat, handle: (k) => latest.current(k) }
    cards.add(card)
    if (!listening) { listening = true; addEventListener('keydown', onKey, true) }
    return () => {
      cards.delete(card)
      if (!cards.size && listening) { listening = false; removeEventListener('keydown', onKey, true) }
    }
  }, [id, chat, on])
}
