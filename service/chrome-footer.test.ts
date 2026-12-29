// SF-29: the sidebar's footer (mods/workspace-chrome-skepr). With props.row (Skepr's layout, a 36 px
// block) it is one row: Settings with an update dot, then Add machine as an icon with a tooltip; on the rail
// only the gear. Without row (a person's own layout) its rows stay as they were, dot rule included. Settings opens Skepr's (SF-263); Herdr's are a link in there.
// No window runs here, so gpui and herdr are stand-ins (service/fake-gpui.ts, service/fake-herdr.ts).
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";

let p: Record<string, unknown> = {};
let sidebarPx = 268;
let app: Record<string, unknown> = {};
const ran: unknown[][] = [], opened: unknown[] = [];
const theme = new Proxy({}, { get: (_t, k) => (k === "accent" ? "#accent" : "#000000") });
mock.module("herdr", () => fakeHerdr({
  props: () => p, theme: () => theme, window: () => ({ platform: "macos" }), shared: () => undefined, setShared: () => {},
  run: (...a: unknown[]) => { ran.push(a); }, openOverlay: (o: unknown) => { opened.push(o); }, updates: () => ({ app }),
  layout: () => ({ id: "root", children: [{ id: "sidebar", size: { px: sidebarPx } }] }),
  settings: () => ({}), spaces: () => [], appHome: () => "/nonexistent-app", readTextFile: async () => null,
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());

const { default: Chrome } = await import("../mods/workspace-chrome-skepr/main.js");
const draw = () => { built.length = 0; return new (Chrome as any)().render(); };
const said = (e: any, name: string) => e?.calls.filter(([n]: [string]) => n === name).map(([, a]: [string, unknown[]]) => a[0]);
const texts = (e: any): string[] => e.kids.flatMap((k: any) => (typeof k === "string" ? [k] : texts(k)));

describe("the footer in one row (props.row)", () => {
  beforeEach(() => { p = { footer: true, row: true }; sidebarPx = 268; app = {}; ran.length = 0; });

  test("Settings with its label on the left, Add machine as an icon with a tooltip", () => {
    const row = draw();
    expect(row.kind).toBe("h_flex");
    expect(texts(row)).toEqual(["Settings"]);
    expect(byId("skepr")).toBeUndefined();
    expect(said(byId("machine"), "tooltip")).toEqual(["Add machine"]);
    expect(byId("update-dot")).toBeUndefined();
    handler(byId("settings"), "on_click")!();
    handler(byId("machine"), "on_click")!();
    expect(ran).toEqual([["mod.open", { name: "machine-add-chat" }]]);
    expect(opened).toMatchObject([{ mod: "skepr-settings" }]);
  });

  test("a dot on Settings when an update is staged or can be downloaded", () => {
    for (const a of [{ ready: "1.2.3" }, { available: "1.2.3" }]) {
      app = a;
      draw();
      expect(byId("settings")!.kids).toContain(byId("update-dot"));
      expect(said(byId("update-dot"), "bg")).toEqual(["#accent"]);
    }
  });

  test("on the rail only the gear, its tooltip saying what waits", () => {
    sidebarPx = 76;
    app = { available: "1.2.3" };
    draw();
    expect(byId("machine")).toBeUndefined();
    expect(texts(byId("settings"))).toEqual([]);
    expect(said(byId("settings"), "tooltip")).toEqual(["Settings: an update is waiting"]);
    expect(byId("update-dot")).toBeDefined();
  });
});

describe("the footer without row (a person's own layout) is as before", () => {
  beforeEach(() => { p = { footer: true }; sidebarPx = 268; app = {}; });

  test("two rows with labels, no tooltips", () => {
    const col = draw();
    expect(col.kind).toBe("v_flex");
    expect(texts(col)).toEqual(["Settings", "Add machine"]);
    expect(said(byId("machine"), "tooltip")).toEqual([]);
  });

  test("its dot only for an update staged for a restart, as before", () => {
    app = { available: "1.2.3" };
    draw();
    expect(byId("settings")!.kids.filter((k: any) => typeof k !== "string" && k.kind === "div")).toEqual([]);
    app = { ready: "1.2.3" };
    draw();
    expect(byId("settings")!.kids.filter((k: any) => typeof k !== "string" && k.kind === "div").length).toBe(1);
  });
});
