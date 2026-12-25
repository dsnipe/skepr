import { test, expect } from "bun:test";
import { SAYS, TONES, groupWord, itemWord, sessionWord, toneHex, waits } from "./session-state.js";

const rec = (status, more = {}) => ({ address: "t1", state: "live", status, turn: 1, labels: {}, ...more });

test("a session's word: Herdr's state, with what only its own record knows", () => {
  for (const [status, record, want] of [
    ["working", rec("working"), "working"],
    ["done", rec("done"), "ready"],
    ["idle", rec("done"), null], // in a pane, looked at: Herdr's word wins
    ["idle", rec("idle"), null],
    ["blocked", rec("blocked"), "question"],
    ["blocked", rec("blocked", { report: { kind: "permission" } }), "question"],
    ["blocked", rec("blocked", { report: { kind: "auth" } }), "error"],
    ["blocked", rec("error"), "error"], // Herdr's lists have no error
    ["idle", rec("error"), "error"],
    ["blocked", null, "Needs you"], // nobody says which
    ["blocked", rec("working"), "Needs you"], // the record is a moment behind
    ["blocked", rec("blocked", { state: "finished" }), "Needs you"],
    ["error", null, "error"],
    [null, rec("working"), "working"],
    [null, null, null],
    ["unheard-of", rec("unheard-of"), null],
    ["blocked", { address: "t1", status: { state: "blocked", kind: "auth" } }, "error"], // the service's shape
    ["idle", { address: "t1", status: { state: "error" } }, "error"],
  ]) expect([status, record?.status, sessionWord(status, record)?.word ?? null]).toEqual([status, record?.status, want]);
});

test("a finished session with no pane is ready until its chat was read, here or on another device", () => {
  expect(sessionWord(null, rec("done", { turn: 3 }))).toBe(SAYS.ready);
  expect(sessionWord(null, rec("done", { turn: 3 }), { seen: { t1: 2 } })).toBe(SAYS.ready);
  expect(sessionWord(null, rec("done", { turn: 3 }), { seen: { t1: 3 } })).toBe(null);
  expect(sessionWord(null, rec("done", { turn: 3, labels: { "herdr.chat.read": "3" } }))).toBe(null);
});

test("a request a card holds is a question, whatever the state says meanwhile", () => {
  expect(sessionWord("working", rec("working"), { asks: [{ terminal: "t1" }] })).toBe(SAYS.question);
  expect(sessionWord("working", rec("working"), { asks: [{ terminal: "t2" }] })).toBe(SAYS.working);
});

test("the inbox's items", () => {
  const word = (item, record) => itemWord(item, record).word;
  expect(word({ kind: "ask" })).toBe("question");
  expect(word({ kind: "blocked" }, rec("blocked"))).toBe("question");
  expect(word({ kind: "blocked" })).toBe("Needs you");
  expect(word({ kind: "waiting", needs: "reply" })).toBe("question");
  expect(word({ kind: "waiting", needs: "provider" })).toBe("error");
  for (const kind of ["check", "stopped", "provider", "auto"]) expect(word({ kind })).toBe("error");
  expect(word({ kind: "merge" })).toBe("ready");
});

test("several together: what waits first, one keeps its word, more are counted", () => {
  const { question, error, ready, working } = SAYS;
  for (const [list, word, tone] of [
    [[working, null, question], "question", "red"], [[error], "error", "red"], [[question, error, ready], "2 waiting", "red"],
    [[ready, working], "ready", "green"], [[ready, ready], "2 ready", "green"], [[working, working, null], "working", "quiet"],
  ]) expect(groupWord(list)).toMatchObject({ word, tone });
  expect(groupWord([null])).toBe(null);
  expect([question, error, SAYS.needs, ready, working].map(waits)).toEqual([true, true, true, false, false]);
});

// WCAG contrast of two "#rrggbb"
const lum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
test("red and green are at least 4.5 : 1 on every surface they stand on, in both themes", () => {
  const surfaces = { dark: ["#111215", "#1b1c20", "#26272c", "#2a2b31", "#383a42"], light: ["#ffffff", "#f1f2f4", "#f2f3f5", "#eeeff2", "#e3e5e9"] };
  for (const theme of ["dark", "light"]) for (const tone of ["red", "green"]) for (const on of surfaces[theme])
    expect([theme, tone, on, contrast(TONES[tone][theme], on) >= 4.5]).toEqual([theme, tone, on, true]);
  expect(toneHex("quiet")).toBe(null);
});
