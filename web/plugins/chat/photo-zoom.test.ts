import { describe, expect, test } from 'bun:test'
import { MAX_ZOOM, STEP, zoomKey, zoomTarget } from './photo-zoom.ts'

const press = (key: string, mods: object = {}) => zoomKey({ key, ctrlKey: false, metaKey: false, altKey: false, ...mods })

describe('the photo viewer\'s zoom', () => {
  test('its keys', () => {
    expect(['+', '=', '-', '_', '0', '1'].map((k) => press(k))).toEqual(['in', 'in', 'out', 'out', 'fit', 'actual'])
    expect(press('a')).toBeNull()
    expect(press('ArrowLeft')).toBeNull()
  })
  test('the browser keeps its own page zoom', () => {
    for (const m of ['ctrlKey', 'metaKey', 'altKey']) for (const k of ['+', '-', '0']) expect(press(k, { [m]: true })).toBeNull()
  })
  test('steps in and out, never past fit or the most', () => {
    expect(zoomTarget('in', 1, 3)).toBe(STEP)
    expect(zoomTarget('out', STEP, 3)).toBe(1)
    expect(zoomTarget('out', 1, 3)).toBe(1)
    expect(zoomTarget('in', MAX_ZOOM, 3)).toBe(MAX_ZOOM)
  })
  test('0 fits; 1 is actual size, within the limits', () => {
    expect(zoomTarget('fit', 4, 3)).toBe(1)
    expect(zoomTarget('actual', 1, 3)).toBe(3)
    expect(zoomTarget('actual', 1, 20)).toBe(MAX_ZOOM)
    expect(zoomTarget('actual', 2, 1)).toBe(1)
  })
})
