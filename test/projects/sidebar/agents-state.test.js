import test from "node:test";
import assert from "node:assert/strict";
import { FEW, ONE_SHOP, agentsTab } from "./fake/agents-world.js";

// The Agents tab by state (SF-221), the real views on stand-ins, with the window of the approved picture (fake/agents-world.js).
async function byState(opts = {}) {
  const view = await agentsTab(opts);
  globalThis.fake.shared["agents.sort"] = "priority";
  return view;
}
const head = (root, id) => root.get("agents-section-" + id);
const ids = (root) => root.get("ag-list").all().map((el) => el.arg("id")).filter((id) => /^(ag|sub)-(?!list$)/.test(id ?? ""));
const lit = (root) => root.get("ag-list").all().filter((el) => el.arg("bg") === "selected").map((el) => el.arg("id"));
const counts = (root) => root.get("agents-counts")?.text() ?? null;

const WAITING = ["sub-vm-demo/w3", "sub-w4", "sub-w2"];
const READY = ["sub-w5", "ag-t9"];
const WORKING = ["ag-t7", "ag-t6", "sub-r7", "ag-t1", "sub-vm-demo/w2", "sub-r3", "ag-vm-demo/t3", "sub-w1", "sub-vm-demo/w1", "sub-w6"];

test("thirty agents: the picture's sections and order; Quiet folded; no counts line; the strip stays", async () => {
  for (const panes of [true, false]) {
    const view = await byState({ panes });
    const root = view.draw();
    assert.deepEqual(ids(root), [...WAITING, ...READY, ...WORKING]);
    assert.deepEqual(["state-red", "state-green", "state-quiet", "state-none"].map((id) => head(root, id).text()), ["Waiting 3", "Ready 2", "Working 10", "Quiet 15"]);
    assert.equal(counts(root), null);
    assert.ok(root.get("scope-strip"));
    assert.deepEqual(lit(root), ["ag-t1"]);
    assert.equal(globalThis.fake.order.length, panes ? 17 : 0, "the next-agent keys walk it from the top, the folded ones too");
    if (panes) assert.deepEqual(globalThis.fake.order.slice(0, 2), ["t9", "t7"]);
  }
});

test("a row: the square, who, the space and the time; a question or an error on a second line", async () => {
  const view = await byState();
  const root = view.draw();
  assert.equal(root.get("sub-w5").text(), "Worker refund route shop-api 14m");
  assert.equal(root.get("ag-t7").text(), "map colours atlas-web 1m");
  assert.equal(root.get("sub-r7").text(), "Reviewer search page atlas-web 3m", "a reviewer names its worker's task");
  assert.equal(root.get("sub-vm-demo/w3").text(), "Worker nightly import question 1h data-jobs");
  assert.deepEqual(["sub-vm-demo/w3", "sub-w5"].map((id) => root.get(id).arg("h")), [42, 26]);
  assert.ok(root.get("sub-w5").all().some((el) => el.arg("id") === "agents-square-w5"), "the project's square");
  assert.ok(!root.get("ag-list").all().some((el) => el.arg("id") === "agents-square-t10"));
});

test("212 px: beside a name that says what it is on, the space is left out", async () => {
  const root = (await byState({ px: 212 })).draw();
  assert.equal(root.get("sub-w5").text(), "Worker refund route 14m");
  assert.equal(root.get("ag-t1").text(), "Assistant shop-site 4m");
  assert.equal(root.get("sub-vm-demo/w3").text(), "Worker nightly import question 1h data-jobs");
});

test("Quiet: newest first, opened by a press and kept; with nobody at work open by itself, and a press closes it", async () => {
  const view = await byState();
  head(view.draw(), "state-none").click();
  const root = view.draw();
  assert.equal(ids(root).length, 30);
  assert.equal(ids(root).at(-1), "sub-vm-demo/w4");
  assert.match(view.store.get("agents.folded"), /open:state-quiet/);
  const again = await byState({ stored: Object.fromEntries(view.store) });
  assert.equal(ids(again.draw()).length, 30);
  head(again.draw(), "state-none").click();
  assert.equal(ids(again.draw()).length, 15);

  const world = [["notes", [["t1", "Assistant", "idle", 5, { labels: { "herdr.role": "coordinator" } }], ["t2", "trip plan", "idle", 9]]]];
  const nobody = await byState({ world, ready: [] });
  let shown = nobody.draw();
  assert.equal(counts(shown), "Nobody is at work");
  assert.deepEqual(ids(shown), ["ag-t1", "ag-t2"]);
  head(shown, "state-none").click();
  assert.deepEqual(ids(nobody.draw()), []);
  head(nobody.draw(), "state-none").click();
  assert.deepEqual(ids(nobody.draw()), ["ag-t1", "ag-t2"]);
  // somebody at work again: folded as the person left it
  globalThis.fake.agents[1].status = "working";
  globalThis.fake.terminals.find((k) => k.address === "t2").status = "working";
  assert.ok(head(nobody.draw(), "state-quiet"));
});

test("sections fold, saying what is in them; a fold is kept", async () => {
  const view = await byState();
  head(view.draw(), "state-red").click();
  const root = view.draw();
  assert.ok(!ids(root).includes("sub-w4"));
  assert.ok(root.get("agents-section-state-red-state"));
  const again = await byState({ stored: Object.fromEntries(view.store) });
  assert.ok(!ids(again.draw()).includes("sub-w4"));
});

test("the row under the pointer and the one on screen stay where they are until the person leaves them", async () => {
  const view = await byState();
  const f = globalThis.fake;
  view.draw();
  view.draw().get("sub-w1").arg("on_hover")(true, view.cx);
  view.draw();
  // the hovered worker finishes its turn and asks; the Assistant on screen falls quiet
  f.shared["inbox.asks"] = [{ terminal: "w1", id: "ask." + Math.floor(Date.now() / 1000) }];
  for (const list of [f.agents, f.terminals]) Object.assign(list.find((a) => a.address === "t1"), { status: "idle" });
  let root = view.draw();
  assert.deepEqual(ids(root).slice(5), WORKING, "both stay in Working, in place");
  assert.deepEqual(ids(root).slice(0, 3), WAITING);
  assert.equal(root.get("sub-w1").text(), "Worker card form question <1m shop-site", "its word is today's");
  root.get("sub-w1").arg("on_hover")(false, view.cx);
  root = view.draw();
  assert.ok(ids(root).indexOf("sub-w1") < 4, "left: it moves to Waiting");
  assert.ok(ids(root).includes("ag-t1"), "still on screen");
  f.focused = { tab: "tab-t7" };
  for (const a of f.agents) a.focused = a.address === "t7";
  assert.ok(!ids(view.draw()).includes("ag-t1"), "left: it falls to Quiet, folded");
});

test("a pinned session stays first; a picked project, everything else in one line", async () => {
  const view = await byState({ stored: { pins: '["t5","w2"]' } });
  let root = view.draw();
  assert.deepEqual(ids(root).slice(0, 3), ["ag-t5", "sub-w2", "sub-vm-demo/w3"]);
  assert.equal(head(root, "pinned").text(), "Pinned 2");
  root.get("scope-ring-shop").click();
  root = view.draw();
  assert.equal(root.get("agents-else").text(), "Everything else 19 1 waiting");
  assert.deepEqual(ids(root), ["ag-t5", "sub-w2", "sub-w4", "sub-w5", "ag-t1", "sub-r3", "sub-w1"]);
  root.get("agents-else").click();
  root = view.draw();
  assert.ok(ids(root).includes("sub-vm-demo/w3"));
  assert.equal(head(root, "state-red-else").text(), "Waiting 1");
});

test("few agents, no projects, the add-on off, the rail", async () => {
  const few = (await byState({ world: FEW, projects: ONE_SHOP, settings: {}, ready: [] })).draw();
  assert.deepEqual(ids(few), ["sub-r3", "sub-w1", "ag-t1"]);
  assert.equal(few.get("scope-strip"), undefined);
  const plain = (await byState({ projects: "" })).draw();
  assert.ok(!plain.get("ag-list").all().some((el) => String(el.arg("id")).startsWith("agents-square-")));
  const rail = (await byState({ px: 60 })).draw();
  assert.equal(rail.get("ag-list").all().filter((el) => el.arg("id") === "ag-t1").length, 1);
});

test("a draw is cheap: at most 243 elements with thirty agents, each live list read once", async () => {
  for (const px of [268, 212]) {
    const view = await byState({ px });
    view.draw();
    const read = {};
    for (const name of ["agents", "terminals", "panes", "spaces"]) {
      const list = globalThis.fake[name];
      Object.defineProperty(globalThis.fake, name, { configurable: true, get: () => ((read[name] = (read[name] ?? 0) + 1), list) });
    }
    const asked = globalThis.fake.asked?.length ?? 0, files = globalThis.fake.read.length;
    const root = view.draw();
    assert.ok(root.all().length <= 243, `${root.all().length} elements at ${px} px`);
    assert.deepEqual(read, { agents: 1, terminals: 1, panes: 1, spaces: 1 });
    assert.deepEqual([globalThis.fake.asked?.length ?? 0, globalThis.fake.read.length], [asked, files]);
  }
});

test("a saved order: priority is By state, every other value and none By project; a draw never writes it", async () => {
  for (const sort of [undefined, "grouped", "parent", "prefix", "project", "priority"]) {
    const view = await agentsTab();
    if (sort) globalThis.fake.shared["agents.sort"] = sort;
    assert.equal(Boolean(view.draw().get("agents-section-state-red")), sort === "priority", String(sort));
    assert.equal(globalThis.fake.shared["agents.sort"], sort);
  }
});
