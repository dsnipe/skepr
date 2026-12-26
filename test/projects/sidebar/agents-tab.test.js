import test from "node:test";
import assert from "node:assert/strict";
import { open } from "./fake/window.js";

// The Agents tab lists what really runs (SF-131): the sessions of the Spaces tab (agents in a pane, and the detached sessions tied to
// an open tab), their child agents under them, and task workers whose parent is not listed.
const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: true, agent: true };
const term = (address, more = {}) => ({ address, state: "live", status: "idle", turn: 0, program: CLAUDE, labels: {}, ...more });
// A chat session: no pane, tied to its tab by a label.
const chat = (address, tab, more = {}) => term(address, { labels: { "herdr.tab": tab }, ...more });
// A task worker: no tab, no pane; its parent is its Assistant.
const worker = (address, parent, space, more = {}) =>
  term(address, { parent, name: "sf-9-" + address, labels: { "herdr.task": "shop#9", ...(space ? { "herdr.task.space": space } : {}) }, ...more });

const SPACES = [
  { id: "s1", name: "Alpha", tabs: [{ id: "tA", name: "Assistant" }, { id: "tB", name: "Session B" }] },
  { id: "s2", name: "Beta", tabs: [{ id: "tC", name: "Session C" }, { id: "tD", name: "Old", settled: true }] },
];
async function show({ agents = [], terminals = [], panes = [], sort, stored = {}, seen, tab = null, width, agentsTab = true } = {}) {
  const view = await open({
    window: { spaces: SPACES, agents, terminals, panes, slots: {}, tab },
    projects: { version: 1, projects: {} },
    stored: { ...(agentsTab ? { "lists.tab": "agents" } : {}), ...stored },
    width,
  });
  if (sort) globalThis.fake.shared["agents.sort"] = sort;
  if (seen) globalThis.fake.shared["chat.seen"] = seen;
  return view;
}
const rows = (root) => root.all().map((el) => el.arg("id")).filter((id) => /^(ag|sub)-(?!list$|sort)/.test(id ?? ""));
const count = (root) => root.get("lists-tab-agents").text().replace("Agents", "").trim();

test("only detached sessions: agents() empty, the tab lists them and counts them", async () => {
  const view = await show({ terminals: [chat("t1", "tA", { status: "working" }), chat("t2", "tC")] });
  const root = view.draw();
  assert.deepEqual(rows(root).sort(), ["ag-t1", "ag-t2"]);
  assert.equal(count(root), "2");
  assert.match(root.get("ag-t1").text(), /Assistant.*Alpha/);
  assert.equal(root.get("addr-t1"), undefined, "no address on a row");
});

test("a click on a detached session opens its space and tab", async () => {
  const root = (await show({ terminals: [chat("t1", "tC")] })).draw();
  root.get("ag-t1").click();
  assert.deepEqual(globalThis.fake.ran, [["space.select", { id: "s2" }], ["tab.select", { id: "tC" }]]);
});

test("pane agents and detached sessions, each session once; a settled tab and a finished or tabless session are not listed", async () => {
  const view = await show({
    agents: [{ address: "t1", tab: "tA", pane: "p1", space: "s1", status: "idle" }],
    terminals: [
      term("t1"),
      chat("t2", "tA"), // its tab has a pane agent
      chat("t3", "tB"),
      chat("t4", "tD"), // settled tab
      chat("t5", "tC", { state: "finished" }),
      term("t6"), // no tab
    ],
    panes: [{ pane: "p1", tab: "tA" }],
  });
  const root = view.draw();
  assert.deepEqual(rows(root), ["ag-t1", "ag-t3"]);
  assert.equal(count(root), "2");
  assert.deepEqual(globalThis.fake.order, ["t1"], "next-agent keys get only agents() addresses");
});

test("a finished session does not hide a live one of the same tab", async () => {
  const root = (await show({ terminals: [chat("t1", "tA", { state: "finished" }), chat("t2", "tA")] })).draw();
  assert.deepEqual(rows(root), ["ag-t2"]);
});

test("workers, their reviewers and helpers sit under their Assistant; a worker says its name; the badge counts workers", async () => {
  const view = await show({
    terminals: [
      chat("t1", "tA"),
      worker("w1", "t1", "s1", { status: "working" }),
      term("r1", { parent: "w1", name: "sf-9-review", labels: { "herdr.task": "shop#9", "herdr.role": "reviewer" } }),
      worker("w2", "t1", "s1", { state: "finished" }),
      term("sh", { parent: "t1", program: { name: "zsh", agent: false } }),
    ],
  });
  const root = view.draw();
  assert.deepEqual(rows(root), ["ag-t1", "sub-w1", "sub-r1"]);
  assert.match(root.get("sub-w1").text(), /sf-9-w1/);
  assert.equal(count(root), "2"); // the Assistant and the worker
  root.get("sub-w1").click();
  assert.deepEqual(globalThis.fake.ran, [["terminal.peek", { terminal: "w1" }]]);
  root.get("fold-t1").click();
  assert.deepEqual(rows(view.draw()), ["ag-t1"]);
});

test("a worker without a name says its task", async () => {
  const root = (await show({ terminals: [chat("t1", "tA"), worker("w1", "t1", "s1", { name: null })] })).draw();
  assert.match(root.get("sub-w1").text(), /shop#9/);
});

test("an orphan worker is listed under its space, else in a last group, and counted; its click peeks", async () => {
  const view = await show({
    sort: "grouped",
    terminals: [worker("w9", "gone", null), worker("w1", "gone", "s2", { status: "working" }), chat("t1", "tA"), term("r1", { parent: "w1", labels: { "herdr.task": "shop#9", "herdr.role": "reviewer" } })],
  });
  const root = view.draw();
  assert.deepEqual(rows(root), ["ag-t1", "ag-w1", "sub-r1", "ag-w9"]);
  assert.match(root.text(), /Alpha.*Beta.*Other task workers/);
  assert.equal(count(root), "3");
  root.get("ag-w1").click();
  assert.deepEqual(globalThis.fake.ran, [["terminal.peek", { terminal: "w1" }]]);
});

test("a detached session that finished and was read is idle; unread it is ready", async () => {
  const terminals = [chat("t1", "tA", { status: "done", turn: 3 }), chat("t2", "tB", { status: "done", turn: 3 })];
  const root = (await show({ terminals, seen: { t1: 3 } })).draw();
  assert.match(root.text(), /Ready.*Idle/);
  assert.deepEqual(rows(root), ["ag-t2", "ag-t1"]);
});

const MIX = [
  chat("t1", "tA"),
  chat("t2", "tB", { status: "blocked" }),
  chat("t3", "tC"),
  worker("w1", "t3", "s2", { status: "working" }),
];
for (const [sort, want, headings] of [
  ["priority", ["ag-t2", "ag-t3", "sub-w1", "ag-t1"], /Needs you.*Working.*Idle/], // the working worker lifts t3
  ["grouped", ["ag-t1", "ag-t2", "ag-t3", "sub-w1"], /Alpha.*Beta/],
  ["parent", ["ag-t1", "ag-t2", "ag-t3", "sub-w1"], /Alpha.*Beta/],
  ["prefix", ["ag-t1", "ag-t2", "ag-t3", "sub-w1"], /No prefix/],
])
  test(`the ${sort} sort lists detached sessions and their workers`, async () => {
    const root = (await show({ terminals: MIX, sort })).draw();
    assert.deepEqual(rows(root), want);
    assert.match(root.text(), headings);
  });

test("a pinned detached session stays pinned, and above the Spaces tab it shows once", async () => {
  const view = await show({ terminals: [chat("t1", "tA"), chat("t2", "tB")], stored: { pins: '["t2"]' } });
  const root = view.draw();
  assert.deepEqual(rows(root), ["ag-t2", "ag-t1"]);
  assert.match(root.text(), /Pinned/);
  assert.equal(view.store.get("pins"), '["t2"]');
  view.lists.pick("spaces", view.cx);
  const spaces = view.draw();
  assert.equal(spaces.all().filter((el) => el.arg("id") === "ag-t2").length, 1);
  assert.equal(spaces.all().filter((el) => el.arg("id") === "tab-tB").length, 0);
  assert.equal(spaces.get("space-s1").text(), "Alpha Assistant", "the space's line speaks for the one that is not pinned");
  assert.deepEqual(globalThis.fake.order, [], "no detached address reaches the next-agent keys");
});

test("the narrow rail numbers detached sessions and a click opens the tab", async () => {
  const view = await show({ terminals: [chat("t1", "tC")], width: 60 });
  const root = view.draw();
  assert.ok(root.get("ag-t1"));
  root.get("ag-t1").click();
  assert.deepEqual(globalThis.fake.ran.at(-1), ["tab.select", { id: "tC" }]);
});

test("another machine's worker nests under its parent there, named with or without the machine; a local namesake is left alone", async () => {
  for (const parent of ["t1", "vm/t1"]) {
    const terminals = [
      chat("t1", "tB"), // the local namesake
      chat("vm/t1", "tA"), // tied to the tab "vm/tA"
      worker("vm/w1", parent, "s1", { status: "working" }),
      term("vm/r1", { parent: parent === "t1" ? "w1" : "vm/w1", labels: { "herdr.task": "shop#9", "herdr.role": "reviewer" } }),
    ];
    const view = await show({ terminals, sort: "grouped" });
    globalThis.fake.spaces.push({ id: "vm/s1", name: "Far", index: 3, tabs: [{ id: "vm/tA", name: "Assistant", index: 1 }] });
    const root = view.draw();
    assert.deepEqual(rows(root), ["ag-t1", "ag-vm/t1", "sub-vm/w1", "sub-vm/r1"], parent);
    assert.equal(count(root), "3");
  }
});

test("a remote child of a session on this computer keeps its bare parent", async () => {
  const root = (await show({ terminals: [chat("t1", "tA"), term("vm/h1", { parent: "t1", name: "helper" })] })).draw();
  assert.deepEqual(rows(root), ["ag-t1", "sub-vm/h1"]);
});

test("another machine's task worker whose parent is gone is an orphan there, not a child of the local namesake", async () => {
  const view = await show({ terminals: [chat("t1", "tA"), worker("vm/w1", "t1", "s1", { status: "working" })], sort: "grouped" });
  globalThis.fake.spaces.push({ id: "vm/s1", name: "Far", index: 3, tabs: [] });
  const root = view.draw();
  assert.deepEqual(rows(root), ["ag-t1", "ag-vm/w1"]);
  assert.match(root.text(), /Alpha.*Far/);
});

test("an orphan worker that finished unread is ready, read it is idle", async () => {
  const terminals = [worker("w1", "gone", "s1", { status: "done", turn: 2 }), worker("w2", "gone", "s1", { status: "done", turn: 2 })];
  const root = (await show({ terminals, seen: { w2: 2 } })).draw();
  assert.match(root.text(), /Ready.*Idle/);
  assert.deepEqual(rows(root), ["ag-w1", "ag-w2"]);
});
