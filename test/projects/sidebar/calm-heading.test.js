import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { open } from "./fake/window.js";

// The Calm look's project heading and circles (SF-191): the project's dot and name, what waits beside the name, a quiet "Lead"
// button that alone opens the lead, a dot and no number on a project's chip. With the switch off every other test draws the old
// ones. The pixels can only be seen in the window.
const ON = { options: { calm_look: true } };
const fixture = (name) => JSON.parse(readFileSync(new URL("../fixtures/sidebar/header-" + name + ".json", import.meta.url), "utf8"));
const show = async (name = "tab-lead-working", { more = {}, options = ON, ...rest } = {}) => {
  const view = await open({ ...fixture(name), ...rest, more: { ...options, ...more } });
  return { ...view, root: view.draw() };
};
const folded = { "projects.folded": '["shop"]' };
const ran = () => globalThis.fake.ran.filter(([n]) => n !== "tabs-tasks.newspace-on");
const hover = (view) => { view.draw().get("project-shop").arg("on_hover")(true, view.cx); return view.draw(); };
const asking = (name, addresses, extra = {}) => {
  const given = fixture(name);
  for (const a of given.window.agents) a.status = addresses.includes(a.address) ? "blocked" : "idle";
  return { ...given, ...extra };
};
const draw = async (given, rest = {}) => {
  const view = await open({ ...given, ...rest, more: { ...ON, ...(rest.more ?? {}) } });
  return { ...view, root: view.draw() };
};

test("the heading: the project's dot, its name stronger than the spaces, a Lead button; no star text, arrow only under the pointer", async () => {
  const view = await show("tab-lead-idle");
  const header = view.root.get("project-shop");
  assert.match(header.get("project-dot-shop").arg("bg"), /^#[0-9a-f]{6}$/i);
  const name = header.kids.find((k) => k.text() === "Shop");
  assert.ok(name.calls.some((c) => c[0] === "font_semibold"));
  assert.equal(name.arg("text_color"), "foreground");
  const button = header.get("project-lead-shop");
  assert.equal(button.text(), "Lead");
  assert.deepEqual(button.icons(), ["star"]);
  assert.equal(button.arg("tooltip"), "Open the lead");
  assert.equal(header.get("project-fold-shop"), undefined);
  assert.ok(hover(view).get("project-fold-shop"), "the arrow comes under the pointer");
  assert.ok(hover(view).get("project-more-shop"), "and the project's menu");
});

test("the button opens the lead and folds nothing; anywhere else on the heading folds and opens nothing", async () => {
  const view = await show("tab-lead-idle");
  const button = view.root.get("project-lead-shop");
  assert.equal(button.click().stopped, true);
  assert.equal(button.fire("on_mouse_down", "left").stopped, true, "no header drag starts on it");
  assert.deepEqual(ran(), [["pane.focus", { pane: "pA2" }]]);
  assert.equal(view.store.get("projects.folded"), undefined);
  globalThis.fake.ran.length = 0;
  view.draw().get("project-shop").click();
  assert.equal(view.store.get("projects.folded"), '["shop"]');
  assert.deepEqual(ran(), []);
  const root = view.draw();
  assert.ok(root.get("project-fold-shop"), "folded: the arrow stays");
  root.get("project-fold-shop").click();
  assert.equal(view.store.get("projects.folded"), "[]");
});

test("the lead is open: the button is lit, not the heading", async () => {
  const given = fixture("tab-lead-idle");
  given.window.agents.find((a) => a.address === "t2").focused = true;
  const { root } = await draw(given);
  assert.equal(root.get("project-lead-shop").arg("bg"), "selected");
  assert.equal(root.get("project-shop").arg("bg"), undefined);
});

test("the lead asks: its word is inside the button and the number beside the name leaves its question out", async () => {
  const { root } = await draw(asking("tab-lead-blocked", ["t2"]), { stored: folded });
  assert.equal(root.get("project-lead-shop").text(), "question 3 new Lead");
  assert.equal(root.get("project-waits-shop"), undefined, "only the lead waits");
  const both = await draw(asking("tab-lead-blocked", ["t2", "t5"]), { stored: folded });
  assert.equal(both.root.get("project-waits-shop").text(), "1 waiting");
  assert.equal(both.root.get("project-lead-state-shop").text(), "question");
});

test("open: what a row below says is not said again beside the name", async () => {
  const { root } = await draw(asking("tab-lead-blocked", ["t5"]));
  assert.equal(root.get("project-waits-shop"), undefined);
  const shut = await draw(asking("tab-lead-blocked", ["t5"]), { stored: folded });
  assert.equal(shut.root.get("project-waits-shop").text(), "1 waiting");
});

test("open: only the asking row's own question is left out; what no row says is still counted", async () => {
  const view = await draw(asking("tab-lead-blocked", ["t5"]));
  const row = (more) => ({ machine: null, space: "spB", folder: "/f/spB", ...more });
  view.lists.spaces.feed.now = [row({ terminal: "t5" }), row({}), row({})];
  assert.equal(view.draw().get("project-waits-shop").text(), "2 waiting");
  view.lists.spaces.feed.now = [row({ terminal: "t5" }), row({ ready: true })];
  assert.equal(view.draw().get("project-waits-shop").text(), "1 ready", "the row that asks doesn't hide a task to accept");
});

test("open, a task to accept that no row says is still counted, and its words open Tasks", async () => {
  const view = await show("tab-lead-idle");
  view.lists.spaces.feed.now = [{ machine: null, space: "spB", folder: "/f/spB", ready: true }];
  const badge = view.draw().get("project-waits-shop");
  assert.equal(badge.text(), "1 ready");
  badge.click();
  assert.equal(globalThis.fake.shared["tasks.scope"], "p:shop");
});

test("news is inside the button; a narrow panel drops the star, and the lead keeps only its dot beside what waits", async () => {
  const wide = await draw(asking("tab-lead-blocked", []));
  assert.equal(wide.root.get("project-lead-shop").text(), "3 new Lead");
  assert.match(wide.root.get("project-lead-shop").arg("tooltip"), /^Open the lead\n3 news waiting for the lead/);
  const at = (px) => ({ width: px, more: { layout: { id: "sidebar", size: { px } } }, stored: folded });
  const narrow = await draw(asking("tab-lead-blocked", ["t2", "t5"]), at(212));
  const button = narrow.root.get("project-lead-shop");
  assert.deepEqual(button.icons().filter((i) => i !== "warning"), []);
  assert.match(button.text(), /Lead$/);
  assert.equal(narrow.root.get("project-lead-state-shop").text(), "", "the dot alone");
  assert.equal(narrow.root.get("project-waits-shop").text(), "1", "the number alone, the name keeps its room");
  const alone = await draw(asking("tab-lead-blocked", ["t2"]), at(212));
  assert.equal(alone.root.get("project-lead-state-shop").text(), "question");
});

test("no lead: no button, and a click folds", async () => {
  const given = fixture("tab-lead-idle");
  delete given.projects.projects.shop.lead;
  given.projects.projects.shop.members = ["spA", "spB"];
  const view = await draw(given);
  assert.equal(view.root.get("project-lead-shop"), undefined);
  view.root.get("project-shop").click();
  assert.equal(view.store.get("projects.folded"), '["shop"]');
});

test("flat projects: no shaded box and no edge, the spaces flush; the switch off keeps them", async () => {
  const settings = { flat_projects: true };
  const calm = await show("tab-lead-idle", { settings });
  assert.equal(calm.root.get("project-region-shop"), undefined);
  assert.equal(calm.root.get("project-square-shop"), undefined);
  const off = await show("tab-lead-idle", { settings, options: {} });
  assert.ok(off.root.get("project-region-shop"));
  assert.ok(off.root.get("project-square-shop"));
  assert.equal(off.root.get("project-lead-shop"), undefined);
  assert.equal(off.root.get("project-dot-shop"), undefined);
});

test("a project's chip has a dot and no number: red for a question or a session's error, green for ready work only", async () => {
  const settings = { flat_projects: true, project_scope: true };
  const chip = async ({ rows = [], error = null, options = ON } = {}) => {
    const given = asking("tab-lead-idle", []);
    if (error) given.window.terminals.find((k) => k.address === error).status = "error";
    const view = await draw(given, { settings, more: options });
    view.lists.spaces.feed.now = rows;
    const el = view.draw().get("scope-chip-shop");
    return { dot: el.get("scope-chip-shop-dot")?.arg("bg") ?? null, text: el.text() };
  };
  const row = (more = {}) => ({ machine: null, space: "spB", folder: "/f/spB", ...more });
  assert.deepEqual(await chip(), { dot: null, text: "Shop" });
  assert.deepEqual(await chip({ rows: [row({ ready: true })] }), { dot: "#3dd68c", text: "Shop" });
  assert.deepEqual(await chip({ rows: [row(), row({ ready: true })] }), { dot: "#ff7a7e", text: "Shop" });
  assert.deepEqual(await chip({ error: "t2" }), { dot: "#ff7a7e", text: "Shop" });
  assert.deepEqual(await chip({ rows: [row()], options: { options: {} } }), { dot: null, text: "Shop 1" }, "the switch off: the number");
});

test("a ring and the +N menu carry the dot too", async () => {
  const many = { version: 1, machine: "mac-a", projects: {} };
  const ids = [];
  for (const letter of "abcdefghij") {
    many.projects[`project-${letter}`] = { title: `Project ${letter.toUpperCase()} with a long name`, lead: `${letter}1`, members: [`${letter}2`] };
    ids.push(`${letter}1`, `${letter}2`);
  }
  const window = {
    spaces: ids.map((id) => ({ id, name: id, machine: null, tabs: [{ id: `t-${id}`, name: "Assistant" }] })),
    agents: ids.map((id) => ({ address: id, space: id, tab: `t-${id}`, pane: `p-${id}`, status: "idle", focused: false })),
    terminals: ids.map((id) => ({ address: id, state: "live", program: { key: "claude", agent: true }, labels: {} })),
    panes: ids.map((id) => ({ pane: `p-${id}`, tab: `t-${id}` })),
    slots: {}, tab: null,
  };
  const view = await draw({ window, projects: many }, { settings: { flat_projects: true, project_scope: true }, width: 230 });
  view.lists.spaces.feed.now = [{ machine: null, space: "b1", folder: "/f/b1" }];
  const root = view.draw();
  assert.equal(root.get("scope-ring-project-b-dot").arg("bg"), "#ff7a7e");
  view.lists.spaces.moreOpen = true;
  const open = view.draw();
  const menu = open.all().find((el) => el.kind === "popover").arg("content");
  assert.equal(menu.get("scope-menu-project-b-dot").arg("bg"), "#ff7a7e");
  assert.equal(menu.get("scope-menu-project-a-dot"), undefined);
});

test("the narrow rail's circles have the same dot", async () => {
  const view = await draw(asking("tab-lead-idle", []), { settings: { flat_projects: true, project_scope: true }, width: 60, more: { layout: { id: "sidebar", size: { px: 60 } } } });
  view.lists.spaces.feed.now = [{ machine: null, space: "spB", folder: "/f/spB", ready: true }];
  const root = view.draw();
  assert.equal(root.get("scope-avatar-shop-dot").arg("bg"), "#3dd68c");
  assert.equal(root.get("scope-avatar-shop").text(), "S");
});
