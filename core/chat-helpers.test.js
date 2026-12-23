// SF-79: a helper Claude Code starts from a Code Mode script (tools.Agent inside REPL) leaves no Agent call in the log,
// only its files under <session>/subagents/. test/fixtures/chat-code-mode.jsonl is trimmed from a real Code Mode session,
// its words replaced: the script call, "(dispatched)", the Poll with the launch, and the helper's end note.
import { test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Conversation, records, LOG, HELPERS, helperRows } from "./chat-log.js";
import { ChatReader } from "./chat-reader.js";

const AID = "a8af852f61655b663";
const sh = (script, args) => {
  const r = Bun.spawnSync(["sh", "-c", script, ...args]);
  return { code: r.exitCode, stdout: r.stdout.toString() };
};
const now = () => new Date().toISOString();
const base = (type) => ({ parentUuid: null, isSidechain: false, type });
const assistant = (content) => ({ parentUuid: null, isSidechain: false, message: { id: "m" + Math.random(), role: "assistant", content }, type: "assistant", uuid: "u" + Math.random(), timestamp: now() });
const repl = () => assistant([{ type: "tool_use", id: "toolu_repl1", name: "REPL", input: { code: "await tools.Agent({description: 'Check the findings'})" } }]);
const result = (text) => ({ parentUuid: null, isSidechain: false, type: "user", message: { role: "user", content: [{ tool_use_id: "toolu_repl1", type: "tool_result", content: text }] }, timestamp: now() });
const poll = () => assistant([{ type: "tool_use", id: "toolu_poll1", name: "Poll", input: {} }]);
const note = (id) => ({ type: "queue-operation", operation: "enqueue", timestamp: now(), sessionId: "s", content: `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>repl_59</tool-use-id>\n<status>completed</status>\n<summary>Agent finished</summary>\n</task-notification>` });
const meta = (extra = {}) => JSON.stringify({ agentType: "general-purpose", isBuiltIn: true, description: "Check the findings", toolUseId: "repl_59", enclosingToolUseId: "toolu_repl1", spawnDepth: 1, requestShape: "background", model: "opus", ...extra });
const working = JSON.stringify({ isSidechain: true, type: "assistant", message: { role: "assistant", stop_reason: "tool_use", content: [{ type: "tool_use", id: "x", name: "Read", input: {} }] } }) + "\n";
const final = JSON.stringify({ isSidechain: true, type: "assistant", message: { role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: "done" }] } }) + "\n";

let dir, log, subs, since;
beforeEach(() => {
  since = Date.now() - 5000;
  dir = mkdtempSync(join(tmpdir(), "chat helpers "));
  log = join(dir, "s.jsonl");
  subs = join(dir, "s", "subagents");
  mkdirSync(subs, { recursive: true });
  writeFileSync(log, [repl(), result("(dispatched #14)"), poll()].map((l) => JSON.stringify(l) + "\n").join(""));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const launch = (id = AID, extra = {}, text = working) => {
  writeFileSync(join(subs, `agent-${id}.meta.json`), meta(extra));
  writeFileSync(join(subs, `agent-${id}.jsonl`), text);
};
// (APFS moves a file's birth back with its mtime, so the session start goes back too)
const quietFor = (seconds, id = AID) => { since = 0; const t = Date.now() / 1000 - seconds; utimesSync(join(subs, `agent-${id}.jsonl`), t, t); };
const rows = () => helperRows(sh(HELPERS, ["helpers", log, String(since)]).stdout);
const conv = () => {
  const c = new Conversation("claude");
  c.feed(records(sh(LOG, ["log", "tail", log, "0"]).stdout).records);
  c.helperFiles(rows());
  return c;
};
const names = () => conv().running().map((h) => h.desc);

test("a Code Mode log alone names no helper; its files do, while the transcript grows", () => {
  expect(names()).toEqual([]);
  const before = Date.now();
  launch();
  expect(names()).toEqual(["Check the findings"]);
  appendFileSync(join(subs, `agent-${AID}.jsonl`), working);
  expect(names()).toEqual(["Check the findings"]);
  const [h] = conv().running();
  // written during this test, however long it took (a file's time may be a little coarse)
  expect(h.at).toBeGreaterThanOrEqual(before - 2000);
  expect(h.at).toBeLessThanOrEqual(Date.now() + 2000);
});

test("a real Code Mode log: working until its end note", () => {
  const lines = readFileSync(join(import.meta.dir, "../test/fixtures/chat-code-mode.jsonl"), "utf8").trimEnd().split("\n");
  expect(lines.join("")).not.toContain('"name":"Agent"');
  launch(AID, { toolUseId: "repl_592645e5-6637-44b2-8232-76a88dba2582" });
  writeFileSync(log, lines.slice(0, -1).join("\n") + "\n");
  expect(names()).toEqual(["Check the findings"]);
  appendFileSync(log, lines.at(-1) + "\n");
  expect(names()).toEqual([]);
});

test("its task-notification ends it, even read before the folder", () => {
  launch();
  appendFileSync(log, JSON.stringify(note(AID)) + "\n");
  expect(names()).toEqual([]);
});

test("another task's notification does not", () => {
  launch();
  appendFileSync(log, JSON.stringify(note("aother")) + "\n");
  expect(names()).toEqual(["Check the findings"]);
});

test("Claude Code's own finished mark ends it", () => {
  launch(AID, { finished: true });
  expect(names()).toEqual([]);
});

test("a final message ends it only once the transcript has been quiet a minute", () => {
  launch(AID, {}, working + final);
  expect(names()).toEqual(["Check the findings"]);
  quietFor(90);
  expect(names()).toEqual([]);
});

test("quiet in the middle of a call (a long test run) is still working; three hours of silence is gone", () => {
  launch();
  quietFor(600);
  expect(names()).toEqual(["Check the findings"]);
  quietFor(4 * 3600);
  expect(names()).toEqual([]);
});

test("a plain Agent call and its meta are one helper", () => {
  launch(AID, { toolUseId: "toolu_plain", enclosingToolUseId: undefined });
  appendFileSync(log, JSON.stringify(assistant([{ type: "tool_use", id: "toolu_plain", name: "Agent", input: { description: "Check the findings" } }])) + "\n");
  expect(names()).toEqual(["Check the findings"]);
  appendFileSync(log, JSON.stringify(note(AID).content ? { ...note(AID), content: note(AID).content.replace("repl_59", "toolu_plain") } : {}) + "\n");
  expect(names()).toEqual([]);
});

test("a helper known by its task id is not counted again", () => {
  launch(AID, { toolUseId: "other", enclosingToolUseId: "other" });
  const c = conv();
  c.helpers.set("toolu_x", { desc: "Check the findings", done: false, task: AID, at: Date.now() });
  expect(c.running()).toHaveLength(1);
});

test("a meta from before the session start is ignored", () => {
  launch();
  since = Date.now() + 60000;
  expect(names()).toEqual([]);
});

test("no folder, a half-written meta and a meta with no description", () => {
  writeFileSync(join(subs, "agent-half.meta.json"), "{\"descr");
  writeFileSync(join(subs, "agent-bare.meta.json"), "{}");
  writeFileSync(join(subs, "agent-bare.jsonl"), working);
  expect(names()).toEqual(["a helper"]);
  expect(helperRows(sh(HELPERS, ["helpers", join(dir, "none.jsonl")]).stdout)).toEqual([]);
});

test("the reader looks at the folder on its pull, and drops the row when it ends", async () => {
  launch();
  const r = new ChatReader({ sh: async (script, args) => sh(script, args) }, "t1");
  Object.assign(r, { path: log, kind: "claude", pid: 1, since });
  await r.pull();
  expect(r.conv.running().map((h) => h.desc)).toEqual(["Check the findings"]);
  writeFileSync(join(subs, `agent-${AID}.meta.json`), meta({ finished: true }));
  r.helpersAt = 0;
  expect(await r.pull()).toBe(true);
  expect(r.conv.running()).toEqual([]);
});

// The window's chat has its own loop over the same script (mods/chat/main.js lookHelpers()).
test("the window's chat looks beside its log, at most every 3 s, and redraws when the rows change", async () => {
  launch();
  const src = await Bun.file(join(import.meta.dir, "../mods/chat/main.js")).text();
  const at = src.indexOf("\n  async lookHelpers(cx) {");
  expect(at).toBeGreaterThan(0);
  const method = src.slice(at, src.indexOf("\n  }\n", at) + 4);
  const chat = new Function("HELPERS", "helperRows", `return { ${method} };`)(HELPERS, helperRows);
  let asks = 0, draws = 0;
  // pinned: the window's chat means "scrolled to the bottom" by it
  Object.assign(chat, { kind: "claude", pinned: true, path: log, phase: "ready", t: { created_ms: since }, conv: new Conversation("claude"),
    runThere: async (script, args) => { asks++; return sh(script, args); } });
  const cx = { notify: () => { draws++; } };
  await chat.lookHelpers(cx);
  expect(chat.conv.running().map((h) => h.desc)).toEqual(["Check the findings"]);
  await chat.lookHelpers(cx);
  expect([asks, draws]).toEqual([1, 1]);
  writeFileSync(join(subs, `agent-${AID}.meta.json`), meta({ finished: true }));
  chat.helpersAt = 0;
  await chat.lookHelpers(cx);
  expect([chat.conv.running().length, draws]).toEqual([0, 2]);
  Object.assign(chat, { ended: true, helpersAt: 0 });
  await chat.lookHelpers(cx);
  expect(asks).toBe(2);
});

test("an end note older than the loaded page still ends it", () => {
  launch(AID, {}, working);
  appendFileSync(log, JSON.stringify(note(AID)) + "\n");
  quietFor(90);
  const c = new Conversation("claude"); // a reopened chat: none of the log fed
  c.helperFiles(rows());
  expect(c.running()).toEqual([]);
});

for (const [how, last] of [
  ["interrupted", { isSidechain: true, type: "user", message: { role: "user", content: [{ type: "text", text: "[Request interrupted by user]" }] } }],
  ["stopped by an API error", { isSidechain: true, type: "assistant", isApiErrorMessage: true, message: { role: "assistant", content: [{ type: "text", text: "API Error" }] } }],
  ["cut at its output limit", { isSidechain: true, type: "assistant", message: { role: "assistant", stop_reason: "max_tokens", content: [{ type: "text", text: "…" }] } }],
]) test(`one ${how} ends once quiet`, () => {
  launch(AID, {}, working + JSON.stringify(last) + "\n");
  expect(names()).toEqual(["Check the findings"]);
  quietFor(90);
  expect(names()).toEqual([]);
});

test("the window's chat drops a helper's row when its agent ends while the helper works", async () => {
  launch();
  const src = await Bun.file(join(import.meta.dir, "../mods/chat/main.js")).text();
  const at = src.indexOf("\n  async lookHelpers(cx) {");
  const chat = new Function("HELPERS", "helperRows", `return { ${src.slice(at, src.indexOf("\n  }\n", at) + 4)} };`)(HELPERS, helperRows);
  let draws = 0;
  Object.assign(chat, { kind: "claude", pinned: true, path: log, phase: "ready", t: { created_ms: since }, conv: new Conversation("claude"),
    runThere: async (script, args) => sh(script, args) });
  const cx = { notify: () => { draws++; } };
  await chat.lookHelpers(cx);
  expect(chat.conv.running()).toHaveLength(1);
  chat.ended = true;
  await chat.lookHelpers(cx);
  expect([chat.conv.running().length, chat.helperList.length, draws]).toEqual([0, 0, 2]);
  await chat.lookHelpers(cx);
  expect(draws).toBe(2);
});

test("three hours of silence count on from the last look, should the looks stop", () => {
  launch();
  const c = conv();
  expect(c.running()).toHaveLength(1);
  const real = Date.now, later = real() + 4 * 3600000;
  Date.now = () => later;
  try { expect(c.running()).toEqual([]); } finally { Date.now = real; }
});

test("Codex logs are never looked beside", async () => {
  launch();
  const asked = [];
  const r = new ChatReader({ sh: async (script, args) => { asked.push(args[0]); return sh(script, args); } }, "t1");
  Object.assign(r, { path: log, kind: "codex", pid: 1, since });
  await r.pull();
  expect(asked).not.toContain("helpers");
});
