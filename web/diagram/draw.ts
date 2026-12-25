// One mermaid source drawn as SVG, with no browser: mermaid itself, the version and the grammar the web app has
// (web/plugins/chat/markdown.tsx), on the page made in page.ts. So a diagram looks alike in both, every kind it knows
// works, and what it can't read is an error here too, never half a picture.
import './page.ts'
import mermaid from 'mermaid'
import { clean, type Picture } from './clean.ts'

export const MOST_SOURCE = 20_000
// one list of fonts with the same letter widths, so words fit what page.ts measured
export const FONT = 'Arial, "Liberation Sans", Helvetica, "DejaVu Sans", sans-serif'

let set: boolean | null = null
let drawn = 0

export async function draw(source: string, { dark = false, bg = '#ffffff' }: { dark?: boolean; bg?: string } = {}): Promise<Picture> {
  if (source.length > MOST_SOURCE) throw new Error('too long')
  if (/\$\$.*\$\$/.test(source)) throw new Error('a formula needs a browser')
  if (set !== dark) {
    mermaid.initialize({
      startOnLoad: false, suppressErrorRendering: true, securityLevel: 'strict', logLevel: 'fatal', theme: dark ? 'dark' : 'neutral', fontFamily: FONT,
      // HTML inside an SVG is for a browser: words are SVG text here, whatever the source asks for
      htmlLabels: false, flowchart: { htmlLabels: false }, class: { htmlLabels: false }, gantt: { useWidth: 1000 },
      secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'suppressErrorRendering', 'htmlLabels', 'fontFamily', 'altFontFamily', 'themeCSS', 'legacyMathML', 'forceLegacyMathML'],
    } as Parameters<typeof mermaid.initialize>[0])
    set = dark
  }
  // words a browser would draw bold or small are drawn plain, not with their tags
  const plain = source.replace(/<\/?(?:b|i|u|s|em|strong|del|code|small|sub|sup|span|mark)\b[^<>\n]*>/gi, '')
  const { svg } = await mermaid.render(`d${drawn++}`, plain)
  return clean(svg, bg)
}
