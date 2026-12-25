// Calm look (SF-180), a switch in Settings › Look: an option of the window's layout (lib/look.js). What the mods draw
// themselves with it on and off: the tab bar's line, the pane header (the chip, the branch, what waits), the message box's edge. The panels' own frames are in their
// render tests, the layouts in test/test_calm_look.py, how the web app hears of it (lib/bridge.js) in local.test.ts.
// No window runs here: gpui and herdr are stand-ins.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

let options: unknown = {};
let panes: any[] = [], spaces: any[] = [], terminals: any[] = [], slots: any;
mock.module("herdr", () => fakeHerdr({
  home: () => "/h", appHome: () => "/app", exec: async () => ({ code: 1, stdout: "", stderr: "" }), readTextFile: async () => null,
  shared: (k: string) => (k === "coordinator.slots" ? slots : undefined), setShared: () => {}, layoutOptions: () => options, layout: () => ({}), settings: () => ({}), machines: () => [], agents: () => [], focused: () => null,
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

beforeEach(() => { options = {}; built.length = 0; });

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
const header = (hovered: boolean, width = 600) => { built.length = 0; const v: any = new (Pane as any)(); v.width = width; v.hovered = hovered; v.draw(cx); };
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
    expect([e.kids, said(e, "bg"), said(e, "text_color")]).toEqual([["npm"], [], ["foregroundbd"]]);
  });
  test("no word moves when the keyboard goes to another pane", () => {
    const box = () => name().calls.filter(([n]: [string]) => !["bg", "text_color", "child"].includes(n));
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
    const e = byId("pane-needs-p1"), row = byId("pane-head-p1").kids;
    expect([has(e, "bg"), said(e, "text_color"), e.kids[1], said(e.kids[0], "bg")]).toEqual([false, ["foreground"], "Needs you", ["blocked"]]);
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
    const chip = alpha(said(name(), "bg")[0] as string), branch = said(byId("pane-branch-p1"), "text_color");
    panes = [terminal({ focused: false }), second({ focused: true })];
    const beside = alpha(said(name(), "text_color")[0] as string);
    expect([branch, said(byId("pane-branch-p1"), "text_color")]).toEqual([["muted"], ["foregroundbd"]]);
    for (const t of [{ background: "#17191d", foreground: "#eeeeef", muted: "#98999b" }, { background: "#ffffff", foreground: "#1b1b1e", muted: "#69696b" }]) {
      const bg = rgb(t.background), fg = rgb(t.foreground), veiled = (c: number[]) => over(bg, c, 0.18);
      const filled = over(fg, bg, chip);
      expect(ratio(filled, bg)).toBeGreaterThan(1.35);   // the chip itself is seen
      for (const text of [ratio(fg, filled), ratio(rgb(t.muted), bg), ratio(veiled(over(fg, bg, beside)), bg)]) expect(text).toBeGreaterThanOrEqual(4.5);
    }
  });
  test("with the switch off: no chip, the words, fill and colours of before", () => {
    options = OFF;
    panes = [terminal({ status: "blocked" }), second()];
    expect(name()).toBeUndefined();
    expect(byId("pane-needs-p1")).toBeUndefined();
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
    const row = byId("pane-head-p1").kids;
    expect(row[row.indexOf(byId("pane-branch-p1")) - 1].kids).toEqual(["/dev/shop-site"]);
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
  test("a long branch is cut before the folder, both before the name and the state; under the pointer the folder goes first", () => {
    options = ON;
    panes = [terminal({ branch: "task/" + "long-name-".repeat(12), status: "blocked" })];
    const row = (hovered: boolean) => {
      draw(hovered);
      const e = byId("pane-branch-p1"), folder = built.find((x) => x.kids[0] === "/dev/shop-site");
      expect([has(byId("pane-name-p1"), "flex_none"), has(byId("pane-needs-p1"), "flex_none"), has(e, "flex_none"), has(folder, "flex_none")]).toEqual([true, true, false, false]);
      expect([said(e, "min_w"), said(folder, "min_w")]).toEqual([[0], [0]]);
      return [said(folder, "flex_shrink")[0], said(e, "flex_shrink")[0], said(e, "max_w")];
    };
    expect(row(false)).toEqual([1, 1000, [180]]);
    expect(row(true)).toEqual([1000, 1, []]);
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
