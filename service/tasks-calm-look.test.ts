// Calm look in the Tasks panel (SF-185): the waits row's two counts, whose each waiting row is, and no colour but for what
// waits on the person. With the switch off the panel draws as before (its other tests). No window runs here.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { unhurried } from "../test/limit";

let calm = true;
let dark = true;
let terms: any[] = [];
let needs: any[] = [];
let shown: Record<string, any> = {};
class Input { static new() { return new Input(); } on() {} value() { return ""; } set_value() {} focus() {} release() {} }
mock.module("herdr", () => fakeHerdr({
  agents: () => [], panes: () => [], terminals: () => terms, spaces: () => [], machines: () => [], props: () => undefined,
  appHome: () => "/app", home: () => "/h", theme: () => new Proxy({}, { get: (_t, k) => String(k) }), settings: () => ({ dark }),
  shared: (k: string) => (k === "tasks.group" ? "you" : k === "addons.off" ? [] : shown[k]), setShared: (k: string, v: any) => { shown[k] = v; },
  run: () => {}, openOverlay: () => {}, closeOverlay: () => {}, layout: () => ({}), layoutOptions: () => ({ calm_look: calm }),
  nextCommand: () => new Promise(() => {}), watchFolder: () => {}, readTextFile: async () => null, writeTextFile: async () => {},
  exec: async () => ({ code: 0, stdout: "{}", stderr: "" }),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: Input }));
mock.module("../mods/tasks/inbox.js", () => ({
  items: () => needs, ASKS: () => "/app/data/chat-asks", toAgent: () => {}, peekTerminal: () => {},
  reasonOf: (x: any) => x.why ?? "Waits", reqReason: () => "Asks a question", REASONS: {}, fit: (s: string) => s, tabOf: () => null,
}));
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { default: Tasks } = await import("../mods/tasks/main.js");
unhurried(Tasks);
const { countBadge }: any = await import("../mods/tasks/ui.js"); // plain JS: its null default would type the colours away

const cx: any = new Proxy({ spawn: () => {}, timer: { every: () => {}, after: () => {} }, focus_handle: () => ({ focus: () => {} }), sleep: async () => {} },
  { get: (t, k) => (t as any)[k] ?? (() => {}) });
const projects = JSON.stringify({ version: 1, projects: { a: { title: "Project A", members: ["sp1"] } } });
const task = (id: number, title: string, state: string, over: any = {}) => ({ id, title, state, space: "sp1", agents: [], ...over });
const lists = () => [{ machine: null, folder: "/dev/shop-site", slug: "a", prefix: "SHOP", name: "shop-site", slots: 2, automations: [], tasks: [
  task(1, "Which card layout?", "running", { needs_since: 1000, attention: "which layout?" }),
  task(2, "Search page is ready", "ready", { ready_at: 2000, first_ready_at: 2000, goal: "Checkout" }),
  task(3, "Gift card form", "running", { started: 1000 }),
] }];
const session = (address: string, key: string, over: any = {}) => ({ address, state: "live", status: "working", labels: { "herdr.task": key }, ...over });

function panel(open = true) {
  const t: any = new Tasks();
  t.init({}, cx);
  t.lists = lists(); t.ready = true; t.projectsText = projects; t.width = 360;
  if (!open) t.waitsClosed.add("");
  built.length = 0;
  t.render(cx);
  return t;
}
const words = (e: any) => { const out: string[] = []; const walk = (x: any) => (typeof x === "string" ? out.push(x) : x?.kids?.forEach(walk)); walk(e); return out; };
const used = (e: any, name: string) => { const out: any[] = []; const walk = (x: any) => { if (!x?.calls) return; out.push(...x.calls.filter(([n]: any) => n === name).map(([, a]: any) => a[0])); x.kids.forEach(walk); }; walk(e); return out; };
const row = (ref: string) => built.findLast((e: any) => e.calls.some(([n, a]: any) => n === "id" && /^(need|task)-/.test(a[0])) && words(e).includes(ref));

beforeEach(() => {
  calm = true; dark = true; needs = []; shown = { "tasks.view": "list" };
  terms = [session("t1", "a#1", { name: "card layout", status: "blocked" }), session("t2", "a#2", { name: "shop-2-search", status: "idle" }), session("t3", "a#3")];
});

describe("Calm look: how much waits, in two counts", () => {
  test("a red count for what is to answer, a green one for ready work, and no one sum or red mark", () => {
    panel(false);
    const bar = byId("task-waits")!;
    expect(words(bar).filter((w) => w !== "Waits on you" && !w.startsWith("·"))).toEqual(["1", "1"]);
    expect(used(bar, "bg")).toEqual(["#ff7a7e", "#3dd68c"]);
    expect(used(bar, "src").some((s) => s.includes("waits-on-you"))).toBe(false);
    expect(used(bar, "accessibility_label")[0]).toStartWith("Waits on you: 1 to answer, 1 ready");
    dark = false;
    panel(false);
    expect(used(byId("task-waits"), "bg")).toEqual(["#b8292f", "#17693f"]);
  });

  test("off: the mark and the one number, as before", () => {
    calm = false;
    panel(false);
    const bar = byId("task-waits")!;
    expect(words(bar).filter((w) => w !== "Waits on you" && !w.startsWith("·"))).toEqual(["2"]);
    expect(used(bar, "src").some((s) => s.includes("waits-on-you"))).toBe(true);
  });

  test("the badge: two ovals apart, not one split in the middle; one alone stays one", () => {
    const colours = { red: "R", green: "G" };
    expect(used(countBadge(4, 1, "line", colours), "bg")).toEqual(["R", "G"]);
    expect(words(countBadge(4, 1, "line", colours))).toEqual(["4", "1"]);
    expect(used(countBadge(0, 12, "line", colours), "bg")).toEqual(["G"]);
    expect(used(countBadge(4, 1, "line"), "bg")).toContain("line");
    expect(words(countBadge(0, 12, "line", { ...colours, whole: true }))).toEqual(["12"]);
    expect(words(countBadge(0, 12, "line", colours))).toEqual(["9+"]);
  });
});

describe("Calm look: whose a waiting row is", () => {
  test("role, what it is on and the space on one line; the state word on the next, off the row's end", () => {
    panel();
    const said = words(row("SHOP-1"));
    expect(said).toContain("· Worker");
    expect(said).toContain("· card layout");
    expect(said).toContain("· shop-site");
    const state = said.findIndex((w) => /^(question|terminal|stalled|reply)/.test(w));
    expect(state).toBeGreaterThan(said.indexOf("· shop-site"));
    const part = (key: string) => built.findLast((e: any) => e.calls.some(([n, a]: any) => n === "id" && a[0].endsWith(`#1-${key}`) || n === "id" && a[0].endsWith(`:1-${key}`)));
    const shrink = (key: string) => used(part(key), "flex_shrink")[0];
    expect(used(part("role"), "flex_none").length).toBe(1);
    expect(shrink("on")).toBeLessThan(shrink("where"));
  });

  test("a session named for its task says no name twice; with no session there is no role", () => {
    panel();
    expect(words(row("SHOP-2"))).toContain("· Worker");
    expect(words(row("SHOP-2")).join(" ")).not.toContain("shop-2-search");
    terms = [];
    panel();
    expect(words(row("SHOP-2")).join(" ")).not.toContain("Worker");
    expect(words(row("SHOP-2"))).toContain("· shop-site");
  });

  test("a name with a # in it stays; a worker with no name of its own says only its role", () => {
    terms = [session("t1", "a#1", { name: "Fix PR #12", status: "blocked" })];
    panel();
    expect(words(row("SHOP-1"))).toContain("· Fix PR #12");
    terms = [session("t1", "a#1", { status: "blocked" })];
    panel();
    expect(words(row("SHOP-1"))).toContain("· Worker");
    expect(words(row("SHOP-1")).join(" ")).not.toContain("a#1");
  });

  test("an Assistant's question: its role and space, once", () => {
    terms = [{ address: "as", state: "live", status: "blocked", labels: { "herdr.role": "coordinator" }, program: { name: "Claude Code" } }];
    needs = [{ key: "blocked:as", kind: "blocked", terminal: "as", name: "shop-site", at: 1000 }];
    panel();
    const said = words(byId("need-blocked:as"));
    expect(said).toContain("Assistant");
    expect(said.filter((w) => w.includes("shop-site"))).toHaveLength(1);
  });

  test("the goal's label is not on the row; off, it is", () => {
    panel();
    expect(words(row("SHOP-2"))).not.toContain("Checkout");
    calm = false;
    panel();
    expect(words(row("SHOP-2"))).toContain("Checkout");
  });

  test("off: rows say no role", () => {
    calm = false;
    panel();
    expect(words(row("SHOP-1")).join(" ")).not.toContain("Worker");
  });
});

describe("Calm look: colour only for what waits on the person", () => {
  test("a queued task behind one that waits, and the overview's project lines: the two colours or grey", () => {
    const rows = lists();
    rows[0].tasks.push(task(4, "Balance check", "queued", { position: 1, after: [1] }));
    for (const view of ["list", "overview"]) {
      shown = { "tasks.view": view };
      const t: any = new Tasks();
      t.init({}, cx);
      t.lists = rows; t.ready = true; t.projectsText = projects; t.width = 360;
      built.length = 0;
      t.render(cx);
      const colours = [...used(byId("tasks"), "text_color"), ...used(byId("tasks"), "bg")];
      for (const other of ["#f5b544", "#e2a336", "#ff6369", "#e5484d", "#3dd68c80", "#30a46c", "accent"]) expect(colours).not.toContain(other);
    }
  });

  test("ready has a green dot, a question a red one, work is grey; no amber anywhere", () => {
    panel();
    const colours = [...used(byId("tasks"), "text_color"), ...used(byId("tasks"), "bg")];
    for (const amber of ["#f5b544", "#e2a336", "#ff6369", "#30a46c"]) expect(colours).not.toContain(amber);
    expect(used(row("SHOP-2"), "text_color")).toContain("#3dd68c");
    expect(used(row("SHOP-1"), "text_color")).toContain("#ff7a7e");
  });
});
