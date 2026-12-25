// SF-193: the window's top left corner (mods/workspace-chrome-skepr, the layouts' block "brand"): Skepr's own mark and
// name, the mark alone on the rail. No window runs here, so gpui and herdr are stand-ins (service/fake-gpui.ts,
// service/fake-herdr.ts).
import { beforeEach, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";

const ROOT = new URL("..", import.meta.url).pathname;
let dark: boolean | undefined = true;
let px = 391;
let win: Record<string, unknown> = {};
let state: Record<string, unknown> = {};
const ran: unknown[][] = [];
mock.module("herdr", () => fakeHerdr({
  props: () => ({}), theme: () => new Proxy({}, { get: (_t, k) => `#${String(k)}` }), window: () => win,
  shared: (k: string) => state[k], setShared: (k: string, v: unknown) => { state[k] = v; },
  run: (...a: unknown[]) => { ran.push(a); }, updates: () => ({ app: {} }),
  layout: () => ({ id: "root", children: [{ id: "sidebar", size: { px } }] }),
  settings: () => ({ dark }), spaces: () => [], appHome: () => "/nonexistent-app", readTextFile: async () => null,
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());

const { default: Chrome } = await import("../mods/workspace-chrome-skepr/main.js");
const draw = () => { built.length = 0; return new (Chrome as any)().render(); };
const texts = (e: any): string[] => e.kids.flatMap((k: any) => (typeof k === "string" ? [k] : texts(k)));
const said = (e: any, name: string) => e.calls.filter(([n]: [string]) => n === name).map(([, a]: [string, unknown[]]) => a[0]);
const images = () => built.filter((e) => e.kind === "image").map((e) => said(e, "src")[0]);
const DARK = "mods/workspace-chrome-skepr/skepr-on-dark.svg";
const LIGHT = "mods/workspace-chrome-skepr/skepr-on-light.svg";

beforeEach(() => { dark = true; px = 391; win = { platform: "macos" }; state = {}; ran.length = 0; });

test("the corner shows Skepr's mark at the size it is drawn for, and its name", () => {
  const row = draw();
  expect(texts(row)).toEqual(["Skepr"]);
  expect(images()).toEqual([DARK]);
  expect(said(built.find((e) => e.kind === "image"), "size")).toEqual([20]);
  expect(said(row, "pl")).toEqual([76]);
  for (const id of ["voice", "search", "sidebar-toggle"]) expect(byId(id)).toBeDefined();
});

test("the mark follows the theme, dark when Herdr doesn't say", () => {
  dark = false; draw(); expect(images()).toEqual([LIGHT]);
  dark = undefined; draw(); expect(images()).toEqual([DARK]);
});

test("both are the brand's own files", () => {
  for (const [f, master] of [[DARK, "on-dark-20"], [LIGHT, "on-light-20"]])
    expect(readFileSync(ROOT + f, "utf8")).toBe(readFileSync(`${ROOT}assets/brand/marks/${master}.svg`, "utf8"));
});

test("a narrow sidebar gives up the name, never the mark or a button", () => {
  px = 242; expect(texts(draw())).toEqual(["Skepr"]);
  px = 241; expect(texts(draw())).toEqual([]);
  expect(images()).toEqual([DARK]);
  for (const id of ["voice", "search", "sidebar-toggle"]) expect(byId(id)).toBeDefined();
  // no traffic lights: more room
  win = { platform: "linux" }; expect(texts(draw())).toEqual(["Skepr"]);
  win = { platform: "macos", fullscreen: true }; expect(texts(draw())).toEqual(["Skepr"]);
});

test("on a call Mute and End take the voice button's place, and more room", () => {
  state["chat.calls"] = { p1: { beat: Date.now() } };
  px = 274; expect(texts(draw())).toEqual(["Skepr"]);
  expect(byId("voice-end")).toBeDefined();
  px = 273; expect(texts(draw())).toEqual([]);
  expect(byId("voice-end")).toBeDefined();
});

test("the rail shows the mark alone, and a click on it opens the sidebar", () => {
  px = 44; win = { platform: "linux" }; state["sidebar.width"] = 300;
  const row = draw();
  expect(texts(row)).toEqual([]);
  expect(images()).toEqual([DARK]);
  expect(row.kids).toEqual([byId("sidebar-toggle")]);
  expect(said(byId("sidebar-toggle"), "accessibility_label")).toEqual(["Skepr, open the sidebar"]);
  handler(byId("sidebar-toggle"), "on_click")!();
  expect(ran).toEqual([["layout.resize", { id: "sidebar", px: 300 }]]);
});

test("on the macOS rail the traffic lights have the row; in full screen the mark has it", () => {
  px = 76; expect(draw().kids).toEqual([]);
  win = { platform: "macos", fullscreen: true }; draw(); expect(images()).toEqual([DARK]);
});
