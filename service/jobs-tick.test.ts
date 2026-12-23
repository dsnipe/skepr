import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { patience, sat, testLimit } from "../test/limit";

// SF-135: a tick that hangs is killed, with all it started; the next round runs; health says when the last one finished.
process.env.HERDR_APP_HOME = mkdtempSync(join(tmpdir(), "shep-tick-home-"));
process.env.SHEPHERDR_JOBS = "on";
const { Jobs, runLimited } = await import("./jobs.ts");

/** A stand-in herdr-task: hangs (with a child of its own) while the file `hang` is there. */
function fake() {
  const dir = mkdtempSync(join(tmpdir(), "shep-tick-"));
  const cli = join(dir, "herdr-task");
  writeFileSync(cli, `#!/bin/sh
echo "$*" >> "${dir}/calls"
if [ -e "${dir}/hang" ]; then sleep 300 & echo $! >> "${dir}/pids"; wait; fi
if [ -e "${dir}/busy" ]; then echo '{"busy": true}'; else echo '{"started": []}'; fi
`);
  chmodSync(cli, 0o755);
  const calls = () => (existsSync(join(dir, "calls")) ? readFileSync(join(dir, "calls"), "utf8").split("\n").filter((x) => x.startsWith("tick")) : []);
  return { dir, cli, calls };
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const jobs = (cli: string, limitMs: number) => new Jobs({ terminals: new Map(), on() {} } as any, null, { cli, limitMs, remotes: () => [] });

test("a program over its limit is killed with what it started, and is no success", async () => {
  const f = fake();
  writeFileSync(join(f.dir, "hang"), "");
  // the hang outlasts the test's own time limit: ending at all means it was stopped, never waited out
  const r = await runLimited([f.cli, "tick"], 1500 * sat);
  expect(r.ok).toBe(false);
  const pids = readFileSync(join(f.dir, "pids"), "utf8").trim().split("\n").map(Number);
  for (let i = 0; i < 20 * patience && pids.some(alive); i++) await Bun.sleep(50);
  expect(pids.filter(alive)).toEqual([]);
}, testLimit(30_000));

test("a hung tick never stops the queue: never two at once, the next one runs, health shows it", async () => {
  const f = fake();
  writeFileSync(join(f.dir, "hang"), "");
  const j = jobs(f.cli, 1500 * sat); // the second tick must finish inside it, on a loaded machine too
  const first = j.tick();
  await j.tick(); // while one runs: nothing
  expect(f.calls().length).toBeLessThanOrEqual(1);
  await first;
  expect(f.calls().length).toBe(1);
  expect(j.lastTick()).toEqual({ last: null, overdue: false });
  expect(j.lastTick(Date.now() + 10 * 60_000).overdue).toBe(true);

  require("node:fs").rmSync(join(f.dir, "hang"));
  const before = Date.now();
  await j.tick();
  expect(f.calls().length).toBe(2);
  const done = j.lastTick();
  expect(done.overdue).toBe(false);
  expect(done.last!).toBeGreaterThanOrEqual(before);
}, testLimit(30_000));

test("a tick that found another running is not a finished one", async () => {
  const f = fake();
  writeFileSync(join(f.dir, "busy"), "");
  const j = jobs(f.cli, 5000 * patience);
  await j.tick();
  expect(j.lastTick().last).toBeNull();
}, testLimit(30_000));
