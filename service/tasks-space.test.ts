// SF-284: a space's folder was renamed after the space was made. Its queued task was shown apart, in a second group
// named after the folder. The window's Tasks panel (mods/tasks), drawn with stand-ins for gpui and herdr.
import { expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, dispatch, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { unhurried } from "../test/limit";

const execs: string[][] = [];
const opened: any[] = [];
const urls: string[] = [];
let shown: Record<string, any> = {};
let view: any = {};
let open: any[] = [];
class Input {
  text = "";
  static new() { return new Input(); }
  on() {} value() { return this.text; } set_value(v: string) { this.text = v; } focus() {} release() {}
}
const herdr = {
  agents: () => [{ address: "t1", state: "working" }], panes: () => [], terminals: () => [{ address: "t1", state: "live", status: "working", labels: { "herdr.task": "shop#1" } }], spaces: () => open, machines: () => [], props: () => undefined,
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

const { taskLists } = await import("../mods/tasks/core/tasklists.js");

// the list's file as herdr-task wrote it: the working task has its space, the older queued one only in its queue
const stored = { folder: "/w/new-name", name: "new-name", prefix: "SF", slots: 1, automations: [], tasks: [
  { id: 1, title: "Retry the upload", state: "running", space: "sp1", started: Date.now() - 60000, agents: [] },
  { id: 2, title: "Plan button", state: "queued", position: 1, agents: [], queue: { space: "sp1" } },
] };

async function panel(by: string) {
  shown = { "tasks.scope": "", "tasks.groupBy": by };
  open = [{ id: "sp1", name: "Project A", folder: "/w/old-name", machine: null, tabs: [] }];
  const t: any = new Tasks();
  t.init({}, cx);
  spawned.length = 0;
  t.lists = taskLists(`shop.json\n${JSON.stringify(stored)}\n@@herdr-task-list@@\n`);
  t.ready = true;
  // the Projects add-on: a project "Project" with that one space
  t.projectsText = JSON.stringify({ version: 1, projects: { project: { title: "Project", members: ["sp1"] } } });
  await draw(t);
  return t;
}

for (const by of ["you", "space", "status"]) {
  test(`grouped by ${by}: the queued task is its space's, and nothing is named after the folder`, async () => {
    await panel(by);
    // what the person saw: the project's line, and a second one named after the folder
    expect(texts().filter((x: string) => x === "Project" || x.includes("new-name"))).toEqual(["Project"]);
  });
}

// Grouped by space: the headings named after a space or a list
async function headings(lists: any[], spacesOpen: any[]) {
  shown = { "tasks.scope": "", "tasks.groupBy": "space" };
  open = spacesOpen;
  const t: any = new Tasks();
  t.init({}, cx);
  spawned.length = 0;
  t.lists = lists;
  t.ready = true;
  await draw(t);
  return texts().filter((x: string) => x === "Project A" || x === "new-name" || x === "docs");
}
const one = (folder: string, name: string, tasks: any[]) => ({ machine: null, folder, name, slug: name, prefix: name === "docs" ? "DO" : "SF", slots: 1, automations: [], tasks });
const held = (id: number, space?: string) => ({ id, title: `Task ${id}`, state: "queued", position: id, agents: [], ...(space ? { space } : {}) });

test("grouped by space: one space's tasks of two folders are one group", async () => {
  expect(await headings([one("/w/new-name", "new-name", [held(1, "sp1")]), one("/w/docs", "docs", [held(1, "sp1")])],
    [{ id: "sp1", name: "Project A", folder: "/w/old-name", machine: null, tabs: [] }])).toEqual(["Project A"]);
});

test("grouped by space: a closed space's task and one with none are one group of their folder", async () => {
  expect(await headings([one("/w/new-name", "new-name", [held(1, "sp8"), held(2, "sp9"), held(3)])], [])).toEqual(["new-name"]);
});
