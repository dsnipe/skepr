// Tasks' watcher (herdr-task tick), run from the tab bar because it is always loaded: starts
// queued tasks once they can go and marks merged ones done. Every 15 s, and a moment after a
// task's agent changes state; and it keeps the automations scheduler (herdr-automations) running,
// which does the same while the window is closed. Here, and on each other machine that has tasks (the ones
// `herdr-task --on` installed itself on). Owned by mods/tasks; the tick itself is cheap when
// nothing waits, and only one runs at a time.

import { exec, appHome, run } from "herdr";
import { terminals, spaces } from "./live.js";
import { coordinatorTab } from "./coordinator.js";
import { serviceRuns } from "./service.js";
import { SH, remoteMachines } from "./core/paths.js";
import { every, go } from "./repeat.js";
import { Once } from "./once.js";

const CLI = () => `${appHome()}/mods/tasks/bin/herdr-task`;
// A tick may take 2 minutes, then Herdr stops it and the next round runs (SF-135; exec's own default is 30 s).
const LIMIT = { timeout: 120_000 };
// One round at a time, which can't stick (once.js). Its time starts anew before each exec, so only one that outlives
// its own limit gives the round up.
const round = new Once(LIMIT.timeout + 30_000);
let soon = 0, seen = null, rounds = 0; // soon: since when a tick on change waits (its view may close first)

async function tick() {
  // Skepr's service ticks while it runs (lib/service.js).
  if (serviceRuns()) return;
  const n = round.take();
  if (!n) return;
  try {
    // About once a minute: the automations scheduler (herdr-automations) runs where automations are.
    const ensure = rounds++ % 4 === 0;
    const cli = async (...args) => {
      if (!round.keep(n)) return false; // given up on: a later round does the rest
      await exec(CLI(), args, LIMIT).catch(() => {});
      return true;
    };
    await cli("tick", "--json");
    if (ensure) await cli("scheduler", "--ensure", "--json");
    const r = await exec("sh", ["-c", SH + 'ls "$SHEP_TASKS/.remote" 2>/dev/null; true']).catch(() => null);
    // And each machine running an Assistant: its tick brings it back after a crash (herdr-task revive.py).
    const assisted = terminals().filter((k) => k.state === "live" && k.address.includes("/") && (k.labels?.["herdr.role"] === "coordinator" || k.labels?.["herdr.resume"]))
      .map((k) => k.address.split("/")[0]);
    for (const machine of new Set([...remoteMachines((r?.stdout ?? "").split("\n")), ...assisted])) {
      if (!(await cli("--on", machine, "tick", "--json"))) return;
      if (ensure) await cli("--on", machine, "scheduler", "--ensure", "--json");
    }
  } finally {
    round.done(n);
  }
}

export function startTick(cx) {
  every(cx, 15000, async () => tick());
  go(cx, async () => tick());
}

// From render: a task agent that finishes, stops or ends gets a tick two seconds later.
export function tickOnChange(cx) {
  keepNames();
  const now = terminals().filter((k) => k.labels?.["herdr.task"]).map((k) => `${k.address}:${k.state}:${k.status}`).join(",");
  if (now === seen) return;
  const first = seen === null;
  seen = now;
  if (first || Math.abs(Date.now() - soon) < 5000) return;
  soon = Date.now();
  cx.timer.after(2000, (cx) => { soon = 0; go(cx, async () => tick()); });
}

// An unnamed space is called after its first terminal and follows it. In a space with a
// coordinator (often parked in a chat, so without a pane) that first terminal can be a task's
// worker in its worktree, and the space would turn into "task-3-...". So such a space keeps the
// name it has: given once, as Herdr's own name for it (its folder's, when a worker has already
// taken over, or when Herdr's is "~": "Home" at home, else the folder's).
const pinned = new Set();
function keepNames() {
  for (const s of spaces()) {
    if (s.named || pinned.has(s.id) || !s.tabs?.length) continue;
    const m = s.machine ?? null;
    const local = (id) => (m && String(id).startsWith(`${m}/`) ? String(id).slice(m.length + 1) : id);
    const tasks = terminals().some((k) => k.state === "live" && k.labels?.["herdr.task"] && k.labels?.["herdr.space"] === local(s.id)
      && (k.address.includes("/") ? k.address.split("/")[0] : null) === m);
    if (!tasks && !coordinatorTab(s)) continue;
    const parts = String(s.folder ?? "").split("/").filter(Boolean);
    const atHome = /^(home\/[^/]+|Users\/[^/]+|root)$/.test(parts.join("/"));
    const base = atHome ? "Home" : parts.pop();
    const name = (tasks || s.name === "~") && base ? base : s.name;
    if (!name) continue;
    pinned.add(s.id);
    run("space.rename", { id: s.id, name });
  }
}
