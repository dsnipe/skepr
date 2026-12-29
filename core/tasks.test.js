import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { PRIORITIES, priorityOf, priorityBars, place, queueReason, reportOf, estimated, order, ago, autoPrefix, refOf, taskKey, matches, busyAgain, secondLine, leftOf, ORDER, STATUS, WORKING_AGAIN, GRACE_MS, ASK_WAIT_MS, ASKED, fromLine, autoWhere, inSpace, spaceOfTask, holdingItems, checksStuck, CHECKS_STUCK } from "./tasks.js";
import { kindOfNeeds, sectionOf, waitText } from "./waits.js";
import { REASONS, fit } from "./needs.js";

const NOW = 1_800_000_000_000;
const list = (tasks, more = {}) => ({ slug: "dev-x", prefix: "X", folder: "/f", machine: null, tasks, ...more });
const at = (task, live = [], loaded = true) => place(list([task]), task, { live, loaded, now: NOW });

describe("a task's status (as herdr-task's task_status)", () => {
  test("#1040: out of review rounds needs you at once, also after a conflict its agent was on", () => {
    const task = { id: 1, state: "running", started: NOW - 3600000, attention: "Conflicts with main", attention_at: NOW - 600000,
      progress: { text: "Merging main in", set: NOW - 300000 } };
    const idle = [{ address: "t1", status: "idle", since: NOW - 5000 }];
    expect(at(task, idle).section).toBe("working");
    const out = at({ ...task, review_out: NOW - 5000 }, idle);
    expect([out.section, out.needs, out.why]).toEqual(["needs", "review", "Out of review rounds"]);
    expect(at({ ...task, review_out: NOW - 5000 }, [{ ...idle[0], status: "working" }]).section).toBe("working");
  });
  test("a herdr-task ask is its own wait: a question, or a review when it wants a round", () => {
    const idle = [{ address: "t1", status: "idle" }];
    const base = { id: 1, state: "running", started: NOW - 3600000 };
    const person = at({ ...base, ask: { text: "Keep the old endpoint?", to: "person", at: NOW - 1000 } }, idle);
    expect([person.section, person.needs, person.why]).toEqual(["needs", "question", "Keep the old endpoint?"]);
    const round = at({ ...base, ask: { text: "One Major left", to: "person", want: "review-more", at: NOW - 1000 } }, idle);
    expect(round.needs).toBe("review");
  });
  test("an ask to the Assistant waits quietly for 10 minutes, then it waits on you", () => {
    const idle = [{ address: "t1", status: "idle" }];
    const task = (ago) => ({ id: 1, state: "running", started: NOW - 3600000, ask: { text: "Which branch?", to: "assistant", at: NOW - ago } });
    const young = at(task(ASK_WAIT_MS - 1000), idle);
    expect([young.section, young.why, young.needs]).toEqual(["working", ASKED, null]);
    const old = at(task(ASK_WAIT_MS + 1000), idle);
    expect([old.section, old.needs, old.why]).toEqual(["needs", "question", "Which branch?"]);
  });
  test("an ask to the Assistant for one more review round waits on you at once (SF-75)", () => {
    const idle = [{ address: "t1", status: "idle" }];
    const task = { id: 1, state: "running", started: NOW - 3600000, ask: { text: "One Major left", to: "assistant", want: "review-more", at: NOW - 1000 } };
    const round = at(task, idle);
    expect([round.section, round.needs, round.why]).toEqual(["needs", "review", "One Major left"]);
    // once a round is added the ask is gone
    expect(at({ ...task, ask: undefined }, idle).needs).not.toBe("review");
  });
  test("todo, queued and done come from the record", () => {
    for (const s of ["todo", "queued", "done"]) expect(at({ id: 1, state: s }).section).toBe(s);
  });
  test("an agent asking makes it need you, with herdr-task's words when it has them", () => {
    expect(at({ id: 1, state: "running" }, [{ address: "t1", status: "blocked" }])).toMatchObject({ section: "needs", needs: "asks", why: REASONS.question });
    expect(at({ id: 1, state: "running", waits: "Pick a colour" }, [{ address: "t1", status: "blocked" }]).why).toBe("Pick a colour");
  });
  test("Claude Code's folder-trust dialog needs you, not Working (#755)", () => {
    const fresh = [{ address: "t1", status: null }];
    expect(at({ id: 1, state: "running", started: NOW - 10_000 }, fresh).section).toBe("working");
    expect(at({ id: 1, state: "running", started: NOW - 10_000, trust_ask: "t1" }, fresh)).toMatchObject({ section: "needs", needs: "asks", why: REASONS.trust });
    // Answered: it reports a status, and the old mark is no ask.
    expect(at({ id: 1, state: "running", started: NOW - 10_000, trust_ask: "t1" }, [{ address: "t1", status: "working" }]).section).toBe("working");
  });
  test("working while its agent works, or while just started", () => {
    expect(at({ id: 1, state: "running" }, [{ address: "t1", status: "working" }]).section).toBe("working");
    expect(at({ id: 1, state: "running", started: NOW - 10_000 }).section).toBe("working");
  });
  test("an idle live agent waits for a reply; no agent at all has stopped", () => {
    expect(at({ id: 1, state: "running", started: NOW - 600_000 }, [{ address: "t1", status: "idle" }])).toMatchObject({ section: "needs", needs: "reply" });
    expect(at({ id: 1, state: "running", started: NOW - 600_000 })).toMatchObject({ section: "needs", needs: "stopped" });
  });
  test("an idle agent on its own background work is working; asking still needs you (SHEP-53)", () => {
    const idle = [{ address: "t1", status: "idle" }];
    expect(at({ id: 1, state: "running", started: NOW - 600_000, own_work: true }, idle)).toMatchObject({ section: "working", needs: null });
    expect(at({ id: 1, state: "running", started: NOW - 600_000, own_work: true }, [{ address: "t1", status: "blocked" }])).toMatchObject({ section: "needs", needs: "asks" });
    expect(at({ id: 1, state: "running", started: NOW - 600_000, own_work: true })).toMatchObject({ section: "needs", needs: "stopped" });
  });
  test("a machine still loading gives no verdict", () => {
    expect(at({ id: 1, state: "running", started: NOW - 600_000 }, [], false).section).toBe("working");
  });
  test("ready; merging once asked or by itself is Working (SHEP-175)", () => {
    expect(at({ id: 1, state: "ready" }).section).toBe("ready");
    // #802: in GitHub's merge queue, Working (never done) until GitHub merged it; #743: waiting calmly for an approval.
    expect(at({ id: 1, state: "ready", merge_queued: NOW, pr: { number: 3 } })).toMatchObject({ section: "working", why: "In GitHub's merge queue" });
    expect(at({ id: 1, state: "ready", auto_merge: "checks", pr: { number: 3, needs_approval: true } })).toMatchObject({ section: "working", why: "Merges once it's approved" });
    expect(at({ id: 1, state: "ready", merge_requested: true }, [{ address: "t1", status: "working" }])).toMatchObject({ section: "working", why: "Merging" });
    expect(at({ id: 1, state: "ready", auto_merge: true, pr: { number: 3 } })).toMatchObject({ section: "working", why: "Merges once its checks pass" });
  });
  test("a pull request whose checks still run is Working, then Ready (SHEP-175)", () => {
    const idle = [{ address: "t1", status: "idle", since: NOW - 600_000 }];
    expect(at({ id: 1, state: "ready", pr: { number: 3, wait: "Checks running" } }, idle)).toMatchObject({ section: "working", needs: null, why: "Checks running" });
    expect(at({ id: 1, state: "ready", pr: { number: 3 } }, idle).section).toBe("ready");
    // A failing check found a moment ago: back to its agent, Working, never Ready first.
    const failing = { id: 1, state: "ready", attention: "Checks failing: check.", attention_at: NOW - 5000, pr: { number: 3, wait: "Back to its agent to fix" } };
    expect(at(failing, idle)).toMatchObject({ section: "working", why: "Back to its agent to fix" });
  });
  test("attention and provider retries", () => {
    expect(at({ id: 1, state: "running", attention: "Checks failed" })).toMatchObject({ section: "needs", why: "Checks failed" });
    const retry = { address: "t1", reason: "Provider overloaded", due: NOW + 90_000 };
    expect(at({ id: 1, state: "running", retry }, [{ address: "t1", status: "idle" }])).toMatchObject({ section: "working", why: "Provider overloaded · Retry in 2m" });
    // one due already (held for the person's words) is never "in 1m"
    expect(at({ id: 1, state: "running", retry: { ...retry, due: NOW - 60_000 } }, [{ address: "t1", status: "idle" }])).toMatchObject({ why: "Provider overloaded · Retrying" });
    expect(at({ id: 1, state: "running", retry: { ...retry, over: true } }, [{ address: "t1", status: "idle" }])).toMatchObject({ section: "needs", needs: "provider" });
  });
});

test("why a queued task waits", () => {
  const l = list([{ id: 1, state: "running" }, { id: 2, state: "queued", after: [1] }, { id: 3, state: "queued" }], { config: { max_running: 1 } });
  expect(queueReason(l, l.tasks[1], 1)).toBe("after X-1");
  expect(queueReason(l, l.tasks[2], 1)).toBe("full · next");
  expect(queueReason(l, { id: 4, state: "queued", held: "vm-a's memory is 92% full" }, 0)).toBe("Waits: vm-a's memory is 92% full");
  expect(queueReason(l, { id: 4, state: "queued" }, 0)).toBe("Starts soon");
});

// SF-59: a slot wait says how many queued for a slot go first: not those held by another task
test("a full list's queued task says how many are ahead of it", () => {
  const q = (id, position, more = {}) => ({ id, state: "queued", position, ...more });
  const l = list([{ id: 1, state: "running" }, q(2, 1, { after: [1] }), q(3, 2), q(4, 3), q(5, 4, { after_ext: [{ ref: "Y-1", state: "todo" }] }), q(6, 5), q(7, 0, { archived: 1 })], { config: { max_running: 1 } });
  const says = (i) => queueReason(l, l.tasks[i], 1);
  expect([says(2), says(3), says(5)]).toEqual(["full · next", "full · 1 ahead", "full · 2 ahead"]);
  // no position written yet (an older herdr-task): as they joined the queue
  const old = list([{ id: 1, state: "running" }, { id: 2, state: "queued", queued_at: 20 }, { id: 3, state: "queued", queued_at: 10 }], { config: { max_running: 1 } });
  expect([queueReason(old, old.tasks[1], 1), queueReason(old, old.tasks[2], 1)]).toEqual(["full · 1 ahead", "full · next"]);
});

test("what the agent last said, with minutes from its very first estimate", () => {
  const task = (progress) => ({ id: 1, state: "running", progress });
  expect(reportOf(task({ text: "Starting", done: 0, left: 600_000, at: NOW }), "working", null, NOW)).toEqual({ text: "Starting", done: 0, left: 10, paused: false });
  expect(reportOf(task({ text: "Writing tests", done: 40, left: 600_000, at: NOW }), "working", null, NOW).left).toBe(10);
  expect(reportOf(task({ text: "Writing tests", done: 40, at: NOW }), "working", null, NOW).left).toBeNull();
  expect(reportOf(task({ text: "x" }), "ready", null, NOW)).toBeNull();
  expect(reportOf(task(null), "working", { pct: 30, msg: "own words" }, NOW)).toMatchObject({ text: "own words", done: 30 });
  expect(estimated({ left: 1 })).toBe(true);
  expect(estimated({ done: 50 })).toBe(false);
});

test("order, words and keys", () => {
  const rows = [{ task: { id: 2, done_at: 5 } }, { task: { id: 1, done_at: 9 } }];
  expect([...rows].sort(order("done")).map((r) => r.task.id)).toEqual([1, 2]);
  expect([...rows].sort(order("todo")).map((r) => r.task.id)).toEqual([1, 2]);
  expect(ago(NOW - 3 * 60_000, true, NOW)).toBe("3m ago");
  expect(ago(NOW, true, NOW)).toBe("just now");
  expect(autoPrefix("/x/herdr-app-ttt")).toBe("HAT");
  expect(autoPrefix("/x/skepr")).toBe("SKEP");
  expect(refOf({ prefix: "SHEP" }, { id: 7 })).toBe("SHEP-7");
  expect(taskKey({ machine: null, folder: "/f" }, { id: 7 })).toBe(":/f#7");
  expect(matches("ship web", "SHEP-7", "Ship the Web client")).toBe(true);
  expect(fit("one two three four five six seven eight nine ten eleven")).toBe("one two three four five six seven eight…");
});

// The same cases herdr-task's busy_again() passes (test/test_herdr_task.py).
const back = JSON.parse(readFileSync(new URL("./back-to-work.cases.json", import.meta.url), "utf8"));

describe("a Ready task back at work (as herdr-task's busy_again)", () => {
  for (const c of back.cases) test(c.name, () => expect(busyAgain(c.task, c.live, back.now)).toBe(c.expect));
  test("#1082: a turn nobody asked for (herdr-task's unasked_turn) keeps it Ready", () => {
    const task = { state: "ready", ready_at: back.now - 60000, ready_turns: { t1: 5 }, unasked_turn: true };
    const live = [{ address: "t1", status: "working", turn: 5, role: "worker" }];
    expect(busyAgain(task, live, back.now)).toBe(false);
    expect(busyAgain({ ...task, unasked_turn: undefined }, live, back.now)).toBe(true);
    expect(place(list([{ id: 7, ...task }]), { id: 7, ...task }, { live, now: back.now }).section).toBe("ready");
  });
  test("it shows Working, saying so, with no Ready line", () => {
    const task = { id: 7, state: "ready", ready_at: back.now - 600_000, ready_turns: { t1: 5 } };
    const p = place(list([task]), task, { live: [{ address: "t1", status: "working", turn: 5 }], now: back.now });
    expect(p).toMatchObject({ section: "working", why: WORKING_AGAIN });
    expect(secondLine(p, null, null, back.now)).toBe(WORKING_AGAIN);
  });
  test("Working, not Working again, while it ends the turn it said ready in; Ready once idle (SHEP-148)", () => {
    const task = { id: 7, state: "ready", ready_at: back.now - 5_000, ready_turns: { t1: 5 } };
    expect(place(list([task]), task, { live: [{ address: "t1", status: "working", turn: 4 }], now: back.now })).toMatchObject({ section: "working", why: null });
    expect(place(list([task]), task, { live: [{ address: "t1", status: "idle", turn: 5 }], now: back.now }).section).toBe("ready");
  });
  test("asking the person while back at work needs them", () => {
    const task = { id: 7, state: "ready", ready_at: back.now - 600_000, ready_turns: { t1: 5 } };
    expect(place(list([task]), task, { live: [{ address: "t1", status: "blocked", turn: 5 }], now: back.now }).section).toBe("needs");
  });
});

// A task with a problem (failing checks) its agent is on: Working; nobody on it: Needs you (SHEP-8). The same
// cases herdr-task's task_status() passes (test/test_herdr_task.py).
const onIt = JSON.parse(readFileSync(new URL("./on-it.cases.json", import.meta.url), "utf8"));
const grace = JSON.parse(readFileSync(new URL("./grace.cases.json", import.meta.url), "utf8"));

describe("a problem someone is on (as herdr-task's on_it)", () => {
  for (const c of onIt.cases) test(c.name, () => {
    const task = { id: 7, ...c.task };
    const p = place(list([task]), task, { live: c.live, now: onIt.now });
    const why = c.expect.why === "QUESTION" ? REASONS.question : c.expect.why;
    expect({ section: p.section, needs: p.needs, why: p.why }).toEqual({ section: c.expect.status, needs: c.expect.needs, why });
  });
});

// SHEP-133: a short grace before Needs you (core/grace.cases.json, which herdr-task's tests read too).
describe("a short grace before Needs you (as herdr-task's GRACE_MS)", () => {
  for (const c of grace.cases) test(c.name, () => {
    const task = { id: 7, ...c.task };
    const p = place(list([task]), task, { live: c.live, now: grace.now });
    expect({ section: p.section, needs: p.needs }).toEqual({ section: c.expect.status, needs: c.expect.needs });
    if (c.expect.settles) expect(p.settles).toBe(c.expect.settles);
    else expect(p.settles).toBeUndefined();
  });
  test("the grace is the same on both sides", () => {
    expect(GRACE_MS).toBe(20000);
    expect(readFileSync(new URL("../mods/tasks/bin/herdr_task/agents.py", import.meta.url), "utf8")).toContain("GRACE_MS = 20_000");
  });
});

// SHEP-38: a task that starts by itself at a time (herdr-task --at / --in) is Scheduled: its row says when ("Starts
// Today 18:00"), its time until then under its mark ("6h"), the next to start first.
test("a scheduled task says when it starts", () => {
  const now = new Date(2026, 10, 5, 12, 0).getTime(); // a Thursday, noon
  const at = (d, h, m = 0) => new Date(2026, 10, d, h, m).getTime();
  const list = { prefix: "HAT", folder: "/f", tasks: [] };
  const p = (ms) => place(list, { id: 1, state: "scheduled", scheduled_for: ms, agents: [] }, { now });
  expect(p(at(5, 18)).section).toBe("scheduled");
  expect(secondLine(p(at(5, 18)), null, null, now)).toBe("Starts Today 18:00");
  expect(secondLine(p(at(6, 9)), null, null, now)).toBe("Starts Tomorrow 9:00");
  expect(secondLine(p(at(9, 8, 15)), null, null, now)).toBe("Starts Mon 8:15");
  expect(secondLine(p(at(25, 9)), null, null, now)).toBe("Starts Nov 25 9:00");
  expect(secondLine(p(at(5, 11)), null, null, now)).toBe("Starts now");
  expect([at(5, 12, 45), at(5, 18), at(7, 12)].map((ms) => leftOf(p(ms), null, now))).toEqual(["45m", "6h", "2d"]);
  const rows = [p(at(7, 9)), p(at(5, 18))];
  expect(rows.sort(order("scheduled")).map((r) => r.task.scheduled_for)).toEqual([at(5, 18), at(7, 9)]);
  expect(ORDER.indexOf("scheduled")).toBe(ORDER.indexOf("queued") + 1);
  expect(STATUS.scheduled).toBe("Scheduled");
});

describe("an automation's row (SHEP-43)", () => {
  test("says its machine and space whatever the grouping, its machine only with more than one", () => {
    expect(autoWhere("vm-b", "skepr", true)).toBe("vm-b · skepr");
    expect(autoWhere("This computer", "Home", true)).toBe("This computer · Home");
    expect(autoWhere("This computer", "Home", false)).toBe("Home");
    expect(autoWhere(null, null, true)).toBe(null);
  });
  test("one set off from another folder says by what and where", () => {
    expect(fromLine(["merged"], "vm-b · skepr")).toBe("On merges in vm-b · skepr");
    expect(fromLine(["ready", "merged"], "x")).toBe("On ready tasks or merges in x");
    expect(fromLine(["added", "ready", "merged"], "x")).toBe("On task events in x");
    expect(fromLine([], "x")).toBe("On task events in x");
  });
});

// SHEP-54: a worker's own helper agent (its reviewer, an hc child) is never one of its agents: at work or asking, its
// quiet worker is Working; once over, it counts not
test("place: a worker's helper keeps it Working, never Needs you", () => {
  const list = { slug: "x", folder: "/x", prefix: "X", tasks: [] };
  const task = { id: 1, state: "running", started: 1, agents: [{ address: "t1", at: 1 }] };
  const live = [{ address: "t1", status: "idle", role: "worker" }];
  expect(place(list, task, { live, helpers: [{ address: "t2", status: "working" }] }).section).toBe("working");
  expect(place(list, task, { live, helpers: [{ address: "t2", status: "blocked" }] }).section).toBe("working");
  expect(place(list, task, { live, helpers: [{ address: "t2", status: "idle" }] }).section).toBe("needs");
  // no worker left: its helper alone keeps nothing going
  expect(place(list, task, { live: [], helpers: [{ address: "t2", status: "working" }] }).section).toBe("needs");
});

describe("This space (inSpace)", () => {
  const sp = { id: "sp3", machine: null, folder: "/work/shop" };
  test("its list's folder, on its machine", () => {
    expect(inSpace(sp, { machine: null, folder: "/work/shop" })).toBe(true);
    expect(inSpace(sp, { machine: "vm", folder: "/work/shop" })).toBe(false);
    expect(inSpace(sp, { machine: null, folder: "/work/other" })).toBe(false);
  });
  test("started for the space, wherever its list is (a bare id or one read from a machine)", () => {
    expect(inSpace(sp, { machine: null, folder: "/work/other", space: "sp3" })).toBe(true);
    expect(inSpace({ ...sp, machine: "vm", id: "vm/sp3" }, { machine: "vm", folder: "/x", space: "sp3" })).toBe(true);
    expect(inSpace({ ...sp, machine: "vm" }, { machine: "vm", folder: "/x", space: "vm/sp3" })).toBe(true);
    expect(inSpace(sp, { machine: null, folder: "/x", space: "sp4" })).toBe(false);
  });
  test("two spaces of one folder: a task of one isn't the other's; a closed space's goes by its folder", () => {
    const other = { id: "sp4", machine: null, folder: "/work/shop" }, all = [sp, other];
    const task = { machine: null, folder: "/work/shop", space: "sp4" };
    expect([inSpace(sp, task, all), inSpace(other, task, all)]).toEqual([false, true]);
    expect(inSpace(sp, { ...task, space: "sp9" }, all)).toBe(true);
    expect(inSpace(sp, { ...task, space: null }, all)).toBe(true);
  });
  test("spaceOfTask: its own space, even with its folder renamed since; else the folder's first; else none", () => {
    const renamed = { id: "sp5", machine: null, folder: "/work/old-name" }, second = { id: "sp4", machine: null, folder: "/work/shop" };
    const all = [renamed, sp, second, { id: "vm/sp5", machine: "vm", folder: "/work/shop" }];
    const of = (more) => spaceOfTask(all, { machine: null, folder: "/work/shop", ...more })?.id ?? null;
    expect([of({ space: "sp5" }), of({ space: "sp4" }), of({ space: "sp9" }), of({}), of({ machine: "vm", space: "sp5" }), of({ folder: "/work/new-name" })])
      .toEqual(["sp5", "sp4", "sp3", "sp3", "vm/sp5", null]);
  });
  test("no space: nothing is in it", () => {
    expect(inSpace(null, { machine: null, folder: "/work/shop" })).toBe(false);
  });
});

describe("Needs-you items the task's own status has moved past (SHEP-195)", () => {
  // The task as its list says it now, keyed as the Tasks panel keys items.
  const truthOf = (...ps) => new Map(ps.map((p) => [`${p.list.machine ?? ""}:${p.list.folder}:${refOf(p.list, p.task)}`, p]));
  const item = (kind, extra = {}) => ({ kind, machine: null, folder: "/f", ref: "X-3", ...extra });
  test("a check or waiting item for a task now Done is dropped; its row shows Done", () => {
    const done = at({ id: 3, state: "done", attention: "CI failed", title: "T" });
    const truth = truthOf(done);
    expect(holdingItems([item("check"), item("waiting")], truth)).toEqual([]);
    expect(done.section).toBe("done");
  });
  test("an item for a task still needing the person stays", () => {
    const stuck = at({ id: 3, state: "running", attention: "CI failed" });
    expect(holdingItems([item("check")], truthOf(stuck))).toHaveLength(1);
  });
  test("an item whose task no list has (another machine not loaded) stays, as do asks and provider items", () => {
    const done = at({ id: 3, state: "done" });
    const items = [item("check", { ref: "X-9" }), item("blocked", { terminal: "t1" }), item("provider")];
    expect(holdingItems(items, truthOf(done))).toHaveLength(3);
  });
});

test("what the planner board asks needs the person, whatever the state, under a question's card (SF-66)", () => {
  const ask = { kind: "accept", text: "Accept from the planner? M-1 was moved on the board." };
  const task = { id: 1, state: "ready", ready_at: NOW, planner: { ask } };
  for (const state of ["todo", "queued", "ready", "done"]) expect(at({ ...task, state })).toMatchObject({ section: "needs", needs: "board", why: ask.text });
  expect(at({ ...task, state: "running" }, [{ address: "t1", status: "blocked" }]).needs).toBe("asks");
  // answered: nothing is asked any more
  expect(at({ ...task, planner: { ask: { ...ask, answer: "keep" } } }).section).toBe("ready");
});

// SF-42: the mark a row shows. Urgent is its own (a red square); the others are bars; no priority, no mark.
test("priority marks", () => {
  expect(PRIORITIES).toEqual(["urgent", "high", "medium", "low"]);
  for (const p of PRIORITIES) expect(priorityOf(p)).toBe(p);
  for (const p of [undefined, null, "", "none", "critical"]) expect(priorityOf(p)).toBeNull();
  expect([priorityBars("high"), priorityBars("medium"), priorityBars("low")]).toEqual([3, 2, 1]);
});

test("the planner link's note needs the person, over a working agent, never over a question's card (SF-43)", () => {
  const task = { id: 1, state: "running", started: NOW - 3600000, plan_note: { text: "MKT-1 was moved to Done by hand", at: NOW } };
  expect(at(task, [{ address: "t1", status: "working" }])).toMatchObject({ section: "needs", needs: "planner", why: "MKT-1 was moved to Done by hand" });
  expect(at(task, [{ address: "t1", status: "blocked" }]).needs).toBe("asks");
  // a task not started: the issue moved by hand is the person's to see
  expect(at({ ...task, state: "todo" })).toMatchObject({ section: "needs", needs: "planner" });
  // ready wins, the note shown as its line
  const ready = at({ ...task, state: "ready", ready_at: NOW }, []);
  expect(ready.section).toBe("ready");
  expect(secondLine(ready, null, null, NOW)).toBe("MKT-1 was moved to Done by hand");
  expect(at({ ...task, state: "done" }).section).toBe("done");
});

describe("checks queued on GitHub that don't start (SF-71)", () => {
  const WORDS = "Checks not starting on GitHub: lint, test queued for 25 min (runner namespace-profile-default).";
  const task = { id: 1, state: "ready", attention: WORDS, attention_at: NOW - 60_000,
    pr: { number: 386, url: "https://github.com/o/r/pull/386", wait: "Checks not starting" } };
  test("the row says the short words and waits on the person, under Stuck", () => {
    const p = at(task, [{ address: "t1", status: "idle" }]);
    expect([p.section, p.needs, p.why]).toEqual(["needs", "attention", CHECKS_STUCK]);
    const kind = kindOfNeeds(p.needs, p.why);
    expect([sectionOf(kind), waitText(kind, NOW - 25 * 60000, NOW)]).toEqual(["stuck", "checks · 25 m"]);
  });
  test("its detail and checks page", () => {
    expect(checksStuck(task)).toEqual({ detail: "lint, test queued for 25 min (runner namespace-profile-default).", url: "https://github.com/o/r/pull/386/checks", ready: true });
  });
  test("only a Ready one can still be accepted", () => {
    expect(checksStuck({ ...task, state: "running" }).ready).toBe(false);
  });
  test("nothing for other problems, nor with no pull request's address", () => {
    expect(checksStuck({ attention: "Checks failing: test.", pr: task.pr })).toBe(null);
    expect(checksStuck({})).toBe(null);
    expect(checksStuck({ attention: WORDS }).url).toBe(null);
  });
  test("still Working for the grace, saying the short words", () => {
    expect(at({ ...task, attention_at: NOW - 5000 }, [{ address: "t1", status: "idle" }])).toMatchObject({ section: "working", why: "Checks not starting" });
  });
});

test("a list's filter reads the words typed once, not once a row", () => {
  const split = String.prototype.split;
  let n = 0;
  String.prototype.split = function (...args) { if (String(this) === "shop page") n++; return split.apply(this, args); };
  try {
    for (let i = 0; i < 100; i++) expect(matches("Shop page", "shop", `page ${i}`)).toBe(true);
  } finally { String.prototype.split = split; }
  expect(n).toBe(1);
  expect(matches("docs", "shop page")).toBe(false);
  expect(matches("", "shop page")).toBe(true);
});
