// The Tasks panel's summary and scope (SF-39), for the window (mods/tasks) and the web app alike: what a wait holds up, how
// loaded each project is against its slots, the dim "Next · blocked · Done today" line and the scope menu's rows.
// Projects and their colours are the sidebar's (project-load.js); a space in no project is its own line under the
// space's name, and so is every space with no projects. With projects and many such spaces, the least busy fold into
// one "No project" line (SF-41).
// Pure: no herdr import, no file, no clock; nothing here throws.
// Shared: the source is lib/panel-summary.js; bin/sync-shared copies it into each mod in lib/COPIES.
//
// An entry, one per task not archived: { id ("<machine>:<ref>", unique), list ("<machine>:<folder>"), space, folder,
// name (its space's or list's name), state (todo, queued, scheduled, running, ready, done), holds (running with a live
// agent: it takes a slot), held (words: why its machine holds it), after (ids of the unfinished tasks it comes after),
// slots (its list's "Tasks at once"; null: not known), doneToday, answeredAt (ms; 0: not known), colour (its space's
// own, hex; null or left out: none), readyIn (where a ready task really is: "ready", "merging",
// "checks", "working" or "waits", core/tasks.js; none: "ready") }.
import { projectsOf, projectOf } from "./project-load.js";
import { colourHex } from "./project-colour.js";

const NOT_STARTED = new Set(["todo", "queued", "scheduled"]);

// Id -> how many tasks not started yet come after it, directly or down a chain (each once; a loop ends).
export function unblocks(entries) {
  const next = new Map(); // id -> the ids that come right after it
  for (const e of entries) {
    if (!NOT_STARTED.has(e.state)) continue;
    for (const id of e.after ?? []) { if (!next.has(id)) next.set(id, []); next.get(id).push(e.id); }
  }
  const out = new Map();
  for (const root of next.keys()) {
    const seen = new Set(), todo = [root];
    while (todo.length) for (const id of next.get(todo.pop()) ?? []) if (id !== root && !seen.has(id)) { seen.add(id); todo.push(id); }
    if (seen.size) out.set(root, seen.size);
  }
  return out;
}

const projects = (text, on) => (on ? projectsOf(text) : []);

// Up to this many spaces in no project each have a line; more, and all but the busiest (one fewer) fold.
const LOOSE_LINES = 4;
// A task's key before any folding: its project, else its space by name; "none" when it has neither.
function ownKey(entry, all) {
  const slug = all.length ? projectOf(all, entry) : null;
  if (slug) return `p:${slug}`;
  const name = entry.name || entry.folder?.split("/").filter(Boolean).pop();
  return name ? `s:${name}` : "none";
}

// Which spaces in no project keep their own line: null when none fold (few of them, or no projects at all: then per
// space is all there is), else the keys that stay. Busiest first: slots taken, tasks under way, tasks not done, name. `keep`: the
// scope picked, which stays a line of its own. Make it once from every task, and pass it on: a part of them folds
// differently.
export function foldOf(entries, text, { on = true, keep = "" } = {}) {
  const all = projects(text, on);
  if (!all.length) return null;
  const loose = new Map(); // key -> [slots taken, tasks under way, tasks not done]
  for (const e of entries) {
    const key = ownKey(e, all);
    if (!key.startsWith("s:")) continue;
    if (!loose.has(key)) loose.set(key, [0, 0, 0]);
    const n = loose.get(key);
    if (e.holds) n[0]++;
    if (e.state !== "done" && e.state !== "todo") n[1]++;
    if (e.state !== "done") n[2]++;
  }
  if (loose.size <= LOOSE_LINES) return null;
  const busiest = [...loose].sort(([a, x], [b, y]) => y[0] - x[0] || y[1] - x[1] || y[2] - x[2] || a.localeCompare(b));
  const shown = new Set(busiest.slice(0, LOOSE_LINES - 1).map(([key]) => key));
  if (loose.has(keep)) shown.add(keep);
  return shown;
}

// The bucket a task counts in, the scope menu's keys: "p:<slug>", "s:<space name>", or "none" (No project: folded).
export function bucketOf(entry, text, on = true, fold = null) {
  const key = ownKey(entry, projects(text, on));
  return fold && key.startsWith("s:") && !fold.has(key) ? "none" : key;
}

// The scope as kept, when it still names something; else "" (all). A project with no task now is still one.
export function scopeNow(kept, entries, text, on = true) {
  if (!kept) return "";
  const all = projects(text, on);
  const known = all.some((p) => `p:${p.slug}` === kept) || entries.some((e) => ownKey(e, all) === kept)
    || (kept === "none" && foldOf(entries, text, { on }) !== null);
  return known ? kept : "";
}

// The kept scope and the fold that goes with it, both from the same tasks (those not archived), so what the scope is
// checked against is what is counted.
export function scopeOf(kept, entries, text, on = true) {
  const scope = scopeNow(kept, entries, text, on);
  return { scope, fold: foldOf(entries, text, { on, keep: scope }) };
}

// The bucket of the space the person is in, the Plan's "current" (SF-64): here = { space, folder, name } as an entry's,
// null with none selected. A project's space is its project; any other counts as its own line, or "No project" where
// the menu folds it, once it has a task; with neither, "" (all).
export function currentScope(here, entries, text, on = true) {
  if (!here) return "";
  const all = projects(text, on);
  const key = ownKey(here, all);
  if (key.startsWith("p:")) return key;
  if (!entries.some((e) => ownKey(e, all) === key)) return "";
  return bucketOf(here, text, on, foldOf(entries, text, { on }));
}

// The scope menu's buckets, the current one first (SF-64).
export const menuOrder = (list, current) => [...list.filter((b) => b.key === current), ...list.filter((b) => b.key !== current)];

// Every bucket: the projects in the file's order, then the spaces in none of them (with no projects, all spaces) most
// loaded first, then "No project": { key, label, colour (null: none), running (slots taken), slots (null: not known),
// waiting (queued for a slot), full, and the rest of what is under way: merging, ready, checks, working and waits (the
// ready ones by readyIn), next (queued or scheduled, held by no other task), blocked, scheduled (those of next that start
// at a time) and soonest (the earliest of those times, ms; 0: none) }. `fold`: foldOf's, when
// these entries are only a part of them all.
export function buckets(entries, text, { dark = true, on = true, fold = foldOf(entries, text, { on }) } = {}) {
  const all = projects(text, on);
  const taken = new Map(); // a list -> its slots taken
  for (const e of entries) if (e.holds) taken.set(e.list, (taken.get(e.list) ?? 0) + 1);
  const listFull = (e) => e.slots > 0 && (taken.get(e.list) ?? 0) >= e.slots;
  const by = new Map(all.map((p) => [`p:${p.slug}`, { key: `p:${p.slug}`, label: p.title, colour: colourHex(p.slug, dark, text), mine: [] }]));
  for (const e of entries) {
    const key = bucketOf(e, text, on, fold);
    if (!by.has(key)) by.set(key, { key, label: key === "none" ? "No project" : key.slice(2), colour: null, mine: [] });
    const b = by.get(key);
    if (key.startsWith("s:")) b.colour ??= e.colour ?? null;
    b.mine.push(e);
  }
  const out = [...by.values()].map(({ mine, ...b }) => {
    // its lists: those whose tasks take a slot or queue for one, so a folder with only To do tasks changes nothing;
    // with none, those of its tasks not done. Its slots are theirs together.
    const wanting = mine.filter((e) => e.holds || (e.state === "queued" && !e.after?.length && !e.held));
    const lists = new Map((wanting.length ? wanting : mine.filter((e) => e.state !== "done")).map((e) => [e.list, e]));
    const slots = lists.size && [...lists.values()].every((e) => e.slots > 0) ? [...lists.values()].reduce((n, e) => n + e.slots, 0) : null;
    const running = mine.filter((e) => e.holds).length;
    const waiting = mine.filter((e) => e.state === "queued" && !e.after?.length && !e.held && listFull(e)).length;
    const said = (where) => mine.filter((e) => e.state === "ready" && (e.readyIn ?? "ready") === where).length;
    const queue = mine.filter((e) => e.state === "queued" || e.state === "scheduled");
    const blocked = queue.filter((e) => e.after?.length).length;
    // next ones that start at a time of their own (SF-87: "Next at 17:00"), and the soonest of those times (ms; 0: none)
    const timed = queue.filter((e) => e.state === "scheduled" && !e.after?.length);
    return { ...b, running, slots, waiting, full: waiting > 0 && [...lists.values()].every(listFull),
      merging: said("merging"), ready: said("ready"), checks: said("checks"), working: said("working"), waits: said("waits"),
      next: queue.length - blocked, blocked, scheduled: timed.length,
      soonest: timed.reduce((at, e) => (e.startsAt > 0 && (!at || e.startsAt < at) ? e.startsAt : at), 0) };
  });
  const rank = (b) => (b.key.startsWith("p:") ? 0 : b.key === "none" ? 2 : 1);
  const landing = (b) => b.merging + b.ready + b.checks + b.working + b.waits;
  const busier = (a, b) => b.running - a.running || landing(b) - landing(a) || b.next - a.next || a.label.localeCompare(b.label);
  return out.sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? busier(a, b) : 0));
}

// Whether a bucket has work under way, so it gets a summary line: not one with only To do, done or archived tasks.
export const lineShows = (b) => Boolean(b.running || b.merging || b.ready || b.checks || b.working || b.waits || b.next || b.blocked);
// The mark before a line, by the most active thing on it: a Tasks section (core/tasks.js ORDER).
export const lineSection = (b) => (b.running || b.working ? "working" : b.merging || b.checks ? "merging" : b.ready ? "ready"
  : b.waits ? "needs" : "queued");
// The dim words after a line's name, the most active first, three at most: "2/3 · 1 merging · Next 4", "1 in checks". No
// slot taken: no "0/3", the words start with what there is.
export const lineWords = (b) => [b.running ? load(b) : "", b.merging ? `${b.merging} merging` : "", b.ready ? `${b.ready} ready` : "",
  b.checks ? `${b.checks} in checks` : "", b.working ? `${b.working} working` : "",
  b.waits ? `${b.waits} ${b.waits === 1 ? "waits" : "wait"}` : "", b.next ? `Next ${b.next}` : "", b.blocked ? `${b.blocked} blocked` : ""].filter(Boolean).slice(0, 3).join(" · ");

// "3/3", or "3" when the slots aren't known.
export const load = (b) => (b.slots ? `${b.running}/${b.slots}` : String(b.running));
// What a full project says after its name.
export const fullWords = (b) => `full · ${b.waiting} ${b.waiting === 1 ? "waits" : "wait"} for a slot`;

// The dim line: "Next 7 · 2 blocked · 4 done today". Next: queued or scheduled and held by no other task; blocked: those
// that are. All zero: what else is folded under it, extra: [[word, n]] ("To do 3 · Archived 5"). "": nothing at all.
// `done`: how many done today to write, as the done line counts them. `open`: the rest is unfolded under it, so its done
// line is the one done count (SF-47): no done part and no "Done" of the extra; with only that left, "Show less".
export function nextLine(entries, extra = [], { open = false, done = entries.filter((e) => e.doneToday).length } = {}) {
  const queue = entries.filter((e) => e.state === "queued" || e.state === "scheduled");
  const blocked = queue.filter((e) => e.after?.length).length;
  const parts = [queue.length - blocked ? `Next ${queue.length - blocked}` : "", blocked ? `${blocked} blocked` : "", !open && done ? `${done} done today` : ""].filter(Boolean);
  if (parts.length) return parts.join(" · ");
  const shown = extra.filter(([word, n]) => n > 0 && !(open && word === "Done"));
  if (shown.length) return shown.map(([word, n]) => `${word} ${n}`).join(" · ");
  return open && extra.some(([word, n]) => word === "Done" && n > 0) ? "Show less" : "";
}

// The done line under the unfolded rest: "Done · 3 today · 106 in all", "Done · 106" (none today), "Done · 3 today" (all).
export function doneWords(total, today) {
  if (!today) return `Done · ${total}`;
  return today === total ? `Done · ${today} today` : `Done · ${today} today · ${total} in all`;
}

// When the person last answered a task's question or permission (ms); 0: not known.
export const lastAnswer = (entries) => entries.reduce((at, e) => Math.max(at, e.answeredAt || 0), 0);

// The scope menu's words for a project: "3/3 · 2 wait", "1/3", "Next 2", "2 wait", "". waits: how many wait on the
// person, the ready and the waiting ones among them.
export const scopeHint = (b, waits) => [b.running ? load(b) : lineWords(waits ? { ...b, ready: 0, waits: 0 } : b),
  waits ? `${waits} ${waits === 1 ? "waits" : "wait"}` : ""].filter(Boolean).join(" · ");
