// Who leads which space of the window: what the tab bar needs for the lead's small pinned tab (lib/lead-tab.js LEAD_PLACES).
// Pure: no herdr import, no file, no clock; nothing here throws. Contract: docs/projects/sidebar-contract.md section 24.
import { parseLead, readRoot } from "./lead-icons.js";
import { projectGroups } from "./project-groups.js";
import { leadIn } from "./project-header.js";
import { colourHex } from "./project-colour.js";

const machineOf = (id) => id.slice(0, Math.max(id.lastIndexOf("/"), 0));

// given:
//   text, machine   projects.json and this machine's core name
//   window          the open spaces and machines, as projectGroups takes them
//   spaces          [[canonical id, SpaceInfo]], in the window's order
//   boundTo(space, project)  whether herdr-task keeps which session leads there (project-lead.js)
//   data            the window's lists (project-header.js windowSessions)
//   worktrees       [[worktree space's window id, its repo's main space's]]: a worktree goes where that one goes
// -> { machine, leads: { <project>: { title, dark, light, address, space, tab, assistant, away? } }, spaces: { <window space id>: <project> },
//      titles: { <window space id>: <project title> } (every project's spaces, led or not: the search names them by it) }
// A project whose lead's session is closed, or whose lead's space is closed, has no entry, and its spaces none in `spaces`. One whose lead is
// on a machine that isn't connected has `away` and no address: nothing about it is known now. null: the file or the lists couldn't be read, so nothing is said.
export function leadPlacesOf({ text, machine, window, spaces, boundTo, data, worktrees = [] }) {
  const out = { machine, leads: {}, spaces: {}, titles: {} };
  try {
    const root = readRoot(text);
    if (!root) return out;
    const open = new Map(spaces), ids = [...open.keys()];
    const groups = projectGroups(text, machine, ids, window).groups;
    for (const g of groups) {
      const colours = { dark: colourHex(g.project, true, text), light: colourHex(g.project, false, text) };
      const all = [...(g.lead ? [g.lead.space] : []), ...g.members].filter((id) => open.has(id)).map((id) => open.get(id).id);
      for (const id of all) out.titles[id] = g.title;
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
    for (const [tree, main] of worktrees) {
      if (out.titles[main]) out.titles[tree] = out.titles[main];
      else delete out.titles[tree];
    }
    return out;
  } catch {
    return null;
  }
}
