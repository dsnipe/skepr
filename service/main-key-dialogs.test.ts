// The main key in the dialogs (SF-269): Cmd+Enter (Ctrl+Enter on Linux) presses Accept, or a confirmation's button, a dangerous
// one too; plain Enter never does that, nor a held key, nor a press as the dialog comes up. No window runs: stand-ins.
import { afterEach, beforeEach, expect, mock, setSystemTime, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";
import { redraws } from "./fake-redraws";

let w = redraws(), given: any = {}, ran: any[] = [], execs: string[][] = [], closed: any[] = [], platform = "macos", now = 0;
let terminals: any[] = [];
const ok = (o: unknown) => ({ code: 0, stdout: JSON.stringify(o), stderr: "" });
mock.module("herdr", () => fakeHerdr({
  home: () => "/h", appHome: () => "/app", shared: (k: string) => w.shared(k), setShared: (k: string, v: unknown) => w.setShared(k, v),
  exec: async (cmd: string, args: string[] = []) => { execs.push([cmd, ...args]); return ok({ ref: "AT-7", state: args.includes("accept") ? "done" : "ready", title: "Made-up task", summary: "Done", evidence: { git: false } }); },
  hc: async () => ok({}), readTextFile: async () => null, writeTextFile: async () => {}, layout: () => ({}), settings: () => ({}), machines: () => [], agents: () => [], panes: () => [], focused: () => null,
  spaces: () => [], terminals: () => terminals, knownAgents: async () => [], commands: () => [], keys: () => [], props: () => given, updates: () => ({ app: {} }),
  theme: () => new Proxy({}, { get: (_t, k) => String(k) }), window: () => ({ platform, active: true }), run: (...a: any[]) => { ran.push(a); }, notify: () => "n",
  closeOverlay: (id: any) => { closed.push(id); }, openOverlay: () => "o9", nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {} };
const { default: Accept } = await import("../mods/accept-card/main.js");
const { default: Confirm } = await import("../mods/confirm-chat/main.js");
const { default: Coordinator } = await import("../mods/coordinator/main.js");

const draw = (view: any) => w.mount(view, () => { built.length = 0; });
const press = (id: string, m: any = {}, more = {}) => handler(byId(id)!, "on_key_down")!({ key: "enter", keystroke: "enter", modifiers: m, ...more }, { stop_propagation() {}, notify() {}, spawn: (fn: any) => { void fn({ notify() {} }); } });
const wait = (ms: number) => { now += ms; setSystemTime(new Date(now)); };
const says = () => built.flatMap((e) => e.kids.filter((k: unknown) => typeof k === "string")).join("\n");
const CMD = { platform: true }, CTRL = { control: true };

beforeEach(() => { w = redraws(); given = {}; ran = []; execs = []; closed = []; terminals = []; platform = "macos"; built.length = 0; now = 1_900_000_000_000; setSystemTime(new Date(now)); });
afterEach(() => { setSystemTime(); });

const CLOSE = { title: "Close shop-site?", detail: "Its tabs close.", verb: "Close space", command: { name: "space.close", args: { id: "sp1" } }, overlay: "o1" };

test("a dangerous confirmation: plain Enter nothing, Cmd+Enter once it has been there a moment; its button shows the key", async () => {
  given = CLOSE;
  const v = draw(new (Confirm as any)()); await v.settle();
  expect(says()).toContain("⌘⏎");
  press("confirm", CMD); // on its way to what was there before
  wait(1000); press("confirm");
  expect(ran).toEqual([]);
  wait(1000); press("confirm", CMD);
  expect(ran).toEqual([["space.close", { id: "sp1" }]]);
  wait(40); press("confirm", CMD, { is_held: true });
  expect(ran.length).toBe(1);
});

test("a key held since before the confirmation came never runs it", async () => {
  given = CLOSE;
  const v = draw(new (Confirm as any)()); await v.settle();
  for (let i = 0; i < 60; i++) { press("confirm", CMD); wait(40); }
  expect(ran).toEqual([]);
});

test("one asked over another starts anew", async () => {
  given = CLOSE;
  const v = draw(new (Confirm as any)()); await v.settle();
  wait(1000);
  given = { ...CLOSE, title: "Close shop-ops?", command: { name: "space.close", args: { id: "sp2" } } };
  v.cx.notify(); await v.settle();
  wait(100); press("confirm", CMD);
  expect(ran).toEqual([]);
});

test("one that isn't dangerous keeps plain Enter; on Linux the main key is Ctrl+Enter", async () => {
  platform = "linux"; given = { ...CLOSE, danger: false };
  const v = draw(new (Confirm as any)()); await v.settle();
  expect(says()).toContain("Ctrl+⏎");
  wait(1000); press("confirm", CTRL);
  expect(ran.length).toBe(1);
  wait(1000); press("confirm");
  expect(ran.length).toBe(2);
});

test("the Accept card: only the main key accepts, once what it shows was read", async () => {
  given = { ref: "AT-7", folder: "/w/a", overlay: "o2" };
  const accepts = () => execs.filter((e) => e.includes("accept")).length;
  const v = draw(new (Accept as any)());
  await v.settle();
  expect(says()).toContain("⌘⏎");
  wait(100); press("accept-card", CMD);
  wait(1000); press("accept-card");
  expect(accepts()).toBe(0);
  wait(1000); press("accept-card", CMD); press("accept-card", CMD);
  await v.settle();
  expect(accepts()).toBe(1);
});

test("Close the Assistant? ends sessions: plain Enter nothing, the main key closes it", async () => {
  given = { view: "close", tab: "tab1", overlay: "o3" };
  const v = draw(new (Coordinator as any)()); await v.settle();
  wait(1000); press("close-coordinator");
  expect(closed).toEqual([]);
  wait(1000); press("close-coordinator", CMD);
  expect(closed).toEqual(["o3"]);
});
