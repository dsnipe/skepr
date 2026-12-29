// The number on a project's row (SF-160) equals that project's Waits on you: the window's Tasks panel (mods/tasks) and
// the sidebar's count (mods/projects-sidebar/waits.js), both on the same invented data. No window runs here.
import { describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { unhurried } from "../test/limit";

let terms: any[] = [];
let needs: any[] = [];
let shown: Record<string, any> = {};
let closed = "[]";
let machines: any[] = [];
let files: Record<string, string> = {};
const spaces = [{ id: "sp1", folder: "/w/shop", tabs: [{ id: "tab1" }] }, { id: "sp2", folder: "/w/tools", tabs: [{ id: "tab2" }] },
  { id: "sp3", folder: "/w/site", tabs: [{ id: "tab3" }] }];
class Input { static new() { return new Input(); } on() {} value() { return ""; } set_value() {} focus() {} release() {} }
const herdr = {
  agents: () => [], panes: () => [], terminals: () => terms, spaces: () => spaces, machines: () => machines, props: () => undefined,
  appHome: () => "/app", home: () => "/h", theme: () => new Proxy({}, { get: () => "#000" }),
  settings: () => ({}), shared: (k: string) => (k === "tasks.group" ? "you" : k === "addons.off" ? [] : shown[k]), setShared: (k: string, v: any) => { shown[k] = v; },
  run: () => {}, openOverlay: () => {}, closeOverlay: () => {}, layout: () => ({}), nextCommand: () => new Promise(() => {}), watchFolder: () => {},
  readTextFile: async (path: string) => files[path] ?? null, writeTextFile: async () => {}, exec: async () => ({ code: 0, stdout: "", stderr: "" }),
};
mock.module("herdr", () => fakeHerdr(herdr));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: Input }));
const tabOf = (x: any) => terms.find((k) => k.address === x.terminal)?.labels?.["herdr.tab"] ?? null;
mock.module("../mods/tasks/inbox.js", () => ({
  items: () => needs, ASKS: () => "/app/data/chat-asks", toAgent: () => {}, peekTerminal: () => {},
  reasonOf: () => "Waits", reqReason: () => "Asks a question", REASONS: {}, fit: (s: string) => s, tabOf,
}));
const { default: Tasks } = await import("../mods/tasks/main.js");
unhurried(Tasks);
const { waitingRows, countByProject, countInSpaces, cachedLists, WaitsFeed } = await import("../mods/projects-sidebar/waits.js");

const cx: any = new Proxy({ spawn: () => {}, timer: { every: () => {}, after: () => {} }, focus_handle: () => ({ focus: () => {} }), sleep: async () => {} },
  { get: (t, k) => (t as any)[k] ?? (() => {}) });

// Project A: spaces sp1 (its lead's) and sp3, no lead in the plan for B; B: sp2. paused: the project's status.
const projects = (paused = false) => JSON.stringify({ version: 1, folders: { sp1: "/w/shop", sp2: "/w/tools", sp3: "/w/site" }, projects: {
  a: { title: "Project A", lead: "sp1", members: ["sp3"], ...(paused ? { status: "paused" } : {}) }, b: { title: "Project B", members: ["sp2"] } } });

const NOW = Date.now();
const task = (id: number, state: string, more: any = {}) => ({ id, title: `Task ${id}`, state, space: "sp1", agents: [], started: 1000, ...more });
const list = (folder: string, slug: string, prefix: string, tasks: any[]) => ({ machine: null, folder, slug, prefix, name: slug, slots: 4, automations: [], tasks });
const worker = (slug: string, id: number, status = "working", more: any = {}) => ({ address: `${slug}-${id}`, state: "live", status, labels: { "herdr.task": `${slug}#${id}` }, program: { key: "claude" }, ...more });
const ask = (id: string, terminal: string) => ({ key: `ask:${id}`, kind: "ask", id, terminal, at: 1000 });
const item = (kind: string, folder: string, ref: string, more: any = {}) => ({ key: `${kind}:${ref}`, kind, machine: null, folder, ref, title: "T", at: 1000, ...more });

// The panel's Waits on you for Project A, and the sidebar's number for it.
function both(lists: any[], inbox: any[], terminals: any[], paused = false) {
  terms = terminals;
  needs = inbox;
  shown = { "tasks.scope": "p:a" };
  (globalThis as any).localStorage = { getItem: (k: string) => (k === "waitsclosed" ? closed : null), setItem: () => {}, removeItem: () => {} };
  const t: any = new Tasks();
  t.init({}, cx);
  t.lists = lists; t.ready = true; t.projectsText = projects(paused);
  built.length = 0;
  t.render(cx);
  const bar = built.flatMap((e: any) => e.calls).find(([n, a]: any) => n === "accessibility_label" && /Waits on you|Nothing waits/.test(a[0]));
  const panel = [...bar[1][0].matchAll(/(\d+) (?:to answer|ready)/g)].reduce((n: number, [, m]: any) => n + Number(m), 0);
  const rows = waitingRows(lists, { inbox, terminals, agents: [], machines: [], spaces, answered: {} });
  return { panel, sidebar: countByProject(rows, projects(paused)).get("a") ?? 0, panelB: countByProject(rows, projects(paused)).get("b") ?? 0 };
}
const same = (n: number, r: { panel: number; sidebar: number }) => expect({ panel: r.panel, sidebar: r.sidebar }).toEqual({ panel: n, sidebar: n });

describe("the number on a project's row is its Waits on you", () => {
  test("nothing waits: 0 (running, queued, done and paused-for-a-limit tasks wait on no one)", () => {
    const lists = [list("/w/shop", "shop", "SH", [task(1, "running"), task(2, "queued"), task(3, "done", { done_at: NOW }),
      task(4, "running", { limit_pause: { until: NOW + 3600000, address: "shop-4" } })])];
    same(0, both(lists, [], [worker("shop", 1), worker("shop", 4, "idle")]));
  });
  test("a question, a permission, a ready task and a stuck one", () => {
    const lists = [list("/w/shop", "shop", "SH", [task(1, "running"), task(2, "running"), task(3, "ready", { ready_at: NOW }),
      task(4, "running", { attention: "Checks failed", attention_at: 1000 })])];
    const inbox = [ask("shop-1.1.1", "shop-1"), ask("shop-2.1.1", "shop-2"), item("check", "/w/shop", "SH-4", { attention: "Checks failed" })];
    same(4, both(lists, inbox, [worker("shop", 1), worker("shop", 2), worker("shop", 4, "idle")]));
  });
  test("a task in two states, asking and stuck, counts once; its reviewer's question too", () => {
    const lists = [list("/w/shop", "shop", "SH", [task(1, "running", { attention: "Checks failed", attention_at: 1000 }), task(2, "ready", { ready_at: NOW })])];
    const reviewer = { address: "rv", state: "live", status: "working", parent: "shop-2", labels: { "herdr.task": "shop#2", "herdr.role": "reviewer" } };
    const inbox = [item("check", "/w/shop", "SH-1", { attention: "Checks failed" }), ask("shop-1.1.1", "shop-1"), ask("rv.1.1", "rv")];
    same(2, both(lists, inbox, [worker("shop", 1), worker("shop", 2, "idle"), reviewer]));
  });
  test("what waits outside tasks: the lead asking in its space, a provider cut-off, a failed automation; other projects apart", () => {
    const lead = { address: "lead", state: "live", status: "blocked", labels: { "herdr.tab": "tab1", "herdr.role": "coordinator" } };
    const other = { address: "other", state: "live", status: "blocked", labels: { "herdr.tab": "tab2" } };
    const lists = [list("/w/site", "site", "SI", [task(1, "todo", { space: "sp3" })]), list("/w/tools", "tools", "TO", [task(1, "ready", { space: "sp2", ready_at: NOW })])];
    const inbox = [{ key: "blocked:lead", kind: "blocked", terminal: "lead", at: 1000 }, { key: "blocked:other", kind: "blocked", terminal: "other", at: 1000 },
      { key: "auto::1", kind: "auto", id: 1, folder: "/w/site", title: "Nightly", at: 1000, error: { kind: "fire" } },
      { key: "provider:cut", kind: "provider", terminal: "cut", at: 1000 }];
    const cut = { address: "cut", state: "live", status: "idle", labels: { "herdr.tab": "tab3", "herdr.role": "coordinator" } };
    const r = both(lists, inbox, [lead, other, cut]);
    same(3, r);
    expect(r.panelB).toBe(2);
  });
  test("a task to accept is marked ready, a question isn't: they are counted apart", () => {
    const lists = [list("/w/shop", "shop", "SH", [task(1, "running"), task(2, "ready", { ready_at: NOW })])];
    const rows = waitingRows(lists, { inbox: [ask("shop-1.1.1", "shop-1")], terminals: [worker("shop", 1)], agents: [], machines: [], spaces, answered: {} });
    expect(rows.map((r: any) => Boolean(r.ready))).toEqual([false, true]);
  });
  test("a paused project counts the same", () => {
    const lists = [list("/w/shop", "shop", "SH", [task(1, "ready", { ready_at: NOW })])];
    same(1, both(lists, [], [], true));
  });
  test("a row answered in the panel a moment ago leaves both", () => {
    const lists = [list("/w/shop", "shop", "SH", [task(1, "running")])];
    const inbox = [ask("shop-1.1.1", "shop-1")];
    const rows = waitingRows(lists, { inbox, terminals: [worker("shop", 1)], agents: [], machines: [], spaces, answered: { "ask:shop-1.1.1": { at: Date.now(), of: 1000 } } });
    expect(rows).toEqual([]);
  });
});

describe("another machine's lists", () => {
  const cache = (tasks: any[], at = Date.now()) => `${at - 1000} ${at}\n` + JSON.stringify([{ folder: "/w/far", name: "far", tasks }]);
  const ready = { ...task(1, "ready", { ready_at: NOW }), key: "far#1", prefix: "FA" };

  test("cachedLists reads what `list --all --json` printed; anything else is none", () => {
    expect(cachedLists(cache([ready]), "m")).toMatchObject([{ machine: "m", folder: "/w/far", slug: "far", prefix: "FA" }]);
    expect(cachedLists("garbage", "m")).toEqual([]);
  });
  test("a machine Herdr can't reach isn't read, as in Tasks; what was read before stays", async () => {
    files = { "/app/data/list-all/m-up.json": cache([ready]), "/app/data/list-all/m-off.json": cache([ready]) };
    machines = [{ name: "up", layout: "ready" }, { name: "off", layout: "unavailable" }];
    const feed: any = new WaitsFeed();
    feed.on = () => true;
    await feed.read();
    expect([...feed.remote.keys()]).toEqual(["up"]);
    machines = [{ name: "up", layout: "unavailable" }];
    files = {};
    await feed.read();
    expect([...feed.remote.keys()]).toEqual(["up"]);
    machines = []; files = {};
  });
  test("a cache nothing has rewritten for a while is not counted, one that was counted leaves", async () => {
    files = { "/app/data/list-all/m-up.json": cache([ready]) };
    machines = [{ name: "up", layout: "ready" }];
    const feed: any = new WaitsFeed();
    feed.on = () => true;
    await feed.read();
    expect([...feed.remote.keys()]).toEqual(["up"]);
    files = { "/app/data/list-all/m-up.json": cache([ready], Date.now() - 10 * 60000) };
    expect(await feed.read()).toBe(true);
    expect([...feed.remote.keys()]).toEqual([]);
    machines = []; files = {};
  });
  test("an unreachable machine that is still loading first counts nothing, then or later", async () => {
    files = { "/app/data/list-all/m-off.json": cache([ready]) };
    const feed: any = new WaitsFeed();
    feed.on = () => true;
    for (const layout of ["loading", "unavailable"]) {
      machines = [{ name: "off", layout }];
      await feed.read();
      expect(feed.lists().filter((l: any) => l.machine === "off")).toEqual([]);
    }
    machines = []; files = {};
  });
});

describe("a click on the number", () => {
  test("Tasks opens that project's Waits on you, even if it was closed before", () => {
    closed = JSON.stringify(["p:a"]);
    const lists = [list("/w/shop", "shop", "SH", [task(1, "ready", { ready_at: NOW })])];
    both(lists, [], []);
    terms = []; needs = [];
    shown = { "tasks.scope": "p:a", "tasks.view": "list", "tasks.scopereq": { at: Date.now(), waits: "p:a" } };
    const t: any = new Tasks();
    t.init({}, cx);
    t.lists = lists; t.ready = true; t.projectsText = projects();
    expect(t.waitsClosed.has("p:a")).toBe(true);
    t.scopeAt = 0;
    t.render(cx);
    expect(t.waitsClosed.has("p:a")).toBe(false);
    closed = "[]";
  });
});

test("SF-284: a space's count places a task as Tasks' This space does", () => {
  const first = { id: "sp3", machine: null, folder: "/w/shop" }, second = { id: "sp4", machine: null, folder: "/w/shop" };
  const row = (space: string | null) => ({ machine: null, folder: "/w/shop", space });
  // of the other open space: not this one's; of a closed space: by its folder
  expect([countInSpaces([row("sp4")], [first], [first, second]), countInSpaces([row("sp4")], [second], [first, second]),
    countInSpaces([row("sp9")], [first], [first, second]), countInSpaces([row(null)], [first], [first, second])]).toEqual([0, 1, 1, 1]);
});
