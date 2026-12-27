// The project's lead as a small pinned tab in every space of its project (SF-223). In the lead's own space it is the lead's real
// tab; in the others it holds one more view of the lead's chat (mods/chat, props { terminal, copy: true, lead }), which never owns
// the lead: closing it leaves the lead running. The left panel (mods/projects-sidebar) says who leads which space; the tab
// bar (mods/tabs-tasks/lead-keeper.js) makes those tabs, keeps them last in Herdr's order and takes them away.
// Such a tab is known by its chat pane's name, which Herdr keeps: after a restart, and in another window, it is the same tab.
// Shared: the source is lib/lead-tab.js; bin/sync-shared copies it into each mod in lib/COPIES.
// Edit lib/lead-tab.js, never a mod's copy, then run bin/sync-shared.

import { openOverlay, run, shared } from "herdr";
import { panes, spaces } from "./live.js";

// Shared state, written by the left panel: { machine, leads: { <project>: { title, dark, light, address, space, tab, assistant, away? } },
// spaces: { <space id>: <project> } }, every id as this window writes it.
//   machine    this computer's core name: whose tabs this window keeps (leadMakerOf)
//   address    the lead's session, null while it has none (restarting, not started yet)
//   space, tab where it lives; assistant: that is the space's Assistant, whose tab stays the Assistant's
//   away       its machine isn't connected now
// Null: the left panel hasn't said yet.
export const LEAD_PLACES = "projects-sidebar.lead-places";
export const leadPlaces = () => shared(LEAD_PLACES) ?? null;

// "lead-tab:<project>@<machine>": the computer whose window made it. Two computers can show one space and know different projects, so
// each takes away only its own tabs.
const NAME = "lead-tab:";
export const leadPaneName = (project, machine) => `${NAME}${project}@${machine}`;
const nameOf = (p) => (p?.mod === "chat" && typeof p.name === "string" && p.name.startsWith(NAME) ? /^([^@]*)@?(.*)$/s.exec(p.name.slice(NAME.length)).slice(1) : null);
// The project whose lead a pane is a view of, or null; and the computer that made it.
export const leadViewOf = (p) => nameOf(p)?.[0] ?? null;
export const leadMakerOf = (p) => nameOf(p)?.[1] ?? null;

// The lead of a space's project: its entry, its project, and whether the space is its own (home); null: no project, or no lead.
export function leadOf(spaceId, places = leadPlaces()) {
  const project = places?.spaces?.[spaceId], lead = project && places.leads?.[project];
  return lead ? { ...lead, project, home: lead.space === spaceId } : null;
}

// A space's pinned lead tab: { id, project, lead, pane } (pane: the view's; null for the lead's real tab), or null.
// "Assistant · Lead" has none in its own space: the Assistant's tab is there already.
export function leadTabOf(space, ps = panes(), places = leadPlaces()) {
  if (!space) return null;
  const lead = leadOf(space.id, places), ids = new Set((space.tabs ?? []).map((t) => t.id));
  if (lead?.home) return !lead.assistant && ids.has(lead.tab) ? { id: lead.tab, project: lead.project, lead, pane: null } : null;
  const view = ps.find((p) => ids.has(p.tab) && leadViewOf(p));
  return view ? { id: view.tab, project: leadViewOf(view), lead: lead?.project === leadViewOf(view) ? lead : null, pane: view.pane } : null;
}

// Whether a tab is its space's pinned lead tab, the real one too: it isn't closed as other tabs are. Not the real one once its
// session has ended (a shell may run on there), and not a view of a lead this window knows nothing of: those close as any tab.
export const pinnedLead = (tabId) => {
  const at = leadTabOf(spaces().find((s) => s.tabs.some((t) => t.id === tabId)));
  return at?.id === tabId && at.lead && (at.pane || at.lead.address) ? at : null;
};
// Whether a tab is only a view of a lead: it doesn't count as one of its space's own.
export const onlyLeadView = (tabId, ps = panes()) => {
  const own = ps.filter((p) => p.tab === tabId);
  return own.length > 0 && own.every(leadViewOf);
};

// Whose lead a session is: { project, ... }, or null.
export function leadBy(address, places = leadPlaces()) {
  const found = address && Object.entries(places?.leads ?? {}).find(([, l]) => l.address === address);
  return found ? { ...found[1], project: found[0] } : null;
}

// To a lead, by its session or its project, without leaving the space on screen: true when that space has its tab. False: go
// where the lead lives.
export function showLeadHere(who) {
  const view = leadTabOf(spaces().find((s) => s.active));
  if (!who || !view?.pane || !(view.project === who || view.lead?.address === who)) return false;
  run("tab.select", { id: view.id });
  run("pane.focus", { pane: view.pane });
  return true;
}

// Alt+0: the lead of the space on screen, the Assistant's tab where the Assistant leads.
export function showLead() {
  const space = spaces().find((s) => s.active), lead = leadOf(space?.id);
  const tab = leadTabOf(space)?.id ?? (lead?.home ? lead.tab : null);
  if (tab && space.tabs.some((t) => t.id === tab)) run("tab.select", { id: tab });
}

// What a notice about a lead runs when it is clicked: the tab bar takes the person there (inbox.js toAlert), in place when the
// space on screen has the lead's tab. Null for any other session.
export const leadNotice = (address) => (leadBy(address) ? { name: `tabs-tasks.alert-${address.replace(/\//g, "~")}` } : null);

// Stop lead…: asks first, from any space of the project.
export function stopLead(lead) {
  if (!lead?.address) return;
  openOverlay({ mod: "confirm-chat", kind: "dialog", width: 400, height: 168, props: {
    title: `Stop the lead of ${lead.title}?`,
    detail: lead.assistant ? "The Assistant of its space ends, and what it is doing now stops." : "Its session ends, and what it is doing now stops.",
    verb: "Stop lead", command: { name: "terminal.kill", args: { terminal: lead.address } } } });
}
