// No mod may use up Herdr's host tasks (SF-230, lib/repeat.js): every mod with a timer, open for over an hour of the
// stand-in's time (host-tasks.ts), with answers that are quick, slow, stopped after their 30 s, or cut off in the middle,
// holds no more at the end than after ten minutes, and nothing once it is closed.
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { HOST_LIMIT, hostTasks, type Answer } from "./host-tasks";
import { SH_PRINT } from "../core/paths.js";

const theme = new Proxy({}, { get: () => "#222328" }) as any;
const HOME = "/nonexistent-home", APP = "/nonexistent-app";
const WORKER = { address: "t1w", state: "live", status: "working", name: "worker", cwd: "/x", program: { key: "claude" }, foreground: { name: "claude", pid: 4242, argv: ["claude"] }, labels: { "herdr.task": "PA-1", "herdr.space": "sp1" }, turn: 2 };
const LEAD = { ...WORKER, address: "t1a", name: "assistant", labels: { "herdr.role": "coordinator", "herdr.space": "sp1", "herdr.coordinator.space": "sp1", "herdr.chat": "p1" } };
const SPACES = [{ id: "sp1", name: "Project A", folder: "/x", machine: null, active: true, tabs: [{ id: "tb1", name: "Assistant", panes: ["p1"] }] },
  { id: "vm-demo/sp2", name: "shop-site", folder: "/y", machine: "vm-demo", active: false, tabs: [{ id: "tb2", name: "Shell", panes: ["p2"] }] }];
let host = hostTasks();
let kept: Record<string, unknown> = {}, given: any = {};
const value = (api: string, args: any[]) => {
  if (api === "readTextFile" || api === "writeTextFile") return null;
  if (api === "knownAgents") return [];
  const text = JSON.stringify(args);
  if (api === "hc" && args[0]?.[0] === "get") return { code: 0, stdout: JSON.stringify([LEAD, WORKER].find((k) => k.address === args[0][1]) ?? {}), stderr: "" };
  if (api === "exec" && args[1]?.[1] === SH_PRINT) return { code: 0, stdout: JSON.stringify({ home: HOME, config: HOME + "/.config/skepr", data: HOME + "/.local/share/skepr", state: HOME + "/.local/state/skepr", on: true }), stderr: "" };
  if (text.includes('"chat","claude"')) return { code: 0, stdout: "/nonexistent-home/.claude/projects/x/a.jsonl\n", stderr: "" };
  return { code: 0, stdout: "", stderr: "" };
};
const pass = (n: string) => (...a: any[]) => (host.herdr as any)[n](...a);
mock.module("herdr", () => fakeHerdr({
  ...Object.fromEntries(["exec", "hc", "readTextFile", "writeTextFile", "watchFolder", "nextCommand", "knownAgents"].map((n) => [n, pass(n)])),
  settings: () => ({ zoom: 1, dark: true }), theme: () => theme, shared: (k: string) => kept[k], setShared: (k: string, v: unknown) => { kept[k] = v; },
  agents: () => [LEAD, WORKER], terminals: () => [LEAD, WORKER], spaces: () => SPACES, machines: () => [{ name: null, layout: "ready" }, { name: "vm-demo", layout: "ready" }],
  panes: () => [{ pane: "p1", mod: "chat", tab: "tb1", space: "sp1" }], props: () => given, window: () => ({ platform: "macos", active: true, visible: true, width: 1400, height: 900 }),
  focused: () => ({ space: "sp1", tab: "tb1", pane: "p1" }), layout: () => ({}), placement: () => null, home: () => HOME, appHome: () => APP, keys: () => [], layouts: () => [], updates: () => ({}),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
// lib/repeat.js imports "herdr" (lib/host-full.js): loaded after the stand-ins above.
const { every, go, within } = await import("../lib/repeat.js");
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const realFetch = globalThis.fetch;

// A task open in its dialog, on its Browser tab.
const OPENED = { "tasks.thread": { terminal: "t1w", task: "PA-1" }, "tasks.dialog": { id: "o1", tab: "browser", view: "t1b" } };
const MODS: [string, string, any, any?][] = [
  ["chat", "chat/main.js", { terminal: "t1a" }], ["chat of a worker", "chat/main.js", { terminal: "t1w" }], ["a task's head in its dialog", "chat/main.js", { panel: true, head: true, dialog: true }, OPENED],
  ["tasks", "tasks/main.js", {}], ["plan", "plan/main.js", {}],
  ["spaces-chat", "spaces-chat/main.js", {}], ["tabs-tasks", "tabs-tasks/main.js", {}], ["workspace-status-chat", "workspace-status-chat/main.js", {}],
  ["projects-sidebar", "projects-sidebar/main.js", {}], ["projects-sidebar agents", "projects-sidebar/main.js", { view: "agents" }],
  ["artifacts", "artifacts/main.js", {}], ["skepr-settings", "skepr-settings/main.js", {}], ["skepr-insights", "skepr-insights/main.js", {}], ["newspace", "newspace/main.js", {}],
  ["task-browser", "task-browser/main.js", {}], ["task-artifacts", "task-artifacts/main.js", {}], ["task-pr", "task-pr/main.js", {}], ["toasts", "toasts/main.js", {}],
  ["accept-card", "accept-card/main.js", {}], ["jump", "jump/main.js", {}],
  ["machine-add-chat", "machine-add-chat/main.js", {}], ["pane-chat", "pane-chat/main.js", {}],
];
const MODE: Record<string, (api: string, args: any[]) => Answer> = {
  quick: (api, args) => ({ after: 40, value: value(api, args) }),
  slow: (api, args) => ({ after: 8000, value: value(api, args) }),
  // a program or a machine that hangs; a file on this disk answers
  "no answer": (api, args) => (api === "readTextFile" ? { after: 40, value: value(api, args) } : "never"),
  "cut off": () => "cut",
};
const begin = (mode: string) => {
  host.end();
  kept = {};
  // each run its own copy of the mods: some of their work starts once for the whole window
  for (const k of Object.keys(require.cache)) if (/\/(mods|lib)\//.test(k)) delete require.cache[k];
  host = hostTasks({ limit: 1e6, answer: (api, args) => (api === "watchFolder" || api === "nextCommand" ? "never" : MODE[mode]!(api, args)) });
  globalThis.fetch = (() => host.call("fetch")()) as any;
};
const load = async (path: string) => (await import("../mods/" + path)).default;
afterEach(() => { host.end(); globalThis.fetch = realFetch; });

for (const [name, path, props, there] of MODS) describe(name, () => {
  for (const mode of Object.keys(MODE)) test("stays level, answers " + mode, async () => {
    begin(mode);
    given = props;
    Object.assign(kept, there);
    const V = await load(path);
    const v = host.open(new V());
    await host.advance(600_000);
    const early = host.held();
    await host.advance(3_600_000);
    if (process.env.HOST_TASKS) console.log([name, mode, early, host.held(), host.most(), v.errors.length, (v.errors[0] ?? "").slice(0, 90).replace(/\n/g, " "), JSON.stringify(host.who().slice(0, 3))].join(" | "));
    expect(v.errors).toEqual([]); // or it does nothing, and passes
    expect(host.held() - early).toBeLessThanOrEqual(5);
    expect(host.held()).toBeLessThan(HOST_LIMIT / 20);
    host.close(v);
    expect(host.held()).toBe(0);
  }, 60_000);
});

// The mods with the most work of their own, in the ways a window is really used.
for (const [name, path, props] of MODS.filter(([n]) => ["chat of a worker", "tasks", "plan", "spaces-chat", "projects-sidebar"].includes(n))) describe(name, () => {
  test("opened and closed many times leaves nothing", async () => {
    begin("slow");
    given = props;
    const V = await load(path);
    if (process.env.HOST_TASKS) console.log("at load:", JSON.stringify(host.who()));
    await host.advance(10_000); // what the module itself asks as it loads
    for (let i = 0; i < 40; i++) {
      const v = host.open(new V());
      await host.advance(1500 + i * 250);
      host.close(v);
      expect(host.held()).toBe(0);
    }
    expect(host.most()).toBeLessThan(HOST_LIMIT / 20);
  }, 60_000);

  test("a copy closed while it reads doesn't hold up the other one", async () => {
    begin("slow");
    given = props;
    const V = await load(path);
    const first = host.open(new V()), second = host.open(new V());
    await host.advance(4000);
    host.close(first);
    await host.advance(600_000);
    const early = host.held();
    await host.advance(3_600_000);
    expect(host.held() - early).toBeLessThanOrEqual(5);
    expect(host.held()).toBeLessThan(HOST_LIMIT / 20);
    host.close(second);
    expect(host.held()).toBe(0);
  }, 60_000);

  test("a night asleep isn't made up for at the wake", async () => {
    begin("quick");
    given = props;
    const V = await load(path);
    host.open(new V());
    await host.advance(600_000);
    const early = host.held(), most = host.most();
    host.asleep(8 * 3_600_000);
    await host.advance(60_000);
    expect(host.held() - early).toBeLessThanOrEqual(5);
    expect(host.most()).toBeLessThanOrEqual(most + 10);
  }, 60_000);
});

// The window as it is used, at Herdr's own limit: the tab bar, the spaces, Tasks and three chats, with one answer in ten
// cut off, for a night.
test("a whole window gets through a night with some of its work cut off", async () => {
  begin("quick");
  host.end();
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const share = Number(process.env.HOST_TASKS_SHARE ?? 0.1);
  host = hostTasks({ answer: (api, args) => (api === "watchFolder" || api === "nextCommand" ? "never" : random() < share ? "cut" : MODE.quick!(api, args)) });
  for (const name of ["tabs-tasks", "spaces-chat", "tasks", "chat", "chat", "chat"]) {
    const [, path, props] = MODS.find(([n]) => n === name)!;
    given = props;
    const V = await load(path);
    host.open(new V());
  }
  const hours: number[] = [];
  for (let i = 0; i < 9 && !host.refused.length; i++) { await host.advance(3_600_000); hours.push(host.held()); }
  if (process.env.HOST_TASKS) console.log(`window, ${share * 100} % cut off: held after each hour ${hours.join(" ")}; refused: ${host.refused[0] ?? "none"}`);
  expect(host.refused).toEqual([]);
  expect(Math.max(...hours)).toBeLessThan(HOST_LIMIT / 5);
}, 120_000);

test("the folders are asked for again when their answer never came (lib/dirs.js)", async () => {
  begin("quick");
  host.end();
  let n = 0;
  host = hostTasks({ answer: (api, args) => (api === "exec" && !n++ ? "cut" : MODE.quick!(api, args)) });
  const { dirs, dirsReady } = await import("../mods/plan/dirs.js");
  await host.advance(36_000);
  expect(n).toBe(1);
  dirs(); // a mod that never waits for the answer has it asked again too
  expect(n).toBe(2);
  let got: any;
  dirsReady().then((d: any) => { got = d; });
  await host.advance(1000);
  expect(n).toBe(2);
  expect(got?.tasks).toContain(HOME);
});

test("a look at the service that was cut off isn't the last one (lib/service.js)", async () => {
  begin("quick");
  host.end();
  let looks = 0;
  host = hostTasks({ answer: (api, args) => {
    if (api !== "readTextFile" || !String(args[0]).endsWith("service.json")) return MODE.quick!(api, args);
    return looks++ ? MODE.quick!(api, args) : "cut";
  } });
  const { watchService } = await import("../mods/tabs-tasks/service.js");
  host.open({ init: (_g: unknown, cx: any) => watchService(cx) });
  await host.advance(110_000);
  expect(looks).toBe(1);
  await host.advance(60_000);
  expect(looks).toBeGreaterThan(1);
});

test("a task read that never ends doesn't stop the dialog's live browser", async () => {
  begin("quick");
  host.end();
  let touched = 0;
  host = hostTasks({ limit: 1e6, answer: (api, args) => (api === "exec" && args[0] === "touch" ? (touched++, "cut") : "cut") });
  given = { panel: true, head: true, dialog: true };
  Object.assign(kept, OPENED);
  const V = await load("chat/main.js");
  const v = host.open(new V());
  await host.advance(60_000);
  expect(v.errors).toEqual([]);
  expect(touched).toBeGreaterThan(15); // every 3 s; the viewer ends after 15 s without one
});

describe("lib/repeat.js", () => {
  const open = (init: (cx: any) => void) => host.open({ init: (_g: unknown, cx: any) => init(cx) });
  const work = (after: number) => { host.end(); host = hostTasks({ answer: () => ({ after }) }); return host.call("exec"); };
  const quietly = async (fn: () => Promise<void>) => { const was = console.error, said: string[] = []; console.error = (...a: any[]) => { said.push(a.join(" ")); }; try { await fn(); } finally { console.error = was; } return said; };

  test("every skips its turn while the last one runs, and goes on after it", async () => {
    const exec = work(3500);
    let began = 0, now = 0, most = 0;
    open((cx) => every(cx, 1000, async () => { began++; most = Math.max(most, ++now); await exec(); now--; }));
    await host.advance(20_500);
    expect(most).toBe(1);
    expect(began).toBe(5);
  });
  test("every runs a job that waits for nothing at each turn", async () => {
    work(1);
    let n = 0;
    open((cx) => every(cx, 1000, () => { n++; }));
    await host.advance(10_500);
    expect(n).toBe(10);
  });
  test("a turn that never ends holds the next ones up for the limit only", async () => {
    work(1);
    let n = 0;
    open((cx) => every(cx, 1000, () => { n++; return new Promise(() => {}); }, { limit: 5000 }));
    await host.advance(16_500);
    expect(n).toBe(4);
  });
  test("a turn that fails is said once and doesn't stop the next", async () => {
    work(1);
    let n = 0;
    const said = await quietly(async () => {
      open((cx) => every(cx, 1000, async () => { n++; throw new Error("no luck"); }));
      await host.advance(3_500);
    });
    expect(n).toBe(3);
    expect(said.length).toBe(3);
  });
  test("a job cut off in the middle keeps its place under cx.spawn, and not under go", async () => {
    host.end();
    host = hostTasks({ answer: () => "cut" });
    const exec = host.call("exec");
    const v = open((cx) => { cx.timer.every(1000, (cx: any) => { cx.spawn(async () => { await exec(); }); }); });
    await host.advance(100_500);
    expect(host.held()).toBe(101);
    host.close(v);
    open((cx) => { cx.timer.every(1000, (cx: any) => { go(cx, async () => { await exec(); }); }); });
    await host.advance(100_500);
    expect(host.held()).toBe(1);
  });
  test("go gives the job's answer, and its cx is good after a wait", async () => {
    const exec = work(500);
    let got: unknown;
    open((cx) => { (go(cx, async (cx: any) => { await exec(); await cx.sleep(100); return "done"; }) as any).then((v: unknown) => { got = v; }); });
    await host.advance(1000);
    expect(got).toBe("done");
    expect(host.held()).toBe(0);
  });
  test("within gives the answer or what stands for a late one, and keeps no sleep", async () => {
    const exec = work(500);
    const got: unknown[] = [];
    open((cx) => {
      within(cx, 20_000, exec().then(() => "in time"), "late").then((v: unknown) => got.push(v));
      within(cx, 100, exec(), "late").then((v: unknown) => got.push(v));
      within(cx, 20_000, Promise.reject(new Error("no")), "late").catch((e: Error) => got.push(e.message));
    });
    await host.advance(1000);
    expect(got.sort()).toEqual(["in time", "late", "no"]);
    expect(host.held()).toBe(0);
  });
  test("past the limit the stand-in refuses, as Herdr does", async () => {
    host.end();
    host = hostTasks({ answer: () => "never", limit: 10 });
    const v = open((cx) => { cx.timer.every(1000, () => { void host.call("readTextFile")(); }); });
    await host.advance(20_000);
    expect(host.held()).toBe(10);
    expect(v.errors[0]).toContain("outstanding host task limit of 10");
  });
});

// Every repeating job goes through lib/repeat.js, and every mod with one is in the list above.
test("no mod has a timer of its own, or a cx.spawn in one", () => {
  const root = new URL("../", import.meta.url).pathname;
  const files = ["mods", "lib", "core"].flatMap((d) => (readdirSync(root + d, { recursive: true }) as string[]).map((f) => d + "/" + f))
    .filter((f) => f.endsWith(".js") && !/\/(repeat|bundle)\.js$|\/\.last\//.test(f));
  const own: string[] = [], spawns: string[] = [], timed = new Set<string>();
  for (const f of files) {
    const text = readFileSync(root + f, "utf8");
    if (/timer\.every\(/.test(text)) own.push(f);
    for (const m of text.matchAll(/(?<![.\w])every\(cx,/g)) {
      let depth = 0, end = m.index!;
      do { const c = text[end++]; if (c === "(") depth++; else if (c === ")") depth--; } while ((depth || end < m.index! + 7) && end < text.length);
      if (text.slice(m.index!, end).includes(".spawn(")) spawns.push(f + ":" + text.slice(0, m.index!).split("\n").length);
      if (f.startsWith("mods/")) timed.add(f.split("/")[1]!);
    }
  }
  expect(own).toEqual([]);
  expect(spawns).toEqual([]);
  expect([...timed].filter((m) => !MODS.some(([, p]) => p.startsWith(m + "/")))).toEqual([]);
});
