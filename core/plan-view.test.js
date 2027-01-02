import { describe, expect, test } from "bun:test";
import { goalsShow, goalWords } from "./tasks.js";
import { planRows, goalsOf, goalCountWords, startEnd, progressWords, doneWords, weekStart, openWords, boardUrl, linkHealth, dayWords, mappingOf, sendWords, readWords, readLines, picksOf, byWords, foundIssues, pickedWords, sinceWords, STALE_MS } from "./plan-view.js";

const task = (id, more = {}) => ({ id, title: `task ${id}`, state: "todo", ...more });
const linked = (key, more = {}) => ({ planner: { issue: 1, key, url: `https://p/x/issue/${key}`, ...more } });
const shop = (tasks) => ({ machine: null, folder: "/r/shop", name: "shop", prefix: "SF", tasks });
const other = (tasks) => ({ machine: null, folder: "/r/other", name: "other", prefix: "OT", tasks });
const view = (more = {}) => ({ configured: true, here: "", root: "https://p", health: { ok: true, last_sync: 1000 }, outbox: 0,
  projects: [{ project: "MKT", name: "Marketing", folder: "/r/shop", machine: "", board: "https://p/x/MKT" }],
  goals: [], issues: {}, ...more });
const bucket = (e) => `s:${e.name}`;
const plan = (lists, v = view(), scope = "", more = {}) => planRows({ lists, view: v, bucket, scope, ...more });
const labels = (rows) => rows.map((r) => r.label);
// Monday 14 Dec 2026, noon, local
const NOW = new Date(2026, 11, 14, 12).getTime();

describe("planRows", () => {
  test("From the plan: linked To do and Scheduled, by priority, due date and id; nothing that runs", () => {
    const lists = [shop([task(1, { ...linked("MKT-1"), priority: "medium" }), task(2, { ...linked("MKT-2"), priority: "urgent" }),
      task(3, { ...linked("MKT-3"), priority: "medium" }), task(4, { ...linked("MKT-4"), state: "scheduled" }),
      task(5, { ...linked("MKT-5"), state: "done" }), task(6, { ...linked("MKT-6"), archived: 1 }),
      task(7, { ...linked("MKT-7"), state: "queued" }), task(8, { ...linked("MKT-8"), state: "running" }), task(9, { ...linked("MKT-9"), state: "ready" })])];
    const v = view({ issues: { ":/r/shop:SF-3": { due: "2026-12-20", after: [] } } });
    expect(labels(plan(lists, v).rows.plan)).toEqual(["MKT-2", "MKT-3", "MKT-1", "MKT-4"]);
  });

  test("Only here: not linked, mirrored with Add to plan, unmirrored without", () => {
    const lists = [shop([task(4), task(5, { state: "running" }), task(6, { planner: { project: "MKT", pending: true } })]), other([task(1)])];
    const { rows } = plan(lists);
    expect(rows.here.map((r) => [r.label, r.add, r.pending])).toEqual([["OT-1", false, false], ["SF-4", true, false], ["SF-6", true, true]]);
    expect([rows.plan, rows.later]).toEqual([[], []]);
  });

  test("with no planner: every To do in one list, by priority", () => {
    const lists = [shop([task(1), task(2, { priority: "high" }), task(3, { state: "running" })]), other([task(1, { priority: "urgent" })])];
    const { rows, groups } = plan(lists, { configured: false });
    expect(labels(rows.later)).toEqual(["OT-1", "SF-2", "SF-1"]);
    expect(rows.later.some((r) => r.add)).toBe(false);
    expect([rows.plan, rows.here, groups]).toEqual([[], [], null]);
  });

  test("after: the plan's blockers and --after, by issue key; a finished linked one is gone", () => {
    const lists = [shop([task(1, linked("MKT-1")), task(2, { ...linked("MKT-2"), after: [1] }), task(3, linked("MKT-3")),
      task(4, { ...linked("MKT-4"), state: "done" })])];
    const v = view({ issues: { ":/r/shop:SF-3": { due: null, after: ["MKT-4", "OPS-9"] } } });
    const by = Object.fromEntries(plan(lists, v).rows.plan.map((r) => [r.label, r.after]));
    expect(by).toEqual({ "MKT-1": [], "MKT-2": ["MKT-1"], "MKT-3": ["OPS-9"] });
  });

  test("a colleague's delegation is said", () => {
    expect(plan([shop([task(1, linked("MKT-1", { delegated: true, colleague: true }))])]).rows.plan[0].colleague).toBe(true);
  });

  test("the scope narrows rows and progress to one project", () => {
    const lists = [shop([task(1, linked("MKT-1"))]), other([task(1, linked("OPS-1"))])];
    expect(labels(plan(lists, view(), "s:other").rows.plan)).toEqual(["OPS-1"]);
    expect(plan(lists, view(), "s:other").progress.map((p) => p.key)).toEqual(["s:other"]);
  });

  test("another machine's folder, and the link on another machine", () => {
    const v = view({ here: "mini", projects: [{ project: "MKT", folder: "~/dev/shop", machine: "vm" }, { project: "OPS", folder: "/r/ops", machine: "" }] });
    expect(mappingOf(v, { machine: "vm", folder: "/srv/dev/shop" })?.project).toBe("MKT");
    expect(mappingOf(v, { machine: null, folder: "/srv/dev/shop" })).toBeNull();
    expect(mappingOf(v, { machine: "hub", folder: "/r/ops" }, "hub")?.project).toBe("OPS");
  });
});

describe("Start or Queue", () => {
  const none = { configured: false };
  const ends = (tasks, waits, v = none) => {
    const { rows } = plan([shop(tasks)], v, "", { waits });
    return Object.fromEntries(Object.values(rows).flat().map((r) => [r.label, startEnd(r)]));
  };

  test("start_waits says which: null would run now", () => {
    const waits = { ":/r/shop#1": null, ":/r/shop#2": "after SF-48", ":/r/shop#3": "3 tasks are running (3 at once)", ":/r/shop#4": "vm-a's memory is 92% full" };
    expect(ends([task(1), task(2), task(3), task(4)], waits)).toEqual({
      "SF-1": { words: "", button: "Start" }, "SF-2": { words: "after SF-48", button: "Queue" },
      "SF-3": { words: "full", button: "Queue" }, "SF-4": { words: "vm-a's memory is 92% full", button: "Queue" } });
  });

  test("a full list says how many queued tasks are ahead; one held by another task is not", () => {
    const waits = { ":/r/shop#1": "1 task is running (1 at once)" };
    expect(ends([task(1), task(2, { state: "queued" }), task(3, { state: "queued" }), task(4, { state: "queued", after: [2] })], waits)["SF-1"])
      .toEqual({ words: "full · 2 ahead", button: "Queue" });
  });

  test("an open --after queues, with the issue's key, also before start_waits is read", () => {
    const tasks = [task(1, linked("MKT-1")), task(2, { ...linked("MKT-2"), after: [1] })];
    expect(ends(tasks, null, view())["MKT-2"]).toEqual({ words: "after MKT-1", button: "Queue" });
    expect(ends(tasks, { ":/r/shop#2": "after SF-1" }, view())["MKT-2"]).toEqual({ words: "after MKT-1", button: "Queue" });
    // herdr-task says it would run now: the list's file was behind
    expect(ends(tasks, { ":/r/shop#2": null }, view())["MKT-2"]).toEqual({ words: "after MKT-1", button: "Start" });
  });

  test("the planner's own blocker takes the button; one it can't check names it and keeps Start", () => {
    const tasks = [task(1, linked("MKT-1")), task(2, linked("MKT-2"))];
    const v = view({ issues: { ":/r/shop:SF-1": { after: ["OPS-1"], unsure: [] }, ":/r/shop:SF-2": { after: [], unsure: ["WEB-7"] } } });
    expect(ends(tasks, {}, v)).toEqual({ "MKT-1": { words: "after OPS-1", button: null }, "MKT-2": { words: "after WEB-7", button: "Start" } });
  });

  test("a Scheduled row has no button", () => {
    expect(ends([task(1, { state: "scheduled" })], {})["SF-1"]).toEqual({ words: "", button: null });
  });
});

describe("progress", () => {
  const since = new Date(2026, 11, 14).getTime(); // that Monday, 00:00

  test("the week starts Monday 00:00 local, from any day of it", () => {
    expect(weekStart(NOW)).toBe(since);
    expect(weekStart(new Date(2026, 11, 20, 23, 59).getTime())).toBe(since);
    expect(weekStart(since)).toBe(since);
  });

  test("done this week of what there is; accepted Sunday 23:59 is last week's", () => {
    const done = (id, at, more = {}) => task(id, { state: "done", done_at: at, ...more });
    const tasks = [done(1, since), done(2, NOW, { archived: 1 }), done(3, since - 60000), task(4, { state: "running" }), task(5, { state: "ready" }),
      task(6, { state: "queued" }), task(7), task(8, { state: "scheduled" }), task(9, { archived: 1 })];
    const [p] = plan([shop(tasks)], view(), "", { now: NOW }).progress;
    expect(p).toEqual({ key: "s:shop", done: 2, working: 2, queued: 1, later: 2, total: 7 });
    expect(doneWords(p)).toBe("2 done of 7");
    expect(progressWords(p)).toBe("2 done · 2 working · 1 queued · 2 later");
  });

  test("a project with nothing this week and nothing open is left out; one with only last week's too", () => {
    const lists = [shop([task(1, { state: "done", done_at: since - 1 })]), other([task(1)])];
    expect(plan(lists, view(), "", { now: NOW }).progress.map((p) => p.key)).toEqual(["s:other"]);
    expect(progressWords(plan(lists, view(), "", { now: NOW }).progress[0])).toBe("1 later");
  });
});

test("boardUrl: the scope's project, the front page for all of several", () => {
  const lists = [shop([]), other([])];
  expect(boardUrl(view(), "", lists, bucket)).toBe("https://p/x/MKT");
  expect(boardUrl(view(), "s:shop", lists, bucket)).toBe("https://p/x/MKT");
  expect(boardUrl(view(), "s:other", lists, bucket)).toBeNull();
  expect(boardUrl(view({ projects: [{ folder: "/a" }, { folder: "/b" }] }), "", lists, bucket)).toBe("https://p");
  expect(boardUrl({ configured: false }, "", lists, bucket)).toBeNull();
});

test("linkHealth says what is wrong", () => {
  const h = (more, error, now = 21000) => linkHealth(view(more), error, now);
  expect(h({})).toEqual({ tone: "ok", text: "Planner synced 20 s ago" });
  expect(h({ outbox: 2 }).text).toBe("Planner synced 20 s ago · 2 waiting to send");
  expect(h({ health: { ok: false, error: "HTTP 503", last_sync: 1000 } })).toEqual({ tone: "bad", text: "Planner: HTTP 503 · synced 20 s ago" });
  expect(h({ health: { ok: null } }).tone).toBe("warn");
  // since when it fails (SF-326)
  const at = new Date(2026, 11, 14, 9, 5).getTime();
  expect(linkHealth(view({ health: { ok: false, error: "GitHub doesn't answer.", since: at, last_sync: at - 60000 } }), null, NOW).text)
    .toBe("Planner since 09:05: GitHub doesn't answer. · synced 3 h ago");
  expect(sinceWords(at, NOW + 86400000)).toBe("14 Dec 09:05");
  expect(h({}, null, 1000 + STALE_MS + 1000).text).toStartWith("Planner not synced for");
  // a repository Skepr stopped writing to (SF-327)
  expect(h({ outbox: 1, projects: [{ project: "a" }, { project: "b", stopped: "mira/shop-site is public now." }] })).toEqual({ tone: "warn", text: "mira/shop-site is public now. · 1 waiting to send" });
  expect(linkHealth(null, "Can't reach vm").text).toBe("Can't reach vm");
  expect(linkHealth({ configured: false }, null)).toEqual({ tone: "none", text: "No planner linked: the plan is this list." });
});

describe("a planner whose issues the person picks (SF-326)", () => {
  const hub = { service: "github", project: "mira/shop-site", name: "mira/shop-site", folder: "/r/shop", machine: "", board: "https://g/i", picks: true, reads_only: true };
  const v = (more = {}) => view({ projects: [hub, { project: "OPS", name: "Ops", folder: "/r/other", machine: "" }], ...more });
  const lists = [shop([task(1), task(2, linked("#2"))]), other([task(1)])];

  test("only its projects in the scope have the button, one with no task yet too", () => {
    const from = { project: "mira/shop-site", name: "mira/shop-site", service: "GitHub", machine: null };
    expect(picksOf(v(), "", lists, bucket)).toEqual([from]);
    expect(picksOf(v(), "s:shop", lists, bucket)).toEqual([from]);
    expect(picksOf(v(), "s:other", lists, bucket)).toEqual([]);
    expect(picksOf(v(), "s:shop", [], bucket, "hub")).toEqual([{ ...from, machine: "hub" }]);
    expect([picksOf(view(), "", lists, bucket), picksOf(null, "", lists, bucket)]).toEqual([[], []]);
  });

  test("nothing is added to a plan Skepr only reads", () => {
    expect(plan(lists, v()).rows.here.map((r) => [r.label, r.add])).toEqual([["OT-1", true], ["SF-1", false]]);
    // nor to one where it only sets the status (SF-327)
    expect(plan(lists, v({ projects: [{ ...hub, reads_only: undefined, no_cards: true }] })).rows.here.map((r) => r.add)).toEqual([false, false]);
  });

  test("an issue that moved away is said on its row", () => {
    const gone = { url: "https://g/o/1", key: "mira/other#1", text: "#2 was moved" };
    expect(plan(lists, v({ issues: { ":/r/shop:SF-2": { after: [], gone } } })).rows.plan.map((r) => r.gone)).toEqual([gone]);
  });

  test("the picker's words: who wrote it, what picking an outsider's means, the search", () => {
    const i = (key, words, who, outsider, known) => ({ key, words, who, outsider, known });
    const all = [i("#3", "Dark mode", "lee", true, true), i("#2", "Coupons", "ghost", true, false), i("#1", "Cart totals", "mira", false, false)];
    expect(all.map(byWords)).toEqual([{ text: "lee · outsider", tone: "warn" }, { text: "ghost · may be an outsider", tone: "warn" }, { text: "mira", tone: "plain" }]);
    expect([pickedWords([]), pickedWords([all[2]])]).toEqual(["", ""]);
    expect(pickedWords([all[0]])).toBe("It is by an outsider: you read it before it can start.");
    expect(pickedWords([all[0], all[2]])).toBe("1 of them is by an outsider: you read it before it can start.");
    expect(pickedWords([all[0], all[1]])).toBe("They are by an outsider: you read each before it can start.");
    expect(foundIssues(all, " CART mira").map((x) => x.key)).toEqual(["#1"]);
    expect(foundIssues(all, "")).toBe(all);
  });
});

test("dayWords", () => {
  const now = Date.UTC(2026, 11, 13);
  expect([dayWords("2026-12-20", now), dayWords("2027-01-10", now), dayWords(null, now)]).toEqual(["20 Dec", "10 Jan 2027", ""]);
});

describe("goals (SF-62)", () => {
  const initiative = (title, more = {}) => ({ project: "MKT", folder: "/r/shop", machine: "", title, status: "active", priority: "none",
    target: null, done: 0, total: 0, url: `https://p/x/MKT/initiatives/${title.length}`, ...more });
  const groups = (lists, v = view(), scope = "") => planRows({ lists, view: v, bucket, scope }).groups;
  const said = (gs) => gs?.map((g) => [g.name, goalWords(g), labels(g.rows)]);

  test("a goal's page is named after the planner of the link it came from (SF-322)", () => {
    const lists = [shop([task(1, { goal: "Chat" }), task(2)])];
    const v = view({ goals: [initiative("Chat", { service: "itsaplan" })] });
    const [chat, none] = groups(lists, v);
    expect([openWords(chat), none.url]).toEqual(["Open in itsaplan", null]);
    expect(openWords(goalsOf({ lists, view: v, bucket })[0])).toBe("Open in itsaplan");
    // a link machine not updated yet sends no name
    expect(openWords(groups(lists, view({ goals: [initiative("Chat")] }))[0])).toBe("Open in the planner");
  });

  test("no goal anywhere: no grouping, so it looks as before", () => {
    expect(groups([shop([task(1), task(2)])])).toBeNull();
  });

  test("grouped once a To do has a goal", () => {
    const lists = [shop([task(1, { goal: "Chat" }), task(2)])];
    expect(said(groups(lists))).toEqual([["Chat", "0 of 1", ["SF-1"]], ["No goal", "0 of 1", ["SF-2"]]]);
  });

  test("only tasks not archived count; a finished goal alone doesn't bring headings", () => {
    const lists = [shop([task(1, { goal: "Old", state: "done", archived: 1 }), task(2)])];
    expect(goalsShow(lists[0].tasks)).toBe(false);
    expect(groups(lists)).toBeNull();
  });

  test("ordered by the initiative's priority and target date, then name; No goal last; rows by priority", () => {
    const lists = [shop([task(1, { goal: "Beta" }), task(2, { goal: "Alpha" }), task(3, { goal: "Soon" }), task(4), task(5, { goal: "Urgent" }),
      task(6, { goal: "beta", priority: "high" })])];
    const v = view({ goals: [initiative("Urgent", { priority: "urgent" }), initiative("Soon", { target: "2027-01-01" })] });
    expect(said(groups(lists, v)).map(([name, , rows]) => [name, rows])).toEqual([
      ["Urgent", ["SF-5"]], ["Soon", ["SF-3"]], ["Alpha", ["SF-2"]], ["Beta", ["SF-6", "SF-1"]], ["No goal", ["SF-4"]]]);
  });

  test("progress: unlinked counted here (done of all), an initiative's from the planner plus what isn't in the plan", () => {
    const lists = [shop([task(1, { goal: "Local" }), task(2, { goal: "Local", state: "done" }), task(3, { goal: "Local", state: "done", archived: 1 }),
      task(4, { goal: "Mirrored", ...linked("MKT-4") }), task(5, { goal: "Mirrored" }), task(6, { goal: "Mirrored", state: "done" })])];
    const v = view({ goals: [initiative("Mirrored", { done: 3, total: 8 }), initiative("Empty one")] });
    expect(said(groups(lists, v)).map(([n, w]) => [n, w])).toEqual([["Local", "2 of 3"], ["Mirrored", "4 of 10"]]);
  });

  test("a goal with no To do has no heading; its goal still counts in goalsOf as No tasks yet", () => {
    const lists = [shop([task(1, { goal: "Chat" })])];
    const v = view({ goals: [initiative("Plan section")] });
    expect(groups(lists, v).map((g) => g.name)).toEqual(["Chat"]);
    const empty = goalsOf({ lists, view: v, bucket }).find((g) => g.name === "Plan section");
    expect([goalWords(empty), empty.live, empty.url, empty.bucket]).toEqual(["No tasks yet", true, "https://p/x/MKT/initiatives/12", "s:shop"]);
  });

  test("opened, a heading has every task of the goal, done last, with what each is doing", () => {
    const lists = [shop([task(1, { goal: "Chat", state: "done" }), task(2, { goal: "Chat" }), task(3, { goal: "Chat", state: "running" })])];
    const [g] = groups(lists);
    expect(labels(g.all)).toEqual(["SF-3", "SF-2", "SF-1"]);
    expect(g.all.map((r) => startEnd(r))).toEqual([{ words: "Working", button: null }, { words: "", button: "Start" }, { words: "Done", button: null }]);
    expect(g.all.map((r) => r.add)).toEqual([false, true, false]);
    expect([labels(g.atWork), labels(g.rows), labels(g.doneRows)]).toEqual([["SF-3"], ["SF-2"], ["SF-1"]]);
  });

  test("a goal with only working, queued and done tasks has a row, and the groups are not null with no To do (SF-85)", () => {
    const lists = [shop([task(1, { goal: "Rework", state: "queued" }), task(2, { goal: "Rework", state: "running" }), task(3, { goal: "Rework", state: "ready" }),
      task(4, { goal: "Rework", state: "done" })])];
    const gs = groups(lists);
    expect(gs.map((g) => g.name)).toEqual(["Rework"]);
    const [g] = gs;
    expect(g.counts).toEqual({ done: 1, working: 1, ready: 1, queued: 1, later: 0 });
    expect([labels(g.atWork), g.rows, labels(g.doneRows), g.finished]).toEqual([["SF-2", "SF-3", "SF-1"], [], ["SF-4"], false]);
    expect(goalCountWords(g.counts)).toBe("1 working · 1 ready · 1 queued");
  });

  test("a goal with nothing open is finished; archived tasks are out of its rows but in its numbers", () => {
    const lists = [shop([task(1, { goal: "Done one", state: "done" }), task(2, { goal: "Done one", state: "done", archived: 1 }), task(3, { goal: "Live", state: "running" })])];
    const gs = groups(lists);
    const done = gs.find((g) => g.name === "Done one");
    expect([done.finished, labels(done.all), goalWords(done)]).toEqual([true, ["SF-1"], "2 of 2"]);
    expect(gs.find((g) => g.name === "Live").finished).toBe(false);
  });

  test("a planner goal with issues still open is not finished, and its bar's done is the number its label says", () => {
    const lists = [shop([task(1, { goal: "Mirrored", state: "done", ...linked("MKT-1") }), task(2, { goal: "Local", state: "done", archived: 1 }), task(3, { goal: "Local", state: "done" })])];
    const gs = groups(lists, view({ goals: [initiative("Mirrored", { done: 1, total: 10 })] }));
    const m = gs.find((g) => g.name === "Mirrored"), l = gs.find((g) => g.name === "Local");
    expect([goalWords(m), m.finished, m.bar]).toEqual(["1 of 10", false, { done: 1, working: 0, queued: 0, size: 10 }]);
    expect([goalWords(l), l.finished, l.counts.done, l.bar.done]).toEqual(["2 of 2", true, 1, 2]);
  });

  test("a goal whose tasks are all archived, or a planner goal with no task here, is hidden; No goal stays last and only with To do", () => {
    const lists = [shop([task(1, { goal: "Gone", state: "running", archived: 1 }), task(2, { goal: "Live", state: "running" })])];
    const v = view({ goals: [initiative("Plan only")] });
    expect(groups(lists, v).map((g) => g.name)).toEqual(["Live"]);
    expect(groups([shop([...lists[0].tasks, task(3)])], v).map((g) => g.name)).toEqual(["Live", "No goal"]);
  });

  test("the scope keeps one project's goals; across all of them one name is one heading", () => {
    const lists = [shop([task(1, { goal: "Chat" })]), other([task(1, { goal: "chat" })])];
    expect(said(groups(lists))).toEqual([["Chat", "0 of 2", ["OT-1", "SF-1"]]]);
    expect(said(groups(lists, view(), "s:shop"))).toEqual([["Chat", "0 of 1", ["SF-1"]]]);
  });
});

test("a planner goal counts in its list's bucket, though the bucket goes by the space", () => {
  const lists = [{ machine: null, folder: "/r/web", name: "web", tasks: [{ id: 1, state: "todo", goal: "Accounts", space: "sp1" }] }];
  const view = { here: "", projects: [{ project: "WEB", machine: "", folder: "/r/web" }], goals: [{ project: "WEB", title: "Accounts", folder: "/r/web", done: 1, total: 4 }] };
  const goals = goalsOf({ lists, view, bucket: (e) => (e.space === "sp1" ? "p:a" : `s:${e.name}`) });
  expect(goals.map((g) => [g.bucket, g.name, g.done, g.total])).toEqual([["p:a", "Accounts", 1, 5]]);
});

test("a goal spanning two mirrored repos of one project adds up both initiatives, each once", () => {
  const lists = ["web", "api"].map((n) => ({ machine: null, folder: `/r/${n}`, name: n, tasks: [
    { id: 1, state: "todo", goal: "Accounts", space: "sp1", planner: { issue: 1, key: `${n}-1` } }, { id: 2, state: "done", goal: "x", space: "other" }] }));
  const view = { here: "", projects: [{ project: "WEB", machine: "", folder: "/r/web" }, { project: "API", machine: "", folder: "/r/api" }], goals: [
    { project: "WEB", title: "Accounts", folder: "/r/web", done: 5, total: 9, status: "active" },
    { project: "WEB", title: "Accounts", folder: "/r/web", done: 1, total: 1, status: "completed" },
    { project: "API", title: "Accounts", folder: "/r/api", done: 3, total: 7, status: "active" }] };
  const goals = goalsOf({ lists, view, bucket: (e) => (e.space === "sp1" ? "p:a" : `s:${e.name}`) }).filter((g) => g.name === "Accounts");
  expect(goals.map((g) => [g.bucket, g.done, g.total])).toEqual([["p:a", 8, 16]]);
});

describe("sendWords: what Add to plan says around a card's words (SF-324)", () => {
  const card = (visibility, more = {}) => ({ title: "Cart", text: "", shown: { place: { service: "github", project: "shop", name: "mira/shop-site", visibility, account: "mira-shop" }, labels: [], priority: "none", goal: "", ...more } });
  test("public says so; unknown counts as public; private is calm", () => {
    const [open, unknown, shut] = ["public", "unknown", "private"].map((v) => sendWords(card(v)));
    expect([open.open, unknown.open, shut.open]).toEqual([true, true, false]);
    expect([open.title, unknown.title, shut.title]).toEqual(["This will be public", "This may be public", "Add to plan"]);
    expect([open.button, unknown.button, shut.button]).toEqual(["Publish", "Publish", "Add to plan"]);
    expect(open.where).toBe("mira/shop-site · github · as mira-shop");
    for (const w of [open, unknown, shut]) expect(w.stays).toContain("The task's brief");
  });
  test("labels, priority and goal are listed where they go", () => {
    const w = sendWords(card("private", { labels: ["bug", "cart"], priority: "high", goal: "Checkout" }));
    expect(w.goes).toEqual(["Title and text above", "Labels: bug, cart", "Priority: High", "Goal: Checkout", "Later: its status, a short comment at Ready and Done"]);
    expect(sendWords(card("public")).stays).toContain("Its summaries");
  });
  test("an answer with no place in it counts as public", () => expect(sendWords({}).open).toBe(true));
});

describe("an outsider's card (SF-325)", () => {
  const row = (read, more = {}) => plan([shop([task(1, { ...linked("#4"), outsider: { who: "mira-k", rev: "b", ...(read ? { read: { rev: read } } : {}) }, ...more })])]).rows.plan[0];
  test("Read until this very version was read, whenever it would start", () => {
    expect(startEnd(row(null))).toEqual({ words: "", button: "Read" });
    expect(startEnd(row("a"))).toEqual({ words: "changed since you read it", button: "Read" });
    expect(startEnd(row(null, { state: "scheduled" })).button).toBe("Read");
    expect(startEnd(row("b")).button).toBe("Start");
  });
  test("the words around it: who, what is hidden, unknown said as unknown", () => {
    const w = readWords({ who: "mira-k", known: true, key: "#4", read: "no", hidden: 2 });
    expect([w.title, w.who]).toEqual(["Read it before it can start", "mira-k is an outsider: they have no say in this project"]);
    expect(w.hidden).toContain("2 hidden or invisible parts");
    expect(readWords({ who: "sam", known: false, key: "#4" }).who).toBe("sam isn't known to have a say in this project");
    expect(readWords({ who: "sam", key: "#4", read: "changed" }).title).toBe("The card changed: read it again");
  });
  test("pieces line by line: an empty line stays, a hidden part keeps its mark over a break", () => {
    expect(readLines([{ kind: "text", text: "a\n\nb " }, { kind: "hidden", text: "c\nd" }])).toEqual([
      [{ kind: "text", text: "a" }], [], [{ kind: "text", text: "b " }, { kind: "hidden", text: "c" }], [{ kind: "hidden", text: "d" }]]);
    expect(readLines(null)).toEqual([[]]);
  });
});
