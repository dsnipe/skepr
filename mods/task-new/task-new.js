// The new-task form (SF-67), for the window (mods/task-new), the web app (web/plugins/tasks/new.tsx) and the service's
// task-add: which project and folder it adds to, what a Next task will do, the herdr-task line and the message that
// asks the Assistant to write the brief instead.
// Pure: no herdr import, no file, no clock.
// Shared: the source is lib/task-new.js; bin/sync-shared copies it into each mod in lib/COPIES.
//
// A list, as `herdr-task list --all --json` groups it, with its machine (null: this computer):
//   { machine, folder, name, new_start: { full, hold } | undefined, tasks: [{ ref, title, state, priority, goal,
//     archived, waiting_for, waiting_ext }] }
// A space: { id, name, machine (null: this one), folder, active }.
import { bucketOf, buckets } from "./panel-summary.js";

export const PRIORITIES = ["urgent", "high", "medium", "low"];
const rank = (p) => { const i = PRIORITIES.indexOf(p); return i < 0 ? PRIORITIES.length : i; };

export const folderKey = (x) => `${x.machine ?? ""}:${x.folder}`;
const bare = (id) => String(id ?? "").split("/").pop();
const baseName = (folder) => String(folder).split("/").filter(Boolean).pop() ?? String(folder);

// The space working in a folder (the first of them, as Tasks names a list).
export const spaceIn = (spaces, at) => spaces.find((s) => (s.machine ?? null) === (at.machine ?? null) && s.folder === at.folder) ?? null;

// Which of a machine's folders ("$@") are no more: a space's, renamed since it was made (SF-284).
export const GONE = 'for d in "$@"; do [ -d "$d" ] || printf "%s\\n" "$d"; done';

// The space a picked folder is for: the one choices() found (a renamed folder's too, SF-284), else the folder's.
export const spaceFor = (spaces, at) => (at?.space ? spaces.find((s) => (s.machine ?? null) === (at.machine ?? null) && bare(s.id) === at.space) : null) ?? spaceIn(spaces, at);

// The projects (the scope menu's: a project, else a space by its folder) with their folders, from the lists herdr-task
// keeps; `extra`: a folder to offer that has no list yet (the space in front, or the one asked for).
/** @param {any[]} lists
 *  @param {{spaces?: any[], text?: string, addon?: boolean, dark?: boolean, extra?: {machine?: string | null, folder?: string | null} | null, asked?: string, gone?: Set<string> | null, front?: any}} [opts]
 *  gone: folders (folderKey) known to be no more, a renamed space's old one: never offered
 *  front: the space in front ({ id, machine, folder }): its own folder is its, two spaces on it or not */
export function choices(lists, { spaces = [], text = "", addon = true, dark = true, extra = null, asked = "", gone = null, front = null } = {}) {
  const all = [...lists];
  const offer = (x) => {
    if (x?.folder && !gone?.has(folderKey(x)) && !all.some((l) => folderKey(l) === folderKey(x))) all.push({ machine: x.machine ?? null, folder: x.folder, name: baseName(x.folder), tasks: [] });
  };
  offer(extra);
  // the asked project's spaces with no list yet: their first task can be added too
  const want = String(asked).split("#")[0];
  if (want) for (const s of spaces) if (bucketOf({ space: bare(s.id), folder: s.folder, name: s.name }, text, addon, null) === want) offer(s);
  // one entry for each space on a folder, the one in front first; its key is the folder's, the others' add their space
  const entries = all.filter((l) => !gone?.has(folderKey(l))).flatMap((l) => {
    const on = spaces.filter((x) => (x.machine ?? null) === (l.machine ?? null) && x.folder === l.folder)
      .sort((a, b) => Number(b.id === front?.id) - Number(a.id === front?.id));
    // none in the folder (renamed since): the space its newest task is for, while open (SF-284)
    const own = [...(l.tasks ?? [])].reverse().find((t) => t.space)?.space;
    const renamed = own ? spaces.find((x) => (x.machine ?? null) === (l.machine ?? null) && bare(x.id) === bare(own)) : null;
    return (on.length ? on : [renamed]).map((s, i) => ({ space: s ? bare(s.id) : null, folder: l.folder,
      name: s?.name ?? l.name ?? baseName(l.folder), state: "todo", id: i ? `${folderKey(l)}#${bare(s.id)}` : folderKey(l), of: l }));
  });
  return buckets(entries, text, { dark, on: addon, fold: null }).map((b) => {
    const mine = entries.filter((e) => bucketOf(e, text, addon, null) === b.key);
    return { key: b.key, label: b.label, colour: b.colour,
      folders: mine.map((e) => ({
        key: e.id, machine: e.of.machine ?? null, folder: e.folder, name: e.name, space: e.space, list: e.of,
        // two spaces of one folder in one project: told apart by name
        label: mine.some((x) => x !== e && x.of === e.of) ? `${e.folder} · ${e.name}` : e.folder,
      })) };
  }).filter((c) => c.folders.length);
}

// Where the form opens: the folder asked for; else the asked project (a scope key, a goal's "p:x#goal" too), in the
// current space's folder when it is one of its; else the current space's folder; else the first. { key, folder } or null,
// null too when the asked project has no folder read (its machine still to answer, or off): the person picks, the form
// never takes another project's folder for it.
/** @param {any[]} projects
 *  @param {{key?: string, machine?: string | null, folder?: string | null}} [at]
 *  @param {any} [here]
 *  @param {Set<string> | null} [gone] */
export function preset(projects, { key = "", machine = null, folder = null } = {}, here = null, gone = null) {
  // by the folder, else (its folder renamed, so not offered) by the space: here's id
  const id = here?.id ?? here?.space;
  // loose: within the asked project, a folder's other space too
  const at = (c, want, loose = false) => (want ? c.folders.find((f) => f.key === folderKey(want))
    ?? (loose ? c.folders.find((f) => f.machine === (want.machine ?? null) && f.folder === want.folder) : null)
    ?? (want === here && id ? c.folders.find((f) => f.machine === (want.machine ?? null) && f.space === bare(id)) : null) : null);
  const find = (want) => { for (const c of projects) { const f = at(c, want); if (f) return { key: c.key, folder: f.key }; } return null; };
  const c = projects.find((x) => x.key === String(key).split("#")[0]);
  if (folder) {
    const asked = c && at(c, { machine, folder }, true);
    const found = asked ? { key: c.key, folder: asked.key } : find({ machine, folder });
    if (found) return found;
  }
  if (c) return { key: c.key, folder: (at(c, here, true) ?? c.folders[0]).key };
  const at_ = (c, f) => ({ key: c.key, folder: f.key });
  if (key === "none") {
    // "No project": a folder of no project, the current one first
    const alone = projects.filter((x) => x.key.startsWith("s:"));
    const mine = here && alone.find((x) => at(x, here));
    const got = mine ?? alone[0];
    return got ? at_(got, (mine && at(mine, here)) || got.folders[0]) : null;
  }
  if (key) return null;
  // the space in front lost its folder and none here is its: the person picks, never another project's
  return find(here) ?? (projects[0] && !(here && gone?.has(folderKey(here))) ? { key: projects[0].key, folder: projects[0].folders[0].key } : null);
}

// The folder a { key, folder } pick names, else null.
export const chosen = (projects, pick) => projects.find((c) => c.key === pick?.key)?.folders.find((f) => f.key === pick.folder) ?? null;

// "3, WEB-2 vm-b:HAT-12" as a list of ids.
export const splitAfter = (text) => String(text ?? "").split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);

// The tasks a new one can come after: the folder's open ones.
export const openTasks = (list) => (list?.tasks ?? []).filter((t) => t.state !== "done" && !t.archived);

// The names of goals the folder's tasks have, open ones first.
export const goalNames = (list) => [...new Set([...openTasks(list), ...(list?.tasks ?? [])].map((t) => String(t.goal ?? "").trim()).filter(Boolean))];

// What a Next task will do, computed as a Start does (herdr-task queue_reason, SF-58): --after first, then the slots,
// then the machine's room. "" when the folder's herdr-task doesn't say (an older one).
/** @param {any[]} lists
 *  @param {any} list
 *  @param {{after?: string[], priority?: string}} [task] */
export function whenWords(lists, list, { after = [], priority = "" } = {}) {
  if (!list) return "";
  const tasks = list.tasks ?? [];
  const prefix = list.prefix ?? tasks.find((t) => t.prefix)?.prefix ?? "";
  const waits = [];
  for (const raw of after) {
    const ref = /^\d+$/.test(raw) && prefix ? `${prefix}-${raw}` : raw.toUpperCase().replace(/^.*:/, (m) => m.toLowerCase());
    // a plain ref is this machine's (of the folder's machine); "vm-b:HAT-1" is another machine's, not known here
    const known = ref.includes(":") ? null
      : lists.filter((l) => (l.machine ?? null) === (list.machine ?? null)).flatMap((l) => l.tasks ?? []).find((t) => t.ref === ref);
    if (known?.state !== "done") waits.push(ref);
  }
  if (waits.length) return `Queued · after ${waits.join(", ")}`;
  const start = list.new_start;
  if (!start) return "";
  if (start.full) {
    // free to start and not below it: each one in the queue now was queued before it
    const ahead = openTasks(list).filter((t) => t.state === "queued" && !t.waiting_for?.length && !t.waiting_ext?.length && rank(t.priority) <= rank(priority)).length;
    return ahead ? `Queued · ${ahead} ahead` : "Queued · next when a slot is free";
  }
  return start.hold ? `Queued · ${start.hold}` : "Starts now";
}

/** @typedef {{folder: string, space?: string | null, title: string, brief?: string, priority?: string, after?: string[], goal?: string, later?: boolean}} Fields */

// The herdr-task line that adds it (without --on: the caller puts it in front). An empty brief: the title is the brief.
/** @param {Fields} fields */
export function addArgs({ folder, space = null, title, brief = "", priority = "", after = [], goal = "", later = false }) {
  return ["add", "--json", "--folder", folder,
    ...(space ? [`--space=${bare(space)}`] : []),
    ...(brief.trim() ? [`--prompt=${brief.trim()}`] : []),
    ...(PRIORITIES.includes(priority) ? [`--priority=${priority}`] : []),
    ...(goal.trim() ? [`--goal=${goal.trim()}`] : []),
    ...(after.length ? [`--after=${after.join(",")}`] : []),
    ...(later ? [] : ["--queue"]),
    "--", title.trim()];
}

// Added, yet --queue's start was refused: the task is there, so the form mustn't add it again. null: nothing was added.
export const addedAnyway = (error) => /^(?:herdr-task: )?(\S+) was added, but couldn't be queued/.exec(String(error ?? ""))?.[1] ?? null;

// What the Assistant is sent instead of an add, as the person.
/** @param {Fields} fields */
export function assistantMessage({ folder, title, brief = "", priority = "", after = [], goal = "", later = false }) {
  return ["Turn this into a task brief and add it.",
    "",
    `Folder: ${folder}`,
    later ? "When: for later (herdr-task add, without --queue)" : "When: next (herdr-task add --queue)",
    ...(priority ? [`Priority: ${priority}`] : []),
    ...(after.length ? [`After: ${after.join(", ")}`] : []),
    ...(goal.trim() ? [`Goal: ${goal.trim()}`] : []),
    "",
    `Title: ${title.trim()}`,
    ...(brief.trim() ? ["Notes:", brief.trim()] : []),
  ].join("\n");
}
