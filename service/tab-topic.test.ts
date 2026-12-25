// An unnamed Claude Code tab shows its session's topic (the terminal's title); a name the person gave stays.
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.HERDR_APP_HOME = mkdtempSync(join(tmpdir(), "shep-tab-topic-"));
const { Compat } = await import("./compat.ts");

const places = (name: string, shared: Record<string, unknown> = {}, labels: Record<string, string> = {}) => {
  const c = new Compat() as any;
  c.shared = { value: (k: string) => shared[k], set: async () => {} };
  const agent = { title: "Fix DNS", status: { state: "idle", app: "claude-code" }, labels };
  c.terminalsOf = (a: string) => (a === "t1" ? { ...agent, labels: { "herdr.role": "coordinator" } } : agent);
  return c.snapshot({ host: "mini", user: "me", machines: [], sections: [], rows: [], spaces: [{ id: "sp1", machine: null, folder: "/a", name: "a", assistant: "t1",
    tabs: [{ id: "tb1", name: "tb1", terminals: ["t1"] }, { id: "tb2", name, terminals: ["t5"] }] }] }).places[0];
};

test("an unnamed tab shows the topic, a named one its name", () => {
  expect(places("Claude Code").tabs[0]).toMatchObject({ name: "Fix DNS", named: false });
  expect(places("tb2").tabs[0]).toMatchObject({ name: "Fix DNS", named: false });
  expect(places("Research").tabs[0]).toMatchObject({ name: "Research", named: true });
});

test("Settings turns the topics off; an Assistant's tab and a task's agent never show one", () => {
  expect(places("Claude Code", { "tabbar.topics": false }).tabs[0]).toMatchObject({ name: "Claude Code", named: false });
  expect(places("Claude Code").assistantTab.name).toBe("Assistant");
  expect(places("Claude Code", {}, { "herdr.task": "x" }).tabs[0].name).toBe("Claude Code");
});
