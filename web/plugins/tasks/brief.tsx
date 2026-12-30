// An open task's Brief tab (SF-292): the brief as written, drawn as a reply is (markdown, to select and copy), and
// under it the quiet lines the window shows (core/task-brief.js). Read when it shows, by itself: no list carries briefs.
import { useEffect, useState } from 'react'
import { act, getState, openArtifact } from '@client/kernel.ts'
import { Markdown } from '../chat/markdown.tsx'
import { briefView, NO_BRIEF } from '@core/task-brief.js'
import { machineName, type Task } from '@shared/types.ts'

/** how often it is read again while it shows (a herdr-task show) */
const EVERY = 15000

type Fact = { key: string; text: string; url?: string; artifact?: string }

export function BriefText({ text, task }: { text: string; task: Task }) {
  return <Markdown text={text} source={{
    machine: machineName(getState().snap?.machines, task.on),
    folder: task.worktreeFolder ?? task.taskFolder,
  }} />
}

export function BriefView({ task }: { task: Task; chatKey?: string }) {
  const [shown, setShown] = useState<object | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setShown(null); setError(null)
    let gone = false, busy = false
    const read = () => {
      if (busy) return
      busy = true
      act({ type: 'brief', task: task.id })
        .then((x) => { if (!gone) { setShown((x as { shown: object }).shown); setError(null) } })
        // a read that failed keeps what was read before
        .catch((e) => { if (!gone) setError(String(e?.message ?? e)) })
        .finally(() => { busy = false })
    }
    read()
    const timer = setInterval(read, EVERY)
    return () => { gone = true; clearInterval(timer) }
  }, [task.id])

  if (!shown) return <p data-task-brief className="px-6 pt-10 text-center text-[0.8125rem] text-fg3 phone:text-[0.9375rem]">{error ?? 'Reading the brief…'}</p>
  const v = briefView(shown) as { brief: string; changed: string | null; facts: Fact[] }
  return (
    <div data-task-brief className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-4 py-4">
      <div className="mx-auto flex w-full max-w-190 flex-col gap-4 select-text">
        {v.changed ? <p data-brief-changed className="text-[0.8125rem] text-fg2">{v.changed}</p> : null}
        {v.brief ? <BriefText text={v.brief} task={task} /> : <p data-brief-none className="text-fg3">{NO_BRIEF}</p>}
        <ul className="flex flex-col gap-1 border-t border-line pt-3 text-[0.8125rem] text-fg2 phone:text-[0.875rem]">
          {v.facts.map((f) => (
            <li key={f.key} data-brief-fact={f.key} className="break-words">
              {f.url ? <a href={f.url} target="_blank" rel="noreferrer" className="font-medium text-focus hover:underline">{f.text}</a>
                : f.artifact ? <button type="button" onClick={() => openArtifact(f.artifact!)} className="text-left font-medium text-focus hover:underline">{f.text}</button>
                : f.text}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
