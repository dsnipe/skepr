// SHEP-186: the suggested next message the chat box shows greyed out (the agent's reply's last line, core/chat-log.js).
import type { Chat } from '@shared/types.ts'

// SHEP-186: the suggested next message the box shows greyed out: the newest text is the agent's, it carries a suggestion
// (its reply's last line, core/chat-log.js) and the person hasn't written after it. Off in Settings: none. { id, text } or null.
export function suggestionOf(chat: Chat | undefined, on: boolean): { id: string; text: string } | null {
  // none while the agent asks (a card, or its terminal): words sent then answer it (SF-83)
  if (!on || !chat || chat.blocked !== undefined) return null
  for (let i = chat.messages.length - 1; i >= 0; i--) {
    const m = chat.messages[i]!
    // a worker's card, once closed, says nothing of this agent; an open one hides the suggestion, since it also hides
    // that this agent waits in its terminal (service/compat.ts sets no `blocked` then)
    if (m.question?.by && m.question.closed) continue
    // a question or a secret asked since ends it, as anything of yours does (a picture alone too)
    if (m.question || m.secret || m.asked || m.who === 'you') return null
    if (!m.text) continue
    if (m.error) return null
    return m.suggest ? { id: m.id, text: m.suggest } : null
  }
  return null
}
// The suggestion the box shows: none with words or files in it, nor one already used or typed over.
export function ghostOf(suggest: { id: string; text: string } | null, spent: string | null, text: string, files: number) {
  return suggest && spent !== suggest.id && !text && !files ? suggest : null
}
// What Enter does in the box. With nothing typed and a suggestion showing it sends the suggestion, at once with Ctrl too
// (SF-83). Else Ctrl (or Cmd) holds the message until the agent is free. No suggestion shows while files are attached.
export function enterPlan(o: { text: string; ghost: boolean; ctrl: boolean }): { suggestion: boolean; hold: boolean } {
  if (o.ghost && !o.text.trim()) return { suggestion: true, hold: false }
  return { suggestion: false, hold: o.ctrl }
}
// Settings › Agents › Suggest my next message: on unless it's off (the snapshot's rows, as every space has it)
export function suggestionsOn(settings: { rows: { key: string; value: string }[] }[] | undefined): boolean {
  return (settings ?? []).flatMap((s) => s.rows).find((r) => r.key === 'agents.suggestions')?.value !== 'off'
}
