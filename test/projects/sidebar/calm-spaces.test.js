import test from "node:test";
import assert from "node:assert/strict";
import { open } from "./fake/window.js";

// The Calm look's Spaces list (SF-189): the open space lists its sessions, every other is one line that says what waits there, and
// an arrow opens it. What worked before must still work: keys, dragging, unread, pins, other machines, worktrees, the rail, the
// project filter. The look itself (pixels) can only be seen in the window.
const ON = { calm_look: true };
const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: true, agent: true };
// name: [[address, tab name, status, labels]], each in a pane of its own.
const TEAM = {
  "shop-site": [["t1", "Assistant", "working", { "herdr.role": "coordinator" }], ["t2", "card form", "working", { "herdr.task": "SHOP-4" }], ["t3", "docs lookup", "idle", {}]],
  "shop-api": [["t4", "Assistant", "idle", { "herdr.role": "coordinator" }], ["t5", "card tests", "blocked", { "herdr.role": "reviewer" }]],
  "shop-infra": [["t6", "Assistant", "error", { "herdr.role": "coordinator" }]],
  "notes": [["t7", "sales in May", "idle", {}]],
  "atlas-docs": [["t8", "Assistant", "working", { "herdr.role": "coordinator" }], ["t9", "search page", "done", { "herdr.task": "ATL-2" }]],
};
const world = (team = TEAM, active = "shop-site", machineOf = () => null) => {
  const all = Object.entries(team).flatMap(([space, list]) => list.map(([address, name, status, labels]) => ({ space, address, name, status, labels })));
  return {
    spaces: Object.entries(team).map(([id, list]) => ({ id, name: id.split("/").pop(), machine: machineOf(id), active: id === active, tabs: list.map(([a, name]) => ({ id: "tab-" + a, name })) })),
    agents: all.map((s) => ({ address: s.address, space: s.space, tab: "tab-" + s.address, tab_name: s.name, pane: "p-" + s.address, status: s.status === "error" ? "blocked" : s.status, focused: s.address === "t1", program: CLAUDE })),
    panes: all.map((s) => ({ pane: "p-" + s.address, tab: "tab-" + s.address })),
    terminals: all.map((s) => ({ address: s.address, state: "live", status: s.status, turn: 1, program: CLAUDE, labels: s.labels })),
    slots: {}, tab: "tab-t1",
  };
};
const show = async ({ team, active, machineOf, more = {}, options = ON, projects = { version: 1, projects: {} }, px, ...rest } = {}) =>
  open({ window: world(team, active, machineOf), projects, width: px, ...rest, more: { options, ...(px ? { layout: { id: "sidebar", size: { px } } } : {}), ...more } });
const ids = (root) => root.get("spaces-list").all().map((el) => el.arg("id") ?? "").filter((id) => /^(space-(?!name|who|state|arrow)|ag-)/.test(id)).map((id) => id.replace(/^space-/, ""));
const line = (root, id) => ["name", "who", "state"].map((k) => root.get(`space-${k}-${id}`)?.text() ?? null);
const arrows = (root) => Object.keys(TEAM).filter((id) => root.get("space-arrow-" + id));
const step = (el, name, button) => el.fire(name, button);

test("the open space lists its sessions; every other is one line: who speaks there and what waits", async () => {
  const root = (await show()).draw();
  assert.deepEqual(ids(root), ["shop-site", "ag-t1", "ag-t2", "ag-t3", "shop-api", "shop-infra", "notes", "atlas-docs"]);
  assert.deepEqual(line(root, "shop-site"), ["shop-site", null, null], "its rows say it");
  assert.deepEqual(line(root, "shop-api"), ["shop-api", "Reviewer", "question"], "the one that asks, not the first");
  assert.deepEqual(line(root, "shop-infra"), ["shop-infra", "Assistant", "error"]);
  assert.deepEqual(line(root, "notes"), ["notes", "sales in May", null], "no role: what it is on");
  assert.deepEqual(line(root, "atlas-docs"), ["atlas-docs", "Worker", "ready"]);
});

test("several that wait are counted, with no one's name beside the number", async () => {
  const team = { ...TEAM, "shop-api": [["t4", "Assistant", "error", {}], ["t5", "card tests", "blocked", {}]] };
  assert.deepEqual(line((await show({ team })).draw(), "shop-api"), ["shop-api", null, "2 waiting"]);
});

test("a name is bright only where you are or something waits or is ready; no folder, no lines, one red and one green", async () => {
  const root = (await show()).draw();
  const bright = Object.keys(TEAM).filter((id) => root.get("space-name-" + id).arg("text_color") === "foreground");
  assert.deepEqual(bright, ["shop-site", "shop-api", "shop-infra", "atlas-docs"]);
  const list = root.get("spaces-list");
  assert.deepEqual(new Set(list.icons()), new Set(["chevron-right"]));
  const set = list.all().flatMap((e) => ["bg", "text_color", "border_color"].map((k) => e.arg(k))).filter((c) => /^#/.test(c ?? ""));
  assert.deepEqual(new Set(set), new Set(["#ff7a7e", "#3dd68c"]));
});

test("the arrow is only where another space has more than one session; it opens, closes and is remembered", async () => {
  const view = await show();
  let root = view.draw();
  assert.deepEqual(arrows(root), ["shop-api", "atlas-docs"]);
  const event = root.get("space-arrow-shop-api").click();
  assert.ok(event.stopped, "the row under it is not clicked");
  root = view.draw();
  assert.deepEqual(ids(root).slice(4, 8), ["shop-api", "ag-t4", "ag-t5", "shop-infra"]);
  assert.deepEqual(line(root, "shop-api"), ["shop-api", null, null]);
  assert.deepEqual(root.get("space-arrow-shop-api").icons(), ["chevron-down"]);
  assert.equal(view.store.get("spaces.opened"), '["shop-api"]');
  assert.deepEqual(globalThis.fake.ran, [], "no space is selected by it");
  const again = await show({ stored: Object.fromEntries(view.store) });
  assert.ok(again.draw().get("ag-t5"), "still open after a restart");
  again.draw().get("space-arrow-shop-api").click();
  assert.equal(again.draw().get("ag-t5"), undefined);
  assert.equal(again.store.get("spaces.opened"), "[]");
});

test("the open space can't be closed; left, it is one line again unless its arrow opened it", async () => {
  const stored = { "spaces.opened": '["shop-api"]', "spaces.closed": '["shop-site"]' };
  const here = (await show({ stored })).draw();
  assert.equal(here.get("space-arrow-shop-site"), undefined);
  assert.ok(here.get("ag-t1"), "the folders closed with the switch off don't count");
  const there = (await show({ stored, active: "shop-infra" })).draw();
  assert.deepEqual(ids(there), ["shop-site", "shop-api", "ag-t4", "ag-t5", "shop-infra", "ag-t6", "notes", "atlas-docs"]);
});

test("a space opened by its arrow that has one session left is a line again, with no arrow", async () => {
  const root = (await show({ stored: { "spaces.opened": '["shop-infra"]' } })).draw();
  assert.equal(root.get("ag-t6"), undefined);
  assert.equal(root.get("space-arrow-shop-infra"), undefined);
});

test("the next-agent keys walk every session, in the list's order, whatever is open", async () => {
  const every = Object.values(TEAM).flat().map(([a]) => a);
  for (const stored of [{}, { "spaces.opened": '["shop-api","atlas-docs"]' }])
    for (const options of [ON, {}]) {
      (await show({ stored, options })).draw();
      assert.deepEqual(globalThis.fake.order, every);
    }
});

test("a click on a line selects the space; a session's row opens the session; a right click is the space's menu", async () => {
  const root = (await show()).draw();
  step(root.get("space-notes"), "on_mouse_down", "left");
  step(root.get("space-notes"), "on_mouse_up", "left");
  root.get("ag-t2").click();
  step(root.get("space-shop-api"), "on_mouse_down", "right");
  const [select, focus, menu] = globalThis.fake.ran;
  assert.deepEqual([select, focus], [["space.select", { id: "notes" }], ["pane.focus", { pane: "p-t2" }]]);
  assert.deepEqual([menu[1].mod, menu[1].props.target.id], ["menu-tasks", "shop-api"]);
});

test("a line is dragged like a space; a press on its arrow starts no drag", async () => {
  const view = await show();
  step(view.draw().get("space-shop-api"), "on_mouse_down", "left");
  step(view.draw().get("space-atlas-docs"), "on_mouse_move");
  const over = view.draw().get("space-atlas-docs");
  assert.ok(over.all().some((el) => el.arg("bg") === "accent"), "the drop line");
  step(over, "on_mouse_up", "left");
  assert.deepEqual(globalThis.fake.ran, [["space.move", { id: "shop-api", index: 5 }]]);
  assert.ok(step(view.draw().get("space-arrow-shop-api"), "on_mouse_down", "left").stopped);
  assert.equal(view.lists.spaces.pressed, null);
});

const SHOP = { version: 1, machine: "mac-a", projects: { shop: { title: "Shop", lead: "shop-site", members: ["shop-api", "shop-infra"] } } };
test("a project's header is dragged over a line; a release over a line's arrow is the row's", async () => {
  const view = await show({ projects: SHOP });
  step(view.draw().get("project-shop"), "on_mouse_down", "left");
  step(view.draw().get("space-atlas-docs"), "on_mouse_move");
  assert.ok(view.draw().get("project-drop-line"));
  assert.equal(view.draw().get("space-arrow-atlas-docs").arg("on_mouse_up"), undefined, "it goes on to the row");
  step(view.draw().get("space-atlas-docs"), "on_mouse_up", "left");
  await view.settle();
  const { ran } = globalThis.fake;
  assert.ok(ran.length > 0 && ran.every(([name]) => name === "space.move"));
  assert.equal(view.lists.spaces.dragProject, null);
});

test("a finished session is ready until it is read, a chat without a pane too", async () => {
  const view = await show();
  globalThis.fake.agents.find((a) => a.address === "t9").status = "idle"; // Herdr's word once it was looked at
  assert.deepEqual(line(view.draw(), "atlas-docs"), ["atlas-docs", "Assistant", "working"]);
  const chat = await show();
  Object.assign(globalThis.fake, { agents: globalThis.fake.agents.filter((a) => a.address !== "t9") });
  globalThis.fake.terminals.find((k) => k.address === "t9").labels = { "herdr.task": "ATL-2", "herdr.tab": "tab-t9" };
  assert.deepEqual(line(chat.draw(), "atlas-docs"), ["atlas-docs", "Worker", "ready"]);
  globalThis.fake.shared["chat.seen"] = { t9: 1 };
  assert.deepEqual(line(chat.draw(), "atlas-docs"), ["atlas-docs", "Assistant", "working"]);
});

test("a pinned session is above every space and not counted on its line", async () => {
  const root = (await show({ stored: { pins: '["t5"]' }, projects: SHOP })).draw();
  assert.equal(ids(root)[0], "ag-t5");
  assert.equal(root.get("space-arrow-shop-api"), undefined, "one session is left there");
  assert.deepEqual(line(root, "shop-api"), ["shop-api", "Assistant", null]);
  assert.ok(root.get("pin-mark-shop-api"));
  assert.equal(globalThis.fake.order[0], "t5");
  assert.equal(globalThis.fake.order.filter((a) => a === "t5").length, 1);
});

test("another machine's spaces: lines under its header, or with its name as a tag; a folded machine stays folded", async () => {
  const team = { "shop-site": TEAM["shop-site"], "vm-demo/backup": [["vm-demo/t1", "Assistant", "blocked", { "herdr.role": "coordinator" }], ["vm-demo/t2", "logs", "idle", {}]] };
  const machineOf = (id) => (id.includes("/") ? "vm-demo" : null);
  const draw = async (rest) => {
    const view = await show({ team, machineOf, ...rest, more: { machines: [{ name: null, layout: "ready" }, { name: "vm-demo", layout: "ready" }] } });
    view.lists.spaces.machines = [{ name: "vm-demo", state: "connected" }];
    return { root: view.draw() };
  };
  const { root } = await draw({});
  assert.ok(root.get("machine-vm-demo"));
  assert.deepEqual(line(root, "vm-demo/backup"), ["backup", "Assistant", "question"]);
  root.get("space-arrow-vm-demo/backup").click();
  assert.equal(globalThis.localStorage.getItem("spaces.opened"), '["vm-demo/backup"]');
  const { root: tagged } = await draw({ settings: { machine_tags: true } });
  assert.equal(tagged.get("machine-tag-vm-demo/backup").text(), "vm-demo");
  assert.equal(tagged.get("machine-tag-vm-demo/backup").arg("text_color"), "muted");
  assert.equal(tagged.get("machine-tag-vm-demo/backup").arg("flex_shrink"), 30, "cut before the space's name");
  const { root: folded } = await draw({ stored: { "machines.folded": '["vm-demo"]' } });
  assert.equal(folded.get("space-vm-demo/backup"), undefined);
});

test("a worktree stays under its main space, a step to the right, and has its own line and arrow", async () => {
  const git = async (_program, args, { cwd }) => (/shop-(site|api)$/.test(cwd) ? { code: 0, stdout: (args.includes("--show-toplevel") ? cwd : "/f/shop-site/.git") + "\n", stderr: "" } : { code: 128, stdout: "", stderr: "fatal: not a git repository" });
  const team = { notes: TEAM.notes, "shop-api": TEAM["shop-api"], "shop-site": TEAM["shop-site"] };
  const view = await show({ team, more: { exec: git } });
  view.lists.spaces.checkNew(view.cx);
  await view.settle();
  assert.deepEqual(ids(view.draw()), ["notes", "shop-site", "ag-t1", "ag-t2", "ag-t3", "shop-api"]);
  assert.deepEqual(view.draw().get("space-shop-api").icons(), ["branch", "chevron-right"]);
  view.draw().get("space-arrow-shop-api").click();
  const wrap = view.draw().get("spaces-list").kids.filter((k) => k.get("ag-t4") || k.get("space-shop-api"));
  assert.deepEqual(wrap.map((k) => k.kids[0].arg("w")), [14, 14]);
});

test("a machine that is away: its spaces' names are grey and the row says why, a worktree's too", async () => {
  const team = { "shop-site": TEAM["shop-site"], "vm-demo/api": [["vm-demo/t1", "Assistant", "blocked", {}]], "vm-demo/fix": [["vm-demo/t2", "Assistant", "blocked", {}]] };
  const draw = async (state) => {
    const view = await show({ team, machineOf: (id) => (id.includes("/") ? "vm-demo" : null), settings: { machine_tags: true }, more: { machines: [{ name: null, layout: "ready" }, { name: "vm-demo", layout: "ready" }] } });
    view.lists.spaces.machines = [{ name: "vm-demo", state }];
    view.lists.spaces.ordered = () => globalThis.fake.spaces.map((w, i) => ({ w, i, tree: w.id === "vm-demo/fix" ? "└─" : null, kids: w.id === "vm-demo/api" ? 1 : 0 }));
    const root = view.draw();
    return ["vm-demo/api", "vm-demo/fix"].map((id) => [root.get("space-name-" + id).arg("text_color"), root.get("machine-tag-" + id)?.text() ?? null, root.get("space-away-" + id)?.text() ?? null]);
  };
  assert.deepEqual(await draw("asleep"), [["muted", "vm-demo · asleep", null], ["muted", null, "asleep"]]);
  assert.deepEqual(await draw("connected"), [["foreground", "vm-demo", null], ["foreground", null, null]]);
});

test("how long is in the word's tooltip when one session says it", async () => {
  const view = await show();
  view.draw();
  view.lists.agents.changed.t5.at = Date.now() - 5 * 60000;
  assert.equal(view.draw().get("space-state-shop-api").arg("tooltip"), "question for 5m");
  const two = await show({ team: { ...TEAM, "shop-api": [["t4", "Assistant", "error", {}], ["t5", "card tests", "blocked", {}]] } });
  assert.equal(two.draw().get("space-state-shop-api").arg("tooltip"), undefined);
});

test("little room: the word stays, who says it goes; without a word who stays", async () => {
  const root = (await show({ px: 212 })).draw();
  assert.deepEqual(line(root, "shop-api"), ["shop-api", null, "question"]);
  assert.deepEqual(line(root, "notes"), ["notes", "sales in May", null]);
  assert.ok(root.get("space-arrow-shop-api"));
  // cut first: who; the space's name can shrink too, the word never
  const wide = (await show()).draw();
  assert.deepEqual([wide.get("space-who-shop-api").arg("flex_shrink"), wide.get("space-name-shop-api").arg("min_w")], [1000, 0]);
  assert.ok(wide.get("space-state-shop-api").calls.some((c) => c[0] === "flex_none"));
});

test("the rail and the two-lists view have no lines and no arrows", async () => {
  for (const rest of [{ px: 60 }, { settings: { combined: false } }]) {
    const root = (await show(rest)).draw();
    assert.deepEqual(arrows(root), []);
    assert.equal(root.get("space-name-shop-api"), undefined);
    for (const id of Object.keys(TEAM)) assert.ok(root.get("space-" + id), id);
  }
});

test("the lead's icon is on a line only when no word there says Lead", async () => {
  const lead = async (id, rest = {}) => (await show({ projects: { version: 1, machine: "mac-a", projects: { p: { title: "P", lead: id, members: [] } } }, ...rest })).draw().get("space-" + id).text();
  assert.equal(await lead("shop-site"), "shop-site", "its row says Assistant · Lead");
  assert.equal(await lead("shop-infra"), "shop-infra Assistant · Lead error");
  assert.match(await lead("shop-api"), /⭐ Reviewer question/, "another session speaks");
});

test("the project filter: a picked project's spaces are lines, a waiting session it folds away stays in the keys' walk", async () => {
  const settings = { flat_projects: true, project_scope: true };
  const projects = { ...SHOP, projects: { ...SHOP.projects, docs: { title: "Docs", lead: "atlas-docs", members: ["notes"] } } };
  const root = (await show({ settings, projects, stored: { "lists.scope": "docs" } })).draw();
  assert.ok(root.get("scope-strip"));
  assert.deepEqual(ids(root), ["atlas-docs", "notes"]);
  assert.ok(root.get("space-arrow-atlas-docs"));
  assert.deepEqual(globalThis.fake.order.slice().sort(), ["t1", "t5", "t6", "t7", "t8", "t9"], "t1: the folded header's lead");
});

test("a draw asks Herdr for its lists no more often than with the switch off", async () => {
  const count = async (options) => {
    const view = await show({ options });
    let n = 0;
    for (const name of ["agents", "terminals", "panes"]) {
      const real = globalThis.fake[name];
      Object.defineProperty(globalThis.fake, name, { get: () => (n++, real) });
    }
    view.draw();
    return n;
  };
  assert.ok((await count(ON)) <= (await count({})));
});

test("the switch off: folders, every space open, the old list of closed ones; the arrows' list is left alone", async () => {
  const stored = { "spaces.opened": '["shop-api"]', "spaces.closed": '["shop-api"]' };
  for (const options of [{}, { calm_look: false }]) {
    const view = await show({ stored, options });
    const root = view.draw();
    assert.deepEqual(ids(root), ["shop-site", "ag-t1", "ag-t2", "ag-t3", "shop-api", "shop-infra", "ag-t6", "notes", "ag-t7", "atlas-docs", "ag-t8", "ag-t9"]);
    assert.deepEqual(arrows(root), []);
    root.get("folder-notes").click();
    assert.equal(view.store.get("spaces.closed"), '["shop-api","notes"]');
    assert.equal(view.store.get("spaces.opened"), '["shop-api"]');
  }
});
