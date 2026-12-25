// SF-110: the Insights panel (mods/skepr-insights) drawn by its own code with made-up numbers: what it says in each state,
// what a narrow panel leaves out, what the person can click, and opening it with a project picked (lib/insights-open.js).
// No window runs here: gpui and herdr are stand-ins.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { byId, built, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";
import { sample, split, AT, HOUR } from "./insights-sample";

let shared: Record<string, any> = {};
let calm = false;
let shown = { hidden: false, active: "skepr-insights" };
let ran: [string, any][] = [];
let execs: string[][] = [];
let answer: () => any = () => ({ code: 0, stdout: JSON.stringify(sample()), stderr: "" });
let closed: string[] = [];
let written: Map<string, string> = new Map();
let told: any[] = [];
let commands: [string, string[]][] = [];
let published: () => any = () => ({ code: 0, stdout: JSON.stringify({ id: "a1", version: 1 }), stderr: "" });
const theme = new Proxy({}, { get: () => "#101010" });

mock.module("herdr", () => fakeHerdr({
  appHome: () => "/app", theme: () => theme, settings: () => ({ dark: true }), window: () => ({ platform: "macos" }),
  spaces: () => [{ id: "sp1", active: true }], shared: (k: string) => shared[k], setShared: (k: string, v: any) => { shared[k] = v; },
  layoutOptions: () => ({ calm_look: calm }),
  layout: () => ({ id: "root", children: [{ id: "panel", hidden: shown.hidden, children: [{ id: "panel-body", active: shown.active, children: [{ id: "tasks-list" }] }] }] }),
  run: (name: string, args: any) => { ran.push([name, args]); }, closeOverlay: (id: string) => { closed.push(id); },
  readTextFile: async () => null, home: () => "/h", notify: (n: any) => { told.push(n); },
  writeTextFile: async (path: string, text: string, expected: string | null) => {
    if (expected === null && written.has(path)) throw new Error("exists");
    written.set(path, text);
  },
  exec: async (cmd: string, args: string[]) => {
    commands.push([cmd, args]);
    if (cmd === "mktemp") return { code: 0, stdout: "/tmp/x\n", stderr: "" };
    if (cmd === "rm") return { code: 0, stdout: "", stderr: "" };
    if (cmd.endsWith("herdr-artifact")) return published();
    execs.push(args); return answer();
  },
}));
mock.module("gpui-kit", () => fakeGpuiKit());
// the window refuses a scroll handle made while drawing (herdr-app check): so does this one
let drawing = false;
class Handle { scroll_to_item() {} static new() { if (drawing) throw new Error("ScrollHandle.new() cannot run during render"); return new Handle(); } }
mock.module("gpui-base", () => fakeGpuiBase({ ScrollHandle: Handle }));

const { default: Insights } = await import("../mods/skepr-insights/main.js");
const { home, sources, dur, tokens, times } = await import("../mods/skepr-insights/model.js");
const { openInsights } = await import("../lib/insights-open.js");
const detail = await import("../mods/skepr-insights/detail.js");
const help = await import("../mods/skepr-insights/help.js");
const share = await import("../mods/skepr-insights/share.js");

const spawned: any[] = [];
const later: any[] = [];
let focused: string[] = [];
const handles = () => { let n = 0; return () => { const id = n++; return { id, focus: () => focused.push(String(id)) }; }; };
const cx: any = { spawn: (f: any) => spawned.push(f), notify: () => {}, stop_propagation: () => {}, focus_handle: handles(),
  timer: { every: () => {}, after: (_ms: number, f: any) => later.push(f) } };
const soon = () => { while (later.length) later.shift()!(cx); };
const flush = async () => { while (spawned.length) await spawned.shift()!(cx); };

let panel: any;
const render = () => { drawing = true; try { return panel.render(cx); } finally { drawing = false; } };
async function draw(width = 620) {
  panel.width = width;
  render();
  await flush();
  built.length = 0;
  return render();
}
const textOf = (e: any): string => (typeof e === "string" ? e : e.kids.map(textOf).join(" "));
const click = (id: string) => handler(byId(id)!, "on_click")!({}, cx);
// herdr-task's answers: the screen's numbers, and Before & after's for the date asked.
const answers = (data: any = sample(), halves: any = split()) => { answer = () => ({ code: 0, stdout: JSON.stringify(execs.at(-1)!.includes("--split") ? halves : data), stderr: "" }); };
const called = (e: any, name: string) => e.calls.some(([n]: [string]) => n === name);

beforeEach(async () => {
  shared = {}; ran = []; execs = []; closed = []; written = new Map(); told = []; commands = []; spawned.length = 0;
  published = () => ({ code: 0, stdout: JSON.stringify({ id: "a1", version: 1 }), stderr: "" }); built.length = 0; later.length = 0; focused = [];
  shown = { hidden: false, active: "skepr-insights" };
  answer = () => ({ code: 0, stdout: JSON.stringify(sample()), stderr: "" });
  panel = new (Insights as any)();
  panel.init({}, cx);
});

test("the panel is a card of its own, but not with Calm look on", async () => {
  const frame = async () => { await draw(); return ["rounded", "border_1", "border_color"].filter((n) => called(byId("insights")!, n)); };
  expect(await frame()).toEqual(["rounded", "border_1", "border_color"]);
  calm = true;
  try { expect(await frame()).toEqual([]); } finally { calm = false; }
});

describe("the home screen", () => {
  test("reads the numbers from herdr-task stats and draws every part", async () => {
    const all = textOf(await draw());
    expect(execs).toEqual([["stats", "--insights", "30", "--json"]]);
    for (const words of ["Insights", "What to check", "Compare", "Nov 19 – Dec 18", "Atlas review rounds", "1.0 →", "2.1",
      "Skepr merge checks", "18m →", "7m", "641", "of 660 ended", "1h 15m", "was 1h 21m", "≤ 21m", "9 in 10 tasks",
      "Projects", "vs 184k avg.", "51.2M", "163k", "0.9×", "290k", "1.6×", "Atlas · 25% of tasks, 39% of fresh tokens",
      "Avg. 184k per task", "Token breakdown ›", "91 overnight", "19 · 3%, was 4%", "This Mac + Mac mini · Updated just now"])
      expect(all).toContain(words);
    expect(all).not.toContain("$");
    expect(all).not.toContain("cost");
    // no hover tooltips (SHEP-25), and nothing that would close a tab
    expect(built.some((e) => called(e, "tooltip"))).toBe(false);
  });

  test("Activity and Tokens change only the table and its note", async () => {
    await draw();
    click("insights-mode-activity");
    const all = textOf(await draw());
    for (const words of ["Task share", "48%", "314", "307", "641 done out of 660 ended", "19 closed before Ready", "641", "1.0 →"])
      expect(all).toContain(words);
    expect(all).not.toContain("fresh tokens");
    expect(execs).toHaveLength(1);
  });

  test("what leads to a screen not built yet takes no click", async () => {
    await draw();
    // the lead time
    expect(handler(byId("insights-kpi-1")!, "on_click")).toBeUndefined();
  });

  test("a narrow panel drops the bar and the share, a wide one adds Ended", async () => {
    let all = textOf(await draw(340));
    expect(all).not.toContain("Fresh token share");
    expect(all).not.toContain("Nov 19 – Dec 18");
    expect(all).toContain("Missed Ready");
    expect(all).toContain("Atlas · 25% of tasks, 39% of fresh tokens");
    expect(textOf(await draw(620))).toContain("Fresh token share");
    expect(textOf(byId("insights-projects")!)).not.toContain("Ended");
    await draw(900);
    expect(textOf(byId("insights-projects")!)).toContain("Ended");
  });

  test("a picked project narrows the table; its shares stay against every project", async () => {
    await draw();
    click("insights-project");
    await draw();
    click("insights-pick-atlas");
    const all = textOf(await draw());
    expect(byId("insights-row-atlas")).toBeDefined();
    expect(byId("insights-row-skepr")).toBeUndefined();
    expect(all).toContain("Atlas · 25% of tasks, 39% of fresh tokens");
    expect(all).toContain("Atlas review rounds");
    expect(all).not.toContain("Skepr merge checks");
  });

  test("an empty period offers a longer one and every project", async () => {
    panel.state().project = "relay";
    answer = () => ({ code: 0, stdout: JSON.stringify(sample({ relay: { ended: 0, accepted: 0, usage_n: 0, fresh: 0 } })), stderr: "" });
    let all = textOf(await draw());
    for (const words of ["No ended tasks in Relay", "No results for Nov 19 – Dec 18.", "View 90 days", "All projects"]) expect(all).toContain(words);
    click("insights-action-0");
    all = textOf(await draw());
    expect(execs.at(-1)).toEqual(["stats", "--insights", "90", "--json"]);
    expect(all).not.toContain("View 90 days");
    click("insights-action-0");
    expect(panel.state().project).toBe("");
  });

  test("a failed read says why and offers Retry; a later failure keeps the older numbers, said as old", async () => {
    answer = () => ({ code: 1, stdout: "", stderr: "boom" });
    let all = textOf(await draw());
    expect(all).toContain("Couldn't read your numbers");
    expect(all).toContain("boom");
    answer = () => ({ code: 0, stdout: JSON.stringify(sample()), stderr: "" });
    click("insights-action-0");
    await flush();
    expect(textOf(await draw())).toContain("641");
    answer = () => ({ code: 1, stdout: "", stderr: "boom" });
    panel.tried[30] -= 2 * HOUR;
    panel.tick(cx);
    await flush();
    panel.tick(cx); // no second try within a minute
    await flush();
    expect(execs).toHaveLength(3);
    all = textOf(await draw());
    expect(all).toContain("641");
    expect(all).toContain("couldn't refresh");
  });

  test("reads again only while it shows, and each space keeps its own route", async () => {
    await draw();
    panel.tried[30] -= 2 * HOUR;
    shown = { hidden: false, active: "tasks" };
    panel.tick(cx);
    await flush();
    expect(execs).toHaveLength(1);
    shown = { hidden: false, active: "skepr-insights" };
    panel.tick(cx);
    await flush();
    expect(execs).toHaveLength(2);
    expect(panel.bySpace.get("sp1").days).toBe(30);
  });
});

describe("the note under the table", () => {
  const say = (changed: any, opts: any = {}, extra: any = {}) => home({ ...sample(changed), ...extra }, { narrow: false, ...opts });

  test("usage missing hides shares and ratios and keeps whole projects' sums", () => {
    const view = say({ atlas: { usage_n: 142 } });
    expect(view.note!).toMatchObject({ title: "Atlas · Usage missing for 22 tasks", sub: "No overall average or shares", link: "Coverage" });
    expect(view.header).toBe("vs avg.");
    expect(view.rows!.map((r: any) => [r.name, r.fresh, r.ratioText, r.share]))
      .toEqual([["Skepr", "51.2M", "—", "—"], ["Atlas", "—", "—", "—"], ["Studio", "16.2M", "—", "—"], ["Relay", "6.2M", "—", "—"]]);
  });

  test("no usage at all says so and offers Activity, without switching", () => {
    const none = Object.fromEntries(["skepr", "atlas", "studio", "relay"].map((k) => [k, { usage_n: 0, fresh: 0 }]));
    expect(say(none).note!).toMatchObject({ title: "No token usage recorded", link: "Activity", to: "activity" });
  });

  test("a machine that did not answer hides the shares and is named in the footer", () => {
    const data = { ...sample(), complete: false, machines: [{ name: "here", here: true, answered: true }, { name: "Mac mini", here: false, answered: false }] };
    expect(home(data, {}).note!.title).toBe("Mac mini didn't answer");
    expect(home(data, {}).rows![0].share).toBe("—");
    expect(sources(data, { age: 0, narrow: true })).toEqual({ text: "This Mac · Mac mini didn't answer", whole: false });
  });

  test("a small project is counted, not ranked", () => {
    const view = say({ relay: { ended: 3, accepted: 3, usage_n: 3, fresh: 1230000 } });
    expect(view.rows!.at(-1)).toMatchObject({ ratioText: "—", hot: false, per: "410k" });
    expect(view.note!.sub).toBe("Relay · 3 ended, too few to compare");
  });

  test("several over the line are listed, +N where narrow", () => {
    const changed = { relay: { fresh: 70 * 290000 } };
    expect(say(changed).note!).toMatchObject({ link: "Compare" });
    expect(say(changed).note!.title).toMatch(/^At least 1\.3× · Atlas .*× · Relay .*×$/);
    expect(say(changed, { narrow: true }).note!.title).toMatch(/^At least 1\.3× · Atlas .*× \+1$/);
  });

  test("none over the line says so", () => {
    const view = say({ atlas: { fresh: 164 * 184000 } });
    expect(view.note!.title).toBe("No project at or above 1.3× average");
    expect(view.rows!.every((r: any) => !r.hot)).toBe(true);
  });

  test("four rows, then +N hidden; sums cover them all", () => {
    const data = sample();
    data.projects.push({ name: "Fifth", slug: "fifth", now: { ...data.projects[3].now }, before: data.projects[3].before });
    expect(home(data, {}).rows!).toHaveLength(4);
    expect(home(data, {}).hidden).toBe(1);
    expect(home(data, { expanded: true }).rows!).toHaveLength(5);
  });

  test("no change worth a look says so, and only two show", () => {
    expect(home({ ...sample(), findings: [] }, {}).calm).toBe("No clear change from the 30 days before");
    const data = sample();
    data.findings.push({ ...data.findings[0], kind: "never_ready", before: 0.02, after: 0.09 });
    expect(home(data, {}).findings!).toHaveLength(2);
  });

  test("words for numbers", () => {
    expect([tokens(89000), tokens(1230000), tokens(999999)]).toEqual(["89k", "1.2M", "1.0M"]);
    expect([dur(45000), dur(75 * 60000), dur(120 * 60000), dur(20.2 * 60000, true), dur(null)]).toEqual(["45s", "1h 15m", "2h", "21m", "—"]);
    expect([times(1.29), times(1.3), times(1.58)]).toEqual(["<1.3×", "1.3×", "1.6×"]);
  });
});

describe("opening it", () => {
  const opened = () => shared["insights.open"]?.project;

  test("from Tasks or the Plan with a project picked, it takes that one", async () => {
    shown = { hidden: false, active: "tasks" };
    shared["tasks.scope"] = "p:atlas::goal::launch";
    openInsights();
    expect(opened()).toBe("atlas");
    expect(ran).toEqual([["layout.select", { stack: "panel-body", child: "skepr-insights" }], ["layout.show", { id: "panel" }]]);
    shown = { hidden: false, active: "skepr-insights" };
    await draw();
    expect(panel.state().project).toBe("atlas");
    shared["plan.shown"] = "plan-1";
    shared["plan.showing"] = "p:relay"; // the Plan's default: the current space's project, nothing picked
    openInsights();
    expect([opened(), closed]).toEqual(["relay", ["plan-1"]]);
  });

  test("with none picked, or from another tab, it keeps what it showed", async () => {
    panel.state().project = "studio";
    shown = { hidden: false, active: "files" };
    shared["tasks.scope"] = "p:atlas";
    openInsights();
    expect(opened()).toBe("");
    await draw();
    expect(panel.state().project).toBe("studio");
  });
});

describe("the drill-downs", () => {
  const all = async () => textOf(await draw());
  const open = async (id: string) => { click(id); soon(); return all(); };
  const key = (id: string, k: string) => handler(byId(id)!, "on_key_down")!({ keystroke: k }, cx);

  test("a row opens the project's detail; Back returns the list, with the keyboard on the row", async () => {
    await draw();
    key("insights-row-atlas", "enter");
    soon();
    const view = await all();
    for (const words of ["Projects", "Atlas", "164 ended · 158 done", "Fresh tokens per task", "290k", "vs 184k avg.", "1.6×",
      "Task share", "25%", "Fresh tokens", "39%", "Token breakdown", "178k", "32k", "80k", "12.0M", "12.3M",
      "Cache reads make up 97.6% of all tokens.", "Reviewers excluded", "Show in Tasks"])
      expect(view).toContain(words);
    expect(view).not.toContain("$");
    expect(view).not.toContain("Compare");
    expect(byId("insights-project")).toBeUndefined();
    const before = focused.length;
    key("insights-back", "space");
    soon();
    expect(focused.length).toBe(before + 1);
    expect(focused.at(-1)).toBe(String(panel.focusFor("insights-row-atlas").id));
    expect(await all()).toContain("Atlas · 25% of tasks, 39% of fresh tokens");
    expect(panel.state().route).toBeNull();
  });

  test("Esc does not leave a drill-down, and the period keeps it", async () => {
    await draw();
    await open("insights-row-atlas");
    expect(handler(byId("insights-back")!, "on_key_down")!({ keystroke: "escape" }, cx)).toBeUndefined();
    expect(panel.state().route.screen).toBe("project");
    click("insights-period-7");
    await draw();
    expect(panel.state().route.screen).toBe("project");
    expect(execs.at(-1)).toEqual(["stats", "--insights", "7", "--json"]);
  });

  test("review rounds: paired columns, a group filters the words, the list and Show in Tasks", async () => {
    await draw();
    let view = await open("insights-finding-0");
    for (const words of ["What to check", "34% needed 3+ review rounds", "12% previously · average 1.0 → 2.1 rounds",
      "Previous · 144 ended", "Current · 164 ended", "42%", "35%", "31%", "26%", "8%", "4+",
      "55 of 164 needed 3+ rounds, compared with 17 of 144 previously.", "Task examples", "Select a group to see tasks"])
      expect(view).toContain(words);
    view = await open("insights-bin-3");
    expect(view).toContain("42 of 164 needed exactly 3 rounds, up from 17 of 144.");
    expect(view).toContain("3 rounds · 42 tasks");
    expect(view).toContain("Clear selection");
    expect(view).not.toContain("4 rounds");
    click("insights-show");
    expect(shared["tasks.pickreq"].label).toBe("Atlas · 3 review rounds");
    expect(shared["tasks.pickreq"].refs).toHaveLength(42);
    expect(shared["tasks.pickreq"].refs[0]).toEqual({ machine: "Mac mini", folder: "/w/atlas", ref: expect.stringMatching(/^AT-/) });
    expect(ran.slice(-3)).toEqual([["layout.select", { stack: "panel-body", child: "tasks" }], ["layout.select", { stack: "tasks", child: "tasks-list" }], ["layout.show", { id: "panel" }]]);
    view = await open("insights-bin-3"); // picked again: cleared
    expect(view).toContain("Task examples");
    click("insights-show");
    expect(shared["tasks.pickreq"].refs).toHaveLength(164);
    // one example opens that one task, nothing else
    click("insights-example-0");
    expect(shared["tasks.pickreq"].refs).toHaveLength(1);
    expect(execs).toHaveLength(1);
  });

  test("waits: the day's bars, the parts and the night's tasks", async () => {
    await draw();
    const view = await open("insights-kpi-2");
    for (const words of ["91 tasks were ready overnight", "Time from Ready to Accept · 641 accepted", "Day", "490", "8m", "Evening", "60", "47m",
      "Night", "91", "8h 33m", "9 in 10 were accepted within 21m.", "Under 10m", "282", "10m–21m", "159", "Over 21m", "49",
      "Grouped by local time when each task reached Ready.", "Show 91 in Tasks"])
      expect(view).toContain(words);
    click("insights-show");
    expect([shared["tasks.pickreq"].label, shared["tasks.pickreq"].refs.length]).toEqual(["Ready overnight", 91]);
  });

  test("closed before Ready: by project, examples, and each project's own", async () => {
    await draw();
    const view = await open("insights-more-missed");
    for (const words of ["19 tasks missed Ready", "3% of 660 ended · 4% previously", "7 of 19", "6 of 19", "3 of 19",
      "Share of all tasks that missed Ready", "Closed before Ready", "Show 19 in Tasks"]) expect(view).toContain(words);
    expect(view).not.toMatch(/Cancelled|Stopped/);
    click("insights-missed-atlas");
    expect(shared["tasks.pickreq"].refs).toHaveLength(6);
    click("insights-show");
    expect(shared["tasks.pickreq"].refs).toHaveLength(19);
  });

  test("the picked project is the scope of Waits and Missed Ready", async () => {
    panel.state().project = "atlas";
    await draw();
    let view = await open("insights-more-night");
    expect(view).toContain("30 tasks were ready overnight");
    click("insights-back");
    await draw();
    view = await open("insights-more-missed");
    expect(view).toContain("6 tasks missed Ready");
    expect(view).not.toContain("Share of all tasks");
  });

  test("Activity's View tasks and the note's Token breakdown open their screens", async () => {
    await draw();
    await open("insights-note-link");
    expect(panel.state().route).toMatchObject({ screen: "project", project: "atlas", source: "Projects" });
    click("insights-back");
    await draw();
    click("insights-mode-activity");
    await draw();
    expect(await open("insights-note-link")).toContain("19 tasks missed Ready");
  });

  test("a narrow panel keeps the detail's words and its link", async () => {
    await draw(340);
    await open("insights-row-atlas");
    const view = textOf(await draw(340));
    for (const words of ["Atlas", "290k", "Show in Tasks", "Token breakdown"]) expect(view).toContain(words);
    expect(view).not.toContain("Nov 19 – Dec 18");
  });
});

describe("the drill-downs' words", () => {
  test("usage missing hides the shares and says for how many", () => {
    const view: any = detail.project(sample({ atlas: { usage_n: 142 } }), "atlas");
    expect([view.perTask, view.ratioText, view.shares[1].text]).toEqual(["—", "—", "—"]);
    expect(view.notes[0]).toBe("Usage missing for 22 tasks.");
  });

  test("a small project is not ranked; one with nothing ended says so", () => {
    expect((detail.project(sample({ relay: { ended: 3, accepted: 3, usage_n: 3 } }), "relay") as any).notes[0]).toBe("3 ended, too few to compare.");
    expect((detail.project(sample({ relay: { ended: 0 } }), "relay") as any).empty).toBe("No ended tasks in Relay");
  });

  test("a p90 under ten minutes leaves two bars", () => {
    const data = sample();
    data.total.now.day_buckets = { edge: 10 * 60000, counts: [3, 1] };
    expect((detail.waits(data) as any).day.bars.map((b: any) => b.label)).toEqual(["Under 10m", "10m or more"]);
  });

  test("model names", () => {
    expect([detail.modelName("claude-sonnet-5-5"), detail.modelName("claude-opus-5"), detail.modelName("gpt-5.3-codex"), detail.modelName(null)])
      .toEqual(["Sonnet 5.5", "Opus 5", "gpt-5.3-codex", null]);
  });
});

describe("All stats, Metrics, Coverage and the menu", () => {
  const all = async () => textOf(await draw());
  const open = async (id: string) => { click(id); soon(); return all(); };
  const menu = async (item: string) => { await open("insights-more"); click(`insights-do-${item}`); soon(); await flush(); return all(); };

  test("All stats opens every topic, findings or not, and Back goes one level", async () => {
    answer = () => ({ code: 0, stdout: JSON.stringify({ ...sample(), findings: [] }), stderr: "" });
    await draw();
    let view = await open("insights-all-stats");
    for (const words of ["All stats", "Nov 19 – Dec 18 · 660 tasks ended", "4 projects", "19 missed", "91 at night", "Compare", "Pipeline", "Metric definitions", "Coverage ›"])
      expect(view).toContain(words);
    for (const [id, words] of [["insights-topic-tasks", "19 tasks missed Ready"], ["insights-topic-reviews", "needed 3+ review rounds"],
      ["insights-topic-waits", "ready overnight"], ["insights-stats-metrics", "How metrics are counted"], ["insights-stats-coverage", "Data coverage"]]) {
      expect(await open(id)).toContain(words);
      expect(panel.state().route.source).toBe("All stats");
      view = await open("insights-back");
      expect(panel.state().route.screen).toBe("stats");
    }
    await open("insights-topic-projects");
    expect(panel.state().route).toBeNull();
  });

  test("Pipeline is not listed without run times; Reviews opens without a finding", () => {
    const data: any = { ...sample(), findings: [], pipeline: {} };
    expect(help.topics(data).topics.map((t: any) => t.id)).not.toContain("pipeline");
    expect(help.reviewsProject(data)).toBe("atlas");
    expect(help.reviewsProject(data, "relay")).toBe("relay");
  });

  test("Metrics says what Done and Ended mean, the tokens, the threshold and the minimum", async () => {
    await draw();
    const view = await menu("metrics");
    for (const words of ["Ended · 660", "closed before Ready", "Deleted tasks are gone", "Done · 641", "19 of the ended", "Input, output and cache writes",
      "Task agents only", "Reviewers and Codex subagents are not counted", "1.3× and 10 tasks", "Europe/Lisbon"]) expect(view).toContain(words);
    expect(view).not.toContain("$");
    expect(await open("insights-back")).toContain("Projects");
  });

  test("Coverage counts each project's usage and each machine; the note's link opens it", async () => {
    const data = { ...sample({ atlas: { usage_n: 142 } }), complete: false,
      machines: [{ name: "here", here: true, answered: true }, { name: "Mac mini", here: false, answered: false }] };
    data.total.now.usage_n = 638;
    answer = () => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
    await draw();
    await open("insights-note-link");
    const view = await all();
    for (const words of ["Data coverage", "660 ended · 638 with recorded usage", "142 of 164", "314 of 314", "22 Atlas tasks have no usage data",
      "Mac mini didn't answer", "Machines", "This Mac", "Didn't answer"]) expect(view).toContain(words);
  });

  test("a press on a menu does not reach what lies under it; the keyboard goes in and back", async () => {
    await draw();
    let stopped = 0;
    const counting = { ...cx, stop_propagation: () => stopped++ };
    handler(byId("insights-more")!, "on_key_down")!({ keystroke: "enter" }, counting);
    soon();
    expect(focused.at(-1)).toBe(String(panel.focusFor("insights-do-metrics").id));
    await draw();
    for (const [id, event] of [["insights-actions", "on_mouse_down"], ["insights-do-export", "on_click"]]) {
      stopped = 0;
      handler(byId(id)!, event)!({}, counting);
      expect(stopped).toBeGreaterThan(0);
    }
    await flush();
    await draw();
    await open("insights-more");
    handler(byId("insights")!, "on_key_down")!({ keystroke: "escape" }, cx);
    soon();
    expect(focused.at(-1)).toBe(String(panel.focusFor("insights-more").id));
    await draw();
    click("insights-project");
    await draw();
    stopped = 0;
    handler(byId("insights-menu")!, "on_mouse_down")!({}, counting);
    expect(stopped).toBe(1);
  });

  test("Coverage words two projects that lack usage", () => {
    const data: any = sample({ atlas: { usage_n: 142 }, relay: { usage_n: 62 } });
    data.total.now.usage_n = 630;
    expect(help.coverage(data).notes[0].title).toBe("30 tasks in 2 projects have no usage data");
  });

  test("Esc closes the menu and nothing else", async () => {
    await draw();
    await open("insights-more");
    expect(byId("insights-do-share")).toBeDefined();
    handler(byId("insights")!, "on_key_down")!({ keystroke: "escape" }, cx);
    built.length = 0;
    await draw();
    expect(byId("insights-do-share")).toBeUndefined();
    expect(commands.filter(([c]) => c !== "/app/mods/tasks/bin/herdr-task")).toEqual([]);
  });

  test("Export JSON writes the aggregates to a new file, never over one", async () => {
    await draw();
    await menu("export");
    await menu("export");
    expect([...written.keys()]).toEqual(["/h/Downloads/insights-2026-12-18-30d.json", "/h/Downloads/insights-2026-12-18-30d-2.json"]);
    const out = JSON.parse(written.values().next().value!);
    expect([out.ended, out.done, out.usageRecorded, out.freshTokens, out.reviewersIncluded, out.period]).toEqual([660, 641, 660, 121212000, false, ["2026-11-19", "2026-12-18"]]);
    expect(told[0].body).toBe("~/Downloads/insights-2026-12-18-30d.json");
    expect(commands.some(([c]) => c.endsWith("herdr-artifact"))).toBe(false);
  });

  test("Share as artifact publishes a recipe of the same aggregates, only when asked", async () => {
    await draw();
    await menu("share");
    const publish = commands.find(([c]) => c.endsWith("herdr-artifact"))!;
    expect(publish[1]).toEqual(["publish", "/tmp/x", "--title", "Insights · Nov 19 – Dec 18", "--folder", "/h", "--json"]);
    const recipe = JSON.parse(written.get("/tmp/x/recipe.json")!);
    expect(recipe.recipe).toBe(1);
    expect(JSON.stringify(recipe)).toContain("641 done");
    expect(commands.at(-1)).toEqual(["rm", ["-rf", "/tmp/x"]]);
    expect(told.at(-1).title).toBe("Shared as artifact");
  });

  test("a publish that fails says so and can be tried again", async () => {
    published = () => ({ code: 1, stdout: "", stderr: "herdr-artifact: no room" });
    await draw();
    await menu("share");
    expect(told.at(-1).title).toBe("Insights weren't shared");
    expect(panel.publishing).toBe(false);
  });
});

describe("what leaves", () => {
  const KEYS = ["asOf", "closedBeforeReady", "coverage", "days", "done", "ended", "freshTokens", "gaps", "mode", "period", "projects",
    "reviewersIncluded", "scope", "timeZone", "usageRecorded", "version"];
  const data = () => {
    const d: any = sample();
    d.tasks = d.tasks.map((t: any) => ({ ...t, title: "SECRET TITLE", folder: "/SECRET/folder", ref: "SECRET-1", prompt: "SECRET" }));
    d.night = d.tasks.slice(0, 3);
    d.note = "SECRET note";
    d.machines = [{ name: "SECRET-host", here: true, answered: true }, { name: "Mac mini", here: false, answered: false, error: "SECRET error" }];
    d.complete = false;
    d.findings = [{ ...d.findings[0], project: "SECRET" }];
    return d;
  };

  test("only the allowed fields: no task text, id, folder or machine error", () => {
    const out: any = share.exportData(data());
    expect(Object.keys(out).sort()).toEqual(KEYS);
    for (const p of out.projects) expect(Object.keys(p).sort()).toEqual(["closedBeforeReady", "done", "ended", "freshTokens", "name", "usageRecorded"]);
    for (const m of out.coverage.machines) expect(Object.keys(m).sort()).toEqual(["answered", "name"]);
    expect(JSON.stringify(out)).not.toContain("SECRET");
    expect(JSON.stringify(share.recipe(out))).not.toContain("SECRET");
    expect(JSON.stringify(out)).not.toMatch(/\$|cost|price/i);
    expect(out.gaps).toEqual(["Mac mini didn't answer: its tasks are missing"]);
  });

  test("missing usage is a gap and a null, never a zero", () => {
    const out: any = share.exportData(sample({ atlas: { usage_n: 142 } }) as any, {});
    expect(out.projects[1].freshTokens).toBeNull();
    expect(out.gaps).toContain("Atlas: usage missing for 22 of 164 ended tasks");
    expect(JSON.stringify(share.recipe(out))).toContain("—");
  });

  test("a picked project with no tasks stays the scope, never every project", () => {
    const out: any = share.exportData(sample() as any, { project: "gone" });
    expect([out.scope, out.ended, out.done, out.projects.map((p: any) => p.name)]).toEqual(["gone", 0, 0, ["gone"]]);
    expect([help.metrics(sample(), "gone").items[0].title, help.topics(sample(), "gone").sub]).toEqual(["Ended · 0", "Nov 19 – Dec 18 · 0 tasks ended"]);
  });

  test("a picked project is the scope; a name's markdown stays words", () => {
    const d: any = sample();
    d.projects[1].name = "A | *b*";
    const out: any = share.exportData(d, { project: "atlas" });
    expect([out.scope, out.projects.length, out.ended]).toEqual(["A | *b*", 1, 164]);
    expect((share.recipe(out).blocks[1] as any).rows[0][0]).toBe("A \\| \\*b\\*");
  });
});
