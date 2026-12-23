// SF-72: a worker's <herdr-ask> line in the web's chat, through the service: it stays red with its button while the task
// still holds the question, however the task reads (a question to the Assistant is Working for its first ten minutes),
// and is calm once herdr-task drops it (answered). The rows are what service/model.ts builds (its `ask` field).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Compat } from "./compat.ts";

const at = (s: number) => Date.UTC(2026, 10, 6, 9, 0, s);
const ask = (id: string, ref: string, s: number, text: string, want?: string) => ({ kind: "news", id, at: at(s), ref, event: "ask", text: `${ref} asks: ${text}`, ...(want ? { want } : {}) });
const needsYou = (id: string, ref: string, s: number) => ({ kind: "news", id, at: at(s), ref, event: "needs-you", text: `${ref} needs you: Waits (T)` });
const row = (ref: string, section: string, o: object = {}) => ({ ref, title: "T", space: "local/s1", section, worker: `t-${ref}`, ...o });

function newsOf(items: any[], rows: any[]) {
  const compat = new Compat() as any;
  compat.rows = rows;
  const chat = compat.chat("p:local:s1", { conv: { items }, start: 0, machine: null, addr: "t9", kind: "claude" }, { template: "herdr-assistant" });
  return chat.messages.filter((m: any) => m.news).map((m: any) => ({ id: m.id, ...m.news }));
}

test("working for the Assistant's ten minutes with the question on it: red, with One more round", () => {
  const [n] = newsOf([ask("a1", "SF-1", 1, "Out of rounds: more? (x) · Suggested answer: yes", "review-more")], [row("SF-1", "working", { ask: { to: "assistant", want: "review-more", at: 1 } })]);
  expect(n).toMatchObject({ ask: true, live: true, act: "round", text: "Out of rounds: more? (x)", suggest: "yes" });
});

test("its needs-you line afterwards does not end it; only an answer does", () => {
  const items = [ask("a1", "SF-1", 1, "Keep it? · Suggested answer: Yes"), needsYou("n2", "SF-1", 700)];
  const held = newsOf(items, [row("SF-1", "needs", { ask: { to: "assistant", at: 1 } })]);
  expect(held.map((n: any) => [n.id, n.live, n.act])).toEqual([["a1", true, "suggest"], ["n2", true, undefined]]);
  const answered = newsOf(items, [row("SF-1", "needs")]);
  const calm = answered.find((n: any) => n.id === "a1");
  expect(calm.live).toBeUndefined();
  expect(calm.act).toBeUndefined();
});

test("no button to send a suggestion to a worker that is gone", () => {
  const [n] = newsOf([ask("a1", "SF-1", 1, "Keep it? · Suggested answer: Yes")], [row("SF-1", "working", { worker: null, ask: { to: "assistant", at: 1 } })]);
  expect(n).toMatchObject({ live: true });
  expect(n.act).toBeUndefined();
});

test("the model gives its rows the held question", () => {
  expect(readFileSync(join(import.meta.dir, "model.ts"), "utf8")).toContain("ask: task.ask ? {");
});
