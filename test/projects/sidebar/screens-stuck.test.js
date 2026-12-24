// A worker's start screen (SF-177): a look that never ends doesn't stop the later ones.
import test from "node:test";
import assert from "node:assert/strict";
import { ScreenWatch } from "../../../core/screens.js";

test("a look at a screen that never ends doesn't stop the later ones", async (t) => {
  let now = 1_000_000, reads = 0;
  t.mock.method(Date, "now", () => now);
  const watch = new ScreenWatch({ hc: () => (reads++, new Promise(() => {})), cards: () => [], save: () => {} });
  const starting = { state: "live", created_ms: 0, foreground: { name: "claude" } };
  watch.tick("t1", starting, now);
  watch.tick("t1", starting, now);
  assert.equal(reads, 1, "one look at a time");
  now += 61_000;
  watch.tick("t1", starting, now);
  assert.equal(reads, 2);
});
