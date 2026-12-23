import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { leadKey } from "../../../mods/projects-sidebar/lead-icons.js";
import { projectGroups } from "../../../mods/projects-sidebar/project-groups.js";
import { headerModel, inboxCount, inboxSlugs, windowSessions } from "../../../mods/projects-sidebar/project-header.js";

// The project's header row as the lead's row (docs/projects/sidebar-contract.md section 9). A case is the projects.json, the texts of
// the lead inboxes and a snapshot of the window in the shapes of herdr.d.ts; the goldens are test/projects/fixtures/sidebar/header-*.
const DIR = fileURLToPath(new URL("../fixtures/sidebar", import.meta.url));
const have = existsSync(DIR);
const skip = have ? false : `header fixtures absent: ${DIR}`;
const names = have ? readdirSync(DIR).filter((f) => f.startsWith("header-") && f.endsWith(".expected.json")).map((f) => f.replace(".expected.json", "")) : [];
const load = (name) => [readFileSync(join(DIR, name + ".json"), "utf8"), readFileSync(join(DIR, name + ".expected.json"), "utf8")].map((s) => JSON.parse(s));

// What the view does: the groups of the window's spaces, then one header per group.
function headers(input, machine) {
  const text = JSON.stringify(input.projects);
  const byId = new Map(input.window.spaces.map((s) => [leadKey(s.id, machine), s]));
  const news = {};
  for (const slug of inboxSlugs(text, machine)) {
    const n = inboxCount(input.inbox?.[slug] ?? null);
    if (n) news[slug] = n;
  }
  const list = projectGroups(text, machine, [...byId.keys()]).groups.map((g) =>
    headerModel({ group: g, space: g.lead ? byId.get(g.lead.space) : null, data: input.window, news: news[g.project], showLeadTab: input.show_lead_tab_in_space }),
  );
  return { headers: list, news };
}

test("header fixtures are present", { skip }, () => assert.ok(names.length >= 24, `found ${names.length}`));
for (const name of names) {
  test(`header golden: ${name}`, () => {
    const [input, { machine, headers: expected, news }] = load(name);
    assert.deepEqual(headers(input, machine), { headers: expected, news });
  });
}
test("the cases the brief names are there", { skip }, () => {
  for (const c of ["tab-lead-working", "tab-lead-blocked", "tab-lead-idle", "tab-lead-state-unknown", "tab-lead-not-found", "space-lead", "leadless", "one-space-project", "remote-lead"])
    assert.ok(names.includes("header-" + c), c);
});

const group = { project: "shop", title: "Shop", icon: "⭐", lead: { space: "m/s1", tab: "Lead" }, members: ["m/s2"] };
const space = { id: "s1", tabs: [{ id: "tab1", name: "Lead" }] };

test("headerModel never throws: every part may be missing or junk", () => {
  for (const bad of [undefined, null, 5, "x", [], {}]) {
    assert.doesNotThrow(() => headerModel({ group, space, data: bad }));
    assert.doesNotThrow(() => headerModel({ group: bad, space: bad, data: bad, news: bad, showLeadTab: bad }));
    assert.doesNotThrow(() => headerModel(bad));
  }
  const evil = { get tabs() { throw new Error("x"); }, id: "s1" };
  const m = headerModel({ group, space: evil, data: {}, news: 3 });
  assert.deepEqual([m.title, m.icon, m.state, m.open, m.hide], ["Shop", null, null, null, []]);
});
test("a state that is not one of the four words is no state", () => {
  for (const bad of [null, undefined, "", "error", "IDLE", 1, {}, "toString"]) {
    const data = { agents: [{ address: "t1", tab: "tab1", pane: "p1", status: bad }], terminals: [], panes: [], slots: {}, tab: null };
    const m = headerModel({ group, space, data });
    assert.equal(m.state, null);
    assert.deepEqual(m.hide, ["t1"]); // it is the lead's session all the same
  }
});
test("the setting only moves the session from hide to dim, and only true turns it on", () => {
  const data = { agents: [{ address: "t1", tab: "tab1", pane: "p1", status: "idle" }], terminals: [], panes: [], slots: {}, tab: null };
  for (const off of [undefined, false, null, "yes", 1]) assert.deepEqual(headerModel({ group, space, data, showLeadTab: off }).hide, ["t1"]);
  const on = headerModel({ group, space, data, showLeadTab: true });
  assert.deepEqual([on.hide, on.dim], [[], ["t1"]]);
});
test("news is a positive whole number or 0", () => {
  for (const [given, want] of [[3, 3], [0, 0], [-1, 0], [1.5, 0], ["3", 0], [NaN, 0], [null, 0]]) assert.equal(headerModel({ group, space, data: {}, news: given }).news, want);
});
test("the input is not changed and the result does not alias it", () => {
  const data = Object.freeze({ agents: Object.freeze([]), terminals: Object.freeze([]), panes: Object.freeze([]), slots: Object.freeze({}), tab: null });
  assert.doesNotThrow(() => headerModel({ group: Object.freeze(group), space: Object.freeze(space), data }));
});
test("windowSessions: an agent pane hides a detached session of the same tab, a settled tab still counts", () => {
  const data = {
    agents: [{ address: "t1", tab: "tab1", pane: "p1", status: "idle" }],
    terminals: [{ address: "t2", state: "live", status: "blocked", program: { agent: true }, labels: { "herdr.tab": "tab1" } }, { address: "t3", state: "live", status: "working", program: { agent: true }, labels: { "herdr.tab": "tab2" } }],
    panes: [], slots: {}, tab: null,
  };
  const list = windowSessions({ id: "s1", tabs: [{ id: "tab1", name: "A" }, { id: "tab2", name: "B", settled: true }] }, data);
  assert.deepEqual(list.map((s) => [s.address, s.tab, s.pane, s.status]), [["t1", "tab1", "p1", "idle"], ["t3", "tab2", null, "working"]]);
});

test("inboxSlugs: only projects whose lead is a tab, only names that are safe in a path", () => {
  const text = JSON.stringify({ version: 1, machine: "m", projects: { a: { lead: "tab:s#T" }, "..": { lead: "tab:s#T" }, "a/b": { lead: "tab:s#T" }, B: { lead: "tab:s#T" }, "-a": { lead: "tab:s#T" }, c: { lead: "s" }, "a\n": { lead: "tab:s#T" } } });
  assert.deepEqual(inboxSlugs(text, "m"), ["a"]);
  for (const bad of [undefined, null, 5, "", "{", "[]", '{"version":2}']) assert.deepEqual(inboxSlugs(bad, "m"), []);
});
test("inboxCount: unreadable is 0 and never throws; more than 1 MiB is not read", () => {
  for (const bad of [undefined, null, 5, {}, "", " ", "{", "[]", "null", '{"digests":null}']) assert.equal(inboxCount(bad), 0);
  const one = '{"digests":[{"id":1,"ts":"2026-11-22T10:00:00Z","text":"x"}]}';
  assert.equal(inboxCount(one + " ".repeat(1048576 - one.length)), 1);
  assert.equal(inboxCount(one + " ".repeat(1048577 - one.length)), 0);
});

test("project-header.js has no herdr import", () => {
  const src = readFileSync(new URL("../../../mods/projects-sidebar/project-header.js", import.meta.url), "utf8");
  assert.ok(!/\brequire\(|\bfrom\s+["'](?!\.\/)/m.test(src));
});
