// Herdr's host tasks, counted, for bun tests of window mods (beside fake-herdr.ts, fake-gpui.ts and fake-redraws.ts).
// Herdr (0.1.21, crates/herdr-shell/src/engine/quickjs/scheduler.rs) keeps one list of unfinished work for the whole
// window, at most 1024 entries, and past that refuses every mod's next call. An entry is one cx.spawn, cx.sleep, timer
// or async call of "herdr" (exec, hc, readTextFile, watchFolder, nextCommand ...), and it goes when
//   a call or a sleep ends; a timer.after has run; a spawned function's promise settles; its view closes.
// Two things keep a spawned function's promise from ever settling, so its entry stays for as long as its view is open:
//   cut off      a script that runs over 500 ms of clock time is stopped for good, with no catch and no finally
//                (answer "cut" here). With the display off a script of a few ms can take that long.
//   a dead wait  what it waits for was begun by another view, closed meanwhile: a closed view's calls never answer.
// Time is the test's own: advance(ms) runs the timers and answers as they come due, asleep(ms) is the Mac's sleep.
//   const host = hostTasks({ answer: (api, args) => ({ after: 40, value }) });     or "cut", or "never"
//   mock.module("herdr", () => fakeHerdr({ ...host.herdr, ... }));
//   const view = host.open(new View()); await host.advance(60000); host.held(); host.who(); host.close(view); host.end();
import { setSystemTime } from "bun:test";
import { drainMicrotasks } from "bun:jsc";

export const HOST_LIMIT = 1024;
export type Answer = { after: number; value?: unknown; error?: string } | "cut" | "never";
type View = { view: any; open: boolean; cx: any; due: boolean; drawn: number; errors: string[] };
type Task = { api: string; who: string; view: View | null; at?: number; every?: number; run?: () => void };

// The mod's line that asked: the first one outside the stand-ins and lib/repeat.js.
let inTimer = "";
function caller(): string {
  for (const line of String(new Error().stack).split("\n")) {
    const m = line.match(/\/(mods\/[^?:)]+)(?:\?[^:)]*)?:(\d+)/);
    if (m && !/\/(repeat|live)\.js$/.test(m[1]!)) return m[1] + ":" + m[2];
  }
  return inTimer || "?";
}

export function hostTasks({ answer = () => ({ after: 40 }) as Answer, limit = HOST_LIMIT, start = Date.UTC(2026, 0, 5, 22) }:
  { answer?: (api: string, args: any[], n: number) => Answer; limit?: number; start?: number } = {}) {
  let now = start, seq = 0, calls = 0, running: View | null = null, most = 0;
  const tasks = new Map<number, Task>();
  const refused: string[] = [];
  setSystemTime(new Date(now));

  // Whose code runs now: what it starts is its own (an answer to another view's call runs in that view's name, as in Herdr).
  const as = (view: View | null, fn: () => void) => {
    const was = running;
    running = view;
    try { fn(); drainMicrotasks(); } finally { running = was; }
  };
  const add = (task: Omit<Task, "who" | "view">): number => {
    if (tasks.size >= limit) {
      refused.push(task.api);
      throw new RangeError(task.api + " exceeded the per-runtime outstanding host task limit of " + limit);
    }
    tasks.set(++seq, { ...task, who: caller(), view: running });
    most = Math.max(most, tasks.size);
    return seq;
  };
  const handle = (id: number) => ({ cancel: () => { tasks.delete(id); }, is_done: () => !tasks.has(id) });
  const stale = (v: View) => { if (!v.open) throw new TypeError("this cx belongs to a view that closed"); };

  const call = (api: string) => (...args: any[]) => {
    const a = running && !running.open ? "never" : answer(api, args, calls++);
    let done!: (v: unknown) => void, fail!: (e: Error) => void;
    const p: any = new Promise((r, j) => { done = r; fail = j; });
    const id = add({ api });
    const task = tasks.get(id)!;
    p.catch(() => {}); // a call nobody waits for: a line in Herdr's log, not a failed test
    p.cancel = () => { if (tasks.delete(id)) done([]); };
    // exec and hc are stopped by Herdr itself after their timeout (30 s unless given); a file read has no limit
    const timeout = api === "exec" ? args[2]?.timeout ?? 30000 : api === "hc" ? 30000 : 0;
    if (a === "never") { if (timeout) { task.at = now + timeout; task.run = () => fail(new Error(api + " took longer than " + timeout / 1000 + " s and was stopped")); } }
    else if (a === "cut") { task.at = now + 40; task.run = () => {}; }
    else { task.at = now + a.after; task.run = () => (a.error ? fail(new Error(a.error)) : done(a.value)); }
    return p;
  };

  const cxOf = (v: View): any => {
    const timer = (api: string, every: boolean) => (ms: number, fn: (cx: any) => unknown) => {
      stale(v);
      const id = add({ api, at: now + ms, ...(every ? { every: Math.max(ms, 1) } : {}), run: () => { fn(v.cx); } });
      return handle(id);
    };
    const own: Record<string, unknown> = {
      notify: () => { stale(v); v.due = true; },
      sleep: (ms: number) => { stale(v); return new Promise<void>((done) => { add({ api: "cx.sleep", at: now + ms, run: () => done() }); }); },
      spawn: (fn: (cx: any) => unknown) => {
        stale(v);
        const id = add({ api: "cx.spawn" });
        const p: any = fn(v.cx);
        if (typeof p?.then === "function") p.then(() => tasks.delete(id), () => tasks.delete(id)); else tasks.delete(id);
        return handle(id);
      },
      timer: { after: timer("cx.timer.after", false), every: timer("cx.timer.every", true) },
      focus_handle: () => ({ focus() {}, is_focused: () => false, contains_focused: () => false }),
      new: (_c: unknown, p: unknown) => p,
      view: undefined, heading: undefined, // a part drawn with cx where it takes its options
    };
    return new Proxy(own, { get: (t, k) => (k in t ? t[k as string] : k === "then" ? undefined : () => undefined) });
  };

  const draw = (v: View) => {
    if (!v.due || !v.open || now - v.drawn < 1000) return;
    v.due = false;
    v.drawn = now;
    as(v, () => { try { v.view.render?.(v.cx); } catch (e: any) { v.errors.push(String(e?.stack ?? e)); } });
  };
  const views: View[] = [];

  // Runs everything due by now, oldest first; a timer.every waits anew from here: none is run twice for time slept.
  const turn = () => {
    const due = [...tasks].filter(([, t]) => t.at !== undefined && t.at <= now).sort((a, b) => a[1].at! - b[1].at!);
    for (const [id, t] of due) {
      if (!tasks.has(id)) continue;
      inTimer = t.who;
      as(t.view, () => { try { t.run?.(); } catch (e: any) { t.view?.errors.push(String(e?.stack ?? e)); } });
      if (t.every) t.at = now + t.every; else tasks.delete(id);
    }
    inTimer = "";
    for (const v of views) draw(v);
  };

  return {
    herdr: Object.fromEntries(["exec", "hc", "readTextFile", "writeTextFile", "watchFolder", "nextCommand", "knownAgents"].map((n) => [n, call(n)])),
    call, refused, views,
    open(view: any, given: unknown = {}): View {
      const v: View = { view, open: true, cx: null, due: true, drawn: -Infinity, errors: [] };
      v.cx = cxOf(v);
      views.push(v);
      as(v, () => { view.init?.(given, v.cx); });
      draw(v);
      return v;
    },
    // A closed view's work goes with it, and what it waited for never comes.
    close(v: View) {
      v.open = false;
      views.splice(views.indexOf(v), 1);
      for (const [id, t] of tasks) if (t.view === v) tasks.delete(id);
    },
    async advance(ms: number) {
      const end = now + ms;
      for (let n = 1; now < end; n++) {
        let next = end;
        for (const t of tasks.values()) if (t.at !== undefined && t.at < next) next = t.at;
        now = Math.min(end, Math.max(now + 10, next));
        setSystemTime(new Date(now));
        turn();
        if (n % 50 === 0) await new Promise((r) => setImmediate(r)); // what isn't Herdr's (node:fs)
      }
    },
    asleep(ms: number) { now += ms; setSystemTime(new Date(now)); turn(); },
    held: () => tasks.size,
    most: () => most,
    // How many each line holds, most first.
    who(): [string, number][] {
      const n = new Map<string, number>();
      for (const t of tasks.values()) n.set(t.who + " " + t.api, (n.get(t.who + " " + t.api) ?? 0) + 1);
      return [...n].sort((a, b) => b[1] - a[1]);
    },
    end() { for (const v of [...views]) v.open = false; views.length = 0; tasks.clear(); setSystemTime(); },
  };
}
