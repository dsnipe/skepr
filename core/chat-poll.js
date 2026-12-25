// How often a followed chat starts a program (speed step 11): every open chat looked for its log, read it and touched
// its "chat is open" flag on each pass, a few hundred starts a minute between them. Now each happens for a reason:
// the terminal's facts changed (Herdr's events, already in memory: no start), its log was written, or a slow look
// that needs no event at all. The window's chat (mods/chat) and the web app's reader (core/chat-reader.js) share it.
// Shared core: the source is core/chat-poll.js.

// A log with a known file is looked for again this often while nothing says it moved.
export const LOOK_QUIET = 16000;
// ... and this often for a while after the facts changed: the new file may be written a moment later.
export const LOOK_SOON = 4000;
export const SOON_FOR = 12000;
// A watched log that nothing wrote is read again this often (a watch that missed something).
export const READ_QUIET = 12000;
export const READ_BUSY = 4000;
// The flag is stale after 15 s (mods/chat/ask-hook.sh).
export const FLAG_EVERY = 5000;
// A chat that hasn't asked for this long (closed, ended) is no longer touched for.
export const FLAG_GONE = 10000;

// What of a terminal says its agent may write another log now, or that the chat has something to set right: a new
// process, a turn, a change of state, its title (Claude Code's after a /clear; the spinner before it left out), its
// keep flag and its link to a chat.
export const factsOf = (t) => [
  t?.state, t?.keep, t?.labels?.["herdr.chat"], t?.foreground?.pid, t?.turn, t?.status?.state ?? t?.status,
  String(t?.title ?? "").replace(/^[^\p{L}\p{N}]+/u, ""),
].join("|");

// When to look for a log that is already known.
export class Relook {
  constructor() { this.sig = null; this.changedAt = -Infinity; this.lookedAt = 0; }

  // A look is being made now.
  note(t, now = Date.now()) {
    const sig = factsOf(t);
    if (sig !== this.sig) { this.sig = sig; this.changedAt = now; }
    this.lookedAt = now;
  }

  // true: look now (and it is noted).
  due(t, now = Date.now()) {
    const changed = factsOf(t) !== this.sig;
    // abs: a clock set back mustn't stop the looks until it catches up
    if (!changed && Math.abs(now - this.lookedAt) < (now - this.changedAt < SOON_FOR ? LOOK_SOON : LOOK_QUIET)) return false;
    this.note(t, now);
    return true;
  }
}

const base = (p) => String(p).replace(/\/+$/, "").split("/").pop();

// What a folder watch's batch means for the chat following log `path` in folder `dir`. seen: the other logs there
// already heard of. Names, not whole paths: the watch may name a folder by its real path.
//   -> { own: the log, a helper's file beside it (<session>/...) or everything changed,
//        fresh: a log not heard of before (a /clear, a new session) }
export function changes(paths, dir, path, seen) {
  const out = { own: false, fresh: false };
  // nothing named (a watch taken back): anything may have changed
  if (!paths?.length) return { own: true, fresh: false };
  const beside = `/${base(path).replace(/\.jsonl$/, "")}/`;
  for (const p of paths) {
    const name = base(p);
    if (name === base(path) || String(p).includes(beside)) out.own = true;
    else if (name === base(dir)) out.own = true;
    else if (name.endsWith(".jsonl") && base(String(p).slice(0, -name.length)) === base(dir) && !seen.has(name)) {
      seen.add(name);
      out.fresh = true;
    }
  }
  return out;
}

// The web app's reader has no folder watch: its terminal's stream says when it drew something (service/chats.ts).
export const DREW_FOR = 2000;
export const WEB_QUIET = 4000;

export class WebRead {
  constructor() { this.sig = null; this.changedAt = -Infinity; this.drewAt = -Infinity; this.readAt = -Infinity; }

  drew(now = Date.now()) { this.drewAt = now; }

  // true: read now. While the agent works, just after it drew or its facts changed, and before the first page:
  // every time, as before. Else every WEB_QUIET.
  due(t, unread, now = Date.now()) {
    const sig = factsOf(t);
    if (sig !== this.sig) { this.sig = sig; this.changedAt = now; }
    const busy = unread || (t?.status?.state ?? t?.status) === "working" || now - this.drewAt < DREW_FOR || now - this.changedAt < DREW_FOR;
    if (!busy && Math.abs(now - this.readAt) < WEB_QUIET) return false;
    this.readAt = now;
    return true;
  }
}

// One touch for every chat that shows: each asks as before, and the first one due touches all their flags.
export class OpenFlags {
  constructor() { this.chats = new Map(); } // address -> { asked, touched }

  // -> the addresses to touch now (`address` among them), or null: it is fresh enough.
  take(address, now = Date.now()) {
    let me = this.chats.get(address);
    if (!me) this.chats.set(address, (me = { touched: -Infinity }));
    me.asked = now;
    if (Math.abs(now - me.touched) < FLAG_EVERY) return null;
    const out = [];
    for (const [a, c] of this.chats) {
      if (Math.abs(now - c.asked) > FLAG_GONE) { this.chats.delete(a); continue; }
      c.touched = now;
      out.push(a);
    }
    return out;
  }

  // The touch failed: asked again at once.
  failed(addresses) { for (const a of addresses) { const c = this.chats.get(a); if (c) c.touched = -Infinity; } }

  // The chat closed: its flag is removed, so no touch may bring it back.
  drop(address) { this.chats.delete(address); }
}
