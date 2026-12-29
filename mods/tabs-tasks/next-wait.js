// The next-wait key (Cmd+Y, SF-269): opens the next thing that waits on the person, from every space and machine. The Tasks
// panel has the list and its order (Waits on you) and opens the card (mods/tasks takeTurn()); this asks it, from the tab bar,
// which is always loaded. shared "tasks.turn" = { at, pane (where the keyboard goes back to), tasks (it was in the panel) }.
// Shared: the source is lib/next-wait.js; bin/sync-shared copies it into each mod in lib/COPIES.
import { focused, run, setShared, shared } from "herdr";
import { count, readyCount } from "./inbox.js";
import { NOTHING_WAITS } from "./core/turn.js";
import { toast } from "./ui.js";

export function nextWait() {
  // a task whose agent asks is in the list before its question is known here
  const asks = (shared("inbox.tasks") ?? []).some((x) => x.kind === "asks");
  if (!count() && !readyCount() && !asks) { toast({ title: NOTHING_WAITS, level: "info" }); return; }
  setShared("tasks.turn", { at: Date.now(), pane: focused()?.pane ?? null, tasks: shared("keyboard.holder")?.who === "tasks" });
  run("layout.select", { stack: "panel-body", child: "tasks" });
  run("layout.show", { id: "panel" });
}
