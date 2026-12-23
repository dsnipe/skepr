// The plan pill and its details at each age of the reading (SF-128): fresh as before, grey with a clock over 15 min,
// the word Plan from 24 h, none with no reading or an unknown place.
import { describe, expect, mock, test } from 'bun:test'

let snap: unknown = null
mock.module('@client/kernel.ts', () => ({ useSnap: () => snap, chatPlace: () => 'sp1', useStore: () => null }))
const { renderToStaticMarkup } = await import('react-dom/server')
const { PlanPill, PlanDetail } = await import('./meters.tsx')
const MC = (await import('@core/machines.js')) as any

const NOW = Date.now()
const stats = (age: number, used = 95, extra: object = {}) => ({ limits: { claude: { state: 'ok', at: NOW - age, windows: [
  { name: '5-hour', used, at: NOW - age, resets_at: NOW + 2 * 3600e3 }, { name: 'Weekly', used: 78, at: NOW - age, resets_at: NOW + 3 * 86400e3 }], ...extra } } })
const draw = (s: unknown, place = 'sp1') => {
  snap = { places: [{ id: place, machine: 'mini' }], machines: [{ machine: 'mini', stats: s }] }
  return renderToStaticMarkup(<PlanPill chatKey="k" cli="claude" />)
}
describe('plan pill by age', () => {
  test('fresh: coloured number, no clock', () => {
    const h = draw(stats(60000))
    expect(h).toContain('95%')
    expect(h).toContain('text-need-fg')
    expect(h).not.toContain('data-clock')
  })
  test('14 minutes is still fresh (the core test pins 15 inclusive); 35 minutes is grey with a clock and no alarm colour', () => {
    expect(draw(stats(14 * 60000))).toContain('text-need-fg')
    const h = draw(stats(35 * 60000))
    expect(h).toContain('95%')
    expect(h).toContain('data-clock')
    expect(h).toContain('text-fg3')
    expect(h).not.toContain('text-need-fg')
    expect(h).not.toContain('text-work-fg')
  })
  test('from 24 h: the clock and the word Plan, no number', () => {
    const h = draw(stats(26 * 3600e3))
    expect(h).toContain('Plan</span>')
    expect(h).toContain('data-clock')
    expect(h).not.toContain('95%')
  })
  test('nothing: no reading, no place, a failed read', () => {
    expect(draw({ limits: {} })).toBe('')
    snap = { places: [], machines: [{ machine: 'mini', stats: stats(60000) }] }
    expect(renderToStaticMarkup(<PlanPill chatKey="k" cli="claude" />)).toBe('')
    expect(draw(stats(60000, 95, { failed: 'x' }))).toBe('')
  })
  test('details: updated, both periods, the refill times, and the plain line', () => {
    const h = renderToStaticMarkup(<PlanDetail m={MC.planMeter(stats(35 * 60000), 'claude', NOW)} kind="claude" />)
    expect(h).toContain('Updated 35 min ago')
    expect(h).toContain('5-hour')
    expect(h).toContain('Weekly')
    expect(h).toContain('Refills')
    expect(h).toContain('Updates when Claude replies in Shepherdr.')
    expect(h).not.toContain('$')
  })
})
