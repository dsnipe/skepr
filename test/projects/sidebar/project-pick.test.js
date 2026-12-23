import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { checkName, checkNew, closedEntries, filterChoices, leadChoices, leadEntry, spaceChoices } from "../../../mods/projects-sidebar/project-pick.js";

// The pickers' pure model (docs/projects/sidebar-contract.md section 12): which spaces a picker offers and why one cannot be taken, the filter over
// them, and what a typed name must be. Goldens: test/projects/fixtures/sidebar-pick/.
const DIR = fileURLToPath(new URL("../fixtures/sidebar-pick", import.meta.url));
const have = existsSync(DIR);
const skip = have ? false : "golden fixtures absent: " + DIR;
const names = have ? readdirSync(DIR).filter((f) => f.endsWith(".expected.json")).map((f) => f.replace(".expected.json", "")) : [];
const text = (v) => (typeof v === "string" || v === null ? v : JSON.stringify(v));
const run = {
  choices: (c) => spaceChoices({ mode: c.mode, project: c.project, spaces: c.spaces, projectsText: text(c.projects), machine: c.machine }),
  closed: (c) => ({ entries: closedEntries(text(c.projects), c.project, c.spaces, c.machine) }),
  filter: (c) => ({ ids: filterChoices(c.rows, c.query).map((r) => r.id) }),
  "lead-choices": (c) => leadChoices({ project: c.project, spaces: c.spaces, projectsText: text(c.projects), machine: c.machine }),
  "lead-entry": (c) => leadEntry({ project: c.project, spaces: c.spaces, projectsText: text(c.projects), machine: c.machine }),
  name: (c) => checkName(c.text, c.current),
  new: (c) => checkNew(c.text, c.chosen),
};

test("pick fixtures are present", { skip }, () => assert.ok(names.length >= 60, `found ${names.length}`));
for (const name of names)
  test(`pick golden: ${name}`, () => {
    const [given, expected] = [name + ".json", name + ".expected.json"].map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")));
    assert.deepEqual(run[given.kind](given), expected);
  });

test("the pickers never throw on junk and never change what they are given", () => {
  const junk = [undefined, null, 5, "x", [], {}, [null], { spaces: 5 }];
  for (const bad of junk) {
    assert.doesNotThrow(() => spaceChoices(bad));
    assert.doesNotThrow(() => filterChoices(bad, bad));
    assert.doesNotThrow(() => checkName(bad, bad));
    assert.doesNotThrow(() => checkNew(bad, bad));
    assert.doesNotThrow(() => leadChoices(bad));
    assert.doesNotThrow(() => leadEntry(bad));
  }
  const spaces = [{ id: "a", name: " Docs " }];
  const before = JSON.stringify(spaces);
  spaceChoices({ mode: "new", spaces, projectsText: null, machine: "m" });
  assert.equal(JSON.stringify(spaces), before);
  const tabbed = [{ id: "a", name: " Docs ", tabs: [{ name: " Main " }] }];
  const kept = JSON.stringify(tabbed);
  leadChoices({ project: "p", spaces: tabbed, projectsText: '{"version":1,"machine":"m","projects":{"p":{"members":["a"]}}}', machine: "m" });
  leadEntry({ project: "p", spaces: tabbed, projectsText: null, machine: "m" });
  assert.equal(JSON.stringify(tabbed), kept);
});
test("a prototype name is no project and no mode", () => {
  const given = { spaces: [{ id: "a", name: "A" }], projectsText: '{"version":1,"projects":{}}', machine: "m" };
  for (const bad of ["__proto__", "constructor", "toString"]) {
    assert.equal(spaceChoices({ ...given, mode: "add", project: bad }).empty, "No such project");
    assert.equal(spaceChoices({ ...given, mode: bad, project: "x" }).empty, "Nothing to choose");
  }
});
test("pick.js has no herdr import", () => {
  assert.doesNotMatch(readFileSync(new URL("../../../mods/projects-sidebar/project-pick.js", import.meta.url), "utf8"), /\bfrom\s+["'](?!\.\/)/);
});
