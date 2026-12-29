// Herdr's window has run out of host tasks (SF-234) or of memory (SF-282). Past 1024 unfinished tasks every cx.spawn and
// every async call of every mod is refused; past 256 MiB for all mods together any of them can fail anywhere. A restart
// of the window helps. Said once for the whole window, as a card the toasts
// mod draws (shared "host.full"), and in the same words wherever a view would show the raw error. Nothing here starts a
// host task: shared, setShared, layout, notify and run answer at once, and are not counted.
// Shared: the source is lib/host-full.js; bin/sync-shared copies it into each mod in lib/COPIES.

import { layout, notify, shared, setShared } from "herdr";

export const HOST_FULL = "host.full";
export const TITLE = "Herdr's window needs a restart";
export const BODY = "It has run out of room for background work. Your agents keep running.";
export const NO_MEMORY = "It has run out of memory. Your agents keep running.";
export const WORDS = `${TITLE}. ${BODY}`;
const MEMORY_WORDS = `${TITLE}. ${NO_MEMORY}`;
export const isWords = (s) => s === WORDS || s === MEMORY_WORDS;

export const isHostFull = (e) => /outstanding host task limit of \d+/i.test(String(e?.message ?? e ?? ""));
// QuickJS's own words and nothing around them: a command's "git: fatal: Out of memory, malloc failed" is that command's.
export const isOutOfMemory = (e) => /^(InternalError: )?out of memory$/.test(String(e?.message ?? e ?? ""));

const LOADED = Date.now();
const hasCard = (n) => Boolean(n && typeof n === "object")
  && (n.content?.mod === "toasts" || [...(n.children ?? []), ...(n.floating ?? [])].some(hasCard));

let logged = false;

// Room to say it when nothing else is left: one piece for the whole engine, let go at the first "out of memory".
globalThis.skeprSpare ??= new ArrayBuffer(256 * 1024);

// True when `e` is one of the two: then the window has been told. The raw words go to the log, for a bug report.
// A view that is only starting throws "out of memory" on all the same: Herdr then gives every mod a new engine.
export function hostFull(e) {
  if (e === "out of memory" || e?.message === "out of memory") globalThis.skeprSpare = null; // first: the rest takes memory
  const memory = isOutOfMemory(e);
  if (!memory && !isHostFull(e)) return false;
  // saying it takes a little memory too: when there is none, the next one to fail says it
  try { tell(e, memory); } catch (x) { if (!memory) throw x; }
  return true;
}

function tell(e, memory) {
  if (!logged) { logged = true; console.error(`Herdr's window is out of ${memory ? "memory" : "host tasks"}: ${e?.stack ?? e?.message ?? e}`); }
  const said = shared(HOST_FULL), card = hasCard(layout());
  // Without the toasts mod nothing clears the mark when the window starts: one from before this run doesn't count.
  if (said && (card || said.at >= LOADED)) return;
  setShared(HOST_FULL, { at: Date.now(), ...(memory ? { memory: true } : {}) });
  if (!card) notify({ title: TITLE, body: memory ? NO_MEMORY : BODY, level: "error" });
}

// The short words for either of the two, else null.
export const fullWords = (e) => (!hostFull(e) ? null : isOutOfMemory(e) ? MEMORY_WORDS : WORDS);

// An error as a view shows it: those words, else as it was.
export const errorText = (e) => fullWords(e) ?? String(e?.message ?? e);
