// The web's reader of one terminal's agent log (core/chat-reader.js): what it makes of FIND's answer.
import { expect, test } from "bun:test";
import { ChatReader } from "./chat-reader.js";

const at = async (found, t) => {
  const r = new ChatReader({ sh: async () => ({ stdout: found + "\n", code: 0 }) }, "t1");
  await r.locate(t);
  return r;
};
const codex = (more) => ({ state: "live", foreground: { name: "codex", pid: 5 }, ...more });

test("a Codex running through its daemon is said so, never an empty chat (SF-103)", async () => {
  for (const t of [codex({ status: { app: "codex", state: "idle" }, turn: 1 }), codex({ status: { app: "codex", state: "working" }, turn: 22 })]) {
    const r = await at("daemon", t);
    expect([r.state, r.conv, r.path]).toEqual(["daemon", null, null]);
  }
  // still on its start screen (trust this folder, an update): the empty chat with its card, as any Codex
  expect((await at("daemon", codex({}))).state).toBe("pending");
});
