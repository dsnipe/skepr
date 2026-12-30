// Jump's sessions (core/search.js, mods/jump/sessions.js, lib/recent.js): which it lists, in what order, how two of one
// role are told apart, the other keyboard layout, and going to one in its own tab. Invented names throughout.
import { beforeEach, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { arrange, listSessions, matches, remember, search } from "../core/search.js";

let store: Record<string, any> = {}, ran: any[] = [], on: any = null;
const tab = (id: string, name = "") => ({ id, name });
const SPACES = [
  { id: "sp1", folder: "/h/shop-site", machine: null, name: "shop-site", active: true, tabs: [tab("t-as"), tab("t-design"), tab("t-shell"), tab("t-view"), tab("t-slot")] },
  { id: "sp2", folder: "/h/docs-site", machine: null, name: "docs-site", active: false, tabs: [tab("t-lead"), tab("t-design2"), tab("t-plain")] },
];
const chat = (pane: string, t: string, name?: string) => ({ pane, tab: t, mod: "chat", ...(name ? { name } : {}) });
const PANES = [chat("c-as", "t-as"), chat("c-design", "t-design"), { pane: "p-shell", tab: "t-shell", terminal: "sh" },
  chat("c-view", "t-view", "lead-tab:docs@here"), chat("c-lead", "t-lead"), chat("c-design2", "t-design2"), chat("c-plain", "t-plain"), chat("c-slot", "t-slot")];
const term = (address: string, pane: string | null, labels: Record<string, string> = {}, more: any = {}) =>
  ({ address, state: "live", program: { name: "Claude Code", key: "claude" }, labels: { ...(pane ? { "herdr.chat": pane } : {}), ...labels }, ...more });
let TERMS: any[] = [];
const fresh = () => [
  term("as", "c-as", { "herdr.role": "coordinator" }),
  term("de1", "c-design", { "herdr.own-role": "Designer" }),
  term("lead", "c-lead"),
  term("de2", "c-design2", { "herdr.own-role": "Designer" }),
  term("plain", "c-plain"),
  term("sh", null, { "herdr.own-role": "Deployer" }, { program: { name: "zsh", key: "shell", shell: true } }),
  term("old", null, { "herdr.own-role": "Deployer" }, { state: "finished" }),
  term("rev", null, { "herdr.role": "reviewer", "herdr.task": "shop#4" }),
  term("work", null, { "herdr.task": "shop#4" }),
];

mock.module("herdr", () => fakeHerdr({
  spaces: () => SPACES, panes: () => PANES, terminals: () => TERMS, agents: () => [], machines: () => [], home: () => "/h", appHome: () => "/app",
  shared: (k: string) => store[k], setShared: (k: string, v: any) => { store[k] = v; }, focused: () => on,
  run: (name: string, args: any) => { ran.push([name, args]); }, closeOverlay: () => {}, props: () => ({ overlay: 1 }),
  exec: async () => ({ code: 0, stdout: "", stderr: "" }),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
const { default: Jump } = await import("../mods/jump/main.js");
const { here, visit, watchRecent } = await import("../mods/jump/recent.js");

beforeEach(() => {
  TERMS = fresh();
  ran = [];
  on = { space: "sp1", tab: "t-as", pane: "c-as" };
  store = {
    "projects-sidebar.leads": ["lead"],
    "projects-sidebar.lead-places": { machine: "here", leads: { docs: { title: "Docs rewrite", address: "lead", space: "sp2", tab: "t-lead" } }, spaces: { sp1: "docs", sp2: "docs" }, titles: { sp1: "Docs rewrite", sp2: "Docs rewrite" } },
    "coordinator.slots": { s1: { space: "sp1", tab: "t-slot", pane: "c-slot", folder: "/h/shop-site" } },
  };
});

// As the box opens: the tab on screen is visited, then the list is built.
function open(q = "") {
  const t: any = Object.create(Jump.prototype);
  Object.assign(t, { repos: new Map(), more: new Set(), lists: new Map(), arts: new Map() });
  t.here = here();
  visit(t.here);
  t.recent = store["jump.recent"] ?? [];
  const all = t.rows(q);
  const rows = all.filter((r: any) => r.kind === "session");
  return { t, all, rows, names: rows.map((r: any) => r.session) };
}

// every heading with its sessions, as drawn
const groups = (rows: any[]) => rows.reduce((out: any[], r: any) => {
  if (r.kind === "head") out.push([r.label]);
  else if (r.kind === "session") (out.at(-1) ?? out[out.push([""]) - 1]).push(r.session);
  return out;
}, []).filter((g: any[]) => g.length > 1);

test("lists leads and Assistants, then every other session open in the left panel, named or not; no ended, shell, worker or reviewer ones", () => {
  expect(groups(open().all)).toEqual([["Leads and Assistants", "as", "tab:t-slot", "lead"], ["Open sessions", "de1", "de2", "plain"]]);
  // the designers (a word's start) before "Claude Code" (the middle of one)
  expect(open("de").names).toEqual(["de1", "de2", "plain"]);
  expect(open("claude").names).toEqual(["plain"]);
});

test("in the left panel's order, as the panel says its rows", () => {
  const at = (space: string, tab: string, address?: string) => ({ space, tab, ...(address ? { address } : {}) });
  store["sidebar.stops"] = { all: [at("sp2", "t-lead", "lead"), at("sp2", "t-plain", "plain"), at("sp1", "t-design", "de1"), at("sp1", "t-as", "as"), at("sp2", "t-design2", "de2")] };
  expect(groups(open().all)).toEqual([["Leads and Assistants", "lead", "tab:t-slot", "as"], ["Open sessions", "plain", "de1", "de2"]]);
  // the Projects add-on off: what an older panel said is not used
  store["addons.off"] = ["projects"];
  expect(open().names.slice(0, 2)).toEqual(["as", "tab:t-slot"]);
});

test("a name says whose the session is: project, space and role; a lead by its project", () => {
  const label = Object.fromEntries(open().rows.map((r: any) => [r.session, r.label]));
  expect(label).toEqual({
    as: "Docs rewrite › shop-site · Assistant", "tab:t-slot": "Docs rewrite › shop-site · Assistant", lead: "Docs rewrite · Lead",
    de1: "Docs rewrite › shop-site · Designer", de2: "Docs rewrite › docs-site · Designer", plain: "Docs rewrite › docs-site · Claude Code",
  });
  const lead = open("lead").rows[0];
  expect([lead.project, lead.name, lead.sub]).toEqual(["Docs rewrite", "Lead", "docs-site"]);
  // the one on screen last
  expect(open("shop assist").names).toEqual(["tab:t-slot", "as"]);
  expect(open("assist shop").names).toEqual(["tab:t-slot", "as"]);
});

test("a whole name is on top of everything", () => {
  const found = open("docs rewrite lead").all;
  expect([found[0].label, found[1].session]).toEqual(["Best match", "lead"]);
});

test("is found by role, space and project, with two or three letters", () => {
  expect(open("des").names.sort()).toEqual(["de1", "de2"]);
  expect(open("lea").names).toEqual(["lead"]);
  expect(open("des docs-site").names).toEqual(["de2"]);
  expect(open("rewrite").names).toContain("lead");
});

test("letters typed in the other keyboard layout find too", () => {
  expect(open("дуфв").names).toEqual(["lead"]);
  expect(matches("дуфв", "Lead")).toBe(true);
  expect(search("вуы").rank("designer")).toBe(1);
  expect(matches("lead", "Designer")).toBe(false);
});

test("two sessions of one role are told apart by their space", () => {
  expect(open("designer").rows.map((r: any) => r.name).sort()).toEqual(["docs-site · Designer", "shop-site · Designer"]);
});

test("with nothing typed the previous session is first: Enter goes back, and again returns", () => {
  on = { space: "sp2", tab: "t-design2", pane: "c-design2" };
  visit(here());
  on = { space: "sp1", tab: "t-as", pane: "c-as" };
  const first = open();
  expect(first.rows[0].session).toBe("de2");
  expect(first.rows[0].sub).toBe("Previous");
  expect(first.all[0].kind).toBe("session"); // on top, under no heading, and nowhere else
  expect(first.names.filter((n: string) => n === "de2")).toHaveLength(1);
  first.t.go(first.rows[0]);
  expect(ran).toEqual([["space.select", { id: "sp2" }], ["tab.select", { id: "t-design2" }], ["pane.focus", { pane: "c-design2" }]]);
  on = { space: "sp2", tab: "t-design2", pane: "c-design2" };
  expect(open().rows[0].session).toBe("as");
});

test("the previous session is offered even without a role, and from a shell tab the last session is", () => {
  on = { space: "sp2", tab: "t-plain", pane: "c-plain" };
  visit(here());
  on = { space: "sp1", tab: "t-shell", pane: "p-shell" };
  expect(here()).toBeNull();
  expect(open().rows[0].session).toBe("plain");
  expect(open().rows[0].sub).toBe("Previous");
});

test("a task's worker is no session here, also the one the person was in", () => {
  on = { space: "sp1", tab: "t-shell", pane: "p-shell" };
  store["jump.recent"] = [{ key: "work", tab: "x" }, { key: "de1", tab: "t-design" }];
  expect(open().rows[0].session).toBe("de1");
});

test("a lead read in a view in another space is the lead, and opens in its own tab", () => {
  on = { space: "sp1", tab: "t-view", pane: "c-view" };
  expect(here()).toEqual({ key: "lead", tab: "t-view" });
  const { t, rows } = open("lead");
  t.go(rows[0]);
  expect(ran).toContainEqual(["tab.select", { id: "t-lead" }]);
});

test("a session started again in its tab is still the previous one", () => {
  on = { space: "sp2", tab: "t-design2", pane: "c-design2" };
  visit(here());
  TERMS = TERMS.map((k) => (k.address === "de2" ? { ...k, address: "de3" } : k));
  on = { space: "sp1", tab: "t-as", pane: "c-as" };
  expect(open().rows[0].session).toBe("de3");
});

test("remember() keeps the newest first, one entry a session", () => {
  let list: any = [];
  for (const key of "abcdefghij") list = remember(list, { key, tab: key });
  expect(list.map((e: any) => e.key).join("")).toBe("jihgfedc");
  expect(remember(list, { key: "c", tab: "x" }).map((e: any) => e.key).join("")).toBe("cjihgfed");
  expect(listSessions([], { recent: list })).toEqual([]);
  expect(arrange([], { q: "a", find: search("a") })).toEqual([]);
});

test("a project with no lead still names its sessions", () => {
  store["projects-sidebar.leads"] = [];
  store["projects-sidebar.lead-places"] = { machine: "here", leads: {}, spaces: {}, titles: { sp2: "Docs rewrite" } };
  expect(open("des rewrite").names).toEqual(["de2"]);
});

test("one machine: its name matches nothing", () => {
  expect(open("computer").names).toEqual([]);
});

// The real ways in: the tab bar's watcher, and the box's own init.
test("the tab bar's watcher notes where the person is, and the box opens with the one before first", () => {
  let tick: any = null;
  const cx: any = new Proxy({ spawn: () => {}, timer: { every: (_: number, f: any) => { tick = f; }, after: () => {} } }, { get: (t: any, k) => t[k] ?? (() => {}) });
  watchRecent(cx);
  on = { space: "sp2", tab: "t-design2", pane: "c-design2" };
  tick(cx);
  expect(store["jump.recent"]).toEqual([{ key: "de2", tab: "t-design2" }]);
  on = { space: "sp1", tab: "t-as", pane: "c-as" };
  const box: any = new Jump();
  box.init({}, cx);
  expect(box.rows("")[0].session).toBe("de2");
});
