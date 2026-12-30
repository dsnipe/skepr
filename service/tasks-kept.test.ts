// A render of the window's Tasks panel follows every change of a terminal, and Herdr cuts one off at about 50 ms
// (SF-300: "This view could not be re-rendered ... interrupted" with 248 done, 978 archived and nothing on screen). What
// the lists alone say is kept until they are read again, so done and archived tasks cost a later render next to nothing.
// Counted, not timed: the task fields read and the entries made by a render after the first.
import { describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { unhurried } from "../test/limit";

const shown: Record<string, any> = {};
let terms: any[] = [];
let spaceName = "shop-site";
class Input { static new() { return new Input(); } on() {} value() { return ""; } set_value() {} focus() {} release() {} }
mock.module("herdr", () => fakeHerdr({
  agents: () => [], panes: () => [], terminals: () => terms, machines: () => [], props: () => undefined,
  spaces: () => [{ id: "sp1", name: spaceName, folder: "/w/0", machine: null }],
  appHome: () => "/app", home: () => "/h", theme: () => new Proxy({}, { get: () => "#000" }),
  settings: () => ({}), shared: (k: string) => (k === "addons.off" ? [] : shown[k]), setShared: (k: string, v: any) => { shown[k] = v; },
  run: () => {}, openOverlay: () => {}, closeOverlay: () => {}, layout: () => ({}), nextCommand: () => new Promise(() => {}), watchFolder: () => {},
  readTextFile: async () => null, writeTextFile: async () => {}, exec: async () => ({ code: 0, stdout: "", stderr: "" }),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: Input }));
mock.module("../mods/tasks/inbox.js", () => ({
  items: () => [], ASKS: () => "/app/data/chat-asks", toAgent: () => {}, peekTerminal: () => {},
  reasonOf: () => "Waits", reqReason: () => "Asks a question", REASONS: {}, fit: (s: string) => s, tabOf: () => null,
}));
const { default: Tasks } = await import("../mods/tasks/main.js");
unhurried(Tasks);

const cx: any = new Proxy({ spawn: () => {}, timer: { every: () => {}, after: () => {} }, focus_handle: () => ({ focus: () => {} }), sleep: async () => {} },
  { get: (t, k) => (t as any)[k] ?? (() => {}) });

let reads = 0, made = 0;
const counted = (t: any) => new Proxy(t, { get: (o, k) => { reads++; return o[k]; } });
const orig = Tasks.prototype.makeEntry;
Tasks.prototype.makeEntry = function (p: any) { made++; return orig.call(this, p); };

// one list of done, archived and To do tasks, and one running
function lists(done: number, archived: number) {
  const task = (id: number, state: string, more: object = {}) =>
    counted({ id, title: `Task ${id}`, state, space: "sp1", agents: [], started: 1000, done_at: state === "done" ? Date.now() - 1000 : 0, ...more });
  const tasks = [task(1, "running")];
  for (let i = 0; i < done; i++) tasks.push(task(tasks.length + 1, "done"));
  for (let i = 0; i < archived; i++) tasks.push(task(tasks.length + 1, "done", { archived: 5000 + i }));
  for (let i = 0; i < 21; i++) tasks.push(task(tasks.length + 1, "todo"));
  return [{ machine: null, folder: "/w/0", slug: "l0", prefix: "L", name: "shop-site", slots: 2, automations: [], tasks }];
}
// the panel as grouped By status with Done folded, drawn once
function panel(done: number, archived: number) {
  shown["tasks.group"] = "status"; shown["tasks.view"] = "list"; shown["tasks.scope"] = "";
  const before = (globalThis as any).localStorage;
  (globalThis as any).localStorage = { getItem: (k: string) => (k === "shut" ? '["done"]' : null), setItem: () => {}, removeItem: () => {} };
  const t: any = new Tasks();
  t.init({}, cx);
  (globalThis as any).localStorage = before;
  spaceName = "shop-site";
  t.lists = lists(done, archived); t.ready = true;
  terms = [{ address: "a1", state: "live", status: "working", labels: { "herdr.task": "l0#1" } }];
  t.render(cx);
  return t;
}
// the next render, after a terminal changed
function again(t: any) {
  terms = [{ ...terms[0], status: terms[0].status === "idle" ? "working" : "idle" }];
  reads = 0; made = 0;
  t.render(cx);
  return { reads, made };
}

describe("Tasks: what the lists alone say is kept between renders", () => {
  test("archived tasks cost a later render nothing", () => {
    const small = again(panel(20, 100)), big = again(panel(20, 1000));
    expect(big.reads).toBe(small.reads);
    expect(big.made).toBe(small.made);
  });
  test("done tasks in a closed group are not placed or made again", () => {
    const small = again(panel(20, 0)), big = again(panel(250, 0));
    expect(big.made).toBe(small.made);
    // a few fields each at most: the group's count
    expect((big.reads - small.reads) / 230).toBeLessThan(12);
  });
  test("they are worked out again when the lists or a space change", () => {
    const t = panel(20, 100);
    again(t);
    t.lists = [...t.lists];
    expect(again(t).made).toBeGreaterThan(20);
    spaceName = "docs-site";
    expect(again(t).made).toBeGreaterThan(20);
    expect(again(t).made).toBe(1); // the running one alone
  });
});
