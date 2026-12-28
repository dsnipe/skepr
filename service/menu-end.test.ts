// The menu's side of "End session…" and "Pin to the top" on a quiet session (SF-221): what mods/menu-tasks hands to the
// left panel that stays, which tests of the panel write by hand.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

let given: any = {}, kept: Record<string, any> = {}, ran: any[] = [], opened: any[] = [];
mock.module("herdr", () => fakeHerdr({
  home: () => "/h", appHome: () => "/app", hc: async () => ({ code: 0, stdout: "", stderr: "" }), readTextFile: async () => null,
  exec: async () => ({ code: 1, stdout: "", stderr: "" }), shared: (k: string) => kept[k], setShared: (k: string, v: any) => { kept[k] = v; },
  layout: () => ({}), settings: () => ({}), machines: () => [{ name: null, layout: "ready" }], agents: () => [], focused: () => null,
  theme: () => new Proxy({}, { get: (_t, k) => String(k) }), window: () => ({ platform: "macos" }), props: () => given, keys: () => [],
  panes: () => [], spaces: () => [], terminals: () => [], run: (...a: unknown[]) => { ran.push(a); }, openOverlay: (s: unknown) => { opened.push(s); },
  closeOverlay: () => {}, knownAgents: async () => [], nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());

const { default: Menu } = await import("../mods/menu-tasks/main.js");

const cx: any = { notify() {}, stop_propagation() {}, sleep: async () => {}, spawn: (f: any) => f(cx), timer: { after() {}, every() {} }, focus_handle: () => ({ focus() {} }) };
const END = { title: "End “trip plan”?", detail: "Its session ends.", verb: "End session", plan: "tab tb1  p1", name: "trip plan" };
// The small menu of a quiet session without a tab, and a press on one of its rows.
function press(label: string) {
  given = { tab: "session", target: { terminal: "vm-demo/t4", end: END }, overlay: "o1" };
  built.length = 0;
  const menu: any = new (Menu as any)();
  menu.init({}, cx); menu.draw(cx);
  const words = (e: any): string[] => e.kids.flatMap((k: any) => (typeof k === "object" ? words(k) : [String(k)]));
  const rows = built.filter((e) => e.calls.some(([n, a]: any) => n === "id" && /^mi-\d+$/.test(a[0]))).map((r) => words(r)[0]);
  expect(rows).toEqual(["Open", "Pin to the top", "Copy link", "End session…"]);
  menu.choose(rows.indexOf(label), cx);
}

describe("a quiet session's menu", () => {
  beforeEach(() => { kept = {}; ran = []; opened = []; });

  test("End session…: what was asked is put away, then the question, whose button runs the panel's command", () => {
    const before = Date.now();
    press("End session…");
    const box = kept["projects-sidebar.end"];
    expect(box).toEqual({ address: "vm-demo/t4", at: box.at, plan: END.plan, name: "trip plan" });
    expect(box.at).toBeGreaterThanOrEqual(before);
    expect(opened).toEqual([{ mod: "confirm-chat", kind: "dialog", width: 400, height: 168, props: {
      title: END.title, detail: END.detail, verb: END.verb, command: { name: "projects-sidebar.end" } } }]);
    expect(ran).toEqual([]);
  });

  test("Pin to the top: the address, and the panel's command", () => {
    press("Pin to the top");
    expect(kept["projects-sidebar.pin"]).toBe("vm-demo/t4");
    expect(ran).toEqual([["projects-sidebar.pin"]]);
  });
});
