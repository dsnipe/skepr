import { expect, test } from "bun:test";
import { SECTIONS, sectionOf, wordOf, kindOfNeeds, waited, waitText, headLine, inSections, foldLine, cardSays, WORDS_KINDS, boardSays, roundAnswer, withRule, WITHOUT_ROUND, ROUND_RULE, asksRound } from "./waits.js";

test("sections and their order", () => {
  expect(SECTIONS.map((s) => s[1])).toEqual(["Answer", "Accept", "Stuck"]);
  for (const k of ["question", "permission", "plan", "trust", "reply", "review", "terminal"]) expect(sectionOf(k)).toBe("answer");
  expect(sectionOf("ready")).toBe("accept");
  for (const k of ["stopped", "provider", "attention", "stalled", "failed"]) expect(sectionOf(k)).toBe("stuck");
});

test("kinds from herdr-task's needs and words", () => {
  expect(kindOfNeeds("asks", "Question for you")).toBe("question");
  expect(kindOfNeeds("asks", "Plan to approve")).toBe("plan");
  expect(kindOfNeeds("asks", "Run: npm test")).toBe("permission");
  expect(kindOfNeeds("asks", "Asks to trust this folder")).toBe("trust");
  expect(kindOfNeeds("asks", "Question for you", false)).toBe("terminal");
  expect(kindOfNeeds("reply", "Out of review rounds")).toBe("reply");
  expect(kindOfNeeds("review", "Out of review rounds")).toBe("review");
  expect(kindOfNeeds("question", "Keep the old endpoint?")).toBe("question");
  expect(kindOfNeeds("reply", "Waits for your reply")).toBe("reply");
  expect(kindOfNeeds("attention", "x")).toBe("attention");
  // the planner link's note (SF-43): Stuck, "plan" in a word, never read as a plan to approve
  expect(kindOfNeeds("planner", "MKT-1 changed in the plan")).toBe("planner");
  expect([sectionOf("planner"), wordOf("planner")]).toEqual(["stuck", "plan"]);
  // a move on the planner board (SF-66): an Answer, with a yes and a no by what was asked
  expect([kindOfNeeds("board", "x"), sectionOf("board")]).toEqual(["board", "answer"]);
  expect(boardSays({ kind: "cancel", text: "Cancel?" })).toEqual({ text: "Cancel?", yes: "Cancel task", no: "Keep", note: false, buttons: null });
  expect(boardSays({ kind: "start", text: "Start?" })).toEqual({ text: "Start?", yes: "Start", no: "Keep", note: false, buttons: null });
  expect(boardSays({ kind: "sendback", text: "Say" })).toEqual({ text: "Say", yes: null, no: "Keep in review", note: true, buttons: null });
  // a card on GitHub (SF-327): a question with answers of its own brings them along
  const choices = [{ id: "go", label: "Keep working" }, { id: "open", label: "Open the issue again" }, { id: "cancel", label: "Cancel task" }];
  expect(boardSays({ kind: "closed", text: "Closed.", choices }).buttons).toEqual(choices);
  expect(["moved", "opened", "public"].map((kind) => { const s = boardSays({ kind, text: "x" }); return [s.yes, s.no, s.buttons]; })).toEqual([
    ["Put it back", "Leave it there", null], ["Open the issue too", "Leave it closed", null], ["Go on writing", "Never write there", null]]);
});

test("how long, in the rows' words", () => {
  const m = 60000;
  expect(waited(20000)).toBe("<1 m");
  expect(waited(35 * m)).toBe("35 m");
  expect(waited(130 * m)).toBe("2 h 10 m");
  expect(waited(120 * m)).toBe("2 h");
  expect(waited((27 * 60) * m)).toBe("1 d 3 h");
  expect(waitText("question", 1000, 1000 + 35 * m)).toBe("question · 35 m");
  expect(waitText("ready", 0)).toBe("ready");
});

test("the heading's count and oldest wait", () => {
  const now = 10_000_000;
  expect(headLine([now - 35 * 60000, now - 130 * 60000, now - 5 * 60000, now - 9 * 60000, now - 1 * 60000], now)).toBe("5 wait · oldest 2 h 10 m");
  expect(headLine([now - 60000], now)).toBe("1 waits · oldest 1 m");
  expect(headLine([0], now)).toBe("1 waits");
  expect(headLine([], now)).toBe("");
});

test("each section oldest first, empty ones left out", () => {
  const out = inSections([
    { key: "a", kind: "stopped", since: 5 }, { key: "b", kind: "question", since: 30 }, { key: "c", kind: "ready", since: 10 },
    { key: "d", kind: "permission", since: 20 }, { key: "e", kind: "question", since: 0 }, { key: "f", kind: "reply", since: 20 },
  ]);
  expect(out.map((s) => [s.id, s.items.map((x) => x.key)])).toEqual([["answer", ["d", "f", "b", "e"]], ["accept", ["c"]], ["stuck", ["a"]]]);
  expect(inSections([{ key: "x", kind: "ready", since: 1 }]).map((s) => s.id)).toEqual(["accept"]);
});

test("the folded line", () => {
  expect(foldLine([["Working", 6], ["Queued", 7], ["To do", 0], ["Done today", 12]])).toBe("Working 6 · Queued 7 · Done today 12");
  expect(foldLine([["Working", 0]])).toBe("");
});

test("a review card says the rounds, the last round's findings and the worker's words", () => {
  const says = cardSays("SF-56", "review", { rounds: { used: 3, of: 3 }, findings: "1 Major: the cache is never cleared", text: "One more round?" });
  expect(says).toMatchObject({ head: "SF-56 used all its review rounds (3).", findings: "Last round: 1 Major: the cache is never cleared", text: "One more round?" });
  expect(cardSays("SF-56", "review", { rounds: { used: 3 } }, "Needs one more review round").text).toBe("Needs one more review round");
  expect(cardSays("SF-56", "review", {}).text).toBe("");
});

test("a review card for a question put to the Assistant says so and still has its words and suggestion (SF-75)", () => {
  const says = cardSays("SF-72", "review", { rounds: { used: 2, of: 2 }, text: "One more round?", source: "to the Assistant", suggest: "Yes, one more", want: "review-more" });
  expect([says.head, says.text, says.from, says.suggest]).toEqual(["SF-72 used all its review rounds (2).", "One more round?", "Sent to the Assistant", "Yes, one more"]);
});

// the same table is in test/test_task_ask.py (herdr-task reply's copy of roundAnswer): change both
export const ROUND_TABLE = [["yes", "round"], ["Yes, one more", "round"], ["yes, one more round", "round"], ["ok add one more", "round"], ["one more", "round"], ["Add another round please", "round"],
  ["yes please", "round"], ["Yes, please.", "round"], ["yes, do it", "round"], ["ok, go ahead", "round"], ["yes, add a round", "round"], ["Sure!", "round"],
  ["no, ready as it is", "words"], ["ready as it is", "words"], ["OK, what did it find?", "words"], ["Please show me what it found", "words"], ["More detail on the Major?", "words"],
  ["More.", "words"], ["Another look at the cache first?", "words"], ["Yes, one more round, and look at the cache", "words"], ["yes but don't review again", "words"],
  ["Yes — ready as it is", "words"], ["Yes: ready as it is", "words"], ["OK (no more rounds)", "words"], ["no more rounds", "words"], ["ok, но больше никаких раундов", "words"], ["не надо another round", "words"], ["another round?", "words"], ["Yes, one more round?", "words"], ["да", "words"], ["", "words"]];
test("a short whole-string yes to a review card is a round; anything else is words with the rule (SF-75)", () => {
  for (const [text, want] of ROUND_TABLE) expect([text, roundAnswer(text)]).toEqual([text, want]);
  // the chip is the person's own tap: its words count when they start with a yes, even long ones with a "no" in them
  const chip = "Yes, add one more round (no new Majors expected)";
  expect(roundAnswer(chip, chip)).toBe("round");
  expect(roundAnswer(chip)).toBe("words");
  for (const no of ["No, ready as it is", "Yes, ready as it is", "OK, no more rounds", "Yes — ready as it is", "Yes: ready as it is", "OK (no more rounds)"]) expect([no, roundAnswer(no, no)]).toEqual([no, "words"]);
  expect(roundAnswer("Yes, one more round: no Major left after it", "Yes, one more round: no Major left after it")).toBe("round");
  for (const chip of ["Yes, one more round - only the cache fix is left", "Yes, add one more round. It's a small fix."]) expect(roundAnswer(chip, chip)).toBe("round");
  expect(roundAnswer("OK. no more rounds", "OK. no more rounds")).toBe("words");
  expect(asksRound({ want: "review-more" })).toBe(true);
  expect(asksRound({})).toBe(false);
  expect(withRule("Ready as it is ")).toBe("Ready as it is" + WITHOUT_ROUND);
  expect(cardSays("SF-1", "review", { want: "review-more" }).rule).toBe(ROUND_RULE);
  expect(cardSays("SF-1", "review", {}).rule).toBe("");
  expect(cardSays("SF-1", "question", {}).rule).toBe("");
});

test("the card's words fall back: the waiting text, then the row's words, then only then the generic line", () => {
  expect(cardSays("X-1", "reply", { text: "Which form?" }, "row words").text).toBe("Which form?");
  expect(cardSays("X-1", "reply", {}, "row words").text).toBe("row words");
  expect(cardSays("X-1", "reply", {}).text).toBe("It waits for your reply.");
});

test("a suggested answer is a chip that sends exactly those words", () => {
  const says = cardSays("X-1", "question", { text: "Keep it?", suggest: "Yes, keep it", source: "to the Assistant" });
  expect(says).toMatchObject({ suggest: "Yes, keep it", chip: 'Send "Yes, keep it"', from: "Sent to the Assistant" });
  const long = cardSays("X-1", "question", { suggest: "x".repeat(200) });
  expect(long.chip.length).toBeLessThanOrEqual(68);
  expect(long.suggest).toBe("x".repeat(200));
  // a chip that would be cut: the whole answer is on the card, so nobody sends words they haven't read
  expect(long.whole).toBe(`Suggested answer: ${"x".repeat(200)}`);
  expect(says.whole).toBe("");
  expect([...WORDS_KINDS]).toEqual(["reply", "question", "review"]);
});
