import { expect, test } from 'bun:test'
import { enterPlan, ghostOf, suggestionOf, suggestionsOn } from './suggest.ts'
import type { Chat, Message } from '@shared/types.ts'

const chat = (messages: Partial<Message>[]) => ({ key: 'p:sp1', messages: messages.map((m, i) => ({ id: `m${i}`, who: 'agent', ...m })) }) as Chat

test('the newest agent text with a suggestion is the ghost text', () => {
  expect(suggestionOf(chat([{ who: 'you', text: 'hi' }, { text: 'Merge it?', suggest: 'yes, merge it' }]), true))
    .toEqual({ id: 'm1', text: 'yes, merge it' })
})

test('nothing after the person wrote, and nothing from an agent reply without a suggestion', () => {
  expect(suggestionOf(chat([{ text: 'Merge it?', suggest: 'yes' }, { who: 'you', text: 'no' }]), true)).toBeNull()
  expect(suggestionOf(chat([{ text: 'Merge it?', suggest: 'yes' }, { text: 'Merged.' }]), true)).toBeNull()
})

test('rows that are not words (activity, news) never hide or replace a suggestion', () => {
  expect(suggestionOf(chat([{ text: 'Merge it?', suggest: 'yes' }, { activity: undefined, news: undefined } as Partial<Message>]), true))
    .toEqual({ id: 'm0', text: 'yes' })
})

test('a suggestion never shows with the setting off, nor in an empty chat', () => {
  expect(suggestionOf(chat([{ text: 'Merge it?', suggest: 'yes' }]), false)).toBeNull()
  expect(suggestionOf(undefined, true)).toBeNull()
  expect(suggestionOf(chat([]), true)).toBeNull()
})

test('the setting is on unless Settings says off', () => {
  const row = (value: string) => [{ rows: [{ key: 'agents.suggestions', value }] }]
  expect(suggestionsOn(row('on'))).toBe(true)
  expect(suggestionsOn(row('off'))).toBe(false)
  expect(suggestionsOn(undefined)).toBe(true)
})

test('Ctrl+Enter in an empty box sends the suggestion at once; typed words keep the hold', () => {
  const plan = (text: string, ghost: boolean, ctrl: boolean) => enterPlan({ text, ghost, ctrl })
  expect(plan('', true, true)).toEqual({ suggestion: true, hold: false })
  expect(plan('', true, false)).toEqual({ suggestion: true, hold: false })
  expect(plan('wait', true, true)).toEqual({ suggestion: false, hold: true })
  expect(plan('wait', true, false)).toEqual({ suggestion: false, hold: false })
  expect(plan('', false, true)).toEqual({ suggestion: false, hold: true })
})

test('no suggestion while the agent asks, nor after a question it asked since', () => {
  const said = { text: 'Merge it?', suggest: 'yes' }
  expect(suggestionOf({ ...chat([said]), blocked: '' }, true)).toBeNull()
  expect(suggestionOf(chat([said, { question: {} } as Partial<Message>]), true)).toBeNull()
  expect(suggestionOf(chat([said, { asked: 'open' }]), true)).toBeNull()
  expect(suggestionOf(chat([said, { asked: 'answered' }]), true)).toBeNull()
})

test('a picture of yours ends the suggestion; so does an open card or a secret asked, a worker\'s too', () => {
  const said = { text: 'Merge it?', suggest: 'yes' }
  expect(suggestionOf(chat([said, { who: 'you', text: undefined }]), true)).toBeNull()
  const card = (m: object) => suggestionOf(chat([said, m as Partial<Message>]), true)?.text ?? null
  expect(card({ question: { by: 'SF-1' } })).toBeNull()
  expect(card({ question: { by: 'SF-1', closed: true } })).toBe('yes')
  expect(card({ secret: {} })).toBeNull()
  expect(card({ secret: { by: 'SF-1' } })).toBeNull()
})

test('no ghost text with words or files in the box, nor once it is spent', () => {
  const s = { id: 'a1', text: 'yes' }
  expect(ghostOf(s, null, '', 0)).toBe(s)
  expect(ghostOf(s, null, '', 1)).toBeNull()
  expect(ghostOf(s, null, 'h', 0)).toBeNull()
  expect(ghostOf(s, 'a1', '', 0)).toBeNull()
})
