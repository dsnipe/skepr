import test from "node:test";
import assert from "node:assert/strict";
import { open } from "./fake/window.js";
import { STOPS, stepStop } from "../../../mods/projects-sidebar/walk.js";

// Alt+Up/Down (the leads and Assistants) and Alt+Shift+Up/Down (every session) down the left list (SB-66): the stops the left
// panel says of what it draws, and the tab bar's step over them.
// after the stand-ins are in (fake/window.js): a static import would be resolved before them
const { walk } = await import("../../../mods/tabs-tasks/walk-go.js");
const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: true, agent: true };
const ASSISTANT = { "herdr.role": "coordinator" };
const PROJECTS = { version: 1, machine: "mac-a", projects: {
  shop: { title: "Shop", lead: "tab:shop-site#Lead", members: ["shop-api", "shop-docs"] },
  blog: { title: "Blog", members: ["blog-web"] },
} };
// [space, session, its tab's name, labels]
const SESSIONS = [["shop-site", "t1", "Assistant", ASSISTANT], ["shop-site", "t2", "Lead", {}], ["shop-site", "t3", "docs lookup", {}],
  ["shop-api", "t4", "Assistant", ASSISTANT], ["shop-api", "t5", "cart totals", {}], ["shop-docs", "t6", "pages", {}], ["shop-docs", "t7", "links", {}],
  ["blog-web", "t8", "Assistant", ASSISTANT], ["notes", "t9", "Assistant", ASSISTANT], ["notes", "t10", "errands", {}]];
const SPACES = ["notes", "shop-site", "shop-api", "shop-docs", "blog-web"];
const VIEW = { "shop-api": "view-api", "shop-docs": "view-docs" }; // the lead's small tab in the other spaces

const world = ({ at = ["notes", "tab-t9"], spaces = SPACES, sessions = SESSIONS, remote = {} } = {}) => {
  const tabs = (id) => [...sessions.filter((s) => s[0] === id).map(([, a, name]) => ({ id: "tab-" + a, name })), ...(VIEW[id] ? [{ id: VIEW[id], name: "Lead" }] : [])];
  return {
    spaces: spaces.map((id) => ({ id, machine: remote[id] ?? null, active: id === at[0], tabs: tabs(id).map((t, i) => ({ ...t, active: id === at[0] ? t.id === at[1] : i === 0 })) })),
    agents: sessions.map(([space, a, name]) => ({ address: a, space, tab: "tab-" + a, tab_name: name, pane: "p-" + a, status: "idle", focused: at[1] === "tab-" + a })),
    panes: [...sessions.map(([, a]) => ({ pane: "p-" + a, tab: "tab-" + a })), ...Object.entries(VIEW).map(([, tab]) => ({ pane: "p-" + tab, tab, mod: "chat", name: "lead-tab:shop@mac-a" }))],
    terminals: sessions.map(([, a, , labels]) => ({ address: a, state: "live", status: "idle", turn: 1, program: CLAUDE, labels })),
    slots: {}, tab: at[1],
  };
};
const show = async ({ projects = PROJECTS, settings, stored, more, ...rest } = {}) => {
  const view = await open({ window: world(rest), projects, settings, stored, more });
  view.draw();
  view.lists.spaces.coreName = "mac-a";
  tell(view);
  return view;
};
const tell = (view) => {
  view.draw();
  view.lists.spaces.stopsAt = 0;
  view.lists.spaces.checkNew(view.cx);
};
const said = (which) => fake.shared[STOPS][which].map((s) => s.address ?? s.tab);
// Where one press from [space, tab] goes: the pane it focuses, else the tab it picks.
const press = (which, step, [space, tab], pane = "p-" + tab.replace("tab-", "")) => {
  for (const s of fake.spaces) { s.active = s.id === space; if (s.active) for (const t of s.tabs) t.active = t.id === tab; }
  fake.focused = { tab, pane };
  fake.ran.length = 0;
  walk(which, step);
  const last = fake.ran.at(-1);
  return last ? (last[1].pane ?? last[1].id).replace(/^p-/, "") : null;
};
const HERE = { t1: ["shop-site", "tab-t1"], t2: ["shop-site", "tab-t2"], t4: ["shop-api", "tab-t4"], t5: ["shop-api", "tab-t5"], t9: ["notes", "tab-t9"] };

test("the main stops: the lead, each space's Assistant, the next project, the spaces of no project", async () => {
  await show();
  // shop-docs has no Assistant: the tab of its own it shows
  assert.deepEqual(said("main"), ["t2", "t1", "t4", "tab-t6", "t8", "t9"]);
  assert.deepEqual(said("all"), ["t2", "t1", "t3", "t4", "t5", "t6", "t7", "t8", "t9", "t10"]);
  assert.equal(press("main", 1, HERE.t9), "t2", "around the end");
  assert.equal(press("main", 1, HERE.t2), "t1");
  assert.equal(press("main", -1, HERE.t2), "t9");
  assert.equal(press("all", 1, HERE.t4), "t5");
  assert.equal(press("all", -1, HERE.t2), "t10");
});

test("the lead seen from another space counts from the lead: the same lead twice in a row can't come", async () => {
  await show();
  for (const which of ["main", "all"]) assert.equal(press(which, 1, ["shop-api", "view-api"]), "t1", which);
  assert.equal(press("main", -1, ["shop-docs", "view-docs"]), "t9");
});

test("from a tab that is no main stop: Up to the space's Assistant, Down to the next stop", async () => {
  await show();
  assert.equal(press("main", -1, HERE.t5), "t4");
  assert.equal(press("main", 1, HERE.t5), "tab-t6");
  assert.equal(press("main", -1, ["shop-site", "tab-t3"]), "t1");
  assert.equal(press("main", 1, ["shop-site", "tab-t3"]), "t4");
});

test("a space with no Assistant: the own tab the person was last on there, never the lead's", async () => {
  const view = await show({ at: ["shop-docs", "tab-t7"] });
  tell(view);
  assert.equal(fake.shared[STOPS].main[3].tab, "tab-t7");
  for (const s of fake.spaces) { s.active = s.id === "shop-docs"; if (s.active) for (const t of s.tabs) t.active = t.id === "view-docs"; }
  fake.focused = { tab: "view-docs" };
  tell(view);
  assert.equal(fake.shared[STOPS].main[3].tab, "tab-t7");
  assert.equal(press("main", 1, ["shop-docs", "tab-t6"]), "t8", "any tab of its own counts as that stop");
});

test("an Assistant that leads is one stop", async () => {
  await show({ projects: { ...PROJECTS, projects: { ...PROJECTS.projects, shop: { ...PROJECTS.projects.shop, lead: "shop-site" } } } });
  assert.deepEqual(said("main"), ["t1", "t4", "tab-t6", "t8", "t9"]);
  assert.deepEqual(said("all"), ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9", "t10"]);
});

test("a folded project is one stop, its lead; one with no lead, its first space", async () => {
  await show({ stored: { "projects.folded": '["shop","blog"]' } });
  assert.deepEqual(said("main"), ["t2", "t8", "t9"]);
  assert.deepEqual(said("all"), ["t2", "t8", "t9", "t10"]);
  assert.equal(press("main", -1, HERE.t5), "t2", "up from inside it: the project's one stop");
  assert.equal(press("main", 1, HERE.t5), "t8");
});

test("a picked project keeps both walks inside it; All goes through everything", async () => {
  await show({ settings: { project_scope: true }, stored: { "lists.scope": "shop" } });
  assert.deepEqual(said("main"), ["t2", "t1", "t4", "tab-t6"]);
  assert.deepEqual(said("all"), ["t2", "t1", "t3", "t4", "t5", "t6", "t7"]);
  assert.equal(press("main", 1, ["shop-docs", "tab-t6"]), "t2", "around the project's end");
  assert.equal(press("main", 1, HERE.t9), "t2", "from outside it: its first stop");
});

test("pinned sessions come first in every session's walk, once", async () => {
  await show({ stored: { pins: '["t10","t5"]' } });
  assert.deepEqual(said("all"), ["t10", "t5", "t2", "t1", "t3", "t4", "t6", "t7", "t8", "t9"]);
});

test("a machine that isn't connected is skipped", async () => {
  const machines = [{ name: "vm-demo", layout: "unavailable" }];
  await show({ remote: { "blog-web": "vm-demo" }, more: { machines } });
  assert.deepEqual(said("main"), ["t2", "t1", "t4", "tab-t6", "t9"]);
  assert.ok(!said("all").includes("t8"));
});

test("no projects, or nothing said: each space's Assistant in Herdr's order, else its own tab", async () => {
  await show();
  delete fake.shared[STOPS];
  assert.equal(press("main", 1, HERE.t9), "t1");
  assert.equal(press("main", 1, HERE.t4), "tab-t6");
  assert.equal(press("all", 1, HERE.t9), "t10");
});

test("a tab closed since it was said is passed over", async () => {
  await show();
  fake.spaces.find((s) => s.id === "shop-api").tabs.shift();
  assert.equal(press("main", 1, HERE.t1), "tab-t6");
});

test("nowhere else to go: null", () => {
  assert.equal(stepStop([], { space: "a", tab: "1" }, 1), null);
  assert.equal(stepStop(undefined, { space: "a", tab: "1" }, 1), null);
  assert.equal(stepStop([{ space: "a", tab: "1" }], { space: "a", tab: "1" }, 1), null);
});

test("a session put beside the lead's view counts from itself, not from the lead", async () => {
  const view = await show({ sessions: [...SESSIONS, ["shop-api", "t11", "beside", {}]] });
  // t11 is in the view's tab, as Move to tab puts it
  fake.agents.find((a) => a.address === "t11").tab = "view-api";
  fake.panes.find((p) => p.pane === "p-t11").tab = "view-api";
  fake.spaces.find((s) => s.id === "shop-api").tabs = fake.spaces.find((s) => s.id === "shop-api").tabs.filter((t) => t.id !== "tab-t11");
  tell(view);
  assert.equal(press("all", 1, ["shop-api", "view-api"], "p-t11"), "t6", "on to the next session");
  assert.equal(press("all", 1, ["shop-api", "view-api"], "p-view-api"), "t1", "with the view focused, from the lead");
});

test("in the narrow rail a fold hides nothing, so it folds no stop", async () => {
  const view = await show({ stored: { "projects.folded": '["shop","blog"]' }, more: { layout: { id: "sidebar", size: { px: 76 } } } });
  view.lists.spaces.collapsed = () => true;
  tell(view);
  assert.deepEqual(said("main"), ["t2", "t1", "t4", "tab-t6", "t8", "t9"]);
});

test("a chat alone beside the lead's view is reached by its pane, so the walk goes on past it", async () => {
  const view = await show();
  fake.terminals.push({ address: "c1", state: "live", status: "idle", turn: 1, program: CLAUDE, labels: { "herdr.chat": "p-c1" } });
  fake.panes.push({ pane: "p-c1", tab: "view-api", mod: "chat", terminal: null });
  tell(view);
  assert.equal(fake.shared[STOPS].all.find((s) => s.address === "c1").pane, "p-c1");
  assert.equal(press("all", 1, ["shop-api", "view-api"], "p-c1"), "t6");
});

test("a space with no Assistant whose own tab also holds a view of the lead: the stop is the pane beside it", async () => {
  const view = await show();
  fake.panes.unshift({ pane: "p-view-beside", tab: "tab-t6", mod: "chat", name: "lead-tab:shop@mac-a" });
  tell(view);
  assert.equal(press("main", 1, HERE.t4), "t6", "the own pane is focused, not the tab alone");
  assert.equal(press("main", 1, ["shop-docs", "tab-t6"], "p-t6"), "t8");
});

test("a pinned lead or Assistant leaves the way out of a tab that is no stop", async () => {
  await show({ stored: { pins: '["t2"]', "projects.folded": '["shop"]' } });
  assert.equal(press("all", 1, HERE.t5), "t8", "down: past the folded project");
  const view = await show({ stored: { pins: '["t4"]' } });
  fake.spaces.find((s) => s.id === "shop-api").tabs.push({ id: "tab-shell", name: "shell" });
  tell(view);
  assert.equal(press("all", -1, ["shop-api", "tab-shell"]), "t4", "up: still the space's Assistant");
});
