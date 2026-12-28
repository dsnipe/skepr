import { describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { unhurried } from "../test/limit";

const shown: Record<string, any> = {};
let needs: any[] = [];
let shut = "[]";
let terms: any[] = [];
class Input { static new() { return new Input(); } on() {} value() { return ""; } set_value() {} focus() {} release() {} }
const herdr = {
  agents: () => [], panes: () => [], terminals: () => terms, spaces: () => [], machines: () => [], props: () => undefined,
  appHome: () => "/app", home: () => "/h", theme: () => new Proxy({}, { get: () => "#000" }),
  settings: () => ({}), shared: (k: string) => (k === "tasks.group" ? "you" : k === "addons.off" ? [] : shown[k]), setShared: (k: string, v: any) => { shown[k] = v; },
  run: () => {}, openOverlay: () => {}, closeOverlay: () => {}, layout: () => ({}), nextCommand: () => new Promise(() => {}), watchFolder: () => {},
  readTextFile: async () => null, writeTextFile: async () => {}, exec: async () => ({ code: 0, stdout: "", stderr: "" }),
};
// how often a render asks Herdr for something: each call copies it
let calls: Record<string, number> = {};
const asked = Object.fromEntries(Object.entries(herdr).map(([k, f]: [string, any]) => [k, (...a: any[]) => { calls[k] = (calls[k] ?? 0) + 1; return f(...a); }]));
mock.module("herdr", () => fakeHerdr(asked));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: Input }));
mock.module("../mods/tasks/inbox.js", () => ({
  items: () => needs, ASKS: () => "/app/data/chat-asks", toAgent: () => {}, peekTerminal: () => {},
  reasonOf: () => "Waits", reqReason: () => "Asks a question", REASONS: {}, fit: (s: string) => s, tabOf: () => null,
}));
const { default: Tasks } = await import("../mods/tasks/main.js");
unhurried(Tasks);

const cx: any = new Proxy({ spawn: () => {}, timer: { every: () => {}, after: () => {} }, focus_handle: () => ({ focus: () => {} }), sleep: async () => {} },
  { get: (t, k) => (t as any)[k] ?? (() => {}) });
const projects = JSON.stringify({ version: 1, projects: { a: { title: "Project A", members: ["sp1"] }, b: { title: "Project B", members: ["sp2"] } } });


// Archived tasks cost a render nothing but a count (SF-73): "This view could not be re-rendered ... interrupted" came from
// building an entry for every archived task on each render (about 830 tasks, 723 of them archived). Counted, not timed:
// entries made and task fields read at 100 and at 700 archived tasks, with goals off and on. TASKS_BENCH=1 prints ms.
let reads = 0, made = 0;
const counted = (t: any) => new Proxy(t, { get: (o, k) => { reads++; return o[k]; } });
const orig = Tasks.prototype.makeEntry;
Tasks.prototype.makeEntry = function (p: any) { made++; return orig.call(this, p); };
// one project's list of 4 live tasks, 100 done and the rest archived, a goal on every fifth
function lists(archived: number, goals = false) {
  return [0, 1].map((l) => ({
    machine: null, folder: `/w/${l}`, slug: `l${l}`, prefix: `L${l}`, name: `list ${l}`, slots: 2, automations: [],
    tasks: Array.from({ length: 4 + 50 + archived / 2 }, (_, i) => {
      const id = i + 1, space = l ? "sp2" : "sp1";
      const state = i < 1 ? "running" : i < 3 ? "queued" : i < 4 ? "running" : "done";
      return counted({ id, title: `Task ${l}-${id}`, state, space, agents: [], started: 1000, done_at: 2000, queued_at: id, position: id,
        ...(i >= 54 ? { archived: 3000 + i } : {}), ...(goals && i % 5 === 0 ? { goal: `Goal ${i % 3}` } : {}) });
    }),
  }));
}
function render(archived: number, o: { scope?: string; goals?: boolean; open?: boolean; q?: string } = {}) {
  shown["tasks.scope"] = o.scope ?? "";
  const before = (globalThis as any).localStorage;
  (globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const t: any = new Tasks();
  t.init({}, cx);
  (globalThis as any).localStorage = before;
  t.lists = lists(archived, o.goals); t.ready = true; t.projectsText = projects;
  t.archivedOpen = Boolean(o.open);
  if (o.q) t.query = { value: () => o.q, set_value() {}, focus() {} };
  terms = Array.from({ length: 40 }, (_, i) => counted({ address: `l0-${i}`, state: "live", status: "working", labels: { "herdr.task": `l0#${i + 1000}` } }));
  reads = 0; made = 0; calls = {}; built.length = 0;
  const at = performance.now();
  t.render(cx);
  return { reads, made, ms: performance.now() - at, t };
}

describe("Tasks: archived tasks cost a render no more than a count", () => {
  for (const [what, o] of [["all projects", {}], ["goals on", { goals: true }], ["a project", { scope: "p:a" }], ["a project, goals on", { scope: "p:a", goals: true }]] as const) {
    test(what, () => {
      const small = render(100, o), big = render(700, o);
      if (process.env.TASKS_BENCH) {
        for (let i = 0; i < 5; i++) render(700, o);
        const times = Array.from({ length: 30 }, () => render(700, o).ms).sort((a, b) => a - b);
        console.log(`${what}: 700 archived, a render takes ${times[15].toFixed(1)} ms (median of 30); entries ${small.made} -> ${big.made}; reads ${small.reads} -> ${big.reads}`);
      }
      // seven times the archived tasks: no entry for any of them, and the reads grow by a steady step each (place() reads about fourteen fields)
      expect(big.made).toBe(small.made);
      expect(big.reads - small.reads).toBeLessThan(600 * 24);
    });
  }
  test("the terminals are read once a render, not once an archived task", () => {
    // 40 terminals: a scan of them for each of 600 more tasks would read 24000 fields more
    const small = render(100), big = render(700);
    // (two of them are the look for a goal, which shows the goals once a task has one)
    expect(big.reads - small.reads).toBeLessThan(600 * 16 + 40 * 8);
  });
  test("goals are made again only when what they come from changed", () => {
    const { t } = render(100, { goals: true });
    const first = t.goalsMade?.goals;
    expect(first?.length).toBeGreaterThan(0);
    t.render(cx);
    expect(t.goalsMade.goals).toBe(first); // nothing changed: the same goals
    for (const [what, change] of [["lists", () => { t.lists = [...t.lists]; }], ["view", () => { t.view = { goals: [] }; }], ["via", () => { t.via = "m"; }],
      ["projects", () => { t.projectsText = projects.replace("Project B", "Project C").replace(/ /g, "  "); }], ["a space", () => { t.projectsText = JSON.stringify({ version: 1, projects: { a: { title: "Project A", members: ["sp2"] } } }); }]] as const) {
      const before = t.goalsMade.goals;
      change(); t.render(cx);
      expect(t.goalsMade.goals, what).not.toBe(before);
    }
  });
  test("the Archived view and a search still list them", () => {
    expect(render(700, { open: true }).made).toBeGreaterThan(0);
    expect(render(700, { q: "Task 0-" }).made).toBeGreaterThan(0);
  });
});
