// The fenced blocks a reply's markdown draws instead of showing as code: ```figure (core/figure.js) and ```mermaid
// (markdown.tsx useRich). Which ones, a figure's HTML, and the block's Source / Picture switch.
import type { MarkedToken, Token } from 'marked'
import * as F from '@core/figure.js'

type Piece = { text: string; role?: string; cols?: number }
const { drawnAs, figure } = F as unknown as { drawnAs(info: string): 'figure' | 'mermaid' | null; figure(code: string): { lines: Piece[][] } | null }

const MARK = 'drawn-'
/** in marked's walkTokens: a finished block that can be drawn, told apart by its whole first line (the HTML keeps only
 *  the line's first word). One still being written has no closing fence yet */
export function markDrawn(t: Token) {
  const c = t as MarkedToken
  if (c.type !== 'code' || c.codeBlockStyle === 'indented' || !/\n {0,3}(`{3,}|~{3,})[ \t]*\n*$/.test(c.raw)) return
  const as = drawnAs(c.lang ?? '')
  if (as && (as === 'mermaid' || figure(c.text))) c.lang = MARK + as
}

/** what a code block marked so is drawn as; its class goes back to its language */
export function takeMark(code: Element | null) {
  const as = new RegExp(`\\blanguage-${MARK}(figure|mermaid)\\b`).exec(code?.className ?? '')?.[1] as 'figure' | 'mermaid' | undefined
  if (as) code!.className = `language-${as}`
  return as ?? null
}

/** a figure as text in place: colours as spans, a glyph another font may draw held to its columns */
export function figureEl(doc: Document, source: string): HTMLElement | null {
  const f = figure(source.replace(/\n$/, ''))
  if (!f) return null
  const el = doc.createElement('div')
  el.className = 'figure'
  f.lines.forEach((line, i) => {
    if (i) el.append('\n')
    for (const p of line) {
      if (!p.role && !p.cols) { el.append(p.text); continue }
      const s = doc.createElement('span')
      s.textContent = p.text
      if (p.role) s.setAttribute('data-role', p.role)
      if (p.cols) { s.className = 'cell'; s.setAttribute('style', `width:${p.cols}ch`) }
      el.append(s)
    }
  })
  return el
}

/** the drawn block beside its source, which stays for Copy; its bar offers the source */
export function showDrawn(box: Element, drawn: Element) {
  const pre = box.querySelector('pre')!, copy = box.querySelector('.code-head [data-copy]')
  const swap = box.ownerDocument.createElement('button')
  swap.setAttribute('type', 'button')
  swap.setAttribute('data-swap', '')
  swap.textContent = 'Source'
  copy?.before(swap)
  pre.setAttribute('hidden', '')
  box.append(drawn)
}

/** a press on the switch: source and picture change places */
export function swapDrawn(button: Element) {
  const box = button.closest('.code'), pre = box?.querySelector('pre'), drawn = box?.querySelector('.figure, .diagram')
  if (!pre || !drawn) return
  const source = pre.hasAttribute('hidden')
  pre.toggleAttribute('hidden', !source)
  drawn.toggleAttribute('hidden', source)
  button.textContent = source ? 'Picture' : 'Source'
}
