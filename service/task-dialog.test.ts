// SF-78: a task opens in its own dialog (lib/task-dialog.js; its head, chat and foot: mods/chat/panel.js).
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, element, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";
import { unhurried } from "../test/limit";

const shared = new Map<string, any>();
const opened: any[] = [];
const closed: string[] = [];
const ran: [string, any][] = [];
const killed: string[] = [];
let terms: any[] = [];
let calls: Record<string, number> = {};
let tree: any = {};
let given: any = {};
let execs: string[][] = [];
let broken = false;
let files: Record<string, string> = {};
let shown: any = null; // herdr-task show's answer (SF-292)
mock.module("herdr", () => fakeHerdr({
  run: (cmd: string, args: any) => { ran.push([cmd, args]); },
  layout: () => tree, props: () => given, exec: async (cmd: string, a: string[]) => { execs.push([cmd, ...a]); return { code: 0, stdout: cmd === "herdr-task" ? JSON.stringify(a.includes("show") ? shown : { slug: "shop" }) : "", stderr: "" }; }, hc: async (a: string[]) => { if (a[0] === "kill") killed.push(a[1]); return { code: 0, stdout: "", stderr: "" }; },
  shared: (k: string) => shared.get(k), setShared: (k: string, v: any) => { shared.set(k, v); },
  openOverlay: (spec: any) => { if (broken) throw new Error("no overlays here"); opened.push(spec); return `o${opened.length}`; }, closeOverlay: (id: string) => { closed.push(id); },
  terminals: () => { calls.terminals = (calls.terminals ?? 0) + 1; return terms; },
  agents: () => [], panes: () => [], spaces: () => [], machines: () => [], layouts: () => [], settings: () => ({}),
  appHome: () => "/app", home: () => "/h", theme: () => new Proxy({}, { get: () => "#000" }),
  readTextFile: async (p: string) => files[p] ?? null, writeTextFile: async (p: string, text: string) => { files[p] = text; }, nextCommand: () => new Promise(() => {}),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
// drawn markdown keeps its id, so a test can find it
mock.module("gpui-base", () => fakeGpuiBase({ TextView: { markdown: (id: string) => element("TextView").id(id) } }));
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const D: any = await import("../lib/task-dialog.js");
const { default: Tasks } = await import("../mods/tasks/main.js");
unhurried(Tasks);
const { default: Jump } = await import("../mods/jump/main.js");
const { default: Chat } = await import("../mods/chat/main.js");
const { PanelHost, openTaskThread, requestWorkerTerminal } = await import("../mods/chat/panel.js");
const { openTaskBrowser }: any = await import("../mods/chat/panel.js");
const taskwhere: any = await import("../lib/taskwhere.js");
const drillTree = { id: "root", children: [{ id: "panel", children: [{ id: "panel-body", active: "tasks", children: [{ id: "tasks", active: "tasks-thread", children: [{ id: "tasks-thread", children: [{ id: "tasks-thread-body", active: "tasks-thread-pr", children: [] }] }] }] }] }] };

const worker = (address: string, id: number, state = "live") => ({ address, state, status: "working", labels: { "herdr.task": `shop#${id}` } });
const last = () => opened[opened.length - 1];
const blocks = () => last().layout.children.map((b: any) => b.content);
const cx: any = new Proxy({ spawn: () => {}, timer: { every: () => {}, after: () => {} } }, { get: (t, k) => (t as any)[k] ?? (() => {}) });

beforeEach(() => {
  shared.clear(); opened.length = 0; closed.length = 0; ran.length = 0; killed.length = 0; built.length = 0;
  calls = {}; tree = {}; given = {}; execs = []; files = {}; broken = false; shown = null;
  terms = [worker("t15", 3), worker("t16", 4)];
});

const list = { machine: null, folder: "/tmp/shop", slug: "shop", prefix: "SHOP", tasks: [{ id: 3, title: "Third", agents: [] }] };

describe("what opens it", () => {
  test("a dialog over the window that a click outside closes: no key, no keep, not modal", () => {
    D.openTaskDialog({ terminal: "t15", task: "SHOP-3", title: "Third" });
    const s = last();
    expect(s).toMatchObject({ kind: "dialog", width: 860, height: 0.9 });
    for (const k of ["key", "keep", "modal", "mod"]) expect(s[k]).toBeUndefined();
    expect(blocks()).toEqual([
      { mod: "chat", props: { panel: true, head: true, dialog: true } },
      { mod: "chat", props: { panel: true, dialog: true } },
    ]);
    expect(shared.get("tasks.thread")).toMatchObject({ terminal: "t15", task: "SHOP-3", title: "Third" });
    expect(ran.filter(([c]) => c === "layout.select")).toEqual([]);
  });

  test("a row in the Tasks panel", () => {
    const t: any = Object.create(Tasks.prototype);
    t.target({ list, task: list.tasks[0], live: [{ address: "t15", role: "worker", status: "working" }], section: "working" })();
    expect(opened).toHaveLength(1);
    expect(shared.get("tasks.thread")).toMatchObject({ terminal: "t15", title: "Third", key: { slug: "shop", id: 3 } });
  });

  test("a row of a task that never started, with why", () => {
    const t: any = Object.create(Tasks.prototype);
    t.target({ list, task: list.tasks[0], live: [], section: "todo" })();
    expect(shared.get("tasks.thread")).toMatchObject({ terminal: null, note: "This task hasn't started." });
    expect(blocks()[1]).toEqual({ mod: "chat", props: { panel: true, brief: true, dialog: true } });
  });

  test("a Waits on you card", () => {
    const t: any = Object.create(Tasks.prototype);
    t.lists = [list];
    t.place = (l: any, task: any) => ({ list: l, task, live: [{ address: "t15", role: "worker", status: "blocked" }], section: "needs" });
    t.openNeed({ machine: null, folder: "/tmp/shop", ref: "SHOP-3" });
    expect(opened).toHaveLength(1);
    expect(shared.get("tasks.thread")).toMatchObject({ terminal: "t15", task: "SHOP-3" });
  });

  test("a task chip in a chat, with a worker and without", () => {
    const c: any = Object.create(Chat.prototype);
    c.machine = null;
    c.tasks = [{ id: 3, ref: "SHOP-3", title: "Third", folder: "/tmp/shop", live: [{ address: "t15", role: "worker" }] },
      { id: 2, ref: "SHOP-2", title: "Second", folder: "/tmp/shop", agents: [{ address: "t9", log: "/tmp/l.jsonl", agent: "claude" }] },
      { id: 1, ref: "SHOP-1", title: "First", folder: "/tmp/shop" }];
    c.openTask(3);
    expect(shared.get("tasks.thread")).toMatchObject({ terminal: "t15", task: "SHOP-3" });
    c.openTask(2);
    expect(shared.get("tasks.thread")).toMatchObject({ terminal: "t9", task: "SHOP-2", log: { path: "/tmp/l.jsonl", kind: "claude" } });
    c.openTask(1);
    expect(shared.get("tasks.thread")).toMatchObject({ terminal: null, note: "This task hasn't started." });
    expect(opened).toHaveLength(3);
  });

  test("the jump, with a worker and without", () => {
    const j: any = Object.create(Jump.prototype);
    const at_ = { machine: null, folder: "/tmp/shop", slug: "shop", id: 3 };
    j.openTask({ ref: "SHOP-3", label: "Third", at_, last: null, live: [{ address: "t15", role: "worker" }] });
    expect(shared.get("tasks.thread")).toMatchObject({ terminal: "t15", task: "SHOP-3", title: "Third" });
    j.openTask({ ref: "SHOP-3", label: "Third", at_: { ...at_, machine: "vm" }, last: { address: "t9", log: "/l", agent: "codex" }, live: [] });
    expect(shared.get("tasks.thread")).toMatchObject({ terminal: "vm/t9", log: { path: "/l", kind: "codex" } });
    expect(opened).toHaveLength(2);
  });

  test("the chat's own links to a task's chat", () => {
    openTaskThread("t15", "SHOP-3", "Third");
    expect(opened).toHaveLength(1);
  });

  test("another task opened replaces the open one", () => {
    D.openTaskDialog({ terminal: "t15", task: "SHOP-3" });
    D.openTaskDialog({ terminal: "t16", task: "SHOP-4" });
    expect(closed).toEqual(["o1"]);
    expect(shared.get("tasks.dialog")).toMatchObject({ id: "o2", terminal: "t16" });
  });

  test("an old Open tasks in a dialog: Off saved changes nothing (SF-262)", () => {
    shared.set("tasks.dialog.on", false);
    openTaskThread("t15", "SHOP-3", "Third");
    expect(opened).toHaveLength(1);
    expect(shared.get("tasks.thread")).toMatchObject({ terminal: "t15", dialog: true });
  });
});

describe("a click always shows the task", () => {
  const errors: string[] = [];
  const was = console.error;
  const drilled = () => ran.filter(([c]) => c === "layout.select").map(([, a]) => a.child);
  const rowClick = () => {
    const t: any = Object.create(Tasks.prototype);
    t.target({ list, task: list.tasks[0], live: [{ address: "t15", role: "worker", status: "working" }], section: "working" })();
  };

  // One test: "logged once" is per process, so it has to be the first failure here.
  test("the dialog can't open: the Tasks panel shows the task, why logged once", () => {
    console.error = (m: string) => { errors.push(m); };
    try {
      broken = true; tree = drillTree;
      rowClick();
      expect(shared.get("tasks.thread")).toMatchObject({ terminal: "t15", title: "Third", dialog: false, key: { slug: "shop", id: 3 } });
      expect(shared.get("tasks.dialog")).toBeNull();
      expect(drilled()).toEqual(["tasks", "tasks-thread", "tasks-thread-chat"]);
      expect(ran).toContainEqual(["layout.show", { id: "panel" }]);
      rowClick();
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("no overlays here");
    } finally { console.error = was; }
  });

  test("a tab that can't open leaves the task in the panel too", () => {
    console.error = () => {};
    try {
      D.openTaskDialog({ terminal: "t15", task: "SHOP-3" });
      broken = true; tree = drillTree;
      D.showTab("artifacts");
      expect(shared.get("tasks.thread")).toMatchObject({ terminal: "t15", dialog: false });
      expect(drilled()).toContain("tasks-thread");
    } finally { console.error = was; }
  });

  test("a layout without the panel's task view: its agent is peeked at", () => {
    console.error = () => {};
    try {
      broken = true; tree = { id: "root", children: [] };
      D.openTaskDialog({ terminal: "t15" });
      expect(ran).toEqual([["terminal.peek", { terminal: "t15" }]]);
    } finally { console.error = was; }
  });

  test("a task sent to the panel (by the fallback, or a mod still running the old code) is drawn, not sent back to the list", () => {
    for (const want of [{ terminal: "t15", dialog: false }, { terminal: "t15" }]) {
      ran.length = 0; tree = drillTree;
      shared.set("tasks.thread", want);
      for (const props of [{ panel: true }, { panel: true, head: true }]) {
        const h: any = new PanelHost(Chat, props);
        const later: any[] = [];
        let drawn = false;
        h.renderBody = () => { drawn = true; };
        h.renderHead = () => { drawn = true; };
        h.render({ ...cx, timer: { every() {}, after: (_ms: number, f: any) => later.push(f) } });
        expect(drawn).toBe(true);
        for (const f of later) f({ ...cx, spawn: () => {} });
      }
      expect(drilled()).not.toContain("tasks-list");
    }
  });

  test("and its side views show there", () => {
    tree = drillTree;
    shared.set("tasks.thread", { terminal: "t15", dialog: false });
    expect(taskwhere.shown(taskwhere.PR)).toBe(true);
    shared.set("tasks.thread", { terminal: "t15", dialog: true });
    expect(taskwhere.shown(taskwhere.PR)).toBe(false);
  });
});

describe("a worker that ended (SF-123)", () => {
  test("its terminal gets no pane.focus, so no \"no such pane\" toast, and the dialog shows its chat", () => {
    terms = [worker("t15", 3, "ended")];
    D.openTaskDialog({ terminal: "t15", task: "SHOP-3" }, "term");
    expect(shared.get("tasks.dialog").tab).toBe("chat");
    expect(ran.filter(([c]) => c === "pane.focus")).toEqual([]);
    expect(D.focusTerminal("t15")).toBe(false);
    expect(ran.filter(([c]) => c === "pane.focus")).toEqual([]);
  });

  test("the Tasks panel's Terminal on a worker that ended while the layout loaded opens its chat, no focus", async () => {
    tree = { id: "root", children: [{ id: "tasks-thread-body", children: [{ id: "tasks-thread-term", type: "block", content: { terminal: "t15" } }] }] };
    terms = [worker("t15", 3, "ended")];
    const h: any = new PanelHost(Chat, { panel: true, head: true });
    let job: any;
    h.toTerminal("t15", { notify() {}, timer: { after: (_m: number, f: any) => f(cx) }, spawn: (f: any) => { job = f(cx); } });
    await job;
    expect(ran.filter(([c]) => c === "pane.focus")).toEqual([]);
    expect(ran).toContainEqual(["layout.select", { stack: "tasks-thread-body", child: "tasks-thread-chat" }]);
    expect(ran).not.toContainEqual(["layout.select", { stack: "tasks-thread-body", child: "tasks-thread-term" }]);
  });

  test("and on a live one: the terminal shown and focused", async () => {
    tree = { id: "root", children: [{ id: "tasks-thread-body", children: [{ id: "tasks-thread-term", type: "block", content: { terminal: "t15" } }] }] };
    const h: any = new PanelHost(Chat, { panel: true, head: true });
    let job: any;
    h.toTerminal("t15", { notify() {}, timer: { after: (_m: number, f: any) => f(cx) }, spawn: (f: any) => { job = f(cx); } });
    await job;
    expect(ran).toContainEqual(["pane.focus", { terminal: "t15" }]);
  });

  test("the Browser's viewer, not yet in the list, is still focused", () => {
    D.openTaskDialog({ terminal: "t15", task: "SHOP-3" });
    D.showTab("browser", "t99");
    expect(ran).toContainEqual(["pane.focus", { terminal: "t99" }]);
  });

  test("a live one is still focused", () => {
    expect(D.focusTerminal("t15")).toBe(true);
    expect(ran).toContainEqual(["pane.focus", { terminal: "t15" }]);
  });
});

describe("which tab", () => {
  const third = { terminal: "t15", task: "SHOP-3" }, fourth = { terminal: "t16", task: "SHOP-4" };

  test("Chat the first time, then the one last used for that task", () => {
    D.openTaskDialog(third);
    expect(shared.get("tasks.dialog").tab).toBe("chat");
    D.showTab("term");
    expect(blocks()[1]).toEqual({ terminal: "t15" });
    expect(ran).toContainEqual(["pane.focus", { terminal: "t15" }]);
    D.closeTaskDialog();
    D.openTaskDialog(fourth);
    expect(shared.get("tasks.dialog").tab).toBe("chat");
    D.openTaskDialog(third);
    expect(shared.get("tasks.dialog").tab).toBe("term");
    D.showTab("chat");
    D.openTaskDialog(third);
    expect(shared.get("tasks.dialog").tab).toBe("chat");
  });

  test("Pull request and Artifacts don't change which of Chat or Terminal opens", () => {
    D.openTaskDialog(third);
    D.showTab("term");
    D.showTab("pr");
    expect(blocks()[1]).toEqual({ mod: "task-pr", props: { dialog: true } });
    D.showTab("artifacts");
    D.openTaskDialog(third);
    expect(shared.get("tasks.dialog").tab).toBe("term");
  });

  test("Terminal last used, but its agent ended: Chat", () => {
    D.openTaskDialog(third);
    D.showTab("term");
    terms = [worker("t15", 3, "exited")];
    D.openTaskDialog(third);
    expect(shared.get("tasks.dialog").tab).toBe("chat");
    D.showTab("term");
    expect(shared.get("tasks.dialog").tab).toBe("chat");
  });

  test("an alert or the chat's Open terminal asks for the Terminal", () => {
    D.openTaskDialog(third, "term");
    expect(shared.get("tasks.dialog").tab).toBe("term");
    D.openTaskDialog(fourth);
    requestWorkerTerminal("t16");
    expect(shared.get("tasks.dialog")).toMatchObject({ tab: "term", terminal: "t16" });
  });
});

// SF-292: every task has a Brief tab right after Chat
describe("the Brief tab", () => {
  const key = { machine: null, folder: "/tmp/shop", slug: "shop", id: 3 };
  const fresh = { terminal: null, task: "SHOP-3", title: "Third", key, note: "This task hasn't started." };

  test("a task never started opens on it, any other on Chat, a session that is no task has none", () => {
    D.openTaskDialog(fresh);
    expect(shared.get("tasks.dialog").tab).toBe("brief");
    expect(blocks()[1]).toEqual({ mod: "chat", props: { panel: true, brief: true, dialog: true } });
    D.showTab("chat");
    expect(shared.get("tasks.dialog").tab).toBe("chat");
    // started, its agent gone and no log left: still Chat
    D.openTaskDialog({ terminal: "t9", task: "SHOP-3", key });
    expect(shared.get("tasks.dialog").tab).toBe("chat");
    D.openTaskDialog({ terminal: null, title: "A shell" });
    expect(shared.get("tasks.dialog").tab).toBe("chat");
    terms = [{ address: "t30", state: "live", status: "idle", labels: {} }];
    D.openTaskDialog({ terminal: "t30" });
    const h: any = new PanelHost(Chat, { panel: true, head: true, dialog: true });
    h.cur = shared.get("tasks.thread");
    let segs: any[] = [];
    h.switcher = (_t: any, s: any[]) => { segs = s; return element(); };
    h.render(cx);
    expect(segs.map((s) => s.key)).not.toContain("brief");
  });

  test("the panel's task view, where no dialog opens, shows a never started task's brief", () => {
    const was = console.error;
    console.error = () => {};
    try {
      broken = true;
      tree = { id: "root", children: [{ id: "panel-body", children: [{ id: "tasks-thread", children: [{ id: "tasks-thread-body", children: [{ id: "tasks-thread-brief" }] }] }] }] };
      D.openTaskDialog(fresh);
      expect(ran).toContainEqual(["layout.select", { stack: "tasks-thread-body", child: "tasks-thread-brief" }]);
    } finally { console.error = was; }
  });

  const load = async (more: any) => {
    const { dirs } = await import("../mods/chat/dirs.js");
    files[`${dirs().tasks}/shop.json`] = JSON.stringify({ folder: "/tmp/shop", prefix: "SHOP", tasks: [{ id: 3, title: "Third", state: "todo", agents: [] }] });
    shown = more;
    D.openTaskDialog(fresh);
    const h: any = new PanelHost(Chat, { panel: true, brief: true, dialog: true });
    h.cur = shared.get("tasks.thread");
    await h.loadBrief({ notify() {} });
    built.length = 0;
    h.renderBrief(cx);
    return h;
  };
  const drawn = () => JSON.stringify(built.map((e) => e.kids.filter((x: any) => typeof x === "string")));

  test("the brief read by itself from herdr-task show, its facts under it", async () => {
    await load({ prompt: "Make the cart **faster**.", goal: "Faster checkout", after_refs: ["SHOP-1"], created_at: Date.now(), added_by: "person",
      pr: { number: 7, url: "https://example.test/7" } });
    expect(execs).toContainEqual(["herdr-task", "show", "SHOP-3", "--folder", "/tmp/shop", "--json"]);
    for (const words of ["Goal: Faster checkout", "Comes after SHOP-1", "Pull request #7", "Asked for by you, "]) expect(drawn()).toContain(words);
    expect(byId("task-brief-text")).toBeDefined();
  });

  test("none written: says so, never empty", async () => {
    await load({ prompt: "  " });
    expect(drawn()).toContain("No brief: only a title");
  });

  test("closing the Brief's copy leaves the chat, which it doesn't own", async () => {
    let closed = 0;
    const { inner } = await import("../mods/chat/panel.js");
    const was = inner.chat;
    inner.chat = { close: async () => { closed++; } } as any;
    try {
      await new (PanelHost as any)(Chat, { panel: true, brief: true, dialog: true }).close(cx);
      expect(closed).toBe(0);
      await new (PanelHost as any)(Chat, { panel: true }).close(cx);
      expect(closed).toBe(1);
    } finally { inner.chat = was; }
  });

  test("on another machine it is read there, and a failed read says why", async () => {
    const h: any = new PanelHost(Chat, { panel: true, brief: true, dialog: true });
    h.cur = { terminal: null, task: "SHOP-3", key: { ...key, machine: "vm-demo", slug: null } };
    shown = { error: "no such task" };
    await h.loadBrief({ notify() {} });
    expect(execs).toContainEqual(["herdr-task", "--on", "vm-demo", "show", "SHOP-3", "--folder", "/tmp/shop", "--json"]);
    expect(h.shownBrief).toEqual({ error: "Couldn't read the brief on vm-demo: no such task" });
  });

  test("a very long brief scrolls by itself and draws as quickly", async () => {
    await load({ prompt: "A line of the brief.\n\n".repeat(20000) });
    const view = byId("task-brief-text")!;
    expect(view.calls.map(([n]: any) => n)).toContain("scrollable");
    const h: any = await load({ prompt: "word ".repeat(100000) });
    const t0 = performance.now();
    h.renderBrief(cx);
    expect(performance.now() - t0).toBeLessThan(50);
  });
});

describe("the head and the way out", () => {
  const head = (rec: any = null) => {
    const h: any = new PanelHost(Chat, { panel: true, head: true, dialog: true, overlay: shared.get("tasks.dialog")?.id });
    h.cur = shared.get("tasks.thread");
    h.rec = rec;
    let segs: any[] = [];
    h.switcher = (_t: any, s: any[]) => { segs = s; return element(); };
    built.length = 0;
    h.render(cx);
    return { h, segs: () => segs };
  };
  const rec = { id: 3, ref: "SHOP-3", title: "Third", state: "running", goal: "Faster checkout", progress: { text: "Writing the tests", done: 40 } };
  const said = () => JSON.stringify(built.map((e) => e.calls.filter(([n]: any) => n === "child").map(([, a]: any) => a.filter((x: any) => typeof x === "string"))));

  test("id, title, what it says now and its goal", () => {
    D.openTaskDialog({ terminal: "t15", task: "SHOP-3", title: "Third" });
    head(rec);
    for (const words of ["SHOP-3", "Third", "Writing the tests", "Faster checkout"]) expect(said()).toContain(words);
  });

  test("Terminal is dim while no agent runs", () => {
    D.openTaskDialog({ terminal: "t15", task: "SHOP-3" });
    expect(head(rec).segs().find((s) => s.key === "term").dead).toBe(false);
    terms = [worker("t15", 3, "exited")];
    expect(head(rec).segs().find((s) => s.key === "term").dead).toBe(true);
  });

  test("Pull request only once the task has one", () => {
    D.openTaskDialog({ terminal: "t15", task: "SHOP-3" });
    expect(head(rec).segs().map((s) => s.key)).toEqual(["chat", "brief", "term", "artifacts"]);
    expect(head({ ...rec, pr: { number: 7 } }).segs().map((s) => s.key)).toEqual(["chat", "brief", "term", "pr", "artifacts"]);
  });

  // SF-291: no Browser tab; while the browser shows, the tabs give way to the way back
  test("the browser has no tab, and while it shows the head leads back to the chat", () => {
    D.openTaskDialog({ terminal: "t15", task: "SHOP-3" }, "browser");
    expect(head(rec).segs()).toEqual([]);
    expect(byId("thread-away-back")).toBeDefined();
    handler(byId("thread-away-back")!, "on_click")!({}, { stop_propagation() {} });
    expect(shared.get("tasks.dialog").tab).toBe("chat");
  });

  test("the chat's Open browser: in the open dialog, else a dialog on it", () => {
    openTaskBrowser("t15", "SHOP-3", "Third");
    expect(shared.get("tasks.dialog").tab).toBe("browser");
    D.showTab("chat");
    openTaskBrowser("t15");
    expect(shared.get("tasks.dialog").tab).toBe("browser");
    openTaskBrowser("t16", "SHOP-4");
    expect(shared.get("tasks.thread")).toMatchObject({ terminal: "t16", task: "SHOP-4" });
  });

  test("a layout saved on the Browser shows the task's chat", () => {
    tree = { id: "root", children: [{ id: "tasks-thread-body", active: "tasks-thread-browser", children: [] }] };
    shared.set("tasks.thread", { terminal: "t15", dialog: false });
    const h: any = new PanelHost(Chat, { panel: true, head: true });
    const later: any[] = [];
    h.renderHead(new Proxy(cx, { get: (t: any, k) => (k === "timer" ? { every() {}, after: (_ms: number, f: any) => later.push(f) } : t[k]) }));
    later[0](cx);
    expect(ran).toContainEqual(["layout.select", { stack: "tasks-thread-body", child: "tasks-thread-chat" }]);
  });

  test("with the Terminal tab, the dialog has a foot that says how to close; the Chat tab has none", () => {
    D.openTaskDialog({ terminal: "t15" });
    expect(blocks()).toHaveLength(2);
    D.showTab("term");
    expect(blocks()).toEqual([
      { mod: "chat", props: { panel: true, head: true, dialog: true } },
      { terminal: "t15" },
      { mod: "chat", props: { panel: true, foot: true, dialog: true } },
    ]);
    expect(last().modal).toBeUndefined();
    built.length = 0;
    new PanelHost(Chat, { panel: true, foot: true, dialog: true }).render(cx);
    expect(said()).toContain("Esc goes to the terminal. To close: ✕, or click outside.");
  });

  test("the X closes it with the Terminal tab up", () => {
    D.openTaskDialog({ terminal: "t15" }, "term");
    head(rec);
    handler(byId("task-dialog-close")!, "on_click")!({}, { stop_propagation() {} });
    expect(closed).toContain(shared.get("tasks.dialog")?.id ?? "o1");
    expect(shared.get("tasks.dialog")).toBeNull();
  });

  test("closed by a click outside: forgotten; a dialog replaced by another is not", async () => {
    D.openTaskDialog({ terminal: "t15" });
    const first: any = new PanelHost(Chat, { head: true, dialog: true, overlay: "o1" });
    D.showTab("term");
    await first.close(cx);
    expect(shared.get("tasks.dialog")).toMatchObject({ id: "o2" });
    await new (PanelHost as any)(Chat, { head: true, dialog: true, overlay: "o2" }).close(cx);
    expect(shared.get("tasks.dialog")).toBeNull();
  });

  test("the browser's viewer ends with the dialog, and on another tab", () => {
    D.openTaskDialog({ terminal: "t15" });
    D.showTab("browser");
    D.showTab("browser", "t99");
    expect(blocks()[1]).toEqual({ terminal: "t99" });
    expect(killed).toEqual([]);
    D.showTab("chat");
    expect(killed).toEqual(["t99"]);
    D.showTab("browser", "t98");
    D.dialogClosed(shared.get("tasks.dialog").id);
    expect(killed).toEqual(["t99", "t98"]);
  });

  test("the Tasks panel's own copies draw nothing while tasks open in the dialog", () => {
    shared.set("tasks.thread", { terminal: "t15", dialog: true });
    const spawned: any[] = [];
    const body: any = new PanelHost(Chat, { panel: true });
    body.render({ ...cx, timer: { after: (_ms: number, f: any) => spawned.push(f) }, notify() {} });
    expect(body.entity).toBeNull();
    expect(spawned).toEqual([]);
  });
});

describe("what a closed or switched dialog leaves as it was", () => {
  const chat = (queue: any[]) => {
    const c: any = Object.create(Chat.prototype);
    const rel = { release() {}, value: () => "" };
    Object.assign(c, { host: null, detaches: true, queue, addr: "t15", askDir: "/asks",
      box: rel, findBox: rel, scroll: rel, dict: { cancel() {} }, call: null, machine: null, files: [], quote: null });
    return c;
  };

  test("a Codex agent's waiting ask is not released", async () => {
    await chat([]).close(cx);
    expect(execs).toHaveLength(1);
    expect(execs[0].join(" ")).toContain("open/");
    expect(execs[0].join(" ")).not.toContain("turn_id");
    execs = [];
    await Object.assign(chat([]), { detaches: false }).close(cx);
    expect(execs[0].join(" ")).toContain("turn_id");
  });

  test("closing the chat leaves what only the person decides on its card (SF-289)", async () => {
    await Object.assign(chat([]), { detaches: false }).close(cx);
    const dir = mkdtempSync(join(tmpdir(), "asks-"));
    try {
      for (const d of ["req", "ans", "open"]) mkdirSync(join(dir, d));
      writeFileSync(join(dir, "req", "t15.1.1.json"), '{"turn_id":"a","tool_input":{"command":"echo \\"skepr_person\\": x"}}');
      writeFileSync(join(dir, "req", "t15.1.2.json"), '{"skepr_person": true, "turn_id":"a"}');
      Bun.spawnSync(["sh", "-c", execs[0].find((a: string) => a.includes("turn_id"))!, "x", dir, "t15"]);
      expect(readdirSync(join(dir, "ans"))).toEqual(["t15.1.1.json"]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  // (kept as files of their own, and sent once by whichever chat shows next: chat-copies.test.ts)
  test("held messages wait, not sent behind the person's back", async () => {
    await chat([{ text: "and then run the tests", files: [] }]).close(cx);
    expect(execs.every((e) => e[0] !== "hc")).toBe(true);
  });

  test("a chip's task with no worker finds its list's record", async () => {
    files = {};
    const read: string[] = [];
    const h: any = new PanelHost(Chat, { panel: true, head: true, dialog: true });
    h.cur = { terminal: null, task: "SHOP-1", key: { machine: null, folder: "/tmp/shop", slug: null, id: 1 } };
    const { dirs } = await import("../mods/chat/dirs.js");
    files[`${dirs().tasks}/shop.json`] = JSON.stringify({ folder: "/tmp/shop", prefix: "SHOP", tasks: [{ id: 1, title: "First", state: "done", goal: "Faster checkout" }] });
    h.loadArts = () => {};
    await h.loadTask(null, { notify() {} });
    expect(execs).toContainEqual(["herdr-task", "where", "--json", "--folder", "/tmp/shop"]);
    expect(h.rec).toMatchObject({ ref: "SHOP-1", goal: "Faster checkout" });
  });

  test("the agent ends under the Terminal: back to Chat, the remembered tab unchanged", () => {
    D.openTaskDialog({ terminal: "t15", task: "SHOP-3" }, "term");
    terms = [worker("t15", 3, "exited")];
    const h: any = new PanelHost(Chat, { panel: true, head: true, dialog: true, overlay: "o1" });
    h.cur = shared.get("tasks.thread");
    const later: any[] = [];
    h.render({ ...cx, timer: { every() {}, after: (_ms: number, f: any) => later.push(f) } });
    later.forEach((f) => f(cx));
    expect(shared.get("tasks.dialog").tab).toBe("chat");
    expect(shared.get("tasks.dialog.tabs")).toEqual({ ":shop#3": "term" });
  });

  test("the dialog came on while the panel was inside a task: back to the list", () => {
    tree = { id: "root", children: [{ id: "tasks", active: "tasks-thread", children: [] }] };
    shared.set("tasks.thread", { terminal: "t15", dialog: true });
    const h: any = new PanelHost(Chat, { panel: true, head: true });
    h.render({ ...cx, timer: { every() {}, after: (_ms: number, f: any) => f(cx) } });
    expect(ran).toContainEqual(["layout.select", { stack: "tasks", child: "tasks-list" }]);
  });
});

// SF-115: a title holding a whole brief broke the header: gpui draws its line breaks even where it truncates.
describe("the head shows a title on one line", () => {
  const BRIEF = "# APP-59: verify_token retry on 429\n\nRead first: CLAUDE.md\n" + "More of the brief.\n".repeat(15);
  const shownAt = (id: string) => byId(id)!.kids[0];
  const load = async (title: string | undefined, want: string | null = title ?? null) => {
    const { dirs } = await import("../mods/chat/dirs.js");
    files[`${dirs().tasks}/shop.json`] = JSON.stringify({ folder: "/tmp/shop", prefix: "SHOP", tasks: [{ id: 3, title, state: "todo", agents: [] }] });
    const h: any = new PanelHost(Chat, { panel: true, head: true, dialog: true });
    h.loadArts = () => {};
    shared.set("tasks.thread", { terminal: null, task: "SHOP-3", title: want, key: { machine: null, folder: "/tmp/shop", slug: "shop", id: 3 } });
    h.cur = shared.get("tasks.thread");
    await h.loadTask(null, { notify() {} });
    return h;
  };
  const cases: [string, string | undefined, string][] = [
    ["several lines", BRIEF, "APP-59: verify_token retry on 429"],
    ["one very long line", "x".repeat(900), "x".repeat(900)],
    ["only whitespace", "  \n \n\t", ""],
    ["no title", undefined, ""],
  ];
  for (const [name, title, out] of cases) {
    test(`the dialog's head and the panel's, ${name}: one line, the id beside it`, async () => {
      const h = await load(title);
      built.length = 0;
      h.renderDialogHead(cx);
      expect(shownAt("task-dialog-title")).toBe(out);
      expect(byId("task-dialog-title")!.calls.map(([n]: any) => n)).toContain("truncate");
      built.length = 0;
      h.taskBlock(new Proxy({}, { get: () => "#000" }), { want: shared.get("tasks.thread"), st: null, addr: null });
      expect(shownAt("thread-title")).toBe(out);
      expect(byId("thread-title")!.calls.map(([n]: any) => n)).toContain("truncate");
      expect(built.some((e) => e.kids.includes("SHOP-3"))).toBe(true);
    });
  }

  // SF-185: the Tasks rows leave the goal out, so the opened task shows it, dialog off too
  test("the panel's header says the task's goal", () => {
    const h: any = new PanelHost(Chat, { panel: true, head: true });
    h.rec = { ref: "SHOP-3", title: "Third", goal: "Faster checkout" };
    const chip = () => { built.length = 0; h.taskBlock(new Proxy({}, { get: () => "#000" }), { want: { task: "SHOP-3" }, st: null, addr: null }); return byId("thread-goal")?.kids; };
    expect(chip()?.length).toBe(1);
  });

  test("the list's reader and the panel's cut every title to one line, and leave the text they read alone", async () => {
    const { taskLists, panelLists } = await import("../core/tasklists.js");
    const file = JSON.stringify({ folder: "/tmp/shop", prefix: "SHOP", tasks: [{ id: 1, title: BRIEF }], automations: [{ id: 1, title: "## Nightly\nrest" }] });
    for (const [l] of [taskLists(`shop.json\n${file}`), panelLists(`shop.json\t1:1\n${file}`).lists]) {
      expect(l.tasks[0].title).toBe("APP-59: verify_token retry on 429");
      expect((l as any).automations[0].title).toBe("Nightly");
      expect(l.tasks[0].prompt).toBe(BRIEF);
    }
    const { titleLine } = await import("../core/tasks.js");
    expect(["#123 crash", "#\n##  A\u{2028}B", " a   b ", null].map(titleLine)).toEqual(["#123 crash", "A", "a b", ""]);
  });
});

describe("a render's work doesn't grow with the number of tasks", () => {
  const render = (n: number) => {
    terms = Array.from({ length: n }, (_, i) => worker(`t${i}`, i));
    D.openTaskDialog({ terminal: "t15", task: "SHOP-15" });
    const h: any = new PanelHost(Chat, { panel: true, head: true, dialog: true, overlay: shared.get("tasks.dialog").id });
    h.cur = shared.get("tasks.thread");
    h.rec = { id: 15, state: "ready", ready_at: 1, agents: [{ address: "t15" }] };
    calls = {}; built.length = 0;
    h.render(cx);
    return { terminals: calls.terminals ?? 0, elements: built.length };
  };

  test("the head asks Herdr for its terminals a fixed number of times and builds the same elements at 48 and at 192 tasks", () => {
    const small = render(48), big = render(192);
    expect(small.terminals).toBeLessThanOrEqual(2);
    expect(big).toEqual(small);
  });
});
