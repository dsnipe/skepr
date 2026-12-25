// SF-195: the web app speaks the window's words. With Calm look on, each tab's session comes with who it is (core/roles.js)
// and what it says (core/session-state.js); off, the snapshot is as before.
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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

test("a lead moved beside the Assistant's chat: the tab is there once, as the Assistant's, and its asks still come", () => {
  // an Assistant opened from its slot has no terminal in the layout: a label, or only its chat's pane, ties it to its tab
  for (const labels of [{ "herdr.coordinator.tab": "tb1" }, { "herdr.chat": "c1" }] as Record<string, string>[]) {
    const c = new Compat() as any, ts: Record<string, any> = { t1: session("t1", "idle", { "herdr.role": "coordinator", ...labels }), t8: session("t8", "idle"), t6: session("t6", "idle") };
    c.shared = { value: () => undefined, set: async () => {} };
    c.terminalsOf = (a: string) => ts[a]; c.terminalsAll = () => Object.values(ts);
    const tabs = [{ id: "tb1", name: "Assistant", terminals: ["t8"], chats: ["c1"] }, { id: "tb2", name: "Notes", terminals: ["t6"] }];
    const p = c.snapshot({ host: "mini", user: "me", machines: [], sections: [], rows: [], spaces: [{ ...space, tabs }] }).places[0];
    expect([p.assistantTab.id, p.tabs.map((t: any) => t.id)]).toEqual(["tb1", ["tb2"]]);
    expect(c.addrOf("t:t8")).toBe("t8");
  }
});

test("the agents in the Assistant's tab end with it: its close is told their names; another split tab's asks come too", async () => {
  const { act } = await import("./actions.ts");
  const claude = { argv: ["claude"], foreground: { name: "claude", argv: ["claude"] } };
  const ts: Record<string, any> = { t1: session("t1", "idle", { "herdr.role": "coordinator", "herdr.coordinator.tab": "tb1" }, claude), t8: session("t8", "working", { "herdr.chat": "c2" }, claude),
    t3: session("t3", "idle", {}, { foreground: { name: "zsh" } }), t6: session("t6", "idle", {}, claude), t7: session("t7", "blocked", {}, claude) };
  const c = new Compat() as any;
  c.shared = { value: (k: string) => (k === "projects-sidebar.leads" ? ["t8"] : undefined), set: async () => {} };
  c.terminalsOf = (a: string) => ts[a]; c.terminalsAll = () => Object.values(ts);
  const count = (tabs: any[]) => {
    c.snapshot({ host: "mini", user: "me", machines: [], sections: [], rows: [], spaces: [{ ...space, tabs }] });
    return act({ terminals: new Map(Object.entries(ts)) } as any, { type: "assistant-close", place: "sp1", mode: "count" }, c);
  };
  const notes = { id: "tb2", name: "Notes", terminals: ["t6", "t7"] };
  // the lead behind its chat, and a shell, which is no agent
  expect(await count([{ id: "tb1", name: "Assistant", terminals: ["t1", "t3"], chats: ["c2"] }, notes])).toEqual({ ok: true, workers: 0, beside: ["Lead"] });
  expect(c.addrOf("t:t7")).toBe("t7");
  expect(c.last.places[0].tabs.map((t: any) => [t.id, t.beside])).toEqual([["tb2", ["Claude Code"]]]); // the one Notes shows isn't named
  expect(await count([{ id: "tb1", name: "Assistant", terminals: ["t1"] }, notes])).toEqual({ ok: true, workers: 0, beside: [] });
});

test("closing another machine's Assistant closes its tab there, never this computer's tab of the same id", async () => {
  const { act } = await import("./actions.ts");
  const dir = join(process.env.HERDR_APP_HOME!, "mods", "coordinator"), ran = join(dir, "ran");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "close.sh"), `echo "$@" >> '${ran}'\n`);
  const t = session("vm-demo/t1", "idle", { "herdr.role": "coordinator", "herdr.coordinator.tab": "tb1" });
  const c = new Compat() as any;
  c.shared = { value: () => undefined, set: async () => {} };
  c.terminalsOf = (a: string) => (a === t.address ? t : null); c.terminalsAll = () => [t];
  const close = (tabs: any[]) => {
    c.snapshot({ host: "mini", user: "me", machines: [], sections: [], rows: [], spaces: [{ ...space, id: "vm-demo/sp1", machine: "vm-demo", assistant: t.address, tabs }] });
    return act({ terminals: new Map([[t.address, t]]) } as any, { type: "assistant-close", place: "vm-demo/sp1", mode: "keep" }, c);
  };
  await close([{ id: "vm-demo/tb1", name: "Assistant", terminals: [t.address] }]);
  expect(readFileSync(ran, "utf8")).toBe("vm-demo/tb1 vm-demo/t1 keep\n");
  await expect(close([])).rejects.toThrow(); // its tab isn't known: nothing is closed
  expect(readFileSync(ran, "utf8")).toBe("vm-demo/tb1 vm-demo/t1 keep\n");
});
