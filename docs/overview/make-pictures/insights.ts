// The window's Insights panel (mods/skepr-insights) drawn by its own code with made-up numbers (service/insights-sample.ts), as
// plain HTML pages for screenshots: every state at 320, 340, 620 and 900 px, dark and light. The gpui and herdr stand-ins
// are the bun tests'; flex layout maps to CSS, so fonts and a few pixels differ from the window. Nothing real is read.
// bun test ./docs/overview/make-pictures/insights.ts   (OUT=<folder>, default ./insights-pages)
import { test, mock, setSystemTime } from "bun:test";
import { writeFileSync, mkdirSync } from "fs";
import { html } from "./html";
const ROOT = new URL("../../..", import.meta.url).pathname.replace(/\/$/, "");
const OUT = process.env.OUT ?? "insights-pages";
const { fakeHerdr } = await import(ROOT + "/service/fake-herdr.ts");
const { built, fakeGpuiBase, fakeGpuiKit } = await import(ROOT + "/service/fake-gpui.ts");
const { sample, split, models, AT } = await import(ROOT + "/service/insights-sample.ts");

const DARK = { background: "#1b1c20", foreground: "#f2f2f5", border: "#34353b", muted: "#aeb0bb", dim: "#7e808b", hover: "#26272c", selected: "#383a42", surface: "#24252b", accent: "#a9c5ff", raised: "#2a2b31" };
const LIGHT = { background: "#ffffff", foreground: "#181b23", border: "#e4e5e9", muted: "#535c6c", dim: "#8b8e99", hover: "#f2f3f5", selected: "#ffffff", surface: "#eceff4", accent: "#325fa9", raised: "#f7f7f9" };
let dark = true;
let data: any;
mock.module("herdr", () => fakeHerdr({
  appHome: () => "/app", theme: () => (dark ? DARK : LIGHT), settings: () => ({ dark }), window: () => ({ platform: "macos" }),
  spaces: () => [{ id: "sp1", active: true }], shared: () => undefined, layout: () => ({}),
  readTextFile: async () => null,
  exec: async (_cmd: string, args: string[]) => ({ code: 0, stdout: JSON.stringify(args.includes("--split") ? split() : data), stderr: "" }),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
const { default: Insights } = await import(ROOT + "/mods/skepr-insights/main.js");

const spawned: any[] = [];
const cx: any = { spawn: (f: any) => spawned.push(f), notify: () => {}, stop_propagation: () => {}, focus_handle: () => ({ focus: () => {} }),
  timer: { every: () => {}, after: () => {} } };
const flush = async () => { while (spawned.length) await spawned.shift()!(cx); };

const none = Object.fromEntries(["skepr", "atlas", "studio", "relay"].map((k) => [k, { usage_n: 0, fresh: 0 }]));
const noShared = () => {
  const out = sample();
  const pair = models().pairs[0];
  out.models = { "": { ...models(), pairs: [{ ...pair, shared_projects: [], shared: null }] } };
  return out;
};
const compared = (compare: string, more: Record<string, unknown> = {}) => ({ tab: "compare", compare, ...more });
const merged = { key: "k", date: "2026-12-05", ref: "SK-12", title: "Speed up merge checks", project: "Skepr" };

// each state: the numbers, and what the person had picked
const STATES: Record<string, { numbers: () => any; pick?: Record<string, unknown> }> = {
  tokens: { numbers: () => sample() },
  activity: { numbers: () => sample(), pick: { mode: "activity" } },
  missing: { numbers: () => sample({ atlas: { usage_n: 142 } }) },
  "no-usage": { numbers: () => sample(none) },
  small: { numbers: () => sample({ relay: { ended: 3, accepted: 3, usage_n: 3, fresh: 1230000 } }) },
  several: { numbers: () => sample({ skepr: { fresh: 37100000 }, relay: { fresh: 19200000 } }) },
  calm: { numbers: () => ({ ...sample({ atlas: { fresh: 164 * 184000 } }), findings: [] }) },
  empty: { numbers: () => sample({ relay: { ended: 0, accepted: 0, usage_n: 0, fresh: 0 } }), pick: { project: "relay" } },
  // the drill-downs (SF-111): the route the home screen's rows, findings and numbers open
  project: { numbers: () => sample(), pick: { route: { screen: "project", project: "atlas", source: "Projects", group: null } } },
  reviews: { numbers: () => sample(), pick: { route: { screen: "reviews", project: "atlas", source: "What to check", group: null } } },
  "reviews-filtered": { numbers: () => sample(), pick: { route: { screen: "reviews", project: "atlas", source: "What to check", group: 3 } } },
  waits: { numbers: () => sample(), pick: { route: { screen: "waits", project: "", source: "What to check", group: null } } },
  missed: { numbers: () => sample(), pick: { route: { screen: "missed", project: "", source: "What to check", group: null } } },
  // SF-113: All stats, Metrics, Coverage and the "…" menu
  stats: { numbers: () => sample(), pick: { route: { screen: "stats", project: "", source: "What to check" } } },
  metrics: { numbers: () => sample(), pick: { route: { screen: "metrics", project: "", source: "What to check" } } },
  coverage: { numbers: () => ({ ...sample({ atlas: { usage_n: 142 } }), complete: false,
    machines: [{ name: "here", here: true, answered: true }, { name: "Mac mini", here: false, answered: false }] }),
    pick: { route: { screen: "coverage", project: "", source: "All stats" } } },
  menu: { numbers: () => sample(), pick: { menu: "more" } },
  // SF-141: Compare and Pipeline
  "compare-projects": { numbers: () => sample(), pick: compared("projects") },
  "compare-projects-missing": { numbers: () => sample({ atlas: { usage_n: 142 } }), pick: compared("projects") },
  "compare-models": { numbers: () => sample(), pick: compared("models") },
  "compare-models-all": { numbers: () => sample(), pick: compared("models", { pick: { shared: false } }) },
  "compare-models-none": { numbers: noShared, pick: compared("models") },
  "compare-model": { numbers: () => sample(), pick: compared("models", { route: { screen: "model", project: "claude-sonnet-5-5", source: "Compare" } }) },
  "compare-change": { numbers: () => sample(), pick: compared("change", { change: merged }) },
  "compare-change-pick": { numbers: () => sample(), pick: compared("change", { list: "change" }) },
  pipeline: { numbers: () => sample(), pick: { route: { screen: "pipeline", project: "skepr", source: "What to check" } } },
};

async function shot(state: string, width: number, light = false) {
  dark = !light;
  data = STATES[state].numbers();
  setSystemTime(new Date(AT)); // "Updated just now", "Nov 19 – Dec 18"
  const panel: any = new (Insights as any)();
  panel.init({}, cx);
  Object.assign(panel.state(), STATES[state].pick ?? {});
  panel.width = width;
  panel.render(cx);
  await flush();
  panel.render(cx); // Before & after asks once the numbers are read
  await flush();
  built.length = 0;
  const root = panel.render(cx);
  const page = '<!doctype html><meta charset="utf-8"><body style="margin:0;padding:8px;background:' + (dark ? "#111215" : "#f1f2f4")
    + ";font:13px -apple-system,system-ui,sans-serif;-webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums\">"
    + '<div style="width:' + width + 'px;height:792px">' + html(root).replace(/<div/g, '<div class="g"') + "</div>"
    + "<style>.g{box-sizing:border-box;min-width:0;min-height:0}</style></body>";
  writeFileSync(OUT + "/" + state + "-" + width + (light ? "-light" : "") + ".html", page);
}

test("render", async () => {
  mkdirSync(OUT, { recursive: true });
  for (const state of Object.keys(STATES)) for (const width of [320, 340, 620, 900]) await shot(state, width);
  for (const state of ["tokens", "activity"]) for (const width of [340, 620]) await shot(state, width, true);
});
