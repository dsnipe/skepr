// The lead's pinned tab: the tab bar (mods/tabs-tasks) and the header of the lead's chat (mods/pane-chat) drawn by their own code
// with made-up data, as one HTML page for overview/lead-tab.png (docs/overview.md, its last section, says how). The gpui and herdr
// stand-ins are the bun tests' (service/fake-*.ts), so fonts and a few pixels differ from the window; nothing real is read.
// bun test ./docs/overview/make-pictures/lead-tab.ts   (OUT=<folder>, default ./lead-tab-pages)
import { test, mock } from "bun:test";
import { mkdirSync, writeFileSync } from "fs";
import { html } from "./html";
const ROOT = new URL("../../..", import.meta.url).pathname.replace(/\/$/, "");
const OUT = process.env.OUT ?? "lead-tab-pages";
const { fakeHerdr } = await import(ROOT + "/service/fake-herdr.ts");
const { fakeGpuiBase, fakeGpuiKit } = await import(ROOT + "/service/fake-gpui.ts");

const DARK = { background: "#1b1c20", foreground: "#f2f2f5", border: "#34353b", muted: "#aeb0bb", dim: "#7e808b", hover: "#26272c", selected: "#383a42", surface: "#151619", chrome: "#151619", accent: "#adc5ff", input: "#3a3b42", raised: "#2a2b31", solid: "#f2f2f5", solid_foreground: "#1b1c20", danger: "#f07068", success: "#4fbf7b", warning: "#e0a94a" };
const LIGHT = { background: "#ffffff", foreground: "#17181b", border: "#e4e5e9", muted: "#666975", dim: "#8b8e99", hover: "#f2f3f5", selected: "#e3e5e9", surface: "#f1f2f4", chrome: "#f1f2f4", accent: "#375da6", input: "#d5d7dc", raised: "#eeeff2", solid: "#17181b", solid_foreground: "#ffffff", danger: "#c93a32", success: "#1f8a4c", warning: "#a86a00" };
const CLAUDE = { key: "claude", name: "Claude Code", agent: true };
let dark = true, open = "s1", lead: any = {}, given: any = {};
const tabs = () => [["s1", "Assistant"], ["s2", "Empty cart page"], ["s3", "npm run dev"], ["s4", "Lead · Shop"]].map(([id, name], i) => ({ id, name, index: i + 1, active: id === open, status: null }));
const spaces = () => [
  { id: "site", name: "shop-site", folder: "/h/dev/shop-site", machine: null, active: true, tabs: tabs() },
  { id: "infra", name: "shop-infra", folder: "/h/dev/shop-infra", machine: null, active: false, tabs: [{ id: "i1", name: "Lead", index: 1, active: true, status: null }] },
];
const panes = () => [
  { pane: "p1", tab: "s1", terminal: "t1", program: CLAUDE }, { pane: "p2", tab: "s2", terminal: "t2", program: CLAUDE }, { pane: "p3", tab: "s3", terminal: "t3", program: null },
  { pane: "p4", tab: "s4", terminal: null, mod: "chat", title: "Chat", name: "lead-tab:shop", focused: open === "s4", zoomed: false }, { pane: "p5", tab: "i1", terminal: "t9", program: CLAUDE },
];
const terminals = () => ["t1", "t2", "t3", "t9"].map((address) => ({ address, state: "live", status: "idle", turn: 1, labels: address === "t1" ? { "herdr.role": "coordinator" } : {}, program: address === "t3" ? null : CLAUDE, cwd: address === "t9" ? "/h/dev/shop-infra" : "/h/dev/shop-site", ...(address === "t9" ? lead : {}) }));
const kept: Record<string, any> = {
  "projects-sidebar.lead-places": { leads: { shop: { title: "Shop", dark: "#31c3b5", light: "#00897b", address: "t9", space: "infra", tab: "i1", assistant: false } }, spaces: { site: "shop", infra: "shop" } },
  "projects-sidebar.leads": ["t9"], "coordinator.slots": { a: { space: "site", tab: "s1", pane: "p1" } },
};
mock.module("herdr", () => fakeHerdr({
  home: () => "/h", appHome: () => "/app", theme: () => (dark ? DARK : LIGHT), settings: () => ({ dark }), window: () => ({ platform: "macos" }), layout: () => ({}), keys: () => [],
  spaces, panes, terminals, agents: () => [], machines: () => [], focused: () => null, props: () => given, shared: (k: string) => kept[k], setShared: (k: string, v: any) => { kept[k] = v; },
  run: () => {}, openOverlay: () => {}, closeOverlay: () => {}, exec: async () => ({ code: 0, stdout: "", stderr: "" }), hc: async () => ({ code: 0, stdout: "", stderr: "" }), readTextFile: async () => null, writeTextFile: async () => {},
  knownAgents: async () => [], nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
(globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { default: Tabs } = await import(ROOT + "/mods/tabs-tasks/main.js");
const { default: Pane } = await import(ROOT + "/mods/pane-chat/main.js");

const cx: any = new Proxy({ spawn: () => {}, timer: { every: () => {}, after: () => {} }, focus_handle: () => ({ focus: () => {} }) }, { get: (t, k) => (t as any)[k] ?? (() => {}) });
const WIDTH = 728;
function bar(state: any, tab = "s1") {
  lead = state; open = tab;
  const v: any = new Tabs();
  Object.assign(v, { panels: {}, width: WIDTH, room: 0, moreWidth: 0, syncPanel: () => {}, widths: { sync() {} }, leadKeeper: { look() {} } });
  return html(v.draw(cx));
}
function header() {
  given = { pane: "p4" };
  const v: any = new Pane();
  Object.assign(v, { width: WIDTH, hovered: false });
  return html(v.draw(cx));
}
const SCENES: [string, () => string][] = [
  ["The lead rests", () => bar({})],
  ["It works", () => bar({ status: "working" })],
  ["It asks you something", () => bar({ status: "blocked", report: { kind: "question" } })],
  ["Its answer is ready", () => bar({ status: "done", turn: 2 })],
  ["Open: the lead's own chat, without leaving shop-site", () => bar({ status: "working" }, "s4") + header()],
];
const side = (d: boolean) => {
  dark = d;
  const t = d ? DARK : LIGHT;
  return '<section style="background:' + t.surface + ";color:" + t.foreground + '">' + SCENES.map(([words, draw]) => '<p style="color:' + t.muted + '">' + words + '</p><div style="width:' + WIDTH + "px;background:" + t.surface + ";box-shadow:0 0 0 1px " + t.border + '">' + draw().replace(/<div/g, '<div class="g"') + "</div>").join("") + "</section>";
};

test("render", () => {
  mkdirSync(OUT, { recursive: true });
  for (const [name, body] of [["lead-tab", side(true)], ["lead-tab-light", side(false)]])
    writeFileSync(OUT + "/" + name + ".html", '<!doctype html><meta charset="utf-8"><style>.g{box-sizing:border-box;min-width:0}body{margin:0;font:13px -apple-system,system-ui,sans-serif;-webkit-font-smoothing:antialiased}section{box-sizing:border-box;width:800px;padding:18px 36px 32px}p{margin:16px 0 8px;font-size:12px}</style><body>' + body + "</body>");
});
