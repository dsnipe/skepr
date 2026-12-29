// The project view (SF-40): a scoped Tasks panel's running tasks, then its queue in order. The window (mods/tasks) and the
// web app draw these rows and words. Entries are panel-summary.js's, with merging, position (a queued task's place in its
// list's queue, as herdr-task numbers it), queuedAt, startsAt (scheduled), startedAt, reopenedAt, firstReadyAt, readyAt and
// doneAt (ms; 0: not known). waiting: the ids that wait on the person (they are in Waits on you, not here).
// Pure: no herdr import, no file, no clock of its own; nothing here throws.
// Shared core: the source is core/project-view.js; bin/sync-shared copies it into the mods in lib/COPIES.
import { waited } from "./waits.js";
import { PRIORITIES } from "./tasks.js";

// urgent first; none set, last (herdr-task's queue_order)
const rank = (e) => { const i = PRIORITIES.indexOf(e.priority); return i < 0 ? PRIORITIES.length : i; };

// A project's usual time from a task's start to its first "ready": the median of its ${USUAL_OF} last done tasks;
// with fewer than ${USUAL_MIN} of them, not known (null).
// Done in the last week (what the web app is sent too, so both say the same).
const USUAL_OF = 20, USUAL_MIN = 5;
export const USUAL_DAYS = 7;
export function usualTime(entries, now = Date.now()) {
  const times = entries.filter((e) => e.state === "done" && e.startedAt > 0 && now - e.doneAt < USUAL_DAYS * 86400000)
    .sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0))
    .map((e) => (e.firstReadyAt || e.readyAt || 0) - e.startedAt)
    .filter((ms) => ms > 0).slice(0, USUAL_OF).sort((a, b) => a - b);
  if (times.length < USUAL_MIN) return null;
  const mid = times.length >> 1;
  return times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2;
}

// Much longer than usual: over twice it, and at least ten minutes over.
const isLong = (ms, usual) => usual > 0 && ms > 2 * usual && ms - usual >= 10 * 60000;

// Since when it has been at this: its start, or its last reopening.
const since = (e) => Math.max(e.startedAt || 0, e.reopenedAt || 0);

// A running row's end: "12 m", or { late } "1 h 22 m · usually 25 m" once it runs much longer than this project's
// usual (a task that already said ready once in this run is not judged). "": its start is not known.
export function workingTime(e, usual, now = Date.now()) {
  const from = since(e);
  if (!from) return { text: "", late: false };
  const ms = now - from, late = isLong(ms, usual) && !(e.firstReadyAt > from);
  return { text: late ? `${waited(ms)} · usually ${waited(usual)}` : waited(ms), late };
}

// The running tasks: started and not done, and not waiting on the person (those are in Waits on you), in their list's
// order. One that said ready and still waits for its checks or its merge is here too.
export const working = (entries, waiting) => entries.filter((e) => (e.state === "running" || e.state === "ready") && !waiting.has(e.id));

// A task's id as a row says it: "T-3", with its machine when it is another one's ("vm-b:T-3").
const shortRef = (id, from) => {
  const at = id.indexOf(":");
  return at >= 0 && id.slice(0, at) === from.slice(0, from.indexOf(":")) ? id.slice(at + 1) : id;
};

// Several lists' queues as one: each keeps its own order (position), and the next one in is the higher priority (SF-42),
// else whichever has waited longest.
function merged(entries, order) {
  const lists = new Map();
  for (const e of entries) { if (!lists.has(e.list)) lists.set(e.list, []); lists.get(e.list).push(e); }
  const queues = [...lists.values()].map((q) => q.sort(order));
  const out = [];
  while (out.length < entries.length) {
    let next = null;
    const before = (a, b) => rank(a) - rank(b) || (a.queuedAt || 0) - (b.queuedAt || 0);
    for (const q of queues) if (q.length && (!next || before(q[0], next[0]) < 0)) next = q;
    out.push(next.shift());
  }
  return out;
}

// Outside queueRows: a function in it that named itself would keep that draw's rows (docs/develop.md, The window's memory).
function putWith(e, out, seen, under) {
  if (seen.has(e.id)) return;
  seen.add(e.id);
  out.push(e);
  for (const child of under.get(e.id) ?? []) putWith(child, out, seen, under);
}

// The queue in order: { entry, kind ("next", "blocked", "scheduled"), n (a next task's number, else null), holders (the
// ids it waits for), words (what holds it, "after T-1, which waits on you"), urgent (a holder, or one further up its
// chain, waits on the person) }.
// Queued tasks free to start come first, numbered in herdr-task's order (a project of several lists merges theirs); a
// task held by --after sits right after what holds it (a chain stays together), or after the numbered ones when its
// holder isn't in the queue; scheduled ones are last, soonest first. waiting: the ids that wait on the person (they are in Waits on you, not here).
export function queueRows(entries, waiting) {
  const mine = entries.filter((e) => (e.state === "queued" || e.state === "scheduled") && !waiting.has(e.id));
  const order = (a, b) => (a.position || Infinity) - (b.position || Infinity) || rank(a) - rank(b) || (a.queuedAt || 0) - (b.queuedAt || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const free = merged(mine.filter((e) => e.state === "queued" && !e.after?.length), order);
  const blocked = mine.filter((e) => e.state === "queued" && e.after?.length).sort(order);
  const later = mine.filter((e) => e.state === "scheduled").sort((a, b) => (a.startsAt || 0) - (b.startsAt || 0) || order(a, b));
  const base = [...free, ...blocked, ...later];
  const at = new Map(base.map((e, i) => [e.id, i]));
  // each task under the last of its holders that is in the queue
  const under = new Map(), roots = [];
  for (const e of base) {
    const holder = e.state === "scheduled" ? undefined : (e.after ?? []).filter((id) => at.has(id) && id !== e.id).sort((a, b) => at.get(b) - at.get(a))[0];
    if (holder === undefined) roots.push(e);
    else { if (!under.has(holder)) under.set(holder, []); under.get(holder).push(e); }
  }
  const out = [], seen = new Set();
  const put = (e) => putWith(e, out, seen, under);
  // the roots as base has them: free first, then the blocked (their holders elsewhere), then the scheduled
  roots.forEach(put);
  base.forEach(put); // a loop of --after has no root
  let n = 0;
  const stuck = new Set(); // urgent so far: a holder is put before what it holds, so a chain carries it down
  const last = new Map(); // a list's latest numbered row, for the next one's "after N"
  return out.map((e) => {
    const kind = e.state === "scheduled" ? "scheduled" : e.after?.length ? "blocked" : "next";
    const holders = e.after ?? [], waits = holders.filter((id) => waiting.has(id));
    const names = holders.map((id) => shortRef(id, e.id)).join(", ");
    const words = !holders.length ? "" : !waits.length ? `after ${names}`
      : holders.length === 1 ? `after ${names}, which waits on you` : `after ${names} · ${waits.map((id) => shortRef(id, e.id)).join(", ")} waits on you`;
    const urgent = waits.length > 0 || holders.some((id) => stuck.has(id));
    if (urgent) stuck.add(e.id);
    const row = { entry: e, kind, n: kind === "next" ? ++n : null, before: null, holders, words, urgent };
    if (kind === "next") { row.before = last.get(e.list) ?? null; last.set(e.list, row.n); }
    return row;
  });
}

// When the first queued task should start, "starts in ~14 m", only when it can be said honestly: it waits for a slot
// alone (not for another task or its machine), its project has a usual time, and none of the tasks taking its list's
// slots has run past that. The soonest of those not waiting on the person; else "". all: every entry (a slot of its list
// may be another project's).
export function startsIn(first, all, waiting, usual, now = Date.now()) {
  if (!first || !usual || first.held || first.after?.length || !(first.slots > 0)) return "";
  const taking = all.filter((e) => e.list === first.list && e.holds);
  if (taking.length < first.slots) return "";
  const free = taking.filter((e) => !waiting.has(e.id)).map((e) => (since(e) ? usual - (now - since(e)) : -1));
  // over the limit, more than one has to finish before it starts
  if (!free.length || taking.length > first.slots || free.some((ms) => ms <= 0)) return "";
  return `starts in ~${waited(Math.ceil(Math.min(...free) / 60000) * 60000)}`;
}

// The queued row's second line: what holds it; else "after 1", the one before it in its own list (slots are a list's);
// for the first of a list, its machine's hold, and for number 1 else when it should start. A scheduled row's time is the caller's (core/tasks.js day()), in front of this.
export function queueWords(row, rows, all, waiting, usual, now = Date.now()) {
  if (row.kind !== "next") return row.words;
  if (row.before) return `after ${row.before}`;
  return row.entry.held ? row.entry.held : row.n === 1 ? startsIn(row.entry, all, waiting, usual, now) : "";
}

// The done-today tasks, the latest first.
export const doneToday = (entries) => entries.filter((e) => e.doneToday).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));

// The header's right end: "3 of 3 slots"; "2 running" with the slots not known; "" for neither.
export const slotWords = (b) => (!b ? "" : b.slots ? `${b.running} of ${b.slots} ${b.slots === 1 ? "slot" : "slots"}` : b.running ? `${b.running} running` : "");

// The folded line over a project's waits: "2 wait on you" ("1 waits on you") and the oldest, "oldest 37 m".
export const waitsLine = (sinces, now = Date.now()) => {
  const known = sinces.filter((x) => x > 0);
  return { label: `${sinces.length} ${sinces.length === 1 ? "waits" : "wait"} on you`, oldest: known.length ? `oldest ${waited(now - Math.min(...known))}` : "" };
};


// ---- Tasks v5 (SF-87): the overview's project rows, the list's strip of rings and the pinned Waits on you row ----------

// The ring's box (an SVG of 28 × 28, drawn smaller) by the panel's inner width: an overview row's and the strip's; the
// two smaller ranges give the strip short labels.
export const ringSizes = (width) => (width <= 328 ? { row: 22, strip: 16, short: true }
  : width <= 365 ? { row: 25, strip: 17, short: true } : { row: 28, strip: 18, short: false });

// A project's ring (b: panel-summary.js buckets()): slots taken of its slots, never token use. step: the arc's share in
// 5% steps (0: the track only; a little shows at least 5, nearly full never 100); tone: green while slots are taken,
// amber when full with work queued for a slot, none with nothing taken, unknown when the slots are not known (or 0).
export function ringOf(b) {
  const taken = Math.max(0, b?.running ?? 0), total = b?.slots > 0 ? b.slots : 0;
  if (!total) return { step: 0, tone: "unknown", taken, total: null };
  const f = Math.min(1, taken / total);
  const step = f <= 0 ? 0 : f >= 1 ? 100 : Math.min(95, Math.max(5, Math.round(f * 20) * 5));
  return { step, tone: !taken ? "none" : b.full ? "amber" : "green", taken, total };
}

// A row's right end: "2 / 3" slots, or how many run when the slots are not known.
export const rowSlots = (b) => (b?.slots > 0 ? { count: `${b.running} / ${b.slots}`, word: b.slots === 1 ? "slot" : "slots" }
  : { count: String(b?.running ?? 0), word: "running" });

// A row's second line, two parts at most: what waits on the person in it (ready: to review; answer: its Answer items;
// stuck: its Stuck ones), a full project's queue, then the queue and what holds it; "Next at 17:00" (nextAt: the soonest
// scheduled start, as the caller writes times) when only scheduled work is next; else what runs.
// [{ text, tone: "accent" | "red" | "amber" | "dim" }].
export function rowWords(b, { answer = 0, stuck = 0, nextAt = "" } = {}) {
  const parts = [];
  const add = (n, text, tone = "dim") => { if (n > 0) parts.push({ text, tone }); };
  add(b.ready, `${b.ready} to review`, "accent");
  add(answer, `${answer} to answer`, "accent");
  add(stuck, `${stuck} stuck`, "red");
  const waiting = b.full ? b.waiting : 0;
  add(waiting, `${waiting} waiting for a slot`, "amber");
  const queued = Math.max(0, (b.next ?? 0) - (b.scheduled ?? 0) - waiting);
  add(queued, `Next ${queued}`);
  add(b.blocked, `${b.blocked} blocked`);
  add(b.merging, `${b.merging} merging`);
  add(b.checks, `${b.checks} in checks`);
  if (!parts.length && b.scheduled > 0 && nextAt) parts.push({ text: `Next at ${nextAt}`, tone: "dim" });
  if (!parts.length) add(b.running, `${b.running} working`);
  return parts.slice(0, 2);
}

// The overview's last line, which opens the task list: "Next 3 · 1 blocked · 4 done today" (Next always first).
export function overviewNext(entries) {
  const queue = entries.filter((e) => e.state === "queued" || e.state === "scheduled");
  const blocked = queue.filter((e) => e.after?.length).length, done = entries.filter((e) => e.doneToday).length;
  return [`Next ${queue.length - blocked}`, blocked ? `${blocked} blocked` : "", done ? `${done} done today` : ""].filter(Boolean).join(" · ");
}

// The ring fold between the two views (SF-88), from MOTION.md (Tasks v5): every ring moves from its overview row to its
// strip cell, or back, in ms; the incoming view's words fade in after a delay, rising or falling dy px. The times are
// the design's (240, 98, 85, 142) at three quarters: the person asked for it faster after trying it. Native transitions
// have no cubic-bezier: "ease-out" is the nearest to the design's (0.30, 0.05, 0.22, 1), at most 11% of the way apart.
export const FOLD = { ms: 180, easing: "ease-out", list: { delay: 74, ms: 106, dy: 6 }, overview: { delay: 64, ms: 106, dy: -4 } };

// The timetable above as values, a reference the tests hold to MOTION.md (the window's own frames are gpui's): the
// incoming view's words `at` ms after the switch, invisible until its delay, settled from then on.
export function foldIn(view, at) {
  const c = FOLD[view], x = Math.min(1, Math.max(0, (at - c.delay) / c.ms));
  // CSS ease-out, cubic-bezier(0, 0, 0.58, 1), x(m) solved for m
  let lo = 0, hi = 1;
  for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (3 * (1 - m) * m * m * 0.58 + m * m * m < x) lo = m; else hi = m; }
  const p = x <= 0 ? 0 : x >= 1 ? 1 : lo * lo * (3 - 2 * lo);
  return { opacity: p, dy: c.dy * (1 - p) || 0 };
}

// The native transitions of the incoming words, and of a ring's place and size.
export const foldPolicy = (view) => ({ duration: FOLD[view].ms, delay: FOLD[view].delay, easing: FOLD.easing });
export const ringPolicy = { duration: FOLD.ms, easing: FOLD.easing };

// The strip's cells by the panel's inner width, the ring box and the labels in order: each cell's width and the space
// before its ring, so where a ring is drawn is known without measuring. Equal cells, ring and name about centred (a letter
// about 7.5 px); too many for the width, each takes its own, wider by estimate so no name is cut, and the strip scrolls.
export function stripCells(width, size, labels) {
  const room = width - 16, est = (s, px) => Math.min(120, s.length * px);
  const need = labels.reduce((w, s) => w + 16 + size + 6 + est(s, 7.5) + 2, 0) - 2;
  const scrolls = need > room, even = (room - 2 * (labels.length - 1)) / Math.max(1, labels.length);
  return { scrolls, cells: labels.map((s) => (scrolls ? { w: 16 + size + 6 + est(s, 9), pad: 8 }
    : { w: even, pad: Math.max(8, (even - size - 6 - est(s, 7.5)) / 2) })) };
}

// Where each view draws its rings, in logical px inside the panel's border: { x, y, s } in order. under: what sits
// between the Waits row and the strip or the rows (the opened requests). The header is 53 tall, the Waits row 46.
const BELOW_WAITS = 53 + 46;
export function stripRings(cells, size, under, scrollX = 0) {
  let x = 8 - scrollX;
  return cells.map((c) => { const at = { x: x + c.pad, y: BELOW_WAITS + under + 26.5 - size / 2, s: size }; x += c.w + 2; return at; });
}
export function rowRings(n, size, under) {
  return Array.from({ length: n }, (_, i) => ({ x: 14, y: BELOW_WAITS + under + 6 + i * 60 + (59 - size) / 2, s: size }));
}

// The task prefix most of a project's task ids carry ("SF" of ":SF-12"), else null.
export function prefixOf(entries) {
  const n = new Map();
  for (const e of entries) { const m = /(?:^|:)([A-Za-z][A-Za-z0-9]*)-\d+$/.exec(String(e.id ?? "")); if (m) n.set(m[1], (n.get(m[1]) ?? 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

// The strip's labels (items: [{ key, label, prefix }], in its order): full names when there is room; short, a name of up to
// 6 letters stays, a longer one takes its task prefix (up to 4 letters), else the initials of its words, else its first 4
// letters. Each unique: a repeat gets 2, 3, … The full name is the cell's accessible name (no hover tooltips, SHEP-25).
export function shortLabels(items, short) {
  const out = new Map(), used = new Set();
  for (const it of items) {
    const label = String(it.label ?? "");
    const words = label.split(/[\s_-]+/).filter(Boolean);
    const s = !short || label.length <= 6 ? label : it.prefix && it.prefix.length <= 4 ? it.prefix
      : words.length > 1 ? words.slice(0, 3).map((w) => w[0].toUpperCase()).join("") : label.slice(0, 4);
    let x = s, n = 2;
    while (used.has(x)) x = `${s}${n++}`;
    used.add(x);
    out.set(it.key, x);
  }
  return out;
}

// The Waits on you row's age of the oldest wait in the room left after its label and count (px, about 7 a character):
// "oldest 18 m", then "18 m", then nothing. Not known (0): nothing.
export function waitsAge(sinces, room, now = Date.now()) {
  const known = sinces.filter((x) => x > 0);
  if (!known.length) return "";
  const age = waited(now - Math.min(...known)), full = `oldest ${age}`;
  return room >= full.length * 7 ? full : room >= age.length * 7 ? age : "";
}
