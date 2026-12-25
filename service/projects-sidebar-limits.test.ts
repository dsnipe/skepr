// SF-119: the plan meters in a chat come from the window's shared "machines.stats", which only a sidebar fills. In the
// Projects layout the sidebar is mods/projects-sidebar, which read nothing: the chat kept showing what the Spaces sidebar
// had saved before the person switched layouts ("7d 10% · read 1d 16h ago"), and a restart kept it (shared state is saved).
// No window runs here, so gpui and herdr are stand-ins; the sidebar, the reader and the meter's words are the real code.
import { describe, expect, mock, setSystemTime, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { planMeter } from "../core/machines.js";

const NOW = 1797781387844, DAY = 86400000;
const read = (at: number, used: number) => ({ state: "ok", at, windows: [{ name: "Weekly", used, resets_at: NOW + 5 * DAY, at }] });
const shared = new Map<string, unknown>([["machines.stats", { "": { at: NOW - 40 * 3600000, limitsAt: NOW - 40 * 3600000, limits: { claude: read(NOW - 40 * 3600000, 10) } } }]]);
let used = 42;
const exec = async (cmd: string, args: string[]) => cmd === "python3" && args.includes("--limits")
  ? { code: 0, stdout: JSON.stringify({ health: {}, limits: { claude: read(Date.now(), used) } }), stderr: "" }
  : cmd === "python3" ? { code: 0, stdout: JSON.stringify({ health: {} }), stderr: "" } : { code: 1, stdout: "", stderr: "" };
const theme = new Proxy({}, { get: () => "#000000" });
mock.module("herdr", () => fakeHerdr({
  agents: () => [], panes: () => [], terminals: () => [], spaces: () => [], machines: () => [], focused: () => null,
  appHome: () => "/nonexistent-app", home: () => "/nonexistent-home", exec, hc: async () => ({ code: 1, stdout: "", stderr: "" }),
  shared: (k: string) => shared.get(k), setShared: (k: string, v: unknown) => { shared.set(k, v); },
  readTextFile: async (p: string) => (p.endsWith("machine.py") ? "script" : null), writeTextFile: async () => {}, watchFolder: () => new Promise(() => {}),
  knownAgents: async () => [], settings: () => ({}), props: () => ({ view: "lists" }), theme: () => theme,
  window: () => ({ platform: "linux" }), nextCommand: () => new Promise(() => {}), layout: () => ({ id: "root" }),
  checking: () => false, run: () => {}, openOverlay: () => {}, closeOverlay: () => {}, notify: () => {}, setAgentOrder: () => {},
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const { default: Sidebar } = await import("../mods/projects-sidebar/main.js");
const timers: { ms: number; fn: (cx: any) => unknown }[] = [];
const cx: any = new Proxy({
  timer: { every: (ms: number, fn: (cx: any) => unknown) => { timers.push({ ms, fn }); }, after: () => {} },
  spawn: (fn: (cx: any) => unknown) => { void fn(cx); },
  sleep: () => new Promise(() => {}),
}, { get: (t, k) => (t as any)[k] ?? (() => {}) });
const settle = () => new Promise((r) => setTimeout(r, 20));
const meter = () => planMeter((shared.get("machines.stats") as any)[""], "claude", Date.now());

describe("chat plan meters under the Projects sidebar (SF-119)", () => {
  test("fresh numbers replace the saved ones at start, and again within the poll interval", async () => {
    setSystemTime(new Date(NOW));
    try {
      // saved numbers from 40 hours ago are gone: the pill says only "Plan", no number (SF-128)
      expect(meter()).toMatchObject({ pill: { kind: "plan", text: "Plan" } });
      new Sidebar().init({}, cx);
      await settle();
      expect(meter()).toMatchObject({ cli: "claude", pill: { kind: "limit", text: "7d", ring: 42 } });
      expect(meter()!.popup.limits.map((l) => l.used)).toEqual([null, 42]);
      used = 47;
      setSystemTime(new Date(NOW + 2 * 60000 + 1000));
      for (const t of timers.filter((t) => t.ms === 30000)) t.fn(cx);
      await settle();
      expect(meter()).toMatchObject({ pill: { ring: 47 } });
    } finally {
      setSystemTime();
    }
  });
});
