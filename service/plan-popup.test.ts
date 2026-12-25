// The window's plan popup (SF-203): mods/chat-models in view "plan" with stand-in elements, and the chat's side of it
// (mods/chat planPart, openPlanPopup and planGone, taken from its text): the keyboard is the popup's while it is open,
// goes back to the message box once it closes, and a press on the pill doesn't open it again.
import { beforeEach, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, dispatch, element, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";
import * as core from "../core/machines.js";

const NOW = Date.now();
const read = { state: "ok", at: NOW, pause_at: 90, windows: [
  { name: "5-hour", used: 92, resets_at: NOW + 3600e3, at: NOW }, { name: "Weekly", used: 40, resets_at: NOW + 3 * 86400e3, at: NOW }] };
const shared = new Map<string, any>([["machines.stats", { "": { limits: { claude: read } } }]]);
const closed: string[] = [], opened: any[] = [];
let p: any;
let coveredBy = () => false;
mock.module("herdr", () => fakeHerdr({
  props: () => p, theme: () => new Proxy({}, { get: (_t, k) => String(k) }), home: () => "/nonexistent-home",
  shared: (k: string) => shared.get(k), setShared: (k: string, v: unknown) => { shared.set(k, v); },
  closeOverlay: (id: string) => { closed.push(id); }, openOverlay: (o: unknown) => { opened.push(o); return "o9"; },
  readTextFile: async () => null, writeTextFile: async () => {},
  exec: async (cmd: string) => (cmd === "herdr-app" ? { code: 0, stdout: JSON.stringify({ overlays: coveredBy() ? [{ id: "other", kind: "popup" }] : [] }), stderr: "" } : { code: 1, stdout: "", stderr: "" }),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
const { default: ModelMenu } = await import("../mods/chat-models/main.js");

let focused = 0;
const later: (() => void)[] = [];
const cx: any = { focus_handle: () => ({ focus: () => { focused++; } }), timer: { after: (_ms: number, f: () => void) => later.push(f) }, notify: () => {} };
const texts = (e: any): string[] => (typeof e === "string" ? [e] : e?.kids?.flatMap(texts) ?? []);

beforeEach(() => {
  built.length = 0; closed.length = 0; opened.length = 0; focused = 0;
  shared.delete(core.PLAN_OPEN); shared.delete(core.PLAN_CLOSED);
  p = { view: "plan", overlay: "o1", key: "p3", machine: null, cli: "claude", width: 300, height: 400, machineAt: { x: 1, y: 2 } };
});
const pop = () => {
  const m: any = new ModelMenu();
  m.init({}, cx);
  return { m, root: m.render(cx) };
};

test("open, it takes the keyboard and tells the chat; Esc closes it and goes no further", () => {
  const { root } = pop();
  expect(focused).toBeGreaterThan(0);
  expect(shared.get(core.PLAN_OPEN)).toEqual({ overlay: "o1", key: "p3" });
  let stopped = false;
  handler(root, "on_key_down")!({ key: "escape" }, { stop_propagation: () => { stopped = true; } });
  expect([closed, stopped]).toEqual([["o1"], true]);
});

test("closed by any way, it says which chat's it was", () => {
  const { m } = pop();
  m.close();
  expect(shared.get(core.PLAN_OPEN)).toBeNull();
  expect(shared.get(core.PLAN_CLOSED).key).toBe("p3");
});

test("it says the title, both limits, the sentence and the footer; Machine details opens the machine's popup", () => {
  const { root } = pop();
  const said = texts(root);
  for (const s of ["Claude limits", "5h", "92% used", "7d", "40% used", "Machine details ›"]) expect(said).toContain(s);
  expect(said.some((s) => s.startsWith("Tasks are paused and go on by themselves at"))).toBe(true);
  handler(byId("plan-pop-machine"), "on_click")!({}, { stop_propagation: () => {} });
  expect(closed).toEqual(["o1"]);
  expect(opened[0]).toMatchObject({ mod: "spaces-chat", kind: "popup", props: { view: "machine", machine: null } });
});

test("a press beside the card closes it, one on the card doesn't", () => {
  pop();
  dispatch(byId("plan-pop"), "on_mouse_down", cx);
  expect(closed).toEqual([]);
  dispatch(byId("plan-pop-area"), "on_mouse_down", cx);
  expect(closed).toEqual(["o1"]);
});

test("the keyboard's wait left from before the popup closed is forgotten: the next one asks at once", async () => {
  const { takeKeys, dropWait } = await import("../mods/chat/keyholder.js");
  const target = {}, takes: string[] = [], waits: (() => void)[] = [];
  let open = true, asked = 0;
  coveredBy = () => { asked++; return open; };
  const kcx: any = { spawn: (f: any) => f(kcx), sleep: () => new Promise<void>((r) => waits.push(r)) };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  takeKeys(kcx, target, () => takes.push("old"), () => false);
  await tick();
  open = false;
  takeKeys(kcx, target, () => takes.push("swapped"), () => false);
  await tick();
  expect([takes, asked]).toEqual([[], 1]); // the old one still sleeps
  dropWait(target);
  takeKeys(kcx, target, () => takes.push("new"), () => false);
  await tick();
  expect(takes).toEqual(["new"]);
  waits.forEach((r) => r());
  await tick();
  expect(takes).toEqual(["new"]);
});

// ---- the chat's side ----------------------------------------------------------------------------
const src = readFileSync(join(import.meta.dir, "../mods/chat/main.js"), "utf8");
const method = (name: string) => {
  const m = new RegExp(`\n  ${name}\\(([^)]*)\\) \\{\n([\\s\\S]*?)\n  \\}\n`).exec(src)!;
  return { args: m[1]!, body: m[2]! };
};
const run = (name: string, self: any, given: Record<string, unknown>, ...a: unknown[]) => {
  const { args, body } = method(name);
  const names = Object.keys(given);
  return new Function(...names, `return function (${args}) {\n${body}\n}`)(...names.map((n) => given[n])).apply(self, a);
};
const globals = () => ({
  ...core, ROUND: 28, shared: (k: string) => shared.get(k), setShared: (k: string, v: unknown) => { shared.set(k, v); }, closeOverlay: (id: string) => { closed.push(id); },
  openOverlay: (o: unknown) => { opened.push(o); }, div: () => element(), h_flex: () => element("h_flex"), svg: (s: string) => element(s),
});
const chat = (width = 600) => {
  const self: any = { width, kind: "claude", machine: null, areaKey: () => "p3", composerAt: { x: 100, y: 700, width: 500, height: 80 },
    planNow: () => core.planMeter({ limits: { claude: read } }, "claude", NOW) };
  for (const n of ["planUp", "openPlanPopup"]) self[n] = (...a: unknown[]) => run(n, self, globals(), ...a);
  return self;
};
const press = (self: any) => {
  const [pill] = run("planPart", self, globals(), { foreground: "fg", muted: "muted", hover: "hover" });
  handler(pill, "on_mouse_down")!({}, cx);
  return pill;
};
const click = (pill: any) => handler(pill, "on_click")!({}, { stop_propagation: () => {}, notify: () => {} });

test("the pill: short words under 480, none under 360", () => {
  expect(texts(press(chat()))).toContain(core.planMeter({ limits: { claude: read } }, "claude", NOW)!.pill.text);
  expect(texts(press(chat(470))).some((s) => s.startsWith("Until "))).toBe(true);
  expect(run("planPart", chat(359), globals(), {})).toEqual([]);
});

test("a press opens the popup above the message box, right edges together", () => {
  const self = chat();
  click(press(self));
  expect(opened[0]).toMatchObject({ mod: "chat-models", kind: "popup", frame: "none", width: 300, height: 400,
    at: { x: 300, y: 292 }, props: { view: "plan", key: "p3", cli: "claude" } });
});

test("a press on the pill while it is open closes it and doesn't open it again, even if Herdr closed it first", () => {
  const self = chat();
  shared.set(core.PLAN_OPEN, { overlay: "o1", key: "p3" });
  const pill = press(self);
  click(pill);
  expect([closed, opened]).toEqual([["o1"], []]);
  expect(shared.get(core.PLAN_OPEN)).toBeNull(); // even if the popup never says it closed
  // Herdr took the press for one beside the popup: gone before the click
  shared.set(core.PLAN_OPEN, null);
  shared.set(core.PLAN_CLOSED, { key: "p3", at: Date.now() });
  click(press(self));
  expect(opened).toEqual([]);
});

test("closed, the keyboard goes back to the message box; not if the person went elsewhere", () => {
  let taken = 0, elsewhere = false, dropped = 0;
  const self: any = { areaKey: () => "p3", takeBox: () => { taken++; }, cardKeys: () => false, pressMoved: false };
  const g = { ...globals(), dialogHolds: () => false, KEY_HOLDER: "keyboard.holder", keysElsewhere: () => elsewhere, liveHolder: (h: unknown) => h, dropWait: () => { dropped++; } };
  const gone = (focusedPane: boolean, showsBox = true) => { later.length = 0; run("planGone", self, g, focusedPane, showsBox, cx); later.forEach((f: any) => f(cx)); };
  shared.set(core.PLAN_CLOSED, { key: "p3", at: Date.now() });
  gone(true);
  expect([taken, dropped]).toEqual([1, 1]); // a wait left from before is forgotten: it asks at once
  gone(true); // once per close
  expect(taken).toBe(1);
  shared.set(core.PLAN_CLOSED, { key: "p3", at: Date.now() + 1 });
  gone(false);
  expect(taken).toBe(1);
  shared.set(core.PLAN_CLOSED, { key: "p9", at: Date.now() + 2 });
  gone(true);
  expect(taken).toBe(1);
  elsewhere = true;
  shared.set(core.PLAN_CLOSED, { key: "p3", at: Date.now() + 3 });
  run("planGone", { ...self, planGoneAt: 0 }, g, true, true, cx);
  expect(taken).toBe(1);
});
