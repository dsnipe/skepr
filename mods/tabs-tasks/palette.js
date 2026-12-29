// The entries Skepr adds to Herdr's command palette (this mod's mod.json "palette"), done here since this bar always
// is: a mod's command needs a shown copy, and the Tasks panel is often closed. The panel takes what it is asked from
// shared state, as from its own menus (mods/tasks-menu), and reads an ask made just before it came up.
// The palette reads every mod.json whether its add-on is on or not, so only what is always on is listed there.
import { run, shared, setShared, closeOverlay } from "herdr";
import { closeTaskDialog } from "./task-dialog.js";
import { openNewTask } from "./new-task-open.js";

// The Tasks panel in front, on its list of tasks: not an opened task, and not behind the Plan's dialog.
function showTasks() {
  const plan = shared("plan.shown");
  if (plan) { setShared("plan.shown", null); closeOverlay(plan); }
  closeTaskDialog();
  run("layout.select", { stack: "tasks", child: "tasks-list" });
  run("layout.select", { stack: "panel-body", child: "tasks" });
  run("layout.show", { id: "panel" });
}

// A command of the palette's about the Tasks panel; false: not one.
export function tasksCommand(c) {
  const at = Date.now();
  if (c === "tasks") showTasks();
  else if (c === "tasks-new") openNewTask({ preset: { key: shared("tasks.scope") ?? "" }, later: false, from: "tasks" });
  else if (c === "tasks-search") { showTasks(); setShared("tasks.menureq", { key: "search", at }); }
  // tasks-show-<status>: the filter row's chip. tasks-group-<how>: its menu's Group by. Both are seen on the task list.
  else if (c.startsWith("tasks-show-")) { showTasks(); setShared("tasks.view", "list"); setShared("tasks.filterreq", { key: c.slice(11), at }); }
  else if (c.startsWith("tasks-group-")) { showTasks(); setShared("tasks.view", "list"); setShared("tasks.group", c.slice(12)); }
  else return false;
  return true;
}
