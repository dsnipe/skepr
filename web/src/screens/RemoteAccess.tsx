// Settings › Phone & web's Reach it through, confirmed: what stops being served, and for Cloudflare its four values and the
// person's word that Access is on. Its words: core/settings.js REMOTE. The service checks all of it again.
import { useState, useSyncExternalStore } from 'react'
import * as STc from '@core/settings.js'
import type { SettingRow } from '@shared/types.ts'
import { act } from '../kernel.ts'
import { Dialog } from '../rowmenu.tsx'
import { Primary } from '../ui.tsx'

const REMOTE = (STc as any).REMOTE as {
  ask: (mode: string) => string; stops: (from: string, to: string, host: string) => string; modes: [string, string][]
  warning: string; fields: [string, string, string][]; confirm: string; confirmLabel: string; verb: string
}
type Now = NonNullable<SettingRow['remote']>

/** the mode picked and what is kept now, until applied or cancelled */
let picked: { to: string; now: Now } | null = null
const listeners = new Set<() => void>()
const put = (p: typeof picked) => { picked = p; for (const f of listeners) f() }
export const askRemote = (word: string, now: Now) => {
  const to = REMOTE.modes.find(([, w]) => w === word)?.[0]
  // Cloudflare again: to change its values
  if (to && (to !== now.mode || to === 'cloudflare')) put({ to, now })
}

export function RemoteAccessDialog() {
  const p = useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f) }, () => picked)
  return p ? <RemoteAccess {...p} /> : null
}

const box = 'w-full min-w-0 rounded-row bg-well px-3 py-2 text-sm outline-none'

function RemoteAccess({ to, now }: { to: string; now: Now }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [values, setValues] = useState<Record<string, string>>({ host: now.host, team: now.team, aud: now.aud, email: now.email, confirm: '' })
  const cf = to === 'cloudflare'
  const field = (key: string, label: string, placeholder: string) => (
    <label key={key} className="flex flex-col gap-1 text-sm">
      <span className="text-fg2">{label}</span>
      <input className={box} value={values[key]} placeholder={placeholder} autoCapitalize="off" autoCorrect="off" spellCheck={false}
        onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))} />
    </label>
  )
  const go = async () => {
    setBusy(true)
    const r = (await act({ type: 'remote-access', mode: to, ...(cf ? values : {}) } as never).catch((e: Error) => ({ ok: false, error: e.message }))) as { ok?: boolean; error?: string }
    setBusy(false)
    if (r?.ok === false) return setError(r.error || 'It could not be changed.')
    put(null)
  }
  const stops = REMOTE.stops(now.mode, to, now.host)
  return (
    <Dialog title={REMOTE.ask(to)} onCancel={() => put(null)} safe
      buttons={<Primary disabled={busy || (cf && values.confirm.trim() !== REMOTE.confirm)} onClick={() => void go()}>{REMOTE.verb}</Primary>}>
      <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto">
        {stops ? <p className="text-sm/6 text-pretty text-fg2">{stops}</p> : null}
        {cf ? <>
          <p className="text-sm/6 text-pretty text-need-fg">{REMOTE.warning}</p>
          {REMOTE.fields.map(([key, label, placeholder]) => field(key, label, placeholder))}
          {field('confirm', REMOTE.confirmLabel, REMOTE.confirm)}
        </> : null}
        {error ? <p role="alert" className="text-sm/6 text-pretty text-need-fg">{error}</p> : null}
      </div>
    </Dialog>
  )
}
