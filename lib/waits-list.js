// What makes "Waits on you" (SF-160), in one place: the Tasks panel (mods/tasks) lists these rows, and the projects
// sidebar (mods/projects-sidebar) counts them on a project's row, so the number and the list always agree. The
// sections, words and order stay core/waits.js's.
// Pure: what Herdr knows live comes in as arguments.
// Shared: the source is lib/waits-list.js; bin/sync-shared copies it into each mod in lib/COPIES.
import { place, RANK, machineOf, refOf } from "./core/tasks.js";
import { sectionOf, kindOfNeeds } from "./core/waits.js";

// A row answered in the panel stays out this long, until its agent moves on (SF-37). The panel says which in shared
// "tasks.answered" = { key: { at: when answered, of: since when that wait was } }, so the sidebar's number drops with it.
export const ANSWERED_MS = 30000;
export const justAnswered = (entry, of, now = Date.now()) => Boolean(entry) && entry.of === of && now - entry.at < ANSWERED_MS;

// a worker's own helper agent (SHEP-54): an hc child labelled reviewer or helper
export const isHelper = (k) => ["reviewer", "helper"].includes(k.labels?.["herdr.role"]) && !!k.parent;

// What placing many tasks asks of the live window, worked out once: terminals by task label, agents by address.
export function liveFrame({ terminals, agents, machines }) {
  const byTask = new Map();
  for (const k of terminals) {
    const l = k.labels?.["herdr.task"];
    if (l === undefined || k.state !== "live") continue;
    if (!byTask.has(l)) byTask.set(l, []);
    byTask.get(l).push(k);
  }
  return { terminals, byTask, shown: new Map(agents.map((a) => [a.address, a])), machines };
}

// A task's agents now: live terminals labelled with its key, on the folder's machine. where(k, a, m): what else a
// caller keeps of one ({ program, tab, pane }, for its clicks).
export function liveAgents(list, task, frame, where = null) {
  const key = `${list.slug}#${task.id}`, m = list.machine ?? null;
  return (frame.byTask.get(key) ?? []).filter((k) => machineOf(k.address) === m)
    .filter((k) => k.program?.key !== "shell" && !k.program?.shell && !isHelper(k))
    .map((k) => {
      // agents() knows when someone looked at a finished agent (done -> idle), as Herdr shows it.
      const a = frame.shown.get(k.address);
      return { address: k.address, status: a?.status ?? (RANK[k.status] ? k.status : null), role: k.labels?.["herdr.role"] ?? "worker",
        turn: k.turn, ...(where ? where(k, a, m) : {}),
        // when its status last changed: a quiet agent needs the person only after core/tasks.js GRACE_MS
        ...(typeof k.status_ms === "number" ? { since: k.status_ms } : {}) };
    });
}

// Its worker's own helper agents (SHEP-54: a reviewer it started as its hc child): never among its agents; one at
// work or asking keeps the task Working (core/tasks.js place()).
export function helperAgents(list, task, live, frame) {
  const key = `${list.slug}#${task.id}`, m = list.machine ?? null;
  const mine = new Set(live.map((a) => a.address.split("/").pop()));
  // on the folder's machine, a child of one of its agents
  return frame.terminals.filter((k) => k.state === "live" && k.labels?.["herdr.task"] === key && isHelper(k)
    && machineOf(k.address) === m && mine.has(String(k.parent).split("/").pop()))
    .map((k) => ({ address: k.address, status: frame.shown.get(k.address)?.status ?? (RANK[k.status] ? k.status : null) }));
}

// A task's status (its section), why it needs the person, and its live agents: core/tasks.js's place(), with what
// Herdr knows live (its agents now, whether its machine has loaded).
export function placeTask(list, task, frame, where = null) {
  const st = task.state;
  const live = st === "running" || st === "ready" ? liveAgents(list, task, frame, where) : [];
  const loaded = frame.machines.find((m) => (m.name ?? null) === (list.machine ?? null))?.layout !== "loading";
  return place(list, task, { live, loaded, helpers: live.length ? helperAgents(list, task, live, frame) : [] });
}

// An inbox item's (inbox.js) section: what it waits for.
const itemSection = (x) => x.kind === "ask" || x.kind === "blocked" ? "answer"
  : x.kind === "waiting" ? sectionOf(kindOfNeeds(x.needs ?? "reply", x.why)) : "stuck";

// The rows of Waits on you, each task once. placed: every task not archived, placed; inbox: inbox.js's items() that
// still hold (holdingItems(), not just answered), of the scope shown; terminals(); answered(p): a task answered just now.
// -> { items: the inbox items shown (of a task in two states, the one to answer), extra: tasks that need the person
// and no item says, ready: tasks to accept that wait in no other way }.
export function waitsRows({ placed, inbox, terminals, answered = () => false }) {
  const ref = (p) => `${p.list.machine ?? ""}:${p.list.folder}:${refOf(p.list, p.task)}`;
  // (made only when an item names a task: a render with many tasks reads no more of them than it must)
  let refs = null;
  const byRef = (key) => (refs ??= new Map(placed.map((p) => [ref(p), p]))).get(key);
  const labels = new Map(terminals.map((k) => [k.address, k.labels?.["herdr.task"]]));
  // the task an item is about, "" for none (an Assistant's, an automation's: each its own row)
  const taskOf = (x) => {
    if (x.kind === "auto") return "";
    if (x.terminal) { const l = labels.get(x.terminal); return l ? `${machineOf(x.terminal) ?? ""}:${l}` : ""; }
    if (!x.ref || !x.folder) return "";
    const p = byRef(`${x.machine ?? ""}:${x.folder}:${x.ref}`);
    return p ? `${x.machine ?? ""}:${p.list.slug}#${p.task.id}` : `${x.machine ?? ""}:${x.folder}:${x.ref}`;
  };
  const best = new Map(); // task -> the item that stands for it: the first to answer, else the first
  for (const x of inbox) {
    const t = taskOf(x);
    if (!t) continue;
    const held = best.get(t);
    if (!held || (itemSection(x) === "answer" && itemSection(held) !== "answer")) best.set(t, x);
  }
  const items = inbox.filter((x) => { const t = taskOf(x); return !t || best.get(t) === x; });
  // a task an item speaks for isn't listed again
  const named = new Set(inbox.filter((x) => x.ref && x.folder).map((x) => `${x.machine ?? ""}:${x.folder}:${x.ref}`));
  const asking = new Set(inbox.filter((x) => x.terminal).map((x) => x.terminal));
  // (a reviewer's ask is about its task too: its terminal is not among the task's agents)
  const covered = (p) => (named.size > 0 && named.has(ref(p))) || p.live.some((a) => asking.has(a.address))
    || (best.size > 0 && best.has(`${p.list.machine ?? ""}:${p.list.slug}#${p.task.id}`));
  return { items, covered, extra: placed.filter((p) => p.section === "needs" && !covered(p) && !answered(p)),
    ready: placed.filter((p) => p.section === "ready" && !covered(p)) };
}

// Where an inbox item is, for its project and its row: { p } (a placed task), else { home (an automation's list),
// space, folder, sp (the space its tab is in) }. byTerminal(address): { list, task, live } of the task its agent works
// on, or null; spaceAt(x): the window's space its tab is in.
export function homeOf(x, { truth, byTerminal, lists, spaceAt }) {
  const byRef = x.ref && x.folder ? truth.get(`${x.machine ?? ""}:${x.folder}:${x.ref}`) : null;
  if (byRef) return { p: byRef };
  const t = x.terminal ? byTerminal(x.terminal) : null;
  if (t) return { p: t };
  const sp = spaceAt(x) ?? null;
  // a failed automation is where its list is, as under Automations
  const home = x.kind === "auto" && lists.find((l) => l.folder === x.folder && (l.machine ?? null) === (x.machine ?? null));
  if (home) return { home, space: (home.automations ?? []).find((a) => a.id === x.id)?.space ?? x.space ?? null, folder: home.folder, sp };
  return { space: x.space ?? sp?.id ?? null, folder: x.folder ?? sp?.folder ?? null, sp };
}
