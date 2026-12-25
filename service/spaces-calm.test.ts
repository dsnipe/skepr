// SF-194: the plain sidebar (mods/spaces-chat) with the Calm look on shows what the panel with projects does: the sessions of the
// space you are in, every other space on one line, states as words, each session's role. With the look off nothing changes.
// No window runs here: gpui and herdr are stand-ins that keep what was built.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";

let calmOn = true;
let px = 300;
let data: any = {};
let ran: unknown[][] = [];
let order: string[][] = [];
const state = new Map<string, unknown>();
const stored = new Map<string, string>();
mock.module("herdr", () => fakeHerdr({
  props: () => ({}), theme: () => new Proxy({}, { get: (_t, k) => `#${String(k)}` }), window: () => ({ platform: "linux" }),
  layoutOptions: () => (calmOn ? { calm_look: true } : {}),
  shared: (k: string) => state.get(k), setShared: (k: string, v: unknown) => { state.set(k, v); },
  run: (...a: unknown[]) => { ran.push(a); }, openOverlay: (a: unknown) => { ran.push(["openOverlay", a]); },
  setAgentOrder: (list: string[]) => { order.push(list); },
  layout: () => ({ id: "root", children: [{ id: "sidebar", size: { px } }] }),
  settings: () => ({}), spaces: () => data.spaces, agents: () => data.agents, panes: () => data.panes, terminals: () => data.terminals,
  machines: () => [], focused: () => data.focused, knownAgents: () => [],
  appHome: () => "/nonexistent-app", home: () => "/nonexistent-home", readTextFile: async () => null, nextCommand: () => new Promise(() => {}),
  exec: async () => ({ code: 1, stdout: "", stderr: "" }), hc: async () => ({ code: 1, stdout: "", stderr: "" }), watchFolder: () => {},
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
(globalThis as any).localStorage = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => { stored.set(k, v); }, removeItem: (k: string) => { stored.delete(k); } };

const { default: Spaces } = await import("../mods/spaces-chat/main.js");
const cx: any = new Proxy({ timer: { every: () => {}, after: () => {} } }, { get: (t, k) => (t as any)[k] ?? (() => {}) });

const agent = (address: string, tab: string, status = "idle", over: any = {}) => ({ address, pane: `p-${address}`, space: null, tab, tab_name: over.name ?? "", program: { agent: true, name: "claude" }, status, focused: false, ...over });
const record = (address: string, labels: Record<string, string> = {}, over: any = {}) => ({ address, state: "live", program: { agent: true, name: "claude" }, labels, turn: 0, ...over });
const tab = (id: string, name: string, active = false) => ({ id, name, active });
const space = (id: string, name: string, tabs: any[], active = false) => ({ id, name, active, machine: null, named: true, tabs, folder: `/tmp/${name}` });

// Every text built under an element, in order.
const texts = (el: any): string[] => (el?.kids ?? []).flatMap((k: any) => (typeof k === "string" ? [k] : texts(k)));
const said = (id: string) => texts(byId(id)).join(" ");
const ids = (): string[] => built.flatMap((e: any) => e.calls.filter(([n]: [string]) => n === "id").map(([, a]: [string, any[]]) => String(a[0])));
const draw = () => { const s: any = new Spaces(); s.init({}, cx); built.length = 0; order = []; const root = s.render(cx); return { s, root }; };
const redraw = (s: any) => { built.length = 0; order = []; return s.render(cx); };

beforeEach(() => {
  calmOn = true; px = 300; ran = []; order = []; state.clear(); stored.clear();
  data = {
    spaces: [
      space("s1", "shop-site", [tab("t1", "design", false), tab("t2", "Assistant")], true),
      space("s2", "shop-api", [tab("t3", "Assistant"), tab("t4", "retries")]),
      space("s3", "notes", [tab("t5", "Assistant")]),
    ],
    agents: [agent("a1", "t1", "idle", { name: "design" }), agent("a2", "t2", "working"), agent("a3", "t3", "blocked"), agent("a4", "t4", "working", { name: "retries" }), agent("a5", "t5", "idle")],
    terminals: [
      record("a1", { "herdr.own-role": "Designer" }), record("a2", { "herdr.role": "coordinator" }),
      record("a3", { "herdr.role": "coordinator" }, { status: "blocked" }), record("a4"), record("a5", { "herdr.role": "coordinator" }),
    ],
    panes: ["a1", "a2", "a3", "a4", "a5"].map((a, i) => ({ pane: `p-${a}`, tab: `t${i + 1}`, terminal: a })),
    focused: { tab: "t2" },
  };
});

describe("the open space lists its sessions, each with its role", () => {
  test("the Assistant's first, then the tabs; other spaces are one line", () => {
    draw();
    const rows = ids().filter((id) => id.startsWith("ag-"));
    expect(rows).toEqual(["ag-a2", "ag-a1"]);
    expect(said("who-a2")).toBe("Assistant");
    expect(said("who-a1")).toBe("Designer design");
    expect(said("state-a2")).toBe("working");
    expect(byId("state-a1")).toBeUndefined(); // idle says nothing
  });

  test("the lit row is the focused session's, not the space's", () => {
    data.agents[1].focused = true;
    draw();
    const bg = (id: string) => (byId(id) as any).calls.some(([n]: [string]) => n === "bg");
    expect(bg("ag-a2")).toBe(true);
    expect(bg("space-s1")).toBe(false);
    expect(bg("ag-a1")).toBe(false);
  });

  test("a click goes to the session's pane; a right click opens its tab's menu", () => {
    draw();
    handler(byId("ag-a1")!, "on_click")!({}, cx);
    handler(byId("ag-a1")!, "on_mouse_down")!({}, { stop_propagation: () => {} });
    expect(ran[0]).toEqual(["pane.focus", { pane: "p-a1" }]);
    expect(ran[1]).toEqual(["openOverlay", { mod: "menu-tasks", kind: "popup", width: 236, height: 239, props: { tab: "tab", target: { id: "t1", space: "s1", terminal: "a1" } } }]);
  });
});

test("two chats side by side in a tab: a row for each, each opens its own, and one is lit", () => {
  data.agents = data.agents.filter((a: any) => a.address !== "a1" && a.address !== "a2");
  data.terminals[0].labels["herdr.chat"] = "c1"; data.terminals[1].labels["herdr.chat"] = "c2";
  data.panes = [{ pane: "c2", tab: "t2", mod: "chat" }, { pane: "c1", tab: "t2", mod: "chat" }, ...data.panes.slice(2)];
  data.focused = { tab: "t2", pane: "c1" };
  draw();
  expect(ids().filter((id) => id.startsWith("ag-"))).toEqual(["ag-a2", "ag-a1"]);
  const bg = (id: string) => (byId(id) as any).calls.some(([n]: [string]) => n === "bg");
  expect([bg("ag-a2"), bg("ag-a1")]).toEqual([false, true]);
  handler(byId("ag-a2")!, "on_click")!({}, cx);
  expect(ran[0]).toEqual(["pane.focus", { pane: "c2" }]);
});

describe("another space is one line", () => {
  test("its name, who speaks there, the word; an arrow only with more than one session", () => {
    draw();
    expect(said("space-name-s2")).toContain("shop-api");
    expect(said("space-s2")).toBe("shop-api shop-api Assistant question"); // the name twice: a hidden bold copy holds its width
    expect(said("space-state-s2")).toBe("question");
    expect(said("space-who-s2")).toBe("Assistant");
    expect(byId("space-arrow-s2")).toBeDefined();
    expect(byId("space-arrow-s3")).toBeUndefined();
    expect(byId("space-arrow-s1")).toBeUndefined();
    expect(byId("space-state-s3")).toBeUndefined();
    expect(byId("ag-a3")).toBeUndefined();
  });

  test("the arrow opens its sessions, and it stays as left", () => {
    const { s } = draw();
    handler(byId("space-arrow-s2")!, "on_click")!({ }, { stop_propagation: () => {}, notify: () => {} });
    redraw(s);
    expect(byId("ag-a3")).toBeDefined();
    expect(byId("ag-a4")).toBeDefined();
    expect(JSON.parse(stored.get("spaces.opened")!)).toEqual(["s2"]);
    expect(byId("space-state-s2")).toBeUndefined(); // the rows say their own
    draw();
    expect(byId("ag-a3")).toBeDefined();
  });

  test("a narrow panel leaves out working and, beside a word, who says it; question takes a second line", () => {
    px = 200;
    data.spaces[0].active = false;
    data.spaces[1].active = true;
    draw();
    expect(byId("space-state-s1")).toBeUndefined();
    expect(byId("two-a3")).toBeDefined();
    expect(byId("state-a4")).toBeUndefined();
  });

  test("the rail has the dot alone", () => {
    px = 76;
    draw();
    expect(byId("space-state-s2")).toBeDefined();
    expect(texts(byId("space-state-s2"))).toEqual([]);
    expect(byId("ag-a2")).toBeUndefined();
    expect(order).toEqual([]);
  });
});

describe("what waits with no row is still said", () => {
  const worker = () => data.terminals.push(record("w1", { "herdr.task": "SHOP-7", "herdr.task.space": "s2" }, { parent: "a3", name: "card form" }));

  test("a worker's task, ready to accept, is counted with its space's sessions", () => {
    worker();
    data.terminals[2].status = "idle";
    data.agents[2].status = "idle";
    state.set("inbox.tasks", [{ kind: "merge", folder: "f", ref: "SHOP-7", title: "Card form", live: ["w1"], space: "s2" }]);
    draw();
    expect(said("space-state-s2")).toBe("ready");
    expect(byId("ag-w1")).toBeUndefined();
  });

  test("a worker at work again isn't ready, though its task still says so", () => {
    worker();
    data.terminals[2].status = "idle";
    data.agents[2].status = "idle";
    data.terminals[5].status = "working";
    state.set("inbox.tasks", [{ kind: "merge", folder: "f", ref: "SHOP-7", title: "Card form", live: ["w1"], space: "s2" }]);
    draw();
    expect(said("space-state-s2")).toBe("working");
  });

  test("words aren't counts: with red and green counts off, a stopped task is still said", () => {
    state.set("counts.red", false);
    state.set("counts.green", false);
    state.set("inbox.tasks", [{ kind: "stopped", folder: "f", ref: "SHOP-9", title: "Retries", live: [], tab: "t1", space: "s1" }]);
    draw();
    expect(said("space-state-s1")).toBe("error");
  });

  test("a stopped task, whose agent is gone, is on its space's line, and on the open space's too", () => {
    state.set("inbox.tasks", [{ kind: "stopped", folder: "f", ref: "SHOP-9", title: "Retries", live: [], tab: "t1", space: "s1" }]);
    draw();
    expect(said("space-state-s1")).toBe("error");
    handler(byId("space-state-s1")!, "on_click")!({}, { stop_propagation: () => {} });
    expect(ran.some(([name, a]) => name === "layout.select" && (a as any).child === "tasks")).toBe(true);
  });
});

describe("the keys and the switch off", () => {
  test("next agent walks the rows as drawn, other spaces' too", () => {
    draw();
    expect(order).toEqual([["a2", "a1", "a3", "a4", "a5"]]);
  });

  test("off, no session rows, words or order; on then off gives Herdr's order back", () => {
    calmOn = false;
    draw();
    expect(ids().some((id) => /^(ag-|space-state-|space-who-|space-arrow-)/.test(id))).toBe(false);
    expect(ids()).toContain("space-s1");
    expect(order).toEqual([]);
    calmOn = true;
    const { s } = draw();
    calmOn = false;
    redraw(s);
    expect(order).toEqual([[]]);
  });
});
