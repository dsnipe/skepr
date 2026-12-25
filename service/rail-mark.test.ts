// SF-190: in a normal Mac window the three window buttons fill the collapsed panel's top row, so Skepr's mark stands in the row with
// the +, left of it (lib/rail-mark.js). Here in mods/spaces-chat; the panel with projects is in
// test/projects/sidebar/calm-team.test.js. No window runs here: gpui and herdr are stand-ins.
import { beforeEach, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";

let dark = true;
let px = 76;
let win: Record<string, unknown> = {};
const ran: unknown[][] = [];
const state = new Map<string, unknown>();
mock.module("herdr", () => fakeHerdr({
  props: () => ({}), theme: () => new Proxy({}, { get: (_t, k) => `#${String(k)}` }), window: () => win,
  shared: (k: string) => state.get(k), setShared: (k: string, v: unknown) => { state.set(k, v); },
  run: (...a: unknown[]) => { ran.push(a); }, layout: () => ({ id: "root", children: [{ id: "sidebar", size: { px } }] }),
  settings: () => ({ dark }), spaces: () => [{ id: "s1", name: "shop-site", active: true, machine: null, tabs: [], folder: "/tmp/x" }],
  agents: () => [], panes: () => [], terminals: () => [], machines: () => [], focused: () => null, knownAgents: () => [],
  appHome: () => "/nonexistent-app", home: () => "/nonexistent-home", readTextFile: async () => null, nextCommand: () => new Promise(() => {}),
  exec: async () => ({ code: 1, stdout: "", stderr: "" }), hc: async () => ({ code: 1, stdout: "", stderr: "" }), watchFolder: () => {},
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const { default: Spaces } = await import("../mods/spaces-chat/main.js");
const cx: any = new Proxy({ timer: { every: () => {}, after: () => {} } }, { get: (t, k) => (t as any)[k] ?? (() => {}) });
const draw = () => { const s: any = new Spaces(); s.init({}, cx); built.length = 0; return s.render(cx); };
const src = (e: any) => e.calls.find(([n]: [string]) => n === "src")?.[1][0];

beforeEach(() => { dark = true; px = 76; win = { platform: "macos" }; ran.length = 0; state.clear(); });

test("the mark stands left of the +, in its theme's colours; a click opens the panel at the width it had", () => {
  draw();
  const mark = byId("rail-mark")!, plus = byId("space-new")!;
  const row = built.find((e: any) => e.kids.includes(mark))!;
  expect((row as any).kids).toEqual([mark, plus]);
  expect(src((mark as any).kids[0])).toBe("mods/workspace-chrome-skepr/skepr-on-dark.svg");
  handler(mark, "on_click")!();
  state.set("sidebar.width", 300);
  handler(mark, "on_click")!();
  expect(ran).toEqual([["layout.resize", { id: "sidebar", px: 268 }], ["layout.resize", { id: "sidebar", px: 300 }]]);
  dark = false; draw();
  expect(src((byId("rail-mark") as any).kids[0])).toBe("mods/workspace-chrome-skepr/skepr-on-light.svg");
});

test("not where the top row has it, nor in a panel too narrow for both", () => {
  for (const [w, at] of [[{ platform: "macos", fullscreen: true }, 76], [{ platform: "linux" }, 44], [{ platform: "macos" }, 60], [{ platform: "macos" }, 300]] as const) {
    win = w; px = at; draw();
    expect(byId("rail-mark")).toBeUndefined();
    expect(byId("space-new")).toBeDefined();
  }
});
