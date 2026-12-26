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
//                                   counted for all of ms after the answer came; this gives it back.
// cx.spawn stays right for one loop that lives as long as its view, and for what a press starts.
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

export function go(cx, job) {
  let p;
  // Not async itself: Herdr takes it as finished at once, and the cx it gives works on for the view's life.
  try { cx.spawn((cx) => { p = Promise.resolve(job(cx)); p.catch(failed); }); } catch (e) { hostFull(e); throw e; }
  return p;
}

export function within(cx, ms, wait, late) {
  return new Promise((done, fail) => {
    const t = cx.timer.after(ms, () => done(late));
    Promise.resolve(wait).then((v) => { t?.cancel?.(); done(v); }, (e) => { t?.cancel?.(); fail(e); });
  });
}
