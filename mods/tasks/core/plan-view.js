// The Plan window (SF-44, mods/plan): what is later and how far each project is. Rows come from the task lists (the
// live state is Tasks'), what Start would wait for from `herdr-task list --json`'s start_waits, and what only the planner
// knows (goals, due dates, blockers, the board) from `herdr-task planner view`. Tasks shows now and next (SF-60).
// Pure: no herdr import, no file, no clock of its own; nothing here throws.
// Shared core: the source is core/plan-view.js; bin/sync-shared copies it into each mod in lib/COPIES.
import { PRIORITIES, afterIds, tasksById, refOf, priorityOf, goalKey, goalName, goalsShow, outsiderOf } from "./tasks.js";

const rank = (p) => { const i = PRIORITIES.indexOf(p); return i < 0 ? PRIORITIES.length : i; };
const NOT_STARTED = new Set(["todo", "scheduled"]);
// Long lists show this many rows, then "N more"; a goal's heading fewer.
export const FIRST = 12;
export const GOAL_FIRST = 5;

// Monday 00:00, local, of the week `now` is in: what "done this week" counts from.
export function weekStart(now) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

// The view's machines are the link machine's words ("": itself): as this window says them (null: this computer).
// via: the machine the view was asked from (null: this one).
export const viewMachine = (machine, view, via = null) => (!machine ? via : machine === view?.here ? null : machine);

// The mirrored project a list is, else null. A path typed for another machine may start with "~/".
export function mappingOf(view, list, via = null) {
  return (view?.projects ?? []).find((m) => viewMachine(m.machine, view, via) === (list.machine ?? null)
    && (m.folder === list.folder || (m.folder.startsWith("~/") && list.folder.endsWith(m.folder.slice(1))))) ?? null;
}

const byPlan = (a, b) => rank(a.priority) - rank(b.priority) || (a.due ?? "9999").localeCompare(b.due ?? "9999")
  || a.label.localeCompare(b.label, undefined, { numeric: true });

// A task's progress part: done (accepted this week), working, queued or later. null: it counts nowhere.
function partOf(task, since) {
  if (task.state === "done") return (task.done_at ?? 0) >= since ? "done" : null;
  if (task.archived) return null;
  return task.state === "queued" ? "queued" : NOT_STARTED.has(task.state) ? "later" : "working";
}

// Each bucket (the scope menu's key) with something done this week or still open: { key, done, working, queued, later,
// total }, total what "N done of M" says.
function progressOf(lists, bucket, scope, now) {
  const since = weekStart(now), out = new Map();
  for (const list of lists) for (const task of list.tasks) {
    const part = partOf(task, since);
    if (!part) continue;
    const key = bucket({ machine: list.machine ?? null, folder: list.folder, space: task.space ?? null, name: list.name });
    if (scope && key !== scope) continue;
    if (!out.has(key)) out.set(key, { key, done: 0, working: 0, queued: 0, later: 0, total: 0 });
    const n = out.get(key);
    n[part]++;
    n.total++;
  }
  return [...out.values()];
}

// Every goal of these lists and the planner's, one per (bucket, name): { key, name, bucket, open (tasks not done),
// done, total, live (a task not archived has it, or the planner's is planned or active), url, priority, target }.
// A goal that is a planner's initiative takes its numbers, plus this list's tasks that aren't in the plan (no
// initiative counts those); never fewer than the tasks seen here (one not yet in the planner's count).
export function goalsOf({ lists, view, via = null, bucket }) {
  const out = new Map();
  const at = (b, name) => {
    const key = goalKey(name), id = `${b}\n${key}`;
    if (!out.has(id)) out.set(id, { key, name, bucket: b, open: 0, done: 0, total: 0, live: false, waiting: 0, url: null, service: null, priority: "none", target: null, local: { done: 0, total: 0, mine: 0, mineDone: 0 }, plans: new Map() });
    return out.get(id);
  };
  // Each lookup below is made once (SF-127), not once per task or per planner goal: the bucket of a folder and space, the
  // list a project is, and a list's first task of each goal (a find in a loop over every task grew with goals x tasks).
  const buckets = new Map();
  const bucketOfEntry = (machine, folder, space, name) => {
    const k = `${machine ?? ""}\n${folder}\n${space ?? ""}\n${name}`;
    let b = buckets.get(k);
    if (b === undefined) buckets.set(k, (b = bucket({ machine: machine ?? null, folder, space, name })));
    return b;
  };
  const seen = new Map(); // list -> { live: Map key -> first task not archived, any: Map key -> first task, first, firstLive }
  const sampleOf = (list) => {
    let s = seen.get(list);
    if (s) return s;
    s = { live: new Map(), any: new Map(), first: list.tasks?.[0], firstLive: null };
    for (const t of list.tasks ?? []) {
      const k = goalKey(t.goal);
      if (!s.any.has(k)) s.any.set(k, t);
      if (!t.archived) { if (!s.live.has(k)) s.live.set(k, t); s.firstLive ??= t; }
    }
    seen.set(list, s);
    return s;
  };
  for (const list of lists) for (const task of list.tasks) {
    const name = goalName(task.goal);
    if (!name) continue;
    const g = at(bucketOfEntry(list.machine, list.folder, task.space ?? null, list.name), name);
    const done = task.state === "done";
    g.local.total++;
    if (done) g.local.done++;
    else if (!task.archived) g.open++;
    if (!task.planner?.issue) { g.local.mine++; if (done) g.local.mineDone++; }
    if (!task.archived) g.live = true;
  }
  const rankGroup = (g) => ["active", "planned", "proposed", "completed"].indexOf(g.status ?? "active");
  const listOf = new Map(); // project -> the first list that is it
  if (view?.goals?.length) for (const l of lists) { const pr = mappingOf(view, l, via)?.project; if (pr !== undefined && !listOf.has(pr)) listOf.set(pr, l); }
  for (const p of [...(view?.goals ?? [])].sort((a, b) => rankGroup(a) - rankGroup(b))) {
    const name = goalName(p.title);
    if (!name) continue;
    const list = listOf.get(p.project)
      ?? { folder: p.folder, name: p.folder.split("/").filter(Boolean).pop() ?? p.project };
    // the bucket its tasks here count in (a project is often its spaces, not its folder): a task with this goal, else any
    const key = goalKey(name), s = sampleOf(list);
    const sample = s.live.get(key) ?? s.any.get(key) ?? s.firstLive ?? s.first;
    const g = at(bucketOfEntry(list.machine, list.folder, (sample ? sample.space : list.space) ?? null, list.name), name);
    // one initiative per mirrored project counts (two of one name there: the active one); a goal spanning repos adds up
    if (g.plans.has(p.project)) continue;
    if (!g.plans.size) Object.assign(g, { name, url: p.url ?? null, service: p.url ? p.service ?? null : null, priority: p.priority ?? "none", target: p.target ?? null });
    else {
      if (!g.url && p.url) Object.assign(g, { url: p.url, service: p.service ?? null });
      if (rank(p.priority ?? "none") < rank(g.priority)) g.priority = p.priority;
      if ((p.target ?? "9999") < (g.target ?? "9999")) g.target = p.target;
    }
    g.plans.set(p.project, p);
    if (["active", "planned"].includes(p.status ?? "active")) g.live = true;
  }
  return [...out.values()].map(({ local, plans, ...g }) => {
    const sum = (k) => [...plans.values()].reduce((n, p) => n + (p[k] ?? 0), 0);
    return { ...g,
      // the planner's issues not done (this goal is not finished while any is open there)
      waiting: Math.max(0, sum("total") - sum("done")),
      total: plans.size ? Math.max(sum("total") + local.mine, local.total) : local.total,
      done: plans.size ? Math.max(sum("done") + local.mineDone, local.done) : local.done };
  });
}

// The same names across buckets, as one (All projects).
export function mergedGoals(goals) {
  const out = new Map();
  for (const g of goals) {
    const have = out.get(g.key);
    if (!have) { out.set(g.key, { ...g }); continue; }
    for (const k of ["open", "done", "total", "waiting"]) have[k] += g[k];
    have.live ||= g.live;
    if (!have.url && g.url) Object.assign(have, { url: g.url, service: g.service });
    if (rank(g.priority) < rank(have.priority)) have.priority = g.priority;
    if ((g.target ?? "9999") < (have.target ?? "9999")) have.target = g.target;
  }
  return [...out.values()];
}

// Goals by their initiative's priority and target date, then name.
export const byGoal = (a, b) => rank(a.priority) - rank(b.priority) || (a.target ?? "9999").localeCompare(b.target ?? "9999")
  || a.name.localeCompare(b.name, undefined, { numeric: true });

// lists: [{ machine, folder, name, prefix, tasks }]; view: planner view's answer (null: not read; configured false: no
// planner); waits: row id -> start_waits (words; null: it would run now; no entry: not known); bucket(entry { folder,
// space, name }): the scope menu's key; scope: "" all. Answers { rows, goals, progress }: rows.plan (linked: delegated or
// added) and rows.here (not linked) with a planner, else rows.later; every one a To do or Scheduled, in order.
// When goals show and a To do has one, groups: [{ key ("" No goal), name,
// done, total, url, rows (its To do and Scheduled), all (every task of it, as rows) }] in order, No goal last, and
// Later is grouped by them; else null.
export function planRows({ lists, view, via = null, waits = null, bucket, scope = "", now = Date.now() }) {
  const rows = { plan: [], here: [], later: [] };
  const every = new Map(); // a goal's key -> the rows of all its tasks
  const inScope = (list, task) => !scope || bucket({ machine: list.machine ?? null, folder: list.folder, space: task?.space ?? null, name: list.name }) === scope;
  const configured = Boolean(view?.configured);
  const keys = new Map(); // "<machine>:<ref>" of a linked task -> its issue's key and whether it is done
  for (const list of lists) for (const t of list.tasks) if (t.planner?.key) keys.set(`${list.machine ?? ""}:${refOf(list, t)}`, { key: t.planner.key, done: t.state === "done" });
  const done = new Set([...keys.values()].filter((k) => k.done).map((k) => k.key));
  for (const list of lists) {
    const mapped = mappingOf(view, list, via);
    // queued tasks waiting for a slot here: what a Queue would stand behind
    // (its tasks by number made once a list: afterIds would make them again for every task, SF-73)
    const own = tasksById(list);
    const ahead = list.tasks.filter((t) => t.state === "queued" && !t.archived && !afterIds(list, t, list.machine, own).length).length;
    for (const task of list.tasks) {
      const todo = NOT_STARTED.has(task.state) && !task.archived, goal = goalKey(task.goal);
      if (!(todo || goal) || !inScope(list, task)) continue;
      const ref = refOf(list, task), p = task.planner ?? null;
      const info = (mapped && view.issues?.[`${mapped.machine}:${mapped.folder}:${ref}`]) || {};
      // what it waits for: the plan's "blocked by" and herdr-task's --after, by the issue's key where it has one
      const mine = afterIds(list, task, list.machine, own).map((id) => keys.get(id)?.key ?? id.slice(id.lastIndexOf(":") + 1));
      const theirs = (info.after ?? []).filter((k) => !done.has(k));
      // "unsure": a blocker in a project that isn't mirrored: named, and Start stays
      const after = [...new Set([...theirs, ...mine, ...(info.unsure ?? []).filter((k) => !done.has(k))])];
      const id = `${list.machine ?? ""}:${list.folder}#${task.id}`;
      const row = { id, list, task, ref, title: task.title ?? "",
        label: p?.key ?? ref, url: p?.url ?? null, priority: priorityOf(task.priority), due: info.due ?? null, after,
        // only the plan holds it (herdr-task would start it): no button
        held: theirs.some((k) => !mine.includes(k)), own: mine.length > 0, wait: waits?.[id] ?? null, known: Boolean(waits && id in waits), ahead,
        outsider: outsiderOf(task), colleague: Boolean(p?.colleague), pending: Boolean(p?.pending && !p?.issue), add: todo && configured && !p?.issue && Boolean(mapped) && !mapped.reads_only && !mapped.no_cards, gone: info.gone ?? null,
        section: task.state, goal, archived: Boolean(task.archived), bucket: bucket({ machine: list.machine ?? null, folder: list.folder, space: task.space ?? null, name: list.name }) };
      if (goal) { if (!every.has(goal)) every.set(goal, []); every.get(goal).push(row); }
      if (todo) rows[!configured ? "later" : p?.issue ? "plan" : "here"].push(row);
    }
  }
  for (const part of Object.values(rows)) part.sort(byPlan);
  return { rows, groups: groupsOf({ lists, view, via, bucket, scope, rows, every }), progress: progressOf(lists, bucket, scope, now) };
}

// A goal's task rows by what the Plan says of them: at work (running, ready, queued), later (To do, Scheduled), done.
const WORK_ORDER = { running: 0, ready: 1, queued: 2 };
const byWork = (a, b) => (WORK_ORDER[a.section] ?? 3) - (WORK_ORDER[b.section] ?? 3) || byPlan(a, b);

function groupsOf({ lists, view, via, bucket, scope, rows, every }) {
  const todo = [...rows.plan, ...rows.here, ...rows.later].sort(byPlan);
  if (!goalsShow(lists.flatMap((l) => l.tasks)) || !every.size) return null;
  const known = mergedGoals(goalsOf({ lists, view, via, bucket }).filter((g) => !scope || g.bucket === scope)).sort(byGoal);
  const out = [];
  for (const g of known) {
    // archived tasks are out of its rows (its "N of M" still counts them); a planner goal with no task here stays hidden
    const mine = (every.get(g.key) ?? []).filter((r) => !r.task.archived);
    if (!g.live || !mine.length) continue;
    const later = todo.filter((r) => r.goal === g.key);
    const atWork = mine.filter((r) => r.section in WORK_ORDER || !(NOT_STARTED.has(r.section) || r.section === "done")).sort(byWork);
    const doneRows = mine.filter((r) => r.section === "done").sort(byPlan);
    const n = (s) => mine.filter((r) => r.section === s).length;
    const counts = { done: doneRows.length, working: n("running") + atWork.filter((r) => !(r.section in WORK_ORDER)).length, ready: n("ready"),
      queued: n("queued"), later: later.length };
    out.push({ key: g.key, name: g.name, done: g.done, total: g.total, url: g.url, service: g.service, target: g.target, counts,
      open: g.open, finished: g.open === 0 && !g.waiting && !later.length && !atWork.length,
      // the stacked bar, as parts of size: done is the number "N of M" says
      bar: { done: g.done, working: counts.working + counts.ready, queued: counts.queued,
        size: Math.max(g.total, g.done + counts.working + counts.ready + counts.queued + counts.later) || 1 },
      rows: later, atWork, doneRows, all: [...atWork, ...later, ...doneRows] });
  }
  const none = todo.filter((r) => !r.goal);
  if (none.length) out.push({ key: "", name: "No goal", done: 0, total: none.length, url: null, service: null, target: null,
    counts: { done: 0, working: 0, ready: 0, queued: 0, later: none.length }, bar: null, open: none.length, finished: false, rows: none, atWork: [], doneRows: [], all: none });
  return out.length ? out : null;
}

// A goal's counts in words, only the parts there are: "1 working · 1 ready · 2 later".
export const goalCountWords = (c) => ["working", "ready", "queued", "later"].filter((k) => c?.[k]).map((k) => `${c[k]} ${k}`).join(" · ");

// A progress card's words.
export const doneWords = (p) => `${p.done} done of ${p.total}`;
export const progressWords = (p) => ["done", "working", "queued", "later"].filter((k) => p[k]).map((k) => `${p[k]} ${k}`).join(" · ");

// What Start would wait for, in the Plan's words: "after SF-48", "full · 2 ahead", else herdr-task's own.
function waitWords(row) {
  if (row.own || row.wait?.startsWith("after ")) return row.after.length ? `after ${row.after.join(", ")}` : row.wait;
  if (/running \(\d+ at once\)$/.test(row.wait)) return row.ahead ? `full · ${row.ahead} ahead` : "full";
  return row.wait;
}

// A row's end: { words (before the button; "" none), button ("Read", "Start", "Queue" or null) }. Read: its card is an
// outsider's and the person hasn't read it as it is now, so herdr-task starts it neither now nor at its time. Queue: herdr-task start would
// queue it (start_waits, or --after still open). A Scheduled row has neither: the screens say when it starts.
// What a goal's row not waiting to start says instead.
const STATE_WORDS = { queued: "Queued", running: "Working", ready: "Ready", done: "Done" };
export function startEnd(row) {
  if (NOT_STARTED.has(row.section) && row.outsider && row.outsider.read !== "yes") return { words: row.outsider.read === "changed" ? "changed since you read it" : "", button: "Read" };
  if (row.section === "scheduled") return { words: "", button: null };
  // only a To do can be started: a row not known by these words is still at work
  if (!NOT_STARTED.has(row.section)) return { words: STATE_WORDS[row.section] ?? "Working", button: null };
  const after = row.after.length ? `after ${row.after.join(", ")}` : "";
  if (row.held) return { words: after, button: null };
  // known and null: it would run now, whatever the list's --after said a moment ago
  const queues = row.wait || (row.own && !row.known);
  return queues ? { words: waitWords(row), button: "Queue" } : { words: after, button: "Start" };
}

// "Add to plan" (SF-324): what the window's and the web's dialog say around a card's title and text, from
// `herdr-task plan --preview`'s answer. open: somebody nobody let in may read it (public, or not known: the same).
const PRIORITY_WORDS = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low" };
export function sendWords(preview) {
  const { place = {}, priority, goal, labels = [] } = preview?.shown ?? {};
  const known = place.visibility === "public", open = known || place.visibility !== "private";
  return { open,
    title: known ? "This will be public" : open ? "This may be public" : "Add to plan",
    who: known ? "Anyone on the internet will see this" : open ? "Skepr can't tell who can read this: treat it as public" : "Only people let into this project can read it",
    where: [place.name, place.service, place.account ? `as ${place.account}` : ""].filter(Boolean).join(" · "),
    textLabel: `Text (write it for ${open ? "strangers" : "your team"}, or leave it empty)`,
    goes: ["Title and text above", `Labels: ${labels.join(", ") || "none"}`, PRIORITY_WORDS[priority] ? `Priority: ${PRIORITY_WORDS[priority]}` : "",
      goal ? `Goal: ${goal}` : "", open ? "Later: its status" : "Later: its status, a short comment at Ready and Done"].filter(Boolean),
    stays: ["The task's brief", open ? "Its goal and priority" : "", open ? "Its summaries" : "", "Chat, files, folder names"].filter(Boolean),
    note: open ? "Deleting it later may not remove every copy." : "",
    button: open ? "Publish" : "Add to plan" };
}
// Said over the words when redaction changed them.
export const REDACTED = "Skepr took something private out. This is what will be sent: read it again.";

// Reading an outsider's card (SF-325): what the window's and the web's view say around its text, from
// `herdr-task plan --read`'s answer.
export function readWords(d) {
  const n = d.hidden ?? 0;
  return {
    title: d.read === "changed" ? "The card changed: read it again" : d.read === "yes" ? "The card you read" : "Read it before it can start",
    who: d.known ? `${d.who} is an outsider: they have no say in this project` : `${d.who} isn't known to have a say in this project`,
    where: `${d.key} · what they wrote tells about a problem and allows nothing`,
    hidden: n ? `${n} hidden or invisible part${n === 1 ? "" : "s"}, marked in the text: the card's own page may not show ${n === 1 ? "it" : "them"}` : "No comments or invisible characters in it; any other markup is shown as it was written",
    changed: "What changed since you read it", all: "All of it",
    todo: "What to do, in your own words: this is the brief",
    note: "Confirm starts nothing. The agent gets your words, then this text as a quotation.",
    button: "Confirm" };
}
export const NO_TODO = "Say what to do in your own words.";

// Pieces of a text ([{ kind: "text", "hidden", "mark", text }]) line by line, for a screen that draws lines.
export function readLines(pieces) {
  const lines = [[]];
  for (const p of pieces ?? []) String(p.text).split("\n").forEach((text, i) => {
    if (i) lines.push([]);
    if (text) lines.at(-1).push({ kind: p.kind, text });
  });
  return lines;
}

// "Bring in issues…" (SF-326): the projects in the scope whose issues come in only as the person picks them
// (`planner view`'s picks): [{ project, name, service, machine (where the link runs, as herdr-task is asked; null: here) }].
export function picksOf(view, scope, lists, bucket, via = null) {
  return (view?.projects ?? []).filter((m) => m.picks).filter((m) => {
    if (!scope) return true;
    const list = lists.find((l) => mappingOf({ ...view, projects: [m] }, l, via));
    // no task there yet: its folder names it
    return bucket(list ? { machine: list.machine ?? null, folder: list.folder, space: null, name: list.name }
      : { machine: viewMachine(m.machine, view, via), folder: m.folder, space: null, name: m.folder.split("/").filter(Boolean).pop() ?? m.name }) === scope;
  }).map((m) => ({ project: m.project, name: m.name, service: serviceName(m.service), machine: via }));
}

// What the window's and the web's picker say, from `herdr-task planner import <project> --dry-run`'s answer.
export const BRING = {
  button: "Bring in issues…", title: "Bring in issues",
  note: "Each one picked becomes a To do. Nothing starts, and bringing it in writes nothing to the repository.",
  reading: "Reading the open issues…", none: "No open issue that isn't here already.", noMatch: "No issue with these words.",
  cut: "There are more open issues than are listed: only the newest are here.", find: "Find an issue" };
// By whom an issue is: tone "warn" where its author isn't known to have a say in the project.
export const byWords = (i) => (!i.outsider ? { text: i.who, tone: "plain" } : i.known ? { text: `${i.who} · outsider`, tone: "warn" } : { text: `${i.who} · may be an outsider`, tone: "warn" });
export const bringButton = (n) => (n ? `Bring in ${n}` : "Bring in");
// Said once one of them is picked: what happens to it.
export const pickedWords = (issues) => {
  const n = issues.filter((i) => i.outsider).length;
  return n ? `${n === 1 && issues.length === 1 ? "It is" : n === issues.length ? "They are" : `${n} of them ${n === 1 ? "is" : "are"}`} by an outsider: you read ${n === 1 ? "it" : "each"} before it can start.` : "";
};
// The listed issues that have all these words (key, title, author).
export function foundIssues(issues, q) {
  const words = String(q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? issues.filter((i) => { const text = `${i.key} ${i.words} ${i.who}`.toLowerCase(); return words.every((w) => text.includes(w)); }) : issues;
}

// The button to a goal's page, by the planner of the link it came from. Unnamed: a view from an older link machine.
const serviceName = (id) => (id === "github" ? "GitHub" : id);
export const openWords = (goal) => `Open in ${serviceName(goal?.service) || "the planner"}`;

// "Open the board": the scope's one mirrored project's board, else the planner's front page (all projects).
export function boardUrl(view, scope, lists, bucket, via = null) {
  if (!view?.configured) return null;
  if (!scope) return view.projects.length === 1 ? view.projects[0].board ?? view.root : view.root ?? null;
  const list = lists.find((l) => mappingOf(view, l, via) && bucket({ machine: l.machine ?? null, folder: l.folder, space: null, name: l.name }) === scope);
  return list ? mappingOf(view, list, via).board ?? view.root : null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "2026-12-20" as "20 Dec"; with its year once it isn't this one. "" for none.
export function dayWords(iso, now = Date.now()) {
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(iso ?? "");
  if (!m) return "";
  return `${Number(m[3])} ${MONTHS[m[2] - 1]}${Number(m[1]) === new Date(now).getFullYear() ? "" : ` ${m[1]}`}`;
}

export const ago = (ms) => (ms < 90000 ? `${Math.max(0, Math.round(ms / 1000))} s` : ms < 5400000 ? `${Math.round(ms / 60000)} min` : `${Math.round(ms / 3600000)} h`);
// Older than this, a sync that says ok is not current: the link's pass is not running.
export const STALE_MS = 5 * 60000;

// A time of today as "14:05", of another day with the day.
export function sinceWords(ms, now = Date.now()) {
  const d = new Date(ms), two = (n) => String(n).padStart(2, "0"), at = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === new Date(now).toDateString() ? at : `${d.getDate()} ${MONTHS[d.getMonth()]} ${at}`;
}

// The footer: { tone ("ok", "warn", "bad", "none"), text }.
export function linkHealth(view, error, now = Date.now()) {
  if (error) return { tone: "bad", text: error };
  if (!view) return { tone: "none", text: "Reading the plan…" };
  if (!view.configured) return { tone: "none", text: "No planner linked: the plan is this list." };
  const h = view.health ?? {}, since = h.last_sync ? ago(now - h.last_sync) : null;
  const waiting = view.outbox ? ` · ${view.outbox} waiting to send` : "";
  if (h.ok === false) return { tone: "bad", text: `Planner${h.since ? ` since ${sinceWords(h.since, now)}` : ""}: ${h.error ?? "failing"}${since ? ` · synced ${since} ago` : ""}${waiting}` };
  const stopped = view.projects?.find((m) => m.stopped)?.stopped; // nothing is sent to one of them until the person answers, or a right is given
  if (stopped) return { tone: "warn", text: `${stopped}${waiting}` };
  if (!since) return { tone: "warn", text: `Planner not synced yet${waiting}` };
  if (now - h.last_sync > STALE_MS) return { tone: "warn", text: `Planner not synced for ${since}${waiting}` };
  return { tone: "ok", text: `Planner synced ${since} ago${waiting}` };
}
