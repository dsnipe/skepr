// The search's own rules (Jump in the window, the same box on the web): how typed words match, which rows it lists, in
// which groups and in what order. Sessions are Assistants, leads, the roles the person gave (core/roles.js) and the other
// sessions open in the left panel; a task's own agents are not sessions here: the task's row is their way in.
// Shared core: the source is core/search.js; bin/sync-shared copies it into the mods in lib/COPIES.
// Pure: no file, no clock; nothing here throws.
import { ROLE } from "./roles.js";

// The same keys on a QWERTY and on a ЙЦУКЕН keyboard, place by place: letters typed with the other layout on still find.
const LATIN = "`qwertyuiop[]asdfghjkl;'zxcvbnm,.";
const CYRILLIC = "ёйцукенгшщзхъфывапролджэячсмитьбю";
const typed = (s, from, to) => [...s].map((c) => { const i = from.indexOf(c); return i < 0 ? c : to[i]; }).join("");

// What was typed, and as the other layout would have typed it: each a list of words.
function readings(q) {
  const low = String(q ?? "").toLowerCase();
  return [...new Set([low, typed(low, CYRILLIC, LATIN), typed(low, LATIN, CYRILLIC)])].map((s) => s.split(/\s+/).filter(Boolean));
}

// A row's words as one text to search: make it once and keep it while the row doesn't change.
export const haystack = (...fields) => fields.filter((f) => f !== undefined && f !== null && f !== "").join(" ").toLowerCase();

// A name as it is typed: its letters and numbers, single spaces between ("shop-site · Assistant" is "shop site assistant").
const bare = (s) => String(s ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ");
const escaped = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const EDGE = "[\\p{L}\\p{N}]";

// What was typed, read once for all the rows (reading it per row was too slow for Herdr's render):
//   has(hay)      every word typed is in it, in either layout
//   rank(hay)     for a row that has them: 0 they are whole words of it, 1 they start words, 2 the middle of one
//   exact(names)  what was typed is one of these names, whole
export function search(q) {
  const typedAs = readings(q);
  const patterns = typedAs.map((words) => words.map((w) => ({ starts: new RegExp(`(?<!${EDGE})${escaped(w)}`, "u"), whole: new RegExp(`(?<!${EDGE})${escaped(w)}(?!${EDGE})`, "u") })));
  const wholes = new Set(typedAs.map((words) => bare(words.join(" "))).filter(Boolean));
  const has = (hay) => typedAs.some((words) => words.every((w) => hay.includes(w)));
  const every = (hay, kind) => patterns.some((words) => words.every((p) => p[kind].test(hay)));
  return {
    has,
    rank: (hay) => (every(hay, "whole") ? 0 : every(hay, "starts") ? 1 : 2),
    exact: (names) => names.some((n) => wholes.has(bare(n))),
  };
}

// For one row; a list uses search() once.
export const matches = (q, ...fields) => search(q).has(haystack(...fields));

// The sessions visited, newest first: { key: the session, tab: the tab it was in }.
export const RECENT_MAX = 8;
export const remember = (list, entry) => [entry, ...(Array.isArray(list) ? list : []).filter((e) => e?.key && e.key !== entry.key)].slice(0, RECENT_MAX);

// Every session there is -> the ones to list, each with its group ("previous", "lead" for leads and Assistants, "open")
// and how lately it was visited. all: { key, tab, role, open: it has a tab in the left panel, child: a sub-agent of
// another, fields, ... }. recent: remember()'s list; here: the entry on screen, or null. The previous session (Enter
// goes back to it) is found with nothing typed only; an entry whose session ended and started again is found by its tab.
export function listSessions(all, { q = "", recent = [], here = null } = {}) {
  const items = all.filter((i) => i.role !== ROLE.worker && i.role !== ROLE.reviewer);
  const session = (e) => (e ? items.find((i) => i.key === e.key) ?? items.find((i) => e.tab && i.tab === e.tab) ?? null : null);
  const current = session(here);
  const seen = [...new Set((Array.isArray(recent) ? recent : []).map(session).filter(Boolean))];
  const previous = String(q).trim() ? null : seen.find((i) => i !== current) ?? null;
  return items.filter((i) => i === previous || (i.role ? true : i.open && !i.child)).map((i) => ({
    ...i,
    group: i === previous ? "previous" : /^(Assistant|Lead)\b/.test(i.role ?? "") ? "lead" : "open",
    visited: i === current ? 1e6 : seen.includes(i) ? seen.indexOf(i) : 1e5,
  }));
}

// The groups, top to bottom, with their headings (none: the rows stand without one).
export const GROUPS = [["best", "Best match"], ["previous", ""], ["lead", "Leads and Assistants"], ["open", "Open sessions"],
  ["need", "Needs you"], ["work", "Working"], ["queued", "Queued"], ["done", "Done"], ["space", "Spaces"],
  ["artifact", "Artifacts"], ["machine", "Machines"]];

// The rows to show, by group. items: { group, hay (haystack()), names?: what it is called whole, archived?, order?: its
// place in the left panel, visited? (listSessions()), at?: its latest news (ms) }. find: search(q), or null with nothing
// typed. Returns [{ group, label, count, items }], only groups with rows.
// Archived rows are never listed; done ones only when something is typed. A row the words name whole (a task's id, a
// session's or space's name) is in "best", at the very top. In a group: whole words first, then a word's start, then the
// middle; then the latest visited (sessions, typed), the panel's order, the newest. A group is sorted when first read, so
// a folded one costs no more than its count.
export function arrange(items, { q = "", find = String(q).trim() ? search(String(q).trim()) : null } = {}) {
  const found = new Map(GROUPS.map(([g]) => [g, []]));
  for (const i of items) {
    if (i.archived) continue;
    if (!find) { if (i.group !== "done") found.get(i.group)?.push(i); continue; }
    if (i.names && find.exact(i.names)) found.get("best").push(i);
    else if (find.has(i.hay)) found.get(i.group)?.push(i);
  }
  const place = new Map(GROUPS.map(([g], n) => [g, n]));
  const sorted = (list) => {
    // ranked once a row, not once a comparison
    const rank = new Map(list.map((i) => [i, find ? find.rank(i.hay) : 0]));
    const seen = (i) => (find ? i.visited ?? 0 : 0);
    return list.sort((a, b) => place.get(a.group) - place.get(b.group) || rank.get(a) - rank.get(b) || seen(a) - seen(b)
      || (a.order ?? 0) - (b.order ?? 0) || (b.at ?? 0) - (a.at ?? 0));
  };
  return GROUPS.flatMap(([group, label]) => {
    const list = found.get(group);
    if (!list.length) return [];
    let held = null;
    return [{ group, label, count: list.length, get items() { return (held ??= sorted(list)); } }];
  });
}
