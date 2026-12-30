// "Restart to open it here" (core/codex-here.js): a Codex on its shared server, quit and opened again in its terminal.
// A fake hc and a fake process table stand in for Herdr and Codex; the listing script runs for real in a scratch home.
import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HELD, LIST, candidates, commandLine, hereArgv, parseList, promptPart, restartHere, sortRows } from "./codex-here.js";
import { draftOf } from "./send.js";
import { testLimit } from "../test/limit";

const ID = "0199aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee";
const OTHER = "0199bbbb-bbbb-7ccc-8ddd-eeeeeeeeeeee";
const IDLE = "› Ask Codex to do anything\n\n  gpt-x · /w/shop-site · hello\n  ← for agents · ? for shortcuts\n";

// A terminal whose shell (pid 1) runs codex (pid 5): ctrl+c quits it, a typed line starts it again.
function world({ screen = IDLE, status = "done", quits = true, held = 0, starts = true, argv = ["codex"], root = 1 } = {}) {
  const w = { keys: [], sent: [], steps: [], held, fg: { pid: 5, name: "codex", argv, cwd: "/w/shop-site" } };
  w.io = {
    hc: async (args) => {
      const [cmd] = args;
      if (cmd === "get") return { code: 0, stdout: JSON.stringify({ state: "live", pid: root, status: { state: status }, argv: ["zsh"], foreground: w.fg }) };
      if (cmd === "read") return { code: 0, stdout: screen };
      if (cmd === "keys") { w.keys.push(args[2]); if (quits && args[2] === "ctrl+c") w.fg = { pid: 1, name: "zsh", argv: ["zsh"] }; }
      if (cmd === "send") { w.sent.push(args[2]); if (starts) w.fg = { pid: 9, name: "codex", argv: args[2].split(" ") }; }
      return { code: 0, stdout: "" };
    },
    sh: async (script) => {
      if (script === HELD) return { code: 0, stdout: w.held-- > 0 ? "yes\n" : "" };
      return { code: 0, stdout: `F server 100 /h/sessions/2026/01/02/rollout-2026-01-02T00-00-00-${ID}.jsonl\nM {"payload":{"cwd":"/w/shop-site"}}\nU {"payload":{"role":"user","content":[{"type":"input_text","text":"fix the cart"}]}}\n` };
    },
    sleep: async () => {},
    step: (s) => w.steps.push(s),
  };
  return w;
}

test("it quits with ctrl+c, waits for the server to let go, and opens the picked conversation with --no-daemon", async () => {
  const w = world({ held: 3, argv: ["codex", "-s", "read-only"] });
  await restartHere(w.io, "t1", ID);
  expect(w.keys).toEqual(["ctrl+c"]);
  expect(w.sent).toEqual([`codex resume --no-daemon -s read-only ${ID}`]);
  expect(w.steps.length).toBe(3);
});

test("a new conversation waits for nothing and carries no first message", async () => {
  const w = world({ held: 99, argv: ["codex", "-m", "gpt-x", "fix it"] });
  await restartHere(w.io, "t1", null);
  expect(w.sent).toEqual(["codex --no-daemon -m gpt-x"]);
});

test.each([
  ["working", { status: "working" }, "Codex is working"],
  ["working by its screen", { screen: "• Working (2s • esc to interrupt)\n\n› \n" }, "Codex is working"],
  ["unsent text", { screen: "› half a mess\n\n  gpt-x · /w\n  ? for shortcuts\n" }, "unsent text"],
  ["a dialog", { screen: "Do you trust this folder?\n  1. Yes\n" }, "asking something"],
  ["codex is all the terminal runs", { root: 5 }, "only program"],
  ["already on its own", { argv: ["codex", "--no-daemon"] }, "already runs on its own"],
])("nothing is touched when %s", async (_name, o, words) => {
  const w = world(o);
  await expect(restartHere(w.io, "t1", ID)).rejects.toThrow(words);
  expect([w.keys, w.sent]).toEqual([[], []]);
});

test("a Codex that doesn't quit is left alone, with the command to run", async () => {
  const w = world({ quits: false });
  await expect(restartHere(w.io, "t1", ID)).rejects.toThrow(`Nothing was changed: quit it in its terminal, then run codex resume --no-daemon ${ID}`);
  expect(w.sent).toEqual([]);
});

test("a conversation the server never lets go of isn't opened here: it may be another terminal's", async () => {
  const w = world({ held: 1000 });
  const e = await restartHere(w.io, "t1", ID).catch((x) => x);
  expect([e.message.includes("open somewhere else"), e.quit]).toEqual([true, true]);
  expect(w.sent).toEqual([]);
});

test("a Codex that quits and doesn't come back says where the conversation is", async () => {
  const w = world({ starts: false });
  await expect(restartHere(w.io, "t1", ID)).rejects.toThrow(`saved: in its terminal run codex resume --no-daemon ${ID}`);
});

test("only a conversation id goes into the shell", async () => {
  const w = world();
  await expect(restartHere(w.io, "t1", "x; rm -rf /")).rejects.toThrow("isn't a conversation");
  expect(w.sent).toEqual([]);
});

test("the pick list is the server's recent conversations, each once, with its first words", async () => {
  expect((await candidates(world().io, "t1")).rows).toEqual([{ id: ID, at: 100000, held: true, cwd: "/w/shop-site", title: "fix the cart" }]);
});

test("Codex's own words are no title; a subagent's and another terminal's conversations are left out", () => {
  const f = (flag, id, meta, ...users) => [`F ${flag} 10 /h/rollout-x-${id}.jsonl`, `M ${meta}`, ...users.map((u) => `U ${u}`)].join("\n");
  const said = (t) => `{"payload":{"role":"user","content":[{"type":"input_text","text":"${t}"}]}}`;
  const out = parseList(["E /x/codex", f("-", ID, '{"payload":{"cwd":"/a"}}', said("<environment_context>y</environment_context>"), said("# AGENTS.md instructions"), said('<hc from=\\"t1 a\\">the cart</hc>')),
    f("-", OTHER, '{"payload":{"cwd":"/a","source":{"subagent":"guardian"}}}'), f("other", OTHER.replace("b", "c"), "{}")].join("\n"));
  expect(out).toEqual({ home: "/x/codex", rows: [{ id: ID, at: 10000, held: false, cwd: "/a", title: "the cart" }] });
});

test("its folder's conversations come first, then the server's, then the newest", () => {
  const r = (id, cwd, held, at) => ({ id, cwd, held, at });
  expect(sortRows([r("old", "/b", false, 1), r("new", "/b", false, 9), r("held", "/b", true, 2), r("here", "/a", false, 0)], "/a").map((x) => x.id))
    .toEqual(["here", "held", "new", "old"]);
});

test("the command keeps the CLI's flags and its CODEX_HOME, quoted for a shell", () => {
  expect(commandLine(hereArgv(["node", "/x/bin/codex", "resume", OTHER, "--search"], ID), "/my homes/codex"))
    .toBe(`env 'CODEX_HOME=/my homes/codex' /x/bin/codex resume --no-daemon --search ${ID}`);
});

test("Codex's two-line footer isn't unsent text", () => {
  expect(draftOf(promptPart(IDLE), "codex")).toBe("");
});

test("the listing script reads the Codex's own CODEX_HOME and tells the server's files from another's", () => {
  const d = mkdtempSync(join(tmpdir(), "codex-here-"));
  try {
    const home = join(d, "ch"), day = join(home, "sessions/2026/01/02"), bin = join(d, "bin"), proc = (f) => join(day, f);
    mkdirSync(day, { recursive: true });
    mkdirSync(bin);
    const mine = `rollout-2026-01-02T00-00-00-${ID}.jsonl`, theirs = `rollout-2026-01-02T00-00-00-${OTHER}.jsonl`;
    for (const [f, t] of [[mine, 2000], [theirs, 1000]]) {
      writeFileSync(proc(f), '{"payload":{"cwd":"/w"}}\n{"payload":{"role":"user","content":[{"text":"hi"}]}}\n');
      utimesSync(proc(f), Date.now() / 1000 - t, Date.now() / 1000 - t);
    }
    const tool = (name, body) => { writeFileSync(join(bin, name), "#!/bin/sh\n" + body); chmodSync(join(bin, name), 0o755); };
    // ps: a server (pid 7) and another terminal's codex (pid 8); -E: the environment of the Codex asked about
    tool("ps", `case "$*" in *-wwE*) echo "codex CODEX_HOME=${home}";; *) printf '7 /x/codex app-server --listen unix://\\n8 /x/codex --no-daemon\\n';; esac\n`);
    tool("lsof", `case "$2" in 7) echo "n${proc(mine)}";; 8) echo "n${proc(theirs)}";; esac\n`);
    // no /proc for these pids, so it takes ps -E and lsof (as on macOS)
    const out = Bun.spawnSync(["sh", "-c", LIST.replaceAll("/proc/", "/no-proc/").replaceAll("! -d /no-proc/self", "1 = 1"), "codex", "999"],
      { env: { PATH: `${bin}:/usr/bin:/bin`, HOME: d } }).stdout.toString();
    const got = parseList(out);
    expect(got.home).toBe(home);
    expect(got.rows.map((x) => [x.id, x.held, x.title])).toEqual([[ID, true, "hi"]]);
    const held = Bun.spawnSync(["sh", "-c", HELD.replaceAll("/proc/", "/no-proc/"), "codex", ID], { env: { PATH: `${bin}:/usr/bin:/bin`, HOME: d } });
    expect(held.stdout.toString()).toBe("yes\n");
  } finally { rmSync(d, { recursive: true, force: true }); }
}, testLimit(20000));
