// Turn local destinations into buttons before the browser can navigate relative to Skepr.
// Markdown sanitization is still in charge of all markup, including ordinary links.
import { namedPath, readLink } from '@core/file-links.js'
import { copyText } from '@client/copy.ts'

export type FileSource = { machine?: string; folder?: string }
const PREFIX = '#skepr-file='

export function linkHref(href: string): string {
  // The mention renderer consumes these before the ordinary link handling.
  if (/^#(?:space|task|session)=/.test(href)) return href
  const link = readLink(href)
  if (link?.kind === 'web') return link.url
  if (link?.kind === 'file') return PREFIX + encodeURIComponent(link.path)
  return ''
}

export function fileButtons(root: HTMLElement) {
  for (const a of root.querySelectorAll<HTMLAnchorElement>(`a[href^="${PREFIX}"]`)) {
    const path = decodeURIComponent(a.getAttribute('href')!.slice(PREFIX.length))
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('data-file-link', path)
    button.className = 'inline text-focus font-medium underline underline-offset-2 cursor-pointer text-left wrap-anywhere'
    button.append(...a.childNodes)
    a.replaceWith(button)
  }
}

export function showFileLink(path: string, source: FileSource) {
  const shown = namedPath(path, source.folder)
  const dialog = document.createElement('dialog')
  dialog.className = 'fixed inset-0 m-auto w-[calc(100%-32px)] max-w-[420px] rounded-box bg-bg p-5 text-fg shadow-dialog backdrop:bg-black/35'
  dialog.setAttribute('aria-label', 'File link')
  const line = document.createElement('p')
  line.className = 'break-words text-sm/6'
  line.textContent = `This file is on ${source.machine || 'the agent’s computer'}. ${shown}`
  const actions = document.createElement('div')
  actions.className = 'mt-4 flex justify-end gap-2'
  const close = document.createElement('button')
  close.type = 'button'
  close.className = 'rounded-full px-3 py-2 text-fg2 hover:bg-hover'
  close.textContent = 'Close'
  close.onclick = () => dialog.close()
  const copy = document.createElement('button')
  copy.type = 'button'
  copy.className = 'rounded-full bg-accent px-3 py-2 font-medium text-white hover:opacity-90'
  copy.textContent = 'Copy path'
  copy.onclick = async () => {
    if (await copyText(shown, copy)) {
      copy.textContent = 'Copied'
    } else {
      // The manual-copy box lives on the body. Close the modal so that box can take focus.
      dialog.close()
      const area = document.querySelector<HTMLTextAreaElement>('[data-copy-manual] textarea')
      area?.focus()
      area?.select()
    }
  }
  actions.append(close, copy)
  dialog.append(line, actions)
  dialog.addEventListener('keydown', (e) => e.stopPropagation())
  dialog.addEventListener('close', () => dialog.remove(), { once: true })
  document.body.append(dialog)
  dialog.showModal()
}
