// SF-268: the Tasks panel takes what the palette asks (mods/tabs-tasks/palette.js): an ask made just before the panel came
// up, and a status asked for by name, listed even with nothing in it.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { unhurried } from "../test/limit";

let shown: Record<string, any> = {};
class Input { text = ""; focused = 0; static new() { return new Input(); } on() {} value() { return this.text; } set_value(v: string) { this.text = v; } focus() { this.focused++; } release() {} }
mock.module("herdr", () => fakeHerdr({
  agents: () => [], panes: () => [], terminals: () => [], spaces: () => [], machines: () => [], props: () => undefined,
  appHome: () => "/app", home: () => "/h", theme: () => new Proxy({}, { get: () => "#000" }), settings: () => ({}),
  shared: (k: string) => (k === "addons.off" ? [] : shown[k]), setShared: (k: string, v: any) => { shown[k] = v; },
  run: () => {}, openOverlay: () => {}, closeOverlay: () => {}, layout: () => ({}), window: () => ({ platform: "macos" }),
  nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
  readTextFile: async () => null, writeTextFile: async () => {}, exec: async () => ({ code: 0, stdout: "", stderr: "" }),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: Input }));
mock.module("../mods/tasks/inbox.js", () => ({
  items: () => [], ASKS: () => "/app/data/chat-asks", toAgent: () => {}, peekTerminal: () => {},
  reasonOf: () => "Waits", reqReason: () => "Asks a question", REASONS: {}, fit: (s: string) => s, tabOf: () => null,
}));
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { default: Tasks } = await import("../mods/tasks/main.js");
unhurried(Tasks);

const cx: any = new Proxy({ spawn: () => {}, timer: { every: () => {}, after: () => {} }, focus_handle: () => ({ focus: () => {} }), sleep: async () => {} },
  { get: (t, k) => (t as any)[k] ?? (() => {}) });
const ids = () => built.flatMap((e: any) => e.calls.filter(([n]: any) => n === "id").map(([, a]: any) => a[0]));
const said = (): string[] => built.flatMap((e: any) => e.kids.filter((k: any) => typeof k === "string"));
const draw = (t: any) => { built.length = 0; t.render(cx); };
const list = { machine: null, folder: "/w/shop", slug: "shop", prefix: "SHOP", name: "shop", slots: 2, automations: [],
  tasks: [{ id: 1, title: "one", state: "running", agents: [], started: Date.now(), position: 1 }] };
function panel() {
  const t: any = new Tasks();
  t.init({}, cx);
  t.lists = [list];
  t.ready = true;
  t.width = 362;
  t.scroll = { offset: () => ({ x: 0, y: 0 }), scroll_to_item: () => {} };
  t.stripScroll = { offset: () => ({ x: 0, y: 0 }) };
  draw(t);
  return t;
}
beforeEach(() => { shown = {}; });

describe("what the palette asks of the Tasks panel", () => {
  test("a status with nothing in it is still the one listed, its chip there", () => {
    const t = panel();
    expect(ids()).not.toContain("chip-ready");
    shown["tasks.filterreq"] = { key: "ready", at: Date.now() };
    draw(t);
    expect(ids()).toContain("chip-ready");
    expect(said()).toContain("No Ready tasks.");
    expect(said().join(" ")).not.toContain("match");
  });

  test("asked for over Archived or an Insights pick, the list is what shows", () => {
    const t = panel();
    t.archivedOpen = true;
    t.pick = { label: "stuck", refs: [], was: t.pickState() };
    shown["tasks.filterreq"] = { key: "all", at: Date.now() };
    draw(t);
    expect([t.archivedOpen, t.pick]).toEqual([false, null]);
  });

  test("an empty status with only later work left says one thing", () => {
    const t = panel();
    t.lists = [{ ...list, tasks: [{ id: 2, title: "later", state: "todo", agents: [], position: 1 }] }];
    draw(t);
    expect(said().join(" ")).toContain("Later work is in Plan");
    shown["tasks.filterreq"] = { key: "ready", at: Date.now() };
    draw(t);
    expect(said()).toContain("No Ready tasks.");
    expect(said().join(" ")).not.toContain("Later work is in Plan");
  });

  test("picked away, the empty status's chip goes", () => {
    const t = panel();
    shown["tasks.filterreq"] = { key: "ready", at: Date.now() };
    draw(t);
    t.pickFilter("all");
    draw(t);
    expect(ids()).not.toContain("chip-ready");
  });

  test("asked just before the panel came up: taken; an old ask: not", () => {
    shown["tasks.filterreq"] = { key: "working", at: Date.now() - 200 };
    shown["tasks.menureq"] = { key: "search", at: Date.now() - 200 };
    const fresh = panel();
    expect([fresh.filter, fresh.searchOpen]).toEqual(["working", true]);
    shown["tasks.filterreq"] = { key: "done", at: Date.now() - 60000 };
    shown["tasks.menureq"] = { key: "search", at: Date.now() - 60000 };
    const old = panel();
    expect([old.filter === "done", old.searchOpen]).toEqual([false, false]);
  });
});
