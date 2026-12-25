// A session's state in a word and a colour, the same everywhere (SF-183): question, error, ready, working. Red only for what
// waits on the person (a question, an error), green only for what is ready, grey for work; an idle session has no word.
// Herdr's lists (agents(), panes(), a tab's status) know four states and none is an error: a session's own record (the core's
// terminal, terminals()) has it, and says whether it asks or can't sign in. Without that record a waiting session is "Needs you".
// Pure: no imports, no file, no clock; nothing here throws.
// Shared core: the source is core/session-state.js; bin/sync-shared copies it into the mods in lib/COPIES. lib/state-mark.js draws it.

export const SAYS = Object.freeze({
  question: Object.freeze({ kind: "question", word: "question", tone: "red" }),
  error: Object.freeze({ kind: "error", word: "error", tone: "red" }),
  needs: Object.freeze({ kind: "needs", word: "Needs you", tone: "red" }),
  ready: Object.freeze({ kind: "ready", word: "ready", tone: "green" }),
  working: Object.freeze({ kind: "working", word: "working", tone: "quiet" }),
});

// The dot's colours by theme. Each is at least 4.5 : 1 on the window's surfaces (core/session-state.test.js), so words may wear them too.
export const TONES = Object.freeze({ red: Object.freeze({ dark: "#ff7a7e", light: "#b8292f" }), green: Object.freeze({ dark: "#3dd68c", light: "#17693f" }) });
export const toneHex = (tone, dark = true) => TONES[tone]?.[dark ? "dark" : "light"] ?? null;

export const waits = (say) => say?.tone === "red";

// The core's own state and kind of a record: a window's has them as status and report, the service's in status.
const stateOf = (k) => (typeof k?.status === "string" ? k.status : k?.status?.state ?? null);
const kindOf = (k) => k?.report?.kind ?? k?.status?.kind ?? null;

// Finished, and read since: its chat was shown up to that turn here (seen: shared "chat.seen"), or on a web page or another
// device (the label herdr.chat.read). Only for a session with no pane: for one in a pane Herdr says idle itself.
const read = (k, seen) => Math.max(Number(k.labels?.["herdr.chat.read"]) || -1, seen?.[k.address] ?? -1) >= (k.turn ?? 0);

// What one session says: one of SAYS, or null (idle, or nothing known).
//   status  Herdr's word for it (agents(), panes()), null when it has none (a session with no pane)
//   record  its terminals() entry, when there is one
//   more    { seen: shared "chat.seen", asks: shared "inbox.asks" (the requests a card holds: { terminal }) }
export function sessionWord(status, record = null, { seen = null, asks = null } = {}) {
  const live = Boolean(record) && (record.state ?? "live") === "live";
  if (live && Array.isArray(asks) && asks.some((a) => a?.terminal === record.address)) return SAYS.question;
  const own = live ? stateOf(record) : null;
  if (own === "error" || status === "error") return SAYS.error;
  const now = status ?? (own === "done" && read(record, seen) ? "idle" : own);
  // Signed out: there is nothing to answer, it can't go on.
  if (now === "blocked") return own !== "blocked" ? SAYS.needs : kindOf(record) === "auth" ? SAYS.error : SAYS.question;
  return now === "done" ? SAYS.ready : now === "working" ? SAYS.working : null;
}

// What one of the inbox's items says (lib/inbox.js items() and ready()): record is its agent's, when it has one.
export function itemWord(item, record = null) {
  if (item?.kind === "merge") return SAYS.ready;
  if (item?.kind === "ask") return SAYS.question;
  if (item?.kind === "blocked") return sessionWord("blocked", record);
  return item?.kind === "waiting" && item.needs !== "provider" ? SAYS.question : SAYS.error;
}

// What several say together (a closed space, a tab with its tasks): what waits on the person first, then what is ready, then
// work. One alone keeps its word; more are counted: "2 waiting", "3 ready".
export function groupWord(list) {
  const some = (tone) => list.filter((s) => s?.tone === tone);
  const red = some("red"), green = some("green");
  if (red.length) return red.length === 1 ? red[0] : { kind: "waiting", word: `${red.length} waiting`, tone: "red" };
  if (green.length) return green.length === 1 ? green[0] : { kind: "ready", word: `${green.length} ready`, tone: "green" };
  return some("quiet")[0] ?? null;
}
