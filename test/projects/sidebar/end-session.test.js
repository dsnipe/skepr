import test from "node:test";
import assert from "node:assert/strict";
import { THIRTY, agentsTab } from "./fake/agents-world.js";
import { deliver } from "./fake/window.js";
import { endPlan, endQuestion, planKey, refusal } from "../../../mods/projects-sidebar/end-session.js";

// "End session…" on a session quiet for a day or more (SF-221): the real views on stand-ins, and its pure half.
const OPEN = { "agents.folded": '["open:quiet"]' };
async function show(opts = {}) {
  const view = await agentsTab({ ...opts, stored: { ...OPEN, ...opts.stored } });
  globalThis.fake.exec = (command) => (command === "herdr-app" ? { code: 0, stdout: "", stderr: "" } : undefined);
  return view;
}
// The menu a right click on a row opens (mods/menu-tasks gets these props), or undefined.
function menuOf(view, id) {
  const before = globalThis.fake.ran.length;
  view.draw().get(id).fire("on_mouse_down", "right");
  return globalThis.fake.ran.slice(before).find(([name]) => name === "openOverlay")?.[1].props;
}
// What mods/menu-tasks does with "End session…", the question's button pressed: the box, then the command.
async function answer(view, menu, { at = Date.now(), after } = {}) {
  const { end, terminal } = menu.target;
  globalThis.fake.shared["projects-sidebar.end"] = { address: terminal, at, plan: end.plan, name: end.name };
  after?.();
  const before = { asked: (globalThis.fake.asked ??= []).length, ran: globalThis.fake.ran.length };
  assert.ok(deliver("end"), "the sidebar listens");
  await view.settle();
  const did = globalThis.fake.asked.slice(before.asked).filter((c) => (c[0] === "hc" && c[1] === "kill") || c[1] === "herdr-app").map((c) => (c[0] === "hc" ? c.slice(0, 3).join(" ") : [c[1], ...c[2]].join(" ")));
  const said = globalThis.fake.ran.slice(before.ran).filter(([name]) => name === "notify").map(([, n]) => [n.title, n.level, n.body]);
  return { did, said, opened: globalThis.fake.ran.slice(before.ran).filter(([name]) => name === "openOverlay").length };
}

test("only the rows of Quiet for a day or more ask it; by state none does", async () => {
  const view = await show();
  for (const id of ["ag-t11", "ag-vm-demo/t2", "ag-vm-demo/t5"]) assert.ok(menuOf(view, id).target.end, id);
  for (const id of ["ag-t1", "ag-t2", "ag-t3", "ag-t7", "sub-w1", "sub-w3"]) assert.equal(menuOf(view, id)?.target.end, undefined, id);
  globalThis.fake.shared["agents.sort"] = "priority";
  view.lists.agents.folded.add("open:state-quiet");
  for (const id of ["ag-t11", "ag-t5"]) assert.equal(menuOf(view, id).target.end, undefined, id);
});

test("the question, then exactly that session: hc kill, then its tab", async () => {
  const view = await show();
  const menu = menuOf(view, "ag-t11");
  assert.equal(menu.tab, "tab");
  assert.equal(menu.target.id, "tab-t11");
  assert.deepEqual([menu.target.end.title, menu.target.end.detail, menu.target.end.verb], ["End “trip plan”?", "Its session ends.", "End session"]);
  const got = await answer(view, menu);
  assert.deepEqual(got.did, ["hc kill t11", "herdr-app do tab.close --id tab-t11 --confirmed true"]);
  assert.deepEqual([got.said, got.opened], [[], 0], "no second question");
});

test("a tab with another session that works: only the quiet one's pane goes", async () => {
  const view = await show();
  const f = globalThis.fake;
  f.panes.push({ pane: "p-n1", tab: "tab-t11", terminal: "n1" });
  f.agents.push({ address: "n1", space: "notes", tab: "tab-t11", pane: "p-n1", status: "working", tab_name: "trip plan", program: { name: "Claude Code", agent: true } });
  f.terminals.push({ address: "n1", state: "live", status: "working", labels: {}, program: { key: "claude", agent: true } });
  const got = await answer(view, menuOf(view, "ag-t11"));
  assert.deepEqual(got.did, ["hc kill t11", "herdr-app do pane.close --pane p-t11"]);
});

test("a second session opened in the tab after the question: nothing is done", async () => {
  const view = await show();
  const menu = menuOf(view, "ag-t11");
  const got = await answer(view, menu, { after: () => globalThis.fake.panes.push({ pane: "p-x", tab: "tab-t11" }) });
  assert.deepEqual(got.did, []);
  assert.deepEqual(got.said, [["Didn't end “trip plan”", "warning", "Its tab has changed since you asked. Ask again."]]);
});

test("the last tab of a space: the question says so, and the space closes with no second question", async () => {
  const world = [...THIRTY, ["lone", [["t20", "old idea", "idle", 3000]]]];
  const view = await show({ world });
  const menu = menuOf(view, "ag-t20");
  assert.deepEqual([menu.target.end.detail, menu.target.end.verb], ["This is the last tab of lone, so the space closes too.", "Close space"]);
  const got = await answer(view, menu);
  assert.deepEqual(got.did, ["hc kill t20", "herdr-app do space.close --id lone --confirmed true"]);
  assert.equal(got.opened, 0);
});

test("a session without a tab: the small menu, hc kill on its own machine alone", async () => {
  const view = await show();
  const menu = menuOf(view, "sub-vm-demo/w4");
  assert.equal(menu.tab, "session");
  assert.equal(menu.target.end.title, "End “csv cleanup”?");
  assert.deepEqual((await answer(view, menu)).did, ["hc kill vm-demo/w4"]);
});

test("Cancel, then another row: only the one asked last can end", async () => {
  const view = await show();
  // pressed, asked and cancelled: what was put away stays until another question replaces it
  const first = menuOf(view, "ag-t11").target;
  globalThis.fake.shared["projects-sidebar.end"] = { address: first.terminal, at: Date.now(), plan: first.end.plan, name: first.end.name };
  const other = menuOf(view, "ag-vm-demo/t5");
  const got = await answer(view, other);
  assert.equal(got.did[0], "hc kill vm-demo/t5");
  assert.ok(!got.did.some((c) => c.includes("t11")));
  assert.equal(globalThis.fake.shared["projects-sidebar.end"], null, "taken once");
  assert.deepEqual((deliver("end"), await view.settle(), globalThis.fake.asked.filter((c) => c[1] === "kill").length), 1);
});

for (const [name, change, why] of [
  ["started to work meanwhile", (f) => { for (const list of [f.agents, f.terminals]) list.find((a) => a.address === "t11").status = "working"; }, "It works or waits on you now."],
  ["asks meanwhile", (f) => { f.shared["inbox.asks"] = [{ terminal: "t11" }]; }, "It works or waits on you now."],
  ["is gone meanwhile", (f) => { f.terminals.find((a) => a.address === "t11").state = "ended"; }, "It is gone already."],
  ["is on screen now", (f) => { f.focused = { tab: "tab-t11" }; for (const a of f.agents) a.focused = a.address === "t11"; }, "It is no longer quiet."],
])
  test(`the session that ${name} is left alone, and a toast says so`, async () => {
    const view = await show();
    const menu = menuOf(view, "ag-t11");
    const got = await answer(view, menu, { after: () => change(globalThis.fake) });
    assert.deepEqual(got.did, []);
    assert.deepEqual(got.said, [["Didn't end “trip plan”", "warning", why]]);
  });

test("pinned meanwhile, or a question answered too late: left alone", async () => {
  const view = await show();
  const menu = menuOf(view, "ag-t11");
  assert.deepEqual((await answer(view, menu, { at: Date.now() - 6 * 60000 })).did, []);
  view.lists.agents.setPins(["t11"]);
  assert.deepEqual((await answer(view, menu)).did, []);
});

test("a failed end is a red toast, and nothing else is closed", async () => {
  const view = await show();
  globalThis.fake.hc = (args) => (args[0] === "kill" ? { code: 1, stdout: "", stderr: "no such terminal\n" } : undefined);
  const got = await answer(view, menuOf(view, "ag-t11"));
  assert.deepEqual(got.did, ["hc kill t11"]);
  assert.deepEqual(got.said, [["Couldn't end “trip plan”", "error", "no such terminal"]]);
  assert.ok(view.draw().get("ag-t11"));
});

test("a tab that stays open after the end says so", async () => {
  const view = await show();
  globalThis.fake.exec = (command) => (command === "herdr-app" ? { code: 1, stdout: "", stderr: "no window" } : undefined);
  const got = await answer(view, menuOf(view, "ag-t11"));
  assert.deepEqual(got.said, [["“trip plan” ended, but its tab stayed open", "warning", "no window"]]);
});

test("Pin to the top from the small menu", async () => {
  const view = await show();
  view.draw();
  globalThis.fake.shared["projects-sidebar.pin"] = "vm-demo/w4";
  assert.ok(deliver("pin"));
  await view.settle();
  const root = view.draw();
  assert.ok(root.get("agents-section-pinned"));
  assert.match(view.store.get("pins"), /vm-demo\/w4/);
});

// What the person opens or closes while the kill runs (long on another machine).
const meanwhile = (change) => {
  globalThis.fake.hc = (args) => (args[0] === "kill" ? (change(globalThis.fake), { code: 0, stdout: "", stderr: "" }) : undefined);
};
const LONE = [...THIRTY, ["lone", [["t20", "old idea", "idle", 3000]]]];

test("a tab opened in the space during the kill: only the session's tab goes, the space stays", async () => {
  const view = await show({ world: LONE });
  const menu = menuOf(view, "ag-t20");
  meanwhile((f) => f.spaces.find((s) => s.id === "lone").tabs.push({ id: "tab-new", name: "zsh" }));
  assert.deepEqual((await answer(view, menu)).did, ["hc kill t20", "herdr-app do tab.close --id tab-t20 --confirmed true"]);
});

test("the space's other tabs closed during the kill: the space isn't closed unasked", async () => {
  const view = await show();
  const menu = menuOf(view, "ag-t11");
  meanwhile((f) => { for (const s of f.spaces) if (s.id === "notes") s.tabs = s.tabs.filter((t) => t.id === "tab-t11"); });
  const got = await answer(view, menu);
  assert.deepEqual(got.did, ["hc kill t11"]);
  assert.deepEqual(got.said, [["“trip plan” ended, but its tab stayed open", "warning", "It is the last tab of its space now."]]);
});

test("a session with a pinned one under it is not offered, and not ended", async () => {
  const world = [...THIRTY, ["lone", [["t20", "old idea", "idle", 3000, { kids: [["h1", "helper", "idle", 3000]] }]]]];
  const view = await show({ world });
  const menu = menuOf(view, "ag-t20");
  assert.match(menu.target.end.detail, /sub-agent may end with it/);
  view.lists.agents.setPins(["h1"]);
  assert.equal(menuOf(view, "ag-t20")?.target.end, undefined);
  assert.deepEqual((await answer(view, menu)).did, []);
});

// A sub-agent in a tab of its own has a row of its own: ending its parent would end it too.
const child = (status) => (f) => {
  f.terminals.push({ address: "h2", parent: "t11", name: "helper", state: "live", status, status_ms: Date.now() - 3000 * 60000, turn: 1, labels: {}, program: { key: "claude", name: "Claude Code", agent: true } });
  f.agents.push({ address: "h2", space: "notes", tab: "tab-h2", pane: "p-h2", tab_name: "helper", status, focused: false, program: { name: "Claude Code", agent: true } });
  f.panes.push({ pane: "p-h2", tab: "tab-h2", terminal: "h2" });
  f.spaces.find((s) => s.id === "notes").tabs.push({ id: "tab-h2", name: "helper" });
};

test("a sub-agent with a row of its own: counted, and its work, question or pin keeps the parent", async () => {
  const view = await show();
  const before = menuOf(view, "ag-t11");
  const got = await answer(view, before, { after: () => child("working")(globalThis.fake) });
  assert.deepEqual([got.did, got.said[0][2]], [[], "It works or waits on you now."]);
  assert.equal(menuOf(view, "ag-t11")?.target.end, undefined, "not offered while it works");

  const quiet = await show();
  child("idle")(globalThis.fake);
  quiet.draw();
  await quiet.settle();
  quiet.lists.agents.changed.h2 = { w: "idle", at: Date.now() - 3000 * 60000, n: 1 };
  assert.match(menuOf(quiet, "ag-t11").target.end.detail, /sub-agent may end with it/);
  quiet.lists.agents.setPins(["h2"]);
  assert.equal(menuOf(quiet, "ag-t11")?.target.end, undefined);
});

test("a quiet sub-agent under a session that isn't quiet is offered too", async () => {
  const world = [...THIRTY, ["lone", [["t20", "busy helper", "working", 3, { kids: [["h1", "helper", "idle", 3000]] }]]]];
  const view = await show({ world });
  assert.ok(menuOf(view, "sub-h1").target.end);
});

test("what a quiet row offers is what the end allows, row by row", async () => {
  const world = [...THIRTY, ["lone", [
    ["t20", "busy helper", "working", 3, { kids: [["h1", "helper", "idle", 3000]] }],
    ["t21", "old parent", "idle", 3000, { kids: [["h3", "asking", "blocked", 2]] }],
    ["t22", "old pair", "idle", 3000, { kids: [["h4", "pinned one", "idle", 3000]] }],
  ]]];
  const view = await show({ world });
  view.lists.agents.setPins(["h4"]);
  const root = view.draw();
  let offered = 0, not = 0;
  for (const address of ["t11", "vm-demo/t2", "t20", "t21", "t22", "h1", "vm-demo/w4"]) {
    const id = ["ag-", "sub-"].map((p) => p + address).find((x) => root.all().some((el) => el.arg("id") === x));
    if (!id) continue;
    const allowed = !refusal({ ...view.lists.agents.checkNow(address), changed: false });
    assert.equal(Boolean(menuOf(view, id)?.target.end), allowed, address);
    allowed ? offered++ : not++;
  }
  assert.ok(offered >= 3 && not >= 1, `${offered} offered, ${not} not`);
});

test("a row without a tab pinned from its menu can be unpinned on its row", async () => {
  const view = await show();
  view.draw();
  globalThis.fake.shared["projects-sidebar.pin"] = "vm-demo/w4";
  deliver("pin");
  await view.settle();
  for (const sort of ["project", "priority"]) {
    view.lists.agents.setPins(["vm-demo/w4"]);
    globalThis.fake.shared["agents.sort"] = sort;
    view.lists.agents.hovered = "vm-demo/w4";
    view.draw().get("pin-vm-demo/w4").fire("on_click");
    assert.doesNotMatch(view.store.get("pins"), /w4/, sort);
  }
});

test("endPlan and the words", () => {
  const spaces = [{ id: "s", name: "notes", tabs: [{ id: "a" }, { id: "v" }] }];
  const given = { record: { address: "t1", labels: {} }, spaces, listed: [{ address: "t1", tab: "a" }], onlyView: (tab) => tab === "v" };
  const of = (panes, more = {}) => endPlan({ address: "t1", tab: "a", space: "s" }, { ...given, panes, ...more });
  assert.deepEqual(of([{ pane: "p1", tab: "a", terminal: "t1" }]).kind, "space", "a lead's view alone keeps no space open");
  assert.equal(of([{ pane: "p1", tab: "a", terminal: "t1" }], { onlyView: () => false }).kind, "tab");
  assert.equal(of([{ pane: "p1", tab: "a", terminal: "t1" }, { pane: "p2", tab: "a" }]).kind, "pane");
  assert.equal(of([{ pane: "p1", tab: "a", terminal: "t1" }], { listed: [{ address: "t1", tab: "a" }, { address: "t2", tab: "a" }] }).kind, "pane");
  assert.equal(of([{ pane: "p2", tab: "a", terminal: "t9" }]).kind, "kill", "no pane of its own");
  assert.equal(endPlan({ address: "t1" }, { ...given, panes: [] }).kind, "kill");
  assert.equal(endQuestion({ kind: "kill" }, "x", 2).detail, "Its session ends. Its 2 sub-agents may end with it.");
  assert.equal(endQuestion({ kind: "kill" }, "x", 1).detail, "Its session ends. Its sub-agent may end with it.");
  assert.notEqual(planKey({ kind: "tab", tab: "a", panes: ["p1"] }), planKey({ kind: "pane", tab: "a", panes: ["p1"] }));
  assert.equal(refusal({ live: true, node: { say: null, kids: [{ say: { tone: "quiet" }, kids: [] }] }, quiet: false, changed: false }), "It works or waits on you now.");
});
