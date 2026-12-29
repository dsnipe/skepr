import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inputLine, sendBody, steerNow, markSaid, watchDialog, draftOf, liftDraft, sendTyped } from "./send.js";
import { LOG, Conversation, records } from "./chat-log.js";

// A Claude Code terminal as hc sees it: what its screen shows after each call.
function fakeClaude({ lost }) {
  const calls = [];
  let box = "❯ ", status = "idle";
  const screen = () => `● ok\n────\n${box}\n────\n  ⏵⏵ auto mode on`;
  const io = {
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
    status: () => status,
    hc: async (args) => {
      calls.push(args[0] === "send" ? "send" : args.join(" "));
      if (args[0] === "send") {
        // the pictures turn into markers; its own Enter is lost while it reads them (lost), else it starts
        box = `❯ [Image #1] [Image #2]${args[2].split("\n")[0]}`;
        if (!lost) { box = "❯ "; status = "working"; return { code: 0, stdout: '{"started":true}' }; }
        await new Promise((r) => setTimeout(r, 120));
        return { code: 0, stdout: JSON.stringify({ started: status === "working" }) };
      }
      if (args[0] === "read") return { code: 0, stdout: screen() };
      if (args[0] === "keys" && args[2] === "enter") { box = "❯ "; status = "working"; }
      return { code: 0, stdout: "" };
    },
  };
  return { io, calls, box: () => box };
}

test("the input box is the last prompt line on Claude Code's screen", () => {
  expect(inputLine("❯ old message\n● reply\n────\n❯ [Image #1]hi\n────")).toBe("❯ [Image #1]hi");
  expect(inputLine("no prompt here")).toBe(null);
});

test("a message with pictures whose Enter Claude Code lost gets it again, once", async () => {
  const c = fakeClaude({ lost: true });
  const r = await sendBody(c.io, "t1", "claude", "look at these\n\n/var/files/t1/a.png\n\n/var/files/t1/b.png");
  expect(r.code).toBe(0);
  expect(c.box()).toBe("❯ ");
  expect(c.calls.filter((x) => x === "keys t1 enter").length).toBe(1);
});

test("one that went in presses nothing more, and words alone are never watched", async () => {
  const c = fakeClaude({ lost: false });
  await sendBody(c.io, "t1", "claude", "look\n\n/var/files/t1/a.png");
  expect(c.calls).not.toContain("keys t1 enter");
  const d = fakeClaude({ lost: false });
  await sendBody(d.io, "t1", "codex", "words only");
  // (Codex's prompt is read once for a half-typed line: SF-48)
  expect(d.calls).toEqual(["read t1 --lines 0", "send"]);
});

// A Claude Code log as LOG reads it, fed to a Conversation.
async function conv(lines) {
  const dir = mkdtempSync(join(tmpdir(), "queue-"));
  const f = join(dir, "log.jsonl");
  writeFileSync(f, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const p = Bun.spawn(["sh", "-c", LOG, "log", "tail", f, "0"], { stdout: "pipe", stderr: "ignore" });
  const out = await new Response(p.stdout).text();
  rmSync(dir, { recursive: true });
  const c = new Conversation("claude");
  c.feed(records(out).records);
  return c;
}
const at = "2026-11-04T14:51:02.192Z";
const q = (operation, content, more = {}) => ({ type: "queue-operation", operation, timestamp: at, sessionId: "s", ...(content !== undefined ? { content } : {}), ...more });

test("words typed while Claude Code works show queued until it takes them", async () => {
  const typed = q("enqueue", "[Image #5]what is this");
  expect((await conv([typed])).queued()).toEqual([{ id: expect.any(String), raw: "[Image #5]what is this", at: Date.parse(at), text: "what is this", images: 1 }]);
  // taken in mid-turn, or at the end of its turn
  expect((await conv([typed, q("remove", "[Image #5]what is this", { reason: "absorbed_mid_turn" })])).queued()).toEqual([]);
  expect((await conv([typed, q("dequeue")])).queued()).toEqual([]);
  // a job's end has its place in the queue too: the oldest goes first
  const note = "<task-notification>\n<task-id>b1</task-id>\n<tool-use-id>t1</tool-use-id>\n<status>completed</status>\n</task-notification>";
  const c = await conv([q("enqueue", note), typed, q("dequeue")]);
  expect(c.queued().map((x) => x.text)).toEqual(["what is this"]);
});

// A message in Claude Code's own queue: Send now presses Ctrl+Enter only while its screen offers it (#662)
test("Send now on a queued message presses Ctrl+Enter only while Claude Code offers it", async () => {
  const fake = (offers, status = "working") => {
    const calls = [];
    const io = {
      sleep: async () => {},
      status: () => status,
      hc: async (args) => {
        calls.push(args.join(" "));
        return { code: 0, stdout: args[0] === "read" ? `● working\n❯ \n${offers ? "  ctrl+enter to send now" : "  esc to interrupt"}` : "" };
      },
    };
    return { io, calls };
  };
  const on = fake(true);
  expect(await steerNow(on.io, "t1")).toBe(true);
  expect(on.calls).toContain("keys t1 ctrl+enter");
  // not offered: nothing pressed (on an empty prompt Ctrl+Enter would do something else), and it says so
  const off = fake(false);
  expect(await steerNow(off.io, "t1")).toBe(false);
  expect(off.calls.some((c) => c.startsWith("keys"))).toBe(false);
  // the agent no longer works: its queue goes in on its own
  const idle = fake(false, "idle");
  expect(await steerNow(idle.io, "t1")).toBe(false);
  expect(idle.calls.length).toBe(1);
});

// SHEP-93: eleven pictures take Claude Code long to read: the box fills marker by marker, its Enter is lost
function slowClaude({ pics = 11, takes = Infinity, startsOnEnter = 1 } = {}) {
  const calls = [];
  let box = "❯ ", shown = 0, enters = 0, status = "idle", loading = false;
  const io = {
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 2))),
    status: () => status,
    hc: async (args) => {
      calls.push(args[0] === "send" ? "send" : args.join(" "));
      if (args[0] === "send") {
        loading = true;
        // hc send answers before the pictures are read, its Enter lost
        return { code: 0, stdout: '{"started":false}' };
      }
      if (args[0] === "read") {
        // a marker more on each look while it reads them
        if (loading && shown < pics) shown++;
        if (loading) box = `❯ ${Array.from({ length: shown }, (_, i) => `[Image #${i + 1}]`).join(" ")} more images - save to repo`;
        if (shown >= pics) loading = false;
        return { code: 0, stdout: `● ok\n────\n${box}\n────\n  ⏵⏵ auto mode on` };
      }
      if (args[0] === "keys" && args[2] === "enter") {
        enters++;
        // an Enter while it still reads is lost too
        if (!loading && enters >= startsOnEnter && enters <= takes) { box = "❯ "; status = "working"; }
      }
      return { code: 0, stdout: "" };
    },
  };
  return { io, calls, box: () => box, enters: () => enters };
}
const BODY = "more images - save to repo\n\n" + Array.from({ length: 11 }, (_, i) => `/var/files/t1/web-${i}.jpeg`).join("\n\n");
const QUICK = { looks: 60, every: 1, enters: 4 };

test("eleven pictures: Enter lost while they load goes again once the box is still, and it goes in", async () => {
  const c = slowClaude();
  const r = await sendBody(c.io, "t1", "claude", BODY);
  expect(r.code).toBe(0);
  expect(c.box()).toBe("❯ ");
});

test("one that stays in the box is not sent: it fails as stuck, and sending it again presses Enter, never types it twice", async () => {
  const { sendTyped, STUCK } = await import("./send.js");
  const c = slowClaude({ takes: 0 });
  const r = await sendTyped(c.io, "t1", "claude", BODY, QUICK);
  expect(r.code).toBe(1);
  expect(r.stuck).toBe(true);
  expect(r.stderr).toBe(STUCK);
  expect(c.enters()).toBe(4);
  // Retry: the box holds it already
  const again = slowClaude({ takes: Infinity });
  again.io.hc(["send", "t1", BODY]);
  for (let i = 0; i < 12; i++) await again.io.hc(["read", "t1"]);
  again.calls.length = 0;
  const r2 = await sendTyped(again.io, "t1", "claude", BODY, QUICK, true);
  expect(r2.code).toBe(0);
  expect(again.calls).not.toContain("send");
  expect(again.box()).toBe("❯ ");
});

test("a dialog on screen (no box under its rule) is never pressed", async () => {
  const { holds, settleBox } = await import("./send.js");
  const calls = [];
  const io = { sleep: async () => {}, hc: async (args) => { calls.push(args.join(" ")); return { code: 0, stdout: "❯ more images - save to repo\n● reply\n Do you want to proceed?\n❯ 1. Yes\n  2. No" }; } };
  expect(await settleBox(io, "t1", BODY, QUICK)).toBe(true);
  expect(calls.some((c) => c.startsWith("keys"))).toBe(false);
  expect(holds("❯ ", BODY)).toBe(false);
  expect(holds("❯ [Pasted text #1 +12 lines]", "a\nb")).toBe(true);
  // sent again: only this very message counts, never another one starting the same
  expect(holds("❯ [Image #1] [Image #2] more images - save to repo", BODY, true)).toBe(true);
  expect(holds("❯ [Image #1] more images - save to repo and the old ones", BODY, true)).toBe(false);
  expect(holds("❯ [Image #1] other words", BODY, true)).toBe(false);
});

test("a screen that can't be read proves nothing: it keeps looking, and a box that then holds it is stuck", async () => {
  const { settleBox } = await import("./send.js");
  let n = 0;
  const io = { sleep: async () => {}, hc: async (args) => {
    if (args[0] !== "read") return { code: 0, stdout: "" };
    n++;
    return n <= 3 ? { code: 1, stdout: "", stderr: "unreachable" } : { code: 0, stdout: `● ok\n────\n❯ [Image #1] more images - save to repo\n────` };
  } };
  expect(await settleBox(io, "t1", BODY, { looks: 10, every: 1, enters: 0 })).toBe(false);
  // never read at all: hc send's word stands
  const blind = { sleep: async () => {}, hc: async () => ({ code: 1, stdout: "" }) };
  expect(await settleBox(blind, "t1", BODY, { looks: 3, every: 1, enters: 1 })).toBe(true);
});

test("a stuck one taken in late is not typed again by its Retry", async () => {
  const { sendTyped } = await import("./send.js");
  const c = slowClaude();
  const calls = [];
  const io = { ...c.io, hc: async (args) => { calls.push(args[0]); return args[0] === "read" ? { code: 0, stdout: "● ok\n────\n❯ \n────" } : { code: 0, stdout: "" }; } };
  const r = await sendTyped(io, "t1", "claude", BODY, QUICK, true);
  expect(r.code).toBe(0);
  expect(calls).not.toContain("send");
});

test("a file alone (no words, not a picture) still in the box is not taken as sent", async () => {
  const { holds } = await import("./send.js");
  expect(holds("❯ /var/files/t1/report.txt", "/var/files/t1/report.txt")).toBe(true);
  expect(holds("❯ /var/files/t1/report.txt", "/var/files/t1/report.txt", true)).toBe(true);
  expect(holds("❯ ", "/var/files/t1/report.txt")).toBe(false);
});

test("a send whose chat closed (no answer ever comes) doesn't hold up the next one to that agent", async () => {
  const { sendTyped } = await import("./send.js");
  const sent = [];
  const later = (ms) => new Promise((r) => setTimeout(r, ms));
  const io = { sleep: later, giveUp: later, hc: (args) => {
    if (args[0] !== "send") return Promise.resolve({ code: 0, stdout: "" });
    sent.push(args[2]);
    return args[2] === "first" ? new Promise(() => {}) : Promise.resolve({ code: 0, stdout: "{}" });
  } };
  const opts = { ...QUICK, queue: 50 };
  void sendTyped(io, "t-closed", "codex", "first", opts, false, false);
  const r = await sendTyped(io, "t-closed", "codex", "second", opts, false, false);
  expect(r.code).toBe(0);
  expect(sent).toEqual(["first", "second"]);
});

test("markSaid labels the agent with when the person wrote, and never fails the send (#1217)", async () => {
  const calls = [];
  markSaid({ hc: async (args) => { calls.push(args.join(" ")); return { code: 0 }; } }, "vm/t4", 1234);
  await Promise.resolve(); await Promise.resolve();
  expect(calls).toEqual(["label vm/t4 herdr.said=1234"]);
  // hc throwing or refusing: nothing breaks
  expect(() => markSaid({ hc: () => { throw new Error("no hc"); } }, "t1")).not.toThrow();
  markSaid({ hc: async () => { throw new Error("down"); } }, "t1");
  await new Promise((r) => setTimeout(r, 5));
});

// After an unknown slash command: the screen is watched for a dialog.
function screens(list) {
  let i = 0;
  const calls = [];
  return { calls, io: { sleep: async () => {}, hc: async (a) => { calls.push(a.join(" ")); return { code: 0, stdout: list[Math.min(i++, list.length - 1)] }; } } };
}
const DIALOG = "Pick one\n❯ 1. a\n  2. b\n  Enter to select · Esc to cancel";
const IDLE = "● ok\n────\n❯ \n────";

test("a dialog on two reads in a row is seen", async () => {
  const s = screens([IDLE, DIALOG, DIALOG]);
  expect(await watchDialog(s.io, "t1")).toBe(true);
  expect(s.calls.length).toBe(3);
});

test("a dialog on one read only (a screen still drawing) is not enough", async () => {
  const s = screens([IDLE, DIALOG, IDLE]);
  expect(await watchDialog(s.io, "t1")).toBe(false);
});

test("no dialog: it looks the few times and gives up", async () => {
  const s = screens([IDLE]);
  expect(await watchDialog(s.io, "t1", { looks: 5, every: 1 })).toBe(false);
  expect(s.calls.length).toBe(5);
});

test("a screen that can't be read is no dialog", async () => {
  const io = { sleep: async () => {}, hc: async () => ({ code: 1, stdout: "" }) };
  expect(await watchDialog(io, "t1", { looks: 3, every: 1 })).toBe(false);
});

// SF-48: a line half-typed in the agent's prompt does not glue to the message
// Words wrapped at a screen width, as a terminal draws them (continuation lines indented under the prompt mark).
function wrap(words, width, mark) {
  const room = width - 2, rows = [];
  for (const para of words.split("\n")) {
    let row = "";
    for (const w of para.split(" ")) {
      if (row && (row + " " + w).length > room) { rows.push(row); row = w; } else row = row ? row + " " + w : w;
    }
    rows.push(row);
  }
  return rows.map((r, i) => (i ? "  " : mark + " ") + r);
}
const claudeScreen = (draft, width) => ["● ok", "─".repeat(width), ...wrap(draft, width, "❯"), "─".repeat(width), "  ⏵⏵ auto mode on"].join("\n");
const codexScreen = (draft, width) => ["• ok", "", ...wrap(draft, width, "›"), "", "  gpt-5.5 high · 100% context left".padEnd(width - 1, " ")].join("\n");

// A terminal with a draft in its prompt: Ctrl+E, Ctrl+U clear it (its first line), hc send types the message after it.
function fakeTerm(kind, draft, width, { stubborn = 0, perPass = false, ghost = false, slow = 0 } = {}) {
  const calls = [];
  let box = draft, pressed = 0, pending = false, slowReads = 0;
  const screen = () => (kind === "codex" ? codexScreen : claudeScreen)(box, width);
  const io = {
    sleep: async () => {},
    status: () => "idle",
    hc: async (args) => {
      calls.push(args.join(" "));
      if (args[0] === "read") { if (pending && --slowReads < 0) { box = ""; pending = false; } return { code: 0, stdout: screen() }; }
      if (args[0] === "keys" && args.includes("ctrl+u") && slow && !pending && box) { pending = true; slowReads = slow; return { code: 0, stdout: "" }; }
      if (args[0] === "keys" && args.includes("ctrl+u") && !ghost) { pressed++; if (perPass) box = box.split("\n").slice(1).join("\n"); else if (pressed > stubborn) box = ""; }
      if (args[0] === "send") { const glued = box + args[2]; box = ""; return { code: 0, stdout: JSON.stringify({ started: true, glued }) }; }
      return { code: 0, stdout: "" };
    },
  };
  return { io, calls, box: () => box };
}

const DRAFT = "please also look at the failing test in the billing folder and tell me why it is slow";
for (const width of [40, 60, 80, 120]) {
  test(`the half-typed line is read off Claude Code's and Codex's screens at ${width} columns`, () => {
    expect(draftOf(claudeScreen(DRAFT, width), "claude")).toBe(DRAFT);
    // (Codex's rows come back as lines: its screen has no rule to tell its width by)
    expect(draftOf(codexScreen(DRAFT, width), "codex").replace(/\n/g, " ")).toBe(DRAFT);
  });
}

test("an empty prompt, a placeholder, a menu and a picture marker are no draft to move", () => {
  expect(draftOf(claudeScreen("", 80), "claude")).toBe("");
  expect(draftOf(claudeScreen('Try "how does auth work?"', 80), "claude")).toBe("");
  expect(draftOf(codexScreen("Ask Codex to do anything", 80), "codex")).toBe("");
  expect(draftOf(claudeScreen("Send a message to try again", 80), "claude")).toBe("");
  expect(draftOf(claudeScreen("Press up to edit queued messages", 80), "claude")).toBe("");
  expect(draftOf("Pick one\n› 1. Red\n  2. Blue", "codex")).toBe(null);
  expect(draftOf("❯ an old message\n● reply\nno box", "claude")).toBe(null);
  expect(draftOf(claudeScreen("a typed\nnew line", 80), "claude")).toBe("a typed\nnew line");
});

for (const kind of ["claude", "codex"]) {
  test(`${kind}: a draft is cleared, the message goes alone and the draft comes back`, async () => {
    const c = fakeTerm(kind, DRAFT, 60);
    const r = await sendBody(c.io, "t1", kind, "hello there");
    expect(r.code).toBe(0);
    expect(r.draft.replace(/\n/g, " ")).toBe(DRAFT);
    expect(JSON.parse(r.stdout).glued).toBe("hello there");
    const order = c.calls.map((x) => x.split(" ")[0] + (x.includes("ctrl+u") ? "!" : ""));
    expect(order.indexOf("keys!")).toBeGreaterThan(-1);
    expect(order.indexOf("keys!")).toBeLessThan(order.indexOf("send"));
  });

  test(`${kind}: no draft, no keys pressed and nothing given back`, async () => {
    const c = fakeTerm(kind, "", 60);
    const r = await sendBody(c.io, "t1", kind, "hello");
    expect(r.draft).toBeUndefined();
    expect(c.calls.some((x) => x.startsWith("keys"))).toBe(false);
  });
}

test("a draft that takes more than one pass gets its Backspace between them, and Ctrl+C is never pressed", async () => {
  const c = fakeTerm("claude", "one\ntwo", 60, { stubborn: 1 });
  const r = await sendTyped(c.io, "t1", "claude", "hi");
  expect(r.draft).toBe("one\ntwo");
  expect(c.calls.filter((x) => x.startsWith("keys")).join("|")).toBe("keys t1 ctrl+e ctrl+u|keys t1 backspace ctrl+e ctrl+u");
  expect(c.calls.join(" ")).not.toContain("ctrl+c");
});

test("a draft behind a picture marker stays where it is (its words can't be read back)", async () => {
  const c = fakeTerm("claude", "[Image #1] what is this", 80);
  expect(await liftDraft(c.io, "t1", "claude")).toBe(null);
  expect(c.calls.some((x) => x.startsWith("keys"))).toBe(false);
});

test("other CLIs and an agent that can't be read are sent to as before", async () => {
  const c = fakeTerm("claude", DRAFT, 60);
  expect(await liftDraft(c.io, "t1", "gemini")).toBe(null);
  const bad = { sleep: async () => {}, hc: async () => ({ code: 1, stdout: "" }) };
  expect(await liftDraft(bad, "t1", "claude")).toBe(null);
});

test("a message sent again after it stayed in the box never lifts a draft", async () => {
  const c = fakeTerm("claude", DRAFT, 60);
  const r = await sendTyped(c.io, "t1", "claude", "hi", undefined, true);
  expect(r.draft).toBeUndefined();
  expect(c.calls.some((x) => x.startsWith("keys"))).toBe(false);
});

test("a draft with an empty line in it comes back whole, on both CLIs", () => {
  expect(draftOf(claudeScreen("first part\n\nsecond part", 80), "claude")).toBe("first part\n\nsecond part");
  expect(draftOf(codexScreen("first part\n\nsecond part", 80), "codex")).toBe("first part\n\nsecond part");
});

test("long words, a cut URL and wide letters are not changed by the joining", () => {
  const url = "https://example.com/" + "a".repeat(50);
  // a word wider than the screen is cut in two: joined with nothing
  const cut = ["● ok", "─".repeat(40), "❯ see " , "  " + url.slice(0, 38), "  " + url.slice(38), "─".repeat(40)].join("\n").replace("❯ see ", "❯ " + url.slice(0, 0) + "see");
  expect(draftOf(cut, "claude")).toBe("see " + url);
  const long = "an environment variable for the configuration directory and then the rest of it";
  for (const w of [40, 60, 80]) expect(draftOf(claudeScreen(long, w), "claude")).toBe(long);
  const wide = "这是一个很长的句子 这是一个很长的句子 这是一个很长的句子";
  expect(draftOf(claudeScreen(wide, 30), "claude")).toBe(wide);
});

test("a line that can't all be cleared is given back and nothing is sent (it would glue)", async () => {
  const many = Array.from({ length: 20 }, (_, i) => "line " + i).join("\n");
  const c = fakeTerm("claude", many, 60, { perPass: true });
  const r = await sendBody(c.io, "t1", "claude", "hi");
  expect(r.code).not.toBe(0);
  expect(r.draft).toBe(many);
  expect(c.calls.some((x) => x === "send" || x.startsWith("send "))).toBe(false);
});

test("a send that throws after the line was lifted still gives the line back", async () => {
  const c = fakeTerm("codex", DRAFT, 60);
  const real = c.io.hc;
  c.io.hc = async (args) => { if (args[0] === "send") throw new Error("hc died"); return real(args); };
  const r = await sendBody(c.io, "t1", "codex", "hi");
  expect(r.code).toBe(1);
  expect(r.draft.replace(/\n/g, " ")).toBe(DRAFT);
});

test("a held message (lift off) leaves the line where it is", async () => {
  const c = fakeTerm("claude", DRAFT, 60);
  const r = await sendBody(c.io, "t1", "claude", "hi", false, false);
  expect(r.draft).toBeUndefined();
  expect(c.calls.some((x) => x.startsWith("keys"))).toBe(false);
});

test("a real line that only begins like a placeholder is a draft", () => {
  expect(draftOf(codexScreen("Summarize recent commits since Monday", 80), "codex")).toBe("Summarize recent commits since Monday");
  expect(draftOf(codexScreen("Explain this codebase and then list the TODOs", 120), "codex")).toBe("Explain this codebase and then list the TODOs");
  expect(draftOf(claudeScreen('Try "the other way" instead', 80), "claude")).toBe('Try "the other way" instead');
});

test("Codex: a typed new line stays a line, and a draft row that reads like a footer is still the draft", () => {
  expect(draftOf(codexScreen("a typed\nnew line", 80), "codex")).toBe("a typed\nnew line");
  // (a draft that starts like a numbered menu row is taken for a menu: left as it is)
  expect(draftOf(codexScreen("1. buy milk\n2. eggs", 80), "codex")).toBe(null);
  expect(draftOf(codexScreen("please remember\nto send the report\nthen stop", 80), "codex")).toBe("please remember\nto send the report\nthen stop");
});

test("dim suggestion text that no key clears is no draft: the message goes as before", async () => {
  const c = fakeTerm("claude", "run the tests again", 60, { ghost: true });
  const r = await sendBody(c.io, "t1", "claude", "hi");
  expect(r.code).toBe(0);
  expect(r.draft).toBeUndefined();
  expect(c.calls.some((x) => x === "send" || x.startsWith("send "))).toBe(true);
});

test("a CLI slow to take the keys still has its line lifted and given back", async () => {
  const c = fakeTerm("claude", DRAFT, 60, { slow: 3 });
  const r = await sendBody(c.io, "t1", "claude", "hi");
  expect(r.code).toBe(0);
  expect(r.draft).toBe(DRAFT);
  expect(JSON.parse(r.stdout).glued).toBe("hi");
});

test("two sends to one agent go one after the other: the second never reads the first as a draft", async () => {
  const c = fakeTerm("claude", "", 60);
  const real = c.io.hc;
  const seen = [];
  c.io.hc = async (args) => { if (args[0] === "send") { seen.push("start:" + args[2]); await new Promise((r) => setTimeout(r, 30)); seen.push("end:" + args[2]); } return real(args); };
  await Promise.all([sendTyped(c.io, "t9", "claude", "one"), sendTyped(c.io, "t9", "claude", "two")]);
  expect(seen).toEqual(["start:one", "end:one", "start:two", "end:two"]);
});

// A terminal keeps its last viewer's width (herdr-core after 0.1.23), and Claude Code wraps its lines to it: 40 columns
// after a phone. Every width a person has must give the same answers.
const WIDTHS = Array.from({ length: 91 }, (_, i) => 30 + i);
const cutAt = (line, width, indent = "  ") => {
  const rows = [];
  let row = "";
  for (const w of line.split(" ")) {
    if (row && (row + " " + w).length > width - 2) { rows.push(row); row = indent + w; } else row = row ? row + " " + w : w;
  }
  return [...rows, row].join("\n");
};

test("Send now is pressed at every width, wherever the terminal cuts its hint", async () => {
  const missed = [];
  for (const width of WIDTHS) {
    const keys = [];
    const hint = cutAt("  ⏵⏵ bypass permissions on (shift+tab to cycle) · esc to interrupt · ctrl+enter to send now", width);
    const io = { sleep: async () => {}, status: () => "working", hc: async (a) => { if (a[0] === "keys") keys.push(a[2]); return { code: 0, stdout: `● working\n❯ \n${hint}` }; } };
    if (!(await steerNow(io, "t1")) || keys.join() !== "ctrl+enter") missed.push(width);
  }
  expect(missed).toEqual([]);
});

// A message whose Enter Claude Code lost, shown in a box of `width` columns.
const stuck = (body, width) => {
  const calls = [];
  let box = body;
  return { calls, io: { sleep: async () => {}, status: () => "idle", hc: async (a) => {
    calls.push(a.join(" "));
    if (a[0] === "keys" && a[2] === "enter") box = "";
    return { code: 0, stdout: a[0] === "read" ? claudeScreen(box, width) : "{}" };
  } } };
};

test("a wrapped message still in Claude Code's box gets its Enter when sent again, at every width", async () => {
  const missed = [];
  for (const width of WIDTHS) {
    const c = stuck(DRAFT, width);
    const r = await sendTyped(c.io, "t1", "claude", DRAFT, { looks: 3, every: 1, enters: 0 }, true);
    if (r.code !== 0 || c.calls.filter((x) => x === "keys t1 enter").length !== 1 || c.calls.some((x) => x.startsWith("send"))) missed.push(width);
  }
  expect(missed).toEqual([]);
});

test("a box whose first row is one short word still holds its message", async () => {
  const { settleBox } = await import("./send.js");
  const body = "See https://shop-site.example/issues/482-login-page-fails-when-the-session-cookie-has-expired";
  // the long link starts on a row of its own
  expect(await settleBox(stuck(body, 60).io, "t1", body, { looks: 3, every: 1, enters: 0 })).toBe(false);
});

test("sent again, a message of several lines is known by all of them, and never taken for another", async () => {
  const { holds } = await import("./send.js");
  expect(holds("❯ first line second line", "first line\nsecond line", true)).toBe(true);
  expect(holds("❯ first line another end", "first line\nsecond line", true)).toBe(false);
});

test("a half-typed link cut in the middle of a row comes back whole", () => {
  const link = "See https://shop-site.example/issues/482-login-page-fails-when-the-session-cookie-has-expired";
  for (const width of [40, 60, 80]) {
    const room = width - 2, rows = [link.slice(0, room)];
    for (let i = room; i < link.length; i += room) rows.push(link.slice(i, i + room));
    const screen = ["● ok", "─".repeat(width), ...rows.map((r, i) => (i ? "  " : "❯ ") + r), "─".repeat(width)].join("\n");
    expect(draftOf(screen, "claude")).toBe(link);
  }
  // a row full of whole words, then a link or a path on a row of its own: two words
  const words = "please look at this page once more now";
  for (const next of ["https://shop-site.example/issues/482", "/srv/shop-site/config/production.json", "~/shop-site/config/production.json.x"])
    expect(draftOf(["● ok", "─".repeat(40), "❯ " + words, "  " + next, "─".repeat(40)].join("\n"), "claude")).toBe(words + " " + next);
});
