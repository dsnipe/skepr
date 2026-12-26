import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { open, overlay } from "./fake/window.js";
import { leadSeats } from "../../../mods/projects-sidebar/project-lead.js";
import { detachedByTab, headerModel, leadIn, tabSessions } from "../../../mods/projects-sidebar/project-header.js";
import { leadChoices, leadEntry } from "../../../mods/projects-sidebar/project-pick.js";
import { hpWrite, planCard, resultToast } from "../../../mods/projects-sidebar/project-menu.js";

// The lead is a session (docs/projects/09-spec.md PJ-46): the sidebar finds it by its mark, in whatever tab of its space it is (T-LS-21 on).
const KEPT = "/home/p/.local/share/skepr/tasks/.leads.json";
const projects = { version: 1, machine: "mac-a", projects: { shop: { title: "Shop", lead: "tab:spA#Lead", members: ["spB"] } } };
const kept = JSON.stringify({ shop: { lead: "spA#Lead", at: "t2", session: "s2" } });
const claude = { key: "claude-code", name: "Claude Code", agent: true };
const live = (address, labels = {}) => ({ address, state: "live", status: "idle", program: claude, labels });
const ASSISTANT = { "herdr.role": "coordinator" }, LEAD = { "herdr.lead": "shop" };
// spA has the Assistant's tab, the tab the lead was picked in and a tab of another name; spB is a member.
const windowOf = ({ agents = [], terminals = [], panes = [], tab = "tA1", tabs = ["Assistant", "Lead", "Other"] }) => ({
  spaces: [{ id: "spA", name: "shop-site", active: true, tabs: tabs.map((name, i) => ({ id: `tA${i + 1}`, name })) }, { id: "spB", name: "shop-data", tabs: [{ id: "tB1", name: "Work" }] }],
  agents: agents.map((a) => ({ status: "idle", focused: false, space: "spA", program: claude, ...a })), terminals, panes, slots: {}, tab,
});
const beside = windowOf({ // the lead moved beside the Assistant; its old tab has a session somebody started later
  agents: [{ address: "t1", tab: "tA1", pane: "p1" }, { address: "t2", tab: "tA1", pane: "p2", status: "working" }, { address: "t3", tab: "tA2", pane: "p3" }],
  terminals: [live("t1", ASSISTANT), live("t2", LEAD), live("t3")],
  panes: [{ pane: "p1", tab: "tA1" }, { pane: "p2", tab: "tA1" }, { pane: "p3", tab: "tA2" }],
});
const closed = windowOf({ agents: [{ address: "t1", tab: "tA1", pane: "p1" }, { address: "t3", tab: "tA2", pane: "p3" }], terminals: [live("t1", ASSISTANT), live("t3")], panes: [{ pane: "p1", tab: "tA1" }, { pane: "p3", tab: "tA2" }] });
const group = { project: "shop", title: "Shop", icon: "⭐", lead: { space: "mac-a/spA", tab: "Lead" }, members: ["mac-a/spB"] };
const model = (data, bound = true) => headerModel({ group, space: data.spaces[0], data, bound });
const text = JSON.stringify(projects);

test("T-LS-21 leadSeats: bound only when the file has the words of the choice; junk binds nothing", () => {
  assert.deepEqual(leadSeats(text, "mac-a", kept), { "mac-a/spA": { project: "shop", bound: true } });
  for (const other of [null, undefined, "", "{", "[]", "{}", '{"shop":5}', '{"shop":{"lead":null}}', '{"shop":{"lead":"spA#Old"}}', '{"toString":{}}'])
    assert.deepEqual(leadSeats(text, "mac-a", other), { "mac-a/spA": { project: "shop", bound: false } }, String(other));
  for (const bad of [null, "", "{", "[]"]) assert.deepEqual(leadSeats(bad, "mac-a", kept), {});
  assert.deepEqual(leadSeats(JSON.stringify({ ...projects, projects: { shop: { lead: "spA" } } }), "mac-a", kept), {}); // an Assistant leads by its space
});
test("T-LS-22 beside the Assistant the marked session leads, not the one now in its old tab", () => {
  const m = model(beside);
  assert.deepEqual([m.icon, m.session, m.open, m.state, m.hide, m.lost], ["⭐", "t2", { pane: "p2" }, "working", ["t2"], undefined]);
  assert.equal(model(beside, false).session, "t3"); // before the lead has its session: the tab's name
});
test("T-LS-23 the lead's session is closed: no lead, whoever sits in its old tab", () => {
  const m = model(closed);
  assert.deepEqual([m.lost, m.icon, m.session, m.open, m.hide], [true, null, null, null, []]);
  assert.equal(model(windowOf({})).lost, undefined); // the terminals are not known yet
});
test("T-LS-24 its terminal runs on with no agent: still its place, not lost", () => {
  const data = windowOf({ terminals: [{ ...live("t2", LEAD), program: null }], panes: [{ pane: "p2", tab: "tA3", terminal: "t2" }] });
  assert.deepEqual([model(data).lost, model(data).open], [undefined, { space: "spA", tab: "tA3" }]);
});
test("T-LS-25 a lead and an Assistant, each behind its chat in one tab: both are there, and the lead opens its own chat", () => {
  const data = windowOf({
    terminals: [live("t1", { ...ASSISTANT, "herdr.chat": "c1" }), live("t2", { ...LEAD, "herdr.chat": "c2" }), live("t9", { "herdr.tab": "tA1" })],
    panes: [{ pane: "c1", tab: "tA1", mod: "chat" }, { pane: "c2", tab: "tA1", mod: "chat", focused: true }],
  });
  assert.deepEqual(detachedByTab(data.terminals, data.panes).get("tA1").map((k) => k.address), ["t1", "t2"]);
  const m = model(data);
  assert.deepEqual([m.session, m.open, m.focused], ["t2", { pane: "c2" }, true]);
  assert.equal(leadIn(data.spaces[0], { tab: null }, data).session.address, "t1"); // the space's Assistant stays the Assistant
  // the Assistant in its terminal, the lead behind its chat
  const at = new Map([["p1", 0], ["c2", 1]]);
  const mixed = tabSessions({ id: "tA1" }, [{ address: "t1", pane: "p1" }], at, new Map([["tA1", [data.terminals[1]]]]));
  assert.deepEqual(mixed.map((x) => [(x.a ?? x.term).address, x.pane]), [["t1", undefined], ["t2", "c2"]]);
});
test("T-LS-32 the same on another machine: its labels name its own panes, the window's have the machine in front", () => {
  const terminals = [live("vm-demo/t1", { ...ASSISTANT, "herdr.chat": "c1" }), live("vm-demo/t2", { ...LEAD, "herdr.chat": "c2" })];
  const panes = [{ pane: "vm-demo/c1", tab: "vm-demo/tA1", mod: "chat" }, { pane: "vm-demo/c2", tab: "vm-demo/tA1", mod: "chat" }];
  const found = detachedByTab(terminals, panes);
  assert.deepEqual(found.get("vm-demo/tA1")?.map((k) => k.address), ["vm-demo/t1", "vm-demo/t2"]);
  const rows = tabSessions({ id: "vm-demo/tA1" }, [], new Map([["vm-demo/c1", 0], ["vm-demo/c2", 1]]), found);
  assert.deepEqual(rows.map((x) => [x.term.address, x.pane]), [["vm-demo/t1", "vm-demo/c1"], ["vm-demo/t2", "vm-demo/c2"]]);
});

const pick = (data, more = {}) => leadChoices({ project: "shop", spaces: data.spaces, projectsText: text, machine: "mac-a", data, bound: true, session: "t2", ...more });
test("T-LS-26 the picker: a tab with several sessions has a row for each, the Assistant has its own row, the lead now is marked", () => {
  const two = windowOf({
    agents: [...beside.agents, { address: "t4", tab: "tA1", pane: "p4" }], terminals: [...beside.terminals, live("t4")],
    panes: [...beside.panes, { pane: "p4", tab: "tA1" }],
  });
  const { rows, current } = pick(two);
  assert.deepEqual(rows.filter((r) => r.space === "shop-site").map((r) => [r.id, r.pickable, r.current]), [
    ["space:spA", true, false], ["session:t2", false, true], ["session:t4", true, false], ["tab:spA#Lead", true, false], ["tab:spA#Other", true, false],
  ]);
  assert.equal(current, "Claude Code (1) in tab Assistant, shop-site");
  assert.equal(pick(beside).current, "tab Assistant in shop-site"); // the only session of the person's there
});
test("T-LS-26b two sessions of a tab are told apart by what they are on, never by an address", () => {
  const two = windowOf({
    agents: [...beside.agents], panes: beside.panes,
    terminals: [beside.terminals[0], { ...beside.terminals[1], labels: { ...LEAD, "herdr.task": "x#1", "herdr.role": "reviewer" } }, beside.terminals[2]],
  });
  const labels = pick(two).rows.filter((r) => r.kind === "session").map((r) => r.label);
  assert.ok(labels.every((l) => !/\bt\d/.test(l)), String(labels));
  const named = windowOf({ ...two, agents: beside.agents, panes: beside.panes, terminals: [beside.terminals[0], { ...beside.terminals[1], name: "Builder" }, { ...beside.terminals[2] }] });
  const both = windowOf({ agents: [...beside.agents, { address: "t4", tab: "tA1", pane: "p4" }], terminals: [...named.terminals, { ...live("t4"), name: "Painter" }], panes: [...beside.panes, { pane: "p4", tab: "tA1" }] });
  assert.deepEqual(pick(both).rows.filter((r) => r.kind === "session").map((r) => r.label), ["Builder in tab Assistant, shop-site", "Painter in tab Assistant, shop-site"]);
});
test("T-LS-27 a closed lead: the menu says Choose a lead…, also when its tab is gone, and no row is the lead now", () => {
  const none = pick(closed, { session: null });
  assert.equal(none.current, null);
  assert.ok(none.rows.find((r) => r.id === "tab:spA#Lead").pickable);
  const gone = windowOf({ tabs: ["Assistant"] });
  const entry = (more) => leadEntry({ project: "shop", spaces: gone.spaces, projectsText: text, machine: "mac-a", ...more });
  assert.deepEqual(entry({ bound: true, session: null }), { label: "Choose a lead…", disabled: null });
  assert.equal(entry({}).disabled, "The lead's tab is not in this window");
});
test("T-LS-28 a session is given to hp by its terminal, and said so on the card and the toast", () => {
  const args = { kind: "session", terminal: "t4", space: "shop-site", tab: "Assistant" };
  assert.deepEqual(hpWrite("lead", "Shop", "write", args), ["project", "lead", "--json", "--yes", "--session=t4", "--", "Shop"]);
  for (const terminal of [undefined, "", "-x", "t4 --yes", "a;b"]) assert.equal(hpWrite("lead", "Shop", "write", { ...args, terminal }), null);
  const answer = { code: 0, stdout: JSON.stringify({ plan: ["Plan: x"], diff: [], changed: true, written: true }), stderr: "" };
  assert.match(planCard("lead", answer, args).notes.join(), /the session you picked gets the lead block .*shop-site's Assistant becomes a member/);
  assert.equal(resultToast("lead", "Shop", answer, args).title, "The session you picked in tab Assistant, shop-site now leads Shop");
});

for (const options of [{}, { calm_look: true }]) {
  const look = options.calm_look ? "Calm look" : "the old look";
  const show = async (data, file = kept) => {
    const view = await open({ window: data, projects, more: { options } });
    globalThis.fake.files[KEPT] = file;
    await view.reread();
    return view;
  };
  test(`T-LS-29 ${look}: the header opens the lead beside the Assistant`, async () => {
    const root = (await show(beside)).draw();
    root.get(options.calm_look ? "project-lead-shop" : "project-shop").click();
    assert.deepEqual(globalThis.fake.ran.filter(([n]) => n === "pane.focus"), [["pane.focus", { pane: "p2" }]]);
    const rows = root.all().map((el) => el.arg("id")).filter((id) => /^(ag|who)-t\d$/.test(id ?? "")).map((id) => id.slice(-2)).filter((a, i, all) => all.indexOf(a) === i);
    assert.deepEqual(rows, options.calm_look ? ["t1", "t2", "t3"] : ["t1", "t3"]);
  });
  test(`T-LS-30 ${look}: a closed lead is said on the header, and one press opens the picker`, async () => {
    const root = (await show(closed)).draw();
    const button = root.get("project-lead-shop");
    assert.equal(button.text(), "No lead");
    assert.match(button.arg("tooltip"), /its session is closed/);
    button.click();
    const spec = globalThis.fake.ran.filter(([n]) => n === "openOverlay").at(-1)[1];
    assert.deepEqual(spec.props, { view: "project-lead", project: "shop", title: "Shop", machine: "mac-a", now: { bound: true, session: null } });
    const dialog = await overlay(spec);
    await dialog.settle();
    assert.match(dialog.draw().text(), /The lead's session is closed, so the project has no lead\. Choose who leads now\./);
  });
}
test("T-LS-31 no file, or one that cannot be read: the tab's name, as before", async () => {
  for (const file of [null, "{", new Error("no")]) {
    const view = await open({ window: beside, projects });
    globalThis.fake.files[KEPT] = file;
    await view.reread();
    view.draw().get("project-shop").click();
    assert.deepEqual(globalThis.fake.ran.filter(([n]) => n === "pane.focus"), [["pane.focus", { pane: "p3" }]]);
  }
});
test("the module has no herdr import", () => {
  assert.doesNotMatch(readFileSync(new URL("../../../mods/projects-sidebar/project-lead.js", import.meta.url), "utf8"), /from "herdr"/);
});
