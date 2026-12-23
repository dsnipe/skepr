// The window's Tasks panel (mods/tasks) drawn by its own code with made-up data, as plain HTML pages for the screenshots of
// docs/overview.md (its last section says how). The gpui and herdr stand-ins are the bun tests' (service/fake-*.ts); flex
// layout maps to CSS, so fonts and a few pixels differ from the window. No real machine, space or task is read; the
// chevrons are the installed Herdr's (~/.config/herdr-app/mods/workspace-chrome), blank without one.
// bun test ./docs/overview/make-pictures/tasks-panel.ts   (OUT=<folder>, default ./tasks-panel-pages; ALL=1: every width and case)
import { test, mock, setSystemTime } from "bun:test";
import { writeFileSync, mkdirSync } from "fs";
import { html } from "./html";
const ROOT = new URL("../../..", import.meta.url).pathname.replace(/\/$/, "");
const OUT = process.env.OUT ?? "tasks-panel-pages";
const { fakeHerdr } = await import(ROOT + "/service/fake-herdr.ts");
const { built, fakeGpuiBase, fakeGpuiKit } = await import(ROOT + "/service/fake-gpui.ts");

const DARK = { background: "#1b1c20", foreground: "#f2f2f5", border: "#34353b", muted: "#aeb0bb", dim: "#7e808b", hover: "#26272c", selected: "#383a42", surface: "#222328", accent: "#adc5ff", input: "#3a3b42", raised: "#2a2b31", solid: "#f2f2f5", solid_foreground: "#1b1c20" };
const LIGHT = { background: "#ffffff", foreground: "#17181b", border: "#e4e5e9", muted: "#666975", dim: "#8b8e99", hover: "#f2f3f5", selected: "#e3e5e9", surface: "#f7f7f9", accent: "#375da6", input: "#d5d7dc", raised: "#eeeff2", solid: "#17181b", solid_foreground: "#ffffff" };
let dark = true;
let shown: Record<string, any> = {};
let terms: any[] = [];
let needs: any[] = [];
let spacesList: any[] = [];
const files: Record<string, string> = {};
class Input { text = ""; on() {} value() { return this.text; } set_value(v: string) { this.text = v; } focus() {} static new() { return new Input(); } }
mock.module("herdr", () => fakeHerdr({
  agents: () => [], panes: () => [], terminals: () => terms, spaces: () => spacesList, machines: () => [], props: () => undefined,
  appHome: () => "/app", home: () => "/h", theme: () => (dark ? DARK : LIGHT), settings: () => ({ dark }),
  shared: (k: string) => (k === "tasks.group" ? shown[k] ?? "you" : k === "addons.off" ? [] : shown[k]), setShared: (k: string, v: any) => { shown[k] = v; },
  run: () => {}, openOverlay: () => {}, closeOverlay: () => {}, layout: () => ({}), nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
  readTextFile: async (p: string) => files[p] ?? null, writeTextFile: async () => {}, exec: async () => ({ code: 0, stdout: "", stderr: "" }), window: () => ({ platform: "macos" }),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({ InputState: Input }));
mock.module(ROOT + "/mods/tasks/inbox.js", () => ({
  items: () => needs, ASKS: () => "/app/data/chat-asks", toAgent: () => {}, peekTerminal: () => {},
  reasonOf: (x: any) => x.why ?? "Waits", reqReason: () => "Asks a question", REASONS: {}, fit: (s: string) => s, tabOf: () => null,
}));
(globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { default: Tasks } = await import(ROOT + "/mods/tasks/main.js");

setSystemTime(new Date(2026, 11, 17, 13, 0)); // the pictures say "Next at 17:00", whatever the day
const M = 60000, now = Date.now();
const ago = (m: number) => now - m * M;
const task = (id: number, title: string, state: string, space: string, over: any = {}) => ({ id, title, state, space, agents: [], ...over });
const today17 = (() => { const d = new Date(now); d.setHours(17, 0, 0, 0); return d.getTime() < now ? now + 3 * 3600000 : d.getTime(); })();
function sample(extra = false) {
  spacesList = [
    { id: "sp1", name: "web-shop", folder: "/sf", machine: null }, { id: "sp2", name: "api", folder: "/at", machine: null },
    { id: "sp3", name: "docs", folder: "/st", machine: null }, { id: "sp4", name: "mobile-app", folder: "/re", machine: null },
  ];
  const projects: any = { sf: { title: "Web shop", members: ["sp1"] }, at: { title: "API", members: ["sp2"] }, st: { title: "Docs", members: ["sp3"] }, re: { title: "Mobile app", members: ["sp4"] } };
  const lists: any[] = [
    { machine: null, folder: "/sf", slug: "sf", prefix: "WS", name: "web-shop", slots: 3, automations: [], tasks: [
      task(78, "Open a task in its own dialog", "running", "sp1", { started: ago(32), progress: { text: "Running the full tests", done: 75, left: 17 * M, at: now } }),
      task(81, "Keep the latest reply in view", "running", "sp1", { started: ago(11), progress: { text: "Fixing round 1 findings", done: 60, left: 9 * M, at: now } }),
      task(80, "Question card in chat", "ready", "sp1", { ready_at: ago(18), started: ago(60) }),
      task(82, "Copy a message as Markdown", "queued", "sp1", { position: 1, queued_at: 1 }),
      task(70, "Fix the jump list", "done", "sp1", { done_at: ago(90) }), task(71, "Trim the toolbar", "done", "sp1", { done_at: ago(200) }),
    ] },
    { machine: null, folder: "/at", slug: "at", prefix: "AT", name: "api", slots: 2, automations: [], tasks: [
      task(16, "Index the new catalog", "running", "sp2", { started: ago(24), progress: { text: "Reading the search code", done: 30, left: 40 * M, at: now } }), task(17, "Export monthly reports", "running", "sp2", { started: ago(8), progress: { text: "Writing the export", at: now } }),
      task(18, "Improve result ranking", "queued", "sp2", { position: 1, queued_at: 1 }), task(12, "Cache the search", "done", "sp2", { done_at: ago(30) }),
    ] },
    { machine: null, folder: "/st", slug: "st", prefix: "DO", name: "docs", slots: 3, automations: [], tasks: [
      task(23, "Generate previews", "running", "sp3", { started: ago(5) }), task(25, "Publish the new gallery", "queued", "sp3", { position: 1, after: [23] }),
      task(20, "Crop the covers", "done", "sp3", { done_at: ago(50) }),
    ] },
    { machine: null, folder: "/re", slug: "re", prefix: "MA", name: "mobile-app", slots: 2, automations: [], tasks: [
      task(11, "Send daily digest", "scheduled", "sp4", { scheduled_for: today17 }),
    ] },
  ];
  if (extra) {
    const more = [["Billing and invoicing platform for enterprise customers", "BI"], ["Design system", "DS"], ["Search", "SE"], ["Data pipeline", "DP"], ["Infra", "IN"]];
    more.forEach(([title, pre], i) => {
      const sp = "sx" + i, folder = "/x" + i;
      spacesList.push({ id: sp, name: title.toLowerCase(), folder, machine: null });
      projects["x" + i] = { title, members: [sp] };
      lists.push({ machine: null, folder, slug: "x" + i, prefix: pre, name: title.toLowerCase(), slots: i === 2 ? null : 2, automations: [], tasks: [
        task(1, "Work item " + (i + 1) + " with a rather long title that will need to be cut", "running", sp, { started: ago(3 + i) }),
        task(2, "Next item " + (i + 1), "queued", sp, { position: 1 }),
      ] });
    });
  }
  terms = lists.flatMap((l) => l.tasks.filter((x: any) => x.state === "running").map((x: any) => ({ address: "w-" + l.slug + x.id, state: "live", status: l.slug === "st" && x.id === 23 ? "blocked" : "working", labels: { "herdr.task": l.slug + "#" + x.id } })));
  return { lists, projects: JSON.stringify({ version: 1, projects }) };
}
const question = { tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Which thumbnail size?", options: [{ label: "Small" }, { label: "Large" }] }] } };

const spawned: any[] = [];
const cx: any = new Proxy({ spawn: (f: any) => spawned.push(f), timer: { every: () => {}, after: (_: number, f: any) => f(cx) }, focus_handle: () => ({ focus: () => {} }), sleep: async () => {} },
  { get: (t, k) => (t as any)[k] ?? (() => {}) });
const flush = async () => { while (spawned.length) await spawned.shift()!(cx); };

async function shot(name: string, { width = 360, view = "overview", scope = "", waits = 2, open = true, extra = false, light = false } = {}) {
  dark = !light;
  shown = { "tasks.view": view, "tasks.scope": scope };
  const { lists, projects } = sample(extra);
  files["/app/data/chat-asks/req/st1.json"] = JSON.stringify(question);
  needs = waits ? [{ key: "ask:st1", kind: "ask", id: "st1", terminal: "w-st23", at: ago(12) }] : [];
  if (!waits) for (const l of lists) for (const x of l.tasks) if (x.state === "ready") { x.state = "running"; x.started = ago(40); }
  const t: any = new Tasks();
  t.init({}, cx);
  spawned.length = 0;
  t.lists = lists; t.ready = true; t.projectsText = projects; t.width = width;
  if (!open) t.waitsClosed.add(scope);
  for (let i = 0; i < 3; i++) { built.length = 0; t.lastScope = scope; t.render(cx); await flush(); }
  built.length = 0;
  t.lastScope = scope;
  const root = t.render(cx);
  const page = '<!doctype html><meta charset="utf-8"><body style="margin:0;padding:12px;background:' + (dark ? "#111215" : "#f1f2f4") + ';font:13px -apple-system,system-ui,sans-serif;-webkit-font-smoothing:antialiased">'
    + '<div style="width:' + width + 'px;height:' + (extra ? 760 : view === "list" ? 820 : 600) + 'px;box-sizing:border-box">' + html(root).replace(/<div/g, '<div class="g"') + "</div>"
    + '<style>.g{box-sizing:border-box;min-width:0}</style></body>';
  writeFileSync(OUT + "/" + name + ".html", page);
}

test("render", async () => {
  mkdirSync(OUT, { recursive: true });
  await shot("overview-360"); await shot("list-360", { view: "list" });
  if (!process.env.ALL) return;
  for (const w of [320, 360, 400, 480]) {
    await shot("overview-" + w, { width: w });
    await shot("list-" + w, { width: w, view: "list" });
  }
  await shot("overview-360-light", { light: true });
  await shot("list-360-light", { view: "list", light: true });
  await shot("expanded-360", { view: "list", scope: "p:sf", open: true });
  await shot("overview-expanded-360", { open: true });
  await shot("zero-360", { view: "list", scope: "p:at", waits: 0 });
  await shot("overview-stuck-360", { waits: 0 }); // no asks: the ready task stopped, a terminal blocked
  await shot("many-320", { width: 320, extra: true });
  await shot("many-list-320", { width: 320, view: "list", extra: true });
  await shot("many-480", { width: 480, extra: true });
  await shot("many-list-400", { width: 400, view: "list", extra: true });
});
