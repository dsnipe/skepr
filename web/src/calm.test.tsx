// SF-195: the web's Calm look: a tab's one word, who a session is, and the dot's colour, as the window draws them.
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Place, Snapshot } from '@shared/types.ts'
import { SAYS } from '@core/session-state.js'
import { StateWord, WhoWords, headerWho, tabSay } from './calm.tsx'

const place = { id: 'sp1' } as Place
const task = (id: string, status: string, more = {}) => ({ id, status, place: 'sp1', ...more })
const snap = (tasks: object[] = [], look = {}) => ({ places: [], needs: [], tasks, look: { red: true, green: true, ...look } }) as unknown as Snapshot
const word = (s: Snapshot, say: object | null, assistant = true) => tabSay(s, place, { assistant, say: say as never })?.word ?? null

describe("a tab's one word", () => {
  test("another tab says only what its own session does", () => {
    const s = snap([task('SHOP-1', 'need'), task('SHOP-2', 'ready')])
    expect(word(s, SAYS.error, false)).toBe('error')
    expect(word(s, SAYS.working, false)).toBe('working')
    expect(word(s, null, false)).toBeNull()
  })
  test('a tab split between two sessions says both, as the window counts them', () => {
    expect(tabSay(snap(), place, { assistant: false, say: null, more: [SAYS.error] as never })?.word).toBe('error')
    expect(tabSay(snap(), place, { assistant: false, say: SAYS.question as never, more: [SAYS.error] as never })?.word).toBe('2 waiting')
  })
  test("the Assistant's adds what waits in its space: red first, then ready, more of one counted", () => {
    expect(word(snap(), SAYS.working)).toBe('working')
    expect(word(snap([task('SHOP-1', 'need')]), SAYS.working)).toBe('question')
    // as the window: cut off by its provider, a stopped agent or a failing check is an error, the rest asks
    for (const needsKind of ['provider', 'stopped', 'attention']) expect(word(snap([task('SHOP-1', 'need', { needsKind })]), null)).toBe('error')
    for (const needsKind of ['reply', 'question', 'review', 'asks']) expect(word(snap([task('SHOP-1', 'need', { needsKind })]), null)).toBe('question')
    expect(word(snap([task('SHOP-1', 'need'), task('SHOP-2', 'need')]), null)).toBe('2 waiting')
    expect(word(snap([task('SHOP-1', 'need')]), SAYS.error)).toBe('2 waiting')
    expect(word(snap([task('SHOP-2', 'ready')]), SAYS.working)).toBe('ready')
    // "2 ready" counts tasks to accept, not the Assistant that told of them
    expect(word(snap([task('SHOP-2', 'ready'), task('SHOP-3', 'ready')]), SAYS.ready)).toBe('2 ready')
    expect(word(snap([{ ...task('SHOP-1', 'need'), place: 'sp2' }]), null)).toBeNull()
  })
  test('the Red and Green counts off: only what its own session does', () => {
    const tasks = [task('SHOP-1', 'need'), task('SHOP-2', 'ready')]
    expect(word(snap(tasks, { red: false, green: false }), SAYS.working)).toBe('working')
    expect(word(snap(tasks, { red: false }), null)).toBe('ready')
  })
})

test('the state word wears its dot; work is a grey word alone; a header starts with a capital', () => {
  const red = renderToStaticMarkup(<StateWord say={SAYS.question} />)
  expect(red).toContain('data-dot')
  expect(red).toContain('#b8292f')
  expect(red).toContain('question')
  expect(renderToStaticMarkup(<StateWord say={SAYS.ready} />)).toContain('#17693f')
  const work = renderToStaticMarkup(<StateWord say={SAYS.working} capital />)
  expect(work).not.toContain('data-dot')
  expect(work).toContain('Working')
  expect(work).toContain('text-fg2')
})

test('who: the role bolder, then what it is on; the chip takes the role, else the name', () => {
  const both = renderToStaticMarkup(<WhoWords who={{ role: 'Designer', on: 'card layout' }} />)
  expect(both).toMatch(/data-chip[^>]*>Designer</)
  expect(both).toContain('card layout')
  expect(both).not.toMatch(/data-chip[^>]*>card layout</)
  expect(renderToStaticMarkup(<WhoWords who={{ role: null, on: 'docs lookup' }} />)).toMatch(/data-chip[^>]*>docs lookup</)
})

test("a pane header: a session with a role or an agent says who it is, a plain terminal keeps its program's name", () => {
  const p = { name: 'shop-site', assistantTab: { who: { role: 'Assistant', on: null } } } as unknown as Place
  expect(headerWho(p)).toEqual({ role: 'Assistant', on: 'shop-site' })
  const tab = (more: object) => ({ term: 't:t5', name: 'Terminal', prog: 'vim', ...more }) as never
  expect(headerWho(p, tab({ who: { role: null, on: 'Terminal' } }))).toBeNull()
  expect(headerWho(p, tab({ agent: 'claude', who: { role: null, on: 'docs lookup' } }))).toEqual({ role: null, on: 'docs lookup' })
  expect(headerWho(p, tab({ who: { role: 'Designer', on: null } }))).toEqual({ role: 'Designer', on: null })
  expect(headerWho(p, tab({}))).toBeNull()
  expect(headerWho({ name: 'shop-site' } as Place)).toBeNull()
})
