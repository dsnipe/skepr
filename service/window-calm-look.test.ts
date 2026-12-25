// Calm look (SF-180), a switch in Settings › Look: an option of the window's layout (lib/look.js). What the mods draw
// themselves with it on and off: the tab bar's line, the branch in the pane header. The panels' own frames are in their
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

describe("the pane header's branch, which the hidden bottom row said", () => {
  const terminal = (more = {}) => ({ pane: "p1", terminal: "t1", tab: "tb1", cwd: "/dev/shop-site", branch: "main", title: "npm", program: null, ...more });
  const draw = (hovered = true) => { built.length = 0; const v: any = new (Pane as any)(); v.width = 600; v.hovered = hovered; v.draw(cx); return byId("pane-branch-p1")?.kids; };
  beforeEach(() => { panes = [terminal()]; terminals = []; slots = undefined; spaces = [{ id: "sp1", folder: "/dev/shop-site", branch: "main", tabs: [{ id: "tb1" }] }]; });

  test("with the switch off the header is as it was", () => {
    expect(draw()).toBeUndefined();
    options = OFF;
    expect(draw()).toBeUndefined();
  });
  test("Calm look: written after the folder while the pointer is on the header", () => {
    options = ON;
    expect(draw(false)).toBeUndefined();
    expect(draw()).toEqual(["main"]);
    panes = [terminal({ branch: null })]; spaces = [];
    expect(draw()).toBeUndefined();
  });
  test("a chat pane, whose parked agent has no branch in Herdr's lists: its space's folder's, never another folder's", () => {
    options = ON;
    panes = [{ pane: "p1", mod: "chat", terminal: null, tab: "tb1", title: "chat" }];
    const agent = (cwd: string) => [{ address: "t1", state: "live", status: "idle", cwd, title: "", program: { name: "Claude Code", agent: true }, labels: { "herdr.chat": "p1" } }];
    terminals = agent("/dev/shop-site");
    expect(draw()).toEqual(["main"]);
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
    expect(draw()).toEqual(["main"]);
  });
  test("a long branch gives way in a narrow pane, so the buttons and the switch stay in it", () => {
    options = ON;
    panes = [terminal({ branch: "task/" + "long-name-".repeat(12) })];
    draw();
    const e = byId("pane-branch-p1");
    expect([said(e, "min_w"), said(e, "max_w"), e.calls.some(([n]: [string]) => n === "flex_shrink_1"), e.calls.some(([n]: [string]) => n === "flex_none")]).toEqual([[0], [180], true, false]);
  });
});
