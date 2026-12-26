import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { open } from "./fake/window.js";

// The Calm look's words for a session's state in the left panel (SF-183): question, error, ready, working; the address and the
// program's icon only under the pointer. With the switch off the panel is as it was (every other test here draws it so).
const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: true, agent: true };
const term = (address, more = {}) => ({ address, state: "live", status: "idle", turn: 1, program: CLAUDE, labels: {}, ...more });
const chat = (address, tab, more = {}) => term(address, { labels: { "herdr.tab": tab }, ...more });
const SPACES = [
  { id: "s1", name: "shop-site", active: true, tabs: ["tA", "tB", "tC", "tD", "tE"].map((id) => ({ id, name: "Tab " + id })) },
  { id: "s2", name: "shop-api", tabs: [{ id: "tF", name: "Session F" }] },
];
const STATES = [chat("t1", "tA", { status: "working" }), chat("t2", "tB", { status: "blocked" }), chat("t3", "tC", { status: "error" }), chat("t4", "tD", { status: "done" }), chat("t5", "tE")];
const ON = { options: { calm_look: true } };
const show = async ({ terminals = STATES, agents = [], panes = [], stored = {}, px, more = ON, projects = { version: 1, projects: {} }, spaces = SPACES } = {}) =>
  open({ window: { spaces, agents, terminals, panes, slots: {}, tab: null }, projects, stored, width: px,
    more: { ...more, ...(px ? { layout: { id: "sidebar", size: { px } } } : {}) } });
const over = (view, id) => { view.draw().get(id).arg("on_hover")(true, view.cx); return view.draw(); };
const colours = (el) => el.all().flatMap((e) => ["bg", "text_color", "border_color"].map((k) => e.arg(k))).filter((c) => typeof c === "string");

test("each session says its state in a word, an idle one says nothing", async () => {
  for (const stored of [{}, { "lists.tab": "agents" }]) {
    const root = (await show({ stored })).draw();
    const said = ["t1", "t2", "t3", "t4", "t5"].map((a) => root.get("state-" + a)?.text() ?? null);
    assert.deepEqual(said, ["working", "question", "error", "ready", null]);
  }
});

test("red only on a question and an error, green only on ready; no tint, no bar, no amber", async () => {
  const root = (await show()).draw();
  const dots = ["t1", "t2", "t3", "t4"].map((a) => root.get("state-" + a).all().map((e) => e.arg("bg")).filter(Boolean));
  assert.deepEqual(dots, [[], ["#ff7a7e"], ["#ff7a7e"], ["#3dd68c"]]);
  const all = colours(root.get("spaces-list"));
  assert.ok(!all.some((c) => c.startsWith("#ff0000") || c === "working" || c === "done"), String(new Set(all)));
});

test("the program's icon shows only under the pointer, no address at all, and the word stays", async () => {
  for (const [stored, id] of [[{}, "tab-tB"], [{ "lists.tab": "agents" }, "ag-t2"]]) {
    const view = await show({ stored });
    const rest = view.draw().get(id);
    assert.doesNotMatch(rest.text(), /t2/);
    assert.deepEqual(rest.icons(), []);
    const row = over(view, id).get(id);
    assert.equal(row.get("addr-t2"), undefined);
    assert.doesNotMatch(row.text(), /t2/);
    assert.deepEqual(row.icons().filter((n) => n !== "pin"), ["claude"]);
    assert.equal(row.get("state-t2").text(), "question");
  }
});

test("an agent in a pane that Herdr calls blocked: its record tells an error from a question; none: Needs you", async () => {
  const agents = ["a1", "a2"].map((address, i) => ({ address, tab: ["tA", "tB"][i], pane: "p" + i, space: "s1", status: "blocked" }));
  const panes = agents.map((a) => ({ pane: a.pane, tab: a.tab }));
  const view = await show({ agents, panes, terminals: [term("a1", { status: "error" }), term("a2", { status: "blocked" })] });
  assert.deepEqual(["a1", "a2"].map((a) => view.draw().get("state-" + a).text()), ["error", "question"]);
  globalThis.fake.terminals = [];
  assert.equal(view.draw().get("state-a1").text(), "Needs you");
});

test("a space that isn't open says what its sessions say together", async () => {
  const spaces = [{ ...SPACES[0], active: false }, SPACES[1]];
  assert.equal((await show({ spaces })).draw().get("space-state-s1").text(), "2 waiting");
  assert.equal((await show({ spaces, terminals: STATES.slice(3) })).draw().get("space-state-s1").text(), "ready");
  assert.equal((await show({ spaces, terminals: STATES.slice(4) })).draw().get("space-state-s1"), undefined);
});

test("a narrow panel: working gives its room to the name, what waits or is ready stays; the rail has dots only", async () => {
  const slim = (await show({ px: 212 })).draw();
  assert.deepEqual(["t1", "t2", "t4"].map((a) => slim.get("state-" + a)?.text() ?? null), [null, "question", "ready"]);
  const spaces = [{ ...SPACES[0], status: "blocked" }, { ...SPACES[1], status: "working" }];
  const rail = (await show({ px: 60, spaces })).draw();
  assert.equal(rail.get("space-state-s1").text(), "");
  assert.equal(rail.get("space-state-s1").kids[0].arg("bg"), "#ff7a7e");
  assert.deepEqual(rail.get("space-state-s2").icons(), ["spinner"]);
  assert.equal(rail.get("state-t3").text(), "");
});

test("sub-agents, a folded agent and the sections of the Agents tab use the same words", async () => {
  const terminals = [chat("t1", "tA", { status: "working" }), term("w1", { parent: "t1", status: "error" }), term("w2", { parent: "t1", status: "done" }), chat("t4", "tD", { status: "done" })];
  const stored = { "lists.tab": "agents" };
  const view = await show({ terminals, stored });
  const root = view.draw();
  assert.equal(root.get("state-w1").text(), "error");
  assert.equal(root.get("state-w2"), undefined, "a finished sub-agent reports to its parent");
  assert.match(root.text(), /Needs you .*Ready/);
  assert.doesNotMatch(root.text(), /\bDone\b/);
  view.lists.agents.folded.add("t1");
  assert.equal(view.draw().get("fold-state-t1").kids[0].arg("bg"), "#ff7a7e");
});

test("a project's header: its lead's state and, folded, what waits inside, in words", async () => {
  const fixture = JSON.parse(readFileSync(new URL("../fixtures/sidebar/header-tab-lead-working.json", import.meta.url), "utf8"));
  const draw = async (terminals = [], stored = { "projects.folded": '["shop"]' }) => {
    const view = await open({ ...fixture, stored, more: ON });
    for (const [address, status] of terminals) globalThis.fake.terminals.find((k) => k.address === address).status = status;
    return { root: view.draw() }; // a drawn element answers to every name, "then" too: never return one from async
  };
  const red = (el) => colours(el).some((c) => c.startsWith("#ff0000"));
  // the member's question is in the red number, as Tasks counts it; the lead's state is its word
  const { root } = await draw();
  assert.equal(root.get("project-lead-state-shop").text(), "working");
  assert.equal(root.get("project-shop").arg("border_color"), undefined);
  // the lead's own error, and a member's, which the number doesn't hold
  const { root: wrong } = await draw([["t2", "error"], ["t1", "error"]]);
  assert.equal(wrong.get("project-lead-state-shop").text(), "error");
  const member = wrong.get("project-state-shop"); // beside the number and the lead's word: its dot, the word in the tooltip
  assert.deepEqual([member.text(), member.kids[0].arg("bg"), member.arg("tooltip")], ["", "#ff7a7e", "In its spaces: error"]);
  assert.ok(!red(wrong.get("project-state-shop")));
});

test("a project's number: red counts what asks, tasks to accept are green and only when nothing asks", async () => {
  const fixture = JSON.parse(readFileSync(new URL("../fixtures/sidebar/header-tab-lead-working.json", import.meta.url), "utf8"));
  const row = (more = {}) => ({ machine: null, space: fixture.window.spaces[0].id, folder: "/f/x", ...more });
  const READY = row({ ready: true }), ASK = row();
  const pill = async (rows, more = ON) => {
    const settings = { flat_projects: true, project_scope: true };
    const view = await open({ ...fixture, settings, more, stored: { "projects.folded": '["shop"]' } });
    view.lists.spaces.feed.now = rows;
    const root = view.draw();
    // the heading's mark: the dot's colour and the words; the old number: its colour and digits
    const said = (id) => {
      const el = root.get(id);
      const word = el?.get("project-waits-word-shop");
      if (word) return [word.kids[0].arg("bg"), word.text()];
      return el?.all().filter((e) => /^\d+$/.test(e.text()) && typeof e.arg("bg") === "string").map((e) => [e.arg("bg"), e.text()])[0] ?? null;
    };
    return [said("project-waits-shop"), root.get("scope-chip-shop-dot")?.arg("bg") ?? said("scope-chip-shop")];
  };
  assert.deepEqual(await pill([READY]), [["#3dd68c", "1 ready"], "#ff7a7e"], "a member's session asks: the chip is red");
  assert.deepEqual(await pill([READY, ASK, READY]), [["#ff7a7e", "1 waiting"], "#ff7a7e"]);
  assert.deepEqual(await pill([ASK]), [["#ff7a7e", "1 waiting"], "#ff7a7e"]);
  assert.deepEqual(await pill([]), [null, "#ff7a7e"]);
  // the switch off: one red number of everything, as before
  assert.deepEqual(await pill([READY, ASK, READY], {}), [["#ff0000", "3"], ["#ff0000", "3"]]);
  assert.deepEqual(await pill([READY], {}), [["#ff0000", "1"], ["#ff0000", "1"]]);
});

test("the Agents tab: a session whose question a card holds stands under Needs you, not Working", async () => {
  const stored = { "lists.tab": "agents" };
  const sections = async (more) => {
    const view = await show({ terminals: [chat("t1", "tA", { status: "working" })], stored, more });
    globalThis.fake.shared["inbox.asks"] = [{ terminal: "t1" }];
    return view.draw().text();
  };
  assert.match(await sections(ON), /Needs you.*question/);
  assert.doesNotMatch(await sections(ON), /Working/);
  const view = await show({ terminals: [chat("t1", "tA", { status: "working" })], stored });
  globalThis.fake.shared["inbox.asks"] = [{ terminal: "t1" }];
  assert.equal(view.draw().get("state-t1").arg("tooltip"), undefined, "Herdr's stamp is the work's, not the question's");
  assert.match(await sections({}), /Working/);
});

test("the time in a state is in its word's tooltip, on a chat's row in the Spaces list too", async () => {
  for (const stored of [{}, { "lists.tab": "agents" }]) assert.match((await show({ stored })).draw().get("state-t2").arg("tooltip"), /^question for /);
});

test("the switch off: icons and the tint as before, no words, no address", async () => {
  for (const more of [{}, { options: {} }, { options: { calm_look: false } }]) {
    const root = (await show({ more })).draw();
    assert.equal(root.get("state-t2"), undefined);
    assert.equal(root.get("addr-t2"), undefined);
    assert.doesNotMatch(root.get("tab-tB").text(), /t2/);
    assert.match(root.get("tab-tB").text(), /!/);
    assert.ok(root.get("tab-tB").icons().includes("claude"));
    assert.ok(colours(root.get("spaces-list")).some((c) => c.startsWith("#ff0000")));
  }
});

test("the words ask Herdr for no list more often than the icons do", async () => {
  const count = async (more) => {
    const view = await show({ more });
    let n = 0;
    const real = globalThis.fake.terminals;
    Object.defineProperty(globalThis.fake, "terminals", { get: () => (n++, real) });
    view.draw();
    return n;
  };
  assert.equal(await count(ON), await count({}));
});
