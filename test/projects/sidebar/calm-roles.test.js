import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { open } from "./fake/window.js";

// The Calm look's roles in the left panel (SF-184): the role, bolder, then in grey what the session is on; no bold word, no role.
const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: true, agent: true };
const ON = { options: { calm_look: true } };
const fixture = (name) => {
  const given = JSON.parse(readFileSync(new URL("../fixtures/sidebar/header-" + name + ".json", import.meta.url), "utf8"));
  given.window.spaces.find((s) => s.id === "spA").active = true; // the open space: its sessions have rows
  return given;
};
// One element's words: the bold ones, then the plain ones.
const words = (el) => el.kids.reduce((out, k) => (out[k.calls.some((c) => c[0] === "font_medium") ? 0 : 1].push(k.text()), out), [[], []]);
const who = (root, address) => { const el = root.get("who-" + address); return el ? words(el) : null; };
const TABS = [["t1", "Assistant", { "herdr.role": "coordinator" }], ["t2", "card form", { "herdr.task": "SHOP-4" }], ["t3", "card tests", { "herdr.role": "reviewer", "herdr.task": "SHOP-4" }], ["t4", "docs lookup", {}], ["t5", "Claude Code", {}]];
const team = (paned) => ({
  projects: { version: 1, projects: {} },
  window: {
    spaces: [{ id: "s1", name: "shop-site", active: true, tabs: TABS.map(([a, name]) => ({ id: "tab" + a, name })) }],
    agents: paned ? TABS.map(([a, name]) => ({ address: a, tab: "tab" + a, tab_name: name, pane: "p" + a, space: "s1", status: "idle" })) : [],
    panes: paned ? TABS.map(([a]) => ({ pane: "p" + a, tab: "tab" + a })) : [],
    terminals: TABS.map(([address, , labels]) => ({ address, state: "live", status: "idle", turn: 1, title: "Empty cart page", program: CLAUDE, labels: { ...(paned ? {} : { "herdr.tab": "tab" + address }), ...labels } })),
    slots: {}, tab: null,
  },
});

test("each row says the role, then the name; no role: the name alone, or the topic of an unnamed tab", async () => {
  for (const paned of [true, false])
    for (const stored of [{}, { "lists.tab": "agents" }]) {
      const view = await open({ ...team(paned), stored, more: ON });
      const root = view.draw();
      assert.deepEqual(TABS.map(([a]) => who(root, a)), [[["Assistant"], []], [["Worker"], ["card form"]], [["Reviewer"], ["card tests"]], [[], ["docs lookup"]], [[], ["Empty cart page"]]]);
    }
});

test("the lead's row says Lead with its topic, not its star; the panel tells the other mods who leads", async () => {
  const given = fixture("tab-lead-working");
  given.window.terminals.find((k) => k.address === "t2").title = "Plan the sale";
  given.window.agents.find((a) => a.address === "t2").tab_name = "Lead";
  const view = await open({ ...given, settings: { show_lead_tab_in_space: true }, more: ON });
  const root = view.draw();
  assert.deepEqual([who(root, "t2"), who(root, "t1")], [[["Lead"], ["Plan the sale"]], [["Assistant"], ["tA1"]]]);
  assert.ok(root.get("project-lead-shop").icons().includes("star"), "the heading's Lead button has the star");
  assert.equal(root.text().includes("⭐"), false, "and no row has one");
  assert.equal(globalThis.fake.shared["projects-sidebar.leads"], undefined, "never from a draw");
  view.lists.spaces.publishLeads();
  assert.deepEqual(globalThis.fake.shared["projects-sidebar.leads"], ["t2"]);
});

test("one agent that is both, and an Assistant that leads and has not started: its tab stands for it", async () => {
  const view = await open({ ...fixture("space-lead"), more: ON });
  assert.deepEqual(who(view.draw(), "t1")[0], ["Assistant · Lead"]);
  assert.deepEqual(view.lists.spaces.leadsNow, ["t1"]);
  const given = fixture("space-lead-slot-only");
  const empty = await open({ ...given, more: ON });
  empty.draw();
  assert.deepEqual(empty.lists.spaces.leadsNow, [Object.values(given.window.slots)[0].tab]);
});

test("two sessions in the lead's tab: the header's one leads, the other has no role and not the tab's name", async () => {
  const given = fixture("tab-lead-two-sessions");
  for (const a of given.window.agents) a.tab_name = "Coordinator";
  const view = await open({ ...given, settings: { show_lead_tab_in_space: true }, more: ON });
  const root = view.draw();
  assert.deepEqual([who(root, "t2"), who(root, "t7")], [[["Lead"], ["Coordinator"]], [[], ["Claude Code"]]]);
});

test("an ended session keeps its tab's name; an agent beside an Assistant that has not started doesn't get the Assistant's", async () => {
  const ended = team(false);
  for (const k of ended.window.terminals) if (k.address === "t2" || k.address === "t4") k.state = "exited";
  const first = await open({ ...ended, more: ON });
  const drawn = first.draw();
  assert.deepEqual([who(drawn, "t2"), who(drawn, "t4")], [[["Worker"], ["card form"]], [[], ["docs lookup"]]]);
  const given = team(true);
  given.window.terminals = given.window.terminals.filter((k) => k.address !== "t1");
  given.window.agents = given.window.agents.filter((a) => a.address !== "t1").map((a) => (a.address === "t3" ? { ...a, tab: "tabt1", tab_name: "Assistant" } : a));
  given.window.panes = given.window.panes.map((p) => (p.pane === "pt3" ? { ...p, tab: "tabt1" } : p));
  given.window.slots = { s1: { space: "s1", tab: "tabt1", pane: "pt1" } };
  const view = await open({ ...given, more: ON });
  assert.deepEqual(who(view.draw(), "t3"), [["Reviewer"], ["SHOP-4"]]);
});

test("sub-agents of the Agents tab: a worker and its reviewer", async () => {
  const given = team(true);
  given.window.terminals.push({ address: "w1", parent: "t1", name: "card form", labels: { "herdr.task": "SHOP-5" } }, { address: "w2", parent: "w1", name: "shop-5-review", labels: { "herdr.task": "SHOP-5", "herdr.role": "reviewer" } }, { address: "w3", parent: "t1", labels: { "herdr.task": "SHOP-6" } });
  for (const k of given.window.terminals) Object.assign(k, { state: "live", status: "idle", program: CLAUDE });
  const view = await open({ ...given, stored: { "lists.tab": "agents" }, more: ON });
  const root = view.draw();
  assert.deepEqual(["w1", "w2", "w3"].map((a) => who(root, a)), [[["Worker"], ["card form"]], [["Reviewer"], ["shop-5-review"]], [["Worker"], ["SHOP-6"]]]);
});

test("little room: what it is on is cut before the role", async () => {
  const view = await open({ ...team(true), more: { ...ON, layout: { id: "sidebar", size: { px: 212 } } } });
  const [role, on] = view.draw().get("who-t2").kids;
  assert.deepEqual([role, on].map((el) => [el.arg("flex_shrink"), el.arg("min_w")]), [[1, 0], [1000, 0]]);
});

test("the switch off: the tab's name alone and the star; who leads is told all the same (a lead can't be given a role, SF-186)", async () => {
  for (const more of [{}, { options: { calm_look: false } }]) {
    const view = await open({ ...team(true), more });
    const root = view.draw();
    assert.equal(who(root, "t2"), null);
    assert.doesNotMatch(root.text(), /Worker|Reviewer/);
    const lead = await open({ ...fixture("tab-lead-working"), settings: { show_lead_tab_in_space: true }, more });
    lead.draw();
    lead.lists.spaces.publishLeads();
    assert.deepEqual(globalThis.fake.shared["projects-sidebar.leads"], ["t2"]);
  }
});

// SF-186: a role the person gave.
const given = (paned) => { const g = team(paned); for (const k of g.window.terminals) if (k.address !== "t5") k.labels["herdr.own-role"] = "Designer"; return g; };
test("a role of the person's own: bold before the name; with the switch off in front of it; never over a role of Skepr's", async () => {
  for (const paned of [true, false]) {
    const on = (await open({ ...given(paned), more: ON })).draw();
    assert.deepEqual(["t1", "t2", "t3", "t4"].map((a) => who(on, a)), [[["Assistant"], []], [["Worker"], ["card form"]], [["Reviewer"], ["card tests"]], [["Designer"], ["docs lookup"]]]);
    const off = (await open(given(paned))).draw().text();
    assert.match(off, /Designer · docs lookup/);
    assert.equal(off.split("Designer").length - 1, 1);
  }
});

test("a right click on a session's row opens its tab's menu, both looks, with a pane and without", async () => {
  for (const paned of [true, false])
    for (const more of [{}, ON]) {
      const view = await open({ ...team(paned), more });
      const row = view.draw().get(paned ? "ag-t4" : "tab-tabt4");
      const press = row.calls.find((c) => c[0] === "on_mouse_down" && c[1] === "right");
      press[2]({}, { stop_propagation() {} });
      const [, spec] = globalThis.fake.ran.filter(([n]) => n === "openOverlay").at(-1);
      assert.deepEqual([spec.mod, spec.kind, spec.props], ["menu-tasks", "popup", { tab: "tab", target: { id: "tabt4", space: "s1", terminal: "t4" } }]);
    }
});

test("a right click on a worker's row without a tab has its Copy link", async () => {
  for (const more of [{}, ON]) {
    const given = team(true);
    given.window.terminals.push({ address: "t9", parent: "t1", state: "live", status: "idle", turn: 1, name: "shop-9-worker", title: "", program: CLAUDE, labels: { "herdr.task": "SHOP-9" } });
    const view = await open({ ...given, stored: { "lists.tab": "agents" }, more });
    const press = view.draw().get("sub-t9").calls.find((c) => c[0] === "on_mouse_down" && c[1] === "right");
    press[2]({}, { stop_propagation() {} });
    const [, spec] = globalThis.fake.ran.filter(([n]) => n === "openOverlay").at(-1);
    assert.deepEqual([spec.mod, spec.props], ["menu-tasks", { tab: "session", target: { terminal: "t9" } }]);
  }
});
