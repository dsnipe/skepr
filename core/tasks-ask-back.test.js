// SF-80: a question its worker asked waits on nobody while the worker is at work on a turn begun since.
import { expect, test } from "bun:test";
import { place } from "./tasks.js";

const NOW = 1_800_000_000_000, AT = NOW - 4 * 3600e3;
const task = { id: 1, state: "running", waits: "Which endpoint?", ask: { at: AT, to: "person", text: "Which endpoint?" } };
const at = (status, since, role = "worker") => place(null, task, { now: NOW, live: [{ address: "t1", status, since, role }] });

test("a turn begun after the question is Working", () => {
  expect(at("working", AT + 60e3)).toMatchObject({ section: "working", needs: null });
});
test("the turn it asked in, and an agent at rest, leave the question the person's", () => {
  expect(at("working", AT - 5e3)).toMatchObject({ section: "needs", needs: "question" });
  expect(at("idle", AT + 60e3)).toMatchObject({ section: "needs", needs: "question" });
  expect(at("working", 0)).toMatchObject({ section: "needs", needs: "question" });
  expect(at("working", AT + 60e3, "reviewer")).toMatchObject({ section: "needs", needs: "question" });
});
test("a dialog on its screen stays, asked before or after", () => {
  expect(at("blocked", AT + 60e3)).toMatchObject({ section: "needs", needs: "asks" });
});
test("said ready with a question open, it stays the person's", () => {
  const p = place(null, { ...task, state: "ready" }, { now: NOW, live: [{ address: "t1", status: "working", since: AT + 60e3, role: "worker" }] });
  expect(p).toMatchObject({ section: "needs", needs: "question" });
});
test("a merging worker's question is the person's while it rests (SF-90)", () => {
  const t = { id: 1, state: "ready", merge_requested: AT, needs_kind: "reply", waits: "How should I finish?" };
  const p = (more, status) => place(null, { ...t, ...more }, { now: NOW, live: [{ address: "t1", status, since: AT + 60e3, role: "worker" }] });
  expect(p({}, "done")).toMatchObject({ section: "needs", needs: "reply", why: "How should I finish?" });
  expect(p({}, "working")).toMatchObject({ section: "working", why: "Merging" });
  expect(p({ needs_kind: undefined }, "done")).toMatchObject({ section: "working", why: "Merging" });
});
test("a request for one more round stays while its agent works", () => {
  const t = { ...task, ask: { ...task.ask, want: "review-more" } };
  expect(place(null, t, { now: NOW, live: [{ address: "t1", status: "working", since: AT + 60e3, role: "worker" }] })).toMatchObject({ section: "needs", needs: "review" });
});
