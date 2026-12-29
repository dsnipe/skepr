// The search's sessions: Assistants, leads and the roles the person gave, wherever they are, and (to go back to) whichever
// session came before. core/search.js orders them; here they are gathered from what Herdr knows, and opened.
import { machines, run, shared } from "herdr";
import { panes, spaces, terminals } from "./live.js";
import { LEADS, ROLE, builtInRole, leads, ownerOf, roleOf, whoIs } from "./core/roles.js";
import { chatPane } from "./core/spaces.js";
import { leadBy, leadPlaces, leadViewOf } from "./lead-tab.js";
import { isSession, visit } from "./recent.js";
import { openTaskDialog } from "./task-dialog.js";

const machineOf = (id) => (String(id ?? "").includes("/") ? String(id).split("/")[0] : null);
// A label holds its own machine's id, without the "<machine>/" an app id has.
const on = (machine, id) => (id && machine && !String(id).includes("/") ? `${machine}/${id}` : id);

// Every session, unordered: { kind, key, tab, pane, address, named, role, on, label, space, project, fields }.
// nameOf(space): what the sidebar calls a space; machineName(m).
export function sessions({ nameOf, machineName }) {
  const remote = machines().some((m) => m.name); // one machine: its name would match letters on every row
  const all = terminals(), ps = panes(), places = leadPlaces(), list = shared(LEADS), topics = shared("tabbar.topics") !== false;
  const paneOf = new Map(ps.map((p) => [p.pane, p]));
  const tabs = new Map(spaces().flatMap((space) => space.tabs.map((tab) => [tab.id, { space, tab }])));

  const found = all.filter(isSession).map((k) => {
    const m = machineOf(k.address);
    const chat = paneOf.get(chatPane(k));
    const pane = chat?.mod === "chat" ? chat : ps.find((p) => p.terminal === k.address && !leadViewOf(p));
    const lead = leads(list, k) || Boolean(leadBy(k.address, places));
    // its own tab: where its chat or pane is, else the one its label names, else (a lead) the one the left panel knows
    const tab = [pane?.tab, on(m, k.labels?.["herdr.coordinator.tab"]), on(m, k.labels?.["herdr.tab"]), lead ? leadBy(k.address, places)?.tab : null]
      .find((t) => tabs.has(t)) ?? null;
    return { k, lead, tab, pane: pane?.tab === tab ? pane.pane : null };
  });
  // an Assistant's chat waiting for its first message has a tab and no session
  for (const slot of Object.values(shared("coordinator.slots") ?? {})) {
    if (paneOf.get(slot.pane)?.tab !== slot.tab || !tabs.has(slot.tab) || found.some((x) => x.tab === slot.tab)) continue;
    found.push({ k: null, lead: leads(list, null, slot.tab), tab: slot.tab, pane: slot.pane });
  }

  const inTab = new Map();
  for (const x of found) if (x.tab && x.k) inTab.set(x.tab, [...(inTab.get(x.tab) ?? []), x.k]);

  return found.map(({ k, lead, tab, pane }) => {
    const at = tabs.get(tab);
    const m = k ? machineOf(k.address) : machineOf(tab);
    const spaceId = at?.space.id ?? on(m, k?.labels?.["herdr.task.space"] ?? k?.labels?.["herdr.space"]);
    const space = at?.space ?? spaces().find((s) => s.id === spaceId) ?? null;
    const project = places?.titles?.[space?.id] ?? null;
    // the tab's name is one session's only (core/roles.js ownerOf)
    const name = at && (!k || ownerOf(inTab.get(tab) ?? []) === k) ? at.tab.name : null;
    const who = k ? whoIs(k, { lead, name, program: k.program?.name ?? null, topics })
      : { role: builtInRole(null, { waiting: true, lead }), on: null };
    const role = k ? roleOf(k, { lead }) : who.role;
    const named = Boolean(role) && role !== ROLE.worker && role !== ROLE.reviewer;
    const spaceText = space ? nameOf(space) : null;
    const key = k ? k.address : `tab:${tab}`;
    return { kind: "session", key: `p:${key}`, session: key, tab, pane, address: k?.address ?? null, named, role, on: who.on,
      label: [who.role, who.on].filter(Boolean).join(" · ") || k?.program?.name || "Agent",
      space: spaceText, spaceId: space?.id ?? null, project, machine: m,
      fields: [who.role, who.on, k?.name, spaceText, project, remote ? machineName(m) : null] };
  });
}

// To a session: its own tab, wherever it is (a lead's too, never its view in another space); one with no tab is peeked at.
export function goSession(r) {
  const space = spaces().find((s) => s.tabs.some((t) => t.id === r.tab));
  if (space) {
    if (!space.active) run("space.select", { id: space.id });
    run("tab.select", { id: r.tab });
    if (r.pane) run("pane.focus", { pane: r.pane });
    visit({ key: r.session, tab: r.tab });
  } else if (r.address) return openTaskDialog({ terminal: r.address, title: r.label }, "term");
}
