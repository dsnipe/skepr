import test from "node:test";
import assert from "node:assert/strict";
import { open } from "./fake/window.js";

// The Calm look's sessions under a space (SF-190, SF-214): the lead's own row, no row for a task's worker or reviewer without a tab,
// what those say by the project's name or on the space's line, and a second line for "question" and "error" where there is little room. And the collapsed panel's mark on a Mac, whatever the switch says.
const ON = { calm_look: true };
const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: true, agent: true };
const LEAD = { "herdr.role": "coordinator" };
// The tabs of shop-site: [address, name, status, labels], each in a pane; the others are one session each.
const TABS = [["t1", "Assistant", "working", LEAD], ["t2", "Lead", "working", {}], ["t3", "docs lookup", "idle", {}]];
// Task sessions with no tab: [address, parent, name, status, labels].
const worker = (address, name, status = "working", more = {}, parent = "t1") => [address, parent, name, status, { "herdr.task": "SHOP-" + address.slice(1), ...more }];
const FOUR = [worker("w1", "card form"), worker("w2", "coupon codes"), worker("w3", "gift e-mail"), worker("w4", "price rounding")];
const waiting = (at, status = "blocked") => FOUR.map((k, i) => (i === at ? [...k.slice(0, 3), status, k[4]] : k));
const window = ({ tabs = TABS, kids = FOUR, active = "shop-site", api = "idle" } = {}) => {
  const all = [...tabs.map((x) => ["shop-site", ...x]), ["shop-api", "t9", "Assistant", api, LEAD]];
  return {
    spaces: ["shop-site", "shop-api"].map((id) => ({ id, active: id === active, tabs: all.filter((x) => x[0] === id).map(([, a, name]) => ({ id: "tab-" + a, name })) })),
    agents: all.map(([space, address, name, status]) => ({ address, space, tab: "tab-" + address, tab_name: name, pane: "p-" + address, status: status === "error" ? "blocked" : status, focused: address === "t1" && active === "shop-site", program: CLAUDE })),
    panes: all.map(([, a]) => ({ pane: "p-" + a, tab: "tab-" + a })),
    terminals: [...all.map(([, address, , status, labels]) => ({ address, state: "live", status, turn: 1, program: CLAUDE, labels })),
      ...kids.map(([address, parent, name, status, labels]) => ({ address, parent, name, state: "live", status, turn: 1, program: CLAUDE, labels }))],
    slots: {}, tab: "tab-t1",
  };
};
const SHOP = { version: 1, machine: "mac-a", projects: { shop: { title: "Shop", lead: "tab:shop-site#Lead", members: ["shop-api"] } } };
const show = ({ options = ON, projects = { version: 1, projects: {} }, px, more = {}, stored, settings, ...rest } = {}) =>
  open({ window: window(rest), projects, stored, settings, width: px, more: { options, ...(px ? { layout: { id: "sidebar", size: { px } } } : {}), ...more } });
const ids = (root) => root.get("spaces-list").all().map((el) => el.arg("id") ?? "").filter((id) => /^(ag-|kid-|sub-|workers-)/.test(id));
const who = (root, a) => root.get("who-" + a)?.text() ?? null;
const word = (root, a) => root.get("state-" + a)?.text() ?? null;

test("the lead has a row of its own among the sessions, and the heading's button doesn't repeat its word; a press opens it", async () => {
  const root = (await show({ projects: SHOP, kids: [] })).draw();
  assert.deepEqual(ids(root), ["ag-t1", "ag-t2", "ag-t3"]);
  assert.deepEqual([who(root, "t2"), word(root, "t2")], ["Lead", "working"]);
  assert.equal(root.get("project-shop").text(), "Shop Lead");
  assert.doesNotMatch(root.get("ag-t2").text(), /⭐/);
  assert.equal(root.get("ag-t2").arg("opacity"), undefined);
  root.get("ag-t2").click();
  assert.deepEqual(globalThis.fake.ran, [["pane.focus", { pane: "p-t2" }]]);
  assert.deepEqual(globalThis.fake.order, ["t1", "t2", "t3", "t9"], "the keys go down the list, each session once");
});

test("the lead's row is never dimmed, whatever its setting; focused, it is the one row lit, with the heading's button", async () => {
  const view = await show({ projects: SHOP, settings: { show_lead_tab_in_space: true } });
  for (const a of globalThis.fake.agents) a.focused = a.address === "t2";
  globalThis.fake.focused = { tab: "tab-t2" };
  const root = view.draw();
  assert.equal(root.get("ag-t2").arg("opacity"), undefined);
  assert.deepEqual(root.all().filter((el) => el.arg("bg") === "selected").map((el) => el.arg("id")).filter((id) => !/^lists-tab/.test(id)), ["project-lead-shop", "ag-t2"]);
});

test("one agent that is both is one row", async () => {
  const root = (await show({ projects: { ...SHOP, projects: { shop: { title: "Shop", lead: "shop-site", members: ["shop-api"] } } }, tabs: [TABS[0]], kids: [] })).draw();
  assert.deepEqual(ids(root), ["ag-t1"]);
  assert.equal(who(root, "t1"), "Assistant · Lead");
});

test("a folded project: the lead is the header's, once in the keys' walk", async () => {
  const root = (await show({ projects: SHOP, stored: { "projects.folded": '["shop"]' } })).draw();
  assert.deepEqual(ids(root), []);
  assert.equal(globalThis.fake.order.filter((a) => a === "t2").length, 1);
});

const REVIEWER = ["r1", "w2", "coupon tests", "error", { "herdr.task": "SHOP-2", "herdr.role": "reviewer" }];
const peeked = () => globalThis.fake.ran.filter(([c]) => c === "terminal.peek").map(([, a]) => a.terminal);
const press = (el) => { el.click(); return peeked(); };
const PLAIN = { version: 1, projects: {} };

test("no row for a task's worker or reviewer without a tab, working, asking or stopped, nor a row \"Workers\"", async () => {
  for (const kids of [FOUR, waiting(2), [...waiting(2, "error"), REVIEWER], [FOUR[0]]]) {
    for (const [projects, px] of [[PLAIN], [SHOP], [SHOP, 212]]) {
      const root = (await show({ kids, projects, px, stored: { "workers.opened": '["shop-site"]' } })).draw();
      assert.deepEqual(ids(root), ["ag-t1", "ag-t2", "ag-t3"]);
      assert.doesNotMatch(root.get("spaces-list").text(), /Workers|Reviewer|card form|coupon|gift|rounding/);
    }
  }
});

test("no project: what they say is on the open space's line, a click peeks at it", async () => {
  for (const [kids, says, asks] of [[waiting(2), "question"], [waiting(2, "error"), "error"], [FOUR, "question", [{ terminal: "w3" }]]]) {
    const view = await show({ kids });
    if (asks) globalThis.fake.shared["inbox.asks"] = asks;
    const root = view.draw();
    const mark = root.get("space-state-shop-site");
    assert.equal(mark.text(), says);
    assert.equal(mark.arg("tooltip"), `Worker gift e-mail: ${says}\nClick to open`);
    assert.deepEqual(press(mark), ["w3"]);
  }
  const two = (await show({ kids: [...waiting(2), REVIEWER] })).draw().get("space-state-shop-site");
  assert.equal(two.text(), "2 waiting");
  assert.equal(two.arg("tooltip"), "Reviewer coupon tests: error\nClick to open");
  assert.equal((await show()).draw().get("space-state-shop-site"), undefined, "work is not said on an open space's line");
});

test("no project: what a task says for its worker is on the line too: asked, ready, stopped", async () => {
  const kids = FOUR.map((k, i) => (i === 1 ? [...k.slice(0, 3), "idle", k[4]] : k));
  const reviewer = ["r1", "w2", "coupon tests", "idle", { "herdr.task": "SHOP-2", "herdr.role": "reviewer" }];
  for (const [task, says] of [[{ kind: "waiting", needs: "question" }, "question"], [{ kind: "merge" }, "ready"], [{ kind: "stopped" }, "error"], [{ kind: "asks" }, "question"]]) {
    const view = await show({ kids: [...kids, reviewer] });
    globalThis.fake.shared["inbox.tasks"] = [{ ref: "SHOP-2", live: ["w2", "r1"], ...task }];
    const mark = view.draw().get("space-state-shop-site");
    assert.equal(mark.text(), says);
    assert.deepEqual(press(mark), ["w2"]);
  }
  // Its own question goes first, and one at work again isn't ready.
  for (const [status, task, says] of [["blocked", { kind: "stopped" }, "question"], ["working", { kind: "merge" }, undefined], ["working", { kind: "waiting" }, "question"], ["working", { kind: "asks" }, undefined]]) {
    const view = await show({ kids: FOUR.map((k, i) => (i === 1 ? [...k.slice(0, 3), status, k[4]] : k)) });
    globalThis.fake.shared["inbox.tasks"] = [{ ref: "SHOP-2", live: ["w2"], ...task }];
    assert.equal(view.draw().get("space-state-shop-site")?.text(), says);
  }
});

test("under a project: a question is in the number by the name, a session's error a word there that peeks; the line says neither", async () => {
  for (const px of [391, 212]) {
    const asks = await show({ projects: SHOP, kids: waiting(2), px });
    await asks.settle();
    const asked = asks.draw();
    assert.equal(asked.get("project-waits-shop").text(), "1 waiting");
    assert.equal(asked.get("project-state-shop"), undefined, "the number has it");
    assert.equal(asked.get("space-state-shop-site"), undefined);

    const view = await show({ projects: SHOP, kids: waiting(2, "error"), px });
    const root = view.draw();
    const mark = root.get("project-state-shop");
    assert.equal(mark.text(), "error");
    assert.equal(mark.arg("tooltip"), "Worker gift e-mail: error\nClick to open");
    assert.equal(root.get("space-state-shop-site"), undefined);
    assert.deepEqual(press(mark), ["w3"]);
    assert.ok(view.draw().get("ag-t1"), "the click folds nothing");
  }
  const task = await show({ projects: SHOP });
  globalThis.fake.shared["inbox.tasks"] = [{ ref: "SHOP-2", live: ["w2"], kind: "stopped" }];
  assert.equal(task.draw().get("project-state-shop").text(), "error", "also while the number has not got it");
  assert.equal((await show({ projects: SHOP })).draw().get("project-state-shop"), undefined, "work is not said by the name");
});

test("a worker in a tab of its own is that tab's session, in the tabs' order", async () => {
  const tabs = [TABS[0], ["t5", "receipt text", "done", { "herdr.task": "SHOP-5" }], TABS[2]];
  const root = (await show({ tabs })).draw();
  assert.deepEqual(ids(root), ["ag-t1", "ag-t5", "ag-t3"]);
  assert.deepEqual([who(root, "t5"), word(root, "t5")], ["Worker receipt text", "ready"]);
  assert.deepEqual(globalThis.fake.order, ["t1", "t5", "t3", "t9"]);
});

test("a pinned Assistant takes no worker or reviewer along in the Spaces list; what they say is still said", async () => {
  const kids = [...waiting(1), REVIEWER, ["s1", "t1", "notes", "working", {}]];
  const root = (await show({ kids, stored: { pins: '["t1"]' } })).draw();
  assert.deepEqual(ids(root), ["ag-t1", "sub-s1", "ag-t2", "ag-t3"]);
  assert.equal(root.get("space-state-shop-site").text(), "2 waiting");
});

test("two lists after the combined view: a space added then draws, and no word of the old view stays", async () => {
  const view = await show({ projects: SHOP, kids: waiting(2, "error") });
  assert.ok(view.draw().get("project-state-shop"));
  globalThis.fake.spaces.push({ id: "shop-new", index: 3, name: "shop-new", folder: "/f/shop-new", active: false, status: null, tabs: [] });
  globalThis.fake.files["/home/p/.config/herdr-projects/projects.json"] = JSON.stringify({ ...SHOP, projects: { shop: { ...SHOP.projects.shop, members: ["shop-api", "shop-new"] } } });
  await view.reread();
  view.lists.spaces.settings.combined = false;
  assert.equal(view.draw().get("project-state-shop"), undefined);
});

test("a helper of a task stays under a pinned session", async () => {
  const helper = ["h1", "t1", "lookup", "working", { "herdr.task": "SHOP-1", "herdr.role": "helper" }];
  assert.ok((await show({ kids: [helper, FOUR[0]], stored: { pins: '["t1"]' } })).draw().get("sub-h1"));
});

test("ready work of a worker in an open project space is a word by the name while the number has not got it", async () => {
  const view = await show({ projects: SHOP, kids: FOUR.map((k, i) => (i === 1 ? [...k.slice(0, 3), "idle", k[4]] : k)) });
  globalThis.fake.shared["inbox.tasks"] = [{ ref: "SHOP-2", live: ["w2"], kind: "merge" }];
  assert.equal(view.draw().get("project-state-shop").text(), "ready", "while the number has not got it");
});

test("a press on the word of a hidden one starts nothing, and a release there goes on to the row, as on the space's arrow", async () => {
  const mark = (await show({ kids: waiting(2) })).draw().get("space-state-shop-site");
  assert.equal(mark.fire("on_mouse_down", "left").stopped, true);
  assert.equal(mark.fire("on_mouse_up", "left").stopped, false);
});

test("a worker whose parent is gone is counted under its task's space", async () => {
  const kids = [worker("w1", "card form", "blocked", { "herdr.task.space": "shop-api" }, "gone")];
  const root = (await show({ kids, active: "shop-api" })).draw();
  assert.deepEqual(ids(root), ["ag-t9"]);
  assert.equal(root.get("space-state-shop-api").text(), "question");
});

test("a sub-agent's row has one line and keeps its word there, in the Agents tab, which has them all", async () => {
  const root = (await show({ kids: [...waiting(0), REVIEWER], px: 212, stored: { "lists.tab": "agents" } })).draw();
  assert.ok(["w1", "w2", "w3", "w4", "r1"].every((a) => root.get("sub-" + a)));
  assert.deepEqual([word(root, "w1"), root.get("two-w1"), root.get("sub-w1").arg("h")], ["question", undefined, 26]);
});

test("another space's line counts its workers without naming one, and has no arrow for them", async () => {
  const kids = waiting(1).map((k) => [k[0], "t9", ...k.slice(2)]);
  const root = (await show({ kids })).draw();
  assert.equal(root.get("space-state-shop-api").text(), "question");
  assert.equal(root.get("space-who-shop-api"), undefined);
  assert.equal(root.get("space-arrow-shop-api"), undefined);
});

test("little room: question and error go to a second line, so the name has the first; working is not said", async () => {
  const kids = [];
  const tabs = [TABS[0], [...TABS[1].slice(0, 2), "blocked", {}], ["t3", "docs lookup", "done", {}]];
  const slim = (await show({ projects: SHOP, kids, tabs, px: 212 })).draw(), wide = (await show({ projects: SHOP, kids, tabs, px: 391 })).draw();
  for (const [a, id] of [["t2", "ag-t2"]]) {
    const two = slim.get("two-" + a);
    assert.equal(two.kids.length, 2);
    assert.ok(two.kids[0].get("who-" + a) && !two.kids[0].get("state-" + a) && two.kids[1].arg("id") === "state-" + a);
    assert.equal(slim.get(id).arg("h"), 42);
    assert.equal(wide.get("two-" + a), undefined);
    assert.equal(wide.get(id).arg("h"), 26);
    assert.equal(word(wide, a), word(slim, a));
  }
  assert.deepEqual([slim.get("two-t3"), word(slim, "t3")], [undefined, "ready"], "ready is short: it stays on the line");
  assert.deepEqual([word(slim, "t1"), word(wide, "t1")], [null, "working"]);
});

test("the lead asks: open, its row has the word and the heading's button the dot; folded, the button has the word", async () => {
  const tabs = [TABS[0], [...TABS[1].slice(0, 2), "blocked", {}]];
  const at = (rest) => show({ projects: SHOP, tabs, kids: [], ...rest });
  const folded = { "projects.folded": '["shop"]' };
  for (const px of [391, 212]) {
    const root = (await at({ px, api: "blocked" })).draw();
    const button = root.get("project-lead-shop");
    assert.deepEqual([button.text(), root.get("project-lead-state-shop").kids[0].arg("bg"), word(root, "t2")], ["Lead", "#ff7a7e", "question"]);
    assert.equal(button.arg("tooltip"), "Open the lead\nLead: question");
    assert.equal(root.get("project-waits-shop"), undefined, "each question is said in its row or line");
  }
  const wide = (await at({ px: 391, api: "blocked", stored: folded })).draw();
  assert.deepEqual([wide.get("project-lead-shop").text(), wide.get("project-waits-shop").text()], ["question Lead", "1 waiting"]);
  const slim = (await at({ px: 212, api: "blocked", stored: folded })).draw();
  assert.deepEqual([slim.get("project-lead-shop").text(), slim.get("project-waits-shop").text()], ["Lead", "1"]);
  assert.equal((await at({ px: 212, stored: folded })).draw().get("project-lead-shop").text(), "question Lead", "alone it has the room");
  // An error in a space beside the lead's question: narrow, both are dots.
  const stuck = (await at({ px: 212, api: "error", stored: folded })).draw();
  assert.deepEqual([stuck.get("project-state-shop").text(), stuck.get("project-state-shop").arg("tooltip"), stuck.get("project-lead-shop").text()], ["", "In its spaces: error", "Lead"]);
  assert.equal((await at({ px: 391, api: "error", stored: folded })).draw().get("project-state-shop").text(), "error");
  const three = (await at({ px: 391, api: "error", kids: [FOUR[0], worker("w2", "coupon codes", "blocked")], stored: folded })).draw();
  assert.deepEqual([three.get("project-state-shop").text(), three.get("project-waits-shop").text(), three.get("project-lead-shop").text()], ["", "1 waiting", "question Lead"], "all three leave the name its room");
});

test("a pinned lead has no row in its space: the button keeps the word", async () => {
  const root = (await show({ projects: SHOP, kids: [], stored: { pins: '["t2"]' } })).draw();
  assert.equal(root.get("project-lead-shop").text(), "working Lead");
});

test("only red and green, the numbers grey", async () => {
  const root = (await show({ kids: waiting(0) })).draw();
  const list = root.get("spaces-list").all();
  const set = list.flatMap((e) => ["bg", "text_color", "border_color"].map((k) => e.arg(k))).filter((c) => /^#/.test(c ?? ""));
  assert.deepEqual(new Set(set), new Set(["#ff7a7e"]));
});

test("the switch off: no lead's row, no second line, no word for workers", async () => {
  for (const options of [{}, { calm_look: false }]) {
    const root = (await show({ options, projects: SHOP, kids: waiting(2), px: 212 })).draw();
    assert.deepEqual(ids(root), ["ag-t1", "ag-t3", "ag-t9"]);
    assert.ok(!root.all().some((el) => /^two-|^project-state-|^space-state-/.test(el.arg("id") ?? "")));
    assert.equal(root.get("ag-t1").arg("h"), 30);
    assert.deepEqual(globalThis.fake.order, ["t2", "t1", "t3", "t9"], "the header is the lead's row there");
  }
});

test("the collapsed panel of a normal Mac window has Skepr's mark left of the +, a click opens the panel; nowhere else", async () => {
  const draw = (px, win, options, appSettings) => show({ px, options, more: { win, appSettings } });
  for (const options of [{}, ON]) {
    const root = (await draw(76, undefined, options)).draw();
    const row = root.all().find((el) => el.kids.some((k) => k.arg?.("id") === "rail-mark"));
    assert.equal(row.kids[0].arg("id"), "rail-mark");
    assert.ok(row.kids[1].get("space-new"), "the + follows");
    assert.match(root.get("rail-mark").kids[0].kind, /skepr-on-dark/);
    globalThis.fake.shared["sidebar.width"] = 300;
    root.get("rail-mark").click();
    assert.deepEqual(globalThis.fake.ran, [["layout.resize", { id: "sidebar", px: 300 }]]);
  }
  assert.match((await draw(76, undefined, {}, { dark: false })).draw().get("rail-mark").kids[0].kind, /skepr-on-light/);
  for (const [px, win] of [[391], [60], [76, { platform: "macos", fullscreen: true }], [76, { platform: "linux" }]]) {
    const root = (await draw(px, win, {})).draw();
    assert.equal(root.get("rail-mark"), undefined);
    assert.ok(root.get("space-new"));
  }
});
