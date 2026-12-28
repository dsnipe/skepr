// SF-141: Compare (Projects, Models, Before & after) and Pipeline, drawn by the mod's own code with made-up numbers.
// gpui and herdr are stand-ins, as in insights.test.ts.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { byId, built, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";
import { sample, split, models, runTimes } from "./insights-sample";

let shared: Record<string, any> = {};
let execs: string[][] = [];
let data: any = sample();
let halves: any = split();
let failSplit = false;
const theme = new Proxy({}, { get: () => "#101010" });

mock.module("herdr", () => fakeHerdr({
  appHome: () => "/app", theme: () => theme, settings: () => ({ dark: true }), window: () => ({ platform: "macos" }),
  spaces: () => [{ id: "sp1", active: true }], shared: (k: string) => shared[k], setShared: (k: string, v: any) => { shared[k] = v; },
  layout: () => ({ id: "root", children: [{ id: "panel", children: [{ id: "panel-body", active: "skepr-insights", children: [{ id: "tasks-list" }] }] }] }),
  run: () => {}, readTextFile: async () => null, home: () => "/h", notify: () => {},
  exec: async (_cmd: string, args: string[]) => {
    execs.push(args);
    if (args.includes("--split")) return failSplit ? { code: 1, stdout: "", stderr: "no herdr-task" } : { code: 0, stdout: JSON.stringify(halves), stderr: "" };
    return { code: 0, stdout: JSON.stringify(data), stderr: "" };
  },
}));
mock.module("gpui-kit", () => fakeGpuiKit());
class Handle { scroll_to_item() {} static new() { return new Handle(); } }
mock.module("gpui-base", () => fakeGpuiBase({ ScrollHandle: Handle }));

const { default: Insights } = await import("../mods/skepr-insights/main.js");
const compare = await import("../mods/skepr-insights/compare.js");

const spawned: any[] = [];
const later: any[] = [];
const cx: any = { spawn: (f: any) => spawned.push(f), notify: () => {}, stop_propagation: () => {}, focus_handle: () => ({ focus: () => {} }),
  timer: { every: () => {}, after: (_ms: number, f: any) => later.push(f) } };
const soon = () => { while (later.length) later.shift()!(cx); };
const flush = async () => { while (spawned.length) await spawned.shift()!(cx); };

let panel: any;
async function draw(width = 620) {
  panel.width = width;
  panel.render(cx);
  await flush();
  built.length = 0;
  return panel.render(cx);
}
const textOf = (e: any): string => (typeof e === "string" ? e : e.kids.map(textOf).join(" "));
const text = async () => textOf(await draw());
const click = async (id: string, width = 620) => { handler(byId(id)!, "on_click")!({}, cx); soon(); return textOf(await draw(width)); };
const openCompare = async (mode?: string) => {
  await draw();
  const out = await click("insights-tab-compare");
  return mode ? click(`insights-compare-${mode}`) : out;
};

beforeEach(() => {
  shared = { "addons.experiments": ["insights"] }; execs = []; data = sample(); halves = split(); failSplit = false; spawned.length = 0; built.length = 0; later.length = 0;
  panel = new (Insights as any)();
  panel.init({}, cx);
});

describe("Compare · Projects", () => {
  test("two projects over one period, the waiting row named as a median, and no money", async () => {
    const all = await openCompare();
    for (const words of ["Atlas", "vs.", "Skepr", "164 ended", "314 ended", "Fresh / task", "290k", "163k", "+78%", "Done", "158", "307", "−149",
      "96% (158)", "98% (307)", "−2 pts", "1h 34m", "1h 7m", "+27m", "38m", "29m", "+9m", "Day wait · median", "12m", "7m", "+5m",
      "Atlas · 25% of tasks, 39% of fresh tokens", "Gap = Atlas minus Skepr. Task mix may differ.", "Inspect Atlas ›", "Inspect Skepr ›"])
      expect(all).toContain(words);
    expect(all).not.toContain("$");
    expect(all).not.toContain("cost");
  });

  test("a side is picked from a list; the other side's project swaps them", async () => {
    await openCompare();
    let all = await click("insights-left");
    expect(byId("insights-choices-studio")).toBeDefined();
    all = await click("insights-choices-skepr");
    expect(all).toContain("Gap = Skepr minus Atlas");
    await click("insights-right");
    all = await click("insights-choices-relay");
    expect(all).toContain("Gap = Skepr minus Relay");
  });

  test("missing usage is a dash and said, never a zero", async () => {
    data = sample({ atlas: { usage_n: 142 } });
    data.total.now.usage_n -= 22;
    const all = await openCompare();
    expect(all).toContain("Missing usage for 22 Atlas tasks");
    expect(all).toContain("Usage comparisons are unavailable.");
    expect(textOf(byId("insights-table-fresh")!)).toContain("—");
    expect(textOf(byId("insights-table-done")!)).toContain("−149");
  });

  test("Inspect opens the project and Back returns to the same comparison", async () => {
    await openCompare();
    let all = await click("insights-inspect-left");
    expect(all).toContain("Token breakdown");
    all = await click("insights-back");
    expect(all).toContain("Gap = Atlas minus Skepr");
  });

  test("one project has nothing to compare with", () => {
    const only = sample();
    only.projects = only.projects.slice(0, 1);
    expect(compare.projects(only)).toEqual({ empty: "Compare needs two projects", sub: "Only Skepr ended tasks here." });
  });
});

describe("Compare · Models", () => {
  test("shared projects by default, with what is left out; a small count is shown, not ranked", async () => {
    const all = await openCompare("models");
    for (const words of ["Sonnet 5.5", "Opus 5.5", "409 ended", "76 ended", "Shared projects only", "3 in common",
      "Relay excluded · 59 Sonnet 5.5 tasks, 0 Opus 5.5", "168k", "274k", "−39%", "97% (397)", "99% (75)", "9% (37)", "5% (4)",
      "Opus 5.5 used 1.6× the fresh tokens per task.", "not price-weighted", "Only 4 Opus 5.5 tasks were sent back. Too few to rank.",
      "Gap = Sonnet 5.5 minus Opus 5.5. Fresh excludes cache reads."])
      expect(all).toContain(words);
    expect(all).not.toMatch(/cheaper|dearer|cost|\$/);
  });

  test("the switch off compares every project; Inspect and Back keep it", async () => {
    await openCompare("models");
    let all = await click("insights-shared");
    for (const words of ["All 4 projects", "468 ended", "158k", "−42%", "Relay included", "1.7×"]) expect(all).toContain(words);
    all = await click("insights-inspect-left");
    expect(all).toContain("All projects");
    expect(all).toContain("Relay");
    all = await click("insights-to-compare");
    expect(all).toContain("All 4 projects");
  });

  test("a model's detail keeps the shared projects, and Show in Tasks picks those tasks", async () => {
    await openCompare("models");
    const all = await click("insights-inspect-left");
    for (const words of ["409 ended", "Shared projects only · 59 Relay tasks excluded", "202", "98% (198)", "Task medians", "168k"]) expect(all).toContain(words);
    handler(byId("insights-show")!, "on_click")!({}, cx);
    const picked = shared["tasks.pickreq"];
    expect(picked.label).toBe("Sonnet 5.5 · ended tasks");
    expect(picked.refs.length).toBe(data.tasks.filter((t: any) => t.exact === "claude-sonnet-5-5" && t.project !== "Relay").length);
  });

  test("no project in common says why and offers the switch, never widening by itself", async () => {
    const pair = models().pairs[0];
    data.models[""] = { ...models(), pairs: [{ ...pair, shared_projects: [], shared: null }] };
    let all = await openCompare("models");
    expect(all).toContain("No project in common");
    expect(all).not.toContain("468 ended");
    all = await click("insights-all-projects");
    expect(all).toContain("468 ended");
  });

  test("an unrecorded model is left out and said; one model alone is nothing to compare", async () => {
    data.models[""] = { ...models(), unknown: 3 };
    expect(await openCompare("models")).toContain("3 ended tasks with no recorded model are left out.");
    data.models = { "": { ids: [{ id: "claude-sonnet-5-5", ended: 4 }], unknown: 0, pairs: [] } };
    expect(compare.models(data, {}).empty).toBe("Compare needs two models");
  });

  test("the sides swap whole: figures, exclusions and words", () => {
    const view: any = compare.models(data, { a: "claude-opus-5-5", b: "claude-sonnet-5-5" });
    expect([view.a.name, view.b.name, view.rows[0].a, view.rows[0].b, view.rows[0].gap]).toEqual(["Opus 5.5", "Sonnet 5.5", "274k", "168k", "+63%"]);
    expect(view.excluded).toContain("0 Opus 5.5 tasks, 59 Sonnet 5.5");
  });

  test("two ids that read alike are told apart", () => {
    const two = models();
    two.ids = [{ id: "claude-sonnet-5-5", ended: 9 }, { id: "claude-sonnet-5-5-20261101", ended: 8 }];
    two.pairs[0].b = "claude-sonnet-5-5-20261101";
    data.models[""] = two;
    const view: any = compare.models(data, {});
    expect([view.a.name, view.b.name]).toEqual(["claude-sonnet-5-5", "claude-sonnet-5-5-20261101"]);
  });
});

describe("Compare · Before & after", () => {
  test("nothing is picked for the person; a merged task gives both halves, a difference and no cause", async () => {
    let all = await openCompare("change");
    expect(all).toContain("Pick a merged task or a date");
    expect(execs.some((a) => a.includes("--split"))).toBe(false);
    await click("insights-change-task");
    const task = data.tasks.find((t: any) => t.accepted && !t.missed && t.project === "Skepr");
    all = await click("insights-choices-task-0");
    expect(execs.at(-1)).toEqual(["stats", "--insights", "30", "--split", task.done, "--of", "Skepr", "--json"]);
    for (const words of [`${task.ref} · ${task.title}`, "Skepr · merged", "14 days each", "Nov 21 – Dec 4", "Dec 5 – Dec 18", "148", "152", "+4",
      "Full checks", "18m", "7m", "−11m", "Reached Ready", "−2 pts", "160k", "166k", "+4%", "after minus before", "Pipeline ›"])
      expect(all).toContain(words);
    expect(all).not.toMatch(/caused|because|improved/i);
  });

  test("a date alone takes the header's project, and the arrows move it inside the period", async () => {
    await openCompare("change");
    await click("insights-change-task");
    await click("insights-choices-date");
    const first = execs.at(-1)!;
    expect(first.slice(0, 4)).toEqual(["stats", "--insights", "30", "--split"]);
    expect(first).not.toContain("--of");
    await click("insights-day-on");
    expect(Date.parse(execs.at(-1)![4])).toBe(Date.parse(first[4]) + 24 * 3600000);
    expect(compare.step(data, "2026-12-18", 7)).toBe("2026-12-18");
    expect(compare.step(data, "2026-11-20", -7)).toBe("2026-11-20");
  });

  test("the arrows keep the picked task's project", async () => {
    await openCompare("change");
    await click("insights-change-task");
    await click("insights-choices-task-0");
    const picked = execs.at(-1)!;
    await click("insights-day-back");
    expect(execs.at(-1)!.slice(-3)).toEqual(picked.slice(-3));
    expect(picked).toContain("--of");
  });

  test("every merged task of the period can be reached, a page at a time", async () => {
    await openCompare("change");
    await click("insights-change-task");
    const all = compare.merged(data);
    expect(all.length).toBe(data.tasks.filter((t: any) => t.accepted && !t.missed).length);
    expect(byId("insights-choices-newer")).toBeUndefined();
    let shown = await click("insights-choices-older");
    expect(shown).toContain(`${all[30].ref} · `);
    expect(byId("insights-choices-task-30")).toBeUndefined();
    shown = await click("insights-choices-newer");
    expect(shown).toContain(`${all[0].ref} · `);
  });

  test("today is said as not over, and missing usage is why Fresh is a dash", () => {
    const view: any = compare.change({ ...split(), partial: true, unused: 3 }, { date: "2026-12-05" });
    expect(view.notes).toContain("The last day is today, which is not over yet.");
    expect(view.notes).toContain("Usage missing for 3 tasks: Fresh / task needs every task's.");
  });

  test("a date with no day on one side says so", () => {
    const view: any = compare.change({ ...split(""), of: "", len: 0, rows: [] }, { date: "2026-12-05" });
    expect(view.none.title).toBe("No days on one side");
  });

  test("a read that fails says why and offers Retry", async () => {
    failSplit = true;
    await openCompare("change");
    await click("insights-change-task");
    let all = await click("insights-choices-date");
    expect(all).toContain("Couldn't compare");
    expect(all).toContain("no herdr-task");
    failSplit = false;
    let drawn = 0;
    const was = cx.notify;
    cx.notify = () => { drawn++; };
    handler(byId("insights-action-0")!, "on_click")!({}, cx);
    cx.notify = was;
    expect(drawn).toBeGreaterThan(0);
    all = await text();
    expect(all).toContain("14 days each");
  });
});

describe("Pipeline", () => {
  test("opens from the home finding, by week and by stage, each with its own count", async () => {
    await draw();
    let all = await click("insights-finding-1");
    for (const words of ["Skepr", "Full checks fell to 7m", "18m in the 30 days before", "Nov 21–27", "Nov 28–Dec 4", "Dec 12–18", "19m", "6m",
      "Nov 19–20 *", "Slot wait", "152 tasks", "148 runs", "144 runs", "Before & after ›"])
      expect(all).toContain(words);
    all = await click("insights-to-change");
    expect(all).toContain("Pick a merged task or a date");
  });

  test("without run times there is no screen, no link and no topic", () => {
    data.pipeline = {};
    expect(compare.pipeline(data, "skepr")).toEqual({ empty: "No check run times in Skepr" });
  });

  test("a change too small to be said is not worded as one", () => {
    data.pipeline = { "": { ...runTimes(), moved: null, n_before: 0 } };
    const view = compare.pipeline(data);
    expect(view.title).toBe("Full checks take 7m");
    expect(view.sub).toContain("none ran in the 30 days before");
  });
});

describe("the header", () => {
  test("on Compare it names the picked project, not its key", async () => {
    data.projects[1].name = "Atlas Shop";
    await openCompare();
    await click("insights-project");
    const all = await click("insights-pick-atlas");
    expect(all).toContain("Atlas Shop");
    expect(textOf(byId("insights-project")!)).toBe("Atlas Shop ");
  });
});

describe("narrow", () => {
  test("every screen draws at 320 and 340 too", async () => {
    for (const width of [320, 340]) {
      await openCompare("projects");
      expect(textOf(await draw(width))).toContain("Fresh / task");
      expect(await click("insights-compare-models", width)).toContain("Shared projects only");
      expect(await click("insights-compare-change", width)).toContain("Pick a merged task");
    }
  });
});
