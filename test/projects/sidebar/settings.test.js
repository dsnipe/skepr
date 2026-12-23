import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { DEFAULTS, readSettings } from "../../../mods/projects-sidebar/settings.js";

// sidebar.json, the sidebar's settings (docs/projects/sidebar-contract.md section 10): the same goldens as lib/hp/sidebar.py.
const DIR = fileURLToPath(new URL("../fixtures/sidebar-settings", import.meta.url));
const have = existsSync(DIR);
const skip = have ? false : "golden fixtures absent: " + DIR;
const names = have ? readdirSync(DIR).filter((f) => f.endsWith(".expected.json")).map((f) => f.replace(".expected.json", "")) : [];

test("settings fixtures are present", { skip }, () => assert.ok(names.length >= 17, `found ${names.length}`));
for (const name of names)
  test(`settings golden: ${name}`, () => {
    const { text } = JSON.parse(readFileSync(join(DIR, name + ".json"), "utf8"));
    const expected = JSON.parse(readFileSync(join(DIR, name + ".expected.json"), "utf8"));
    const got = readSettings(text);
    assert.deepEqual({ ...got, problems: [...got.problems].sort() }, { ...expected, problems: [...expected.problems].sort() });
  });
test("a file over 1 MiB is not read, and nothing throws", () => {
  assert.deepEqual(readSettings('{"combined": false}' + " ".repeat(1048576)), { settings: DEFAULTS, problems: ["it is over 1 MiB"] });
  for (const odd of [undefined, 5, {}, [], "[".repeat(100000)]) assert.deepEqual(readSettings(odd).settings, DEFAULTS);
});
test("the defaults are not shared between calls and cannot be changed through a result", () => {
  readSettings(null).settings.combined = false;
  assert.equal(readSettings(null).settings.combined, true);
});
test("settings.js has no herdr import", () => {
  assert.doesNotMatch(readFileSync(new URL("../../../mods/projects-sidebar/settings.js", import.meta.url), "utf8"), /\bfrom\s+["']/);
});
