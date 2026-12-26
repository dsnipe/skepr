// SF-210: Move to tab… (lib/move.js): a session goes beside what another tab of its space shows, still running. The menu is drawn as it is; the
// move runs against a small model of Herdr's panes, which can also fail or be slow at any step: the session must never be stopped or lost.
import { beforeEach, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";

const CLAUDE = { key: "claude", name: "Claude Code", agent: true };
let props: any, spaces: any[], panes: any[], terminals: any[], shared: any, front: any, fail: string[], away: string | null, steps: string[], toasts: any[], opened: any[], next: number, known: any[] = [];
const drop = (gone: any) => { panes = panes.filter((p) => p !== gone); if (!panes.some((p) => p.tab === gone.tab)) spaces = spaces.map((s) => ({ ...s, tabs: s.tabs.filter((t: any) => t.id !== gone.tab) })); };
function command(name: string, a: any) {
  steps.push([name, a.pane ?? a.terminal, a.place].filter(Boolean).join(" "));
  if (fail.includes(name) || fail.includes(`${name} ${a.place ?? "alone"}`)) return { error: `${name} failed` };
  if (name === "pane.focus") front = panes.find((p) => p.pane === a.pane) ?? front;
  if (name === "pane.close") drop(panes.find((p) => p.pane === a.pane));
  if (name === "terminal.park") { drop(panes.find((p) => p.terminal === a.terminal)); terminals.find((k) => k.address === a.terminal).keep = false; if (away) front = panes.find((p) => p.pane === away); }
  if (name === "terminal.keep") { const pane = `n${++next}`; if (!fail.includes("silent")) panes = [...panes, { pane, terminal: a.terminal, tab: a.place ? front.tab : "own", program: CLAUDE }]; return { pane }; }
  if (name === "pane.split") { const pane = `n${++next}`; panes = [...panes, { pane, mod: a.mod, tab: panes.find((p) => p.pane === a.pane).tab, terminal: null }]; return { pane }; }
  return {};
}
mock.module("herdr", () => fakeHerdr({
  spaces: () => spaces, panes: () => panes, terminals: () => terminals, agents: () => [], machines: () => [], keys: () => [],
  shared: (k: string) => shared[k], setShared: (k: string, v: any) => { shared[k] = v; }, focused: () => front && { tab: front.tab, pane: front.pane },
  window: () => ({ platform: "macos" }), theme: () => new Proxy({}, { get: (_t, k) => String(k) }), settings: () => ({ dark: true }), layout: () => null, layoutOptions: () => ({}),
  props: () => props, appHome: () => "/app", home: () => "/h", knownAgents: async () => known, openOverlay: (o: any) => { opened.push(o); }, closeOverlay: () => {},
  notify: (n: any) => { toasts.push(n); }, readTextFile: async () => null, writeTextFile: async () => {},
  run: (name: string, a: any) => { if (name.startsWith("tabs-tasks.")) steps.push(name); else command(name, a ?? {}); },
  exec: async (bin: string, argv: string[]) => {
    if (bin !== "herdr-app") return { code: 1, stdout: "", stderr: "" };
    const a: any = {};
    for (let i = 2; i < argv.length; i += 2) a[argv[i].slice(2)] = argv[i] === "--props" ? JSON.parse(argv[i + 1]) : argv[i + 1];
    const out: any = command(argv[1], a);
    return { code: out.error ? 1 : 0, stdout: JSON.stringify(out), stderr: "" };
  },
  hc: async (args: string[]) => {
    steps.push(args.join(" "));
    if (fail.includes(args[0])) return { code: 1, stdout: "", stderr: "no core" };
    const k = terminals.find((x) => x.address === args[1]);
    if (args[0] === "keep") k.keep = true;
    if (args[0] === "label") for (const kv of args.slice(2)) k.labels[kv.split("=")[0]] = kv.split("=")[1];
    return { code: 0, stdout: "", stderr: "" };
  },
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({}));
const { default: Menu } = await import("../mods/menu-tasks/main.js");
const { askedMove, askMove, movable, moveSession, placesFor } = await import("../mods/tabs-tasks/move.js");

const cx: any = { notify() {}, stop_propagation() {}, sleep: async () => {}, timer: { after() {} }, focus_handle: () => ({ focus() {} }), spawn: (f: any) => void f(cx) };
const session = (address: string, labels: any = {}, more: any = {}) => ({ address, state: "live", status: "idle", keep: true, program: CLAUDE, labels, ...more });
const at = (terminal: string) => panes.find((p) => p.terminal === terminal)?.tab ?? null;
const text = (e: any): string => (typeof e === "object" ? e.kids.map(text).join("") : String(e));

beforeEach(() => {
  shared = {}; fail = []; away = null; steps = []; toasts = []; opened = []; next = 0; props = null;
  spaces = [{ id: "sp1", name: "shop-site", tabs: [{ id: "tb1", name: "Assistant" }, { id: "tb2", name: "Lead" }, { id: "tb3", name: "Notes" }] }, { id: "sp2", name: "shop-data", tabs: [{ id: "tb9", name: "Work" }] }];
  terminals = [session("t1", { "herdr.role": "coordinator", "herdr.chat": "c1" }), session("t2", { "herdr.lead": "shop" }), session("t9")];
  panes = [{ pane: "c1", mod: "chat", tab: "tb1", terminal: null }, { pane: "p2", tab: "tb2", terminal: "t2", program: CLAUDE }, { pane: "p3", tab: "tb3", terminal: "t3", program: { name: "zsh", shell: true } }, { pane: "p9", tab: "tb9", terminal: "t9", program: CLAUDE }];
  front = panes[1];
});

test("a lead goes beside the Assistant: the tab is shown first, then it is parked and kept there, and core keep is on again", async () => {
  await moveSession({ terminal: "t2", tab: "tb1" }, cx);
  expect(steps).toEqual(["pane.focus c1", "terminal.park t2", "terminal.keep t2 right", "keep t2", "pane.focus n1"]);
  expect([at("t2"), terminals[1].keep, terminals[1].labels["herdr.lead"], toasts]).toEqual(["tb1", true, "shop", []]);
});

test("behind its chat: a chat there, the label, then the old chat closes", async () => {
  terminals[1].labels["herdr.chat"] = "c2";
  panes[1] = { pane: "c2", mod: "chat", tab: "tb2", terminal: null };
  await moveSession({ terminal: "t2", tab: "tb1" }, cx);
  expect(steps).toEqual(["pane.split c1", "label t2 herdr.chat=n1", "pane.focus n1", "pane.close c2"]);
  expect([terminals[1].labels["herdr.chat"], panes.filter((p) => p.mod === "chat").map((p) => [p.pane, p.tab]), shared["pane-chat.chats"]]).toEqual(["n1", [["c1", "tb1"], ["n1", "tb1"]], { t2: "n1" }]);
});

test("a chat whose label can't be changed stays where it was, and the new one goes", async () => {
  terminals[1].labels["herdr.chat"] = "c2";
  panes[1] = { pane: "c2", mod: "chat", tab: "tb2", terminal: null };
  for (const [what, left] of [["label", 1], ["pane.split", 1], ["pane.close", 2]] as [string, number][]) {
    const before = panes; terminals[1].labels["herdr.chat"] = "c2"; fail = [what]; toasts = [];
    await moveSession({ terminal: "t2", tab: "tb1" }, cx);
    const own = terminals[1].labels["herdr.chat"];
    expect(panes.some((p) => p.pane === own)).toBe(true); // never an agent whose chat is gone: the sweep would end it
    expect([panes.filter((p) => p.mod === "chat" && p.pane !== "c1").length, toasts.length]).toEqual([left, 1]);
    panes = before;
  }
});

test("nothing is parked until the tab is in front", async () => {
  fail = ["pane.focus"];
  await moveSession({ terminal: "t2", tab: "tb1" }, cx);
  expect([steps, at("t2"), toasts.length]).toEqual([["pane.focus c1"], "tb2", 1]);
});

test("Herdr can't put it there: a tab of its own, or at least its name, and it is kept", async () => {
  fail = ["terminal.keep right"];
  await moveSession({ terminal: "t2", tab: "tb1" }, cx);
  expect([at("t2"), terminals[1].keep, toasts[0].body]).toEqual(["own", true, expect.stringContaining("a tab of its own")]);
  beforeEachAgain();
  fail = ["terminal.keep"];
  await moveSession({ terminal: "t2", tab: "tb1" }, cx);
  expect([at("t2"), terminals[1].keep, toasts[0].body]).toEqual([null, true, expect.stringContaining("Claude Code")]);
});
const beforeEachAgain = () => { fail = []; steps = []; toasts = []; panes = [panes.find((p) => p.pane === "c1"), { pane: "p2", tab: "tb2", terminal: "t2", program: CLAUDE }]; spaces[0].tabs = [{ id: "tb1", name: "Assistant" }, { id: "tb2", name: "Lead" }]; front = panes[1]; };

test("a move that didn't finish is said: no pane shown, or not kept in Herdr's core", async () => {
  fail = ["silent"];
  await moveSession({ terminal: "t2", tab: "tb1" }, cx);
  expect([at("t2"), toasts[0].title, toasts[0].body]).toEqual([null, "The session wasn't moved", expect.stringContaining("Claude Code")]);
  beforeEachAgain();
  fail = ["keep"];
  await moveSession({ terminal: "t2", tab: "tb1" }, cx);
  expect([at("t2"), toasts.map((t) => t.title)]).toEqual(["tb1", ["The session may not outlive a restart"]]);
});

test("the person went to another tab meanwhile: it opened there, and says so", async () => {
  away = "p3";
  await moveSession({ terminal: "t2", tab: "tb1" }, cx);
  expect([at("t2"), toasts.map((t) => t.title)]).toEqual(["tb3", ["The session is in another tab"]]);
});

test("only a session of the person's, on this computer, and only to a tab of its space", async () => {
  expect(placesFor(terminals[1]).map((t: any) => t.id)).toEqual(["tb1", "tb3"]);
  expect(placesFor(terminals[2])).toEqual([]); // its space has no other tab
  for (const [labels, more] of [[{ "herdr.role": "coordinator" }, {}], [{ "herdr.task": "SHOP-4" }, {}], [{ "herdr.role": "reviewer" }, {}], [{}, { state: "exited" }], [{}, { parent: "t1" }], [{}, { program: { name: "zsh" } }]] as any[])
    expect(movable(session("t2", labels, more))).toBe(false);
  expect(movable(session("vm-demo/t2"))).toBe(false);
  for (const ask of [{ terminal: "t2", tab: "tb9" }, { terminal: "t2", tab: "tb2" }, { terminal: "t7", tab: "tb1" }, { terminal: "t1", tab: "tb2" }]) await moveSession(ask, cx);
  expect([steps, toasts.length]).toEqual([[], 4]);
});

test("the menus: the tab's and the pane's offer it, the second one lists the tabs, a choice asks the tab bar once", async () => {
  const show = (p: any) => { props = { overlay: "o", ...p }; const m: any = new Menu(); m.init({}, cx); const draw = () => { built.length = 0; return m.render(cx); }; draw(); return { m, draw }; };
  const words = (id: string) => { const out: string[] = []; for (let i = 0, r; (r = byId(`${id}-${i}`)); i++) out.push(text(r)); return out; };
  show({ tab: "tab", target: { id: "tb1", space: "sp1" } });
  expect(words("mi")).not.toContain("Move to tab…"); // the Assistant's tab
  // a right click on the lead's row, beside the Assistant: about the lead, never the Assistant
  const was = panes; panes = [panes[0], { ...panes[1], tab: "tb1" }, panes[2]];
  show({ tab: "tab", target: { id: "tb1", space: "sp1", terminal: "t2" } });
  expect(words("mi")).not.toContain("Edit instructions…");
  handler(byId(`mi-${words("mi").indexOf("Move to tab…")}`)!, "on_click")!({}, cx);
  expect(opened.at(-1).props).toEqual({ view: "move", terminal: "t2" });
  known = [{ key: "claude", name: "Claude Code", run: ["claude"], installed: true }];
  const { draw } = show({ tab: "tab", target: { id: "tb1", space: "sp1", terminal: "t2" } });
  await Bun.sleep(1); draw();
  handler(byId(`mi-${words("mi").findIndex((w) => w.startsWith("Switch agent"))}`)!, "on_click")!({}, cx);
  expect(opened.at(-1).props).toEqual({ view: "agents", terminal: "t2" });
  known = []; panes = was;
  show({ tab: "pane", target: { pane: "p3", terminal: "t3" } });
  expect(words("mi")).not.toContain("Move to tab…"); // a shell
  show({ tab: "pane", target: { pane: "p2", terminal: "t2" } });
  expect(words("mi")).toContain("Move to tab…");
  show({ tab: "tab", target: { id: "tb2", space: "sp1" } });
  const i = words("mi").indexOf("Move to tab…");
  handler(byId(`mi-${i}`)!, "on_click")!({}, cx);
  expect(opened.at(-1).props).toEqual({ view: "move", terminal: "t2" });
  show(opened.at(-1).props);
  expect(words("move")).toEqual(["Assistant", "Notes"]);
  handler(byId("move-0")!, "on_click")!({}, cx);
  expect(steps).toEqual(["tabs-tasks.move"]);
  expect([askedMove(), askedMove()]).toEqual([expect.objectContaining({ terminal: "t2", tab: "tb1" }), null]);
  askMove("t2", "tb1"); shared["tabs-tasks.move"].at -= 60_000;
  expect(askedMove()).toBeNull();
});
