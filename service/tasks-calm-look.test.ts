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
let listFile: string | null = null; // what reading a task list file gives
let shown: Record<string, any> = {};
class Input { static new() { return new Input(); } on() {} value() { return ""; } set_value() {} focus() {} release() {} }
mock.module("herdr", () => fakeHerdr({
  agents: () => [], panes: () => [], terminals: () => terms, spaces: () => [], machines: () => [], props: () => undefined,
  appHome: () => "/app", home: () => "/h", theme: () => new Proxy({}, { get: (_t, k) => String(k) }), settings: () => ({ dark }),
  shared: (k: string) => (k === "tasks.group" ? "you" : k === "addons.off" ? [] : shown[k]), setShared: (k: string, v: any) => { shown[k] = v; },
  run: () => {}, openOverlay: () => {}, closeOverlay: () => {}, layout: () => ({}), layoutOptions: () => ({ calm_look: calm }),
  nextCommand: () => new Promise(() => {}), watchFolder: () => {}, readTextFile: async () => listFile, writeTextFile: async () => {},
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
const { countBadge, calmAmber }: any = await import("../mods/tasks/ui.js"); // plain JS: its null default would type the colours away
const { taskDot }: any = await import("../mods/tasks/dot.js");
const { default: Jump } = await import("../mods/jump/main.js");
const { PanelHost } = await import("../mods/chat/panel.js");
const { TONES } = await import("../core/session-state.js");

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

// SF-208: red and green wait for the person, amber works, grey rests; and each state its own mark
const AMBER = { dark: "#d9a445", light: "#a87616" };
const src = (e: any) => used(e, "src")[0];

describe("Calm look: working is amber, queued is three dots", () => {
  test("a working task: a pie by how far it is, the pulse line with no number; in the list and in Jump the same", () => {
    for (const pct of [0, 30, 80]) {
      const e = taskDot("working", { pct });
      expect([src(e), used(e, "text_color")]).toEqual([`mods/tasks/pie/${Math.max(5, pct)}.svg`, [AMBER.dark]]);
    }
    expect([src(taskDot("working")), used(taskDot("working"), "text_color")]).toEqual(["mods/tasks/v5/working.svg", [AMBER.dark]]);
    expect(used(row("SHOP-3") ?? (panel(), row("SHOP-3")), "text_color")).toContain(AMBER.dark);
    expect(used((Jump.prototype as any).mark({ kind: "task", status: "working", pct: 30 }, {}), "text_color")).toEqual([AMBER.dark]);
  });

  test("queued, blocked, scheduled, to do and paused are grey and no two alike; off, queued keeps its clock", () => {
    const marks = ["queued", "blocked", "scheduled", "todo", "off"].map((s) => taskDot(s));
    expect(marks.map(src)).toEqual(["waiting", "v5/blocked", "scheduled", "circle", "off"].map((n) => `mods/tasks/${n}.svg`));
    expect(marks.flatMap((e) => used(e, "text_color"))).toEqual(Array(5).fill("dim"));
    calm = false;
    expect(src(taskDot("queued"))).toBe("mods/tasks/queued.svg");
    expect(src(taskDot("working"))).toBe("mods/tasks/pie/50.svg");
    expect(used(taskDot("working"), "text_color")).toEqual(["#f5b544"]);
  });

  test("the same queued mark in the list, the project view and Jump; behind another task, blocked", () => {
    const rows = lists();
    rows[0].tasks.push(task(4, "Balance check", "queued", { position: 1 }), task(5, "Receipt page", "queued", { position: 2, after: [1] }));
    const marks = (view: object) => {
      shown = view as any;
      const t: any = new Tasks();
      t.init({}, cx);
      t.lists = rows; t.ready = true; t.projectsText = projects; t.width = 360;
      built.length = 0;
      t.render(cx);
      return built.flatMap((e: any) => e.calls.filter(([n]: any) => n === "id" ).map(([, a]: any) => [a[0], e]))
        .filter(([id]) => /^(task|next)-.*#[45]$/.test(id)).map(([, e]: any) => used(e, "src").filter((s: string) => /waiting|blocked|queued/.test(s)));
    };
    const want = [["mods/tasks/waiting.svg"], ["mods/tasks/v5/blocked.svg"]];
    expect(marks({ "tasks.view": "list" })).toEqual(want);
    expect(marks({ "tasks.view": "list", "tasks.project": "a" })).toEqual(want);
    const jump = (held: boolean) => src((Jump.prototype as any).mark({ kind: "task", status: "queued", held }, {}));
    expect([jump(false), jump(true)]).toEqual(want.map((w) => w[0]));
  });

  test("a project's ring: amber while anything runs, closed when full; nothing running, grey", () => {
    const layers = (ring: object) => Tasks.prototype.ringLayers.call(null, ring, { border: "border", dim: "dim" }).map((e: any) => [src(e).split("/").pop(), used(e, "text_color")[0]]);
    expect(layers({ step: 0, tone: "none", taken: 0 })).toEqual([["track.svg", "border"]]);
    expect(layers({ step: 50, tone: "green", taken: 1 })).toEqual([["track.svg", "border"], ["50.svg", AMBER.dark]]);
    expect(layers({ step: 100, tone: "amber", taken: 2 })).toEqual([["track.svg", "border"], ["100.svg", AMBER.dark]]);
    expect(layers({ step: 0, tone: "unknown", taken: 1 })).toEqual([["unknown.svg", AMBER.dark]]);
    expect(layers({ step: 0, tone: "unknown", taken: 0 })).toEqual([["unknown.svg", "dim"]]);
  });

  test("the amber is at least 3 : 1 on the window's surfaces in both themes, and no red", () => {
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const lum = (h: string) => rgb(h).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    const hue = (h: string) => { const [r, g, b] = rgb(h), max = Math.max(r, g, b), d = max - Math.min(r, g, b); return ((max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d) * 60 + 360) % 360; };
    for (const [theme, surfaces] of [["dark", ["#17191d", "#2c2e31", "#3a3c40"]], ["light", ["#ffffff", "#f6f6f6", "#e8e8ea"]]] as const) {
      dark = theme === "dark";
      expect(calmAmber()).toBe(AMBER[theme]);
      for (const bg of surfaces) expect(ratio(calmAmber(), bg)).toBeGreaterThanOrEqual(3);
      const apart = Math.abs(hue(calmAmber()) - hue(TONES.red[theme]));
      expect(Math.min(apart, 360 - apart)).toBeGreaterThanOrEqual(30);
    }
  });

  test("Jump's items and the task dialog's head know a task queued behind another", async () => {
    const list = { machine: null, folder: "/dev/shop-site", slug: "a", prefix: "SHOP", name: "shop-site", tasks: [task(1, "Receipt email", "queued"), task(2, "Refund screen", "queued", { after: [1] })] };
    const jump: any = Object.create(Jump.prototype);
    jump.lists = new Map([["", [list]]]); jump.arts = new Map(); jump.repos = new Map(); jump.more = new Set();
    const marks = jump.build("").filter((r: any) => r.kind === "task").map((r: any) => [r.ref, src(jump.mark(r, {}))]);
    expect(marks).toEqual([["SHOP-1", "mods/tasks/waiting.svg"], ["SHOP-2", "mods/tasks/v5/blocked.svg"]]);
    listFile = JSON.stringify(list);
    const head = async (id: number) => {
      const h: any = Object.create((PanelHost as any).prototype);
      h.cur = { key: { slug: "a", id } }; h.taskOf = () => null;
      await h.loadTask(null, cx);
      return src(h.dot(null, null, null));
    };
    expect([await head(1), await head(2)]).toEqual(["mods/tasks/waiting.svg", "mods/tasks/v5/blocked.svg"]);
    listFile = null;
  });

  test("merging is Skepr's own work: amber, not green; off, green", () => {
    expect(used(taskDot("merging"), "text_color")).toEqual([AMBER.dark]);
    calm = false;
    expect(used(taskDot("merging"), "text_color")).toEqual(["#3dd68c"]);
  });
});
