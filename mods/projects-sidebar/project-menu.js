// The project menu's pure half (docs/projects/sidebar-contract.md section 11): its entries, the words given to `hp`, and what hp's answer looks
// like as a toast or a card. No herdr import, no file, no clock; nothing here throws. views/project-menu.js draws it and runs hp.
// The menu changes projects ONLY by running `hp project` (Q-42), and every argument for that is made by hpWrite below.
import { leadKey, readRoot } from "./lead-icons.js";
import { COLOUR_NAMES, projectColour } from "./project-colour.js";

export const MOD = "projects-sidebar";
export const BOX = "projects-sidebar.menu"; // shared: what the menu or a card asks the sidebar that stays to run
export const TITLES = "projects-sidebar.titles"; // shared: the projects' titles, for New space's Project field (coordinator.js PROJECT_TITLES)
const FRESH_MS = 10000; // a request older than this is not run any more
const ROW = 31;
const SEP = 9;
const PAD = 5;
const REASON_MAX = 200;
const UNSURE = "Look at the project before you try again";
const UNDO = "Undo";
const DELETE_TOAST_MS = 30000;
const UNDO_TOAST_MS = 12000;
export const BRING_BACK_MS = 24 * 60 * 60 * 1000; // a deleted project is offered in the "+" for a day (SF-251)
// What the switch "News to the lead" says under its name, and its toast when it goes off.
export const NEWS_ON = "The lead hears when tasks in this project finish or ask something.";
export const NEWS_OFF = "Tasks keep running. The lead isn't told what happens, now or later.";
// New project with a folder of its own (SF-250): Undo removes the project only.
const KEPT_BODY = "Undo keeps the folder and its space";
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const texts = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");
const own = (table, key) => (typeof key === "string" && Object.hasOwn(table, key) ? table[key] : null);

// "paused" or "active" (every other value, a missing project and an unreadable file too) of a project of projects.json.
export function projectStatus(jsonText, slug) {
  try {
    const root = readRoot(jsonText);
    return root && typeof slug === "string" && Object.hasOwn(root.projects, slug) && root.projects[slug]?.status === "paused" ? "paused" : "active";
  } catch {
    return "active";
  }
}

// The entries: { id, label, icon } or { sep: true }, and a disabled one has the reason in `disabled`. The icons are names in icons/
// ("lead": the lead's sign). SF-251: six entries; Colour, Set lead, taking a space out and the news switch are in Project settings.
// given: { open: headerModel().open, lead: leadEntry(), stale: closedEntries().length > 0, rail }. The first entry opens the lead; without
// one (no lead, or its session is closed) it is "Choose a lead…". Repair… is there only while the project names a space that was closed
// (PC-24, SB-28). rail: the narrow strip has no heading to write in, so Rename opens a dialog there, and says so with "…".
export function menuItems(given) {
  const { open, lead, stale, rail } = isObject(given) ? given : {};
  return [
    firstItem(open, lead),
    { id: "add", label: "Add a space…", icon: "folder-plus" },
    { id: "status", label: "Show status", icon: "list-checks" },
    { sep: true },
    { id: "rename", label: rail === true ? "Rename…" : "Rename", icon: "square-pen" },
    { id: "settings", label: "Project settings…", icon: "settings" },
    ...(stale === true ? [{ id: "repair", label: "Repair…", icon: "rotate-ccw" }] : []),
    { sep: true },
    { id: "delete", label: "Delete project…", icon: "trash-2" },
  ];
}

// "Open the lead" (Alt+0), or "Choose a lead…" when the project has none it can name (leadEntry's "Set lead…" and "Choose a lead…").
function firstItem(open, lead) {
  const disabled = typeof lead?.disabled === "string" && lead.disabled !== "" ? lead.disabled : null;
  const none = lead?.label === "Set lead…" || lead?.label === "Choose a lead…";
  if (none || (!isObject(lead) && !isObject(open))) return { id: "lead", label: "Choose a lead…", icon: "lead", ...(disabled ? { disabled } : {}) };
  const why = isObject(open) ? null : disabled ?? "The lead is not in this window";
  return { id: "open", label: "Open the lead", icon: "lead", hint: "Alt+0", ...(why ? { disabled: why } : {}) };
}

// The entries of the "+" menu (SB-73): one button for a space and a project. hint: the key that does the same. deleted: what hpNext says of a
// deleted project that can come back ({ id, title, at }); it is offered for a day after it went.
export function newItems(deleted, now = Date.now()) {
  return [
    { id: "space", label: "New space…", icon: "plus", hint: "Ctrl+Shift+N" },
    { id: "new", label: "New project…", icon: "layout-grid" },
    ...(bringable(deleted, now) ? [{ sep: true }, { id: "undo", label: `Bring back ${deleted.title}`, icon: "rotate-ccw" }] : []),
  ];
}
const bringable = (deleted, now) => isObject(deleted) && isName(deleted.title) && now - Date.parse(deleted.at) < BRING_BACK_MS;

// Reading: what the next undo of each project takes back (`hp project undo --next`), and the deleted project that can come back.
export const hpNext = () => ["project", "undo", "--next", "--json"];
export const NO_UNDOS = { next: {}, changes: {}, deleted: null };
export function undos(result) {
  try {
    const data = result?.code === 0 ? JSON.parse(result.stdout) : null;
    if (!isObject(data?.next)) return null; // hp did not answer: what was known stays
    const d = data.deleted;
    return { next: data.next, changes: isObject(data.changes) ? data.changes : {}, deleted: isObject(d) && isName(d.id) && isName(d.title) ? { ...d, change: data.changes?.[d.id] ?? null } : null };
  } catch {
    return null;
  }
}
export const OFFER_WIDTH = 260; // the menu of "Add a lead" (offerItems, SB-82)
export const menuHeight = (items) => items.reduce((h, it) => h + (it.sep ? SEP : ROW), PAD * 2);
export const MENU = { ROW, SEP, PAD, WIDTH: 210 };

// The colours of Project settings (SF-32, SB-56): "Automatic" first (the hash colour, named), a separator, then the eight by name. Each entry is
// { id, label, colour: <the palette name it draws>, current }; current marks the one in force (the pick, else Automatic). slug: the project's
// id; picked: the name projects.json picks for it (pickedColour), or anything else for none.
export function colourItems(slug, picked) {
  const auto = projectColour(typeof slug === "string" && slug !== "" ? slug : "-")?.name ?? COLOUR_NAMES[0];
  const pick = COLOUR_NAMES.includes(picked) ? picked : null;
  return [
    { id: "auto", label: `Automatic (${auto})`, colour: auto, current: pick === null },
    { sep: true },
    ...COLOUR_NAMES.map((name) => ({ id: name, label: name.slice(0, 1).toUpperCase() + name.slice(1), colour: name, current: name === pick })),
  ];
}

// ---- the words given to hp ----------------------------------------------------------------------------------------------------------

// What each action needs besides --json and the mode: does it name a project (for `new`, the name of the one to make), and what else does it
// take? "title" the new title of a rename, "spaces" the names of the spaces of a new project, "space" the one to add or remove.
const ACTIONS = {
  pause: { project: true },
  resume: { project: true },
  undo: { project: "optional" },
  rename: { project: true, needs: "title" },
  make: { project: true, needs: "space" }, // "Make it a project": `hp project new --from-space`
  new: { project: true, needs: "spaces" },
  add: { project: true, needs: "space" },
  remove: { project: true, needs: "space" },
  lead: { project: true, needs: "lead" },
  repair: { project: true },
  delete: { project: true },
  colour: { project: true, needs: "colour" },
};
const HOW = { plan: "--dry-run", write: "--yes" };
const ONE_LINE = /^[^\x00-\x1f\x7f]*$/;
const TERMINAL = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const isName = (v) => typeof v === "string" && v.trim() !== "" && ONE_LINE.test(v);

// The one place that builds the arguments of `hp project`: projects and spaces by name (a space whose name another shares by its full id,
// SB-18). null: nothing the menu may run.
//   args: { title } for rename, { spaces: [names] } for new, { space } for add and remove, for lead { kind: "space", space } (that space's Assistant),
//   { kind: "tab", space, tab }, { kind: "session", terminal, space, tab } or { kind: "none" }, { colour: <one of the eight names> | null } for colour (null: back to the automatic one,
//   `hp project set <project> color --unset`; PC-10); anything else in it is ignored.
export function hpWrite(action, project, how, args) {
  const spec = own(ACTIONS, action);
  const flag = own(HOW, how);
  if (spec === null || !flag) return null;
  if (spec.project === "optional" && (project === null || project === undefined)) return ["project", action, "--json", flag];
  if (!isName(project)) return null;
  const given = isObject(args) ? args : {};
  // After "--" a title that starts with "-" stays a name; a space of a new project is one word with its option, so that it does too.
  // The window undoes by id: a name in a toast or a menu may be another project's by now.
  if (action === "undo") return ["project", action, "--json", flag, "--id", "--", project];
  if (spec.needs === undefined) return ["project", action, "--json", flag, "--", project];
  // Who leads next when the lead's space leaves (PC-37), as the card picked it.
  const following = given.next === undefined ? [] : nextWords(given.next);
  if (following === null) return null;
  // Add takes several at once (New project's taken name, "Add a space…").
  if ((action === "add" || action === "remove") && Array.isArray(given.spaces)) {
    return given.spaces.length && given.spaces.every(isName) ? ["project", action, "--json", flag, ...following, "--", project, ...given.spaces] : null;
  }
  if (action === "make") return isName(given.space) ? ["project", "new", "--from-space", "--json", flag, `--space=${given.space}`, "--", project] : null;
  if (action === "rename") return isName(given.title) ? ["project", action, ...(given.naming === true ? ["--naming"] : []), "--json", flag, "--", project, given.title] : null;
  if (spec.needs === "spaces") {
    if (!Array.isArray(given.spaces) || !given.spaces.length || !given.spaces.every(isName)) return null;
    return ["project", action, "--json", flag, ...following, ...given.spaces.map((s) => `--space=${s}`), "--", project];
  }
  if (spec.needs === "colour") {
    if (given.colour === null) return ["project", "set", "--json", flag, "--unset", "--", project, "color"];
    return COLOUR_NAMES.includes(given.colour) ? ["project", "set", "--json", flag, "--", project, "color", given.colour] : null;
  }
  if (spec.needs === "lead") {
    const words = leadWords(given);
    return words === null ? null : ["project", action, "--json", flag, words, "--", project];
  }
  return isName(given[spec.needs]) ? ["project", action, "--json", flag, ...(action === "add" || action === "remove" ? following : []), "--", project, given[spec.needs]] : null;
}

// The option of `hp project add|remove|new` for the next lead: nobody, a space's Assistant, or a tab of the person's.
function nextWords(next) {
  if (next?.kind === "none") return ["--next-none"];
  if (next?.kind === "space" && isName(next.space)) return [`--next-space=${next.space}`];
  return null;
}

// The one option of `hp project lead` for a choice. "=" joins the name to its option, so that a name that starts with a dash stays a name.
function leadWords(given) {
  if (given.kind === "none") return "--none";
  if (given.kind === "space") return isName(given.space) ? `--space=${given.space}` : null;
  if (given.kind === "session") return isName(given.terminal) && TERMINAL.test(given.terminal) ? `--session=${given.terminal}` : null;
  if (given.kind === "tab") return isName(given.space) && isName(given.tab) ? `--tab=${given.space}#${given.tab}` : null;
  return null;
}

// Harmless changes apply at once, with Undo in the toast (a space made a project, its name, the news switch, a colour); every other change
// shows its plan on a card first (Q-41).
export const atOnce = (action) => ["pause", "resume", "colour", "rename", "make"].includes(action);

// A project's name as hp compares it (PC-1): one case, one Unicode form. One way for every "is it taken" of the window.
// Upper case first: "ß" is "ss" there, as in hp's casefold.
export const folded = (name) => String(name ?? "").trim().normalize("NFKC").toUpperCase().toLowerCase().normalize("NFKC");
// The name of a project made from a space (SF-247): the space's own, with a number after it while another project has it, and the words hp
// finds the space by: its name, or, when another space has that name, its id with the machine (hp reads a bare id as the first of that id
// among all machines). null: the space is not there, or (toMake().wait) another space has its name and this computer's isn't known.
export function toMake(spaces, projectsText, id, coreName) {
  const word = spaceWord(spaces, id, coreName);
  if (word === null || word.wait) return word;
  const space = spaces.find((s) => s.id === id);
  const titles = new Set(Object.values(titlesOf(projectsText)).map(folded));
  const base = space.name.normalize("NFC").trim();
  let title = base;
  for (let n = 2; titles.has(folded(title)); n += 1) title = `${base} ${n}`;
  return { title, space: word.word };
}

// The words hp finds the space `id` by: { name, word }, { wait: true } when another space has its name and only its id with this computer's name
// would tell them apart (hp would read a bare id as the first of that id among all machines), or null: the space is not there.
export function spaceWord(spaces, id, coreName) {
  const list = Array.isArray(spaces) ? spaces : [];
  const space = list.find((s) => s?.id === id);
  if (!isName(space?.name)) return null;
  const name = space.name.normalize("NFC").trim();
  if (list.filter((s) => folded(s?.name) === folded(name)).length < 2) return { name, word: name };
  const full = leadKey(id, coreName);
  return full === null ? { wait: true } : { name, word: full };
}
export const NOT_YET = { title: "Not yet", body: "Skepr doesn't know this computer's name yet, and two spaces have this one. Try again in a moment.", level: "info", timeout: 8000 };

// What says that a name is another project's, or null. own: the id of the project being renamed.
export function takenName(name, own, projectsText) {
  const other = Object.entries(titlesOf(projectsText)).find(([slug, title]) => slug !== own && folded(title) === folded(name));
  return other ? `There is already a ${other[1]}.` : null;
}

// { id: title } of the file's projects.
export function titlesOf(jsonText) {
  try {
    const root = readRoot(jsonText);
    return Object.fromEntries(Object.entries(root?.projects ?? {}).map(([slug, p]) => [slug, typeof p?.title === "string" ? p.title : slug]));
  } catch {
    return {};
  }
}

// Whether the space may be offered "Make it a project": it is in no project's heading (the caller knows that) and it is not a home space,
// which hp keeps out of projects. canonical: its id with the machine.
export function isHomeSpace(jsonText, machine, canonical) {
  try {
    const root = readRoot(jsonText);
    const file = typeof root?.machine === "string" && root.machine !== "" ? root.machine : machine;
    return (Array.isArray(root?.home) ? root.home : []).some((ref) => (ref.includes("/") ? ref : `${file}/${ref}`) === canonical);
  } catch {
    return false;
  }
}

// Reading: `hp status`.
export const hpStatus = (project) => ["status", "--", String(project ?? "")];

// The program and its arguments: the hp of this mod's own folder under the app home (CLI-1), never PATH and never DATA/bin/hp; HC_TERMINAL_ID is the terminal the window may have been started from,
// not who clicks: without it hp takes the caller for the person (WHO-1).
export const hpCall = (appHome, argv) => ["env", ["-u", "HC_TERMINAL_ID", `${appHome}/mods/${MOD}/bin/hp`, ...argv]];

// The requests of BOX that may run now, in order.
export function freshJobs(list, now) {
  return (Array.isArray(list) ? list : []).filter(
    (j) => isObject(j) && typeof j.at === "number" && now - j.at >= 0 && now - j.at <= FRESH_MS &&
      // "name" opens the field in the list, "later" is the offer's "Not now"; "make", "join", "takeout" and "newwith" name a space of the window by its id
      (["name", "later"].includes(j.action) ? isName(j.project) : ["make", "newwith"].includes(j.action) ? isName(j.args?.space ?? j.args?.id)
        : ["join", "takeout"].includes(j.action) ? isName(j.project) && isName(j.args?.id)
        // "space": a space the tab bar made for New project's folder, by its id; its name joins args.spaces once it shows
        : j.space === undefined ? hpWrite(j.action, j.project, "write", j.args) !== null
          : isName(j.space) && ["new", "add"].includes(j.action) && hpWrite(j.action, j.project, "write", { ...j.args, spaces: [...(j.args?.spaces ?? []), j.space] }) !== null),
  );
}

// ---- hp's answers -------------------------------------------------------------------------------------------------------------------
// result: exec's { code, stdout, stderr }; code -1 is "could not run or did not answer", its reason in stderr.

const lines = (text) => (typeof text === "string" ? text.split("\n").filter((l) => l.trim() !== "") : []);
const short = (text) => (text.length > REASON_MAX ? text.slice(0, REASON_MAX - 1) + "…" : text);

// hp's own one line about a failure, without its prefix.
function reason(result) {
  const line = lines(result?.stderr).at(-1);
  if (line) return short(line.trim().replace(/^(hp project|hp|herdr-projects): /, ""));
  return `hp ended with code ${result?.code ?? "unknown"} and said nothing`;
}

// The JSON of `hp project … --json`, or null when it is not that.
function answer(result) {
  try {
    const data = JSON.parse(result.stdout);
    return isObject(data) && texts(data.plan) && data.plan.length && texts(data.diff) ? data : null;
  } catch {
    return null;
  }
}
const headline = (data) => data.plan[0].replace(/^Plan: /, "");
const notesOf = (data) => data.plan.slice(1).map((l) => l.trim());
const capital = (text) => text.slice(0, 1).toUpperCase() + text.slice(1);

// What the toast says of a lead change; without the choice the words stay general.
function leadDone(name, args) {
  if (args?.kind === "none") return `${name} has no lead now`;
  if (args?.kind === "space" && isName(args.space)) return `${args.space}'s Assistant now leads ${name}`;
  if (args?.kind === "tab" && isName(args.space) && isName(args.tab)) return `Tab ${args.tab} in ${args.space} now leads ${name}`;
  if (args?.kind === "session" && isName(args.space) && isName(args.tab)) return `The session you picked in tab ${args.tab}, ${args.space} now leads ${name}`;
  return `The lead of ${name} changed`;
}

// The toast after a change. Every written change has an Undo button (SF-251): action.project names whose change it takes back, action.change which.
export function resultToast(action, project, result, args) {
  const name = typeof project === "string" ? project : "the project";
  // names: what the person saw of the spaces (a shared name is given to hp as an id, which no toast says).
  const several = Array.isArray(args?.names) && args.names.length ? (args.names.length < 3 ? args.names.join(" and ") : `${args.names.length} spaces`) : Array.isArray(args?.spaces) ? (args.spaces.length === 1 ? "a space" : `${args.spaces.length} spaces`) : null;
  const space = several ?? (typeof args?.space === "string" ? args.space : "a space");
  const what = {
    pause: `pause ${name}`,
    resume: `resume ${name}`,
    undo: "undo the last change",
    rename: `rename ${name}`,
    new: `create ${name}`,
    make: `make ${name} a project`,
    add: `add ${space} to ${name}`,
    remove: `take ${space} out of ${name}`,
    lead: `change the lead of ${name}`,
    repair: `repair ${name}`,
    delete: `delete ${name}`,
    colour: `change the colour of ${name}`,
  };
  const doing = own(what, action) ?? "change the project";
  const unsure = (why) => ({ title: `No answer while trying to ${doing}`, body: `${why}. ${UNSURE}`, level: "error", timeout: 12000 });
  const failed = (why) => ({ title: `Could not ${doing}`, body: why, level: "error", timeout: 12000 });
  if (!isObject(result) || result.code === -1) return unsure(isObject(result) && lines(result.stderr).length ? reason(result) : "hp did not answer");
  if (result.code !== 0) return failed(reason(result));
  const data = answer(result);
  if (!data) return unsure("hp did not answer with JSON");
  const notes = notesOf(data);
  if (data.changed === false) return { title: notes[0] ?? capital(headline(data)), body: "Nothing changed", level: "info", timeout: 8000 };
  if (data.written !== true) return failed("Nothing changed");
  const said = isObject(data.card) && typeof data.card.toast === "string" ? data.card.toast : null;
  if (action === "undo") {
    // brought: the title of a deleted project that the "+" brought back.
    return { title: isName(args?.brought) ? `Brought back ${args.brought}` : "Undone", body: said ?? "It is as it was before.", level: "success", timeout: 8000 };
  }
  const done = {
    new: `Created ${name}`,
    add: data.card?.button === "Move" ? `Moved ${space} to ${name}` : `Added ${space} to ${name}`,
    remove: `Took ${space} out of ${name}`,
    lead: leadDone(name, args),
    repair: `Repaired ${name}`,
    delete: `Deleted ${name}`,
  };
  // Undo takes back this change and no later one (SF-251): hp names it. Without the id (an older hp) there is no button: a name could
  // undo another project's change.
  const back = isName(data.id) ? { name: `${MOD}.undo`, label: UNDO, project: data.id, ...(isName(data.change) ? { change: data.change } : {}) } : undefined;
  const toast = (title, body = "", timeout = UNDO_TOAST_MS) => ({ title, body, level: "success", timeout: back ? timeout : 8000, ...(back ? { action: back } : {}) });
  // A deleted project has no header, so no menu of its own: the toast stays longer than the others (Q-51); later the "+" holds the way back.
  if (action === "delete") return toast(done.delete, said ?? "", DELETE_TOAST_MS);
  if (action === "make") return toast(`${name} is a project now`, "Its tabs and tasks are unchanged");
  if (action === "rename") return toast(`Renamed ${name} to ${args?.title}`, said ?? "");
  // A colour: hp's only note is its "will have" line, which says nothing of the colour.
  if (action === "colour") return toast(COLOUR_NAMES.includes(args?.colour) ? `${name} is ${args.colour} now` : `${name} has its automatic colour again`);
  if (action === "pause") return toast(`News to ${name}'s lead is off`, NEWS_OFF);
  if (action === "resume") return toast(`News to ${name}'s lead is on`, "The lead hears news again, from now on.");
  // New project with a folder of its own (SF-250): Undo removes the project only.
  return toast(own(done, action) ?? "Done", action === "new" && args?.folder === true ? KEPT_BODY : said ?? "");
}

// The card that shows `hp project … --dry-run` before anything is written (SB-69). Its words are hp's (`card` in its answer, lib/hp/words.py):
// a question, rows of Starts / Changes / Stops / Stays / Goes, one dim line, and under Details the changes to the projects file.
// apply: the button's label, or null when there is nothing to apply.
export function planCard(action, result) {
  const titles = {
    pause: "Pause the project",
    resume: "Resume the project",
    undo: "Undo the last change",
    rename: "Rename the project",
    new: "New project",
    add: "Add a space",
    remove: "Take a space out",
    lead: "Change the lead",
    repair: "Repair the project",
    delete: "Delete the project",
    colour: "Change the colour",
  };
  const none = (error) => ({ title: own(titles, action) ?? "Change the project", rows: [], note: null, details: [], apply: null, error });
  if (!isObject(result)) return none("No answer from hp");
  if (result.code === -1) return none(`No answer from hp: ${reason(result)}`);
  if (result.code !== 0) return none(reason(result));
  const data = answer(result);
  if (!data) return none("hp did not answer with JSON");
  const next = nextOf(data);
  // hp says whether this change must be asked for (a lead or a project's last space, SB-76); an older hp: ask.
  const ask = data.ask === false ? { ask: false } : {};
  // Who leads next is not said yet: there is no card to apply until it is.
  if (data.changed === true && next && data.card === null) return { ...none(null), title: capital(headline(data)), next, ...ask };
  const said = data.changed === true ? cardOf(data) : null;
  if (said === null) {
    // Nothing to write (or an hp that says no card): hp's own lines, and no button.
    return { ...none(null), title: capital(headline(data)), note: notesOf(data).join(" ") || null };
  }
  const card = { title: said.title, rows: said.rows, note: said.note, details: detailsOf(data), apply: said.button, error: null, ...ask };
  const lists = listsOf(data.card);
  return { ...card, ...(next ? { next } : {}), ...(lists ? { lists } : {}), ...(said.danger ? { danger: true } : {}) };
}

// The choice of who leads next, as hp gives it: { question, choices: [{ label, kind, space? }], picked: { kind, space? } | null }.
function nextOf(data) {
  const n = data.next_lead;
  const choice = (c) => isObject(c) && typeof c.label === "string" && (c.kind === "none" || (c.kind === "space" && isName(c.space)));
  if (!isObject(n) || typeof n.question !== "string" || !Array.isArray(n.choices) || !n.choices.length || !n.choices.every(choice)) return null;
  return { question: n.question, choices: n.choices, picked: isObject(n.picked) ? n.picked : null };
}

// The "Now" and "After" lists of a card: { now: [row], after: [row] }, a row { project, title } or { space, moving, loose? }; or null.
function listsOf(card) {
  const row = (r) => isObject(r) && (isName(r.project) && typeof r.title === "string" || isName(r.space));
  const side = (s) => Array.isArray(s) && s.every(row);
  return isObject(card?.lists) && side(card.lists.now) && side(card.lists.after) ? { now: card.lists.now, after: card.lists.after } : null;
}

// hp's card, when it is one a card can be drawn from.
function cardOf(data) {
  const c = data.card;
  const pair = (r) => Array.isArray(r) && r.length === 2 && r.every((x) => typeof x === "string");
  if (!isObject(c) || typeof c.title !== "string" || typeof c.button !== "string" || !Array.isArray(c.rows) || !c.rows.every(pair)) return null;
  return { title: c.title, rows: c.rows, button: c.button, note: typeof c.note === "string" ? c.note : null, danger: c.danger === true };
}

// What "Details" opens: the changes to the projects file, then hp's own notes on them.
function detailsOf(data) {
  const notes = notesOf(data).filter((n) => !/ will have: |^(Back|Starts|Changes|Stops|Stays|Goes): /.test(n) && n.trim() !== data.card?.note);
  return [...(data.diff.length ? ["projects.json", ...data.diff, "A backup is kept."] : []), ...notes];
}

// Is the plan `now` the one the person saw?
export function samePlan(shown, now) {
  if (!isObject(shown) || !isObject(now) || !shown.apply || !now.apply) return false;
  const key = (c) => JSON.stringify([c.title, c.rows, c.note, c.details, c.apply, c.lists ?? null, c.next?.choices ?? null]);
  return key(shown) === key(now);
}

// The card of `hp status <project>`: its lines as printed.
export function statusCard(project, result) {
  const title = `Status of ${typeof project === "string" ? project : "the project"}`;
  const none = (error) => ({ title, lines: [], error });
  if (!isObject(result)) return none("No answer from hp");
  if (result.code === -1) return none(`No answer from hp: ${reason(result)}`);
  if (result.code !== 0) return none(reason(result));
  const text = typeof result.stdout === "string" ? result.stdout.trimEnd() : "";
  return text.trim() ? { title, lines: text.split("\n"), error: null } : none("hp status said nothing");
}
