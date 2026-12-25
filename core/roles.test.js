import { expect, test } from "bun:test";
import { LEADS, OWN, builtInRole, cleanAbout, cleanRole, isBuiltIn, leads, ownerOf, roleFirst, roleOf, whoIs } from "./roles.js";
import CASES from "./roles.cases.json";

const k = (labels = {}, more = {}) => ({ address: "t1", state: "live", status: "idle", program: { key: "claude" }, title: "Empty cart page", labels, ...more });
const ASSISTANT = k({ "herdr.role": "coordinator" }), REVIEWER = k({ "herdr.role": "reviewer", "herdr.task": "SHOP-4" }, { name: "shop-4-review" }), WORKER = k({ "herdr.task": "SHOP-4" });

test("the role of a session, or none", () => {
  expect([ASSISTANT, k({}, { template: "assistant" }), WORKER, REVIEWER, k()].map((x) => roleOf(x))).toEqual(["Assistant", "Assistant", "Worker", "Reviewer", null]);
  expect(roleOf(k(), { lead: true })).toBe("Lead");
  expect(roleOf(ASSISTANT, { lead: true })).toBe("Assistant · Lead");
  expect(roleOf(null, { waiting: true })).toBe("Assistant");
  expect(roleOf(null)).toBeNull();
  // a task's helper has the task's label, and no role; a reviewer working in the lead's tab stays a reviewer
  expect(roleOf(k({ "herdr.role": "helper", "herdr.task": "SHOP-4" }))).toBeNull();
  expect(roleOf(REVIEWER, { lead: true })).toBe("Reviewer");
});

test("beside the role: the name given, else the topic, else a worker's own name or task", () => {
  expect(whoIs(WORKER, { name: "card form" })).toEqual({ role: "Worker", on: "card form" });
  expect(whoIs(WORKER, { name: "Claude Code", program: "Claude Code" })).toEqual({ role: "Worker", on: "SHOP-4" });
  expect(whoIs(REVIEWER)).toEqual({ role: "Reviewer", on: "shop-4-review" });
  expect(whoIs(k(), { lead: true, name: "tb12" })).toEqual({ role: "Lead", on: "Empty cart page" });
  expect(whoIs(k(), { lead: true, topics: false })).toEqual({ role: "Lead", on: null });
});

test("a name equal to the role is not written twice: the topic stands there", () => {
  for (const name of ["Lead", "lead", " LEAD "]) expect(whoIs(k(), { lead: true, name })).toEqual({ role: "Lead", on: "Empty cart page" });
  expect(whoIs(ASSISTANT, { name: "Assistant" })).toEqual({ role: "Assistant", on: null });
  for (const name of ["Assistant", "Lead", "Assistant · Lead"]) expect(whoIs(ASSISTANT, { lead: true, name })).toEqual({ role: "Assistant · Lead", on: null });
  expect(whoIs(k(), { lead: true, name: "Shop lead" }).on).toBe("Shop lead");
});

test("no role: the name a tab shows, even when it is a role's word", () => {
  expect(whoIs(k(), { name: "docs lookup" })).toEqual({ role: null, on: "docs lookup" });
  expect(whoIs(k(), { name: "Claude Code", program: "Claude Code" })).toEqual({ role: null, on: "Empty cart page" });
  expect(whoIs(k(), { name: "Reviewer" })).toEqual({ role: null, on: "Reviewer" });
  expect(whoIs(null, { program: "zsh" })).toEqual({ role: null, on: "zsh" });
});

test("the leads the left panel tells of; the session a tab is named for", () => {
  expect(LEADS).toBe("projects-sidebar.leads");
  expect([leads(["t1"], k()), leads(["t2"], k()), leads(["tb3"], null, "tb3"), leads(undefined, k()), leads(["tb3"], k(), "tb3")]).toEqual([true, false, true, false, false]);
  expect([ownerOf([WORKER, ASSISTANT]), ownerOf([WORKER, REVIEWER]), ownerOf([])]).toEqual([ASSISTANT, WORKER, null]);
});

// SF-186: a role the person gave. The cases are also herdr-task's (test/test_who.py)
test("the shared cases: the role by the labels, and a role's name on one line", () => {
  for (const c of CASES.roles) expect([c.why, roleOf({ labels: c.labels, template: c.template }, { lead: c.lead })]).toEqual([c.why, c.role]);
  for (const [raw, want] of CASES.clean) expect(cleanRole(raw)).toBe(want);
  expect([...cleanAbout("y".repeat(300))].length).toBe(200);
  expect(["Lead", " worker", "Assistant · Lead", "assistant·lead"].map(isBuiltIn)).toEqual([true, true, true, true]);
  expect(["Designer", "Lead designer", ""].map(isBuiltIn)).toEqual([false, false, false]);
});

const OWNED = k({ [OWN]: "Designer" });
test("the person's own role stands before the name or the topic; neither takes it away", () => {
  expect(whoIs(OWNED)).toEqual({ role: "Designer", on: "Empty cart page" });
  expect(whoIs(OWNED, { name: "Gift cards" })).toEqual({ role: "Designer", on: "Gift cards" });
  expect(whoIs(OWNED, { name: "designer" })).toEqual({ role: "Designer", on: "Empty cart page" });
  expect(whoIs(OWNED, { name: "Claude Code", program: "Claude Code", topics: false })).toEqual({ role: "Designer", on: null });
  expect([builtInRole(OWNED), builtInRole(WORKER), builtInRole(OWNED, { lead: true })]).toEqual([null, "Worker", "Lead"]);
});

test("without the Calm look only the person's own role shows, in front of the name", () => {
  expect(roleFirst("Gift cards", OWNED, { name: "Gift cards" })).toBe("Designer · Gift cards");
  expect(roleFirst("Designer", OWNED, { name: "Designer", topics: false })).toBe("Designer");
  for (const x of [ASSISTANT, WORKER, REVIEWER, k(), null]) expect(roleFirst("as today", x, { name: "card form" })).toBe("as today");
  expect(roleFirst("as today", OWNED, { lead: true })).toBe("as today");
});
