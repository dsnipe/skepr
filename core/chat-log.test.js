import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatReader } from "./chat-reader.js";
import { LOG, Conversation, records, pilotLine, sendsOf, summary } from "./chat-log.js";

// A Claude Code log as LOG reads it, fed to a Conversation.
async function read(lines) {
  const dir = mkdtempSync(join(tmpdir(), "chat-log-"));
  const f = join(dir, "log.jsonl");
  writeFileSync(f, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const p = Bun.spawn(["sh", "-c", LOG, "log", "tail", f, "0"], { stdout: "pipe", stderr: "ignore" });
  const out = await new Response(p.stdout).text();
  rmSync(dir, { recursive: true });
  const c = new Conversation("claude");
  c.feed(records(out).records);
  return c;
}
const said = (c) => c.items.filter((x) => x.kind === "agent").map((x) => x.text);

// Lines as Claude Code 2.1.314 writes them (from real logs: their keys in its order, the signatures' real starts).
const at = "2026-11-04T15:50:49.652Z";
let n = 0;
const reply = (id, content, more = {}) => ({ parentUuid: null, isSidechain: false,
  message: { model: "claude-opus-5-5", id, type: "message", role: "assistant", content, stop_reason: "tool_use" },
  ...more, type: "assistant", uuid: `u${n++}`, timestamp: at });
const THINKING = "CAQSjA4KEAgTGAI4AUIIdGhpbmtpbmcSDM9K0ZnYDV50j17EHBoM";   // decodes to ...B\bthinking
const NARRATION = "CAQSpQkKEQgTGAI4AUIJbmFycmF0aW9uEgz6cN5kl8wh1Z7YUzIa"; // decodes to ...B\tnarration
const thinking = (words, signature = THINKING) => ({ type: "thinking", thinking: words, signature });
const text = (words) => ({ type: "text", text: words });
const call = { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "ls" }, caller: { type: "direct" } };
const person = { parentUuid: null, isSidechain: false, type: "user", message: { role: "user", content: "Test bubble for reactions" }, uuid: "p1", timestamp: at };

test("the person's answer relayed by the Assistant shows its words (SF-90)", async () => {
  const tag = '<herdr-answer task="SF-1" from="person" via="assistant" id="abc">\nUse the second\n</herdr-answer>';
  const line = (uuid, content) => ({ ...person, message: { role: "user", content }, uuid });
  const c = await read([line("u1", `<hc from="t9">${tag}</hc>`), line("u2", tag)]);
  const seen = JSON.stringify(c.items);  expect(seen.match(/Use the second/g)?.length).toBe(2);
  expect(seen).not.toContain("herdr-answer");
});

test("a message Claude Code shows as an update (its long words cut short) is the agent's message", async () => {
  // the terminal shows this update in place of what the agent wrote: the chat shows it too
  const update = "The web \"before\" shot shows the pills floating mid-row, so I'm writing a long test message to react to.\n\n";
  const c = await read([
    person,
    reply("m1", [thinking("")], { thinkingDisplay: "updates", apiBlockIndex: 0 }),
    reply("m1", [thinking(update, NARRATION)], { thinkingDisplay: "updates", apiBlockIndex: 1 }),
    reply("m1", [call], { apiBlockIndex: 2 }),
  ]);
  expect(said(c)).toEqual([update.trim()]);
});

test("an update on one line with the call it comes before: its signature says so", async () => {
  // a real case: no thinkingDisplay on the line; only the signature tells the update from thinking
  const c = await read([reply("m2", [thinking(""), thinking("Claude found a separate bug in the web chat.\n\n", NARRATION), call])]);
  expect(said(c)).toEqual(["Claude found a separate bug in the web chat."]);
});

test("thinking is never the agent's message; empty thinking shows nothing", async () => {
  const c = await read([
    reply("m3", [thinking("")], { thinkingDisplay: "updates" }),
    reply("m4", [thinking("Just a simple greeting, so I'll keep my reply short.\n\n")], { thinkingDisplay: "summarized" }),
    reply("m5", [thinking("A thought in a line of its own.")]),
  ]);
  expect(said(c)).toEqual([]);
  expect(c.doing).toBe("Thinking");
});

const thoughts = (c) => c.items.flatMap((x) => (x.kind === "tools" ? x.steps : [])).filter((s) => s.kind === "thought");

test("thinking the log says in words is a folded step; empty thinking and updates are not (SF-55)", async () => {
  const c = await read([
    person,
    reply("t1", [thinking("")]),
    reply("t2", [thinking("First thought.")]),
    reply("t2", [thinking("Second thought.")]),
    reply("t2", [call]),
    reply("t3", [thinking("An update.", NARRATION)], { thinkingDisplay: "updates" }),
  ]);
  expect(c.items.map((x) => x.kind)).toEqual(["user", "tools", "agent"]);
  expect(c.items[1].steps.map((s) => [s.kind, s.line, s.think])).toEqual([["thought", "Thought", "First thought.\n\nSecond thought."], ["run", expect.any(String), undefined]]);
  expect(summary(c.items[1].steps)).toBe("Thought, ran a command");
  expect(summary(c.items[1].steps.slice(0, 1))).toBe("Thought");
});

test("a compaction forgets how full the context was, until the next reply says", async () => {
  const usage = { input_tokens: 150000, output_tokens: 1 };
  const spent = reply("u9", [text("Hi")]);
  spent.message.usage = usage;
  const summed = { ...person, uuid: "p2", isCompactSummary: true, message: { role: "user", content: "Summary of the session" } };
  expect((await read([person, spent])).meta.used).toBe(150001);
  expect((await read([person, spent, summed])).meta.used).toBe(null);
});

test("a thought's hc tags are not acted on, and a long one is cut", async () => {
  const c = await read([person, reply("t4", [thinking(`<hc react="x" to="Test"/>\n${"a".repeat(9000)}`)])]);
  expect(thoughts(c)[0].think.length).toBe(4000);
  expect(c.reactions.size).toBe(0);
});

test("Codex's reasoning summary is a thought; an encrypted one with no words is left in the file", async () => {
  const item = (payload) => ({ timestamp: at, type: "response_item", payload });
  const dir = mkdtempSync(join(tmpdir(), "chat-log-"));
  const f = join(dir, "log.jsonl");
  writeFileSync(f, [
    item({ type: "reasoning", summary: [{ type: "summary_text", text: "**Reading the log**" }], content: null, encrypted_content: "x".repeat(400000) }),
    item({ type: "reasoning", summary: [], content: null, encrypted_content: "y" }),
  ].map((l) => JSON.stringify(l)).join("\n") + "\n");
  const out = await new Response(Bun.spawn(["sh", "-c", LOG, "log", "tail", f, "0"], { stdout: "pipe" }).stdout).text();
  rmSync(dir, { recursive: true });
  expect(out).not.toContain("xxxx");
  expect(records(out).records.length).toBe(1);
  const c = new Conversation("codex");
  c.feed(records(out).records);
  expect(thoughts(c).map((s) => s.think)).toEqual(["Reading the log"]);
});

test("an update and the words after it in one reply are one message", async () => {
  const c = await read([
    reply("m6", [thinking("Checking the log first.\n\n", NARRATION)], { thinkingDisplay: "updates" }),
    reply("m6", [text("Found it: the update is a thinking block.")]),
  ]);
  expect(said(c)).toEqual(["Checking the log first.\n\nFound it: the update is a thinking block."]);
});

test("a reply's react lines land on the person's message, at its start, middle or end", async () => {
  const long = [
    '<hc react="👀" to="Test bubble for reactions"/>',
    "First paragraph of a long reply.",
    "",
    "- a list item with `code`",
    "- another",
    '<hc react="🔥" to="Test bubble"/>',
    "```js",
    "const a = 1;",
    "```",
    "",
    "Last paragraph.",
    '<hc react="✅" to="Test bubble for reactions"/>',
  ].join("\n");
  const c = await read([person, reply("m7", [text(long)])]);
  expect(said(c)).toEqual(["First paragraph of a long reply.\n\n- a list item with `code`\n- another\n```js\nconst a = 1;\n```\n\nLast paragraph."]);
  expect(c.reactions.get(c.items[0].id).map((r) => r.emoji)).toEqual(["👀", "🔥", "✅"]);
});

// SHEP-47: the person's words in to= may hold double quotes; the line still reacts and never shows.
test("a react line whose to= quotes the person's \"words\" still reacts", async () => {
  const mac = { ...person, uuid: "p4", message: { role: "user", content: 'aha well "this machine" is my mac mini' } };
  const reply1 = '<hc react="💡" to="aha well "this machine" is my mac mini"/>\nGot it: the Mac mini is this machine.';
  const c = await read([mac, reply("m1", [text(reply1)])]);
  expect(said(c)).toEqual(["Got it: the Mac mini is this machine."]);
  expect(c.reactions.get(c.items[0].id)).toEqual([{ emoji: "💡", by: "agent" }]);
});

test("a to= with its quotes dropped or made curly still names the message", async () => {
  const mac = { ...person, uuid: "p4", message: { role: "user", content: 'aha well "this machine" is my mac mini' } };
  for (const to of ["aha well this machine is my mac mini", "aha well “this machine” is my mac mini"]) {
    const c = await read([mac, reply("m1", [text(`<hc react="💡" to="${to}"/>\nGot it.`)])]);
    expect(said(c)).toEqual(["Got it."]);
    expect(c.reactions.get(c.items[0].id)).toEqual([{ emoji: "💡", by: "agent" }]);
  }
});

test("a react tag with to= first, at a paragraph's start, still reacts", async () => {
  const c = await read([person, reply("m1", [text('<hc to="Test bubble" react="👍"/> Rest.')])]);
  expect(said(c)).toEqual(["Rest."]);
  expect(c.reactions.get(c.items[0].id)).toEqual([{ emoji: "👍", by: "agent" }]);
});

test("emoji with variation selectors and skin tones react", async () => {
  for (const emoji of ["💡", "❤️", "👍🏽", "👨‍👩‍👧"]) {
    const c = await read([person, reply("m1", [text(`<hc react="${emoji}" to="Test bubble"/>\nOk.`)])]);
    expect(said(c)).toEqual(["Ok."]);
    expect(c.reactions.get(c.items[0].id)).toEqual([{ emoji, by: "agent" }]);
  }
});

test("a react tag at the start of a paragraph reacts and leaves its words", async () => {
  const words = 'First.\n\n<hc react="👍" to="Test bubble for"/> Then the rest.';
  const c = await read([person, reply("m1", [text(words)])]);
  expect(said(c)).toEqual(["First.\n\nThen the rest."]);
  expect(c.reactions.get(c.items[0].id)).toEqual([{ emoji: "👍", by: "agent" }]);
});

test("a react line that can't be read never shows as text", async () => {
  for (const line of ['<hc react="👀" to="unclosed', '<hc react=👀 to=x/>']) {
    const c = await read([person, reply("m1", [text(`${line}\nStill here.`)])]);
    expect(said(c)).toEqual(["Still here."]);
  }
});

// SHEP-42: a reply that is only a reaction (Settings › Reactions) shows just that reaction on the person's message.
test("a react line with <hc no-reply/> shows only the reaction", async () => {
  const thanks = { ...person, uuid: "p2", message: { role: "user", content: "Thanks, that's perfect" } };
  for (const words of ['<hc react="🙏" to="Thanks, that\'s perfect"/>\n<hc no-reply/>', '<hc no-reply/>\n<hc react="🙏" to="Thanks"/>']) {
    const c = await read([person, reply("m1", [text("Done: the card is bigger now.")]), thanks, reply("m2", [text(words)])]);
    expect(said(c)).toEqual(["Done: the card is bigger now."]);
    const you = c.items.filter((x) => x.kind === "user");
    expect(c.reactions.get(you[1].id)).toEqual([{ emoji: "🙏", by: "agent" }]);
    expect(c.reactions.get(you[0].id)).toBeUndefined();
    expect(c.items.at(-1).kind).toBe("user");
  }
});

// A running Assistant told Reactions changed (herdr-task's <herdr-setting>): nothing of it shows, nor its no-reply.
test("a Reactions change told to the Assistant shows nothing", async () => {
  const note = { ...person, uuid: "p3", message: { role: "user", content: '<herdr-setting name="reactions" value="off">Reactions are now off in Settings: don\'t react (no <hc react> lines). Nothing to answer: reply only <hc no-reply/>.</herdr-setting>' } };
  const c = await read([person, note, reply("m3", [text("<hc no-reply/>")])]);
  expect(c.items.map((x) => x.kind)).toEqual(["user"]);
  expect(c.items[0].text).toBe("Test bubble for reactions");
});

// SHEP-49: several settings changed at once, one <herdr-setting> line each in one message: nothing shows.
test("a settings notice of several lines shows nothing", async () => {
  const content = '<herdr-setting name="review" value="on" scope="everywhere">Review is now on, at most 3 rounds; your setting everywhere. Tasks you add from now on get it; running ones keep their brief.</herdr-setting>\n' +
    '<herdr-setting name="merge" value="auto" scope="space">Merge is now on its own (Herdr merges a ready task); set for this space. Tasks you add from now on get it; running ones keep their brief. Nothing to answer: reply only <hc no-reply/>.</herdr-setting>';
  const c = await read([person, { ...person, uuid: "p4", message: { role: "user", content } }, reply("m4", [text("<hc no-reply/>")])]);
  expect(c.items.map((x) => x.kind)).toEqual(["user"]);
});

// SHEP-5: an Autopilot wake as herdr-task sends it (as tor-gameboy's Assistant got it: the CLI wraps it as pasted).
const wake = (reason, uuid = "w1") => ({ parentUuid: null, isSidechain: false, type: "user", message: { role: "user",
  content: `\n\n<pasted_content id="4f83">\n<herdr-autopilot reason="${reason}" space="sp5">\nAutopilot wake: ${reason}, Thu 06:30.\nYou are on Autopilot…\n</herdr-autopilot>\n</pasted_content>` }, uuid, timestamp: at });
const lines = (c) => c.items.filter((x) => x.kind === "pilot").map(pilotLine);

test("an Autopilot wake shows as one quiet line, never silence, and its words never show", async () => {
  // it looked, then had nothing to say (the tor-gameboy wake that showed nothing)
  let c = await read([wake("schedule"), reply("m1", [call]), reply("m2", [text("<hc no-reply/>")])]);
  expect(lines(c)).toEqual(["Autopilot woke · on schedule · checked, nothing new"]);
  expect(c.items.some((x) => x.kind === "user")).toBe(false);
  expect(said(c)).toEqual([]);
  // nothing to do at all
  c = await read([wake("run now"), reply("m1", [text("<no-reply>")])]);
  expect(lines(c)).toEqual(["Autopilot woke · Run now · nothing to do"]);
  // it said something: its message follows the line
  c = await read([wake("event:ready HAT-4"), reply("m1", [text("HAT-4 looks right to Accept.")])]);
  expect(lines(c)).toEqual(["Autopilot woke · HAT-4 is ready"]);
  expect(said(c)).toEqual(["HAT-4 looks right to Accept."]);
  // still at work: the line alone; a later no-reply to task news isn't the wake's
  c = await read([wake("switched on"), reply("m1", [call])]);
  expect(lines(c)).toEqual(["Autopilot woke · switched on"]);
  c = await read([wake("schedule"), reply("m1", [text("Started HAT-5.")]), person, reply("m2", [text("<hc no-reply/>")])]);
  expect(lines(c)).toEqual(["Autopilot woke · on schedule"]);
  // SHEP-40: a quiet wake says why on its line, never a bare "nothing to do"
  c = await read([wake("schedule"), reply("m1", [call]), reply("m2", [text('<hc no-reply why="Checked TG-2: waiting on your Accept; TG-3 and TG-4 wait behind it"/>')])]);
  expect(lines(c)).toEqual(["Autopilot woke · on schedule · Checked TG-2: waiting on your Accept; TG-3 and TG-4 wait behind it"]);
  expect(said(c)).toEqual([]);
  c = await read([wake("run now"), reply("m1", [text(`<hc no-reply why="${"x".repeat(300)}"/>`)])]);
  expect(lines(c)[0].length).toBeLessThan(200);
  expect(said(c)).toEqual([]);
});

// Agent to agent as a group chat (SHEP-27): another Assistant's message, and the messages this agent sends.
const told = (content, uuid = "h1") => ({ parentUuid: null, isSidechain: false, type: "user", message: { role: "user", content }, uuid, timestamp: at });
const bash = (id, command) => ({ type: "tool_use", id, name: "Bash", input: { command }, caller: { type: "direct" } });

test("another Assistant's message (tell-assistant) is a message from it, its machine and space kept", async () => {
  const c = await read([told('\n\n<pasted_content id="6418">\n<herdr-assistant from="mac/t13" machine="mac" space="Home" can-reply="no">From the Mac mini: a bug &amp; more</herdr-assistant>\n</pasted_content>')]);
  const u = c.items.find((x) => x.kind === "user");
  expect(u.from).toBe("mac/t13");
  expect(u.assistant).toEqual({ machine: "mac", space: "Home", reply: false });
  expect(u.text).toBe("From the Mac mini: a bug &amp; more");
  // a brief that only quotes the tag among other words stays the person's
  const q = await read([told('Show <herdr-assistant from="a/t1" machine="a" space="S">x</herdr-assistant> like this')]);
  expect(q.items.find((x) => x.kind === "user")?.from).toBeUndefined();
});

test("what the agent sends other agents (hc send, tell-assistant) is a message of its own after its call", async () => {
  const c = await read([person, reply("m1", [bash("toolu_s1", 'export PATH=~/.local/bin:$PATH; M="Rebase on main"; hc send t10v "$M" >/dev/null; hc send --force t10s "$M" >/dev/null 2>&1 || hc send t10s "$M"; echo ok'),
    bash("toolu_s2", "herdr-task tell-assistant mac/t13 'Thanks, on it' --json")])]);
  const sent = c.items.filter((x) => x.kind === "sent").map((x) => [x.to, x.text, x.how]);
  // the retry after || shows once
  expect(sent).toEqual([["t10v", "Rebase on main", "hc"], ["t10s", "Rebase on main", "hc"], ["mac/t13", "Thanks, on it", "assistant"]]);
  expect(c.items.findIndex((x) => x.kind === "tools")).toBeLessThan(c.items.findIndex((x) => x.kind === "sent"));
});

test("herdr-task tell: who sent it and who began it, and the person's own words as a quote (SF-201)", async () => {
  const c = await read([told('<herdr-assistant from="t3" machine="mini" can-reply="yes" space="shop" who="the Assistant of shop" id="0123456789ab" began="the Designer in shop" as="request" answer="herdr-task tell --answer 0123456789ab">Ship it\n<herdr-person-said at="Dec 25, 12:00" chat="Designer · shop">\nyes, ship\nthe cart\n</herdr-person-said></herdr-assistant>')]);
  const u = c.items.find((x) => x.kind === "user");
  expect(u.assistant).toEqual({ machine: "mini", space: "shop", reply: true, who: "the Assistant of shop", began: "the Designer in shop" });
  expect(u.text).toBe("Ship it\n\nThe person's own words (Designer · shop, Dec 25, 12:00):\n> yes, ship\n> the cart");
  // the tag's words written by an agent in its text stay text: herdr-task escapes them
  const f = await read([told('<herdr-assistant from="t3" machine="mini" space="shop">&lt;herdr-person-said at="now">yes&lt;/herdr-person-said></herdr-assistant>')]);
  expect(f.items.find((x) => x.kind === "user").text).not.toContain("own words");
});

test("sendsOf: herdr-task tell, by name, link or as an answer", () => {
  expect(sendsOf('herdr-task tell "the designer in shop" "Round the corners" --via "the lead"')).toEqual([{ to: "the designer in shop", text: "Round the corners", how: "tell" }]);
  expect(sendsOf('~/.local/bin/herdr-task tell --persons-words "yes" "[@Deployer · lab](session:c1/sp/x)" "Go"')).toEqual([{ to: "[@Deployer · lab](session:c1/sp/x)", text: "Go", how: "tell" }]);
  expect(sendsOf('herdr-task tell --answer 0123456789ab "Done"')).toEqual([{ to: "", text: "Done", how: "tell" }]);
  expect(sendsOf("herdr-task tell --pass 0123456789ab")).toEqual([]);
});

test("sendsOf reads only what a command really sends", () => {
  // a heredoc's body is a file's words, never a command
  expect(sendsOf("cat > b.md <<'EOF'\nhc send t1 \"no\"\nEOF\nhc send t2 \"yes\"")).toEqual([{ to: "t2", text: "yes", how: "hc" }]);
  expect(sendsOf('hc send --if idle --timeout 30 vm/t3 "a \\"quoted\\" word"')).toEqual([{ to: "vm/t3", text: 'a "quoted" word', how: "hc" }]);
  // a text it can't know, and other hc commands, are left out
  expect(sendsOf('hc send t1 "$UNKNOWN"; hc keys t1 enter; hc read t1')).toEqual([]);
  expect(sendsOf("git grep -n 'hc send' core")).toEqual([]);
});

// SHEP-48: a task worker reacts too (Reactions are for every agent): its react line lands on the person's message in
// its task chat, after its brief and its work, and the Settings notice it got mid-work shows nothing.
test("a task worker's reaction lands on the person's message in its task chat", async () => {
  const brief = { ...person, uuid: "b1", message: { role: "user", content: "You work on one Herdr task.\n\nYour task, SHOP-3:\nMake the card bigger." } };
  const ask = { ...person, uuid: "p4", message: { role: "user", content: "Can you also make it blue?" } };
  const notice = { ...person, uuid: "p5", message: { role: "user", content: '<herdr-setting name="reactions" value="on">Reactions are now on in Settings. React to some of the person\'s messages. Nothing to answer: carry on with what you were doing; if nothing, reply only <hc no-reply/>.</herdr-setting>' } };
  const c = await read([brief, reply("w1", [text("Starting on the card."), call]), notice, ask,
    reply("w2", [text('<hc react="👀" to="Can you also make it blue?"/>\nOn it: blue as well.')])]);
  expect(said(c)).toEqual(["Starting on the card.", "On it: blue as well."]);
  const you = c.items.filter((x) => x.kind === "user");
  expect(you.map((x) => x.text)).toEqual([brief.message.content, "Can you also make it blue?"]);
  expect(c.reactions.get(you[1].id)).toEqual([{ emoji: "👀", by: "agent" }]);
});

// SHEP-69 (#589): an Assistant's first message is its role template (with example <herdr-news> lines in a fence)
// and the person's words: no news comes out of it, and the examples stay in its words.
test("a template's example news lines are words, real news lines are news (#589)", async () => {
  const tpl = readFileSync(join(import.meta.dir, "..", "templates", "assistant.md"), "utf8").split(/^---[ \t]*$/m).slice(2).join("---").trim();
  const first = { ...person, uuid: "f1", message: { role: "user", content: `${tpl}\n\nDecisions: B1 = <yours>.` } };
  const news = { ...person, uuid: "n1", message: { role: "user", content: '<herdr-news task="SHOP-2" event="ready">SHOP-2 is ready: Fix login</herdr-news>' } };
  const github = { ...person, uuid: "g1", message: { role: "user", content: "<herdr-github pr=\"7\">Check failed:\n```\nerror <here>\n```\n</herdr-github>\nAnd look at `<herdr-news>` too" } };
  const c = await read([first, reply("m1", [text("On it.")]), news, github]);
  expect(c.items.map((x) => x.kind)).toEqual(["user", "agent", "news", "user"]);
  expect(c.items[0].text.endsWith("Decisions: B1 = <yours>.")).toBe(true);
  expect(c.items[0].text).toContain('<herdr-news task="HAT-4" event="ready">');
  expect(c.items[2]).toMatchObject({ ref: "SHOP-2", event: "ready" });
  // a real tag holding code is still Herdr's: hidden whole, the words around it shown
  expect(c.items[3].text).toBe("And look at `<herdr-news>` too");
});

// SF-72: a worker's question to its Assistant (<herdr-ask>) is its own news item, with what it wants.
test("a worker's <herdr-ask> is a news item with its want and its whole words", async () => {
  const ask = { ...person, uuid: "a1", message: { role: "user", content: '<herdr-ask task="SF-56" want="review-more">Out of review rounds. A long question: with a colon (and brackets) · Suggested answer: Give one more round</herdr-ask>' } };
  const plain = { ...person, uuid: "a2", message: { role: "user", content: '<herdr-ask task="SF-57">Keep the old endpoint?</herdr-ask>' } };
  const c = await read([ask, plain]);
  expect(c.items.filter((x) => x.kind === "news").map((x) => [x.ref, x.event, x.want])).toEqual([["SF-56", "ask", "review-more"], ["SF-57", "ask", undefined]]);
  expect(c.items[0].text).toBe("SF-56 asks: Out of review rounds. A long question: with a colon (and brackets) · Suggested answer: Give one more round");
});

// Suggested next message: an <hc suggest="…"/> line last on a reply rides on that reply's item, never shows, and only the
// newest words' suggestion counts (an earlier one never leaks onto a later reply).
test("a reply's suggest line rides on the reply, never shows, and a later reply without one has none", async () => {
  const c = await read([
    person,
    reply("m1", [text('Merge it now?\n<hc suggest="yes, merge it"/>')]),
    reply("m2", [text("Merged.")]),
  ]);
  expect(said(c)).toEqual(["Merge it now?", "Merged."]);
  expect(c.items.filter((x) => x.kind === "agent").map((x) => x.suggest)).toEqual(["yes, merge it", undefined]);
});

test("a suggest line in an earlier block doesn't carry onto a later block's words", async () => {
  const c = await read([person, reply("m1", [text('Done?\n<hc suggest="yes"/>'), { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }]), reply("m2", [text("More to do.")])]);
  const agents = c.items.filter((x) => x.kind === "agent");
  expect(agents.map((x) => x.text)).toEqual(["Done?", "More to do."]);
  expect(agents[1].suggest).toBeUndefined();
});

test("an empty suggest line counts as none, and a suggest line inside a code block is just words", async () => {
  const c = await read([person, reply("m1", [text('Ok.\n<hc suggest=""/>')]), reply("m2", [text("Code:\n```\n<hc suggest=\"x\"/>\n```")])]);
  const agents = c.items.filter((x) => x.kind === "agent");
  expect(agents[0].suggest).toBeUndefined();
  expect(agents[1].suggest).toBeUndefined();
  expect(agents[1].text).toContain('<hc suggest="x"/>');
});

// SF-291: the line that asks the person into the task's browser rides on its reply as a button, never as words.
test("a reply's open-browser line marks the reply, never shows; in a code block it is just words", async () => {
  const c = await read([
    person,
    reply("m1", [text('Can you sign in to the shop?\n<hc open="browser"/>')]),
    reply("m2", [text('Thanks.\n```\n<hc open="browser"/>\n```')]),
  ]);
  const agents = c.items.filter((x) => x.kind === "agent");
  expect(agents[0]).toMatchObject({ text: "Can you sign in to the shop?", browser: true });
  expect(agents[1].browser).toBeUndefined();
  expect(agents[1].text).toContain('<hc open="browser"/>');
});

test("a reply that is only the open-browser line still has its button", async () => {
  const after = await read([person, reply("m1", [text("I can't get past the captcha.")]), reply("m2", [text('<hc open="browser"/>')])]);
  expect(after.items.filter((x) => x.kind === "agent")).toMatchObject([{ text: "I can't get past the captcha.", browser: true }]);
  const alone = await read([person, reply("m1", [text('<hc open="browser"/>')])]);
  expect(alone.items.filter((x) => x.kind === "agent")).toMatchObject([{ text: "I need you in my browser.", browser: true }]);
});

// GitHub #1201: a Codex process holds its approval reviewer's ("guardian") and its spawned helpers' rollouts open
// beside its own; the chat must show its own, whichever the process opened first.
import { FIND } from "./chat-log.js";
import { mkdirSync, chmodSync } from "node:fs";
const meta = (id, source) => JSON.stringify({ timestamp: "2026-11-21T10:00:00.000Z", type: "session_meta",
  payload: { id, timestamp: "2026-11-21T10:00:00.000Z", cwd: "/w", originator: "codex-tui", source } }) + "\n";
function rollouts() {
  const dir = mkdtempSync(join(tmpdir(), "chat-find-"));
  const at = (n, id, source) => { const f = join(dir, `rollout-2026-11-21T10-00-0${n}-${id}.jsonl`); writeFileSync(f, meta(id, source)); return f; };
  return { dir,
    guardian: at(1, "00000000-0000-0000-0000-00000000000a", { subagent: { other: "guardian" } }),
    helper: at(2, "00000000-0000-0000-0000-00000000000b", { subagent: { thread_spawn: { parent_thread_id: "x", depth: 1 } } }),
    own: at(3, "00000000-0000-0000-0000-00000000000c", "cli") };
}
// (bash, as macOS's sh: a busybox sh, as on the dev VM, runs its own lsof applet whatever PATH says)
const find = async (pid, path = process.env.PATH, sh = "sh") => (await new Response(Bun.spawn(["env", `PATH=${path}`, sh, "-c", FIND, "chat", "codex", String(pid)], { stdout: "pipe", stderr: "ignore" }).stdout).text()).trim();

test("FIND: a Codex process's own rollout, never its guardian's or a helper's (#1201, Linux)", async () => {
  if (!require("node:fs").existsSync("/proc/self/fd")) return;
  const r = rollouts();
  for (const order of [[r.guardian, r.helper, r.own], [r.own, r.guardian], [r.helper, r.own, r.guardian]]) {
    const code = `import time\nfs=[open(p) for p in ${JSON.stringify(order)}]\nprint(1,flush=True)\ntime.sleep(30)`;
    const p = Bun.spawn(["python3", "-c", code], { stdout: "pipe" });
    await p.stdout.getReader().read();
    try { expect(await find(p.pid)).toBe(r.own); } finally { p.kill(); }
  }
  // Only its subagents' open (its own not written yet): nothing, rather than the wrong one.
  const code = `import time\nfs=[open(p) for p in ${JSON.stringify([r.guardian, r.helper])}]\nprint(1,flush=True)\ntime.sleep(30)`;
  const p = Bun.spawn(["python3", "-c", code], { stdout: "pipe" });
  await p.stdout.getReader().read();
  try { expect(await find(p.pid)).toBe(""); } finally { p.kill(); }
  rmSync(r.dir, { recursive: true });
});

test("FIND: the same through lsof, as on macOS (#1201)", async () => {
  const r = rollouts();
  const bin = join(r.dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "lsof"), `#!/bin/sh\nprintf 'p999999\\nf3\\nn${r.guardian}\\nf4\\nn${r.helper}\\nf5\\nn${r.own}\\n'\n`);
  chmodSync(join(bin, "lsof"), 0o755);
  expect(await find(999999, `${bin}:${process.env.PATH}`, "bash")).toBe(r.own);
  rmSync(r.dir, { recursive: true });
});

// SF-103: a Codex that runs through its app-server daemon holds no rollout: the daemon does, for every client at
// once, and nothing says which is whose. FIND then says "daemon" (why), never a log. A fake process table: ps,
// lsof (and ss, Linux) on PATH.
function daemonTable(dir, { daemon, rollout, peer, kid = false, ss = false }) {
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  const put = (name, body) => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  put("ps", `case "$*" in
*ppid=*) printf '900001 1\\n900002 ${kid ? 900001 : 1}\\n' ;;
*) printf '900001 codex\\n${daemon ? "900002 /h/.codex/bin/codex app-server --listen unix:// --managed-daemon\\n" : ""}' ;;
esac`);
  // the daemon's own files: a rollout and its sockets (0xd1); the terminal's codex: one socket, its other end `peer`
  put("lsof", `case "$*" in
*-U*900002*) printf 'p900002\\nf7\\nd0xd1\\nn/tmp/codex.sock\\n' ;;
*-U*900001*) printf 'p900001\\nf9\\nd0xc1\\nn->${peer}\\n' ;;
*900002*) printf 'p900002\\nf3\\nn${rollout}\\n' ;;
esac`);
  if (ss) put("ss", `printf 'u_str ESTAB 0 0 /tmp/codex.sock 501 * 601 users:(("codex",pid=900002,fd=34))\\nu_str ESTAB 0 0 * 601 * ${peer === "0xd1" ? 501 : 777} users:(("codex",pid=900001,fd=24))\\n'`);
  return `${bin}:${process.env.PATH}`;
}
for (const ss of [false, true]) {
  const how = ss ? "ss, as on Linux" : "lsof, as on macOS";
  test(`FIND: a Codex connected to the app-server daemon says "daemon", never one of its rollouts (SF-103, ${how})`, async () => {
    if (!ss && Bun.which("ss")) return;
    const r = rollouts();
    const at = (o) => find(900001, daemonTable(r.dir, { daemon: true, rollout: r.own, peer: "0xd1", ss, ...o }), "bash");
    expect(await at({})).toBe("daemon");
    // the daemon started by this very terminal (its child): its rollouts are still not this terminal's
    expect(await at({ kid: true })).toBe("daemon");
    // not its client (--no-daemon, no message yet) while a daemon runs: nothing, as before
    expect(await at({ peer: "0xee" })).toBe("");
    // no daemon at all
    expect(await at({ daemon: false })).toBe("");
    rmSync(r.dir, { recursive: true });
  });
}

// GitHub #1120: a Claude Code run with its own CLAUDE_CONFIG_DIR (a profile, a dev container's /app/claude) keeps its
// session file and log in that folder; the chat reads it from the process's environment (/proc, else ps -E on macOS).
const findClaude = async (pid, env = {}, sh = "sh") => (await new Response(Bun.spawn(["env", ...Object.entries(env).map(([k, v]) => `${k}=${v}`), sh, "-c", FIND, "chat", "claude", String(pid)], { stdout: "pipe", stderr: "ignore" }).stdout).text()).trim();
function profile(pid, id) {
  const root = mkdtempSync(join(tmpdir(), "chat-profile-"));
  const cfg = join(root, "app claude"), home = join(root, "home");
  mkdirSync(join(cfg, "sessions"), { recursive: true });
  mkdirSync(join(cfg, "projects", "-w"), { recursive: true });
  mkdirSync(home);
  writeFileSync(join(cfg, "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId: id }));
  const log = join(cfg, "projects", "-w", `${id}.jsonl`);
  writeFileSync(log, "{}\n");
  return { root, cfg, home, log };
}

test("FIND: a Claude Code session in the process's own CLAUDE_CONFIG_DIR (#1120, Linux)", async () => {
  if (!require("node:fs").existsSync("/proc/self/environ")) return;
  const id = "11111111-2222-3333-4444-555555555555";
  const root = mkdtempSync(join(tmpdir(), "chat-profile-"));
  const cfg = join(root, "app claude");
  const p = Bun.spawn(["python3", "-c", "import time\nprint(1,flush=True)\ntime.sleep(30)"], { stdout: "pipe", env: { ...process.env, CLAUDE_CONFIG_DIR: cfg } });
  await p.stdout.getReader().read();
  try {
    const f = profile(p.pid, id);
    rmSync(cfg, { recursive: true, force: true });
    require("node:fs").renameSync(f.cfg, cfg);
    expect(await findClaude(p.pid, { HOME: f.home })).toBe(join(cfg, "projects", "-w", `${id}.jsonl`));
    rmSync(f.root, { recursive: true });
  } finally { p.kill(); }
  // Without the variable on the process: only ~/.claude, so nothing here.
  const q = Bun.spawn(["python3", "-c", "import time\nprint(1,flush=True)\ntime.sleep(30)"], { stdout: "pipe" });
  await q.stdout.getReader().read();
  try { expect(await findClaude(q.pid, { HOME: join(root, "nohome") })).toBe(""); } finally { q.kill(); }
  rmSync(root, { recursive: true });
});

test("FIND: the same through ps -E, as on macOS (#1120)", async () => {
  const f = profile(999999, "11111111-2222-3333-4444-666666666666");
  const bin = join(f.root, "bin");
  mkdirSync(bin);
  // No /proc on a Mac: FIND asks ps for the environment ("command VAR=value ..."); a fake ps and a fake procs root.
  writeFileSync(join(bin, "ps"), `#!/bin/sh\ncase "$*" in *wwE*) echo "claude --model x HOME=/x CLAUDE_CONFIG_DIR=${f.cfg.replace(/ /g, "_")} TERM=x" ;; *) : ;; esac\n`);
  chmodSync(join(bin, "ps"), 0o755);
  // (a path with a space can't come through ps's output, so this one has none)
  require("node:fs").renameSync(f.cfg, f.cfg.replace(/ /g, "_"));
  const shim = FIND.replace(/\/proc\//g, "/nonexistent-proc/");
  const out = (await new Response(Bun.spawn(["env", `HOME=${f.home}`, `PATH=${bin}:${process.env.PATH}`, "bash", "-c", shim, "chat", "claude", "999999"], { stdout: "pipe", stderr: "ignore" }).stdout).text()).trim();
  expect(out).toBe(f.log.replace("app claude", "app_claude"));
  rmSync(f.root, { recursive: true });
});

test("an edit call's step carries its diff; a command's output keeps its first 100 rows", async () => {
  const c = await read([person, reply("m1", [
    { type: "tool_use", id: "e1", name: "Edit", input: { file_path: "/p/a.js", old_string: "let a = 1;\nlet b = 2;", new_string: "let a = 1;\nlet b = 3;" } },
    { type: "tool_use", id: "w1", name: "Write", input: { file_path: "/p/b.txt", content: "x\ny" } },
    bash("b1", "ls"),
  ])]);
  const steps = c.items.find((x) => x.kind === "tools").steps;
  expect(steps[0].diff).toEqual({ rows: [" let a = 1;", "-let b = 2;", "+let b = 3;"], more: 0, file: "/p/a.js" });
  expect(steps[1].diff.rows).toEqual(["+x", "+y"]);
  expect(steps[2].diff).toBeUndefined();
  const out = JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "b1", content: Array.from({ length: 250 }, (_, i) => "row" + i).join("\n") }] } });
  const { resultText } = await import("./chat-log.js");
  const shown = resultText(out, "b1").split("\n");
  expect(shown.length).toBe(101);
  expect(shown[99]).toBe("row99");
  expect(shown[100]).toBe("… 150 more lines");
  expect(resultText(out, "b1", 8).split("\n").length).toBe(9);
});

// SF-144: a call inside a REPL script is logged when the script ends, so a job that ended meanwhile
// has its end notice before its call and result lines.
const noticed = (task) => ({ type: "queue-operation", operation: "enqueue", timestamp: at,
  content: `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>repl_1</tool-use-id>\n<status>completed</status>\n</task-notification>` });
const used = (id, name, input) => reply(`m${id}`, [{ type: "tool_use", id, name, input }]);
const answered = (id, toolUseResult, content) => ({ parentUuid: null, isSidechain: false, type: "user",
  message: { role: "user", content: [{ tool_use_id: id, type: "tool_result", content }] }, uuid: `r${id}`, timestamp: at, toolUseResult });

test("a background job whose end is logged before its start is not running (SF-144)", async () => {
  // now, not the fixed `at`: running() drops a helper older than three hours anyway
  const now = new Date().toISOString();
  const c = await read([
    noticed("b1"), used("toolu_b", "Bash", { command: "sleep 900" }), answered("toolu_b", { backgroundTaskId: "b1" }, ""),
    noticed("b2"), used("toolu_r", "Bash", { command: "sleep 900", run_in_background: true }), answered("toolu_r", { backgroundTaskId: "b2" }, ""),
    noticed("m1"), used("toolu_m", "Monitor", { command: "tail -f x" }), answered("toolu_m", { taskId: "m1", timeoutMs: 1 }, "Monitor started"),
    noticed("a1"), used("toolu_a", "Agent", { description: "Look", prompt: "x" }),
    answered("toolu_a", { isAsync: true, agentId: "a1" }, "Async agent launched successfully."),
    used("toolu_l", "Bash", { command: "sleep 900", run_in_background: true }), answered("toolu_l", { backgroundTaskId: "live" }, ""),
  ].map((l) => ({ ...l, timestamp: now })));
  expect(c.bg.map((j) => j.task)).toEqual(["live"]);
  expect(c.running()).toEqual([]);
});

// A folder moved and its session resumed from the new path leaves two logs with one id, the old one stopped.
async function twoLogs(files, cwd, check) {
  const id = "11111111-2222-3333-4444-555555555555";
  const home = mkdtempSync(join(tmpdir(), "chat-moved-"));
  const c = join(home, ".claude");
  const p = Bun.spawn(["sleep", "30"]);
  try {
    mkdirSync(join(c, "sessions"), { recursive: true });
    writeFileSync(join(c, "sessions", `${p.pid}.json`), JSON.stringify({ pid: p.pid, sessionId: id, cwd }));
    const paths = files.map(([folder, at]) => {
      mkdirSync(join(c, "projects", folder), { recursive: true });
      const log = join(c, "projects", folder, `${id}.jsonl`);
      writeFileSync(log, "{}\n");
      utimesSync(log, at, at);
      return log;
    });
    for (const sh of ["sh", ...(Bun.which("busybox") ? ["busybox"] : [])]) {
      const args = sh === "busybox" ? ["busybox", "sh"] : ["sh"];
      const q = Bun.spawn(["env", `HOME=${home}`, ...args, "-c", FIND, "chat", "claude", String(p.pid)], { stdout: "pipe", stderr: "ignore" });
      check((await new Response(q.stdout).text()).trim(), paths);
    }
  } finally { p.kill(); rmSync(home, { recursive: true }); }
}
const OLD = 1_700_000_000, NEW = 1_700_009_000;

test("FIND: one log for the session", async () => {
  await twoLogs([["-w-shop-site", OLD]], "/w/elsewhere", (got, [only]) => expect(got).toBe(only));
});

test("FIND: two logs, the old one sorting first: the one written last", async () => {
  await twoLogs([["-a-shop-site", OLD], ["-z-shop-site", NEW]], "/w/elsewhere", (got, [, live]) => expect(got).toBe(live));
});

test("FIND: two logs, the old one sorting last: the one written last", async () => {
  await twoLogs([["-a-shop-site", NEW], ["-z-shop-site", OLD]], "/w/elsewhere", (got, [live]) => expect(got).toBe(live));
});

test("FIND: two logs: the session file's folder wins over a later write", async () => {
  await twoLogs([["-a-shop-site", NEW], ["-w-shop-site-v1-2", OLD]], "/w/shop_site/v1.2", (got, [, live]) => expect(got).toBe(live));
});

test("the web chat moves on to the session's live log while its agent keeps running", async () => {
  let path = "/h/old.jsonl";
  const r = new ChatReader({ sh: async () => ({ code: 0, stdout: path + "\n" }) }, "t1");
  const t = { address: "t1", state: "live", foreground: { name: "claude", pid: 7 } };
  await r.locate(t);
  expect(r.path).toBe("/h/old.jsonl");
  path = "/h/live.jsonl";
  expect(await r.locate(t)).toBe(false);   // looked at only every few seconds
  r.relook.lookedAt = 0;
  expect(await r.locate(t)).toBe(true);
  expect(r.path).toBe("/h/live.jsonl");
  // a look that finds nothing (the machine did not answer) keeps what is shown
  for (path of ["", "pending"]) {
    r.relook.lookedAt = 0;
    expect(await r.locate(t)).toBe(false);
    expect(r.path).toBe("/h/live.jsonl");
  }
});

test("FIND: two logs: the session file's folder, its name not all English letters", async () => {
  await twoLogs([["-a-shop-site", NEW], ["-w-caf-", OLD]], "/w/café", (got, [, live]) => expect(got).toBe(live));
});
