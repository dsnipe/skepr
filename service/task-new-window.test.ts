// The new-task form (SF-67) in the window: the entry points in Tasks and the Plan, the dialog (mods/task-new) and its
// rules (lib/task-new.js). Stand-ins for gpui and herdr; no window runs here.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, dispatch, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";
import { unhurried } from "../test/limit";

const execs: string[][] = [];
const hcs: string[][] = [];
const sent: string[] = [];
const opened: any[] = [];
const closed: string[] = [];
let shown: Record<string, any> = {};
let opening: any = {};
let terms: any[] = [];
let spaceList: any[] = [];
let groups: any[] = [];
let answer: any = {};
let view: any = { configured: false };
let files: any[] = [];

class Box {
  text = "";
  handlers: Record<string, any> = {};
  static new(o: any = {}) { const b = new Box(); b.text = o.value ?? ""; return b; }
  on(n: string, f: any) { this.handlers[n] = f; }
  value() { return this.text; }
  set_value(v: string) { this.text = v; this.handlers.change?.({}, cx); }
  set_auto_grow() {} focus() {} release() {}
}
const herdr = {
  agents: () => [], panes: () => [], terminals: () => terms, spaces: () => spaceList, machines: () => [], props: () => opening,
  appHome: () => "/app", home: () => "/h", theme: () => new Proxy({}, { get: () => "#000" }), settings: () => ({}),
  shared: (k: string) => (k === "addons.off" ? [] : shown[k]), setShared: (k: string, v: any) => { shown[k] = v; },
  run: () => {}, openOverlay: (o: any) => { opened.push(o); }, closeOverlay: (id: string) => { closed.push(id); }, layout: () => ({}),
  nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
  readTextFile: async () => null, writeTextFile: async () => {},
  exec: async (cmd: string, args: string[]) => {
    if (cmd.endsWith("herdr-task")) {
      execs.push(args);
      const out = args.includes("list") ? groups : args.includes("view") ? view : answer;
      return { code: out.error ? 1 : 0, stdout: JSON.stringify(out), stderr: "" };
    }
    if (cmd === "hc") { hcs.push(args); return { code: 0, stdout: "{}", stderr: "" }; }
    if (cmd === "sh" && args.join(" ").includes("hc connect")) { sent.push(args[3]); return { code: 0, stdout: '{"jsonrpc":"2.0","id":1,"result":{}}', stderr: "" }; }
    if (cmd === "sh" && args.join(" ").includes("SHEP_TASKS"))
      return { code: 0, stdout: files.map((f) => `${f.slug}.json\t1:1\n${JSON.stringify(f)}\n@@herdr-task-list@@\n`).join(""), stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  },
};
mock.module("herdr", () => fakeHerdr(herdr));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: Box, TextareaState: Box }));
mock.module("../mods/tasks/inbox.js", () => ({
  items: () => [], ASKS: () => "/app/data/chat-asks", toAgent: () => {}, peekTerminal: () => {},
  reasonOf: () => "Waits", reqReason: () => "Asks a question", REASONS: {}, fit: (s: string) => s, tabOf: () => null,
}));
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { default: Tasks } = await import("../mods/tasks/main.js");
unhurried(Tasks);
const { default: Plan } = await import("../mods/plan/main.js");
const { default: NewTask } = await import("../mods/task-new/main.js");
const lib = await import("../lib/task-new.js");

const spawned: ((cx: any) => Promise<unknown>)[] = [];
const cx: any = new Proxy({ spawn: (f: any) => spawned.push(f), timer: { every: () => {}, after: (ms: number, f: any) => { if (!ms) f(cx); } },
  focus_handle: () => ({ focus: () => {} }), sleep: () => new Promise(() => {}) },
  { get: (t, k) => (t as any)[k] ?? (() => {}) });
const flush = async () => { for (let i = 0; i < 5; i++) { while (spawned.length) spawned.shift()!(cx); await new Promise((r) => setTimeout(r, 1)); } };
const draw = async (v: any) => { built.length = 0; v.render(cx); await flush(); built.length = 0; v.render(cx); };
const byId = (id: string) => built.findLast((e: any) => e.calls.some(([n, a]: any) => n === "id" && a[0] === id));
const texts = () => built.flatMap((e: any) => e.kids.filter((k: any) => typeof k === "string"));
const click = async (v: any, id: string) => { const e = byId(id); expect(e, id).toBeTruthy(); dispatch(e, "on_click", cx); await flush(); await draw(v); };
const key = async (v: any, id: string, keystroke: string) => { handler(byId(id), "on_key_down")!({ keystroke, key: keystroke }, cx); await flush(); await draw(v); };
const adds = () => execs.filter((a) => a.includes("add"));

const task = (id: number, title: string, state = "todo", more: any = {}) => ({ id, ref: `SF-${id}`, prefix: "SF", title, state, priority: null, ...more });
const group = (more: any = {}) => ({ folder: "/w/shop", name: "shop", prefix: "SF", new_start: { full: false, hold: null }, tasks: [
  task(1, "Retry the upload", "running"), task(2, "Plan button", "queued", { priority: "high" }), task(3, "Old work", "done", { goal: "Faster" }),
], ...more });
const other = { folder: "/w/api", name: "api", prefix: "API", new_start: { full: false, hold: null }, tasks: [] };
const projects = JSON.stringify({ projects: {} });
const shopSpace = { id: "sp1", name: "shop", folder: "/w/shop", machine: null, active: true };
const apiSpace = { id: "sp2", name: "api", folder: "/w/api", machine: null, active: false };

beforeEach(() => {
  execs.length = 0; hcs.length = 0; sent.length = 0; opened.length = 0; closed.length = 0; spawned.length = 0;
  shown = {}; opening = { overlay: "o1" }; terms = []; spaceList = [shopSpace, apiSpace]; groups = [group(), other]; answer = { ref: "SF-4" };
  files = [{ folder: "/w/shop", slug: "shop", prefix: "SF", name: "shop", tasks: [{ id: 1, title: "Retry the upload", state: "queued", agents: [] }] }];
});

async function panel(scope = "") {
  shown["tasks.scope"] = scope;
  const t: any = new Tasks();
  t.init({}, cx);
  spawned.length = 0;
  t.lists = files.map((f) => ({ ...f, machine: null, slots: 3, automations: [] }));
  t.ready = true;
  await draw(t);
  return t;
}
const lastOpen = () => opened.filter((o) => o.mod === "task-new").at(-1);

async function form(props: any = {}) {
  opening = { overlay: "o1", ...props };
  const f: any = new NewTask();
  f.init({}, cx);
  await flush();
  await draw(f);
  return f;
}
const type = async (f: any, box: string, value: string) => { f.boxes[box].set_value(value); await draw(f); };

describe("where it opens", () => {
  test("Tasks: a project row's +, N and the ••• menu, each preset", async () => {
    let t = await panel("");
    // the + takes the chevron's place under the pointer (SF-87)
    t.hoveredLine = "s:shop";
    await draw(t);
    await click(t, "line-add-s:shop");
    expect(lastOpen().props).toEqual({ preset: { key: "s:shop" }, later: false, from: "tasks" });
    // the + is on its line: the line's click (the project's view) is not run
    expect(shown["tasks.scope"]).toBe("");
    await key(t, "tasks", "n");
    expect(lastOpen().props.preset).toEqual({ key: "" });
    // a project's list: N adds to that project
    t = await panel("s:shop");
    await key(t, "tasks", "n");
    expect(lastOpen().props.preset).toEqual({ key: "s:shop" });
    const before = opened.length;
    shown["tasks.menureq"] = { key: "new", at: Date.now() + 1 };
    await draw(t);
    expect(opened.length).toBe(before + 1);
    expect(lastOpen().props).toEqual({ preset: { key: "s:shop" }, later: false, from: "tasks" });
  });

  test("Tasks shows an added Next task in its project's view, selected", async () => {
    const t = await panel("");
    files = [{ ...files[0], tasks: [...files[0].tasks, { id: 4, title: "New one", state: "queued", agents: [] }] }];
    shown["tasks.added"] = { machine: null, folder: "/w/shop", ref: "SF-4", later: false, at: Date.now() + 1 };
    t.lists = files.map((f) => ({ ...f, machine: null, slots: 3, automations: [] }));
    await draw(t);
    await draw(t);
    expect(shown["tasks.scope"]).toBe("s:shop");
    const row = built.findLast((e: any) => e.calls.some(([n, a]: any) => n === "id" && String(a[0]).startsWith("next-") && String(a[0]).endsWith("#4")));
    expect(row.calls.some(([n]: any) => n === "bg")).toBe(true);
  });

  test("the Plan's + New for later: For later on, the Plan's scope", async () => {
    opening = { overlay: "o1", dialog: true };
    const p: any = new Plan();
    p.init({}, cx);
    await flush();
    await draw(p);
    closed.length = 0;
    await click(p, "plan-new");
    expect(lastOpen().props).toEqual({ preset: { key: "s:shop" }, later: true, from: "plan" });
    // the form is its own dialog on top: opening it, and closing it, leave the Plan open
    expect(closed).toEqual([]);
    const f = await form(lastOpen().props);
    opening.overlay = "o2";
    f.close_();
    expect(closed).toEqual(["o2"]);
  });
});

describe("the form", () => {
  test("opens on the current space's folder, else the one asked; When follows where it came from", async () => {
    let f = await form({ preset: { key: "" } });
    expect(f.where().folder.folder).toBe("/w/shop");
    expect(f.later).toBe(false);
    f = await form({ preset: { key: "s:api" }, later: true, from: "plan" });
    expect(f.where().folder.folder).toBe("/w/api");
    expect(f.later).toBe(true);
    for (const said of ["New task", "Priority", "After", "When", "Ask the Assistant to write the brief"]) expect(texts()).toContain(said);
    for (const label of ["None", "Low", "Medium", "High", "Urgent", "Next", "For later"]) expect(texts()).toContain(label);
  });

  test("Next runs add --queue with what was typed; the dialog closes and says what it added", async () => {
    const f = await form({ preset: { key: "" } });
    await type(f, "title", "Fix the login");
    await type(f, "brief", "- it fails on Safari");
    f.priority = "high";
    f.after = ["SF-1"];
    await draw(f);
    expect(texts()).toContain("Queued · after SF-1");
    await click(f, "new-add");
    expect(adds()).toEqual([["--detach", "add", "--json", "--folder", "/w/shop", "--space=sp1", "--prompt=- it fails on Safari", "--priority=high", "--after=SF-1", "--queue", "--", "Fix the login"]]);
    expect(closed).toEqual(["o1"]);
    expect(shown["tasks.added"]).toMatchObject({ machine: null, folder: "/w/shop", ref: "SF-4", later: false });
  });

  test("For later adds without --queue; an empty brief sends none", async () => {
    const f = await form({ preset: { key: "" }, later: true });
    await type(f, "title", "Sometime");
    f.boxes.title.handlers.submit({}, cx);
    await flush();
    expect(adds()).toEqual([["--detach", "add", "--json", "--folder", "/w/shop", "--space=sp1", "--", "Sometime"]]);
    expect(shown["tasks.added"].later).toBe(true);
  });

  test("the line under Next: a free slot, full slots, a hold, an open --after", async () => {
    let f = await form({ preset: { key: "" } });
    expect(texts()).toContain("Starts now");
    groups = [group({ new_start: { full: true, hold: null } })];
    f = await form({ preset: { key: "" } });
    // Plan button waits with priority high: a new one with none, or medium, goes after it
    expect(texts()).toContain("Queued · 1 ahead");
    f.priority = "urgent";
    await draw(f);
    expect(texts()).toContain("Queued · next when a slot is free");
    groups = [group({ new_start: { full: false, hold: "This computer's memory is 92% full" } })];
    f = await form({ preset: { key: "" } });
    expect(texts()).toContain("Queued · This computer's memory is 92% full");
    await type(f, "after", "3, 2");
    expect(texts()).toContain("Queued · after SF-2");
  });

  test("no title: said, nothing run", async () => {
    const f = await form({ preset: { key: "" } });
    await click(f, "new-add");
    expect(adds()).toEqual([]);
    expect(texts()).toContain("Give it a title.");
  });

  test("a refusal shows in the form and keeps what was typed", async () => {
    const f = await form({ preset: { key: "" } });
    await type(f, "title", "Fix it");
    answer = { error: "Worktrees need a git repo; this folder isn't one." };
    await click(f, "new-add");
    expect(texts()).toContain("Worktrees need a git repo; this folder isn't one.");
    expect(f.boxes.title.value()).toBe("Fix it");
    expect(closed).toEqual([]);
    expect(byId("new-add")).toBeTruthy();
  });

  test("added but not queued: it is not added twice", async () => {
    const f = await form({ preset: { key: "" } });
    await type(f, "title", "Fix it");
    answer = { error: "SF-4 was added, but couldn't be queued: Which space?" };
    await click(f, "new-add");
    expect(byId("new-add")).toBeFalsy();
    expect(shown["tasks.added"]).toMatchObject({ ref: "SF-4" });
    await click(f, "new-cancel");
    expect(closed).toEqual(["o1"]);
  });

  test("Ask the Assistant: one message as the person, nothing added", async () => {
    terms = [{ address: "t7", state: "live", labels: { "herdr.role": "coordinator", "herdr.coordinator.space": "sp1" } }];
    const f = await form({ preset: { key: "" }, later: true });
    await type(f, "title", "Dark mode");
    await type(f, "brief", "follow the system");
    await click(f, "new-ask");
    await click(f, "new-add");
    expect(adds()).toEqual([]);
    expect(sent).toHaveLength(1);
    const said = JSON.parse(sent[0]).params;
    expect(said.terminal).toBe("t7");
    expect(said.text).toContain("Turn this into a task brief and add it.");
    expect(said.text).toContain("When: for later");
    expect(said.text).toContain("Title: Dark mode\nNotes:\nfollow the system");
    expect(texts()).toContain("Sent to the Assistant");
  });

  test("Esc closes an open list first, then the dialog; the Cancel button too", async () => {
    const f = await form({ preset: { key: "" } });
    await click(f, "new-project");
    await key(f, "new-task", "escape");
    expect(closed).toEqual([]);
    await key(f, "new-task", "escape");
    expect(closed).toEqual(["o1"]);
  });
});

describe("the asked project", () => {
  const text = JSON.stringify({ version: 1, projects: { web: { title: "Web", members: ["sp1"] } }, folders: {} });
  test('"No project" opens on a folder of no project, the current one first, never a project\'s', () => {
    const got = lib.choices([{ ...group(), machine: null }, { ...other, machine: null }], { spaces: [shopSpace, apiSpace], text });
    expect(lib.preset(got, { key: "none" }, { machine: null, folder: "/w/shop" })).toEqual({ key: "s:api", folder: ":/w/api" });
    expect(lib.preset(got, { key: "none" }, { machine: null, folder: "/w/api" })).toEqual({ key: "s:api", folder: ":/w/api" });
  });

  test("a project whose spaces have no task list yet is still offered, for its first task", () => {
    const got = lib.choices([{ ...other, machine: null }], { spaces: [shopSpace, apiSpace], text, asked: "p:web#goal" });
    expect(lib.preset(got, { key: "p:web#goal" }, null)).toEqual({ key: "p:web", folder: ":/w/shop" });
  });
});

describe("a renamed folder's space (SF-284)", () => {
  test("the folder's newest task says which space it is", () => {
    const list = { machine: null, folder: "/w/new-name", name: "new-name", tasks: [{ id: 1, space: "sp1" }, { id: 2 }] };
    const got = lib.choices([list], { spaces: [{ id: "sp1", machine: null, name: "Shop", folder: "/w/old-name" }] });
    expect(got.map((c) => [c.label, c.folders[0].space])).toEqual([["Shop", "sp1"]]);
  });
});

describe("a renamed space's folder in the form (SF-284)", () => {
  const list = { machine: null, folder: "/w/new-name", name: "new-name", tasks: [{ id: 1, space: "sp1" }] };
  const spaces = [{ id: "sp1", machine: null, name: "Shop", folder: "/w/old-name", active: true }];
  const front = { id: "sp1", machine: null, folder: "/w/old-name" };

  test("the folder that is no more isn't offered, and the form opens on the space's tasks", () => {
    const got = lib.choices([list], { spaces, extra: front, gone: new Set([":/w/old-name"]) });
    expect(got.flatMap((c) => c.folders.map((f) => f.folder))).toEqual(["/w/new-name"]);
    expect(lib.preset(got, {}, front)).toEqual({ key: "s:Shop", folder: ":/w/new-name" });
    expect(lib.spaceFor(spaces, got[0].folders[0])?.id).toBe("sp1");
  });

  test("no list in its new folder yet: the person picks, never another project's folder", () => {
    const other = { machine: null, folder: "/w/docs", name: "docs", tasks: [] };
    const gone = new Set([":/w/old-name"]);
    const got = lib.choices([other], { spaces, extra: front, gone });
    expect(lib.preset(got, {}, front, gone)).toBeNull();
  });

  test("two spaces on one folder: the form is the one in front's", () => {
    const two = [...spaces, { id: "sp2", machine: null, name: "Shop two", folder: "/w/old-name" }];
    const second = { id: "sp2", machine: null, folder: "/w/old-name" };
    const got = lib.choices([{ machine: null, folder: "/w/old-name", tasks: [] }], { spaces: two, extra: second, front: second });
    const at = lib.preset(got, {}, second);
    expect([at!.key, lib.chosen(got, at)!.space]).toEqual(["s:Shop two", "sp2"]);
  });

  test("two spaces on one folder, neither in front: both are offered, the asked one opens as itself", () => {
    const two = [{ id: "sp1", machine: null, name: "Shop", folder: "/w/shop" }, { id: "sp2", machine: null, name: "Shop two", folder: "/w/shop" }];
    const lists = [{ machine: null, folder: "/w/shop", tasks: [] }, { ...other, machine: null }];
    const elsewhere = { id: "sp9", machine: null, folder: "/w/api" };
    const got = lib.choices(lists, { spaces: two, front: elsewhere, asked: "s:Shop two" });
    const open = (p: any) => { const at = lib.preset(got, p, elsewhere); return [at!.key, lib.chosen(got, at)!.space]; };
    expect(open({ key: "s:Shop two" })).toEqual(["s:Shop two", "sp2"]);
    expect(open({ key: "s:Shop" })).toEqual(["s:Shop", "sp1"]);
    expect(open({ key: "s:Shop two", machine: null, folder: "/w/shop" })).toEqual(["s:Shop two", "sp2"]);
    // in one project: two entries, told apart by name
    const text = JSON.stringify({ version: 1, projects: { web: { title: "Web", members: ["sp1", "sp2"] } }, folders: {} });
    const [web] = lib.choices([lists[0]], { spaces: two, text });
    expect(web.folders.map((f: any) => [f.key, f.space, f.label])).toEqual([[":/w/shop", "sp1", "/w/shop · Shop"], [":/w/shop#sp2", "sp2", "/w/shop · Shop two"]]);
  });

  test("a gone folder's old list is not offered", () => {
    const old = { machine: null, folder: "/w/old-name", tasks: [] };
    const got = lib.choices([old, list], { spaces, extra: front, gone: new Set([":/w/old-name"]) });
    expect(got.flatMap((c) => c.folders.map((f) => f.folder))).toEqual(["/w/new-name"]);
  });

  test("the folders that are no more are found by the shell line", () => {
    const r = Bun.spawnSync(["sh", "-c", lib.GONE, "sh", import.meta.dir, "/no/such/folder"]);
    expect(r.stdout.toString()).toBe("/no/such/folder\n");
  });

  test("a folder that is there is offered and preset, a task of its space elsewhere or not", () => {
    const got = lib.choices([list], { spaces, extra: front });
    expect(lib.preset(got, {}, front)).toEqual({ key: "s:Shop", folder: ":/w/old-name" });
  });
});

describe("a project not read", () => {
  test("a + never takes another project's folder: the person picks, and Add waits", async () => {
    const f = await form({ preset: { key: "p:far" } });
    expect(texts()).toContain("Choose a project");
    expect(texts()).toContain("That project's folders aren't read yet (its machine may be off).");
    await type(f, "title", "Fix it");
    f.submit(cx);
    await flush();
    expect(adds()).toEqual([]);
    expect(f.error).toBe("Choose a project to add it to.");
    await click(f, "new-project");
    await click(f, "new-project-s:api");
    f.submit(cx);
    await flush();
    expect(adds()[0]).toContain("/w/api");
  });
});

describe("the rules (lib/task-new.js)", () => {
  test("projects with their folders, from the lists; a project of two folders offers both", () => {
    const text = JSON.stringify({ version: 1, projects: { web: { title: "Web", members: ["sp1", "sp2"] } }, folders: {} });
    const lists = [{ ...group(), machine: null }, { ...other, machine: null }];
    const got = lib.choices(lists, { spaces: [shopSpace, apiSpace], text });
    expect(got.map((c) => [c.label, c.folders.map((f) => f.folder)])).toEqual([["Web", ["/w/shop", "/w/api"]]]);
    expect(lib.preset(got, { key: "p:web#goal" }, { machine: null, folder: "/w/api" })).toEqual({ key: "p:web", folder: ":/w/api" });
  });

  test("a folder on another machine is added there, and a ref with a machine always waits", () => {
    const lists = [{ ...group(), machine: "vm" }];
    expect(lib.whenWords(lists, lists[0], { after: ["vm-b:HAT-2"] })).toBe("Queued · after vm-b:HAT-2");
    expect(lib.whenWords(lists, lists[0], { after: ["3"] })).toBe("Starts now");
    expect(lib.whenWords(lists, { ...lists[0], new_start: undefined }, {})).toBe("");
  });
});
