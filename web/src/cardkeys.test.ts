import { expect, test } from 'bun:test'
import { decide, route, type Where } from './cardkeys.ts'

const one: Where = { n: 1, step: 0, len: 3, cur: null, start: 0, had: false, done: false, multi: false, preview: false }

test('a digit picks that choice; one past the last does nothing', () => {
  expect(decide('2', one)).toEqual({ do: 'pick', k: 1 })
  expect(decide('4', one)).toBeNull()
})

test('the first arrow shows the cursor where it starts, the next ones move it and stop at the ends', () => {
  expect(decide('ArrowDown', { ...one, start: 1 })).toEqual({ do: 'cur', cur: 1 })
  expect(decide('ArrowDown', { ...one, cur: 1 })).toEqual({ do: 'cur', cur: 2 })
  expect(decide('ArrowDown', { ...one, cur: 2 })).toEqual({ do: 'cur', cur: 2 })
  expect(decide('ArrowUp', { ...one, cur: 0 })).toEqual({ do: 'cur', cur: 0 })
})

test('a stray Enter answers nothing: it shows the cursor, the next one picks and sends a plain single question', () => {
  expect(decide('Enter', one)).toEqual({ do: 'cur', cur: 0 })
  expect(decide('Enter', { ...one, cur: 1 })).toEqual({ do: 'pickSend', k: 1 })
})

test('Enter on an answered single question sends it; on several it goes on, and at the answers it sends', () => {
  expect(decide('Enter', { ...one, had: true, done: true })).toEqual({ do: 'send' })
  const many = { ...one, n: 2, had: true }
  expect(decide('Enter', many)).toEqual({ do: 'step', step: 1 })
  expect(decide('Enter', { ...many, step: 2, done: true })).toEqual({ do: 'send' })
  expect(decide('Enter', { ...many, step: 2, done: false })).toBeNull()
})

test('a choice with a preview, a multi-select or a step of several is picked, never sent, by Enter', () => {
  expect(decide('Enter', { ...one, cur: 0, preview: true })).toEqual({ do: 'pick', k: 0 })
  expect(decide('Enter', { ...one, cur: 0, multi: true })).toEqual({ do: 'pick', k: 0 })
  expect(decide('Enter', { ...one, n: 2, cur: 0 })).toEqual({ do: 'pick', k: 0 })
})

test('left and right move between questions only when there are several', () => {
  expect(decide('ArrowRight', one)).toBeNull()
  expect(decide('ArrowRight', { ...one, n: 2 })).toEqual({ do: 'step', step: 1 })
  expect(decide('ArrowLeft', { ...one, n: 2 })).toEqual({ do: 'step', step: 0 })
})

const open = [{ id: 'q1', chat: 'a' }]

test('an empty message box passes the keys to the chat\'s one open question; typing in it is never taken', () => {
  expect(route('2', {}, { kind: 'message', chat: 'a', empty: true }, open)).toEqual({ to: 'q1', leave: false })
  expect(route('2', {}, { kind: 'message', chat: 'a', empty: false }, open)).toBeNull()
  expect(route('Enter', {}, { kind: 'message', chat: 'a', empty: true }, open)).toEqual({ to: 'q1', leave: false })
})

test('another chat\'s card, or two open questions in the chat, take nothing from the box', () => {
  expect(route('2', {}, { kind: 'message', chat: 'b', empty: true }, open)).toBeNull()
  expect(route('2', {}, { kind: 'message', chat: 'a', empty: true }, [...open, { id: 'q2', chat: 'a' }])).toBeNull()
  // a card shown twice (one question, two places) is still one
  expect(route('2', {}, { kind: 'message', chat: 'a', empty: true }, [...open, ...open])).toEqual({ to: 'q1', leave: false })
})

test('Esc in the empty box leaves it for the card; with words in it, or a reply to drop, it is the box\'s own', () => {
  expect(route('Escape', {}, { kind: 'message', chat: 'a', empty: true }, open)).toEqual({ to: 'q1', leave: true })
  expect(route('Escape', {}, { kind: 'message', chat: 'a', empty: false }, open)).toBeNull()
  expect(route('Escape', {}, { kind: 'message', chat: 'a', empty: true, holds: true }, open)).toBeNull()
})

test('on a card: its keys go to it, Esc stays the card\'s own dismiss, a button keeps Enter and Space', () => {
  expect(route('1', {}, { kind: 'card', id: 'q1' }, open)).toEqual({ to: 'q1', leave: false })
  expect(route('Escape', {}, { kind: 'card', id: 'q1' }, open)).toBeNull()
  // an option's own button too: its focused choice is the one Enter presses, never the cursor's
  expect(route('Enter', {}, { kind: 'card', id: 'q1', control: true }, open)).toBeNull()
  expect(route(' ', {}, { kind: 'message', chat: 'a', empty: true }, open)).toEqual({ to: 'q1', leave: false })
  expect(route('1', {}, { kind: 'card', id: 'q1', control: true }, open)).toEqual({ to: 'q1', leave: false })
})

test('modifier keys and other fields are left alone', () => {
  expect(route('1', { meta: true }, { kind: 'message', chat: 'a', empty: true }, open)).toBeNull()
  expect(route('1', { ctrl: true }, { kind: 'card', id: 'q1' }, open)).toBeNull()
  expect(route('1', {}, { kind: 'field' }, open)).toBeNull()
  expect(route('1', {}, { kind: 'none' }, open)).toBeNull()
})

test('Shift+Enter (the box\'s new line), a held Enter and a file attached are never taken from the box', () => {
  const box = { kind: 'message' as const, chat: 'a', empty: true }
  expect(route('Enter', { shift: true }, box, open)).toBeNull()
  expect(route('Enter', { repeat: true }, box, open)).toBeNull()
  expect(route('ArrowDown', { repeat: true }, box, open)).toEqual({ to: 'q1', leave: false })
  expect(route('Enter', {}, { ...box, attached: true }, open)).toBeNull()
  expect(route('1', {}, { ...box, attached: true }, open)).toBeNull()
})
