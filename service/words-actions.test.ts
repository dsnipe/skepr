// The web card's two actions (SF-61): waits reads herdr-task show on the task's machine and folder, review-more runs
// herdr-task's review-more there. herdr-task is a script that records how it was called.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act } from "./actions.ts";

const dir = mkdtempSync(join(tmpdir(), "shep-words-"));
const ran = join(dir, "ran"), fake = join(dir, "herdr-task");
writeFileSync(fake, `#!/bin/sh
printf '%s\\n' "$*" >> "${ran}"
if [ -f "${join(dir, "no")}" ]; then echo "herdr-task: SF-7 has nothing to add" >&2; exit 1; fi
case "$*" in
  *review-more*) echo '{"ok":true}';;
  *) echo '{"why":"Out of review rounds","waits":[{"kind":"review","rounds":{"used":3,"of":3}}]}';;
esac
`, { mode: 0o755 });
const was = process.env.SKEPR_HERDR_TASK;
process.env.SKEPR_HERDR_TASK = fake;
afterAll(() => { if (was === undefined) delete process.env.SKEPR_HERDR_TASK; else process.env.SKEPR_HERDR_TASK = was; rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => { rmSync(ran, { force: true }); rmSync(join(dir, "no"), { force: true }); });

const compat: any = { taskOf: () => ({ ref: "SF-7", folder: "/f", machine: "m1" }) };
const run = (type: string, more = {}) => act({} as any, { type, task: "m1:SF-7", ...more }, compat) as Promise<any>;
const calls = () => readFileSync(ran, "utf8").trim().split("\n");

test("waits gives the first wait and the row's words, from the task's own list", async () => {
  expect(await run("waits")).toEqual({ ok: true, why: "Out of review rounds", wait: { kind: "review", rounds: { used: 3, of: 3 } } });
  expect(calls()).toEqual(["--on m1 show SF-7 --folder /f --json"]);
});

test("review-more runs on the task's machine and folder, and a refusal comes back as words", async () => {
  expect(await run("review-more")).toEqual({ ok: true });
  expect(calls()).toEqual(["--on m1 review-more SF-7 --folder /f --json"]);
  writeFileSync(join(dir, "no"), "");
  expect(await run("review-more")).toEqual({ ok: false, error: "herdr-task: SF-7 has nothing to add" });
});

// SF-292: a task's Brief tab reads the one task, on its machine
test("brief gives herdr-task show's answer for the one task, and a failure says where", async () => {
  expect((await run("brief")).shown).toMatchObject({ why: "Out of review rounds" });
  expect(calls()).toEqual(["--on m1 show SF-7 --folder /f --json"]);
  writeFileSync(join(dir, "no"), "");
  await expect(run("brief")).rejects.toThrow("Couldn't read the brief on m1: herdr-task: SF-7 has nothing to add");
});

test("a board card's answer is herdr-task plan --confirm or --keep on the task's machine and folder (SF-66)", async () => {
  expect(await run("plan-answer")).toEqual({ ok: true });
  expect(await run("plan-answer", { keep: true, asked: 1765 })).toEqual({ ok: true });
  expect(await run("plan-answer", { note: " Round the totals " })).toEqual({ ok: true });
  expect(await run("plan-answer", { answer: "open", asked: 1765 })).toEqual({ ok: true });
  expect(calls()).toEqual(["--on m1 plan SF-7 --confirm --folder /f --json", "--on m1 plan SF-7 --keep --asked=1765 --folder /f --json",
    "--on m1 plan SF-7 --confirm --note=Round the totals --folder /f --json", "--on m1 plan SF-7 --answer=open --asked=1765 --folder /f --json"]);
  writeFileSync(join(dir, "no"), "");
  expect(await run("plan-answer")).toEqual({ ok: false, error: "herdr-task: SF-7 has nothing to add" });
});
