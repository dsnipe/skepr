// Usage log (the "usage" add-on, on unless switched off: docs/insights.md): what the person does on screen, one JSON line per event,
// kept only on their own machine in ~/.local/state/skepr/service/usage.jsonl, so their own agents can suggest better ways to
// work when the person asks. Private: nothing here or in its writers makes a network call; the data never leaves the
// machine unless the person's own agent reads it over their own machines' link.
// Only what Skepr keeps nowhere else is written here: views opened and the time on them, space and tab switches,
// clicks on main controls, features used, errors shown. Tasks, messages, asks and Autopilot wakes are read where
// they already live (`herdr-task help usage` says where).
// Never words, names or paths: kinds, ids, counts and times only. clean() keeps the fields below and drops everything else, so a
// caller can't put a message's words in by mistake, and it takes the names out of ids that hold one (a machine's, an artifact's title).
// Shared core: the source is core/usage.js; bin/sync-shared copies it into the mods in lib/COPIES. The window writes
// with lib/usage.js, the service with service/usage.ts (the web app's events go through it).

import { SH } from "./paths.js";
export const FILE = "usage.jsonl";
// One older file is kept when the log passes CAP bytes: at most about 2 × CAP on disk.
export const OLD = "usage.1.jsonl";
// Touched by every Delete (here, the window's, another machine's): the service drops a late batch's events older
// than it, so nothing deleted comes back.
export const DELETED = "usage.deleted";
export const CAP = 2_000_000;

// What happened.
// ask: an agent's question or permission closed, with how long it waited (the service, service/asks.ts).
export const KINDS = ["view", "act", "send", "feature", "error", "ask"];
// Where the person was: the web app on a wide screen or a phone, the Herdr window, a voice call, the agent's own
// terminal (an ask answered there), a row of the Tasks list (an ask answered right there). Optional: an ask answered in a chat doesn't know which.
export const SURFACES = ["web", "phone", "window", "voice", "terminal", "tasks"];

// A kind, an id or a key: letters, digits and . _ - only. Anything else (words, a path, an address) is dropped.
const id = (v) => (typeof v === "string" && /^[\w.-]{1,60}$/.test(v) ? v : undefined);
// Another machine's space or task has the machine's name before its id ("vm-demo/sp1", "vm-demo:SHOP-2"): only the id is kept.
const bare = (v) => (typeof v === "string" ? /^(?:[\w.-]+[/:])*([\w.-]+)$/.exec(v)?.[1] : undefined);
// Herdr's own ids only ("sp" or "tb" and hex digits). A link can name a space by its name ("vm-demo/shop"), and the web app has that for its
// place until it knows the spaces: a name is never kept.
const made = (v) => (/^(?:sp|tb)(?=[a-f]*\d)[0-9a-f]{1,40}$/.test(bare(v) ?? "") ? bare(v) : undefined);
// The web app's own tabs and panels.
export const TABS = ["chat", "brief", "needs", "tasks", "artifacts", "files", "changes", "terminal", "pr", "browser"];
const tab = (v) => (TABS.includes(v) ? v : made(v));
const ref = (v) => (/^[A-Za-z0-9]{1,20}-\d{1,7}$/.test(bare(v) ?? "") ? bare(v) : undefined);
// An artifact's id is its title's words and a random end ("shop-launch-3f2a"): only the end is kept.
const end = (v) => (typeof v === "string" ? /-([0-9a-f]{4})$/.exec(v)?.[1] : undefined);
// A machine's own setting has its name after the key ("machine.home@vm-demo"): only the key is kept.
const key = (v) => (typeof v === "string" ? id(v.split("@")[0]) : undefined);
const count = (v, max) => (Number.isInteger(v) && v >= 0 && v <= max ? v : undefined);

// The fields an event may have, and how each is checked.
export const FIELDS = {
  view: id,      // what was shown: place, task, settings, artifact, search, jump, tab (the window's)
  space: made,   // a space's id, without its machine
  task: ref,     // a task's id (SHOP-2), without its machine
  tab,           // a tab's id (the window) or one of TABS (the web)
  artifact: end, // the random end of an artifact's id
  section: id,   // a settings page's id
  type: id,      // an action's, a feature's or an ask's kind (accept, dictation, voice-call, Plan)
  key,           // a setting's key (never its value, nor whose machine)
  ms: (v) => count(v, 86_400_000),  // how long it lasted
  n: (v) => count(v, 100_000),       // how many (files sent with a message)
  status: (v) => count(v, 999),      // an HTTP status an error came back with
};

/** The event as it may be kept, with its time; null when it isn't one (an unknown kind or surface). */
export function clean(e, at = Date.now()) {
  if (!e || typeof e !== "object" || !KINDS.includes(e.kind) || (e.from !== undefined && !SURFACES.includes(e.from))) return null;
  const out = { at: Number.isInteger(e.at) && e.at > 0 && e.at <= at + 60_000 ? e.at : at, kind: e.kind };
  if (e.from) out.from = e.from;
  for (const [k, check] of Object.entries(FIELDS)) {
    const v = check(e[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** An event as it stands after a Delete at `cut` (ms; 0: none): one from before it is gone (null), a view that began
 *  before it keeps only its time after it. */
export function sinceDelete(e, cut) {
  if (!cut || !e || typeof e.at !== "number") return e;
  if (e.at < cut) return null;
  return typeof e.ms === "number" && e.at - e.ms < cut ? { ...e, ms: Math.max(0, Math.round(e.at - cut)) } : e;
}

// The shell line that prints the last Delete's time in seconds ($1 the folder; nothing when there was none), on
// Linux and macOS.
export const DELETED_AT = 'f="$1/usage.deleted"; [ -f "$f" ] && { stat -c %Y "$f" 2>/dev/null || stat -f %m "$f"; }; true';

/** The events as lines to append (each ends with a new line); "" when none is kept. */
export function lines(events, at = Date.now()) {
  return (Array.isArray(events) ? events : []).slice(0, 500).map((e) => clean(e, at)).filter(Boolean)
    .map((e) => `${JSON.stringify(e)}\n`).join("");
}

// The shell lines that append: $1 the folder, $2 the lines, $3 CAP. The log passing CAP becomes the one old file.
export const APPEND = 'umask 077; d="$1"; mkdir -p "$d" && chmod 700 "$d"; f="$d/usage.jsonl"; '
  + '[ -f "$f" ] && [ "$(wc -c < "$f")" -gt "$3" ] && mv -f "$f" "$d/usage.1.jsonl"; printf %s "$2" >> "$f"; chmod 600 "$f"';

// The shell line that deletes it all on a machine (Settings' Delete, and an agent asked to), and marks when.
export const DELETE = SH + 'd="$SHEP_SERVICE"; rm -f "$d/usage.jsonl" "$d/usage.1.jsonl"; mkdir -p "$d" && touch "$d/usage.deleted"';
