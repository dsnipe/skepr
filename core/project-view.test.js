// core/project-view.js (SF-40): a project's running tasks, then its queue in order.
import { test, expect } from "bun:test";
import { usualTime, workingTime, working, queueRows, queueWords, startsIn, doneToday, slotWords, waitsLine } from "./project-view.js";

const M = 60000, now = 1000 * M;
let n = 0;
const e = (over) => ({ id: `:T-${++n}`, list: ":/a", state: "queued", after: [], slots: 3, ...over });
const done = (minutes, at = 1) => e({ state: "done", startedAt: now - 500 * M, firstReadyAt: now - 500 * M + minutes * M, doneAt: now - 100 * M + at });
const none = new Set();

test("the usual time is the median start-to-ready of recent done tasks, and unknown with too few", () => {
  expect(usualTime([done(10), done(20), done(30), done(40)], now)).toBeNull();
  expect(usualTime([done(10), done(50), done(20), done(40), done(30)], now)).toBe(30 * M);
  expect(usualTime([done(10), done(20), done(30), done(40), done(50), done(60)], now)).toBe(35 * M);
  // only the newest twenty count
  const old = Array.from({ length: 30 }, (_, i) => done(i < 10 ? 500 : 20, i));
  expect(usualTime(old, now)).toBe(20 * M);
  // done over a week ago: not recent
  expect(usualTime([done(10), done(20), done(30), done(40), done(50)], now + 8 * 86400000)).toBeNull();
  // one never ready says nothing
  expect(usualTime([done(10), done(20), done(30), done(40), e({ state: "done", startedAt: 5 })], now)).toBeNull();
});

test("a running task's time turns late at over twice the usual and ten minutes more", () => {
  const run = (minutes, more) => workingTime(e({ state: "running", startedAt: now - minutes * M, ...more }), 25 * M, now);
  expect(run(12)).toEqual({ text: "12 m", late: false });
  expect(run(50)).toEqual({ text: "50 m", late: false });
  expect(run(82)).toEqual({ text: "1 h 22 m · usually 25 m", late: true });
  // ready once already in this run: not judged; reopened since: judged again, from then
  expect(run(82, { firstReadyAt: now - 40 * M }).late).toBe(false);
  expect(run(500, { firstReadyAt: now - 100 * M, reopenedAt: now - 82 * M })).toEqual({ text: "1 h 22 m · usually 25 m", late: true });
  expect(workingTime(e({ state: "running", startedAt: now - 82 * M }), null, now).late).toBe(false);
  expect(workingTime(e({ state: "running" }), 25 * M, now)).toEqual({ text: "", late: false });
});

test("working: started tasks that don't wait on the person, a ready one still waiting on checks too, in list order", () => {
  const all = [e({ id: ":a", state: "running", startedAt: 5 }), e({ id: ":b", state: "running", startedAt: 2 }), e({ id: ":c", state: "ready", startedAt: 3 }),
    e({ id: ":d", state: "running", startedAt: 1 }), e({ id: ":f", state: "ready" }), e({ id: ":g", state: "queued" })];
  expect(working(all, new Set([":d", ":f"])).map((x) => x.id)).toEqual([":a", ":b", ":c"]);
});

test("the queue: numbered by herdr-task's position, a blocked chain after its holder, scheduled last", () => {
  const all = [
    e({ id: ":T-13", position: 2 }), e({ id: ":T-12", position: 1 }),
    e({ id: ":T-15", position: 4, after: [":T-14"] }), e({ id: ":T-14", position: 3, after: [":T-1"] }),
    e({ id: ":T-16", state: "scheduled", startsAt: 9 }), e({ id: ":T-1", state: "running" }),
  ];
  const rows = queueRows(all, new Set([":T-1"]));
  expect(rows.map((r) => [r.entry.id, r.kind, r.n, r.words, r.urgent])).toEqual([
    [":T-12", "next", 1, "", false],
    [":T-13", "next", 2, "", false],
    [":T-14", "blocked", null, "after T-1, which waits on you", true],
    [":T-15", "blocked", null, "after T-14", true], // red as what holds it is
    [":T-16", "scheduled", null, "", false],
  ]);
  expect(queueWords(rows[1], rows, all, none, null, now)).toBe("after 1");
  expect(queueWords(rows[2], rows, all, none, null, now)).toBe("after T-1, which waits on you");
});

test("a task held by a queued one sits right after it, between the numbers", () => {
  const all = [e({ id: ":T-2", position: 1 }), e({ id: ":T-3", position: 2 }), e({ id: ":T-4", position: 3, after: [":T-2"] }),
    e({ id: ":T-5", state: "scheduled", startsAt: 1, after: ["vm:T-9"] }), e({ id: ":T-6", position: 4, after: [":T-5"] })];
  const rows = queueRows(all, none);
  expect(rows.map((r) => [r.entry.id, r.n])).toEqual([[":T-2", 1], [":T-4", null], [":T-3", 2], [":T-5", null], [":T-6", null]]);
  expect(rows[3].words).toBe("after vm:T-9");
});

test("two holders, one of them waiting, and a loop ends", () => {
  const rows = queueRows([e({ id: ":T-7", after: [":T-1", ":T-2"] }), e({ id: ":T-8", after: [":T-9"] }), e({ id: ":T-9", after: [":T-8"] })], new Set([":T-2"]));
  expect(rows.map((r) => r.entry.id).sort()).toEqual([":T-7", ":T-8", ":T-9"]);
  expect(rows.find((r) => r.entry.id === ":T-7").words).toBe("after T-1, T-2 · T-2 waits on you");
});

test("starts in: only when a slot is all it waits for and nothing running is past the usual", () => {
  const run = (minutes, more) => e({ state: "running", holds: true, startedAt: now - minutes * M, slots: 2, ...more });
  const first = e({ position: 1, slots: 2 });
  const at = (all, waiting = none, usual = 25 * M) => startsIn(first, all, waiting, usual, now);
  expect(at([run(11), run(5), first])).toBe("starts in ~14 m");
  expect(at([run(11), run(30), first])).toBe("");
  expect(at([run(11), first])).toBe(""); // a slot is free: it starts at once, no guess
  expect(at([run(11), run(5), first], none, null)).toBe("");
  const stuck = run(3);
  expect(at([run(11), stuck, first], new Set([stuck.id]))).toBe("starts in ~14 m");
  expect(at([run(11), run(5), run(2), first])).toBe(""); // over the limit: two must finish
  expect(startsIn({ ...first, held: "memory is full" }, [run(11), run(5)], none, 25 * M, now)).toBe("");
  expect(startsIn({ ...first, after: [":T-1"] }, [run(11), run(5)], none, 25 * M, now)).toBe("");
  const rows = queueRows([{ ...first, held: "vm-a's memory is 92% full" }], none);
  expect(queueWords(rows[0], rows, [], none, 25 * M, now)).toBe("vm-a's memory is 92% full");
});

test("done today, the header's slots and the waits line", () => {
  expect(doneToday([e({ id: ":a", doneToday: true, doneAt: 1 }), e({ id: ":b" }), e({ id: ":c", doneToday: true, doneAt: 2 })]).map((x) => x.id)).toEqual([":c", ":a"]);
  expect([slotWords({ running: 3, slots: 3 }), slotWords({ running: 1, slots: 1 }), slotWords({ running: 2, slots: null }), slotWords({ running: 0, slots: null }), slotWords(undefined)])
    .toEqual(["3 of 3 slots", "1 of 1 slot", "2 running", "", ""]);
  expect(waitsLine([now - 37 * M, now - 5 * M], now)).toEqual({ label: "2 wait on you", oldest: "oldest 37 m" });
  expect(waitsLine([0], now)).toEqual({ label: "1 waits on you", oldest: "" });
});

test("several lists: each keeps its order, merged by who waited longest, and \"after N\" stays in the list", () => {
  const all = [e({ id: ":A-5", list: ":a", position: 1, queuedAt: 10 }), e({ id: ":A-6", list: ":a", position: 2, queuedAt: 30 }), e({ id: ":B-7", list: ":b", position: 1, queuedAt: 20, held: "busy machine" })];
  const rows = queueRows(all, none);
  expect(rows.map((r) => [r.entry.id, r.n, queueWords(r, rows, all, none, null, now)])).toEqual([
    [":A-5", 1, ""], [":B-7", 2, "busy machine"], [":A-6", 3, "after 1"],
  ]);
});

test("a scheduled task is last even when it waits for a queued one", () => {
  const all = [e({ id: ":T-2", position: 1 }), e({ id: ":T-3", position: 2 }), e({ id: ":T-4", state: "scheduled", startsAt: 9, after: [":T-2"] })];
  expect(queueRows(all, none).map((r) => r.entry.id)).toEqual([":T-2", ":T-3", ":T-4"]);
});

test("a higher priority goes first across lists too (SF-42)", () => {
  const all = [e({ id: ":A-5", list: ":a", position: 1, queuedAt: 10 }), e({ id: ":B-7", list: ":b", position: 1, queuedAt: 20, priority: "high" })];
  expect(queueRows(all, none).map((r) => r.entry.id)).toEqual([":B-7", ":A-5"]);
});


// SF-87 (Tasks v5): the overview's rows, the strip's rings and the pinned Waits on you row.
import { ringSizes, ringOf, rowSlots, rowWords, overviewNext, shortLabels, waitsAge, prefixOf } from "./project-view.js";

test("ring box sizes follow the panel's inner width; the two smaller ranges use short labels", () => {
  expect(ringSizes(300)).toEqual({ row: 22, strip: 16, short: true });
  expect(ringSizes(328)).toEqual({ row: 22, strip: 16, short: true });
  expect(ringSizes(329)).toEqual({ row: 25, strip: 17, short: true });
  expect(ringSizes(365)).toEqual({ row: 25, strip: 17, short: true });
  expect(ringSizes(366)).toEqual({ row: 28, strip: 18, short: false });
  expect(ringSizes(478)).toEqual({ row: 28, strip: 18, short: false });
});

test("a ring shows slots taken of slots, in 5% steps, clamped; amber only when full with queued work", () => {
  expect(ringOf({ running: 2, slots: 3 })).toEqual({ step: 65, tone: "green", taken: 2, total: 3 });
  expect(ringOf({ running: 1, slots: 3 })).toEqual({ step: 35, tone: "green", taken: 1, total: 3 });
  expect(ringOf({ running: 2, slots: 2, full: true, waiting: 1 })).toEqual({ step: 100, tone: "amber", taken: 2, total: 2 });
  expect(ringOf({ running: 2, slots: 2 })).toEqual({ step: 100, tone: "green", taken: 2, total: 2 });
  // over the limit draws a full ring, never more
  expect(ringOf({ running: 5, slots: 2 }).step).toBe(100);
  // nothing taken: the track only
  expect(ringOf({ running: 0, slots: 2 })).toEqual({ step: 0, tone: "none", taken: 0, total: 2 });
  // a tiny share still shows, a near-full one is not drawn full
  expect(ringOf({ running: 1, slots: 40 }).step).toBe(5);
  expect(ringOf({ running: 39, slots: 40 }).step).toBe(95);
  // slots not known (or zero): the unknown mark, whatever runs
  expect(ringOf({ running: 2, slots: null })).toEqual({ step: 0, tone: "unknown", taken: 2, total: null });
  expect(ringOf({ running: 0, slots: 0 }).tone).toBe("unknown");
});

test("a row's slots: taken / total, or how many run when the slots are not known", () => {
  expect(rowSlots({ running: 2, slots: 3 })).toEqual({ count: "2 / 3", word: "slots" });
  expect(rowSlots({ running: 0, slots: 1 })).toEqual({ count: "0 / 1", word: "slot" });
  expect(rowSlots({ running: 2, slots: null })).toEqual({ count: "2", word: "running" });
});

test("a row's second line: what waits first, then the queue; two parts at most", () => {
  const b = (over) => ({ running: 0, slots: 3, waiting: 0, full: false, merging: 0, ready: 0, checks: 0, working: 0, waits: 0, next: 0, blocked: 0, scheduled: 0, ...over });
  const said = (x, o) => rowWords(x, o).map((p) => `${p.tone}:${p.text}`);
  expect(said(b({ running: 2, ready: 1, next: 1 }))).toEqual(["accent:1 to review", "dim:Next 1"]);
  expect(said(b({ running: 2, slots: 2, full: true, waiting: 1, next: 1 }))).toEqual(["amber:1 waiting for a slot"]);
  expect(said(b({ running: 1, blocked: 1 }), { answer: 1 })).toEqual(["accent:1 to answer", "dim:1 blocked"]);
  expect(said(b({ next: 1, scheduled: 1 }), { nextAt: "17:00" })).toEqual(["dim:Next at 17:00"]);
  expect(said(b({ running: 2 }))).toEqual(["dim:2 working"]);
  expect(said(b({ merging: 1, checks: 2 }))).toEqual(["dim:1 merging", "dim:2 in checks"]);
  expect(said(b({ ready: 2, next: 3, blocked: 1 }), { answer: 1 })).toEqual(["accent:2 to review", "accent:1 to answer"]);
  expect(said(b({ running: 1, next: 2 }), { stuck: 1 })).toEqual(["red:1 stuck", "dim:Next 2"]);
  expect(said(b({}))).toEqual([]);
});

test("the overview's last line: Next first, then blocked and done today", () => {
  const q = (over) => ({ id: Math.random(), state: "queued", after: [], ...over });
  expect(overviewNext([q(), q(), q({ state: "scheduled" }), q({ after: ["x"] }), { state: "done", doneToday: true }])).toBe("Next 3 · 1 blocked · 1 done today");
  expect(overviewNext([])).toBe("Next 0");
  expect(overviewNext([{ state: "done", doneToday: true }, { state: "done", doneToday: false }])).toBe("Next 0 · 1 done today");
});

test("short labels: a short name stays, a long one takes its task prefix or initials, each unique", () => {
  const items = [{ key: "p:sf", label: "Storefront", prefix: "SF" }, { key: "p:at", label: "Atlas", prefix: "AT" },
    { key: "p:st", label: "Studio", prefix: "ST" }, { key: "s:x", label: "Data pipeline", prefix: null }, { key: "s:y", label: "Data platform", prefix: null }];
  expect([...shortLabels(items, true).values()]).toEqual(["SF", "Atlas", "Studio", "DP", "DP2"]);
  expect([...shortLabels(items, false).values()]).toEqual(["Storefront", "Atlas", "Studio", "Data pipeline", "Data platform"]);
  expect(shortLabels([{ key: "a", label: "Monorepo", prefix: "TOOLONG" }], true).get("a")).toBe("Mono");
});

test("a project's prefix is the one most of its task ids carry", () => {
  expect(prefixOf([{ id: ":SF-1" }, { id: "vm:SF-2" }, { id: ":X-3" }])).toBe("SF");
  expect(prefixOf([])).toBeNull();
});

test("the Waits row's age gives way before the label and the count: oldest N, then N, then nothing", () => {
  const now = 100 * M;
  expect(waitsAge([now - 18 * M, now - 2 * M], 400, now)).toBe("oldest 18 m");
  expect(waitsAge([now - 18 * M], 60, now)).toBe("18 m");
  expect(waitsAge([now - 18 * M], 20, now)).toBe("");
  expect(waitsAge([0], 400, now)).toBe("");
  expect(waitsAge([], 400, now)).toBe("");
});
