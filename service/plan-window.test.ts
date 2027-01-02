// The Plan window (SF-44, mods/plan) drawn with stand-ins for gpui and herdr: it reads the task lists as the panels do
// and `herdr-task planner view`, its buttons are clicked as gpui sends a click, and what it runs is checked. No window
// runs here.
import { afterAll, beforeEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, dispatch, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";
import { planStage } from "./plan-stage";
import { testLimit } from "../test/limit";

const execs: string[][] = [];
const opened: any[] = [];
const closed: string[] = [];
let shown: Record<string, any> = {};
let files: any[] = [];
let view: any = {};
let listed: any[] = []; // `list --all --json`: what a Start would wait for
let terms: any[] = [];
let spaceList: any[] = [];
let projectsJson = "";
let answer: any = { ok: true };
let reads = 0;
let given: any = {};
let gate: Promise<void> | null = null; // holds a read of the task lists back
let listGate: Promise<void> | null = null; // holds a `list --all` back
let preview: any = {}; // plan --preview's answer
let card: any = {}; // plan --read's answer
let issues: any = {}; // planner import --dry-run's answer
let brought: any = {}; // planner import --issue's
let real = ""; // a herdr-task to run for real (plan-stage.ts)
// a text field: what it holds, and its change when the window or the person sets it
class Box {
  text = "";
  handlers: Record<string, any> = {};
  static new() { return new Box(); }
  on(n: string, f: any) { this.handlers[n] = f; }
  value() { return this.text; }
  set_value(v: string) { this.text = v; this.handlers.change?.({}, cx); }
  set_auto_grow() {}
}
const herdr = {
  agents: () => [], panes: () => [], terminals: () => terms, spaces: () => spaceList, machines: () => [], props: () => given,
  appHome: () => "/app", home: () => "/h", theme: () => new Proxy({}, { get: () => "#000" }), settings: () => ({}),
  shared: (k: string) => (k === "addons.off" ? [] : shown[k]), setShared: (k: string, v: any) => { shown[k] = v; },
  run: () => {}, openOverlay: (o: any) => { opened.push(o); }, closeOverlay: (id: string) => { closed.push(id); }, layout: () => ({}),
  nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
  readTextFile: async () => null, writeTextFile: async () => {},
  exec: async (cmd: string, args: string[]) => {
    if (cmd === "python3") { // list-all.js's shared `list --all`: its read's times ("0 0": long ago), then the list
      execs.push(["list", "--all"]);
      await listGate;
      return { code: 0, stdout: `0 0\n${JSON.stringify(listed)}`, stderr: "" };
    }
    if (cmd.endsWith("herdr-task")) {
      execs.push(args);
      if (args.includes("list")) await listGate;
      if (real && args.includes("plan")) {
        const r = Bun.spawn([real, ...args], { stdout: "pipe", stderr: "pipe" });
        const [stdout, stderr] = await Promise.all([new Response(r.stdout).text(), new Response(r.stderr).text()]);
        return { code: await r.exited, stdout, stderr };
      }
      const out = args.includes("view") ? view : args.includes("list") ? listed : args.includes("import") ? (args.includes("--dry-run") ? issues : brought) : args.includes("--preview") ? preview
        : args.includes("--read") && !args.some((a) => a.startsWith("--shown=")) ? card : answer;
      return { code: out.error ? 1 : 0, stdout: JSON.stringify(out), stderr: "" };
    }
    if (cmd === "sh" && args.join(" ").includes("SHEP_TASKS")) reads++, await gate;
    if (cmd === "sh" && args.join(" ").includes("SHEP_TASKS"))
      return { code: 0, stdout: files.map((f) => `${f.slug}.json\t1:1\n${JSON.stringify(f)}\n@@herdr-task-list@@\n`).join(""), stderr: "" };
    if (cmd === "sh" && args.join(" ").includes("projects.json")) return { code: 0, stdout: projectsJson, stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  },
};
mock.module("herdr", () => fakeHerdr(herdr));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: Box, TextareaState: Box }));
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { default: Plan } = await import("../mods/plan/main.js");
const { openPlan } = await import("../mods/tasks/plan-open.js");

const spawned: ((cx: any) => Promise<unknown>)[] = [];
const urls: string[] = [];
const cx: any = new Proxy({ spawn: (f: any) => spawned.push(f), timer: { every: () => {}, after: (ms: number, f: any) => { if (!ms) f(cx); } },
  focus_handle: () => ({ focus: () => {} }), sleep: () => new Promise(() => {}), open_url: (u: string) => urls.push(u) },
  { get: (t, k) => (t as any)[k] ?? (() => {}) });
// the folder watch runs for the window's life: started, never awaited
const flush = async () => { for (let i = 0; i < 5; i++) { while (spawned.length) spawned.shift()!(cx); await new Promise((r) => setTimeout(r, 1)); } };

// a fixed clock: the fixtures' due and goal dates are of 2026, and the window adds the year to another year's
setSystemTime(new Date(2026, 11, 14, 12));
afterAll(() => { setSystemTime(); });

const linked = (key: string, more = {}) => ({ planner: { issue: 1, key, url: `https://p/acme/issue/${key}`, ...more } });
const list = { folder: "/r/shop", slug: "r-shop", prefix: "SF", name: "shop", tasks: [
  { id: 1, title: "Login fails", state: "todo", priority: "urgent", ...linked("MKT-1", { delegated: true, colleague: true }) },
  { id: 2, title: "Keyboard map", state: "todo", after: [1], ...linked("MKT-2") },
  { id: 3, title: "Settings store", state: "running", started: Date.now() - 82 * 60000, ...linked("MKT-3") },
  { id: 4, title: "Clean the cache", state: "todo" },
] };
const planned = { configured: true, runs_here: true, machine: "", here: "", root: "https://p", outbox: 0,
  health: { ok: true, last_sync: Date.now() - 20000 },
  projects: [{ project: "MKT", name: "Project A", folder: "/r/shop", machine: "", board: "https://p/acme/MKT" }],
  goals: [{ project: "MKT", folder: "/r/shop", machine: "", title: "Settings v2", target: "2026-12-20", done: 4, total: 9 }],
  issues: { ":/r/shop:SF-1": { due: "2026-12-31", after: [] } } };

async function open() {
  const p: any = new Plan();
  p.init({}, cx);
  terms = [{ address: "t1", state: "live", status: "working", labels: { "herdr.task": "r-shop#3" } }];
  await flush();
  draw(p);
  return p;
}
const draw = (p: any) => { built.length = 0; p.render(cx); };
const texts = () => built.flatMap((e: any) => e.kids.filter((k: any) => typeof k === "string"));
const byId = (id: string) => built.findLast((e: any) => e.calls.some(([n, a]: any) => n === "id" && a[0] === id));
const click = async (p: any, id: string) => { const e = byId(id); expect(e, id).toBeTruthy(); dispatch(e, "on_click", cx); await flush(); draw(p); };

const waiting = (w: Record<number, string | null>) => [{ folder: "/r/shop", tasks: Object.entries(w).map(([id, start_waits]) => ({ id: Number(id), start_waits })) }];
const publicCard = (more: any = {}) => ({ ref: "SF-4", title: "Clean the cache", text: "", redacted: false, ...more, shown: {
  place: { service: "GitHub", project: "shop", name: "mira/shop-site", visibility: "public", account: "mira-shop" }, labels: [], priority: "none", goal: "", ...more.shown } });
beforeEach(() => { preview = publicCard(); real = ""; given = { overlay: "o1", dialog: true }; execs.length = 0; opened.length = 0; closed.length = 0; urls.length = 0; shown = {}; files = [list]; view = planned; answer = { ok: true };
  spaceList = []; projectsJson = "";
  listed = waiting({ 1: null, 2: "after SF-1", 4: null }); });

describe("the Plan window", () => {
  test("progress, what is later with Start or Queue, what is only here, and the link's health, in that order", async () => {
    await open();
    const all = texts();
    for (const said of ["Plan", "Progress", "this week", "0 done of 4", "1 working · 3 later",
      "open in Tasks ›", "From the plan", "by priority · Start runs it now, Queue once its turn comes", "MKT-1", "Login fails", "from your colleague",
      "Start", "after MKT-1", "Queue", "Only here", "Clean the cache", "Add to plan", "Open the board",
      "Planner synced 20 s ago", "Esc or click outside to close"]) expect(all).toContain(said);
    const at = ["Progress", "From the plan", "Login fails", "Keyboard map", "Only here", "Clean the cache"].map((s) => all.indexOf(s));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    // what runs is Tasks', not the Plan's; no goal on a task: no goals, whatever the planner has
    for (const gone of ["In work", "Settings store", "Settings v2"]) expect(all).not.toContain(gone);
    expect([all.filter((x: string) => x === "Start").length, all.filter((x: string) => x === "Queue").length]).toEqual([2, 1]);
  });

  test("Start and Queue run herdr-task on the task's folder", async () => {
    const p = await open();
    await click(p, "plan-act-:/r/shop#1");
    await click(p, "plan-act-:/r/shop#2");
    const run = execs.filter((a) => !a.includes("view") && !a.includes("list")).map((a) => a.filter((x) => ["start", "plan", "SF-1", "SF-2", "SF-4", "--folder", "/r/shop"].includes(x)).join(" "));
    expect(run).toEqual(["start SF-1 --folder /r/shop", "start SF-2 --folder /r/shop"]);
  });

  const plans = () => execs.filter((a) => a.includes("plan"));
  const flag = (a: string[], name: string) => a.find((x) => x.startsWith(`--${name}=`))?.slice(name.length + 3);

  test("Add to plan shows what would go, where and who reads it, before anything is sent (SF-324)", async () => {
    const p = await open();
    await click(p, "plan-add-:/r/shop#4");
    expect(plans().length).toBe(1);
    expect(plans()[0]).toContain("--preview");
    const all = texts();
    for (const said of ["This will be public", "SF-4 · Clean the cache", "Anyone on the internet will see this", "mira/shop-site · GitHub · as mira-shop", "Title",
      "Text (write it for strangers, or leave it empty)", "Goes out", "Labels: none", "Stays here", "The task's brief", "Cancel", "Publish"]) expect(all).toContain(said);
    for (const gone of ["Login fails", "All spaces", "Open the board"]) expect(all).not.toContain(gone);
    // Esc goes back to the Plan, which stays open
    byId("plan").calls.find(([n]: any) => n === "on_key_down")[1][0]({ keystroke: "escape" }, cx);
    draw(p);
    expect(texts()).toContain("Login fails");
    expect([closed, plans().length]).toEqual([[], 1]);
  });

  test("it sends exactly the words on screen with what was shown beside them, and shows again what changed since", async () => {
    const p = await open();
    await click(p, "plan-add-:/r/shop#4");
    p.sending.boxes.text.set_value("Ask a@b.co");
    const again = publicCard({ text: "Ask <email>", why: "Skepr took something private out of it. Read it again.", shown: { labels: ["bug"] } });
    answer = { ref: "SF-4", again };
    await click(p, "plan-send-go");
    expect([flag(plans()[1], "title"), flag(plans()[1], "text"), JSON.parse(flag(plans()[1], "shown")!)]).toEqual(["Clean the cache", "Ask a@b.co", preview.shown]);
    for (const said of ["Skepr took something private out of it. Read it again.", "Labels: bug"]) expect(texts()).toContain(said);
    answer = { ref: "SF-4" };
    await click(p, "plan-send-go");
    expect([flag(plans()[2], "text"), JSON.parse(flag(plans()[2], "shown")!)]).toEqual(["Ask <email>", again.shown]);
    expect(byId("plan-send")).toBeFalsy();
  });

  test("a private place says so and is no alarm; an unknown one counts as public; no title is not sent", async () => {
    const p = await open();
    preview = publicCard({ shown: { place: { ...publicCard().shown.place, visibility: "private", account: null }, priority: "high", goal: "Checkout" } });
    await click(p, "plan-add-:/r/shop#4");
    for (const said of ["Only people let into this project can read it", "Priority: High", "Goal: Checkout", "Add to plan"]) expect(texts()).toContain(said);
    expect(texts()).not.toContain("Publish");
    await click(p, "plan-send-cancel");
    preview = publicCard({ shown: { place: { ...publicCard().shown.place, visibility: "unknown" } } });
    await click(p, "plan-add-:/r/shop#4");
    expect(texts()).toContain("Skepr can't tell who can read this: treat it as public");
    p.sending.boxes.title.set_value(" ");
    const before = plans().length;
    await click(p, "plan-send-go");
    expect(texts()).toContain("Give the card a title.");
    expect(plans().length).toBe(before);
  });

  test("a card cancelled while it was on its way closes nothing opened since", async () => {
    const p = await open();
    await click(p, "plan-add-:/r/shop#4");
    const late = p.sending;
    await click(p, "plan-send-cancel");
    await click(p, "plan-add-:/r/shop#4");
    const now = p.sending;
    late.done(cx, true);
    expect(p.sending).toBe(now);
  });

  test("with the real herdr-task, the brief leaves for neither itsaplan nor a public board", async () => {
    const stage = await planStage();
    try {
      for (const where of ["private", "public"] as const) {
        const { ref, folder } = stage[where], [prefix, id] = ref.split("-");
        files = [{ folder, slug: where, prefix, name: where, tasks: [{ id: Number(id), title: stage.title, prompt: stage.brief, state: "todo" }] }];
        view = { ...planned, projects: [{ ...planned.projects[0], folder }], goals: [], issues: {} };
        real = stage.tool;
        const p = await open();
        const settled = async () => { while (p.sending?.busy) await flush(); draw(p); };
        await click(p, `plan-add-:${folder}#${id}`);
        await settled();
        expect(texts()).toContain(where === "public" ? "This will be public" : "Only people let into this project can read it");
        expect(JSON.stringify(texts())).not.toContain("Acme");
        p.sending.boxes.text.set_value("Old discounts stay on.");
        draw(p);
        await click(p, "plan-send-go");
        await settled();
        expect([p.sending?.error, p.sending?.why]).toEqual([undefined, undefined]);
        expect((await stage.left())[where]).toEqual([[stage.title, "Old discounts stay on."]]);
      }
      expect((await stage.left()).all).not.toContain("Acme");
      expect(JSON.stringify(execs)).not.toContain("Acme");
    } finally {
      await stage.end();
    }
  }, testLimit(60_000));

  const fromMira = { ...list.tasks[0], title: "mira-k (outsider): “Login page is slow”", ...linked("#4"), outsider: { who: "mira-k", known: true, key: "#4", rev: "r1" } };
  const words = (text: string, kind = "text") => ({ kind, text });
  const unread = (more: any = {}) => ({ ref: "SF-1", who: "mira-k", known: true, key: "#4", url: "https://p/4", rev: "r1", read: "no", title: [words("Login page is slow")],
    text: [words("It takes ten seconds.\n"), words("<!-- a note -->", "hidden")], left_out: "", hidden: 1, changes: null, read_at: null, todo: "", ...more });

  test("an outsider's card is read whole and answered in the person's own words before it can start (SF-325)", async () => {
    files = [{ ...list, tasks: [fromMira] }];
    card = unread();
    const p = await open();
    expect(byId("plan-act-:/r/shop#1")).toBeFalsy();
    await click(p, "plan-read-:/r/shop#1");
    expect(plans()).toEqual([expect.arrayContaining(["plan", "SF-1", "--read", "--folder", "/r/shop"])]);
    for (const said of ["Read it before it can start", "mira-k is an outsider: they have no say in this project", "Login page is slow", "It takes ten seconds.", "<!-- a note -->",
      "1 hidden or invisible part, marked in the text: the card's own page may not show it"]) expect(texts()).toContain(said);
    await click(p, "plan-read-go");
    expect(texts()).toContain("Say what to do in your own words.");
    expect(plans().length).toBe(1);
    // its author changed it meanwhile: the new one is shown, the words typed stay
    p.sending.box.set_value("Find out why login is slow");
    answer = unread({ rev: "r2", read: "changed", again: "It changed while you read it.", text: [words("It takes a minute.")], hidden: 0, changes: [{ kind: "gone", pieces: [words("It takes ten seconds.")] }, { kind: "new", pieces: [words("It takes a minute.")] }] });
    await click(p, "plan-read-go");
    expect([flag(plans()[1], "shown"), flag(plans()[1], "todo")]).toEqual(["r1", "Find out why login is slow"]);
    for (const said of ["It changed while you read it.", "What changed since you read it", "−", "+"]) expect(texts()).toContain(said);
    answer = { ref: "SF-1", confirmed: true };
    await click(p, "plan-read-go");
    expect([flag(plans()[2], "shown"), flag(plans()[2], "todo")]).toEqual(["r2", "Find out why login is slow"]);
    expect(byId("plan-read")).toBeFalsy();
    expect(execs.filter((a) => a.includes("start"))).toEqual([]);
  });

  test("Cancel and Esc leave an outsider's card unread; a read one starts as any other and can be read again", async () => {
    files = [{ ...list, tasks: [fromMira] }];
    card = unread();
    const p = await open();
    await click(p, "plan-read-:/r/shop#1");
    await click(p, "plan-read-cancel");
    await click(p, "plan-read-:/r/shop#1");
    byId("plan").calls.find(([n]: any) => n === "on_key_down")[1][0]({ keystroke: "escape" }, cx);
    draw(p);
    expect([byId("plan-read"), plans().length, closed]).toEqual([undefined, 2, []]);
    files = [{ ...list, tasks: [{ ...fromMira, outsider: { ...fromMira.outsider, read: { rev: "r1" } } }] }];
    const q = await open();
    expect(byId("plan-read-:/r/shop#1")).toBeFalsy();
    await click(q, "plan-act-:/r/shop#1");
    expect(execs.some((a) => a.includes("start") && a.includes("SF-1"))).toBe(true);
  });

  test("a pressed row leaves Later once its list says it started", async () => {
    const p = await open();
    files = [{ ...list, tasks: list.tasks.map((t) => (t.id === 2 ? { ...t, state: "queued" } : t)) }];
    await click(p, "plan-act-:/r/shop#2");
    expect(byId("plan-row-:/r/shop#2")).toBeFalsy();
    expect(texts()).toContain("1 working · 1 queued · 2 later");
  });

  const goaled = () => ({ ...list, tasks: [...list.tasks.map((t) => (t.id === 1 || t.id === 3 ? { ...t, goal: "Settings v2" } : t)),
    ...Array.from({ length: 6 }, (_, i) => ({ id: 10 + i, title: `Chat ${i + 1}`, state: "todo", goal: "Chat improvements" })),
    { id: 20, title: "Old chat work", state: "done", goal: "Chat improvements" }] });

  test("with goals, Later is one list by goal: a heading with its numbers, 5 rows then 'N more', 'No goal' last", async () => {
    files = [goaled()];
    view = { ...planned, goals: [{ ...planned.goals[0], url: "https://p/initiatives/8", status: "active" }] };
    const p = await open();
    const all = texts();
    for (const said of ["Later", "Settings v2", "4 of 9", "Chat improvements", "1 of 7", "1 more", "No goal"]) expect(all).toContain(said);
    for (const gone of ["From the plan", "Only here", "Chat 6", "Old chat work"]) expect(all).not.toContain(gone);
    const at = ["Settings v2", "Chat improvements", "No goal"].map((s) => all.indexOf(s));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    await click(p, "plan-more-g:chat improvements");
    expect(texts()).toContain("Chat 6");
  });

  test("a goal opens in place: every task of it, done last, and 'Open in itsaplan'; remembered", async () => {
    files = [goaled()];
    view = { ...planned, goals: [{ ...planned.goals[0], url: "https://p/initiatives/8", service: "itsaplan", status: "active" }] };
    const p = await open();
    await click(p, "plan-goal-settings v2");
    expect(texts()).toContain("Settings store");
    expect(texts()).toContain("Working");
    expect(texts()).toContain("Open in itsaplan");
    await click(p, "plan-initiative-settings v2");
    expect(urls).toEqual(["https://p/initiatives/8"]);
    expect(p.goal).toBe("settings v2");
    await click(p, "plan-goal-settings v2");
    expect(texts()).not.toContain("Settings store");
  });

  const rework = () => ({ ...list, tasks: [
    { id: 30, title: "Queue it", state: "queued", goal: "Tasks rework" }, { id: 31, title: "Build it", state: "running", goal: "Tasks rework" },
    { id: 32, title: "Review it", state: "ready", goal: "Tasks rework" }, { id: 33, title: "Done it", state: "done", goal: "Tasks rework" }] });

  test("a goal with only at-work tasks still has a row; its heading opens At work (read-only) and Show in Tasks (SF-85)", async () => {
    files = [rework()];
    view = { ...planned, goals: [] };
    const p = await open();
    const all = texts();
    for (const said of ["Later", "Tasks rework", "1 of 4", "1 working · 1 ready · 1 queued"]) expect(all).toContain(said);
    expect(all).not.toContain("Build it"); // closed: no To do, so just its row
    expect(byId("plan-more-g:tasks rework")).toBeFalsy();
    await click(p, "plan-goal-tasks rework");
    expect(p.goal).toBe("tasks rework");
    const open_ = texts();
    for (const said of ["At work", "Build it", "Review it", "Queue it", "Working", "Ready", "Queued", "1 done ›"]) expect(open_).toContain(said);
    expect(open_).not.toContain("Done it");
    expect(open_.filter((x: string) => x === "Start" || x === "Queue")).toEqual([]); // Plan never starts what runs
    await click(p, "plan-more-d:tasks rework");
    expect(texts()).toContain("Done it");
    await click(p, "plan-row-:/r/shop#31");
    await click(p, "plan-task-:/r/shop#31");
    expect(shown["tasks.searchreq"].q).toBe("SF-31");
    expect(closed).toEqual(["o1"]);
  });

  test("goals with nothing open fold into one line that opens the list of them (SF-85)", async () => {
    files = [{ ...list, tasks: [{ id: 40, title: "Old A", state: "done", goal: "Alpha" }, { id: 41, title: "Old B", state: "done", goal: "Beta" }, ...rework().tasks] }];
    view = { ...planned, goals: [] };
    const p = await open();
    expect(texts()).toContain("2 finished goals ›");
    expect(texts()).not.toContain("Alpha");
    await click(p, "plan-more-finished");
    expect(texts()).toContain("Alpha");
    expect(texts()).toContain("Beta");
  });

  test("an old Goals: Off saved changes nothing (SF-262): Later stays grouped", async () => {
    files = [goaled()];
    shown["tasks.goals"] = "off";
    await open();
    const all = texts();
    for (const said of ["Later", "Settings v2", "No goal"]) expect(all).toContain(said);
  });

  test("open in Tasks scopes Tasks to the card's project", async () => {
    const p = await open();
    await click(p, "plan-tasks-0");
    expect(shown["tasks.scope"]).toBe("s:shop");
    expect(shown["tasks.scopereq"].at).toBeGreaterThan(0);
  });

  test("a long list shows 12, then 'N more' opens the rest and is remembered", async () => {
    files = [{ ...list, tasks: Array.from({ length: 15 }, (_, i) => ({ id: i + 1, title: `To do ${i + 1}`, state: "todo" })) }];
    view = { configured: false };
    listed = [];
    const kept: Record<string, string> = {};
    const real = globalThis.localStorage.setItem;
    globalThis.localStorage.setItem = (k: string, v: string) => { kept[k] = v; };
    try {
      const p = await open();
      expect(texts()).toContain("3 more");
      expect(texts()).not.toContain("To do 15");
      await click(p, "plan-more-later");
      expect(texts()).toContain("To do 15");
      expect(texts()).toContain("Show less");
      expect(JSON.parse(kept.more)).toEqual({ later: true });
    } finally {
      globalThis.localStorage.setItem = real;
    }
  });

  test("waits asked while one read runs are read once more after it", async () => {
    const p = await open();
    let release = () => {};
    listGate = new Promise<void>((r) => { release = r; });
    const before = execs.filter((a) => a.includes("list")).length;
    const first = p.readWaits(cx);
    listed = waiting({ 1: "after SF-9" });
    // the tick asks again and again while a slow read runs: no second one, or it would never end
    const ticks = [p.readWaits(cx), p.readWaits(cx)];
    // a press does ask for one more
    const pressed = p.readWaitsOf(cx, "", true);
    listGate = null;
    release();
    await Promise.all([first, ...ticks, pressed]);
    expect(execs.filter((a) => a.includes("list")).length - before).toBe(2);
    expect(p.waits.get("")[":/r/shop#1"]).toBe("after SF-9");
  });

  test("a To do on a full list says so and Queues", async () => {
    listed = waiting({ 1: "3 tasks are running (3 at once)" });
    await open();
    expect(texts()).toContain("full");
  });

  test("a row opens its details; the board and the issue open in the browser", async () => {
    const p = await open();
    await click(p, "plan-row-:/r/shop#1");
    expect(texts()).toContain("SF-1 · shop · due 31 Dec");
    await click(p, "plan-issue-:/r/shop#1");
    await click(p, "plan-board");
    expect(urls).toEqual(["https://p/acme/issue/MKT-1", "https://p/acme/MKT"]);
  });

  test("Esc and ✕ close it; the scope menu is the Tasks one, writing its own pick", async () => {
    const p = await open();
    const root = byId("plan");
    root.calls.find(([n]: any) => n === "on_key_down")[1][0]({ keystroke: "escape" }, cx);
    await click(p, "plan-close");
    expect(closed).toEqual(["o1", "o1"]);
    await click(p, "plan-scope");
    expect(opened.at(-1)).toMatchObject({ mod: "tasks-menu", props: { menu: "plan-scope", current: "" } });
  });

  // The popup is anchored to the button, not the pointer (SF-64): a click in a window leaves the popup's pointer at
  // the last click in the main view
  test("the scope menu opens under the button, wherever the window was dragged", async () => {
    const p = await open();
    for (const [x, y] of [[120, 40], [610, 300]]) {
      draw(p);
      const b = byId("plan-scope");
      handler(b, "on_mouse_down")!({ position: { x: x + 5, y: y + 5 }, bounds: { x, y, width: 110, height: 24 } }, cx);
      await click(p, "plan-scope");
      expect(opened.at(-1).at).toEqual({ x, y: y + 28 });
    }
  });

  const space = (id: string, folder: string, name: string, active = false) => ({ id, folder, name, machine: null, active, tabs: [] });
  const two = [list, { folder: "/r/docs", slug: "r-docs", prefix: "DO", name: "docs", tasks: [{ id: 1, title: "Write the guide", state: "todo" }] }];
  const lastPick = () => opened.at(-1).props;
  const openMenu = async (p: any) => { await click(p, "plan-scope"); return lastPick(); };
  const shownTitles = () => texts().filter((x: string) => ["Login fails", "Write the guide"].includes(x));

  test("it opens on the current space: its project, else its own line", async () => {
    files = two;
    spaceList = [space("sp1", "/r/shop", "shop", true), space("sp2", "/r/docs", "docs")];
    projectsJson = JSON.stringify({ version: 1, folders: { sp1: "/r/shop" }, projects: { shop: { title: "Project Shop", members: ["sp1"] } } });
    let p = await open();
    expect((await openMenu(p)).current).toBe("p:shop");
    expect(shownTitles()).toEqual(["Login fails"]);
    // first under All projects, marked as this space
    expect(lastPick().items.slice(0, 2).map((i: any) => [i.key, i.hint ?? null])).toEqual([["", null], ["p:shop", "· this space"]]);
    spaceList = [space("sp1", "/r/shop", "shop"), space("sp2", "/r/docs", "docs", true)];
    p = await open();
    expect((await openMenu(p)).current).toBe("s:docs");
    expect(shownTitles()).toEqual(["Write the guide"]);
  });

  test("no space selected, or one with no tasks and no project: All projects", async () => {
    files = two;
    spaceList = [space("sp3", "/r/empty", "empty", true)];
    let p = await open();
    expect((await openMenu(p)).current).toBe("");
    spaceList = [space("sp1", "/r/shop", "shop")];
    p = await open();
    expect((await openMenu(p)).current).toBe("");
    expect(shownTitles()).toEqual(["Login fails", "Write the guide"]);
  });

  test("two spaces in one folder: its line is named after the first, as in Tasks", async () => {
    files = two;
    spaceList = [space("sp2", "/r/docs", "docs"), space("sp4", "/r/docs", "docs two", true)];
    const p = await open();
    expect((await openMenu(p)).current).toBe("s:docs");
    expect(shownTitles()).toEqual(["Write the guide"]);
  });

  test("a folded space opens on No project", async () => {
    const loose = (n: string, to: number) => ({ folder: `/r/${n}`, slug: n, prefix: n.toUpperCase(), name: n,
      tasks: Array.from({ length: to }, (_, i) => ({ id: i + 1, title: `${n} ${i}`, state: "todo" })) });
    files = [loose("a", 3), loose("b", 3), loose("c", 3), loose("d", 3), loose("e", 1)];
    spaceList = [space("sp5", "/r/e", "e", true)];
    projectsJson = JSON.stringify({ version: 1, projects: { shop: { title: "Project Shop", members: ["sp9"] } } });
    const p = await open();
    expect((await openMenu(p)).current).toBe("none");
  });

  test("it follows a space switch until the person picks; a new window is current again", async () => {
    files = two;
    spaceList = [space("sp1", "/r/shop", "shop", true), space("sp2", "/r/docs", "docs")];
    let p = await open();
    expect(shownTitles()).toEqual(["Login fails"]);
    spaceList = [space("sp1", "/r/shop", "shop"), space("sp2", "/r/docs", "docs", true)];
    draw(p);
    expect(shownTitles()).toEqual(["Write the guide"]);
    shown["plan.scope"] = ""; // the menu's "All projects"
    draw(p);
    expect(shownTitles()).toEqual(["Login fails", "Write the guide"]);
    spaceList = [space("sp1", "/r/shop", "shop", true), space("sp2", "/r/docs", "docs")];
    draw(p);
    expect(shownTitles()).toEqual(["Login fails", "Write the guide"]);
    // opened again, or back after a restart: the pick is forgotten
    p = await open();
    expect(shownTitles()).toEqual(["Login fails"]);
  });

  test("no planner linked: progress, one Later list, and the footer says the plan is this list", async () => {
    view = { configured: false };
    await open();
    const all = texts();
    expect(all).toContain("No planner linked: the plan is this list.");
    expect(all).toContain("Later");
    expect(all).toContain("Progress");
    expect(all.indexOf("Login fails")).toBeLessThan(all.indexOf("Clean the cache"));
    for (const gone of ["From the plan", "Only here", "Open the board", "Add to plan"]) expect(all).not.toContain(gone);
  });

  test("a herdr-task that can't answer is said in the footer", async () => {
    view = { error: "planner view: unknown command" };
    await open();
    expect(texts()).toContain("planner view: unknown command");
  });

  test("a task's shell and its reviewer are not its agents, as in Tasks", async () => {
    const p = await open();
    const label = { "herdr.task": "r-shop#3" };
    terms = [{ address: "t1", state: "live", status: "working", labels: label },
      { address: "t2", state: "live", status: "blocked", program: { key: "shell", shell: true }, labels: label },
      { address: "t3", state: "live", status: "blocked", parent: "t1", labels: { ...label, "herdr.role": "reviewer" } }];
    draw(p);
    expect(texts()).toContain("1 working · 3 later");
  });

  test("a read asked while one runs happens after it, and the asker waits for that one", async () => {
    const p = await open();
    let release = () => {};
    gate = new Promise<void>((r) => { release = r; });
    const before = reads;
    const first = p.load(cx, null);
    let second = false;
    const asked = p.load(cx, null).then(() => { second = true; });
    await new Promise((r) => setTimeout(r, 1));
    expect([reads - before, second]).toEqual([1, false]);
    release();
    gate = null;
    await Promise.all([first, asked]);
    expect([reads - before, second]).toEqual([2, true]);
  });

  // Tasks' Plan button (SF-57) reads shared "plan.shown" and closes the window by it
  test("the open window says so in shared plan.shown, and takes it back however it closes", async () => {
    const p = await open();
    expect(shown["plan.shown"]).toBe("o1");
    p.close();
    expect(shown["plan.shown"]).toBeNull();
    shown["plan.shown"] = "o2"; // opened again: the new window's id stays
    p.close();
    expect(shown["plan.shown"]).toBe("o2");
  });

  test("it opens as a dialog: dimmed, closed by a click beside it, nothing kept", () => {
    openPlan();
    expect(opened).toEqual([{ mod: "plan", kind: "dialog", width: 640, height: 0.8, props: { dialog: true } }]);
    expect(closed).toEqual([]);
  });

  test("opened while it is open, the open one closes first: no two dialogs", () => {
    shown["plan.shown"] = "o5";
    openPlan();
    expect(closed).toEqual(["o5"]);
    expect(opened.length).toBe(1);
  });

  test("a floating Plan kept from before closes itself and never says it is open", async () => {
    given = { overlay: "o9" };
    const p: any = new Plan();
    p.init({}, cx);
    expect(closed).toEqual(["o9"]);
    expect(shown["plan.shown"]).toBeUndefined();
    expect(spawned).toEqual([]);
  });

  test("closing says when, for Tasks' Plan button", async () => {
    const p = await open();
    const before = Date.now();
    p.close();
    expect(shown["plan.closed"].at).toBeGreaterThanOrEqual(before);
  });

  test("Show in Tasks closes the Plan first, then asks Tasks to search", async () => {
    const p = await open();
    const order: any[] = [];
    p.close_ = () => order.push(["close", shown["tasks.searchreq"]]);
    p.showTask({ ref: "SF-4" });
    expect(order).toEqual([["close", undefined]]);
    expect(shown["tasks.searchreq"].q).toBe("SF-4");
  });

  test("open in Tasks closes the Plan first, then scopes Tasks", async () => {
    const p = await open();
    const order: any[] = [];
    p.close_ = () => order.push(["close", shown["tasks.scope"]]);
    p.openInTasks("p:a");
    expect(order).toEqual([["close", undefined]]);
    expect(shown["tasks.scope"]).toBe("p:a");
  });

  test("Show in Tasks and open in Tasks call closeOverlay with the Plan's id", async () => {
    const p = await open();
    p.showTask({ ref: "SF-4" });
    p.openInTasks("p:a");
    expect(closed).toEqual(["o1", "o1"]);
  });
});

describe("Bring in issues… (SF-326)", () => {
  const hub = { ...planned, projects: [{ service: "github", project: "mira/shop-site", name: "mira/shop-site", folder: "/r/shop", machine: "", board: "https://g/i", picks: true, reads_only: true }] };
  const issue = (n: number, words: string, who: string, outsider = false, known = false) => ({ key: `#${n}`, words, title: words, who, outsider, known, column: "Backlog", url: `https://g/i/${n}`, created: n });
  const imports = () => execs.filter((a) => a.includes("import")).map((a) => a.join(" "));
  beforeEach(() => {
    view = hub;
    issues = { project: "mira/shop-site", issues: [issue(12, "Dark mode", "lee", true, true), issue(9, "Cart totals", "mira")], cut: [] };
    brought = { added: ["SF-9"], failed: [] };
  });

  test("the picker lists the open issues, says who wrote each, and brings in only the picked ones", async () => {
    const p = await open();
    expect(texts()).not.toContain("Add to plan");
    await click(p, "plan-bring-open");
    for (const said of ["Bring in issues", "mira/shop-site · github", "#12", "Dark mode", "lee · outsider", "Cart totals", "mira", "Backlog"]) expect(texts()).toContain(said);
    expect(texts()).not.toContain("From the plan");
    await click(p, "plan-bring-#12");
    expect(texts()).toContain("It is by an outsider: you read it before it can start.");
    await click(p, "plan-bring-#9");
    await click(p, "plan-bring-#12"); // not that one after all
    expect(texts()).toContain("Bring in 1");
    const before = reads;
    await click(p, "plan-bring-go");
    expect(imports()).toEqual(["--detach planner import mira/shop-site --dry-run --json", "--detach planner import mira/shop-site --issue=#9 --json"]);
    expect([byId("plan-bring"), Boolean(byId("plan-body"))]).toEqual([undefined, true]);
    expect(reads).toBeGreaterThan(before); // the lists again: the new To dos are in them
  });

  test("what couldn't come in is said, and the list is read again", async () => {
    const p = await open();
    brought = { added: [], failed: ["#9 is closed."] };
    await click(p, "plan-bring-open");
    await click(p, "plan-bring-#9");
    await click(p, "plan-bring-go");
    expect(texts()).toContain("Not brought in: #9 is closed.");
    expect(imports().filter((x) => x.includes("--dry-run")).length).toBe(2);
    await click(p, "plan-bring-cancel");
    expect(byId("plan-bring")).toBeFalsy();
  });

  test("why there is no list is said; no button without such a planner", async () => {
    issues = { error: "GitHub doesn't answer." };
    const p = await open();
    await click(p, "plan-bring-open");
    expect(texts()).toContain("GitHub doesn't answer.");
    view = planned;
    await open();
    expect(byId("plan-bring-open")).toBeFalsy();
  });
});
