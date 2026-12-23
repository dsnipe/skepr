// Which machines the window's inbox reads (lib/inbox.js readTasks, here through a mod's copy): the names in tasks/.remote
// that are machines, never a sidecar such as "<machine>.secret" (SF-132), each asked without waiting for the others.
import { describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

let remote = "vmb\nvmb.secret\n";
let calls: string[] = [], shown: Record<string, any> = {};
let slow: (r: any) => void = () => {};
const list = (machine: string) => JSON.stringify([{ folder: "/w", name: "shop", tasks: [{ id: 1, title: machine, state: "ready", status: "ready" }] }]);
const herdr = {
  agents: () => [], panes: () => [], terminals: () => [], spaces: () => [], machines: () => [], props: () => undefined,
  appHome: () => "/app", home: () => "/h", settings: () => ({}), layout: () => ({}),
  shared: (k: string) => shown[k], setShared: (k: string, v: any) => { shown[k] = v; },
  watchFolder: () => new Promise(() => {}), readTextFile: async () => null, writeTextFile: async () => {},
  exec: async (cmd: string, args: string[]) => {
    const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
    if (cmd === "sh") return ok(args[1].includes('"$SHEP_TASKS/.remote"') ? remote : "");
    // list-all.js's shared reader: ["-c", script, herdr-task, machine, ...]; "0 0" is its read's times, long ago.
    const reader = cmd === "python3";
    const machine = (reader ? args[3] : args[0] === "--on" ? args[1] : "") || "here";
    calls.push(`${machine} ${args.includes("auto") ? "auto" : "list"}`);
    if (args.includes("auto")) return ok("[]");
    const out = (s: string) => ok(`0 0\n${s}`);
    if (machine === "broken") return out(JSON.stringify([{ tasks: [{ id: 1, state: "ready", status: "ready", live: 5 }] }]));
    if (machine === "slow") return new Promise((r) => { slow = () => r(out(list(machine))); });
    return out(list(machine));
  },
};
mock.module("herdr", () => fakeHerdr(herdr));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({}));
const { startInbox } = await import("../mods/workspace-status-chat/inbox.js");

const timers: Record<number, (cx: any) => void> = {};
const cx: any = { spawn: (f: any) => void f(cx), sleep: () => new Promise(() => {}), timer: { every: (ms: number, f: any) => { timers[ms] = f; }, after: () => {} } };
const settle = () => new Promise((r) => setTimeout(r, 20));
const published = () => (shown["inbox.tasks"] ?? []).map((t: any) => t.machine ?? "here");

describe("the window's inbox reads the machines in tasks/.remote", () => {
  test("a sidecar file beside a machine is not polled as a machine", async () => {
    startInbox(cx);
    await settle();
    expect([...calls].sort()).toEqual(["here auto", "here list", "vmb auto", "vmb list"]);
    expect(published()).toEqual(["here", "vmb"]);
  });

  test("a slow machine holds up no other, and still one read at a time", async () => {
    remote = "slow\nvmb\n";
    calls = [];
    shown = {};
    timers[20000](cx);
    await settle();
    expect(calls).toContain("vmb auto"); // while "slow" has not answered
    expect(published()).toEqual(["here", "vmb"]);
    const before = calls.length;
    timers[20000](cx); // the next read is due: the one still waiting is the read
    await settle();
    expect(calls.length).toBe(before);
    slow(null);
    await settle();
    expect(published()).toEqual(["here", "slow", "vmb"]);
  });

  test("a machine whose answer breaks the read does not end it while others are still asked", async () => {
    remote = "broken\nslow\n";
    calls = [];
    timers[20000](cx);
    await settle();
    const before = calls.length;
    timers[20000](cx);
    await settle();
    expect(calls.length).toBe(before);
    slow(null);
  });
});
