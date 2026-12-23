import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { byId, built, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";
import { unhurried } from "../test/limit";

// The Tasks half of Insights' "Show in Tasks" (SF-111): the request in shared("tasks.pickreq") lists exactly its tasks.
const shown: Record<string, any> = {};
let execs: any[] = [];
class Input { text = ""; static new() { return new Input(); } on() {} value() { return this.text; } set_value(v: string) { this.text = v; } focus() {} release() {} }
mock.module("herdr", () => fakeHerdr({
  agents: () => [], panes: () => [], terminals: () => [], spaces: () => [], machines: () => [], props: () => undefined,
  appHome: () => "/app", home: () => "/h", theme: () => new Proxy({}, { get: () => "#000" }),
  settings: () => ({}), shared: (k: string) => (k === "tasks.group" ? "you" : k === "addons.off" ? [] : shown[k]), setShared: (k: string, v: any) => { shown[k] = v; },
  run: () => {}, openOverlay: () => {}, closeOverlay: () => {}, layout: () => ({}), nextCommand: () => new Promise(() => {}), watchFolder: () => {},
  readTextFile: async () => null, writeTextFile: async () => {}, exec: async (...a: any[]) => { execs.push(a); return { code: 0, stdout: "", stderr: "" }; },
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: Input }));
mock.module("../mods/tasks/inbox.js", () => ({
  items: () => [], ASKS: () => "/app/data/chat-asks", toAgent: () => {}, peekTerminal: () => {},
  reasonOf: () => "Waits", reqReason: () => "Asks a question", REASONS: {}, fit: (s: string) => s, tabOf: () => null,
}));
const { default: Tasks } = await import("../mods/tasks/main.js");
unhurried(Tasks);

let scrolled: number[] = [];
const cx: any = new Proxy({ spawn: () => {}, timer: { every: () => {}, after: () => {} }, focus_handle: () => ({ focus: () => {} }), sleep: async () => {} },
  { get: (t, k) => (t as any)[k] ?? (() => {}) });

const task = (id: number, state: string, more = {}) => ({ id, title: `Made-up task ${id}`, state, space: "sp1", agents: [], started: 1000, done_at: 2000, queued_at: id, position: id, ...more });
const lists = () => [{ machine: null, folder: "/w/a", slug: "a", prefix: "AT", name: "Atlas", slots: 2, automations: [],
  tasks: [task(1, "queued"), task(2, "done"), task(3, "done", { archived: 3000 }), task(4, "done")] }];
const ref = (n: number) => ({ machine: null, folder: "/w/a", ref: `AT-${n}` });
let panel: any;
function draw() {
  built.length = 0;
  panel.render(cx);
  return built.flatMap((e) => e.calls.flatMap(([n, a]: [string, unknown[]]) => (n === "child" && typeof a[0] === "string" ? [a[0]] : []))).join("\n");
}
const ask = (refs: any[], at = Date.now()) => { shown["tasks.pickreq"] = { label: "Atlas · 3 review rounds", refs, at }; };

beforeEach(() => {
  for (const k of Object.keys(shown)) delete shown[k];
  execs = []; scrolled = [];
  (globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  panel = new Tasks();
  panel.init({}, cx);
  panel.lists = lists(); panel.ready = true;
  panel.scroll = { scroll_to_item: (i: number) => scrolled.push(i), offset: () => ({ y: 0 }), release() {} };
  draw();
});

describe("Tasks: what Insights picked", () => {
  test("exactly those tasks, archived ones too, from the top; nothing is done to them", () => {
    ask([ref(3), ref(2)]);
    const view = draw();
    expect(view).toContain("From Insights · Atlas · 3 review rounds");
    expect(view).toContain("Made-up task 2");
    expect(view).toContain("Made-up task 3");
    expect(view).not.toContain("Made-up task 4");
    expect(view).not.toContain("Made-up task 1");
    expect(scrolled).toEqual([0]);
    expect(execs).toEqual([]);
  });

  test("one that is gone is counted out and said", () => {
    ask([ref(2), ref(99)]);
    const view = draw();
    expect(view).toContain("1 of 2");
    expect(view).toContain("1 of them isn't in this panel");
  });

  test("an old request is not taken", () => {
    ask([ref(2)], Date.now() - 60000);
    expect(draw()).not.toContain("From Insights");
  });

  const leaves: [string, () => void][] = [
    ["the X", () => handler(byId("task-picked-back")!, "on_click")!({}, cx)],
    ["Esc", () => panel.onKey({ keystroke: "escape" }, cx, "list")],
    ["the Projects overview button", () => panel.toOverview()],
    ["the list button", () => panel.toList()],
    ["a status filter", () => panel.pickFilter("done")],
    ["a search", () => { panel.query.set_value("Made"); }],
    ["a project", () => { shown["tasks.scope"] = "p:a"; }],
  ];
  for (const [what, leave] of leaves) {
    test(`${what} leaves it`, () => {
      ask([ref(2)]);
      draw();
      leave();
      expect(draw()).not.toContain("From Insights");
      expect(panel.pick).toBeNull();
    });
  }
});
