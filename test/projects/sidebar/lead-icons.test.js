import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { leadIcons, leadKey } from "../../../mods/projects-sidebar/lead-icons.js";

// The node tests of mods/projects-sidebar: test/projects/sidebar -> test/projects/fixtures/sidebar (the contract: docs/projects/sidebar-contract.md).
const DIR = fileURLToPath(new URL("../fixtures/sidebar", import.meta.url));
const have = existsSync(DIR);
const skip = have ? false : `golden fixtures absent: ${DIR}`;
const names = have ? readdirSync(DIR).filter((f) => f.endsWith(".expected.json") && !f.startsWith("header-")).map((f) => f.replace(".expected.json", "")) : [];

test("golden fixtures are present", { skip }, () => assert.ok(names.length >= 25, `found ${names.length}`));
for (const name of names) {
  test(`golden: ${name}`, () => {
    const text = readFileSync(join(DIR, name + ".json"), "utf8");
    const { machine, icons } = JSON.parse(readFileSync(join(DIR, name + ".expected.json"), "utf8"));
    assert.deepEqual(leadIcons(text, machine), icons);
  });
}

const file = (extra = "") => '{"version":1,"projects":{"a":{"lead":"s1"}}}' + extra;

// T-SB-09: the fallback is {} and never a throw.
test("fallback: bad inputs give {}", () => {
  for (const bad of [undefined, null, 5, {}, [], "", "  \n", "{", "NaN", '{"version":NaN}', "[]", "null"])
    assert.deepEqual(leadIcons(bad, "m"), {});
});
test("fallback: a throwing getter cannot escape", () => {
  const evil = { toString() { throw new Error("x"); } };
  assert.deepEqual(leadIcons(evil, evil), {});
});
test("size limit: 1048576 units works, 1048577 gives {}", () => {
  const base = file();
  assert.deepEqual(leadIcons(base + " ".repeat(1048576 - base.length), "m"), { "m/s1": "⭐" });
  assert.deepEqual(leadIcons(base + " ".repeat(1048577 - base.length), "m"), {});
});
test("size limit counts UTF-16 units: astral characters count 2", () => {
  const pad = (n) => file().replace("s1", "🔧".repeat(n));
  assert.deepEqual(leadIcons(pad(524287), "m"), {});
});

test("leadKey: row ids match the canonical lead ids", () => {
  assert.equal(leadKey("spc1", "mac"), "mac/spc1");
  assert.equal(leadKey("box-east/spc2", "mac"), "box-east/spc2");
  assert.equal(leadKey("spc1", null), null);
  assert.equal(leadKey(undefined, "mac"), null);
  const text = '{"version":1,"projects":{"a":{"lead":"spc1"},"b":{"lead":"box-east/spc2","icon":"🔧"}}}';
  const icons = leadIcons(text, "mac");
  assert.equal(icons[leadKey("spc1", "mac")], "⭐");
  assert.equal(icons[leadKey("box-east/spc2", "mac")], "🔧");
});

test("lead-icons.js has no herdr import", () => {
  const src = readFileSync(new URL("../../../mods/projects-sidebar/lead-icons.js", import.meta.url), "utf8");
  assert.ok(!/^\s*import\b|\bfrom\s+["']|\brequire\(/m.test(src));
  assert.ok(!/herdr/i.test(src.replace(/^\/\/.*$/gm, "")));
});
