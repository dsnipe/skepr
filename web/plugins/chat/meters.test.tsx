// The web's plan pill and popup (SF-122, SF-203) drawn from core/machines.js: each state's words and sign, the popup, and
// none with no reading or an unknown place. The states themselves and their order: core/machines.test.js.
import { describe, expect, mock, test } from 'bun:test'

let snap: unknown = null
mock.module('@client/kernel.ts', () => ({ registry: {}, useSnap: () => snap, chatPlace: () => 'sp1', useStore: () => null }))
mock.module('@client/ui.tsx', () => ({ Floating: () => null, useDismiss: () => {} }))
const { renderToStaticMarkup } = await import('react-dom/server')
const { PlanPill, PlanDetail } = await import('./meters.tsx')
const MC = (await import('@core/machines.js')) as any

const NOW = Date.now()
const stats = (used: number, age = 60000, extra: object = {}, weekly = 30) => ({ limits: { claude: { state: 'ok', at: NOW - age, pause_at: 90, windows: [
  { name: '5-hour', used, at: NOW - age, resets_at: NOW + 2 * 3600e3 }, { name: 'Weekly', used: weekly, at: NOW - age, resets_at: NOW + 3 * 86400e3 }], ...extra } } })
const draw = (s: unknown, place = 'sp1') => {
  snap = { places: [{ id: place, machine: 'mini' }], machines: [{ machine: 'mini', stats: s }] }
  return renderToStaticMarkup(<PlanPill chatKey="k" cli="claude" />)
}
// what is on the screen, without the label for assistive tech
const text = (h: string) => h.replace(/<[^>]*>/g, '')

describe('plan pill', () => {
  test('under 80%: the ring and the limit, no percent, quiet', () => {
    const h = draw(stats(52))
    expect(text(h)).toBe('5h')
    expect(h).toContain('data-plan-pill="limit"')
    expect(h).toContain('text-fg2')
    expect(h).not.toContain('data-clock')
  })
  test('from 80%: the percent, bright; old: a clock; never amber or red', () => {
    const h = draw(stats(82, 35 * 60000))
    expect(text(h)).toBe('5h 82%')
    expect(h).toContain('data-clock')
    expect(h).not.toMatch(/text-(need|work)-fg/)
  })
  test('paused: the sign and the words, shortened in a narrow box', () => {
    const h = draw(stats(92))
    expect(h).toContain('data-pause')
    expect(h).toContain('@max-[456px]:hidden')
    expect(text(h)).toMatch(/^Tasks paused until \d\d:\d\dUntil \d\d:\d\d$/)
  })
  test('used up, and a day-old number', () => {
    expect(text(draw(stats(100)))).toMatch(/^Used up until /)
    const h = draw(stats(95 - 50, 26 * 3600e3))
    expect(text(h)).toBe('Plan')
    expect(h).toContain('data-clock')
  })
  test('nothing: no reading, no place, a failed read', () => {
    expect(draw({ limits: {} })).toBe('')
    snap = { places: [], machines: [{ machine: 'mini', stats: stats(50) }] }
    expect(renderToStaticMarkup(<PlanPill chatKey="k" cli="claude" />)).toBe('')
    expect(draw(stats(95, 60000, { failed: 'x' }))).toBe('')
  })
})

describe('plan popup', () => {
  test('both limits with bar, number, refill, the mark, and Machine details only where the web has them', () => {
    const m = MC.planMeter(stats(52), 'claude', NOW)
    const h = renderToStaticMarkup(<PlanDetail m={m} onMachine={() => {}} />)
    for (const s of ['Claude limits', '52% used', '30% used', 'tasks pause at 90%', 'data-plan-mark', 'Updated 1 min ago', 'Machine details']) expect(h).toContain(s)
    expect(h).not.toContain('$')
    expect(renderToStaticMarkup(<PlanDetail m={m} />)).not.toContain('Machine details')
  })
})
