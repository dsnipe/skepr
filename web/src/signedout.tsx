// Signed out of Cloudflare Access (docs/web.md, Cloudflare): an ended session turns the app's requests into the login
// page. Sent with X-Requested-With, Access answers 401 instead, and the screen says to reload, which signs in again.
import { useSyncExternalStore } from 'react'

let out = false
const listeners = new Set<() => void>()
const set = () => { if (!out) { out = true; for (const f of listeners) f() } }
export const useSignedOut = () => useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f) }, () => out)

/** fetch for the app's own API: marked as the app's, and a 401 means the sign-in ended */
export function watching(f: typeof fetch, ended: () => void = set): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input !== 'string' || !input.startsWith('api/')) return f(input, init)
    const headers = new Headers(init?.headers)
    headers.set('x-requested-with', 'XMLHttpRequest')
    const r = await f(input, { ...init, headers })
    if (r.status === 401) ended()
    return r
  }) as typeof fetch
}
export const watchSignIn = () => { window.fetch = watching(window.fetch.bind(window)) }

export function SignedOut() {
  return useSignedOut() ? (
    <div role="alert" className="fixed inset-x-0 top-0 z-[100] flex flex-wrap items-center justify-center gap-3 bg-menu px-4 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 text-sm shadow-lg">
      <span>Signed out of Cloudflare.</span>
      <button type="button" className="rounded-full bg-accent px-3 py-1 text-bg" onClick={() => location.reload()}>Reload</button>
    </div>
  ) : null
}
