// Who leads which space of the window: what the tab bar needs for the lead's small pinned tab (lib/lead-tab.js LEAD_PLACES).
// Pure: no herdr import, no file, no clock; nothing here throws. Contract: docs/projects/sidebar-contract.md section 24.
import { parseLead, readRoot } from "./lead-icons.js";
import { projectGroups, soloProjects, windowAliases } from "./project-groups.js";
import { leadIn } from "./project-header.js";
import { colourHex } from "./project-colour.js";

const machineOf = (id) => id.slice(0, Math.max(id.lastIndexOf("/"), 0));

// given:
//   text, machine   projects.json and this machine's core name
//   window          the open spaces and machines, as projectGroups takes them
//   spaces          [[canonical id, SpaceInfo]], in the window's order
//   boundTo(space, project)  whether herdr-task keeps which session leads there (project-lead.js)
//   data            the window's lists (project-header.js windowSessions)
// -> { machine, leads: { <project>: { title, dark, light, address, space, tab, assistant, away? } }, spaces: { <window space id>: <project> } }
// A project whose lead's session is closed, or whose lead's space is closed, has no entry, and its spaces neither. One whose lead is
// on a machine that isn't connected has `away` and no address: nothing about it is known now. null: the file or the lists couldn't be read, so nothing is said.
export function leadPlacesOf({ text, machine, window, spaces, boundTo, data }) {
  const out = { machine, leads: {}, spaces: {} };
  try {
    const root = readRoot(text);
    if (!root) return out;
    const open = new Map(spaces), ids = [...open.keys()];
    const groups = projectGroups(text, machine, ids, window).groups;
    // a project of one open space has no heading, but its lead's own tab is pinned all the same
    const reopened = windowAliases(text, machine, window);
    for (const [id, { project, title }] of Object.entries(soloProjects(text, machine, ids, window))) {
      const lead = parseLead(root.projects[project]?.lead, root.machine, machine);
      const home = lead && (lead.space === id || reopened[id] === lead.space);
      groups.push({ project, title, lead: home ? { space: id, tab: lead.tab } : null, members: home ? [] : [id] });
    }
    for (const g of groups) {
      const colours = { dark: colourHex(g.project, true, text), light: colourHex(g.project, false, text) };
      const all = [...(g.lead ? [g.lead.space] : []), ...g.members].filter((id) => open.has(id)).map((id) => open.get(id).id);
      if (!g.lead) {
        const ref = parseLead(root.projects[g.project]?.lead, root.machine, machine);
        if (!ref || window?.machines?.[machineOf(ref.space)] !== false) continue;
        out.leads[g.project] = { title: g.title, ...colours, address: null, space: null, tab: null, assistant: ref.tab === null, away: true };
      } else {
        const w = open.get(g.lead.space);
        const { session, tabs, lost } = leadIn(w, { tab: g.lead.tab, project: g.project, bound: boundTo(w, g.project) }, data);
        const tab = session?.tab ?? tabs[0] ?? null;
        if (lost || (g.lead.tab && !tab)) continue;
        out.leads[g.project] = { title: g.title, ...colours, address: session?.address ?? null, space: w.id, tab, assistant: g.lead.tab === null };
      }
      for (const id of all) out.spaces[id] = g.project;
    }
    return out;
  } catch {
    return null;
  }
}
