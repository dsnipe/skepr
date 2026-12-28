// The number on a project's row (SF-160): what waits on the person in its spaces, by the rows the Tasks panel lists
// (waits-list.js, the same rule). It reads what the window already knows: the inbox the tab bar's engine publishes
// (inbox.js), Herdr's live agents, this computer's task lists (the files the panel reads), and for another machine the
// `herdr-task list --all` the engine last read for it (list-all.js's cache: a file here, nothing asked of the machine).
import { exec, readTextFile, watchFolder, appHome, machines, spaces, shared } from "herdr";
import { terminals, agents } from "./live.js";
import { items, tabOf } from "./inbox.js";
import { holdingItems, refOf, taskKey, autoPrefix } from "./core/tasks.js";
import { READ_PANEL, panelArgs, panelLists } from "./core/tasklists.js";
import { liveFrame, placeTask, waitsRows, homeOf, justAnswered } from "./waits-list.js";
import { projectsOf, projectOf } from "./project-load.js";
import { dirs } from "./dirs.js";
import { every, go, within } from "./repeat.js";
import { Once } from "./once.js";

const READ_EVERY = 10000;
// A read that hasn't ended by then (hung, or cut off by Herdr) no longer stops the next: longer than an exec's 30 s.
const READ_LIMIT = 45000;
// Lists not read for this long aren't counted: no number rather than an old one (SF-177).
const STALE = 90000;
// A machine's cache older than this is not counted: the tab bar rewrites it every 20 s (a read may take 30 s more), and
// a machine it doesn't read keeps whatever a chat or Plan last saw there, tasks accepted since included.
const CACHE_FRESH = 90000;
// when the read behind a cache ended: its first line is "start end" (ms)
const readAt = (text) => Number(String(text).split("\n", 1)[0].split(" ")[1]) || 0;

// Another machine's lists from its cached `list --all --json`: the groups herdr-task printed, as the panel's lists.
export function cachedLists(text, machine) {
  try {
    const groups = JSON.parse(String(text ?? "").slice(String(text ?? "").indexOf("\n") + 1));
    return groups.filter((g) => g.tasks?.length).map((g) => ({ machine, folder: g.folder, name: g.name,
      slug: String(g.tasks[0].key ?? "").split("#")[0], prefix: g.tasks[0].prefix ?? autoPrefix(g.folder), tasks: g.tasks }));
  } catch {
    return [];
  }
}

// What waits, one row per thing: [{ machine, space, folder, ready }]. lists: every machine's task lists; given: the window.
export function waitingRows(lists, { inbox, terminals: terms, agents: ags, machines: ms, spaces: sps, answered = {} }) {
  const frame = liveFrame({ terminals: terms, agents: ags, machines: ms });
  const just = (key, of) => justAnswered(answered[key], of);
  const all = lists.flatMap((l) => l.tasks.map((task) => placeTask(l, task, frame)));
  const truth = new Map(all.map((p) => [`${p.list.machine ?? ""}:${p.list.folder}:${refOf(p.list, p.task)}`, p]));
  const placed = all.filter((p) => !(p.task.archived && p.task.state === "done"));
  const held = holdingItems(inbox, truth).filter((x) => !just(x.key, x.at));
  const rows = waitsRows({ placed, inbox: held, terminals: terms, answered: (p) => just(taskKey(p.list, p.task), p.task.needs_since) });
  const labels = new Map(terms.map((k) => [k.address, k.labels?.["herdr.task"]]));
  const bySlug = new Map(all.map((p) => [`${p.list.machine ?? ""}:${p.list.slug}#${p.task.id}`, p]));
  const where = { truth, lists,
    byTerminal: (a) => (labels.get(a) ? bySlug.get(`${a.includes("/") ? a.split("/")[0] : ""}:${labels.get(a)}`) ?? null : null),
    spaceAt: (x) => { const tab = tabOf(x); return tab ? sps.find((s) => (s.tabs ?? []).some((t) => t.id === tab)) : null; } };
  const at = (p) => ({ machine: p.list.machine ?? null, space: p.task.space ?? null, folder: p.list.folder });
  return [
    // terminal: the session that asks, when one does (a project's heading leaves the lead's own out of its number)
    ...rows.items.map((x) => { const h = homeOf(x, where); return { ...(h.p ? at(h.p) : { machine: x.machine ?? (x.terminal?.includes("/") ? x.terminal.split("/")[0] : null), space: h.space, folder: h.folder }), ...(x.terminal ? { terminal: x.terminal } : {}) }; }),
    ...rows.extra.map(at),
    ...rows.ready.map((p) => ({ ...at(p), ready: true })), // a task to accept: counted apart (views/spaces.js)
  ];
}

const bare = (id) => String(id ?? "").split("/").pop();
// How many of those rows are in one of these window spaces (by id; a row with no space, by folder).
export const countInSpaces = (rows, list) => rows.filter((r) => list.some((w) => (w.machine ?? null) === r.machine
  && (r.space ? bare(w.id) === bare(r.space) : w.folder === r.folder))).length;

// Those rows per project (projects.json, as the panel's scope counts them): slug -> n.
export function countByProject(rows, projectsText) {
  const all = projectsOf(projectsText);
  const out = new Map();
  for (const r of rows) {
    const slug = projectOf(all, r);
    if (slug) out.set(slug, (out.get(slug) ?? 0) + 1);
  }
  return out;
}

// The feed the sidebar keeps: the task lists, read now and then (this computer's on a change too). This computer's
// and each other machine's are read on their own, so one that hangs or fails stops no other.
export class WaitsFeed {
  constructor() {
    this.local = [];
    this.readAt = 0; // when this computer's lists were last read
    this.remote = new Map(); // machine -> { text, lists, seen: when its cache was last looked at }
    this.files = new Map();
    this.states = new Map(); // task ("<machine or nothing>:<slug>#<id>") -> its state, by the lists as last read
    this.localOnce = new Once(READ_LIMIT);
    this.remoteOnce = new Map(); // machine -> its Once
  }

  start(cx, changed, on = () => true) {
    this.on = on;
    this.now = []; // the rows as last worked out (a draw only reads them: placing every task is too much for one)
    const read = (cx) => go(cx, async (cx) => { if ((await this.read()) && this.update()) changed(cx); });
    read(cx);
    // not waited for: each machine's read has its own guard (Once), so a slow one doesn't hold up the rest
    every(cx, READ_EVERY, (cx) => { read(cx); });
    // what Herdr knows live and what the engine publishes move between reads
    every(cx, 2000, (cx) => { if (this.update()) changed(cx); });
    cx.spawn(async (cx) => {
      let w = null;
      for (;;) {
        w ??= watchFolder(dirs().tasks).then(() => true, () => false);
        const got = await within(cx, 5000, w, "wait");
        if (got === "wait") continue;
        w = null;
        if (!got) await cx.sleep(5000);
        else read(cx); // a task of its own: a read that is cut off mustn't end this loop with it
      }
    });
  }

  // Reads every list; whether anything changed.
  async read() {
    if (!this.on()) return false;
    const known = machines();
    const names = known.map((m) => m.name).filter(Boolean);
    let gone = false;
    for (const name of [...this.remote.keys()]) if (!names.includes(name)) gone = this.remote.delete(name) || gone;
    // Only a connected machine's cache is read: one still loading may turn out unreachable, and its cache may be days
    // old (the panel gets no lists from it then). What was read while it was connected stays, as in the panel.
    const ready = known.filter((m) => m.name && m.layout === "ready").map((m) => this.readMachine(m.name));
    const got = await Promise.all([this.readHere(), ...ready]);
    if (!gone && !got.includes(true)) return false;
    const lists = [...this.local, ...[...this.remote.values()].flatMap((r) => r.lists)];
    this.states = new Map(lists.flatMap((l) => l.tasks.map((task) => [`${l.machine ?? ""}:${l.slug}#${task.id}`, task.state])));
    return true;
  }

  // Is the task of this session closed, by the label it has (herdr.task)? False too when its list isn't read.
  closed(address, task) {
    return Boolean(task) && this.states.get(`${address.includes("/") ? address.split("/")[0] : ""}:${task}`) === "done";
  }

  async readHere() {
    const n = this.localOnce.take();
    if (!n) return false;
    const files = this.files;
    try {
      const r = await exec("sh", ["-c", READ_PANEL, ...panelArgs(files)]);
      if (r.code !== 0 || !this.localOnce.fresh(n)) return false; // failed, or a later read has answered
      let changed = false;
      if (r.stdout !== this.text) {
        const got = panelLists(r.stdout, files);
        this.files = got.files;
        this.local = got.lists.map((d) => ({ ...d, machine: null, prefix: d.prefix || autoPrefix(d.folder), tasks: Array.isArray(d.tasks) ? d.tasks : [] }));
        this.text = r.stdout;
        changed = true;
      }
      this.readAt = Date.now();
      return changed;
    } catch {
      return false; // Unreadable: the lists last read stay, until they are STALE.
    } finally {
      this.localOnce.done(n);
    }
  }

  async readMachine(name) {
    let once = this.remoteOnce.get(name);
    if (!once) this.remoteOnce.set(name, (once = new Once(READ_LIMIT)));
    const n = once.take();
    if (!n) return false;
    try {
      const text = await readTextFile(`${appHome()}/data/list-all/m-${name.replace(/\//g, "_")}.json`);
      if (!once.fresh(n) || !text) return false;
      if (Date.now() - readAt(text) > CACHE_FRESH) return this.remote.delete(name);
      const had = this.remote.get(name);
      if (had?.text === text) {
        had.seen = Date.now();
        return false;
      }
      this.remote.set(name, { text, lists: cachedLists(text, name), seen: Date.now() });
      return true;
    } catch {
      return false; // Not read yet: nothing of that machine's but what the inbox holds.
    } finally {
      once.done(n);
    }
  }

  // A connected machine whose cache couldn't be looked at for a while gives none; one out of reach keeps what it had.
  lists() {
    const ready = new Set(machines().filter((m) => m.layout === "ready").map((m) => m.name));
    const kept = [...this.remote].filter(([name, r]) => !ready.has(name) || Date.now() - r.seen <= STALE);
    return [...this.local, ...kept.flatMap(([, r]) => r.lists)];
  }

  // Works the rows out from the window; whether they changed.
  update() {
    if (!this.on()) return false;
    const rows = Date.now() - this.readAt > STALE ? []
      : waitingRows(this.lists(), { inbox: items(), terminals: terminals(), agents: agents(), machines: machines(), spaces: spaces(), answered: shared("tasks.answered") ?? {} });
    const same = JSON.stringify(rows) === JSON.stringify(this.now);
    this.now = rows;
    return !same;
  }
}
