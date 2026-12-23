// lib/panel-summary.js (SF-39): what a wait holds up, the project lines, the dim line and the scope.
import { test, expect } from "bun:test";
import { unblocks, bucketOf, foldOf, scopeNow, scopeOf, currentScope, menuOrder, buckets, load, fullWords, nextLine, doneWords, lastAnswer, scopeHint, lineShows, lineWords, lineSection } from "../lib/panel-summary.js";
import { readyIn, WORKING_AGAIN } from "./tasks.js";
import { spaceColour } from "./tasks.js";
import { inSections } from "./waits.js";
import { colourHex } from "../lib/project-colour.js";

const projects = JSON.stringify({ version: 1, projects: { a: { title: "Project A", members: ["sp1"] }, b: { title: "Project B", members: ["sp2"] } } });
let n = 0;
const e = (over) => ({ id: `:T-${++n}`, list: ":/a", space: "sp1", folder: "/a", name: "a", state: "todo", after: [], slots: 3, ...over });

test("unblocks counts a whole chain once, and only tasks not started", () => {
  const all = [e({ id: "1", state: "running" }), e({ id: "2", state: "queued", after: ["1"] }), e({ id: "3", state: "todo", after: ["2", "1"] }),
    e({ id: "4", state: "scheduled", after: ["3"] }), e({ id: "5", state: "running", after: ["1"] })];
  expect(unblocks(all).get("1")).toBe(3);
  expect(unblocks(all).get("2")).toBe(2);
  expect(unblocks(all).get("4")).toBeUndefined();
});

test("a loop of --after ends", () => {
  const all = [e({ id: "1", state: "queued", after: ["2"] }), e({ id: "2", state: "queued", after: ["1"] })];
  expect(unblocks(all).get("1")).toBe(1);
});

test("a project is full once its slots are taken and tasks queue for one", () => {
  const run = () => e({ state: "running", holds: true });
  const all = [run(), run(), run(), e({ state: "queued" }), e({ state: "queued" }), e({ state: "queued", after: [":T-99"] }),
    e({ state: "queued", held: "memory is full" }), e({ state: "running", holds: true, space: "sp2", list: ":/b", folder: "/b" })];
  const [a, b] = buckets(all, projects);
  expect([load(a), a.full, a.waiting]).toEqual(["3/3", true, 2]);
  expect(fullWords(a)).toBe("full · 2 wait for a slot");
  expect([load(b), b.full]).toEqual(["1/3", false]);
});

test("a free slot in one of its folders: not full; slots not known: the count alone", () => {
  const all = [e({ state: "running", holds: true, slots: 1 }), e({ state: "queued", slots: 1 }), e({ state: "running", holds: true, list: ":/c", slots: 2 })];
  expect(buckets(all, projects)[0]).toMatchObject({ slots: 3, full: false });
  // a folder that only holds To do tasks changes neither the slots nor "full", whether or not it has its slots
  for (const slots of [2, null]) {
    const idle = [e({ state: "running", holds: true, slots: 1 }), e({ state: "queued", slots: 1 }), e({ state: "todo", list: ":/c", slots })];
    expect(buckets(idle, projects)[0]).toMatchObject({ slots: 1, full: true, waiting: 1 });
  }
  // nothing running and nothing under way: no "0/3"
  expect(scopeHint(buckets([e({ state: "todo" })], projects)[0], 0)).toBe("");
  expect(load(buckets([e({ state: "running", holds: true, slots: null })], projects)[0])).toBe("1");
});

test("every project in the file's order, then the space in none, each project in the sidebar's colour", () => {
  const file = JSON.stringify({ version: 1, projects: { alpha: { title: "Project A", members: ["sp1"], color: "teal" }, beta: { members: ["sp2"] } } });
  const got = buckets([e({ space: "sp9", folder: "/z", name: "zed" })], file, { dark: true });
  expect(got.map((b) => b.label)).toEqual(["Project A", "beta", "zed"]);
  expect(got.map((b) => b.colour)).toEqual(["#31c3b5", colourHex("beta", true, file), null]);
  expect(buckets([], file, { dark: false })[0].colour).toBe("#00897b");
});

test("with no projects, or the add-on off: per space, most loaded first", () => {
  const all = [e({ name: "one" }), e({ name: "two", list: ":/b", holds: true, state: "running" })];
  expect(buckets(all, "").map((b) => b.key)).toEqual(["s:two", "s:one"]);
  expect(bucketOf(all[0], projects, false)).toBe("s:one");
  expect(bucketOf(e({ space: "sp9", folder: "/z", name: "zed" }), projects)).toBe("s:zed");
});

// a task of a space in no project
const loose = (name, over) => e({ space: `sp-${name}`, folder: `/${name}`, list: `:/${name}`, name, ...over });
const running = { state: "running", holds: true };
const lines = (all, opts) => buckets(all, projects, opts).map((b) => [b.key, b.label]);
const PROJECTS = [["p:a", "Project A"], ["p:b", "Project B"]];

test("one space in no project: its own line, with its colour or none; no 'other'", () => {
  const all = [e(running), loose("zed", { ...running, colour: "#22a99a" })];
  expect(lines(all)).toEqual([...PROJECTS, ["s:zed", "zed"]]);
  expect(buckets(all, projects)[2]).toMatchObject({ colour: "#22a99a", running: 1, slots: 3 });
  expect(buckets([loose("zed")], projects)[2].colour).toBeNull();
  expect(foldOf(all, projects)).toBeNull();
});

test("none in no project: the projects only", () => {
  expect(lines([e({}), e({ space: "sp2" })])).toEqual(PROJECTS);
  expect(foldOf([e({})], projects)).toBeNull();
  expect(scopeNow("none", [e({})], projects)).toBe("");
});

test("several in no project: up to four lines, then all but the three busiest fold into No project", () => {
  const four = ["d", "c", "b", "a"].map((n) => loose(n));
  expect(lines(four).slice(2).map(([, l]) => l)).toEqual(["a", "b", "c", "d"]);
  const many = [...four, loose("e", running), loose("f"), loose("f"), loose("a", { state: "done" })];
  expect(lines(many).slice(2)).toEqual([["s:e", "e"], ["s:a", "a"], ["s:f", "f"], ["none", "No project"]]);
  const fold = foldOf(many, projects);
  expect(bucketOf(loose("d"), projects, true, fold)).toBe("none");
  expect(bucketOf(loose("e"), projects, true, fold)).toBe("s:e");
  // a part of the tasks folds as the whole did: the picked "No project" view
  const rest = many.filter((x) => bucketOf(x, projects, true, fold) === "none");
  expect(buckets(rest, projects, { fold }).at(-1)).toMatchObject({ key: "none", label: "No project", colour: null });
  expect(scopeNow("none", many, projects)).toBe("none");
  expect(scopeNow("none", four, projects)).toBe("");
});

test("the picked space keeps its line when it would fold", () => {
  const all = ["a", "b", "c", "d", "e"].map((n) => loose(n));
  expect(scopeNow("s:e", all, projects)).toBe("s:e");
  const fold = foldOf(all, projects, { keep: "s:e" });
  expect(lines(all, { fold }).slice(2).map(([k]) => k)).toEqual(["s:a", "s:b", "s:c", "s:e", "none"]);
});

// the web hands both from the tasks not archived: what the kept scope is checked against is what is counted
test("a kept scope that nothing counted answers to is dropped", () => {
  const four = ["a", "b", "c", "d"].map((n) => loose(n));
  expect(scopeOf("none", [...four, loose("e")], projects).scope).toBe("none");
  expect(scopeOf("none", four, projects)).toEqual({ scope: "", fold: null });
  expect(scopeOf("s:e", four, projects).scope).toBe("");
});

test("no projects configured, or the add-on off: every space is a line, never folded", () => {
  const all = ["a", "b", "c", "d", "e", "f"].map((n) => loose(n, { colour: "#5b8def" }));
  for (const [text, on] of [["", true], [projects, false]]) {
    expect(foldOf(all, text, { on })).toBeNull();
    const got = buckets(all, text, { on });
    expect(got.map((b) => b.label)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(got[0].colour).toBe("#5b8def");
  }
  expect(lines([loose("zed")]).at(-1)).toEqual(["s:zed", "zed"]);
  expect(buckets([], "")).toEqual([]);
  expect(buckets([e({ name: null, folder: null, space: null })], "").map((b) => b.label)).toEqual(["No project"]);
});

test("a space's colour: its palette name or hex", () => {
  expect([spaceColour("ansi6"), spaceColour("#123456"), spaceColour("nope"), spaceColour(undefined)]).toEqual(["#22a99a", "#123456", null, null]);
});

test("the kept scope is dropped once nothing is called it", () => {
  expect(scopeNow("p:b", [], projects)).toBe("p:b");
  expect(scopeNow("p:gone", [], projects)).toBe("");
  expect(scopeNow("s:one", [e({ name: "one" })], "")).toBe("s:one");
  expect(scopeNow("s:one", [], "")).toBe("");
});

test("the dim line, and what it says when none of its counts holds anything", () => {
  const all = [e({ state: "queued" }), e({ state: "scheduled" }), e({ state: "queued", after: [":T-1"] }), e({ state: "done", doneToday: true }), e({ state: "todo" })];
  expect(nextLine(all, [["To do", 1]])).toBe("Next 2 · 1 blocked · 1 done today");
  expect(nextLine([e({ state: "todo" })], [["To do", 1], ["Done", 0], ["Archived", 2]])).toBe("To do 1 · Archived 2");
  expect(nextLine([])).toBe("");
  // what the caller counts done (the done line's own count) wins over the entries'
  expect(nextLine(all, [], { done: 3 })).toBe("Next 2 · 1 blocked · 3 done today");
});

test("the dim line says no done count while its rest is unfolded: the done line is the one count", () => {
  const queued = e({ state: "queued" }), done = e({ state: "done", doneToday: true });
  expect(nextLine([queued, done], [["Done", 5]], { open: true })).toBe("Next 1");
  expect(nextLine([done], [["Working", 1], ["Done", 5], ["Archived", 2]], { open: true })).toBe("Working 1 · Archived 2");
  // only Done left under it: the line stays, to fold it again
  expect(nextLine([done], [["Done", 5]], { open: true })).toBe("Show less");
  expect(nextLine([], [["Done", 0]], { open: true })).toBe("");
});

test("the done line: today's among all, none today, all today", () => {
  expect(doneWords(106, 3)).toBe("Done · 3 today · 106 in all");
  expect(doneWords(106, 0)).toBe("Done · 106");
  expect(doneWords(3, 3)).toBe("Done · 3 today");
});

test("the last answer's time, only when known; the scope menu's words", () => {
  expect(lastAnswer([e({}), e({ answeredAt: 5 }), e({ answeredAt: 3 })])).toBe(5);
  expect(lastAnswer([e({})])).toBe(0);
  expect(scopeHint({ running: 3, slots: 3 }, 2)).toBe("3/3 · 2 wait");
  expect(scopeHint({ running: 0, slots: null }, 1)).toBe("1 waits");
});

test("in Waits on you what unblocks goes first in its group, else the oldest", () => {
  const [answer] = inSections([{ key: "old", kind: "reply", since: 1 }, { key: "young", kind: "question", since: 9, unblocks: 2 }, { key: "mid", kind: "question", since: 5, unblocks: 1 }]);
  expect(answer.items.map((x) => x.key)).toEqual(["mid", "young", "old"]);
});

test("the Plan's current scope is the space the person is in, as the menu counts it (SF-64)", () => {
  const here = (over) => ({ space: "sp9", folder: "/z", name: "zed", ...over });
  const loose = (name) => e({ space: "sp9" + name, folder: "/" + name, name });
  const all = [e({}), loose("zed")];
  expect(currentScope(here({ space: "sp2", folder: "/b", name: "b" }), all, projects)).toBe("p:b"); // a project space, with no task
  expect(currentScope(here({ space: "vm/sp1" }), all, projects)).toBe("p:a");                        // a machine's space id
  expect(currentScope(here({}), all, projects)).toBe("s:zed");                                       // a space in no project
  expect(currentScope(here({ name: "quiet", folder: "/q" }), all, projects)).toBe("");              // no task, no project: All
  expect(currentScope(null, all, projects)).toBe("");                                                // no space selected
  expect(currentScope(here({}), all, projects, false)).toBe("s:zed");                                // the add-on off: by space
  // more than four spaces in no project: the quiet ones fold, and so does the current one
  const busy = ["a1", "a2", "a3", "a4"].flatMap((n) => [loose(n), loose(n)]);
  expect(currentScope(here({}), [...all, ...busy], projects)).toBe("none");
  expect(currentScope(here({ name: "a1", folder: "/a1" }), [...all, ...busy], projects)).toBe("s:a1");
});

test("the scope menu lists the current one first", () => {
  const b = [{ key: "p:a" }, { key: "s:x" }, { key: "none" }];
  expect(menuOrder(b, "s:x").map((x) => x.key)).toEqual(["s:x", "p:a", "none"]);
  expect(menuOrder(b, "").map((x) => x.key)).toEqual(["p:a", "s:x", "none"]);
  expect(menuOrder(b, "p:gone").map((x) => x.key)).toEqual(["p:a", "s:x", "none"]);
});

// SF-70: a line for every bucket with work under way
const only = (...all) => buckets(all, projects)[0];
const ready = (over) => e({ state: "ready", ...over });

test("a line for work under way: ready, in checks, merging, queued, scheduled, blocked; none for To do or done", () => {
  for (const [entry, words, section] of [
    [ready(), "1 ready", "ready"],
    [ready({ readyIn: "checks" }), "1 in checks", "merging"],
    [ready({ readyIn: "merging" }), "1 merging", "merging"],
    [ready({ readyIn: "working" }), "1 working", "working"],
    [ready({ readyIn: "waits" }), "1 waits", "needs"],
    [e({ state: "queued" }), "Next 1", "queued"],
    [e({ state: "scheduled" }), "Next 1", "queued"],
    [e({ state: "queued", after: [":T-99"] }), "1 blocked", "queued"],
  ]) {
    const b = only(entry);
    expect([lineShows(b), lineWords(b), lineSection(b)]).toEqual([true, words, section]);
  }
  for (const state of ["todo", "done"]) expect(lineShows(only(e({ state })))).toBe(false);
  expect(lineShows(buckets([], projects)[0])).toBe(false);
});

test("the words: the most active first, three at most, never 0/3", () => {
  const run = e({ state: "running", holds: true });
  const all = [run, e({ state: "running", holds: true }), ready({ readyIn: "merging" }), ready(), ready({ readyIn: "checks" }), e({ state: "queued" }), e({ state: "queued", after: [run.id] })];
  expect(lineWords(only(...all))).toBe("2/3 · 1 merging · 1 ready");
  expect(lineWords(only(...all.slice(2)))).toBe("1 merging · 1 ready · 1 in checks");
  expect(lineWords(only(e({ state: "queued" }), e({ state: "queued" }), e({ state: "queued", after: [run.id] })))).toBe("Next 2 · 1 blocked");
});

test("the scope menu's hint uses the line's words when no slot is taken", () => {
  expect(scopeHint(only(ready({ readyIn: "checks" })), 0)).toBe("1 in checks");
  expect(scopeHint(only(ready()), 1)).toBe("1 waits"); // said once
  expect(scopeHint(only(ready(), e({ state: "queued" })), 1)).toBe("Next 1 · 1 waits");
  expect(scopeHint(only(e({ state: "running", holds: true }), ready()), 1)).toBe("1/3 · 1 waits");
  expect(scopeHint(only(e({ state: "todo" })), 2)).toBe("2 wait");
});

test("spaces in no project: the most active first, slots, then merging and ready, then next", () => {
  const all = [loose("queued", { state: "queued" }), loose("landing", { state: "ready", readyIn: "checks" }), loose("run", running), loose("plan", { state: "todo" })];
  expect(buckets(all, "").map((b) => b.label)).toEqual(["run", "landing", "queued", "plan"]);
});

test("readyIn: only one the person can accept is ready", () => {
  const p = (over, section = "working", why = null, live = []) => ({ task: { state: "ready", ...over }, section, why, live });
  expect(readyIn(p({}, "ready"))).toBe("ready");
  expect(readyIn(p({ merge_requested: true }, "working", "Merging", [{}]))).toBe("merging");
  expect(readyIn(p({ merge_queued: true, pr: {} }))).toBe("merging");
  expect(readyIn(p({ auto_merge: true, pr: { wait: "Checks running" } }))).toBe("merging");
  expect(readyIn(p({ pr: { wait: "Checks running" } }))).toBe("checks");
  expect(readyIn(p({ pr: { wait: "Waiting for GitHub" } }))).toBe("checks");
  expect(readyIn(p({ pr: { wait: "Back to its agent to fix" } }))).toBe("working");
  expect(readyIn(p({ pr: { wait: "Checks running" } }, "working", WORKING_AGAIN))).toBe("working");
  expect(readyIn(p({}, "needs"))).toBe("waits");
  // one set to merge itself whose checks failed, or whose agent is on it, is not merging
  expect(readyIn(p({ auto_merge: true, pr: {} }, "needs"))).toBe("waits");
  expect(readyIn(p({ auto_merge: true, pr: {} }, "working", WORKING_AGAIN))).toBe("working");
  expect(readyIn({ task: { state: "running" }, section: "working" })).toBe(null);
});

test("folding keeps the spaces with work under way, before those with only To do", () => {
  const todo = (name) => [loose(name, { state: "todo" }), loose(name, { state: "todo" }), loose(name, { state: "todo" })];
  const all = [e(running), ...todo("a1"), ...todo("a2"), ...todo("a3"), ...todo("a4"), loose("z", { state: "ready" })];
  expect([...foldOf(all, projects)]).toContain("s:z");
});

test("a project's scheduled next work and its soonest start (SF-87: Next at 17:00)", () => {
  const [b] = buckets([e({ state: "scheduled", startsAt: 9000 }), e({ state: "scheduled", startsAt: 5000 }), e({ state: "scheduled", startsAt: 1000, after: ["x"] }),
    e({ state: "queued" })], projects);
  expect([b.next, b.blocked, b.scheduled, b.soonest]).toEqual([3, 1, 2, 5000]);
  expect(buckets([e({ state: "queued" })], projects)[0]).toMatchObject({ scheduled: 0, soonest: 0 });
});
