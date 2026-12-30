// Which terminal shows, and which takes the keys, from what the screen shows (no page needed: shown.test.ts)
import type { UI } from '@client/kernel.ts'

type Shown = Pick<UI, 'term' | 'tabView'> & { plan?: boolean }

/** one of a space's other agent tabs (t:<terminal>) switched to Chat (3.0's Chat | Terminal): its chat shows */
export const tabInChat = (ui: Shown, key: string) => key.startsWith('t:') && ui.tabView?.[key] === 'chat'

/** a chat's body is the terminal behind it: the Assistant's Chat | Terminal on Terminal (ui.term is its chat key), but
 *  never a tab switched to Chat, whose chat key is its terminal too (#786) */
export const termInPlace = (ui: Shown, key: string) => ui.term === key && !tabInChat(ui, key)

/** the terminal a desktop's keys may go to (keysReach says when): the one shown in place of a chat; none while a tab
 *  shows its chat, whose message box takes them (#787), or the Plan screen covers it */
export const keysTerm = (ui: Shown) => (ui.term && !ui.plan && !tabInChat(ui, ui.term) ? ui.term : null)

/** what keeps its own keys: anything typed into, and a menu or dialog */
const OWN = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]'
/** what takes the keyboard while open, wherever the focus is */
const ON_TOP = '[role="menu"], [role="alertdialog"], [aria-modal="true"]'

/** whether a key may go to the terminal shown in place of `chat`, by where the focus is and what is on top, never by a
 *  list of screens (SF-286): the terminal is in plain view, no menu or modal is open, and the focus is on nothing or
 *  in the terminal's own column, outside its fields and menus. */
export function keysReach(focus: Element | null, chat: string, doc: Document = document) {
  const term = doc.querySelector(`[data-term-inplace="${chat.replace(/["\\]/g, '\\$&')}"]`)
  if (!term) return false
  // the terminal's own insides are no field: a click in it focuses xterm's hidden textarea
  if (focus && focus !== doc.body && focus !== doc.documentElement && !term.contains(focus)) {
    const column = term.closest('[data-chat-column]')
    if (!column?.contains(focus) || focus.closest(OWN)) return false
  }
  if ([...doc.querySelectorAll(ON_TOP)].some((layer) => layer.getClientRects?.().length !== 0)) return false
  const r = term.getBoundingClientRect()
  const hit = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
  return !!hit && term.contains(hit)
}

/** the focus left on a button or row lets go as a terminal shows in place of a chat: what's typed next is the
 *  terminal's, without a click. A field, menu or dialog keeps it. */
export function letGo(term: Element, doc: Document = document) {
  const at = doc.activeElement as HTMLElement | null
  if (at && at !== doc.body && !at.closest(OWN) && !term.closest('[data-chat-column]')?.contains(at)) at.blur()
}

/** a touch screen, at any width: a landscape iPad is a desktop by its width, with no key to type with (#862). Any
 *  pointer, not the first: an iPad with a trackpad says its first is fine. */
export const touchScreen = (media: ((q: string) => { matches: boolean }) | undefined = globalThis.matchMedia) =>
  !!media?.('(any-pointer: coarse)').matches

/** how a terminal takes what's typed: typed, a mouse and keyboard type into a task's while its screen has the focus;
 *  touch, a finger taps the hidden typing box (the on-screen keyboard comes up) and has a row of keys. Neither: the
 *  keys go to the one shown in place of a chat (keysTerm), while keysReach says so. */
export function termInput(device: UI['device'], panel: boolean, touch: boolean) {
  const typed = panel && !touch && device === 'desktop'
  return { typed, touch: device === 'phone' || touch || (panel && !typed) }
}

/** a key typed in a terminal's hidden typing box is the box's (it sends it): not the app's shortcuts (Esc, Ctrl+K)
 *  nor the desktop's keys again (#862); Ctrl+` still goes back to the chat */
export const typedInBox = (e: { target: unknown; ctrlKey: boolean; key: string }) =>
  (e.target as { getAttribute?: (n: string) => string | null } | null)?.getAttribute?.('name') === 'terminal-input' && !(e.ctrlKey && e.key === '`')
