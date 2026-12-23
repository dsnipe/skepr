// Opens Insights (mods/shepherdr-insights), the panel beside Tasks: from the tab strip, the Tasks menu and the palette. With a
// project picked where it is opened from (the Plan, else the Tasks panel while it shows; "plan.showing" is what the Plan shows), Insights takes that one:
// shared "insights.open" = { project: its slug or "", at }.
// Shared: the source is lib/insights-open.js; bin/sync-shared copies it into each mod in lib/COPIES.
import { layout, run, shared, setShared, closeOverlay } from "herdr";

const find = (node, id) => {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
};

// A scope as Tasks and the Plan keep it: "p:&lt;slug&gt;", with "::goal::…" after it when a goal is picked.
const projectIn = (scope) => (typeof scope === "string" && scope.startsWith("p:") ? scope.slice(2).split("::goal::")[0] : "");

export function openInsights() {
  const plan = shared("plan.shown");
  const root = layout(), panel = find(root, "panel");
  const tasks = panel && !panel.hidden && find(root, "panel-body")?.active === "tasks";
  const project = projectIn(plan ? shared("plan.showing") : tasks ? shared("tasks.scope") : null);
  if (plan) closeOverlay(plan); // the Plan is a dialog over the window: the panel is behind it
  setShared("insights.open", { project, at: Date.now() });
  run("layout.select", { stack: "panel-body", child: "shepherdr-insights" });
  run("layout.show", { id: "panel" });
}
