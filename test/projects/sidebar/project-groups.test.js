import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { leadMarks } from "../../../mods/projects-sidebar/lead-icons.js";
import { projectGroups, leadTabs, parseFolded, toggleFolded, indexSpaceRows, goneSummary, windowAliases, recordedSpaces } from "../../../mods/projects-sidebar/project-groups.js";

// The project structure of stage 2 (docs/projects/sidebar-contract.md section 8); the fixtures are shared with lib/hp/sidebar.py.
const DIR = fileURLToPath(new URL("../fixtures/sidebar-structure", import.meta.url));
const have = existsSync(DIR);
const skip = have ? false : `structure fixtures absent: ${DIR}`;
const names = have ? readdirSync(DIR).filter((f) => f.endsWith(".expected.json")).map((f) => f.replace(".expected.json", "")) : [];

test("structure fixtures are present", { skip }, () => assert.ok(names.length >= 20, `found ${names.length}`));
for (const name of names) {
  test(`structure golden: ${name}`, () => {
    const text = readFileSync(join(DIR, name + ".json"), "utf8");
    // `window` is the identity input (contract section 18): the open spaces. A case without it is the structure from the ids alone.
    const { machine, ids, window, groups, ungrouped, layout, marks } = JSON.parse(readFileSync(join(DIR, name + ".expected.json"), "utf8"));
    assert.deepEqual(projectGroups(text, machine, ids, window), { groups, ungrouped, layout });
    assert.deepEqual(leadMarks(text, machine), marks);
  });
}

const one = '{"version":1,"machine":"m","projects":{"a":{"lead":"s1","members":["s2"]}}}';
const hasGroup = (jsonText, ids) => projectGroups(jsonText, "x", ids).groups.length;
const nothing = (ids) => ({ groups: [], ungrouped: ids, layout: ids.map((id) => ({ id })) });

test("fallback: bad text or bad ids never throw and give no groups", () => {
  for (const bad of [undefined, null, 5, {}, [], "", "  ", "{", "NaN", "[]", "null"])
    assert.deepEqual(projectGroups(bad, "m", ["m/s1"]), nothing(["m/s1"]));
  for (const badIds of [undefined, null, "x", 5, {}]) assert.deepEqual(projectGroups(one, "m", badIds), nothing([]));
  const evil = { toString() { throw new Error("x"); } };
  assert.deepEqual(projectGroups(evil, evil, ["m/s1"]), nothing(["m/s1"]));
});
test("size limit: 1048576 units works, 1048577 gives no groups", () => {
  const ids = ["m/s1", "m/s2"];
  assert.equal(hasGroup(one + " ".repeat(1048576 - one.length), ids), 1);
  assert.deepEqual(projectGroups(one + " ".repeat(1048577 - one.length), "x", ids), nothing(ids));
});
test("a window that cannot be used is no window: the structure comes from the ids alone", () => {
  const ids = ["m/s1", "m/s2"];
  const plain = projectGroups(one, "x", ids);
  for (const bad of [undefined, null, 5, "x", [], {}, { rows: "x" }]) assert.deepEqual(projectGroups(one, "x", ids, bad), plain, JSON.stringify(bad));
  const junk = { rows: [null, 5, [], [7, "a", "b"], ["m/s1", null, null], ["m/s2"]], complete: true };
  assert.deepEqual(projectGroups(one, "x", ids, junk), plain);
});
test("goneSummary: the dim rows, what the header says and the lead's word", () => {
  const gone = (id, name, state, role = "member") => ({ id, name, state, role });
  const group = { project: "a", lead: null, members: ["m/s2", "m/s3"], dead: [gone("m/s1", "Web", "closed", "lead"), gone("m/s4", null, "ambiguous"), gone("m/s5", "Far", "unknown")] };
  assert.deepEqual(goneSummary(group), {
    rows: [{ id: "m/s1", label: "Web · closed" }, { id: "m/s4", label: "s4 · ambiguous" }],
    text: "5 spaces, 1 closed, 1 ambiguous",
    lead: "lead closed",
  });
  assert.deepEqual(goneSummary({ lead: { space: "m/s1" }, members: [], dead: [gone("m/s2", "A", "ambiguous")] }), { rows: [{ id: "m/s2", label: "A · ambiguous" }], text: "2 spaces, 1 ambiguous", lead: null });
  assert.equal(goneSummary({ lead: null, members: ["m/s1"], dead: [gone("m/s2", "A", "ambiguous", "lead")] }).lead, "lead ambiguous");
  // only unknown ones (a list still loading): nothing is drawn or counted; no dead key: the same
  for (const quiet of [{ lead: null, members: ["m/s1"], dead: [gone("m/s2", "A", "unknown", "lead")] }, { lead: null, members: ["m/s1", "m/s2"] }, null, 5, { dead: 5 }])
    assert.deepEqual(goneSummary(quiet), { rows: [], text: null, lead: null });
});
test("windowAliases: open id to recorded id for reopened spaces only, {} for anything unusable", () => {
  const text = '{"version":1,"machine":"m","projects":{"a":{"lead":"s1","members":["s2"]}},"names":{"s1":"A","s2":"B"},"folders":{"s1":"/a","s2":"/b"}}';
  const win = { rows: [["m/s9", "A", "/a"], ["m/s2", "B", "/b"]], complete: true };
  assert.deepEqual(windowAliases(text, "m", win), { "m/s9": "m/s1" });
  for (const [t, w] of [["{", win], [text, null], [null, win], [text, { rows: [], complete: true }]]) assert.deepEqual(windowAliases(t, "m", w), {});
});
test("recordedSpaces: every id the file names, an empty set for anything unusable", () => {
  assert.deepEqual([...recordedSpaces(one, "x")], ["m/s1", "m/s2"]);
  for (const bad of [null, "{", "", 5]) assert.equal(recordedSpaces(bad, "m").size, 0);
});
test("the input list is not changed and the result does not alias it", () => {
  const ids = ["m/s2", "m/s1"];
  const r = projectGroups(one, "x", ids);
  assert.deepEqual(ids, ["m/s2", "m/s1"]);
  r.ungrouped.push("zzz");
  assert.deepEqual(ids, ["m/s2", "m/s1"]);
});
test("a getter that throws inside the file's data cannot escape", () => {
  const ids = Array.from({ length: 3 }, (_, i) => "m/s" + i);
  assert.doesNotThrow(() => projectGroups('{"version":1,"projects":{"__proto__":{"lead":"s0"},"constructor":{"lead":"s1"}}}', "m", ids));
});

test("leadMarks: a bad text gives {} and never throws", () => {
  for (const bad of [undefined, null, 5, "", "{", "NaN", "[]"]) assert.deepEqual(leadMarks(bad, "m"), {});
  const evil = { toString() { throw new Error("x"); } };
  assert.deepEqual(leadMarks(evil, evil), {});
});

test("leadTabs: exact name, trimmed and NFC, case-sensitive, every match", () => {
  const acute = String.fromCharCode(0x301);
  const tabs = [{ id: "1", name: "Coordinator" }, { id: "2", name: " Coordinator " }, { id: "3", name: "coordinator" }, { id: "4", name: "Cafe" + acute }, { id: "5" }, null];
  assert.deepEqual(leadTabs(tabs, "Coordinator").map((t) => t.id), ["1", "2"]);
  assert.deepEqual(leadTabs(tabs, "Caf\xe9").map((t) => t.id), ["4"]);
  assert.deepEqual(leadTabs(tabs, "Missing"), []);
  for (const bad of [undefined, null, "", 5]) assert.deepEqual(leadTabs(tabs, bad), []);
  for (const bad of [undefined, null, "x", 5]) assert.deepEqual(leadTabs(bad, "Coordinator"), []);
});

test("folding state: parse, toggle, never throw", () => {
  assert.deepEqual(parseFolded('["a","b"]'), ["a", "b"]);
  for (const bad of [null, undefined, "", "{", "5", '{"a":1}', '["a",5,"",null]']) {
    const r = parseFolded(bad);
    assert.ok(Array.isArray(r) && r.every((x) => typeof x === "string" && x));
  }
  assert.deepEqual(parseFolded('["a",5,"",null,"a"]'), ["a"]);
  assert.deepEqual(toggleFolded([], "a"), ["a"]);
  assert.deepEqual(toggleFolded(["a", "b"], "a"), ["b"]);
  assert.deepEqual(toggleFolded(["b"], "a"), ["b", "a"]);
  const before = ["x"];
  toggleFolded(before, "y");
  assert.deepEqual(before, ["x"]);
  assert.deepEqual(toggleFolded(undefined, "a"), ["a"]);
  assert.deepEqual(toggleFolded(["a"], ""), ["a"]);
});

test("indexSpaceRows: the blocks a group moves are a row and the worktrees hanging from it", () => {
  const rows = [{ id: "a" }, { id: "b", tree: "├─" }, { id: "c" }, { id: "d", tree: "└─" }];
  const blocks = indexSpaceRows(rows, (r) => r.id);
  assert.deepEqual(blocks.map((b) => b.id), ["a", "c"]);
  assert.deepEqual(blocks.map((b) => b.rows.map((r) => r.id)), [["a", "b"], ["c", "d"]]);
  assert.deepEqual(indexSpaceRows([{ id: "w", tree: "└─" }], (r) => r.id).map((b) => b.id), ["w"]);
  assert.deepEqual(indexSpaceRows(undefined, (r) => r.id), []);
});

test("project-groups.js has no herdr import", () => {
  const src = readFileSync(new URL("../../../mods/projects-sidebar/project-groups.js", import.meta.url), "utf8");
  assert.ok(!/herdr/i.test(src.replace(/^\/\/.*$/gm, "")));
  assert.ok(!/\brequire\(|\bfrom\s+["'](?!\.\/)/m.test(src));
});

// Every project with an open space is a group (SB-65): a project of one space too, with or without a lead.
test("a project of one space is a group: its heading, with a lead or without", () => {
  const text = JSON.stringify({
    version: 1,
    machine: "m",
    projects: {
      shop: { title: "Shop", lead: "a", members: ["b"] },
      solo: { title: "Solo", lead: "c", members: [] },
      tabbed: { title: "Tabbed", lead: "tab:e#Coordinator" },
      bare: { members: ["d"] },
      inside: { title: "Inside", lead: "b", members: [] },
      away: { title: "Away", lead: "zz", members: [] },
    },
  });
  const r = projectGroups(text, "m", ["m/a", "m/b", "m/c", "m/d", "m/e", "m/f"]);
  assert.deepEqual(r.groups.map((g) => [g.project, g.lead, g.members]), [
    ["shop", { space: "m/a", tab: null }, ["m/b"]],
    ["solo", { space: "m/c", tab: null }, []],
    ["tabbed", { space: "m/e", tab: "Coordinator" }, []],
    ["bare", null, ["m/d"]],
  ]);
  assert.deepEqual(r.layout, [{ group: "shop" }, { group: "solo" }, { group: "bare" }, { group: "tabbed" }, { id: "m/f" }]);
  assert.deepEqual(r.ungrouped, ["m/f"]);
});
test("the layout: every project first, in the order of its first space, then the spaces of no project in theirs", () => {
  const text = JSON.stringify({ version: 1, machine: "m", projects: { one: { members: ["b"] }, two: { members: ["d"] } } });
  const r = projectGroups(text, "m", ["m/a", "m/d", "m/c", "m/b", "m/e"]);
  assert.deepEqual(r.layout, [{ group: "two" }, { group: "one" }, { id: "m/a" }, { id: "m/c" }, { id: "m/e" }]);
  assert.deepEqual(r.ungrouped, ["m/a", "m/c", "m/e"]);
});
test("the first project in the file's order keeps a space two projects name", () => {
  const text = JSON.stringify({ version: 1, machine: "m", projects: { one: { lead: "a" }, two: { members: ["a"] } } });
  assert.deepEqual(projectGroups(text, "m", ["m/a"]).groups.map((g) => g.project), ["one"]);
});
test("a project with no open space is no group", () => {
  const text = JSON.stringify({ version: 1, machine: "m", projects: { gone: { members: ["zz"] }, empty: { members: [] } } });
  assert.deepEqual(projectGroups(text, "m", ["m/a"]).groups, []);
});
