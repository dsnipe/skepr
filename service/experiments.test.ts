// SF-259: experiments (docs/experiments.md). Off, one is shown nowhere: not in Settings › General, a voice call, the Tasks menu; on, it is
// as any add-on. Its block in the layout goes and comes back while the window is open (mods/tabs-tasks/experiment-blocks.js), and
// nothing else in the file changes. No window runs here: herdr is a stand-in, the layout's file one string that layout() reads.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeHerdr } from "./fake-herdr";
import { built, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

const settings = join(mkdtempSync(join(tmpdir(), "skepr-experiments-")), "settings.json");
process.env.HERDR_TASK_SETTINGS = settings;
const everywhere = () => JSON.parse(readFileSync(settings, "utf8")).everywhere;
const keep = (e: any) => writeFileSync(settings, JSON.stringify({ everywhere: e }));

const SHIPPED = readFileSync(new URL("../layouts/skepr.json", import.meta.url), "utf8");
let files: Record<string, string> = {}, shared: Record<string, any> = {}, ran: any[] = [], refuse = "", given: any = {};
const LAY = "/app/layouts/skepr.json", KEPT = "/app/data/skepr/blocks.json";
mock.module("herdr", () => fakeHerdr({
  appHome: () => "/app", home: () => "/h", layout: () => JSON.parse(files[LAY]), shared: (k: string) => shared[k], setShared: (k: string, v: any) => { shared[k] = v; },
  readTextFile: async (p: string) => files[p] ?? null, run: (...a: any[]) => { ran.push(a); }, props: () => given, theme: () => ({}), settings: () => ({}),
  writeTextFile: async (p: string, text: string, was?: string) => {
    if (p === refuse) throw new Error("read-only");
    // as the app's: the old text has to be named, and none (or null) means a new file
    if ((was ?? null) !== (files[p] ?? null)) throw new Error("The file changed outside Herdr.");
    files[p] = text;
  },
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
const { ExperimentBlocks, PLACES, holder: held } = await import("../mods/tabs-tasks/experiment-blocks.js");
const BLOCK = PLACES.insights.node.id;
const holder = (t: any) => held(t, BLOCK);
const addons = await import("../lib/addons.js");
const W = await import("./window.ts");
const { pushBody } = await import("./settings.ts");
const V = await import("../core/voice.js") as any;
const { offeredTopics } = await import("../web/shared/alerts.ts");

const node = (n: any, id: string): any => (n.id === id ? n : (n.children ?? []).map((c: any) => node(c, id)).find(Boolean));
const tree = () => JSON.parse(files[LAY]);
const change = (f: (t: any) => void) => { const t = tree(); f(t); files[LAY] = JSON.stringify(t, null, 2); };
const tabs = () => node(tree(), "panel-body").children.map((c: any) => c.id);
const seen = () => JSON.parse(files[KEPT] ?? "{}")[BLOCK]?.state;
const panel = () => { const p: any = new ExperimentBlocks(); p.ready = true; return p; };
const turn = (on: boolean) => { shared["addons.experiments"] = on ? ["insights"] : []; };
beforeEach(() => { files = { [LAY]: SHIPPED }; shared = { layout: "skepr" }; ran = []; refuse = ""; given = {}; keep({}); });

describe("the block in the layout", () => {
  test("Skepr's layout has none; on, it is beside Tasks; off and on again, the file is the same", async () => {
    const p = panel();
    await p.follow();
    expect(files[LAY]).toBe(SHIPPED);
    expect(files[KEPT]).toBeUndefined();
    turn(true);
    await p.follow();
    expect(tabs()).toEqual(["files", "changes", "tasks", BLOCK, "artifacts"]);
    // the person's own: sizes, another order, a block of theirs
    change((t) => { node(t, "sidebar").size = { px: 311 }; const b = node(t, "panel-body"); b.children.unshift(b.children.splice(3, 1)[0]); b.children.push({ id: "mine", type: "block", content: { mod: "notes" } }); b.active = BLOCK; });
    const before = tree();
    await p.follow();
    turn(false);
    await p.follow();
    expect(tabs()).toEqual(["files", "changes", "tasks", "artifacts", "mine"]);
    expect([node(tree(), "panel-body").active, ran]).toEqual(["tasks", [["layout.hide", { id: "panel" }]]]);
    turn(true);
    await p.follow();
    expect(tree()).toEqual(before);
  });

  test("moved into a part of the person's own, it comes back there; that part gone, beside Tasks", async () => {
    turn(true);
    const p = panel();
    await p.follow();
    change((t) => { const b = node(t, "panel-body"); const [x] = b.children.splice(3, 1); t.children.push({ id: "right", type: "column", children: [{ id: "clock", type: "block", content: { mod: "clock" } }, { ...x, size: { px: 210 } }] }); });
    const before = tree();
    turn(false); await p.follow();
    expect(holder(tree())).toBeNull();
    turn(true); await p.follow();
    expect(tree()).toEqual(before);
    turn(false); await p.follow();
    change((t) => { t.children.pop(); });
    turn(true); await p.follow();
    expect(tabs()).toEqual(["files", "changes", "tasks", BLOCK, "artifacts"]);
  });

  test("one the person took out while it was on stays out", async () => {
    turn(true);
    const p = panel();
    await p.follow(); await p.follow();
    change((t) => { const b = node(t, "panel-body"); b.children = b.children.filter((c: any) => c.id !== BLOCK); });
    const own = files[LAY];
    await p.follow(); await panel().follow();
    expect(files[LAY]).toBe(own);
  });

  test("not before the switches were read, nor in another layout; a file that can't be written is tried again, not lost", async () => {
    turn(true);
    const p = panel();
    p.ready = false; await p.follow();
    p.ready = true; shared.layout = "main"; await p.follow();
    expect(files[LAY]).toBe(SHIPPED);
    shared.layout = "skepr";
    const said = console.error; console.error = () => {};
    try {
      refuse = LAY; await p.follow(1000);
      expect(seen()).toBeUndefined();
      refuse = ""; await p.follow(2000);
      expect(files[LAY]).toBe(SHIPPED);
      await p.follow(12000);
      expect([tabs().includes(BLOCK), seen()]).toEqual([true, "in"]);
    } finally { console.error = said; }
  });
});

test("the web app is told Dictation is off under its own name: 'voice' there is the call's plugin", () => {
  keep({});   // as shipped: calls off, Dictation on
  expect(W.offPlugins()).toEqual(["autopilot", "voice"]);
  keep({ off: ["voice"] });
  expect(W.offPlugins()).toEqual(expect.arrayContaining(["dictation", "voice"]));
  keep({});
});

describe("the switches", () => {
  const rows = () => W.switchRows(() => undefined).rows as any[];
  const keys = () => rows().map((r) => r.key);

  test("a fresh install: off, no row in Settings, and Settings says nothing of experiments", () => {
    expect(W.offList()).toEqual(["autopilot", "calls", "insights"]);
    expect(W.offPlugins()).toEqual(["autopilot", "voice"]);
    // the usage log's line and its Delete are an ordinary add-on's (SF-261)
    expect(JSON.stringify(rows().filter((r) => r.key !== "addon.usage"))).not.toMatch(/autopilot|insight|experiment|voice call|addon\.calls/i);
  });

  test("the usage log is on for everybody, with its switch and Delete; an off holds, of now and of when its id was insights", async () => {
    const m = JSON.parse(readFileSync(new URL("../lib/addons.json", import.meta.url), "utf8"));
    const says = (e: any) => { keep(e); shared["addons.off"] = e.off; shared["addons.experiments"] = e.experiments; return [W.usageOn(), !W.offList().includes("usage"), addons.on("usage")]; };
    expect(says({})).toEqual([true, true, true]);
    const at = keys().indexOf("addon.usage");
    expect([rows()[at].value, rows()[at].label, rows()[at].also.key]).toEqual(["on", "Usage log", "insights.delete"]);
    expect(rows()[at].hint).toMatch(/Stays on your machines/);
    expect(rows()[at].hint).not.toMatch(/experiment/);
    expect(addons.offered(m).map((a: any) => a.id)).toContain("usage");
    expect(says({ off: ["usage"] })).toEqual([false, false, false]);
    expect(says({ off: ["insights"] })).toEqual([false, false, false]);
    expect(rows().find((r) => r.key === "addon.usage").value).toBe("off");   // its line stays, to turn it on again
    expect(says({ off: ["insights"], experiments: ["usage"] })).toEqual([true, true, true]);   // turned on since, by the command
    expect(says({ experiments: ["usage"] })).toEqual([true, true, true]);
    expect(says({ off: ["usage"], experiments: ["usage"] })).toEqual([false, false, false]);
    // flipped, from the old form too
    for (const flip of [async (on: boolean) => { await W.setWindow("addon.usage", on ? "on" : "off", async (k, v) => { shared[k] = v; }); },
      async (on: boolean) => { const e = everywhere(); addons.flip("usage", on)(e); keep(e); }]) {
      says({ off: ["voice", "insights"] });
      await flip(true);
      expect([everywhere().off, shared["addons.off"], W.usageOn(), addons.on("usage")]).toEqual([["voice"], ["voice"], true, true]);
      await flip(false);
      expect([everywhere().off, shared["addons.off"], W.usageOn(), addons.on("usage")]).toEqual([["voice", "insights", "usage"], ["voice", "insights", "usage"], false, false]);
      // a linked machine with an older Skepr knows only the old id: what it is sent has both
      expect(JSON.parse(pushBody({ everywhere: everywhere() }, "vm-demo")).everywhere.off).toEqual(["voice", "insights", "usage"]);
    }
    // settings that can't be read may have it off: nothing is written then
    writeFileSync(settings, "{ not json");
    expect(W.usageOn()).toBe(false);
  });

  test("on: a row like any add-on's; switched off there, it is gone again and other switches stay", async () => {
    keep({ off: ["voice", "autopilot", "insights"], theme: "x" });   // an old off of autopilot says nothing now; insights is the usage log's
    const put: Record<string, any> = {};
    const set = async (k: string, v: unknown) => { put[k] = v; };
    await W.setWindow("addon.autopilot", "on", set);
    expect(everywhere()).toEqual({ off: ["voice", "autopilot", "insights"], theme: "x", experiments: ["autopilot"] });
    expect(put).toEqual({ "addons.experiments": ["autopilot"] });
    expect(W.offList()).toEqual(["voice", "usage", "calls", "insights"]);
    expect(keys()).toContain("addon.autopilot");
    expect(rows().find((r) => r.key === "addon.autopilot").hint).toContain("skepr experiments on autopilot brings it back");
    await W.setWindow("addon.autopilot", "off", set);
    expect(everywhere()).toEqual({ off: ["voice", "autopilot", "insights"], theme: "x" });
    expect(keys()).not.toContain("addon.autopilot");
  });

  test("the window's own switches (lib/addons.js) say the same", async () => {
    const m = JSON.parse(readFileSync(new URL("../lib/addons.json", import.meta.url), "utf8"));
    const offered = () => addons.offered(m).map((a: any) => a.id);
    shared["addons.off"] = ["insights", "voice"];
    expect([addons.on("insights"), addons.on("autopilot"), addons.on("voice"), addons.on("artifacts")]).toEqual([false, false, false, true]);
    expect(offered().filter((id: string) => addons.EXPERIMENTS.includes(id))).toEqual([]);
    const e: any = { off: ["voice"] };
    addons.flip("insights", true)(e);
    expect([addons.on("insights"), e, offered().includes("insights")]).toEqual([true, { off: ["voice"], experiments: ["insights"] }, true]);
    addons.flip("voice", true)(e);
    addons.flip("insights", false)(e);
    expect([addons.on("insights"), addons.on("voice"), e]).toEqual([false, true, { off: ["insights"] }]);   // an old off of its id is nobody's word now
  });
});

test("the Tasks menu has Insights only while it is on", async () => {
  const { default: Menu } = await import("../mods/tasks-menu/main.js");
  const cx: any = { focus_handle: () => ({ focus() {} }), notify() {} };
  const labels = () => { const m: any = new (Menu as any)(); m.init({}, cx); built.length = 0; m.render(cx); return built.flatMap((e: any) => e.kids.filter((k: any) => typeof k === "string")); };
  given = { menu: "group" };
  expect(labels()).not.toContain("Insights");
  turn(true);
  expect(labels()).toContain("Insights");
});

test("a voice call is told of an experiment only while it is on", () => {
  const all = (on: string[]) => JSON.stringify([V.agentSpec(on), V.opening("Tasks", on)]);
  expect(all([])).not.toMatch(/autopilot|insight/i);
  expect(all(["autopilot"])).toMatch(/autopilot_run/);
  expect(all(["autopilot"])).not.toMatch(/insight/i);
  expect(all(["usage"])).toBe(all([]));   // the usage log is never read on a call
  expect(V.specTag(V.agentSpec(["autopilot"]))).not.toBe(V.SPEC);
});

test("alerts on a device: no Autopilot row while it is off, or before that is known", () => {
  const ids = (off?: string[]) => offeredTopics(off).map((t) => t.id);
  for (const off of [undefined, ["autopilot"]]) expect(ids(off)).not.toContain("autopilot" as any);
  expect(ids(["voice"])).toContain("autopilot");
});
