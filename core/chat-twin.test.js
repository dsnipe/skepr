import { expect, test } from "bun:test";
import { TWIN, twinOf } from "./chat-twin.js";
import { freshSessionArgv } from "./agents.js";
import { spawnSync, spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testLimit } from "../test/limit";

const terms = [
  { address: "t1", state: "live", where: "shepherdr-fork / Assistant Shepherdr Fork" },
  { address: "t2", state: "live", where: "shepherdr-fork / Research" },
  { address: "vmb/t2", state: "live", where: "far / Far" },
];
const out = (self, ...twins) => [["self", ...self], ...twins.map((x) => ["twin", ...x])].map((l) => l.join(" ")).join("\n") + "\n";

test("the later terminal is flagged, with the earlier one's tab name", () => {
  expect(twinOf(out([200, 2000, "t2"], [100, 1000, "t1"]), terms, "t2")).toEqual({ address: "t1", where: "Assistant Shepherdr Fork" });
});

test("the earlier terminal stays quiet, the Assistant too", () => {
  expect(twinOf(out([100, 1000, "t1"], [200, 2000, "t2"]), terms, "t1")).toBeNull();
  expect(twinOf(out([200, 2000, "t1"], [100, 1000, "t2"]), terms, "t1")).toEqual({ address: "t2", where: "Research" });
});

test("same start time: the higher pid is the copy", () => {
  expect(twinOf(out([200, 1000, "t2"], [100, 1000, "t1"]), terms, "t2")?.address).toBe("t1");
  expect(twinOf(out([100, 1000, "t1"], [200, 1000, "t2"]), terms, "t1")).toBeNull();
});

test("a session of its own, no live terminal, or the same terminal: nothing", () => {
  expect(twinOf(out([200, 2000, "t2"]), terms, "t2")).toBeNull();
  expect(twinOf(out([200, 2000, "t2"], [100, 1000, "t9"]), terms, "t2")).toBeNull();
  expect(twinOf(out([200, 2000, "t2"], [100, 1000, "-"]), terms, "t2")).toBeNull();
  expect(twinOf(out([200, 2000, "t2"], [100, 1000, "t2"]), terms, "t2")).toBeNull();
  expect(twinOf(out([200, 2000, "t2"], [100, 1000, "t1"]), [{ ...terms[0], state: "exited" }], "t2")).toBeNull();
  expect(twinOf("", terms, "t2")).toBeNull();
});

test("another machine's chat looks for the other terminal on that machine", () => {
  const far = [...terms, { address: "vmb/t1", state: "live", name: "lead" }];
  expect(twinOf(out([200, 2000, "t2"], [100, 1000, "t1"]), far, "vmb/t2")).toEqual({ address: "vmb/t1", where: "lead" });
});

test("a fresh session's argv drops the resume flags and keeps the rest", () => {
  const rest = ["--model", "sonnet", "--effort", "high", "--permission-mode", "plan", "--dangerously-skip-permissions", "--add-dir", "/x"];
  for (const s of [["--continue"], ["-c"], ["--resume", "abc"], ["-r", "abc"], ["--resume=abc"], ["--session-id", "abc"], ["--session-id=abc"], ["--resume", "abc", "--fork-session"], []])
    expect(freshSessionArgv("claude", ["claude", ...s, ...rest])).toEqual(["claude", ...rest]);
  expect(freshSessionArgv("claude", ["env", "FOO=1", "claude", "-c", "--verbose"])).toEqual(["claude", "--verbose"]);
  expect(freshSessionArgv("claude", ["zsh"])).toEqual(["claude"]);
  expect(freshSessionArgv("claude", ["claude", "-n", "Research", "--model", "sonnet"])).toEqual(["claude", "-n", "Research", "--model", "sonnet"]);
  expect(freshSessionArgv("claude", ["claude", "-c", "--disallowedTools", "Bash", "Write", "--add-dir", "/a", "/b"])).toEqual(["claude", "--disallowedTools", "Bash", "Write", "--add-dir", "/a", "/b"]);
  expect(freshSessionArgv("claude", ["claude", "--from-pr", "123", "--verbose"])).toEqual(["claude", "--verbose"]);
  expect(freshSessionArgv("claude", ["claude", "--from-pr=123", "fix it"])).toEqual(["claude"]);
});

test("every Claude flag herdr-task knows to take a value keeps it", () => {
  const py = readFileSync(join(import.meta.dir, "..", "mods", "tasks", "bin", "herdr_task", "flags.py"), "utf8");
  const table = py.slice(py.indexOf("\nCLAUDE = {"), py.indexOf("\nCLAUDE_SHORT"));
  let seen = 0;
  for (const [, flag, arity] of table.matchAll(/"(--[\w-]+)": (ONE|MANY)\b/g)) {
    if (["--output-format", "--input-format"].includes(flag)) continue;
    const words = arity === "MANY" ? ["a", "b"] : ["a"];
    expect(freshSessionArgv("claude", ["claude", "-c", flag, ...words, "--verbose"])).toEqual(["claude", flag, ...words, "--verbose"]);
    seen++;
  }
  expect(seen).toBeGreaterThan(20);
  expect(freshSessionArgv("claude", ["claude", "-w", "fix", "--teleport", "abc", "--worktree=x", "--tmux", "--tmux=classic", "--verbose"])).toEqual(["claude", "--verbose"]);
});

// The real script, on a throwaway config folder with real processes (named claude), as the chat runs it.
test("the script finds another live claude process writing the same session, and its terminal", async () => {
  const home = mkdtempSync(join(tmpdir(), "twin-"));
  const bin = join(home, "bin"); mkdirSync(bin);
  // not a shell script: macOS hides the environment of its own binaries (/bin/sh), and the script reads it
  symlinkSync(process.execPath, join(bin, "claude"));
  const sessions = join(home, ".claude", "sessions"); mkdirSync(sessions, { recursive: true });
  const kids = [];
  const start = (term, sid, at) => {
    const p = spawn(join(bin, "claude"), ["-e", "setInterval(() => {}, 1000)"], { env: { PATH: "/usr/bin:/bin", HC_TERMINAL_ID: term }, stdio: "ignore" });
    kids.push(p);
    writeFileSync(join(sessions, p.pid + ".json"), JSON.stringify({ pid: p.pid, sessionId: sid, startedAt: at }));
    return p.pid;
  };
  try {
    const a = start("t1", "aaaa-1", 1000), b = start("t2", "aaaa-1", 2000), c = start("t3", "bbbb-2", 3000);
    writeFileSync(join(sessions, "999999.json"), JSON.stringify({ pid: 999999, sessionId: "aaaa-1", startedAt: 1 }));
    await new Promise((r) => setTimeout(r, 300));
    const run = (pid) => spawnSync("sh", ["-c", TWIN, "twin", "claude", String(pid)], { env: { HOME: home, PATH: "/usr/bin:/bin" }, encoding: "utf8" }).stdout;
    const ts = [{ address: "t1", state: "live", name: "one" }, { address: "t2", state: "live", name: "two" }, { address: "t3", state: "live", name: "three" }];
    expect(twinOf(run(b), ts, "t2")).toEqual({ address: "t1", where: "one" });
    expect(twinOf(run(a), ts, "t1")).toBeNull();
    expect(twinOf(run(c), ts, "t3")).toBeNull();
    expect(run(b)).not.toContain("999999");
  } finally {
    for (const p of kids) p.kill();
    rmSync(home, { recursive: true, force: true });
  }
}, testLimit(20000));
