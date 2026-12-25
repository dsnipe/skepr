// The window's chat (mods/chat) reads its log when its own file was written, not on every write in the folder
// (core/chat-poll.js). No window runs here, so gpui and herdr are stand-ins.
import { expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

const watches: ((paths: string[]) => void)[] = [];
mock.module("herdr", () => fakeHerdr({
  settings: () => ({}), theme: () => ({}), shared: () => undefined, setShared: () => {}, agents: () => [], panes: () => [],
  terminals: () => [], spaces: () => [], machines: () => [], knownAgents: () => [], props: () => ({}), window: () => ({ platform: "linux" }),
  home: () => "/nonexistent-home", appHome: () => "/nonexistent-app",
  exec: async () => ({ code: 1, stdout: "", stderr: "" }), hc: async () => ({ code: 1, stdout: "", stderr: "" }),
  readTextFile: async () => null, writeTextFile: async () => {},
  watchFolder: () => new Promise((done: (p: string[]) => void) => watches.push(done)),
}));
const el = () => ({});
mock.module("gpui-kit", () => fakeGpuiKit({ View: class {}, div: el, svg: el, image: el }));
mock.module("gpui-base", () => fakeGpuiBase({ v_flex: el, h_flex: el, v_virtual_list: el, Scrollbar: el, TextView: { markdown: el } }));
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const { default: Chat } = await import("../mods/chat/main.js");
const tick = () => Bun.sleep(1);

test("another chat's write starts no read; its own does, and the watch goes on", async () => {
  const c: any = Object.create(Chat.prototype);
  Object.assign(c, { addr: "t1", machine: null, path: "/logs/p/aaa.jsonl", start: 0, pending: [], readAt: 0, seenLogs: new Set() });
  expect(c.readDue(false)).toBe(true); // the first look
  c.armWatch();
  c.armWatch();
  expect(watches.length).toBe(1);
  watches[0](["/logs/p/bbb.jsonl"]);
  await tick();
  expect(c.readDue(false)).toBe(false);
  expect(c.newLog).toBe(true); // a log not heard of before: looked for again
  expect(watches.length).toBe(2);
  const heard = c.heard;
  const rung = c.rung(heard);
  watches[1](["/logs/p/aaa.jsonl"]);
  await rung;
  expect(c.readDue(false)).toBe(true);
  expect(c.readDue(false)).toBe(false);
  // nothing written for a while: read all the same
  c.readAt -= 60_000;
  expect(c.readDue(false)).toBe(true);
  // closed: no watch is armed again
  c.closed = true;
  watches.at(-1)!(["/logs/p/aaa.jsonl"]);
  await tick();
  expect(watches.length).toBe(3);
});
