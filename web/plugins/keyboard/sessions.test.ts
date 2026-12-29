import { expect, test } from 'bun:test'
import * as S from '@core/search.js'
import { hereOf, sessionsOf } from './sessions.ts'

const { arrange, haystack, listSessions, search } = S as any
const snap = {
  host: 'here', projects: JSON.stringify({ version: 1, machine: 'here', projects: { a: { title: 'Project A', members: ['a'] } } }),
  places: [
    { id: 'a', name: 'shop-site', machine: 'here', assistantTab: { live: true, who: { role: 'Assistant', on: null } },
      tabs: [{ id: 'tab1', term: 't:1', name: 'Designer', agent: 'claude', who: { role: 'Designer', on: null } }, { term: 't:2', name: 'zsh' },
        { term: 't:3', name: 'fix', agent: 'claude', who: { role: 'Reviewer', on: null } }] },
    { id: 'b', name: 'docs-site', machine: 'here', assistantTab: { live: true, who: { role: 'Assistant · Lead', on: null } }, tabs: [{ term: 't:4', name: 'notes', agent: 'claude' }] },
  ],
} as any
// as Jump lists them: the sessions core/search.js keeps, in its groups and order
const sessions = (q: string, visited: any = {}, order: string[] = [], from: any = snap) => arrange(
  listSessions(sessionsOf(from, () => 'This computer', order), { q, ...visited }).map((s: any) => ({ ...s, hay: haystack(...s.fields) })), { q, find: q ? search(q) : null })
const list = (q: string, visited: any = {}, order: string[] = []) => sessions(q, visited, order).flatMap((g: any) => g.items.map((s: any) => s.key))

test('lists Assistants, leads and named roles, then the other sessions open in the list; no shells or reviewers', () => {
  expect(sessions('').map((g: any) => [g.group, g.items.map((s: any) => s.key)])).toEqual([['lead', ['c:a', 'c:b']], ['open', ['t:1', 't:4']]])
  expect(list('des')).toEqual(['t:1'])
  expect(list('lead')).toEqual(['c:b'])
  expect(list('дуфв')).toEqual(['c:b'])
  expect(list('ass docs')).toEqual(['c:b'])
  expect(list('des project')).toEqual(['t:1'])
  expect(list('notes')).toEqual(['t:4'])
})

test('in the order the left panel shows the spaces', () => {
  expect(list('', {}, ['b', 'a'])).toEqual(['c:b', 'c:a', 't:4', 't:1'])
})

test('a name says whose it is', () => {
  const labels = sessions('').flatMap((g: any) => g.items.map((s: any) => s.label))
  expect(labels).toEqual(['Project A › shop-site · Assistant', 'docs-site · Assistant · Lead', 'Project A › shop-site · Designer', 'docs-site · notes'])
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
  expect(list('', { here: { key: 'c:a', tab: 'c:a' }, recent: [{ key: 't:old', tab: 't:4' }] })[0]).toBe('t:4')
})
