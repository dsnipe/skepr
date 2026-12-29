// The new-task form (SF-67), as the window's (mods/task-new), from Tasks and the Plan: title, an optional brief, where
// (project and folder, from the lists herdr-task keeps on every machine), priority, after, goal and
// Next or For later; or send it to the folder's Assistant to write the brief and add it. A dialog; on a phone, the whole
// screen. The rules are lib/task-new.js's.
import clsx from 'clsx'
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { act, placeOf, setUI, useSnap, useUI } from '@client/kernel.ts'
import { field, Ghost, ic, Primary, XIcon } from '@client/ui.tsx'
import { useMotion } from '@client/motion.ts'
import { addArgs, assistantMessage, choices, chosen, folderKey, goalNames, openTasks, preset, spaceFor, splitAfter, whenWords } from '../../../lib/task-new.js'
import type { Snapshot } from '@shared/types.ts'

export type Preset = { key?: string; machine?: string | null; folder?: string | null }
type Ask = { preset: Preset; later: boolean; at: number }
export type Added = { machine: string | null; folder: string; ref: string | null; later: boolean; at: number }

type Store<T> = { get: () => T; set: (v: T) => void; use: () => T }
function store<T>(initial: T): Store<T> {
  let value = initial
  const listeners = new Set<() => void>()
  const get = () => value
  const subscribe = (l: () => void) => { listeners.add(l); return () => void listeners.delete(l) }
  return { get, set: (v) => { value = v; listeners.forEach((l) => l()) }, use: () => useSyncExternalStore(subscribe, get) }
}
const form = store<Ask | null>(null)
const added = store<Added | null>(null)

export const openNewTask = (p: Preset = {}, later = false) => form.set({ preset: p, later, at: Date.now() })
/** the task the form added last, shown selected */
export const useAdded = added.use
export const isAdded = (a: Added | null, machine: string | null, folder: string | null | undefined, ref: string) =>
  !!a && a.ref === ref && a.folder === folder && a.machine === machine
export const dismissAdded = () => added.set(null)

type Folder = { key: string; machine: string | null; folder: string; label: string; name: string; space: string | null; list: unknown }
type Project = { key: string; label: string; colour: string | null; folders: Folder[] }
type Space = { id: string; name: string; folder: string; machine: string | null; active: boolean; chat: string }

const PRIORITY_WORDS = [['', 'None'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['urgent', 'Urgent']] as const

function Segments({ label, options, value, onPick }: { label: string; options: readonly (readonly [string, string])[]; value: string; onPick: (v: string) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex w-fit max-w-full flex-wrap gap-0.5 rounded-row bg-bubble p-0.5">
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onPick(v)}
          className="press-dim h-7 rounded-[6px] px-2.5 text-[0.8125rem] text-fg2 aria-checked:bg-bg aria-checked:font-medium aria-checked:text-fg coarse:h-9 phone:h-10 phone:text-[0.875rem]">
          {text}
        </button>
      ))}
    </div>
  )
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex gap-3 phone:flex-col phone:gap-1.5">
      <span className="w-18 shrink-0 pt-1.5 text-[0.75rem] text-fg3 phone:pt-0">{name}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">{children}</div>
    </div>
  )
}

const input = clsx(field, 'h-9 w-full rounded-row bg-bg px-2.5 text-[0.875rem] text-fg phone:h-11 phone:text-base')
const select = clsx(field, 'h-9 max-w-full min-w-0 rounded-row bg-bg px-2 text-[0.8125rem] text-fg phone:h-11 phone:text-base')

export type Read = { lists: Record<string, unknown>[] | null; error: string }
type Send = (a: never) => Promise<unknown>
export type Submit = { assist: boolean; machine: string | null; chat: string; fields: Parameters<typeof addArgs>[0] }

/** Add, or send to the Assistant; a refusal throws its words. 'partly': added, yet its queueing was refused. */
export async function submitTask({ assist, machine, chat, fields }: Submit, send: Send): Promise<{ kind: 'sent' } | { kind: 'added'; ref: string | null } | { kind: 'partly'; ref: string; error: string }> {
  if (assist) {
    const r = (await send({ type: 'send', chat, text: assistantMessage(fields), cid: `new-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` } as never)) as { ok?: boolean; error?: string }
    if (r?.ok === false) throw new Error(r.error || "It didn't go through: open the Assistant's chat.")
    return { kind: 'sent' }
  }
  const r = (await send({ type: 'task-add', ...fields, machine } as never)) as { ok?: boolean; error?: string; ref?: string | null }
  if (r.ok === false && !r.ref) throw new Error(r.error || 'herdr-task refused it.')
  return r.ok === false ? { kind: 'partly', ref: r.ref!, error: r.error ?? '' } : { kind: 'added', ref: r.ref ?? null }
}

/** every goal and row that needs the folders herdr-task knows, read once per form */
function useLists() {
  const [read, setRead] = useState<Read>({ lists: null, error: '' })
  useEffect(() => {
    let live = true
    void act({ type: 'task-lists' }).then(
      (r) => { const x = r as { lists?: Record<string, unknown>[]; error?: string | null }; if (live) setRead({ lists: x.lists ?? [], error: x.error ?? '' }) },
      (e: Error) => { if (live) setRead({ lists: [], error: e.message }) },
    )
    return () => { live = false }
  }, [])
  return read
}

export function NewTaskForm({ ask: opened, snap, phone, placeId, read }: { ask: Ask; snap: Snapshot; phone: boolean; placeId: string; read: Read }) {
  const { lists, error: readError } = read
  const [title, setTitle] = useState('')
  const [brief, setBrief] = useState('')
  const [priority, setPriority] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [typed, setTyped] = useState('')
  const [goal, setGoal] = useState('')
  const [later, setLater] = useState(opened.later)
  const [assist, setAssist] = useState(false)
  const [pick, setPick] = useState<{ key: string; folder: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  /** "sent", or the ref of one added though it couldn't be queued: no second Add */
  const [done, setDone] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useMotion(box, phone ? 'sheet' : 'dialog')
  const close = () => form.set(null)
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      close()
    }
    addEventListener('keydown', on, true)
    return () => { removeEventListener('keydown', on, true); if (opener?.isConnected) opener.focus({ preventScroll: true }) }
  }, [])

  const here = placeOf(snap, placeId)
  const spaces: Space[] = snap.places.filter((p) => p.folder).map((p) => ({ id: p.id, name: p.name, folder: p.folder!, chat: p.chat,
    machine: p.machine === snap.host ? null : p.machine, active: p.id === here.id }))
  const front = spaces.find((s) => s.active) ?? null
  const extra = opened.preset.folder ? { machine: opened.preset.machine ?? null, folder: opened.preset.folder } : front
  const gone = new Set(spaces.filter((s) => snap.places.find((p) => p.id === s.id)?.gone).map((s) => folderKey(s) as string))
  const projects = (lists ? choices(lists, { spaces, text: snap.projects ?? '', dark: document.documentElement.dataset.theme === 'dark', extra, asked: opened.preset.key, gone, front }) : []) as Project[]
  const at = (chosen(projects, pick) ? pick : preset(projects, opened.preset, front, gone)) as { key: string; folder: string } | null
  const project = projects.find((p) => p.key === at?.key) ?? null
  const folder = chosen(projects, at) as Folder | null
  const space = folder ? (spaceFor(spaces, folder) as Space | null) : null
  const list = folder?.list
  const after = [...new Set([...picked, ...splitAfter(typed)])]
  const open = openTasks(list) as { ref: string; title: string }[]
  const goals = goalNames(list) as string[]
  const will = !later && !assist && list ? (whenWords(lists ?? [], list, { after, priority }) as string) : ''
  const choose = (next: { key: string; folder: string }) => { setPick(next); setPicked([]) }

  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    if (busy || done) return
    if (!title.trim()) return setError('Give it a title.')
    if (!folder) return setError(lists ? 'Choose a project to add it to.' : 'Still reading the task lists.')
    if (assist && !space) return setError('No Assistant in that folder.')
    setBusy(true)
    setError('')
    const fields = { folder: folder.folder, space: folder.space, title, brief, priority, after, goal, later }
    try {
      const out = await submitTask({ assist, machine: folder.machine, chat: space?.chat ?? '', fields }, act as Send)
      if (out.kind === 'sent') setDone('sent')
      else {
        added.set({ machine: folder.machine, folder: folder.folder, ref: out.ref, later, at: Date.now() })
        // a Next one is shown in its project's view (no Tasks project view on a phone)
        if (!later && !phone && project) setUI({ taskScope: project.key, side: 'tasks', sideShut: false, cur: 0 })
        if (out.kind === 'partly') { setDone(out.ref); setError(out.error) } else close()
      }
    } catch (err) {
      setError((err as Error).message)
    }
    setBusy(false)
  }

  const where = !folder && lists && projects.length ? (
    // the project asked for has no folder read: never another project's, the person picks
    <>
      <select aria-label="Project" data-new="project" value="" className={clsx(select, 'w-fit')}
        onChange={(e) => { const p = projects.find((x) => x.key === e.target.value); if (p) choose({ key: p.key, folder: p.folders[0].key }) }}>
        <option value="">Choose a project…</option>
        {projects.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
      </select>
      <span data-where className="text-[0.75rem] text-fg3">That project's folders aren't read (its machine may be off).</span>
    </>
  ) : !folder ? (
    <span className="pt-1.5 text-[0.8125rem] text-fg3">{lists ? readError || 'No folder with a task list yet.' : 'Reading the task lists…'}</span>
  ) : (
    <>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Project" data-new="project" value={project!.key} className={select}
          onChange={(e) => { const p = projects.find((x) => x.key === e.target.value)!; choose({ key: p.key, folder: p.folders[0].key }) }}>
          {projects.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
        {project!.folders.length > 1 ? (
          <select aria-label="Folder" data-new="folder" value={folder.key} className={select} onChange={(e) => choose({ key: project!.key, folder: e.target.value })}>
            {project!.folders.map((f) => <option key={f.key} value={f.key}>{f.label}{f.machine ? ` · on ${f.machine}` : ''}</option>)}
          </select>
        ) : null}
      </div>
      <span data-where className="truncate text-[0.75rem] text-fg3">{folder.folder}{folder.machine ? ` on ${folder.machine}` : ''}</span>
    </>
  )

  return (
    <div className="absolute inset-0 z-30 flex items-start justify-center bg-black/35 px-6 py-[5dvh] phone:p-0" onClick={(e) => e.target === e.currentTarget && close()}>
      <div ref={box} data-new-task role="dialog" aria-modal="true" aria-label="New task"
        className="flex max-h-full w-full max-w-[560px] flex-col rounded-box bg-bg shadow-dialog phone:h-full phone:max-w-none phone:rounded-none">
        <div className="flex shrink-0 items-center gap-3 px-5 pt-4 pb-2 phone:pt-[calc(env(safe-area-inset-top)+12px)]">
          <h2 className="min-w-0 flex-1 font-semibold">New task</h2>
          <button type="button" aria-label="Close" onClick={close} className="-mr-1.5 grid size-7 shrink-0 place-items-center rounded-full text-fg3 hover:bg-hover hover:text-fg phone:size-11">
            <XIcon className={ic} />
          </button>
        </div>
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 pb-3">
            <input data-new="title" aria-label="Title" autoFocus required maxLength={500} value={title} placeholder="What should be done" className={input}
              onChange={(e) => { setTitle(e.target.value); setError('') }} />
            <textarea data-new="brief" aria-label="Brief" value={brief} rows={3} placeholder="Brief (optional): what the worker needs to know"
              className={clsx(field, 'field-sizing-content max-h-52 min-h-20 w-full shrink-0 resize-none rounded-row bg-bg px-2.5 py-2 text-[0.875rem] text-fg phone:text-base')}
              onChange={(e) => setBrief(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit() } }} />
            <Row name="Where">{where}</Row>
            <Row name="Priority"><Segments label="Priority" options={PRIORITY_WORDS} value={priority} onPick={setPriority} /></Row>
            <Row name="After">
              <div className="flex flex-wrap items-center gap-1.5">
                {picked.map((ref) => (
                  <button key={ref} type="button" data-chip={ref} aria-label={`Don't wait for ${ref}`} onClick={() => setPicked(picked.filter((x) => x !== ref))}
                    className="press-dim flex h-8 items-center gap-1 rounded-row bg-sel px-2 text-[0.75rem] phone:h-10">
                    {ref}<XIcon aria-hidden className="size-3 text-fg3" />
                  </button>
                ))}
                {open.length ? (
                  <select aria-label="Pick a task it comes after" data-new="after-pick" value="" className={clsx(select, 'w-36')}
                    onChange={(e) => { if (e.target.value && !picked.includes(e.target.value)) setPicked([...picked, e.target.value]) }}>
                    <option value="">Pick a task…</option>
                    {open.map((t) => <option key={t.ref} value={t.ref}>{t.ref} · {t.title}</option>)}
                  </select>
                ) : null}
                <input data-new="after" aria-label="After, by id" value={typed} placeholder="or an id, like WEB-2" className={clsx(input, 'min-w-36 flex-1')}
                  onChange={(e) => setTyped(e.target.value)} />
              </div>
            </Row>
            <Row name="Goal">
              <input data-new="goal" aria-label="Goal" maxLength={200} list="new-goals" value={goal} placeholder="A short name (optional)" className={input} onChange={(e) => setGoal(e.target.value)} />
              <datalist id="new-goals">{goals.map((g) => <option key={g} value={g} />)}</datalist>
            </Row>
            <Row name="When">
              <Segments label="When" options={[['', 'Next'], ['later', 'For later']]} value={later ? 'later' : ''} onPick={(v) => setLater(!!v)} />
              <span data-will className="min-h-4 text-[0.75rem] text-fg3">{will}</span>
            </Row>
            <label className="flex min-h-8 items-center gap-2 text-[0.875rem] phone:min-h-11">
              <input type="checkbox" data-new="ask" checked={assist} disabled={!!folder && !space && !assist} onChange={(e) => { setAssist(e.target.checked); setError('') }} className="size-4 accent-(--fg)" />
              Ask the Assistant to write the brief
              {folder && !space ? <span className="text-[0.75rem] text-fg3">No Assistant there</span> : null}
            </label>
            {error ? <p role="alert" className="text-[0.8125rem] text-need-fg [overflow-wrap:anywhere]">{error}</p> : null}
          </div>
          <div className="flex shrink-0 items-center gap-2 border-t border-line px-5 py-3 phone:pb-[max(env(safe-area-inset-bottom),--spacing(3))]">
            <span role="status" className="min-w-0 flex-1 truncate text-[0.75rem] text-fg3">{done === 'sent' ? 'Sent to the Assistant' : busy ? (assist ? 'Sending…' : 'Adding…') : ''}</span>
            <Ghost className="h-[34px] text-sm! phone:h-11 phone:text-base!" type="button" onClick={close}>{done ? 'Close' : 'Cancel'}</Ghost>
            {done ? null : <Primary type="submit" disabled={busy}>{assist ? 'Send' : 'Add'}</Primary>}
          </div>
        </form>
      </div>
    </div>
  )
}

function Opened({ ask }: { ask: Ask }) {
  const snap = useSnap()!
  const phone = useUI((u) => u.device === 'phone')
  const placeId = useUI((u) => u.place)
  return <NewTaskForm ask={ask} snap={snap} phone={phone} placeId={placeId} read={useLists()} />
}

export function NewTaskHost() {
  const opened = form.use()
  return opened ? <Opened key={opened.at} ask={opened} /> : null
}
