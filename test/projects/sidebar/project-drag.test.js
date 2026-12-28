import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { projectGroups } from "../../../mods/projects-sidebar/project-groups.js";
import { planMoves, stepsBetween, projectDrop } from "../../../mods/projects-sidebar/project-drag.js";

// Dragging a project's header (docs/projects/sidebar-contract.md section 17): the drop rule and the space.move steps. Pure; JS only.
const DIR = fileURLToPath(new URL("../fixtures/sidebar-drag", import.meta.url));
const have = existsSync(DIR);
const skip = have ? false : "drag fixtures absent: " + DIR;
const names = have ? readdirSync(DIR).filter((f) => f.endsWith(".expected.json")).map((f) => f.replace(".expected.json", "")) : [];
const apply = (order, steps) => {
  const cur = [...order];
  for (const s of steps) {
    cur.splice(cur.indexOf(s.id), 1);
    cur.splice(s.index - 1, 0, s.id);
  }
  return cur;
};

test("drag fixtures are present", { skip }, () => assert.ok(names.length >= 12, "found " + names.length));
for (const name of names) {
  test("drag golden: " + name, () => {
    const text = readFileSync(join(DIR, name + ".json"), "utf8");
    const { machine, ids, order, trees = {}, project, over, expected } = JSON.parse(readFileSync(join(DIR, name + ".expected.json"), "utf8"));
    const { groups, layout } = projectGroups(text, machine, ids);
    const blocks = Object.fromEntries(ids.map((id) => [id, trees[id] ?? [id]]));
    const got = projectDrop({ order, layout, groups, blocks, project, over });
    assert.deepEqual(got && { side: got.side, item: got.item, final: got.final, steps: got.steps }, expected);
    if (got) assert.deepEqual(apply(order, got.steps), got.final); // the steps, run one after the other, give the final order
  });
}

test("after any drop the group is adjacent beside the anchor, keeps its order, and the other spaces keep theirs", () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  let runs = 0;
  for (let t = 0; t < 2000; t += 1) {
    const n = 3 + rnd(8);
    const order = Array.from({ length: n }, (_, i) => "s" + i).sort(() => rnd(3) - 1);
    const group = order.filter(() => rnd(3) === 0);
    const rest = order.filter((id) => !group.includes(id));
    if (!group.length || !rest.length) continue;
    runs += 1;
    const anchor = rest[rnd(rest.length)];
    const side = rnd(2) ? "before" : "after";
    const plan = planMoves(order, group, anchor, side);
    assert.deepEqual(apply(order, plan.steps), plan.final);
    const at = Math.min(...group.map((x) => plan.final.indexOf(x)));
    const run = plan.final.slice(at, at + group.length);
    assert.deepEqual(run, order.filter((id) => group.includes(id)));
    assert.deepEqual(plan.final.filter((id) => !group.includes(id)), rest);
    assert.equal(plan.final[side === "after" ? at - 1 : at + group.length], anchor);
    assert.ok(plan.steps.length <= Math.min(group.length, rest.length)); // never more than moving the smaller side
    for (const s of plan.steps) assert.ok(s.index >= 1 && s.index <= n);
  }
  assert.ok(runs > 1000);
});
test("whatever the order, the drawn layout after a drop is the old layout with the project in the gap beside the target", () => {
  let seed = 11;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const file = JSON.stringify({ version: 1, machine: "m", projects: { p: { lead: "a0", members: ["a1", "a2"] }, q: { lead: "b0", members: ["b1"] }, r: { members: ["c0", "c1"] } } });
  const key = (item) => item.id ?? "#" + item.group;
  let checked = 0;
  for (let t = 0; t < 1500; t += 1) {
    const all = ["a0", "a1", "a2", "b0", "b1", "c0", "c1", "x", "y", "z"].map((id) => "m/" + id);
    const order = all.sort(() => rnd(3) - 1).slice(0, 6 + rnd(5));
    const { groups, layout } = projectGroups(file, "m", order);
    const blocks = Object.fromEntries(order.map((id) => [id, [id]]));
    const project = groups[rnd(groups.length)]?.project;
    if (!project) continue;
    const over = order[rnd(order.length)];
    const drop = projectDrop({ order, layout, groups, blocks, project, over });
    assert.deepEqual(apply(order, drop.steps), drop.final);
    const after = projectGroups(file, "m", drop.final);
    const want = layout.filter((i) => i.group !== project);
    const target = want.findIndex((i) => key(i) === key(layout[drop.item ?? 0]));
    if (drop.item !== null) assert.ok(layout[drop.item].group, "the line is at a project, never below them");
    if (drop.item === null) {
      assert.deepEqual(drop.steps, []);
      continue;
    }
    want.splice(target + (drop.side === "after" ? 1 : 0), 0, { group: project });
    assert.deepEqual(after.layout.map(key), want.map(key));
    checked += 1;
  }
  assert.ok(checked > 400, "checked " + checked);
});
test("the fewest steps: a plain space past a group of three is one step, nothing to do is none", () => {
  assert.deepEqual(planMoves(["a", "b", "c", "x"], ["a", "b", "c"], "x", "after").steps, [{ id: "x", index: 1 }]);
  assert.deepEqual(planMoves(["a", "b", "c", "x"], ["a", "b", "c"], "x", "before").steps, []);
  assert.deepEqual(planMoves(["x", "a", "b"], ["a", "b"], "x", "before").steps, [{ id: "x", index: 3 }]);
  assert.deepEqual(stepsBetween(["a", "b"], ["a", "b"]), []);
});
test("on a tie, the dragged project's own space is the one that moves", () => {
  assert.deepEqual(planMoves(["a", "x"], ["a"], "x", "after").steps, [{ id: "a", index: 2 }]);
  assert.deepEqual(planMoves(["x", "a"], ["a"], "x", "before").steps, [{ id: "a", index: 1 }]);
});
test("junk gives null and never throws; the inputs are not changed", () => {
  const evil = { get length() { throw new Error("x"); } };
  for (const bad of [undefined, null, 5, "x", {}, evil]) {
    assert.equal(planMoves(bad, bad, bad, bad), null);
    assert.equal(projectDrop(bad), null);
    assert.equal(projectDrop({ order: bad, layout: bad, groups: bad, blocks: bad, project: bad, over: bad }), null);
  }
  assert.equal(planMoves(["a", "a"], ["a"], "b", "after"), null); // a duplicate id
  assert.equal(planMoves(["a", "x"], ["a"], "a", "after"), null); // the anchor is in the group
  assert.equal(planMoves(["a", "x"], ["a"], "x", "inside"), null);
  assert.equal(planMoves(["a", "x"], [], "x", "after"), null);
  assert.equal(planMoves(["a", "x"], ["gone"], "x", "after"), null);
  const order = ["a", "b", "x"];
  const group = ["a"];
  planMoves(order, group, "x", "after");
  assert.deepEqual([order, group], [["a", "b", "x"], ["a"]]);
});
