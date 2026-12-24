// The window's guarded background reads (SF-177): one that never ends doesn't stop the later ones.
import test from "node:test";
import assert from "node:assert/strict";
import "./fake/stand-ins.js";

globalThis.fake = { shared: {}, files: {}, read: [] };
const { Once } = await import("../../../mods/projects-sidebar/once.js");
const { readAll } = await import("../../../mods/projects-sidebar/list-all.js");
const { BgJobs } = await import("../../../core/bg-jobs.js");

const never = () => new Promise(() => {});

test("one at a time, until the one under way is past its limit", () => {
  const once = new Once(1000);
  const first = once.take(10_000);
  assert.ok(first);
  assert.equal(once.take(10_500), 0);
  const second = once.take(11_000);
  assert.ok(second > first);
  once.done(first); // the old one ending doesn't lower the new one's mark
  assert.equal(once.take(11_100), 0);
  once.done(second);
  assert.ok(once.take(11_200));
});

test("a clock set back doesn't hold the mark", () => {
  const once = new Once(1000);
  once.take(10_000);
  assert.ok(once.take(1_000));
});

test("an earlier read's answer is refused once a later one's was put", () => {
  const once = new Once(1000);
  const first = once.take(0), second = once.take(2000);
  assert.equal(once.fresh(second), true);
  assert.equal(once.fresh(first), false);
  assert.equal(once.keep(first), false);
  assert.equal(once.keep(second), true);
});

test("list --all: a read that never ends is asked again", async (t) => {
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  const groups = [{ folder: "/f/shop-site" }];
  const reads = [never, () => ({ code: 0, stdout: `${now} ${now}\n${JSON.stringify(groups)}`, stderr: "" })];
  globalThis.fake.exec = () => reads.shift()();
  const hung = readAll("vm-demo");
  now += 10_000;
  assert.equal(readAll("vm-demo"), hung, "one read while it has time");
  now += 70_000;
  assert.deepEqual(await readAll("vm-demo"), groups);
});

test("background jobs: a look that never ends doesn't stop the next", async (t) => {
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  const jobs = new BgJobs();
  jobs.look(never, "codex", 1, {});
  assert.equal(jobs.due("codex", {}), false);
  now += 46_000;
  assert.equal(jobs.due("codex", {}), true);
});
