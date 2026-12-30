import { test, mock, expect } from "bun:test";
import { unhurried } from "../test/limit";
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const { fakeHerdr } = await import(ROOT + "/service/fake-herdr.ts");
const { built, fakeGpuiBase, fakeGpuiKit } = await import(ROOT + "/service/fake-gpui.ts");

const DARK = { background: "#1b1c20", foreground: "#f2f2f5", border: "#34353b", muted: "#aeb0bb", dim: "#7e808b", hover: "#26272c", selected: "#383a42", surface: "#222328", accent: "#adc5ff", input: "#3a3b42", raised: "#2a2b31", solid: "#f2f2f5", solid_foreground: "#1b1c20" };
const LIGHT = { background: "#ffffff", foreground: "#17181b", border: "#e4e5e9", muted: "#666975", dim: "#8b8e99", hover: "#f2f3f5", selected: "#e3e5e9", surface: "#f7f7f9", accent: "#375da6", input: "#d5d7dc", raised: "#eeeff2", solid: "#17181b", solid_foreground: "#ffffff" };
let dark = true;
let shown: Record<string, any> = {};
let terms: any[] = [];
let needs: any[] = [];
let spacesList: any[] = [];
const files: Record<string, string> = {};
class Input { text = ""; on() {} value() { return this.text; } set_value(v: string) { this.text = v; } focus() {} static new() { return new Input(); } }
mock.module("herdr", () => fakeHerdr({
  agents: () => (asked++, []), panes: () => (asked++, []), terminals: () => (asked++, terms), spaces: () => (asked++, spacesList), machines: () => (asked++, []), props: () => undefined,
  appHome: () => "/app", home: () => "/h", theme: () => (dark ? DARK : LIGHT), settings: () => ({ dark }),
  shared: (k: string) => (k === "tasks.group" ? shown[k] ?? "you" : k === "addons.off" ? [] : shown[k]), setShared: (k: string, v: any) => { shown[k] = v; },
  run: () => {}, openOverlay: () => {}, closeOverlay: () => {}, layout: () => ({}), nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
  readTextFile: async (p: string) => files[p] ?? null, writeTextFile: async () => {}, exec: async () => ({ code: 0, stdout: "", stderr: "" }), window: () => ({ platform: "macos" }),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: Input }));
mock.module(ROOT + "/mods/tasks/inbox.js", () => ({
  items: () => needs, ASKS: () => "/app/data/chat-asks", toAgent: () => {}, peekTerminal: () => {},
  reasonOf: (x: any) => x.why ?? "Waits", reqReason: () => "Asks a question", REASONS: {}, fit: (s: string) => s, tabOf: () => null,
}));
(globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { default: Tasks } = await import(ROOT + "/mods/tasks/main.js");
unhurried(Tasks);


// Work is counted, never timed (SF-140): a loaded machine reads no more fields than a calm one. `reads` is every field
// read of a task and of a list, `looked` of a terminal and of a space, `asked` every list asked of Herdr (each call copies it), `parsed`
// every JSON.parse.
let reads = 0, looked = 0, asked = 0, parsed = 0;
const parse = JSON.parse;
const counted = <T extends object>(x: T): T => new Proxy(x, { get: (o: any, k) => { reads++; return o[k]; } });
const seen = <T extends object>(x: T): T => new Proxy(x, { get: (o: any, k) => { looked++; return o[k]; } });

// A big task list (SF-124): the list view must stay far inside Herdr's ~50 ms render budget ("interrupted").
const M = 60000, now = Date.now(), ago = (m: number) => now - m * M;
function big(nLists: number, per: number) {
  spacesList = []; terms = [];
  const projects: any = {};
  const lists: any[] = [];
  for (let i = 0; i < nLists; i++) {
    const sp = "sp" + i, folder = "/f" + i;
    spacesList.push(seen({ id: sp, name: "space" + i, folder, machine: null }));
    projects["p" + i] = { title: "Project " + i, members: [sp] };
    const tasks: any[] = [];
    for (let n = 1; n <= per; n++) {
      const k = n % 6;
      const state = k === 0 ? "queued" : k === 1 ? "running" : k === 2 ? "ready" : "done";
      const started = ago(600 + n);
      tasks.push({ id: n, title: "Task " + n + " of list " + i, state, space: sp, agents: [], started, position: state === "queued" ? n : undefined, queued_at: n,
        first_ready_at: started + 20 * M, ready_at: started + 25 * M, done_at: state === "done" ? ago(n % 2 ? 60 + n : 9000 + n) : 0,
        archived: state === "done" && n % 3 === 0 ? ago(100 + n) : undefined });
    }
    lists.push(counted({ machine: null, folder, slug: "p" + i, prefix: "P" + i, name: "space" + i, slots: 3, automations: [], tasks: tasks.map(counted) }));
    for (const x of tasks) if (x.state === "running") terms.push(seen({ address: "w-" + i + "-" + x.id, state: "live", status: "working", labels: { "herdr.task": "p" + i + "#" + x.id } }));
  }
  return { lists, projects: JSON.stringify({ version: 1, projects }) };
}
const spawned: any[] = [];
const cx: any = new Proxy({ spawn: (f: any) => spawned.push(f), timer: { every: () => {}, after: (ms: number, f: any) => { if (!ms) f(cx); } }, focus_handle: () => ({ focus: () => {} }), sleep: async () => {} },
  { get: (t, k) => (t as any)[k] ?? (() => {}) });
const flush = async () => { while (spawned.length) await spawned.shift()!(cx); };

// Fields read per task, in a render and in making the goals: about twice what they are today.
const PER_TASK = 150, PER_GOALS_TASK = 20;
// Fields read of terminals and spaces in a render at 480 tasks: a quarter over today's 19,230 (a row already looks
// through the terminals for its helpers; one more such scan a row adds 7,000).
const LOOKED = 24000;

async function panel(nLists: number, per: number, scope = "") {
  shown = { "tasks.view": "list", "tasks.scope": scope };
  needs = [];
  const { lists, projects } = big(nLists, per);
  const t: any = new Tasks();
  t.init({}, cx);
  spawned.length = 0;
  t.lists = lists; t.ready = true; t.projectsText = projects; t.width = 400;
  for (let i = 0; i < 3; i++) { t.lastScope = scope; t.render(cx); await flush(); }
  return t;
}
// one render's work
const work = (t: any, scope: string) => {
  t.lastScope = scope; reads = 0; looked = 0; asked = 0; parsed = 0;
  JSON.parse = ((...a: Parameters<typeof parse>) => (parsed++, parse(...a))) as typeof parse;
  try { t.render(cx); } finally { JSON.parse = parse; }
  return { reads, looked, asked, parsed };
};


const draw = (t: any) => { built.length = 0; t.render(cx); return built.length; };

test("a render of hundreds of tasks stays far inside Herdr's budget", async () => {
  const small = await panel(6, 20), at20 = { all: work(small, ""), one: work(small, "p:p0") };
  const big = await panel(6, 80), at80 = { all: work(big, ""), one: work(big, "p:p0") };
  console.log("render, fields read at 120 and 480 tasks: every project " + at20.all.reads + ", " + at80.all.reads
    + "; of terminals and spaces " + at80.all.looked + ", " + at80.one.looked + "; one project " + at20.one.reads + ", " + at80.one.reads + "; Herdr lists asked: " + at80.all.asked);
  for (const k of ["all", "one"] as const) {
    expect(at80[k].reads / at20[k].reads).toBeLessThan(5); // four times the tasks: about four times the reads
    expect(at80[k].asked).toBeLessThan(40); // once a render, not once a row
    expect(at80[k].parsed).toBeLessThan(40);
    expect(at80[k].looked).toBeLessThan(LOOKED);
  }
  expect(at80.all.reads).toBeLessThan(480 * PER_TASK);
  expect(at80.one.reads).toBeLessThan(480 * PER_TASK);
});

test("the usual time is kept until the lists change", async () => {
  const t = await panel(2, 30);
  const entries = () => t.lists.flatMap((l: any) => l.tasks).filter((x: any) => x.state === "done").map((x: any) => ({ state: x.state, startedAt: x.started, firstReadyAt: x.first_ready_at, readyAt: x.ready_at, doneAt: x.done_at }));
  t.usualMemo = null; t.usualRuns = 0;
  const a = t.usualOf(entries(), []);
  expect(a).toBe(20 * M);
  expect(t.usualRuns).toBe(1);
  expect(t.usualOf(entries(), [])).toBe(a);
  expect(t.usualRuns).toBe(1); // same data: read once, not again
  for (const l of t.lists) for (const x of l.tasks) if (x.state === "done") x.first_ready_at = x.started + 40 * M;
  t.lists[0].tasks.push({ id: 999, title: "new", state: "done", space: "sp0", agents: [], started: now - 900 * M, first_ready_at: now - 860 * M, done_at: now - 5 * M });
  expect(t.usualOf(entries(), [])).toBe(40 * M);
  expect(t.usualRuns).toBe(2);
  for (const l of t.lists) for (const x of l.tasks) if (x.state === "done") x.started -= 1000; // an edit that keeps every count
  t.usualOf(entries(), []);
  expect(t.usualRuns).toBe(3);
});

test("a render that was cut off is followed by a lean one, then the full view again", async () => {
  const t = await panel(4, 80, "");
  const full = draw(t);
  expect(t.lean()).toBe(false);
  t.rendering = true; // what a stopped render leaves behind: no finally ran
  const lean = draw(t);
  expect(t.lean()).toBe(true);
  expect(lean).toBeLessThan(full);
  expect(t.rendering).toBe(false);
  t.leanUntil = 0;
  expect(draw(t)).toBe(full);
});


// SF-127: the goals (the Plan view's) were made with a find over every task for each planner goal, and the render that made them
// was cut off before the memo was kept: "This view could not be re-rendered: interrupted" (goalsOf).
function withGoals(t: any, nGoals: number) {
  const projects: any[] = [], goals: any[] = [];
  t.lists.forEach((l: any, i: number) => {
    l.tasks.forEach((x: any, n: number) => { x.goal = "Goal " + (n % nGoals); });
    projects.push({ machine: "", folder: l.folder, project: "p" + i });
    for (let g = 0; g < nGoals; g++) goals.push({ title: "Goal " + g, project: "p" + i, folder: l.folder, total: 5, done: 2, status: "active" });
  });
  t.view = { here: "", configured: true, runs_here: true, projects, goals };
  t.viewAt = Date.now();
  t.lists = [...t.lists]; // (the tasks changed in place: a load makes new lists)
  t.render(cx); // what else the new lists make is made here, not counted with the goals
  t.goalsMade = null; t.goalsRuns = 0;
}

test("goals of hundreds of tasks and planner goals are made fast and only when the data changes", async () => {
  const t = await panel(8, 300, "p:p0");
  withGoals(t, 60);
  const first = work(t, "p:p0"); // the first render makes them
  expect(t.goalsRuns).toBe(1);
  const again = work(t, "p:p0");
  expect(t.goalsRuns).toBe(1); // same lists, view and scope menu: not made again
  console.log("render with goals, fields read: first " + first.reads + "; kept " + again.reads);
  // 2400 tasks and 480 planner goals: making them is a few passes over the tasks (a find a goal was hundreds)
  expect(first.reads - again.reads).toBeLessThan(2400 * PER_GOALS_TASK);
  expect(again.reads).toBeLessThan(2400 * PER_TASK);
  t.lists = [...t.lists]; // a load makes new lists
  t.render(cx);
  expect(t.goalsRuns).toBe(2);
});

test("a cut-off render keeps the last goals instead of making them again", async () => {
  const t = await panel(3, 60, "p:p0");
  withGoals(t, 10);
  t.render(cx);
  const first = t.goalsMade.goals;
  t.lists = [...t.lists];
  t.rendering = true; // what a stopped render leaves behind
  t.render(cx);
  expect(t.goalsMade.goals).toBe(first);
  expect(t.goalsRuns).toBe(1);
  t.leanUntil = 0;
  t.render(cx);
  expect(t.goalsRuns).toBe(2);
});

test("goalsOf grows with the tasks, not tasks times planner goals", async () => {
  const { goalsOf } = await import(ROOT + "/mods/tasks/core/plan-view.js");
  const make = (nLists: number, per: number, nGoals: number) => {
    const lists: any[] = [], projects: any[] = [], goals: any[] = [];
    for (let i = 0; i < nLists; i++) {
      const tasks: any[] = [];
      for (let n = 1; n <= per; n++) tasks.push({ id: n, state: n % 3 ? "done" : "running", space: "sp" + i, goal: "Goal " + (n % nGoals), archived: n % 2 ? 1 : undefined });
      lists.push(counted({ machine: null, folder: "/f" + i, name: "s" + i, space: "sp" + i, tasks: tasks.map(counted) }));
      projects.push({ machine: "", folder: "/f" + i, project: "p" + i });
      for (let g = 0; g < nGoals; g++) goals.push({ title: "Goal " + g, project: "p" + i, folder: "/f" + i, total: 5, done: 2, status: "active" });
    }
    return { lists, view: { here: "", projects, goals } };
  };
  const { lists, view } = make(10, 1000, 100);
  let calls = 0;
  reads = 0;
  const out = goalsOf({ lists, view, bucket: (e: any) => { calls++; return e.folder; } });
  console.log("goalsOf, 10 lists x 1000 tasks x 100 goals: " + reads + " fields read, " + calls + " bucket calls");
  expect(out.length).toBe(1000);
  expect(reads).toBeLessThan(10000 * PER_GOALS_TASK); // a few passes over the tasks, not one per planner goal
  expect(calls).toBeLessThan(50); // a folder and space once, not once per task and goal
});

test("queueReason counts the queued tasks ahead as the plain filter did, and fast for thousands of queued", async () => {
  const T: any = await import(ROOT + "/core/tasks.js");
  const tasks: any[] = [];
  for (let n = 1; n <= 3000; n++) tasks.push({ id: n, state: n % 7 === 0 ? "running" : "queued", queued_at: (n * 7919) % 1000, position: n % 5 === 0 ? (n * 31) % 50 : undefined, after: n % 11 === 0 ? [n - 1] : [] });
  const list: any = { machine: null, folder: "/f", name: "f", tasks: tasks.map(counted) };
  const byId = T.tasksById(list);
  const order = (t: any) => [t.position ?? Infinity, t.queued_at ?? 0, t.id];
  const before = (a: any, b: any) => { const x = order(a), y = order(b); const i = x.findIndex((v: any, k: number) => v !== y[k]); return i >= 0 && x[i] < y[i]; };
  const free = tasks.filter((t) => t.state === "queued" && !T.afterIds(list, t, null, byId).length);
  const want = (t: any) => free.filter((x) => x.id !== t.id && before(x, t)).length;
  reads = 0;
  const words = list.tasks.filter((t: any) => t.state === "queued").map((t: any) => T.queueReason(list, t, 99, byId));
  console.log("queueReason, 3000 queued: " + reads + " fields read");
  expect(reads).toBeLessThan(3000 * 300); // a binary search each, not a pass over the queue (millions)
  for (const n of [1, 2, 5, 10, 11, 500, 2999]) {
    const t = tasks[n - 1];
    if (t.state !== "queued") continue;
    const w = want(t), got = T.queueReason(list, t, 99, byId);
    if (!t.after.length) expect(got).toBe(w ? `full · ${w} ahead` : "full · next");
  }
  expect(words.length).toBeGreaterThan(2000);
});
