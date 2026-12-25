// Calm look: the tabs that don't fit (SF-188). Which ones are drawn, what the "+6" button says of the rest, and the order of
// its list. Pure: the widths come in as measured by main.js, and nothing here reads or draws anything.
// The order of the tabs never changes: the drawn ones are the first few, plus the open one wherever it stands.
import { groupWord } from "./core/session-state.js";

// widths: each tab's width as a closed one, in bar order (window px, as on_size_change says them). open: the open tab's
// index (-1: none), which is `extra` wider and always drawn. avail: the room for tabs; more: the button's width; gap:
// between them. before: how many tabs besides the open one were drawn last time (null: none hidden, or not known). A tab
// comes back only with `slack` to spare, so a title that grows and shrinks by a little moves no tab in and out.
// Returns { shown, hidden (indices, in bar order), count (what to pass as `before` next time) }.
/** @param {{ widths: number[], open?: number, avail: number, more: number, gap?: number, extra?: number, slack?: number, before?: number | null }} room */
export function fit({ widths, open = -1, avail, more, gap = 0, extra = 0, slack = 0, before = null }) {
  const all = widths.map((_w, i) => i);
  const wide = (i) => widths[i] + (i === open ? extra : 0);
  const total = all.reduce((sum, i) => sum + wide(i), 0) + gap * Math.max(0, all.length - 1);
  if (!(avail > 0) || total <= avail - (before === null ? 0 : slack)) return { shown: all, hidden: [], count: null };
  const others = all.filter((i) => i !== open);
  const room = (spare) => {
    let used = more + (open >= 0 ? wide(open) + gap : 0), n = 0;
    // one must stay hidden: the button is there for it
    while (n < others.length - 1 && used + wide(others[n]) <= avail - spare) { used += wide(others[n]) + gap; n++; }
    return n;
  };
  const most = room(0), least = room(slack);
  const count = before === null ? most : Math.min(most, Math.max(least, before));
  const drawn = new Set([...others.slice(0, count), ...(open >= 0 ? [open] : [])]);
  const shown = all.filter((i) => drawn.has(i)), hidden = all.filter((i) => !drawn.has(i));
  return { shown, hidden, count };
}

// What the button says after "+6": how much among the hidden tabs waits on the person, "2 waiting", "1 error", else what is
// ready, "1 ready". says: every word of every hidden tab (tab-words.js). Work says nothing here. null: nothing to say.
export function moreWord(says) {
  const say = groupWord(says);
  if (!say || say.tone === "quiet") return null;
  if (say.kind === "waiting" || /^\d/.test(say.word)) return say;
  return { ...say, word: `1 ${say.kind === "needs" ? "waiting" : say.word}` };
}

// The button's list: what waits on the person first (red, then ready), then the rest; each part in the tabs' own order.
export function listOrder(rows) {
  const rank = (r) => (r.say?.tone === "red" ? 0 : r.say?.tone === "green" ? 1 : 2);
  return rows.map((r, i) => [r, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([r]) => r);
}
