// The parts the fake world of tab-names.test.ts stands in for: a send held back in its turn, and a tab's chat panes.
import { expect, test } from "bun:test";
import { sendTyped, SETTLE } from "../core/send.js";
import { spacesFromDoc } from "../core/spaces.js";

test("sendTyped asks free() just before the paste and types nothing when it says no", async () => {
  const calls: string[][] = [];
  const io = { hc: async (args: string[]) => { calls.push(args); return { code: 0, stdout: "{}", stderr: "" }; }, sleep: async () => {} };
  const r: any = await (sendTyped as any)(io, "t1", "claude", "/rename Web", SETTLE, false, false, async () => false);
  expect(r).toMatchObject({ code: 1, held: true });
  expect(calls).toEqual([]);
});

test("a tab's chat panes come with it", () => {
  const doc = { spaces: [{ id: "sp1", tabs: [{ id: "tb1", root: { children: [{ type: "block", id: "p7", content: { mod: "chat", props: { terminal: "t1" } } }] } }] }] };
  expect((spacesFromDoc as any)(doc)[0].tabs[0]).toMatchObject({ terminals: ["t1"], chats: ["p7"] });
});
