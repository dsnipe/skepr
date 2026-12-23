// The ring fold between the Tasks panel's two views (SF-88): its timetable, and when it runs and when it doesn't. Drawn
// with stand-ins for gpui and herdr, its timers run by hand; no window runs here.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, dispatch, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { FOLD, foldIn, foldPolicy, ringPolicy, rowRings, shortLabels, stripCells, stripRings } from "../mods/tasks/core/project-view.js";
import { unhurried } from "../test/limit";

let shown: Record<string, any> = {};
let reduce = "0";
let scrolled = 0;
let stripX = 0;
class Input { text = ""; static new() { return new Input(); } on() {} value() { return this.text; } set_value(v: string) { this.text = v; } focus() {} release() {} }
mock.module("herdr", () => fakeHerdr({
  agents: () => [], panes: () => [], terminals: () => [], spaces: () => [], machines: () => [], props: () => undefined,
  appHome: () => "/app", home: () => "/h", theme: () => new Proxy({}, { get: () => "#000" }), settings: () => ({}),
  shared: (k: string) => (k === "addons.off" ? [] : shown[k]), setShared: (k: string, v: any) => { shown[k] = v; },
  run: () => {}, openOverlay: () => {}, closeOverlay: () => {}, layout: () => ({}), window: () => ({ platform: "macos" }),
  nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
  readTextFile: async () => null, writeTextFile: async () => {},
  exec: async (cmd: string) => ({ code: 0, stdout: cmd === "defaults" ? reduce + "\n" : "", stderr: "" }),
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

const spawned: ((cx: any) => Promise<unknown>)[] = [];
let timers: { ms: number; f: (cx: any) => void }[] = [];
const cx: any = new Proxy({ spawn: (f: any) => spawned.push(f), timer: { every: () => {}, after: (ms: number, f: any) => timers.push({ ms, f }) },
  focus_handle: () => ({ focus: () => {} }), sleep: async () => {} }, { get: (t, k) => (t as any)[k] ?? (() => {}) });
const flush = async () => { while (spawned.length) await spawned.shift()!(cx); };
const call = (e: any, name: string) => e.calls.filter(([n]: any) => n === name).map(([, a]: any) => a[0]);
const byId = (id: string) => built.findLast((e: any) => call(e, "id").some((x: string) => x === id));
const starting = (id: string) => built.findLast((e: any) => call(e, "id").some((x: string) => x.startsWith(id)));
const draw = (t: any) => { built.length = 0; t.render(cx); };
const run = (ms: number) => { const due = timers.filter((x) => x.ms === ms); timers = timers.filter((x) => x.ms !== ms); for (const x of due) x.f(cx); };
const click = (t: any, id: string) => { const e = byId(id); expect(e, id).toBeTruthy(); dispatch(e, "on_click", cx); draw(t); };
const [GO, END] = [20, 20 + FOLD.ms + 30];
const rings = () => built.filter((e: any) => call(e, "id").some((x: string) => x.startsWith("fold-ring-")));
const place = (e: any) => ["left", "top", "w", "h"].map((n) => call(e, n)[0]);

const task = (id: number, title: string, state: string) => ({ id, title, state, agents: [], ...(state === "running" ? { started: Date.now() - 60000 } : {}), position: id });
const list = (slug: string) => ({ machine: null, folder: `/w/${slug}`, slug, prefix: slug.toUpperCase(), name: slug, slots: 2, automations: [],
  tasks: [task(1, `${slug} one`, "running"), task(2, `${slug} two`, "queued")] });

async function panel() {
  const t: any = new Tasks();
  t.init({}, cx);
  t.lists = [list("shop"), list("blog")];
  t.ready = true;
  t.width = 362;
  t.scroll = { offset: () => ({ x: 0, y: scrolled }), scroll_to_item: () => {} };
  t.stripScroll = { offset: () => ({ x: stripX, y: 0 }) };
  spawned.length = 0; // init's watchers never end with these stand-ins
  t.readMotion(cx);
  await flush();
  timers = [];
  draw(t);
  draw(t);
  return t;
}
beforeEach(() => { shown = {}; reduce = "0"; scrolled = 0; stripX = 0; timers = []; spawned.length = 0; });

describe("the fold's timetable (MOTION.md, at three quarters of its times)", () => {
  test("rings 0-180; the list's words 74-180 rising 6; the projects' 64-170 falling 4", () => {
    expect(ringPolicy.duration).toBe(180);
    expect(foldPolicy("list")).toEqual({ duration: 106, delay: 74, easing: "ease-out" });
    expect(foldPolicy("overview")).toEqual({ duration: 106, delay: 64, easing: "ease-out" });
    for (const [view, from, to, dy] of [["list", 74, 180, 6], ["overview", 64, 170, -4]] as const) {
      expect(foldIn(view, 0)).toEqual({ opacity: 0, dy });
      expect(foldIn(view, from)).toEqual({ opacity: 0, dy });
      const mid = foldIn(view, from + 53);
      expect(mid.opacity).toBeGreaterThan(0.5); // ease-out: more than half by half time
      expect(mid.opacity).toBeLessThan(1);
      expect(mid.dy).toBeCloseTo(dy * (1 - mid.opacity));
      expect(foldIn(view, to)).toEqual({ opacity: 1, dy: 0 });
    }
  });

  test("a ring's places: the strip's cells are equal, the ring before its name; rows 60 apart; both under the requests", () => {
    const { scrolls, cells } = stripCells(360, 17, ["SF", "blog"]);
    expect(scrolls).toBe(false);
    expect(cells.map((c: any) => c.w)).toEqual([171, 171]);
    const at = stripRings(cells, 17, 0);
    expect(at[0]).toEqual({ x: 8 + cells[0].pad, y: 99 + 26.5 - 8.5, s: 17 });
    expect(at[1].x).toBe(8 + 171 + 2 + cells[1].pad);
    expect(stripRings(cells, 17, 100, 30)[0]).toEqual({ x: at[0].x - 30, y: at[0].y + 100, s: 17 });
    expect(rowRings(2, 25, 100)).toEqual([{ x: 14, y: 99 + 100 + 6 + 17, s: 25 }, { x: 14, y: 99 + 100 + 6 + 60 + 17, s: 25 }]);
    const many = stripCells(360, 17, Array.from({ length: 9 }, (_, i) => `Project ${i}`));
    expect(many.scrolls).toBe(true);
    expect(many.cells[0].w).toBeGreaterThan(16 + 17 + 6 + 9 * 7.5);
  });
});

describe("when the fold runs", () => {
  test("Next: the rings start where the rows had them, then take the strip's places; then nothing is left", async () => {
    const t = await panel();
    click(t, "task-next-line");
    expect(shown["tasks.view"]).toBe("list");
    let moving = rings();
    expect(moving.map(place)).toEqual(rowRings(2, 25, 0).map((r) => [r.x, r.y, r.s, r.s]));
    for (const p of ["left", "top", "width", "height"]) expect(call(moving[0], "transition")).toContain(p);
    const words = () => [starting("task-body-"), starting("task-strip-in-")];
    for (const e of words()) { expect(call(e, "opacity")).toEqual([0]); expect(call(e, "top")).toEqual([6]); }
    // the real rings are hidden meanwhile
    expect(built.some((e: any) => call(e, "opacity")[0] === 0 && call(e, "size")[0] === 17)).toBe(true);
    run(GO);
    draw(t);
    moving = rings();
    expect(moving.map(place)).toEqual(stripRings(stripCells(360, 17, ["shop", "blog"]).cells, 17, 0).map((r: any) => [r.x, r.y, 17, 17]));
    for (const e of words()) { expect(call(e, "opacity")).toEqual([1]); expect(call(e, "top")).toEqual([0]); }
    run(END);
    draw(t);
    expect(rings()).toEqual([]);
    expect(starting("task-fold-")).toBeUndefined();
    expect(call(starting("task-body-"), "opacity")).toEqual([]);
  });

  test("back by layers, by a project row and by Esc; the rows' words fall 4 in", async () => {
    shown["tasks.view"] = "list";
    const t = await panel();
    click(t, "task-view-overview");
    expect(rings().length).toBe(2);
    expect(call(starting("task-body-"), "top")).toEqual([-4]);
    run(END);
    draw(t);
    click(t, call(starting("line-"), "id")[0]);
    expect(rings().length).toBe(2);
    run(END);
    draw(t);
    byId("tasks").calls.find(([n]: any) => n === "on_key_down")[1][0]({ keystroke: "escape" }, new Proxy({}, { get: () => () => {} }));
    draw(t);
    expect(shown["tasks.view"]).toBe("overview");
    expect(rings().length).toBe(2);
  });

  test("not for a project picked inside the list, a refresh, the requests, or another window's switch", async () => {
    shown["tasks.view"] = "list";
    const t = await panel();
    click(t, call(built.find((e: any) => call(e, "id").some((x: string) => x.startsWith("ring-"))), "id")[0]);
    expect(rings()).toEqual([]);
    const waiting = list("shop");
    (waiting.tasks as any[]).push({ id: 3, title: "shop three", state: "ready", ready_at: 1000, agents: [] });
    t.lists = [waiting, list("blog"), list("docs")];
    draw(t);
    click(t, "task-waits");
    expect(rings()).toEqual([]);
    draw(t);
    expect(rings()).toEqual([]);
    shown["tasks.view"] = "overview"; shown["tasks.scope"] = "";
    draw(t);
    expect(rings()).toEqual([]);
  });

  test("Reduce motion settles at once", async () => {
    reduce = "1";
    const t = await panel();
    click(t, "task-next-line");
    expect(rings()).toEqual([]);
    expect(timers.filter((x) => x.ms === GO)).toEqual([]);
  });

  test("a scrolled list skips it", async () => {
    shown["tasks.view"] = "list";
    const t = await panel();
    scrolled = 40;
    const was = t.scroll;
    click(t, "task-view-overview");
    expect(rings()).toEqual([]);
    expect(t.scroll).not.toBe(was); // a fresh handle: the incoming view starts at its top
  });

  test("a change during a fold settles; its stale timers do nothing", async () => {
    const t = await panel();
    click(t, "task-next-line");
    click(t, "task-view-overview");
    expect(rings()).toEqual([]);
    run(GO); run(END);
    draw(t);
    expect(rings()).toEqual([]);
  });

  test("a strip scrolled sideways: the rings leave from where they were on screen", async () => {
    shown["tasks.view"] = "list";
    const t = await panel();
    t.lists = Array.from({ length: 9 }, (_, i) => list(`project${i}`));
    stripX = 30;
    draw(t);
    draw(t);
    click(t, "task-view-overview");
    const names = Array.from({ length: 9 }, (_, i) => `project${i}`);
    const cells = stripCells(360, 17, [...shortLabels(names.map((n) => ({ key: n, label: n, prefix: n.toUpperCase() })), true).values()]);
    expect(cells.scrolls).toBe(true);
    expect(place(rings()[0])[0]).toBe(stripRings(cells.cells, 17, 0, 30)[0].x);
  });

  test("the requests' height known only after the first frame still aims the rings under them", async () => {
    const t = await panel();
    const ready = list("shop");
    (ready.tasks as any[]).push({ id: 3, title: "shop three", state: "ready", ready_at: 1000, agents: [] });
    t.lists = [ready, list("blog")];
    shown["tasks.view"] = "list";
    shown["tasks.scope"] = "p:blog"; // nothing waits there: no requests
    draw(t);
    draw(t);
    click(t, "task-view-overview"); // every project again: its requests come back
    const box = byId("task-requests-box");
    box.calls.find(([n]: any) => n === "on_size_change")[1][0]({ width: 360, height: 80 }, cx);
    draw(t);
    run(GO);
    draw(t);
    expect(rings().map((e: any) => call(e, "top")[0])).toEqual(rowRings(2, 25, 80).map((r) => r.y));
  });

  test("leaving a search: the rings start at the strip's place, the requests being under the field then", async () => {
    const t = await panel();
    const ready = list("shop");
    (ready.tasks as any[]).push({ id: 3, title: "shop three", state: "ready", ready_at: 1000, agents: [] });
    t.lists = [ready, list("blog")];
    shown["tasks.view"] = "list";
    t.searchOpen = true;
    draw(t);
    byId("task-requests-box").calls.find(([n]: any) => n === "on_size_change")[1][0]({ width: 360, height: 80 }, cx);
    draw(t);
    draw(t);
    click(t, "task-view-overview");
    expect(rings().map((e: any) => call(e, "top")[0])).toEqual(stripRings(stripCells(360, 17, ["shop", "blog"]).cells, 17, 0).map((r: any) => r.y));
  });

});
