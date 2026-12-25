// Figure and mermaid blocks in a reply (drawn.ts): which are drawn, a figure's HTML, and Source / Picture. linkedom stands
// in for the page; marked and the parser are the real ones.
import { describe, expect, test } from 'bun:test'
import { parseHTML } from 'linkedom'
import { Marked } from 'marked'
import { figureEl, markDrawn, showDrawn, swapDrawn, takeMark } from './drawn.ts'
import { findIn } from './days.ts'

const { document } = parseHTML('<html><body></body></html>') as any
const page = (text: string) => {
  const box = document.createElement('div')
  box.innerHTML = new Marked().parse(text, { async: false, walkTokens: markDrawn }) as string
  return box
}
const kinds = (text: string) => [...page(text).querySelectorAll('pre code')].map((c: any) => [takeMark(c), c.className])

describe('drawn blocks', () => {
  test('the whole first line decides, and only a finished block', () => {
    expect(kinds('```figure\n{ok:up}\n```')).toEqual([['figure', 'language-figure']])
    expect(kinds('```mermaid\npie\n```')).toEqual([['mermaid', 'language-mermaid']])
    expect(kinds('```figure wide\nx\n```')).toEqual([[null, 'language-figure']])
    expect(kinds('```text\n{ok:up}\n```')).toEqual([[null, 'language-text']])
    // still being written
    expect(kinds('```figure\n{ok:up}')).toEqual([[null, 'language-figure']])
    expect(kinds('```mermaid\npie\n')).toEqual([[null, 'language-mermaid']])
    // in a list, and with a longer fence
    expect(kinds('- a\n\n  ````mermaid\n  pie\n  ````')[0][0]).toBe('mermaid')
  })

  test('a figure keeps its lines, its colours and its columns', () => {
    const el = figureEl(document, '┌─{accent:Lead}─┐\n│ {no:such} │\n│ 日 → <b> │\n')!
    expect(el.textContent).toBe('┌─Lead─┐\n│ {no:such} │\n│ 日 → <b> │')
    expect(el.querySelector('[data-role]')!.textContent).toBe('Lead')
    expect([...el.querySelectorAll('.cell')].map((c: any) => [c.textContent, c.getAttribute('style')])).toEqual([['日', 'width:2ch'], ['→', 'width:1ch']])
    expect(el.querySelector('b')).toBeNull()
  })

  test('Source shows the block as written, Picture the drawing; Copy keeps its source', () => {
    const box = document.createElement('div')
    box.className = 'code'
    box.innerHTML = '<div class="code-head"><span>figure</span><button data-copy>Copy</button></div><pre><code>{ok:up}</code></pre>'
    showDrawn(box, figureEl(document, '{ok:up}')!)
    const pre = box.querySelector('pre'), fig = box.querySelector('.figure'), swap = box.querySelector('[data-swap]')
    expect([pre.hasAttribute('hidden'), fig.hasAttribute('hidden'), swap.textContent]).toEqual([true, false, 'Source'])
    swapDrawn(swap)
    expect([pre.hasAttribute('hidden'), fig.hasAttribute('hidden'), swap.textContent]).toEqual([false, true, 'Picture'])
    swapDrawn(swap)
    expect([pre.hasAttribute('hidden'), fig.hasAttribute('hidden'), swap.textContent]).toEqual([true, false, 'Source'])
    expect(pre.textContent).toBe('{ok:up}')
  })

  test('search finds a figure by the words as they read', () => {
    const m = [{ id: 'a', text: 'See:\n\n```figure\n{warn:disk} {strong:full}\n```' }] as any
    expect(findIn(m, 'disk full')).toEqual(['a'])
    expect(findIn(m, 'warn')).toEqual([])
  })
})
