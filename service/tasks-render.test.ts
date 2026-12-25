// A render of the window's Tasks panel grows with its tasks, not with their square (SF-40): Herdr gives a render about 50 ms
// and then shows the last one that worked (the live trace: interrupted in Map, in afterIds, in entry, in draw). Counted, not
// timed: every read of a task's field in one render, and every list asked of Herdr (a call copies it), at 48 and at 192
// tasks, with waits and with every group unfolded. TASKS_BENCH=1 also prints how long a render takes.
import { describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { unhurried } from "../test/limit";

const shown: Record<string, any> = {};
let needs: any[] = [];
let shut = "[]";
let terms: any[] = [];
let calm = false;
class Input { static new() { return new Input(); } on() {} value() { return ""; } set_value() {} focus() {} release() {} }
const herdr = {
  agents: () => [], panes: () => [], terminals: () => terms, spaces: () => [], machines: () => [], props: () => undefined,
  appHome: () => "/app", home: () => "/h", theme: () => new Proxy({}, { get: () => "#000" }),
  settings: () => ({}), shared: (k: string) => (k === "tasks.group" ? "you" : k === "addons.off" ? [] : shown[k]), setShared: (k: string, v: any) => { shown[k] = v; },
  run: () => {}, openOverlay: () => {}, closeOverlay: () => {}, layout: () => ({}), layoutOptions: () => ({ calm_look: calm }), nextCommand: () => new Promise(() => {}), watchFolder: () => {},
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

// n tasks over four lists, as a busy machine has them: most done, some queued (a few behind another), two running a list
let reads = 0;
const counted = (t: any) => new Proxy(t, { get: (o, k) => { reads++; return o[k]; } });
function lists(n: number) {
  return [0, 1, 2, 3].map((l) => ({
    machine: null, folder: `/w/${l}`, slug: `l${l}`, prefix: `L${l}`, name: `list ${l}`, slots: 2, automations: [],
    tasks: Array.from({ length: n / 4 }, (_, i) => {
      const id = i + 1, space = l < 2 ? "sp1" : "sp2";
      const state = i < 2 ? "running" : i < n / 16 ? "queued" : i === n / 16 ? "ready" : "done";
      return counted({ id, title: `Task ${l}-${id}`, state, space, agents: [], started: 1000, done_at: 2000, queued_at: id, position: id,
        ...(state === "queued" && i % 3 === 0 ? { after: [1] } : {}) });
    }),
  }));
}
// unfolded: the dim line's groups, or a project view's waits and Done today; waits: a wait for one task in sixteen
function render(n: number, scope: string, unfolded = false) {
  shown["tasks.scope"] = scope;
  shut = JSON.stringify(unfolded ? ["rest:open", "done:open", "project-waits:p:a", "project-done:p:a"] : []);
  needs = Array.from({ length: n / 16 }, (_, i) => ({ key: `w${i}`, kind: "waiting", folder: `/w/${i % 4}`, ref: `L${i % 4}-${n / 16 + 1 + Math.floor(i / 4)}`, machine: null, title: "Waits", at: 1000 + i }));
  const before = (globalThis as any).localStorage;
  (globalThis as any).localStorage = { getItem: (k: string) => (k === "shut" ? shut : null), setItem: () => {}, removeItem: () => {} };
  const t: any = new Tasks();
  t.init({}, cx);
  (globalThis as any).localStorage = before;
  t.lists = lists(n); t.ready = true; t.projectsText = projects;
  terms = t.lists.flatMap((l: any) => [1, 2].map((i) => ({ address: `${l.slug}-${i}`, state: "live", status: "working", labels: { "herdr.task": `${l.slug}#${i}` } })));
  reads = 0; calls = {}; built.length = 0;
  const at = performance.now();
  t.render(cx);
  return { reads, calls, ms: performance.now() - at };
}

test("the panel is a card of its own, but not with Calm look on", () => {
  const frame = () => { render(48, ""); return built.find((e) => e.calls.some(([n, a]: any) => n === "id" && a[0] === "tasks"))!.calls.map(([n]: any) => n).filter((n: string) => ["rounded", "border_1", "border_color"].includes(n)); };
  expect(frame()).toEqual(["rounded", "border_1", "border_color"]);
  calm = true;
  expect(frame()).toEqual([]);
  calm = false;
});

describe("Tasks: a render's work grows with the tasks, not their square", () => {
  for (const [what, scope, unfolded] of [["all projects", "", false], ["all projects, unfolded", "", true], ["a project's view", "p:a", false], ["a project's view, unfolded", "p:a", true]] as const) {
    test(what, () => {
      const small = render(48, scope, unfolded), big = render(192, scope, unfolded);
      // four times the tasks: about four times the reads, never sixteen
      expect(big.reads / small.reads).toBeLessThan(5);
      // Herdr's lists are read once a render, however many rows there are
      for (const list of ["machines", "terminals", "agents", "panes", "spaces", "layout"]) expect(big.calls[list] ?? 0).toBeLessThan(8);
      if (process.env.TASKS_BENCH) {
        for (let i = 0; i < 5; i++) render(200, scope, unfolded);
        const times = Array.from({ length: 30 }, () => render(200, scope, unfolded).ms).sort((a, b) => a - b);
        console.log(`${what}: 200 tasks, a render takes ${times[15].toFixed(1)} ms (median of 30); reads at 48 and 192 tasks: ${small.reads}, ${big.reads}; Herdr calls at 192: ${JSON.stringify(big.calls)}`);
      }
    });
  }
});
