import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SIZES, chipName, namedWidth, ringWidth, ringLetters, scopeOf, picked, keyTarget, touchRecent, parseRecent, stripChips, menuProjects, scopePlan, lineText } from "../../../mods/projects-sidebar/project-scope.js";

// project-scope.js (SB-52, contract section 21): what the strip shows, how a scope folds the rows, the keys' projects. Pure.
// The strips for 2, 5 and 12 projects at 268 px and 391 px, scoped and not, are kept as a readable golden:
// test/projects/fixtures/project-scope/strips.txt (UPDATE_GOLDEN=1 writes it again).
const GOLDEN = fileURLToPath(new URL("../fixtures/project-scope/strips.txt", import.meta.url));
const letter = (i) => String.fromCharCode(65 + i);
const projects = (n, waiting = {}) => Array.from({ length: n }, (_, i) => ({ project: `project-${letter(i).toLowerCase()}`, title: `Project ${letter(i)}`, blocked: waiting[letter(i)] ?? 0 }));
// One chip a word: [x] picked, (n) its red count, "o" a ring with its letter, "+N" the overflow.
const draw = (chips) =>
  chips
    .map((c) => {
      const count = c.count && c.kind !== "more" ? `(${c.count})` : "";
      if (c.kind === "all") return c.picked ? "[All]" : "All";
      if (c.kind === "named") return (c.picked ? `[${c.name}]` : c.name) + count;
      if (c.kind === "ring") return (c.picked ? `[o${c.letter}]` : `o${c.letter}`) + count;
      return `+${c.count} ▾`;
    })
    .join("  ");
const used = (chips) =>
  chips.reduce((n, c) => n + (c.kind === "all" ? SIZES.all : c.kind === "named" ? namedWidth(c.title, c.count) : c.kind === "ring" ? ringWidth(c.count) : SIZES.more), 0) + SIZES.gap * (chips.length - 1);

// The report's cases (section 2.3, 03-many-projects.html): 5 projects with B waiting, 12 with B (1) and K (2) waiting; the recent list
// A, E, F (A's space shown last).
const CASES = [
  [2, {}],
  [5, { B: 1 }],
  [12, { B: 1, K: 2 }],
];
const recent = ["project-a", "project-e", "project-f"];

test("golden: the strips for 2, 5 and 12 projects at 268 and 391 px, nothing picked and Project A picked", () => {
  const lines = [];
  for (const width of [268, 391])
    for (const [n, waiting] of CASES)
      for (const scope of [null, "project-a"]) {
        const chips = stripChips({ projects: projects(n, waiting), scope, width, recent });
        lines.push(`${width} px, ${n} projects, ${scope ? "Project A picked" : "All"} (${used(chips)} of ${width - 2 * SIZES.sides} px):`.padEnd(56) + draw(chips));
      }
  const got = lines.join("\n") + "\n";
  if (process.env.UPDATE_GOLDEN === "1") {
    mkdirSync(fileURLToPath(new URL("../fixtures/project-scope/", import.meta.url)), { recursive: true });
    writeFileSync(GOLDEN, got);
  }
  assert.ok(existsSync(GOLDEN), `golden missing: ${GOLDEN} (UPDATE_GOLDEN=1 writes it)`);
  assert.equal(got, readFileSync(GOLDEN, "utf8"));
});

test("names while they fit, then rings, then +N; never wider than the strip unless a wait would be hidden", () => {
  for (const width of [200, 268, 300, 391, 500])
    for (const [n, waiting] of CASES)
      for (const scope of [null, "project-a", "project-k"]) {
        const chips = stripChips({ projects: projects(n, waiting), scope, width, recent });
        assert.equal(chips[0].kind, "all");
        // wider only when the waiting rings alone do not fit: then nothing else is drawn but "All", them, the picked ring and "+N"
        if (used(chips) > width - 2 * SIZES.sides)
          assert.ok(chips.every((c) => c.kind === "all" || c.kind === "more" || (c.kind === "ring" && (c.count || c.picked))), `${width} ${n} ${scope}: ${draw(chips)}`);
        // every project once, in the strip or under +N
        const inStrip = chips.filter((c) => c.project).map((c) => c.project);
        const hidden = chips.find((c) => c.kind === "more")?.hidden ?? [];
        assert.deepEqual([...inStrip, ...hidden].sort(), projects(n).map((p) => p.project).sort());
        // a waiting project is never under +N; the picked one keeps its name
        for (const p of projects(n, waiting).filter((p) => p.blocked)) assert.ok(inStrip.includes(p.project), p.project);
        if (scope && projects(n).some((p) => p.project === scope)) assert.ok(chips.some((c) => c.project === scope && c.picked));
        if (width >= 268 && scope && projects(n).some((p) => p.project === scope)) assert.ok(chips.some((c) => c.kind === "named" && c.project === scope));
      }
});

test("the report's numbers: two named chips fit at 268 px; five become rings; twelve at 268 px picked: two rings and +9", () => {
  assert.equal(draw(stripChips({ projects: projects(2), width: 268 })), "[All]  Project A  Project B");
  assert.equal(draw(stripChips({ projects: projects(5, { B: 1 }), width: 268 })), "[All]  oA  oB(1)  oC  oD  oE");
  assert.equal(draw(stripChips({ projects: projects(5, { B: 1 }), scope: "project-a", width: 268 })), "All  [Project A]  oB(1)  oC  oD  oE");
  assert.equal(draw(stripChips({ projects: projects(12, { B: 1, K: 2 }), scope: "project-a", width: 268, recent })), "All  [Project A]  oB(1)  oK(2)  +9 ▾");
  // with rings to spare, waiting first, then the most recently used, then the sidebar's order
  assert.equal(draw(stripChips({ projects: projects(12, { B: 1, K: 2 }), width: 268, recent })), "[All]  oB(1)  oK(2)  oA  oE  oF  oC  +6 ▾");
  assert.equal(namedWidth("Project A"), 79); // as measured in the mock-ups
});

test("more waiting projects than fit: none is hidden (the strip clips at its end)", () => {
  const all = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [letter(i), 1]));
  const chips = stripChips({ projects: projects(12, all), width: 200 });
  assert.equal(chips.filter((c) => c.kind === "ring").length, 12);
  assert.equal(chips.some((c) => c.kind === "more"), false);
});

test("a name is cut at 10 characters with …; the letter tells projects apart", () => {
  assert.equal(chipName("Project A"), "Project A");
  assert.equal(chipName("A very long project name"), "A very lon…");
  assert.equal(chipName(undefined), "");
  assert.deepEqual(ringLetters([{ project: "a", title: "Project A" }, { project: "b", title: "Project B" }]), { a: "A", b: "B" });
  assert.deepEqual(ringLetters([{ project: "s", title: "Shop" }, { project: "w", title: "web app" }]), { s: "S", w: "W" });
  assert.deepEqual(ringLetters([{ project: "s", title: "Shop" }, { project: "o", title: "Solo" }]), { s: "H", o: "O" });
  assert.deepEqual(ringLetters([{ project: "x", title: "" }, { project: "y", title: "ёлка" }]), { x: "?", y: "Ё" });
  assert.deepEqual(ringLetters("nope"), {});
});

test("the scope: the saved project while it has a chip; a second pick of it is All; Ctrl+n is the n-th in the sidebar's order", () => {
  const list = projects(3);
  assert.equal(scopeOf("project-b", list), "project-b");
  assert.equal(scopeOf("gone", list), null);
  assert.equal(scopeOf("", list), null);
  assert.equal(scopeOf(null, list), null);
  assert.equal(picked(null, "project-b"), "project-b");
  assert.equal(picked("project-b", "project-c"), "project-c");
  assert.equal(picked("project-b", "project-b"), null);
  assert.equal(picked("project-b", null), null);
  assert.equal(keyTarget(0, list), null);
  assert.equal(keyTarget(2, list), "project-b");
  assert.equal(keyTarget(4, list), undefined);
  assert.equal(keyTarget(10, projects(12)), undefined);
  assert.equal(keyTarget(1.5, list), undefined);
});

test("the recent list: newest first, no repeats, at most 20; a broken saved list is empty", () => {
  assert.deepEqual(touchRecent(["a", "b", "c"], "c"), ["c", "a", "b"]);
  assert.deepEqual(touchRecent(null, "a"), ["a"]);
  assert.equal(touchRecent(Array.from({ length: 30 }, (_, i) => `p${i}`), "x").length, 20);
  assert.deepEqual(parseRecent('["a", 5, "b"]'), ["a", "b"]);
  assert.deepEqual(parseRecent("{"), []);
  assert.deepEqual(parseRecent(null), []);
  assert.deepEqual(parseRecent('{"a":1}'), []);
});

test("the +N menu lists every project, filtered by its title", () => {
  assert.deepEqual(menuProjects(projects(12), "").length, 12);
  assert.deepEqual(menuProjects(projects(12), " project k ").map((p) => p.project), ["project-k"]);
  assert.deepEqual(menuProjects(null, "x"), []);
});

// A machine's layout: Home, group a (two spaces), notes, the one-space project c, group b.
const LAYOUT = [{ id: "home" }, { group: "a" }, { id: "notes" }, { id: "c1" }, { group: "b" }];
const SOLO = { c1: { project: "c", title: "C" } };
const shape = (plan) => plan.map((e) => (e.line ? `line(${e.line.join(",")}${e.open ? ", open" : ""})` : `${e.item.group ?? e.item.id}${e.folded === undefined ? "" : e.folded ? " folded" : " open"}`));
test("scopePlan: the picked project first and open, the others folded in their order, the loose spaces in one line, last", () => {
  assert.deepEqual(shape(scopePlan(LAYOUT, SOLO, null)), ["home", "a", "notes", "c1", "b"]);
  assert.deepEqual(shape(scopePlan(LAYOUT, SOLO, "b")), ["b open", "a folded", "line(home,notes,c1)"]);
  assert.deepEqual(shape(scopePlan(LAYOUT, SOLO, "c")), ["c1", "a folded", "b folded", "line(home,notes)"]);
  // for the moment: a flipped project, the line opened
  assert.deepEqual(shape(scopePlan(LAYOUT, SOLO, "b", { flipped: ["a", "b"], line: true })), ["b folded", "a open", "line(home,notes,c1, open)", "home", "notes", "c1"]);
  // a project of another machine: everything here folds
  assert.deepEqual(shape(scopePlan(LAYOUT, SOLO, "elsewhere")), ["a folded", "b folded", "line(home,notes,c1)"]);
  assert.deepEqual(shape(scopePlan([{ group: "a" }], {}, "a")), ["a open"]);
  assert.deepEqual(scopePlan("nope", null, "a"), []);
});

test("the line's words", () => {
  assert.equal(lineText("Project A", ["Home", "c-app", "notes"]), "Not in Project A: Home · c-app · notes");
});

test("project-scope.js is pure: no import at all", () => {
  assert.doesNotMatch(readFileSync(new URL("../../../mods/projects-sidebar/project-scope.js", import.meta.url), "utf8"), /^\s*import\b|\bfrom\s+["']|require\(/m);
});
