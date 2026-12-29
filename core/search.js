// The search's own rules (Jump in the window, the same box on the web): how typed words match, and which sessions it lists in
// what order. Sessions are the ones a person asks for by name: Assistants, leads and the roles they gave (core/roles.js).
// Shared core: the source is core/search.js; bin/sync-shared copies it into the mods in lib/COPIES.
// Pure: no file, no clock; nothing here throws.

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

// What was typed, read once for all the rows (reading it per row was too slow for Herdr's render): has(hay), every
// word typed is in it, in either layout; begins(hay), every word typed starts a word of it.
export function search(q) {
  const typedAs = readings(q);
  return {
    has: (hay) => typedAs.some((words) => words.every((w) => hay.includes(w))),
    begins: (hay) => {
      const all = hay.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
      return typedAs.some((words) => words.every((w) => all.some((x) => x.startsWith(w))));
    },
  };
}

// For one row; a list uses search() once.
export const matches = (q, ...fields) => search(q).has(haystack(...fields));
// Such a row comes before one that only holds the letters somewhere.
export const starts = (q, ...fields) => search(q).begins(haystack(...fields));

// The sessions visited, newest first: { key: the session, tab: the tab it was in }.
export const RECENT_MAX = 8;
export const remember = (list, entry) => [entry, ...(Array.isArray(list) ? list : []).filter((e) => e?.key && e.key !== entry.key)].slice(0, RECENT_MAX);

// The sessions to list, in order. items: every session there is, { key, tab, named, role, on, fields }; named: an
// Assistant, a lead or one with a role the person gave. recent: remember()'s list; here: the entry on screen, or null.
// Nothing typed: the previous session first (named or not: Enter goes back to it), then the named ones, the latest visited
// first, the one on screen last. Typed: the named ones that match, a word's start before the middle of one.
// An entry whose session ended and started again is found by its tab. The previous one gets previous: true.
export function orderSessions(items, { q = "", recent = [], here = null } = {}) {
  const session = (e) => (e ? items.find((i) => i.key === e.key) ?? items.find((i) => e.tab && i.tab === e.tab) ?? null : null);
  const current = session(here);
  const seen = [...new Set((Array.isArray(recent) ? recent : []).map(session).filter(Boolean))];
  const previous = seen.find((i) => i !== current) ?? null;
  const query = String(q).trim();
  const weight = (i) => (i === current ? 1e6 : seen.includes(i) ? seen.indexOf(i) : 1e5);
  const find = query ? search(query) : null;
  const kept = items.filter((i) => (find ? i.named && find.has(haystack(...i.fields)) : i.named || i === previous));
  // ranked once a row, not once a comparison
  const ranks = new Map(kept.map((i) => [i, find ? (find.begins(haystack(i.role, i.on)) ? 0 : 1) : i === previous ? 0 : 1]));
  return kept.sort((a, b) => ranks.get(a) - ranks.get(b) || weight(a) - weight(b))
    .map((i) => (i === previous && !query ? { ...i, previous: true } : i));
}
