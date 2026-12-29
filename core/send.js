// Sending the person's words to an agent, the same way from the window's chat and from the web app:
// the tag lines Herdr puts before them (the message it replies to, the tasks it mentions), then hc send. When
// the agent waits on its own dialog in its terminal (a question, a permission), Esc closes it and the words go
// as a message ("Reply instead…"). Claude Code holds a message typed mid-turn until its turn ends: its own
// "send now" (Ctrl+Enter) makes it steer at once (DECISIONS: messages are never held unless asked).
// io = { hc(args) -> Promise<{ code, stdout, stderr }>, sleep(ms), status() -> the agent's status now, giveUp?(ms) }.
// Shared core: the source is core/send.js; bin/sync-shared copies it into the mods in lib/COPIES.

import { excerpt } from "./chat-log.js";
import { dialogOpen } from "./slash.js";

// hc's refusal, in words: { kind ("blocked": its own dialog is open), message }.
export function refusal(r) {
  const text = String(r?.stderr || r?.stdout || "").trim();
  try { const e = JSON.parse(text).error; if (e?.message) return { kind: e.kind ?? null, message: e.message }; } catch {}
  return { kind: /"kind":"blocked"/.test(text) ? "blocked" : null, message: text || "It didn't go through." };
}

const attr = (v) => String(v ?? "").replace(/\s*\n\s*/g, " ").replace(/"/g, "”");

// A mentioned task's tag line: <hc task=… title=… state=… folder=…>its prompt</hc>.
export function taskTag(x, ref) {
  return `<hc task="${attr(ref.replace(/^#/, ""))}" title="${attr(x.title)}" state="${attr(x.status_text ?? x.state)}"${x.why ? ` why="${attr(x.why)}"` : ""} folder="${attr(x.folder)}">${String(x.prompt ?? "").slice(0, 500)}</hc>\n`;
}

// The tasks a message mentions: HAT-1 as written (or #HAT-1, @HAT-1 and a picked [@HAT-1](task:…), core/mentions.js); a
// task without a prefix only as #4, never a bare number.
// tasks: [{ ref, id, ... }] (the chat's folder's).
export function mentionedIn(text, tasks) {
  const t = String(text ?? ""), low = t.toLowerCase();
  return (tasks ?? []).filter((x) => {
    if (!low.includes(String(x.ref ? x.ref : `#${x.id}`).toLowerCase())) return false;
    const ref = x.ref ? `[#@]?${String(x.ref).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}` : `#${x.id}`;
    return new RegExp(`(^|[\\s([])${ref}\\b`, "i").test(t);
  });
}

// The words as the agent gets them: the reply tag, the task tags, then the person's text.
export function messageBody({ text, quote = null, tags = "" }) {
  const reply = quote ? `<hc reply-to="${excerpt(quote, 80)}"/>\n` : "";
  return reply + tags + text;
}

// The agent waits on its own dialog: Esc closes it, then the words go once it takes typing again.
export async function replyInstead(io, addr, text) {
  await io.hc(["keys", addr, "esc"]);
  let r;
  for (let i = 0; i < 10; i++) {
    await io.sleep(300);
    r = await io.hc(["send", addr, text]);
    if (r.code === 0 || refusal(r).kind !== "blocked") break;
  }
  return r;
}

// After an unknown slash command was sent: does a dialog or menu open in the agent's terminal? The screen is read a few
// times, a short while apart; the same dialog on two reads in a row counts (a screen still drawing doesn't). -> true
// when one is open. A screen that can't be read counts for nothing.
export const WATCH = { looks: 8, every: 400 };
export async function watchDialog(io, addr, opts = WATCH) {
  let hits = 0;
  for (let i = 0; i < opts.looks; i++) {
    await io.sleep(opts.every);
    const r = await io.hc(["read", addr, "--lines", "0"]).catch(() => null);
    hits = r && r.code === 0 && dialogOpen(r.stdout) ? hits + 1 : 0;
    if (hits >= 2) return true;
  }
  return false;
}

// Its words may be cut at any space on a narrow terminal, which keeps the last viewer's width.
const SEND_NOW = /ctrl\+enter\s+to\s+send\s+now/i;
// Claude Code's "send now" for a message it queued while working: Ctrl+Enter, only when its screen offers it
// (pressed on an empty prompt it would do something else). Also a queued message's own Send now (#662), for one left
// in its queue when the screen didn't offer it in time. -> whether it was pressed.
export async function steerNow(io, addr) {
  for (let i = 0; i < 4; i++) {
    await io.sleep(i ? 300 : 150);
    const r = await io.hc(["read", addr, "--lines", "40"]).catch(() => null);
    if (SEND_NOW.test(r?.stdout ?? "")) { await io.hc(["keys", addr, "ctrl+enter"]); return true; }
    if (io.status() !== "working") return false;
  }
  return false;
}

// A picture's path on a line of its own, as a sent file goes after the words.
const PICTURE = /^[/~]\S*\.(png|jpe?g|gif|webp|bmp|heic)$/im;

// Claude Code's input box: the last line of its screen starting with its prompt mark, right under the box's top rule
// (a past message in the conversation has the same mark, never the rule over it; a dialog shows no box at all).
export function inputLine(screen) {
  return boxRows(screen)?.[0].trim() ?? null;
}

// The box's rows, down to its bottom rule (no rule under it: its first row alone).
function boxRows(screen) {
  const lines = String(screen ?? "").split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].startsWith("❯")) continue;
    if (!/^\s*─/.test(lines[i - 1] ?? "")) return null;
    const end = lines.findIndex((l, n) => n > i && /^\s*─/.test(l));
    return lines.slice(i, end < 0 ? i + 1 : end);
  }
  return null;
}

// The words a message shows in Claude Code's box by: its first line that isn't a sent file's path or a tag line (a
// picture becomes "[Image #1]", a long paste "[Pasted text #1 +12 lines]").
function wordsLine(body) {
  const lines = String(body ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  // files alone (no words): its first file's path, as typed (a picture shows as its marker instead)
  return lines.find((l) => !/^[/~]\S+$/.test(l) && !/^<hc\b/.test(l)) ?? lines.find((l) => !/^<hc\b/.test(l) && !PICTURE_LINE.test(l)) ?? "";
}
const PICTURE_LINE = /^[/~]\S*\.(png|jpe?g|gif|webp|bmp|heic)$/i;
const MARKS = /\[(Image|Pasted text) #\d+[^\]]*\]/g;
// Words without their spaces: a narrow box cuts them at a space, or a long word anywhere.
const tight = (s) => String(s ?? "").replace(/\s+/g, "");

// Claude Code's box still holds this message, not taken in: its first words in it, or a picture or paste marker (just
// typed by this send, so the box is its own). exact: only this very message (its words and markers, nothing else), for
// one sent again after it stayed in the box. box: all its rows, however narrow the terminal cut them.
export function holds(box, body, exact = false) {
  const rest = String(box ?? "").replace(/^❯\s?/, "").trim();
  if (!rest) return false;
  const words = wordsLine(body);
  if (exact) {
    const bare = tight(rest.replace(MARKS, " "));
    const whole = tight(String(body ?? "").split("\n").filter((l) => !PICTURE_LINE.test(l.trim())).join(""));
    return bare === tight(words) || bare === whole || (!bare && /\[(Image|Pasted text) #\d+/.test(rest));
  }
  if (words && tight(rest).includes(tight(words).slice(0, 24))) return true;
  return /\[(Image|Pasted text) #\d+/.test(rest);
}

// Claude Code's box: its words, every row (null: no box on screen, a dialog), or undefined when the screen couldn't be read
async function boxOf(io, addr) {
  const r = await io.hc(["read", addr, "--lines", "0"]).catch(() => null);
  if (!r || r.code !== 0) return undefined;
  return boxRows(r.stdout)?.map((l) => l.trim()).join(" ").trim() ?? null;
}

// How long a message may sit in Claude Code's box after hc send before it counts as stuck, and how many Enters it gets.
export const SETTLE = { looks: 40, every: 400, enters: 4 };

// After hc send: Claude Code reads the pictures (or a long paste) a message names before it takes Enter, and an Enter
// that comes meanwhile is lost, so the message can sit in its box for good. While the box holds it, the same on two
// looks, it gets its Enter again (a few times at most); once the box is clear it went in. A screen that can't be read
// proves nothing: it keeps looking (none read at all: hc send's word stands). -> true: in; false: stuck.
export async function settleBox(io, addr, body, opts = SETTLE) {
  let last = null, enters = 0, seen = false;
  for (let i = 0; i < opts.looks; i++) {
    const box = await boxOf(io, addr);
    if (box !== undefined) {
      seen = true;
      if (box === null || !holds(box, body)) return true;
      if (box === last && enters < opts.enters) { await io.hc(["keys", addr, "enter"]).catch(() => null); enters++; last = null; }
      else last = box;
    }
    await io.sleep(opts.every);
  }
  const box = await boxOf(io, addr);
  if (box === undefined) return !seen;
  return box === null || !holds(box, body);
}

// ---- a half-typed line in the agent's prompt (SF-48) ----------------------------------------------------------------
// hc send pastes into the prompt as it stands: a line the person began in the terminal would glue to the message. So
// the line is read off the screen first, cleared, the message goes, and the line is given back to the chat's own
// box (never typed back into the agent: no key names for every letter, and the agent may be at work by then).

// What a CLI's prompt shows while it is empty (dim text, the same as typed words on a screen read as text).
// (the whole line: a real line that only begins like one is theirs)
const PLACEHOLDER = /^(Try ".*"|Send a message to try again|Press up to edit queued messages|Ask Codex to do anything|Improve documentation in @filename|Find and fix a bug in @filename|Write tests for @filename|Explain this codebase|Summarize recent commits|Implement \{feature\}|Use \/skills to list available skills|Run \/review on my current changes)$/;
// Claude Code shows a long paste or a picture as a marker: the words behind it can't be given back from the screen.
const MARKER = /\[(Image|Pasted text) #\d+[^\]]*\]/;

// The words in an agent's prompt, read off its screen: "" empty, null no prompt on screen (a dialog, a menu).
// Claude Code: the lines from its prompt mark (under the box's top rule) to the box's bottom rule. Codex: from its
// "›" mark to the blank line before its footer. A line the terminal wrapped is joined with a space (it is as long as
// the screen is wide), a typed new line stays one.
export function draftOf(screen, kind) {
  const lines = String(screen ?? "").split("\n").map((l) => l.replace(/\s+$/, ""));
  const mark = kind === "codex" ? "›" : "❯";
  let at = -1, rule = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].startsWith(mark)) continue;
    if (kind === "codex" ? /^›\s+\d+\.\s/.test(lines[i]) : !/^\s*─/.test(lines[i - 1] ?? "")) continue;
    at = i;
    rule = kind === "codex" ? 0 : cols(lines[i - 1]);
    break;
  }
  if (at < 0) return null;
  // Codex's footer is the last line on its screen (a draft row that reads like one is the person's)
  let last = lines.length - 1;
  while (last > at && !lines[last]) last--;
  const footer = kind === "codex" && last > at && FOOTER.test(lines[last]) ? last : -1;
  const rows = [lines[at].slice(mark.length).replace(/^ /, "")];
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i];
    // Claude Code: down to the box's bottom rule, blank lines inside it are the person's. Codex: down to its footer
    // (or the first blank line when none shows)
    const end = kind === "codex" ? (footer >= 0 ? i >= footer : !l) : /^\s*─/.test(l);
    if (end || (l && !/^ {2}/.test(l))) break;
    rows.push(l ? l.slice(2) : "");
  }
  while (rows.length > 1 && !rows[rows.length - 1]) rows.pop();
  // A row the terminal wrapped is joined: the next word would not have fitted on it (a space), or it is full (a word
  // cut in two: nothing). A typed new line stays one.
  // (Codex's screen has no rule to tell its width by: its rows come back as lines, the words whole)
  const room = kind === "codex" ? 0 : Math.max(rule - 2, ...rows.map(cols));
  let out = rows[0];
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1], next = rows[i].split(" ")[0];
    // (a word cut in two is longer than a row: its parts on both rows together are. A row that begins a link, or
    // a path after a word with no "/", is a new word after a full row)
    const tail = prev.split(" ").pop();
    const begins = /^[a-z][a-z\d+.-]*:\/\//i.test(next) || (/^~?\/[^/]/.test(next) && !tail.includes("/"));
    const cut = cols(prev) >= room && !begins && cols(tail) + cols(next) > room;
    const sep = !prev || !rows[i] || !room ? "\n" : cut ? "" : cols(prev) + 1 + cols(next) > room ? " " : "\n";
    out += sep + rows[i];
  }
  out = out.trim();
  return PLACEHOLDER.test(out) ? "" : out;
}

// Columns a text takes on a screen: wide letters (CJK, emoji) take two.
const cols = (s) => [...String(s)].reduce((n, c) => {
  const p = c.codePointAt(0);
  return n + ((p >= 0x1100 && p <= 0x115f) || (p >= 0x2e80 && p <= 0xa4cf) || (p >= 0xac00 && p <= 0xd7a3) || (p >= 0xf900 && p <= 0xfaff) || (p >= 0xfe30 && p <= 0xfe6f) || (p >= 0xff00 && p <= 0xff60) || (p >= 0xffe0 && p <= 0xffe6) || p >= 0x1f300 ? 2 : 1);
}, 0);
// What Codex draws under its prompt.
const FOOTER = /context left|for shortcuts|again to (quit|edit)|to interrupt|\bto send\b/i;

// The prompt's words now: draftOf() of its screen; undefined when the screen couldn't be read.
async function draftNow(io, addr, kind) {
  const r = await io.hc(["read", addr, "--lines", "0"]).catch(() => null);
  if (!r || r.code !== 0) return undefined;
  return draftOf(r.stdout, kind);
}

// A half-typed line out of the prompt before a message goes in: end of line, then delete to its start (a typed new line
// takes its Backspace first), until the prompt reads empty. Never Ctrl+C (it stops a working agent). -> the words that
// were there (give them back to the person), or null: nothing typed, or nothing that can be given back (a marker).
export async function liftDraft(io, addr, kind, tries = 12) {
  if (kind !== "claude" && kind !== "codex") return null;
  const draft = await draftNow(io, addr, kind);
  if (!draft || MARKER.test(draft)) return null;
  let now = draft, same = 0;
  for (let i = 0; i < tries && now; i++) {
    await io.hc(["keys", addr, ...(i ? ["backspace"] : []), "ctrl+e", "ctrl+u"]).catch(() => null);
    // the CLI may be slow to take the keys (an agent streaming): look again for about a second while nothing changed
    for (let j = 0; j < 8; j++) {
      await io.sleep(j ? 120 : 60);
      now = await draftNow(io, addr, kind);
      if (now !== draft && now !== undefined) break;
    }
    if (now === undefined) now = draft; // never read: no proof it cleared
    if (now === null) now = ""; // the screen changed under it (a menu): nothing more to clear
    // two passes that change nothing: it isn't typed words at all (a suggestion the CLI shows dim), nothing to move
    if (now === draft && ++same >= 2) return null;
  }
  // left: what the prompt still holds (more than it could clear): the message must not glue to it
  return now ? { draft, left: now } : draft;
}

// hc send for one CLI. Claude Code reads the pictures a pasted message names before it takes
// Enter: an Enter that comes meanwhile is lost, and the message sits in its box ("[Image #1]
// words") until the next one pushes it in (hc send says so only ~5 s later). While hc send is on
// its way, a box still holding the pictures, the same on two looks, gets its Enter; after it, the
// box is watched until it is clear (settleBox). again: its last send stayed in the box; if the box
// holds exactly it still, it gets Enter, never typed twice. -> hc's result; stuck: still in the box.
// One at a time to an agent: a second send reading the prompt while the first is still being pasted would take its words
// for a half-typed line.
// A chat closed while it sends never hears back (Herdr drops its calls), and the module outlives it: one that began
// QUEUE_LIMIT ago no longer holds the line.
const QUEUE_LIMIT = 90000; // longer than a send with its waits takes
const lines = new Map(); // agent -> { tail, at }: at, when the send now at its end was asked for or began
// free: asked when its turn in that line comes, just before the paste; false: nothing is sent (-> held: true).
export function sendTyped(io, addr, kind, body, opts = SETTLE, again = false, lift = true, free = null) {
  const before = lines.get(addr), line = { at: Date.now() };
  const run = turn(io, before, opts.queue ?? QUEUE_LIMIT).then(async () => {
    line.at = Date.now();
    return free && !(await free()) ? { code: 1, stdout: "", stderr: "", held: true } : sendTyped1(io, addr, kind, body, opts, again, lift);
  });
  line.tail = run.catch(() => {}).then(() => { line.done = true; if (lines.get(addr) === line) lines.delete(addr); });
  lines.set(addr, line);
  return run;
}

// Waits for the send before this one, for as long as that one can still be under way. io.giveUp(ms) is that bound: the
// window's chat gives one; the service's sends always answer, so it gives none.
async function turn(io, before, limit) {
  if (!before || before.done) return;
  const left = limit - Math.abs(Date.now() - before.at);
  if (left > 0) await (io.giveUp ? Promise.race([before.tail, io.giveUp(left)]) : before.tail);
}

async function sendTyped1(io, addr, kind, body, opts, again, lift) {
  // a line the person half-typed in the prompt waits out of the way (draft: for them to have back)
  const lifted = again || !lift ? null : await liftDraft(io, addr, kind).catch(() => null);
  const draft = typeof lifted === "string" ? lifted : lifted?.draft;
  // more than it could clear: nothing goes (it would glue); the line is theirs again, the message stays to send again
  if (lifted?.left) return { code: 1, stdout: "", stderr: "Your half-typed line is still in the agent's prompt: clear it there, then send again.", draft };
  let r;
  try {
    r = await sendOnly(io, addr, kind, body, opts, again);
  } catch (e) {
    r = { code: 1, stdout: "", stderr: String(e?.message ?? e) };
  }
  return draft ? { ...r, draft } : r;
}

async function sendOnly(io, addr, kind, body, opts, again) {
  if (kind !== "claude") return io.hc(["send", addr, body]);
  if (again) {
    const box = await boxOf(io, addr);
    if (holds(box, body, true)) {
      await io.hc(["keys", addr, "enter"]).catch(() => null);
      const ok = await settleBox(io, addr, body, opts);
      return ok ? { code: 0, stdout: "{}", stderr: "" } : { code: 1, stdout: "", stderr: STUCK, stuck: true };
    }
    // the box let it go since (Claude Code took it in late): typed again it would go twice
    if (box !== undefined && !holds(box, body)) return { code: 0, stdout: "{}", stderr: "" };
  }
  const going = io.hc(["send", addr, body]);
  let back = false, last = null;
  const sent = going.finally(() => { back = true; });
  if (PICTURE.test(body)) {
    for (let i = 0; i < 20 && !back; i++) {
      await Promise.race([io.sleep(100), sent.catch(() => null)]);
      if (back) break;
      const box = await boxOf(io, addr);
      if (box && /\[Image #\d+\]/.test(box) && box === last) { await io.hc(["keys", addr, "enter"]).catch(() => null); break; }
      last = box;
    }
  }
  const r = await sent;
  if (r.code !== 0) return r;
  let started = false;
  try { started = JSON.parse(r.stdout || "{}").started === true; } catch {}
  if (started || (await settleBox(io, addr, body, opts))) return r;
  return { code: 1, stdout: r.stdout, stderr: STUCK, stuck: true };
}

// A message that stays in Claude Code's box: sending it again presses its Enter (never types it twice).
export const STUCK = "It's still in the agent's message box: its Enter didn't take.";

// The person wrote to this agent: its terminal says when (herdr.said=<ms>), so Autopilot waits while they chat
// (herdr-task's news.py chatting, #1217). Never waited on, never fails the send.
export function markSaid(io, addr, at = Date.now()) {
  Promise.resolve().then(() => io.hc(["label", addr, `herdr.said=${at}`])).catch(() => {});
}

// The person's reaction to a message, as the agent reads it (on: added, else removed).
export const reactionLine = (emoji, text, on = true) => `<hc from="person" ${on ? "reaction" : "reaction-removed"}="${emoji}" to="${excerpt(text)}"/>`;

// Sends the body. kind: "claude", "codex" or another CLI. -> hc's result (code 0: it's in the agent's terminal).
// again: its last send stayed in Claude Code's box (sendTyped).
// lift false: leave a half-typed line where it is (a held message, sent when the page isn't there to take it back).
export async function sendBody(io, addr, kind, body, again = false, lift = true) {
  let r = await sendTyped(io, addr, kind, body, SETTLE, again, lift);
  const draft = r.draft;
  if (r.code !== 0 && refusal(r).kind === "blocked" && (kind === "claude" || kind === "codex")) r = await replyInstead(io, addr, body);
  if (draft) r = { ...r, draft };
  if (r.code === 0 && kind === "claude") await steerNow(io, addr);
  return r;
}
