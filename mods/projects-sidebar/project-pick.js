// The pickers of the project menu, pure half (docs/projects/sidebar-contract.md section 12): which spaces a picker offers and why one cannot be taken,
// the filter over them, and what a typed name must be. No herdr import, no file, no clock; nothing here throws or writes.
// A picker only chooses names for `hp project`; hp still refuses what it must (project-menu.js hpWrite builds the words).
import { canonical, leadKey, parseLead, readRoot } from "./lead-icons.js";
import { spaceCount, windowAliases } from "./project-groups.js";
import { leadIn, windowSessions } from "./project-header.js";
import { leadSeats } from "./project-lead.js";
import { folded } from "./project-menu.js";
import { whoIs } from "./core/roles.js";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string" && v !== "";
const MODES = { new: true, add: true, remove: true };
const clean = (text) => text.trim().normalize("NFC");
const NOTHING = { rows: [], empty: "Nothing to choose" };
const CONTROL = /[\x00-\x1f\x7f]/; // hpWrite refuses such a name (project-menu.js isName), so the picker must not offer it
const CONTROL_NOTE = "the name has a control character";
// How many spaces of the window, of any machine, have each name (trimmed, NFC, lower case): hp's Spaces.find counts them all.
function nameCounts(spaces) {
  const named = new Map();
  for (const s of Array.isArray(spaces) ? spaces : []) {
    if (!isObject(s) || !isText(s.id) || typeof s.name !== "string" || clean(s.name) === "") continue;
    const key = clean(s.name).toLowerCase();
    named.set(key, (named.get(key) ?? 0) + 1);
  }
  return named;
}
const EMPTY = { new: "There are no spaces in this window", add: "Every space is in this project already", remove: "This project has no space in this window" };

// Who holds each space in projects.json: canonical space id -> { slug, title, role: "lead" | "member" | "home" }; the first claim wins.
function holders(root, machine) {
  const held = new Map();
  const take = (id, holder) => {
    if (id && !held.has(id)) held.set(id, holder);
  };
  for (const [slug, project] of Object.entries(root.projects)) {
    if (!isObject(project)) continue;
    const title = isText(project.title) ? project.title : slug;
    const lead = parseLead(project.lead, root.machine, machine);
    if (lead) take(lead.space, { slug, title, role: "lead" });
    for (const ref of Array.isArray(project.members) ? project.members : [])
      if (isText(ref) && !ref.startsWith("tab:")) take(canonical(ref, root.machine, machine), { slug, title, role: "member" });
  }
  for (const ref of Array.isArray(root.home) ? root.home : []) if (isText(ref)) take(canonical(ref, root.machine, machine), { slug: "", title: "", role: "home" });
  return held;
}

// The ids of the spaces a project holds: its lead's and its members (hp's Doc.spaces).
function spacesOf(root, slug, machine) {
  const project = root?.projects?.[slug];
  const found = new Set();
  if (!isObject(project)) return found;
  const lead = parseLead(project.lead, root.machine, machine);
  if (lead) found.add(lead.space);
  for (const ref of Array.isArray(project.members) ? project.members : []) if (isText(ref) && !ref.startsWith("tab:")) found.add(canonical(ref, root.machine, machine));
  return found;
}

const rootOf = (text) => {
  try {
    return typeof text === "string" ? readRoot(text) : null;
  } catch {
    return null;
  }
};
// The project that has the typed name already: { slug, title, spaces: Set of ids, lead }, or null.
export function projectNamed(projectsText, typed, machine) {
  const root = rootOf(projectsText);
  if (!root || typeof typed !== "string" || typed.trim() === "") return null;
  for (const [slug, project] of Object.entries(root.projects)) {
    const title = isObject(project) ? (isText(project.title) ? project.title : slug) : null;
    if (title !== null && folded(title) === folded(typed)) return { slug, title, spaces: spacesOf(root, slug, machine), lead: isText(project.lead) };
  }
  return null;
}

// The lead a project names, or null.
export function leadOf(projectsText, slug) {
  const lead = rootOf(projectsText)?.projects?.[slug]?.lead;
  return isText(lead) ? lead : null;
}

// What taking the spaces `keys` does to the projects that hold them now (but for `into`, the one they go to):
//   emptied: the titles of those left without a space, which hp deletes (PC-36); ask: one has a lead, or it cannot be told: the card first.
export function takenFrom(projectsText, keys, machine, into = null) {
  const root = rootOf(projectsText);
  const out = { emptied: [], ask: false };
  if (!root) return out; // no file yet (or one hp refuses): nothing to take from
  if (!isText(machine)) return { emptied: [], ask: Object.keys(root.projects).length > 0 };
  const taken = new Set(keys);
  for (const [slug, project] of Object.entries(root.projects)) {
    if (slug === into || !isObject(project)) continue;
    const held = spacesOf(root, slug, machine);
    if (![...held].some((id) => taken.has(id))) continue;
    if (isText(project.lead)) out.ask = true;
    if ([...held].every((id) => taken.has(id))) out.emptied.push(isText(project.title) ? project.title : slug);
  }
  return out;
}

// The rows of New project with the machines that are away (`away`: { machine: "asleep" }): their spaces cannot be taken now, and a machine
// none of whose spaces is known gets a line of its own.
export function withAway(rows, away) {
  const out = rows.map((r) => (r.machine && Object.hasOwn(away, r.machine) ? { ...r, pickable: false, note: "add it later", away: away[r.machine] } : r));
  for (const [machine, state] of Object.entries(away))
    if (!rows.some((r) => r.machine === machine)) out.push({ id: `machine-${machine}`, name: "Its spaces", in: null, note: "add them later", pickable: false, machine, away: state, folder: null });
  return out;
}

// The entries of a project that name a space the window does not have: a space that was closed (and, opened again, has a NEW id).
// Same rule as lib/hp/stale.py: the project's lead, members and link ends, on this machine only, and nothing is judged while the
// window's list is empty or this machine's name is not known. [{ id, name, roles, twins }] in the order lead, members, links.
//   name: the name recorded for it in projects.json (trimmed, NFC), null when none; roles: "lead" | "member" | "link" in that order;
//   twins: how many open spaces of this window have that name (1: the one that hp project repair puts in its place).
export function closedEntries(projectsText, project, spaces, machine) {
  try {
    if (!isText(machine) || typeof projectsText !== "string" || !Array.isArray(spaces)) return [];
    const root = readRoot(projectsText);
    const entry = root && typeof project === "string" && Object.hasOwn(root.projects, project) ? root.projects[project] : null;
    const open = new Map();
    for (const s of spaces) if (isObject(s) && isText(s.id) && !s.machine) open.set(leadKey(s.id, machine), typeof s.name === "string" ? clean(s.name) : "");
    if (!isObject(entry) || open.size === 0) return [];
    const recorded = new Map();
    if (isObject(root.names)) for (const [ref, name] of Object.entries(root.names)) if (typeof name === "string" && isText(ref)) recorded.set(canonical(ref, root.machine, machine), clean(name));
    const found = new Map();
    const take = (id, role) => {
      if (id) found.set(id, [...(found.get(id) ?? []), role]);
    };
    take(parseLead(entry.lead, root.machine, machine)?.space, "lead");
    for (const ref of Array.isArray(entry.members) ? entry.members : []) if (isText(ref) && !ref.startsWith("tab:")) take(canonical(ref, root.machine, machine), "member");
    for (const link of Array.isArray(entry.links) ? entry.links : [])
      for (const side of ["from", "to"]) {
        const [kind, ...rest] = isObject(link) && typeof link[side] === "string" ? link[side].split(":") : [];
        const ref = rest.join(":").split("#")[0];
        if ((kind === "space" || kind === "tab") && isText(ref)) take(canonical(ref, root.machine, machine), "link");
      }
    return [...found]
      .filter(([id]) => id.startsWith(`${machine}/`) && !open.has(id))
      .map(([id, roles]) => {
        const name = recorded.get(id) || null;
        return { id, name, roles: ["lead", "member", "link"].filter((r) => roles.includes(r)), twins: name ? [...open.values()].filter((n) => n === name).length : 0 };
      });
  } catch {
    return [];
  }
}

// The window's spaces as the identity rule takes them (contract section 18). A remote machine is not judged from a picker.
function windowOf(spaces, machine) {
  const open = (Array.isArray(spaces) ? spaces : []).filter((s) => isObject(s) && isText(s.id));
  return { rows: open.map((s) => [leadKey(s.id, machine), s.name, s.folder]), complete: open.some((s) => !s.machine) };
}

// { rows, empty }. mode: "new" | "add" | "remove"; project: the slug (add, remove); spaces: the window's, as herdr gives them; projectsText: the
// text of projects.json or null; machine: this machine's core name.
//   row: { id, name, in, note, pickable, ref, key, machine, folder }; ref is what hp is given (the name, trimmed, NFC, or the full id when two
//   spaces share it), in the title of the project that holds the space (another project: it moves), note the reason it moves or cannot be
//   taken. Window order; the spaces of every machine (SB-76). Unnamed ones are not offered.
//   A space of this project that was closed and opened again (space-identity.js: reopened) is this project's, under its live
//   name: Remove lists it as an ordinary row (hp takes it out by that name), Add does not offer it.
//   Remove also lists the project's closed entries after the window's rows, with `closed: true` and the name recorded for them (hp takes it
//   out by that name, PC-26); the view draws "<name> (closed)".
//   empty: why there is nothing to choose from, or null.
export function spaceChoices(given) {
  try {
    const { mode, project, spaces, projectsText, machine } = isObject(given) ? given : {};
    if (typeof mode !== "string" || !Object.hasOwn(MODES, mode)) return { ...NOTHING };
    let root = null;
    let broken = false;
    if (typeof projectsText === "string") {
      try {
        root = readRoot(projectsText);
      } catch {
        /* not JSON */
      }
      broken = root === null;
    }
    if (mode !== "new") {
      if (projectsText === null || projectsText === undefined) return { rows: [], empty: "There is no projects.json yet" };
      if (broken) return { rows: [], empty: "projects.json could not be read" };
      if (typeof project !== "string" || !Object.hasOwn(root.projects, project) || !isObject(root.projects[project])) return { rows: [], empty: "No such project" };
      // Without this machine's name no space of the window can be matched to the file: every space would look free.
      if (!isText(machine)) return { rows: [], empty: "This machine's name is not known yet" };
    }
    const held = root ? holders(root, machine) : new Map();
    // All three take the spaces of every machine (SB-76).
    const local = (Array.isArray(spaces) ? spaces : []).filter((s) => isObject(s) && isText(s.id) && typeof s.name === "string" && clean(s.name) !== "");
    const named = nameCounts(spaces); // hp finds a name among the spaces of every machine, so a remote space with the same name makes it ambiguous
    const reopened = isText(machine) ? windowAliases(projectsText, machine, windowOf(spaces, machine)) : {};
    const closed = mode !== "remove" ? [] : closedEntries(projectsText, project, spaces, machine).filter((e) => !Object.values(reopened).includes(e.id) && e.roles.some((r) => r !== "link"));
    const unclear = new Set(); // names a reopened row shares with a closed entry: hp could not tell which one is meant
    const rows = [];
    for (const s of local) {
      const name = clean(s.name);
      // A reopened space is held under its old id. This project's is its own; another's is not moved by hp (the file does not
      // name the open id), so the row says whose it is and what taking it does there.
      const direct = held.get(leadKey(s.id, machine));
      const before = direct ? undefined : held.get(leadKey(reopened[leadKey(s.id, machine)], machine));
      const theirs = before && before.role !== "home" && before.slug !== project ? before : null;
      const owner = direct ?? (before && before.slug === project && before.role !== "home" ? before : undefined);
      const mine = Boolean(owner) && owner.slug === project && owner.role !== "home";
      if (mode === "add" && mine) continue;
      if (mode === "remove" && !mine) continue;
      let note = null;
      let pickable = true;
      // A name two spaces share: hp is given the space's full id instead (its find takes it where no name matches).
      const twice = named.get(name.toLowerCase()) > 1;
      const full = leadKey(s.id, machine);
      if (twice && !full) [note, pickable] = ["another space has this name", false];
      else if (CONTROL.test(name)) [note, pickable] = [CONTROL_NOTE, false];
      else if (mode === "remove" && owner.role === "lead") note = "the lead's space";
      else if (owner?.role === "home") [note, pickable] = ["a home space", false];
      else if (owner?.role === "lead" && !mine) note = `leads ${owner.title}`;
      else if (owner && !mine) note = `moves out of ${owner.title}`;
      else if (theirs) note = `reopened space of ${theirs.title}: it will read closed there`;
      if (before && mine && closed.some((e) => e.name === name)) {
        unclear.add(name.toLowerCase()); // whatever the open row says, hp could not take the name either way
        if (pickable) [note, pickable] = ["another closed entry has this name", false];
      }
      const other = theirs ?? (owner && owner.role !== "home" && !mine ? owner : null);
      const row = { id: s.id, name, in: other?.title ?? null, note, pickable };
      const from = pickable && owner && owner.role !== "home" ? owner : null;
      if (from && mode !== "remove" && !mine && spacesOf(root, from.slug, machine).size === 1) row.note = `the last one in ${from.title}`;
      Object.assign(row, { ref: twice && full ? full : name, key: full, machine: s.machine || null, folder: typeof s.folder === "string" ? s.folder : null });
      rows.push(row);
    }
    if (mode === "new") rows.sort((a, b) => Number(a.in !== null) - Number(b.in !== null)); // the free ones first, then those a project holds
    if (mode === "remove") {
      const called = new Map();
      for (const e of closed) called.set(e.name ?? e.id, (called.get(e.name ?? e.id) ?? 0) + 1);
      for (const e of closed) {
        const name = e.name ?? e.id.slice(e.id.indexOf("/") + 1);
        let why = null;
        if (called.get(e.name ?? e.id) > 1) why = "another closed entry has this name";
        else if (unclear.has(name.toLowerCase()) || rows.some((r) => !r.closed && r.pickable && r.name.toLowerCase() === name.toLowerCase())) why = "an open space has this name";
        const note = why ?? (e.roles.includes("lead") ? "the lead's space" : null);
        rows.push({ id: e.id, name, ref: name, in: null, note, pickable: why === null, closed: true });
      }
    }
    return { rows, empty: rows.length ? null : local.length === 0 && mode === "add" ? EMPTY.new : EMPTY[mode] };
  } catch {
    return { ...NOTHING };
  }
}

// The rows whose name or project holds every word of the query; no query keeps them all.
export function filterChoices(rows, query) {
  try {
    if (!Array.isArray(rows)) return [];
    const words = typeof query === "string" ? clean(query).toLowerCase().split(/\s+/).filter(Boolean) : [];
    return rows.filter((r) => {
      const hay = `${r.label ?? r.name} ${r.in ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  } catch {
    return [];
  }
}

// What was typed as a project's name: { name, problem }. name is the text hp is given, null with a problem. current: the name it has now.
export function checkName(text, current) {
  // As hp judges it (PC-4): something to see (a letter, digit, mark of punctuation or symbol, or a character newer than these tables), on one line.
  if (typeof text !== "string" || !/[\p{L}\p{N}\p{P}\p{S}\p{Co}\p{Cn}]/u.test(text)) return { name: null, problem: "Type a name" };
  const name = clean(text);
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(name)) return { name: null, problem: "Use one line of text" };
  if (typeof current === "string" && name === clean(current)) return { name: null, problem: "That is the name already" };
  return { name, problem: null };
}

// The New project dialog: the name and the names of the chosen spaces.
export function checkNew(text, chosen) {
  const spaces = Array.isArray(chosen) ? chosen.filter(isText) : [];
  const { name, problem } = checkName(text);
  if (problem) return { name: null, spaces, problem };
  return spaces.length ? { name, spaces, problem: null } : { name: null, spaces, problem: "Choose at least one space" };
}

// ---- the lead picker (HP-35, step U4: contract section 15) -----------------------------------------------------------------------------

const NO_FILE = "There is no projects.json yet";
const UNREADABLE = "projects.json could not be read";
const NO_MACHINE = "This machine's name is not known yet";
const NO_SPACE_HERE = "This project has no space in this window";
const row = (id, kind, space, tab, label, note, pickable, current) => ({ id, kind, space, tab, label, note, pickable, current });
const tabNames = (space) => (Array.isArray(space.tabs) ? space.tabs : []).map((t) => (isObject(t) && typeof t.name === "string" ? clean(t.name) : "")).filter((n) => n !== "");

// The project and what the picker needs of the file and the window, or the reason there is none: { problem } or { project, root, local, own }.
//   local: this machine's named spaces in window order; own: those of them the project holds (its lead's space and its members).
function readLeadGround(given) {
  const { project, spaces, projectsText, machine } = isObject(given) ? given : {};
  if (typeof projectsText !== "string") return { problem: NO_FILE };
  let root = null;
  try {
    root = readRoot(projectsText);
  } catch {
    /* not JSON */
  }
  if (root === null) return { problem: UNREADABLE };
  if (typeof project !== "string" || !Object.hasOwn(root.projects, project) || !isObject(root.projects[project])) return { problem: "No such project" };
  if (!isText(machine)) return { problem: NO_MACHINE };
  const lead = parseLead(root.projects[project].lead, root.machine, machine);
  const mine = new Set();
  if (lead) mine.add(lead.space);
  for (const ref of Array.isArray(root.projects[project].members) ? root.projects[project].members : [])
    if (isText(ref) && !ref.startsWith("tab:")) mine.add(canonical(ref, root.machine, machine));
  const local = (Array.isArray(spaces) ? spaces : []).filter((s) => isObject(s) && isText(s.id) && !s.machine && typeof s.name === "string" && clean(s.name) !== "");
  return { lead, machine, local, all: nameCounts(spaces), own: local.filter((s) => mine.has(leadKey(s.id, machine))) };
}

// hp finds the space of "--tab=<space>#<tab>" by trying the text before each "#" in turn and keeps the first space that has that name, so a space whose own
// name has a "#" is taken for a shorter one when that is also the name of exactly one space (a name two spaces share is skipped: it is ambiguous).
// named: nameCounts of the window.
function splitsWrong(name, named) {
  for (let at = name.indexOf("#"); at >= 0; at = name.indexOf("#", at + 1)) if (named.get(clean(name.slice(0, at)).toLowerCase()) === 1) return "a # in the space's name would be read as the end of another space's name";
  return null;
}

// What a session's row is called: its role and what it is on, else what it runs ("Claude Code"). Never its address.
const sessionName = (data, address, topics) => {
  const list = (x) => (Array.isArray(x) ? x : []);
  const program = [...list(data.agents), ...list(data.terminals)].find((x) => x?.address === address && isText(x.program?.name))?.program.name ?? "Session";
  const record = list(data.terminals).find((x) => x?.address === address) ?? null;
  const { role, on } = whoIs(record, { program, name: record?.name ?? null, topics });
  return [role, on].filter(Boolean).join(" · ") || program;
};
// The names of a tab's sessions (in pane order), two of one name told apart by their place in it: "Claude Code (2)".
const sessionNames = (data, sessions, topics) => {
  const names = sessions.map((x) => sessionName(data, x.address, topics));
  return names.map((n, i) => (names.indexOf(n) === names.lastIndexOf(n) ? n : `${n} (${names.slice(0, i + 1).filter((m) => m === n).length})`));
};

// { rows, current, empty }: what "Make lead…" offers, for the project with this slug. A row is { id, kind, space, tab, label, note, pickable, current }:
// kind "space" (that space's Assistant), "tab" (a named tab of it) or "none" (no lead, only when there is one); space and tab are the names hp is given
// (trimmed, NFC), label what the list says, note why a row cannot be taken. Only spaces of this machine that the project holds are offered, each followed
// by its named tabs, in window order. current: the label of the lead now, or null.
// The lead is a session (PJ-46): a tab with several of the person's own has a row for each, kind "session", with its `terminal`. data: the window's
// lists as windowSessions() takes them; bound, session: whether the lead has its session, and its address (null: closed, so no row is current).
export function leadChoices(given) {
  try {
    const ground = readLeadGround(given);
    if (ground.problem) return { rows: [], current: null, empty: ground.problem };
    const { lead, machine, all: named, own } = ground;
    const { data, bound, session, topics } = given;
    if (!own.length) return { rows: [], current: null, empty: NO_SPACE_HERE };
    const rows = [];
    let current = null;
    for (const s of own) {
      const name = clean(s.name);
      const key = leadKey(s.id, machine);
      const twice = named.get(name.toLowerCase()) > 1 ? "another space has this name" : CONTROL.test(name) ? CONTROL_NOTE : null;
      const split = splitsWrong(name, named);
      const here = Boolean(lead) && lead.space === key;
      const asAssistant = here && lead.tab === null;
      if (asAssistant) current = `${name}'s Assistant`;
      rows.push(row(`space:${s.id}`, "space", name, null, `${name}'s Assistant`, twice ?? (asAssistant ? "the lead now" : null), !twice && !asAssistant, asAssistant));
      const tabs = tabNames(s);
      const sessions = isObject(data) ? windowSessions(s, data).filter((x) => !x.assistant && !x.task && x.status !== null) : [];
      const inTab = (tab) => sessions.filter((x) => s.tabs.some((y) => y?.id === x.tab && typeof y.name === "string" && clean(y.name) === tab));
      for (const tab of tabs) {
        const mine = inTab(tab);
        const leads = (x) => here && bound === true && x.address === session;
        if (mine.length > 1 && tabs.filter((t) => t === tab).length === 1) {
          const called = sessionNames(data, mine, topics);
          for (const [i, x] of mine.entries()) {
            const label = `${called[i]} in tab ${tab}, ${name}`;
            if (leads(x)) current = label;
            const note = (CONTROL.test(tab) ? CONTROL_NOTE : null) ?? (leads(x) ? "the lead now" : null);
            rows.push({ ...row(`session:${x.address}`, "session", name, tab, label, note, !note, leads(x)), terminal: x.address });
          }
          continue;
        }
        const asTab = bound === true ? mine.some(leads) : here && lead.tab === tab;
        if (asTab) current = `tab ${tab} in ${name}`;
        const again = tabs.filter((t) => t === tab).length > 1 ? "another tab in this space has this name" : null;
        const note = twice ?? again ?? (CONTROL.test(tab) ? CONTROL_NOTE : null) ?? split ?? (asTab ? "the lead now" : null);
        rows.push(row(`tab:${s.id}#${tab}`, "tab", name, tab, `tab ${tab} in ${name}`, note, !note, asTab));
      }
    }
    if (lead) rows.push(row("none", "none", null, null, "No lead", "the spaces stay a group", true, false));
    return { rows, current, empty: null };
  } catch {
    return { rows: [], current: null, empty: "Nothing to choose" };
  }
}

// Who leads by the two files as they are now, as leadChoices and leadEntry take it ({ bound: true, session }), for a page that stays open while
// they change; null: no session of its own leads. keptText: the text of .leads.json (project-lead.js); data: as for leadChoices.
export function leadNow(given) {
  try {
    const { project, spaces, projectsText, keptText, machine, data } = given;
    const root = readRoot(projectsText);
    const lead = parseLead(root.projects[project].lead, root.machine, machine);
    const seat = leadSeats(projectsText, machine, keptText)[lead.space];
    if (!seat?.bound || seat.project !== project) return null;
    const reopened = windowAliases(projectsText, machine, windowOf(spaces, machine));
    const space = spaces.find((s) => [leadKey(s.id, machine), reopened[leadKey(s.id, machine)]].includes(lead.space));
    return { bound: true, session: leadIn(space, { tab: lead.tab, project, bound: true }, data).session?.address ?? null };
  } catch {
    return null;
  }
}

// ---- the offer of a lead (SB-82) ---------------------------------------------------------------------------------------------------------

// Does the project's heading offer "Add a lead"? It has none, two or more spaces that aren't closed, and one of them is here to lead. The
// person's "Not now" is the view's to know. given: { project, spaces, projectsText, machine, gone: how many of its spaces are closed }.
export function leadOffered(given) {
  try {
    const { project, projectsText, machine, gone } = given;
    const { label, disabled } = leadEntry(given);
    return leadOf(projectsText, project) === null && label === "Set lead…" && disabled === null && spaceCount(projectsText, machine, project) - (gone ?? 0) >= 2;
  } catch {
    return false;
  }
}

// The entries of its menu, as menuItems gives them: the Assistant of each of its spaces here (args: what `hp project lead` is given), the
// picker with every session, "Not now". Many spaces: the first ones, and the picker's entry says that it has the others.
const OFFERED = 6;
export function offerItems(given) {
  const all = leadChoices(given).rows.filter((r) => r.kind === "space");
  const spaces = all.slice(0, OFFERED).map((r) => ({ id: r.id, label: r.label, args: { kind: "space", space: r.space }, ...(r.pickable ? {} : { disabled: r.note }) }));
  return [
    ...spaces,
    { id: "pick", label: all.length > spaces.length ? "Another Assistant or a session…" : "A session of your own…" },
    { sep: true },
    { id: "later", label: "Not now", quiet: true },
  ];
}

// Of the spaces `keys` that join a project with a lead: how many are on another machine than it. The lead hears no news of their tasks (NEWS-19).
export function farFromLead(projectsText, project, machine, keys) {
  try {
    const root = readRoot(projectsText);
    const at = (id) => id.slice(0, id.lastIndexOf("/"));
    const lead = parseLead(root.projects[project].lead, root.machine, machine);
    return keys.filter((k) => at(k) !== at(lead.space)).length;
  } catch {
    return 0;
  }
}

// { label, disabled }: the menu's entry. "Set lead…" for a project with no lead, "Make lead…" otherwise; disabled is the reason the picker cannot
// be opened (a string) or null. The lead has to be one this window can show, or the picker could not say what it replaces: a lead on another
// machine, in a space that is not in the window, or a tab the space no longer has. bound, session: as in leadChoices; a lead that has its session
// needs no tab, and one whose session is closed is no lead: "Choose a lead…".
export function leadEntry(given) {
  const none = { label: "Make lead…", disabled: null };
  try {
    const ground = readLeadGround(given);
    if (ground.problem) return { ...none, disabled: ground.problem };
    const { lead, machine, local } = ground;
    const { bound, session } = given;
    const label = !lead ? "Set lead…" : bound === true && !session ? "Choose a lead…" : "Make lead…";
    if (lead) {
      const space = local.find((s) => leadKey(s.id, machine) === lead.space);
      if (!space) return { label, disabled: lead.space.startsWith(`${machine}/`) ? "The lead's space is not in this window" : "The lead is on another machine" };
      if (lead.tab !== null && bound !== true && !tabNames(space).includes(lead.tab)) return { label, disabled: "The lead's tab is not in this window" };
    }
    return { label, disabled: ground.own.length ? null : NO_SPACE_HERE };
  } catch {
    return none;
  }
}
