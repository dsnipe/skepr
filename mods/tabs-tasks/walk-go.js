// A step of Alt+Up/Down ("main") or Alt+Shift+Up/Down ("all") from where the person is (walk.js says where to).
import { focused, machines, run, shared } from "herdr";
import { spacesWithChats as spaces } from "./parked.js";
import { agents, panes, terminals } from "./live.js";
import { on as addonOn } from "./addons.js";
import { leadTabOf, leadViewOf, onlyLeadView } from "./lead-tab.js";
import { STOPS, spaceStops, stepStop, walkStops } from "./walk.js";

// The left panel's stops; with none said (no Projects, or the panel is still starting), every space in Herdr's order.
function stopsNow(open) {
  const said = addonOn("projects") ? shared(STOPS) : null;
  if (Array.isArray(said?.main) && Array.isArray(said?.all)) return said;
  const data = { agents: agents(), terminals: terminals(), panes: panes(), slots: shared("coordinator.slots") };
  return walkStops([{ project: null, spaces: open.map((s) => spaceStops(s, data, { leadTab: leadTabOf(s)?.id, isView: leadViewOf })) }]);
}

export function walk(which, step) {
  const layouts = machines();
  const away = (m) => Boolean(m) && layouts.some((k) => k.name === m && k.layout !== "ready");
  const open = spaces().filter((s) => !away(s.machine));
  const tabs = new Set(open.flatMap((s) => s.tabs.map((t) => `${s.id} ${t.id}`)));
  const stops = stopsNow(open)[which].filter((s) => tabs.has(`${s.space} ${s.tab}`)); // closed since it was said
  const space = spaces().find((s) => s.active), tab = space?.tabs.find((t) => t.active)?.id;
  // From the lead only on its view itself: a session put beside it counts from where it is.
  const pane = focused()?.pane, inTab = panes().filter((p) => p.tab === tab);
  const on = inTab.find((p) => p.pane === pane) ?? (onlyLeadView(tab) ? inTab[0] : null);
  const view = leadViewOf(on) ?? null;
  const to = stepStop(stops, { space: space?.id, tab, pane, view }, step);
  if (!to) return;
  if (to.pane && panes().some((p) => p.pane === to.pane)) return run("pane.focus", { pane: to.pane });
  run("space.select", { id: to.space });
  run("tab.select", { id: to.tab });
}
