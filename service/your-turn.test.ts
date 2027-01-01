// The person's turn from the keyboard (SF-269) in the Tasks panel: the next-wait key opens what waits, one after another, and
// the main key presses the open card's button once all of it was on screen. No window runs: gpui and herdr are stand-ins,
// and where things stand on screen is what this file says it is.
import { afterEach, beforeEach, expect, mock, setSystemTime, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";
import { unhurried } from "../test/limit";

let shown: Record<string, any> = {}, needs: any[] = [], reqs: Record<string, any> = {}, ran: any[] = [], opened: any[] = [], closed: any[] = [], said: any[] = [], wrote: any[] = [];
let overlays: any[] = [], pane = "p1", keys: string | null = null;
class Input {
  text = ""; on_: Record<string, any> = {};
  static new() { return new Input(); }
  on(k: string, f: any) { this.on_[k] = f; } value() { return this.text; } set_value(v: string) { this.text = v; } release() {}
  focus() { keys = "box"; this.on_.focus?.({}, cx); }
}
class Scroll {
  y = 0; view = 300; content = 100; to: number[] = [];
  static new() { return new Scroll(); }
  offset() { return { x: 0, y: this.y }; } viewport_size() { return { width: 300, height: this.view }; } content_size() { return { width: 300, height: Math.max(this.view, this.content) }; }
  scroll_to_item(i: number) { this.to.push(i); } release() {}
}
mock.module("herdr", () => fakeHerdr({
  agents: () => [{ address: "a1", name: "Assistant", space_name: "shop-site" }, { address: "a2", name: "Assistant", space_name: "shop-ops" }], panes: () => [], terminals: () => [], spaces: () => [], machines: () => [], props: () => undefined,
  appHome: () => "/app", home: () => "/h", theme: () => new Proxy({}, { get: (_t, k) => String(k) }), window: () => ({ platform: "macos", active: true }), focused: () => ({ pane }),
  settings: () => ({}), shared: (k: string) => (k === "tasks.group" ? "you" : k === "addons.off" ? [] : shown[k]), setShared: (k: string, v: any) => { shown[k] = v; },
  run: (...a: any[]) => { ran.push(a); if (a[0] === "pane.focus") keys = `pane:${a[1].pane}`; }, openOverlay: (o: any) => { opened.push(o); return `o${opened.length}`; }, closeOverlay: (id: any) => { closed.push(id); },
  layout: () => ({}), nextCommand: () => new Promise(() => {}), watchFolder: () => {}, notify: (n: any) => { said.push(n); return "n"; },
  readTextFile: async (p: string) => { const id = /req\/(.+)\.json$/.exec(p)?.[1]; return id && reqs[id] ? JSON.stringify(reqs[id]) : null; },
  writeTextFile: async (p: string, text: string) => { wrote.push([p, text]); },
  exec: async (cmd: string, args: string[] = []) => { if (cmd === "herdr-app") return { code: 0, stdout: JSON.stringify({ overlays }), stderr: "" }; wrote.push([cmd, ...args]); return { code: 0, stdout: "", stderr: "" }; },
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: Input, ScrollHandle: Scroll }));
mock.module("../mods/tasks/inbox.js", () => ({
  items: () => needs, ASKS: () => "/app/data/chat-asks", toAgent: (a: string) => { ran.push(["agent", a]); }, peekTerminal: () => {},
  reasonOf: () => "Waits", reqReason: () => "Asks", REASONS: {}, fit: (s: string) => s, tabOf: () => null,
}));
const { default: Tasks } = await import("../mods/tasks/main.js");
unhurried(Tasks);

let timers: { at: number; fn: any }[] = [], now = 0, panel: any, handles = 0, due = false;
const cx: any = {
  spawn: (fn: any) => { void Promise.resolve(fn(cx)).catch(() => {}); }, sleep: () => new Promise(() => {}), notify: () => { due = true; }, stop_propagation() {}, bind_keys() {},
  timer: { every: () => {}, after: (ms: number, fn: any) => { timers.push({ at: now + ms, fn }); } },
  focus_handle: () => { const id = `h${handles++}`; return { id, focus: () => { keys = id; }, is_focused: () => keys === id }; },
};
const LINE = 18, ROW = 40, CARD = 150;
// one frame, then what Herdr measures of it: each request's height and each line of an open text
function draw() {
  built.length = 0;
  panel.render(cx);
  for (const e of [...built]) {
    const id = String(e.calls.find(([n]: any) => n === "id")?.[1][0] ?? "");
    const size = handler(e, "on_size_change");
    if (/^request-\d+$/.test(id)) size!({ height: Number(id.slice(8)) === panel.openPart ? ROW + CARD : ROW }, cx);
    if (/^tk-.*detail-\d+$/.test(id)) size!({ height: LINE }, cx);
  }
  const a = panel.askSeen;
  if (a) { a.scroll.view = Math.min(panel.askRoom, a.count * LINE + 12); a.scroll.content = a.count * LINE + 12; }
}
// time goes by: timers run and answers come in, drawn as they do
async function pass(ms: number) {
  for (const end = now + ms; now < end;) {
    now = Math.min(end, now + 20);
    setSystemTime(new Date(now));
    const ripe = timers.filter((x) => x.at <= now);
    timers = timers.filter((x) => x.at > now);
    for (const x of ripe) x.fn(cx);
    for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
    if (ripe.length || due) { due = false; draw(); }
  }
  draw();
}
const words = () => built.flatMap((e) => e.kids.filter((k: unknown) => typeof k === "string")).join("\n");
const next = () => { shown["tasks.turn"] = { at: now, pane, tasks: shown["keyboard.holder"]?.who === "tasks" }; draw(); };
const key = (k: string, m: any = {}, more = {}) => { handler(byId("task-ask-keys")!, "on_key_down")!({ key: k, keystroke: k, modifiers: m, ...more }, cx); };
const cmdEnter = (more = {}) => key("enter", { platform: true }, more);
const answers = () => wrote.filter((w) => JSON.stringify(w).includes("behavior"));
const bash = (command: string) => ({ tool_name: "Bash", tool_input: { command } });
const ask = (id: string, terminal: string, req: any) => { reqs[id] = req; needs.push({ key: `ask:${id}`, kind: "ask", id, terminal, at: Number(id.split(".")[1]) * 1000 }); };
const ready = { id: 7, title: "Made-up task", state: "ready", space: "sp1", agents: [], started: 1000, ready_at: 3000, queued_at: 1, position: 1 };

beforeEach(async () => {
  shown = {}; needs = []; reqs = {}; ran = []; opened = []; closed = []; said = []; wrote = []; overlays = []; timers = []; pane = "p1"; keys = "pane:p1"; handles = 0;
  now = 1_900_000_000_000; setSystemTime(new Date(now));
  (globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  panel = new Tasks();
  panel.init({}, cx);
  panel.height = 800; panel.width = 360;
  await pass(60); // its own first read of the lists finds none
  panel.lists = [{ machine: null, folder: "/w/a", slug: "a", prefix: "AT", name: "Atlas", slots: 2, automations: [], tasks: [ready] }];
  panel.ready = true;
});
afterEach(() => { setSystemTime(); });

test("each press opens the next that waits, in the list's order, round to the first; the card it opens has the keyboard and shows it", async () => {
  ask("a.100.1", "a1", bash("make one"));
  ask("a.200.1", "a2", bash("make two"));
  await pass(100);
  expect(keys).toBe("pane:p1"); // nothing takes the keyboard by itself
  next(); await pass(400);
  expect(panel.openKey).toBe("ask:a.100.1");
  expect(keys).toBe(panel.cardFocus.id);
  expect(built.some((e) => e.calls.some(([n, a]: any) => n === "border_color" && a[0] === "accent"))).toBe(true);
  next(); await pass(400);
  expect(panel.openKey).toBe("ask:a.200.1");
  // the ready task: its Accept card, and the keyboard is back where it was before that
  next(); await pass(400);
  expect(opened.map((o) => [o.mod, o.props.ref])).toEqual([["accept-card", "AT-7"]]);
  expect(panel.openKey).toBe(null);
  expect(keys).toBe("pane:p1");
  next(); await pass(400);
  expect(closed).toEqual(["o1"]);
  expect(panel.openKey).toBe("ask:a.100.1");
});

test("Cmd+Enter allows what the open card asks, once, and the keyboard goes back when the key is let go", async () => {
  ask("a.100.1", "a1", bash("make one"));
  ask("a.200.1", "a2", bash("make two"));
  next(); await pass(1200);
  expect(words()).toContain("⌘⏎");
  cmdEnter();
  await pass(40);
  // still held: heard, and does nothing to the other request
  for (let i = 0; i < 40; i++) { cmdEnter({ is_held: true }); await pass(40); }
  expect(answers().length).toBe(1);
  expect(JSON.stringify(answers()[0])).toContain("a.100.1");
  expect(keys).not.toBe("pane:p1");
  await pass(900);
  expect(keys).toBe("pane:p1");
});

test("a press just as the card came, or a key held since before, allows nothing", async () => {
  ask("a.100.1", "a1", bash("make one"));
  next(); await pass(200);
  for (let i = 0; i < 40; i++) { cmdEnter(); await pass(40); }
  expect(answers()).toEqual([]);
  await pass(700);
  cmdEnter();
  await pass(40);
  expect(answers().length).toBe(1);
});

test("a request that takes the open one's place gets no press meant for it", async () => {
  ask("a.100.1", "a1", bash("make one"));
  next(); await pass(1200);
  needs = [];
  ask("a.300.1", "a1", bash("rm -r build"));
  await pass(60);
  cmdEnter();
  await pass(2000);
  cmdEnter();
  await pass(100);
  expect(answers()).toEqual([]);
});

test("a long request must be read to its end first: Space scrolls it, and says so until then", async () => {
  ask("a.100.1", "a1", bash(Array.from({ length: 80 }, (_, i) => `echo step ${i}`).join("\n")));
  next(); await pass(1200);
  expect(words()).toContain("Read to the end, then ⌘⏎");
  cmdEnter(); await pass(700);
  expect(answers()).toEqual([]);
  const scroll = panel.askSeen.scroll;
  for (let i = 0; i < 20 && scroll.y + scroll.view < scroll.content - 1; i++) {
    key("space");
    const to = scroll.to.at(-1);
    scroll.y = Math.min(scroll.content - scroll.view, 6 + (to + 1) * LINE - scroll.view + (to === 79 ? 6 : 0)); // as Herdr brings that line in
    await pass(60);
  }
  expect(words()).not.toContain("Read to the end");
  cmdEnter(); await pass(60);
  expect(answers().length).toBe(1);
});

test("one cut short is never allowed by the key", async () => {
  ask("a.100.1", "a1", bash("x".repeat(3000)));
  next(); await pass(1500);
  cmdEnter(); await pass(60);
  expect(answers()).toEqual([]);
  expect(words()).toContain("Too long for a key");
});

test("Esc closes the card and gives the keyboard back; a press in the panel keeps it there", async () => {
  ask("a.100.1", "a1", bash("make one"));
  next(); await pass(400);
  key("escape"); await pass(100);
  expect(panel.openKey).toBe(null);
  expect(keys).toBe("pane:p1");
  next(); await pass(400);
  handler(byId("task-requests-box")!, "on_mouse_down")!({}, cx);
  panel.closeOpen(cx); await pass(100);
  expect(keys).toBe(panel.listFocus.id);
});

test("a window open over the panel keeps the keyboard", async () => {
  ask("a.100.1", "a1", bash("make one"));
  overlays = [{ id: "x", kind: "dialog" }];
  keys = "dialog";
  next(); await pass(400);
  expect(panel.openKey).toBe("ask:a.100.1");
  expect(keys).toBe("dialog");
});

test("a wait that arrives takes \"Nothing waits on you\" away", async () => {
  const [list] = panel.lists;
  panel.lists = [{ ...list, tasks: [] }];
  due = true;
  await pass(100);
  shown.toasts = [{ key: "nothing-waits", title: "Nothing waits on you" }];
  panel.lists = [list];
  due = true;
  await pass(100);
  expect(shown.toasts).toEqual([]);
});

test("nothing waits: one line says so, and the keyboard stays", async () => {
  panel.lists[0].tasks = [];
  next(); await pass(3000);
  expect(said.map((n) => n.title)).toEqual(["Nothing waits on you"]);
  expect(keys).toBe("pane:p1");
});
