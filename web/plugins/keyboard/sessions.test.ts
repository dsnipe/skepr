import { expect, test } from 'bun:test'
import * as S from '@core/search.js'
import { hereOf, sessionsOf } from './sessions.ts'

const { orderSessions } = S as any
const snap = {
  host: 'here', projects: JSON.stringify({ version: 1, machine: 'here', projects: { a: { title: 'Project A', members: ['a'] } } }),
  places: [
    { id: 'a', name: 'shop-site', machine: 'here', assistantTab: { live: true, who: { role: 'Assistant', on: null } },
      tabs: [{ id: 'tab1', term: 't:1', name: 'Designer', agent: 'claude', who: { role: 'Designer', on: null } }, { term: 't:2', name: 'zsh' },
        { term: 't:3', name: 'fix', agent: 'claude', who: { role: 'Reviewer', on: null } }] },
    { id: 'b', name: 'docs-site', machine: 'here', assistantTab: { live: true, who: { role: 'Assistant · Lead', on: null } }, tabs: [{ term: 't:4', name: 'notes', agent: 'claude' }] },
  ],
} as any
const list = (q: string, visited: any = {}) => orderSessions(sessionsOf(snap, () => 'This computer'), { q, ...visited }).map((s: any) => s.key)

test('lists Assistants and named roles, by role or space; shells, reviewers and plain agents are not searched', () => {
  expect(list('')).toEqual(['c:a', 't:1', 'c:b'])
  expect(list('des')).toEqual(['t:1'])
  expect(list('lead')).toEqual(['c:b'])
  expect(list('дуфв')).toEqual(['c:b'])
  expect(list('ass docs')).toEqual(['c:b'])
  expect(list('des project')).toEqual(['t:1'])
})

test('the session before the one on screen is first, a plain one too', () => {
  const here = hereOf(snap, { place: 'a', term: 't:1', task: null })
  expect(here).toEqual({ key: 't:1', tab: 'tab1' })
  expect(list('', { here, recent: [here, { key: 't:4', tab: 't:4' }] })[0]).toBe('t:4')
  // another space's Assistant, though a tab of the last space is still picked
  expect(hereOf(snap, { place: 'b', term: 't:1', task: null })?.key).toBe('c:b')
  expect(hereOf(snap, { place: 'b', term: null, task: 'SHOP-1' })).toBeNull()
})

test('a space with no Assistant running and no tab of one lists none', () => {
  const idle = { ...snap, places: [...snap.places, { id: 'c', name: 'idle-site', machine: 'here', assistantTab: { name: 'Assistant', live: false, who: { role: 'Assistant', on: null } } }] }
  expect(sessionsOf(idle, () => 'This computer').map((s) => s.place)).not.toContain('c')
})

test('one machine: its name matches nothing; a session started again in its tab is still the previous one', () => {
  expect(list('computer')).toEqual([])
  expect(list('', { here: { key: 'c:a', tab: 'c:a' }, recent: [{ key: 't:old', tab: 'tab1' }] })[0]).toBe('t:1')
})
