import { describe, expect, test } from 'bun:test'
import { groupTasks, loadGroups, saveGroups, shownGroup } from './groups.ts'
import type { Machine, Place, Task } from '@shared/types.ts'

const place = (id: string, name: string, machine: string, emoji?: string) => ({ id, name, machine, level: 2, emoji }) as unknown as Place
const places = [place('a:shep', 'shepherdr', 'a', '🐑'), place('a:tor', 'tor-gameboy', 'a', '🎮'), place('b:gtm', 'gtm', 'b')]
const machines = [{ id: 'm:a', machine: 'a', name: 'vm-a' }, { id: 'm:b', machine: 'b', name: 'mac' }] as Machine[]
let n = 0
const task = (p: string, status: Task['status'], more: Partial<Task> = {}) => {
  const pl = places.find((x) => x.id === p)!
  return { id: `${pl.machine}:T-${++n}`, name: `t${n}`, status, place: p, listName: pl.name, on: pl.machine, age: '', created: '', ...more } as Task
}

describe('Waits on you: Answer, Accept, Stuck, oldest first, the rest as before (SF-36)', () => {
  const MIN = 60_000
  const ts = () => {
    const q1 = task('a:shep', 'need', { needsSince: 10 * MIN }), q2 = task('b:gtm', 'need', { needsSince: 3 * MIN }), s = task('a:tor', 'need', { needsSince: 1 * MIN })
    const r1 = task('a:shep', 'ready', { readyAt: 5 * MIN }), r2 = task('a:tor', 'ready', { readyAt: 2 * MIN })
    return { q1, q2, s, r1, r2, all: [task('b:gtm', 'work'), r1, q2, s, r2, q1, task('a:shep', 'queued'), task('a:shep', 'done', { doneAt: 5 })] }
  }
  test('three sections in their order, each oldest first, Ready ones in Accept, everything else in its group after them', () => {
    const { q1, q2, s, r1, r2, all } = ts()
    const you = [{ task: q2.id, kind: 'question', since: 3 * MIN }, { task: s.id, kind: 'stopped', since: 1 * MIN }, { task: q1.id, kind: 'permission', since: 10 * MIN }]
    const gs = groupTasks(places, machines, all, 'status', 0, [q2.id, s.id, q1.id], you)
    expect(gs.map((g) => g.key)).toEqual(['you:answer', 'you:accept', 'you:stuck', 'work', 'queued', 'done'])
    // since is when it began: the smaller, the older
    expect(gs[0].tasks.map((t) => t.id)).toEqual([q2.id, q1.id])
    expect(gs[0].waits).toEqual([{ task: q2.id, kind: 'question', since: 3 * MIN }, { task: q1.id, kind: 'permission', since: 10 * MIN }])
    expect(gs[1].tasks.map((t) => t.id)).toEqual([r2.id, r1.id])
    expect(gs[1].waits?.map((w) => [w.kind, w.since])).toEqual([['ready', 2 * MIN], ['ready', 5 * MIN]])
    expect(gs[2].tasks.map((t) => t.id)).toEqual([s.id])
  })
  test('a pinned Ready task is in Accept, a pinned one that waits keeps its place there too', () => {
    const r = task('a:shep', 'ready', { pinned: 1, readyAt: MIN }), p = task('a:tor', 'work', { pinned: 1 })
    const gs = groupTasks(places, machines, [r, p], 'status', 0, [], [])
    expect(gs.map((g) => [g.key, g.tasks.length])).toEqual([['you:accept', 1], ['pinned', 1]])
  })
  test('a Ready task that also waits (an alert on it) is in Accept once, not twice', () => {
    const r = task('a:shep', 'ready', { readyAt: MIN })
    const gs = groupTasks(places, machines, [r], 'status', 0, [r.id], [{ task: r.id, kind: 'alert', since: 2 * MIN }])
    expect(gs.flatMap((g) => g.tasks).filter((t) => t.id === r.id).length).toBe(1)
  })
  test('without sections (Place) nothing changes: Needs you and Ready stay groups of their own', () => {
    const { q1, all } = ts()
    expect(groupTasks(places, machines, all, 'status', 0, [q1.id]).map((g) => g.key)).toEqual(['need', 'ready', 'work', 'queued', 'done'])
  })
})

describe("the panel's unfolded rest under Status has status headings only (SF-47): none that repeats a row's space", () => {
  test('no space group, whatever the spaces: rows say theirs', () => {
    const gs = groupTasks(places, machines, [task('a:shep', 'work'), task('a:shep', 'queued'), task('b:gtm', 'queued'), task('a:shep', 'done', { doneAt: 5 })], 'status', 0, [], [])
    expect(gs.map((g) => g.key)).toEqual(['work', 'queued', 'done'])
    expect(gs.some((g) => g.on !== undefined)).toBe(false)
    expect(gs.every((g) => g.names.project)).toBe(true)
  })
})

describe('Group by status or by place (SHEP-182)', () => {
  const ts = () => [task('b:gtm', 'work'), task('a:shep', 'ready'), task('a:tor', 'need'), task('a:shep', 'todo'), task('a:shep', 'done', { doneAt: 5 }), task('a:shep', 'queued'), task('b:gtm', 'need')]
  test('status: who acts first, rows saying machine and space, Done last', () => {
    const gs = groupTasks(places, machines, ts(), 'status', 0)
    expect(gs.map((g) => [g.key, g.tasks.length])).toEqual([['need', 2], ['ready', 1], ['work', 1], ['queued', 1], ['todo', 1], ['done', 1]])
    expect(gs[0].names).toEqual({ machine: true, project: true })
  })
  test('one machine: rows say only their space', () => {
    expect(groupTasks(places, machines, ts(), 'status', 1)[0].names).toEqual({ machine: false, project: true })
  })
  test('place: machine by machine, a space in the sidebar order with every status, Done last', () => {
    const gs = groupTasks(places, machines, ts(), 'place', 0)
    expect(gs.map((g) => [g.key, g.machine, g.tasks.map((t) => t.status)])).toEqual([
      ['a:shep', 'vm-a', ['ready', 'queued', 'todo']],
      ['a:tor', 'vm-a', ['need']],
      ['b:gtm', 'mac', ['need', 'work']],
      ['done', undefined, ['done']],
    ])
    expect([gs[0].emoji, gs[0].place]).toEqual(['🐑', 'a:shep'])
  })
  test('a pinned task gets Pinned on top in both', () => {
    const t = [task('a:shep', 'need', { pinned: 1 }), task('a:tor', 'work')]
    expect(groupTasks(places, machines, t, 'status', 0).map((g) => g.key)).toEqual(['pinned', 'work'])
    expect(groupTasks(places, machines, t, 'place', 0).map((g) => g.key)).toEqual(['pinned', 'a:tor'])
  })
  test('Done shows only its count while shut, and its latest five once opened', () => {
    const t = Array.from({ length: 7 }, (_, i) => task('a:shep', 'done', { doneAt: 100 + i }))
    const [done] = groupTasks(places, machines, t, 'status', 0)
    expect(shownGroup(done, false, true)).toMatchObject({ count: 7, tasks: [] })
    expect(shownGroup(done, false, false)).toMatchObject({ count: 7, more: 2 })
  })
  test('the kept choice: Status until Place is chosen', () => {
    const store = new Map<string, string>()
    globalThis.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } as Storage
    expect(loadGroups()).toBe('status')
    saveGroups('place')
    expect(loadGroups()).toBe('place')
  })
})

describe("the window's grouping (core/tasks.js groupNow)", () => {
  test('For you until chosen; old Status split by space and the machine ones become For you', async () => {
    const { groupNow } = (await import('@core/tasks.js')) as { groupNow: (s: (k: string) => unknown) => string }
    const from = (v: Record<string, unknown>) => groupNow((k) => v[k])
    expect(from({})).toBe('you')
    expect(from({ 'tasks.groupby': 'status' })).toBe('you')
    expect(from({ 'tasks.groupby': 'status', 'tasks.split': false })).toBe('status')
    expect(from({ 'tasks.groupby': 'machine-space' })).toBe('you')
    expect(from({ 'tasks.groupby': 'folder' })).toBe('space')
    expect(from({ 'tasks.group': 'status', 'tasks.groupby': 'space' })).toBe('status')
  })
})
