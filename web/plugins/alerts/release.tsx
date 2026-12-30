// A new release is out (SF-305): the window's card (mods/toasts) in the web app, above the toasts in the same place.
// The words are core/release.js's, sent ready in the snapshot; what is new is text from the network, so it is only ever
// drawn as text.
import { useState } from 'react'
import { copyText } from '@client/copy.ts'
import { Ghost, Primary } from '@client/ui.tsx'
import type { ReleaseCard } from '@shared/types.ts'
import * as R from '@core/release.js'

const W = R as { UPDATE: string; LATER: string; CLOSE: string; COPY: string; BY_HAND: string }
export type Press = (what: 'update' | 'later' | 'close', version: string) => void

export function ReleaseCardView({ card, press, busy, error }: { card: ReleaseCard; press: Press; busy?: boolean; error?: string }) {
  const [copied, setCopied] = useState(false)
  const dot = card.kind === 'failed' ? 'bg-need' : 'bg-accent'
  return (
    <div role="status" aria-label={card.title} className="flex flex-col gap-1.5 px-3 py-2.5">
      <div className="flex items-start gap-2.5">
        <span aria-hidden className={`mt-[5px] size-2 shrink-0 rounded-full ${dot}`} />
        <p className="min-w-0 flex-1 font-semibold text-fg">{card.title}</p>
      </div>
      <div className="flex flex-col gap-1.5 pl-[18px]">
        {card.lines.length ? (
          <div className="max-h-40 overflow-y-auto text-[0.8125rem]/[18px] whitespace-pre-wrap text-fg2 [overflow-wrap:anywhere]">
            {card.lines.join('\n')}
          </div>
        ) : null}
        {card.more ? <p className="text-[0.8125rem]/[18px] text-fg3 [overflow-wrap:anywhere]">{card.more}</p> : null}
        {error ? <p className="text-[0.8125rem]/[18px] text-need [overflow-wrap:anywhere]">{error}</p> : null}
        {card.kind === 'new' ? (
          <div className="flex gap-2 pt-0.5">
            <Primary disabled={busy} onClick={() => press('update', card.version)}>{W.UPDATE}</Primary>
            <Primary soft disabled={busy} onClick={() => press('later', card.version)}>{W.LATER}</Primary>
          </div>
        ) : card.kind === 'running' ? null : (
          <div className="flex gap-2 pt-0.5">
            {card.kind === 'failed' ? <Ghost onClick={() => void copyText(card.command ?? W.BY_HAND).then(setCopied)}>{copied ? 'Copied' : W.COPY}</Ghost> : null}
            <Ghost disabled={busy} onClick={() => press('close', card.version)}>{W.CLOSE}</Ghost>
          </div>
        )}
      </div>
    </div>
  )
}
