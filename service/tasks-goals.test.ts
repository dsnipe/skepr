// Goals (SF-62) in the window's Tasks panel (mods/tasks): the row's tag, the scope menu's goals, a goal's own view, and
// Off looking as before. Drawn with stand-ins for gpui and herdr; no window runs here.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, dispatch, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { unhurried } from "../test/limit";

const execs: string[][] = [];
const opened: any[] = [];
const urls: string[] = [];
let shown: Record<string, any> = {};
let view: any = {};
class Input {
  text = "";
  static new() { return new Input(); }
  on() {} value() { return this.text; } set_value(v: string) { this.text = v; } focus() {} release() {}
}
const herdr = {
  agents: () => [], panes: () => [], terminals: () => [], spaces: () => [], machines: () => [], props: () => undefined,
  appHome: () => "/app", home: () => "/h", theme: () => new Proxy({}, { get: () => "#000" }), settings: () => ({}),
  shared: (k: string) => (k === "addons.off" ? [] : shown[k]), setShared: (k: string, v: any) => { shown[k] = v; },
  run: () => {}, openOverlay: (o: any) => { opened.push(o); }, closeOverlay: () => {}, layout: () => ({}),
  nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
  readTextFile: async () => null, writeTextFile: async () => {},
  exec: async (cmd: string, args: string[]) => {
    if (cmd.endsWith("herdr-task")) { execs.push(args); return { code: 0, stdout: JSON.stringify(view), stderr: "" }; }
    return { code: 0, stdout: "", stderr: "" };
  },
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

// lib/repeat.js's go gives cx.spawn nothing to wait for: a moment for it to end
const moment = () => new Promise((r) => setTimeout(r, 5));
const spawned: ((cx: any) => Promise<unknown>)[] = [];
const cx: any = new Proxy({ spawn: (f: any) => spawned.push(f), timer: { every: () => {}, after: (ms: number, f: any) => { if (!ms) f(cx); } },
  focus_handle: () => ({ focus: () => {} }), sleep: async () => {}, open_url: (u: string) => urls.push(u) },
  { get: (t, k) => (t as any)[k] ?? (() => {}) });
const flush = async () => { while (spawned.length) await (spawned.shift()!(cx) ?? moment()); };
const draw = async (t: any) => { built.length = 0; t.render(cx); await flush(); built.length = 0; t.render(cx); };
const byId = (id: string) => built.findLast((e: any) => e.calls.some(([n, a]: any) => n === "id" && a[0] === id));
const texts = () => built.flatMap((e: any) => e.kids.filter((k: any) => typeof k === "string"));
const click = async (t: any, id: string) => { const e = byId(id); expect(e, id).toBeTruthy(); dispatch(e, "on_click", cx); await draw(t); };

const list = (goals: boolean) => ({ machine: null, folder: "/w/shop", slug: "shop", prefix: "SF", name: "shop", slots: 3, automations: [], tasks: [
  { id: 1, title: "Retry the upload", state: "running", started: Date.now() - 60000, agents: [], ...(goals ? { goal: "Chat improvements" } : {}) },
  { id: 2, title: "Plan button", state: "queued", position: 1, agents: [], ...(goals ? { goal: "A very long goal name for the tag" } : {}) },
  { id: 3, title: "Clean the cache", state: "queued", position: 2, agents: [] },
  { id: 4, title: "Old chat work", state: "done", done_at: Date.now(), agents: [], ...(goals ? { goal: "Chat improvements" } : {}) },
] });
const planned = { configured: true, runs_here: true, machine: "", here: "", root: "https://p", projects: [{ project: "MKT", folder: "/w/shop", machine: "" }], issues: {},
  goals: [{ project: "MKT", folder: "/w/shop", machine: "", title: "Plan section", url: "https://p/initiatives/10", status: "active", done: 0, total: 0 }] };

async function panel(goals: boolean, scope = "") {
  shown["tasks.scope"] = scope;
  const t: any = new Tasks();
  t.init({}, cx);
  spawned.length = 0;
  t.lists = [list(goals)];
  t.ready = true;
  await draw(t);
  return t;
}
beforeEach(() => { execs.length = 0; opened.length = 0; urls.length = 0; shown = {}; view = planned; });

describe("Tasks with goals", () => {
  test("a row's second line carries the goal as a tag, cut at 18 characters", async () => {
    await panel(true, "s:shop");
    const all = texts();
    expect(all).toContain("Chat improvements");
    expect(all).toContain("A very long goal…");
    expect(all).not.toContain("A very long goal name for the tag");
  });

  test("the scope menu lists a project's goals under 'All of <project>', with what is open; a goal narrows Tasks", async () => {
    const t = await panel(true, "");
    await click(t, "task-scope");
    const items = opened.at(-1).props.items;
    expect(items.map((x: any) => [x.label, x.hint ?? "", Boolean(x.indent)])).toEqual([
      ["All spaces", expect.any(String), false], ["All of shop", expect.any(String), false],
      ["A very long goal name for the tag", "1", true], ["Chat improvements", "1", true], ["Plan section", "No tasks yet", true]]);
    shown["tasks.scope"] = items.find((x: any) => x.label === "Chat improvements").key;
    await draw(t);
    expect(texts()).toContain("Retry the upload");
    for (const gone of ["Plan button", "Clean the cache"]) expect(texts()).not.toContain(gone);
    expect(texts()).toContain("1 of 2");
  });

  test("a goal with no tasks says so and opens its page", async () => {
    const t = await panel(true, "s:shop::goal::plan section");
    expect(texts()).toContain("No tasks yet");
    await click(t, "task-goal-open");
    expect(urls).toEqual(["https://p/initiatives/10"]);
  });

  test("goals Off: no tags, no goals in the menu, a goal scope falls back to its project; the planner is not asked", async () => {
    shown["tasks.goals"] = "off";
    const t = await panel(true, "s:shop::goal::chat improvements");
    expect(texts()).not.toContain("Chat improvements");
    expect(texts()).toContain("Clean the cache");
    await click(t, "task-scope");
    expect(opened.at(-1).props.items.map((x: any) => x.label)).toEqual(["All spaces", "shop"]);
    expect(execs.filter((a) => a.includes("view"))).toEqual([]);
  });

  test("Auto with no goal on a task: nothing changes", async () => {
    const t = await panel(false, "");
    await click(t, "task-scope");
    expect(opened.at(-1).props.items.map((x: any) => x.label)).toEqual(["All spaces", "shop"]);
    expect(execs.filter((a) => a.includes("view"))).toEqual([]);
  });
});
