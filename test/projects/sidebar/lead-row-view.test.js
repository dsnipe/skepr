import test from "node:test";
import assert from "node:assert/strict";
import { open } from "./fake/window.js";
import { leadOpen } from "../../../mods/projects-sidebar/project-header.js";

// With the lead open its project's heading is the one row lit, and the lead has no row of its own there (SF-224): what is lit in every
// case, the way back to the space, and each way a lead can wait.
const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: true, agent: true };
const ASSISTANT = { "herdr.role": "coordinator" };
const SHOP = { version: 1, machine: "mac-a", projects: { shop: { title: "Shop", color: "teal", lead: "tab:shop-site#Lead", members: ["shop-api"] } } };
const ALONE = { ...SHOP, projects: { shop: { ...SHOP.projects.shop, members: [] } } };
const BOTH = { ...SHOP, projects: { shop: { ...SHOP.projects.shop, lead: "shop-site" } } };
// [space, session, its tab's name, status, labels]
const SESSIONS = [["shop-site", "t1", "Assistant", "idle", ASSISTANT], ["shop-site", "t2", "Lead", "idle", {}], ["shop-site", "t3", "docs lookup", "idle", {}],
  ["shop-api", "t4", "Assistant", "idle", ASSISTANT], ["shop-api", "t5", "cart totals", "idle", {}], ["notes", "t6", "Assistant", "idle", ASSISTANT]];
const NAMES = ["shop-site", "shop-api", "notes"];
const VIEW = "tab-view"; // the lead's pinned tab in shop-api, a view of its chat
// at: [space, tab] on screen; states: { session: status }; kids: task sessions with no tab.
const world = ({ at = ["shop-site", "tab-t1"], states = {}, kids = [], sessions = SESSIONS, spaces = NAMES, view = "lead-tab:shop@mac-a", focus = null, shows = {} } = {}) => {
  const tabs = (id) => [...sessions.filter((s) => s[0] === id).map(([, a, name]) => ({ id: "tab-" + a, name })), ...(id === "shop-api" && view ? [{ id: VIEW, name: "Lead" }] : [])];
  const status = (s) => states[s[1]] ?? s[3];
  return {
    spaces: spaces.map((id) => ({ id, active: id === at[0], tabs: tabs(id).map((tab, i) => ({ ...tab, active: tab.id === (id === at[0] ? at[1] : shows[id] ?? tabs(id)[0].id), index: i + 1 })) })),
    agents: sessions.map((s) => ({ address: s[1], space: s[0], tab: "tab-" + s[1], tab_name: s[2], pane: "p-" + s[1], status: status(s) === "error" ? "blocked" : status(s), focused: s[1] === (focus ?? at[1].slice(4)), program: CLAUDE })),
    panes: [...sessions.map(([, a]) => ({ pane: "p-" + a, tab: "tab-" + a })), ...(view ? [{ pane: "p-view", tab: VIEW, mod: "chat", name: view, focused: at[1] === VIEW && !focus }] : [])],
    terminals: [...sessions.map((s) => ({ address: s[1], state: "live", status: status(s), turn: 1, program: CLAUDE, labels: s[4] })), ...kids.map(([address, parent, name, st]) => ({ address, parent, name, state: "live", status: st, turn: 1, program: CLAUDE, labels: { "herdr.task": "SHOP-1" } }))],
    slots: {}, tab: at[1],
  };
};
const show = async ({ projects = SHOP, px, stored, settings, inbox, more = {}, ...rest } = {}) => {
  const view = await open({ window: world(rest), projects, stored, settings, inbox, width: px, more: { ...(px ? { layout: { id: "sidebar", size: { px } } } : {}), ...more } });
  view.draw();
  view.lists.spaces.checkNew(view.cx);
  return view;
};
// The person goes to another tab, as Herdr's lists say it then.
const go = (view, space, tab) => {
  for (const s of fake.spaces) { s.active = s.id === space; if (s.active) for (const x of s.tabs) x.active = x.id === tab; }
  for (const a of fake.agents) a.focused = a.tab === tab;
  for (const p of fake.panes) p.focused = p.tab === tab;
  fake.focused = { tab };
  view.draw();
  view.lists.spaces.checkNew(view.cx);
};
const FOLDED = { "projects.folded": '["shop"]' };
const lit = (root) => root.get("spaces-list").all().filter((el) => el.arg("bg") === "selected").map((el) => el.arg("id"));
const bars = (root) => root.all().map((el) => el.arg("id") ?? "").filter((id) => id.startsWith("space-here-"));
const button = (root) => root.get("project-lead-shop");
const chosen = () => fake.ran.filter(([n]) => ["space.select", "tab.select", "pane.focus"].includes(n)).map(([n, a]) => n + " " + (a.id ?? a.pane));
const press = (el) => { fake.ran.length = 0; el.fire("on_mouse_down", "left"); el.fire("on_mouse_up", "left"); return chosen(); };
const HOME = ["shop-site", "tab-t2"], AWAY = ["shop-api", VIEW];

test("the lead is open, in its own space or another: the heading is the one row lit, a bar stands by the space on screen", async () => {
  for (const at of [HOME, AWAY]) {
    const root = (await show({ at })).draw();
    assert.deepEqual(lit(root), ["project-shop"]);
    assert.deepEqual(bars(root), ["space-here-" + at[0]]);
    assert.equal(button(root).arg("bg"), undefined, "the button is no second light");
    const other = at === HOME ? "shop-api" : "shop-site";
    assert.deepEqual([at[0], other].map((id) => root.get("space-name-" + id).arg("text_color")), ["foreground", "muted"], "its name is bright, a quiet other's is not");
  }
});

test("any other tab: no heading is lit and there is no bar", async () => {
  for (const [at, row] of [[["shop-site", "tab-t1"], "ag-t1"], [["shop-site", "tab-t3"], "ag-t3"], [["shop-api", "tab-t5"], "ag-t5"], [["notes", "tab-t6"], null]]) {
    const root = (await show({ at })).draw();
    assert.equal(lit(root).length, 1, at.join());
    if (row) assert.deepEqual(lit(root), [row]);
    assert.equal(root.get("project-shop").arg("bg"), undefined);
    assert.deepEqual(bars(root), []);
  }
});

test("exactly one row is lit whatever else is set: folded, narrow, pinned, scope, two lists, one space, an Assistant that leads", async () => {
  const cases = {
    folded: [{ stored: FOLDED }, "project-shop"],
    narrow: [{ px: 212 }, "project-shop"],
    "the lead pinned": [{ stored: { pins: '["t2"]' } }, "project-shop"],
    "the scope on its project": [{ settings: { project_scope: true }, stored: { "lists.scope": "shop" } }, "project-shop"],
    "two lists, one lit in each as ever": [{ settings: { combined: false } }, "project-shop", ["ag-t2"]],
    "a project of one space": [{ projects: ALONE, at: HOME }, "ag-t2"],
    "an Assistant that leads, its own tab": [{ projects: BOTH, at: ["shop-site", "tab-t1"] }, "ag-t1"],
    "an Assistant that leads, its own tab, folded": [{ projects: BOTH, at: ["shop-site", "tab-t1"], stored: FOLDED }, "project-shop"],
    "an Assistant that leads, pinned and folded": [{ projects: BOTH, at: ["shop-site", "tab-t1"], stored: { ...FOLDED, pins: '["t1"]' } }, "ag-t1"],
    "an Assistant that leads, seen from another space": [{ projects: BOTH }, "project-shop"],
  };
  for (const [name, [more, row, below = []]] of Object.entries(cases)) for (const at of more.at ? [more.at] : [HOME, AWAY]) {
    if (name.startsWith("an Assistant that leads, seen") && at === HOME) continue;
    const root = (await show({ at, ...more })).draw();
    const all = root.all().filter((el) => el.arg("bg") === "selected").map((el) => el.arg("id")).filter((id) => /^(project-|space-|ag-|tab-|sub-)/.test(id ?? ""));
    assert.deepEqual(all, [row, ...(at === AWAY ? [] : below)], name + " " + at.join());
  }
});

test("another session shares the lead's tab: the one with the focus is lit", async () => {
  const shared = (focus) => {
    const w = world({ at: HOME, focus });
    for (const x of [...w.agents.filter((a) => a.address === "t3"), ...w.panes.filter((p) => p.pane === "p-t3")]) x.tab = "tab-t2";
    return w;
  };
  for (const [focus, row] of [["t2", "project-shop"], ["t3", "ag-t3"]]) {
    const view = await open({ window: shared(focus), projects: SHOP });
    assert.deepEqual(lit(view.draw()), [row]);
  }
});

test("a lead's view of a project this window doesn't know, or with no heading here: the space's own row is lit", async () => {
  const root = (await show({ at: AWAY, view: "lead-tab:atlas@mac-b" })).draw();
  assert.deepEqual(lit(root), ["space-shop-api"]);
  assert.deepEqual(bars(root), []);
});

test("folded, the heading also names the space on screen; the project's name is the last to be cut", async () => {
  for (const [at, name] of [[HOME, "shop-site"], [AWAY, "shop-api"]]) {
    const root = (await show({ at, stored: FOLDED })).draw();
    const open = root.get("project-open-shop");
    assert.deepEqual([open.text(), open.arg("tooltip"), open.arg("flex_shrink")], [name, "You are in " + name, 1000]);
    assert.deepEqual(bars(root), []);
  }
  assert.equal((await show({ at: HOME })).draw().get("project-open-shop"), undefined, "open, the bar says it");
  assert.equal((await show({ stored: FOLDED })).draw().get("project-open-shop"), undefined, "no lead open, nothing to say");
});

test("the bar is grey at the panel's edge, the project's coloured line stands apart from it", async () => {
  const root = (await show({ at: AWAY })).draw();
  const bar = root.get("space-here-shop-api");
  assert.deepEqual(["left", "w", "h", "bg"].map((k) => bar.arg(k)), [0, 2, 16, "muted"]);
  assert.ok(root.all().some((el) => /^project-line/.test(el.arg("id") ?? "") ), "the line stays");
});

test("a press on the space, its strip or its number in the rail opens the tab the person was on before the lead", async () => {
  for (const px of [undefined, 60]) for (const [from, lead] of [[["shop-api", "tab-t5"], AWAY], [["shop-site", "tab-t3"], HOME]]) {
    const view = await show({ at: from, px });
    go(view, ...lead);
    const root = view.draw();
    if (px) {
      fake.ran.length = 0;
      root.all().find((el) => el.arg("on_click") && el.text().startsWith(String(NAMES.indexOf(from[0]) + 1))).click();
      assert.deepEqual(chosen(), ["space.select " + from[0], "tab.select " + from[1]]);
      continue;
    }
    for (const id of ["space-", "strip-space-"]) assert.deepEqual(press(root.get(id + from[0])), ["space.select " + from[0], "tab.select " + from[1]]);
  }
});

test("nothing remembered, or that tab closed: the Assistant's tab; a space that shows its own tab is only selected", async () => {
  const fresh = await show({ at: AWAY });
  assert.deepEqual(press(fresh.draw().get("space-shop-api")), ["space.select shop-api", "tab.select tab-t4"]);
  const gone = await show({ at: ["shop-api", "tab-t5"] });
  go(gone, ...AWAY);
  const api = fake.spaces.find((s) => s.id === "shop-api");
  api.tabs = api.tabs.filter((x) => x.id !== "tab-t5");
  assert.deepEqual(press(gone.draw().get("space-shop-api")), ["space.select shop-api", "tab.select tab-t4"]);
  const other = await show({ at: ["notes", "tab-t6"] });
  assert.deepEqual(press(other.draw().get("space-shop-api")), ["space.select shop-api"]);
  const waits = await show({ at: ["notes", "tab-t6"], shows: { "shop-api": VIEW } });
  assert.deepEqual(press(waits.draw().get("space-shop-api")), ["space.select shop-api", "tab.select tab-t4"], "a space not on screen that shows the lead");
});

test("a press on the lit heading only folds and unfolds; on Lead it opens the lead", async () => {
  const view = await show({ at: AWAY });
  fake.ran.length = 0;
  view.draw().get("project-shop").click();
  assert.deepEqual([chosen(), view.store.get("projects.folded")], [[], '["shop"]']);
  const folded = view.draw();
  assert.deepEqual(lit(folded), ["project-shop"]);
  folded.get("project-shop").click();
  assert.deepEqual([chosen(), view.store.get("projects.folded")], [[], "[]"]);
});

test("the lead's own row is gone; an Assistant that leads and the lead of a one-space project keep theirs", async () => {
  assert.equal((await show()).draw().get("ag-t2"), undefined);
  assert.ok((await show({ projects: ALONE })).draw().get("ag-t2"));
  assert.equal((await show({ projects: BOTH })).draw().get("who-t1").text(), "Assistant · Lead");
  assert.ok((await show({ stored: { pins: '["t2"]' } })).draw().get("ag-t2"), "pinned, it is above");
  assert.ok((await show({ stored: { "lists.tab": "agents" } })).draw().get("ag-t2"), "the Agents tab lists it");
});

// Each way a lead can wait, in each shape of the panel.
const WAITS = {
  "stopped on a question": [{ states: { t2: "blocked" } }, "question"],
  "a question card in its chat": [{ more: {}, asks: [{ terminal: "t2" }] }, "question"],
  "an error": [{ states: { t2: "error" } }, "error"],
  "a finished answer nobody read": [{ states: { t2: "done" } }, "ready"],
};
const PLACES = {
  "in its space": { at: ["shop-site", "tab-t1"] }, "from another space of the project": { at: ["shop-api", "tab-t4"] }, "from a space outside": { at: ["notes", "tab-t6"] },
  "with the lead open": { at: AWAY }, folded: { stored: FOLDED }, "folded, the lead open": { stored: FOLDED, at: AWAY }, narrow: { px: 212 }, "narrow, folded": { px: 212, stored: FOLDED },
  "two lists": { settings: { combined: false } }, "the scope on its project": { settings: { project_scope: true }, stored: { "lists.scope": "shop" } },
};
for (const [how, [given, word]] of Object.entries(WAITS))
  test("the lead waits, " + how + ": its button says " + word + " wherever the person is", async () => {
    for (const [where, place] of Object.entries(PLACES)) {
      const view = await show({ ...given, ...place });
      if (given.asks) fake.shared["inbox.asks"] = given.asks;
      const root = view.draw();
      assert.equal(root.get("project-lead-state-shop")?.text(), word, where);
      fake.ran.length = 0;
      button(root).click();
      assert.deepEqual(chosen(), place.at?.[0] === "shop-api" ? ["tab.select " + VIEW, "pane.focus p-view"] : ["pane.focus p-t2"], where);
    }
  });

test("the lead waits and the scope is on another project: that project's letter in the strip has the dot", async () => {
  const two = { ...SHOP, projects: { ...SHOP.projects, atlas: { title: "Atlas", lead: "notes", members: [] } } };
  for (const [states, dot] of [[{ t2: "blocked" }, "#ff7a7e"], [{}, undefined]]) {
    const view = await show({ projects: two, states, settings: { project_scope: true }, stored: { "lists.scope": "atlas" } });
    await view.settle();
    assert.equal(view.draw().get("scope-chip-shop-dot")?.arg("bg"), dot);
  }
});

test("the lead's worker with no tab waits: said by the project's name, a press opens that worker", async () => {
  const view = await show({ kids: [["w1", "t2", "card form", "error"]] });
  const mark = view.draw().get("project-state-shop");
  assert.equal(mark.text(), "error");
  mark.click();
  assert.deepEqual(fake.ran.filter(([n]) => n === "terminal.peek").map(([, a]) => a.terminal), ["w1"]);
});

test("narrow, the lead asks and something else waits too: its dot stays in the button, the word in the tooltip", async () => {
  for (const stored of [{}, FOLDED]) {
    const root = (await show({ px: 212, states: { t2: "blocked" }, kids: [["w1", "t1", "card form", "error"]], stored })).draw();
    assert.equal(root.get("project-lead-state-shop").kids[0].arg("bg"), "#ff7a7e");
    assert.deepEqual([button(root).text(), button(root).arg("tooltip")], ["Lead", "Open the lead\nLead: question"]);
  }
});

test("the lead's news is said on the lit heading too", async () => {
  const inbox = { shop: JSON.stringify({ next: 3, digests: [1, 2].map((id) => ({ id, ts: new Date().toISOString().replace(/\.\d+Z$/, "Z"), text: "x" })) }) };
  assert.equal((await show({ inbox, at: AWAY })).draw().get("project-news-shop").text(), "2 new");
});

test("working is said by the button, but not on the lit heading: the open chat shows it", async () => {
  assert.equal(button((await show({ states: { t2: "working" } })).draw()).text(), "working Lead");
  assert.equal(button((await show({ states: { t2: "working" }, at: AWAY })).draw()).text(), "Lead");
});

test("the next-agent keys pass the lead once, at its heading", async () => {
  for (const [stored, first] of [[{}, "t2"], [{ pins: '["t2"]' }, "t2"], [FOLDED, "t2"]]) {
    await show({ stored });
    assert.equal(fake.order.filter((a) => a === "t2").length, 1);
    assert.equal(fake.order[0], first);
  }
});

test("leadOpen: only the active space's shown tab counts, by the view's project or the lead's own tab", () => {
  const viewOf = (p) => p.of ?? null;
  const space = { id: "s", active: true, tabs: [{ id: "a" }, { id: "v" }] };
  const data = (tab, more = {}) => ({ tab, spaces: [space], agents: [], terminals: [], slots: {}, panes: [{ pane: "p", tab: "v", of: "shop" }], ...more });
  assert.equal(leadOpen(space, { project: "shop" }, data("v"), viewOf), true);
  assert.equal(leadOpen(space, { project: "atlas" }, data("v"), viewOf), false);
  assert.equal(leadOpen(space, { project: "shop" }, data("a"), viewOf), false);
  assert.equal(leadOpen({ ...space, active: false }, { project: "shop" }, data("v"), viewOf), false);
  assert.equal(leadOpen(space, { project: "shop", home: { tabs: ["a"], session: null } }, data("a"), viewOf), true);
  assert.equal(leadOpen(space, { project: "shop" }, data("elsewhere"), viewOf), false);
  for (const junk of [null, undefined, {}]) assert.equal(leadOpen(junk, { project: "shop" }, junk, viewOf), false);
});
