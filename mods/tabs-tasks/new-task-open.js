// Opens the new-task form (mods/task-new, SF-67) from Tasks and from the Plan. props: { preset: { key (a scope), machine,
// folder }, later (For later already chosen), from ("tasks" or "plan") }. Once it adds a task it writes shared
// "tasks.added" = { machine, folder, ref, later, at }, which the opener shows.
// Shared: the source is lib/new-task-open.js; bin/sync-shared copies it into each mod in lib/COPIES.
import { openOverlay } from "herdr";

export function openNewTask(props) {
  openOverlay({ mod: "task-new", kind: "dialog", modal: true, width: 560, height: 680, props });
}
