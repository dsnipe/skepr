import { expect, test } from 'bun:test'
import { watching } from './signedout.tsx'

test('the app\'s own requests are marked, and a 401 says the sign-in ended', async () => {
  const seen: (string | null)[] = []
  let ended = 0, status = 200
  const f = watching((async (_: unknown, init?: RequestInit) => { seen.push(new Headers(init?.headers).get('x-requested-with')); return new Response('', { status }) }) as typeof fetch, () => ended++)
  await f('api/me')
  status = 401
  await f('api/action', { method: 'POST', headers: { 'x-shepherdr': '1' } })
  await f('https://elsewhere.example/x')
  expect(seen).toEqual(['XMLHttpRequest', 'XMLHttpRequest', null])
  expect(ended).toBe(1)
})
