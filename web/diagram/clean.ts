// A drawn diagram made safe and plain: its source is whatever an agent wrote, and the file is opened by Herdr's window
// (and by a person, in a browser). Built again from a list of what a picture needs: shapes, words, styles. No script, no
// link, no picture or file from elsewhere, no HTML inside; a diagram whose words are only in HTML is refused.
import { boxOf, window } from './page.ts'

const KEEP = new Set(['svg', 'g', 'defs', 'marker', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'symbol', 'use', 'linearGradient', 'radialGradient', 'stop', 'clipPath'])
/** a plain group in its place: a link's words and where they stand stay, the link doesn't */
const GROUPS = new Set(['a', 'switch'])
const ATTRS = new Set(('id transform d x y x1 y1 x2 y2 cx cy r rx ry dx dy fx fy width height points viewBox fill fill-opacity fill-rule stroke stroke-width stroke-opacity '
  + 'stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit opacity font-size font-family font-weight font-style text-anchor '
  + 'dominant-baseline alignment-baseline text-decoration marker-start marker-mid marker-end markerWidth markerHeight markerUnits refX refY orient '
  + 'preserveAspectRatio offset stop-color stop-opacity gradientUnits gradientTransform clip-path clip-rule clipPathUnits xml:space display visibility color').split(' '))
/** what a style sheet or a style="" may say, each written as the attribute of the same name */
const STYLES = new Set(('fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit '
  + 'opacity font-size font-family font-weight font-style text-anchor dominant-baseline alignment-baseline text-decoration marker-start marker-mid marker-end '
  + 'stop-color stop-opacity clip-path clip-rule display visibility color').split(' '))
const NAMES = new Map([...KEEP].map((n) => [n.toLowerCase(), n]))
const CASED = new Map([...ATTRS].map((n) => [n.toLowerCase(), n]))

export const MOST_BYTES = 2_000_000
/** the picture's size at most: the window draws it at twice this, whole, in memory */
const MOST_SIDE = 8000, MOST_AREA = 3_000_000

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** a value that names nothing outside the picture: only url(#…) stays (escapes could hide one) */
const inside = (v: string) => !/[\\@<>]|expression|javascript:/i.test(v) && !/url\(\s*(?!["']?#)/i.test(v)

const byte = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0')
/** mermaid's worked-out colours (hsl(180, 1.58%, 48.35%), rgb(183.8, …)) as #rrggbb, which every drawer reads; null for one no
 * browser would take either (it writes "NaN%" at times) */
function colour(v: string): string | null {
  const [, kind, args] = /^(rgb|hsl)a?\(([^()]*)\)$/i.exec(v.trim()) ?? []
  if (!kind) return v === 'transparent' ? 'none' : v.trim() || null
  const parts = args.split(/[\s,/]+/).filter(Boolean), n = parts.map(parseFloat)
  if (n.length < 3 || n.some((x) => !Number.isFinite(x))) return null
  const alpha = n[3] === undefined ? '' : byte((parts[3].endsWith('%') ? n[3] / 100 : n[3]) * 255)
  if (kind.toLowerCase() === 'rgb') return `#${n.slice(0, 3).map((x, i) => byte(parts[i].endsWith('%') ? x * 2.55 : x)).join('')}${alpha}`
  const h = ((n[0] % 360) + 360) % 360, s = Math.min(100, Math.max(0, n[1])) / 100, l = Math.min(100, Math.max(0, n[2])) / 100
  const at = (k: number) => { const t = (k + h / 30) % 12; return byte(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(t - 3, 9 - t, 1)))) }
  return `#${at(0)}${at(8)}${at(4)}${alpha}`
}

type Said = { value: string; rank: number[] }
const above = (a: number[], b: number[]) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i]; return true }
const says = (body: string) => body.split(';').flatMap((d) => {
  const at = d.indexOf(':'), name = d.slice(0, at).trim().toLowerCase(), raw = d.slice(at + 1).trim()
  const plain = raw.replace(/\s*!important$/, ''), value = colour(plain)
  return at > 0 && STYLES.has(name) && value && inside(value) ? [{ name, value, important: plain !== raw }] : []
})
/** what each element's styles come to, as a browser works them out. Written on the elements themselves: the drawer in
 * Herdr's window reads only the simplest selectors, and a style sheet is one more way out of the picture */
function styles(root: any): Map<any, Map<string, Said>> {
  const out = new Map<any, Map<string, Said>>()
  const put = (el: any, body: ReturnType<typeof says>, weight: number[]) => {
    let mine = out.get(el)
    if (!mine) out.set(el, mine = new Map())
    for (const { name, value, important } of body) {
      const rank = [important ? 1 : 0, ...weight], was = mine.get(name)
      if (!was || above(rank, was.rank)) mine.set(name, { value, rank })
    }
  }
  let order = 0
  for (const sheet of root.querySelectorAll('style')) {
    // mermaid's animations (@keyframes) mean nothing in a still picture
    const css = String(sheet.textContent ?? '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/@[\w-]+[^{;]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const said = says(body)
      if (!said.length) continue
      for (const sel of selectors.split(/,(?![^(\[]*[)\]])/).map((s) => s.trim())) {
        if (!sel || /[@<]|::|:(?!not|is|where|first|last|nth|root)/.test(sel)) continue
        const count = (re: RegExp) => (sel.match(re) ?? []).length
        const weight = [0, count(/#[\w-]/g), count(/\.[\w-]|\[|:(?!not|is|where)/g), count(/(?:^|[\s>+~(])[a-z]/gi), order++]
        let found: any[] = []
        try { found = [...root.querySelectorAll(sel)]; if (root.matches(sel)) found.push(root) } catch { /* a selector it can't read styles nothing */ }
        for (const el of found) put(el, said, weight)
      }
    }
  }
  for (const el of [root, ...root.querySelectorAll('[style]')]) put(el, says(String(el.getAttribute('style') ?? '')), [1, 0, 0, 0, 0])
  return out
}

/** arrowheads that turn themselves round at a line's start: the drawer turns them at its end too, so an end gets one that doesn't */
function arrows(root: any) {
  const ends = new Map<string, any>()
  for (const m of root.querySelectorAll('marker')) {
    if (m.getAttribute('orient') !== 'auto-start-reverse') continue
    const end = m.cloneNode(true)
    end.setAttribute('id', `${m.getAttribute('id')}-end`)
    end.setAttribute('orient', 'auto')
    ends.set(`url(#${m.getAttribute('id')})`, end)
  }
  return ends
}

export type Picture = { svg: string; w: number; h: number }

/** mermaid's SVG on a plain background, in a file of its own; throws when it can't be shown whole */
export function clean(source: string, bg: string): Picture {
  const root = new window.DOMParser().parseFromString(source, 'image/svg+xml').documentElement
  if (root?.localName?.toLowerCase() !== 'svg') throw new Error('no picture')
  const words = (el: any): boolean => Boolean(String(el.textContent ?? '').trim())
  const ends = arrows(root)
  for (const m of ends.values()) root.querySelector('marker').parentNode.appendChild(m)
  const styled = styles(root)
  const write = (el: any): string => {
    const local = String(el.localName).toLowerCase()
    if (local === 'foreignobject') {
      // beside its own plain twin (a switch) it can go; alone, its words would be lost
      if (words(el) && el.parentNode?.localName?.toLowerCase() !== 'switch') throw new Error('its words are HTML')
      return ''
    }
    const name = GROUPS.has(local) ? 'g' : NAMES.get(local)
    if (!name) return ''
    let kids = ''
    for (const c of el.childNodes) kids += c.nodeType === 3 ? esc(c.data) : c.nodeType === 1 ? write(c) : ''
    const set = new Map<string, string>()
    for (const { name: raw, value } of [...el.attributes]) {
      const low = String(raw).toLowerCase(), known = CASED.get(low)
      if (name === 'use' && (low === 'href' || low === 'xlink:href')) { if (/^#[\w-]+$/.test(value)) set.set('href', value) }
      else if (known && !(el === root && /^(width|height|viewbox|preserveaspectratio)$/.test(low)) && inside(String(value))) { const v = colour(String(value)); if (v !== null) set.set(known, v) }
    }
    for (const [k, { value }] of styled.get(el) ?? []) set.set(k, value)
    // words beside their HTML twin have the twin's colour in a browser, and their box's own here
    const twin = name === 'text' && el.parentNode?.localName?.toLowerCase() === 'switch' && el.parentNode.querySelector('.label')
    const ink = twin && styled.get(twin)?.get('color')?.value
    if (ink) set.set('fill', ink)
    const end = ends.get(set.get('marker-end')?.replace(/["']/g, '') ?? '')
    if (end) set.set('marker-end', `url(#${end.getAttribute('id')})`)
    const attrs = [...set].map(([k, v]) => ` ${k}="${esc(v)}"`).join('')
    return `<${name}${attrs}>${kids}</${name}>`
  }
  const view = String(root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number)
  const seen = boxOf(root)
  const [x, y, vw, vh] = view.length === 4 && view.every(Number.isFinite) && view[2] > 0 && view[3] > 0 ? view : seen ? [seen.x, seen.y, seen.width, seen.height] : []
  if (!(vw > 0) || !(vh > 0)) throw new Error('nothing drawn')
  const k = Math.min(1, MOST_SIDE / vw, MOST_SIDE / vh, Math.sqrt(MOST_AREA / (vw * vh)))
  const w = Math.max(1, Math.round(vw * k)), h = Math.max(1, Math.round(vh * k))
  const all = write(root)
  // mermaid defines every arrowhead it has in every picture
  const body = all.replace(/<marker [^>]*?id="([^"]*)"[^>]*>.*?<\/marker>/gs, (m, id) => (all.includes(`url(#${id})`) ? m : ''))
  const svg = body.replace(/^<svg/, `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${vw} ${vh}"`)
    .replace(/^<svg[^>]*>/, (open) => `${open}<rect x="${x}" y="${y}" width="${vw}" height="${vh}" style="fill:${/^#[0-9a-f]{6}$/i.test(bg) ? bg : '#ffffff'};stroke:none"></rect>`)
  if (svg.length > MOST_BYTES) throw new Error('too large a picture')
  return { svg, w, h }
}
