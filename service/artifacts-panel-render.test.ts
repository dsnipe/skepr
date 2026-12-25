// The window's Artifacts panel drew a row for every artifact and each row asked Herdr for its lists again, so a long list
// was cut off by Herdr: "This view could not be re-rendered: interrupted". Counted, not timed: what one render asks Herdr
// for and how many elements it makes, at 200 and at 2000 artifacts, with All and with a search.
import { describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";
import { unhurried } from "../test/limit";

let query = "";
let viewed: string | null = null;
let viewedBase: string | undefined;
let openMods: string[] = [];
let calm = false;
const space = { id: "sp1", active: true, folder: "/h/shop-site", machine: null, tabs: [{ id: "t1" }] };
class Input { static new() { return new Input(); } on() {} value() { return query; } set_value(v: string) { query = v; } focus() {} }
// every call of Herdr copies what it gives back, so it is counted
let calls: Record<string, number> = {};
const herdr: Record<string, (...a: any[]) => any> = {
  spaces: () => [space],
  panes: () => [{ tab: "t1", terminal: true, cwd: "/h/shop-site", focused: true }, ...openMods.map((mod) => ({ tab: "t1", mod }))],
  agents: () => [{ address: "w1", program: { name: "Claude Code" } }],
  shared: (k: string) => (k === "artifacts.view" && viewed ? { mod: viewed, base: viewedBase } : undefined),
  layoutOptions: () => ({ calm_look: calm }), home: () => "/h", props: () => undefined, theme: () => new Proxy({}, { get: () => "#000" }),
};
mock.module("herdr", () => fakeHerdr({
  ...Object.fromEntries(Object.entries(herdr).map(([k, f]) => [k, (...a: any[]) => { calls[k] = (calls[k] ?? 0) + 1; return f(...a); }])),
  appHome: () => "/app", exec: async () => ({ code: 0, stdout: "", stderr: "" }), setShared: () => {}, closeOverlay: () => {}, watchFolder: () => new Promise(() => {}),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: Input }));
const { default: Artifacts } = await import("../mods/artifacts/main.js");
unhurried(Artifacts);

const cx: any = new Proxy({ spawn: () => {}, timer: { every: () => {} }, focus_handle: () => ({ focus: () => {} }) },
  { get: (t, k) => (t as any)[k] ?? (() => {}) });

// newest first, as herdr-artifact keeps them
const artifacts = (n: number) => Array.from({ length: n }, (_, i) => ({
  id: `a${i}`, title: i % 2 ? `Report ${i}` : `Board ${i}`, version: 1, at: 1_000_000 - i, publisher: "w1", folder: `/h/project-${i % 5}`,
}));

function panel(n: number) {
  query = ""; viewed = null; viewedBase = undefined; openMods = [];
  const t: any = new Artifacts();
  t.init({}, cx);
  t.items = artifacts(n);
  t.store = { folder: "/h/shop-site", name: "shop-site", path: "/s.json", machine: null };
  return t;
}
function render(t: any) {
  calls = {}; built.length = 0;
  t.render(cx);
  const rows = built.map((e) => e.calls.find(([k]: [string]) => k === "id")?.[1][0]).filter((id) => /^art-a\d+$/.test(id ?? ""));
  return { calls: { ...calls }, asked: Object.values(calls).reduce((a, b) => a + b, 0), elements: built.length, rows: rows as string[] };
}
const click = (id: string) => handler(byId(id)!, "on_click")!({}, new Proxy({ ...cx, stop_propagation: () => {} }, { get: (t, k) => (t as any)[k] ?? (() => {}) }));

describe("Artifacts: a render's work does not grow with the list", () => {
  for (const [what, all, q] of [["all folders", true, ""], ["all folders, a search", true, "report"], ["this folder", false, ""], ["a search by maker", true, "claude"]] as const) {
    test(what, () => {
      const at = (n: number) => { const t = panel(n); t.all = all; query = q; return render(t); };
      const small = at(200), big = at(2000);
      expect(big.calls).toEqual(small.calls);
      expect(big.asked).toBeLessThan(15);
      expect(big.elements).toBe(small.elements);
      expect(big.rows.length).toBe(50);
    });
  }

  test("a card of its own, but not with Calm look on", () => {
    const frame = () => { render(panel(1)); return byId("artifacts")!.calls.map(([n]: [string]) => n).filter((n: string) => ["rounded", "border_1", "border_color"].includes(n)); };
    expect(frame()).toEqual(["rounded", "border_1", "border_color"]);
    calm = true;
    expect(frame()).toEqual([]);
    calm = false;
  });

  test("Show more draws the next rows, and a new search starts from the newest again", () => {
    const t = panel(200);
    expect(render(t).rows.at(-1)).toBe("art-a49");
    click("art-more");
    expect(render(t).rows.length).toBe(100);
    query = "report";
    expect(render(t).rows.length).toBe(50);
  });

  test("no Show more line when everything is drawn", () => {
    render(panel(50));
    expect(byId("art-more")).toBeUndefined();
  });

  test("the search looks through every artifact, not only the drawn rows", () => {
    const t = panel(2000);
    query = "board 1998";
    expect(render(t).rows).toEqual(["art-a1998"]);
  });

  test("the artifact in the view and one open in a pane are drawn however old", () => {
    const t = panel(2000);
    viewed = "art-a1500"; openMods = ["art-a1900"];
    expect(render(t).rows.slice(-3)).toEqual(["art-a49", "art-a1500", "art-a1900"]);
  });

  test("an older version picked or open keeps its artifact's row", () => {
    const t = panel(2000);
    viewed = "art-a1500--v1"; viewedBase = "art-a1500"; openMods = ["art-a1900--v2"];
    expect(render(t).rows.slice(-3)).toEqual(["art-a49", "art-a1500", "art-a1900"]);
  });

  test("a render Herdr cut off is followed by the first rows only", () => {
    const t = panel(2000);
    render(t);
    click("art-more");
    expect(render(t).rows.length).toBe(100);
    t.rendering = true; // what a stopped render leaves: no finally ran
    expect(render(t).rows.length).toBe(50);
  });
});
