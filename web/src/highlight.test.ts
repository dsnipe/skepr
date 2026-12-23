import { expect, test } from 'bun:test'
import { languageNamed } from './highlight.ts'

const h = { getLanguage: (l: string) => (['typescript', 'bash', 'python', 'json'].includes(l) ? {} : undefined) } as any

test('a fenced block names its language by an alias too', () => {
  expect(languageNamed('typescript', h)).toBe('typescript')
  expect(languageNamed('TS', h)).toBe('typescript')
  expect(languageNamed('sh', h)).toBe('bash')
  expect(languageNamed('py', h)).toBe('python')
  expect(languageNamed('mermaid', h)).toBeNull()
  expect(languageNamed('nonsense', h)).toBeNull()
})
