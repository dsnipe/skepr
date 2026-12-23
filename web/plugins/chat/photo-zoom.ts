// The photo viewer's zoom by keys and buttons, as the window's viewer (mods/chat-image): + and - step, 0 fits, 1 is the
// picture's actual size. A zoom is relative to the fitted picture: 1 is fit.
export const MAX_ZOOM = 5
export const STEP = 1.25

export type ZoomKey = 'in' | 'out' | 'fit' | 'actual'

/** what a key press asks of the zoom; with Ctrl, Cmd or Alt it is the browser's own (page zoom) */
export function zoomKey(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): ZoomKey | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null
  if (e.key === '+' || e.key === '=') return 'in'
  if (e.key === '-' || e.key === '_') return 'out'
  if (e.key === '0') return 'fit'
  if (e.key === '1') return 'actual'
  return null
}

/** the zoom after it: between fit and MAX_ZOOM; `actual` is the zoom at which one pixel of the picture is one of the page */
export function zoomTarget(k: ZoomKey, s: number, actual: number): number {
  const to = k === 'in' ? s * STEP : k === 'out' ? s / STEP : k === 'actual' ? actual : 1
  const next = Math.min(MAX_ZOOM, Math.max(1, to))
  return next < 1.01 ? 1 : next
}
