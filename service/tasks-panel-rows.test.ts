// SF-294: the Tasks panel draws a bounded number of rows in every view, so a render with hundreds of tasks ends before
// Herdr stops it. Rows built are counted, never milliseconds. No window runs here.
import { afterAll, beforeEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";
import { unhurried } from "../test/limit";

let shown: Record<string, any> = {};
let terms: any[] = [];
let spacesList: any[] = [];
let asked: Record<string, number> = {};
class Input { text = ""; static new() { return new Input(); } on() {} value() { return this.text; } set_value(v: string) { this.text = v; } focus() {} }
mock.module("herdr", () => fakeHerdr({
  agents: () => [], panes: () => [], terminals: () => terms, spaces: () => spacesList, machines: () => [], props: () => undefined,
  appHome: () => "/app", home: () => "/h", theme: () => new Proxy({}, { get: (_t, k) => String(k) }), settings: () => ({ dark: true }),
  shared: (k: string) => { asked[k] = (asked[k] ?? 0) + 1; return k === "addons.off" ? [] : shown[k]; }, setShared: (k: string, v: any) => { shown[k] = v; },
  run: () => {}, openOverlay: () => {}, closeOverlay: () => {}, layout: () => ({}), nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
  readTextFile: async () => null, writeTextFile: async () => {}, exec: async () => ({ code: 0, stdout: "", stderr: "" }), window: () => ({ platform: "macos" }),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: Input }));
mock.module("../mods/tasks/inbox.js", () => ({
  items: () => [], ASKS: () => "/app/data/chat-asks", toAgent: () => {}, peekTerminal: () => {},
  reasonOf: (x: any) => x.why ?? "Waits", reqReason: () => "Asks a question", REASONS: {}, fit: (s: string) => s, tabOf: () => null,
}));
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { default: Tasks } = await import("../mods/tasks/main.js");
unhurried(Tasks);

let drawn: string[] = [];
const proto = Tasks.prototype as any, line = proto.line;
proto.line = function (this: any, id: string, ...a: any[]) { drawn.push(id); return line.call(this, id, ...a); };

const timers: { ms: number; f: any }[] = [];
let redraws = 0;
const cx: any = new Proxy({ spawn: () => {}, notify: () => { redraws++; }, timer: { every: (ms: number, f: any) => timers.push({ ms, f }), after: () => {} }, focus_handle: () => ({ focus: () => {}, is_focused: () => false }), sleep: async () => {} },
  { get: (t, k) => (t as any)[k] ?? (() => {}) });

// five spaces of 60 tasks: 2 working, 2 ready, 1 waiting on the person, 8 queued, 3 To do, 44 done (a third archived)
const automations = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, title: `Automation ${i + 1}`, space: "sp0" }));
const SPACES = 5, PER = 60;
// a fixed noon: after midnight, "done an hour ago" would not be done today
setSystemTime(new Date(2026, 5, 17, 12));
afterAll(() => { setSystemTime(); });
const now = Date.now(), ago = (m: number) => now - m * 60000;
const stateOf = (n: number) => n <= 2 || n === 5 ? "running" : n <= 4 ? "ready" : n <= 13 ? "queued" : n <= 16 ? "todo" : "done";
function world(withAutomations = false) {
  spacesList = []; terms = [];
  const projects: any = {}, lists: any[] = [];
  for (let i = 0; i < SPACES; i++) {
    const sp = "sp" + i, folder = "/dev/shop-" + i;
    spacesList.push({ id: sp, name: "shop-" + i, folder, machine: null, tabs: [] });
    projects["p" + i] = { title: "Project " + "ABCDE"[i], members: [sp] };
    const tasks = Array.from({ length: PER }, (_, k) => {
      const n = k + 1, state = stateOf(n), done = state === "done";
      if (state === "running") terms.push({ address: `w-${i}-${n}`, state: "live", status: n === 5 ? "blocked" : "working", labels: { "herdr.task": `p${i}#${n}` } });
      return { id: n, title: `Task ${n} of shop ${i}`, state, space: sp, agents: [], started: ago(600 + n), queued_at: n, position: state === "queued" ? n : undefined,
        ready_at: ago(500), needs_since: n === 5 ? ago(10) : undefined, attention: n === 5 ? "which layout?" : undefined,
        done_at: done ? ago(n % 2 ? 60 : 9000) : 0, archived: done && n % 3 === 0 ? ago(100) : undefined };
    });
    lists.push({ machine: null, folder, slug: "p" + i, prefix: "S" + i, name: "shop-" + i, slots: 3, automations: i || !withAutomations ? [] : automations, tasks });
  }
  return { lists, projects: JSON.stringify({ version: 1, projects }) };
}
const all = () => world().lists.flatMap((l) => l.tasks.map((x: any) => ({ ...x, key: `:${l.folder}#${x.id}` })));
// the rows one view shows of a status, whatever it cuts
const DONE = all().filter((x) => x.state === "done" && !x.archived).length, ARCHIVED = all().filter((x) => x.archived).length;

function panel(o: { group?: string; view?: string; scope?: string; filter?: string; q?: string; pinned?: boolean; archived?: boolean; shut?: string[]; automations?: boolean } = {}) {
  shown = { "tasks.view": o.view ?? "list", "tasks.scope": o.scope ?? "", "tasks.group": o.group ?? "you",
    "tasks.pinned": o.pinned ? all().filter((x) => x.id > 20).map((x) => x.key) : [] };
  const { lists, projects } = world(o.automations);
  const t: any = new Tasks();
  t.init({}, cx);
  t.lists = lists; t.ready = true; t.projectsText = projects; t.width = 360; t.height = 800;
  t.filter = o.filter ?? "all"; t.asked = o.filter ?? null; t.archivedOpen = Boolean(o.archived);
  t.shutKeys = new Set(o.shut ?? []); t.allDone = new Set();
  if (o.q) t.query.set_value(o.q);
  t.lastScope = o.scope ?? "";
  draw(t);
  return t;
}
function draw(t: any) { built.length = 0; drawn = []; t.render(cx); return drawn.length; }
const words = (e: any) => { const out: string[] = []; const walk = (x: any) => (typeof x === "string" ? out.push(x) : x?.kids?.forEach(walk)); walk(e); return out; };
const texts = () => built.flatMap((e: any) => e.kids.filter((k: any) => typeof k === "string"));
const click = (t: any, id: string) => { handler(byId(id)!, "on_click")!({}, cx); return draw(t); };
// (a waiting one's row under Waits on you is its Needs-you item's, keyed by its terminal)
const rowOf = (l: number, n: number) => drawn.some((id) => new RegExp(`/dev/shop-${l}#${n}$`).test(id));
const waiting = () => Array.from({ length: SPACES }, (_, l) => rowOf(l, 5) || drawn.some((id) => id.startsWith("need-") && id.includes(`w-${l}-5`))).every(Boolean);
// every task that needs the person, is ready or is working has its row (a waiting one's under Waits on you)
const nothingHidden = () => {
  for (let l = 0; l < SPACES; l++) for (const n of [1, 2, 3, 4]) expect(rowOf(l, n)).toBe(true);
  expect(waiting()).toBe(true);
};

beforeEach(() => { shown = {}; asked = {}; });

// rows at most, for 300 tasks: the waits (15) and working rows (10) always, a part's 30 (Done 5) after them
describe("a bounded number of rows in every view", () => {
  const views: [string, Parameters<typeof panel>[0], number][] = [
    ["the overview", { view: "overview" }, 15],
    ["For you", {}, 60],
    ["For you, one project", { scope: "p:p0" }, 15],
    ["by status", { group: "status" }, 90],
    ["by space", { group: "space" }, 100],
    ["search, For you", { q: "task" }, 225],
    ["search, by status", { group: "status", q: "task" }, 140],
    ["search, by space", { group: "space", q: "task" }, 240],
    ["search within Done", { filter: "done", q: "task" }, 100],
    ["the Ready chip", { filter: "ready" }, 25],
    ["the Working chip", { filter: "working" }, 25],
    ["the Queued chip", { filter: "queued" }, 45],
    ["the Done chip", { filter: "done" }, 45],
    ["pinned", { pinned: true }, 100],
    ["pinned, by status", { group: "status", pinned: true }, 100],
    ["Archived", { archived: true }, 45],
  ];
  for (const [name, o, most] of views) test(name, () => {
    panel(o);
    expect(drawn.length).toBeLessThanOrEqual(most);
    expect(drawn.length).toBeGreaterThan(0);
  });

  test("nothing that needs the person, is ready or works is cut", () => {
    for (const o of [{}, { group: "status" }, { group: "space" }, { q: "task" }, { group: "space", q: "task" }, { pinned: true }]) {
      panel(o);
      nothingHidden();
    }
  });

  test("a folded group builds no rows, and keeps its count", () => {
    panel({ group: "status" });
    const open = drawn.length;
    panel({ group: "status", shut: ["queued", "done"] });
    expect(open - drawn.length).toBe(30 + 5);
    expect(words(byId("head-done"))).toContain(String(DONE));
    expect(words(byId("head-queued"))).toContain(String(8 * SPACES));
  });

  test("headings and chips count every task, drawn or not", () => {
    panel({ group: "status", filter: "all" });
    expect(words(byId("head-done"))).toContain(String(DONE));
    panel({ filter: "done" });
    expect(words(byId("chip-more"))).toContain(String(DONE));
    panel({ archived: true });
    expect(texts()).toContain(String(ARCHIVED));
  });

  test("Show N more draws the next ones, a page at a time, to the end; then Show less", () => {
    const t = panel({ filter: "done" });
    expect(drawn.length).toBe(15 + 30); // Waits on you's, then a page
    expect(words(byId("more-filter-done"))).toEqual([`Show ${DONE - 30} more`]);
    let n = drawn.length;
    while (byId("more-filter-done")) n = click(t, "more-filter-done");
    expect(n).toBe(15 + DONE);
    expect(click(t, "less-filter-done")).toBe(15 + 30);
  });

  test("a group's Show N more opens its Done ones, then pages them", () => {
    const t = panel({ group: "status" });
    const before = drawn.length;
    expect(words(byId("more-done"))).toEqual([`Show ${DONE - 5} more`]);
    expect(click(t, "more-done")).toBe(before + 25);
    expect(words(byId("more-done"))).toEqual([`Show ${DONE - 30} more`]);
    expect(click(t, "more-done")).toBe(before + 55);
  });

  test("Next, Done today and Automations page too", () => {
    const t = panel({ automations: true });
    const before = drawn.length;
    expect(words(byId("more-next"))).toEqual(["Show 10 more"]);
    expect(click(t, "more-next")).toBe(before + 10);
    expect(words(byId("more-automations"))).toEqual(["Show 10 more"]);
    expect(click(t, "more-automations")).toBe(before + 20);
    const today = panel({ shut: ["project-done:"] });
    expect(byId("more-today")).toBeDefined();
    expect(click(today, "more-today")).toBeGreaterThan(before);
  });

  test("opened Done has Show less beside Show N more", () => {
    const t = panel({ group: "status" });
    const before = drawn.length;
    click(t, "more-done");
    expect(words(byId("less-done"))).toEqual(["Show less"]);
    expect(click(t, "less-done")).toBe(before);
  });

  test("all parts together are bounded, however many", () => {
    const t = panel({ group: "space", q: "task" });
    expect(drawn.length).toBeLessThanOrEqual(15 + 150 + 25);
    t.lists = [...t.lists, ...t.lists.map((l: any, i: number) => ({ ...l, folder: l.folder + "-2", slug: "q" + i, tasks: l.tasks.filter((x: any) => x.state === "done") }))];
    expect(draw(t)).toBeLessThanOrEqual(15 + 150 + 25);
  });

  test("the task just added shows, however far down its list", () => {
    const t = panel({ filter: "queued" });
    const last = t.lists[4];
    t.lists = t.lists.map((l: any) => ({ ...l, tasks: l.tasks.map((x: any) => (x.state === "done" && x.id > 40 ? { ...x, state: "queued", position: x.id, done_at: 0, archived: undefined } : x)) }));
    draw(t);
    expect(rowOf(4, 60)).toBe(false);
    t.added = { machine: null, folder: last.folder, ref: "S4-60" };
    draw(t);
    expect(rowOf(4, 60)).toBe(true);
  });

  test("the spaces' colours are asked once a render, not once a task", () => {
    const t = panel({ group: "status" });
    asked = {};
    draw(t);
    expect(asked["space.colors"]).toBe(1);
  });
});

describe("a render Herdr cut off", () => {
  const cut = (t: any) => { t.rendering = true; return draw(t); }; // what a stopped render leaves: no finally ran

  test("every view is followed by a leaner one that still shows what waits and works", () => {
    for (const o of [{}, { group: "status" }, { group: "space" }, { q: "task" }, { group: "space", q: "task" }, { filter: "done" }, { filter: "queued" }, { pinned: true }, { archived: true }]) {
      const t = panel(o);
      const full = drawn.length;
      const lean = cut(t);
      expect(lean).toBeLessThan(full);
      expect(lean).toBeLessThanOrEqual(15 + 10 + 48); // what's never cut, then the lean rows of all parts
    }
  });

  test("what was opened is not drawn again by itself after a cut", () => {
    const t = panel({ filter: "done" });
    const one = drawn.length;
    click(t, "more-filter-done");
    click(t, "more-filter-done");
    cut(t);
    t.leanUntil = 0;
    expect(draw(t)).toBe(one);
    expect(t.cuts).toBe(0); // and the next cut redraws by itself again
  });

  test("cut again, it draws fewer still; after a while, everything again", () => {
    const t = panel({ group: "space", q: "task" });
    const full = drawn.length;
    const once = cut(t), twice = cut(t);
    expect(twice).toBeLessThan(once);
    nothingHidden();
    expect(texts().some((x) => /more, shown in full again shortly$/.test(x))).toBe(true);
    t.leanUntil = 0;
    expect(draw(t)).toBe(full);
  });

  test("the panel redraws itself after one, without the person, and gives up after a few", () => {
    timers.length = 0;
    const t = panel();
    const tick = () => { redraws = 0; for (const x of timers) if (x.ms === 1000) x.f(cx); return redraws; };
    expect(tick()).toBe(0);
    t.rendering = true;
    expect(tick()).toBe(1);
    for (let i = 0; i < 4; i++) cut(t);
    t.rendering = true;
    expect(tick()).toBe(0);
  });
});
