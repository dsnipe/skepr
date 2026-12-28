import test from "node:test";
import assert from "node:assert/strict";
import { DAY, HOUR, MIN } from "./fake/agents-world.js";
import { agentRows, endable, longFor, nextFilter, readFolds, saidFor, stampWords, stateRows, writeFolds } from "../../../mods/projects-sidebar/agents-view.js";

// The pure part of the Agents tab by project (SF-220): the rows and their order, the counts and the filter, the picked project, the
// quiet group, and since when a row says its word.
const NOW = 1_800_000_000_000;
const SAY = { question: "red", error: "red", ready: "green", working: "quiet" };
const node = (address, { space = "a1", tab = "tab-" + address, role = null, says = null, min = 5, shown = false, kids = [], stamp } = {}) => ({
  address, space, tab, role, shown, kids, say: says ? { kind: says, word: says, tone: SAY[says] } : null, stamp: stamp === undefined ? { w: says ?? "idle", at: NOW - min * MIN, n: 1 } : stamp });
const kid = (address, more = {}) => node(address, { tab: null, space: null, ...more });
const item = (project, ids, more = {}) => ({ project, title: project, colour: project && "#" + project, machine: null, group: ids.length > 1 && Boolean(project), ...more,
  spaces: ids.map((id) => ({ id, name: id, machine: more.machine ?? null, tabs: "abcdefgh".split("").map((x) => ({ id: "tab-" + id + x })) })) });
// Two projects on this computer (one of a single space), a space of none, a project on another machine.
const ITEMS = [item("A", ["a1", "a2"]), item("B", ["b1"]), item(null, ["n1"]), item("C", ["vm/c1", "vm/c2"], { machine: "vm" })];
const at = (space, tab, more) => node(space + tab, { space, tab: "tab-" + space + tab, ...more });
const WORLD = () => [
  at("a1", "a"), at("a1", "b", { role: "lead" }), at("a1", "c", { role: "assistant", says: "working", kids: [kid("w1", { says: "question" }), kid("w2", { kids: [kid("r2", { says: "working", kids: [kid("h2")] })] })] }),
  at("a2", "a", { says: "ready" }), at("b1", "a", { role: "assistant" }), at("n1", "a"), at("vm/c1", "a", { role: "assistant", says: "error" }), at("vm/c2", "a")];
const plan = (more = {}) => agentRows({ items: ITEMS, nodes: WORLD(), now: NOW, ...more });
// A row as a word: its depth in dots.
const say = (r) => (r.kind === "project" ? "# " + r.item.title : r.kind === "space" ? `${r.square ? "■" : ""}${r.space.name}${r.node ? "=" + r.node.address : ""}` : r.kind === "session" ? ".".repeat(r.depth) + r.node.address : r.kind === "quiet" ? "~" + r.node.address : r.kind === "else" ? `else ${r.count}` : r.label);
const drawn = (p) => p.rows.map(say);
const FULL = ["# A", "a1=a1c", ".a1b", ".a1a", ".w1", ".w2", "..r2", "..h2", "a2", ".a2a", "■b1=b1a", "n1", ".n1a", "# C", "vm/c1=vm/c1a", "vm/c2", ".vm/c2a"];

test("the order of the Spaces tab; in a space the Assistant is its row, then the lead, the tabs, the workers; the third level is the last step", () => {
  const p = plan();
  assert.deepEqual(drawn(p), FULL);
  assert.deepEqual(p.order, ["a1c", "a1b", "a1a", "w1", "w2", "r2", "h2", "a2a", "b1a", "n1a", "vm/c1a", "vm/c2a"]);
  assert.equal(p.total, 12);
});

test("what a session says never moves it", () => {
  for (const says of ["question", "ready", "working", null]) {
    const nodes = WORLD();
    for (const n of nodes) n.say = says ? { kind: says, word: says, tone: SAY[says] } : null;
    assert.deepEqual(drawn(plan({ nodes })), FULL);
  }
});

test("each session once and none lost: an agent whose tab no space lists, a lost worker with and without a space", () => {
  const nodes = [...WORLD(), node("x1", { space: "gone", tab: "tab-new" }), node("l1", { space: "a2", tab: null, kids: [kid("lr1")] }), node("l2", { space: null, tab: null }), node("l3", { space: "held", tab: null })];
  const p = plan({ nodes });
  const rows = drawn(p);
  assert.deepEqual(rows.slice(8, 12), ["a2", ".a2a", ".l1", "..lr1"], "under its task's space");
  assert.deepEqual(rows.slice(-5), ["Other task workers", ".l2", "Other sessions", ".x1", ".l3"]);
  assert.equal(new Set(p.order).size, p.order.length);
  assert.equal(p.order.length, 12 + 5);
  assert.deepEqual([...p.order].sort(), p.rows.flatMap((r) => (r.node ? [r.node.address] : [])).sort());
});

test("the counts, and the filter: those rows alone under their project and space, a kid of one that is not shown keeps its step", () => {
  const p = plan();
  assert.deepEqual(p.counts, { red: 2, green: 1, quiet: 2 });
  const red = plan({ filter: "red" });
  assert.deepEqual(drawn(red), ["# A", "a1", ".w1", "# C", "vm/c1=vm/c1a"]);
  assert.deepEqual(red.order, p.order, "the keys' walk is the whole list");
  assert.deepEqual(drawn(plan({ filter: "quiet" })), ["# A", "a1=a1c", ".r2"]);
  assert.deepEqual(drawn(plan({ filter: "green", folded: new Set(["p:A", "s:a2"]) })), ["# A", "a2", ".a2a"], "a fold hides nothing of it");
  const none = plan({ filter: "green", nodes: WORLD().filter((n) => n.address !== "a2a") });
  assert.equal(none.filter, null, "the last one is gone: all rows are back");
  assert.ok(drawn(none).includes("n1"));
});

test("the command's walk: waiting, ready, working, all; what nothing says is passed over", () => {
  const all = { red: 1, green: 1, quiet: 1 };
  assert.deepEqual([null, "red", "green", "quiet"].map((f) => nextFilter(f, all)), ["red", "green", "quiet", null]);
  assert.deepEqual([null, "red"].map((f) => nextFilter(f, { red: 1, green: 0, quiet: 0 })), ["red", null]);
  assert.equal(nextFilter(null, { red: 0, green: 0, quiet: 0 }), null);
  assert.equal(plan({ step: true }).filter, "red");
  assert.equal(plan({ step: true, filter: "red" }).filter, "green");
});

test("a picked project: its rows and counts, the rest one line that says what waits there and opens for the moment", () => {
  const nodes = [...WORLD(), node("l2", { space: null, tab: null }), at("n1", "b", { min: 2 * 1440 })];
  const p = plan({ nodes, scope: "A" });
  assert.deepEqual(drawn(p), [...FULL.slice(0, 10), "else 6"]);
  assert.deepEqual(p.counts, { red: 1, green: 1, quiet: 2 });
  assert.equal(p.rows.at(-1).say.word, "1 waiting");
  assert.equal(p.order.length, 14, "the keys walk the others too");
  const open = drawn(plan({ nodes, scope: "A", elseOpen: true }));
  assert.deepEqual(open.slice(10), ["else 6", ...FULL.slice(10), "Other task workers", ".l2", "Quiet for a day or more"]);
  assert.deepEqual(drawn(plan({ scope: "C" })), [...FULL.slice(13), "else 10"]);
  assert.equal(plan({ scope: "C", nodes: WORLD().filter((n) => n.space.startsWith("vm/")) }).rows.at(-1).kind, "session", "nothing else: no line");
});

test("folds: a project and an Assistant's team, with how many and what they say", () => {
  const p = plan({ folded: new Set(["p:C", "s:a1"]) });
  assert.deepEqual(drawn(p), ["# A", "a1=a1c", "a2", ".a2a", "■b1=b1a", "n1", ".n1a", "# C"]);
  const [, team] = p.rows, project = p.rows.at(-1);
  assert.deepEqual([team.count, team.say.word], [6, "question"]);
  assert.deepEqual([project.count, project.say.word], [2, "error"]);
  assert.deepEqual(p.order, plan().order);
  assert.deepEqual([...readFolds(writeFolds(new Set(["p:C", "s:a1"])))], ["p:C", "s:a1"]);
  for (const broken of [null, "", "{", '"x"', "[1]"]) assert.equal(readFolds(broken).size, 0);
});

test("the pinned ones stand first, once, in the order of the pins, with what is under them", () => {
  const p = plan({ pins: ["n1a", "a1c"] });
  assert.deepEqual(drawn(p).slice(0, 11), ["Pinned", "n1a", "a1c", ".w1", ".w2", "..r2", "..h2", "# A", "a1", ".a1b", ".a1a"]);
  assert.equal(p.order.length, 12);
  assert.deepEqual(drawn(plan({ pins: ["n1a", "a1c"], filter: "red" })).slice(0, 2), ["Pinned", ".w1"]);
  // another project picked: in sight, but neither counted nor among the filtered
  const other = { pins: ["a1c"], scope: "C" };
  assert.deepEqual(drawn(plan(other)).slice(0, 2), ["Pinned", "a1c"]);
  assert.deepEqual(plan(other).counts, { red: 1, green: 0, quiet: 0 });
  assert.deepEqual(drawn(plan({ ...other, filter: "red" })).slice(0, 2), ["# C", "vm/c1=vm/c1a"]);
});

test("Quiet for a day or more: from 24 hours on, with nothing at work under it; never an Assistant, a lead, a pinned one or the one on screen", () => {
  const old = { min: 24 * 60 }, nearly = { min: 24 * 60 - 1 };
  const quiet = (nodes, more) => { const p = plan({ nodes, folded: new Set(["open:quiet"]), ...more }); return p.rows.filter((r) => r.kind === "quiet").map((r) => r.node.address); };
  assert.deepEqual(quiet([at("a1", "a", old), at("a1", "b", nearly)]), ["a1a"]);
  assert.deepEqual(quiet([at("a1", "a", { ...old, role: "assistant" }), at("a1", "b", { ...old, role: "lead" }), at("a1", "c", { ...old, shown: true }), at("a1", "d", { ...old, says: "working" })]), []);
  assert.deepEqual(quiet([at("a1", "a", old)], { pins: ["a1a"] }), []);
  for (const stamp of [null, { w: "idle", at: NOW - 2 * DAY, n: 0, u: true }]) assert.deepEqual(quiet([at("a1", "a", { stamp })]), [], "nobody knows since when");
  assert.deepEqual(quiet([at("a1", "a", { ...old, kids: [kid("k1", { says: "working" })] })]), []);
  assert.deepEqual(quiet([at("a1", "a", { ...old, kids: [kid("k1", old)] })]), ["a1a", "k1"]);
  assert.deepEqual(quiet([at("a1", "a", { role: "assistant", kids: [kid("k1", old), kid("k2")] })]), ["k1"], "a worker leaves its Assistant's team");
  const shut = plan({ nodes: [at("a1", "a", old), at("a1", "b")] });
  assert.deepEqual(drawn(shut), ["# A", "a1", ".a1b", "Quiet for a day or more"], "folded at first");
  assert.equal(shut.rows.at(-1).count, 1);
  assert.deepEqual(shut.order, ["a1b", "a1a"]);
});

// ---- since when
const stamps = () => {
  const changed = {}, met = new Set();
  return { changed, met, say: (word, now, more = {}) => stampWords(changed, [{ address: "t", word, turn: 1, ...more }], met, now) };
};
test("a time is said from half an hour on; one nobody knows is not said", () => {
  assert.deepEqual([29, 30, 48, 61, 1500].map((m) => longFor({ at: NOW - m * MIN }, NOW)), [null, "30m", "48m", "1h", "1d"]);
  assert.equal(saidFor({ at: NOW - 5 * MIN }, NOW), "5m");
  for (const f of [longFor, saidFor]) assert.deepEqual([f({ at: NOW - HOUR, u: true }, NOW), f(undefined, NOW)], [null, null]);
});

test("the time is the word's: 48 minutes at work, then a question of a card has none of them", () => {
  const s = stamps();
  s.say("working", NOW, { source: NOW - 48 * MIN, own: true });
  assert.equal(longFor(s.changed.t, NOW), "48m");
  s.say("question", NOW + MIN, { source: NOW + MIN });
  assert.deepEqual([longFor(s.changed.t, NOW + MIN), saidFor(s.changed.t, NOW + 6 * MIN)], [null, "5m"]);
  s.say("question", NOW + 20 * MIN, { source: NOW + 20 * MIN });
  assert.equal(saidFor(s.changed.t, NOW + 21 * MIN), "1m", "another question");
});

test("looking at a ready session is no change; a new turn is", () => {
  const s = stamps();
  s.say("ready", NOW, { source: NOW - HOUR, own: true });
  s.say("idle", NOW + MIN, { source: NOW + MIN, own: true });
  assert.equal(saidFor(s.changed.t, NOW + MIN), "1h");
  s.say("idle", NOW + HOUR, { source: NOW + HOUR, own: true, turn: 2 });
  assert.equal(saidFor(s.changed.t, NOW + HOUR), "<1m");
});

test("first sight: the source's time, else none; a restart keeps what was known", () => {
  const s = stamps();
  s.say("working", NOW, { source: NOW - 2 * HOUR, own: true });
  assert.equal(saidFor(s.changed.t, NOW), "2h");
  const kept = JSON.parse(JSON.stringify(s.changed));
  assert.equal(stampWords(kept, [{ address: "t", word: "working", turn: 1, source: null, own: true }], new Set(), NOW + HOUR), false);
  assert.equal(saidFor(kept.t, NOW + HOUR), "3h");
  // the word changed while nobody watched: unknown, unless the source knows
  stampWords(kept, [{ address: "t", word: "question", turn: 1 }], new Set(), NOW + 2 * HOUR);
  assert.equal(saidFor(kept.t, NOW + 9 * HOUR), null);
  const fresh = stamps();
  fresh.say("working", NOW);
  assert.equal(saidFor(fresh.changed.t, NOW + DAY), null, "no source, no time");
  fresh.say("working", NOW + MIN, { source: NOW - HOUR, own: true });
  assert.equal(saidFor(fresh.changed.t, NOW + MIN), "1h", "the time came later");
});

test("a stamp of an older Skepr keeps its time where its state can be the word, and one long gone is dropped", () => {
  const changed = { t: { s: "idle", at: NOW - 3 * DAY }, b: { s: "blocked", at: NOW - HOUR }, w: { s: "working", at: NOW - HOUR }, gone: { s: "idle", at: NOW - 40 * DAY } };
  stampWords(changed, [{ address: "t", word: "idle" }, { address: "b", word: "error" }, { address: "w", word: "question" }], new Set(), NOW);
  assert.deepEqual(["t", "b", "w"].map((a) => saidFor(changed[a], NOW)), ["3d", "1h", null]);
  assert.equal(changed.gone, undefined);
});

test("by state: every session once, none lost; a row without a time is last; the held one keeps its place", () => {
  const nodes = [...WORLD(), node("zz", { space: "gone", tab: "tab-none", says: "ready" }), kid("lost", { space: "gone", says: "ready", stamp: { w: "ready", at: NOW, u: true } }),
    node("old", { space: "a1", tab: "tab-a1h", says: "ready", min: 90 })];
  const p = stateRows({ items: ITEMS, nodes, now: NOW });
  assert.deepEqual([p.total, new Set(p.order).size], [15, 15]);
  assert.deepEqual(p.order.filter((a) => ["a2a", "zz", "old", "lost"].includes(a)), ["a2a", "zz", "old", "lost"]);
  // the one that asked is held where it was while it now works
  const before = stateRows({ items: ITEMS, nodes: WORLD(), now: NOW });
  const after = WORLD();
  after[2].kids[0].say = { kind: "working", word: "working", tone: "quiet" };
  const held = stateRows({ items: ITEMS, nodes: after, now: NOW, held: new Set(["w1"]), places: before.places });
  assert.deepEqual(held.places.get("w1"), before.places.get("w1"));
  assert.notDeepEqual(stateRows({ items: ITEMS, nodes: after, now: NOW }).places.get("w1"), before.places.get("w1"));
});

test("a session may be ended only when it and everything under it is quiet for a day, and it isn't pinned, shown or led", () => {
  const old = (address, more = {}) => node(address, { min: DAY / MIN, ...more });
  assert.ok(endable([old("x")], "x", [], NOW));
  assert.ok(endable([old("p", { kids: [old("x")] })], "x", [], NOW), "a sub-agent too");
  for (const [n, pins] of [[old("x"), ["x"]], [old("x", { shown: true }), []], [old("x", { role: "assistant" }), []], [old("x", { role: "lead" }), []],
    [old("x", { says: "working" }), []], [node("x", { min: DAY / MIN - 1 }), []], [old("x", { kids: [kid("k", { says: "question" })] }), []], [old("x", { kids: [kid("k")] }), []]])
    assert.equal(endable([n], "x", pins, NOW), null);
});
