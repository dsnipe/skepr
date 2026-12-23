/** The service worker, beside the page under whatever path the app is served on (/skepr/), its scope that folder.
 *  Same-origin, so its fetch carries the login cookie of a gate in front (GitHub #494). */
export function registerWorker() {
  const base = new URL('./', document.baseURI)
  return navigator.serviceWorker.register(new URL('sw.js', base), { scope: base.pathname })
}

/** The worker of the address before the rename (/shepherdr/), on a browser that used it: it goes once this one gets the
 *  alerts, or each would come twice, the old one opening an address that is gone. */
export async function dropOldWorker() {
  const here = new URL('./', document.baseURI).pathname
  for (const reg of await navigator.serviceWorker.getRegistrations()) {
    const at = new URL(reg.scope).pathname
    if (at === '/shepherdr/' && at !== here) await reg.unregister()
  }
}
