// How often a followed chat starts a program (core/chat-poll.js).
import { describe, expect, test } from "bun:test";
import { Relook, OpenFlags, WebRead, WEB_QUIET, DREW_FOR, changes, factsOf, LOOK_QUIET, LOOK_SOON, SOON_FOR, FLAG_EVERY, FLAG_GONE } from "./chat-poll.js";
import { ChatReader } from "./chat-reader.js";

const t = (over = {}) => ({ state: "live", turn: 1, title: "✳ Fix the login", status: { state: "idle", app: "claude" }, foreground: { name: "claude", pid: 7 }, ...over });

describe("when the log is looked for again", () => {
  test("the first time, then only when the facts change or a while passed", () => {
    const r = new Relook();
    expect(r.due(t(), 0)).toBe(true);
    // just changed: looked for often, the new file may be written a moment later
    expect(r.due(t(), LOOK_SOON - 1)).toBe(false);
    expect(r.due(t(), LOOK_SOON)).toBe(true);
    // quiet for a while: seldom
    const quiet = SOON_FOR + LOOK_QUIET;
    expect(r.due(t(), quiet)).toBe(true);
    expect(r.due(t(), quiet + LOOK_QUIET - 1)).toBe(false);
    expect(r.due(t(), quiet + LOOK_QUIET)).toBe(true);
  });

  for (const [what, over] of [["a turn", { turn: 2 }], ["its state", { status: { state: "working" } }], ["its process", { foreground: { pid: 8 } }], ["its title", { title: "✳ Claude Code" }]]) {
    test(`at once when ${what} changes`, () => {
      const r = new Relook();
      r.due(t(), 0);
      expect(r.due(t(over), 1)).toBe(true);
    });
  }

  test("the title's spinner is no change", () => {
    expect(factsOf(t({ title: "⠐ Fix the login" }))).toBe(factsOf(t({ title: "✳ Fix the login" })));
  });

  test("the web's reader asks FIND again only for a reason", async () => {
    let finds = 0;
    const r = new ChatReader({ sh: async () => { finds++; return { code: 0, stdout: "/logs/a.jsonl\n" }; } }, "t1");
    await r.locate(t());
    for (let i = 0; i < 5; i++) await r.locate(t());
    expect(finds).toBe(1);
    await r.locate(t({ turn: 2 }));
    expect(finds).toBe(2);
  });
});

describe("what a folder watch's batch means", () => {
  const dir = "/h/.claude/projects/-x";
  const own = `${dir}/aaa.jsonl`;

  test("its own log, or a helper's file beside it", () => {
    expect(changes([own], dir, own, new Set()).own).toBe(true);
    expect(changes([`${dir}/aaa/subagents/agent-1.jsonl`], dir, own, new Set()).own).toBe(true);
    // the watch may name the folder by its real path
    expect(changes(["/private/h/.claude/projects/-x/aaa.jsonl"], dir, own, new Set()).own).toBe(true);
  });

  test("another chat's log is not a reason to read, and is news only once", () => {
    const seen = new Set();
    const other = `${dir}/bbb.jsonl`;
    expect(changes([other], dir, own, seen)).toEqual({ own: false, fresh: true });
    expect(changes([other], dir, own, seen)).toEqual({ own: false, fresh: false });
    expect(changes([`${dir}/bbb/subagents/agent-1.jsonl`], dir, own, seen)).toEqual({ own: false, fresh: false });
  });

  test("the folder itself, or nothing named, means anything may have changed", () => {
    expect(changes([dir], dir, own, new Set()).own).toBe(true);
    expect(changes([], dir, own, new Set()).own).toBe(true);
  });
});

describe("when the web's reader reads", () => {
  test("every time while it works, draws or just changed; else seldom", () => {
    const g = new WebRead();
    expect(g.due(t(), true, 0)).toBe(true); // no page read yet
    const quiet = DREW_FOR + 1;
    expect(g.due(t(), false, quiet)).toBe(false);
    expect(g.due(t(), false, WEB_QUIET)).toBe(true);
    g.drew(WEB_QUIET + 10);
    expect(g.due(t(), false, WEB_QUIET + 20)).toBe(true);
    const later = WEB_QUIET + 10 + DREW_FOR;
    expect(g.due(t(), false, later)).toBe(false);
    expect(g.due(t({ turn: 2 }), false, later + 1)).toBe(true);
    expect(g.due(t({ turn: 2, status: { state: "working" } }), false, later + 10 * DREW_FOR)).toBe(true);
    expect(g.due(t({ turn: 2, status: { state: "working" } }), false, later + 10 * DREW_FOR + 1)).toBe(true);
  });
});

describe("one touch for every open chat", () => {
  test("the first one due touches them all; a new one at once", () => {
    const f = new OpenFlags();
    expect(f.take("t1", 0)).toEqual(["t1"]);
    expect(f.take("t2", 1)).toEqual(["t1", "t2"]);
    expect(f.take("t1", 2)).toBeNull();
    expect(f.take("t2", FLAG_EVERY + 1)).toEqual(["t1", "t2"]);
    expect(f.take("t1", FLAG_EVERY + 2)).toBeNull();
  });

  test("a closed chat, or one gone quiet, is left alone; a failed touch is made again", () => {
    const f = new OpenFlags();
    f.take("t1", 0);
    f.take("t2", 0);
    f.drop("t1");
    expect(f.take("t2", FLAG_EVERY)).toEqual(["t2"]);
    f.failed(["t2"]);
    expect(f.take("t2", FLAG_EVERY + 1)).toEqual(["t2"]);
    f.take("t3", 0);
    expect(f.take("t2", FLAG_GONE + 2 * FLAG_EVERY)).toEqual(["t2"]);
  });
});
