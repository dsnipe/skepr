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

// The tab bar's other entries, with the tab bar's own means handed in. Assistant goes to the shown space's Assistant tab,
// as the + menu does, and makes one only where there is none.
export function barCommand(c, { spaces, coordinatorTab, openCoordinator, openSettings }) {
  if (c === "settings") return openSettings();
  if (c !== "assistant") return;
  const space = spaces().find((s) => s.active);
  if (!space) return;
  const tab = coordinatorTab(space);
  if (tab) run("tab.select", { id: tab.id });
  else openCoordinator(space, true);
}

// A command of the palette's about the Tasks panel; false: not one.
export function tasksCommand(c) {
  const at = Date.now();
  if (c === "tasks") showTasks();
  else if (c === "tasks-new") openNewTask({ preset: { key: String(shared("tasks.scope") ?? "").split("::goal::")[0] }, later: false, from: "tasks" });
  else if (c === "tasks-search") { showTasks(); setShared("tasks.menureq", { key: "search", at }); }
  // tasks-show-<status>: the filter row's chip. tasks-group-<how>: its menu's Group by. Both are seen on the task list.
  else if (c.startsWith("tasks-show-")) { showTasks(); setShared("tasks.view", "list"); setShared("tasks.filterreq", { key: c.slice(11), at }); }
  // (groups are drawn under All statuses only, outside Archived: asking for that filter leaves both)
  else if (c.startsWith("tasks-group-")) { showTasks(); setShared("tasks.view", "list"); setShared("tasks.filterreq", { key: "all", at }); setShared("tasks.group", c.slice(12)); }
  else return false;
  return true;
}
