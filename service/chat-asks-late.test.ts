// The chat's ask reads (SF-177): one given up on that answers late must not end an ask a later one found.
import { expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

let lists: (() => Promise<any>)[] = [];
const ok = (stdout: string) => ({ code: 0, stdout, stderr: "" });
mock.module("herdr", () => fakeHerdr({
  exec: async () => lists.shift()!(), readTextFile: async () => null, shared: () => undefined, setShared: () => {},
  terminals: () => [], agents: () => [], panes: () => [], spaces: () => [], machines: () => [], settings: () => ({}),
  appHome: () => "/app", home: () => "/h",
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const { default: Chat } = await import("../mods/chat/main.js");
const { Once } = await import("../mods/chat/once.js");

test("a late list of asks doesn't end one a later read found", async () => {
  const ended: string[] = [];
  const chat: any = Object.assign(Object.create(Chat.prototype), {
    asksOnce: new Once(0), asks: [], addr: "t1", askDir: "/asks", cards: { keep() {} },
    askAlert() {}, askEnded: (a: any) => ended.push(a.id),
  });
  let late: (r: any) => void = () => {};
  lists = [() => new Promise((r) => { late = r; }), async () => ok("t1.100.5.json\n")];
  const cx = { notify() {} };
  const first = chat.readAsks(cx);
  await chat.readAsks(cx);
  late(ok(""));
  await first;
  expect(chat.asks.map((a: any) => a.id)).toEqual(["t1.100.5"]);
  expect(ended).toEqual([]);
});
