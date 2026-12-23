// "Start a new session here" (core/chat-twin.js, SF-81): the web's path to a restart, and what it refuses.
import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { Agents } from "./agents.ts";
import * as scripts from "./layout-scripts.ts";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "new-session-"));
const out = join(dir, "called");
writeFileSync(join(dir, "restart.sh"), `printf '%s\\n' "$1" "$2" "$HERDR_RESTART_FRESH" > "${out}"\necho t9\n`);
// a fake hc: what `hc get` says the terminal runs now
const hc = join(dir, "hc"), was = process.env.SHEPHERDR_HC;
const runs = (foreground: unknown) => { writeFileSync(hc, `#!/bin/sh\necho '${JSON.stringify({ foreground })}'\n`); chmodSync(hc, 0o755); process.env.SHEPHERDR_HC = hc; };
const spy = spyOn(scripts, "layoutScript").mockImplementation(() => join(dir, "restart.sh"));
afterEach(() => rmSync(out, { force: true }));
afterAll(() => { if (was === undefined) delete process.env.SHEPHERDR_HC; else process.env.SHEPHERDR_HC = was; spy.mockRestore(); rmSync(dir, { recursive: true, force: true }); });

const agents = (labels: Record<string, string> = {}) => {
  runs({ pid: 42, argv: ["claude", "--continue", "--model", "sonnet"] });
  // the live list's record, without what it runs (another machine's, some herdr-core versions)
  const t = { address: "t2", state: "live", labels, argv: ["zsh"] };
  return Object.assign(Object.create(Agents.prototype), { hub: { terminals: new Map([["t2", t]]) } }) as Agents;
};
const reader = (probed: boolean, twin: unknown) => ({ pid: 42, twin, probeTwin: async () => probed });
const ran = () => { try { return readFileSync(out, "utf8"); } catch { return null; } };

test("it restarts on the same flags without the resume, as a fresh session", async () => {
  expect(await agents().newSession("t2", reader(true, { where: "Assistant" }))).toBe("t9");
  expect(ran()).toBe('t2\n["claude","--model","sonnet"]\n1\n');
});

test("nothing ends when the tab no longer shares, the look failed, or it is a task's agent", async () => {
  await expect(agents().newSession("t2", reader(true, null))).rejects.toThrow("of its own");
  await expect(agents().newSession("t2", reader(false, { where: "Assistant" }))).rejects.toThrow("Couldn't check");
  await expect(agents({ "herdr.task": "SF-1" }).newSession("t2", reader(true, { where: "A" }))).rejects.toThrow("task's agent");
  const a = agents();
  runs(null);
  await expect(a.newSession("t2", reader(true, { where: "A" }))).rejects.toThrow("Couldn't check");
  expect(ran()).toBeNull();
});
