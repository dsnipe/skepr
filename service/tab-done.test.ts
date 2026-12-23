// SF-84: a tab's agent that finished shows a "done" dot (web/plugins/coordinators). Reading its chat clears it: the page
// marks the terminal read at its turn (core label herdr.chat.read), as it marks an Assistant's, and a newer reply brings it back.
import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { doneToMark } from "../web/src/read-marks.ts";

const dir = mkdtempSync(join(tmpdir(), "shep-tab-done-"));
process.env.HERDR_APP_HOME = dir;
const calls = join(dir, "hc-calls");
writeFileSync(join(dir, "hc"), `#!/bin/sh\necho "$@" >> '${calls}'\n`);
chmodSync(join(dir, "hc"), 0o755);
const { Compat } = await import("./compat.ts");
const { act } = await import("./actions.ts");

const stateOf = (turn: number, labels: Record<string, string>, seen: Record<string, number> = {}) => {
  const c = new Compat() as any;
  c.shared = { value: (k: string) => (k === "chat.seen" ? seen : undefined), set: async () => {} };
  c.terminalsOf = () => ({ status: { state: "done" }, turn, labels });
  const p = c.snapshot({ host: "mini", user: "me", machines: [], sections: [], rows: [], spaces: [{ id: "sp1", machine: null, folder: "/a", name: "a", assistant: "t1", tabs: [{ id: "tb2", name: "Research", terminals: ["t5"] }] }] }).places[0];
  return [p.assistantTab.state, p.tabs[0].state];
};

test("done until its turn is read, on a page (the label) or in the window (chat.seen)", () => {
  expect(stateOf(4, {})).toEqual(["done", "done"]);
  expect(stateOf(4, { "herdr.chat.read": "4" })).toEqual(["idle", "idle"]);
  expect(stateOf(4, {}, { t1: 4, t5: 4 })).toEqual(["idle", "idle"]);
  expect(stateOf(5, { "herdr.chat.read": "4" }, { t1: 4, t5: 4 })).toEqual(["done", "done"]);
});

test("the page marks a done tab's chat once per reply, only while it is shown", () => {
  const snap = (state: string, turn: number) => ({ places: [{ tabs: [{ term: "t:t5", state, turn }] }] }) as any;
  const asked = new Map<string, number>();
  expect(doneToMark(snap("done", 4), [], asked)).toEqual({});
  expect(doneToMark(snap("done", 4), ["t:t5"], asked)).toEqual({ "t:t5": 4 });
  expect(doneToMark(snap("done", 4), ["t:t5"], asked)).toEqual({});
  expect(doneToMark(snap("working", 4), ["t:t5"], asked)).toEqual({});
  expect(doneToMark(snap("done", 5), ["t:t5"], asked)).toEqual({ "t:t5": 5 });
});

test("a read of a finished agent that is no Assistant labels it; a working one is left alone", async () => {
  process.env.SHEPHERDR_HC = join(dir, "hc");
  const hub = (state: string) => ({ terminals: new Map([["t5", { address: "t5", turn: 4, status: { state }, labels: {} }]]) }) as any;
  writeFileSync(calls, "");
  await act(hub("working"), { type: "read", addr: "t5" }, new Compat());
  expect(readFileSync(calls, "utf8")).toBe("");
  await act(hub("done"), { type: "read", addr: "t5" }, new Compat());
  expect(readFileSync(calls, "utf8")).toBe("label t5 herdr.chat.read=4\n");
});
