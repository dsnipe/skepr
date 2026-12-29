// SF-72: a worker's ask line in the web chat: red while its task waits, the whole question wrapped, the suggestion on its own
// line, the button for what it wants; calm and button-less once answered.
import { afterAll, describe, expect, mock, test } from 'bun:test'

const g = globalThis as Record<string, unknown>
const noop = () => {}
const page: Record<string, unknown> = {
  location: new URL('http://app.test/'),
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  addEventListener: noop,
  removeEventListener: noop,
  innerWidth: 1280,
  innerHeight: 800,
  history: { replaceState: noop, pushState: noop, back: noop, state: null },
  matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
  document: { querySelector: () => null, head: { innerHTML: '', appendChild: noop, append: noop }, createElement: () => ({ setAttribute: noop, style: {} }), visibilityState: 'visible', addEventListener: noop, documentElement: { style: {}, dataset: {} } },
}
const had = Object.keys(page).filter((k) => k in g)
for (const k of Object.keys(page)) if (!had.includes(k)) g[k] = page[k]
afterAll(() => {
  for (const k of Object.keys(page)) if (!had.includes(k)) delete g[k]
})
// rows.tsx pulls in the markdown renderer, which needs a real DOM at load
mock.module('../plugins/chat/markdown.tsx', () => ({ Markdown: () => null, MarkdownWords: ({ text }: { text: string }) => text }))
const { renderToStaticMarkup } = await import('react-dom/server')
const { NewsRow, askAction } = await import('../plugins/chat/rows.tsx')
const long = 'Out of review rounds (2 of 2): the last round found a retry issue (see report): what now? ' + 'More words. '.repeat(20)
const news = (o: object) => ({ id: 'a1', who: 'agent' as const, news: { task: 'SF-56', ref: 'SF-56', mark: 'needs' as const, what: 'asks', text: long, ask: true, suggest: 'Give one more round', ...o } })

describe("a worker's ask line", () => {
  test('waiting: red, the whole question wrapped, the suggestion apart, One more round', () => {
    const html = renderToStaticMarkup(<NewsRow msg={news({ live: true, act: 'round' })} />)
    expect(html).toContain('data-ask="waiting"')
    expect(html).toContain('bg-need')
    expect(html).toContain('text-need')
    expect(html).toContain(long.trim().replace(/&/g, '&amp;'))
    expect(html).toContain('whitespace-pre-wrap')
    expect(html).not.toContain('truncate')
    expect(html).toContain('Suggested answer: Give one more round')
    expect(html).toContain('data-ask-act="round"')
    expect(html).toContain('One more round')
  })
  test('no review-more: the button sends the suggested answer', () => {
    const html = renderToStaticMarkup(<NewsRow msg={news({ live: true, act: 'suggest' })} />)
    expect(html).toContain('data-ask-act="suggest"')
    expect(html).toContain('Send suggestion')
  })
  // the phone is this same app
  test('One more round asks for the Tasks card\'s own action, nothing to the Assistant or as words', () => {
    expect(askAction(news({ live: true, act: 'round' }).news)).toEqual({ type: 'review-more', task: 'SF-56' })
  })
  test('a plain question\'s button sends the suggested words to the worker, no round', () => {
    expect(askAction(news({ live: true, act: 'suggest', suggest: 'Yes, keep it' }).news)).toEqual({ type: 'send', chat: 'SF-56/worker', text: 'Yes, keep it', human: true })
  })
  test('answered: calm, no red, no button, the words stay whole', () => {
    const html = renderToStaticMarkup(<NewsRow msg={news({ live: false })} />)
    expect(html).toContain('data-ask="calm"')
    expect(html).not.toContain('bg-need')
    expect(html).not.toContain('text-need')
    expect(html).not.toContain('data-ask-act')
    expect(html).toContain('Suggested answer: Give one more round')
  })
})
