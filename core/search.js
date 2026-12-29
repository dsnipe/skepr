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

const text = (fields) => fields.filter((f) => f !== undefined && f !== null && f !== "").join(" ").toLowerCase();

// Every word typed is in one of these, any case, in either layout.
export function matches(q, ...fields) {
  const all = text(fields);
  return readings(q).some((words) => words.every((w) => all.includes(w)));
}

// Every word typed starts a word of these: such a row comes before one that only holds the letters somewhere.
export function starts(q, ...fields) {
  const all = text(fields).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return readings(q).some((words) => words.every((w) => all.some((x) => x.startsWith(w))));
}

// The sessions visited, newest first: { key: the session, tab: the tab it was in }.
export const RECENT_MAX = 8;
export const remember = (list, entry) => [entry, ...(Array.isArray(list) ? list : []).filter((e) => e?.key && e.key !== entry.key)].slice(0, RECENT_MAX);

// The sessions to list, in order. items: every session there is, { key, tab, named, role, on, fields }; named: an
// Assistant, a lead or one with a role the person gave. recent: remember()'s list; here: the entry on screen, or null.
// Nothing typed: the previous session first (named or not: Enter goes back to it), then the named ones, the latest visited
// first, the one on screen last. Typed: the named ones that match, a word's start before the middle of one.
// An entry whose session ended and started again is found by its tab. The previous one gets previous: true.
export function orderSessions(items, { q = "", recent = [], here = null } = {}) {
  const find = (e) => (e ? items.find((i) => i.key === e.key) ?? items.find((i) => e.tab && i.tab === e.tab) ?? null : null);
  const current = find(here);
  const seen = [...new Set((Array.isArray(recent) ? recent : []).map(find).filter(Boolean))];
  const previous = seen.find((i) => i !== current) ?? null;
  const query = String(q).trim();
  const weight = (i) => (i === current ? 1e6 : seen.includes(i) ? seen.indexOf(i) : 1e5);
  const rank = query ? (i) => (starts(query, i.role, i.on) ? 0 : 1) : (i) => (i === previous ? 0 : 1);
  return items.filter((i) => (query ? i.named && matches(query, ...i.fields) : i.named || i === previous))
    .sort((a, b) => rank(a) - rank(b) || weight(a) - weight(b))
    .map((i) => (i === previous && !query ? { ...i, previous: true } : i));
}
