import { describe, expect, test } from "bun:test";
import { quietMins, quietWords, spanWords, turnWords } from "./tasks.js";

const NOW = 1_800_000_000_000;
const task = (quiet, more = {}) => ({ state: "running", quiet, ...more });

describe("a quiet agent (SF-52)", () => {
  test("says the whole minutes from its last activity, from 3 on", () => {
    expect(quietWords(task({ since: NOW - 3 * 60000, slept: 0 }), NOW)).toBe("Quiet 3 m");
    expect(quietWords(task({ since: NOW - 7 * 60000 - 5000, slept: 0 }), NOW)).toBe("Quiet 7 m");
    expect(quietMins(task({ since: NOW - 2 * 60000 }), NOW)).toBeNull();
  });
  test("the time the machine slept does not count", () => {
    expect(quietWords(task({ since: NOW - 63 * 60000, slept: 60 * 60000 }), NOW)).toBe("Quiet 3 m");
    expect(quietMins(task({ since: NOW - 63 * 60000, slept: 61 * 60000 }), NOW)).toBeNull();
  });
  test("none without the record, or once the task isn't running", () => {
    expect(quietMins(task(undefined), NOW)).toBeNull();
    expect(quietMins(task({ since: NOW - 9 * 60000 }, { state: "ready" }), NOW)).toBeNull();
  });
});

describe("a turn's summary (SF-52)", () => {
  test("time, tools and errors", () => {
    expect(turnWords({ ms: 250_000, tools: 12, errors: 1 })).toBe("4 m 10 s, 12 tools, 1 error");
    expect(turnWords({ ms: 45_000, tools: 1, errors: 0 })).toBe("45 s, 1 tool, no errors");
    expect(turnWords({ ms: 3_900_000, tools: 0, errors: 2 })).toBe("1 h 5 m, 0 tools, 2 errors");
    expect(turnWords(null)).toBeNull();
  });
  test("a span", () => {
    expect(spanWords(120_000)).toBe("2 m");
    expect(spanWords(7_200_000)).toBe("2 h");
  });
});
