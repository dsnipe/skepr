// The page mermaid draws on, in Bun: mermaid makes SVG with a browser's document, and there is none beside Herdr's window
// (nor should one open for a picture). linkedom gives the document; what it can't know is how large things are, which is
// all mermaid asks a browser for. So the sizes are worked out here: shapes from their own numbers, words from Helvetica's
// letter widths (Arial and Liberation Sans have the same, and the picture asks for those fonts: FONT in draw.ts).
// Imported for its effect, before mermaid.
import { parseHTML } from 'linkedom'

type Box = { x: number; y: number; width: number; height: number }
type Point = [number, number]
type El = any

// ---- words ----------------------------------------------------------------------------------------------------
// Helvetica's advance widths for the characters from space to ~, in thousandths of the font's size (Adobe's AFM)
const WIDTHS = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584]
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Emoji_Presentation}]/u
const letter = (c: string) => WIDTHS[c.codePointAt(0)! - 32] ?? (/\p{M}|\p{Cf}/u.test(c) ? 0 : WIDE.test(c) ? 1000 : /\p{Lu}/u.test(c) ? 740 : 580)
export const textWidth = (s: string, size: number, bold = false) => ([...s].reduce((n, c) => n + letter(c), 0) / 1000) * size * (bold ? 1.07 : 1)

const attr = (el: El, name: string): string | null => el.getAttribute?.(name) ?? null
const num = (el: El, name: string) => { const v = parseFloat(attr(el, name) ?? ''); return Number.isFinite(v) ? v : 0 }
/** the style sheet's rules that change how large words are, of the drawing an element is in; later ones win */
type Rule = { sel: string; set: Map<string, string> }
const COUNTS = /(?:^|;)\s*(font-size|font-weight|text-anchor)\s*:\s*([^;!]+)/g
let sheet = { text: '', rules: [] as Rule[] }
function rulesFor(el: El): Rule[] {
  const text = String(el.closest?.('svg')?.querySelector('style')?.textContent ?? '')
  if (text !== sheet.text) {
    const rules: Rule[] = []
    for (const [, sel, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const set = new Map([...body.matchAll(COUNTS)].map(([, k, v]) => [k, v.trim()]))
      if (set.size && !sel.includes('@')) rules.unshift({ sel: sel.trim(), set })
    }
    sheet = { text, rules }
  }
  return sheet.rules
}
const matches = (el: El, sel: string) => { try { return el.matches(sel) } catch { return false } }
/** a style the element or one around it has: written on it, from the drawing's style sheet, or as an attribute */
function near(el: El, name: string): string | null {
  const rules = rulesFor(el).filter((r) => r.set.has(name))
  for (let e = el; e?.getAttribute; e = e.parentNode) {
    const v = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`).exec(attr(e, 'style') ?? '')?.[1]
      ?? rules.find((r) => matches(e, r.sel))?.set.get(name) ?? attr(e, name)
    if (v && v.trim() !== 'inherit') return v.replace('!important', '').trim()
  }
  return null
}
function fontSize(el: El) {
  const m = /^([\d.]+)(px|em|rem)?$/.exec(near(el, 'font-size') ?? '')
  return m ? Number(m[1]) * (m[2] === 'em' || m[2] === 'rem' ? 16 : 1) : 16
}
const isBold = (el: El) => /^(bold|bolder|[6-9]00)$/.test(near(el, 'font-weight') ?? '')
const length = (v: string | null, size: number) => { const n = parseFloat(v ?? ''); return Number.isFinite(n) ? n * (/em$/.test(v!) ? size : 1) : 0 }

function textBox(el: El): Box | null {
  if (!String(el.textContent ?? '').trim()) return null
  const size = fontSize(el), bold = isBold(el), anchor = near(el, 'text-anchor')
  const lines: { x: number; y: number; w: number }[] = []
  let line = { x: num(el, 'x'), y: length(attr(el, 'y'), size) + length(attr(el, 'dy'), size), w: 0 }
  const walk = (n: El) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) line.w += textWidth(c.data, size, bold)
      else if (c.nodeType === 1) {
        if (attr(c, 'x') !== null) {
          if (line.w) lines.push(line)
          line = { x: num(c, 'x'), y: attr(c, 'y') !== null ? length(attr(c, 'y'), size) : line.y, w: 0 }
        }
        line.y += length(attr(c, 'dy'), size)
        walk(c)
      }
    }
  }
  walk(el)
  lines.push(line)
  const left = lines.map((l) => l.x - (anchor === 'middle' ? l.w / 2 : anchor === 'end' ? l.w : 0))
  const x = Math.min(...left), y = Math.min(...lines.map((l) => l.y)) - size * 0.93
  return { x, y, width: Math.max(...lines.map((l, i) => left[i] + l.w)) - x, height: Math.max(...lines.map((l) => l.y)) + size * 0.26 - y }
}

// ---- shapes ---------------------------------------------------------------------------------------------------
const numbers = (s: string | null) => (s?.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) ?? []).map(Number)

/** an arc's points: its centre from its ends, as the SVG specification has it (F.6) */
function arc(p: Point, rx: number, ry: number, tilt: number, large: number, sweep: number, q: Point): Point[] {
  if (!rx || !ry || (p[0] === q[0] && p[1] === q[1])) return [q]
  rx = Math.abs(rx); ry = Math.abs(ry)
  const a = (tilt * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a)
  const dx = (p[0] - q[0]) / 2, dy = (p[1] - q[1]) / 2, x = cos * dx + sin * dy, y = -sin * dx + cos * dy
  const over = (x * x) / (rx * rx) + (y * y) / (ry * ry)
  if (over > 1) { rx *= Math.sqrt(over); ry *= Math.sqrt(over) }
  const under = rx * rx * y * y + ry * ry * x * x
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - under) / under))
  const cx = (k * rx * y) / ry, cy = (-k * ry * x) / rx
  const from = Math.atan2((y - cy) / ry, (x - cx) / rx), to = Math.atan2((-y - cy) / ry, (-x - cx) / rx)
  let turn = to - from
  if (sweep && turn < 0) turn += 2 * Math.PI
  if (!sweep && turn > 0) turn -= 2 * Math.PI
  const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2
  return Array.from({ length: 16 }, (_, i) => {
    const t = from + (turn * (i + 1)) / 16, u = rx * Math.cos(t) + cx, v = ry * Math.sin(t) + cy
    return [cos * u - sin * v + mx, sin * u + cos * v + my]
  })
}

const SIZE: Record<string, number> = { M: 2, L: 2, T: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, A: 7 }
/** a path as straight steps, each piece of it apart */
export function flat(d: string | null): Point[][] {
  const out: Point[][] = []
  let run: Point[] = [], at: Point = [0, 0], start: Point = [0, 0], turn: Point | null = null, was = ''
  const curve = (pts: Point[]) => {
    for (let i = 1; i <= 16; i++) {
      let row = [at, ...pts]
      while (row.length > 1) row = row.slice(1).map((q, k): Point => [row[k][0] + ((q[0] - row[k][0]) * i) / 16, row[k][1] + ((q[1] - row[k][1]) * i) / 16])
      run.push(row[0])
    }
  }
  for (const [, c, rest] of (d ?? '').matchAll(/([a-df-z])([^a-df-z]*)/gi)) {
    const C = c.toUpperCase(), rel = c !== C
    if (C === 'Z') { run.push(start); at = start; was = C; continue }
    const size = SIZE[C]
    if (!size) continue
    // an arc's two flags may be written without spaces
    const n = C === 'A' ? numbers(rest.replace(/((?:[-+\d.e]+[\s,]+){3})([01])[\s,]*([01])[\s,]*/gi, '$1$2 $3 ')) : numbers(rest)
    for (let i = 0; i + size <= n.length; i += size) {
      const v = n.slice(i, i + size), o: Point = rel ? at : [0, 0]
      const pt = (k: number): Point => [v[k] + o[0], v[k + 1] + o[1]]
      const mirror: Point = turn && (C === 'S' ? /[CS]/ : /[QT]/).test(was) ? [2 * at[0] - turn[0], 2 * at[1] - turn[1]] : at
      let to: Point
      if (C === 'M' && !i) { if (run.length) out.push(run); to = pt(0); run = [to]; start = to; turn = null }
      else if (C === 'H') { to = [v[0] + o[0], at[1]]; run.push(to); turn = null }
      else if (C === 'V') { to = [at[0], v[0] + o[1]]; run.push(to); turn = null }
      else if (C === 'C') { to = pt(4); curve([pt(0), pt(2), to]); turn = pt(2) }
      else if (C === 'S') { to = pt(2); curve([mirror, pt(0), to]); turn = pt(0) }
      else if (C === 'Q') { to = pt(2); curve([pt(0), to]); turn = pt(0) }
      else if (C === 'T') { to = pt(0); curve([mirror, to]); turn = mirror }
      else if (C === 'A') { to = pt(5); run.push(...arc(at, v[0], v[1], v[2], v[3], v[4], to)); turn = null }
      else { to = pt(0); run.push(to); turn = null }
      at = to
      was = C
    }
  }
  if (run.length) out.push(run)
  return out
}

function around(points: Point[]): Box | null {
  if (!points.length) return null
  let x = Infinity, y = Infinity, r = -Infinity, b = -Infinity
  for (const [px, py] of points) { x = Math.min(x, px); y = Math.min(y, py); r = Math.max(r, px); b = Math.max(b, py) }
  return { x, y, width: r - x, height: b - y }
}

type Matrix = [number, number, number, number, number, number]
function matrix(transform: string | null): Matrix {
  let m: Matrix = [1, 0, 0, 1, 0, 0]
  const by = (b: Matrix) => {
    const a = m
    m = [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]
  }
  for (const [, what, args] of (transform ?? '').matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const n = numbers(args)
    if (what === 'translate') by([1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0])
    else if (what === 'scale') by([n[0] ?? 1, 0, 0, n[1] ?? n[0] ?? 1, 0, 0])
    else if (what === 'rotate') {
      const a = ((n[0] ?? 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a)
      by([1, 0, 0, 1, n[1] ?? 0, n[2] ?? 0]); by([c, s, -s, c, 0, 0]); by([1, 0, 0, 1, -(n[1] ?? 0), -(n[2] ?? 0)])
    } else if (what === 'matrix' && n.length === 6) by(n as Matrix)
  }
  return m
}

/** an element's box in its own coordinates, as getBBox gives it; null when it draws nothing */
export function boxOf(el: El): Box | null {
  switch (el.localName) {
    case 'defs': case 'marker': case 'style': case 'title': case 'desc': case 'symbol': case 'clippath': case 'clipPath': return null
    case 'rect': case 'image': case 'foreignobject': case 'foreignObject': return { x: num(el, 'x'), y: num(el, 'y'), width: num(el, 'width'), height: num(el, 'height') }
    case 'circle': { const r = num(el, 'r'); return { x: num(el, 'cx') - r, y: num(el, 'cy') - r, width: 2 * r, height: 2 * r } }
    case 'ellipse': { const rx = num(el, 'rx'), ry = num(el, 'ry'); return { x: num(el, 'cx') - rx, y: num(el, 'cy') - ry, width: 2 * rx, height: 2 * ry } }
    case 'line': return around([[num(el, 'x1'), num(el, 'y1')], [num(el, 'x2'), num(el, 'y2')]])
    case 'polygon': case 'polyline': { const n = numbers(attr(el, 'points')), p: Point[] = []; for (let i = 0; i + 1 < n.length; i += 2) p.push([n[i], n[i + 1]]); return around(p) }
    case 'path': return around(flat(attr(el, 'd')).flat())
    case 'text': return textBox(el)
    case 'tspan': { const size = fontSize(el); return { x: num(el, 'x'), y: -size * 0.93, width: textWidth(String(el.textContent ?? ''), size, isBold(el)), height: size * 1.19 } }
  }
  const points: Point[] = []
  for (const c of el.children ?? []) {
    const b = boxOf(c)
    if (!b) continue
    const m = matrix(attr(c, 'transform'))
    for (const [x, y] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) points.push([m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]])
  }
  return around(points)
}

const steps = (el: El) => flat(attr(el, 'd')).flatMap((run) => run.slice(1).map((q, i) => ({ p: run[i], q, len: Math.hypot(q[0] - run[i][0], q[1] - run[i][1]) })))
function along(el: El, want: number) {
  const all = steps(el)
  let left = Math.max(0, want)
  for (const { p, q, len } of all) {
    if (left <= len && len) return { x: p[0] + ((q[0] - p[0]) * left) / len, y: p[1] + ((q[1] - p[1]) * left) / len }
    left -= len
  }
  const end = all.at(-1)?.q ?? [0, 0]
  return { x: end[0], y: end[1] }
}

// ---- the page -------------------------------------------------------------------------------------------------
const { window, document } = parseHTML('<!doctype html><html><head></head><body></body></html>') as any
/** mermaid writes its rules into one of these and reads them back as text */
class Sheet {
  cssRules: { cssText: string }[] = []
  insertRule(cssText: string, at = 0) { this.cssRules.splice(at, 0, { cssText }); return at }
  replaceSync(cssText: string) { this.cssRules = [{ cssText }] }
}
// cytoscape (mindmaps) lays out without drawing, but asks for a canvas first
const pen: any = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? (s: string) => ({ width: textWidth(String(s), 16) }) : () => pen), set: () => true })
const proto = window.Element.prototype
Object.assign(proto, {
  getBBox(this: El) { return boxOf(this) ?? { x: 0, y: 0, width: 0, height: 0 } },
  getBoundingClientRect(this: El) { const b = this.getBBox(); return { ...b, left: b.x, top: b.y, right: b.x + b.width, bottom: b.y + b.height } },
  getComputedTextLength(this: El) { return this.getBBox().width },
  getTotalLength(this: El) { return steps(this).reduce((n, s) => n + s.len, 0) },
  getPointAtLength(this: El, at: number) { return along(this, at) },
})
window.HTMLCanvasElement.prototype.getContext = () => pen
for (const [k, v] of [['clientWidth', 800], ['clientHeight', 600]] as const) Object.defineProperty(window.HTMLElement.prototype, k, { configurable: true, get: () => v })
const css = { supports: () => true, escape: (s: string) => String(s).replace(/[^\w-]/g, (c) => `\\${c}`) }
const computed = (el: El) => ({ fontSize: `${fontSize(el)}px`, fontFamily: 'sans-serif', getPropertyValue: (k: string) => (k === 'font-size' ? `${fontSize(el)}px` : '0px') })
Object.assign(window, { CSSStyleSheet: Sheet, CSS: css, getComputedStyle: computed })
const g = globalThis as any
Object.assign(g, { window, document, CSSStyleSheet: Sheet, CSS: css, getComputedStyle: computed })
for (const k of ['Element', 'HTMLElement', 'SVGElement', 'Node', 'DOMParser']) g[k] = window[k]

// nothing here has business on the network, whatever a source asks for
g.fetch = () => Promise.reject(new Error('no network'))

export { window, document }
