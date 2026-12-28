import test from "node:test";
import assert from "node:assert/strict";
import { FEW, ONE_SHOP, THIRTY, agentsTab, lines } from "./fake/agents-world.js";
import { deliver } from "./fake/window.js";

// The Agents tab by project (SF-220), the real views on stand-ins, with the window of the approved picture (fake/agents-world.js).
const over = (view, id) => { view.draw().get(id).arg("on_hover")(true, view.cx); return view.draw(); };
const counts = (root) => root.get("agents-counts")?.text() ?? null;
const lit = (root) => root.get("ag-list").all().filter((el) => el.arg("bg") === "selected").map((el) => el.arg("id"));
const SHOP = ["■ Shop", "shop-site Assistant working", "  Lead", "  card layout", "  Worker card form working", "  Worker balance check question", "  Worker receipt", "    Reviewer working", "  Worker payment retries error", "shop-api Assistant", "  docs lookup", "  Worker refund route ready"];
// Without projects nobody leads: the sessions stand in the order of the tabs.
const PLAIN = ["shop-site Assistant working", "  card layout", ...SHOP.slice(2, 3), ...SHOP.slice(4)];
const REST = ["■ Atlas", "atlas-web Assistant · Lead working", "  map colours working", "  Worker faster tiles working 48m", "  Worker search page", "    Reviewer working", "atlas-docs Assistant", "  style guide ready 30m",
  "notes Assistant", "■ Billing", "billing vm-demo Assistant · Lead", "  Worker invoice pages working 33m", "  Worker tax rules working", "■ Data", "data-jobs vm-demo Assistant working", "  Lead", "  Worker nightly import question 1h", "backup vm-demo Assistant", "Quiet for a day or more 4 ›"];

test("thirty agents: the picture's rows, the counts line, the strip; sessions in panes and behind chats alike", async () => {
  for (const panes of [true, false]) {
    const root = (await agentsTab({ panes })).draw();
    assert.deepEqual(lines(root), [...SHOP, ...REST]);
    assert.equal(counts(root), "3 waiting 2 ready 10 working");
    assert.ok(root.get("scope-strip"));
    assert.deepEqual(lit(root), ["ag-t1"]);
  }
});

test("212 px: no machine, work is a ring, a question or an error has a second line, ready has no time", async () => {
  const root = (await agentsTab({ px: 212 })).draw();
  const got = lines(root);
  assert.deepEqual([got[1], got[15], got[19], got[21], got[22]], ["shop-site Assistant ○", "  Worker faster tiles 48m ○", "  style guide ready", "■ Billing", "billing Assistant · Lead"]);
  assert.deepEqual(["sub-w2", "sub-w4", "sub-vm-demo/w3", "sub-w5", "sub-w1"].map((id) => root.get(id).arg("h")), [42, 42, 42, 26, 26]);
  assert.equal(root.get("two-vm-demo/w3").kids[1].text(), "question 1h");
  assert.match(root.get("state-t9").arg("tooltip"), /^ready for 30m$/);
});

test("a draw is cheap: at most 243 elements with thirty agents, each live list read once", async () => {
  for (const px of [268, 212]) {
    const view = await agentsTab({ px });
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
    assert.deepEqual([globalThis.fake.asked?.length ?? 0, globalThis.fake.read.length], [asked, files], "a draw asks nothing and reads no file");
  }
});

test("few agents: a project of one space has its heading, its space under it; a reviewer's error", async () => {
  const root = (await agentsTab({ world: FEW, projects: ONE_SHOP, settings: {}, ready: [] })).draw();
  assert.deepEqual(lines(root), ["■ Shop", "shop-site Assistant working", "  Lead", "  Worker card form question", "  Worker receipt", "    Reviewer error", "notes Assistant"]);
  assert.equal(counts(root), "2 waiting 1 working");
  assert.equal(root.get("scope-strip"), undefined, "the setting is off");
});

test("nobody at work; no agents at all; no projects' file", async () => {
  const world = [["notes", [["t1", "Assistant", "idle", 5, { labels: { "herdr.role": "coordinator" } }], ["t2", "trip plan", "idle", 5]]]];
  assert.equal(counts((await agentsTab({ world, ready: [] })).draw()), "Nobody is at work");
  const empty = (await agentsTab({ world: [["notes", []]], ready: [] })).draw();
  assert.equal(counts(empty), null);
  assert.match(empty.text(), /No agent status yet/);
  const plain = (await agentsTab({ world: THIRTY.slice(0, 2), projects: "" })).draw();
  assert.deepEqual(lines(plain), PLAIN);
  assert.equal(plain.get("scope-strip"), undefined);
});

test("a press on a count shows only those, a second one all; the keys walk the whole list all the time", async () => {
  const view = await agentsTab();
  const order = (view.draw(), globalThis.fake.order);
  assert.deepEqual(order.slice(0, 5), ["t1", "t2", "t3", "t4", "t5"], "from top to bottom, those in a pane");
  assert.equal(order.length, 17, "the quiet ones too");
  view.draw().get("agents-count-waiting").click();
  let root = view.draw();
  assert.deepEqual(lines(root), ["■ Shop", "shop-site", "  Worker balance check question", "  Worker payment retries error", "■ Data", "data-jobs vm-demo", "  Worker nightly import question 1h"]);
  assert.equal(root.get("agents-count-waiting").arg("bg"), "selected");
  assert.deepEqual(globalThis.fake.order, order);
  root.get("agents-space-shop-site").click();
  assert.deepEqual(globalThis.fake.ran.at(-1), ["space.select", { id: "shop-site" }]);
  root.get("agents-count-waiting").click();
  assert.equal(lines(view.draw()).length, SHOP.length + REST.length);
  assert.ok(![...view.store.values()].includes("red"), "the filter is not kept");
  view.lists.agents.filter = "green";
  globalThis.fake.shared["inbox.tasks"] = [];
  globalThis.fake.agents.find((a) => a.address === "t9").status = "idle";
  assert.equal(lines(view.draw()).length, SHOP.length + REST.length, "the last ready one is gone: all are back");
});

test("the command agents-filter: from Spaces it opens Agents with what waits, then ready, working, all", async () => {
  const view = await agentsTab({ stored: { "lists.tab": "spaces" } });
  view.draw();
  const next = async () => { deliver("agents-filter"); await view.settle(); const root = view.draw(); return ["waiting", "ready", "working"].filter((w) => root.get("agents-count-" + w)?.arg("bg") === "selected").join(); };
  assert.deepEqual([await next(), await next(), await next(), await next(), await next()], ["waiting", "ready", "working", "", "waiting"]);
  assert.equal(view.lists.tab, "agents");
  globalThis.fake.shared["agents.sort"] = "priority";
  await next();
  assert.ok(view.draw().get("ag-list"), "by state has no filter");
});

test("a picked project: its rows and counts, everything else in one line that opens for the moment; the pick is the Spaces tab's", async () => {
  const view = await agentsTab();
  view.draw().get("scope-ring-shop").click();
  let root = view.draw();
  assert.deepEqual(lines(root), [...SHOP, "Everything else 19 1 waiting ›"]);
  assert.equal(counts(root), "2 waiting 1 ready 3 working");
  assert.equal(view.store.get("lists.scope"), "shop");
  root.get("agents-else").click();
  assert.deepEqual(lines(view.draw()).slice(13), REST);
  view.lists.spaces.pickScope("atlas", view.cx);
  root = view.draw();
  assert.equal(lines(root).at(-1).slice(0, 15), "Everything else");
  view.lists.pick("spaces", view.cx);
  assert.equal(view.draw().get("scope-chip-atlas")?.arg("bg") !== undefined, true);
  deliver("scope-0");
  await view.settle();
  view.lists.pick("agents", view.cx);
  assert.equal(lines(view.draw()).length, SHOP.length + REST.length);
});

test("folds: a heading and an Assistant's team, kept for the next start; a pin too", async () => {
  const view = await agentsTab();
  view.draw().get("agents-project-atlas").click();
  over(view, "ag-t1").get("agents-fold-s:shop-site").click();
  const folded = lines(view.draw());
  assert.deepEqual(folded.slice(0, 2), ["■ Shop", "shop-site Assistant 7 working ›"]);
  assert.ok(folded.includes("■ Atlas 7 ready ›"));
  over(view, "ag-t5").get("pin-t5").click();
  const again = await agentsTab({ stored: Object.fromEntries(view.store) });
  const root = again.draw();
  assert.deepEqual(lines(root).slice(0, 4), ["Pinned 1", "docs lookup Shop shop-api", "■ Shop", "shop-site Assistant 7 working ›"]);
  assert.equal(root.get("pin-tag-t5").text(), "Shop");
  assert.equal(root.get("ag-list").all().filter((el) => el.arg("id") === "ag-t5").length, 1);
});

test("under a filter a heading folds nothing", async () => {
  for (const [id, stored] of [["agents-project-shop", {}], ["agents-section-pinned", { pins: '["t1"]' }]]) {
    const view = await agentsTab({ stored });
    assert.ok(view.draw().get(id).arg("on_click"), id);
    view.draw().get("agents-count-waiting").click();
    assert.ok(view.draw().get(id), id);
    assert.equal(view.draw().get(id).arg("on_click"), undefined, id);
  }
});

test("the pinned group folds apart in the two tabs", async () => {
  const view = await agentsTab({ stored: { pins: '["t5"]' } });
  view.draw().get("agents-section-pinned").click();
  assert.equal(view.draw().get("ag-t5"), undefined);
  view.lists.pick("spaces", view.cx);
  assert.ok(view.draw().get("ag-t5"), "Spaces has it open");
});

test("the quiet ones: opened they say their space and how long, and that their task is closed once its list is read", async () => {
  const view = await agentsTab();
  view.draw().get("agents-section-quiet").click();
  const quiet = () => lines(view.draw()).slice(-4);
  assert.deepEqual(quiet(), ["  trip plan notes 5d", "  price table billing 1d", "  old report data-jobs 4d", "  Worker csv cleanup data-jobs 6d"]);
  view.lists.spaces.feed.states = new Map([["vm-demo:data#4", "done"], [":data#4", "running"]]);
  assert.ok(quiet().includes("  Worker csv cleanup task closed 6d"));
  view.draw().get("sub-vm-demo/w4").click();
  assert.deepEqual(globalThis.fake.ran.at(-1), ["terminal.peek", { terminal: "vm-demo/w4" }]);
  assert.match(view.store.get("agents.folded"), /open:quiet/);
});

test("the task lists as read become a map by key, once a read", async () => {
  const view = await agentsTab();
  const feed = view.lists.spaces.feed;
  feed.local = [{ machine: null, slug: "shop", folder: "/f", tasks: [{ id: 1, state: "done" }, { id: 2, state: "running" }] }];
  feed.readHere = async () => true;
  await feed.read();
  assert.deepEqual([feed.closed("w1", "shop#1"), feed.closed("w2", "shop#2"), feed.closed("vm/w1", "shop#1"), feed.closed("w1", undefined)], [true, false, false, false]);
});

test("a question of a card is timed by the card, a task's word by the task; a restart keeps the times", async () => {
  const view = await agentsTab();
  view.draw();
  const now = Date.now();
  globalThis.fake.shared["inbox.asks"] = [{ terminal: "w6", id: "ask." + Math.floor(now / 1000) }];
  let row = view.draw().get("sub-w6").text();
  assert.equal(row, "Worker faster tiles question", "not the 48 minutes of its work");
  row = (await agentsTab({ ready: [["w5", 125]] })).draw().get("sub-w5").text();
  assert.equal(row, "Worker refund route ready 2h", "Herdr's own state is 14 minutes old");
  const again = await agentsTab({ stored: Object.fromEntries(view.store) }); // a new start, and Herdr has no times
  for (const k of globalThis.fake.terminals) k.status_ms = null;
  assert.equal(again.draw().get("sub-vm-demo/w1").text(), "Worker invoice pages working 33m");
});

test("looking at a ready session keeps its time", async () => {
  const view = await agentsTab();
  view.draw();
  const before = view.lists.agents.changed.t9.at;
  globalThis.fake.agents.find((a) => a.address === "t9").status = "idle";
  const root = view.draw();
  assert.equal(root.get("state-t9"), undefined);
  assert.equal(view.lists.agents.changed.t9.at, before);
});

test("a space opened while Agents shows joins its project without a look at Spaces; the moment its git is asked its session is among the others", async () => {
  const view = await agentsTab();
  view.draw();
  const projects = JSON.parse(globalThis.fake.files["/home/p/.config/herdr-projects/projects.json"]);
  projects.projects.shop.members.push("shop-pay");
  globalThis.fake.files["/home/p/.config/herdr-projects/projects.json"] = JSON.stringify(projects);
  await view.reread();
  globalThis.fake.spaces.push({ id: "shop-pay", name: "shop-pay", folder: "/f/shop-pay", index: 9, active: false, tabs: [{ id: "tab-n1", name: "refunds", index: 1 }] });
  globalThis.fake.agents.push({ address: "n1", space: "shop-pay", tab: "tab-n1", tab_name: "refunds", pane: "p-n1", status: "working", program: { name: "Claude Code", agent: true } });
  const held = lines(view.draw());
  assert.deepEqual(held.slice(-3), ["Other sessions 1", "  refunds working", "Quiet for a day or more 4 ›"]);
  view.lists.spaces.born["shop-pay"] -= 2000;
  assert.deepEqual(lines(view.draw()).slice(12, 15), ["shop-pay", "  refunds working", "■ Atlas"]);
});

test("the lead shows once, in its own space, also while it is open in a pinned tab of another", async () => {
  const view = await agentsTab();
  const f = globalThis.fake;
  f.spaces.find((w) => w.id === "shop-api").tabs.unshift({ id: "tab-view", name: "Lead", index: 0, active: true });
  f.panes.push({ pane: "p-view", tab: "tab-view", mod: "chat", name: "lead-tab:shop@mac-a", focused: true });
  for (const w of f.spaces) w.active = w.id === "shop-api";
  for (const a of f.agents) a.focused = false;
  for (const w of f.spaces.filter((x) => x.id === "shop-api")) for (const tab of w.tabs) tab.active = tab.id === "tab-view";
  f.focused = { tab: "tab-view" };
  const root = view.draw();
  assert.equal(root.get("ag-list").all().filter((el) => el.arg("id") === "ag-t2").length, 1);
  assert.deepEqual(lines(root).slice(0, 3), SHOP.slice(0, 3));
  assert.deepEqual(lit(root), ["ag-t2"], "and its row is the lit one");
});

test("under the pointer: the program's icon and the pin, for a worker the icon alone; the word stays", async () => {
  const view = await agentsTab();
  assert.deepEqual(over(view, "ag-t7").get("ag-t7").icons(), ["pin", "claude"]);
  assert.deepEqual(over(view, "sub-w1").get("sub-w1").icons(), ["claude"]);
  assert.equal(view.draw().get("state-w1").text(), "working");
});

test("the rail and two lists: no second strip, no counts line in the rail; a machine folded in Spaces is not folded here", async () => {
  const rail = (await agentsTab({ px: 60 })).draw();
  assert.equal(counts(rail), null);
  assert.equal(rail.all().filter((el) => el.arg("id") === "ag-t1").length, 1);
  const two = (await agentsTab({ settings: { project_scope: true, combined: false } })).draw();
  assert.equal(two.all().filter((el) => el.arg("id") === "scope-strip").length, 1);
  assert.equal(counts(two), "3 waiting 2 ready 10 working");
  const folded = (await agentsTab({ stored: { "machines.folded": '["vm-demo"]' } })).draw();
  assert.deepEqual(lines(folded), [...SHOP, ...REST]);
});

test("the Projects add-on off: spaces alone, no square, no strip", async () => {
  const view = await agentsTab({ world: THIRTY.slice(0, 2) });
  globalThis.fake.shared["addons.off"] = ["projects"];
  const root = view.draw();
  assert.deepEqual(lines(root), PLAIN);
  assert.equal(root.get("scope-strip"), undefined);
});
