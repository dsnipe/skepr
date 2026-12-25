// Calm look (SF-180), a switch in Settings › Look: an option of the window's layout (lib/look.js). What the mods draw
// themselves with it on and off: the tab bar's line, the pane header (the chip, the branch, what waits), the message box's edge. The panels' own frames are in their
// render tests, the layouts in test/test_calm_look.py, how the web app hears of it (lib/bridge.js) in local.test.ts.
// No window runs here: gpui and herdr are stand-ins.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, handler, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

let options: unknown = {};
let panes: any[] = [], spaces: any[] = [], terminals: any[] = [], agents: any[] = [], slots: any, kept: Record<string, unknown> = {};
mock.module("herdr", () => fakeHerdr({
  home: () => "/h", appHome: () => "/app", exec: async () => ({ code: 1, stdout: "", stderr: "" }), readTextFile: async () => null,
  shared: (k: string) => (k === "coordinator.slots" ? slots : kept[k]), setShared: () => {}, layoutOptions: () => options, layout: () => ({}), settings: () => ({}), machines: () => [], agents: () => agents, focused: () => null,
  theme: () => new Proxy({}, { get: (_t, k) => String(k) }), window: () => ({ platform: "macos" }), props: () => ({ pane: "p1", terminal: "t1" }),
  panes: () => panes, spaces: () => spaces, terminals: () => terminals, run: () => {}, nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());

const { calm } = await import("../lib/look.js");
const { default: Pane } = await import("../mods/pane-chat/main.js");
const { default: Chat } = await import("../mods/chat/main.js");
const { default: Tabs } = await import("../mods/tabs-tasks/main.js");
const { lookOf } = await import("./compat.ts");
const ON = { calm_look: true }, OFF = { calm_look: false };
const cx: any = new Proxy({ sleep: (ms: number) => Bun.sleep(ms), spawn: () => {}, timer: { every: () => {}, after: () => {} } }, { get: (t, k) => (t as any)[k] ?? (() => {}) });
const said = (e: any, name: string) => e.calls.filter(([n]: [string]) => n === name).map(([, a]: [string, unknown[]]) => a[0]);

beforeEach(() => { options = {}; kept = {}; agents = []; built.length = 0; });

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
  test("the program's icon only under the pointer, over the name's end, so no tab changes its width", () => {
    options = ON;
    lay(["idle", "idle"]);
    bar();
    expect(byId("tab-icon-tb0")).toBeUndefined();
    expect(svgs(byId("tab-tb1"))).toEqual([]);
    bar("tb1");
    expect(svgs(byId("tab-icon-tb1"))).toEqual(["icons/claude.svg"]);
    expect(byId("tab-icon-tb1").calls.some(([n]: [string]) => n === "absolute")).toBe(true);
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
  test("a narrow pane: work is the ring alone, and the address has no room; a wider one cuts a long address", () => {
    options = ON;
    session("working");
    const head = draw(true, 400);
    expect(word()).toBe("");
    expect(svgs(head)).toContain("mods/workspace-chrome/spinner.svg");
    expect(byId("pane-address-p1")).toBeUndefined();
    draw(true, 600);
    const e = byId("pane-address-p1");
    expect([said(e, "max_w"), said(e, "min_w"), e.calls.some(([n]: [string]) => n === "flex_none")]).toEqual([[80], [0], false]);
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
