// The project structure the sidebar draws (stage 2): which spaces form a project, in what order, under what header.
// Pure: no herdr import, no file, no clock; nothing here throws or writes. Contract: docs/projects/sidebar-contract.md section 8.
import { canonical, parseLead, readRoot } from "./lead-icons.js";
import { aliases, fileInputs, norm, resolve } from "./space-identity.js";

const DEFAULT_ICON = "⭐";
const isText = (v) => typeof v === "string" && v !== "";
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

const plain = (ids) => {
  const list = Array.isArray(ids) ? ids.filter(isText) : [];
  return { groups: [], ungrouped: list, layout: list.map((id) => ({ id })) };
};

const machineOf = (id) => id.slice(0, Math.max(id.lastIndexOf("/"), 0));

// The open spaces as the view knows them, { rows: [[canonical id, name, folder]], complete, machines? }, or null when there is
// nothing usable: then no recorded id is resolved and the structure comes from the ids alone.
function readWindow(win) {
  if (!isObject(win) || !Array.isArray(win.rows)) return null;
  const text = (v) => (typeof v === "string" ? v : "");
  const rows = win.rows.filter((r) => Array.isArray(r) && isText(r[0])).map((r) => [r[0], text(r[1]), text(r[2])]);
  return { rows, complete: win.complete === true, machines: isObject(win.machines) ? win.machines : undefined };
}

// What every id the file records means in this window (space-identity.js): { states: { recorded id: resolution }, names } or null.
function identityOf(root, machine, win) {
  const open = readWindow(win);
  if (!open) return null;
  const file = fileInputs(root, machine);
  return { names: file.names, states: resolve({ ...file, live: open.rows, local: machine, complete: open.complete, machines: open.machines }) };
}

// (jsonText, machine, ids, window) -> { groups, ungrouped, layout }.
//   ids: the canonical ids of the window's space rows, in the order they are drawn today.
//   A project's spaces are its lead space (when it has a usable lead) and its members, in that order, as far as the window
//   has them and an earlier project has not taken them. Only a project with two or more such spaces is a group (a project of
//   one space gets no header, PJ-40 / SB-10; a project without a lead is a group all the same, its lead null); the spaces of any other project stay ungrouped, where they were.
//   groups: [{ project, title, icon, lead: { space, tab } | null, members }]; lead is null when the lead space is not in the
//     window or the project has no usable lead; tab is the lead tab's name or null (a bare space lead).
//   ungrouped: the other ids in their original order.
//   layout: the order to draw, [{ id } | { group: <project> }]: a group stands where its first space stood.
// Anything unusable gives no groups, every id ungrouped, the original order.
//   window (optional, contract section 18): the open spaces and the machines, see readWindow. With it a project stands on its
//     RECORDED spaces: two or more of them (those of the machines these ids are on), at least one open. A reopened space is its
//     open row and is listed in `reopened` ({ open id: recorded id }); one that is closed, ambiguous or unknown is listed in
//     `dead` ([{ id, name | null, state, role: "lead" | "member" }]). Both keys are absent when there is nothing to say.
export function projectGroups(jsonText, machine, ids, window) {
  const { solo: _solo, ...structure } = build(jsonText, machine, ids, window);
  return structure;
}

// (jsonText, machine, ids, window) -> { <canonical id>: { project, title } }: the open spaces of the projects that are NOT a group
// in these rows (a project of one space, with or without a lead: no header, SB-2 / SB-10), each with the first such project in
// the file's order that has it. A space a group took is never listed. The flat look draws a square in the project's colour on
// such a row (SB-51). The same arguments and identity rule as projectGroups; {} for anything unusable. Never throws.
export function soloProjects(jsonText, machine, ids, window) {
  return build(jsonText, machine, ids, window).solo;
}

function build(jsonText, machine, ids, window) {
  try {
    const list = Array.isArray(ids) ? ids.filter(isText) : [];
    const root = readRoot(jsonText);
    if (!root) return { ...plain(list), solo: {} };
    const inWindow = new Set(list);
    const identity = identityOf(root, machine, window);
    const here = new Set(list.map(machineOf)); // the machines of these rows: a dead id of another one is not shown among them
    const claimed = new Map(); // id (open or recorded) -> project slug
    const groups = [];
    const single = []; // [slug, title, open ids] of the projects that are not a group, in the file's order
    for (const [slug, project] of Object.entries(root.projects)) {
      if (!isObject(project)) continue;
      const lead = parseLead(project.lead, root.machine, machine);
      const recorded = lead ? [{ ref: lead.space, role: "lead" }] : [];
      for (const ref of Array.isArray(project.members) ? project.members : []) {
        if (!isText(ref) || ref.startsWith("tab:")) continue;
        const id = canonical(ref, root.machine, machine);
        if (id) recorded.push({ ref: id, role: "member" });
      }
      const open = new Map(); // open id -> role, in the file's order
      const dead = new Map(); // recorded id -> entry
      const reopened = {};
      for (const { ref, role } of recorded) {
        const found = identity?.states[ref];
        if (!found || found.state === "live" || found.state === "reopened") {
          const id = found?.state === "reopened" ? found.live : ref;
          if (!inWindow.has(id) || claimed.has(id)) continue;
          if (id !== ref) reopened[id] = ref;
          if (!open.has(id)) open.set(id, role);
        } else if (here.has(machineOf(ref)) && !claimed.has(ref) && !dead.has(ref)) {
          dead.set(ref, { id: ref, name: norm(identity.names[ref]) || null, state: found.state, role });
        }
      }
      if (!open.size || open.size + dead.size < 2) {
        if (open.size) single.push([slug, isText(project.title) ? project.title : slug, [...open.keys()]]);
        continue;
      }
      for (const id of [...open.keys(), ...dead.keys()]) claimed.set(id, slug);
      const leadSpace = [...open].find(([, role]) => role === "lead")?.[0];
      groups.push({
        project: slug,
        title: isText(project.title) ? project.title : slug,
        icon: isText(project.icon) ? project.icon : DEFAULT_ICON,
        lead: leadSpace ? { space: leadSpace, tab: lead.tab } : null,
        members: [...open.keys()].filter((id) => id !== leadSpace),
        ...(dead.size ? { dead: [...dead.values()] } : {}),
        ...(Object.keys(reopened).length ? { reopened } : {}),
      });
    }
    const placed = new Set();
    const layout = [];
    const ungrouped = [];
    for (const id of list) {
      const slug = claimed.get(id);
      if (slug === undefined) {
        ungrouped.push(id);
        layout.push({ id });
      } else if (!placed.has(slug)) {
        placed.add(slug);
        layout.push({ group: slug });
      }
    }
    const solo = {};
    for (const [project, title, open] of single) for (const id of open) if (!claimed.has(id) && !solo[id]) solo[id] = { project, title };
    return { groups, ungrouped, layout, solo };
  } catch {
    return { ...plain(ids), solo: {} };
  }
}

// The canonical ids the file records (leads, members, link ends, home), as a Set; empty for anything unusable. Never throws.
export function recordedSpaces(jsonText, machine) {
  try {
    const root = readRoot(jsonText);
    return new Set(root ? Object.keys(fileInputs(root, machine).recorded) : []);
  } catch {
    return new Set();
  }
}

// { open id: recorded id } for every recorded space that was reopened in this window (space-identity.js), whether or not its
// project is a group: where a mark of the file belongs now. {} for anything unusable. Never throws.
export function windowAliases(jsonText, machine, window) {
  try {
    const root = readRoot(jsonText);
    const identity = root ? identityOf(root, machine, window) : null;
    return identity ? aliases(identity.states) : {};
  } catch {
    return {};
  }
}

const QUIET = { rows: [], text: null, lead: null };

// What a group says about its recorded spaces that are not open (contract section 18):
//   rows: the dim rows under the header, [{ id: recorded id, label: "<name> · closed|ambiguous" }];
//   text: the header's count, "N spaces, M closed[, K ambiguous]", null when there is no dim row; N counts every recorded space;
//   lead: "lead closed" or "lead ambiguous", else null.
// A space of an unknown state (its machine's list cannot be told) is counted in N and is neither a row nor called closed.
export function goneSummary(group) {
  try {
    const dead = Array.isArray(group?.dead) ? group.dead : [];
    const shown = dead.filter((d) => d.state === "closed" || d.state === "ambiguous");
    if (!shown.length) return { ...QUIET };
    const open = (group.lead ? 1 : 0) + group.members.length;
    const count = (state) => shown.filter((d) => d.state === state).length;
    const parts = [`${open + dead.length} spaces`, ...["closed", "ambiguous"].filter(count).map((state) => `${count(state)} ${state}`)];
    const lead = shown.find((d) => d.role === "lead");
    return {
      rows: shown.map((d) => ({ id: d.id, label: `${d.name ?? d.id.slice(d.id.lastIndexOf("/") + 1)} · ${d.state}` })),
      text: parts.join(", "),
      lead: lead ? `lead ${lead.state}` : null,
    };
  } catch {
    return { ...QUIET };
  }
}

// Pinned sessions and their projects (sidebar contract section 13). Herdr pins sessions, not spaces, and a pinned session is drawn in
// the Pinned group above every space: its row names the project as a tag, and the space row inside the project's group says how
// many of its sessions are pinned above.
//   groups: projectGroups(...).groups; pins: [{ address, space: <canonical space id>, lead?: true }]; `lead` marks the session the
//   project's header stands for (a pinned lead keeps its own meaning and gets neither tag nor mark).
//   -> { tags: { <address>: { project, title, icon } | null }, above: { <canonical space id>: <count> } }
// An entry without a text address and a text space is ignored; a session is counted once. Never throws.
export function pinMarks(groups, pins) {
  const none = { tags: {}, above: {} };
  try {
    if (!Array.isArray(groups) || !Array.isArray(pins)) return none;
    const owner = new Map(); // canonical space id -> { project, title, icon }
    for (const g of groups) {
      if (!isObject(g) || !isText(g.project)) continue;
      const tag = { project: g.project, title: isText(g.title) ? g.title : g.project, icon: isText(g.icon) ? g.icon : DEFAULT_ICON };
      const spaces = [g.lead?.space, ...(Array.isArray(g.members) ? g.members : [])];
      for (const id of spaces) if (isText(id) && !owner.has(id)) owner.set(id, tag);
    }
    const tags = new Map();
    const above = new Map();
    for (const pin of pins) {
      try {
        if (!isObject(pin) || !isText(pin.address) || !isText(pin.space) || tags.has(pin.address)) continue;
        const tag = pin.lead === true ? undefined : owner.get(pin.space);
        tags.set(pin.address, tag ? { ...tag } : null);
        if (tag) above.set(pin.space, (above.get(pin.space) ?? 0) + 1);
      } catch {
        /* An entry that cannot be read is not marked. */
      }
    }
    return { tags: Object.fromEntries(tags), above: Object.fromEntries(above) };
  } catch {
    return none;
  }
}

// The tag on a pinned row: the project's icon and title, the title cut to 16 characters ("…" replaces the rest) so the row never wraps.
const TAG_TITLE_MAX = 16;
export function pinTagText(tag) {
  try {
    const title = [...String(tag.title)];
    const cut = title.length > TAG_TITLE_MAX ? title.slice(0, TAG_TITLE_MAX - 1).join("") + "…" : title.join("");
    return `${isText(tag.icon) ? tag.icon : DEFAULT_ICON} ${cut}`;
  } catch {
    return DEFAULT_ICON;
  }
}

// The tabs of a space that a tab lead names: same name, trimmed and NFC-normalised, case-sensitive (PJ-6); every one counts.
export function leadTabs(tabs, name) {
  try {
    const want = typeof name === "string" ? name.trim().normalize("NFC") : "";
    if (!want || !Array.isArray(tabs)) return [];
    return tabs.filter((tab) => typeof tab?.name === "string" && tab.name.trim().normalize("NFC") === want);
  } catch {
    return [];
  }
}

// The folded projects, kept as a JSON list of slugs (like the folded machines). Never throws.
export function parseFolded(text) {
  try {
    const list = JSON.parse(text);
    return Array.isArray(list) ? [...new Set(list.filter(isText))] : [];
  } catch {
    return [];
  }
}

// A new list with the project folded when it was open and open when it was folded.
export function toggleFolded(folded, slug) {
  const list = Array.isArray(folded) ? folded.filter(isText) : [];
  if (!isText(slug)) return list;
  return list.includes(slug) ? list.filter((x) => x !== slug) : [...list, slug];
}

// What a folded header shows: how many spaces are inside and how many are waiting for you.
//   statusOf(id): the space's own status; waitingOf(id): the number of its sessions that wait (optional).
export function groupSummary(ids, statusOf, waitingOf) {
  const list = Array.isArray(ids) ? ids : [];
  let blocked = 0;
  for (const id of list) {
    try {
      if (statusOf?.(id) === "blocked") blocked += 1;
      blocked += Number(waitingOf?.(id)) || 0;
    } catch {
      /* A status that cannot be read counts as not waiting. */
    }
  }
  return { count: list.length, blocked };
}

// The rows of the space list as blocks: a row and the worktree rows (those with `tree`) that hang from it move together.
export function indexSpaceRows(rows, idOf) {
  const blocks = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const last = blocks[blocks.length - 1];
    if (row.tree && last) last.rows.push(row);
    else blocks.push({ id: idOf(row), rows: [row] });
  }
  return blocks;
}
