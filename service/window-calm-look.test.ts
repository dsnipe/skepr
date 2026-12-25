// Calm look (SF-180), a switch in Settings › Look: an option of the window's layout (lib/look.js). What the mods draw
// themselves with it on and off: the tab bar's line, the pane header (the chip, the branch, what waits), the message box's edge. The panels' own frames are in their
// render tests, the layouts in test/test_calm_look.py, how the web app hears of it (lib/bridge.js) in local.test.ts.
// No window runs here: gpui and herdr are stand-ins.
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, handler, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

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
      expect([byId("pane-name-p1"), byId("pane-needs-p1"), where, folder, branch].map((e) => has(e, "flex_none"))).toEqual([true, true, false, false, false]);
      expect([where, folder, branch].map((e) => said(e, "min_w")[0])).toEqual([0, 0, 0]);
      expect([said(folder, "flex_shrink"), said(branch, "flex_shrink"), said(branch, "max_w")]).toEqual([[1], [1000], [180]]);
      expect(Boolean(byId("ph-r-p1"))).toBe(hovered);   // the buttons, as today
    }
  });
  describe("a cut branch opens under a resting pointer", () => {
    let timers: [number, (cx: any) => void][];
    const ecx: any = { notify: () => {}, timer: { after: (ms: number, f: any) => { timers.push([ms, f]); } } };
    const now = Date.now;
    let clock = 0, v: any;
    // the window: the header drawn again after each event, as notify() does
    const again = () => { built.length = 0; v.draw(cx); };
    const event = (id: string, name: string, arg: unknown) => { handler(byId(id), name)!(arg, ecx); again(); };
    const move = (x: number) => event("pane-where-p1", "on_mouse_move", { local_position: { x, y: 9 } });
    const pass = (ms: number) => { clock += ms; for (const [, f] of timers.splice(0)) f(ecx); again(); };
    const buttons = () => Boolean(byId("ph-r-p1"));
    const open = () => { const [folder, branch] = byId("pane-where-p1").kids; return [said(folder, "flex_shrink")[0], said(branch, "flex_shrink")[0], said(branch, "max_w")]; };
    beforeEach(() => {
      timers = []; clock = 1000; Date.now = () => clock;
      options = ON;
      panes = [terminal({ branch: "task/" + "long-name-".repeat(12), program: { name: "Claude Code", agent: true, icon: "claude.png" } })];
      v = header(false, 900);
      event("pane-head-p1", "on_hover", true);
      event("pane-where-p1", "on_hover", true);
      event("pane-where-p1", "on_size_change", { width: 200, height: 18 });
    });
    afterEach(() => { Date.now = now; });

    test("the buttons first, then after a rest the branch in the folder's room and theirs; moving on brings them back", () => {
      move(100);
      expect([buttons(), open()]).toEqual([true, [1, 1000, [180]]]);
      pass(400);
      expect([buttons(), byId("pane-head-p1").kids.some((e: any) => e.kind === "image"), open()]).toEqual([false, false, [1000, 1, []]]);
      move(104);   // a hand that shakes
      expect(buttons()).toBe(false);
      move(130);
      expect([buttons(), open()]).toEqual([true, [1, 1000, [180]]]);
    });
    test("not while it moves, with one timer at a time", () => {
      move(100); clock += 300; move(150);
      expect(timers.length).toBe(1);
      pass(100);
      expect([buttons(), timers.map(([ms]) => ms)]).toEqual([true, [300]]);
      pass(300);
      expect([buttons(), timers.length]).toEqual([false, 0]);
    });
    test("where the buttons came under a still pointer they stay, to be pressed", () => {
      move(260);   // the two filled the header; with the buttons drawn they are 200 wide
      pass(400);
      expect(buttons()).toBe(true);
    });
    test("the pointer gone before or after: nothing opens, or it closes", () => {
      move(100);
      event("pane-where-p1", "on_hover", false);
      pass(400);
      expect(buttons()).toBe(true);
      event("pane-where-p1", "on_hover", true); move(100); pass(400);
      expect(buttons()).toBe(false);
      event("pane-head-p1", "on_hover", false);
      expect([v.reading, buttons(), open()]).toEqual([false, false, [1, 1000, [180]]]);
    });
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
