import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { closedEntries } from "../../../mods/projects-sidebar/project-pick.js";
import { colourItems, freshJobs, hpCall, hpStatus, hpWrite, menuHeight, menuItems, planCard, projectStatus, resultToast, samePlan, statusCard } from "../../../mods/projects-sidebar/project-menu.js";

// The project menu's pure model (docs/projects/sidebar-contract.md section 11). The goldens' argv are also run against the real `hp`
// (test/projects/integration/test_sidebar_menu.py), so both sides speak the same words.
const DIR = fileURLToPath(new URL("../fixtures/sidebar-menu", import.meta.url));
const have = existsSync(DIR);
const skip = have ? false : "golden fixtures absent: " + DIR;
const names = have ? readdirSync(DIR).filter((f) => f.endsWith(".expected.json")).map((f) => f.replace(".expected.json", "")) : [];
const run = {
  menu: (c) => {
    const text = typeof c.projects === "string" ? c.projects : JSON.stringify(c.projects);
    const items = menuItems({ status: projectStatus(text, c.project), open: c.open, lead: c.lead, undo: c.undo, stale: closedEntries(text, c.project, c.spaces, c.machine).length > 0 });
    return { items, height: menuHeight(items) };
  },
  argv: (c) => ({ argv: hpWrite(c.action, c.project, c.how, c.args) }),
  "status-argv": (c) => ({ argv: hpStatus(c.project) }),
  toast: (c) => ({ toast: resultToast(c.action, c.project, c.result, c.args) }),
  card: (c) => ({ card: planCard(c.action, c.result, c.args) }),
  status: (c) => ({ status: statusCard(c.project, c.result) }),
  colours: (c) => {
    const items = colourItems(c.project, c.picked);
    return { items, height: menuHeight(items) };
  },
};

test("menu fixtures are present", { skip }, () => assert.ok(names.length >= 70, `found ${names.length}`));
for (const name of names)
  test(`menu golden: ${name}`, () => {
    const [given, expected] = [name + ".json", name + ".expected.json"].map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")));
    assert.deepEqual(run[given.kind](given), expected);
  });

test("hp runs by its full path, without the window's own terminal id", () => {
  assert.deepEqual(hpCall("/home/p/.config/herdr-app", ["status", "--", "Shop"]), ["env", ["-u", "HC_TERMINAL_ID", "/home/p/.config/herdr-app/mods/projects-sidebar/bin/hp", "status", "--", "Shop"]]);
});
test("a write names a project by its title and never by an id, and only the eleven actions of the menu exist", () => {
  for (const action of ["set", "list", "show", "", null, undefined, {}, "__proto__", "constructor", "toString"])
    for (const how of ["plan", "write"]) assert.equal(hpWrite(action, "Shop", how, { title: "X", space: "x", spaces: ["x"] }), null, String(action));
  for (const bad of [null, undefined, 5, "", {}]) assert.equal(hpWrite("pause", bad, "write"), null);
  for (const how of [undefined, null, "", "yes", "toString"]) assert.equal(hpWrite("undo", null, how), null);
  for (const action of ["rename", "new", "add", "remove", "lead", "colour"]) for (const how of ["plan", "write"]) assert.equal(hpWrite(action, "Shop", how), null, action + " without what to change");
});
test("a plan is the same plan only when its words and its diff are", () => {
  const card = { title: "Undo?", button: "Undo", rows: [["Changes", "n"]] };
  const plan = (o = {}) => ({ code: 0, stderr: "", stdout: JSON.stringify({ plan: ["Plan: x", "  n"], diff: ["+a"], changed: true, written: false, backup: "/b", card, ...o }) });
  const shown = planCard("undo", plan());
  assert.equal(samePlan(shown, planCard("undo", plan({ backup: "/other" }))), true);
  for (const other of [{ card: { ...card, title: "Other?" } }, { card: { ...card, rows: [] } }, { card: { ...card, note: "n" } }, { plan: ["Plan: x", "  n", "  m"] }, { diff: ["+b"] }, { diff: [] }, { changed: false }]) assert.equal(samePlan(shown, planCard("undo", plan(other))), false, JSON.stringify(other));
  assert.equal(samePlan(shown, planCard("undo", { code: 2, stdout: "", stderr: "hp project: nothing to undo" })), false);
  for (const junk of [null, undefined, {}, 5]) assert.equal(samePlan(junk, shown), false);
  assert.equal(samePlan(planCard("undo", { code: 2 }), planCard("undo", { code: 2 })), false); // a card without a plan is nothing to apply
});
test("requests: only fresh ones of a known action are taken, in order", () => {
  const at = 100000;
  const job = (o) => ({ action: "pause", project: "Shop", at, ...o });
  assert.deepEqual(freshJobs([job(), job({ action: "undo", project: null })], at + 9000).map((j) => j.action), ["pause", "undo"]);
  const more = [job({ action: "lead", args: { kind: "none" } }), job({ action: "rename", args: { title: "Store" } }), job({ action: "new", project: "Docs", args: { spaces: ["notes"] } }), job({ action: "add", args: { space: "notes" } }), job({ action: "remove", args: { space: "notes" } })];
  assert.deepEqual(freshJobs(more, at).map((j) => j.action), ["lead", "rename", "new", "add", "remove"]);
  assert.deepEqual(freshJobs([job({ action: "delete" })], at).map((j) => j.action), ["delete"]);
  assert.deepEqual(freshJobs([job({ action: "rename" }), job({ action: "new", args: { spaces: [] } }), job({ action: "add", args: { space: "" } }), job({ action: "lead", args: { kind: "space" } }), job({ action: "lead" })], at), []); // without what to change
  assert.deepEqual(freshJobs([job({ at: at - 1001 })], at + 9000), []);
  assert.deepEqual(freshJobs([job({ at: at + 60000 })], at), []); // a clock that went back
  for (const junk of [null, undefined, {}, "x", [null, 5, {}, job({ action: "set" }), job({ at: "now" }), job({ project: "" })]]) assert.deepEqual(freshJobs(junk, at), []);
});
test("the pure model never throws on junk", () => {
  for (const bad of [undefined, null, 5, "x", [], {}]) {
    assert.doesNotThrow(() => menuItems(bad));
    assert.doesNotThrow(() => menuHeight(menuItems(bad)));
    for (const action of ["pause", "undo", bad]) {
      assert.doesNotThrow(() => resultToast(action, bad, bad));
      assert.doesNotThrow(() => planCard(action, bad));
    }
    assert.doesNotThrow(() => statusCard(bad, bad));
    assert.equal(projectStatus(bad, bad), "active");
  }
  for (const slug of ["__proto__", "toString"]) assert.equal(projectStatus('{"version":1,"projects":{}}', slug), "active");
});
test("project-menu.js has no herdr import", () => {
  assert.doesNotMatch(readFileSync(new URL("../../../mods/projects-sidebar/project-menu.js", import.meta.url), "utf8"), /\bfrom\s+["'](?!\.\/)/);
});
