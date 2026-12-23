import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { projectGroups, pinMarks, pinTagText } from "../../../mods/projects-sidebar/project-groups.js";

// Pinned sessions and their projects (docs/projects/sidebar-contract.md section 13); JS only: `hp sidebar plan` does not draw pins.
const DIR = fileURLToPath(new URL("../fixtures/sidebar-pins", import.meta.url));
const have = existsSync(DIR);
const skip = have ? false : `pin fixtures absent: ${DIR}`;
const names = have ? readdirSync(DIR).filter((f) => f.endsWith(".expected.json")).map((f) => f.replace(".expected.json", "")) : [];

test("pin fixtures are present", { skip }, () => assert.ok(names.length >= 12, `found ${names.length}`));
for (const name of names) {
  test(`pin golden: ${name}`, () => {
    const text = readFileSync(join(DIR, name + ".json"), "utf8");
    const { machine, ids, pins, tags, above } = JSON.parse(readFileSync(join(DIR, name + ".expected.json"), "utf8"));
    const { groups } = projectGroups(text, machine, ids);
    assert.deepEqual(pinMarks(groups, pins), { tags, above });
  });
}

test("a bad input never throws and marks nothing", () => {
  const evil = { get address() { throw new Error("x"); } };
  for (const bad of [undefined, null, 5, "x", {}])
    assert.deepEqual(pinMarks(bad, bad), { tags: {}, above: {} });
  const groups = [{ project: "p", title: "P", icon: "⭐", lead: null, members: ["m/a", "m/b"] }];
  assert.doesNotThrow(() => pinMarks(groups, [evil, { address: "t", space: "m/a" }]));
  assert.deepEqual(pinMarks(groups, [evil, { address: "t", space: "m/a" }]).tags.t, { project: "p", title: "P", icon: "⭐" });
  assert.deepEqual(pinMarks([null, 5, { members: 5 }], [{ address: "t", space: "m/a" }]), { tags: { t: null }, above: {} });
});
test("names that are special on an object are plain addresses and spaces", () => {
  const groups = [{ project: "p", title: "P", icon: "⭐", lead: null, members: ["__proto__", "constructor"] }];
  const r = pinMarks(groups, [{ address: "__proto__", space: "constructor" }, { address: "constructor", space: "__proto__" }]);
  assert.deepEqual(Object.keys(r.tags), ["__proto__", "constructor"]);
  assert.deepEqual(Object.keys(r.above), ["constructor", "__proto__"]);
  assert.equal(r.above.constructor, 1);
});
test("pinTagText: icon and title, a long title cut with an ellipsis, a bad tag still gives text", () => {
  assert.equal(pinTagText({ icon: "🛒", title: "Shop" }), "🛒 Shop");
  assert.equal(pinTagText({ title: "Shop" }), "⭐ Shop");
  assert.equal(pinTagText({ icon: "⭐", title: "x".repeat(16) }), "⭐ " + "x".repeat(16));
  assert.equal(pinTagText({ icon: "⭐", title: "x".repeat(17) }), "⭐ " + "x".repeat(15) + "…");
  assert.equal(pinTagText({ icon: "⭐", title: "🛒".repeat(20) }), "⭐ " + "🛒".repeat(15) + "…"); // by character, not by UTF-16 unit
  for (const bad of [null, undefined, 5, {}]) assert.equal(typeof pinTagText(bad), "string");
});
test("the inputs are not changed", () => {
  const groups = [{ project: "p", title: "P", icon: "⭐", lead: { space: "m/a", tab: null }, members: ["m/b"] }];
  const pins = [{ address: "t", space: "m/b" }];
  const before = JSON.stringify([groups, pins]);
  const r = pinMarks(groups, pins);
  r.tags.t.title = "changed";
  assert.equal(JSON.stringify([groups, pins]), before);
});
