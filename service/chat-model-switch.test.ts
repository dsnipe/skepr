// The window's model menu (mods/chat applyPick, SF-95): the pick goes into the running agent as its own commands, after
// its turn when it is busy; only another agent or permission mode restarts it. The methods are run as main.js has them.
import { expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as LS from "../core/live-switch.js";
import * as agent from "../core/agents.js";

// lib/repeat.js imports "herdr" (lib/host-full.js): loaded after the stand-ins.
mock.module("herdr", () => fakeHerdr({}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
const { within } = await import("../lib/repeat.js");

const src = readFileSync(join(import.meta.dir, "..", "mods", "chat", "main.js"), "utf8");
const method = (name: string) => {
  const m = new RegExp(`\n  ((?:async )?${name}\\([^)]*\\) \\{(?:\n.*?)*?\n  \\})\n`).exec(src);
  if (!m) throw new Error(`no ${name}() in mods/chat/main.js`);
  return m[1];
};

function chat(state = "idle") {
  let screen = "";
  const ran: string[] = [], restarted: unknown[] = [];
  const hc = async (args: string[]) => {
    ran.push(args.join(" "));
    if (args[0] === "send") screen += `❯ ${args[2]}\n  Set effort level to ${args[2].split(" ")[1]}\n`;
    return { code: 0, stdout: args[0] === "read" ? screen : args[0] === "get" ? JSON.stringify({ labels: { "herdr.task": "SF-1" }, cwd: "/w" }) : "" };
  };
  const exec = async (cmd: string, args: string[] = []) => {
    if (cmd !== "sh") ran.push(`herdr-task ${args.join(" ")}`);
    return { code: cmd === "sh" ? 1 : 0, stdout: "", stderr: "" };
  };
  const deps = { LS, within, agent: { ...agent, NAMES: agent.NAMES }, hc, personHc: hc, exec, openCard: () => null, toast: (x: any) => ran.push(`toast ${x.body}`), plainError: (e: any) => e.message, appHome: () => "/app", terminals: () => [] };
  const names = ["applyPick", "runsOn", "drainSwitch", "switchIo", "keepPick", "drainQueue", "waitSwitch", "makeSwitch", "sendTaken", "taking", "sending"];
  const obj = new Function(...Object.keys(deps), `return { ${names.map(method).join(",\n")} };`)(...Object.values(deps));
  const self: any = Object.assign(obj, {
    addr: "t2", kind: "claude", phase: "ready", asks: [], pending: [], queue: [], dflt: {}, path: "/x/11111111-2222-3333-4444-555555555555.jsonl", machine: null, thread: false, switchWait: null, switching: null,
    state, status() { return this.state; }, current: () => ({ agent: "claude", model: "claude-opus-5-5", alias: "claude-opus-5-5", effort: "high", fast: false, perm: "bypassPermissions" }),
    restartOn: (p: unknown) => restarted.push(p), saveSoon: () => {}, peers: () => [], tell: () => {}, speaks: () => false, deliver: (m: any) => ran.push(`deliver ${m.text}`),
  });
  const jobs: Promise<unknown>[] = [];
  const cx: any = { notify: () => {}, sleep: async () => {}, timer: { after: () => {} }, spawn: (f: any) => jobs.push(f(cx) ?? new Promise((r) => setTimeout(r, 5))) }; // go (lib/repeat.js) gives cx.spawn nothing to wait for
  const done = () => Promise.all(jobs);
  return { self, cx, ran, restarted, done, sends: () => ran.filter((c) => c.startsWith("send")) };
}
const pick = { agent: "claude", model: agent.rowFor("claude", { model: "claude-opus-5-5", alias: "claude-opus-5-5" }), effort: "low", fast: false, perm: "bypassPermissions" };

test("an idle agent gets its own command, no restart", async () => {
  const c = chat();
  c.self.applyPick(pick, c.cx);
  await c.done();
  expect(c.sends()).toEqual(["send t2 /effort low"]);
  expect(c.restarted).toEqual([]);
  // kept for a later resume: on the terminal, and on the task's record of this agent
  expect(c.ran.find((x) => x.startsWith("label t2 herdr.argv="))).toContain('"effort":"low"');
  expect(c.ran.find((x) => x.startsWith("herdr-task "))).toMatch(/^herdr-task switch SF-1 --folder \/w --record --terminal t2 --pick /);
});

test("picking what already runs takes a waiting switch back", async () => {
  const c = chat("working");
  c.self.applyPick(pick, c.cx);
  c.self.applyPick({ ...pick, effort: "high" }, c.cx);
  c.self.state = "idle";
  c.self.drainSwitch(c.cx);
  await c.done();
  expect(c.sends()).toEqual([]);
});

test("a busy agent gets it after its turn, before the held messages", async () => {
  const c = chat("working");
  c.self.queue = [{ text: "next" }];
  c.self.applyPick(pick, c.cx);
  c.self.drainSwitch(c.cx);
  expect(c.sends()).toEqual([]);
  c.self.state = "idle";
  c.self.drainSwitch(c.cx);
  c.self.drainQueue(c.cx);
  expect(c.ran.some((x) => x.startsWith("deliver"))).toBe(false);
  await c.done();
  expect(c.sends()).toEqual(["send t2 /effort low"]);
  c.self.drainQueue(c.cx);
  expect(c.ran.at(-1)).toBe("deliver next");
});

test("another permission mode or CLI has no in-session switch: it restarts", () => {
  const c = chat();
  c.self.applyPick({ ...pick, perm: "plan" }, c.cx);
  c.self.applyPick({ ...pick, agent: "codex" }, c.cx);
  expect(c.restarted.length).toBe(2);
  expect(c.sends()).toEqual([]);
});
