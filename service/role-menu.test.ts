// SF-186: a tab's Role… (mods/menu-tasks/role.js): who gets the item, the second menu, the window a role is written in, and what they
// write: a label on the session's terminal and the list of roles in Skepr's settings. Files and hc are fakes.
import { beforeEach, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";

const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: true, agent: true };
let props: any, terminals: any[], panes: any[], shared: any, settings: string | null, fail: string | null, stale: number;
const opened: any[] = [], closed: any[] = [], ran: any[] = [], hc: string[][] = [];
mock.module("herdr", () => fakeHerdr({
  spaces: () => [{ id: "sp1", name: "shop-site", machine: null, tabs: [{ id: "tb1", name: "Gift cards" }, { id: "tb2", name: "Other" }] }],
  panes: () => panes, terminals: () => terminals, agents: () => [], machines: () => [], keys: () => [], shared: (k: string) => shared[k],
  window: () => ({ platform: "macos" }), theme: () => new Proxy({}, { get: (_t, k) => String(k) }), settings: () => ({ dark: true }), layout: () => null, layoutOptions: () => ({}),
  props: () => props, appHome: () => "/app", home: () => "/h", exec: async () => ({ code: 1, stdout: "", stderr: "" }), knownAgents: async () => [],
  run: (...a: any[]) => { ran.push(a); }, openOverlay: (o: any) => { opened.push(o); }, closeOverlay: (o: any) => { closed.push(o); }, notify: (n: any) => { ran.push(["notify", n.title, n.body]); },
  hc: async (args: string[]) => {
    hc.push(args);
    if (fail) return { code: 1, stdout: "", stderr: fail };
    const k = terminals.find((x) => x.address === args[1]);
    for (const kv of args.slice(2)) { const [key, v] = [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)]; if (v) k.labels[key] = v; else delete k.labels[key]; }
    return { code: 0, stdout: "", stderr: "" };
  },
  readTextFile: async () => settings,
  writeTextFile: async (_p: string, text: string, expected: string | null) => { if (stale-- > 0) { settings = JSON.stringify({ ...JSON.parse(settings ?? "{}"), machines: { local: 1 } }); throw new Error("stale"); } if (expected !== settings) throw new Error("stale"); settings = text; },
}));
class Field {
  text: string; on_: any = {}; focused = 0;
  constructor(o: any) { this.text = o.value ?? ""; fields.push(this); }
  static new(o: any) { return new Field(o); }
  on(n: string, f: any) { this.on_[n] = f; } value() { return this.text; } focus() { this.focused++; } release() {} set_selected_range() {}
}
let fields: Field[] = [];
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: Field }));
const { default: Menu } = await import("../mods/menu-tasks/main.js");
const { rolesIn, KEPT } = await import("../mods/menu-tasks/role.js");

const cx: any = { notify() {}, stop_propagation() {}, sleep: () => new Promise(() => {}), timer: { after() {} }, focus_handle: () => ({ focus() {} }) };
const work: Promise<any>[] = [];
cx.spawn = (f: any) => { work.push(f(cx)); };
const settle = async () => { while (work.length) await work.shift(); };
const text = (e: any): string => (typeof e === "object" ? e.kids.map(text).join("") : String(e));
async function show(p: any) {
  props = { overlay: "o", ...p }; fields = [];
  const m: any = new Menu();
  m.init({}, cx); await settle();
  const draw = () => { built.length = 0; return m.render(cx); };
  let root = draw();
  const rows = (id: string) => { const out: any[] = []; for (let i = 0, r; (r = byId(`${id}-${i}`)); i++) out.push(r); return out; };
  const click = async (id: string) => { draw(); handler(byId(id)!, "on_click")!({}, cx); await settle(); };
  return { m, draw, words: (id = "role") => { draw(); return rows(id).map(text); }, checked: () => { draw(); return rows("role").filter((r) => built.some((e) => e.kind === "svg" && String(e.calls[0][1][0]).endsWith("check.svg") && inside(r, e))).map(text); },
    click, key: async (key: string) => { root = draw(); handler(root, "on_key_down")!({ key }, cx); await settle(); }, text: () => text(draw()) };
}
const inside = (r: any, e: any): boolean => r.kids.some((k: any) => k === e || (typeof k === "object" && inside(k, e)));
const own = () => JSON.parse(settings!).everywhere.own_roles;
const session = (address: string, labels: any = {}, more: any = {}) => ({ address, state: "live", status: "idle", program: CLAUDE, title: "Empty cart page", labels, ...more });

beforeEach(() => {
  opened.length = closed.length = ran.length = hc.length = 0; fail = null; stale = 0; shared = {};
  terminals = [session("t1"), session("t2")];
  panes = [{ pane: "p1", tab: "tb1", terminal: "t1", program: CLAUDE }, { pane: "p2", tab: "tb2", terminal: "t2", program: CLAUDE }];
  settings = JSON.stringify({ version: 1, everywhere: { tasks: { merge: "ask" }, own_roles: [{ name: "Copywriter", about: "you write the shop's words" }, { name: "Tester" }] } });
});

const tab = { tab: "tab", target: { id: "tb1", space: "sp1" } };
test("Role… is the tab menu's first row, with the look on and off, for a session with no role of Skepr's own", async () => {
  for (const calm of [{}, { "layout.options": { calm_look: true } }]) { shared = calm; expect((await show(tab)).words("mi")[0]).toBe("Role…"); }
  // behind a chat, and on another machine
  terminals = [session("vm-demo/t1", { "herdr.chat": "p1" })]; panes = [{ pane: "vm-demo/p1", tab: "tb1", mod: "chat" }];
  expect((await show(tab)).words("mi")[0]).toBe("Role…");
});

test("an Assistant, a Worker, a Reviewer, a Lead and a tab without a session don't get it", async () => {
  for (const labels of [{ "herdr.role": "coordinator", "herdr.tab": "tb1" }, { "herdr.task": "SHOP-4" }, { "herdr.role": "reviewer", "herdr.task": "SHOP-4" }]) {
    terminals = [session("t1", labels)];
    expect((await show(tab)).words("mi")).not.toContain("Role…");
  }
  terminals = [session("t1")]; shared = { "projects-sidebar.leads": ["t1"] };
  expect((await show(tab)).words("mi")).not.toContain("Role…");
  shared = {}; panes = [{ pane: "p1", tab: "tb1", terminal: "t1", program: { name: "zsh", shell: true } }];
  expect((await show(tab)).words("mi")).not.toContain("Role…");
});

test("it opens the second menu: No role, the roles used before, New role…", async () => {
  const m = await show(tab);
  await m.click("mi-0");
  expect(closed).toEqual(["o"]);
  expect(opened.map((o) => [o.mod, o.kind, o.props])).toEqual([["menu-tasks", "popup", { view: "role", terminal: "t1" }]]);
  const r = await show(opened[0].props);
  expect(r.words()).toEqual(["No role", "Copywriter", "Tester", "New role…"]);
  expect(r.checked()).toEqual(["No role"]);
});

test("a role picked is the session's label, with what it is for, and goes first in the list", async () => {
  const r = await show({ view: "role", terminal: "t1" });
  await r.click("role-2");
  expect(hc).toEqual([["label", "t1", "herdr.own-role=Tester", "herdr.own-role.about="]]);
  expect(own()).toEqual([{ name: "Tester" }, { name: "Copywriter", about: "you write the shop's words" }]);
  expect(JSON.parse(settings!).everywhere.tasks).toEqual({ merge: "ask" });
  expect(closed).toEqual(["o"]);
  const again = await show({ view: "role", terminal: "t1" });
  expect(again.checked()).toEqual(["Tester"]);
  await again.key("down"); await again.key("down"); await again.key("enter");
  expect(terminals[0].labels).toEqual({ "herdr.own-role": "Copywriter", "herdr.own-role.about": "you write the shop's words" });
  const last = await show({ view: "role", terminal: "t1" });
  expect(last.words()).toEqual(["No role", "Copywriter", "Tester", "New role…", "What it is for…"]);
  await last.click("role-0");
  expect(terminals[0].labels).toEqual({});
  expect(own().length).toBe(2); // the list keeps it
});

test("a new role: one clean line, first in the list; the name alone is enough", async () => {
  await (await show({ view: "role", terminal: "t1" })).click("role-3");
  expect(opened[0].props).toEqual({ view: "role-new", terminal: "t1" });
  const d = await show(opened[0].props);
  fields[0].text = "  Shop\n designer "; fields[1].text = "you own how the shop looks";
  await d.click("role-save");
  expect(terminals[0].labels).toEqual({ "herdr.own-role": "Shop designer", "herdr.own-role.about": "you own how the shop looks" });
  expect(own()[0]).toEqual({ name: "Shop designer", about: "you own how the shop looks" });
  const e = await show({ view: "role-new", terminal: "t2" });
  fields[0].text = "x".repeat(60);
  fields[0].on_.submit({}, cx); await settle();
  expect(terminals[1].labels).toEqual({ "herdr.own-role": "x".repeat(40) });
  // one used before, written again without its words, keeps them
  await show({ view: "role-new", terminal: "t2" });
  fields[0].text = "copywriter"; fields[0].on_.submit({}, cx); await settle();
  expect(terminals[1].labels).toEqual({ "herdr.own-role": "Copywriter", "herdr.own-role.about": "you write the shop's words" });
});

test("no name, or a role Skepr gives itself: the window says so and nothing is written", async () => {
  const d = await show({ view: "role-new", terminal: "t1" });
  for (const [name, says] of [["  ", "Write a name for the role."], ["lead", "Skepr gives this role itself."]]) {
    fields[0].text = name;
    await d.click("role-save");
    expect(d.text()).toContain(says);
  }
  expect([hc, closed]).toEqual([[], []]);
});

test("What it is for… changes the words for every session with the role, and can take them away", async () => {
  terminals = [session("t1", { "herdr.own-role": "Tester" }), session("t2", { "herdr.own-role": "Tester" }), session("t3", { "herdr.own-role": "Tester" }, { state: "exited" })];
  await (await show({ view: "role", terminal: "t1" })).click("role-4");
  const d = await show(opened[0].props);
  expect(d.text()).toContain("What Tester is for");
  fields[0].text = "you try every change";
  await d.click("role-save");
  expect(terminals.map((k) => k.labels["herdr.own-role.about"])).toEqual(["you try every change", "you try every change", undefined]);
  expect(own()[0]).toEqual({ name: "Tester", about: "you try every change" });
  const e = await show({ view: "role-new", terminal: "t1", edit: true });
  expect(fields[0].text).toBe("you try every change");
  fields[0].text = ""; await e.click("role-save");
  expect([terminals[0].labels, own()[0]]).toEqual([{ "herdr.own-role": "Tester" }, { name: "Tester" }]);
});

test("the settings file: changed meanwhile it is read again; unreadable it stays as it is; missing it is made", async () => {
  stale = 1;
  await (await show({ view: "role", terminal: "t1" })).click("role-2");
  expect([own()[0].name, JSON.parse(settings!).machines]).toEqual(["Tester", { local: 1 }]);
  settings = "{ broken";
  const d = await show({ view: "role-new", terminal: "t1" });
  fields[0].text = "Designer"; await d.click("role-save");
  expect([settings, terminals[0].labels["herdr.own-role"]]).toEqual(["{ broken", "Designer"]);
  expect(ran[0][1]).toBe("Designer isn't in the list of roles");
  settings = null;
  await show({ view: "role-new", terminal: "t1" }); fields[0].text = "Tester"; fields[0].on_.submit({}, cx); await settle();
  expect(own()).toEqual([{ name: "Tester" }]);
});

test("a session that ended meanwhile, or hc that fails: told, and the list stays", async () => {
  const before = settings;
  const r = await show({ view: "role", terminal: "t1" });
  fail = "Error: no such terminal";
  await r.click("role-1");
  fail = null; terminals = [];
  const s = await show({ view: "role-new", terminal: "t1" });
  fields[0].text = "Designer"; await s.click("role-save");
  expect(ran.map((x) => x[1])).toEqual(["The role wasn't changed", "The role wasn't changed"]);
  expect(settings).toBe(before);
});

test("what a file holds of the roles: clean names, none of Skepr's own, at most KEPT", () => {
  expect(rolesIn({ everywhere: { own_roles: [{ name: " Designer\n" }, { name: "Lead" }, "x", null, { about: "nobody" }] } })).toEqual([{ name: "Designer", about: "" }]);
  expect([rolesIn({}), rolesIn({ everywhere: { own_roles: "x" } }), rolesIn(null)]).toEqual([[], [], []]);
  expect(rolesIn({ everywhere: { own_roles: Array.from({ length: 30 }, (_, i) => ({ name: "r" + i })) } }).length).toBe(KEPT);
});
