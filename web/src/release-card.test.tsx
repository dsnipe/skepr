// SF-305: the web app's "a new release is out" card. Its words are core/release.js's; what is new came from the network.
import { afterAll, describe, expect, test } from 'bun:test'
const g = globalThis as Record<string, unknown>
const noop = () => {}
const page: Record<string, unknown> = {
  location: new URL('http://app.test/'), localStorage: { getItem: () => null, setItem: noop, removeItem: noop }, addEventListener: noop, removeEventListener: noop,
  innerWidth: 1280, innerHeight: 800, history: { replaceState: noop, pushState: noop, back: noop, state: null },
  matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
  document: { querySelector: () => null, head: { innerHTML: '', appendChild: noop, append: noop }, createElement: () => ({ setAttribute: noop, style: {} }), visibilityState: 'visible', addEventListener: noop, documentElement: { style: {}, dataset: {} } },
}
const had = Object.keys(page).filter((k) => k in g)
for (const k of Object.keys(page)) if (!had.includes(k)) g[k] = page[k]
afterAll(() => { for (const k of Object.keys(page)) if (!had.includes(k)) delete g[k] })
const { renderToStaticMarkup } = await import('react-dom/server')
const { ReleaseCardView } = await import('../plugins/alerts/release.tsx')
const R = await import('@core/release.js')

const release = { current: '0.1.0', newer: { version: '0.1.1', notes: ['• <img src=x onerror=alert(1)>', '• [run](javascript:alert(1)) <script>x</script>'] } }
const draw = (card: unknown) => renderToStaticMarkup(<ReleaseCardView card={card as never} press={() => {}} />)
const of = (more: object) => (R as any).cardOf({ release, now: 1000, ...more })

describe('the release card', () => {
  test('a new release: what is new as text only, Update and Later', () => {
    const html = draw(of({}))
    expect(html).toContain('Skepr 0.1.1 is out')
    expect(html).toContain('Update')
    expect(html).toContain('Later')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<a ')
    expect(html).toContain('&lt;img src=x')
  })
  test('under way: no buttons', () => {
    const html = draw(of({ update: { state: 'running', version: '0.1.1', beat: 1000, step: 'files: 3 written' } }))
    expect(html).toContain('Updating to 0.1.1')
    expect(html).toContain('files: 3 written')
    expect(html).not.toContain('<button')
  })
  test('failed: why, the command by hand, Copy and Close; done: Close', () => {
    const failed = draw(of({ update: { state: 'failed', version: '0.1.1', why: 'no network' } }))
    expect(failed).toContain('no network')
    expect(failed).toContain('skepr update')
    expect(failed).toContain('Copy command')
    expect(draw(of({ update: { state: 'done', version: '0.1.1', at: 1000 } }))).toContain('Updated to 0.1.1')
  })
})
