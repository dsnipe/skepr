// SF-116: a window's refill time keeps the name core/machines.js reads (resets_at).
import { expect, test } from 'bun:test'
import { Machines } from './machines.ts'

test('a machine read gives each window as resets_at', () => {
  const m = new Machines({} as any, () => [])
  m.stats.set(null, { at: 1, limitsAt: 1, health: { cores: 1, cpu: 0, load: 0, memory: 0, mem_used: 0, mem_total: 1, disks: [] }, limits: { claude: { state: 'ok', at: 1, windows: [{ name: 'Weekly', used: 19, resets_at: 5 }] } } })
  expect((m.of(null) as any).limits.claude.windows).toEqual([{ name: 'Weekly', used: 19, resets_at: 5 }])
})
