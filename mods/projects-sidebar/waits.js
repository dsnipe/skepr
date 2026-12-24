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

const READ_EVERY = 10000;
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

// What waits, one row per thing: [{ machine, space, folder }]. lists: every machine's task lists; given: the window.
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
    ...rows.items.map((x) => { const h = homeOf(x, where); return h.p ? at(h.p) : { machine: x.machine ?? (x.terminal?.includes("/") ? x.terminal.split("/")[0] : null), space: h.space, folder: h.folder }; }),
    ...rows.extra.map(at),
    ...rows.ready.map(at),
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

// The feed the sidebar keeps: the task lists, read now and then (this computer's on a change too).
export class WaitsFeed {
  constructor() {
    this.local = [];
    this.remote = new Map(); // machine -> its lists
    this.files = new Map();
  }

  start(cx, changed, on = () => true) {
    this.on = on;
    this.now = []; // the rows as last worked out (a draw only reads them: placing every task is too much for one)
    const read = (cx) => cx.spawn(async (cx) => { if ((await this.read()) && this.update()) changed(cx); });
    read(cx);
    cx.timer.every(READ_EVERY, read);
    // what Herdr knows live and what the engine publishes move between reads
    cx.timer.every(2000, (cx) => { if (this.update()) changed(cx); });
    cx.spawn(async (cx) => {
      let w = null;
      for (;;) {
        w ??= watchFolder(dirs().tasks).then(() => true, () => false);
        const got = await Promise.race([w, cx.sleep(5000).then(() => "wait")]);
        if (got === "wait") continue;
        w = null;
        if (!got) await cx.sleep(5000);
        else if ((await this.read()) && this.update()) changed(cx);
      }
    });
  }

  // Reads every list; whether anything changed.
  async read() {
    if (this.reading || !this.on()) return false;
    this.reading = true;
    try {
      let changed = false;
      try {
        const text = (await exec("sh", ["-c", READ_PANEL, ...panelArgs(this.files)])).stdout;
        if (text !== this.text) {
          const got = panelLists(text, this.files);
          this.files = got.files;
          this.local = got.lists.map((d) => ({ ...d, machine: null, prefix: d.prefix || autoPrefix(d.folder), tasks: Array.isArray(d.tasks) ? d.tasks : [] }));
          this.text = text;
          changed = true;
        }
      } catch {
        /* Unreadable: the lists last read stay. */
      }
      const known = machines();
      const names = known.map((m) => m.name).filter(Boolean);
      for (const name of [...this.remote.keys()]) if (!names.includes(name)) changed = this.remote.delete(name) || changed;
      // Only a connected machine's cache is read: one still loading may turn out unreachable, and its cache may be days
      // old (the panel gets no lists from it then). What was read while it was connected stays, as in the panel.
      for (const { name, layout } of known) {
        if (!name || layout !== "ready") continue;
        try {
          const text = await readTextFile(`${appHome()}/data/list-all/m-${name.replace(/\//g, "_")}.json`);
          if (!text) continue;
          if (Date.now() - readAt(text) > CACHE_FRESH) { changed = this.remote.delete(name) || changed; continue; }
          if (this.remote.get(name)?.text === text) continue;
          this.remote.set(name, { text, lists: cachedLists(text, name) });
          changed = true;
        } catch {
          /* Not read yet: nothing of that machine's but what the inbox holds. */
        }
      }
      return changed;
    } finally {
      this.reading = false;
    }
  }

  lists() {
    return [...this.local, ...[...this.remote.values()].flatMap((r) => r.lists)];
  }

  // Works the rows out from the window; whether they changed.
  update() {
    if (!this.on()) return false;
    const rows = waitingRows(this.lists(), { inbox: items(), terminals: terminals(), agents: agents(), machines: machines(), spaces: spaces(), answered: shared("tasks.answered") ?? {} });
    const same = JSON.stringify(rows) === JSON.stringify(this.now);
    this.now = rows;
    return !same;
  }
}
