// The Tasks list's rows answered in place (SF-37): which leave, and where the selection goes.
import { describe, expect, test } from 'bun:test'
import { ANSWERED_MS, cardsOf, gone, markAnswered, nextRow, openCards, type Answered } from './answer.ts'
import { needsYou } from '../../shared/needs-you.ts'
import type { Need, Snapshot } from '../../shared/types.ts'

const need = (id: string, chat: string, at = 1): Need => ({ id, chat, place: 'p', task: 't1', at })

describe('a wait answered in its row', () => {
  const needs = [need('a', 't1/worker'), need('b', 't:r')]

  test('a row has one card for each agent asking, oldest first, though the Needs you list keeps one a task', () => {
    const all = [need('b', 't:r', 2), { ...need('c', 'x'), task: 't2' }, need('a', 't1/worker', 1)]
    const snap = { places: [], tasks: [{ id: 't1', status: 'need' }], needs: all } as unknown as Snapshot
    expect(needsYou(snap).filter((w) => w.task === 't1')).toHaveLength(1)
    expect(cardsOf(all, 't1').map((n) => n.id)).toEqual(['a', 'b'])
    expect(cardsOf(all, 't3')).toEqual([])
  })

  test('the row stays while one of two is unanswered, then leaves, and comes back if still waiting later', () => {
    let a: Answered = new Map()
    a = markAnswered(a, 't1', needs[0], 1000)
    expect(openCards(a, 't1', needs, 1001)).toEqual([needs[1]])
    expect(gone(a, 't1', needs, 1001)).toBe(false)
    a = markAnswered(a, 't1', needs[1], 1002)
    expect(gone(a, 't1', needs, 1003)).toBe(true)
    // its attention need of the next moment is another wait
    expect(gone(a, 't1', [need('attention', 't1/worker')], 1004)).toBe(false)
    expect(gone(a, 't1', needs, 1002 + ANSWERED_MS)).toBe(false)
  })

  test('a second wait with no card from the same agent shows at once', () => {
    const first = cardsOf([need('attention', 't1/worker', 5)], 't1', 100)
    const a = markAnswered(new Map(), 't1', first[0], 1000)
    expect(gone(a, 't1', first, 1001)).toBe(true)
    expect(gone(a, 't1', cardsOf([need('attention', 't1/worker', 5)], 't1', 200), 1002)).toBe(false)
  })

  test('the selection moves to the next row, else the one before', () => {
    expect(nextRow(['a', 'b', 'c'], 'b')).toBe('c')
    expect(nextRow(['a', 'b'], 'b')).toBe('a')
    expect(nextRow(['a'], 'a')).toBeNull()
  })
})
