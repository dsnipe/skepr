// The next-wait key (SF-269) when its lists are behind (lib/next-wait.js, SF-314): one "Nothing waits on you" however
// often it is pressed, gone once something waits, and never said from a list that hasn't been read again.
import { afterEach, beforeEach, expect, mock, setSystemTime, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

let kept: Record<string, any> = {}, ran: any[] = [], reads = 0, digest = 0, hung = false, groups: any[] = [], now = Date.parse("2027-01-01T10:00:00Z");
mock.module("herdr", () => fakeHerdr({
  agents: () => [], panes: () => [], terminals: () => [], spaces: () => [], machines: () => [],
  appHome: () => "/nonexistent-app", home: () => "/nonexistent-home", settings: () => ({}), focused: () => ({ pane: "p1" }),
  shared: (k: string) => kept[k], setShared: (k: string, v: any) => { kept[k] = v; },
  layout: () => ({ floating: [{ content: { mod: "toasts" } }] }), run: (name: string) => { ran.push(name); },
  notify: () => "n", playSound: () => {}, watchFolder: () => new Promise(() => {}), nextCommand: () => new Promise(() => {}),
  readTextFile: async () => null, writeTextFile: async () => {},
  exec: async (cmd: string, args: string[] = []) => {
    if (cmd === "python3" && args[1]?.startsWith("# herdr-list-all")) {
      reads++;
      if (hung) return new Promise<never>(() => {});
      return { code: 0, stdout: `${Date.now()} ${Date.now()} d${++digest}\n${JSON.stringify(groups)}`, stderr: "" };
    }
    return { code: 0, stdout: args.includes("auto") ? "[]" : "", stderr: "" };
  },
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());

const { nextWait } = await import("../mods/tabs-tasks/next-wait.js");
const { startInbox } = await import("../mods/tabs-tasks/inbox.js");

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
let turns: any[] = [];
const cx: any = {
  spawn: (fn: any) => { void Promise.resolve(fn(cx)).catch(() => {}); }, notify: () => {},
  sleep: async (ms: number) => { setSystemTime(new Date(now += ms)); await settle(); },
  timer: { every: (_ms: number, fn: any) => { turns.push(fn); }, after: () => {} },
};
const press = async () => { nextWait(cx); await settle(); };
const titles = () => (kept.toasts ?? []).map((t: any) => t.title);
const merge = { kind: "merge", machine: null, folder: "/shop-site", ref: "PA-1" };
const ready = [{ folder: "/shop-site", name: "shop-site", tasks: [{ id: 1, ref: "PA-1", title: "A", state: "ready", status: "ready" }] }];

beforeEach(() => {
  // past the last look, so each test reads for itself
  setSystemTime(new Date(now += 60000));
  kept = {}; ran = []; reads = 0; hung = false; groups = []; turns = [];
});
afterEach(() => setSystemTime());

test("three presses with nothing waiting give one toast and one read", async () => {
  await press();
  await press();
  await press();
  expect(titles()).toEqual(["Nothing waits on you"]);
  expect(reads).toBe(1);
  expect(ran).toEqual([]);
});

test("a wait that arrives takes the toast away", async () => {
  await press();
  expect(titles()).toEqual(["Nothing waits on you"]);
  startInbox(cx);
  await settle();
  kept["inbox.tasks"] = [merge];
  setSystemTime(new Date(now += 1000));
  for (const turn of turns) turn(cx);
  await settle();
  expect(titles()).toEqual([]);
});

test("a wait not yet in the tab bar's list is read and opened", async () => {
  groups = ready;
  await press();
  expect(ran).toEqual(["layout.select", "layout.show"]);
  expect(kept["tasks.turn"].pane).toBe("p1");
  expect(titles()).toEqual([]);
});

test("a wait already listed opens at once, with no read, and takes an old toast away", async () => {
  await press();
  reads = 0;
  kept["inbox.tasks"] = [merge];
  nextWait(cx);
  expect(ran).toEqual(["layout.select", "layout.show"]);
  expect(titles()).toEqual([]);
  expect(reads).toBe(0);
});

test("a press while it still looks starts no second read and no second toast", async () => {
  nextWait(cx);
  nextWait(cx);
  await settle();
  expect(titles()).toEqual(["Nothing waits on you"]);
  expect(reads).toBe(1);
});

test("a read that doesn't end is not what a later press goes by", async () => {
  hung = true;
  await press();
  for (let i = 0; i < 30; i++) await settle(); // the 3 s it waits for the read
  expect(titles()).toEqual(["Nothing waits on you"]);
  setSystemTime(new Date(now += 30000));
  hung = false;
  groups = ready;
  await press();
  expect(ran).toEqual(["layout.select", "layout.show"]);
  expect(titles()).toEqual([]);
});
