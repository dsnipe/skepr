import { expect, test } from 'bun:test'
import { linkHref } from './file-links.ts'

test('local destinations survive the sanitizer as non-navigating fragments', () => {
  expect(linkHref('/repo/site/index.html')).toBe('#skepr-file=%2Frepo%2Fsite%2Findex.html')
  expect(linkHref('file:///repo/a%20b.md:12')).toBe('#skepr-file=%2Frepo%2Fa%20b.md')
  expect(linkHref('notes.md#L12')).toBe('#skepr-file=notes.md')
})

test('web URLs and Skepr mentions retain their destinations; other schemes do not', () => {
  expect(linkHref('https://example.com/a')).toBe('https://example.com/a')
  expect(linkHref('#task=task-1')).toBe('#task=task-1')
  for (const url of ['javascript:alert(1)', 'file://elsewhere/a', 'mailto:a@example.com', '//example.com/a']) expect(linkHref(url)).toBe('')
})
