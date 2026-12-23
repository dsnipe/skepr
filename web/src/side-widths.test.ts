// The web app's right-hand column keeps a width per side panel, as the window's tab bar does (SF-20,
// mods/tabs-tasks/widths.js): switching Tasks, Files, Changes, Artifacts puts back each one's width; kept on this device.
import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { BASE, dragRight, loadSidebars, saveSidebars, sidePatch, withSide, type Sidebars } from './sidebars.ts'

const mem = new Map<string, string>()
;(globalThis as any).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  removeItem: (k: string) => { mem.delete(k) },
}
beforeEach(() => mem.clear())

describe('a width per side panel on the web', () => {
  test('switching panels gives each its own width back', () => {
    let sb: Sidebars = { ...BASE, right: 336 }                  // Tasks at 336
    sb = withSide(sb, 'files')                                    // Files never sized: keeps 336
    expect(sb.right).toBe(336)
    sb = dragRight(sb, 416, 2000, true)                           // dragged wider on Files
    sb = withSide(sb, 'changes'); sb = dragRight(sb, 510, 2000, true)
    sb = withSide(sb, 'tasks'); expect(sb.right).toBe(336)
    sb = withSide(sb, 'changes'); expect(sb.right).toBe(510)
    sb = withSide(sb, 'files'); expect(sb.right).toBe(416)
    expect(sb.rightFor).toBe('files')
    expect(sb.sides).toEqual({ tasks: 336, files: 416, changes: 510 })
  })

  test('the same panel again changes nothing', () => {
    const sb = { ...BASE, right: 380 }
    expect(withSide(sb, 'tasks')).toBe(sb)
  })

  test('kept on this device: a reload brings back every panel width', () => {
    let sb: Sidebars = { ...BASE, right: 336 }
    sb = withSide(sb, 'files'); sb = dragRight(sb, 450, 2000, true)
    saveSidebars(sb)
    const back = loadSidebars()
    expect(back.rightFor).toBe('files')
    expect(back.right).toBe(450)
    expect(withSide(back, 'tasks').right).toBe(336)
  })

  test('a saved store from before (no per-panel widths) loads as Tasks', () => {
    mem.set('shepherdr.sidebars', JSON.stringify({ left: 260, right: 420, open: true, panel: 560 }))
    const sb = loadSidebars()
    expect(sb.rightFor).toBe('tasks')
    expect(sb.sides).toEqual({})
    expect(withSide(sb, 'files').right).toBe(420)
  })

  test('bad stored widths are dropped, the rest kept within the column span', () => {
    mem.set('shepherdr.sidebars', JSON.stringify({ right: 400, rightFor: 'tasks', sides: { files: 'x', changes: 10, artifacts: 371 } }))
    expect(loadSidebars().sides).toEqual({ changes: 320, artifacts: 371 })
  })
})

describe('the store switching panels', () => {
  // kernel.ts setUI runs every change through sidePatch: any place that shows another side panel gets its width back
  type P = { side?: string; sidebars?: Sidebars; sideShut?: boolean; task?: string }
  test('a change of side carries that panel width; other changes pass as they are', () => {
    let now: Sidebars = { ...BASE, right: 340 }
    let p = sidePatch<P>({ side: 'files' }, now)
    now = p.sidebars!; expect(now.right).toBe(340)
    now = { ...now, right: 460 }
    p = sidePatch<P>({ side: 'tasks' }, now)
    expect(p.sidebars!.right).toBe(340)
    now = p.sidebars!
    expect(sidePatch<P>({ side: 'files', sideShut: false }, now).sidebars!.right).toBe(460)
    const same: P = { side: 'tasks' }
    expect(sidePatch<P>(same, now)).toBe(same)
    const other: P = { task: 'x' }
    expect(sidePatch<P>(other, now)).toBe(other)
  })
  test('kernel.ts setUI goes through it', () => {
    const src = readFileSync(new URL('./kernel.ts', import.meta.url), 'utf8')
    const body = src.slice(src.indexOf('export function setUI('), src.indexOf('const subscribe'))
    expect(body).toContain('p = sidePatch(p, state.ui.sidebars)')
    expect(src).toContain('sidebars: withSide(loadSidebars(), loadSide())')
  })
})
