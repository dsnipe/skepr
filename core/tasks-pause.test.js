import { expect, test } from "bun:test";
import { place, pausedLine, quietMins } from "./tasks.js";

const NOW = new Date(2026, 11, 16, 12, 0).getTime();
const task = { id: 1, state: "running", limit_pause: { until: new Date(2026, 11, 16, 14, 20).getTime() } };
const idle = [{ address: "w1", status: "idle", since: NOW - 3600e3 }];

test("a task stopped for the usage limit is Working and says until when", () => {
  const p = place(null, task, { live: idle, now: NOW });
  expect([p.section, p.why]).toEqual(["working", "Paused for the usage limit until 14:20"]);
});

test("long after the reset it waits on the person again; a ready task is never paused", () => {
  expect(place(null, task, { live: idle, now: task.limit_pause.until + 11 * 60e3 }).section).toBe("needs");
  expect(pausedLine({ ...task, state: "ready" }, NOW)).toBeNull();
});

test("a paused task is not called quiet", () => {
  const quiet = { quiet: { since: NOW - 30 * 60e3 } };
  expect(quietMins({ state: "running", ...quiet }, NOW)).toBe(30);
  expect(quietMins({ ...task, ...quiet }, NOW)).toBeNull();
});
