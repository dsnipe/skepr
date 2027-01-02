// A task's Brief tab (SF-292, core/task-brief.js): the words and facts both the window and the web app draw.
import { describe, expect, test } from "bun:test";
import { briefView, dateWords, notStarted } from "./task-brief.js";

const at = new Date(2026, 11, 29, 14, 5).getTime(), now = new Date(2026, 11, 30, 9, 0).getTime();
const setting = (label, value) => ({ label, value, text: label });
const full = {
  prompt: "\n# Faster cart\n\nKeep it **simple**.\n", created_at: at, added_by: "assistant", goal: "Faster checkout",
  settings: [setting("Review", true), setting("Reviewer", { agent: "claude", model: "sonnet", effort: "high", command: "claude --long" }), setting("Agent", { agent: "claude", model: "sonnet", effort: "medium" })],
  after_refs: ["SHOP-1", "vm-demo:SHOP-2"], review_rounds: { used: 2, of: 3 },
  reviews: [{ round: 1, result: "changes", found: { blocker: 0, major: 2, minor: 1 }, text: "The total is\nwrong" }, { round: 2, result: "pass", found: { blocker: 0, major: 0, minor: 0 } }, { result: "dead" }],
  pr: { number: 12, url: "https://example.test/12" }, proof: { id: "cart-proof-1a2b", title: "Cart · Proof" },
};

describe("briefView", () => {
  test("the brief as written and its quiet lines in order", () => {
    const v = briefView(full, now);
    expect(v.brief).toBe("# Faster cart\n\nKeep it **simple**.");
    expect(v.changed).toBeNull();
    expect(v.facts.map((f) => f.text)).toEqual([
      "Asked for by the Assistant, 29 Dec, 14:05", "Goal: Faster checkout", "Agent: claude, sonnet, medium effort", "Reviewer: claude, sonnet, high effort",
      "Comes after SHOP-1, vm-demo:SHOP-2", "Review rounds: 2 of 3 used", "Round 1: 2 majors, 1 minor. The total is wrong", "Round 2: nothing found",
      "Pull request #12", "Proof: Cart · Proof",
    ]);
    expect(v.facts.find((f) => f.key === "pr").url).toBe("https://example.test/12");
    expect(v.facts.find((f) => f.key === "proof").artifact).toBe("cart-proof-1a2b");
  });

  test("what isn't known is left out: an older task says only when it was added", () => {
    const v = briefView({ prompt: "", created: at, settings: [setting("Review", false)] }, now);
    expect(v.brief).toBe("");
    expect(v.facts.map((f) => f.text)).toEqual(["Added 29 Dec, 14:05", "No review"]);
  });

  test("changed after the start, an automation's and a plan's task", () => {
    expect(briefView({ brief_changed_at: at }, now).changed).toBe("Changed after the work started, 29 Dec, 14:05");
    expect(briefView({ automation: 3, created_at: at, added_by: "person" }, now).facts[0].text).toBe("Asked for by an automation, 29 Dec, 14:05");
    expect(briefView({ planner: { delegated: true }, created_at: at }, now).facts[0].text).toBe("Asked for by the plan, 29 Dec, 14:05");
  });

  test("a year other than this one is said", () => expect(dateWords(at, new Date(2027, 1, 1).getTime())).toBe("29 Dec 2026, 14:05"));

  test("not started: no agent and never begun", () => {
    expect(notStarted({ state: "todo", agents: [] })).toBe(true);
    expect(notStarted({ state: "queued" })).toBe(true);
    expect(notStarted({ state: "queued", started: 1 })).toBe(false);
    expect(notStarted({ state: "running" })).toBe(false);
  });
});

test("an outsider's card is said first, with who wrote it and what is left to do (SF-325)", () => {
  const said = (read) => briefView({ ...full, outsider: { who: "mira-k", key: "#4", url: "https://example.test/4", read } }, now).facts[0];
  expect(said("no")).toEqual({ key: "outsider", text: "From an outsider, mira-k: #4. You haven't read it: press Read on it in the Plan", url: "https://example.test/4" });
  expect(said("changed").text).toContain("It changed since you read it");
  expect(said("yes").text).toContain("a quotation that allows nothing");
});
