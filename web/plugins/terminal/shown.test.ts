import { expect, test } from 'bun:test'
import { parseHTML } from 'linkedom'
import { keysReach, keysTerm, letGo, termInPlace, termInput, touchScreen, typedInBox } from './shown.ts'

// #786: a Claude Code or Codex tab switched to Chat kept showing its terminal: the Assistant's Chat | Terminal rule
// matched it too, its chat key being its terminal
test('a tab switched to Chat shows its chat, on Terminal its terminal', () => {
  expect(termInPlace({ term: 't:vm/t6', tabView: { 't:vm/t6': 'chat' } }, 't:vm/t6')).toBe(false)
  expect(termInPlace({ term: 't:vm/t6', tabView: { 't:vm/t6': 'terminal' } }, 't:vm/t6')).toBe(true)
  expect(termInPlace({ term: 't:vm/t6' }, 't:vm/t6')).toBe(true)
})

test("the Assistant's Chat | Terminal: its terminal on Terminal, its chat on Chat", () => {
  expect(termInPlace({ term: 'c:vm:shop' }, 'c:vm:shop')).toBe(true)
  expect(termInPlace({ term: null }, 'c:vm:shop')).toBe(false)
})

// #787: typing in that tab's Chat box went into its terminal on a desktop-width screen: the keys followed ui.term
test("a tab's Chat box keeps its keys; a terminal shown takes them", () => {
  expect(keysTerm({ term: 't:t6', tabView: { 't:t6': 'chat' } })).toBe(null)
  expect(keysTerm({ term: 't:t6', tabView: { 't:t6': 'terminal' } })).toBe('t:t6')
  expect(keysTerm({ term: 't:t6' })).toBe('t:t6')
  expect(keysTerm({ term: 'c:vm:shop' })).toBe('c:vm:shop')
  expect(keysTerm({ term: null })).toBe(null)
})

// #862: a landscape iPad counts as a desktop by its width: its terminals had no typing box (no on-screen keyboard) and
// no key row
test('a touch screen gets the touch terminal at any width; a mouse-only desktop stays as it was', () => {
  expect(termInput('desktop', true, true)).toEqual({ typed: false, touch: true })
  expect(termInput('desktop', false, true)).toEqual({ typed: false, touch: true })
  expect(termInput('desktop', true, false)).toEqual({ typed: true, touch: false })
  expect(termInput('desktop', false, false)).toEqual({ typed: false, touch: false })
  expect(termInput('tablet', true, false)).toEqual({ typed: false, touch: true })
  expect(termInput('phone', false, false)).toEqual({ typed: false, touch: true })
})

test('a touch screen is any coarse pointer (an iPad with a trackpad too); none without matchMedia', () => {
  expect(touchScreen((q) => ({ matches: q === '(any-pointer: coarse)' }))).toBe(true)
  expect(touchScreen(() => ({ matches: false }))).toBe(false)
  expect(touchScreen(undefined)).toBe(false)
})

test("keys typed in the hidden typing box are the box's; Ctrl+` still goes back to the chat", () => {
  const box = { getAttribute: (n: string) => (n === 'name' ? 'terminal-input' : null) }
  const other = { getAttribute: () => 'message' }
  expect(typedInBox({ target: box, ctrlKey: false, key: 'Escape' })).toBe(true)
  expect(typedInBox({ target: box, ctrlKey: true, key: 'k' })).toBe(true)
  expect(typedInBox({ target: box, ctrlKey: true, key: '`' })).toBe(false)
  expect(typedInBox({ target: other, ctrlKey: false, key: 'Escape' })).toBe(false)
  expect(typedInBox({ target: null, ctrlKey: false, key: 'a' })).toBe(false)
})

// SF-286: where the focus is and what is on top decide, never a list of screens
const chrome = `<nav><button id="row">shop-site</button></nav>
<div data-chat-column><button id="tab">Terminal</button><div data-term-inplace="c:vm:shop" id="screen"><span id="cell">$</span><textarea id="xterm-own" readonly></textarea></div>
<input id="own-input"><div contenteditable="true" id="own-editable"></div><div role="menu"><button id="item">Rename</button></div></div>
<aside><input id="side-input"><button id="side-button">Accept</button></aside>`

/** a page of that layout plus `extra`; `top`: the id of what a pointer at the terminal's middle would hit */
function page(extra = '', { top = 'cell', menu = false } = {}) {
  const { document } = parseHTML(`<html><body>${chrome}${extra}</body></html>`)
  if (!menu) document.querySelector('[role=menu]')!.remove()
  const screen = document.getElementById('screen') as any
  if (screen) screen.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 })
  ;(document as any).elementFromPoint = () => document.getElementById(top)
  const reach = (id?: string) => keysReach((id ? document.getElementById(id) : document.body) as any, 'c:vm:shop', document as any)
  return reach
}

test('keys reach the terminal while nothing else is focused, or the focus is in its own column', () => {
  expect(page()()).toBe(true)
  expect(page()('tab')).toBe(true)
  expect(page()('screen')).toBe(true)
  // a click in it focuses xterm's own hidden textarea
  expect(page()('xterm-own')).toBe(true)
})

test('a field keeps its keys, in the column or beside it', () => {
  for (const id of ['own-input', 'own-editable', 'side-input']) expect(page()(id)).toBe(false)
})

test('the focus beside the terminal keeps its keys: a side panel, the sidebar', () => {
  expect(page()('side-button')).toBe(false)
  expect(page()('row')).toBe(false)
})

test('a menu keeps its keys, and an open menu or modal keeps them wherever the focus is', () => {
  expect(page('', { menu: true })('item')).toBe(false)
  expect(page('', { menu: true })()).toBe(false)
  expect(page('<div role="dialog" aria-modal="true">New task</div>')()).toBe(false)
  expect(page('<div role="alertdialog">Sure?</div>')()).toBe(false)
})

test('a screen nobody named: covering the terminal, or in its place, it gets no keys taken from it', () => {
  const fresh = '<section id="brand-new"><textarea id="field"></textarea><button id="ok">OK</button></section>'
  expect(page(fresh)('field')).toBe(false)
  expect(page(fresh)('ok')).toBe(false)
  // covering it, the focus nowhere
  expect(page(fresh, { top: 'brand-new' })()).toBe(false)
  // in its place: the terminal is not on the page at all
  const { document } = parseHTML(`<html><body>${fresh}</body></html>`)
  expect(keysReach(document.body as any, 'c:vm:shop', document as any)).toBe(false)
})

test('a terminal shown for another chat is not this one', () => {
  const { document } = parseHTML(`<html><body>${chrome}</body></html>`)
  expect(keysReach(document.body as any, 't:t6', document as any)).toBe(false)
})

test('a second copy of the terminal, beside the column, keeps working once clicked into', () => {
  const copy = '<aside><div data-term-inplace="c:vm:shop" id="copy"><textarea id="copy-own"></textarea></div></aside>'
  expect(page(copy)('copy-own')).toBe(false) // the middle of the first copy is not the second's
  const { document } = parseHTML(`<html><body>${chrome}${copy}</body></html>`)
  document.querySelector('[role=menu]')!.remove()
  for (const t of document.querySelectorAll('[data-term-inplace]') as any) t.getBoundingClientRect = () => ({ left: t.id === 'copy' ? 900 : 0, top: 0, width: 100, height: 100 })
  ;(document as any).elementFromPoint = (x: number) => document.getElementById(x > 800 ? 'copy' : 'cell')
  expect(keysReach(document.getElementById('copy-own') as any, 'c:vm:shop', document as any)).toBe(true)
})

test('a terminal showing takes the focus off a button beside it, not off a field, its column or a terminal', () => {
  const let_ = (id: string) => {
    const { document } = parseHTML(`<html><body>${chrome}</body></html>`)
    const at = document.getElementById(id) as any
    let blurred = false
    at.blur = () => { blurred = true }
    Object.defineProperty(document, 'activeElement', { value: at })
    letGo(document.getElementById('screen') as any, document as any)
    return blurred
  }
  expect(let_('row')).toBe(true)
  expect(let_('side-button')).toBe(true)
  for (const id of ['side-input', 'tab', 'xterm-own']) expect(let_(id)).toBe(false)
})
