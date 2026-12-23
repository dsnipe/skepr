// The model menu's switch (SF-95): model and level change inside the running agent, no restart; a busy agent gets the
// commands after its turn; a new permission mode still restarts; the pick is kept for a later resume.
import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { Agents, switching } from "./agents.ts";
import * as model from "./model.ts";
import { act } from "./actions.ts";
import { rowFor } from "../core/agents.js";
import { appendFileSync, chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { patience } from "../test/limit";

const dir = mkdtempSync(join(tmpdir(), "model-switch-"));
const screen = join(dir, "screen"), calls = join(dir, "calls");
const script = (name: string, body: string) => { const p = join(dir, name); writeFileSync(p, `#!/bin/sh\n${body}\n`); chmodSync(p, 0o755); return p; };
const hc = script("hc", `[ "$1" = read ] && exec cat "${screen}"\n[ "$1" = get ] && { echo '{}'; exit 0; }\necho "hc $*" >> "${calls}"`);
const task = script("herdr-task", `echo "herdr-task $*" >> "${calls}"`);
const was = { hc: process.env.SHEPHERDR_HC, task: process.env.SHEPHERDR_HERDR_TASK };
process.env.SHEPHERDR_HC = hc;
process.env.SHEPHERDR_HERDR_TASK = task;
const spies = [
  spyOn(model, "sh").mockImplementation((async () => ({ code: 1, stdout: "", stderr: "" })) as any),
  spyOn(Agents.prototype as any, "defaults").mockImplementation(async () => null),
  spyOn(Agents.prototype as any, "used").mockImplementation(() => {}),
  spyOn(Agents.prototype, "restart").mockImplementation(async () => "t9"),
];
afterAll(() => {
  if (was.hc === undefined) delete process.env.SHEPHERDR_HC; else process.env.SHEPHERDR_HC = was.hc;
  if (was.task === undefined) delete process.env.SHEPHERDR_HERDR_TASK; else process.env.SHEPHERDR_HERDR_TASK = was.task;
  spies.forEach((s) => s.mockRestore());
  rmSync(dir, { recursive: true, force: true });
});

let sent: string[] = [];
let t: any;
let agents: Agents;
const reader = { path: "/x/11111111-2222-3333-4444-555555555555.jsonl", conv: { meta: {} } };
const row = rowFor("claude", { model: "claude-opus-5-5", alias: "claude-opus-5-5" })!;
const pick = { kind: "claude", model: row, effort: "low", speed: "normal", perm: "bypassPermissions" };

beforeEach(() => {
  sent = [];
  writeFileSync(screen, "");
  writeFileSync(calls, "");
  switching.clear();
  t = { address: "t2", state: "live", cwd: "/w", labels: {}, status: { app: "claude-code", state: "idle" },
    foreground: { cwd: "/w", argv: ["claude", "--model", "claude-opus-5-5", "--effort", "high", "--dangerously-skip-permissions"] } };
  agents = new Agents({ terminals: new Map([["t2", t]]), send: async (_a: string, text: string) => {
    sent.push(text);
    appendFileSync(screen, `❯ ${text}\n  Set effort level to ${text.split(" ")[1]}\n`);
    return { code: 0, stdout: "", stderr: "" };
  } } as any);
});
afterEach(() => { t.state = "gone"; });
const until = async (f: () => boolean) => { for (let i = 0; i < 60 * patience && !f(); i++) await Bun.sleep(100); };

test("an idle agent is switched in place, and a later resume keeps the pick", async () => {
  t.labels["herdr.task"] = "SF-1";
  expect(await agents.change("t2", reader, pick)).toEqual({ live: true });
  expect(sent).toEqual(["/effort low"]);
  expect(agents.restart).not.toHaveBeenCalled();
  const log = readFileSync(calls, "utf8");
  expect(log).toContain(`hc label t2 herdr.argv={"session":"11111111-2222-3333-4444-555555555555"`);
  expect(log).toMatch(/herdr-task switch SF-1 --folder \/w --record --terminal t2 --pick \{.*"effort":"low"/);
});

test("a busy agent gets the commands once its turn is over", async () => {
  t.status.state = "working";
  expect(await agents.change("t2", reader, pick)).toEqual({ queued: true });
  expect(agents.pendingWords("t2")).toContain("Low after this turn");
  expect(switching.has("t2")).toBe(true);
  await Bun.sleep(1200);
  expect(sent).toEqual([]);
  t.status.state = "idle";
  await until(() => !switching.has("t2"));
  expect(sent).toEqual(["/effort low"]);
  expect(agents.pendingWords("t2")).toBe("");
});

test("a message sent while the switch waits on an idle agent goes after it", async () => {
  t.status.state = "working";
  await agents.change("t2", reader, pick);
  t.status.state = "idle";
  const r: any = await act((agents as any).hub, { type: "send", addr: "t2", text: "next" }, {} as any);
  expect(r).toMatchObject({ waiting: true });
});

test("another permission mode has no in-session switch: it restarts", async () => {
  expect(await agents.change("t2", reader, { ...pick, perm: "plan" })).toEqual({ terminal: "t9" });
  expect(sent).toEqual([]);
});
