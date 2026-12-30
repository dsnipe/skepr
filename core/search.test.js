// The search's one rule (core/search.js): which groups, in what order, and the one function that names a session
// (core/roles.js sessionName). Invented names throughout.
import { expect, test } from "bun:test";
import { arrange, haystack, listSessions, search } from "./search.js";
import { sessionName, wholeNames } from "./roles.js";

const row = (group, key, words, more = {}) => ({ group, key, hay: haystack(words), ...more });
const shape = (found) => found.map((g) => [g.group, g.items.map((x) => x.key)]);

const ITEMS = [
  row("artifact", "art", "shop report", { at: 9 }),
  row("done", "d1", "SF-1 shop old", { at: 5, names: ["SF-1"] }),
  row("done", "d12", "SF-12 shop older", { at: 4, names: ["SF-12"] }),
  row("space", "sp", "shop-site /h/shop-site", { at: 1, names: ["shop-site"] }),
  row("queued", "q1", "SF-3 shop later", { at: 3, names: ["SF-3"] }),
  row("work", "w-old", "SF-4 shop busy", { at: 1, names: ["SF-4"] }),
  row("work", "w-new", "SF-5 shop busy", { at: 2, names: ["SF-5"] }),
  row("need", "n1", "SF-6 shop asks", { at: 1, names: ["SF-6"] }),
  row("open", "tab", "shop-site notes", { order: 2 }),
  row("lead", "as", "shop-site assistant", { order: 1, names: ["shop-site · Assistant"] }),
  row("previous", "prev", "docs-site designer", { order: 3 }),
];

test("nothing typed: previous, leads, open sessions, need, work, queued, spaces, artifacts; no done", () => {
  expect(shape(arrange(ITEMS))).toEqual([["previous", ["prev"]], ["lead", ["as"]], ["open", ["tab"]], ["need", ["n1"]],
    ["work", ["w-new", "w-old"]], ["queued", ["q1"]], ["space", ["sp"]], ["artifact", ["art"]]]);
});

test("typed: the same order, done after the tasks and before the spaces", () => {
  expect(arrange(ITEMS, { q: "shop" }).map((g) => g.group)).toEqual(["lead", "open", "need", "work", "queued", "done", "space", "artifact"]);
});

test("archived rows are never listed, typed or not", () => {
  const items = [row("work", "a", "SF-9 gone", { archived: true, names: ["SF-9"] })];
  expect(arrange(items)).toEqual([]);
  expect(arrange(items, { q: "SF-9" })).toEqual([]);
});

test("in a group a whole word first, then a word's start, then the middle; then the newest", () => {
  const items = [row("work", "mid", "workshop", { at: 9 }), row("work", "start", "shopping", { at: 8 }),
    row("work", "old", "shop", { at: 1 }), row("work", "new", "a shop", { at: 2 })];
  expect(arrange(items, { q: "shop" })[0].items.map((x) => x.key)).toEqual(["new", "old", "start", "mid"]);
});

test("sessions: the latest visited first when typed, else the panel's order; the one on screen last", () => {
  const items = [row("open", "a", "shop", { order: 1, visited: 1e5 }), row("open", "b", "shop", { order: 2, visited: 1 }),
    row("open", "c", "shop", { order: 0, visited: 1e6 })];
  expect(arrange(items)[0].items.map((x) => x.key)).toEqual(["c", "a", "b"]);
  expect(arrange(items, { q: "shop" })[0].items.map((x) => x.key)).toEqual(["b", "a", "c"]);
});

test("an exact id or whole name goes to the very top, whatever its group, and leaves it", () => {
  const found = arrange(ITEMS, { q: "sf-12" });
  expect(shape(found)).toEqual([["best", ["d12"]]]);
  expect(shape(arrange(ITEMS, { q: "shop-site" }))[0]).toEqual(["best", ["sp"]]);
  expect(shape(arrange(ITEMS, { q: "shop-site assistant" }))[0]).toEqual(["best", ["as"]]);
  // letters typed in the other layout are exact too
  expect(shape(arrange(ITEMS, { q: "ыа-12" }))).toEqual([["best", ["d12"]]]);
  // part of a name is not the whole
  expect(arrange(ITEMS, { q: "shop-sit" })[0].group).not.toBe("best");
});

test("every part of a name, in any order", () => {
  for (const q of ["shop assist", "assist shop"]) expect(search(q).has(haystack("Project A", "shop-site", "Assistant"))).toBe(true);
});

test("sessions listed: leads, Assistants, roles and every open tab; never a task's agent; the previous one marked", () => {
  const s = (key, role, more = {}) => ({ key, tab: `t-${key}`, role, open: true, order: 0, fields: [role, key], ...more });
  const all = [s("as", "Assistant"), s("lead", "Lead"), s("both", "Assistant · Lead"), s("des", "Designer"), s("plain", null),
    s("work", "Worker"), s("rev", "Reviewer"), s("away", null, { open: false }), s("named-away", "Deployer", { open: false }),
    s("sub", null, { child: true })];
  const by = (opts) => Object.fromEntries(listSessions(all, opts).map((x) => [x.key, x.group]));
  expect(by({})).toEqual({ as: "lead", lead: "lead", both: "lead", des: "open", plain: "open", "named-away": "open" });
  const recent = [{ key: "as", tab: "t-as" }, { key: "work", tab: "t-work" }, { key: "away", tab: "t-away" }];
  // the one before is the last session that is no task's agent, open or not
  expect(by({ recent, here: recent[0] })).toMatchObject({ away: "previous", as: "lead" });
  expect(by({ recent, here: recent[0], q: "away" }).away).toBeUndefined();
});

test("a session's name says whose it is, wide to narrow, the role last", () => {
  const n = (x) => sessionName(x);
  expect(n({ role: "Assistant", project: "Project A", space: "shop-site" })).toEqual({ project: "Project A", sep: " › ", name: "shop-site · Assistant", label: "Project A › shop-site · Assistant", quiet: null });
  expect(n({ role: "Assistant", space: "shop-site" }).label).toBe("shop-site · Assistant");
  expect(n({ role: "Lead", project: "Project A", space: "shop-site" })).toEqual({ project: "Project A", sep: " · ", name: "Lead", label: "Project A · Lead", quiet: "shop-site" });
  // a lead's space named as its project, in any case, isn't said again
  expect(n({ role: "Lead", project: "Shop-site", space: "shop-site " }).quiet).toBeNull();
  expect(n({ role: "Assistant · Lead", project: "Project A", space: "shop-site" }).label).toBe("Project A · Lead");
  expect(n({ role: "Designer", project: "Project A", space: "shop-site", on: "new icons" }).label).toBe("Project A › shop-site · Designer");
  expect(n({ role: null, project: "Project A", space: "shop-site", on: "notes" }).label).toBe("Project A › shop-site · notes");
  // a space named as its project isn't said twice
  expect(n({ role: "Assistant", project: "Shop-site", space: "shop-site" }).label).toBe("shop-site · Assistant");
  expect(n({ role: null, on: null }).label).toBe("Agent");
});

test("a bare role or a program's name is no session's whole name", () => {
  const of = (x, program) => wholeNames(sessionName(x), x.on, program);
  expect(of({ role: "Assistant · Lead", project: "Project A", space: "shop-site" })).toEqual(["Project A · Lead"]);
  expect(of({ role: "Assistant" })).toEqual([]);
  expect(of({ role: null, on: "Codex" }, "Codex")).toEqual([]);
  expect(of({ role: null, space: "shop-site", on: "Claude Code" }, "Claude Code")).toEqual(["shop-site · Claude Code", "shop-site · Claude Code"]);
  expect(of({ role: null, space: "shop-site", on: "notes" }, "Codex")).toEqual(["shop-site · notes", "shop-site · notes", "notes"]);
});

test("a role that only starts like a built-in one is an open session", () => {
  const all = ["Lead designer", "Assistant editor"].map((role, i) => ({ key: `k${i}`, role, open: true }));
  expect(listSessions(all).map((x) => x.group)).toEqual(["open", "open"]);
});
