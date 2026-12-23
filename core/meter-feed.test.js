// SF-116: every Claude Code command Shepherdr builds feeds the plan meters through its status line.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { argvFor, forkArgv, freshArgv, launchArgv, METER_LINE, resumeArgv } from "./agents.js";
import { cleanCommand } from "./clean-env.js";

const settings = (argv) => JSON.parse(argv[argv.indexOf("--settings") + 1]);

test("a picked, resumed, forked, fresh or new-tab Claude has the meter's status line", () => {
  for (const argv of [argvFor({ agent: "claude" }, { agent: null, argv: [] }).argv, resumeArgv("claude", ["claude"], "s"),
    forkArgv("claude", ["claude", "--model", "opus"], "s"), freshArgv("claude", ["claude", "--resume", "s"]), launchArgv(["claude"])]) {
    expect(settings(argv).statusLine).toEqual(METER_LINE);
  }
});

test("its own settings are kept: merged once, a status line or a settings file left as it is", () => {
  expect(settings(launchArgv(["claude", "--settings", '{"fastMode":true}']))).toEqual({ fastMode: true, statusLine: METER_LINE });
  const mine = ["claude", "--settings", '{"statusLine":{"type":"command","command":"mine"}}'];
  expect(launchArgv(mine)).toEqual(mine);
  expect(launchArgv(["claude", "--settings", "/a/file.json"])).toEqual(["claude", "--settings", "/a/file.json"]);
  expect(launchArgv(["codex"])).toEqual(["codex", "--no-daemon"]);
});

test("a role template's command gets it, and runs the person's line only where herdr-task is", () => {
  const out = Bun.spawnSync(["sh", "-c", `claude() { printf '%s\\n' "$@"; }; ${cleanCommand("claude --model opus").split(" exec ").pop()}`]).stdout.toString().split("\n");
  expect(JSON.parse(out[out.indexOf("--settings") + 1])).toEqual({ statusLine: METER_LINE });
  expect(cleanCommand("claude --settings '{}'")).not.toContain("_statusline");
  const r = Bun.spawnSync(["sh", "-c", METER_LINE.command], { env: { HOME: "/nonexistent" }, stdin: Buffer.from("{}") });
  expect([r.exitCode, r.stdout.toString()]).toEqual([0, ""]);
});

test("restart.sh says the same status line", () => {
  const sh = readFileSync(new URL("../mods/coordinator/restart.sh", import.meta.url), "utf8");
  const meter = /^meter='(.*)'$/m.exec(sh)?.[1];
  expect(JSON.parse(meter)).toEqual({ statusLine: METER_LINE });
});
