// Repeating and background work that can't use up Herdr's host tasks (SF-230). Herdr counts every unfinished cx.spawn,
// sleep, timer and call of the whole window, refuses the next one of any mod at 1024, and only a restart helped. A
// spawned function counts until its promise settles, and two things keep it from ever settling: Herdr stops a script
// that runs over 500 ms of clock time (with the display off a few ms of work can take that long), with no catch and no
// finally; and a wait for something another view began never ends once that view closed. So work that comes again and
// again isn't held by a cx.spawn: then only its calls count, and each of those ends by itself.
//   every(cx, ms, job, { limit })   cx.timer.every, whose turn is skipped while the job's last one still runs (for at
//                                   most limit ms: one that never ends doesn't stop the next for good). job(cx) may be
//                                   async or return a promise; it ends with its view, as every timer does.
//   go(cx, job)                     runs job(cx) now, in the background: cx.spawn for anything a timer, a loop or a
//                                   render starts. Gives its promise. Its cx may be used after an await.
//   await within(cx, ms, wait, late)   wait's answer, or late after ms. Promise.race with a cx.sleep keeps the sleep
//                                   counted for all of ms after the answer came; this gives it back. Never race a promise
//                                   that can wait for long (nextCommand(), watchFolder()) in a loop: each race stays on it.
//   await first(cx, ms, [a, b], late)  the same for whichever of several answers first.
//   holder(cx, name, took)          which one view does work that is done once for the window: gives () => true in that view.
//                                   took(cx, after) runs when this view becomes it (after: another view was before it).
// cx.spawn stays right for one loop that lives as long as its view, and for what a press starts. No "started" flag in a
// module for work a view does (SF-237): Herdr keeps an unchanged mod's module when it makes its view anew, and ends the
// old view's timers, so the new one would start nothing. Start it in every view, and do it in the holder only.
// Shared: the source is lib/repeat.js; bin/sync-shared copies it into each mod in lib/COPIES.

import { hostFull } from "./host-full.js";

// Longer than one call may take (exec and hc: 30 s unless told otherwise).
export const TURN_LIMIT = 60000;

const failed = (e) => { if (!hostFull(e)) console.error("background work failed:", e?.stack ?? e?.message ?? e); };

export function every(cx, ms, job, { limit = TURN_LIMIT } = {}) {
  let since = 0, turn = 0;
  return cx.timer.every(ms, (cx) => {
    const now = Date.now();
    // abs: a clock set back mustn't hold it until the clock catches up
    if (since && Math.abs(now - since) < limit) return;
    since = 0;
    let p;
    try { p = job(cx); } catch (e) { hostFull(e); throw e; }
    if (typeof p?.then !== "function") return;
    const n = ++turn;
    since = now;
    const done = () => { if (n === turn) since = 0; };
    p.then(done, (e) => { done(); failed(e); });
  });
}

// A turn every BEAT; another view takes over STALE after the holder's last one (it closed, or its timers stopped).
const BEAT = 1000, STALE = 5000;
const holders = new Map(); // name -> { who, at }

export function holder(cx, name, took) {
  const who = {};
  const turn = (cx) => {
    const held = holders.get(name), now = Date.now();
    // abs: a clock set back mustn't keep a gone holder until the clock catches up
    if (held && held.who !== who && Math.abs(now - held.at) < STALE) return;
    holders.set(name, { who, at: now });
    if (held?.who !== who) took?.(cx, Boolean(held));
  };
  cx.timer.every(BEAT, turn); // nothing to wait for, so no every() around it
  turn(cx);
  return () => holders.get(name)?.who === who;
}

export function go(cx, job) {
  let p;
  // Not async itself: Herdr takes it as finished at once, and the cx it gives works on for the view's life.
  try { cx.spawn((cx) => { p = Promise.resolve(job(cx)); p.catch(failed); }); } catch (e) { hostFull(e); throw e; }
  return p;
}

// Who waits for a promise now. A command or a folder change can be days away, and a loop asks about the same promise every
// few seconds: a then() of its own each time would stay on it until it answers (SF-282: 11 objects a turn in every open
// view, some 30 MB an hour in a busy window). So each promise gets one then(), and a wait that is over leaves the list.
const waited = new WeakMap(); // promise -> Set of the waits on it

function listen(p, tell) {
  let all = waited.get(p);
  if (!all || all.over) {
    const now = (all = new Set());
    waited.set(p, now);
    // not a word of p in here: a promise that never answers and is let go would hold itself
    const say = (ok) => (v) => { now.over = true; for (const f of now) f(ok, v); };
    p.then(say(true), say(false));
  }
  all.add(tell);
  return () => all.delete(tell);
}

export const within = (cx, ms, wait, late) => first(cx, ms, [wait], late);

export function first(cx, ms, waits, late) {
  return new Promise((done, fail) => {
    const off = [];
    // emptied: off -> tell -> end -> off is a ring, which an engine short of memory never frees
    const end = (how, v) => { for (const f of off.splice(0)) f(); how(v); };
    const t = cx.timer.after(ms, () => end(done, late));
    for (const w of waits) off.push(listen(typeof w?.then === "function" ? w : Promise.resolve(w), (ok, v) => { t?.cancel?.(); end(ok ? done : fail, v); }));
  });
}
