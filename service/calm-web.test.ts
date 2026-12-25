// SF-195: the web app speaks the window's words. With Calm look on, each tab's session comes with who it is (core/roles.js)
// and what it says (core/session-state.js); off, the snapshot is as before.
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.HERDR_APP_HOME = mkdtempSync(join(tmpdir(), "skepr-calm-web-"));
const { Compat } = await import("./compat.ts");

const session = (address: string, state: string, labels: Record<string, string> = {}, more: object = {}) =>
  ({ address, state: "live", status: { state }, turn: 1, labels, ...more });
const sessions: Record<string, any> = {
  t1: session("t1", "working", { "herdr.role": "coordinator" }),
  t5: session("t5", "blocked", { "herdr.task": "shop#4" }),
  t6: session("t6", "error", { "herdr.role": "reviewer" }),
  t7: session("t7", "done", { "herdr.own-role": "Designer" }),
  t8: session("t8", "idle"),
};
const space = { id: "sp1", machine: null, folder: "/dev/shop-site", name: "shop-site", assistant: "t1", tabs:
  ["t5", "t6", "t7", "t8"].map((a, i) => ({ id: `tb${i + 2}`, name: a === "t8" ? "docs lookup" : `Session ${i}`, terminals: [a] })) };

function place(shared: Record<string, unknown>, over: object = {}) {
  const c = new Compat() as any;
  c.shared = { value: (k: string) => shared[k], set: async () => {} };
  c.terminalsOf = (a: string) => sessions[a];
  return c.snapshot({ host: "mini", user: "me", machines: [], sections: [], rows: [], spaces: [{ ...space, ...over }] }).places[0];
}
const brief = (x: any) => [x.who?.role ?? null, x.who?.on ?? null, x.say?.word ?? null];

test("Calm look on: the role and the state word of each tab, as the window has them", () => {
  const p = place({ "look.calm": true });
  expect(brief(p.assistantTab)).toEqual(["Assistant", null, "working"]);
  expect(p.tabs.map(brief)).toEqual([["Worker", "Session 0", "question"], ["Reviewer", "Session 1", "error"],
    ["Designer", "Session 2", "ready"], [null, "docs lookup", null]]);
});

test("a lead is who the window's left panel says, one that is the Assistant says both", () => {
  const p = place({ "look.calm": true, "projects-sidebar.leads": ["t1", "t8"] });
  expect(p.assistantTab.who.role).toBe("Assistant · Lead");
  expect(p.tabs[3].who).toEqual({ role: "Lead", on: "docs lookup" });
});

test("an Assistant with no session yet is still the Assistant, and says nothing", () => {
  const p = place({ "look.calm": true }, { assistant: null, tabs: [] });
  expect(brief(p.assistantTab)).toEqual(["Assistant", null, null]);
});

test("a finished turn read in the window says nothing; a card's question shows", () => {
  expect(place({ "look.calm": true, "chat.seen": { t7: 1 } }).tabs[2].say).toBeNull();
  expect(place({ "look.calm": true, "inbox.asks": [{ terminal: "t8" }] }).tabs[3].say.word).toBe("question");
});

test("a tab with two sessions says what either of them does, as the window's", () => {
  const split = { tabs: [{ id: "tb2", name: "Session 0", terminals: ["t8", "t6"] }] };
  // the tab's own session is idle: its pane header says nothing, the tab adds the other's word (web/src/calm.tsx tabSay)
  const t = place({ "look.calm": true }, split).tabs[0];
  expect([t.say, t.more.map((s: any) => s.word)]).toEqual([null, ["error"]]);
});

test("Calm look off: no new field, the snapshot is as it was", () => {
  const p = place({});
  for (const t of [p.assistantTab, ...p.tabs]) { expect(t).not.toHaveProperty("who"); expect(t).not.toHaveProperty("say"); }
});
