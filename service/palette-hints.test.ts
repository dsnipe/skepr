// SF-268: the key a menu row shows (mods/menu-tasks) is the key that does it here: the shown layout's own binding, and
// only on the tab, space or pane the key would act on.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

let given: any = {}, bound: any[] = [];
const spaces = [{ id: "sp1", active: true, tabs: [{ id: "tb1", active: true }, { id: "tb2" }] }, { id: "sp2", tabs: [{ id: "tb3", active: true }] }];
mock.module("herdr", () => fakeHerdr({
  home: () => "/h", appHome: () => "/app", hc: async () => ({ code: 0, stdout: "", stderr: "" }), readTextFile: async () => null,
  exec: async () => ({ code: 1, stdout: "", stderr: "" }), shared: (k: string) => (k === "layout" ? "skepr" : undefined), setShared: () => {},
  layout: () => ({}), settings: () => ({}), machines: () => [{ name: null, layout: "ready" }], agents: () => [], focused: () => null,
  theme: () => new Proxy({}, { get: (_t, k) => String(k) }), window: () => ({ platform: "macos" }), props: () => given, keys: () => bound,
  panes: () => [{ pane: "p1", tab: "tb1", focused: true }, { pane: "p2", tab: "tb1" }], spaces: () => spaces, terminals: () => [], run: () => {},
  openOverlay: () => {}, closeOverlay: () => {}, knownAgents: async () => [], nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());

const { default: Menu } = await import("../mods/menu-tasks/main.js");

const cx: any = { notify() {}, stop_propagation() {}, sleep: async () => {}, spawn: () => {}, timer: { after() {}, every() {} }, focus_handle: () => ({ focus() {} }) };
const key = (keys: string, action: string, section = "global") => ({ section, keys, action });
const words = (e: any): string[] => e.kids.flatMap((k: any) => (typeof k === "object" ? words(k) : [String(k)]));
// Each row of the menu as [its words…]: the label, then the key hint if it has one.
function rows(tab: string, target: any) {
  given = { tab, target, overlay: "o1" };
  built.length = 0;
  const menu: any = new (Menu as any)();
  menu.init({}, cx); menu.draw(cx);
  return built.filter((e) => e.calls.some(([n, a]: any) => n === "id" && /^mi-\d+$/.test(a[0]))).map(words);
}
const hint = (r: string[][], label: string) => r.find((w) => w[0] === label)?.[1];

describe("the key on a menu row", () => {
  beforeEach(() => {
    // Herdr's defaults, and Skepr's own for its layout.
    bound = [key("f2", "tab.rename"), key("shift-f2", "space.rename"), key("cmd-w", "tab.close"),
      key("f2", "tabs-tasks.rename-tab", "layout:skepr"), key("shift-f2", "tabs-tasks.rename-space", "layout:skepr")];
  });

  test("Rename on the shown tab and space: F2 and Shift+F2", () => {
    expect(hint(rows("tab", { id: "tb1" }), "Rename…")).toBe("F2");
    expect(hint(rows("space", { id: "sp1" }), "Rename…")).toBe("⇧F2");
  });

  test("on another tab or space no key: it would rename the one in front", () => {
    expect(hint(rows("tab", { id: "tb2" }), "Rename…")).toBeUndefined();
    expect(hint(rows("space", { id: "sp2" }), "Rename…")).toBeUndefined();
  });

  test("the layout's own key wins: rebound there, its key shows; taken there for something else, none", () => {
    bound = [key("f2", "tab.rename"), key("f2", "mine.thing", "layout:skepr"), key("alt-r", "tabs-tasks.rename-tab", "layout:skepr")];
    expect(hint(rows("tab", { id: "tb1" }), "Rename…")).toBe("⌥R");
    bound = [key("f2", "tab.rename"), key("f2", "mine.thing", "layout:skepr")];
    expect(hint(rows("tab", { id: "tb1" }), "Rename…")).toBeUndefined();
  });

  test("a pane's rows name keys only on the focused pane", () => {
    bound = [key("alt-enter", "pane.split:right"), key("alt-escape", "pane.close")];
    expect(hint(rows("pane", { pane: "p1", terminal: "t1" }), "Close pane")).toBe("⌥Esc");
    expect(hint(rows("pane", { pane: "p2", terminal: "t2" }), "Close pane")).toBeUndefined();
  });
});
