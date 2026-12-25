// Calm look (SF-180), a switch in Settings › Look: an option of the window's layout (lib/look.js). What the mods draw
// themselves with it on and off: the tab bar's line, the pane header (the chip, the branch, what waits), the message box's edge. The panels' own frames are in their
// render tests, the layouts in test/test_calm_look.py, how the web app hears of it (lib/bridge.js) in local.test.ts.
// No window runs here: gpui and herdr are stand-ins.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, handler, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

let options: unknown = {};
let given: any = { pane: "p1", terminal: "t1" };
let ran: any[] = [], opened: any[] = [], shownLayout: any = {};
let panes: any[] = [], spaces: any[] = [], terminals: any[] = [], agents: any[] = [], slots: any, kept: Record<string, unknown> = {};
mock.module("herdr", () => fakeHerdr({
  home: () => "/h", appHome: () => "/app", exec: async () => ({ code: 1, stdout: "", stderr: "" }), readTextFile: async () => null,
  shared: (k: string) => (k === "coordinator.slots" ? slots : kept[k]), setShared: () => {}, layoutOptions: () => options, layout: () => shownLayout, settings: () => ({}), machines: () => [], agents: () => agents, focused: () => null,
  theme: () => new Proxy({}, { get: (_t, k) => String(k) }), window: () => ({ platform: "macos" }), props: () => given,
  panes: () => panes, spaces: () => spaces, terminals: () => terminals, run: (...a: unknown[]) => { ran.push(a); }, keys: () => [], openOverlay: (s: unknown) => { opened.push(s); }, closeOverlay: () => {}, nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());

const { calm } = await import("../lib/look.js");
const { default: Pane } = await import("../mods/pane-chat/main.js");
const { default: Chat } = await import("../mods/chat/main.js");
const { default: Tabs } = await import("../mods/tabs-tasks/main.js");
const { default: Menu } = await import("../mods/menu-tasks/main.js");
const { lookOf } = await import("./compat.ts");
const ON = { calm_look: true }, OFF = { calm_look: false };
const cx: any = new Proxy({ sleep: (ms: number) => Bun.sleep(ms), spawn: () => {}, timer: { every: () => {}, after: () => {} } }, { get: (t, k) => (t as any)[k] ?? (() => {}) });
const said = (e: any, name: string) => e.calls.filter(([n]: [string]) => n === name).map(([, a]: [string, unknown[]]) => a[0]);

beforeEach(() => { options = {}; kept = {}; agents = []; built.length = 0; ran = []; opened = []; });

test("on only when the shown layout has the option and it is on", () => {
  for (const [given, want] of [[ON, true], [OFF, false], [{}, false], [undefined, false], [{ calm_look: "yes" }, false]] as const) {
    options = given;
    expect(calm()).toBe(want);
  }
});

test("the web's look: every switch on unless set off, Calm look off unless set on", () => {
  expect(lookOf(() => undefined)).toMatchObject({ tabs: true, red: true, calm: false });
  expect(lookOf((k) => k === "look.calm").calm).toBe(true);
});

test("the tab bar has a line under it, but not with Calm look on", () => {
  const line = () => { built.length = 0; const v: any = new (Tabs as any)(); v.panels = {}; v.width = 900; v.syncPanel = () => {}; v.widths = { sync() {} }; v.draw(cx); return said(byId("tabs-bar"), "border_b"); };
  expect(line()).toEqual([1]);
  options = ON;
  expect(line()).toEqual([]);
});

const terminal = (more = {}) => ({ pane: "p1", terminal: "t1", tab: "tb1", cwd: "/dev/shop-site", branch: "main", title: "npm", program: null, focused: true, zoomed: false, ...more });
const header = (hovered: boolean, width = 600, more = {}) => { built.length = 0; const v: any = new (Pane as any)(); v.width = width; v.hovered = hovered; Object.assign(v, more); v.draw(cx); return v; };
const has = (e: any, name: string) => e.calls.some(([n]: [string]) => n === name);

describe("the pane with the keyboard: its name in a grey chip (SF-182)", () => {
  const second = (more = {}) => terminal({ pane: "p2", terminal: "t2", title: "vim", focused: false, ...more });
  const name = (hovered = false) => { header(hovered); return byId("pane-name-p1"); };
  beforeEach(() => { terminals = []; slots = undefined; spaces = []; panes = [terminal(), second()]; options = ON; });

  test("the active pane has it, another pane has none and is a little quieter", () => {
    let e = name();
    expect([e.kids, said(e, "bg"), said(e, "text_color")]).toEqual([["npm"], ["foreground2c"], ["foreground"]]);
    panes = [terminal({ focused: false }), second({ focused: true })];
    e = name();
    expect([e.kids, said(e, "bg"), said(e, "text_color")]).toEqual([["npm"], [], ["foregroundc0"]]);
  });
  test("no word moves when the keyboard goes to another pane", () => {
    const box = () => name().calls.filter(([n]: [string]) => !["bg", "text_color", "child", "on_hover"].includes(n));
    const active = box();
    panes = [terminal({ focused: false }), second({ focused: true })];
    expect(box()).toEqual(active);
  });
  test("no chip when there is nothing to tell apart: the tab's only pane, a pane zoomed over the others", () => {
    for (const ps of [[terminal()], [terminal(), second({ tab: "tb2" })], [terminal({ zoomed: true }), second()]]) {
      panes = ps;
      const e = name();
      expect([said(e, "bg"), said(e, "text_color")]).toEqual([[], ["foreground"]]);
    }
  });
  test("what waits on the person: a red dot and the word on the right, after the gap, never filled", () => {
    panes = [terminal({ status: "blocked" }), second()];
    name();
    const e = byId("pane-state-p1"), row = byId("pane-head-p1").kids;
    expect([has(e, "bg"), said(e, "text_color"), e.kids[1], said(e.kids[0], "bg")]).toEqual([false, ["foreground"], "Needs you", ["#ff7a7e"]]);
    const gap = row.findIndex((k: any) => has(k, "flex_1"));
    expect(row.indexOf(byId("pane-name-p1"))).toBeLessThan(gap);
    expect(row.indexOf(e)).toBeGreaterThan(gap);
  });
  test("no colour but for what waits: grey while it works, the program's icon only under the pointer", () => {
    panes = [terminal({ status: "working", program: { name: "Claude Code", agent: true, icon: "claude.png" } }), second()];
    name();
    expect(built.some((e) => e.calls.some(([, a]: [string, unknown[]]) => a.some((x) => ["working", "accent", "blocked"].includes(x as string))))).toBe(false);
    const icon = () => byId("pane-head-p1").kids.some((e: any) => e.kind === "image");
    expect(icon()).toBe(false);
    name(true);
    expect(icon()).toBe(true);
    header(true, 360);   // a narrow pane: the buttons need the room
    expect(icon()).toBe(false);
  });
  test("every text reads at 4.5 : 1 or more in Herdr's dark and light theme, the veil over the other panes included", () => {
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const over = (top: number[], under: number[], a: number) => top.map((x, i) => x * a + under[i] * (1 - a));
    const lum = (c: number[]) => { const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const alpha = (v: string) => parseInt(v.slice(-2), 16) / 255;
    const chip = alpha(said(name(), "bg")[0] as string), branch = said(byId("pane-where-p1"), "text_color");
    panes = [terminal({ focused: false }), second({ focused: true })];
    const beside = alpha(said(name(), "text_color")[0] as string);
    expect([branch, said(byId("pane-where-p1"), "text_color")]).toEqual([["muted"], ["foregroundc0"]]);
    for (const t of [{ background: "#17191d", foreground: "#eeeeef", muted: "#98999b", raised: "#2c2e31" }, { background: "#ffffff", foreground: "#1b1b1e", muted: "#69696b", raised: "#f6f6f6" }]) {
      const bg = rgb(t.background), fg = rgb(t.foreground), veiled = (c: number[]) => over(bg, c, 0.18);
      const filled = over(fg, bg, chip);
      expect(ratio(filled, bg)).toBeGreaterThan(1.35);   // the chip itself is seen
      const pill = rgb(t.raised);   // Autopilot's words stand on it
      for (const text of [ratio(fg, filled), ratio(rgb(t.muted), bg), ratio(veiled(over(fg, bg, beside)), bg), ratio(rgb(t.muted), pill), ratio(veiled(over(fg, pill, beside)), veiled(pill))]) expect(text).toBeGreaterThanOrEqual(4.5);
    }
  });
  test("an Assistant's Autopilot, on: its switch and words in the header's greys; with Calm look off as before", () => {
    const on = { apFor: "sp1", apBump: 0, apBlank: true, ap: { on: true, next_run: Date.now() + 420000 } };
    terminals = [{ address: "t1", state: "live", labels: { "herdr.role": "coordinator", "herdr.space": "sp1" } }];
    spaces = [{ id: "sp1", name: "shop-site", tabs: [{ id: "tb1" }] }];
    const colours = () => { header(false, 600, on); const all = [byId("ap-group-p1")]; for (const e of all) all.push(...e.kids.filter((k: any) => typeof k !== "string")); return all.flatMap((e) => [...said(e, "bg"), ...said(e, "text_color")]); };
    expect(colours()).toContain("muted");
    panes = [terminal({ focused: false }), second({ focused: true })];
    header(false, 600, on);
    expect(said(byId("ap-beat-p1"), "text_color").at(-1)).toBe("foregroundc0");
    panes = [terminal(), second()];
    expect(colours().filter((c) => ["accent", "dim"].includes(c as string))).toEqual([]);
    options = OFF;
    expect(colours()).toContain("accent");
  });
  test("with the switch off: no chip, the words, fill and colours of before", () => {
    options = OFF;
    panes = [terminal({ status: "blocked" }), second()];
    expect(name()).toBeUndefined();
    expect(byId("pane-state-p1")).toBeUndefined();
    expect(built.find((e) => e.kids[0] === "Needs you").calls).toContainEqual(["bg", ["blocked26"]]);
    expect(said(built.find((e) => e.kids[0] === "/dev/shop-site"), "text_color")).toEqual(["dim"]);
    panes = [terminal({ status: "working", program: { name: "Claude Code", agent: true, icon: "claude.png" } }), second()];
    name();
    expect([built.some((e) => e.kind === "image"), built.some((e) => said(e, "text_color").includes("working"))]).toEqual([true, true]);
  });
});

describe("the pane header's branch, which the hidden bottom row said", () => {
  const draw = (hovered = true) => { header(hovered); return byId("pane-branch-p1")?.kids; };
  beforeEach(() => { panes = [terminal()]; terminals = []; slots = undefined; spaces = [{ id: "sp1", folder: "/dev/shop-site", branch: "main", tabs: [{ id: "tb1" }] }]; });

  test("with the switch off the header is as it was", () => {
    expect(draw()).toBeUndefined();
    options = OFF;
    expect(draw()).toBeUndefined();
  });
  test("Calm look: written after the folder, with the pointer on the header and without", () => {
    options = ON;
    expect(draw(false)).toEqual(["· main"]);
    expect(draw()).toEqual(["· main"]);
    expect(byId("pane-where-p1").kids[0].kids).toEqual(["/dev/shop-site"]);
    panes = [terminal({ branch: null })]; spaces = [];
    expect(draw()).toBeUndefined();
  });
  test("a chat pane, whose parked agent has no branch in Herdr's lists: its space's folder's, never another folder's", () => {
    options = ON;
    panes = [{ pane: "p1", mod: "chat", terminal: null, tab: "tb1", title: "chat" }];
    const agent = (cwd: string) => [{ address: "t1", state: "live", status: "idle", cwd, title: "", program: { name: "Claude Code", agent: true }, labels: { "herdr.chat": "p1" } }];
    terminals = agent("/dev/shop-site");
    expect(draw()).toEqual(["· main"]);
    for (const cwd of ["/dev/worktrees/card-form", "/dev/shop-site/worktrees/card-form"]) {
      terminals = agent(cwd);
      expect(draw()).toBeUndefined();
    }
  });
  test("an Assistant not started yet: its space's branch; a mod's pane without a folder: none", () => {
    options = ON;
    panes = [{ pane: "p1", mod: "chat", terminal: null, tab: "tb1", title: "chat" }];
    expect(draw()).toBeUndefined();
    slots = { sp1: { pane: "p1" } };
    expect(draw()).toEqual(["· main"]);
  });
  test("a long branch is cut before the folder, both before the name and the state", () => {
    options = ON;
    panes = [terminal({ branch: "task/" + "long-name-".repeat(12), status: "blocked" })];
    for (const hovered of [false, true]) {
      draw(hovered);
      const where = byId("pane-where-p1"), [folder, branch] = where.kids;
      expect([byId("pane-name-p1"), byId("pane-state-p1"), where, folder, branch].map((e) => has(e, "flex_none"))).toEqual([true, true, false, false, false]);
      expect([where, folder, branch].map((e) => said(e, "min_w")[0])).toEqual([0, 0, 0]);
      expect([said(folder, "flex_shrink"), said(branch, "flex_shrink"), said(branch, "max_w")]).toEqual([[1], [1000], [180]]);
      expect(Boolean(byId("ph-r-p1"))).toBe(hovered);   // the buttons, as today
    }
  });
  test("the pointer on the pane's name: a cut branch takes the folder's room and the buttons wait; anywhere else the buttons", () => {
    options = ON;
    panes = [terminal({ branch: "task/" + "long-name-".repeat(12), program: { name: "Claude Code", agent: true, icon: "claude.png" } })];
    for (const width of [360, 900]) {
      const v = header(false, width);
      const event = (id: string, over: boolean) => { handler(byId(id), "on_hover")!(over, cx); built.length = 0; v.draw(cx); };
      const buttons = () => Boolean(byId("ph-r-p1")), icon = () => byId("pane-head-p1").kids.some((e: any) => e.kind === "image");
      const open = () => { const [folder, branch] = byId("pane-where-p1").kids; return [said(folder, "flex_shrink")[0], said(branch, "flex_shrink")[0], said(branch, "max_w")]; };
      const shut = [1, 1000, [180]];
      event("pane-head-p1", true);
      expect([buttons(), open()]).toEqual([true, shut]);
      // only the name opens it: what the buttons push away or cover has no say, so they can always be reached
      expect(handler(byId("pane-where-p1"), "on_hover")).toBeUndefined();
      event("pane-name-p1", true);
      expect([buttons(), icon(), open()]).toEqual([false, false, [1000, 1, []]]);
      event("pane-name-p1", false);
      expect([buttons(), open()]).toEqual([true, shut]);
      event("pane-name-p1", true);
      event("pane-head-p1", false);
      expect([buttons(), open()]).toEqual([false, shut]);
    }
  });
});

test("the message box's edge: grey with Calm look on, the accent with it off; the same when it isn't typed in", () => {
  // the composer alone: whatever else the chat asks itself for answers nothing
  const edge = (focused: boolean) => {
    built.length = 0;
    const own: any = { focused, box: { value: () => "" }, files: [], asks: [], phase: "ready", dict: { state: "idle" }, recall: -1, slashSel: 0, tiles: () => null, slashList: () => null, suggestions: () => [], ghost: () => null, placeholder: () => "Message", round: () => "", planDetail: () => null, planPart: () => [], ringPart: () => [], pickParts: () => [] };
    (Chat as any).prototype.composer.call(own, new Proxy({}, { get: (_t, k) => String(k) }), "idle", cx);
    return said(byId("chat-composer"), "border_color");
  };
  for (const [given, on, off] of [[ON, "foreground42", "input"], [OFF, "accent", "input"], [{}, "accent", "input"]] as const) {
    options = given;
    expect([edge(true), edge(false)]).toEqual([[on], [off]]);
  }
});

// SF-183: one set of words for a session's state (core/session-state.js)
const text = (e: any): string => (typeof e === "object" ? e.kids.map(text).join(" ").trim() : String(e));
const svgs = (e: any): string[] => (typeof e === "object" ? [...(e.kind === "svg" ? [String(said(e, "src")[0] ?? "")] : []), ...e.kids.flatMap(svgs)] : []);
const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: true, agent: true };

describe("the tabs say their sessions' state in a word", () => {
  const record = (address: string, status: string, more = {}) => ({ address, state: "live", status, turn: 1, labels: {}, program: CLAUDE, ...more });
  // one tab per state, each with an agent in a pane; Herdr's lists call an error blocked
  const lay = (states: string[]) => {
    const herdr = (s: string) => (s === "error" ? "blocked" : s);
    spaces = [{ id: "sp1", name: "shop-site", folder: "/dev", active: true, status: null, tabs: states.map((s, i) => ({ id: "tb" + i, name: "Tab " + i, active: i === 0, status: herdr(s) })) }];
    panes = states.map((s, i) => ({ pane: "p" + i, tab: "tb" + i, terminal: "t" + i, program: CLAUDE, status: herdr(s) }));
    terminals = states.map((s, i) => record("t" + i, s));
    agents = states.map((s, i) => ({ address: "t" + i, tab: "tb" + i, pane: "p" + i, status: herdr(s) }));
  };
  const bar = (over: string | null = null) => { built.length = 0; const v: any = new (Tabs as any)(); v.panels = {}; v.width = 900; v.over = over; v.syncPanel = () => {}; v.widths = { sync() {} }; v.draw(cx); return v; };
  const words = (n: number) => Array.from({ length: n }, (_, i) => { const e = byId("tab-state-tb" + i); return e ? text(e) : null; });

  test("question, error, ready; working is a grey ring; idle nothing", () => {
    options = ON;
    lay(["blocked", "error", "done", "working", "idle"]);
    bar();
    expect(words(5)).toEqual(["question", "error", "ready", "", null]);
    expect(svgs(byId("tab-state-tb3"))).toEqual(["mods/workspace-chrome/spinner.svg"]);
    const used = built.flatMap((e) => [...said(e, "bg"), ...said(e, "text_color")]);
    expect(used).not.toContain("working");
    expect(used).toContain("#ff7a7e");
  });
  test("no program icon, so nothing comes over a name, under the pointer or not (SF-208)", () => {
    options = ON;
    lay(["idle", "idle"]);
    for (const over of [null, "tb0"]) {
      bar(over);
      // (the active tab's close mark is the one picture left)
      expect([svgs(byId("tab-tb0")), byId("tab-icon-tb0")]).toEqual([["mods/pane/close.svg"], undefined]);
      // only the open tab hears the pointer (its close mark shows, SF-187)
      expect(byId("tab-tb1").calls.some(([n]: [string]) => n === "on_hover")).toBe(false);
    }
  });
  test("the tab's menu names its program, on a line of its own; off, or with none, no line", () => {
    const line = () => { built.length = 0; return (Menu.prototype as any).programLine({ muted: "muted" }); };
    lay(["idle"]);
    given = { tab: "tab", target: { id: "tb0" } };
    expect(line()).toBeNull();
    options = ON;
    expect(text(line())).toContain("Claude Code");
    expect(svgs(line())).toEqual(["icons/claude.svg"]);
    given = { tab: "tab", target: { id: "tb9" } };
    expect(line()).toBeNull();
    given = { pane: "p1", terminal: "t1" };
  });
  test("what waits in a tab's tasks counts too, once each, unless Red counts is off", () => {
    options = ON;
    lay(["blocked", "done"]);
    kept = { "inbox.tasks": [{ kind: "check", tab: "tb0", folder: "/f", ref: "SHOP-1" }, { kind: "merge", tab: "tb1", folder: "/f", ref: "SHOP-2" }] };
    bar();
    expect(words(2)).toEqual(["2 waiting", "ready"]);
    kept["counts.red"] = false;
    bar();
    expect(words(2)).toEqual(["question", "ready"]);
  });
  // SF-185: how much waits, two counts apart, red for what asks and green for what is ready
  test("the Tasks button: a red badge and a green one apart, not one oval split in two", () => {
    lay(["idle"]);
    kept = { "inbox.tasks": [{ kind: "check", tab: "tb0", folder: "/f", ref: "SHOP-1" }, { kind: "merge", tab: "tb0", folder: "/f", ref: "SHOP-2" }] };
    const fills = () => { bar(); const out: string[] = []; const walk = (e: any) => { if (!e?.calls) return; out.push(...said(e, "bg")); e.kids.forEach(walk); }; walk(byId("panel-tasks")); return out; };
    const off = fills();
    options = ON;
    const on = fills();
    expect([off.length > on.length, on.filter((c) => c.startsWith("#"))]).toEqual([true, ["#ff7a7e", "#3dd68c"]]);
  });
  test("a chat's parked agent, which Herdr's lists leave out", () => {
    options = ON;
    lay(["idle"]);
    panes = [{ pane: "p0", tab: "tb0", mod: "chat", terminal: null }];
    agents = [];
    for (const [status, want] of [["error", "error"], ["blocked", "question"], ["done", "ready"]]) {
      terminals = [record("t0", status, { labels: { "herdr.chat": "p0" } })];
      bar();
      expect(words(1)).toEqual([want]);
    }
  });
  test("with the switch off: the icon, the count, the spinner, as before", () => {
    lay(["blocked", "done", "working"]);
    bar("tb0");
    expect(words(3)).toEqual([null, null, null]);
    expect(svgs(byId("tab-tb0"))).toContain("icons/claude.svg");
    expect(svgs(byId("tab-tb2"))).toContain("mods/workspace-chrome/spinner.svg");
    expect(byId("tab-tb0").calls.some(([n]: [string]) => n === "on_hover")).toBe(false);
    expect(text(byId("tab-tb0"))).toBe("Tab 0 1");
  });
});

describe("the pane header says the state in a word", () => {
  const draw = (hovered = false, width = 600) => { built.length = 0; const v: any = new (Pane as any)(); v.width = width; v.hovered = hovered; v.draw(cx); return byId("pane-head-p1"); };
  const session = (status: string, own = status, more = {}) => {
    panes = [{ pane: "p1", terminal: "t1", tab: "tb1", cwd: "/dev", branch: "main", title: "", program: CLAUDE, status, ...more }];
    terminals = [{ address: "t1", state: "live", status: own, turn: 2, labels: {}, program: CLAUDE }];
    spaces = [];
  };
  const word = () => { const e = byId("pane-state-p1"); return e ? text(e) : null; };

  test("question, error, ready, working; the pane the person is in is never ready", () => {
    options = ON;
    for (const [status, own, want] of [["blocked", "blocked", "Question"], ["blocked", "error", "Error"], ["done", "done", "Ready"], ["working", "working", "Working"], ["idle", "idle", null]] as const) {
      session(status, own);
      draw();
      expect(word()).toBe(want);
    }
    session("done", "done", { focused: true });
    draw();
    expect(word()).toBe(null);
    session("blocked"); terminals = [];
    draw();
    expect(word()).toBe("Needs you");
  });
  test("a chat's agent: ready until its chat was read", () => {
    options = ON;
    panes = [{ pane: "p1", mod: "chat", terminal: null, tab: "tb1", title: "chat" }];
    terminals = [{ address: "t1", state: "live", status: "done", turn: 2, title: "", cwd: "/dev", labels: { "herdr.chat": "p1" }, program: CLAUDE }];
    draw();
    expect(word()).toBe("Ready");
    kept = { "chat.seen": { t1: 2 } };
    draw();
    expect(word()).toBe(null);
  });
  test("the program's icon and the address only while the pointer is on the header", () => {
    options = ON;
    session("idle");
    expect(svgs(draw())).not.toContain("icons/claude.svg");
    expect(byId("pane-address-p1")).toBeUndefined();
    expect(svgs(draw(true))).toContain("icons/claude.svg");
    expect(text(byId("pane-address-p1"))).toBe("t1");
  });
  test("a narrow pane: work is the ring alone, and the address has no room; a wider one shows it whole, the branch gives way", () => {
    options = ON;
    session("working");
    const head = draw(true, 400);
    expect(word()).toBe("");
    expect(svgs(head)).toContain("mods/workspace-chrome/spinner.svg");
    expect(byId("pane-address-p1")).toBeUndefined();
    draw(true, 600);
    const e = byId("pane-address-p1");
    expect([said(e, "max_w"), e.calls.some(([n]: [string]) => n === "flex_none")]).toEqual([[80], true]);
    session("blocked");
    draw(false, 400);
    expect(word()).toBe("Question");
  });
  test("with the switch off it is as it was", () => {
    session("blocked", "error");
    const head = draw(true);
    expect(word()).toBe(null);
    expect(byId("pane-address-p1")).toBeUndefined();
    expect(svgs(head)).toContain("icons/claude.svg");
    expect(text(head)).toContain("Needs you");
    session("working");
    expect(text(draw())).toContain("Working…");
  });
});

// SF-187: the open tab is a sheet that runs into the one below, the others are quiet words; on the right Tasks, Insights,
// Artifacts and More
describe("the tab bar: sheet tabs and the words on the right", () => {
  const lay = (open = 1) => {
    spaces = [{ id: "sp1", name: "shop-site", folder: "/dev", active: true, tabs: ["Assistant", "Lead"].map((name, i) => ({ id: "tb" + i, name, active: i === open, status: "idle" })) }];
    panes = [0, 1].map((i) => ({ pane: "p" + i, tab: "tb" + i, terminal: "t" + i, program: CLAUDE, status: "idle" }));
    terminals = [{ address: "t0", state: "live", status: "idle", labels: { "herdr.role": "coordinator", "herdr.tab": "tb0" }, program: CLAUDE }];
    slots = undefined;
  };
  const bar = (width = 1000, over: string | null = null, body: string | null = null) => {
    built.length = 0;
    const v: any = new (Tabs as any)();
    Object.assign(v, { panels: {}, width, over, syncPanel: () => {}, widths: { sync() {} } });
    v.draw(cx);
    return v;
  };
  const classes = (id: string, name: string) => said(byId(id), name);
  const right = () => ["panel-files", "panel-changes", "panel-tasks", "panel-skepr-insights", "panel-artifacts", "panel-more"].filter((id) => byId(id));
  const more = () => { handler(byId("panel-more"), "on_click")!({}, cx); return opened.at(-1).props.rows.map((r: any) => r.label); };

  test("the open tab has the sheet's colour and round top corners and no frame; the others no fill at all", () => {
    options = ON; lay(1); bar();
    expect([classes("tab-tb1", "bg"), classes("tab-tb1", "rounded_t"), classes("tab-tb1", "border")]).toEqual([["background"], [10], []]);
    expect([classes("tab-tb0", "bg"), classes("tab-tb0", "border"), classes("tab-tb0", "text_color")]).toEqual([[], [], ["muted"]]);
    expect([classes("tab-tb1", "h"), classes("tab-tb0", "h")]).toEqual([[34], [34]]);
    expect(byId("tab-scroll").calls.map(([n]: [string]) => n)).toContain("items_end");
    expect(classes("tabs-bar", "pl")).toEqual([14]);
  });
  test("the Assistant's tab, open or not, has Skepr's mark; another tab has none", () => {
    options = ON;
    for (const open of [0, 1]) {
      lay(open); bar();
      expect(svgs(byId("tab-tb0"))[0]).toBe("mods/workspace-chrome-skepr/skepr.svg");
      expect(svgs(byId("tab-tb1"))).not.toContain("mods/workspace-chrome-skepr/skepr.svg");
    }
  });
  test("the open tab's close mark shows under the pointer and keeps its room otherwise, so no tab moves", () => {
    options = ON; lay(1);
    const shape = (over: string | null) => { bar(1000, over); return [classes("close-tb1", "opacity"), byId("close-tb1").calls.filter(([n]: [string]) => n !== "opacity").map(([n]: [string]) => n)]; };
    const [hidden, box] = shape(null), [shown, same] = shape("tb1");
    expect([hidden, shown]).toEqual([[0], []]);
    expect(same.filter((n: string) => !["cursor_pointer", "on_mouse_down", "on_click"].includes(n))).toEqual(box);
  });
  test("a hidden close mark takes no click; another tab opening forgets the pointer", () => {
    options = ON; lay(1);
    const v = bar(1000, null);
    expect(handler(byId("close-tb1"), "on_click")).toBeUndefined();
    bar(1000, "tb1");
    expect(handler(byId("close-tb1"), "on_click")).toBeDefined();
    v.over = "tb1"; lay(0); built.length = 0; v.draw(cx);
    expect([v.over, classes("close-tb0", "opacity")]).toEqual([null, [0]]);
  });
  const click = (id: string) => handler(byId(id), "on_click")!({}, cx);
  const SHOW = (id: string) => [["layout.select", { stack: "panel-body", child: id }], ["layout.show", { id: "panel" }]];
  test("a click on a word, or with the switch off on a button, shows its panel", () => {
    for (const [given, ids] of [[ON, ["tasks", "artifacts"]], [OFF, ["files", "changes", "tasks", "artifacts"]]] as const) {
      options = given; lay();
      for (const id of ids) { bar(); ran = []; click("panel-" + id); expect(ran).toEqual(SHOW(id)); }
    }
  });
  test("a click on the open panel's word hides it; Insights counts afresh and shows", () => {
    for (const given of [ON, OFF]) {
      options = given; lay(); shownLayout = { id: "root", children: [{ id: "panel", hidden: false }, { id: "panel-body", active: "tasks" }] };
      bar(1200); ran = []; click("panel-tasks");
      expect(ran).toEqual([["layout.hide", { id: "panel" }]]);
      if (given === ON) expect(classes("panel-tasks", "text_color")).toEqual(["foreground"]);
      ran = []; click("panel-skepr-insights");
      expect(ran.map((r) => r[0])).toContain("layout.show");
      shownLayout = {};
    }
  });
  test("More's list starts the keyboard at the open panel", () => {
    given = { tab: "more", rows: [{ id: "files", label: "Files", on: false }, { id: "changes", label: "Changes", on: true }] };
    const menu: any = new (Menu as any)();
    menu.init({}, { ...cx, focus_handle: () => ({ focus() {} }), spawn: () => {} });
    expect(menu.at).toBe(1);
    given = { pane: "p1", terminal: "t1" };
  });
  test("words without icons; Files and Changes under More; the open panel's word is the bright one", () => {
    options = ON; lay(); bar();
    expect(right()).toEqual(["panel-tasks", "panel-skepr-insights", "panel-artifacts", "panel-more"]);
    for (const id of ["panel-tasks", "panel-skepr-insights", "panel-artifacts"]) expect([svgs(byId(id)), classes(id, "bg"), classes(id, "text_color")]).toEqual([[], [], ["muted"]]);
    expect(more()).toEqual(["Files", "Changes"]);
  });
  test("a narrow bar: Insights and Artifacts are under More too", () => {
    options = ON; lay(); bar(600);
    expect(right()).toEqual(["panel-tasks", "panel-more"]);
    expect(more()).toEqual(["Files", "Changes", "Insights", "Artifacts"]);
  });
  test("the artifacts add-on off: no word and no row for it", () => {
    options = ON; lay(); kept["addons.off"] = ["artifacts"]; bar();
    expect(right()).toEqual(["panel-tasks", "panel-skepr-insights", "panel-more"]);
    bar(600);
    expect(more()).toEqual(["Files", "Changes", "Insights"]);
  });
  test("More's list: a row shows its panel, the open one's hides it; Insights counts afresh through the tab bar", () => {
    options = ON;
    const rows = [{ id: "files", label: "Files", icon: "f.svg", on: false }, { id: "changes", label: "Changes", icon: "c.svg", on: true }, { id: "skepr-insights", label: "Insights", icon: "i.svg", on: false }];
    given = { tab: "more", rows, overlay: "o1" };
    const menu: any = new (Menu as any)();
    menu.at = 0;
    built.length = 0; menu.draw(cx);
    expect([0, 1, 2].map((i) => text(byId("mi-" + i)))).toEqual(["Files", "Changes", "Insights"]);
    for (const i of [0, 1, 2]) menu.choose(i, cx);
    expect(ran).toEqual([["layout.select", { stack: "panel-body", child: "files" }], ["layout.show", { id: "panel" }], ["layout.hide", { id: "panel" }], ["tabs-tasks.insights"]]);
    given = { pane: "p1", terminal: "t1" };
  });
  test("with the switch off: framed tabs, icons with words for every panel, no More, no mark", () => {
    lay(0); bar(1200);
    expect([classes("tab-tb0", "border"), classes("tab-tb0", "bg"), classes("tab-tb0", "h"), classes("tab-tb0", "rounded_t")]).toEqual([[1], ["raised"], [24], []]);
    expect(right()).toEqual(["panel-files", "panel-changes", "panel-tasks", "panel-skepr-insights", "panel-artifacts"]);
    expect(svgs(byId("panel-tasks"))).toEqual(["mods/tasks/tasks.svg"]);
    expect(svgs(byId("tab-tb0"))).not.toContain("mods/workspace-chrome-skepr/skepr.svg");
    expect(classes("close-tb0", "opacity")).toEqual([]);
    bar(600);
    expect(right()).toHaveLength(5);
  });
  test("every word of the bar reads at 4.5 : 1 or more, both themes", () => {
    // the colours the bar really asks for, against what is under each: the bar (chrome), the open tab (background)
    options = ON; lay(1); bar();
    const pairs: [string, string][] = [
      ...["tab-tb0", "panel-tasks", "panel-skepr-insights", "panel-artifacts", "panel-more"].map((id): [string, string] => [classes(id, "text_color")[0] as string, "chrome"]),
      [classes("tab-tb1", "text_color")[0] as string, classes("tab-tb1", "bg")[0] as string],
    ];
    const lum = (h: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    // Herdr's chrome (the bar), background (the open tab), foreground and muted
    for (const t of [{ chrome: "#111216", background: "#17191d", foreground: "#eeeeef", muted: "#98999b" }, { chrome: "#f1f1ed", background: "#ffffff", foreground: "#1b1b1e", muted: "#69696b" }])
      for (const [fg, bg] of pairs) expect(ratio((t as any)[fg], (t as any)[bg])).toBeGreaterThanOrEqual(4.5);
  });
});

// SF-184: who a session is (core/roles.js): the role, bolder, then in grey what it is on
describe("roles in the tabs and the pane headers", () => {
  const record = (address: string, labels = {}, more = {}) => ({ address, state: "live", status: "idle", turn: 1, title: "Empty cart page", cwd: "/h/dev/shop-site", labels, program: CLAUDE, ...more });
  const RECORDS = [record("t0", { "herdr.role": "coordinator", "herdr.tab": "tb0" }), record("t1"), record("t2", { "herdr.task": "SHOP-4" }), record("t3", { "herdr.role": "reviewer", "herdr.task": "SHOP-4" }), record("t4")];
  const NAMES = ["Assistant", "Lead", "card form", "card tests", "docs lookup"];
  const lay = () => {
    spaces = [{ id: "sp1", name: "shop-site", folder: "/h/dev/shop-site", active: true, tabs: NAMES.map((name, i) => ({ id: "tb" + i, name, active: i === 0, status: "idle" })) }];
    panes = NAMES.map((_, i) => ({ pane: "p" + i, tab: "tb" + i, terminal: "t" + i, program: CLAUDE, status: "idle", cwd: "/h/dev/shop-site" }));
    terminals = RECORDS;
    slots = undefined;
    kept = { "projects-sidebar.leads": ["t1"] };
  };
  // [the bold words, the plain ones] of an element
  const parts = (e: any): string[][] => { const own = (x: any, bold: boolean): [boolean, string][] => (typeof x === "object" ? x.kids.flatMap((c: any) => own(c, bold || has(x, "font_medium"))) : [[bold, String(x)]]); const all = own(e, false); return [true, false].map((b) => all.filter(([x]) => x === b).map(([, s]) => s)); };
  const bar = () => { built.length = 0; const v: any = new (Tabs as any)(); v.panels = {}; v.width = 900; v.syncPanel = () => {}; v.widths = { sync() {} }; v.draw(cx); };
  const tab = (i: number) => parts(byId("tab-who-tb" + i));
  const head = (pane: string, width = 600) => {
    built.length = 0;
    const v: any = new (Pane as any)(); v.width = width; v.me = () => panes.find((p) => p.pane === pane); v.draw(cx);
    const on = byId("pane-on-" + pane);
    return [parts(byId("pane-name-" + pane)), on ? text(on) : null, text(byId("pane-where-" + pane).kids[0])];
  };

  test("the tabs: the role bold, the name grey; no bold word, no role; Lead isn't written twice", () => {
    options = ON; lay(); bar();
    expect([0, 1, 2, 3, 4].map(tab)).toEqual([[["Assistant"], []], [["Lead"], ["Empty cart page"]], [["Worker"], ["card form"]], [["Reviewer"], ["card tests"]], [[], ["docs lookup"]]]);
    const [role, on] = byId("tab-who-tb2").kids;
    expect([said(role, "text_color"), said(on, "text_color")]).toEqual([["muted"], ["muted"]]);
    expect(said(byId("tab-who-tb0").kids[0], "text_color")).toEqual(["foreground"]);
    kept["tabbar.topics"] = false; bar();
    expect(tab(1)).toEqual([["Lead"], []]);
  });
  test("one agent that is both; an Assistant that hasn't started yet, leading too; a zoomed tab keeps its Z", () => {
    options = ON; lay();
    kept["projects-sidebar.leads"] = ["t0"]; bar();
    expect(tab(0)).toEqual([["Assistant · Lead"], []]);
    panes[0] = { pane: "p0", tab: "tb0", mod: "chat", terminal: null }; terminals = RECORDS.slice(1);
    slots = { sp1: { space: "sp1", tab: "tb0", pane: "p0" } };
    kept["projects-sidebar.leads"] = ["tb0"]; bar();
    expect(tab(0)).toEqual([["Assistant · Lead"], []]);
    expect(head("p0").slice(0, 2)).toEqual([[["Assistant · Lead"], []], "shop-site"]);
    lay(); spaces[0].tabs[0].zoomed = spaces[0].tabs[2].zoomed = true; bar();
    expect([tab(0), tab(2)]).toEqual([[["Assistant Z"], []], [["Worker"], ["card form Z"]]]);
  });
  test("the pane header: the role, then the space of an Assistant, what another session is on, then the folder", () => {
    options = ON; lay();
    expect(NAMES.map((_, i) => head("p" + i))).toEqual([
      [[["Assistant"], []], "shop-site", "· ~/dev/shop-site"], [[["Lead"], []], "Empty cart page", "· ~/dev/shop-site"], [[["Worker"], []], "card form", "· ~/dev/shop-site"],
      [[["Reviewer"], []], "card tests", "· ~/dev/shop-site"], [[[], ["docs lookup"]], null, "~/dev/shop-site"]]);
  });
  test("two panes in the Assistant's tab: the role in the active one's chip, and only the Assistant has the tab's name", () => {
    options = ON; lay();
    panes = [{ ...panes[3], tab: "tb0", focused: true }, panes[0]];
    terminals = [RECORDS[0], record("t3", { "herdr.role": "reviewer", "herdr.task": "SHOP-4" }, { name: "shop-4-review" })];
    expect(head("p3").slice(0, 2)).toEqual([[["Reviewer"], []], "shop-4-review"]);
    expect([said(byId("pane-name-p3"), "bg"), said(byId("pane-on-p3"), "text_color")]).toEqual([["foreground2c"], ["muted"]]);
    expect(head("p0").slice(0, 2)).toEqual([[["Assistant"], []], "shop-site"]);
    expect([said(byId("pane-name-p0"), "bg"), said(byId("pane-on-p0"), "text_color")]).toEqual([[], ["foregroundc0"]]);
    bar();
    expect(tab(0)).toEqual([["Assistant"], []]);
  });
  test("little room: the folder is cut first, then what it is on, the role stays; a shell or a mod's pane has no bold word", () => {
    options = ON; lay();
    head("p2", 300);
    const [name, on, where] = ["pane-name-p2", "pane-on-p2", "pane-where-p2"].map(byId);
    expect([has(name, "flex_none"), said(on, "flex_shrink"), said(where, "flex_shrink"), said(on, "min_w")]).toEqual([true, [1], [1000], [0]]);
    const [role, rest] = (bar(), byId("tab-who-tb2").kids);
    expect([said(role, "flex_shrink"), said(rest, "flex_shrink")]).toEqual([[1], [1000]]);
    panes = [{ pane: "p1", tab: "tb1", terminal: "t9", title: "dev server", program: null, cwd: "/h/dev" }];
    terminals = [record("t9", {}, { program: { name: "zsh", shell: true } })];
    expect(head("p1")).toEqual([[[], ["dev server"]], null, "~/dev"]);
  });
  test("a session with no role: its long topic is cut after the folder, so the buttons keep their room; the pointer on it moves nothing", () => {
    options = ON; lay();
    panes[4].program = CLAUDE; spaces[0].tabs[4].name = "Claude Code"; terminals = [...RECORDS.slice(0, 4), record("t4", {}, { title: "A long topic ".repeat(6) })];
    for (const reading of [false, true]) {
      built.length = 0;
      const v: any = new (Pane as any)(); v.width = 300; v.hovered = v.reading = reading; v.me = () => ({ ...panes[4], branch: "main" }); v.draw(cx);
      const [name, where] = ["pane-name-p4", "pane-where-p4"].map(byId);
      expect([has(name, "flex_none"), said(name, "flex_shrink"), said(name, "min_w"), said(where, "flex_shrink")]).toEqual([false, [1], [0], [1000]]);
    }
  });
  test("the greys beside a role on a selected tab or row read at 4.5 : 1 or more, both themes", () => {
    options = ON; lay(); bar();
    spaces[0].tabs = spaces[0].tabs.map((x: any) => ({ ...x, active: x.id === "tb2" })); bar();
    const grey = said(byId("tab-who-tb2").kids[1], "text_color")[0] as string;
    expect(grey).toBe("foregroundc0");
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), a = parseInt(grey.slice(-2), 16) / 255;
    const lum = (c: number[]) => { const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    // raised (a tab) and a selected row's, a shade stronger than Herdr's
    for (const [fg, bgs] of [["#eeeeef", ["#2c2e31", "#3a3c40"]], ["#1b1b1e", ["#f6f6f6", "#d8d8d4"]]] as const) for (const bg of bgs) {
      const [x, y] = [lum(rgb(fg).map((v, i) => v * a + rgb(bg)[i] * (1 - a))), lum(rgb(bg))].sort((p, q) => q - p);
      expect((x + 0.05) / (y + 0.05)).toBeGreaterThanOrEqual(4.5);
    }
  });
  // SF-186: a role the person gave
  test("a role of the person's own: bold before the name, whatever the tab is called", () => {
    options = ON; lay();
    terminals = [...RECORDS.slice(0, 4), record("t4", { "herdr.own-role": "Designer" })]; bar();
    expect(tab(4)).toEqual([["Designer"], ["docs lookup"]]);
    expect(head("p4")).toEqual([[["Designer"], []], "docs lookup", "· ~/dev/shop-site"]);
    spaces[0].tabs[4].name = "designer"; bar();
    expect(tab(4)).toEqual([["Designer"], ["Empty cart page"]]);
  });
  test("with the switch off it stands in front of the name, and only it", () => {
    lay();
    terminals = [record("t0", { "herdr.role": "coordinator", "herdr.tab": "tb0", "herdr.own-role": "Designer" }), record("t1", { "herdr.own-role": "Designer" }), ...RECORDS.slice(2, 4), record("t4", { "herdr.own-role": "Designer" })]; bar();
    expect([0, 1, 2, 3, 4].map((i) => text(byId("tab-tb" + i)))).toEqual(["Assistant", "Lead", "card form", "card tests", "Designer · docs lookup"]);
    const top = (i: number) => { built.length = 0; const v: any = new (Pane as any)(); v.me = () => panes[i]; v.draw(cx); return text(byId("pane-head-p" + i)); };
    expect(top(4)).toStartWith("Designer · Claude Code ~/dev/shop-site");
    expect(top(1)).toStartWith("Claude Code ~/dev/shop-site");
    expect(top(0)).toStartWith("shop-site ~/dev/shop-site");
  });
  test("with the switch off: the tab's name, the space's name, no role", () => {
    lay(); bar();
    expect([0, 1, 2, 3, 4].map((i) => text(byId("tab-tb" + i)))).toEqual(NAMES);
    expect(built.some((e) => e.kids.includes("Worker"))).toBe(false);
    built.length = 0;
    const v: any = new (Pane as any)(); v.me = () => panes[0]; v.draw(cx);
    expect(byId("pane-on-p0")).toBeUndefined();
    expect(text(byId("pane-head-p0"))).toStartWith("shop-site ~/dev/shop-site");
    expect(built.some((e) => e.kids.includes("Assistant"))).toBe(false);
  });
});

describe("the tabs that don't fit go into +N (SF-188)", () => {
  const record = (address: string, status: string) => ({ address, state: "live", status, turn: 1, labels: {}, program: CLAUDE });
  const STATES = ["idle", "idle", "idle", "blocked", "working", "error"];
  const lay = (open = 0) => {
    const herdr = (s: string) => (s === "error" ? "blocked" : s);
    spaces = [{ id: "sp1", name: "shop-site", folder: "/dev", active: true, status: null, tabs: STATES.map((s, i) => ({ id: "tb" + i, name: "Tab " + i, active: i === open, status: herdr(s) })) }];
    panes = STATES.map((s, i) => ({ pane: "p" + i, tab: "tb" + i, terminal: "t" + i, program: CLAUDE, status: herdr(s) }));
    terminals = STATES.map((s, i) => record("t" + i, s));
    agents = STATES.map((s, i) => ({ address: "t" + i, tab: "tb" + i, pane: "p" + i, status: herdr(s) }));
  };
  const size = (id: string, width: number) => handler(byId(id), "on_size_change")!({ width, height: 30 }, cx);
  let view: any;
  const redraw = () => { built.length = 0; view.draw(cx); };
  // a bar with every tab 100 wide, the button 90, and this much room for tabs
  const bar = (room: number, open = 0) => {
    lay(open);
    view = new (Tabs as any)();
    Object.assign(view, { panels: {}, width: 1000, syncPanel: () => {}, widths: { sync() {} }, tabWidths: new Map(), moreWidth: 0, room: 0, kept: null });
    redraw();
    for (let i = 0; i < STATES.length; i++) size("tabw-tb" + i, 100);
    size("tabs-more-w", 90); size("tab-scroll", room);
    redraw();
  };
  const drawn = () => STATES.map((_, i) => i).filter((i) => byId("tab-tb" + i));
  const more = () => { const e = byId("tabs-more"); return e ? text(e) : null; };
  const list = () => { handler(byId("tabs-more"), "on_click")!({}, cx); return opened.at(-1); };
  beforeEach(() => { options = ON; kept["counts.red"] = true; });

  test("room for all: every tab, no button", () => {
    bar(700);
    expect([drawn(), more()]).toEqual([[0, 1, 2, 3, 4, 5], null]);
  });
  test("a narrow bar: the first tabs, then +N with how many wait among the rest", () => {
    bar(400);
    expect(drawn()).toEqual([0, 1]);
    expect(more()).toBe("+4 · 2 waiting");
    expect(byId("tab-scroll").kids).toEqual([byId("tab-row"), byId("tabs-more")]);
    // the tabs give way, the button doesn't
    expect([said(byId("tab-row"), "flex_shrink"), said(byId("tab-row"), "min_w"), has(byId("tabs-more"), "flex_none")]).toEqual([[1], [0], true]);
  });
  test("the open tab is always drawn; one waiting alone is named", () => {
    bar(400, 5);
    expect(drawn()).toEqual([0, 5]);
    expect(more()).toBe("+4 · 1 question");
  });
  test("all hidden but the open one, which is cut to the room", () => {
    bar(100, 2);
    expect(drawn()).toEqual([2]);
    expect(more()).toBe("+5 · 2 waiting");
    expect(said(byId("tab-tb2"), "flex_shrink")).toEqual([1]);
  });
  test("its list: the waiting ones first, the tabs' order kept", () => {
    bar(400);
    const o = list();
    expect([o.mod, o.kind, o.props.tab]).toEqual(["menu-tasks", "popup", "overflow"]);
    expect(o.props.rows.map((r: any) => [r.id, r.say?.word ?? null])).toEqual([["tb3", "question"], ["tb5", "error"], ["tb2", null], ["tb4", "working"]]);
    expect(o.height).toBe(10 + 32 * 4 + 9);
  });
  test("a hidden tab's own role (Role…) stands in the list and is measured", () => {
    bar(400);
    terminals[4] = { ...terminals[4], labels: { "herdr.own-role": "Designer" } };
    redraw();
    expect(text(byId("w-tab-who-tb4"))).toContain("Designer");
    expect(list().props.rows.find((r: any) => r.id === "tb4").role).toBe("Designer");
  });
  test("a tab closed while the list is open leaves it, and a click picks the tab that is there", () => {
    bar(400);
    const o = list();
    given = { ...o.props, overlay: "o1" };
    spaces[0].tabs = spaces[0].tabs.filter((c: any) => c.id !== "tb3");
    const menu: any = new (Menu as any)();
    Object.assign(menu, { at: 0, known: null, git: null });
    built.length = 0; menu.draw(cx);
    expect([0, 1, 2].map((i) => text(byId("mi-" + i)))).toEqual(["Tab 5 error", "Tab 2", "Tab 4 working"]);
    expect(byId("mi-3")).toBeUndefined();
    ran = []; menu.choose(0, cx);
    expect(ran).toEqual([["tab.select", { id: "tb5" }]]);
    given = { pane: "p1", terminal: "t1" };
  });
  const opened_menu = (o: any) => {
    given = { ...o.props, overlay: "o1" };
    const menu: any = new (Menu as any)();
    menu.init({}, { ...cx, focus_handle: () => ({ focus() {} }), spawn: () => {} });
    built.length = 0; menu.draw(cx);
    return menu;
  };
  const key = (menu: any, k: string) => { built.length = 0; menu.draw(cx); handler(byId("menu"), "on_key_down")!({ key: k }, cx); };
  test("the list's keyboard starts at the first row, a topic or not, and its grey is bright there", () => {
    bar(400);
    const o = list();
    o.props.rows[0] = { ...o.props.rows[0], on: null };
    const menu = opened_menu(o);
    expect(menu.at).toBe(0);
    o.props.rows[0].say = null;
    built.length = 0; menu.draw(cx);
    const colours = (e: any): unknown[] => (typeof e === "object" ? [...said(e, "text_color"), ...e.kids.flatMap(colours)] : []);
    expect(colours(byId("mi-0"))).not.toContain("muted");
    given = { pane: "p1", terminal: "t1" };
  });
  test("the keyboard stays on its tab when a row above it closes", () => {
    bar(400);
    const menu = opened_menu(list());
    key(menu, "down"); key(menu, "down");   // tb2
    spaces[0].tabs = spaces[0].tabs.filter((c: any) => c.id !== "tb3");
    ran = []; key(menu, "enter");
    expect(ran).toEqual([["tab.select", { id: "tb2" }]]);
    given = { pane: "p1", terminal: "t1" };
  });
  test("a tab closed in the bar until the rest fit: the button goes", () => {
    bar(500);
    expect(more()).not.toBeNull();
    spaces[0].tabs = spaces[0].tabs.slice(0, 3);
    redraw();
    expect([drawn(), more()]).toEqual([[0, 1, 2], null]);
    expect(view.tabWidths.size).toBe(3);
  });
  test("with the switch off: every tab, the bar scrolls, nothing measured", () => {
    options = OFF;
    lay(0);
    view = new (Tabs as any)();
    Object.assign(view, { panels: {}, width: 300, syncPanel: () => {}, widths: { sync() {} }, tabWidths: new Map(), moreWidth: 0, room: 0, kept: null });
    redraw();
    expect([drawn(), more(), byId("tabs-ruler")]).toEqual([[0, 1, 2, 3, 4, 5], null, undefined]);
    expect(byId("tab-scroll").calls.map(([n]: [string]) => n)).toContain("overflow_x_scrollbar");
  });
});
