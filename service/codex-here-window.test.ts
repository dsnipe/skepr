// The window's chat of a Codex on its shared server draws its notice, its list and a failed restart.
import { expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { HERE } from "../core/codex-here.js";

const none = async () => ({ code: 1, stdout: "", stderr: "" });
mock.module("herdr", () => fakeHerdr({ exec: none, hc: none, agents: () => [], panes: () => [], terminals: () => [], spaces: () => [], machines: () => [] }));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const { default: Chat } = await import("../mods/chat/main.js");
const theme = new Proxy({}, { get: () => "#000000" });
const drawn = (codexHere: any, status = "idle") => {
  const chat: any = Object.create(Chat.prototype);
  Object.assign(chat, { addr: "t9", codexHere, status: () => status });
  const seen: string[] = [];
  const walk = (n: any, depth = 0) => {
    if (depth > 40 || n == null) return;
    if (typeof n === "string") { seen.push(n); return; }
    for (const v of Array.isArray(n) ? n : n.kids ?? []) walk(v, depth + 1);
  };
  walk(chat.codexNotice(theme));
  return seen.join("\n");
};

test("it offers the restart, and waits while the agent works", () => {
  expect(drawn(null)).toContain(HERE.act);
  const busy = drawn(null, "working");
  expect(busy).toContain(HERE.working);
  expect(busy).not.toContain(HERE.act);
});

test("the pick list, and why it didn't work", () => {
  const list = drawn({ addr: "t9", list: [{ id: "0199aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee", title: "fix the cart", cwd: "/w", at: 1 }] });
  expect(list).toContain("fix the cart");
  expect(list).toContain(HERE.fresh);
  expect(drawn({ addr: "t9", error: "Codex didn't quit." })).toContain("Codex didn't quit.");
  expect(drawn({ addr: "t2", error: "another agent's" })).not.toContain("another agent's");
});
