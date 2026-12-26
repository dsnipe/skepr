// The Working rows of the window's Tasks list (SF-94): each says what its worker is doing under its title, as every
// other task row does, beside its id and goal; the elapsed time stays at the row's end. Drawn with stand-ins.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { unhurried } from "../test/limit";

let shown: Record<string, any> = {};
let terms: any[] = [];
class Input { static new() { return new Input(); } on() {} value() { return ""; } set_value() {} focus() {} release() {} }
const herdr = {
  agents: () => [], panes: () => [], terminals: () => terms, spaces: () => [], machines: () => [], props: () => undefined,
  appHome: () => "/app", home: () => "/h", theme: () => new Proxy({}, { get: () => "#000" }), settings: () => ({}),
  shared: (k: string) => (k === "addons.off" ? [] : k === "tasks.group" ? "you" : shown[k]), setShared: (k: string, v: any) => { shown[k] = v; },
  run: () => {}, openOverlay: () => {}, closeOverlay: () => {}, layout: () => ({}),
  nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
  readTextFile: async () => null, writeTextFile: async () => {}, exec: async () => ({ code: 0, stdout: "", stderr: "" }),
};
mock.module("herdr", () => fakeHerdr(herdr));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: Input }));
mock.module("../mods/tasks/inbox.js", () => ({
  items: () => [], ASKS: () => "/app/data/chat-asks", toAgent: () => {}, peekTerminal: () => {},
  reasonOf: () => "Waits", reqReason: () => "Asks a question", REASONS: {}, fit: (s: string) => s, tabOf: () => null,
}));
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { default: Tasks } = await import("../mods/tasks/main.js");
unhurried(Tasks);

const cx: any = new Proxy({ spawn: () => {}, timer: { every: () => {}, after: (ms: number, f: any) => { if (!ms) f(cx); } },
  focus_handle: () => ({ focus: () => {} }), sleep: async () => {} }, { get: (t, k) => (t as any)[k] ?? (() => {}) });
const projects = JSON.stringify({ version: 1, projects: { a: { title: "Shop", members: ["sp1"] } } });

const M = 60000;
const running = (id: number, more: any = {}) => ({ id, title: `Task ${id}`, state: "running", space: "sp1", agents: [], started: Date.now() - 12 * M, ...more });
function draw(tasks: any[], scope = "") {
  shown = { "tasks.view": "list", "tasks.scope": scope };
  terms = tasks.map((x) => ({ address: `w-${x.id}`, state: "live", status: "working", labels: { "herdr.task": `shop#${x.id}` } }));
  const t: any = new Tasks();
  t.init({}, cx);
  t.lists = [{ machine: null, folder: "/w/shop", slug: "shop", prefix: "SF", name: "shop", slots: 3, automations: [], tasks }];
  t.ready = true; t.projectsText = projects;
  t.lastScope = scope;
  built.length = 0;
  t.render(cx);
}
const textOf = (e: any): string[] => e.kids.flatMap((k: any) => (typeof k === "string" ? [k] : textOf(k)));
const sub = (id: number) => { const e = byId(`run-:/w/shop#${id}-sub`); return e ? textOf(e).join("") : null; };
const row = (id: number) => textOf(byId(`run-:/w/shop#${id}`));
beforeEach(() => { built.length = 0; });

describe("Tasks: a Working row says what its worker is doing", () => {
  for (const [what, scope] of [["the list of every project", ""], ["a project's own view", "p:a"]]) {
    test(`its status line, time left and elapsed time, in ${what}`, () => {
      draw([running(1, { progress: { text: "Running the full tests", done: 75, left: 17 * M, at: Date.now() } })], scope);
      expect(sub(1)).toBe("Running the full tests");
      expect(row(1)).toContain("17m"); // under the pie
      expect(row(1)).toContain("12 m"); // still at the row's end
    });
  }

  test("a merging task says Merging", () => {
    draw([running(2, { state: "ready", ready_at: Date.now() - M, merge_requested: true })]);
    expect(sub(2)).toBe("Merging");
  });

  test("a quiet agent says so first", () => {
    draw([running(3, { progress: { text: "Writing tests" }, quiet: { since: Date.now() - 5 * M } })]);
    expect(sub(3)).toBe("Quiet 5 m · Writing tests");
  });

  test("a long line ends in an ellipsis and gives way, not the time or the goal", () => {
    draw([running(4, { goal: "Chat", progress: { text: "Reading a very long file name" } })]);
    const line = byId("run-:/w/shop#4-sub");
    for (const name of ["truncate", "min_w", "flex_shrink_1"]) expect(line.calls.map(([n]: any) => n)).toContain(name);
    expect(row(4)).toContain("Chat");
    expect(row(4)).toContain("12 m");
  });
});
