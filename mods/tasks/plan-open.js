// Opens the Plan (mods/plan, SF-44) as a dialog (SF-77): the window behind it is dimmed, and Esc or a click beside it
// closes it. One Plan at a time: an open one is closed first, or two dialogs would stack. `dialog: true` tells the mod
// it is one: a Plan kept from when it was a floating window comes back without it and closes itself.
// Shared: the source is lib/plan-open.js; bin/sync-shared copies it into each mod in lib/COPIES.
import { openOverlay, closeOverlay, shared } from "herdr";

export function openPlan() {
  const open = shared("plan.shown");
  if (open) closeOverlay(open);
  openOverlay({ mod: "plan", kind: "dialog", width: 640, height: 0.8, props: { dialog: true } });
}
