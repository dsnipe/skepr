// SF-232: the left panel of the one layout follows the Projects add-on's switch while the window is open (mods/tabs-tasks/left-panel.js),
// and the voice buttons' call starts whichever panel shows (voice-start.js). No window runs here: herdr is a stand-in, and the
// layout's file is one string that Herdr's layout() is read from, as its live reload does.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

const SHIPPED = readFileSync(new URL("../layouts/skepr.json", import.meta.url), "utf8");
let file = SHIPPED, kept: Record<string, any> = {}, wrote: string[] = [], refuse = 0, meanwhile: (() => void) | null = null;
let panes: any[] = [], spaces: any[] = [], ran: any[] = [];
mock.module("herdr", () => fakeHerdr({
  appHome: () => "/app", home: () => "/h", layout: () => JSON.parse(file), shared: (k: string) => kept[k], setShared: (k: string, v: any) => { kept[k] = v; },
  readTextFile: async (p: string) => (p === "/app/layouts/skepr.json" ? file : null),
  writeTextFile: async (p: string, text: string, was: string) => {
    if (refuse > 0) { refuse--; meanwhile?.(); }
    if (was !== file) throw new Error("changed since it was read");
    if (refuse < 0) throw new Error("read-only");
    wrote.push(p); file = text;
  },
  panes: () => panes, spaces: () => spaces, terminals: () => [], machines: () => [], settings: () => ({}), theme: () => ({}), window: () => ({ platform: "macos" }),
  run: (...a: any[]) => { ran.push(a); }, agents: () => [], focused: () => null,
  exec: async () => ({ code: 0, stdout: "", stderr: "" }),   // dirs.js asks the shell as it loads
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
const { LeftPanel, PANELS, panelOf } = await import("../mods/tabs-tasks/left-panel.js");
const { LEADS } = await import("../mods/tabs-tasks/core/roles.js");
const { LEAD_PLACES } = await import("../mods/tabs-tasks/lead-tab.js");
const { watchVoice } = await import("../mods/tabs-tasks/voice-start.js");

const node = (n: any, id: string): any => (n.id === id ? n : (n.children ?? []).map((c: any) => node(c, id)).find(Boolean));
const change = (f: (tree: any) => void) => { const t = JSON.parse(file); f(t); file = JSON.stringify(t); };
const panel = () => { const p: any = new LeftPanel(); p.ready = true; return p; };
const switchTo = (on: boolean) => { kept["addons.off"] = on ? [] : ["projects"]; };
beforeEach(() => { file = SHIPPED; kept = { layout: "skepr", "addons.off": [] }; wrote = []; refuse = 0; meanwhile = null; panes = []; spaces = []; ran = []; });

describe("the left panel", () => {
  test("off: plain spaces, on: projects again, and nothing else in the file changes", async () => {
    const p = panel();
    await p.follow();
    expect(wrote).toEqual([]);   // on, and shown already
    change((t) => { node(t, "sidebar").size = { px: 311 }; });
    const before = JSON.parse(file);
    switchTo(false);
    await p.follow();
    expect(node(JSON.parse(file), "spaces").content).toEqual(PANELS.plain);
    await p.follow();
    expect(wrote.length).toBe(1);
    switchTo(true);
    await p.follow();
    expect(JSON.parse(file)).toEqual(before);
  });

  test("not before the switches were read, nor in another layout", async () => {
    switchTo(false);
    const p = panel();
    p.ready = false;
    await p.follow();
    p.ready = true;
    kept.layout = "main";
    await p.follow();
    expect(wrote).toEqual([]);
  });

  test("a panel of the person's own stays", async () => {
    for (const own of [{ mod: "my-spaces" }, { mod: "projects-sidebar", props: { view: "spaces" } }, { mod: "spaces-chat", props: { dense: true } }]) {
      change((t) => { node(t, "spaces").content = own; });
      for (const on of [false, true]) { switchTo(on); await panel().follow(); }
      expect(node(JSON.parse(file), "spaces").content).toEqual(own);
    }
    change((t) => { node(t, "sidebar-lists").children = []; });
    expect(panelOf(JSON.parse(file))).toBeNull();
    await panel().follow();
    expect(wrote).toEqual([]);
  });

  test("Herdr wrote a size meanwhile: read again, both are kept", async () => {
    switchTo(false);
    refuse = 1;
    meanwhile = () => change((t) => { node(t, "sidebar").size = { px: 333 }; });
    await panel().follow();
    expect([node(JSON.parse(file), "sidebar").size, node(JSON.parse(file), "spaces").content]).toEqual([{ px: 333 }, PANELS.plain]);
  });

  test("a file that can't be written is tried again later, not at every look", async () => {
    switchTo(false);
    const p = panel(), said = console.error;
    console.error = () => {};
    try {
      refuse = -1;
      await p.follow(1000);
      refuse = 0;
      await p.follow(2000);
      expect(wrote).toEqual([]);
      await p.follow(12000);
      expect(wrote.length).toBe(1);
    } finally { console.error = said; }
  });

  test("the leads the panel with projects told are forgotten once it is gone, not before", async () => {
    const places = { machine: "mac-a", leads: { shop: { title: "Shop" } }, spaces: { site: "shop" }, titles: { site: "Shop" } };
    kept[LEADS] = ["t1"]; kept[LEAD_PLACES] = places;
    switchTo(false);
    const p = panel();
    await p.follow();
    expect([kept[LEADS], kept[LEAD_PLACES]]).toEqual([["t1"], places]);   // that panel may still draw, and would tell them again
    await p.follow();
    expect([kept[LEADS], kept[LEAD_PLACES]]).toEqual([[], { machine: "mac-a", leads: {}, spaces: {}, titles: {} }]);
  });
});

describe("the voice buttons' call", () => {
  test("starts in the shown space's chat; an old request, or one with Voice calls off (as shipped), doesn't", async () => {
    spaces = [{ id: "s1", name: "shop-site", active: true, machine: null, folder: "/dev/shop-site", tabs: [{ id: "t1", name: "Notes", active: true }, { id: "t2", name: "Cart", active: false }] }];
    panes = [{ pane: "p1", tab: "t1", mod: "files" }, { pane: "p2", tab: "t2", mod: "chat" }];
    kept["addons.experiments"] = ["calls"];
    kept["voice.startreq"] = { at: Date.now() - 1 };
    let look = () => {};
    watchVoice({ timer: { every: (_ms: number, job: any) => { look = () => job({}); } } });
    look();
    expect(kept["chat.callreq"]).toBeUndefined();
    kept["voice.startreq"] = { at: Date.now() };
    look();
    expect(kept["chat.callreq"]).toMatchObject({ pane: "p2", action: "start" });
    expect(ran).toContainEqual(["tab.select", { id: "t2" }]);
    delete kept["chat.callreq"];
    kept["addons.experiments"] = [];
    kept["voice.startreq"] = { at: Date.now() + 1 };
    look();
    expect(kept["chat.callreq"]).toBeUndefined();
  });
});
