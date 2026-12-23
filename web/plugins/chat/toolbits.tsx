// What an opened tools row shows under a call: an edit's diff and a command's output in a box (Show all for a long
// one). The rows come from core/tool-view.js, as the window's chat draws them.
import clsx from 'clsx'
import { useState } from 'react'
import * as TV from '@core/tool-view.js'
import { WORDS } from './rows.tsx'

const { outputBox } = TV as unknown as { outputBox: (text: string, shown?: number) => { rows: string[]; rest: string[]; more: number } }

const BOX = 'mt-px mb-[3px] ml-0.5 overflow-hidden rounded-[7px] bg-well font-mono text-[0.71875rem]/[1.45] shadow-[inset_0_0_0_1px_var(--line)]'

/** an edit's diff: removed rows red, added green, the rows around them calm; rows left out are counted */
export function DiffBox({ diff }: { diff: { rows: string[]; more: number; file?: string } }) {
  return (
    <div data-diff className={BOX}>
      <div className="max-h-72 overflow-auto py-1">
        <div className="w-max min-w-full">
          {diff.rows.map((r, i) => {
            const k = r[0]
            if (k === '@') return <div key={i} className="px-2 text-fg3">{r.length > 1 ? r.slice(1) : '⋯'}</div>
            return (
              <div key={i} data-row={k === '+' ? 'add' : k === '-' ? 'del' : 'keep'} className={clsx('flex whitespace-pre px-2', k === '+' && 'bg-add', k === '-' && 'bg-del', k === ' ' && 'text-fg3')}>
                <span aria-hidden className="w-3 shrink-0 select-none text-fg3">{k === ' ' ? '' : k}</span>
                <span>{r.slice(1) || ' '}</span>
              </div>
            )
          })}
        </div>
      </div>
      {diff.more ? <div className="px-2 pb-1 text-fg3">… {diff.more} more rows</div> : null}
    </div>
  )
}

/** a command's output: its first rows, then Show all N more lines */
/** what the agent thought, in words that wrap, scrolling past a few rows */
export function ThinkBox({ text }: { text: string }) {
  return <div data-think className="mt-px mb-[3px] ml-0.5 max-h-60 overflow-auto rounded-[7px] bg-well px-2 py-1 whitespace-pre-wrap break-words text-fg3 italic shadow-[inset_0_0_0_1px_var(--line)]">{text}</div>
}

export function OutputBox({ text }: { text: string }) {
  const [all, setAll] = useState(false)
  const o = outputBox(text)
  const rows = all ? [...o.rows, ...o.rest] : o.rows
  return (
    <div data-output className={clsx(BOX, 'text-fg3')}>
      <div className={clsx('overflow-auto px-2 py-1', all && 'max-h-80')}>
        <div className="w-max min-w-full whitespace-pre">
          {rows.map((l, i) => <div key={i}>{l || ' '}</div>)}
        </div>
      </div>
      {o.more ? (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="flex w-full cursor-pointer px-2 py-1 text-left text-fg2 shadow-[inset_0_1px_0_var(--line)] hover:bg-hover phone:py-1.5">
          {all ? WORDS.showLess : `Show all ${o.more + o.rows.length} lines`}
        </button>
      ) : null}
    </div>
  )
}
