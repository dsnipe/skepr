// Chat: an agent's conversation as a chat, read from the agent's own session log, with a
// box to write to it. The agent keeps running in its terminal; this only shows it another way.
// Opened by the `pane-chat` header's Chat / Terminal switch in the agent pane's spot: the
// agent's terminal is parked (running, without a pane) while this shows.
// Props: { terminal }: the agent's address ("t7", or "vps/t7" on another machine). After a
// restart from here the chat follows the new agent: it carries herdr.chat.origin=<props terminal>.
// Or, a chat with no agent yet (a space's Coordinator tab, made by mods/coordinator):
// { role: "coordinator", template, space, folder, slot }. Its first message starts the agent
// (the template) parked behind this chat with that message as its task; shared
// "coordinator.slots"[slot] = { space, tab, pane, folder } says which pane and tab it is. When
// that agent ends, the chat is empty again.
// Or, one more tab of a chat that has its own: { terminal, copy: true }. The same conversation, draft, held messages and
// cards (one-draft.js), in a pane that is only this copy's: it never takes the agent's herdr.chat, closing it leaves the
// agent and its questions alone, it stays to read when the agent ends, and hidden it rests.
//
// The box takes pasted or dropped files (attach.js), suggests slash commands (slash.js),
// dictates (dictate.js) and keeps an unsent draft per agent in data/chat-drafts. Under it,
// the model button says what the agent runs on and opens a picker (mods/chat-models) to restart it with other
// choices (agent.js). A voice call (voice.ts, run beside the app) talks about this chat.
// Hovering a message shows its actions in a small bar over its top corner: react, reply (quote),
// copy, and rewind (the CLI's own) or fork.
// As Skepr's chat: a CLI stopped on its own first screen (trust, theme, sign
// in) shows it as a card to answer here (screens.js; a task worker's also in its Assistant's
// chat); an agent whose resumed session is gone starts a new one by itself (lostSession());
// /model opens the model picker instead of reaching the CLI; long replies fold with Show more;
// a day's line (Today, Yesterday, ...) goes where a new day starts.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, Scrollbar, VirtualListScrollHandle, TextView, v_virtual_list, InputState, Input } from "gpui-base";
import { focused, props, run, theme, home, hc, exec, shared, setShared, watchFolder, window, settings, playSound, notify, appHome, readTextFile, writeTextFile, nextCommand, openOverlay, closeOverlay, knownAgents, machines, layout } from "herdr";
import { agents, panes, terminals, spaces, inRender } from "./live.js";
import { chatPane, chatLabel } from "./core/spaces.js";
import * as fs from "fs/promises";
import { FIND, LOG, HELPERS, Conversation, helperRows, records, resultText, summary, excerpt, names, pilotLine } from "./core/chat-log.js";
import { TWIN, twinOf, twinWords, TWIN_ACT, TWIN_EVERY } from "./core/chat-twin.js";
import { outputBox, tokens, family } from "./core/tool-view.js";
import { drawnAs, figure } from "./core/figure.js";
import * as diagrams from "./diagrams.js";
import { BgJobs } from "./core/bg-jobs.js";
import { planMeter, planMeterWords, PLAN_OPEN, PLAN_CLOSED, PLAN_WIDTH, PLAN_HEIGHT } from "./core/machines.js";
import { ChatReader } from "./core/chat-reader.js";
import { Relook, OpenFlags, changes, factsOf, READ_QUIET, READ_BUSY } from "./core/chat-poll.js";
import { preview } from "./core/recipe.js";
import { words, howAnswered, codexOnScreen, codexSteps } from "./core/asks.js";
// The rows' words and rules the web app's chat draws by too (core/chat-view.js).
import { WORDS, clock, bgGroups, subagentsOf, subagentWord, senderName, briefLabel, firstUser, firstKeys, literal, fromName, sentTo, selfName, initialOf, newsWords, askAct, askWaits, resolveArtifacts, unsigned, ownWords, fitThumbs, bandActs, bandOrder, imagesLine, questionsBelow, notSent, published, artifactLine, videoLine, mediaIn, elapsed, reportMsg, doingWords, LOST, lostMessage, shellWord, sessionStarted, sessionFailed } from "./core/chat-view.js";
// Sending the person's words, as the web app does (core/send.js).
import { refusal, taskTag, messageBody, replyInstead, steerNow, reactionLine, mentionedIn, sendTyped, SETTLE, markSaid, watchDialog } from "./core/send.js";
// hc whose send goes as the person, with no caller: never "Another agent" on another machine (SHEP-3, core/person.js).
import { asPerson } from "./core/person.js";
import { AskCards, linkCtl } from "./cards.js";
import { mainSpent } from "./main-key.js";
import { SeenWhole } from "./core/turn.js";
import { answerAsk, answerRemote, REMOTE_LIST } from "./ask-answer.js";
import { addRound } from "./review-round.js";
import { readAll, LIST_DROP } from "./list-all.js";
import { Once } from "./once.js";
import { talks, alike, EMPTY } from "./one-draft.js";
import * as strips from "./strips.js";
import { button, red, green, amber, H, RADIUS, TEXT, toast, toastWho, plainError } from "./ui.js";
import { openFileLinks, openFilePath, rowWords } from "./file-links.js";
import { hasFileLinks } from "./core/file-links.js";
import { openViewer, noteChatArea } from "./artview.js";
import { openDialog, openTaskDialog, showTab, closeTaskDialog } from "./task-dialog.js";
import { KEY_HOLDER, holdKeys, keysElsewhere, dialogHolds, liveHolder, takeKeys, dropWait, watch } from "./keyholder.js";
import { SecretCards } from "./secret-card.js";
import * as secrets from "./secrets.js";
import { taskDot, ownProgress } from "./dot.js";
import * as attach from "./attach.js";
import * as slash from "./slash.js";
import * as mentions from "./core/mentions.js";
import { SH, TEMPLATES_SH } from "./core/paths.js";
import { settle } from "./core/pending.js";
import { dirsReady } from "./dirs.js";
import * as agent from "./agent.js";
import * as LS from "./core/live-switch.js";
import { Twice, TWICE, notOurs } from "./quit.js";
import { pinnedLead } from "./lead-tab.js";
import { cleanCommand } from "./core/clean-env.js";
import * as choices from "./settings.js";
import { CHOICE_KEY, choiceOf, contextFill, sameChoice, withChoice } from "./core/agents.js";
import { Dictation, BUN_PATH, warmAudio } from "./dictate.js";
import { DictationFlow } from "./dictate-flow.js";

// Writing down after Done this long says it's taking longer than usual (SHEP-63).
const ASKS_LIMIT = 20000; // the chat's ask loop waits no longer for one read
const DICT_SLOW = 5000;
// The recording row's width from which it also says its keys (narrower, the words would squeeze the wave away).
const REC_HINT_AT = 460;
import { PanelHost, inner, openTaskThread, backToTasks, requestWorkerTerminal, openTaskBrowser, THREAD, STACK as TASKS_STACK, BODY as THREAD_BODY, CHAT as THREAD_CHAT, TERM as THREAD_TERM, PR as THREAD_PR, BROWSER as THREAD_BROWSER } from "./panel.js";
import { markRead, onScreen, unread } from "./unread.js";
import { notifies } from "./notify.js";
import { ScreenWatch, screenStrips, openCard, cardsOf, starting, cliOf } from "./screens.js";
import { HERE, candidates, restartHere } from "./core/codex-here.js";
import { dayLabel, dayOf } from "./days.js";
import { CallScreen } from "./call-screen.js";
import { on as addonOn } from "./addons.js";
import { every, first, go, within } from "./repeat.js";
import { note } from "./usage.js";
import { errorText } from "./host-full.js";
import { guardStart } from "./host-full-view.js";
import { leadNotice, leadPlaces } from "./lead-tab.js";

// Messages a page of history holds: the newest page first, earlier ones as the person scrolls up.
const openFlags = new OpenFlags(); // one touch for every chat here (core/chat-poll.js)
// A request another mod left in shared (chat.sendreq and the like) is done by the first chat here that takes it.
const doneReqs = new Map();
const firstTo = (what, at) => doneReqs.get(what) !== at && Boolean(doneReqs.set(what, at));
const newId = (letter) => `${letter}${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const PAGE = 200;
// At most this many log records (and opened tool outputs) kept in memory per chat: past it, the
// oldest go (scrolling to the top reads them again).
const KEEP = 2000;
// The conversation's width at most, in px: lines stay readable in a wide pane.
const COLUMN = 760;
const KINDS = { "claude-code": "claude", claude: "claude", codex: "codex" };
const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
// The role templates' folder on the machine a command runs on (sh -c prefix: $dir), where herdr-core reads them
// there ($XDG_CONFIG_HOME's when set: #1182).
const TEMPLATE = TEMPLATES_SH + 'dir="$SHEP_TEMPLATES"; ';
// Whether a machine's layout is here now (it's connected); this computer always is.
const online = (machine) => !machine || machines().find((m) => m.name === machine)?.layout === "ready";
const same = (a, b) => norm(a) === norm(b);
// The person's words into the agent's terminal: plain input from them, here and on another machine (core/person.js).
const personHc = asPerson({ hc, exec });
// This machine's name in herdr-core, once known: another machine's agent writes our terminals as "<it>/t75" (SHEP-12).
let ownName = null, named = false, askedName = 0; // askedName: when; a question a closed view asked never ends
const coreName = () => {
  if (!named && !(Math.abs(Date.now() - askedName) <= 60000)) { askedName = Date.now(); hc(["server", "status"]).then((r) => { ownName = JSON.parse(r.stdout || "{}")?.core?.name || null; named = true; }).catch(() => { askedName = 0; }); }
  return ownName;
};
// When an ask was made: its id is <terminal>.<seconds>.<pid> (ask-hook.sh), taken at the end of
// that second so it sits after what was said in it.
const askAt = (id) => { const p = String(id).split("."); const sec = Number(p[p.length - 2]); return Number.isFinite(sec) && sec > 1e9 ? sec * 1000 + 999 : Date.now(); };
// A space's Assistant (its coordinator), whose alerts follow the space's Notify.
const assistant = (k) => k?.labels?.["herdr.role"] === "coordinator";
// Why hc didn't do it: { kind, message } from its JSON error ("blocked": a dialog is open), else its words.
// The composer's round buttons (Send, Call, End call, mic, Mute), and the height of its text row
// (one line of the box), which the call's row keeps so nothing moves when a call starts.
const ROUND = 28, TEXT_ROW = 34;
// Image thumbnails: the box's files are squares this many px, this far apart; under sent
// messages each image keeps its shape, fitted in THUMB_ONE (one image) or THUMB_MANY (w, h).
const THUMB = 56, THUMB_GAP = 6;
// An artifact's card in the chat: as wide as this at most (its pictures fit inside: peekOf()).
const PEEK_W = 420;
// The live row's level wave: each bar's width and the gap between bars, in px.
const WAVE_BAR = 3, WAVE_GAP = 2;
// ONE row under each message, its band (a list row of its own), on the message's side (left
// for the agent, right for the person), the reaction pills flush under the bubble's outer edge
// and the smiley to add one beside them, each side the other's mirror: on the person's the time
// (dim), reply, copy, rewind, the smiley and then the pills (furthest right); on the agent's the
// pills (furthest left), the smiley, fork, copy, reply and then the time. The pills always show; the rest only while the pointer is on the message, in room
// that is always kept, so nothing moves. barLayout() places every part; hitBar() reads the
// same places.
// One even rhythm on a 4 px scale (spaced()): under every message its band, always kept: BAND_IN
// of air under the bubble, then the actions' row (ACT tall, pills or not). Then every block (a
// message with its band, a run of quiet lines, a card) is GAP from the next, so the row never
// touches what follows and the room above a bubble is the room after a row.
// How long one go at reading messages for file links takes (readLinks()).
const LINKS_MS = 8;
const ACT = 22, ACT_GAP = 2, BAND_IN = 4, ACT_ROW = BAND_IN + ACT, GAP = 16;
// The "File links…" line's height on a message: 22 and the room above it.
const FILES_ROW = 24;
// Quiet lines (tools, "Message from …", artifact lines) sit tight: each is its line with QUIET_PY
// above and below (a tools row's hover box), no more. QUIET_IN: how far their words' ink sits
// inside the row's top and bottom edges (QUIET_PY, then the small text's own leading; the
// baseline sits a little higher than the caps sit low), measured from the window.
const QUIET_PY = 1, QUIET_IN = { top: 5, bottom: 6 };
// A long reply folds (Show more) when it would run past FOLD_TALL lines (estimated from its
// words), to its first FOLD lines; LINE_H is a reply's line in px.
const FOLD = 20, FOLD_TALL = 28, LINE_H = 21;
// A session that is gone (LOST), what the new agent hears (lostMessage) and the chat's note: core/chat-view.js, as
// the service restarts one for the web app.
// The picker's row a typed name means (/model sonnet, /model claude-opus-5-5, /model gpt-5):
// { agent, model }, or null. `menus`: agent.js menuFor() per agent.
function findModel(menus, name) {
  const n = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9.]+/g, "");
  const qs = [n(name), n(agent.modelName(name))];
  const rows = Object.entries(menus ?? {}).flatMap(([a, m]) => (m?.models ?? []).map((r) => ({ agent: a, model: r.id, keys: [n(r.id), n(r.name)] })));
  const hit = rows.find((r) => r.keys.some((k) => qs.includes(k))) ?? rows.find((r) => r.keys.some((k) => qs.some((q) => q && k.startsWith(q))));
  return hit ? { agent: hit.agent, model: hit.model } : null;
}
// About how many lines words take at a width (px), for a row's height before it's measured.
const wrapLines = (text, width) => String(text ?? "").split("\n").reduce((n, l) => n + Math.max(1, Math.ceil((l.length * 7) / Math.max(120, width))), 0);
// A folded reply's words that show: the lines (as wrapLines counts them at `width`) filling `h`
// px, and a few more under the fade (the estimate can run short); a long paragraph is cut where
// its last one ends. Only those are laid out: a folded reply drawn whole under its clip was far
// taller than its row, and scrolling up into one blanked the list (#590).
const shownLines = (text, h, width) => {
  const per = Math.floor(Math.max(120, width) / 7);
  const out = [];
  let room = Math.ceil(h / LINE_H) + 3;
  for (const l of String(text ?? "").split("\n")) {
    if (room <= 0) break;
    const n = wrapLines(l, width);
    out.push(n > room ? l.slice(0, room * per) : l);
    room -= n;
  }
  return out.join("\n");
};
const ICONS = { copy: "copy", reply: "reply", rewind: "rewind", fork: "git-fork", react: "smile-plus" };
// Reaction pills: this wide and tall (inside the ACT row, so they sit on the icons' center line
// without towering over them), this far apart; and the gap between them and the smiley.
// The conversation's scrollbar, at its right edge: a drag on it selects nothing.
const SCROLLBAR = 16;
const PILL = 46, PILL_H = 20, PILL_GAP = 4, PILL_EDGE = 6;
// A task's id as shown and typed: herdr-task's PREFIX-n (`ref`, e.g. HAT-1), else #n.
const taskRef = (x) => (x?.ref ? String(x.ref) : `#${x?.id}`);
// herdr-task's status, as core/mentions.js TASK_RANK orders tasks
const SECTION_DOT = { needs: "need", need: "need", working: "work", work: "work", merging: "merging", ready: "ready", queued: "queued", scheduled: "scheduled", todo: "todo", done: "done" };
// Task chips under a message: this wide, this far apart.
const TASK = 170, TASK_GAP = 6;
// A Ready task's news line: its Review (opens the Accept card), this wide, at the line's right end.
const ACCEPT = 64;
// A worker's ask line's button zones (One more round, Send suggestion), this wide at the line's right end.
const ASK_ZONE = { round: 128, suggest: 140 };
// The picker's Frequently used before there is any history.
const FREQUENT = ["👍", "👎", "❓", "✅", "👀", "🎉", "❤️", "🔥", "🙏"];
const safe = (s) => String(s).replace(/[^\w.-]/g, "_");
// Threads (openThread()): shared "chat.threads" = { [pane]: { terminal, task, title } }, only
// panes still there; and the one showing a worker.
const threads = () => Object.fromEntries(Object.entries(shared("chat.threads") ?? {}).filter(([p]) => panes().some((x) => x.pane === p && x.mod === "chat")));
const threadOf = (terminal) => Object.entries(threads()).find(([, v]) => v?.terminal === terminal)?.[0] ?? null;
// How a card's answer went, for its quiet line ("Allowed in the chat"); null for no decision
// (the terminal asks instead).

// A ```figure block's named colours (core/figure.js ROLES) as text on the block's surface, readable in both themes.
const FIGURE_INK = {
  accent: (t) => t.accent, warn: () => (settings()?.dark !== false ? red() : "#c0353a"), ok: () => (settings()?.dark !== false ? green() : "#1d7a4c"),
  note: () => (settings()?.dark !== false ? amber() : "#8a5a00"), dim: (t) => t.muted, strong: (t) => t.foreground,
};
// Its line's height: less than the font's own (1.2 of its size), so the sides of a box meet between lines.
const FIGURE_LINE = 15;
// A block's bar, from its right end: the padding, Copy (as wide as "Copied"), then Source / Picture.
const HEAD_PAD = 4, HEAD_COPY = 74, HEAD_SWAP = 64;
const FILE_LINKS = 115;   // the "File links…" words with their mark and padding: only a press on them acts

// The person's words keep the line breaks they typed: markdown joins single lines, so each one
// becomes a hard break (outside code fences, which keep theirs). A "<word>" they typed shows as
// typed, not read as HTML and dropped (core/chat-view.js literal(), #591).
const typed = (text) => literal(String(text).split(/(```[\s\S]*?(?:```|$))/).map((part, i) => (i % 2 ? part : part.replace(/([^\n])\n(?!\n)/g, "$1  \n"))).join(""));

// An agent message in parts: markdown, and fenced code blocks (drawn with a Copy bar).
function parts(text) {
  const out = [];
  const re = /^```([^\n`]*)\n([\s\S]*?)\n```[ \t]*$/gm;
  let at = 0, m;
  while ((m = re.exec(text))) {
    const before = text.slice(at, m.index).trim();
    if (before) out.push({ type: "md", text: before });
    out.push({ type: "code", lang: m[1].trim(), code: m[2] });
    at = m.index + m[0].length;
  }
  const rest = text.slice(at).trim();
  if (rest) out.push({ type: "md", text: rest });
  return out;
}

let bound = false;

// What the voice opened, in a few words for its "Opened by voice" toast.
function voiceOpened(nav) {
  if (nav.kind === "task") return `${nav.ref ?? String(nav.task ?? "").split(":").pop()}${nav.title ? ` \u00b7 ${nav.title}` : ""}`;
  if (nav.kind === "artifact") return nav.title ?? "An artifact";
  if (nav.kind === "tasks" || nav.kind === "needs") return nav.kind === "needs" ? "What needs you" : "The Tasks list";
  if (nav.kind === "settings") return `Settings${nav.section ? ` \u203a ${nav.section}` : ""}`;
  if (nav.kind === "panel") return `${nav.panel[0].toUpperCase()}${nav.panel.slice(1)}`;
  return nav.kind === "space" || nav.kind === "chat" ? "A space" : "";
}

// Herdr's zoom (View › Zoom): what the window reports (a size, a press's place) is in pixels at the zoom, while
// what the chat lays out (.w(), .h(), the list's row sizes) is at zoom 1. Every reported number comes back to zoom 1
// here, so the rows' heights and the presses' places match what's drawn at any zoom (#759).
export function zoomOf() { return Number(settings()?.zoom) || 1; }
export function unzoom(px) { return px === undefined || px === null ? px : px / zoomOf(); }

// The layout's node with this id.
function layoutNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const c of node.children ?? []) { const hit = layoutNode(c, id); if (hit) return hit; }
  return null;
}

export default class Chat extends View {
  init(_props, cx) {
    // The Tasks panel's drill-in view (props { panel: true }): its header (props { head: true })
    // and its body, a nested Chat for the task's worker, made with its own props ({ inner: true,
    // thread: true, terminal, ... }).
    if (props()?.panel === true && !_props?.inner) {
      this.host = new PanelHost(Chat, props());
      // pane.go (mod.json "focusable") can land on the header too: it hands the keyboard on to the chat below it (the
      // body's nested Chat takes "focus" in its own loop). At most 5 s per wait, as the loop below.
      if (this.host.head) cx.spawn(async (cx) => {
        let cmd = null;
        for (;;) {
          cmd ??= nextCommand();
          const c = await within(cx, 5000, cmd);
          if (c === undefined) continue;
          cmd = null;
          if (c === "focus") run("pane.go", { direction: "down" });
        }
      });
      return;
    }
    this.inner = _props?.inner === true;
    if (this.inner) inner.chat = this;
    const P = this.inner ? _props : props();
    this.origin = P?.terminal ?? null;
    this.addr = this.origin;
    // The project's lead in its pinned tab (props lead: its project, lead-tab.js): whoever leads now, not who led when the tab was made.
    this.leads = P?.copy === true && typeof P.lead === "string" ? P.lead : null;
    // The address it was made with is that computer's: on another one it would name some other session, so it isn't used there.
    this.maker = P?.machine ?? null;
    if (this.leads) this.addr = (this.leadSeen = this.leadNow()) ?? (this.madeHere() ? this.origin : null);
    // No agent yet (a Coordinator tab): it may have started one already (this slot's label).
    this.role = P?.role ?? null;
    this.slot = P?.slot ?? null;
    // A thread: a task worker's chat, in the Tasks panel ({ terminal, thread: true, task,
    // title }). The same conversation, box and cards, but only a view: it never claims the
    // worker's herdr.chat, never gives it a pane, and leaving it leaves the worker running.
    this.thread = P?.thread === true;
    // A task whose agent ended (the Tasks list's click): its conversation from that agent's own
    // log, kept by herdr-task ({ path, kind }), and the task ({ machine, folder, slug, id }) for
    // its Resume.
    this.endedLog = this.thread ? P?.log ?? null : null;
    this.taskKey = this.thread ? P?.key ?? null : null;
    // One more tab of this chat (props copy: true, one-draft.js): its own pane, once known, and whether it rests (resting()).
    this.extra = P?.copy === true;
    this.pane = null;
    this.asleep = false;
    this.findingAt = Date.now();
    // Its task's id (HERD-12), for the box's "Message HERD-12".
    this.taskRef = P?.task ?? null;
    // Shown in the task's dialog (close()). Back on screen, it sends its own held messages.
    this.detaches = P?.detaches === true;    // Tells the Tasks panel threads can be asked for (shared "chat.threadreq").
    if (shared("chat.threads.v") !== 1) setShared("chat.threads.v", 1);
    if (!this.addr && this.role && this.slot) this.addr = this.slotAgent();
    this.machine = this.addr?.includes("/") ? this.addr.split("/")[0] : null;
    this.phase = "finding";
    this.conv = null;
    this.path = null;
    this.reset();
    this.pending = [];
    this.opened = new Set();
    // tools rows whose outputs show whole ("Show all"), not their first rows
    this.outAll = new Set();
    // figure and mermaid blocks shown as their source (their bar's Source / Picture)
    this.asSource = new Set();
    this.results = new Map();
    this.pinned = true;
    this.width = 600;
    this.heights = new Map();
    // When each row's height was first measured: kept measuring a few seconds after (measurer).
    this.measuredAt = new Map();
    this.heightsFor = 0;
    // Bumped whenever the heights are forgotten: the measuring boxes get new ids with it, so
    // each reports its size again. A box that kept its id reports only a change, and a row
    // whose height came out the same at the new width then stayed on its guess (squeezed).
    this.measureGen = 0;
    this.range = null;
    this.scroll = VirtualListScrollHandle.new();
    // Its placeholder is drawn by composer(): it changes while a card asks ("Reply instead…").
    this.box = TextareaState.new({ placeholder: "" });
    this.box.set_rows(1);
    // Ctrl+Enter (the textarea's secondary submit): held until the agent is free.
    this.box.on("submit", (e, cx) => { if (!e?.shift) this.enter(cx, Boolean(e?.secondary)); });
    this.box.on("focus", (_e, cx) => { this.focused = true; if (this.extra && Date.now() - (this.gave ?? 0) > 1000) cx.timer.after(700, () => this.claimFocused()); this.reread(cx); noteChatArea(this.areaKey(), { focus: true, at: Date.now() }); holdKeys(this.areaKey()); cx.notify(); });
    this.box.on("blur", (_e, cx) => { this.focused = false; this.saveNow(cx); noteChatArea(this.areaKey(), { focus: false, at: Date.now() }); cx.notify(); });
    this.box.on("change", (_e, cx) => {
      // A big paste (over 8 KB or 200 lines) becomes a text file to send, not text in the box.
      const was = this.lastValue ?? "", now = this.box.value();
      this.lastValue = now;
      // Typing over the suggested next message uses it up: it doesn't come back when the box is emptied again.
      if (now.trim() && this.recall < 0) { const s = this.nextMessage(); if (s) this.suggestSpent = s.id; }
      if (now.length - was.length > 8192 || now.split("\n").length - was.split("\n").length > 200) {
        let a = 0;
        while (a < was.length && was[a] === now[a]) a++;
        let b = 0;
        while (b < was.length - a && was[was.length - 1 - b] === now[now.length - 1 - b]) b++;
        const pasted = now.slice(a, now.length - b);
        const rest = was.slice(0, a) + was.slice(was.length - b);
        this.box.set_value(rest);
        this.lastValue = rest;
        cx.spawn(async (cx) => { const f = await attach.textFile(pasted); if (f) { this.addFiles([f]); this.saveSoon(cx); cx.notify(); } });
        return;
      }
      // Copied files pasted as text (file:// lines) become attachments, as does a macOS screenshot's fleeting path (#1095).
      const v = this.box.value();
      if (/^file:\/\/\S/m.test(v) || v.split("\n").some(attach.fleetingPath)) {
        const isFile = (l) => /^file:\/\/\S+$/.test(l.trim()) || attach.fleetingPath(l);
        const found = v.split("\n").filter(isFile).map((l) => l.trim().startsWith("file://") ? decodeURIComponent(l.trim().slice(7)) : l.trim());
        this.attachFiles(attach.paths(found), cx);
        this.box.set_value(v.split("\n").filter((l) => !isFile(l)).join("\n"));
      }
      this.slashSel = 0;
      this.loadSessions(cx);
      // Editing a recalled message makes it a new one: arrows move in it again.
      if (this.recall >= 0 && this.box.value() !== this.recalled) this.recall = -1;
      this.sizeBox();
      this.saveSoon(cx);
      cx.notify();
    });
    // A paste with no text: the clipboard's image or copied files become attachments.
    this.box.on("paste_other", (_e, cx) => cx.spawn(async (cx) => {
      const got = await attach.fromClipboard().catch((e) => { this.error = errorText(e); cx.notify(); return []; });
      if (got.length) { this.error = null; this.attachFiles(got, cx); this.saveSoon(cx); cx.notify(); }
    }));
    this.wasFocused = false;
    // Up/Down/Tab/Escape reach the textarea first, which keeps them. While the "/" list shows
    // (chat_slash) or the box is empty or showing a recalled message (chat_recall), these
    // bindings turn them into this chat's own actions instead (on_action in composer()).
    if (!bound) {
      bound = true;
      const keys = [];
      for (const ctx of ["Input", "TextArea", "Textarea"]) {
        keys.push({ keystroke: "up", action: "chat_slash_up", context: `chat_slash > ${ctx}` },
          { keystroke: "down", action: "chat_slash_down", context: `chat_slash > ${ctx}` },
          { keystroke: "tab", action: "chat_slash_take", context: `chat_slash > ${ctx}` },
          { keystroke: "escape", action: "chat_slash_close", context: `chat_slash > ${ctx}` },
          { keystroke: "escape", action: "chat_stop", context: `chat_stop > ${ctx}` },
          { keystroke: "tab", action: "chat_suggest_take", context: `chat_suggest > ${ctx}` },
          { keystroke: "escape", action: "chat_find_close", context: `chat_find > ${ctx}` },
          // While a recording runs in this chat (chat_rec): Enter sends it, Esc drops it.
          { keystroke: "enter", action: "chat_rec_send", context: `chat_rec > ${ctx}` },
          { keystroke: "ctrl-enter", action: "chat_rec_hold", context: `chat_rec > ${ctx}` },
          { keystroke: "cmd-enter", action: "chat_rec_hold", context: `chat_rec > ${ctx}` },
          { keystroke: "escape", action: "chat_rec_cancel", context: `chat_rec > ${ctx}` },
          { keystroke: "enter", action: "chat_find_next", context: `chat_find > ${ctx}` },
          { keystroke: "shift-enter", action: "chat_find_prev", context: `chat_find > ${ctx}` },
          { keystroke: "up", action: "chat_recall_up", context: `chat_recall > ${ctx}` },
          { keystroke: "down", action: "chat_recall_down", context: `chat_recall > ${ctx}` },
          { keystroke: "ctrl-c", action: "chat_quit", context: `chat_view > ${ctx}` });
      }
      // Ctrl+C twice closes the chat (quitKey()): here with the keyboard on the conversation, above with it in a box.
      keys.push({ keystroke: "ctrl-c", action: "chat_quit", context: "chat_view" });
      // Ctrl+Shift+Space, the call's key: the chat's own, not in keys.json. Its context "chat_call" is on the chat only
      // while Voice calls are on (draw()), so off, the key stays Herdr's or another mod's. Bound here: not allowed in draw().
      keys.push({ keystroke: "ctrl-shift-space", action: "chat_call", context: "chat_call" });
      try { cx.bind_keys(keys); } catch {}
    }
    // Asks from Claude's PermissionRequest hook (ask-hook.sh), oldest first: { id, req, words }.
    this.asks = [];
    this.askDir = `${appHome()}/data/chat-asks`;
    // Asks that closed, each a quiet line in the conversation saying how ("Answered in the
    // terminal"): { id, title, how, at }. Kept per agent across reloads.
    this.askEnds = [];
    // The box's extras: files to send, a quoted message, messages held until the agent is free.
    this.files = [];
    this.quote = null;
    this.recall = -1;
    this.slashSel = 0;
    this.slashOff = null;
    this.cmds = [];
    // "#": the spaces this agent's machine reaches (core/mentions.js) and the ones picked into the box
    this.reach = null;
    this.picked = [];
    // "@": the tasks picked into the box (core/mentions.js taskToken at send)
    this.pickedTasks = [];
    // Both: the sessions this agent can tell something, read when a list opens, and the picked ones.
    this.sessions = null;
    this.pickedSessions = [];
    this.copied = null;
    this.note = null;
    this.dflt = null;
    this.argv = null;
    this.call = null;
    this.press = null;
    this.views = {};
    this.myReacts = new Map();
    // Words written in the box while a card asked, which answered it: shown as the person's,
    // after the conversation item that was last when they went ({ id, text, after }).
    this.replied = [];
    // Question cards: their state per ask, and the keyboard for their arrows and digits.
    this.cards = new AskCards({
      reply: (ask, text, cx) => this.reply(ask, text, cx),
      whole: (ask) => this.cardWhole(`card:${ask.id}`),
      toTerminal: () => this.toTerminal(),
      chatAbout: () => this.box.focus(),
    }, cx.focus_handle());
    // An Assistant's chat: its tasks' workers' asks on the same cards (workerAsks()). Shown ones
    // by id, the requests being read, those answered here (until the hook lets them go).
    this.workerCards = new AskCards({
      reply: (ask, text, cx) => this.replyWorker(ask, text, cx),
      whole: (ask) => this.cardWhole(`card:${ask.id}`),
      toTerminal: (ask) => { openTaskThread(ask.terminal, ask.ref, ask.title); requestWorkerTerminal(ask.terminal); },
      chatAbout: (ask) => openTaskThread(ask.terminal, ask.ref, ask.title),
    }, cx.focus_handle());
    // Codex's own questions (request_user_input, no hook): the same question card, its answer
    // pressed on Codex's screen (codexCard(), answerCodex()).
    this.codexCards = new AskCards({
      reply: (ask, text, cx) => this.answerCodex(ask, text, cx),
      toTerminal: () => this.toTerminal(),
      chatAbout: () => this.box.focus(),
    }, cx.focus_handle());
    this.codexAsk = null;
    this.shownAsks = new Map();
    // Secrets agents ask for (herdr-secret ask): their masked cards, here and for the workers.
    this.secretCards = new SecretCards();
    // Kept or declined here: its quiet line, where its card was.
    this.secretCards.onEnd = (ask, how) => this.secretEnded(ask, how);
    // Cards' controls by id: their drawn widths, for which one a press was on (strips.js hit()).
    this.cardW = new Map();
    // A worker's ask line's button running (by task ref): One more round, or the suggested answer sent.
    this.askBusy = new Set();
    this.readingAsks = new Set();
    this.answeredAsks = new Set();
    // Ready tasks being accepted from their live rows (by ref).
    this.accepting = new Set();
    // CLI start screens (screens.js): this agent's, and in an Assistant's chat its workers'.
    // A press on its way, and why one didn't go, by card.
    this.screens = new ScreenWatch((card) => this.screenAlert(card));
    this.screenBusy = new Map(); // card id -> since when a press is under way
    this.screenErr = new Map();
    // Agents whose lost session this chat already started again (lostSession()).
    this.lostTried = new Set();
    // Long replies opened with Show more (by message id).
    this.unfolded = new Set();
    // Find in the chat (Ctrl+F): open, the current match.
    this.finding = false;
    this.findIdx = 0;
    this.findBox = InputState.new({ placeholder: WORDS.find });
    this.findBox.on("focus", () => { this.findFocused = true; });
    this.findBox.on("blur", () => { this.findFocused = false; });
    this.twice = new Twice();
    this.findBox.on("change", (_e, cx) => { this.findIdx = 0; this.findJump = true; cx.notify(); });
    // "Show thinking" is gone: so is its stored setting.
    if (shared("chat.showThinking") != null) cx.timer.after(0, () => setShared("chat.showThinking", null));
    this.uses = {};
    // Settings › Agents › Suggest my next message, as the web app reads it (Everywhere's): off shows none.
    const readSuggest = (cx) => !this.asleep && go(cx, async (cx) => {
      let on = true;
      try { on = JSON.parse(await readTextFile((await dirsReady()).settings))?.everywhere?.agents?.suggestions !== false; } catch {}
      if (on !== (this.suggestOn !== false)) { this.suggestOn = on; cx.notify(); }
    });
    readSuggest(cx);
    every(cx, 10_000, readSuggest);
    cx.spawn(async (cx) => {
      try { this.uses = JSON.parse(await fs.readFile(`${appHome()}/data/chat-emoji-uses.json`, "utf8")) ?? {}; } catch {}
      cx.notify();
    });
    this.viewAsked = new Set();
    this.callReqAt = shared("chat.callreq")?.at ?? null;
    this.restartReqAt = shared("chat.restartreq")?.at ?? null;
    this.reactReqAt = shared("chat.reactreq")?.at ?? null;
    this.sendReqAt = shared("chat.sendreq")?.at ?? null;
    this.startReqAt = shared("chat.startreq")?.at ?? null;
    // The working line's clock, once a second while the agent works; the rows over the box (its
    // subagents, its background shells) count seconds for their first minute, then minutes.
    let ticks = 0;
    every(cx, 1000, (cx) => {
      this.forgetHidden();
      if (this.call || this.asleep) return;
      ticks++;
      const rows = [...this.helpers(), ...this.jobs()];
      if (this.status() === "working" || rows.some((r) => Date.now() - (r.at ?? 0) < 61000) || (rows.length && ticks % 30 === 0)) cx.notify();
    });
    // An Assistant's chat keeps its tasks current for their news lines (newsLines()): herdr-task's own
    // statuses, the same as the Tasks panel's and the news it sends. All chats share one read per machine
    // (list-all.js), which answers from memory until it is 7.5 s old.
    // Neither can stick (once.js): a read that hangs or is cut off no longer stops the next.
    const tasksOnce = new Once(90000), workersOnce = new Once(2 * 60000);
    every(cx, 500, (cx) => {
      if (this.asleep || !this.assistant()) return;
      const n = tasksOnce.take();
      if (!n) return;
      return go(cx, async (cx) => {
        let changed = false;
        try { changed = await this.loadSpaceTasks(); } finally { tasksOnce.done(n); }
        if (changed) cx.notify();
      });
    });
    // ... and its workers' start screens and lost sessions, as their own chats would (those are
    // seldom open): only workers that look starting, or that ended at a shell after a resume.
    every(cx, 2500, (cx) => {
      if (this.asleep || !this.assistant()) return;
      const by = this.workerTasks();
      const look = terminals().filter((k) => by.has(k.address) && (starting(k) || openCard(k.address) || this.lostCandidate(k)));
      if (!look.length) return;
      const n = workersOnce.take();
      if (!n) return;
      return go(cx, async (cx) => {
        try {
          for (const k of look) {
            if (this.lostCandidate(k)) await this.checkLost(k.address, cx);
            else await this.screens.tick(k.address, k);
            if (!workersOnce.keep(n)) return; // given up on: a later look has them
          }
        } finally { workersOnce.done(n); }
        cx.notify();
      });
    });
    // In a call the box is the call: this handle takes its keys (M mutes).
    this.callFocus = cx.focus_handle();
    // Drafts and dictation belong to the agent's first address (its origin), so they survive
    // Chat ⇄ Terminal, restarts from here, and app restarts.
    const labels = terminals().find((x) => x.address === this.addr)?.labels ?? {};
    this.originKey = labels["herdr.chat.origin"] || (this.slot ? `slot:${this.slot}` : null) || this.addr || "none";
    if (this.addr || this.role) this.joinTalk();
    if (labels["herdr.typing"]) this.typing ??= { addr: this.addr, at: Number(labels["herdr.typing"]) || 0 };
    this.dict = new Dictation(this.originKey);
    const chat = this;
    this.dictFlow = new DictationFlow({
      get dict() { return chat.dict; },
      record: (cx, langs) => chat.recordDictation(cx, langs),
      insert: (text, cx) => chat.insertDictated(text, cx),
      openSettings: () => openOverlay({ mod: "skepr-settings", kind: "dialog", frame: "none", width: 860, height: 0.92, props: { section: "dictation" } }),
    });
    if (addonOn("voice") || addonOn("calls")) warmAudio();
    if (addonOn("voice")) go(cx, async () => this.dictFlow.warm().catch(() => {}));
    if (!this.addr && this.role) this.phase = "fresh";
    if (this.phase === "fresh") this.loadChoice(cx);
    this.loadFirst(cx, labels);
    if (this.addr || this.role) cx.spawn(async (cx) => { await this.loadDraft(cx); attach.prune(); });
    if (this.addr) cx.spawn(async (cx) => this.follow(cx));
    // A Coordinator tab's chat that missed its agent (started, or Herdr restarted, before this
    // copy saw it) takes the slot's live agent as soon as one shows, instead of staying empty.
    if (this.slot && !this.thread) every(cx, 2000, (cx) => this.adoptSlot(cx));
    // a call still on from before this copy (the mod reloaded): carried on (SHEP-173)
    if (this.addr && !this.extra) cx.timer.after(7000, (cx) => { go(cx, async (cx) => this.adoptCall(cx)); });
    // The list drew nothing while it has rows (scrolled past its end, a height gone wrong):
    // forget the heights and go to the newest again. Checked rarely; redraws only then.
    every(cx, 1500, (cx) => {
      if (!this.blank) return;
      this.blank = false;
      this.heights.clear(); this.measuredAt.clear(); this.measureGen++;
      this.anchor = null; this.pinned = true; this.stick = true;
      cx.notify();
    });
    if (this.addr) cx.spawn(async (cx) => this.watchAsks(cx));
    // Keys (keys.json "mod:chat") and the header's buttons (pane-chat) for this chat.
    // At most 5 s per wait (one pending nextCommand), so a reload's old build ends at its next
    // cx use instead of staying in memory.
    cx.spawn(async (cx) => {
      let cmd = null, told = null;
      for (;;) {
        cmd ??= nextCommand();
        // another copy wrote the draft, or held or sent a message (tell())
        told ??= new Promise((done) => { this.onTold = () => done("told"); });
        const c = await first(cx, 5000, [cmd, told]);
        if (c === "told") { told = null; this.syncDraft(); cx.notify(); continue; }
        if (c === undefined) continue;
        cmd = null;
        // From the shell: data/chat-sendreq.json = { pane, text, files? }, then `herdr-app do
        // chat.send` (with fill: true, the words go into the box instead; with thread:
        // { terminal, task, title }, that worker's thread opens beside this chat).
        if (c === "send") {
          const f = `${appHome()}/data/chat-sendreq.json`;
          let req = null;
          try { req = JSON.parse(await fs.readFile(f, "utf8")); } catch {}
          // The Tasks panel's chat has no pane: it answers to its layout block's id, and
          // { peek: true } opens its worker's terminal.
          const me = this.inner ? THREAD : this.myPane();
          if (req?.pane && req.pane === me && req.peek) {
            await fs.unlink(f).catch(() => {});
            this.toTerminal();
          } else if (req?.pane && req.pane === me && req.secret) {
            // { secret: true }: the keyboard goes to the first secret card's masked box.
            await fs.unlink(f).catch(() => {});
            // Taken in render, once the card's box is there (secret-card.js focus()).
            this.focusSecret = Date.now();
            cx.notify();
          } else if (req?.pane && req.pane === me && req.thread?.terminal) {
            await fs.unlink(f).catch(() => {});
            this.openThread(req.thread);
          } else if (req?.pane && req.pane === me && req.fill) {
            await fs.unlink(f).catch(() => {});
            const v = String(req.text ?? "");
            this.box.set_value(v);
            this.box.set_selected_range({ start: v.length, end: v.length });
            this.takeBox(cx);
            cx.notify();
          } else if (req?.pane && req.pane === me && String(req.text ?? "").trim()) {
            // whoever removes the file sends it: another window's copy of this chat reads it too
            if (!(await fs.unlink(f).then(() => true, () => false))) continue;
            // files: paths to go with it, as a drop gives them.
            const files = attach.paths(Array.isArray(req.files) ? req.files.map(String) : []);
            this.deliver({ id: newId("m"), text: String(req.text).trim(), files, quote: null }, cx);
            this.pinned = true;
            this.stick = true;
            cx.notify();
          }
          continue;
        }
        // pane.go landed on this copy (mod.json "focusable"): the Tasks panel's chat takes the keyboard into its box;
        // a pane copy already does on focus (draw()), so again is harmless.
        if (c === "focus") { this.takeBox(cx); cx.notify(); continue; }
        if (focused()?.pane !== this.myPane()) continue;
        // Dictation or Voice calls off: their keys do nothing (toggleCall asks too).
        if (c === "dictate" && addonOn("voice")) this.toggleDictation(cx);
        if (c === "call") this.toggleCall(cx);
        if (c === "mute") this.callMute(cx);
        if (c === "find") this.openFind(cx);
        cx.notify();
      }
    });
  }

  // Forget what was read: another log file, or this one replaced.
  reset() {
    this.records = [];
    this.start = null;
    this.end = 0;
    this.conv = null;
    // (message ids are the log's offsets: another log's may repeat them)
    this.linksSeen = new Map();
    this.unread = new Map();
    // The helpers its files name (core/chat-log.js HELPERS), and when they were last looked at.
    this.helperList = [];
    this.helpersAt = 0;
    // What the agent left running in the background (core/bg-jobs.js), the row opened, and the
    // last lines each printed (job id -> text, while open), the ones being stopped.
    this.bgJobs = new BgJobs();
    this.jobOpen = null;
    this.jobOut = new Map();
    this.jobStopping = new Set();
    this.anchor = null;
    this.loadingEarlier = false;
    // What the log's folder watch said since the last read (core/chat-poll.js changes()), and when that was.
    this.wrote = false;
    this.newLog = false;
    this.readAt = 0;
    this.readSig = null;
    this.seenLogs = new Set();
    // The other live tab that writes this conversation too (core/chat-twin.js), when this one came second.
    this.twin = null;
    this.twinAt = 0;
    this.twinKey = null;
  }

  // Closing (back to the terminal, or the pane goes): its flag goes, and a Codex agent's waiting
  // asks are released (Codex waits on the hook), so it asks in its terminal instead (not one only the person decides: codex-review.py). Claude's stay
  // on the web's cards: its terminal shows its own prompt meanwhile. A call or a recording ends with it; words already
  // being written down go into this chat's draft (keepDictated()).
  // A task's chat in its dialog is made again for every look at it (another tab, the dialog closed): that only detaches
  // it, as closing one more tab of a chat (copy) does. A Codex agent's ask stays waiting (Waits on you, or another copy,
  // answers it). Held messages (Ctrl+Enter) go out from any other copy; with none left they wait, and it says so.
  async close(cx) {
    if (this.host) return this.host.close(cx);
    this.closed = true;
    for (const wake of [...(this.naps ?? [])]) wake();
    this.watching?.next.cancel?.();
    this.watching = null;
    const last = !this.peers().length;
    const keeping = this.keepDictated();
    await this.leaveTalk().catch(() => {});
    if ((this.detaches || this.extra) && this.addr && last) {
      const n = this.queue.length, again = this.extra ? "this chat" : "this task's chat";
      if (n) toast({ title: n === 1 ? "1 held message is waiting" : `${n} held messages are waiting`, body: `Sent once ${again} is open again.` });
      if (this.switchWait) toast({ title: "A model switch is waiting", body: `Made once ${again} is open again.` });
    }
    // One of them has what this one did while it hid: the alerts, the sending.
    for (const c of this.peers()) c.wakeUp();
    this.box.release();
    this.findBox.release();
    this.scroll.release();
    if (!keeping) this.dict.cancel();
    if (this.call) await this.hangup();
    if (!this.addr || this.machine) return;
    // Another chat here still shows this agent: its flag stays. Its questions go back to the terminal only when the
    // chat that has the agent's own place closes, or the last one of a thread.
    const others = this.drafts.chats().filter((c) => c !== this && !c.closed && c.addr === this.addr);
    const own = !this.detaches && !this.extra && !(this.thread ? others.length : others.some((c) => !c.extra && !c.thread));
    if (!others.length) openFlags.drop(this.addr);
    const flag = others.length ? "" : 'rm -f "$1/open/$2"; ';
    if (!own) return void (flag && await exec("sh", ["-c", flag + "true", "x", this.askDir, this.addr]));
    await exec("sh", ["-c", flag + 'for f in "$1/req/$2".*.json; do [ -f "$f" ] && grep -q \'"turn_id"\' "$f" && ! grep -q \'"skepr_person":\' "$f" && : > "$1/ans/${f##*/}"; done; true', "x", this.askDir, this.addr]);
  }

  // ---- one draft for every copy (one-draft.js) ----------------------------------------------

  // This window's drafts: every chat here shares them.
  get drafts() { return this.ownDrafts ?? talks; }
  set drafts(v) { this.ownDrafts = v; }

  // What waits to be sent, a switch being typed and the "unsent words" label are the conversation's, not this copy's.
  get queue() { return this.talk ? this.talk.messages : this.alone?.queue ?? []; }
  set queue(v) { (this.alone ??= {}).queue = v; }
  get switchWait() { return this.talk ? this.talk.wait?.switch ?? null : this.alone?.switchWait ?? null; }
  set switchWait(v) { (this.alone ??= {}).switchWait = v; }
  get switching() { return (this.talk ?? this.alone)?.switching ?? null; }
  set switching(v) { Object.assign(this.talk ?? (this.alone ??= {}), { switching: v, switcher: v ? this : null }); }
  get typing() { return (this.talk ?? this.alone)?.typing ?? null; }
  set typing(v) { (this.talk ?? (this.alone ??= {})).typing = v; }

  joinTalk() {
    this.talk = this.drafts.join(safe(this.originKey), this);
    this.had = { rev: -1, draft: EMPTY };
  }

  // The other open chats of this conversation, here.
  peers() { return [...(this.talk?.copies ?? [])].filter((c) => c !== this && !c.closed); }

  // The one that speaks for the conversation (sounds, notices) and never rests: the agent's own chat, else the first copy.
  speaks() {
    const all = [...(this.talk?.copies ?? [])].filter((c) => !c.closed && !c.thread);
    return !all.length || (all.find((c) => !c.extra) ?? all[0]) === this;
  }

  draftNow() { return { text: this.box.value(), files: [...this.files], quote: this.quote }; }

  // What this box holds is the draft now, for every copy; joined with what another wrote since this one last looked.
  share() {
    const talk = this.talk;
    if (!talk) return;
    const was = talk.rev, behind = this.had.rev !== was;
    const d = talk.put(this.draftNow(), this.had);
    const picks = { picked: this.picked, pickedTasks: this.pickedTasks, pickedSessions: this.pickedSessions };
    talk.picks = behind && talk.picks ? Object.fromEntries(Object.entries(picks).map(([k, v]) => [k, [...new Set([...talk.picks[k], ...v])]])) : picks;
    this.adopt(d);
    if (talk.rev !== was) this.tell();
  }

  // The draft into this box, unless it is what the box holds.
  adopt(d) {
    this.had = { rev: this.talk.rev, draft: d };
    // before the box, whose "change" shares what this copy has
    this.files = [...d.files];
    this.quote = d.quote;
    Object.assign(this, this.talk.picks ?? {});
    if (this.box.value() !== d.text) {
      this.lastValue = d.text; // not a paste, however long
      this.box.set_value(d.text);
      this.box.set_selected_range({ start: d.text.length, end: d.text.length });
      this.recall = -1;
    }
  }

  // Words here that no copy has yet are shared; else this box takes what another wrote.
  syncDraft() {
    if (!this.talk || this.closed) return;
    if (!alike(this.draftNow(), this.had.draft)) this.share();
    else if (this.had.rev !== this.talk.rev) this.adopt(this.talk.now);
  }

  // The other copies look again: at once where one is drawn, a resting one when it comes on screen (draw()).
  tell() { for (const c of this.peers()) if (!c.asleep) c.onTold?.(); }

  // The files say what another window wrote, held or sent.
  reread(cx) {
    const talk = this.talk;
    if (!talk || talk.rereading) return;
    talk.rereading = true;
    cx.spawn(async (cx) => {
      try {
        const draft = await talk.read(), held = await talk.list();
        if (draft || held) { this.syncDraft(); this.tell(); cx.notify(); }
      } finally { talk.rereading = false; }
    });
  }

  async loadDraft(cx) {
    await this.talk?.load();
    this.syncDraft();
    this.tell();
    cx.notify();
  }

  saveSoon(cx) {
    this.share();
    this.saveAt = Date.now();
    cx.timer.after(400, (cx) => { if (Date.now() - this.saveAt >= 380) this.saveNow(cx); });
  }

  saveNow(cx) { if (this.talk && !this.closed) go(cx, async () => this.saveDraft()); }

  async saveDraft() {
    const talk = this.talk;
    if (!talk) return;
    this.share();
    this.markTyping(!!(talk.now.text.trim() || talk.now.files.length || talk.now.quote));
    if (await talk.save()) { this.syncDraft(); this.tell(); }
  }

  // Closing: the words of this box, and of every message that never reached the agent, stay in the draft.
  async leaveTalk() {
    const talk = this.talk;
    if (!talk) return;
    this.share();
    for (const p of this.pending) if (!p.typed) p.gone = true; // not begun: deliver() stops there
    for (const p of this.pending) {
      if (!p.msg || p.delivered || p.msg.stuck || (p.typed && !p.failed)) continue;
      if (talk.isOut(p.msg) && !p.failed) talk.hold(p.msg);
      else { talk.back(p.msg); talk.sent(p.msg); }
    }
    this.finishLater(talk);
    if (talk.rev !== this.had.rev) this.tell();
    await talk.save();
    await talk.work;
    this.drafts.leave(talk, this);
  }

  // What this chat is typing into the terminal as it closes goes on without it: closing waits for none of it, and the other
  // copies send nothing in between. One that fails goes back to the draft by itself (deliver()). A limit, as nobody says
  // whether a closed chat's work always ends: by then, a message whose hc send never began is taken back, and never sent.
  finishLater(talk) {
    const typing = this.pending.filter((p) => p.typed && !p.delivered && !p.failed);
    if (typing.length) {
      talk.busy = (talk.busy ?? 0) + 1;
      Promise.race([Promise.all(typing.map((p) => p.typed)), exec("sleep", ["60"], { timeout: 70000 })]).catch(() => {}).then(async () => {
        talk.busy--;
        for (const p of typing) {
          if (p.begun || p.delivered || p.failed || p.msg.stuck) continue;
          p.gone = true;
          await this.backToDraft(p.msg);
          talk.sent(p.msg);
        }
        this.tellOpen(talk);
      });
    }
    if (talk.switcher !== this) return;
    // longer than the longest switch (core/live-switch.js: five steps of 8 s), and than exec's own 30 s
    const run = talk.switched, addr = this.addr;
    Promise.race([run, run && exec("sleep", ["60"], { timeout: 70000 })]).catch(() => {}).then(() => {
      if (talk.switched !== run || talk.switcher !== this) return;
      this.switching = null;
      hc(["label", addr, "herdr.switching="]).catch(() => {});
      this.tell();
    });
  }

  // Words that come back once this chat is closed: into the draft as it is open now, perhaps in a chat made since.
  async backToDraft(msg) {
    const key = this.talk?.key;
    if (!key) return;
    const talk = this.drafts.all.get(key) ?? this.talk;
    await talk.read(); // a draft nobody has open here may be old: what is written since stays
    talk.back(msg);
    await talk.save();
    const open = this.drafts.all.get(key);
    if (open && open !== talk) await open.read(); // opened meanwhile
    this.tellOpen(talk);
  }

  // The chats open on this draft now draw it again.
  tellOpen(talk) {
    for (const c of (this.drafts.all.get(talk.key) ?? talk).copies) if (!c.closed && !c.asleep) c.onTold?.();
  }

  // A chat that opened before Herdr listed its agent's labels took the address for the draft's name: the right one now.
  rekey(labels, cx) {
    const key = labels?.["herdr.chat.origin"];
    if (!key || !this.talk || key === this.originKey) return;
    const old = this.talk, mine = this.draftNow();
    this.drafts.leave(old, this);
    this.originKey = key;
    this.joinTalk();
    // only what was typed here since goes along
    if (alike(mine, old.disk)) { this.box.set_value(""); this.files = []; this.quote = null; }
    else this.had = { rev: -1, draft: old.disk };
    cx.spawn(async (cx) => this.loadDraft(cx));
  }

  // Held until the agent is free (or its card, its switch is done).
  hold(msg) {
    if (this.talk) this.talk.hold(msg); else this.queue.push(msg);
    this.tell();
  }

  // Take it, then act on it: whichever copy or window comes second does nothing.
  async taking(msg, act) {
    const talk = this.talk;
    if (!talk) { this.queue = this.queue.filter((m) => m !== msg); act(); return true; }
    talk.busy = (talk.busy ?? 0) + 1;
    try {
      const mine = await talk.take(msg);
      // closed while it was taken: for another copy, or the next one
      if (mine && this.closed) { talk.hold(msg); return false; }
      if (mine) act();
      return mine;
    } finally { talk.busy--; this.tell(); }
  }

  // Something of this conversation is on its way already, from any copy.
  sending() {
    const waits = (c) => c.pending?.some((p) => !p.failed && !p.late);
    const other = Number(terminals().find((x) => x.address === this.addr)?.labels?.["herdr.switching"]) || 0;
    return Boolean(this.talk?.busy || this.switching || waits(this) || this.peers().some((c) => waits(c) || c.swapping) || Math.abs(Date.now() - other) < 60000);
  }

  // While the box holds unsent words, its agent's terminal says so (herdr.typing=<ms>, again each
  // minute while they stay, removed once they're sent or cleared): Herdr's news and other
  // automatic messages wait for them (herdr-task's news.py, HERD-71).
  markTyping(on) {
    const addr = this.phase === "ended" ? null : this.addr, at = Date.now(), was = this.typing;
    if (on && addr && was?.addr === addr && at - was.at < 60000) return;
    if (!on && !was) return;
    this.typing = on && addr ? { addr, at } : null;
    if (was && was.addr && was.addr !== this.typing?.addr) hc(["label", was.addr, "herdr.typing="]).catch(() => {});
    if (this.typing) hc(["label", addr, `herdr.typing=${at}`]).catch(() => {});
  }

  // Files from a drop, a paste or the picker: macOS's fleeting TemporaryItems ones copied first (attach.keep, #1095).
  attachFiles(list, cx) {
    if (!list.some(attach.fleeting)) { this.addFiles(list); return; }
    go(cx, async (cx) => { this.addFiles(await attach.keep(list)); this.saveSoon(cx); cx.notify(); });
  }

  addFiles(list) {
    for (const f of list) if (!this.files.some((x) => x.path === f.path)) this.files.push(f);
    this.files = this.files.slice(0, 20);
  }

  // ---- Claude's permission asks -------------------------------------------------------------

  // The hook's flag: this chat is showing. Touched every few seconds; stale after 15. From the
  // moment the chat knows its agent (not only once its conversation shows): an agent started
  // from here may ask in its first seconds, and without the flag the hook leaves it to the CLI.
  // One touch serves every chat that shows (core/chat-poll.js): module memory is shared by all the chats here.
  async flag() {
    if (this.machine || !this.addr || this.phase === "ended" || (this.extra && this.ended)) return;
    const all = openFlags.take(this.addr);
    if (!all) return;
    const r = await exec("sh", ["-c", 'd=$1; shift; mkdir -p "$d/open" "$d/req" "$d/ans" && for t; do touch "$d/open/$t"; done', "x", this.askDir, ...all]).catch(() => null);
    if (r?.code !== 0) openFlags.failed(all);
  }

  // One loop per chat, whichever agent it shows now: this machine's asks are watched in its
  // folder, another machine's (SHEP-139: a task worker there) read over herdr-core's link.
  async watchAsks(cx) {
    this.asksOnce ??= new Once(0); // every read gets a number: a later one's answer stays
    if (this.askLoop) return;
    this.askLoop = true;
    await exec("sh", ["-c", 'mkdir -p "$1/open" "$1/req" "$1/ans"', "x", this.askDir]).catch(() => {});
    for (;;) {
      await this.rest(cx);
      if (!this.addr || (this.extra && this.ended)) { await cx.sleep(3000); continue; }
      if (this.machine) {
        await within(cx, ASKS_LIMIT, this.readRemoteAsks(cx).catch(() => {}));
        await cx.sleep(3000);
        continue;
      }
      // Not waited for past a while: a read that hangs or is cut off (once.js) mustn't end this loop.
      await within(cx, ASKS_LIMIT, this.readAsks(cx).catch(() => {}));
      // One watch at a time, as for the log.
      this.askWatch ??= watchFolder(`${this.askDir}/req`).finally(() => { this.askWatch = null; });
      await within(cx, 5000, this.askWatch);
    }
  }

  // Another machine's agent (SHEP-139): its requests there that still wait (their hook alive),
  // and how each card shown here ended, in one call (as the service's poll, service/asks.ts).
  // Ids stay that machine's own (<terminal>.<time>.<pid>); its replies go back the same way.
  async readRemoteAsks(cx) {
    const machine = this.machine, local = this.addr.slice(machine.length + 1);
    const n = this.asksOnce?.take();
    const r = await exec("hc", ["exec", "--on", machine, "sh", "-c", REMOTE_LIST, "x", local, ...this.asks.map((a) => a.id)]);
    if (r.code !== 0 || this.machine !== machine || !this.newestAsks(n)) return;
    const reqs = new Map(), ends = new Map();
    for (const line of String(r.stdout ?? "").split("\n")) {
      const [kind, id, ...rest] = line.split("\t");
      if (!id || !/^[\w.-]+$/.test(id)) continue;
      if (kind === "req") reqs.set(id, rest.join("\t"));
      else if (kind === "end" && rest.join("\t").trim()) ends.set(id, rest.join("\t").trim());
    }
    const kept = this.asks.filter((a) => reqs.has(a.id));
    for (const a of this.asks.filter((a) => !reqs.has(a.id))) this.askEnded(a, ends.get(a.id) || "No longer waiting");
    let added = false;
    for (const [id, text] of reqs) {
      if (kept.some((a) => a.id === id)) continue;
      let req = null;
      try { req = JSON.parse(text); } catch {}
      const w = req ? words(req) : { kind: "permission", title: "Claude asks for something the chat can't read", detail: "", unread: true };
      kept.push({ id, req, words: w, machine });
      added = true;
    }
    if (added || kept.length !== this.asks.length) {
      this.asks = kept;
      this.cards.keep(kept.map((a) => a.id));
      if (added) this.askAlert();
      cx.notify();
    }
  }

  newestAsks(n) { return this.asksOnce?.fresh(n) ?? true; }

  async readAsks(cx) {
    const n = this.asksOnce?.take();
    // Each request is named <terminal>.<time>.<hook pid>: one whose hook was killed (Claude or
    // Codex stopped it) is gone, so drop its file.
    const r = await exec("sh", ["-c", 'cd "$1/req" 2>/dev/null || exit 0; for f in "$2".*.json; do [ -f "$f" ] || continue; p=${f%.json}; p=${p##*.}; if kill -0 "$p" 2>/dev/null; then echo "$f"; else rm -f "$f"; fi; done; true', "x", this.askDir, this.addr]);
    // A later read has listed them: this one's list is old, and would end asks it never saw.
    if (!this.newestAsks(n)) return;
    const ids = r.stdout.split("\n").filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
    const kept = this.asks.filter((a) => ids.includes(a.id));
    // Gone without an answer from here: the hook says how (data/chat-asks/end/<id>: answered
    // or declined in the terminal, the agent stopped), else Claude stopped waiting on it.
    for (const a of this.asks.filter((a) => !ids.includes(a.id))) {
      const how = (await readTextFile(`${this.askDir}/end/${a.id}`).catch(() => null))?.trim();
      if (!this.newestAsks(n)) return;
      this.askEnded(a, how || "No longer waiting");
    }
    let added = false;
    for (const id of ids) {
      if (kept.some((a) => a.id === id)) continue;
      const text = await readTextFile(`${this.askDir}/req/${id}.json`).catch(() => null);
      let req = null;
      try { req = JSON.parse(text ?? ""); } catch {}
      // Unreadable here: it can only be allowed in the terminal.
      const w = req ? words(req) : { kind: "permission", title: "Claude asks for something the chat can't read", detail: "", unread: true };
      kept.push({ id, req, words: w });
      added = true;
    }
    if (!this.newestAsks(n)) return;
    if (added || kept.length !== this.asks.length) {
      this.asks = kept;
      this.cards.keep(kept.map((a) => a.id));
      if (added) this.askAlert();
      cx.notify();
    }
  }

  // A new ask: the agent waits on the person, as when it's blocked.
  askAlert() {
    // A thread's worker alerts from its own tab's chat or the Inbox, not twice.
    if (this.thread || !this.speaks()) return;
    const mine = this.place();
    const looking = this.lookedAt();
    const k = terminals().find((x) => x.address === this.addr);
    if (assistant(k) && !notifies(k, "need")) return;
    if (settings()?.sounds?.enabled !== false) playSound("blocked");
    if (looking) return;
    const tab = mine && panes().find((p) => p.pane === mine)?.tab;
    toast({ title: `${toastWho(k)} · Needs you`, body: this.asks[0]?.words.title ?? "", level: "alert",
      action: this.noticeAction(tab) });
  }

  // An ask closed: its quiet line. Questions have theirs from the log already (log.js "ask").
  askEnded(ask, how) {
    this.loadAskEnds();
    if (ask.words.kind === "questions" || this.askEnds.some((e) => e.id === ask.id)) return;
    this.askEnds = [...this.askEnds, { id: ask.id, title: ask.words.title, how, at: askAt(ask.id) }].slice(-20);
    try { localStorage.setItem(`askends:${this.addr}`, JSON.stringify(this.askEnds)); } catch {}
  }

  // This agent's closed asks, from before a reload.
  loadAskEnds() {
    if (this.askEndsOf === this.addr) return;
    this.askEndsOf = this.addr;
    try { this.askEnds = JSON.parse(localStorage.getItem(`askends:${this.addr}`) ?? "[]") ?? []; } catch { this.askEnds = []; }
  }

  // The card's answer goes to the waiting hook; it prints it as Claude's decision.
  reply(ask, text, cx) {
    this.asks = this.asks.filter((a) => a !== ask);
    const how = howAnswered(ask, text, "in the chat");
    if (how) this.askEnded(ask, how);
    cx.notify();
    // A task worker's ask may show in its Assistant's chat too: that copy reads how it went.
    const where = howAnswered(ask, text, this.thread || this.t?.labels?.["herdr.task"] ? "in the task's chat" : "in its chat");
    cx.spawn(async () => ask.machine ? answerRemote(ask.machine, ask.id, text, where) : answerAsk(this.askDir, ask.id, text, where));
  }

  // ---- a task worker's asks (an Assistant's chat) ---------------------------------------------
  // The person's decision (DECISIONS, Tasks: "Answer from the Assistant's chat"): while a task's
  // worker asks (a permission, questions, a plan), its own card shows in the Assistant's chat
  // too, answerable there. The card sits in the timeline just under the task's needs-you line
  // (timelineCards()), headed by its task. One card per task (its oldest ask).
  // The Tasks panel's engine (inbox.js, run by the tab bar) keeps the hook asking for every
  // worker not on screen and lists the waiting requests: shared "inbox.asks" = [{ id, terminal }].
  // The answer goes as the worker's own chat sends it (answerAsk()); every copy then closes
  // with a quiet line saying how. Typing in the box still goes to the Assistant only.

  // This space's tasks by their agents' addresses.
  workerTasks() {
    const space = this.assistant(), out = new Map();
    if (!space || this.machine) return out;
    for (const x of this.spaceTasks ?? []) {
      if ((x.space ?? x.queue?.space) !== space || !x.ref) continue;
      for (const a of x.live ?? []) if (a.address && !out.has(a.address)) out.set(a.address, x);
    }
    return out;
  }

  // The worker asks to show now, one per task, in its rows' order. From render: a request not
  // read yet is read right after; one gone without an answer from here gets its quiet line.
  workerAsks(cx) {
    const by = this.workerTasks();
    const listed = (shared("inbox.asks") ?? []).filter((a) => by.has(a.terminal));
    const ids = new Set(listed.map((a) => a.id));
    for (const id of [...this.answeredAsks]) if (!ids.has(id)) this.answeredAsks.delete(id);
    const gone = [...this.shownAsks.values()].filter((a) => !ids.has(a.id));
    const unread = listed.filter((a) => !this.shownAsks.has(a.id) && !this.readingAsks.has(a.id));
    if (gone.length || unread.length) {
      for (const a of gone) this.shownAsks.delete(a.id);
      for (const a of unread) this.readingAsks.add(a.id);
      this.workerCards.keep([...this.shownAsks.keys(), ...unread.map((a) => a.id)]);
      cx.timer.after(0, (cx) => go(cx, async (cx) => {
        for (const a of gone) {
          if (a.answered) continue;
          const how = (await readTextFile(`${this.askDir}/end/${a.id}`).catch(() => null))?.trim();
          this.workerAskEnded(a, how || "No longer waiting");
        }
        for (const a of unread) {
          const x = by.get(a.terminal);
          let req = null;
          try { req = JSON.parse((await readTextFile(`${this.askDir}/req/${a.id}.json`).catch(() => null)) ?? ""); } catch {}
          const w = req ? words(req) : { kind: "permission", title: "Claude asks for something the chat can't read", detail: "", unread: true };
          this.readingAsks.delete(a.id);
          if ((shared("inbox.asks") ?? []).some((b) => b.id === a.id)) this.shownAsks.set(a.id, { id: a.id, terminal: a.terminal, req, words: w, ref: x.ref, title: x.title, at: Date.now() });
        }
        cx.notify();
      }));
    }
    const order = this.taskOrder ?? [];
    const rank = (a) => { const i = order.indexOf(a.ref); return i < 0 ? order.length : i; };
    const out = [];
    for (const a of [...this.shownAsks.values()].sort((a, b) => rank(a) - rank(b) || (a.id < b.id ? -1 : 1))) {
      if (!this.answeredAsks.has(a.id) && !out.some((b) => b.ref === a.ref)) out.push(a);
    }
    // A worker asking for a secret (secret-card.js): its masked card too, when it asks nothing else.
    for (const [address, x] of by) {
      for (const s of this.secretCards.items(address)) {
        if (!out.some((b) => b.ref === x.ref)) out.push({ id: `secret:${address}:${s.name}`, terminal: address, ref: x.ref, title: x.title, words: { kind: "secret", title: `Secret: ${s.name}` }, secret: s });
      }
    }
    return out;
  }

  // Answered on its card here: the same delivery as the worker's own chat (answerAsk()).
  replyWorker(ask, text, cx) {
    this.answeredAsks.add(ask.id);
    ask.answered = true;
    const how = howAnswered(ask, text, "here");
    if (how) {
      // Questions say what was answered (the worker's log isn't in this chat).
      let picked = "";
      try { picked = Object.values(JSON.parse(text).hookSpecificOutput?.decision?.updatedInput?.answers ?? {}).join("; "); } catch {}
      this.workerAskEnded(ask, picked ? `${how}: ${picked}` : how);
    }
    cx.notify();
    cx.spawn(async () => answerAsk(this.askDir, ask.id, text, howAnswered(ask, text, "in the Assistant's chat")));
  }

  // A worker's ask closed: its quiet line here, with its task.
  workerAskEnded(ask, how) {
    this.loadAskEnds();
    if (this.askEnds.some((e) => e.id === ask.id)) return;
    this.askEnds = [...this.askEnds, { id: ask.id, title: `${ask.ref} · ${ask.words.title}`, how, at: this.afterNews(ask.ref, askAt(ask.id)) }].slice(-20);
    try { localStorage.setItem(`askends:${this.addr}`, JSON.stringify(this.askEnds)); } catch {}
  }

  // A secret ask kept or declined on its card here: its quiet line, at the card's moment.
  secretEnded(ask, how) {
    this.loadAskEnds();
    const id = `secret:${ask.address}:${ask.name}:${Date.now()}`;
    const ref = this.workerTasks().get(ask.address)?.ref;
    const at = ref ? this.afterNews(ref, this.seenAt(`s:${ask.address}|${ask.name}`)) : this.seenAt(`s:${ask.address}|${ask.name}`);
    this.askEnds = [...this.askEnds, { id, title: `${ref ? `${ref} · ` : ""}Secret: ${ask.name}`, how, at }].slice(-20);
    try { localStorage.setItem(`askends:${this.addr}`, JSON.stringify(this.askEnds)); } catch {}
  }

  // When a chat first saw something with no time of its own (a secret ask): shared by every
  // chat (shared "chat.cardseen"), so a task's chat opened later puts its card where it
  // appeared too. New ones go out after this render (render()).
  seenAt(key) {
    const known = shared("chat.cardseen")?.[key] ?? this.seenNew?.[key];
    if (known) return known;
    this.seenNew = { ...(this.seenNew ?? {}), [key]: Date.now() };
    return this.seenNew[key];
  }

  // A worker's card in the Assistant's chat goes just under its task's needs-you line (the news
  // can come a little after the ask): the moment of that line, when there is one near `at`.
  afterNews(ref, at) {
    const near = (this.needsAt?.get(ref) ?? []).filter((n) => n >= at - 300000 && n <= at + 1800000);
    return near.length ? Math.max(at, Math.max(...near) + 1) : at;
  }

  // A card that went (answered here or elsewhere) hands its keys to no other card: back to the message box.
  dropKeyed(cx) {
    for (const [c, live] of [[this.cards, this.asks], [this.workerCards, this.wasks ?? []], [this.codexCards, this.codexAsk ? [this.codexAsk] : []]]) {
      if (!c.keyed || live.some((a) => a.id === c.keyed.id)) continue;
      c.keyed = null;
      if (c.focus.is_focused?.()) this.takeBox(cx);
    }
  }

  // A press elsewhere in the conversation: a card that held the keyboard lets it go, and the message box has it again a moment
  // later (refocus()). Not a box being typed in (Other…).
  leaveCard() {
    for (const c of [this.cards, this.workerCards, this.codexCards]) if (c?.keyed && c.focus?.is_focused?.()) c.keyed = null;
  }

  // The cards waiting in this chat, each with its moment: this agent's own (an ask, a secret,
  // its start screen) and, in an Assistant's chat, its tasks' workers'. Each:
  // { id, at, strips, owner (its AskCards, for keys), ask, question (a questions card) }.
  timelineCards() {
    const out = [];
    for (const a of this.asks) out.push({ id: `card:${a.id}`, at: askAt(a.id), strips: this.cards.strips(a, { who: this.cli(), source: {} }), owner: this.cards, ask: a, question: a.words.kind === "questions" });
    const cq = this.codexCard();
    if (cq) out.push({ id: `card:${cq.id}`, at: cq.at, strips: this.codexCards.strips(cq, { who: "Codex", source: {} }), owner: this.codexCards, ask: cq, question: true });
    for (const a of this.sasks ?? []) {
      if (!a.kept) out.push({ id: `card:s:${a.name}`, at: this.seenAt(`s:${a.address}|${a.name}`), strips: this.secretCards.strips(a, { who: this.cli() }) });
    }
    const own = this.addr && openCard(this.addr);
    if (own) out.push({ id: `card:${own.id}`, at: own.opened, strips: screenStrips(own, { who: this.cli(),
      busy: this.pressUnder(own.id), error: this.screenErr.get(own.id),
      press: (i, cx) => this.pressScreen(own, i, cx), toTerminal: () => this.toTerminal() }) });
    // A worker's: headed by its task, with its chat a quiet link at the right.
    const open = (id, ref, title, terminal) => [linkCtl(`wask-open-${id}`, "Open chat", () => openTaskThread(terminal, ref, title))];
    for (const a of this.wasks ?? []) {
      if (a.secret) {
        if (!a.secret.kept) out.push({ id: `card:${a.id}`, at: this.afterNews(a.ref, this.seenAt(`s:${a.secret.address}|${a.secret.name}`)),
          strips: this.secretCards.strips(a.secret, { who: a.ref, links: open(a.id, a.ref, a.title, a.terminal) }) });
      } else out.push({ id: `card:${a.id}`, at: this.afterNews(a.ref, askAt(a.id)), owner: this.workerCards, ask: a,
        strips: this.workerCards.strips(a, { who: a.ref, source: { terminal: a.terminal }, links: open(a.id, a.ref, a.title, a.terminal), terminal: false, chatHint: "Or write to it in its own chat." }) });
    }
    for (const [addr, x] of this.workerTasks()) {
      // Its secret asks' moments, noted even while a question of its hides them (seenAt()).
      for (const s of this.secretCards.items(addr)) if (!s.kept) this.seenAt(`s:${s.address}|${s.name}`);
      const card = openCard(addr);
      if (card) out.push({ id: `card:${card.id}`, at: this.afterNews(x.ref, card.opened), strips: screenStrips(card, { who: x.ref, links: open(card.id, x.ref, x.title, addr),
        busy: this.pressUnder(card.id), error: this.screenErr.get(card.id), press: (i, cx) => this.pressScreen(card, i, cx) }) });
    }
    return out;
  }

  // Accept on a Ready task's news line: the Tasks panel's command (herdr-task accept: merges
  // first when there's something to merge, else done).
  acceptTask(x, _cx) {
    // Accept shows what you approve first: the Accept card (mods/accept-card) runs herdr-task
    // accept from its own Accept; this row reads the change on its timer.
    openOverlay({ mod: "accept-card", kind: "dialog", modal: true, width: 640, height: 640,
      props: { ref: x.ref, folder: x.folder, machine: this.machine ?? null, title: x.title } });
  }


  // The agent's status. Parked behind this chat it isn't in agents(); the core's word then.
  status() {
    const a = agents().find((x) => x.address === this.addr);
    if (a) return a.status;
    const k = terminals().find((x) => x.address === this.addr);
    return ["working", "blocked", "done", "idle"].includes(k?.status) ? k.status : null;
  }

  // This chat's agent: hc get's record (locate()) with the live status and turn.
  ownTerminal() {
    const live = terminals().find((x) => x.address === this.addr);
    if (!this.t || this.t.address !== this.addr) return live ?? null;
    return live ? { ...this.t, status: live.status, turn: live.turn, state: live.state } : this.t;
  }

  log(args) {
    return exec("sh", ["-c", LOG, "log", ...args], { on: this.machine });
  }

  // ---- start screens and lost sessions ------------------------------------------------------

  // A new start-screen card: the agent waits on the person, as when it asks. A task's worker
  // alerts from its Assistant's chat (which put the card up), named by its task.
  screenAlert(card) {
    const k = terminals().find((x) => x.address === card.addr);
    const task = this.workerTasks().get(card.addr);
    if (!this.thread && !this.speaks()) return;
    if (card.addr === this.addr && assistant(k) && !notifies(k, "need")) return;
    if (settings()?.sounds?.enabled !== false) playSound("blocked");
    const mine = this.place();
    if (this.lookedAt()) return;
    const tab = mine && panes().find((p) => p.pane === mine)?.tab;
    toast({ title: `${task?.ref ?? toastWho(k)} · Needs you`, body: `${card.cli} is waiting on its start screen.`, level: "alert",
      action: this.noticeAction(tab) });
  }

  // A press on a start screen's choice (its card here or in the Assistant's chat).
  // Codex's open question (its log's ask with its questions) while it waits on its screen, as
  // an AskUserQuestion request for the question card; the same object while it stays open, so
  // the card keeps its picks.
  codexCard() {
    if (this.kind !== "codex" || this.status() !== "blocked") return null;
    const x = [...(this.conv?.items ?? [])].reverse().find((i) => i.kind === "ask");
    if (!x || x.closed || !x.questions?.length) return null;
    if (this.codexAsk?.item === x) return this.codexAsk;
    const req = { tool_name: "AskUserQuestion", tool_input: { questions: x.questions.map((q) => ({ question: q.text, header: q.header, multiSelect: false, options: q.choices })) } };
    this.codexAsk = { id: `cq-${x.id}`, at: x.at ?? Date.now(), item: x, req, words: words(req) };
    return this.codexAsk;
  }

  // The card's answer (as a hook's would be: core/asks.js answers() or a refusal) pressed on
  // Codex's screen, only while it shows these questions: picks and Other words (codexSteps),
  // Dismiss and "Chat about this" are Esc, "Answer in terminal" presses nothing.
  answerCodex(ask, text, cx) {
    let d = null;
    try { d = JSON.parse(text).hookSpecificOutput?.decision; } catch {}
    if (!d) return;
    const qs = ask.item.questions, map = d.updatedInput?.answers;
    cx.spawn(async (cx) => {
      const screen = (await hc(["read", this.addr]).catch(() => null))?.stdout ?? "";
      if (!codexOnScreen(screen, qs)) { toast({ title: "Codex", body: "Its screen shows something else now: answer it in the terminal.", level: "alert" }); return; }
      const steps = map ? codexSteps(qs, qs.map((q) => map[q.text] ?? "")) : [{ keys: ["esc"] }];
      for (const st of steps ?? []) {
        if (st.paste !== undefined) await hc(["send", "--force", this.addr, st.paste]).catch(() => null);
        else await hc(["keys", this.addr, ...st.keys]).catch(() => null);
        await cx.sleep(150);
      }
      cx.notify();
    });
  }

  pressUnder(id) { return Math.abs(Date.now() - (this.screenBusy.get(id) ?? -Infinity)) < 60000; }

  pressScreen(card, i, cx) {
    // (a press that hasn't ended in a minute is hung or cut off: the choices take a press again)
    if (this.pressUnder(card.id)) return;
    this.screenBusy.set(card.id, Date.now());
    this.screenErr.delete(card.id);
    cx.notify();
    cx.spawn(async (cx) => {
      const err = await this.screens.press(card, i).catch((e) => errorText(e));
      this.screenBusy.delete(card.id);
      if (err) this.screenErr.set(card.id, err);
      cx.notify();
    });
  }

  // A worker that may have ended at its shell after a resume (its CLI no longer runs there):
  // looked at once.
  lostCandidate(k) {
    return Boolean(k) && k.state === "live" && !cliOf(k) && !k.status && !this.lostTried.has(k.address);
  }

  // Did the agent at `addr` stop because the session it resumed is gone ("No conversation
  // found")? Then a new one starts by itself. Looked at once per agent.
  async checkLost(addr, cx, t = null) {
    if (this.lostTried.has(addr)) return false;
    this.lostTried.add(addr);
    if (!t) { try { t = JSON.parse((await hc(["get", addr, "--json"])).stdout || "null"); } catch {} }
    const kind = cliOf({ agent: (t?.argv ?? []).map((a) => String(a).split("/").pop()).find((a) => /^(claude|codex)$/.test(a)) });
    const fresh = kind ? agent.freshArgv(kind, t?.argv) : null;
    if (!fresh) return false;
    if (t.state !== "live" && (t.exit_code ?? 1) === 0) return false;
    const screen = (await hc(["read", addr, "--lines", "40"]).catch(() => null))?.stdout ?? "";
    if (!LOST.test(screen.split("\n").slice(-30).join("\n"))) return false;
    // One start for it, whichever chat saw it first (its own, its Assistant's): shared "chat.lost"
    // = { [address]: when }.
    const lost = shared("chat.lost") ?? {};
    if (Date.now() - (lost[addr] ?? 0) < 120000) return true;
    setShared("chat.lost", { ...Object.fromEntries(Object.entries(lost).filter(([, at]) => Date.now() - at < 120000)), [addr]: Date.now() });
    await this.lostSession(t, kind, fresh, cx);
    return true;
  }

  // As Skepr: the session is gone, so a new one starts in the same chat with a short
  // handover, and the chat says so in one quiet line (brief()). The agent still at its shell
  // (a task's worker) gets the new agent typed into that shell: the same terminal, labels and
  // task. One whose terminal ended starts again the way the model picker restarts (agent.js).
  async lostSession(t, kind, fresh, cx) {
    // A task's worker: its task's id (herdr-task names its agents hat-4-fix-login).
    const named = /^([a-z][a-z0-9]*)-(\d+)(?:-|$)/.exec(t.name ?? "");
    const ref = this.workerTasks().get(t.address)?.ref ?? (t.labels?.["herdr.task"] && named ? `${named[1].toUpperCase()}-${named[2]}` : null);
    // An Assistant's role is in its first message (its template): it gets that again.
    const template = assistant(t) && !t.address.includes("/") ? await readTextFile(`${(await dirsReady()).templates}/assistant.md`).catch(() => null) : null;
    const msg = lostMessage({ ref, template });
    const mine = t.address === this.addr;
    if (mine) { this.note = { id: `note-${Date.now()}`, text: WORDS.sessionGone }; cx.notify(); }
    try {
      if (t.state === "live") {
        // hc send pastes the line into the shell and presses Enter.
        const r = await hc(["send", t.address, [...fresh, msg].map(shellWord).join(" ")]);
        if (r.code !== 0) throw new Error(refusal(r).message);
      } else {
        const pane = this.homePane();
        if (!mine || !pane) return;
        // herdr-task would resume the same gone session again: its task starts it anew.
        if (t.labels?.["herdr.task"]) throw new Error("ask the Assistant to resume its task.");
        this.swapping = true;
        const next = await agent.restart(t, { argv: [...fresh, msg], resume: true, base: fresh }, pane);
        this.follow_to(next);
      }
      if (mine) this.note = { id: `note-${Date.now()}`, text: sessionStarted };
    } catch (e) {
      if (mine) this.note = { id: `note-${Date.now()}`, text: sessionFailed(errorText(e)) };
    } finally {
      this.swapping = false;
    }
    if (mine) cx.timer.after(8000, (cx) => { this.note = null; cx.notify(); });
    cx.notify();
  }

  // ---- following the log --------------------------------------------------------------------

  // The agent's process and its log, again every few seconds: a /clear, a resume or a new
  // agent started in the same terminal writes another file.
  async locate(cx) {
    // Not while a copy restarts it: the old one's end is not the agent's.
    if (this.swapping || this.peers().some((c) => c.swapping)) return;
    if (this.extra && this.ended) { const next = this.nextAgent(); if (next) this.follow_to(next.address); return; }
    const r = await hc(["get", this.addr, "--json"]);
    let t = null;
    try { t = JSON.parse(r.stdout || "null"); } catch {}
    // Gone for good (removed after a restart from here), or unreachable for now (another
    // machine offline: try again later, don't call it ended).
    const gone = /not_found|no terminal/.test(`${r.stdout}\n${r.stderr}`);
    if (!gone && (!t || t.error)) return;
    if (gone || t?.state !== "live") {
      // Restarted from here (perhaps before Herdr restarted): the new agent carries the origin.
      const next = this.nextAgent();
      if (next) { this.follow_to(next.address); return; }
      // It ended because the session it resumed is gone: a new one starts by itself.
      if (!gone && t && !this.thread && !this.extra && await this.checkLost(this.addr, cx, t)) return;
      // A thread's worker that ended, or the agent of one more tab: its conversation stays to read, the box goes (composer()).
      if (this.thread || this.extra) {
        // Read once from its own log, when the list gave one (read-only, with Resume).
        const log = this.endedLog;
        this.endedLog = null;
        if (!this.path && log?.path && KINDS[log.kind]) { this.path = log.path; this.kind = KINDS[log.kind]; this.reset(); this.pinned = true; }
        else if (!this.conv && !this.path) this.set("ended", cx);
        if (!this.ended) { this.ended = true; cx.notify(); }
        return;
      }
      this.set("ended", cx);
      return;
    }
    // Parked behind this chat, the terminal lost core keep (terminal.park turns it off): turn it
    // back on, so the agent survives a lost core like any pane's terminal.
    // A thread only shows a task worker, which has no pane by design: its keep is Herdr's.
    this.rekey(t.labels, cx);
    if (!this.thread && !this.extra && t.keep === false && !t.labels?.["herdr.tab"] && !panes().some((p) => p.terminal === this.addr)) await hc(["keep", this.addr]);
    // The agent lost its link to this chat (herdr.chat) while it has no pane of its own: link it
    // again, or the header, the agents list and the sweep take it for an agent without a chat.
    // Only to the pane this chat last knew as its own, while that is still a chat pane. Never to a copy's: closing that
    // pane would end the agent.
    const pane = this.lastPane ?? (this.slot && this.slotRec()?.pane) ?? null;
    if (!this.thread && !this.extra && !this.inner && !this.swapping && !t.labels?.["herdr.chat"] && pane && !panes().some((p) => p.terminal === this.addr)
      && panes().some((p) => p.pane === pane && p.mod === "chat")) await hc(["label", this.addr, `herdr.chat=${chatLabel(pane)}`]);
    const kind = KINDS[t.status?.app] ?? KINDS[t.foreground?.name];
    // Its Codex quit and isn't back yet: codexHere() says each step over the chat.
    if (!kind && this.hereNow()?.step) return;
    // Back at its shell because the session it resumed is gone: a new agent starts there.
    if (!kind) { if (this.extra || !(await this.checkLost(this.addr, cx, t))) this.set("unsupported", cx); return; }
    this.t = t;
    this.loadFirst(cx, t.labels);
    this.argv = t.foreground?.argv ?? t.argv ?? null;
    const pid = t.foreground?.pid;
    if (!pid) { if (this.phase !== "ready") this.set("none", cx); return; }
    // What the agent's own settings say (model, effort, speed), once per process.
    if (this.dfltFor !== `${kind}|${pid}`) {
      this.dfltFor = `${kind}|${pid}`;
      go(cx, async (cx) => { this.dflt = await agent.defaults(kind, this.machine); cx.notify(); });
      go(cx, async (cx) => {
        // (a scan another chat began, closed since, never ends: past a minute it is made again)
        let cmds = null;
        while (!(cmds = await within(cx, 65000, slash.commands(kind, this.machine, t.foreground?.cwd ?? t.cwd), null)));
        this.cmds = cmds;
        cx.notify();
      });
      go(cx, async (cx) => { await this.loadTasks(); cx.notify(); });
      go(cx, async (cx) => { await this.loadReach(); cx.notify(); });
      if (this.assistant()) go(cx, async (cx) => { await this.loadSpaceTasks(); cx.notify(); });
    }
    const f = await exec("sh", ["-c", FIND, "chat", kind, String(pid)], { on: this.machine });
    let path = f.stdout.trim().split("\n").pop() ?? "";
    // Not in its session yet (no report, no turn): perhaps on its own start screen, which
    // shows as a card under an empty chat.
    if (!path && starting(t)) path = "pending";
    // Through its daemon there is no log to find (core/chat-log.js FIND): said so, also before it has said anything,
    // unless its start screen's card waits to be answered.
    if (path === "daemon" && cardsOf(this.addr).at(-1)?.state === "open") path = "pending";
    // Codex opens its log with its first message: past those screens and idle, with no message yet, it has none
    // (core/chat-reader.js, the web's: the same rule).
    if (!path && kind === "codex" && t.state === "live" && !(t.turn > 1) && t.status?.state !== "blocked") path = "pending";
    // no log of its own yet (a /clear, a new agent): whatever it shared before, it doesn't now
    if (!path || path === "pending" || path === "daemon") { if (this.twin) cx.notify(); this.twin = null; this.twinKey = null; }
    if (path === "pending") {
      // A Claude Code that hasn't written its first line yet has no file: an empty chat.
      if (this.phase === "finding" || this.phase === "daemon") { this.kind = kind; this.conv = new Conversation(kind); this.start = 0; this.set("ready", cx); }
      return;
    }
    // (also over a conversation already shown: it is an earlier agent's)
    if (path === "daemon") { if (this.phase !== "daemon") { this.path = null; this.reset(); this.set("daemon", cx); } return; }
    if (!path) { if (this.phase !== "ready") this.set("none", cx); return; }
    if (path !== this.path || kind !== this.kind) {
      this.path = path;
      this.kind = kind;
      this.reset();
      this.pinned = true;
    }
    if (kind === "claude") go(cx, async (cx) => this.lookTwin(cx, pid));
  }

  // Whether another live tab writes this agent's conversation too, looked at every few seconds (never in render).
  async lookTwin(cx, pid) {
    const addr = this.addr, key = `${addr}|${pid}|${this.path}`;
    if (this.twinKey === key && Date.now() - this.twinAt < TWIN_EVERY) return;
    this.twinKey = key;
    this.twinAt = Date.now();
    const r = await exec("sh", ["-c", TWIN, "twin", "claude", String(pid)], { on: this.machine });
    if (r.code !== 0 || this.twinKey !== key || this.addr !== addr) return;
    const twin = twinOf(r.stdout, terminals(), addr);
    if (twin?.where === this.twin?.where && twin?.address === this.twin?.address) return;
    this.twin = twin;
    cx.notify();
  }

  // The banner's one action: this terminal's agent ends and a new one starts in its place on a conversation of its
  // own, with its flags. Only from the person's click.
  startSession(cx) {
    const mine = this.homePane();
    if (this.restarting || !mine || !this.addr || !this.twin || this.kind !== "claude") return;
    const addr = this.addr;
    this.restarting = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const t = JSON.parse((await hc(["get", addr, "--json"])).stdout);
        if (t?.state !== "live" || t.labels?.["herdr.task"] || !t.foreground?.pid || !t.foreground?.argv?.length) throw new Error("That agent isn't running here any more.");
        // looked at again now, before anything ends: the banner may be seconds old
        const look = await exec("sh", ["-c", TWIN, "twin", "claude", String(t.foreground.pid)], { on: this.machine });
        if (look.code !== 0) throw new Error("Couldn't check this tab's conversation. Try again.");
        this.twin = twinOf(look.stdout, terminals(), addr);
        if (!this.twin) throw new Error("This tab has a conversation of its own now.");
        const argv = agent.freshSessionArgv("claude", t.foreground.argv);
        this.swapping = true;
        const next = await agent.restart(t, { argv, fresh: true, base: argv }, mine);
        this.follow_to(next);
        this.note = { id: `note-${Date.now()}`, text: "Started a new session here." };
        cx.timer.after(6000, (cx) => { this.note = null; cx.notify(); });
      } catch (e) {
        toast({ title: "The new session didn't start", body: plainError(e), level: "error" });
      }
      this.swapping = false;
      this.restarting = false;
      cx.notify();
    });
  }

  twinBar(t) {
    const act = !this.thread && !this.t?.labels?.["herdr.task"] && Boolean(this.homePane());
    return h_flex().id("chat-twin").flex_none().mx(12).mt(8).px(12).py(7).gap(10).items_center().rounded(9)
      .border_1().border_color(t.input).bg(t.hover)
      .child(div().flex_1().min_w(0).text_size(12.5).text_color(t.muted).child(twinWords(this.twin.where)))
      .when(act, (el) => el.child(this.button("chat-twin-new", this.restarting ? WORDS.restarting : TWIN_ACT, null, "secondary", t, (cx) => this.startSession(cx))));
  }

  // Shows another terminal from now on (the agent was restarted).
  follow_to(addr) {
    this.addr = addr;
    this.findingAt = Date.now();
    this.ended = false;
    this.flag();
    // The box comes back once the new agent's conversation shows: give it the keyboard again.
    this.wasFocused = false;
    this.machine = addr.includes("/") ? addr.split("/")[0] : null;
    this.path = null;
    this.dfltFor = null;
    this.reset();
    this.phase = "finding";
  }

  // The session that leads this view's project now, or null: the left panel says (lead-tab.js).
  leadNow() { return leadPlaces()?.leads?.[this.leads]?.address ?? null; }
  // Whether the lead's tab was made on this computer.
  madeHere() { return Boolean(this.maker) && leadPlaces()?.machine === this.maker; }

  // Another session leads the project now: this view shows that one. What was typed to the old lead stays with it.
  async followLead(cx) {
    const next = this.leadNow();
    // Only when the panel says somebody new: after a restart this view is with the new agent (nextAgent()) before the panel is.
    if (next === this.leadSeen || this.moving || this.closed) return;
    this.leadSeen = next;
    if (!next || next === this.addr) return;
    this.moving = true;
    const first = !this.addr;
    try {
      const k = terminals().find((x) => x.address === next), key = k?.labels?.["herdr.chat.origin"] || next;
      if (key !== this.originKey) {
        await this.leaveTalk().catch(() => {});
        if (this.closed) return;
        this.talk = null; // before the box is emptied: that says "change" too, and would empty the old lead's draft
        this.pending = [];
        this.lastValue = "";
        this.box.set_value("");
        this.files = [];
        this.quote = null;
        this.originKey = key;
        if (this.dict.state === "idle") { this.dict.discard(); this.dict = new Dictation(key); this.dictFlow.forget(); }
        this.joinTalk();
        await this.loadDraft(cx);
        if (this.closed) return;
      }
      this.lastStatus = undefined;
      this.follow_to(next);
      this.wakeUp();
      if (first) { // it had nobody to follow until now
        cx.spawn(async (cx) => this.follow(cx));
        cx.spawn(async (cx) => this.watchAsks(cx));
      }
      cx.notify();
    } finally { this.moving = false; }
  }

  // What a click on a notice about this agent runs: the lead of a project opens where the person is, when that is one of its
  // project's spaces; any other agent's tab is shown.
  noticeAction(tab) {
    return leadNotice(this.addr) ?? (tab ? { name: "tab.select", args: { id: tab } } : undefined);
  }

  // The agent this conversation goes on with after a restart, from any copy: it carries the first one's address.
  nextAgent() {
    return terminals().find((x) => x.state === "live" && x.address !== this.addr && x.labels?.["herdr.chat.origin"] === this.originKey);
  }

  set(phase, cx) {
    if (this.phase === phase) return;
    this.phase = phase;
    cx.notify();
  }

  rebuild() {
    this.conv = new Conversation(this.kind);
    this.conv.feed(this.records);
    this.conv.helperFiles?.(this.helperList ?? []);
    // A log read from its start (a new agent's first message makes it) may already hold
    // messages sent from here.
    this.settlePending();
  }

  // A message sent from here is in once the log has it (its typed words, at least: an image
  // path becomes an image, a quote stays in front).
  settlePending() {
    if (!this.conv) return;
    const users = this.conv.items.filter((x) => x.kind === "user");
    // An answer written in the box is in once the log has it as an answer.
    if (this.replied?.length) this.replied = this.replied.filter((r) => !users.some((u) => u.answer && (u.at ?? 0) >= r.at - 5000 && norm(u.text).includes(norm(r.text))));
    // The person's words that came wrapped as another machine's process's message (a send that named its caller):
    // theirs, as sent from here (core/chat-view.js ownWords).
    for (const u of users) if (this.own?.has(u.id)) delete u.from;
    if (!this.pending?.length) return;
    const matches = (u, p) => (u.at ?? 0) >= p.at - 5000 &&
      (same(u.text, p.sent) || (p.match && norm(u.text).includes(p.match)) || (!p.match && u.images));
    for (const id of ownWords(users, this.pending, matches)) {
      (this.own ??= new Set()).add(id);
      delete users.find((u) => u.id === id).from;
    }
    this.pending = this.pending.filter((p) => !users.some((u) => matches(u, p)));
  }

  // The newest page first; after that, what the log gained since.
  async pull(cx) {
    if (!this.path) return;
    const path = this.path;
    if (this.start === null) {
      const r = await this.log(["page", path, "999999999999999", String(PAGE)]);
      if (path !== this.path) return;
      if (r.stdout.startsWith("missing")) { this.path = null; return; }
      const { head, records: recs } = records(r.stdout);
      if (head[0] !== "P") return;
      this.start = Number(head[1]);
      this.end = Number(head[2]);
      this.records = recs;
      this.rebuild();
      this.stick = true;
      this.phase = "ready";
      cx.notify();
      return;
    }
    const r = await this.log(["tail", path, String(this.end)]);
    if (path !== this.path) return;
    if (r.stdout.startsWith("missing")) { this.path = null; return; }
    const { head, records: recs } = records(r.stdout);
    // A read that brought nothing back is made again on the next pass.
    if (head[0] !== "T") { this.wrote = true; return; }
    // Shorter than what was read: the file was replaced. Start over from its end.
    if (Number(head[2]) < this.end) { this.reset(); return; }
    this.end = Number(head[3]);
    if (!recs.length) return;
    this.records.push(...recs);
    if (this.records.length > KEEP && !(this.loadingEarlier && Math.abs(Date.now() - this.earlierAt) < 45000)) {
      // Down to three quarters, so the rebuild is now and then, not on every message.
      this.records = this.records.slice(-Math.floor(KEEP * 0.75));
      this.start = this.records[0].off;
      this.rebuild();
    } else this.conv.feed(recs);
    // Your reactions just sent stay shown as sent until the log says the same.
    for (const [id, mine] of this.myReacts) {
      const logged = this.conv.reactions.get(id) ?? [];
      for (const [emoji, on] of mine) if (logged.some((r) => r.by === "you" && r.emoji === emoji) === on) mine.delete(emoji);
      if (!mine.size) this.myReacts.delete(id);
    }
    this.settlePending();
    this.stick = true;
    if (this.call) this.callRecent();
    cx.notify();
  }

  // The page before what is shown, when the person reaches the top. The row that was first
  // stays where it was: the list is scrolled back to it once the new rows are in.
  loadEarlier(cx) {
    // (one cut off by Herdr runs no `finally`: after a while it is asked again)
    if ((this.loadingEarlier && Math.abs(Date.now() - this.earlierAt) < 45000) || !this.start || !this.path) return;
    this.loadingEarlier = true;
    this.earlierAt = Date.now();
    const path = this.path, before = this.start;
    const rows = this.rows();
    const first = rows[Math.min(rows.length - 1, Math.max(1, this.range?.start ?? 1))]?.id;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await this.log(["page", path, String(before), String(PAGE)]);
        const { head, records: recs } = records(r.stdout);
        if (path !== this.path || this.start !== before || head[0] !== "P") return;
        this.start = Number(head[1]);
        this.records = [...recs, ...this.records];
        this.rebuild();
        this.anchor = first ? { id: first, until: Date.now() + 3000 } : null;
        this.reanchor = true;
      } catch (e) {
        this.error = errorText(e);
      } finally {
        this.loadingEarlier = false;
        cx.notify();
      }
    });
  }

  // How many output rows of an opened tools row wait behind Show all (an edit shows its diff, not its output).
  longOut(x) {
    let n = 0;
    for (const s of x.steps) if (!s.diff) n += outputBox(this.results.get(s.id) ?? "").more;
    return n;
  }

  // The height its diffs and outputs add to an opened tools row, before it is measured.
  toolBoxes(x) {
    let h = 0;
    for (const s of x.steps) {
      if (s.diff) h += 12 + (s.diff.rows.length + (s.diff.more ? 1 : 0)) * 17;
      else if (s.think) h += 12 + s.think.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 80)), 0) * 18;
      else { const o = this.results.get(s.id); if (o) { const b = outputBox(o); h += 12 + (this.outAll.has(x.id) ? b.rows.length + b.rest.length : b.rows.length) * 16; } }
    }
    return h;
  }

  // An edit's diff and a command's output, each in a box under its line: removed rows red, added green; an output's
  // first rows, the rest behind Show all (a row under the tools row: toolmore).
  toolBox(s, t, open) {
    const mono = settings().font_family ?? "JetBrains Mono";
    const box = () => v_flex().w_full().ml(2).mb(3).px(8).py(4).rounded(6).bg(t.surface).border_1().border_color(t.border).overflow_hidden().font_family(mono).text_size(11.5);
    if (s.diff) {
      const d = s.diff;
      const color = (k) => (k === "+" ? green() : k === "-" ? red() : t.dim);
      return box().children([
        ...d.rows.map((r) => (r[0] === "@"
          ? div().h(17).truncate().text_color(t.dim).child(r.length > 1 ? r.slice(1) : "⋯")
          : div().h(17).truncate().text_color(color(r[0])).child(r[0] === " " ? "  " + r.slice(1) : r[0] + " " + r.slice(1))),
        ),
        ...(d.more ? [div().h(17).text_color(t.dim).child(`… ${d.more} more rows`)] : []),
      ]);
    }
    if (s.think) return box().text_color(t.dim)
      .children(s.think.split("\n").map((l) => div().w_full().italic().child(l || " ")));
    const out = this.results.get(s.id);
    if (!out) return null;
    const b = outputBox(out);
    return box().text_color(t.dim).children((open ? [...b.rows, ...b.rest] : b.rows).map((l) => div().h(16).truncate().child(l || " ")));
  }

  // An opened tools row shows each call's output, read from the log only now.
  loadResults(row, cx) {
    const want = row.steps.filter((s) => s.out !== undefined && !this.results.has(s.id));
    if (!want.length || !this.path) return;
    for (const s of want) this.results.set(s.id, null);
    for (const k of this.results.keys()) { if (this.results.size <= KEEP) break; this.results.delete(k); }
    const offs = [...new Set(want.map((s) => s.out))].slice(0, 40);
    const path = this.path;
    cx.spawn(async (cx) => {
      try {
        const r = await this.log(["results", path, ...offs.map(String)]);
        for (const part of r.stdout.split("\x1e").slice(1)) {
          const nl = part.indexOf("\n");
          const off = Number(part.slice(0, nl));
          const line = part.slice(nl + 1).replace(/\n$/, "");
          for (const s of want) if (s.out === off) this.results.set(s.id, resultText(line, s.id) ?? "");
        }
      } catch {}
      cx.notify();
    });
  }

  // Watches the log's folder (this machine's only), one watch after another while the chat follows a log there: a
  // write between two passes isn't lost. A folder that can't be watched is read on every pass.
  armWatch() {
    if (this.machine || !this.path || this.closed) return;
    const dir = this.path.slice(0, this.path.lastIndexOf("/"));
    // One watch at a time: the folder may stay quiet for hours.
    if (this.watching?.dir === dir || this.unwatched === dir) return;
    this.watching?.next.cancel?.();
    const next = watchFolder(dir);
    const w = (this.watching = { dir, next });
    Promise.resolve(next).then((paths) => {
      if (this.watching !== w) return;
      this.watching = null;
      if (this.path) {
        const c = changes(paths, dir, this.path, (this.seenLogs ??= new Set()));
        if (c.own) this.wrote = true;
        if (c.fresh) this.newLog = true;
        if (c.own || c.fresh) this.ring();
      }
      this.armWatch();
    }, () => { this.watching = null; this.unwatched = dir; });
  }

  // The watch heard this chat's log (or a new one): the follow loop's wait ends.
  ring() {
    this.heard = (this.heard ?? 0) + 1;
    this.bell?.();
    this.bell = null;
  }

  // Resolves at the next ring(); at once when one came since `heard`.
  rung(heard) {
    if ((this.heard ?? 0) !== heard) return Promise.resolve();
    return new Promise((done) => { this.bell = done; });
  }

  // Is there a reason to read the log now? A watched one says when it was written; its agent's facts too, and a
  // slow read stands for both. Another machine's (no watch) is read on every pass, as before.
  readDue(working, now = Date.now()) {
    const sig = factsOf(this.ownTerminal());
    const dir = this.path?.slice(0, this.path.lastIndexOf("/"));
    const due = this.machine || this.start === null || this.wrote || this.unwatched === dir || sig !== this.readSig
      || Math.abs(now - this.readAt) >= (working ? READ_BUSY : READ_QUIET);
    if (due) { this.wrote = false; this.readSig = sig; this.readAt = now; }
    return due;
  }

  // Is there a reason to look for the agent and its log (locate(): hc get, then FIND)? Herdr's facts of the terminal
  // (terminals(): its events, no program started) say when it changed; a slow look stands for what they don't say.
  // With no log yet, a terminal not live, or one Herdr doesn't list: every 4 s, as before.
  lookDue(last, now = Date.now()) {
    const live = terminals().find((x) => x.address === this.addr);
    this.relook ??= new Relook();
    if (this.path && live?.state === "live") {
      if (this.newLog) { this.relook.note(live, now); return true; }
      return this.relook.due(live, now);
    }
    return !this.path || this.newLog || now - last > 4000;
  }

  working() { return this.status() === "working" || this.pending.length > 0 || starting(this.ownTerminal()); }

  async follow(cx) {
    let last = 0;
    for (;;) {
      await this.rest(cx);
      const heard = this.heard ?? 0;
      try {
        if (this.lookDue(last)) {
          last = Date.now();
          this.newLog = false;
          await this.locate(cx);
        } else if (this.kind === "claude" && this.path && this.t?.foreground?.pid) {
          const pid = this.t.foreground.pid;
          go(cx, async (cx) => this.lookTwin(cx, pid));
        }
        if (this.phase === "ended" && !this.swapping && !this.peers().some((c) => c.swapping)) {
          // A thread stays open on its notice; ✕ closes it.
          if (this.thread) return;
          // So does one more tab of a chat: the agent may come back (locate()).
          if (this.extra) { await cx.sleep(4000); continue; }
          // An Assistant that ran and ended (its /exit, GitHub #1039): its tab stays, with Restart Assistant (the same
          // conversation, resumed) where its chat was. Closing it is the person's call.
          if (this.resumable()) { this.endedAssistant = true; cx.notify(); return; }
          // A Coordinator tab's chat stays: empty again, ready to start the next one. One that ended before it ever
          // ran (its CLI not found on another machine, GitHub #839) says why, and the message goes back in the box.
          if (this.role) {
            const lost = !this.path ? this.pending.filter((p) => p.msg || p.text) : [];
            const why = lost.length ? await this.endedWhy(this.addr) : "";
            this.startFresh();
            if (lost.length) {
              this.pending = this.pending.filter((p) => !lost.includes(p));
              if (!this.box.value().trim()) this.box.set_value(lost.map((p) => p.msg?.text ?? p.text).filter(Boolean).join("\n\n"));
              toast({ title: `The ${this.role === "coordinator" ? "Assistant" : this.role} ended before it started`, body: `${why || "It exited before it was ready."} Your message is back in the box.`, level: "error" });
            }
            cx.notify();
            return;
          }
          this.closeSelf();
          return;
        }
        this.armWatch();
        // A read that fails is tried again on the next pass.
        // (an ended agent writes no more: only what came with its end)
        const read = Boolean(this.path) && !(this.extra && this.ended && this.start !== null && !this.wrote) && this.readDue(this.working());
        if (read) await this.pull(cx).catch((e) => { this.wrote = true; throw e; });
        // Its helpers' files: with the log, and while one runs (what it is doing changes without the log).
        if (read || this.conv?.running().length) await this.lookHelpers(cx);
        await this.lookJobs(cx);
        await this.flag();
        // Its own start screen, while it has no session (or a card is still open).
        const k = this.ownTerminal();
        if (k && (starting(k) || openCard(this.addr))) { await this.screens.tick(this.addr, k); cx.notify(); }
        // The first message hc couldn't hand over (startAgent): once the agent is idle with no screen to answer.
        // It took a turn already: nothing to send. A turn counts only once its log is there: Codex counts one for
        // coming up, before any message, and past its own screens its first message was dropped (SHEP-263).
        if (this.firstSend && k?.turn > 0 && this.path) this.firstSend = null;
        if (this.firstSend && k?.status?.state === "idle" && !openCard(this.addr)) {
          const text = this.firstSend;
          this.firstSend = null;
          const sent = await personHc(["send", this.addr, text]).catch(() => null);
          if (sent?.code !== 0) this.firstSend = text;
        }
        this.alerts(cx);
        this.drainSwitch(cx);
        this.drainQueue(cx);
        // Dragged to the top with the scrollbar: no wheel said so.
        if (this.start && (this.range?.start ?? 9) <= 1) this.loadEarlier(cx);
        if (this.error) { this.error = null; cx.notify(); }
      } catch (e) {
        this.error = errorText(e);
        cx.notify();
      }
      if (!this.machine && this.path) {
        // Here: wake on the log's folder changing, and look again now and then anyway. Heard already, while this
        // pass ran: no wait.
        this.armWatch();
        if ((this.heard ?? 0) !== heard) await cx.sleep(100);
        else await within(cx, 4000, this.rung(heard));
      } else {
        await cx.sleep(this.working() ? 1500 : 4000);
      }
    }
  }

  // ---- sending ------------------------------------------------------------------------------

  // Enter: now (while the agent works, it takes it mid-turn). Ctrl+Enter while it
  // works: held, and sent by itself once it is free.
  send(cx, hold = false) {
    this.pickError = null;
    // A picked "#space" goes as its mention, which names its target (core/mentions.js).
    const text = mentions.expandTasks(mentions.expand(mentions.expandSessions(this.box.value().trim(), this.pickedSessions), this.picked), this.pickedTasks);
    this.picked = [];
    this.pickedTasks = [];
    this.pickedSessions = [];
    // Also while the agent asks in its terminal: the words answer it there (deliver()).
    if (!text && !this.files.length) return;
    // Whatever goes (a picture alone too) answers the suggested next message.
    const next = this.nextMessage();
    if (next) this.suggestSpent = next.id;
    const msg = { id: newId("m"), text, files: this.files, quote: this.quote };
    this.box.set_value("");
    // If the textarea still adds Enter's new line after this, take it out again.
    cx.timer.after(30, () => { if (!this.box.value().trim()) this.box.set_value(""); });
    this.files = [];
    this.quote = null;
    this.recall = -1;
    // /model (with or without a name) never reaches the CLI, which would keep it as the default
    // for every later agent: it opens the model picker instead, that model chosen.
    const mm = !msg.files.length && /^\/model(?:\s+(\S+))?\s*$/i.exec(text);
    if (mm) { this.quote = msg.quote; this.modelCommand(mm[1] ?? null, cx); this.saveSoon(cx); cx.notify(); return; }
    note("send", { n: msg.files.length });
    if (hold && this.status() === "working") this.hold(msg);
    else this.deliver(msg, cx);
    this.saveSoon(cx);
    this.pinned = true;
    this.stick = true;
    cx.notify();
  }

  // The suggested next message (SHEP-186, as web/plugins/chat/suggest.ts): { id, text } while the newest words are the
  // agent's and end with one, and nothing of the person's or a question has come since. Else null.
  nextMessage() {
    if (this.suggestOn === false || this.call || this.asks.length || this.pending.length || this.queue.length || this.status() === "blocked" || this.sasks?.some((a) => !a.kept) || openCard(this.addr)) return null;
    const items = this.conv?.items ?? [];
    for (let i = items.length - 1; i >= 0; i--) {
      const x = items[i];
      // A question since, open or answered, ends it, as anything of the person's does (a picture alone too).
      if (x.kind === "ask" || x.kind === "user") return null;
      if (!["user", "agent", "error"].includes(x.kind) || !x.text) continue;
      return x.kind === "agent" && x.suggest && x.id !== this.suggestSpent ? { id: x.id, text: x.suggest } : null;
    }
    return null;
  }

  // The one the box shows greyed out: only while it is empty.
  ghost() {
    return this.box.value().trim() || this.files.length ? null : this.nextMessage();
  }

  // Tab: the greyed suggestion into the box, to edit. False when none shows.
  takeGhost(cx) {
    const g = this.ghost();
    if (!g) return false;
    this.suggestSpent = g.id;
    this.box.set_value(g.text);
    this.box.focus();
    this.saveSoon(cx);
    return true;
  }

  // Enter (the textarea's submit and the key both say so; once is enough): takes the chosen
  // "/" command while the list shows, else sends (held with Ctrl). Ctrl+Enter in an empty box
  // that shows a suggested next message sends that, now, as typing it and pressing Enter would.
  enter(cx, hold) {
    // a main key still held, or pressed twice, for the card that just went: not a send
    if (hold && mainSpent()) return;
    if (Date.now() - (this.enterAt ?? 0) < 120) return;
    this.enterAt = Date.now();
    const list = this.suggestions();
    if (list.length) {
      const c = list[Math.min(this.slashSel, list.length - 1)];
      if (c.task || c.space || c.session) { this.pick(c, cx); const v = this.box.value(); cx.timer.after(30, () => this.box.set_value(v)); return; }
      if (this.box.value().trim() !== `/${c.name}`) { this.pick(c, cx); cx.timer.after(30, () => this.box.set_value(`/${c.name} `)); return; }
    }
    // While a recording runs, or is written down, Enter means: finish it and send it.
    // (Try again's writing is no recording: Enter sends what is typed, as ever)
    if (this.dict.state !== "idle" && !this.dict.retrying) return this.finishDictation(cx, { hold });
    const g = hold ? this.ghost() : null;
    if (g) {
      this.suggestSpent = g.id;
      this.box.set_value(g.text);
      return this.send(cx);
    }
    this.send(cx, hold);
  }

  // A held message goes once the agent stops working (and isn't asking something).
  drainQueue(cx) {
    const st = this.status();
    const free = this.phase === "ready" && !this.ended && st !== "working" && st !== "blocked";
    // Free again: another window may have left one behind.
    if (free && !this.wasFree && this.speaks()) this.reread(cx);
    this.wasFree = free;
    if (!free || !this.queue.length || this.switchWait || this.asks.length || openCard(this.addr) || this.sending()) return;
    this.sendTaken(this.queue[0], cx);
  }

  // Each copy asks the same of a held message: the one that takes it sends it.
  sendTaken(msg, cx) {
    cx.spawn(async (cx) => {
      await this.taking(msg, () => {
        if (!msg.raw) return this.deliver(msg, cx);
        personHc(["send", this.addr, msg.text]);
        this.talk?.sent(msg);
      });
      cx.notify();
    });
  }

  deliver(msg, cx) {
    // /model never reaches the CLI by any way in (held, or sent by another mod): send() says why.
    const mm = !msg.files?.length && /^\/model(?:\s+(\S+))?\s*$/i.exec(msg.text ?? "");
    if (mm) { this.modelCommand(mm[1] ?? null, cx); this.talk?.sent(msg); return; }
    if (this.phase === "fresh") { this.startAgent(msg, cx); return; }
    // The CLI shows its own start screen (a card here): typed words could pick one of its
    // choices, so they wait until it is answered (drainQueue()).
    if (openCard(this.addr)) { this.hold(msg); return; }
    // A model switch is typing its commands: the words wait for it (drainQueue()).
    if (this.switching) { this.hold(msg); return; }
    // A card asks (a question, a permission, a plan): the words answer it, as typing in the
    // CLI would (cards.js replyWith); the card's buttons still work too.
    if (this.asks.length && msg.text && !msg.files?.length) {
      this.replied = [...this.replied.slice(-20), { id: msg.id, text: msg.text, at: Date.now() }];
      this.cards.replyWith(this.asks[0], msg.text, cx);
      this.talk?.sent(msg);
      return;
    }
    // Herdr tag lines before the words: the message it replies to, the tasks it mentions.
    const body = messageBody({ text: msg.text, quote: msg.quote?.text ?? null, tags: this.taskTags(msg.text) });
    const p = { id: `pending-${msg.id}`, text: msg.text, replyTo: msg.quote ? excerpt(msg.quote.text, 80) : null, files: msg.files.filter((f) => !f.image).map((f) => f.name),
      paths: msg.files.filter((f) => f.image).map((f) => f.path), at: Date.now(), sent: body,
      match: norm(msg.text).slice(0, 60) || null, msg };
    this.pending.push(p);
    const menu = msg.files.length ? null : slash.opensMenu(this.kind, msg.text);
    // Another slash command may open a dialog too: the screen is watched briefly after it is sent.
    const unknown = !menu && !msg.files.length && (this.kind === "claude" || this.kind === "codex") ? slash.unknownSlash(this.kind, msg.text) : null;
    if (menu) this.note = { id: `note-${msg.id}`, text: `/${menu} opens a menu in the terminal. Switching to it.` };
    cx.spawn(async (cx) => {
      let r, typed;
      try {
        const paths = await attach.deliver(msg.files, this.addr, this.machine);
        // this copy closed meanwhile: the message went back to the draft (leaveTalk())
        if (p.gone) return;
        p.typed = new Promise((done) => { typed = done; });
        p.sent = [body, ...paths].filter(Boolean).join("\n\n");
        // (a message with pictures: its Enter again if Claude Code lost it, sendTyped(); one that stayed in its box
        // last time gets only its Enter now, never typed twice)
        const io = this.sendIo(cx), hc = io.hc;
        // its hc send begins, unless the message went back to the draft (finishLater()): never both
        io.hc = (a, ...rest) => {
          if (a[0] === "send") { if (p.gone) return Promise.resolve({ code: 1, stdout: "", stderr: "" }); p.begun = true; }
          return hc(a, ...rest);
        };
        markSaid(io, this.addr);
        r = await sendTyped(io, this.addr, this.kind, p.sent, SETTLE, !!msg.stuck);
        msg.stuck = !!r.stuck;
        // the line they had half-typed in the terminal was lifted out of the way (SF-48): it comes back in this box
        // (closed meanwhile: in the draft)
        if (r.draft && this.closed) await this.backToDraft({ text: r.draft });
        else if (r.draft) this.giveBack(r.draft, cx);
        // Its own dialog is open in its terminal (a question or a permission with no card
        // here): the words answer it the "Reply instead…" way.
        if (r.code !== 0 && refusal(r).kind === "blocked" && (this.kind === "claude" || this.kind === "codex")) r = await this.replyInstead(p.sent, cx);
      } catch (e) {
        r = { code: 1, stderr: String(e?.message ?? e) };
      }
      // Kept as a bubble that sends again when pressed (clickRow), so nothing is lost.
      // (that bubble is where a held one is now: its file goes, or another window would bring it back too)
      if (r.code !== 0) {
        p.failed = errorText(refusal(r).message);
        // no bubble once this chat is closed: back in the draft, however late it failed
        if (this.closed && !p.gone && !msg.stuck) await this.backToDraft(msg);
        this.talk?.sent(msg);
        typed?.();
        cx.notify();
        return;
      }
      // In the agent's terminal now: it's sent. The log has it only once taken, so it shows as
      // sent from here.
      p.delivered = true;
      this.talk?.sent(msg);
      typed?.();
      cx.notify();
      // Mid-turn, Claude Code holds a typed message until its turn ends ("ctrl+enter to send
      // now"): send it now, so the agent takes it at once (it steers).
      if (this.kind === "claude") await this.steerNow(cx);
      if (this.closed) return; // nothing left to show
      if (menu) {
        // A command with its own menu: show it where it works, the terminal.
        await cx.sleep(900);
        this.pending = this.pending.filter((x) => x !== p);
        this.note = null;
        this.toTerminal();
        return;
      }
      // (a permission or a question the chat already shows as a card is not this: its card answers it)
      if (unknown && await watchDialog(this.sendIo(cx), this.addr) && !this.asks.length && !openCard(this.addr)) {
        // A dialog opened in the terminal: show it where it works, and say so quietly.
        this.pending = this.pending.filter((x) => x !== p);
        this.note = { id: `note-${msg.id}`, text: `/${unknown} opened a menu in the terminal. Switched to it.` };
        cx.notify();
        this.toTerminal();
        cx.timer.after(30000, (cx) => { if (this.note?.id === `note-${msg.id}`) { this.note = null; cx.notify(); } });
        return;
      }
      // Not in the log after a while, with the agent no longer busy: say so, and keep it until it shows up.
      for (let i = 0; i < 60 && this.pending.includes(p) && !p.failed; i++) {
        await cx.sleep(i ? 5000 : 20000);
        if (this.status() !== "working") { p.late = true; cx.notify(); break; }
      }
    });
  }

  // The agent waits on its own dialog in the terminal (a question, a permission): Esc closes it
  // (Claude Code hears the person declined it; Codex stops), then the words go as a message,
  // once it takes typing again.
  replyInstead(text, cx) {
    return replyInstead(this.sendIo(cx), this.addr, text);
  }

  // What core/send.js needs from here: hc, a sleep, the agent's status now.
  sendIo(cx) {
    return { hc: personHc, sleep: (ms) => this.nap(ms, cx), status: () => this.status(), giveUp: (ms) => cx.sleep(ms) };
  }

  // A wait in the middle of typing into the terminal. A closed chat's cx may never wake it, and the message would stay
  // half sent: from the close on (close()) it waits by a program instead.
  nap(ms, cx) {
    const slept = () => exec("sleep", [String(ms / 1000)]);
    if (this.closed) return slept();
    return new Promise((done) => {
      const end = () => { this.naps.delete(wake); done(); };
      const wake = () => { slept().then(end, end); };
      (this.naps ??= new Set()).add(wake);
      cx.sleep(ms).then(end, wake);
    });
  }

  // A message that didn't go, pressed: it goes again.
  // An agent that ended before it was ready: the last thing its terminal said ("sh: exec: claude: not found"), or "".
  async endedWhy(addr) {
    if (!addr) return "";
    const r = await hc(["read", addr, "--lines", "8"]).catch(() => null);
    const last = String(r?.stdout ?? "").split("\n").map((l) => l.trim()).filter(Boolean).pop() ?? "";
    return last ? `It said: ${last.slice(0, 200)}` : "";
  }

  retry(p, cx) {
    this.pending = this.pending.filter((x) => x !== p);
    this.deliver(p.msg, cx);
  }

  // Claude Code's "send now" for a message it queued while working: Ctrl+Enter, only when its
  // screen offers it (pressed on an empty prompt it would do something else).
  steerNow(cx) {
    return steerNow(this.sendIo(cx), this.addr);
  }

  // A queued line's row (pendingRows()): its own key, so a press on it is Send now.
  queuedLine(of) {
    return { kind: "queued", id: `qn:${of}` };
  }

  // Send now on a message in Claude Code's own queue (#662): one its screen didn't offer Ctrl+Enter for in time
  // (steerNow() after a send gives up after about a second) waits there until its turn ends. Pressed again here.
  sendQueuedNow(cx) {
    this.steering = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const ok = await this.steerNow(cx).catch(() => false);
      this.steering = ok ? null : WORDS.notNow;
      cx.notify();
      if (!ok) { await cx.sleep(4000); this.steering = null; cx.notify(); }
    });
  }

  // A held message sent at once (the agent takes it mid-turn).
  sendQueued(msg, cx) {
    this.sendTaken(msg, cx);
  }

  // Stop: the CLI's own interrupt. The working line says "Stopping…" until it is idle.
  stop(cx) {
    if (this.status() !== "working") return;
    this.stopping = true;
    hc(["interrupt", this.addr]);
    cx.notify();
  }

  // A line the person had half-typed in the agent's terminal, lifted out so the message didn't glue to it (core/send.js
  // liftDraft): back in the chat's box, before what they typed here meanwhile (never typed back into the agent).
  giveBack(draft, cx) {
    const now = this.box.value().trim();
    this.box.set_value(now ? `${draft}\n\n${now}` : draft);
    cx.notify();
  }

  // A held message back into the box, to change it before it goes.
  editQueued(msg, cx) {
    cx.spawn(async (cx) => {
      await this.taking(msg, () => {
        const now = this.box.value().trim();
        this.box.set_value(now ? `${msg.text}\n\n${now}` : msg.text);
        this.addFiles(msg.files);
        if (msg.quote && !this.quote) this.quote = msg.quote;
        this.box.focus();
        this.saveSoon(cx);
        this.dropTaken(msg);
      });
      cx.notify();
    });
  }

  // Held no more, by the person's choice: its file goes once the draft (which may have its words now) is saved.
  dropTaken(msg) { this.talk?.save().then(() => this.talk.sent(msg)); }

  cancelQueued(msg, cx) {
    cx.spawn(async (cx) => { await this.taking(msg, () => this.dropTaken(msg)); cx.notify(); });
  }

  // Up in an empty box (or one showing a recalled message): the previous message again.
  recallStep(dir) {
    const mine = [...(this.conv?.items ?? []).filter((x) => x.kind === "user" && x.text && !x.from).map((x) => x.text), ...this.pending.map((p) => p.text)];
    const list = [...new Set(mine.reverse())];
    if (!list.length) return false;
    const next = this.recall + dir;
    if (next < -1 || next >= list.length) return true;
    this.recall = next;
    this.recalled = next < 0 ? "" : list[next];
    this.box.set_value(this.recalled);
    return true;
  }

  // ---- slash commands -----------------------------------------------------------------------

  suggestions() {
    // Enter's new line may already be in the box when the submit comes.
    const v = this.box.value().replace(/\n+$/, "");
    if (this.slashOff === v) return [];
    // "#" at the end: the spaces this agent reaches (a pick names one for it).
    const h = mentions.typing(v);
    if (h !== null) {
      const sp = mentions.match(this.reach?.spaces ?? [], h.toLowerCase()).map((x) => ({ space: x, name: `#${x.name}`, about: x.route ? x.machine : "This machine", key: `space-${x.id}` }));
      const found = [...sp, ...this.sessionRows(h)];
      if (found.length) return found;
    }
    // "@" at the end: the tasks on this agent's machine (herdr-task), by ID or title; a pick names
    // the exact one (its folder when not this one's).
    const at = mentions.typingTask(v);
    if (at !== null) {
      const tk = mentions.matchTasks(this.mentionableTasks().map((x) => ({ ref: taskRef(x), title: x.title, status: SECTION_DOT[x.status ?? x.state] ?? x.state, at: x.ready_at ?? x.started ?? 0, x })), at, 8)
        .map(({ x }) => ({ task: x, name: `@${taskRef(x)}`, about: x.title, state: x.status_text ?? x.state, key: `task-${x.folder}-${taskRef(x)}` }));
      // with nothing typed the tasks come first, as they always did; a typed name is more often a session's
      const found = at ? [...this.sessionRows(at), ...tk] : [...tk, ...this.sessionRows(at)];
      if (found.length) return found;
    }
    const w = slash.typing(v);
    if (w === null || !this.cmds.length) return [];
    return slash.match(this.cmds, w);
  }

  // The sessions the lists offer for what is typed: "@Designer · shop", what it is for beside it.
  sessionRows(word) {
    return mentions.matchSessions(this.sessions?.list, word, { own: this.addr?.split("/").pop() ?? null })
      .map((x) => ({ session: x, name: `@${x.title}`, about: x.about || (x.machine ?? "") || "Session", key: `session-${x.target}` }));
  }

  // Read from the agent's machine as a list opens, at most once a minute; never while nothing is typed after # or @.
  loadSessions(cx) {
    const v = this.box.value();
    if (mentions.typing(v) === null && mentions.typingTask(v) === null) return;
    if (this.sessions && Date.now() - this.sessions.at < 60_000) return;
    this.sessions = { at: Date.now(), list: this.sessions?.list ?? [] };
    cx.spawn(async (cx) => {
      const r = await exec("herdr-task", [...(this.machine ? ["--on", this.machine] : []), ...mentions.SESSIONS]).catch(() => null);
      let list = null;
      try { list = JSON.parse(r?.stdout || "null"); } catch {}
      if (Array.isArray(list)) { this.sessions.list = list; cx.notify(); }
    });
  }

  pick(c, cx) {
    if (c.session) {
      const next = mentions.pickSessionInto(this.box.value(), c.session);
      this.pickedSessions = [...this.pickedSessions.filter((x) => x.title !== c.session.title), c.session];
      this.box.set_value(next);
      this.slashOff = next.replace(/\n+$/, "");
    } else if (c.space) {
      const next = mentions.pickInto(this.box.value(), c.space);
      this.picked = [...this.picked.filter((x) => x.name !== c.space.name), c.space];
      this.box.set_value(next);
      this.slashOff = next.replace(/\n+$/, "");
    } else if (c.task) {
      const own = (this.t?.foreground?.cwd ?? this.t?.cwd) === c.task.folder;
      const t = { ref: taskRef(c.task), route: "", folder: own ? "" : c.task.folder ?? "" };
      const next = mentions.pickTaskInto(this.box.value(), t);
      this.pickedTasks = [...this.pickedTasks.filter((x) => x.ref !== t.ref), t];
      this.box.set_value(next);
      this.slashOff = next.replace(/\n+$/, "");
    } else {
      this.box.set_value(`/${c.name} `);
      this.slashOff = `/${c.name} `;
    }
    this.box.focus();
    cx.notify();
  }

  // ---- a chat with no agent yet (Coordinator tab) --------------------------------------------

  // This slot's live agent, if one was started.
  slotAgent() {
    return terminals().find((x) => x.state === "live" && x.labels?.["herdr.chat.slot"] === this.slot)?.address ?? null;
  }

  // An empty slot chat whose agent is running after all: follow it, as if found at the start.
  adoptSlot(cx) {
    if (this.addr || this.phase !== "fresh") return;
    // Messages that waited for their machine (startAgent): once it's back, they start it as one.
    const waited = this.pending.filter((p) => p.waiting);
    if (waited.length && online(waited[0].machine)) {
      this.pending = this.pending.filter((p) => !p.waiting);
      const [first, ...rest] = waited.map((p) => p.msg);
      this.startAgent({ ...first, text: [first, ...rest].map((m) => m.text).join("\n\n"), files: [first, ...rest].flatMap((m) => m.files) }, cx);
      return;
    }
    const a = this.slotAgent();
    if (!a) return;
    this.addr = a;
    this.machine = a.includes("/") ? a.split("/")[0] : null;
    this.path = null;
    this.reset();
    this.phase = "finding";
    cx.spawn(async (cx) => this.follow(cx));
    cx.spawn(async (cx) => this.watchAsks(cx));
    cx.notify();
  }

  // This chat's pane and tab, from mods/coordinator's record (shared "coordinator.slots"); else
  // the only chat pane in its tab without an agent.
  slotRec() {
    return shared("coordinator.slots")?.[this.slot] ?? null;
  }
  slotPane() {
    const rec = this.slotRec();
    if (rec?.pane && panes().some((p) => p.pane === rec.pane)) return rec.pane;
    const taken = new Set(terminals().filter((k) => k.state === "live").map(chatPane).filter(Boolean));
    const tab = rec?.tab ?? focused()?.tab;
    const free = panes().filter((p) => p.mod === "chat" && p.tab === tab && !taken.has(p.pane) && !this.drafts.chats().some((c) => c.extra && c.pane === p.pane));
    return free.length === 1 ? free[0].pane : null;
  }

  // The first message starts the agent (its template), parked behind this chat, with the
  // message as its task; then the chat follows it as usual.
  startAgent(msg, cx, thenTerminal = false) {
    const pane = this.slotPane();
    if (!pane) { toast({ title: "Couldn't start the Assistant", body: "This chat hasn't found its pane. Try again in a moment.", level: "error" }); return; }
    const rec = this.slotRec();
    const space = spaces().find((x) => x.id === (props()?.space ?? rec?.space));
    const machine = space?.machine ?? null;
    const folder = props()?.folder ?? rec?.folder ?? space?.folder ?? null;
    // Assistants start from the "assistant" template (chats saved before it was renamed say "coordinator").
    const named = props()?.template ?? this.role;
    const template = named === "coordinator" ? "assistant" : named;
    // No message (the header's Terminal): the template alone.
    const reply = msg?.quote ? `<hc reply-to="${excerpt(msg.quote.text, 80)}"/>\n` : "";
    // Files here go as their paths; on another machine they follow once it runs (hc put needs it).
    const local = machine || !msg ? [] : msg.files.map((f) => f.path);
    const task = msg ? [reply + msg.text, ...local].filter(Boolean).join("\n\n") : "";
    const p = msg ? { id: `pending-${msg.id}`, text: msg.text, replyTo: msg.quote ? excerpt(msg.quote.text, 80) : null, files: msg.files.filter((f) => !f.image).map((f) => f.name),
      paths: msg.files.filter((f) => f.image).map((f) => f.path), at: Date.now(), sent: task, match: norm(msg.text).slice(0, 60) || null } : { failed: null };
    if (msg) this.pending.push(p);
    // Its machine offline: said plainly under the message, which starts it once the machine is
    // back (adoptSlot); nothing is lost meanwhile.
    if (machine && !online(machine)) {
      if (msg) Object.assign(p, { waiting: WORDS.offline(machine), machine, msg });
      else toast({ title: `${machine} is offline`, body: "Its Assistant starts when it's back." });
      cx.notify();
      return;
    }
    this.phase = "starting";
    cx.notify();
    cx.spawn(async (cx) => {
      // Chosen settings (the New space dialog, props.settings): the template's words with that
      // agent and its flags, as a one-off template (as restart.sh does), written beside the
      // template on the machine it runs on. There, an agent that isn't installed leaves the
      // template's own command (what that machine's sync put there).
      // Every start goes through a one-off (SHEP-86): its command first clears a parent Claude Code
      // session's markers the holder may carry (core/clean-env.js), then execs the agent: hc runs a
      // template's command under sh -c, and where sh is dash (Debian, Ubuntu) the shell would stay
      // the terminal's program, so the chat wouldn't know its CLI.
      let launch = template, oneOff = null, words = "";
      // (the choice kept for the space first: a pick in the web app's model menu this chat hasn't drawn yet)
      const st = choiceOf(shared(CHOICE_KEY), space?.id) ?? this.choice?.sel ?? props()?.settings;
      const on = machine ? { on: machine } : {};
      const there = !machine || !st?.agent ? true : (await knownAgents(on).catch(() => []))
        .some((a) => (a.key === st.agent || (a.run ?? [])[0] === st.agent) && a.installed !== false);
      {
        const q = (a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${String(a).replace(/'/g, "'\\''")}'`);
        const src = (await exec("sh", ["-c", TEMPLATE + 'cat "$dir/$1.md"', "x", template], on).catch(() => null))?.stdout ?? "";
        const head = /^---\n([\s\S]*?)\n---\n?/.exec(src);
        const body = head ? src.slice(head[0].length) : src;
        const own = /^command:[ \t]*(.+)$/m.exec(head?.[1] ?? "")?.[1]?.trim();
        const cmd = st?.agent && there ? agent.argvFor(st, { agent: null, argv: [] }).argv.map(q).join(" ") : own;
        if (body.trim() && cmd) {
          words = body.trim();
          oneOff = `herdr-${template}-${Date.now().toString(36)}`;
          const file = `---\nname: ${oneOff}\ndescription: A one-off ${template} start with chosen settings (mods/chat), removed after use.\ncommand: ${cleanCommand(cmd)}\n---\n${body}`;
          await exec("sh", ["-c", TEMPLATE + 'printf "%s" "$2" > "$dir/$1.md"', "x", oneOff, file], on);
          launch = oneOff;
        }
      }
      const args = ["run", "--bg", "--json", "--no-parent", "--keep", ...(machine ? ["--on", machine] : []), ...(folder ? ["--cwd", folder] : []),
        "--label", `herdr.chat=${chatLabel(pane)}`, "--label", `herdr.chat.slot=${this.slot}`, "--label", `herdr.chat.origin=slot:${this.slot}`,
        "--label", `herdr.role=${this.role}`,
        ...(space ? ["--label", `herdr.coordinator.space=${String(space.id).split("/").pop()}`] : []),
        ...(rec?.tab ? ["--label", `herdr.coordinator.tab=${String(rec.tab).split("/").pop()}`] : []),
        launch, ...(task ? [task] : [])];
      const r = await hc(args).catch((e) => ({ code: 1, stderr: String(e?.message ?? e), stdout: "" }));
      if (oneOff) exec("sh", ["-c", TEMPLATE + 'rm -f "$dir/$1.md"', "x", oneOff], on);
      let out = {};
      try { out = JSON.parse(r.stdout || "{}"); } catch {}
      // hc waits to hand the agent its first message and gives up while the CLI shows a screen of
      // its own (trust this folder, in a new folder on another machine): hc took too long, but the
      // agent runs. Then this chat sends the template's words and the task itself once the agent is
      // idle past that screen (follow()), so the Assistant never starts without its instructions.
      const late = (r.code !== 0 || !out.address) && this.slotAgent();
      if (late) out = { address: late, first_message: { sent: false } };
      if (out.address && out.first_message?.sent === false && words) this.firstSend = [words, task].filter(Boolean).join("\n\n");
      if (r.code !== 0 && !late || !out.address) {
        p.failed = errorText((r.stderr || r.stdout || "It didn't start.").trim());
        toast({ title: `The ${this.role === "coordinator" ? "Assistant" : this.role} didn't start`, body: msg ? `${p.failed} Your message is back in the box.` : p.failed, level: "error" });
        // the fresh chat shows no pending rows: the message goes back in the box rather than vanish (GitHub #839)
        if (msg) { this.pending = this.pending.filter((x) => x !== p); if (!this.box.value().trim()) this.box.set_value(msg.text); }
        this.phase = "fresh";
        cx.notify();
        return;
      }
      // Remember what the person asked: the agent's first message is the template's words with it.
      if (msg) {
        this.firstTask = msg.text;
        fs.mkdir(`${appHome()}/data/chat-first`, { recursive: true }).then(() => fs.writeFile(this.firstFile, msg.text)).catch(() => {});
      }
      this.addr = machine && !out.address.includes("/") ? `${machine}/${out.address}` : out.address;
      this.machine = this.addr.includes("/") ? this.addr.split("/")[0] : null;
      // It started on the choice kept for its space: that choice is spent (the next start is Settings' again).
      if (space && choiceOf(shared(CHOICE_KEY), space.id)) setShared(CHOICE_KEY, withChoice(shared(CHOICE_KEY), space.id, null));
      await this.flag();
      this.phase = "finding";
      this.wasFocused = false;
      if (machine && msg?.files.length) {
        // On another machine: the files once the agent runs there.
        cx.spawn(async () => { const paths = await attach.deliver(msg.files, this.addr, this.machine).catch(() => []); if (paths.length) await personHc(["send", this.addr, paths.join("\n")]); });
      }
      cx.spawn(async (cx) => this.follow(cx));
      cx.spawn(async (cx) => this.watchAsks(cx));
      cx.notify();
      // From the header's Terminal: show its terminal once it runs (the usual Chat → Terminal).
      if (thenTerminal) {
        for (let i = 0; i < 40 && terminals().find((k) => k.address === this.addr)?.state !== "live"; i++) await cx.sleep(250);
        this.toTerminal();
      }
    });
  }

  // Before the first message: what the agent will start on (the model button in the box), from
  // props.settings (Skepr settings, given when its tab opened), else the CLI's own default.
  // A pick there just changes it: nothing runs yet, so nothing is lost. Kept per slot, so a
  // reload keeps it. On another machine, what is installed there.
  loadChoice(cx) {
    const space = spaces().find((x) => x.id === (props()?.space ?? this.slotRec()?.space));
    if (this.choice) return;
    this.choice = { sel: null, data: null };
    cx.spawn(async (cx) => {
      try {
        const data = await choices.loadChoices(space?.machine ?? null);
        let kept = null;
        try { kept = JSON.parse(localStorage.getItem(`choice:${this.slot}`) ?? "null"); } catch {}
        // The choice kept for its space wins (core/agents.js CHOICE_KEY, SHEP-263): this chat's own pick, or one made
        // in the web app's model menu. A pick kept here before choices were shared is told once (tell), so the web
        // app's model button and a start from there say and use it too.
        const spaceId = space?.id ?? props()?.space ?? this.slotRec()?.space ?? null;
        const told = spaceId ? shared(CHOICE_KEY)?.[spaceId] ?? null : null;
        const st = choiceOf({ x: told }, "x") ?? (kept?.agent ? kept : props()?.settings);
        const sel = st?.agent && data.menus[st.agent] ? { perm: data.permDefault[st.agent], effort: null, fast: false, ...st } : { ...data.defaults };
        this.choice = { sel, data, key: this.choice.key, space: spaceId, toldAt: told?.at ?? null, tell: !told && Boolean(kept?.agent) };
      } catch { this.choice = null; }
      cx.notify();
    });
  }

  get firstFile() { return `${appHome()}/data/chat-first/${safe(this.slot ?? this.originKey)}.txt`; }

  // What the person asked when this chat started its agent (firstFile), also when the chat was
  // opened again by the agent's address after a reload (no slot here: the agent's labels name it,
  // #592). Read again only when the names it could be under change.
  loadFirst(cx, labels) {
    const keys = firstKeys({ slot: this.slot, labels, origin: this.originKey, addr: this.addr });
    const sig = keys.join("|");
    if (!keys.length || this.firstFor === sig) return;
    this.firstFor = sig;
    cx.spawn(async (cx) => {
      for (const k of keys) {
        const text = await fs.readFile(`${appHome()}/data/chat-first/${safe(k)}.txt`, "utf8").catch(() => null);
        if (text) { this.firstTask = text; cx.notify(); return; }
      }
    });
  }

  // The empty state: what to do, and what the assistant does.
  fresh(t) {
    const starting = this.phase === "starting";
    return v_flex().flex_1().min_h(0).items_center().justify_center().px(24).gap(6)
      .child(div().text_size(TEXT.title).font_medium().text_color(t.foreground).child(starting ? WORDS.startingAssistant : WORDS.emptyTitle))
      .child(div().max_w(380).text_center().text_size(TEXT.label).text_color(t.dim)
        .child(WORDS.emptyBody));
  }

  // ---- find (Ctrl+F) ----------------------------------------------------------------------------

  openFind(cx) {
    note("feature", { type: "chat-find" });
    this.finding = true;
    this.findJump = true;
    cx.timer.after(0, () => this.findBox.focus());
    cx.notify();
  }

  closeFind(cx) {
    this.finding = false;
    this.box.focus();
    cx.notify();
  }

  findQuery() {
    return this.finding ? this.findBox.value().trim() : "";
  }

  // Every match in the loaded conversation: [{ index (row), id, n (matches in it) }].
  findMatches(rows) {
    const q = this.findQuery().toLowerCase();
    if (!q) return [];
    const out = [];
    rows.forEach((r, index) => {
      const text = (["user", "agent", "pending", "brief"].includes(r.kind) ? r.text : r.kind === "figure" ? figure(r.code)?.text : r.kind === "code" || r.kind === "diagram" ? r.code : null) ?? "";
      let n = 0, at = 0;
      const low = text.toLowerCase();
      while ((at = low.indexOf(q, at)) >= 0) { n++; at += q.length; }
      if (n) out.push({ index, id: r.id, n });
    });
    return out;
  }

  // The match `findIdx` (counted over all matches): its row.
  findRow(matches) {
    let k = this.findIdx;
    for (const m of matches) { if (k < m.n) return m; k -= m.n; }
    return matches[matches.length - 1] ?? null;
  }

  findStep(d, rows, cx) {
    const matches = this.findMatches(rows);
    const total = matches.reduce((n, m) => n + m.n, 0);
    if (!total) return;
    this.findIdx = (this.findIdx + d + total) % total;
    this.findJump = true;
    cx.notify();
  }

  // Matched words in bold, outside code (for the message's markdown).
  findMark(text) {
    const q = this.findQuery();
    if (!q || /[*_`\[\]\\]/.test(q)) return text;
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    return String(text).split(/(```[\s\S]*?```|`[^`\n]*`|\]\((?:<[^>\n]+>|(?:[^()\n]|\([^()\n]*\))*)\))/).map((part, i) => (i % 2 ? part : part.replace(re, (m) => `**${m}**`))).join("");
  }

  // The find bar: the box, how many, up and down, earlier messages, close.
  findBar(t, rows) {
    const matches = this.findMatches(rows);
    const total = matches.reduce((n, m) => n + m.n, 0);
    const q = this.findQuery();
    const count = !q ? "" : total ? `${Math.min(this.findIdx, total - 1) + 1} of ${total}` : WORDS.noMatches;
    const icon = (id, path, fn) => div().id(id).size(22).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
      .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); fn(cx); cx.notify(); })
      .child(svg(path).size(14));
    const take = (fn) => (_e, cx) => { fn(cx); cx.stop_propagation(); cx.notify(); };
    return h_flex().id("chat-find").flex_none().w_full().h(40).px(12).gap(8).items_center().border_b(1).border_color(t.border).bg(t.background)
      .key_context("chat_find")
      .on_action("chat_find_close", take((cx) => this.closeFind(cx)))
      .on_action("chat_find_next", take((cx) => this.findStep(1, rows, cx)))
      .on_action("chat_find_prev", take((cx) => this.findStep(-1, rows, cx)))
      .child(svg("mods/chat/search.svg").size(14).flex_none().text_color(t.dim))
      .child(Input.new(this.findBox).flex_1().text_size(13).text_color(t.foreground))
      .child(div().flex_none().font_family(settings().font_family ?? "JetBrains Mono").text_size(11.5).text_color(t.dim).child(count))
      .when(Boolean(this.start), (el) => el.child(h_flex().id("find-earlier").h(22).px(8).flex_none().items_center().rounded(6).cursor_pointer()
        .text_size(12).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); this.loadEarlier(cx); })
        .child(this.loadingEarlier ? "Loading…" : WORDS.searchEarlier)))
      .child(icon("find-prev", "mods/chat/chevron-up.svg", (cx) => this.findStep(-1, rows, cx)))
      .child(icon("find-next", "mods/chat/chevron-down.svg", (cx) => this.findStep(1, rows, cx)))
      .child(icon("find-x", "mods/chat/x.svg", (cx) => this.closeFind(cx)));
  }

  // ---- spaces (#shop) -------------------------------------------------------------------------

  // The spaces the agent's machine reaches, from its herdr-task reach map (what tell-assistant
  // follows); none there yet: the spaces on its own machine.
  async loadReach() {
    const r = await exec("sh", ["-c", mentions.REACH_FILE], { on: this.machine }).catch(() => null);
    let graph = null;
    try { graph = JSON.parse(r?.stdout || "null")?.graph ?? null; } catch {}
    const here = graph ? null : (spaces() ?? []).filter((x) => (x.machine ?? null) === (this.machine ?? null))
      .map((x) => ({ id: String(x.id).split("/").pop(), name: x.name, route: "", machine: this.machine ?? "", target: String(x.id).split("/").pop(), assistant: false }));
    this.reach = { from: graph?.core?.name ?? this.machine, spaces: graph ? mentions.reachable(graph) : here };
  }

  // A message's words with each #-mention in plain markdown: its name and machine, and "out of
  // reach" when this agent can't reach that space.
  mentionsIn(text) {
    if (!mentions.hasMention(text)) return text;
    const ids = this.reach ? new Set(this.reach.spaces.map((x) => x.id)) : null;
    const by = new Map((this.reach?.spaces ?? []).map((x) => [x.id, x.machine]));
    const title = (m) => this.mentionableTasks().find((x) => taskRef(x) === m.ref && (!m.folder || x.folder === m.folder))?.title;
    return mentions.plain(text, ids, (m) => by.get(m.id), title);
  }

  // The tasks "@" lists: this folder's, then (an Assistant's) every folder's on its machine.
  mentionableTasks() {
    const seen = new Set(), out = [];
    for (const x of [...(this.tasks ?? []), ...(this.spaceTasks ?? [])]) {
      const k = `${x.folder}|${taskRef(x)}`;
      if (x.ref && !seen.has(k) && !x.archived) { seen.add(k); out.push(x); }
    }
    return out;
  }

  // ---- tasks (#4) -----------------------------------------------------------------------------

  // This folder's tasks, where the agent works (herdr-task; on its machine for a remote agent).
  // Archived ones too (list leaves them out unless --archived): a mention still finds them.
  async loadTasks() {
    const folder = this.t?.foreground?.cwd ?? this.t?.cwd;
    if (!folder) return;
    const args = [...(this.machine ? ["--on", this.machine] : []), "list", "--json", "--folder", folder];
    const [r, old] = await Promise.all([args, [...args, "--archived"]].map((a) => exec("herdr-task", a).catch(() => null)));
    // without what no line here shows; of a brief its start, for the tag a mention sends (core/send.js taskTag)
    const slim = (x, folder) => { const o = { ...x, folder }; for (const k of LIST_DROP) delete o[k]; if (x.prompt) o.prompt = String(x.prompt).slice(0, 500); return o; };
    const tasks = (out) => { try { const d = JSON.parse(out?.stdout ?? "{}"); return (d.tasks ?? []).map((x) => slim(x, d.folder)); } catch { return null; } };
    const now = tasks(r);
    if (now) this.tasks = [...now, ...(tasks(old) ?? [])];
  }

  // The tasks a message mentions: by their id (HAT-1, from herdr-task's `ref`) or as #4.
  mentioned(text) {
    const t = String(text ?? "");
    // Every message asks on every render: kept per text until the task list changes (HERD-94).
    // No list yet (an ended agent's chat never loads one, GitHub #779): still a Map, not undefined === undefined.
    if (!this.mentions || this.mentionsOf !== this.tasks) { this.mentionsOf = this.tasks; this.mentions = new Map(); }
    const known = this.mentions.get(t);
    if (known) return known;
    // core/send.js: the same matching as the web app's
    const found = mentionedIn(t, this.tasks);
    if (this.mentions.size > 1000) this.mentions.clear();
    this.mentions.set(t, found);
    return found;
  }

  // One tag line per task the message mentions, for the agent: what it is and where.
  taskTags(text) {
    return this.mentioned(text).map((x) => taskTag(x, taskRef(x))).join("");
  }

  // ---- task news (an Assistant's chat) --------------------------------------------------------
  // As other news (DECISIONS, Task news): each thing that happens to one of the space's tasks is
  // one slim line in the timeline at its moment (started, needs you, ready, done, ...), never
  // rewritten after. A worker's ask is answered on its card, just under its needs-you line.

  // The space whose Assistant this chat is (its coordinator's label), else null: a worker's
  // thread or any other agent shows no task rows.
  assistant() {
    const l = this.t?.labels ?? {};
    if (this.thread || (l["herdr.role"] !== "coordinator" && this.role !== "coordinator")) return null;
    return l["herdr.coordinator.space"] ?? l["herdr.space"] ?? null;
  }

  // Every folder's tasks on its machine (herdr-task list --all): a space's tasks can be in any
  // folder, not only where its Assistant runs.
  // `after`: an action's time, to get a read that began then or later. True when what the news lines show changed.
  async loadSpaceTasks(after = 0) {
    const groups = await readAll(this.machine, { after });
    if (!groups || groups === this.tasksFrom) return false;
    const was = this.taskSig();
    this.tasksFrom = groups;
    this.spaceTasks = groups.flatMap((g) => (g.tasks ?? []).map((x) => (x.folder === g.folder ? x : { ...x, folder: g.folder })));
    return this.taskSig() !== was;
  }

  taskSig() {
    return (this.spaceTasks ?? []).map((x) => `${x.ref}:${x.status}:${x.ask ? "q" : ""}:${x.why ?? ""}:${x.report?.text ?? ""}:${x.report?.left ?? ""}`).join("|");
  }

  // The lines: { inline: news item id → its row, extra: [{ at, row }] }. Herdr's news to the
  // Assistant (its <herdr-news> lines, log.js) says needs you, ready, done, failed and gone quiet;
  // a start is the task's `started`; a ready or done the news never said here (before this
  // session's log, or not sent) is the task's own ready_at / done_at.
  newsLines(items) {
    const space = this.assistant();
    const inline = new Map(), extra = [];
    if (!space) return { inline, extra };
    // A space's tasks make hundreds of lines: the last render's, unless what they're made of
    // changed (HERD-94: a render past Herdr's 50 ms is stopped).
    const sig = [space, this.spaceTasks, items, items.length, items[items.length - 1]?.id, this.start,
      (this.wasks ?? []).map((a) => a.ref).join(","), [...this.accepting].join(","), [...this.askBusy].join(",")];
    if (this.newsMemo?.sig.every((v, i) => v === sig[i])) return this.newsMemo.out;
    const tasks = new Map();
    for (const x of this.spaceTasks ?? []) if ((x.space ?? x.queue?.space) === space && x.ref && !tasks.has(x.ref)) tasks.set(x.ref, x);
    const all = [], said = new Set();
    for (const it of items) if (it.kind === "news") { said.add(`${it.ref}:${it.event}`); all.push(it); }
    // Placed before what this chat has loaded: shown once it's scrolled back to (the top).
    const first = items.find((x) => x.at)?.at ?? 0;
    for (const [ref, x] of tasks) for (const [event, at] of [["started", x.started], ["ready", x.ready_at], ["done", x.done_at]]) {
      if (!Number.isFinite(at) || said.has(`${ref}:${event}`) || (at < first && this.start !== 0)) continue;
      all.push({ id: `tn:${ref}:${event}:${at}`, at, ref, event, text: "", made: true });
    }
    all.sort((a, b) => a.at - b.at);
    const last = new Map(), lastReady = new Map(), lastAsk = new Map();
    for (const e of all) { last.set(e.ref, e); if (e.event === "ready") lastReady.set(e.ref, e); if (e.event === "ask") lastAsk.set(e.ref, e); }
    this.needsAt = new Map();
    for (const e of all) if ((e.event === "needs-you" || e.event === "failed") && Number.isFinite(e.at)) this.needsAt.set(e.ref, [...(this.needsAt.get(e.ref) ?? []), e.at]);
    const order = [], ordered = new Set();
    for (const e of all) {
      const x = tasks.get(e.ref);
      if (!ordered.has(e.ref)) { ordered.add(e.ref); order.push(e.ref); }
      const asks = (this.wasks ?? []).some((a) => a.ref === e.ref);
      // Needs you, still: its words in red, and its card open just under it.
      const live = e.event === "ask" ? askWaits(e, x, lastAsk) : last.get(e.ref) === e && (e.event === "needs-you" || e.event === "failed") && (x?.status === "needs" || asks);
      // Accept on the newest ready line while the task is still Ready.
      const accept = lastReady.get(e.ref) === e && x?.status === "ready" && !asks;
      const words = newsWords(e, x);
      // A worker's ask (<herdr-ask>) still waiting: the button for what it wants, else its suggested answer (SF-61's card).
      const worker = (x?.live ?? []).find((a) => a.role === "worker")?.address ?? null;
      let act = x?.folder ? askAct(words, live) : null;
      if (act === "suggest" && (!worker || this.machine)) act = null;
      const row = { kind: "tasknews", id: e.id, ref: e.ref, task: x ?? null, taskId: x?.id ?? null, folder: x?.folder ?? null, title: x?.title ?? "",
        ...words, live, asks: live && asks && !words.ask, accept, act, worker, busy: accept ? this.accepting.has(e.ref) : Boolean(act) && this.askBusy.has(e.ref) };
      if (e.made) extra.push({ at: e.at, row }); else inline.set(e.id, row);
    }
    this.taskOrder = order;
    this.newsMemo = { sig, out: { inline, extra } };
    return { inline, extra };
  }

  // A news line's words: core/chat-view.js newsWords(), as the web app's chat has them.

  // A task chip: its dialog, else (the task unknown) the task list in the Tasks panel.
  // k: the task itself, when known (ids repeat across folders).
  openTask(id, k = null) {
    const x = k ?? this.tasks?.find((t) => String(t.id) === String(id));
    const live = x?.live ?? [];
    const worker = (live.find((a) => a.role === "worker") ?? (live.some((a) => a.role) ? null : live[0]))?.address;
    if (worker) { this.openThread({ terminal: worker, task: taskRef(x), title: x.title }); return; }
    if (x) {
      // No agent at work: its dialog all the same, on its last agent's conversation, or why there is none.
      const last = x.agents?.[x.agents.length - 1];
      const at = last?.address ? (this.machine && !String(last.address).includes("/") ? `${this.machine}/${last.address}` : last.address) : null;
      openTaskDialog({ terminal: at, task: taskRef(x), title: x.title,
        key: { machine: this.machine ?? null, folder: x.folder ?? null, worktree: x.worktree, slug: null, id: x.id },
        log: at && last.log ? { path: last.log, kind: last.agent ?? null } : null,
        note: at ? null : "This task hasn't started." });
      return;
    }
    run("layout.select", { stack: "panel-body", child: "tasks" });
    backToTasks();
    run("layout.show", { id: "panel" });
  }

  // A worker's thread ({ terminal, task, title }): its chat in the task's dialog (panel.js), never a pane beside this chat.
  openThread(req) {
    openTaskThread(req.terminal, req.task, req.title);
  }

  // A pane, wherever it is: its space and tab shown, then the pane focused.
  revealPane(pane) {
    const p = panes().find((x) => x.pane === pane);
    if (!p) return;
    const s = spaces().find((x) => x.tabs.some((t) => t.id === p.tab));
    if (s && !s.active) run("space.select", { id: s.id });
    run("tab.select", { id: p.tab });
    run("pane.focus", { pane });
  }

  // A reply's reference was clicked: the message it answers, scrolled to and lit up a moment
  // (the light fades natively: one flip of its target, no timer driving frames).
  goTo(to, before, rows) {
    const i = rows.findIndex((r) => r.id === before);
    const target = [...rows.slice(0, i < 0 ? rows.length : i)].reverse().find((r) => (r.kind === "user" || r.kind === "agent") && r.text && names(r.text, String(to).slice(0, 60)));
    if (!target) return;
    this.pinned = false;
    // A jump into a folded reply opens it.
    if (target.blk) this.unfolded.add(target.blk);
    this.scroll.scroll_to_item(rows.indexOf(target), "center");
    this.flash = { id: target.id, on: true };
  }

  // ---- leaving, closing ---------------------------------------------------------------------

  // Back to the terminal: the header's switch (pane-chat) puts the agent's terminal back in
  // this pane's spot. It acts on the focused pane, so focus this one first.
  toTerminal() {
    // A thread's worker has no pane: the Tasks panel's header switches to its terminal there.
    if (this.thread) { if (!this.ended) requestWorkerTerminal(this.addr); return; }
    // One more tab isn't the agent's place either: its terminal opens over it.
    if (this.extra) { if (this.addr && !this.ended) run("terminal.peek", { terminal: this.addr }); return; }
    const mine = this.myPane();
    if (!mine) return;
    run("pane.focus", { pane: mine });
    run("pane-chat.toggle");
  }

  // An Assistant whose agent ended after it ran: its session can be resumed (restartAssistant()).
  resumable() {
    return Boolean(!this.thread && !this.inner && this.assistant() && this.addr && this.path && agent.sessionOf(this.kind, this.path));
  }

  // The Coordinator tab's chat empty again, ready to start the next Assistant.
  startFresh() {
    this.endedAssistant = false;
    this.addr = null; this.path = null; this.reset(); this.phase = "fresh";
  }

  // Restart Assistant, after its agent ended (GitHub #1039): the same conversation resumed, with its flags, parked
  // behind this chat, which follows it (as the model picker's restart does).
  restartAssistant(cx) {
    const mine = this.myPane() ?? this.lastPane;
    if (this.restarting || !mine || !this.addr) return;
    // what it restarts, read now (#1108): "Start a new one" pressed while hc answers empties the chat, and that wins
    const addr = this.addr, kind = this.kind, path = this.path;
    this.restarting = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["get", addr, "--json"]);
        if (this.addr !== addr || this.phase === "fresh") { this.restarting = false; cx.notify(); return; }
        let t = null;
        try { t = JSON.parse(r.stdout || "null"); } catch {}
        if (!t || t.error) throw new Error("Its old terminal is gone. Start a new Assistant instead.");
        const session = agent.sessionOf(kind, path);
        const argv = agent.resumeArgv(kind, LS.pickedArgv(t.labels, session, kind, this.argv ?? t.argv ?? [kind]), session);
        this.swapping = true;
        const next = await agent.restart(t, { argv, resume: true, base: argv }, mine);
        this.endedAssistant = false;
        this.follow_to(next);
        this.note = { id: `note-${Date.now()}`, text: "Restarted. The conversation continues." };
        cx.timer.after(6000, (cx) => { this.note = null; cx.notify(); });
        cx.spawn(async (cx) => this.follow(cx));
      } catch (e) {
        toast({ title: "The Assistant didn't restart", body: plainError(e), level: "error" });
      }
      this.swapping = false;
      this.restarting = false;
      cx.notify();
    });
  }

  // Ctrl+C in the chat's own view (quit.js): the first press shows a line by the box, a second one closes the chat. A key
  // that is someone else's (copying, the find field, the "/" list, dictation, a card's box) goes on to them.
  quitKey(cx) {
    const mac = window()?.platform === "macos";
    const sel = this.focused ? this.box.selected_range() : null;
    if (this.quitBarred() || notOurs({ mac,
      find: this.finding && this.findFocused,
      slash: this.focused && this.suggestions().length > 0,
      dictating: this.dict.state !== "idle",
      // (typing alone can outlive its box, which goes with no blur: holdsKeys() asks whether it is still there)
      card: [this.cards, this.workerCards, this.codexCards, this.secretCards].some((c) => c?.typing && c.holdsKeys()),
      boxSelected: Boolean(sel) && sel.start !== sel.end,
      textSelected: this.textSelected })) {
      this.twice.clear();
      cx.propagate();
      cx.notify();
      return;
    }
    cx.stop_propagation();
    const now = Date.now(), press = this.twice.press(now);
    if (press === "held") return;
    if (press === "second") this.quitChat();
    else cx.timer.after(TWICE, (cx) => { if (this.twice.armed === now) { this.twice.clear(); cx.notify(); } });
    cx.notify();
  }

  // The project's lead isn't closed from its tab (lead-tab.js), so no key of its chat offers to.
  quitBarred() {
    if (this.thread) return false;
    const tab = panes().find((p) => p.pane === this.myPane())?.tab;
    return !tab || Boolean(pinnedLead(tab));
  }

  // A thread is a view only: it closes, the worker runs on. Else as the tab's own close (tabs-tasks.close: it asks when
  // an Assistant has workers, or for a space's last tab); in a tab with other panes only this one, as Close pane does.
  quitChat() {
    if (this.inner) { if (openDialog()) closeTaskDialog(); else backToTasks(); return; }
    if (this.thread) { const mine = props()?.overlay; if (mine) closeOverlay(mine); return; }
    const pane = this.myPane(), tab = panes().find((p) => p.pane === pane)?.tab;
    if (panes().some((p) => p.tab === tab && p.pane !== pane)) run("pane.close", { pane });
    else if (focused()?.tab === tab) run("tabs-tasks.close");
  }

  quitLine(t) {
    if (this.twice.armed === null) return null;
    return div().id("chat-quit").flex_none().w_full().max_w(COLUMN + 28).mx_auto().px(18).pt(6).text_size(12).text_color(t.dim)
      .child(WORDS.quitAgain);
  }

  // The agent ended: its pane would have closed, so this one does.
  closeSelf() {
    // In the task's dialog the chat stays to read; in the Tasks panel, back to the list.
    if (this.inner) { if (!openDialog()) backToTasks(); return; }
    const mine = this.myPane() ?? this.lastPane;
    if (mine) run("pane.close", { pane: mine });
  }

  // ---- message actions ----------------------------------------------------------------------

  // The column's left and right edges in the pane, for the action buttons under messages.
  edges() {
    const outer = Math.min(this.width, COLUMN + 36);
    const left = (this.width - outer) / 2 + 18;
    return { left, right: left + outer - 36 };
  }

  // A message's band, every part in order with its left edge in the pane: { what, x, w,
  // hover (shown only on hover), pill? }. The time takes a fixed width, so the places never
  // depend on how its digits draw.
  barLayout(bar) {
    const { left, right } = this.edges();
    const time = clock(bar.at);
    const parts = [];
    let at = 0;
    const add = (what, w, gap, more = {}) => { at += parts.length ? gap : 0; parts.push({ what, x: at, w, ...more }); at += w; };
    // Many pills in a narrow pane: the time goes first, so the row stays inside the column.
    const room = right - left, timeW = time ? (time.length > 5 ? 82 : 38) + ACT_GAP : 0;
    const need = bar.acts.length * (ACT + ACT_GAP) + ACT + (bar.pills?.length ?? 0) * (PILL + PILL_EDGE);
    // Reactions off (an add-on): no smiley; the pills already there still show.
    const order = bandOrder(bar.side, bar.acts, { time: Boolean(time) && need + timeW <= room, react: addonOn("reactions") });
    for (const what of order) {
      if (what === "time") add("time", timeW - ACT_GAP, ACT_GAP, { hover: true, text: time });
      // The pills PILL_GAP apart, PILL_EDGE from what comes before or after them.
      else if (what === "pills") (bar.pills ?? []).forEach((p, i) => add(`pill:${p.emoji}`, PILL, i ? PILL_GAP : PILL_EDGE, { pill: p }));
      else add(what, ACT, what === "react" && bar.side !== "user" ? PILL_EDGE : ACT_GAP, { hover: true });
    }
    const x0 = bar.side === "user" ? right - at : left;
    for (const p of parts) p.x += x0;
    return { x: x0, w: at, parts };
  }

  // Which part of a band the press was on (rows take no handlers of their own): the band is a
  // row of its own, so the list names it exactly; across, barLayout()'s places. The time
  // isn't a button.
  hitBar(row) {
    const x = this.press?.x;
    if (row.kind !== "band" || x === undefined || Date.now() - (this.press?.at ?? 0) > 3000) return null;
    const p = this.barLayout(row.bar).parts.find((p) => p.what !== "time" && x >= p.x && x <= p.x + p.w);
    if (p) this.hitLeft = p.x;
    return p?.what ?? null;
  }

  act(row, what, cx) {
    if (!what) return;
    // row: a message's bar ({ id, of, target, text, side, acts }) or its footer row.
    if (what === "copy") this.copy(row.text, row.id, cx);
    if (what === "reply") {
      const t = row.text.replace(/\s+$/, "");
      this.quote = { text: t.length > 280 ? t.slice(0, 279).trimEnd() + "…" : t };
      this.box.focus();
      this.saveSoon(cx);
    }
    if (what === "rewind") this.rewind(row, cx);
    if (what === "fork") this.fork(cx);
    if (what === "react") { this.keepIcons = row.of; this.openReactions(row, this.hitLeft); }
    // A pill: your reaction on or off.
    if (what.startsWith("pill:")) this.toggleReaction(row.of, row.target, what.slice(5), cx);
  }

  // ---- reactions ------------------------------------------------------------------------------

  // A message's reactions as pills: { emoji, you, agent }, the log's word with yours just sent.
  pills(id) {
    if (!id) return [];
    const list = [...(this.conv?.reactions?.get(id) ?? [])];
    const mine = this.myReacts.get(id);
    if (mine) for (const [emoji, on] of mine) {
      const i = list.findIndex((r) => r.by === "you" && r.emoji === emoji);
      if (on && i < 0) list.push({ emoji, by: "you" });
      if (!on && i >= 0) list.splice(i, 1);
    }
    const by = new Map();
    for (const r of list) {
      const p = by.get(r.emoji) ?? { emoji: r.emoji, you: false, agent: false };
      p[r.by === "you" ? "you" : "agent"] = true;
      by.set(r.emoji, p);
    }
    return [...by.values()];
  }

  // The emoji picker (mods/chat-react), anchored to the button that was pressed: its left edge
  // at the button's, above it when there is room, else below; inside the pane's window area.
  openReactions(row, anchor) {
    const W = 360, H = 420;
    const p = this.pressWin, local = this.press;
    let at = "pointer";
    if (p && local?.rx !== undefined) {
      // In the window's pixels (pressWin's): the chat's own numbers are at zoom 1.
      const z = zoomOf();
      const paneX = p.x - local.rx, paneY = p.y - (local.ry ?? 0);
      const left = anchor !== undefined && anchor !== null ? anchor * z : local.rx;
      const x = Math.max(8, Math.min(paneX + left, paneX + this.width * z - W - 8));
      const rowTop = p.y - 14, rowBottom = p.y + 14;
      const y = rowTop - H - 4 >= 8 ? rowTop - H - 4 : Math.min(rowBottom + 4, paneY + (this.height ?? 800) * z - H - 8);
      at = { x, y: Math.max(8, y) };
    }
    const fr = this.frequent(18);
    openOverlay({ mod: "chat-react", kind: "popup", width: W, height: H, at,
      props: { pane: this.myPane(), target: row.of, text: row.target, height: H, width: W,
        frequent: [...fr, ...FREQUENT.filter((e) => !fr.includes(e))].slice(0, Math.max(FREQUENT.length, fr.length)),
        mine: this.pills(row.of).filter((p) => p.you).map((p) => p.emoji) } });
  }

  // How often and how lately you used each emoji (data/chat-emoji-uses.json): Slack's
  // frecency, each of the last ten uses weighed by how long ago it was.
  frequent(n) {
    const H = 3600000, now = Date.now();
    const weight = (age) => [[4 * H, 100], [24 * H, 80], [72 * H, 60], [168 * H, 40], [720 * H, 20], [2160 * H, 10]].find(([upTo]) => age <= upTo)?.[1] ?? 0;
    const score = (u) => (u.t?.length ? (u.n * u.t.reduce((s, t) => s + weight(now - t), 0)) / u.t.length : 0);
    return Object.entries(this.uses ?? {}).map(([e, u]) => [e, score(u)]).filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1]).slice(0, n).map(([e]) => e);
  }


  useEmoji(emoji) {
    const u = this.uses[emoji] ?? { n: 0, t: [] };
    this.uses = { ...this.uses, [emoji]: { n: u.n + 1, t: [Date.now(), ...u.t].slice(0, 10) } };
    fs.mkdir(`${appHome()}/data`, { recursive: true }).then(() => fs.writeFile(`${appHome()}/data/chat-emoji-uses.json`, JSON.stringify(this.uses))).catch(() => {});
  }

  // Your reaction on (or off) a message: one tag line to the agent, shown at once.
  // While the agent waits on the person (a menu, a question), it waits in the queue instead.
  toggleReaction(id, text, emoji, cx) {
    const on = !this.pills(id).some((p) => p.emoji === emoji && p.you);
    const mine = new Map(this.myReacts.get(id) ?? []);
    mine.set(emoji, on);
    this.myReacts.set(id, mine);
    if (on) this.useEmoji(emoji);
    const line = reactionLine(emoji, text, on);
    const st = this.status();
    if (st === "blocked" || this.asks.length) {
      this.hold({ id: newId("r"), text: line, files: [], quote: null, raw: true, label: on ? `${emoji} reaction` : `${emoji} reaction removed` });
    } else personHc(["send", this.addr, line]);
    cx.notify();
  }

  copy(text, id, cx) {
    cx.write_to_clipboard(text);
    this.copied = id;
    cx.timer.after(1500, (cx) => { if (this.copied === id) { this.copied = null; cx.notify(); } });
  }

  // The CLI's own rewind, on that message as nearly as it can: Claude Code's /rewind lists
  // the prompts with the newest last (Up once per later prompt); Codex's Esc Esc browses the
  // transcript from the last prompt (Left once per later prompt). Then the terminal shows it.
  rewind(row, cx) {
    if (this.status() === "working") { toast({ title: "The agent is working", body: "Stop it first, then rewind.", level: "info" }); return; }
    const users = (this.conv?.items ?? []).filter((x) => x.kind === "user" && !x.from && !/^\//.test(x.text ?? ""));
    const i = users.findIndex((u) => u.id === row.of);
    const back = i < 0 ? 1 : users.length - i;
    cx.spawn(async (cx) => {
      if (this.kind === "claude") {
        await personHc(["send", this.addr, "/rewind"]);
        await cx.sleep(700);
        await hc(["keys", this.addr, ...Array(back).fill("up")]);
      } else {
        await hc(["keys", this.addr, "esc", "esc"]);
        await cx.sleep(500);
        if (back > 1) await hc(["keys", this.addr, ...Array(back - 1).fill("left")]);
      }
      this.toTerminal();
    });
  }

  // A copy of this conversation, continued in a new tab of this space (the CLI's own fork).
  fork(cx) {
    const session = agent.sessionOf(this.kind, this.path);
    if (!session) { toast({ title: "Can't fork", body: "This conversation has no saved session.", level: "info" }); return; }
    const tab = panes().find((p) => p.pane === this.myPane())?.tab;
    const space = spaces().find((s) => s.tabs.some((x) => x.id === tab));
    const folder = this.t?.foreground?.cwd ?? this.t?.cwd ?? undefined;
    const args = { space: space?.id, folder, argv: agent.forkArgv(this.kind, LS.pickedArgv(this.t?.labels, session, this.kind, this.argv), session) };
    // #1050: the task's agent still runs in that folder: a fork would be a second agent there, so ask first
    if (agent.liveTaskAgent(this.t, terminals())) {
      const ask = agent.FORK_LIVE;
      openOverlay({ mod: "confirm-chat", kind: "dialog", width: 420, height: 188, props: { title: ask.title, detail: ask.detail,
        verb: ask.verb, cancel: ask.cancel, command: { name: "tab.new", args } } });
      return;
    }
    run("tab.new", args);
  }

  // ---- dictation ----------------------------------------------------------------------------

  // Ctrl+Shift+D, the mic button and Done: start recording, or stop and write it down (into the box, to edit).
  toggleDictation(cx) {
    if (this.dict.state === "writing") return;
    if (this.dict.state === "recording") return this.finishDictation(cx);
    cx.spawn(async (cx) => this.dictFlow.mic(cx));
  }

  // Stops the recording and writes it down. `send` ({ hold }, Enter's): sent once written, also when asked while it is
  // already being written; Try again's writing only ever goes into the box.
  finishDictation(cx, send = null) {
    if (this.dict.state === "writing") {
      if (send && !this.dict.retrying) this.sendWhenWritten(send);
      return;
    }
    if (this.dict.state !== "recording") return;
    cx.notify();
    const writing = this.dict.n, talk = this.talk;
    this.dictSend = null;
    if (send) this.sendWhenWritten(send);
    const moved = this.watchBox();  // at Done: writing it down takes a while
    // a slow writing says so
    cx.spawn(async (cx) => { await cx.sleep(DICT_SLOW); if (this.dict.state === "writing" && this.dict.n === writing) cx.notify(); });
    // (kept: a chat that closes meanwhile still gets the words, keepDictated())
    const written = (this.written = this.dict.stop());
    this.writingFor = talk;
    cx.spawn(async (cx) => {
      cx.notify();
      const text = await written;
      if (this.closed) return;
      const want = this.dictSend?.n === writing ? this.dictSend : null;
      if (want) this.dictSend = null;
      if (text.trim()) {
        // The chat moved to another conversation meanwhile (an Assistant's new lead): into that one's own draft.
        if (talk && this.talk !== talk) await this.draftDictated(talk, text);
        else {
          const send = want && this.untouched(want);
          // the words go after what was typed, not under a new line Ctrl+Enter left there
          const v = this.box.value();
          if (want && /\n$/.test(v)) this.box.set_value(v.replace(/\n+$/, ""));
          this.insertDictated(text, cx);
          if (send) this.send(cx, want.hold);
        }
      }
      this.takeBox(cx, undefined, moved);
      this.dictFlow.stopped(cx);
    });
  }

  // The chat closes while its recording is written down (another task picked, the task's dialog closed): the words go
  // into its draft, unsent. Not on the box's cx, which goes with it. False: nothing to wait for.
  keepDictated() {
    const talk = this.writingFor;
    if (this.dict.state !== "writing" || this.dict.retrying || !talk) return false;
    // (one this computer couldn't write down is dropped, as closing drops a recording: no card is left to try it from)
    this.written.then(async (text) => { this.dict.discard(); if (text.trim()) await this.draftDictated(talk, text); }).catch(() => {});
    return true;
  }

  // Enter's wish, with what the box held then: sent only while all of it is still so (untouched()).
  sendWhenWritten({ hold }) {
    this.dictSend ??= { n: this.dict.n, hold, text: this.box.value().replace(/\n+$/, ""), files: this.files.map((f) => f.path).join("\n"),
      quote: this.quote?.text ?? null, talk: this.talk, moved: watch() };
  }

  // The person neither went elsewhere (another pane or field) nor changed what goes with it, and the box is still a
  // box to send from.
  untouched(want) {
    return !want.moved() && this.talk === want.talk && this.box.value().replace(/\n+$/, "") === want.text
      && this.files.map((f) => f.path).join("\n") === want.files && (this.quote?.text ?? null) === want.quote
      && !this.call && !(this.ended && (this.thread || this.extra));
  }

  // At the end of that conversation's draft, as the copies that show it now have it.
  async draftDictated(talk, text) {
    const now = this.drafts.all.get(talk.key) ?? talk, d = now.now;
    now.put({ ...d, text: d.text && !/\s$/.test(d.text) ? `${d.text} ${text}` : d.text + text }, null);
    await now.save();
    for (const c of now.copies ?? []) if (!c.closed && !c.asleep) c.onTold?.();
  }

  // Into the box where the cursor is (the box is the text's place either way), a space after the words before it when
  // the cursor is at the end.
  insertDictated(text, cx) {
    const v = this.box.value();
    if (!v.trim()) this.box.set_value(text);
    else {
      const at = this.box.selected_range?.();
      this.box.replace(at?.start === v.length && !/\s$/.test(v) && !/^\s/.test(text) ? ` ${text}` : text);
    }
    this.saveSoon(cx);
  }

  async recordDictation(cx, langs) {
    note("feature", { type: "dictation" });
    // Enter and Esc are the box's while it records: the keyboard goes there (the mic was pressed in this chat).
    this.takeBox(cx);
    await this.dict.start(langs);
    cx.notify();
    // The mic's level for the wave, while recording.
    await this.followLevels(cx, () => this.dict.level(), () => this.dict.state === "recording");
  }

  // Cancel: the recording goes, the box stays as it was.
  cancelDictation(cx) {
    this.dict.cancel();
    this.box.focus();
    cx.notify();
  }

  // While recording, the box's bottom row is the recording (the shared live row): the red X
  // throws it away, the mic's level, "Recording" and the time, Done in Send's spot. After Done
  // the mic and the wave stop at once: a calm spinner and "Writing…" until the words land (saying
  // so after DICT_SLOW), the red X still drops it. The typed text stays above.
  // Beside the check mark it says what the keys do, when the row has room.
  recordingRow(t) {
    const sized = (row) => row.on_size_change((size, cx) => { const w = unzoom(size.width); if (Math.abs((this.recW ?? 0) - w) > 2) { this.recW = w; cx.notify(); } });
    const keys = (this.recW ?? 0) >= REC_HINT_AT
      ? div().flex_none().text_size(11.5).text_color(t.dim).child(this.dict.retrying ? "Esc cancels" : "Enter sends · Esc cancels") : null;
    if (this.dict.state !== "writing") return sized(this.liveRow(t, "chat-rec",
      this.round("rec-x", "mods/chat/x.svg", t, "danger", (cx) => this.cancelDictation(cx)),
      "Recording", true, this.dict.started ?? Date.now(),
      this.round("rec-done", "mods/chat/check.svg", t, "call", (cx) => this.toggleDictation(cx)), keys));
    const slow = Date.now() - (this.dict.doneAt || Date.now()) >= DICT_SLOW;
    return sized(h_flex().id("chat-rec").w_full().h(44).flex_none().px(8).gap(12).items_center())
      .child(this.round("rec-x", "mods/chat/x.svg", t, "danger", (cx) => this.cancelDictation(cx)))
      .child(h_flex().id("chat-rec-writing").flex_1().min_w(0).gap(8).items_center()
        .child(svg("mods/workspace-chrome/spinner.svg").size(14).flex_none().text_color(t.dim).spin(900))
        .child(div().truncate().text_size(12.5).font_medium().text_color(t.muted).child(slow ? "Taking longer than usual…" : "Writing…")))
      .when(Boolean(keys), (el) => el.child(keys))
      .child(this.round("rec-done", "mods/chat/check.svg", t, "off", null));
  }

  // ---- voice call ---------------------------------------------------------------------------

  get callDir() { return `${appHome()}/data/chat-voice/${safe(this.originKey)}`; }

  toggleCall(cx) {
    if (this.call) { cx.spawn(async (cx) => { await this.hangup(); cx.notify(); }); return; }
    if (!addonOn("calls")) return;   // the experiment is off: no key, button or other mod starts one
    if (this.dict.state === "recording") this.dict.cancel();
    this.call = { phase: "connecting", who: null, muted: false, error: null, started: Date.now() };
    note("feature", { type: "voice-call" });
    if (shared("chat.callError")) setShared("chat.callError", null);
    this.callShared();
    cx.timer.after(0, (cx) => takeKeys(cx, this.callFocus, () => { if (this.call) this.callFocus.focus(); }));
    const call = this.call;
    cx.spawn(async (cx) => this.followLevels(cx, async () => {
      const v = Number((await readTextFile(`${this.callDir}.level`).catch(() => null)) ?? 0);
      return Number.isFinite(v) ? v : 0;
    }, () => this.call === call));
    cx.spawn(async (cx) => this.runCall(cx));
  }

  async runCall(cx) {
    const dir = this.callDir;
    const keyFile = `${appHome()}/secrets/elevenlabs.env`;
    const ok = await exec("sh", ["-c", 'grep -q "^[[:space:]]*\\(export[[:space:]]*\\)\\{0,1\\}ELEVENLABS_API_KEY=." "$1" 2>/dev/null && echo yes', "x", keyFile]);
    // Or kept in Settings › Secrets (Everywhere), here or on the machine that keeps the secrets: voice.ts reads it
    // itself. The help only when that machine truly has none: one that can't be asked now (entries() fails) lets the
    // call try, and voice.ts says it can't reach it.
    const list = ok.stdout.trim() === "yes" ? null : await secrets.entries().catch(() => null);
    const kept = !list || list.some((e) => e.name === "ELEVENLABS_API_KEY" && e.scope === "everywhere");
    if (!kept) {
      this.call = null;
      this.callHelp = true;
      this.callShared();
      cx.notify();
      return;
    }
    this.callHelp = false;
    // the voice agent's screen tool reads and acts on this window (call-screen.js): refs start again each call
    this.callScreen = new CallScreen(this);
    const name = `${agent.NAMES[this.kind] ?? "the agent"}`;
    await exec("sh", ["-c", 'rm -rf "$1" "$1.level" && mkdir -p "$1/in" && touch "$1/alive"', "x", dir]);
    this.callRecent();
    this.callWhereWas = null;
    // The helper runs beside the app (setsid: not tied to this mod's exec; macOS has no setsid: its own process group
    // and no hangup instead); it ends itself when the chat stops touching `alive`.
    await exec("sh", ["-c", BUN_PATH + 'if command -v setsid >/dev/null 2>&1; then setsid bun "$2" "$1" "$3" "$4" </dev/null >"$1/log" 2>&1 & else set -m; nohup bun "$2" "$1" "$3" "$4" </dev/null >"$1/log" 2>&1 & fi', "x", dir, `${appHome()}/mods/chat/voice.ts`, this.addr, name]);
    return this.followCall(cx);
  }

  // SHEP-173: a call still on from before this copy of the chat started (the chat mod reloaded on an update, which
  // used to end it 20 s later: nobody touched `alive`): this copy carries on with it. Only once nobody else touched
  // `alive` for a few seconds (another copy of this chat that runs it does every 4 s), and only one copy (owner).
  async adoptCall(cx) {
    if (this.call || !this.addr) return;
    // Voice calls went off while the mod reloaded (an update): the one left behind is told to end
    if (!addonOn("calls")) return this.callSay({ type: "hangup" });
    const dir = this.callDir;
    let st = null;
    try { st = JSON.parse((await readTextFile(`${dir}/state.json`)) ?? "null"); } catch { return; }
    if (!st || st.phase === "ended" || !Number.isInteger(st.pid)) return;
    const age = await exec("sh", ["-c", 'kill -0 "$1" 2>/dev/null || exit 1; m=$(stat -c %Y "$2" 2>/dev/null || stat -f %m "$2" 2>/dev/null) || exit 1; echo $(( $(date +%s) - m ))', "x", String(st.pid), `${dir}/alive`]);
    const secs = Number(age.stdout?.trim());
    if (age.code !== 0 || !Number.isFinite(secs) || secs < 6 || secs > 17) return;
    const me = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    await fs.writeFile(`${dir}/owner`, me).catch(() => {});
    await cx.sleep(300);
    if ((await readTextFile(`${dir}/owner`).catch(() => null)) !== me || this.call) return;
    await exec("touch", [`${dir}/alive`]);
    this.call = { phase: st.phase, doing: st.doing ?? "", who: null, muted: Boolean(st.muted), error: null, started: Number(st.since) || Date.now(), pid: st.pid, said: st.said ?? "" };
    this.callScreen = new CallScreen(this);
    this.callWhereWas = null;
    this.callShared();
    const call = this.call;
    cx.spawn(async (cx) => this.followLevels(cx, async () => {
      const v = Number((await readTextFile(`${this.callDir}.level`).catch(() => null)) ?? 0);
      return Number.isFinite(v) ? v : 0;
    }, () => this.call === call));
    cx.notify();
    return this.followCall(cx);
  }

  async followCall(cx) {
    const dir = this.callDir;
    const call = this.call;
    let touched = 0, lastStatus = null, seen = new Set((this.conv?.items ?? []).map((x) => x.id));
    while (this.call === call) {
      // switched off (skepr experiments off calls) during the call: it ends, as with End
      if (!addonOn("calls")) { await this.hangup(); cx.notify(); return; }
      const s = await readTextFile(`${dir}/state.json`).catch(() => null);
      let st = null;
      try { st = JSON.parse(s ?? "null"); } catch {}
      if (st) {
        const changed = st.phase !== call.phase || (st.doing ?? "") !== (call.doing ?? "") || st.error !== call.error || (st.who ?? null) !== call.who || (st.said ?? "") !== (call.said ?? "");
        call.phase = st.phase; call.doing = typeof st.doing === "string" ? st.doing.slice(0, 60) : ""; call.error = st.error; call.pid = st.pid; call.who = st.who ?? null; call.said = st.said ?? "";
        if (changed) { this.callShared(); cx.notify(); }
        if (st.phase === "ended") {
          if (st.error) this.callError(st.error);
          this.call = null; this.callShared(); cx.notify();
          return;
        }
      } else if (Date.now() - call.started > 15000) {
        const log = (await readTextFile(`${dir}/log`).catch(() => "")) ?? "";
        this.callError(log.trim().split("\n").pop() || "The call helper didn't answer.");
        this.call = null; this.callShared(); cx.notify();
        return;
      }
      // The call's clock ticks once a second; the bar elsewhere knows the call is still on.
      if (Date.now() - (call.beat ?? 0) > 15000) { call.beat = Date.now(); this.callShared(); }
      cx.notify();
      if (Date.now() - touched > 4000) { touched = Date.now(); exec("touch", [`${dir}/alive`]); }
      // The agent's status and its finished replies go to the voice agent.
      const now = this.status();
      if (now !== lastStatus) {
        const prev = lastStatus;
        lastStatus = now;
        this.callSay({ type: "status", status: now, asking: now === "blocked" ? (this.asks[0]?.words?.title ?? this.asking()) : null });
        if (prev === "working" && now !== "working") {
          const fresh = (this.conv?.items ?? []).filter((x) => x.kind === "agent" && !seen.has(x.id));
          if (fresh.length) this.callSay({ type: "reply", text: fresh.slice(-2).map((x) => x.text).join("\n\n") });
        }
        seen = new Set((this.conv?.items ?? []).map((x) => x.id));
      } else if (now !== "working") {
        // A reply written while it wasn't marked working (a quick answer).
        const fresh = (this.conv?.items ?? []).filter((x) => x.kind === "agent" && !seen.has(x.id));
        if (fresh.length) { this.callSay({ type: "reply", text: fresh.slice(-2).map((x) => x.text).join("\n\n") }); fresh.forEach((x) => seen.add(x.id)); }
      }
      // One watch at a time (a new one each second would pile up while the folder is quiet).
      if (this.callWatch?.dir !== dir) {
        const w = { dir, next: watchFolder(dir).catch(() => null).finally(() => { if (this.callWatch === w) this.callWatch = null; }) };
        this.callWatch = w;
      }
      // What the window shows, for the call's "here"; what the voice agent asked to show.
      // (the watch kept before awaiting: one that fires meanwhile clears this.callWatch)
      const woke = this.callWatch.next;
      this.callWhere();
      await this.callNav();
      await within(cx, 1000, woke);
    }
  }

  // What the window shows now, for the voice agent's "here", "this task" (voice.ts reads where.json): the space
  // selected, and the task open in the Tasks panel with its tab. Written only when it changes.
  callWhere() {
    const s = spaces().find((x) => x.active);
    const place = s ? (s.machine && !String(s.id).includes("/") ? `${s.machine}/${s.id}` : String(s.id)) : null;
    const tree = layout();
    const panel = layoutNode(tree, "panel"), thread = shared("tasks.thread");
    const dialog = openDialog();
    const open = dialog ? thread?.task : panel && !panel.hidden && layoutNode(tree, "panel-body")?.active === TASKS_STACK && layoutNode(tree, TASKS_STACK)?.active === THREAD && thread?.task;
    const m = open && String(thread.terminal ?? "").includes("/") ? String(thread.terminal).split("/")[0] : null;
    const TAB = { [THREAD_CHAT]: "chat", [THREAD_TERM]: "terminal", [THREAD_PR]: "pr", [THREAD_BROWSER]: "browser" };
    const tab = dialog ? (dialog.tab === "term" ? "terminal" : dialog.tab) : TAB[layoutNode(tree, THREAD_BODY)?.active] ?? "chat";
    const w = JSON.stringify({ place, task: open ? (m ? `${m}:${thread.task}` : String(thread.task)) : null, tab: open ? tab : null });
    if (w === this.callWhereWas) return;
    this.callWhereWas = w;
    fs.writeFile(`${this.callDir}/where.json`, w).catch(() => {});
  }

  // What the voice agent asked to show (service/voice-tools.ts Nav, written by voice.ts into nav/), done here.
  async callNav() {
    const box = `${this.callDir}/nav`;
    const names = (await fs.readdir(box).catch(() => [])).filter((f) => f.endsWith(".json")).sort();
    for (const f of names) {
      let nav = null;
      try { nav = JSON.parse(await fs.readFile(`${box}/${f}`, "utf8")); } catch {}
      await fs.unlink(`${box}/${f}`).catch(() => {});
      if (!nav) continue;
      // said back by the nav's name (voice.ts waits for it before the voice agent may say it's on screen)
      let ack;
      try { ack = this.voiceNav(nav) ?? { ok: true }; } catch (e) { console.error(`voice nav: ${e?.message ?? e}`); ack = { ok: false, why: "it failed in the window" }; }
      // what the voice opened says why the window changed by itself (SHEP-105): a short quiet toast
      if (ack.ok && nav.kind !== "screen") toast({ title: "Opened by voice", body: voiceOpened(nav), level: "info", timeout: 3500 });
      await fs.mkdir(`${this.callDir}/navved`, { recursive: true }).catch(() => {});
      await fs.writeFile(`${this.callDir}/navved/${f}`, JSON.stringify(ack)).catch(() => {});
    }
  }

  // The voice call's screen tool scrolls this chat (call-screen.js): a few rows at a time, or to an end.
  scrollBy(direction) {
    const n = this.rows().length;
    if (!n || !this.range) return null;
    if (direction === "bottom") { this.pinned = true; this.scroll.scroll_to_bottom(); return "Scrolled the call's chat to the newest"; }
    if (direction === "top") { this.pinned = false; this.scroll.scroll_to_item(0, "top"); return "Scrolled the call's chat to the oldest loaded (older ones load from there)"; }
    const span = Math.max(1, this.range.end - this.range.start);
    const to = direction === "up" ? Math.max(0, this.range.start - span) : Math.min(n - 1, this.range.end + span - 1);
    this.pinned = direction === "down" && to >= n - 1;
    this.scroll.scroll_to_item(to, direction === "up" ? "top" : "bottom");
    return `Scrolled the call's chat ${direction}`;
  }

  scrollWords() {
    const n = this.rows().length;
    if (!n || !this.range) return "";
    return `messages ${this.range.start + 1} to ${Math.min(n, this.range.end)} of ${n} loaded${this.range.end < n ? " (more below)" : ""}${this.range.start > 0 ? " (more above)" : ""}`;
  }

  // What the voice agent asked to show, done in this window: { ok } once done, else { ok: false, why }.
  voiceNav(nav) {
    const spaceOf = (place) => spaces().find((x) => String(x.id) === place || (x.machine && `${x.machine}/${x.id}` === place));
    const no = (why) => ({ ok: false, why });
    if (nav.kind === "screen") return (this.callScreen ??= new CallScreen(this)).act(nav);
    if (nav.kind === "panel") {
      if (nav.panel === "terminal" || nav.panel === "chat") return no("the window switches an Assistant between Chat and Terminal on its own tab, which a call can't reach yet");
      run("layout.select", { stack: "panel-body", child: nav.panel === "artifacts" ? "artifacts" : nav.panel });
      run("layout.show", { id: "panel" });
      return { ok: true };
    }
    if (nav.kind === "space") {
      const sp = spaceOf(nav.place);
      if (!sp) return no("this window doesn't have that space");
      run("space.select", { id: sp.id });
      return { ok: true };
    }
    if (nav.kind === "chat") {
      // the call's own chat: its pane; another chat: its space, or its task's chat in the Tasks panel
      if (nav.addr === this.addr) { const mine = this.myPane() ?? this.lastPane; if (!mine) return no("its pane isn't open"); this.revealPane(mine); return { ok: true }; }
      if (/\/worker$/.test(nav.chat ?? "") && nav.addr) { openTaskThread(nav.addr, nav.chat.slice(0, -7).split(":").pop(), null); showTab("chat", null, false); return { ok: true }; }
      if (String(nav.chat ?? "").startsWith("p:")) { const sp = spaceOf(nav.chat.slice(2).replace(":", "/")); if (!sp) return no("this window doesn't have that space"); run("space.select", { id: sp.id }); return { ok: true }; }
      return no("that chat isn't running");
    }
    if (nav.kind === "task") {
      if (nav.tab === "review" && nav.ref && nav.folder) {
        openOverlay({ mod: "accept-card", kind: "dialog", modal: true, width: 640, height: 640, props: { ref: nav.ref, folder: nav.folder, machine: nav.machine ?? null, title: nav.title } });
        return { ok: true };
      }
      if (!nav.addr) {
        // no agent running: the Tasks panel, searched for it
        setShared("tasks.searchreq", { q: `${nav.ref ?? nav.task} ${nav.title ?? ""}`.trim(), at: Date.now() });
        run("layout.select", { stack: "panel-body", child: TASKS_STACK }); backToTasks(); run("layout.show", { id: "panel" });
        return { ok: true };
      }
      openTaskThread(nav.addr, nav.ref ?? String(nav.task).split(":").pop(), nav.title ?? null);
      // no Files or Changes tab (SHEP-143): the service sends those as pr or chat
      const child = { terminal: THREAD_TERM, pr: THREAD_PR, browser: THREAD_BROWSER }[nav.tab];
      if (openDialog()) showTab(nav.tab === "terminal" ? "term" : child ? nav.tab : "chat", null, Boolean(child));
      else if (child) { if (nav.tab === "terminal") requestWorkerTerminal(nav.addr); run("layout.select", { stack: THREAD_BODY, child }); }
      return { ok: true };
    }
    if (nav.kind === "tasks" || nav.kind === "needs") {
      run("layout.select", { stack: "panel-body", child: TASKS_STACK });
      backToTasks();
      run("layout.show", { id: "panel" });
      // the filter row's chip and the search field, as the Tasks list's own keys set them (mods/tasks)
      const FILTER = { need: "needs", work: "working", ready: "ready", merging: "merging", queued: "queued", scheduled: "scheduled", todo: "todo", done: "done", automations: "automations" };
      const at = Date.now();
      setShared("tasks.filterreq", { key: nav.kind === "needs" ? "needs" : FILTER[nav.filter] ?? "all", at });
      if (nav.kind === "tasks" && nav.search) setShared("tasks.searchreq", { q: String(nav.search), at });
      return { ok: true };
    }
    if (nav.kind === "artifact") { openViewer({ id: nav.artifact, title: nav.title, version: nav.v, latest: nav.v, machine: nav.machine ?? null }); return { ok: true }; }
    if (nav.kind === "settings") { run("app.settings", nav.section ? { section: String(nav.section).toLowerCase() } : {}); return { ok: true }; }
    return no("the window can't show that");
  }

  callSay(m) {
    const dir = this.callDir;
    const name = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}.json`;
    fs.writeFile(`${dir}/in/${name}`, JSON.stringify(m)).catch(() => {});
  }

  // What read_chat tells the voice agent: the status and the last messages.
  callRecent() {
    const items = (this.conv?.items ?? []).filter((x) => x.kind === "user" || x.kind === "agent" || x.kind === "ask").slice(-10);
    const st = this.status();
    const text = [`The coding agent is ${st === "blocked" ? "waiting for the person" : st ?? "idle"}.${this.conv?.doing ? ` Now: ${this.conv.doing}.` : ""}`,
      ...items.map((x) => `${x.kind === "user" ? "Person" : "Agent"}: ${String(x.text).slice(0, 1500)}`)].join("\n\n");
    fs.writeFile(`${this.callDir}/recent.txt`, text).catch(() => {});
  }

  callMute(cx) {
    if (!this.call) return;
    this.call.muted = !this.call.muted;
    this.callSay({ type: "mute", on: this.call.muted });
    this.callShared();
    cx.notify();
  }

  async hangup() {
    const call = this.call;
    this.call = null;
    this.callShared();
    if (!call) return;
    this.callSay({ type: "hangup" });
    const pid = call.pid;
    if (pid) exec("sh", ["-c", 'sleep 1; kill "$1" 2>/dev/null; true', "x", String(pid)]);
  }

  // The call for the sidebar's call card (mods/spaces-chat voiceRow): shared "chat.calls" =
  // { <chat pane>: { phase, who, muted, started, beat, name, tab, said } }.
  callShared() {
    const mine = this.myPane() ?? this.lastPane;
    if (!mine) return;
    const all = { ...(shared("chat.calls") ?? {}) };
    const c = this.call;
    if (c) {
      const tab = panes().find((p) => p.pane === mine)?.tab ?? null;
      all[mine] = { phase: c.phase, doing: c.doing ?? "", who: c.who, muted: c.muted, started: c.started, beat: c.beat ?? Date.now(),
        name: agent.NAMES[this.kind] ?? "the agent", tab, said: c.said ?? "" };
    } else if (all[mine]) delete all[mine];
    else return;
    setShared("chat.calls", all);
  }

  // Why a call ended or didn't start: shown at the top of the window (mods/chat-call) until closed.
  callError(text) {
    setShared("chat.callError", { text, pane: this.myPane() ?? this.lastPane ?? null, at: Date.now() });
  }

  // ---- model button and picker -----------------------------------------------------------------

  current() {
    if (!this.kind) return null;
    // A resumed conversation's log names the model it ran on before: until this process
    // writes, its arguments and settings say what it runs on.
    let meta = this.conv?.meta ?? {};
    const born = this.t?.created_ms;
    if (born && meta.at && meta.at < born) meta = { used: meta.used, window: meta.window };
    return agent.current(this.kind, this.argv, meta, this.dflt);
  }

  // The model picker (mods/chat-models), as a popover just above the model button: the chat
  // works out everything it shows (both agents' models, efforts, permission modes) and passes
  // it as props. `at`: where the button was pressed, in the window.
  openPicker(at, cx, name = null) {
    const c = this.current();
    if (!c || this.picking) return;
    this.picking = true;
    cx.spawn(async (cx) => {
      try {
        const stale = !this.pickCache || Date.now() - this.pickCache.at > 60000 || this.pickCache.machine !== this.machine;
        if (stale) {
          const [claude, codex, known] = await Promise.all([agent.defaults("claude", this.machine), agent.defaults("codex", this.machine),
            knownAgents({ on: this.machine }).catch(() => [])]);
          const prog = (key) => known.find((a) => a.key === key || (a.run ?? [])[0] === key);
          this.pickCache = { at: Date.now(), machine: this.machine, dflts: { claude, codex },
            icons: Object.fromEntries(["claude", "codex"].map((k) => [k, { icon: prog(k)?.icon ?? null, tint: Boolean(prog(k)?.tint) }])),
            installed: Object.fromEntries(["claude", "codex"].map((k) => [k, prog(k) ? prog(k).installed !== false : true])) };
        }
        const { dflts, icons, installed } = this.pickCache;
        if (this.kind) dflts[this.kind] = this.dflt ?? dflts[this.kind];
        // its machine out of reach now: the menu says so once a change is chosen (the restart waits for it)
        const offline = this.machine && !online(this.machine) ? this.machine : null;
        const currentRow = agent.rowFor(c.agent, c);
        // Installed agents only (and always the one running).
        const menus = Object.fromEntries(["claude", "codex"].filter((k) => k === c.agent || installed[k])
          .map((k) => [k, agent.menuFor(k, dflts[k], k === c.agent ? currentRow : null)]));
        // As tall as the menu can get (chat-models' sizes): border and padding, another machine's
        // offline line, agent tabs, search, the list (it scrolls past 8 rows), separator, Reasoning header
        // and levels, Fast, Ultrafast, Permissions, the new conversation's two lines, Restart (two lines).
        const W = 340, H = 2 + 10 + 20 + 34 + 36 + 8 * 31 + 9 + 26 + 34 + 31 + 31 + 31 + 40 + 50;
        openOverlay({ mod: "chat-models", kind: "popup", frame: "none", width: W, height: H,
          at: at ? { x: Math.max(8, at.x - W + 90), y: Math.max(8, at.y - H - 10) } : "pointer",
          props: { pane: this.pickKey(), offline, width: W, height: H, select: name ? findModel(menus, name) : null,
            current: this.switchWait?.pick ?? { agent: c.agent, model: currentRow, effort: c.effort ?? null, fast: c.fast, perm: c.perm ?? null },
            menus, icons, permDefault: { claude: dflts.claude?.mode ?? "manual", codex: "auto" } } });
      } finally {
        this.picking = false;
        cx.notify();
      }
    });
  }

  // /model typed in the box: the picker over the model button (before the first message, the
  // menu that chooses what it starts on), with the model named chosen. Without a picker (no
  // pane, no agent yet) it only says why nothing went.
  modelCommand(name, cx) {
    const b = this.composerAt;
    if (this.phase === "fresh") {
      if (!this.choice?.sel || !this.choice?.data) return;
      if (b) this.choice.at = { x: b.x + b.width - 120, y: b.y + b.height - 32, width: 80, height: 28 };
      choices.openMenu(this.choice, name ? findModel(this.choice.data.menus, name) : null);
      return;
    }
    if (!this.pickKey() || !this.current()) {
      this.note = { id: `note-${Date.now()}`, text: "Not sent: /model would change the model for every later agent." };
      cx.timer.after(6000, (cx) => { this.note = null; cx.notify(); });
      return;
    }
    this.openPicker(b ? { x: b.x + b.width - 90, y: b.y + b.height - 18 } : this.pickAt, cx, name);
  }

  // Who the picker's Restart is for (chat-models' props.pane, back in shared "chat.restartreq"):
  // this chat's pane, or in a task's chat (the Tasks panel; no pane of its own) its worker.
  pickKey() {
    return this.thread ? (this.addr ? `thread:${this.addr}` : null) : this.myPane();
  }

  // What the picker chose. Another model, level or Fast goes in place (core/live-switch.js: the CLI's own commands,
  // the same conversation), once the agent is free; another CLI or permission mode restarts it.
  applyPick(pick, cx) {
    if (this.addr && LS.liveOK(this.runsOn(), pick)) {
      // back to what runs: nothing to type, and a switch still waiting is dropped
      if (!Object.keys(LS.liveChanges(this.runsOn(), pick)).length) { this.waitSwitch(null); cx.notify(); return; }
      this.waitSwitch({ addr: this.addr, pick });
      this.drainSwitch(cx);
      cx.notify();
      return;
    }
    this.waitSwitch(null);
    this.restartOn(pick, cx);
  }

  // The switch every copy waits with, or none.
  waitSwitch(to) {
    if (this.talk) this.talk.setSwitch(to).then(() => this.tell()); else this.switchWait = to;
  }

  // What the agent runs on now, in the model menu's words (core/live-switch.js's `from`).
  runsOn() {
    const c = this.current();
    return c ? { agent: c.agent, model: agent.rowFor(c.agent, c) ?? "", effort: c.effort ?? "", fast: c.fast, perm: c.perm ?? "" } : null;
  }

  // A switch waits, as a held message does, until the agent isn't working or asking anything.
  drainSwitch(cx) {
    const w = this.switchWait;
    if (!w || this.switching || this.phase !== "ready" || this.ended) return;
    if (w.addr !== this.addr) {
      // (a copy that hasn't followed a restart yet is not the one to drop it)
      if (!terminals().some((x) => x.address === w.addr && x.state === "live")) this.waitSwitch(null);
      return;
    }
    const st = this.status();
    if (st === "working" || st === "blocked" || this.asks.length || openCard(this.addr) || this.sending()) return;
    const item = this.talk?.wait;
    if (!item) { this.switchWait = null; this.makeSwitch(w, cx); return; }
    cx.spawn(async (cx) => { await this.taking(item, () => { this.makeSwitch(w, cx); this.talk.sent(item); }); cx.notify(); });
  }

  makeSwitch(w, cx) {
    this.switching = w.pick;
    let over;
    const run = new Promise((done) => { over = done; });
    if (this.talk) this.talk.switched = run;
    cx.spawn(async (cx) => {
      // while the switch types its commands, the service types nothing of its own there (service/tab-names.ts)
      const labelled = this.addr;
      await hc(["label", labelled, `herdr.switching=${Date.now()}`]).catch(() => {});
      try {
        const addr = this.addr, kind = this.kind, from = this.runsOn();
        const names = Object.fromEntries(agent.menuFor(kind, this.dflt, from.model || null).models.map((m) => [m.id, m.name]));
        await LS.switchLive(this.switchIo(cx, addr), kind, from, w.pick, { names });
        this.pickCache = null;
        const why = await this.keepPick(addr, w.pick).then(() => null, (e) => plainError(e));
        this.note = { id: `note-${Date.now()}`, text: why ? `Switched. A resume may start on the old one: ${why}` : "Switched. The conversation continues." };
        cx.timer.after(6000, (cx) => { this.note = null; cx.notify(); });
      } catch (e) {
        toast({ title: "It didn't switch", body: plainError(e), level: "error" });
      }
      // (given up on, and another one runs by now: that one's to end)
      if (!this.talk || this.talk.switched === run) {
        await hc(["label", labelled, "herdr.switching="]).catch(() => {});
        this.switching = null;
      }
      over();
      this.tell();
      cx.notify();
    });
  }

  // Where core/live-switch.js runs: the agent's terminal and its machine's home.
  switchIo(cx, addr) {
    const on = this.machine;
    return {
      // a send returns once a turn starts or ~5 s pass, and a command starts none: its answer on screen is what
      // counts, so each is waited for only as long as a refusal takes
      send: async (text) => {
        const r = await within(cx, 800, personHc(["send", addr, text]), null);
        if (r && r.code !== 0) throw new Error("It couldn't be reached to switch.");
      },
      keys: async (...keys) => { await hc(["keys", addr, ...keys]); },
      screen: async () => (await hc(["read", addr, "--lines", "2000"])).stdout,
      readFile: async (rel) => {
        const r = await exec("sh", ["-c", 'cat "$HOME/$1"', "read", rel], { on });
        if (r.code !== 0) throw new Error("no file");
        return r.stdout;
      },
      writeFile: async (rel, text) => { await exec("sh", ["-c", 'printf %s "$2" > "$HOME/$1"', "write", rel, text], { on }); },
      sleep: (ms) => cx.sleep(ms),
    };
  }

  // What a later resume, fork or crash recovery starts on: kept on the terminal, and on a task's record of this
  // very agent (a reviewer's chat never changes the worker's).
  async keepPick(addr, pick) {
    const t = JSON.parse((await hc(["get", addr, "--json"])).stdout);
    const session = agent.sessionOf(this.kind, this.path);
    if (session) await hc(["label", addr, `${LS.PICK_LABEL}=${LS.pickLabel(session, pick)}`]);
    const k = this.thread ? this.taskKey : null;
    const ref = k?.id != null ? String(k.id) : t.labels?.["herdr.task"];
    if (!ref) return;
    const folder = k?.folder ?? t.foreground?.cwd ?? t.cwd, on = k?.machine ?? this.machine;
    const r = await exec(`${appHome()}/mods/tasks/bin/herdr-task`, [...(on ? ["--on", on] : []), "switch", ref, "--folder", folder,
      "--record", "--terminal", addr.split("/").pop(), "--pick", LS.pickLabel(session, pick), "--json"]);
    if (r.code !== 0) throw new Error(r.stderr?.trim().split("\n").pop() || "its task didn't take it");
  }

  // Restarts the agent with what the picker chose; this chat follows the new one.
  restartOn(pick, cx) {
    if (this.thread) return this.switchTask(pick, cx);
    const mine = this.homePane();
    if (this.extra && !mine) { toast({ title: "The agent didn't restart", body: "Show its own tab as Chat first.", level: "error" }); return; }
    if (this.restarting || !mine || !this.t) return;
    this.restarting = true;
    cx.spawn(async (cx) => {
      try {
        const t = JSON.parse((await hc(["get", this.addr, "--json"])).stdout);
        const built = agent.argvFor(pick, { agent: this.kind, argv: t.foreground?.argv ?? [], session: agent.sessionOf(this.kind, this.path) });
        this.swapping = true;
        const next = await agent.restart(t, built, mine);
        this.follow_to(next);
        this.note = { id: `note-${Date.now()}`, text: built.resume ? "Restarted. The conversation continues." : `Started ${agent.NAMES[pick.agent]} with a handoff.` };
        cx.timer.after(6000, (cx) => { this.note = null; cx.notify(); });
      } catch (e) {
        toast({ title: "The agent didn't restart", body: plainError(e), level: "error" });
      }
      this.swapping = false;
      this.restarting = false;
      cx.notify();
    });
  }

  // A task's chat: herdr-task switch starts its worker again on the pick, in the same session
  // when the CLI stays the same (else with a handover), and ends the old one. Only herdr-task
  // starts it, so it never gets a pane, a tab or herdr.chat (the parked sweep would end it);
  // the Tasks panel's view then follows the new worker, as after Resume.
  switchTask(pick, cx) {
    if (this.restarting || !this.addr) return;
    this.restarting = true;
    this.note = { id: `note-${Date.now()}`, text: "Restarting…" };
    cx.spawn(async (cx) => {
      try {
        const t = JSON.parse((await hc(["get", this.addr, "--json"])).stdout);
        const k = this.taskKey;
        const ref = k?.id != null ? String(k.id) : t.labels?.["herdr.task"];
        const folder = k?.folder ?? t.foreground?.cwd ?? t.cwd;
        if (!ref || !folder) throw new Error("This chat's task wasn't found.");
        const built = agent.argvFor(pick, { agent: this.kind, argv: t.foreground?.argv ?? [] });
        const on = k?.machine ?? this.machine;
        this.swapping = true;
        const cli = (a) => exec(`${appHome()}/mods/tasks/bin/herdr-task`, a);
        const r = await settle(cli, await cli([...(on ? ["--on", on] : []), "switch", ref, "--folder", folder,
          "--argv", JSON.stringify(built.base), "--json"]));
        let out = null;
        try { out = JSON.parse(r.stdout || "null"); } catch {}
        if (r.code !== 0 || !out?.terminal) throw new Error(out?.error || r.stderr?.trim().split("\n").pop() || "Its agent didn't start.");
        const addr = on && !String(out.terminal).includes("/") ? `${on}/${out.terminal}` : out.terminal;
        setShared("tasks.thread", { ...(shared("tasks.thread") ?? {}), terminal: addr, log: null, note: null, at: Date.now() });
      } catch (e) {
        this.note = null;
        toast({ title: "The agent didn't restart", body: plainError(e), level: "error" });
      }
      this.swapping = false;
      this.restarting = false;
      cx.notify();
    });
  }

  // "Restart to open it here" (core/codex-here.js), for this agent only: its list, step or why it didn't work.
  hereNow() { return this.codexHere?.addr === this.addr ? this.codexHere : null; }

  hereIo(cx, addr) {
    const machine = this.machine;
    return {
      hc: (args) => hc(args),
      sh: (script, args) => exec("sh", ["-c", script, "codex", ...args], { on: machine }),
      sleep: (ms) => new Promise((done) => cx.timer.after(ms, () => done())),
      step: (words) => { this.codexHere = { addr, step: words }; cx.notify(); },
    };
  }

  hereFail(cx, addr, e) {
    const failed = { addr, error: plainError(e), quit: e?.quit };
    this.codexHere = failed;
    cx.timer.after(120000, (cx) => { if (this.codexHere === failed) { this.codexHere = null; cx.notify(); } });
    cx.notify();
  }

  // The server's recent conversations, for the person to pick theirs: Codex can't tell which is this one (SF-103).
  hereLook(cx) {
    const addr = this.addr;
    if (this.hereNow()?.looking || this.hereNow()?.step) return;
    this.codexHere = { addr, looking: true };
    cx.spawn(async (cx) => {
      try {
        const { rows } = await candidates(this.hereIo(cx, addr), addr);
        this.codexHere = { addr, list: rows };
      } catch (e) { this.hereFail(cx, addr, e); }
      cx.notify();
    });
  }

  hereRestart(cx, id) {
    const addr = this.addr;
    if (this.hereNow()?.step) return;
    this.codexHere = { addr, step: HERE.quitting };
    cx.spawn(async (cx) => {
      try {
        await restartHere(this.hereIo(cx, addr), addr, id);
        this.codexHere = null;
      } catch (e) { this.hereFail(cx, addr, e); }
      cx.notify();
    });
  }

  codexNotice(t) {
    const here = this.hereNow(), list = here?.step ? null : here?.list ?? null;
    const busy = this.status() === "working" || this.status() === "blocked";
    const text = (words, color) => div().max_w(420).text_center().text_size(12.5).text_color(color).child(words);
    const open = this.button("chat-open-terminal", WORDS.openTerminal, "mods/workspace-chrome/terminal.svg", list || here?.step || busy ? "secondary" : "primary", t, () => this.toTerminal());
    const acts = [];
    if (list) {
      if (!busy) acts.push(this.button("chat-codex-fresh", HERE.fresh, null, "secondary", t, (cx) => this.hereRestart(cx, null)));
      acts.push(this.button("chat-codex-cancel", HERE.cancel, null, "ghost", t, () => { this.codexHere = null; }));
    } else if (!here?.step && !busy && !here?.quit) {
      acts.push(this.button("chat-codex-here", here?.looking ? HERE.looking : HERE.act, null, "primary", t, (cx) => this.hereLook(cx)));
      acts.push(open);
    } else acts.push(open);
    const row = (s) => v_flex().id(`chat-codex-${s.id}`).w_full().max_w(420).flex_none().px(10).py(5).rounded(7).bg(t.hover)
      .when(!busy, (el) => el.cursor_pointer().on_click((_e, cx) => { cx.stop_propagation(); this.hereRestart(cx, s.id); cx.notify(); }))
      .child(div().truncate().text_size(12.5).text_color(t.foreground).child(s.title || s.id.slice(0, 8)))
      .child(div().truncate().text_size(11.5).text_color(t.dim).child([clock(s.at), s.cwd].filter(Boolean).join(" · ")));
    return v_flex().flex_1().min_h(0).items_center().justify_center().px(24).gap(6)
      .child(svg("mods/workspace-chrome/terminal.svg").size(18).flex_none().text_color(t.dim))
      .child(div().pt(4).font_medium().text_color(t.foreground).child(here?.quit ? HERE.gone : list ? HERE.pick : HERE.title))
      .when(!here?.quit, (el) => el.child(text(here?.step ?? (list ? (list.length ? HERE.pickBody : HERE.none) : HERE.body), t.muted)))
      .when(Boolean(here?.error), (el) => el.child(text(here.error, t.blocked)))
      // a short pane: the rows scroll, the title and the buttons stay
      .when(Boolean(list?.length), (el) => el.child(v_flex().id("chat-codex-list").w_full().items_center().gap(6).min_h(0).max_h(420).overflow_y_scroll().children(list.map(row))))
      .when(busy && !here?.step, (el) => el.child(text(HERE.working, t.dim)))
      .child(h_flex().pt(8).gap(6).children(acts));
  }

  // Buttons as the tasks panel draws them: primary is the view's one main action.
  // A finished or stopped task's Resume: herdr-task resume starts its agent again on its session
  // (a handoff when that's gone); the Tasks panel's view then follows the new agent.
  resumeTask(cx) {
    const k = this.taskKey;
    if (!k || this.resuming) return;
    this.resuming = true;
    cx.spawn(async (cx) => {
      try {
        const cli = (a) => exec(`${appHome()}/mods/tasks/bin/herdr-task`, a);
        const r = await settle(cli, await cli([...(k.machine ? ["--on", k.machine] : []), "resume", String(k.id), "--json", "--folder", k.folder]));
        let out = null;
        try { out = JSON.parse(r.stdout || "null"); } catch {}
        if (r.code !== 0 || !out?.terminal) throw new Error(out?.error || r.stderr?.trim().split("\n").pop() || "Its agent didn't start.");
        const addr = k.machine && !String(out.terminal).includes("/") ? `${k.machine}/${out.terminal}` : out.terminal;
        setShared("tasks.thread", { ...(shared("tasks.thread") ?? {}), terminal: addr, log: null, note: null, at: Date.now() });
      } catch (e) {
        toast({ title: "Couldn't resume the task", body: plainError(e), level: "error" });
      }
      this.resuming = false;
      cx.notify();
    });
  }

  button(id, label, icon, kind, t, fn) {
    const primary = kind === "primary";
    return h_flex().id(id).h(28).flex_none().gap(6).items_center().rounded(7).cursor_pointer().text_size(12.5).font_medium()
      .pl(icon ? 7 : 10).pr(10)
      .when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground).hover((s) => s.opacity(0.88)))
      .when(kind === "secondary", (el) => el.border_1().border_color(t.input).bg(t.background).text_color(t.foreground).hover((s) => s.bg(t.hover)))
      .when(kind === "ghost", (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_click((_e, cx) => { cx.stop_propagation(); fn(cx); cx.notify(); })
      .when(Boolean(icon), (el) => el.child(svg(icon).size(14).flex_none()))
      .child(label);
  }

  // A 26 px icon button for the composer's bar (ghost, or on while `on`).
  iconButton(id, icon, t, on, fn) {
    return div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(7).cursor_pointer()
      .when(on, (el) => el.bg(t.blocked + "22").text_color(t.blocked))
      .when(!on, (el) => el.text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_click((_e, cx) => { cx.stop_propagation(); fn(cx); cx.notify(); })
      .child(svg(icon).size(14));
  }

  // Keeps the newest row in view, once this render's rows (and their measured heights) are in.
  follow_bottom(rows) {
    if (this.reanchor) {
      this.reanchor = false;
      const i = this.anchor && Date.now() < this.anchor.until ? rows.findIndex((r) => r.id === this.anchor.id) : -1;
      if (i >= 0) this.scroll.scroll_to_item(i, "top");
    }
    if (!this.stick) return;
    this.stick = false;
    if (this.pinned) this.scroll.scroll_to_bottom();
  }

  // A full-size message instead of the conversation: finding it, not found, ended.
  notice(t, title, body, actions = []) {
    return v_flex().flex_1().min_h(0).items_center().justify_center().px(24).gap(6)
      .child(svg("mods/workspace-chrome/terminal.svg").size(18).flex_none().text_color(t.dim))
      .child(div().pt(4).font_medium().text_color(t.foreground).child(title))
      .when(Boolean(body), (el) => el.child(div().max_w(360).text_center().text_size(12.5).text_color(t.muted).child(body)))
      .when(actions.length > 0, (el) => el.child(h_flex().pt(8).gap(6).children(actions)));
  }

  // ---- the conversation's rows ----------------------------------------------------------------

  rows() {
    const out = [];
    // The rows from `from` on are one message's block (spaced()).
    const block = (from, blk) => { for (let k = from; k < out.length; k++) out[k] = { ...out[k], blk }; };
    if (this.start === 0) out.push({ kind: "top", id: "top" });
    else if (this.start) out.push({ kind: "loading", id: "loading" });
    const items = this.conv?.items ?? [];
    const working = this.status() === "working";
    const arts = this.resolveArts(items);
    // The space's tasks' news lines (newsLines()): Herdr's in place, the rest each before the
    // first thing said after its moment.
    const news = this.newsLines(items);
    this.loadAskEnds();
    // Start screens answered or gone (screens.js): this agent's, and an Assistant's workers'.
    const screenEnds = [[this.addr, null], ...this.workerTasks()].flatMap(([addr, x]) => (addr ? cardsOf(addr) : [])
      .filter((c) => c.state !== "open").map((c) => ({ at: x?.ref ? this.afterNews(x.ref, c.opened) : c.opened,
        row: { kind: "askend", id: `se:${c.id}`, text: `${x?.ref ? `${x.ref} · ` : ""}${c.cli}'s start screen · ${c.how}` } })));
    // Cards waiting on the person, in the timeline at their moment (DECISIONS, Chat): this
    // agent's own question in place of its "Asked you" line, the rest by time.
    const cards = this.timelineCards();
    const ownQ = cards.find((c) => c.question && c.owner === this.cards);
    let qAt = -1;
    if (ownQ) for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === "ask" && !items[i].closed) { qAt = i; break; }
    const tasks = [...news.extra, ...this.askEnds.map((e) => ({ at: e.at, row: { kind: "askend", id: `ae:${e.id}`, text: `${e.title} · ${e.how}` } })), ...screenEnds,
      ...cards.filter((c) => !(c === ownQ && qAt >= 0)).map((c) => ({ at: c.at, card: c }))]
      .sort((a, b) => a.at - b.at);
    // A card is a run of strips, one list row each (strips.js), kept together as one block.
    // (a source here only names whose terminal it is: linkSource() asks Herdr, so only at a press)
    const putCard = (c) => {
      const ss = c.strips.flatMap((s) => {
        const text = s.source && (s.kind === "title" ? s.text : s.kind === "detail" ? s.lines.join("\n") : "");
        if (!text || !this.hasLinks(`${c.id}:${s.key}`, text)) return [s];
        return [s, { key: `${s.key}-files`, kind: "controls", align: "start", ctls: [
          linkCtl(`${c.id}-${s.key}-files`, "File links…", (cx) => openFileLinks(text, cx, this.linkSource(s.source.terminal), false))] }];
      });
      ss.forEach((s, j) => out.push({ kind: "cardstrip", id: `cs:${c.id}:${s.key}`, s, blk: c.id, first: j === 0, last: j === ss.length - 1,
        sig: strips.sig(s), owner: c.owner, ask: c.ask }));
    };
    const put = (e) => { if (e.card) putCard(e.card); else out.push(e.row); };
    let ti = 0;
    // A day's line where a new day starts (Today, Yesterday, a weekday, a date), the first too.
    const days = new Set();
    const dated = (at) => {
      if (!(at > 1e12)) return;
      const d = dayOf(at);
      if (!days.has(d) && d > Math.max(-1, ...days)) { days.add(d); out.push({ kind: "day", id: `day:${d}`, text: dayLabel(at) }); }
    };
    // The session's first message: the first user item (news read out of it comes before it, #589).
    const first = firstUser(items);
    for (let i = 0; i < items.length; i++) {
      let x = items[i];
      while (ti < tasks.length && x.at && tasks[ti].at < x.at) { dated(tasks[ti].at); put(tasks[ti++]); }
      if (i === qAt) { putCard(ownQ); continue; }
      if (x.kind === "news") { const r = news.inline.get(x.id); if (r) { dated(x.at); out.push(r); } continue; }
      // An Autopilot wake: one quiet line, never its words (core/chat-log.js pilotLine).
      if (x.kind === "pilot") { dated(x.at); out.push({ kind: "pilot", id: x.id, text: pilotLine(x) }); continue; }
      if (x.kind !== "mark") dated(x.at);
      // A message this agent sent another (SHEP-27): "Assistant → SHEP-4", drawn as another agent's message is.
      if (x.kind === "sent") {
        if (x.text) out.push({ kind: "brief", id: x.id, label: `Message to ${sentTo(x, (a) => this.sender(a))}`, text: unsigned(x.text), at: x.at,
          who: selfName({ assistant: this.role === "coordinator" || assistant(this.t), task: this.taskRef, kind: this.kind }), to: sentTo(x, (a) => this.sender(a)) });
        continue;
      }
      if (x.kind === "artifact") {
        // A published artifact: its card (the latest publish of it; earlier ones a line), or a
        // quiet line while the registry doesn't list it yet.
        const r = arts.get(x.id);
        // its latest card shows its key pictures and first lines (peekOf: this machine's artifacts)
        if (r) out.push({ kind: "artifact", id: x.id, art: r.id, title: r.title, text: r.title, version: r.version, v: r.v, line: !r.latest, ...(r.latest ? { peek: this.peekOf(r.id, r.version) } : {}) });
        else if (Date.now() - (x.at ?? 0) < 180000) out.push({ kind: "artifact", id: x.id, pending: true, text: "" });
        continue;
      }
      // This chat started the agent from a template with the person's words as its task: the
      // template's part is a quiet row, the person's words their own message.
      const ft = this.firstTask?.trim();
      if (i === first && this.start === 0 && x.kind === "user" && ft && this.t?.template && String(x.text ?? "").trim().endsWith(ft)) {
        const body = String(x.text).trim().slice(0, -ft.length).trim();
        if (body) out.push({ kind: "brief", id: `${x.id}:b`, label: "New session", text: body });
        x = { ...x, text: ft };
      }
      if (x.kind === "user" && !(i === first && ft && x.text === ft) && this.brief(x, i, first)) {
        // Not typed by the person: a launch brief or another agent's message, as a quiet row.
        // A fresh start's handover says it all in its label.
        const restart = /^<restart>/.test(x.text ?? "");
        // Another agent's message (who: its sender) is drawn as a message (SHEP-12).
        out.push({ kind: "brief", id: x.id, label: this.brief(x, i, first), text: restart ? x.text.replace(/<\/?restart>/g, "") : x.from ? unsigned(x.text) : x.text, bare: restart, ...(x.from ? { who: fromName(x, (f, t) => this.sender(f, t), this.names()), at: x.at, sent: x } : {}) });
        continue;
      }
      if (x.kind === "user") {
        const from = out.length;
        if (x.replyTo) out.push({ kind: "replyref", id: `rr:${x.id}`, to: x.replyTo, of: x.id, side: "user" });
        // Rewind goes to a prompt; a /command isn't one.
        out.push(x);
        const chips = this.mentioned(x.text);
        if (chips.length) out.push({ kind: "chips", id: `tc:${x.id}`, tasks: chips.map((t) => ({ id: t.id, ref: taskRef(t), title: t.title })) });
        if (x.paths?.length) out.push({ kind: "imgs", id: `i:${x.id}`, paths: x.paths });
        // Its actions in a band row under it (the row above draws them too: band()).
        if (x.text) {
          const bar = { id: `b:${x.id}`, of: x.id, target: x.text, text: x.text, side: "user", at: x.at, pills: this.pills(x.id),
            acts: bandActs("user", x.text, { from: x.from }) };
          out[out.length - 1] = { ...out[out.length - 1], bar };
          out.push({ kind: "band", id: `ab:${x.id}`, bar });
        }
        block(from, x.id);
        continue;
      }
      if (x.kind === "agent") {
        // The pictures and videos it named in its words (core/chat-view.js mediaIn, as the web app's chat): the
        // pictures under its words as the person's are, each video a line that opens it (the window can't play one).
        const md = mediaIn(x.text, { cwd: this.t?.foreground?.cwd ?? this.t?.cwd ?? null, home: this.machine ? null : home() });
        const ps = md.text || !md.media.length ? parts(md.text || x.text) : [];
        const first = out.length;
        // A long reply: its first lines (the part where they end cut off there), then Show more.
        const fold = ps.length ? this.foldOf(x, ps) : null;
        const clip = (n) => (fold && !fold.open ? fold.clips.get(n) : undefined);
        if (ps.length === 1 && ps[0].type === "md") out.push(clip(0) ? { ...x, clip: clip(0) } : x);
        else ps.forEach((p, n) => {
          if (fold && !fold.open && n > fold.last) return;
          if (p.type === "md") out.push({ kind: "agent", id: `${x.id}:${n}`, text: p.text, clip: clip(n) });
          else out.push(...this.codeRows(x.id, n, p, clip(n)));
        });
        if (fold) out.push({ kind: "fold", id: `fold:${x.id}`, of: x.id, open: fold.open });
        // it asked for the person in its task's browser (a sign-in, a captcha): the button under its words
        if (x.browser && (this.thread || this.t?.labels?.["herdr.task"]) && !this.machine && addonOn("browser")) out.push({ kind: "openbrowser", id: `br:${x.id}` });
        const pics = md.media.filter((m) => m.kind === "image").map((m) => m.path);
        // (another machine's pictures aren't here to draw: a line saying how many, as a person's the chat can't show)
        if (pics.length && !this.machine) out.push({ kind: "imgs", id: `i:${x.id}`, paths: pics, left: true });
        else if (pics.length) out.push({ kind: "video", id: `i:${x.id}`, path: null, text: imagesLine(pics.length), pics: true });
        md.media.filter((m) => m.kind === "video").forEach((m, n) => out.push({ kind: "video", id: `v:${x.id}:${n}`, path: m.path, text: m.alt || m.name.replace(/\.[^.]+$/, "") }));
        // Every message of the agent's gets its own actions and reactions, also while it works;
        // only the one it may still be writing (the newest, while working) waits. The actions go
        // under its last row.
        if (!(working && i === items.length - 1) && out.length > first) {
          const bar = { id: `b:${x.id}`, of: x.id, target: x.text, text: x.text, side: "agent", at: x.at, pills: this.pills(x.id),
            acts: bandActs("agent", x.text, { fork: Boolean(this.kind) }) };
          out[out.length - 1] = { ...out[out.length - 1], bar };
          out.push({ kind: "band", id: `ab:${x.id}`, bar });
        }
        block(first, x.id);
      } else if (x.kind !== "mark") {
        out.push(x);
        // An opened tools row whose outputs run long: Show all, a row under it
        const n = x.kind === "tools" && this.opened.has(x.id) ? this.longOut(x) : 0;
        if (n) out.push({ kind: "toolmore", id: `${x.id}:m`, of: x.id, n, all: this.outAll.has(x.id) });
      }
    }
    while (ti < tasks.length) { dated(tasks[ti].at); put(tasks[ti++]); }
    // Words that answered a card, shown at once, until the log has them right after their
    // question (log.js answers()): they are the newest thing said, so they go last.
    // What was typed while it works (here, in the web app or its terminal) waits in its CLI's
    // queue until it takes it at its next step: shown at once, quietly, as Queued.
    const st = this.status();
    const queue = st === "working" || st === "blocked" ? this.conv?.queued?.() ?? [] : [];
    const inQueue = new Set(queue.map((q) => norm(q.text)));
    if (this.replied.length || this.pending.length || queue.length) dated(Date.now());
    for (const r of this.replied) out.push({ kind: "user", id: `rp:${r.id}`, text: r.text });
    for (const p of this.pending) {
      const from = out.length;
      if (p.replyTo) out.push({ kind: "replyref", id: `rr:${p.id}`, to: p.replyTo, of: p.id, side: "user" });
      const queued = !p.waiting && p.delivered && inQueue.has(norm(p.text));
      out.push({ kind: "pending", id: p.id, text: p.text, files: p.files, failed: p.failed, late: p.late, waiting: p.waiting, delivered: p.delivered });
      if (p.paths?.length) out.push({ kind: "imgs", id: `i:${p.id}`, paths: p.paths, faded: !p.delivered });
      if (queued) out.push(this.queuedLine(p.id));
      block(from, p.id);
    }
    for (const q of queue) {
      if (this.pending.some((p) => norm(p.text) === norm(q.text))) continue;
      const from = out.length;
      out.push({ kind: "pending", id: `q:${q.id}`, text: q.text, files: q.images ? [imagesLine(q.images)] : [], delivered: true });
      out.push(this.queuedLine(`q:${q.id}`));
      block(from, `q:${q.id}`);
    }
    if (this.note) out.push({ kind: "note", id: this.note.id, text: this.note.text });
    if (out.length) out.push({ kind: "end", id: "end" });
    // The newest reply while it's written has no line yet, as it has no actions: its words aren't read on each piece.
    const last = items[items.length - 1];
    return this.spaced(this.withFileLinks(out, working && last?.kind === "agent" ? last.id : null));
  }

  // Whether these words link to a file, as far as they are read yet. A render never reads them: Herdr gives it about
  // 50 ms, and reading every message of a long chat takes longer than that (SF-299). New words wait in `unread` for
  // readLinks(), and until then the last answer for their message stands.
  hasLinks(id, text) {
    const known = (this.linksSeen ??= new Map()).get(id);
    if (known?.text !== text) (this.unread ??= new Map()).set(id, text);
    return known?.on ?? false;
  }

  // Reads the waiting words, the newest first (they are in view), a few ms at a time. True when a line has come or gone.
  readLinks() {
    const until = Date.now() + LINKS_MS;
    let changed = false;
    for (const [id, text] of [...(this.unread ?? [])].reverse()) {
      const on = hasFileLinks(text);
      changed ||= on !== (this.linksSeen.get(id)?.on ?? false);
      this.linksSeen.set(id, { text, on });
      this.unread.delete(id);
      if (Date.now() >= until) break;
    }
    return changed;
  }

  // After a render, outside it, until nothing waits.
  readLinksSoon(cx) {
    if (this.linksDue || !this.unread?.size) return;
    this.linksDue = true;
    cx.timer.after(0, (cx) => {
      this.linksDue = false;
      if (this.readLinks()) cx.notify();
      this.readLinksSoon(cx);
    });
  }

  // The native TextView default only opens HTTP(S). A separate list item gives
  // file links a press of their own, without asking the lazy renderer to make
  // a handler or guessing which span of wrapped Markdown someone pressed.
  withFileLinks(rows, writing = null) {
    // (more kept than this chat now shows: read anew)
    if (this.linksSeen?.size > 2 * rows.length + 100) { this.linksSeen.clear(); this.unread?.clear(); }
    // Only what is cheap here: mentionsIn() and the link sources are worked out at a press (clickRow()).
    return rows.flatMap((r) => {
      let text, source, sent, mention = false, rawHtml = true;
      if (writing && r.blk === writing) return [r];
      if (r.kind === "agent") { text = r.text; mention = true; }
      else if (r.kind === "user" || r.kind === "pending") { text = r.text; mention = true; rawHtml = false; }
      else if (r.kind === "brief" && this.opened.has(r.id)) {
        text = r.text;
        rawHtml = Boolean(r.who);
        sent = r.sent;
      }
      else if (r.kind === "ask") text = r.text;
      else if (r.kind === "tasknews" && r.ask) {
        text = r.text;
        rawHtml = false;
        source = { machine: this.machine, folder: r.task?.worktree ?? r.folder };
      }
      if (!text || !this.hasLinks(r.id, text)) return [r];
      const { bar, ...row } = r;
      const blk = r.blk ?? r.id;
      // The message's actions sit under the new line now; its words still show them on hover.
      return [{ ...row, blk, ...(bar ? { under: bar } : {}) }, { kind: "filelinks", id: `files:${r.id}`, blk, md: text, mention, rawHtml,
        source, sent, right: r.kind === "user" || r.kind === "pending", ...(bar ? { bar } : {}) }];
    });
  }

  // How a long reply folds, or null when it's short (or holds what Find looks for): { open,
  // clips: part → px its words show, last: the last part shown }. Its parts' heights are
  // estimated from their words.
  foldOf(x, ps) {
    const q = this.findQuery().toLowerCase();
    if (q && String(x.text).toLowerCase().includes(q)) return null;
    const w = Math.max(240, Math.floor(Math.min(this.width, COLUMN) * 0.8)) - 24;
    const est = ps.map((p, n) => {
      if (p.type === "md") return wrapLines(p.text, w) * LINE_H;
      const d = this.asSource.has(`${x.id}:c${n}`) ? null : this.drawnPart(p);
      return 34 + 16 + (d?.pic ? d.pic.h : p.code.split("\n").length * (d ? FIGURE_LINE : 19));
    });
    if (est.reduce((a, b) => a + b, 0) <= FOLD_TALL * LINE_H) return null;
    if (this.unfolded.has(x.id)) return { open: true, clips: new Map(), last: ps.length - 1 };
    const clips = new Map();
    let left = FOLD * LINE_H, last = ps.length - 1;
    for (let n = 0; n < ps.length; n++) {
      if (est[n] < left && n < ps.length - 1) { left -= est[n]; continue; }
      clips.set(n, Math.max(3 * LINE_H, ps[n].type === "md" ? left : left - 34));
      last = n;
      break;
    }
    return { open: false, clips, last };
  }

  // How a fenced block is drawn: { kind: "figure" }, { kind: "diagram", pic: { rel, w, h, full } } once its picture is
  // here, or null for code (any other language, a figure too big, a diagram with an error or not drawn yet).
  drawnPart(p) {
    const as = drawnAs(p.lang);
    if (as === "figure") return figure(p.code) ? { kind: "figure" } : null;
    const full = as === "mermaid" ? diagrams.pictureOf(p.code, diagrams.lookOf(theme().surface)) : null;
    return full ? { kind: "diagram", pic: { rel: full.rel, ...diagrams.fitted(full, Math.min(this.width, COLUMN) - 36 - 26), full } } : null;
  }

  // A fenced block's two rows: its bar (swap: what the bar offers in place of what shows) and the block, drawn or code.
  codeRows(of, n, { lang, code }, clip) {
    const id = `${of}:c${n}`, d = this.drawnPart({ lang, code }), shown = this.asSource.has(id) ? null : d;
    return [
      { kind: "codehead", id: `${of}:h${n}`, lang, code, of: id, swap: d ? (shown ? "Source" : "Picture") : null },
      { kind: shown?.kind ?? "code", id, lang, code, pic: shown?.pic, clip, diagram: drawnAs(lang) === "mermaid" },
    ];
  }

  // Pictures for the diagrams in these rows that have none in this theme (from render, so right after it).
  needDiagrams(rows, cx) {
    const sources = rows.filter((r) => r.diagram).map((r) => r.code);
    if (!sources.length || !diagrams.want(sources, diagrams.lookOf(theme().surface)) || this.drawing) return;
    this.drawing = true;
    cx.timer.after(0, (cx) => go(cx, async (cx) => {
      // (not waited for past 5 s: a run another chat began, closed since, never ends; a later turn asks again)
      while (await within(cx, 5000, diagrams.settle(), true)) cx.notify();
      this.drawing = false;
    }));
  }

  // Show more / Show less. Opening grows the reply downward from where it is, and the list
  // stops following the newest, so what is being read stays put; closing one read from far
  // down brings its start back into view.
  toggleFold(row, rows) {
    this.pinned = false;
    if (!this.unfolded.has(row.of)) { this.unfolded.add(row.of); return; }
    this.unfolded.delete(row.of);
    const i = rows.findIndex((r) => r.blk === row.of && r.kind !== "replyref");
    if (i >= 0 && i <= (this.range?.start ?? 0)) this.scroll.scroll_to_item(i, "top");
  }

  // One even rhythm (DECISIONS, Chat > Spacing). Rows of one block sit as they are; at a
  // block's edges a row drops its outer room (top0 / bot0), and between blocks goes one gap
  // row, so every block is GAP from the next: a message with its band, a run of quiet lines
  // (tools, "Message from …", artifact lines) sitting tight together, a card. A band is always
  // ACT_ROW: BAND_IN of air, then the actions' row at its foot, shown or not.
  spaced(rows) {
    const quiet = (r) => r.kind === "tools" || r.kind === "toolmore" || r.kind === "brief" || r.kind === "askend" || r.kind === "pilot" || r.kind === "tasknews" || (r.kind === "artifact" && (r.line || r.pending));
    const of = (r) => r.blk ?? (quiet(r) ? "quiet" : r.id);
    // How far a row's words sit inside its edge once its outer room is gone (a reply line's
    // small text sits in an 18 px line; it only ever starts a block).
    const inset = (r, edge) => (quiet(r) ? QUIET_IN[edge] : r.kind === "replyref" ? 5 : 0);
    const out = [];
    for (let i = 0; i < rows.length; i++) {
      let r = rows[i];
      const prev = rows[i - 1], next = rows[i + 1];
      const top0 = !prev || of(prev) !== of(r), last = !next || of(next) !== of(r);
      // A message's last row sits flush on its band.
      const bot0 = last || next?.kind === "band";
      if (r.kind === "band") {
        r.bar.box = { top: BAND_IN, h: ACT };
        out.push({ ...r, h: ACT_ROW });
      } else if (top0 || bot0) out.push({ ...r, top0, bot0 });
      else out.push(r);
      if (last && next) {
        const h = Math.max(0, GAP - (r.kind === "band" ? 0 : inset(r, "bottom")) - inset(next, "top"));
        out.push({ kind: "gap", id: `g:${r.id}`, h });
      }
    }
    return out;
  }

  // Who sent a message with hc (<hc from="t7 herd-12-fix-login">): its role or task as people
  // know it ("Reviewer", "HERD-12", "Assistant on vm-ssa"), never its terminal address. An
  // artifact's form says its title; the person's own lines (a kept secret) are "You". A sender
  // outside any terminal (from="<machine>/ppid:123") or one gone goes by the name it signed
  // the message with (text: "From HERD-76: …"), else "Another agent".
  sender(from, text = null) {
    // core/chat-view.js: the web app's chat names senders the same way.
    return senderName(from, text, { find: (a) => terminals().find((x) => x.address === a), machine:this.machine, taskOf: (a) => this.workerTasks().get(a)?.ref ?? null, here: coreName(), machineName: this.names().machineName });
  }

  // How another Assistant's machine is named (core/chat-view.js fromName): the person's name for it, as the sidebar's.
  names() {
    return { machineName: (m) => shared("spaces-chat")?.machines?.[m]?.name || null, here: this.machine ?? coreName() };
  }

  // Whose ask a card shows: the CLI's short name ("Claude asks").
  cli() {
    return this.kind === "codex" ? "Codex" : "Claude";
  }

  // The empty box's words: whom it writes to.
  placeholder() {
    if (this.role === "coordinator" || assistant(this.t)) return "Message the Assistant";
    if (this.thread && this.taskRef) return `Message ${this.taskRef}`;
    return `Message ${agent.NAMES[this.kind] ?? "the agent"}`;
  }

  // A user message the person didn't type, in words for its quiet row, else null: the session's
  // first message when the agent was started from a template (a coordinator), as a handoff, or
  // for a task (herdr-task); and any message another agent sent with hc.
  brief(x, i, first = 0) {
    // core/chat-view.js: the web app's chat labels them the same way. first: where the session's
    // first message is (firstUser()).
    return briefLabel(x, i, { first, start: this.start, template: this.t?.template ?? null, task: Boolean(this.t?.labels?.["herdr.task"]), sender: (f, t) => this.sender(f, t), ...this.names() });
  }

  // What a row's height depends on: measured once per key and width.
  key(x) {
    const q = this.findQuery();
    const found = q && String(x.text ?? x.code ?? "").toLowerCase().includes(q.toLowerCase()) ? `|f:${q}` : "";
    const open = (x.kind === "tools" || x.kind === "brief") && this.opened.has(x.id);
    const shown = open && x.steps ? x.steps.filter((s) => this.results.get(s.id) != null).length : 0;
    const whole = x.kind === "tools" && this.outAll.has(x.id) ? "a" : "";
    return `${x.id}|${x.kind}${x.closed ? `.${x.closed}` : ""}|${open ? `o${x.steps?.length ?? 1}.${shown}${whole}.${x.steps?.at(-1)?.think?.length ?? 0}` : ""}|${x.text?.length ?? x.code?.length ?? 0}|${x.from ? 1 : 0}${x.failed ? 1 : 0}${x.late ? 1 : 0}${x.waiting ? 1 : 0}${x.images ? 1 : 0}${x.files?.length ?? 0}|${x.paths?.length ?? 0}${x.paths?.every((p) => this.views[p]) ? "v" : ""}|${(x.pills ?? []).map((p) => p.emoji + (p.you ? 1 : 0) + (p.agent ? 1 : 0)).join("")}|${x.bar ? "b" : ""}${x.kind === "artifact" ? `|a${x.version ?? ""}${x.line ? "l" : ""}${x.pending ? "p" : ""}${x.peek ? `k${x.peek.paths.filter((p) => this.views[p]).length}.${x.peek.text.length}` : ""}` : ""}${x.kind === "tasknews" ? `|${x.accept ? "a" : ""}${x.act ?? ""}${x.busy ? "b" : ""}${x.live ? "l" : ""}` : ""}${x.kind === "cardstrip" ? `|cs${x.sig}${x.first ? "F" : ""}${x.last ? "L" : ""}` : ""}|${x.clip ? `c${x.clip}` : ""}${x.open ? "o" : ""}${x.kind === "day" ? x.text : ""}|${x.top0 ? "T" : ""}${x.bot0 ? "B" : ""}${x.h ?? ""}${x.pic ? `p${x.pic.w}x${x.pic.h}` : ""}${found}`;
  }

  // A row's height before it is measured: bands and gaps are as tall as spaced() made them.
  guess(x) {
    return x.kind === "band" || x.kind === "gap" ? x.h : this.guessBare(x);
  }

  guessBare(x) {
    const w = Math.min(this.width, COLUMN) - 36;
    const lines = (text, width) => String(text ?? "").split("\n").reduce((n, l) => n + Math.max(1, Math.ceil((l.length * 7) / Math.max(120, width))), 0);
    switch (x.kind) {
      case "end": return 10;
      case "top": case "loading": case "note": return 36;
      case "brief": return this.opened.has(x.id) ? (x.who ? 46 + lines(x.text, w - 50) * 20 : 32 + lines(x.text, w) * 19) : 20;
      case "replyref": return 22;
      case "chips": return 30;
      case "imgs": return this.fitThumbs(x.paths).h + 8;
      case "video": return 24;
      case "codehead": return 34;
      case "code": return 16 + (x.clip ?? String(x.code).split("\n").length * 19);
      case "figure": return 24 + (x.clip ?? (figure(x.code)?.lines.length ?? 1) * FIGURE_LINE);
      case "diagram": return 24 + (x.clip ?? x.pic.h);
      case "openbrowser": return 36;
      case "filelinks": return 26;
      case "fold": case "queued": return 26;
      case "day": return 18;
      case "user": case "pending": return 30 + lines(x.text, w * 0.8 - 24) * 20 + (x.from ? 17 : 0) + ((x.images || x.files?.length) ? 20 : 0);
      case "agent": return 30 + (x.clip ?? lines(x.text, w * 0.8 - 24) * 21);
      case "tools": return this.opened.has(x.id) ? 26 + x.steps.length * 19 + this.toolBoxes(x) : 20;
      case "toolmore": return 22;
      case "artifact": return x.pending || x.line ? 20 : 62 + (x.peek?.paths?.some((p) => this.views[p]) ? fitThumbs(x.peek.paths.filter((p) => this.views[p]).map((p) => this.views[p]), PEEK_W - 22).h + 8 : 0) + (x.peek?.text ? 8 + Math.ceil((x.peek.text.length * 7) / (PEEK_W - 22)) * 18 : 0);
      case "tasknews": return x.ask ? 24 + lines(x.text, w - 20) * 18 + (x.suggest ? lines(`${WORDS.suggestedAnswer} ${x.suggest}`, w - 20) * 18 : 0) : x.accept ? 26 : 20;
      case "cardstrip": {
        const s = x.s, edge = (x.first ? 10 : s.gap ?? 8) + (x.last ? 10 : 0);
        const h = s.kind === "title" || s.kind === "text" ? 18 * lines(s.text, w)
          : s.kind === "detail" ? 12 + 16 * Math.min(s.clip ? 11 : Infinity, s.lines?.length ?? 1)
          : { head: 18, controls: 24, option: 32 + (s.desc ? 16 : 0), review: 31, input: 32 }[s.kind] ?? 24;
        return edge + h;
      }
      default: return 60;
    }
  }

  // One row of the conversation. Rows are drawn inside the list's layout: no handlers here,
  // clicks come through the list's on_item_click. A message's last row carries its actions in
  // a band below it, in a layer over the whole row that shows while the pointer is on the row:
  // the row's own hover, so it is always the message under the pointer (the list redraws as
  // the pointer moves, so the hover follows it), and its room is always kept, so nothing moves.
  row(x, t, pre = "") {
    const keep = this.keepIcons === (x.bar ?? x.under)?.of;
    // The band row: its pills always; the rest while the pointer is on it.
    const box = (x.bar ?? x.under)?.box ?? { top: 0, h: ACT_ROW };
    if (x.kind === "band") return div().relative().w_full().h(x.h)
      .child(this.bar(x.bar, t, x.h - box.top - box.h, false))
      .child(div().absolute().inset_0().opacity(keep ? 1 : 0).hover((s) => s.opacity(1)).child(this.bar(x.bar, t, x.h - box.top - box.h, true)));
    const el = this.rowBare(x, t, pre);
    const bar = x.bar ?? x.under;
    if (!bar) return el;
    // The message's last row: the same actions drawn just below it, in the band row's place,
    // while the pointer is on the message (its row isn't clipped: see the list).
    return div().relative().w_full().child(el)
      .child(div().absolute().inset_0().opacity(keep ? 1 : 0).hover((s) => s.opacity(1))
        .child(this.bar(bar, t, -box.top - box.h - (x.under ? FILES_ROW : 0), true)));
  }

  // A band's parts at barLayout()'s places: the hover ones (time, icons, the smiley) or the
  // pills, each drawn in its own layer, so the pills stay while the rest fades in and out.
  bar(bar, t, bottom, hover) {
    const done = this.copied === bar.id;
    const icon = (a) => div().size(ACT).flex().items_center().justify_center().rounded(5).cursor_pointer()
      .text_color(done && a === "copy" ? t.foreground : t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .child(svg(`mods/chat/${done && a === "copy" ? "check" : ICONS[a]}.svg`).size(14));
    const pill = (p) => h_flex().w(PILL).h(PILL_H).gap(4).items_center().justify_center().rounded(PILL_H / 2).border_1().cursor_pointer()
      .when(p.you, (el) => el.bg(t.accent + "26").border_color(t.accent))
      .when(!p.you, (el) => el.border_color(t.border).hover((s) => s.bg(t.hover)))
      .child(div().text_size(13).child(p.emoji))
      .child(div().text_size(11.5).font_medium().text_color(p.you ? t.foreground : t.muted).child(String((p.you ? 1 : 0) + (p.agent ? 1 : 0))));
    const { parts } = this.barLayout(bar);
    return div().absolute().left(0).right(0).bottom(bottom).h(bar.box?.h ?? ACT_ROW)
      .children(parts.filter((p) => Boolean(p.hover) === hover).map((p) => div().absolute().top(0).bottom(0).left(p.x).w(p.w).flex().items_center()
        .when(bar.side === "user" && p.what === "time", (el) => el.justify_end())
        .child(p.what === "time" ? div().pr(bar.side === "user" ? 4 : 0).pl(bar.side === "user" ? 0 : 4).text_size(11.5).text_color(t.dim).child(p.text)
          : p.pill ? pill(p.pill) : icon(p.what))));
  }

  linkSource(terminal = this.addr) {
    if (terminal && terminal !== this.addr) {
      const t = terminals().find((x) => x.address === terminal);
      const machine = terminal.includes("/") ? terminal.split("/")[0] : null;
      return { machine, folder: t?.foreground?.cwd ?? t?.cwd };
    }
    return { machine: this.machine ?? this.taskKey?.machine, folder: this.t?.foreground?.cwd ?? this.t?.cwd ?? this.taskKey?.worktree ?? this.taskKey?.folder ?? props()?.folder };
  }

  // An incoming message can name a different machine and folder from this
  // chat. A sender that has ended may no longer have a known working folder.
  receivedLinkSource(x) {
    if (x.from === "person") return this.linkSource();
    const address = String(x.from ?? "").split(/\s+/)[0];
    const at = x.assistant?.machine || (address.includes("/") ? address.split("/")[0] : this.machine);
    const machine = at === coreName() ? null : at;
    if (!/^([\w.-]+\/)?t\d[0-9a-z]*$/.test(address)) return { machine };
    const terminal = machine ? `${machine}/${address.split("/").pop()}` : address.split("/").pop();
    return this.linkSource(terminal);
  }

  rowBare(x, t, pre = "") {
    // TextView's own selection and URL opening are native. Registering a script
    // link handler here throws during virtual-list layout, even on text with no links.
    const md = (id, text) => TextView.markdown(id, text).selectable(true);
    // A readable column, centered when the pane is wide.
    // At a block's edge a row drops its outer room there: spaced() puts the gap between blocks.
    const col = (el, px = 18, py = 6) => h_flex().w_full().justify_center()
      .child(div().w_full().max_w(COLUMN + 2 * px).px(px).pt(x.top0 ? 0 : py).pb(x.bot0 ? 0 : py).child(el));
    const pad = (el) => col(el, 18, 7);
    // The person's words on the right in an accent tint; the agent's on the left, quieter.
    const most = Math.max(240, Math.floor(Math.min(this.width, COLUMN) * 0.8));
    const bubble = (text, faded) => h_flex().w_full().justify_end().child(
      // An accent tint under the normal text color: readable in light and dark themes (the
      // accent's own text color on the full accent was too faint on light accents).
      div().max_w(most).px(12).py(8).rounded(12).bg(t.accent + "33").border_1().border_color(t.accent + "4d")
        .text_color(t.foreground).when(faded, (el) => el.opacity(0.55))
        .child(md(`${pre}chat-md-${x.id}`, this.findMark(typed(this.mentionsIn(text))) || " ")));
    const theirs = (text) => h_flex().w_full().justify_start().child(
      div().max_w(most).px(12).py(8).rounded(12).bg(t.raised).text_color(t.foreground)
        // Folded: only the lines that show (shownLines()), as their own view
        .child(x.clip ? this.clipped(t.raised, x.clip, md(`${pre}chat-md-fold-${x.id}`, this.findMark(this.mentionsIn(shownLines(text, x.clip, most - 24))) || " "))
          : md(`${pre}chat-md-${x.id}`, this.findMark(this.mentionsIn(text)) || " ")));
    const fileLine = (label) => h_flex().gap(5).items_center().text_size(12).text_color(t.dim)
      .child(svg("mods/chat/paperclip.svg").size(12).flex_none()).child(div().truncate().child(label));
    switch (x.kind) {
      case "end":
        return div().w_full().h(10);
      case "gap":
        return div().w_full().h(x.h);
      case "top":
        return pad(div().w_full().text_center().text_size(12).text_color(t.dim).child(WORDS.top));
      case "loading":
        return pad(div().w_full().text_center().text_size(12).text_color(t.dim).child(WORDS.loading));
      case "note":
        return pad(div().w_full().text_center().text_size(12).text_color(t.muted).child(x.text));
      case "user":
        return pad(v_flex().w_full().items_end().gap(3)
          .when(Boolean(x.from), (el) => el.child(div().text_size(12).text_color(t.dim).child(`From ${this.sender(x.from, x.text)}`)))
          .when(Boolean(x.text), (el) => el.child(bubble(x.text, false)))
          .when(x.images > (x.paths?.length ?? 0), (el) => el.child(fileLine(imagesLine(x.images)))));
      case "pending":
        return pad(v_flex().w_full().items_end().gap(3)
          .when(Boolean(x.text), (el) => el.child(bubble(x.text, !x.delivered || Boolean(x.failed))))
          .when(x.files?.length > 0, (el) => el.child(fileLine(x.files.join(", "))))
          .when(Boolean(x.failed), (el) => el.child(div().text_size(12).text_color(t.blocked).cursor_pointer().child(notSent(x.failed))))
          .when(!x.failed && x.late, (el) => el.child(div().text_size(12).text_color(t.dim).child(WORDS.late)))
          .when(!x.failed && Boolean(x.waiting), (el) => el.child(div().text_size(12).text_color(t.dim).child(x.waiting))));
      case "replyref":
        // The message this one answers, in one dim line above it.
        return col(h_flex().w_full().h(18).justify_end().child(h_flex().max_w(Math.floor(Math.min(this.width, COLUMN) * 0.6)).gap(5).items_center()
          .cursor_pointer().text_size(11.5).text_color(t.dim).hover((s) => s.text_color(t.muted))
          .child(svg("mods/chat/reply.svg").size(12).flex_none())
          .child(div().min_w(0).truncate().child(x.to))), 18, 2);
      case "chips":
        return col(h_flex().w_full().h(24).gap(TASK_GAP).justify_end().children(x.tasks.map((k) => h_flex().w(TASK).h(22).flex_none().px(8).gap(6)
          .items_center().rounded(11).cursor_pointer().bg(t.accent + "26").border_1().border_color(t.accent + "4d").text_size(11.5)
          .hover((s) => s.bg(t.accent + "40"))
          .child(div().flex_none().font_medium().text_color(t.foreground).child(k.ref ?? `#${k.id}`))
          .child(div().min_w(0).truncate().text_color(t.muted).child(k.title)))), 18, 3);
      case "brief": {
        const open = this.opened.has(x.id);
        // Agent to agent, as a group chat (SHEP-12, SHEP-27): a message another agent sent ("Assistant on Mac mini ·
        // Home") or this one sent another ("Assistant → SHEP-4"). One quiet row like a news line: a speech bubble in the
        // accent, who (→ whom) a step stronger, its first words, its time; open, the sender's initial in place of the
        // icon and the whole message as a speech bubble from it, closed again from the same line.
        if (x.who) {
          const avatar = div().size(20).flex_none().rounded(10).flex().items_center().justify_center().text_size(10).font_semibold()
            .bg(x.to ? t.foreground + "1a" : t.accent + "2e").text_color(x.to ? t.muted : t.accent).child(initialOf(x.who));
          return col(v_flex().w_full().px(6).py(QUIET_PY).rounded(7).cursor_pointer().hover((s) => s.bg(t.hover))
            .child(h_flex().h(20).gap(6).items_center().text_size(12).text_color(t.muted)
              .child(open ? avatar : svg("mods/chat/message.svg").size(14).flex_none().text_color(t.accent))
              .child(div().flex_none().font_medium().text_color(t.foreground).child(x.who))
              .when(Boolean(x.to), (el) => el.child(svg("mods/chat/arrow-right.svg").size(12).flex_none().text_color(t.dim))
                .child(div().flex_none().font_medium().text_color(t.foreground).child(x.to)))
              .child(div().flex_1().min_w(0).truncate().child(open ? "" : String(x.text ?? "").split("\n").find((l) => l.trim()) ?? ""))
              .when(x.at > 1e12, (el) => el.child(div().flex_none().text_color(t.dim).child(clock(x.at)))))
            .when(open, (el) => el.child(h_flex().w_full().pl(26).pt(6).pb(2).child(div().max_w(most).px(12).py(8).rounded(12).bg(t.raised)
              .text_size(13).text_color(t.foreground).child(md(`${pre}chat-brief-${x.id}`, x.text || " "))))), 12, 0);
        }
        return col(v_flex().w_full().px(6).py(QUIET_PY).rounded(7).cursor_pointer().hover((s) => s.bg(t.hover))
          .child(h_flex().gap(6).items_center().text_size(12).text_color(t.dim)
            .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none())
            .child(div().flex_none().text_color(t.muted).child(x.label))
            .when(!open && !x.bare, (el) => el.child(div().flex_1().min_w(0).truncate().child(String(x.text ?? "").split("\n").find((l) => l.trim()) ?? ""))))
          .when(open, (el) => el.child(div().pl(18).pt(6).text_size(12.5).text_color(t.muted)
            .child(md(`${pre}chat-brief-${x.id}`, literal(x.text) || " ")))), 12, 0);
      }
      case "video":
        // A video the agent showed: the window can't play one, so a line that opens it in the system's player (clickRow)
        return col(h_flex().w_full().py(QUIET_PY).gap(6).items_center().text_size(12.5).text_color(t.muted).rounded(8).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .child(svg(x.pics ? "mods/chat/paperclip.svg" : "mods/chat/play.svg").size(12).flex_none())
          .child(div().min_w(0).truncate().child(x.pics ? x.text : videoLine(x.text))), 18, 2);
      case "imgs":
        return col(h_flex().w_full().gap(THUMB_GAP).items_start().when(!x.left, (el) => el.justify_end()).when(Boolean(x.left), (el) => el.justify_start()).when(Boolean(x.faded), (el) => el.opacity(0.55))
          .children(this.fitThumbs(x.paths).boxes.map((b) => this.shot(t, b).cursor_pointer())), 18, 4);
      case "agent":
        return pad(theirs(x.text));
      case "codehead": {
        const done = this.copied === x.id;
        return col(h_flex().w_full().h(28).pl(12).pr(4).items_center().rounded_t(8).bg(t.surface).border_1().border_b(0).border_color(t.border)
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(x.lang || "code"))
          // (fixed widths: a press is told apart by its place, clickRow())
          .when(Boolean(x.swap), (el) => el.child(h_flex().w(HEAD_SWAP).h(22).flex_none().items_center().justify_center().rounded(6).cursor_pointer().text_size(12).text_color(t.dim)
            .hover((s) => s.bg(t.hover).text_color(t.foreground)).child(x.swap)))
          .child(h_flex().w(HEAD_COPY).flex_none().justify_end().child(h_flex().h(22).px(6).gap(5).items_center().rounded(6).cursor_pointer().text_size(12).text_color(done ? t.foreground : t.dim)
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .child(svg(`mods/chat/${done ? "check" : "copy"}.svg`).size(12).flex_none()).child(done ? "Copied" : "Copy"))), 18, 0).pt(x.top0 ? 0 : 6);
      }
      case "figure": {
        // Never wrapped: a wide one scrolls sideways. A glyph that may come from another font (an arrow, CJK, an emoji) is
        // drawn over as many digits as it has columns, unseen: they hold the place in whatever font is set.
        const all = figure(x.code).lines;
        const lines = v_flex().flex_none().children((x.clip ? all.slice(0, Math.ceil(x.clip / FIGURE_LINE) + 1) : all).map((l) =>
          h_flex().h(FIGURE_LINE).flex_none().whitespace_nowrap().children(l.map((p) => {
            const el = div().flex_none().when(Boolean(p.role), (e) => e.text_color(FIGURE_INK[p.role](t))).when(p.role === "strong", (e) => e.font_bold());
            return p.cols ? el.relative().child(div().opacity(0).child("0".repeat(p.cols))).child(div().absolute().left(0).top(0).child(p.text)) : el.child(p.text);
          }))));
        return col(div().w_full().rounded_b(8).bg(t.surface).border_1().border_color(t.border).overflow_hidden()
          .font_family(settings().font_family ?? "JetBrains Mono").text_size(12.5).line_height(`${FIGURE_LINE}px`).text_color(t.foreground)
          .child(((body) => (x.clip ? this.clipped(t.surface, x.clip, body) : body))(
            div().id(`${pre}fig-${x.id}`).w_full().px(12).pt(8).pb(10).overflow_x_scrollbar().child(lines))), 18, 0).pb(x.bot0 ? 0 : 6);
      }
      case "diagram": {
        const pic = h_flex().w_full().h(x.pic.h).flex_none().justify_center().child(image(x.pic.rel).w(x.pic.w).h(x.pic.h).flex_none());
        return col(div().w_full().px(12).pt(8).pb(10).rounded_b(8).bg(t.surface).border_1().border_color(t.border).overflow_hidden().cursor_pointer()
          .child(x.clip ? this.clipped(t.surface, x.clip, pic) : pic), 18, 0).pb(x.bot0 ? 0 : 6);
      }
      case "code": {
        // folded, only the lines that show and one under the fade (as shownLines())
        const all = x.code.split("\n");
        // coloured pieces (core/tool-view.js tokens) for a known language's short lines; a long line wraps plain
        const colors = { kw: t.accent, str: green(), num: amber(), com: t.dim };
        const fits = Math.floor((Math.min(this.width, COLUMN) - 36 - 24 - 24) / 7.8);
        const lines = v_flex().w_full().flex_none().children((x.clip ? all.slice(0, Math.ceil(x.clip / 19) + 1) : all).map((l, i) => {
          // (only a line that fits the column: coloured pieces don't wrap, so a longer one stays plain text and wraps)
          const parts = i < 400 && l.length <= fits && family(x.lang) ? tokens(l, x.lang) : null;
          if (!parts || parts.length < 2) return div().min_h(19).child(l || " ");
          return h_flex().min_h(19).whitespace_nowrap().children(parts.map(([s, k]) => (k ? div().flex_none().text_color(colors[k]).child(s) : div().flex_none().child(s))));
        }));
        return col(div().w_full().px(12).py(8).rounded_b(8).bg(t.surface).border_1().border_color(t.border).overflow_hidden()
          .font_family(settings().font_family ?? "JetBrains Mono").text_size(12.5).text_color(t.foreground)
          .child(x.clip ? this.clipped(t.surface, x.clip, lines) : lines), 18, 0).pb(x.bot0 ? 0 : 6);
      }
      case "queued":
        // In Claude Code's own queue (#662): "Queued · it reads it at its next step", and Send now (clickRow()):
        // its Ctrl+Enter takes it at once, mid-turn. Sending… while it presses; why not, if it couldn't.
        return col(h_flex().w_full().h(22).justify_end().gap(4).items_center().text_size(12).text_color(t.dim)
          .child(div().min_w(0).truncate().child(WORDS.inQueue))
          .when(this.kind === "claude", (el) => el.child("·").child(this.steering
            ? div().flex_none().child(this.steering === true ? "Sending…" : this.steering)
            : div().flex_none().cursor_pointer().font_medium().text_color(t.muted).hover((st) => st.text_color(t.foreground)).child(WORDS.sendNow))), 18, 2);
      case "openbrowser":
        return col(h_flex().w_full().h(32).child(h_flex().h(28).px(12).items_center().rounded(14).cursor_pointer().bg(t.hover)
          .text_size(12.5).font_medium().text_color(t.foreground).hover((s) => s.bg(t.selected)).child("Open browser")), 18, 4);
      case "fold":
        // Show more / Show less, under the reply's bubble, in line with its words (clickRow()).
        return col(h_flex().w_full().h(22).pl(12).child(h_flex().h(22).gap(4).items_center().cursor_pointer()
          .text_size(12.5).font_medium().text_color(t.muted).hover((s) => s.text_color(t.foreground))
          .child(x.open ? WORDS.showLess : WORDS.showMore)
          .child(svg(`mods/chat/chevron-${x.open ? "up" : "down"}.svg`).size(14).flex_none())), 18, 2);
      case "filelinks":
        return col(h_flex().w_full().h(22).items_center().when(x.right, (el) => el.justify_end())
          .child(h_flex().h(22).px(12).gap(5).items_center().cursor_pointer().text_size(12.5).text_color(t.muted)
            .hover((s) => s.text_color(t.foreground)).child(svg("mods/chat/paperclip.svg").size(12).flex_none()).child("File links…")), 18, 2);
      case "day":
        return col(div().w_full().text_center().text_size(12).font_medium().text_color(t.dim).child(x.text), 18, 0);
      case "cardstrip":
        // One strip of a card waiting on the person (strips.js): its presses come through
        // clickRow(), by where they were.
        return col(strips.strip(t, x.s, x.first, x.last, pre, null, Boolean(x.ask && x.owner?.lit?.(x.ask))), 18, 0);
      case "pilot":
        // An Autopilot wake: why it woke and, once it shows, how it went; quiet, as a closed ask.
        return col(h_flex().w_full().py(QUIET_PY).gap(6).items_center().text_size(12).text_color(t.dim)
          .child(svg("mods/chat/rocket.svg").size(12).flex_none())
          .child(div().min_w(0).truncate().child(x.text)), 18, 0);
      case "askend":
        // A closed ask: what it asked and how it went, quiet (the card itself is gone).
        return col(h_flex().w_full().py(QUIET_PY).gap(6).items_center().text_size(12).text_color(t.dim)
          .child(svg("mods/chat/check.svg").size(12).flex_none())
          .child(div().min_w(0).truncate().child(x.text)), 18, 0);
      case "artifact": {
        const icon = (n) => svg("mods/artifacts/artifacts.svg").size(n).flex_none();
        // A "Published" line opens its artifact (clickRow): the pointer and a hover say so.
        if (x.pending || x.line) return col(h_flex().w_full().py(QUIET_PY).gap(6).items_center().text_size(12).text_color(t.dim).child(icon(12))
          .when(Boolean(x.art) && !x.pending, (el) => el.rounded(8).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.muted)))
          .child(div().min_w(0).truncate().child(x.pending ? WORDS.publishing : published(x.title, x.v))), 18, 0);
        // The whole card opens it over this chat (rows take no handlers; clickRow): its title, "Artifact · v3" and Open,
        // then its key pictures and first lines (core/recipe.js preview, as the web app's card).
        const peek = x.peek;
        const head = h_flex().w_full().gap(10).items_center()
          .child(div().size(32).flex_none().flex().items_center().justify_center().rounded(8).bg(t.raised).text_color(t.muted).child(icon(16)))
          .child(v_flex().flex_1().min_w(0).gap(1)
            .child(div().font_medium().text_color(t.foreground).truncate().child(x.title))
            .child(div().text_size(12).text_color(t.dim).child(artifactLine(x.version))))
          .child(h_flex().h(28).px(10).flex_none().items_center().rounded(7).border_1().border_color(t.input).bg(t.background)
            .text_size(12.5).font_medium().text_color(t.foreground).child("Open"));
        const shots = peek?.paths?.filter((p) => this.views[p]) ?? [];
        return pad(v_flex().w_full().max_w(PEEK_W).gap(8).px(10).py(8).rounded(10).cursor_pointer()
          .bg(t.surface).border_1().border_color(t.border).hover((s) => s.bg(t.hover))
          .child(head)
          .when(shots.length > 0, (el) => el.child(h_flex().w_full().gap(THUMB_GAP).items_start()
            .children(fitThumbs(shots.map((p) => this.views[p]), PEEK_W - 22).boxes.map((b, i) => this.shot(t, { ...b, path: shots[i] })))))
          .when(Boolean(peek?.text), (el) => el.child(div().w_full().text_size(12.5).text_color(t.muted).child(peek.text))));
      }
      case "tasknews": {
        // A task's news line (newsLines()): its mark, the id, what happened, then its words, dim;
        // a needs-you line still waiting in red. The whole line opens the task (clickRow()); a
        // Ready one's Accept sits at its right end, found by where the press was (rows take no
        // handlers).
        const tick = (c) => div().size(12).flex_none().rounded(6).bg(c).child(svg("mods/tasks/tick.svg").size(12).flex_none().text_color("#ffffff"));
        const dot = (c) => div().size(8).flex_none().rounded(4).bg(c);
        const mark = x.mark === "ready" ? tick(green()) : x.mark === "done" ? tick(t.dim)
          : dot(x.mark === "started" ? amber() : x.mark === "needs" ? (x.live ? red() : t.dim) : t.dim);
        // A worker's ask: the whole question wrapped under its line, the suggested answer on its own, and its button at the
        // line's right end (found by where the press was, as Accept).
        if (x.ask) return col(h_flex().w_full().rounded(RADIUS.card).cursor_pointer().text_size(TEXT.label).text_color(t.dim).hover((s) => s.bg(t.hover))
          .child(v_flex().flex_1().min_w(0).px(6).py(QUIET_PY).gap(2)
            .child(h_flex().w_full().gap(6).items_center()
              .child(h_flex().w(14).h(14).flex_none().items_center().justify_center().child(mark))
              .child(div().flex_none().font_medium().text_color(t.muted).child(x.ref))
              .child(div().flex_none().text_color(x.live ? red() : t.muted).child(x.what)))
            .when(Boolean(x.text), (el) => el.child(div().w_full().min_w(0).pl(20).text_color(x.live ? t.foreground : t.muted).child(rowWords(`${pre}ask-news-${x.id}`, x.text))))
            .when(Boolean(x.suggest), (el) => el.child(div().w_full().min_w(0).pl(20).text_color(t.dim).child(`${WORDS.suggestedAnswer} ${x.suggest}`))))
          // The button's zone: the line's right end, its full height (a press is found by x alone, as Accept's).
          .when(Boolean(x.act), (el) => el.child(div().w(ASK_ZONE[x.act]).flex_none().flex().items_center().justify_center().border_l(1).border_color(t.border)
            .child(button(`ask-${x.act}`, x.busy ? "Sending…" : x.act === "round" ? WORDS.moreRound : WORDS.sendSuggested, { kind: "primary", size: "xs", disabled: Boolean(x.busy) })
              .when(!x.busy, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)))))), 12, 0);
        return col(h_flex().w_full().px(6).py(QUIET_PY).gap(6).items_center().rounded(RADIUS.card).cursor_pointer()
          .text_size(TEXT.label).text_color(t.dim).hover((s) => s.bg(t.hover))
          .child(h_flex().w(14).h(14).flex_none().items_center().justify_center().child(mark))
          .child(div().flex_none().font_medium().text_color(t.muted).child(x.ref))
          .child(div().flex_none().text_color(x.live ? red() : t.muted).child(x.what))
          .when(Boolean(x.text), (el) => el.child(div().flex_none().child("·")).child(div().flex_1().min_w(0).truncate().child(x.text)))
          .when(!x.text, (el) => el.child(div().flex_1()))
          // The Tasks panel's own Accept (ui.js: primary, 20 in a row's line); its press comes
          // through clickRow().
          .when(Boolean(x.accept), (el) => el.child(this.acceptButton(x.busy)
            .when(!x.busy, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88))))), 12, 0);
      }
      case "ask":
        // Red while its dialog is open; once it's gone (answered, or closed without an answer), calm.
        return pad(v_flex().w_full().gap(4).px(12).py(10).rounded(10).border_1().border_color(t.border)
          .child(div().text_size(12).font_medium().text_color(x.closed ? t.dim : t.blocked)
            .child(x.closed === "answered" ? WORDS.askedAnswered : x.closed ? WORDS.askedClosed : WORDS.asked))
          .child(div().text_color(x.closed ? t.muted : t.foreground).child(md(`${pre}chat-md-${x.id}`, x.text))));
      case "error":
        return pad(div().w_full().text_size(12.5).text_color(t.blocked).child(x.text));
      case "tools": {
        const open = this.opened.has(x.id);
        return col(v_flex().w_full().px(6).py(QUIET_PY).rounded(7).cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .child(h_flex().gap(6).items_center().text_size(12).text_color(t.dim)
            .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none())
            .child(div().flex_1().min_w(0).truncate().child(summary(x.steps))))
          .when(open, (el) => el.child(v_flex().pl(18).pt(4).pb(2).gap(3).text_size(12).text_color(t.muted)
            .children(x.steps.flatMap((s) => {
              const box = this.toolBox(s, t, this.outAll.has(x.id));
              return [...s.line.split("\n").map((line) => div().truncate().child(line)), ...(box ? [box] : [])];
            })))), 12, 0);
      }
      case "toolmore": {
        // Show all N more lines / Show less, under an opened tools row, in line with its calls (clickRow())
        return col(h_flex().w_full().h(22).pl(24).child(h_flex().h(22).gap(4).items_center().cursor_pointer()
          .text_size(12).font_medium().text_color(t.muted).hover((s) => s.text_color(t.foreground))
          .child(x.all ? WORDS.showLess : `Show all (${x.n} more lines)`)
          .child(svg(`mods/chat/chevron-${x.all ? "up" : "down"}.svg`).size(14).flex_none())), 12, 0);
      }
    }
    return div();
  }

  // A folded reply's first `h` px of `el`, fading out into `bg` (its bubble's color).
  clipped(bg, h, el) {
    const fade = [0.3, 0.55, 0.8, 0.95];
    return div().relative().w_full().max_h(h).overflow_hidden().child(el)
      .child(v_flex().absolute().left(0).right(0).bottom(0).children(fade.map((o) => div().w_full().h(8).bg(bg).opacity(o))));
  }

  // A press on a row: open a tools row, copy a code block, or a message action.
  clickRow(key, rows, cx, sizes) {
    const row = rows.find((r) => r.id === key);
    if (!row) return;
    if (row.kind !== "cardstrip") this.leaveCard();
    const bar = this.hitBar(row);
    if (bar) { this.act(row.bar, bar, cx); cx.notify(); return; }
    if (row.kind === "tools") {
      if (this.opened.has(key)) this.opened.delete(key);
      else { this.opened.add(key); this.loadResults(row, cx); }
    } else if (row.kind === "toolmore") { if (this.outAll.has(row.of)) this.outAll.delete(row.of); else this.outAll.add(row.of); }
    else if (row.kind === "codehead") {
      // Source / Picture where it's drawn; the rest of the bar copies the source, as any block's
      const from = this.press?.x === undefined ? 0 : this.edges().right - this.press.x - HEAD_PAD - HEAD_COPY;
      if (row.swap && from > 0 && from <= HEAD_SWAP) {
        this.pinned = false; // the bar stays under the pointer
        if (!this.asSource.delete(row.of)) this.asSource.add(row.of);
      } else this.copy(row.code, row.id, cx);
    }
    else if (row.kind === "diagram") this.showImages([{ rel: row.pic.rel, w: row.pic.full.w, h: row.pic.full.h, name: "Diagram", path: `${appHome()}/${row.pic.rel}` }], 0);
    else if (row.kind === "queued" && this.kind === "claude" && !this.steering) this.sendQueuedNow(cx);
    else if (row.kind === "pending" && row.failed) { const p = this.pending.find((x) => x.id === row.id); if (p?.msg) this.retry(p, cx); }
    else if (row.kind === "artifact" && row.art) this.openArtifact(row);
    else if (row.kind === "tasknews") {
      // Accept's place on a Ready line: the line's right end, its padding in (as row() draws it:
      // col(…, 12, 0), then px 6).
      const inner = Math.min(this.width, COLUMN + 24) - 24;
      const off = (this.width + inner) / 2 - 6 - (this.press?.x ?? -1);
      if (row.accept && off >= -2 && off <= (this.cardW.get("accept") ?? ACCEPT) + 2) this.acceptTask(row, cx);
      // A worker's ask: its button's zone, at the row's right end.
      else if (row.act && !row.busy && off + 6 >= -2 && off + 6 <= ASK_ZONE[row.act] + 2) this.askAction(row, cx);
      // Needs you with its card open just under it: the card takes the keys.
      else if (row.asks) { const a = (this.wasks ?? []).find((w) => w.ref === row.ref && !w.secret); if (a) this.workerCards.pressed(a); }
      else this.openTask(row.taskId, row.task);
    }
    else if (row.kind === "cardstrip") {
      // Which of the strip's controls the press was on (rows take no handlers: strips.js hit()).
      const c = strips.hit(row.s, this.press?.x, strips.innerOf(this.edges()), this.cardW);
      if (row.ask) row.owner?.pressed(row.ask);
      if (c?.kind === "input") (c.state ?? null)?.focus();
      else c?.fn?.(cx);
    }
    else if (row.kind === "brief") { if (this.opened.has(key)) this.opened.delete(key); else this.opened.add(key); }
    else if (row.kind === "filelinks") {
      // only on its words (the column's edge, the side the line is on): a press opens a file at once
      const x = this.press?.x ?? -1000, e = this.edges();
      const off = row.right ? e.right - x : x - e.left;
      if (off >= -4 && off <= FILE_LINKS) openFileLinks(row.mention ? this.mentionsIn(row.md) : row.md, cx,
        row.source ?? (row.sent ? this.receivedLinkSource(row.sent) : this.linkSource()), row.rawHtml);
    }
    else if (row.kind === "openbrowser") {
      // only on the pill (the column's edge, then its width)
      const off = (this.press?.x ?? -1) - this.edges().left;
      if (off >= -4 && off <= 130) openTaskBrowser(this.addr, this.taskRef ?? null, null);
    }
    else if (row.kind === "fold") {
      // Only on its words (as rowBare() draws them: the column's edge, the bubble's padding in).
      const off = (this.press?.x ?? -1) - this.edges().left - 12;
      if (off >= -4 && off <= 100) this.toggleFold(row, rows);
    }
    else if (row.kind === "replyref") {
      this.goTo(row.to, row.of, rows);
      // The light goes out natively: its target flips once, the transition does the rest.
      cx.timer.after(80, (cx) => { if (this.flash) { this.flash.on = false; cx.notify(); } });
      cx.timer.after(1400, (cx) => { this.flash = null; cx.notify(); });
    } else if (row.kind === "chips") {
      const off = this.edges().right - (this.press?.x ?? -1);
      const j = Math.floor(off / (TASK + TASK_GAP));
      const k = row.tasks[row.tasks.length - 1 - j];
      if (off >= 0 && off % (TASK + TASK_GAP) <= TASK && k) this.openTask(k.id);
    }
    else if (row.kind === "imgs") {
      // Thumbnails, right-aligned (the person's) or left (the agent's): which one the press was on (rows take no
      // handlers of their own).
      const x = this.press?.x;
      const boxes = this.fitThumbs(row.paths).boxes;
      if (row.left) {
        const off = x === undefined ? -1 : x - this.edges().left;
        for (let i = 0, edge = 0; i < boxes.length && off >= 0; edge += boxes[i].w + THUMB_GAP, i++)
          if (off >= edge && off <= edge + boxes[i].w) { this.openImages(row.paths, i); break; }
      } else {
        const off = x === undefined ? -1 : this.edges().right - x;
        for (let i = boxes.length - 1, edge = 0; i >= 0 && off >= 0; edge += boxes[i].w + THUMB_GAP, i--)
          if (off >= edge && off <= edge + boxes[i].w) { this.openImages(row.paths, i); break; }
      }
    }
    else if (row.kind === "video") this.openVideo(row.path, cx);
    cx.notify();
  }

  // What the agent says it waits for (its status report), e.g. "Do you prefer tea or coffee? (Tea · Coffee)".
  asking() {
    const msg = reportMsg(terminals().find((x) => x.address === this.addr));
    return msg ? msg.replace(/^answer:\s*/i, "").trim() : null;
  }

  // ---- what sits under the conversation -----------------------------------------------------

  // The Tasks panel's Accept (ui.js), drawn here without a handler: a news line is a list row.
  // A worker's ask line's button: the Tasks card's own One more round (review-round.js), or its suggested answer
  // sent to the worker as the person (the card's chip). The line turns calm once the task leaves Needs you.
  askAction(row, cx) {
    if (this.askBusy.has(row.ref)) return;
    this.askBusy.add(row.ref);
    cx.notify();
    cx.spawn(async (cx) => {
      let error = null;
      try {
        if (row.act === "round") {
          await addRound({ machine: this.machine, ref: row.ref, folder: row.folder });
          // calm at once: the 8 s poll would leave the button pressable, and a second press is refused
          await this.loadSpaceTasks(Date.now());
        }
        else {
          const sent = await personHc(["send", row.worker, row.suggest]);
          if (sent.code !== 0) error = "It didn't go through: open its chat.";
          else exec("hc", ["label", row.worker, `herdr.said=${Date.now()}`]).catch(() => {});
        }
      } catch (e) { error = errorText(e); }
      this.askBusy.delete(row.ref);
      if (error) toast({ title: `${row.ref} · ${row.act === "round" ? WORDS.moreRound : WORDS.sendSuggested}`, body: error, level: "alert" });
      cx.notify();
    });
  }

  acceptButton(busy) {
    return button("accept-news", busy ? "Accepting…" : "Review", { kind: "primary", size: "xs", disabled: Boolean(busy) });
  }

  statusLine(t, st) {
    // A card asks (in the timeline, where it appeared): nothing under the conversation repeats it.
    if (this.asks.length || this.sasks?.some((a) => !a.kept) || (this.addr && openCard(this.addr))) return null;
    // The agent this chat is starting, before it says anything.
    if ((this.phase === "starting" || this.phase === "finding") && this.role && this.pending.length) {
      return h_flex().id("chat-status").flex_none().w_full().max_w(COLUMN + 36).mx_auto().h(30).px(18).gap(8).items_center().text_size(12).text_color(t.muted)
        .child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900))
        .child(div().flex_1().min_w(0).truncate().child(`Starting the ${this.role === "coordinator" ? "Assistant" : this.role}…`));
    }
    if (st === "working") {
      // What it is doing, in plain words, for how long, and Stop. The line has the composer box's
      // edges (same width and padding), so Stop's right edge is the box's.
      const secs = Math.max(0, Math.floor((Date.now() - (this.workingSince ?? Date.now())) / 1000));
      // (core/chat-view.js: the web app's working line says the same)
      const report = reportMsg(terminals().find((x) => x.address === this.addr));
      const doing = this.stopping ? WORDS.stopping : doingWords(this.conv, report) ?? WORDS.working;
      // Only waiting (hc wait, a sleep, a monitor, a helper it waits on): calm, no spinner; a
      // message wakes it (or comes in at once).
      const waiting = this.waitingNow() && !this.stopping;
      return h_flex().id("chat-status").flex_none().w_full().max_w(COLUMN + 28).mx_auto().h(30).px(14).gap(8).items_center().text_size(12).text_color(t.muted)
        .when(waiting, (el) => el.child(svg("mods/chat/clock.svg").size(12).flex_none().text_color(t.dim)))
        .when(!waiting, (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .child(div().flex_1().min_w(0).truncate().child(doing))
        .child(div().flex_none().font_family(settings().font_family ?? "JetBrains Mono").text_size(11.5).text_color(t.dim)
          .child(elapsed(secs)))
        .child(h_flex().id("chat-stop").h(22).px(8).gap(6).flex_none().items_center().rounded(6).border_1().border_color(t.input)
          .text_size(12).text_color(t.muted)
          .when(this.stopping, (el) => el.opacity(0.45))
          .when(!this.stopping, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); this.stop(cx); }))
          .child(svg("mods/chat/stop-chip.svg").size(8).flex_none())
          .child(div().child("Stop"))
          .child(div().text_size(11).text_color(t.dim).child("Esc")));
    }
    if (st === "blocked") {
      return div().flex_none().w_full().max_w(COLUMN + 28).mx_auto().px(14).pt(6).child(h_flex().px(12).py(10).gap(10).items_center().rounded(10)
        .bg(t.surface).border_1().border_color(t.border)
        .child(div().size(8).flex_none().rounded(4).bg(t.blocked))
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().font_medium().text_color(t.foreground).child(WORDS.needsYou))
          .child(div().text_size(12).text_color(t.muted).child(this.asking() ?? WORDS.askingInTerminal)))
        .child(this.button("chat-open-terminal", WORDS.openTerminal,"mods/workspace-chrome/terminal.svg", "primary", t, () => this.toTerminal())));
    }
    return null;
  }

  // Why a call can't start (no key yet).
  callBar(t) {
    const wrap = (el) => div().flex_none().w_full().max_w(COLUMN + 28).mx_auto().px(14).pt(6).child(el);
    if (!addonOn("calls")) this.callHelp = false; // switched off while its help showed
    if (this.callHelp) {
      return wrap(v_flex().px(12).py(10).gap(8).rounded(8).bg(t.surface).border_1().border_color(t.border)
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().text_size(TEXT.body).font_medium().text_color(t.foreground).child("Voice calls need an ElevenLabs key"))
          .child(this.iconButton("call-help-close", "mods/chat/x.svg", t, false, () => { this.callHelp = false; })))
        .child(div().text_size(TEXT.label).text_color(t.muted).child("Add your key in Settings › Secrets as ELEVENLABS_API_KEY, then press the call button again."))
        .child(h_flex().child(this.button("call-help-secrets", "Open Secrets", null, "secondary", t, () => {
          this.callHelp = false;
          openOverlay({ mod: "skepr-settings", kind: "dialog", width: 820, height: 620, props: { section: "secrets" } });
        }))));
    }
    return null;
  }

  // The agent's helpers that are busy: its CLI's own (Claude Code's helpers launched and not
  // finished, Codex's spawned agents) count as working; Herdr's (terminals it started with hc:
  // their parent is this agent) count when they report working or blocked. Idle or finished
  // helpers, and programs that report nothing, don't count.
  helpers() {
    // Only the CLI's own subagents (Claude Code's Agent/Task runs, Codex's spawned agents), from
    // its log. Agents it started with hc are terminals Herdr already lists under it in the
    // Agents sidebar, so they aren't repeated here.
    return (this.conv?.running?.() ?? []).map((h) => ({ label: h.desc, at: h.at }));
  }

  // Only waiting: its current call is itself a wait (hc wait, a sleep, a monitor, wait_agent, a
  // helper it waits on). Helpers merely existing don't make it wait.
  waitingNow() {
    return Boolean(this.conv?.waiting);
  }

  // What the agent left running in the background (its shells and watchers, core/bg-jobs.js):
  // live while its agent is, none once it ended or this chat only shows its log.
  jobs() {
    if (!this.conv || this.phase !== "ready" || this.ended || !KINDS[this.kind]) return [];
    return this.bgJobs.list(this.kind, this.conv);
  }

  // Runs a shell script on the agent's machine (core/bg-jobs.js: its first argument is $0).
  runThere(script, args) {
    return exec("sh", ["-c", script, ...args], { on: this.machine });
  }

  // Claude Code's helpers from the files beside the log (one started from a script is nowhere
  // else), at most every 3 s on the log's own watch: never per render.
  async lookHelpers(cx) {
    if (this.ended) {
      // its helpers ended with it, and nobody looks any more
      if (this.helperList?.length) { this.helperList = []; this.conv?.helperFiles([]); cx.notify(); }
      return;
    }
    if (this.kind !== "claude" || this.phase !== "ready" || !this.path || !this.conv || Date.now() - (this.helpersAt ?? 0) < 3000) return;
    this.helpersAt = Date.now();
    const path = this.path;
    const r = await this.runThere(HELPERS, ["helpers", path, String(Math.floor(this.t?.created_ms ?? 0))]);
    if (path !== this.path || !this.conv || r.code) return;
    const was = JSON.stringify(this.conv.running().map((h) => h.desc));
    this.helperList = helperRows(r.stdout);
    this.conv.helperFiles(this.helperList);
    if (JSON.stringify(this.conv.running().map((h) => h.desc)) !== was) cx.notify();
  }

  // A look at the agent's processes when one is due, and the open row's last lines again.
  async lookJobs(cx) {
    const pid = this.t?.foreground?.pid;
    if (!pid || !this.conv || this.phase !== "ready") return;
    const jobs = this.bgJobs;
    if (jobs.due(this.kind, this.conv) && await jobs.look((s, a) => this.runThere(s, a), this.kind, pid, this.conv)) cx.notify();
    const open = this.jobs().find((j) => j.id === this.jobOpen);
    // #1103: an open subagent row (c:<address>) is no job: it stays open while its subagent is listed.
    const kid = String(this.jobOpen ?? "").startsWith("c:") && subagentsOf(terminals(), this.addr, Date.now()).some((k) => `c:${k.address}` === this.jobOpen);
    if (this.jobOpen && !open && !kid) { this.jobOpen = null; cx.notify(); }
    if (open?.path) {
      const text = await jobs.output((s, a) => this.runThere(s, a), open);
      if (text !== null && text !== this.jobOut.get(open.id)) { this.jobOut.set(open.id, text); cx.notify(); }
    }
  }

  // Stop on an open row: its processes end; its CLI then tells the agent, as when it stops one.
  stopJob(job, cx) {
    const pid = this.t?.foreground?.pid;
    if (!pid || this.jobStopping.has(job.id)) return;
    this.jobStopping.add(job.id);
    const jobs = this.bgJobs;
    cx.spawn(async (cx) => {
      await jobs.stop((s, a) => this.runThere(s, a), this.kind, pid, job).catch(() => {});
      this.jobStopping.delete(job.id);
      if (this.jobOpen === job.id) this.jobOpen = null;
      cx.notify();
    });
  }

  // Above the box: the CLI's subagents at work, then its background shells and watchers, at most one
  // row of each kind (SHEP-92, as the web's): one shows as its own row (an icon, its name, how long),
  // two or more as one row ("3 background processes", their shared state, the newest's name) that
  // opens in place to the list of them. A shell's or watcher's row opens to its command, what it
  // printed last (Claude Code's), and Stop.
  background(t, st, rcx) {
    const now = Date.now();
    // its own helper agents in herdr first (SHEP-54: a reviewer it started as its hc child), then the CLI's
    const kids = this.phase === "ended" ? [] : subagentsOf(terminals(), this.addr, now).map((k) => ({ ...k, kind: "child", id: `c:${k.address}`, label: k.title }));
    const shown = [...kids, ...this.helpers().map((h) => ({ ...h, kind: "agent" })), ...this.jobs()];
    if (!shown.length) return null;
    const ago = (at) => {
      if (!at) return "";
      const s = Math.max(0, Math.floor((now - at) / 1000));
      return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`;
    };
    const mono = settings().font_family ?? "JetBrains Mono";
    const age = (h) => div().flex_none().font_family(mono).text_size(11.5).text_color(t.dim).child(ago(h.at));
    const row = (h, i) => {
      if (h.kind === "child") return this.subagentRow(h, t, age, rcx);
      if (h.kind === "agent") return h_flex().id(`helper-${i}`).w_full().h(24).px(6).gap(8).items_center().text_size(12)
        .child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900))
        .child(div().flex_1().min_w(0).truncate().font_medium().text_color(t.foreground).child(h.label))
        .child(age(h));
      const on = this.jobOpen === h.id;
      const head = h_flex().id(`job-${h.id}`).w_full().h(24).px(6).gap(8).items_center().rounded(6).cursor_pointer().text_size(12)
        .when(on, (el) => el.bg(t.hover))
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.jobOpen = on ? null : h.id;
          cx.notify();
          if (!on) go(cx, async (cx) => this.lookJobs(cx));
        })
        .child(svg(h.kind === "monitor" ? "mods/chat/eye.svg" : "mods/workspace-chrome/terminal.svg").size(12).flex_none().text_color(t.working))
        .child(div().flex_1().min_w(0).truncate().font_medium().text_color(t.foreground).child(h.label))
        .child(age(h))
        .child(svg(on ? "mods/chat/chevron-up.svg" : "mods/chat/chevron-down.svg").size(12).flex_none().text_color(t.dim));
      if (!on) return head;
      const out = this.jobOut.get(h.id);
      const lines = out === undefined ? null : out.split("\n").slice(-8).map((l) => (l.length > 200 ? l.slice(0, 199) + "…" : l));
      const stopping = this.jobStopping.has(h.id);
      return v_flex().w_full().child(head)
        .child(v_flex().w_full().pl(26).pr(6).pt(4).pb(6).gap(6)
          .child(div().w_full().font_family(mono).text_size(11.5).text_color(t.muted).child(h.cmd.length > 300 ? h.cmd.slice(0, 299) + "…" : h.cmd))
          .when(Boolean(h.path), (el) => el.child(v_flex().w_full().px(8).py(6).rounded(6).bg(t.surface).border_1().border_color(t.border)
            .font_family(mono).text_size(11.5).text_color(t.dim)
            .children(lines === null ? [div().child("Loading…")] : lines.length && lines.some(Boolean) ? lines.map((l) => div().w_full().truncate().child(l || " ")) : [div().child("(no output)")])))
          .child(h_flex().child(stopping
            ? h_flex().h(28).px(10).items_center().text_size(12.5).text_color(t.dim).child(WORDS.stopping)
            : this.button(`job-stop-${h.id}`, "Stop", "mods/chat/stop.svg", "secondary", t, (cx) => this.stopJob(h, cx)))));
    };
    // two or more of a kind: one row, opening in place to each of them
    this.groupOpen ??= {};
    const group = (g) => {
      const on = Boolean(this.groupOpen[g.kind]);
      const icon = g.kind === "proc" ? svg("mods/workspace-chrome/terminal.svg").size(12).flex_none().text_color(t.working)
        : g.status === "working" ? svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)
        : g.status === "needs" ? div().size(6).mx(3).flex_none().rounded(3).bg(red(t))
        : svg("mods/chat/check.svg").size(12).flex_none().text_color(t.dim);
      const head = h_flex().id(`bg-group-${g.kind}`).w_full().h(24).px(6).gap(8).items_center().rounded(6).cursor_pointer().text_size(12)
        .when(on, (el) => el.bg(t.hover))
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { cx.stop_propagation(); this.groupOpen[g.kind] = !on; cx.notify(); })
        .child(icon)
        .child(div().flex_none().font_medium().text_color(t.foreground).child(g.words))
        .when(g.kind === "sub", (el) => el.child(div().flex_none().text_color(g.status === "needs" ? red(t) : t.dim).child(subagentWord(g.status))))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(g.newest.label ?? ""))
        .child(age(g.newest.ended ? { at: Date.now() - (g.newest.ended - g.newest.at) } : g.newest))
        .child(svg(on ? "mods/chat/chevron-up.svg" : "mods/chat/chevron-down.svg").size(12).flex_none().text_color(t.dim));
      if (!on) return head;
      return v_flex().w_full().child(head).child(v_flex().w_full().pl(20).pt(2).children(g.items.map((h) => row(h, shown.indexOf(h)))));
    };
    return v_flex().flex_none().w_full().max_w(COLUMN + 28).mx_auto().px(14).pt(4)
      .children(bgGroups(shown).map((g) => (g.words ? group(g) : row(g.items[0], shown.indexOf(g.items[0])))));
  }

  // One subagent over the box (SHEP-54), as the web's: its status (a spinner at work, red asking, a check once done),
  // "Reviewer · Codex", its state in words and how long. It opens to what it does now and "Open its chat": its own
  // conversation in a dialog (a view only, as a task's thread), where the person can watch or talk to it.
  subagentRow(h, t, age, rcx) {
    // one that ended keeps its row a while, done, but no longer opens: its log is found by its running process
    const on = this.jobOpen === h.id && !h.ended;
    const word = subagentWord(h.status);
    const icon = h.status === "working" ? svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)
      : h.status === "needs" ? div().size(6).mx(3).flex_none().rounded(3).bg(red(t))
      : svg("mods/chat/check.svg").size(12).flex_none().text_color(t.dim);
    const head = h_flex().id(`sub-${h.address}`).w_full().h(24).px(6).gap(8).items_center().rounded(6).cursor_pointer().text_size(12)
      .when(on, (el) => el.bg(t.hover))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); if (h.ended) return; this.jobOpen = on ? null : h.id; if (!on) this.subagentWords(h.address, cx); cx.notify(); })
      .child(icon)
      .child(div().min_w(0).truncate().font_medium().text_color(t.foreground).child(h.label))
      .child(div().flex_none().text_color(h.status === "needs" ? red(t) : t.dim).child(word))
      .child(div().flex_1())
      .child(age(h.ended ? { at: Date.now() - (h.ended - h.at) } : h))
      .child(h.ended ? div().size(12).flex_none() : svg(on ? "mods/chat/chevron-up.svg" : "mods/chat/chevron-down.svg").size(12).flex_none().text_color(t.dim));
    if (!on) return head;
    const k = terminals().find((x) => x.address === h.address);
    const now = typeof k?.status === "object" ? k.status?.msg : null;
    // its last words, from its own log (read when opened, again every few seconds while open: subagentWords)
    const said = this.subSaid?.get(h.address);
    // (one that hasn't ended in a minute is hung or cut off: asked again)
    const since = Date.now() - (this.subAt?.get(h.address) ?? 0);
    if (rcx && since > (this.subPulling?.has(h.address) ? 60000 : 4000)) this.subagentWords(h.address, rcx);
    return v_flex().w_full().child(head)
      .child(v_flex().w_full().pl(26).pr(6).pt(4).pb(6).gap(6)
        .children(said === undefined ? [div().text_size(12).text_color(t.dim).child("Loading…")]
          : said.map((w) => div().w_full().pl(8).border_l(2).border_color(t.border).text_size(12).text_color(t.muted).child(w.length > 400 ? w.slice(0, 399) + "…" : w)))
        .when(Boolean(now) || (said !== undefined && !said.length), (el) => el.child(div().w_full().truncate().text_size(11.5).text_color(t.dim).child(now || "Nothing said yet.")))
        .child(h_flex().child(this.button(`sub-open-${h.address}`, WORDS.subOpen, "mods/chat/arrow-right.svg", "secondary", t, () =>
          openOverlay({ mod: "chat", kind: "dialog", width: 760, height: 0.85, props: { terminal: h.address, thread: true, title: h.label } })))));
  }

  // A subagent's last two messages, from its own session log (core/chat-reader.js, as the web's service reads it).
  subagentWords(addr, cx) {
    this.subSaid ??= new Map(); this.subPulling ??= new Set(); this.subAt ??= new Map(); this.subReaders ??= new Map();
    this.subPulling.add(addr);
    this.subAt.set(addr, Date.now());
    const machine = addr.includes("/") ? addr.split("/")[0] : null;
    let r = this.subReaders.get(addr);
    if (!r) this.subReaders.set(addr, (r = new ChatReader({ sh: (script, args, on) => exec("sh", ["-c", script, ...args], { on: on ?? machine }) }, addr)));
    cx.spawn(async (cx) => {
      try {
        const got = await hc(["get", addr, "--json"]).then((x) => JSON.parse(x.stdout || "{}")).catch(() => null);
        if (got) await r.locate(got);
        await r.pull();
        const items = r.conv?.items ?? [];
        this.subSaid.set(addr, items.filter((x) => x.kind === "agent" && x.text).slice(-2).map((x) => norm(x.text)));
      } catch { this.subSaid.set(addr, []); }
      this.subPulling.delete(addr);
      cx.notify();
    });
  }

  // Held messages, each with Edit and Cancel; they go once the agent is free.
  queued(t) {
    if (!this.queue.length) return null;
    const ghost = (id, label, fn) => h_flex().id(id).h(22).px(8).flex_none().items_center().rounded(6).cursor_pointer().text_size(12).font_medium()
      .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); fn(cx); cx.notify(); })
      .child(label);
    return v_flex().flex_none().w_full().max_w(COLUMN + 28).mx_auto().px(14).pt(6).gap(4).children(this.queue.map((m) =>
      h_flex().id(`queued-${m.id}`).w_full().h(40).pl(10).pr(4).gap(8).items_center().rounded(8).border_1().border_color(t.border).bg(t.background)
        .child(svg("mods/chat/clock.svg").size(14).flex_none().text_color(t.dim))
        .child(v_flex().flex_1().min_w(0)
          .child(div().truncate().text_size(12.5).text_color(t.foreground).child(m.label ?? (m.text || m.files.map((f) => f.name).join(", "))))
          .child(div().truncate().text_size(12).text_color(t.dim).child(WORDS.queued)))
        .child(ghost(`queued-now-${m.id}`, WORDS.sendNow,(cx) => this.sendQueued(m, cx)))
        .child(ghost(`queued-edit-${m.id}`, "Edit", (cx) => this.editQueued(m, cx)))
        .child(div().id(`queued-x-${m.id}`).size(22).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer().text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); this.cancelQueued(m, cx); cx.notify(); })
          .child(svg("mods/chat/x.svg").size(12)))));
  }

  // The "/" list: the agent's commands that match what is typed.
  slashList(t, list) {
    if (!list.length) return null;
    const sel = Math.min(this.slashSel, list.length - 1);
    return v_flex().w_full().p(4).gap(1).border_b(1).border_color(t.border).children(list.map((c, i) =>
      h_flex().id(`slash-${c.key ?? c.name}`).h(28).px(8).gap(10).items_center().rounded(6).cursor_pointer()
        .when(i === sel, (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { cx.stop_propagation(); this.pick(c, cx); })
        .child(div().flex_none().text_size(12.5).font_medium().text_color(t.foreground).child(c.task || c.space || c.session ? c.name : `/${c.name}`))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(c.task ? t.muted : t.dim).child(c.about))
        .when(Boolean(c.state), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(c.state)))));
  }

  // Files waiting to go: small tiles above the box, each removable.
  tiles(t) {
    if (!this.files.length && !this.quote) return null;
    return v_flex().w_full().px(10).pt(8).gap(6)
      .when(Boolean(this.quote), (el) => el.child(h_flex().w_full().h(24).pl(4).gap(6).items_center()
        .child(svg("mods/chat/reply.svg").size(12).flex_none().text_color(t.dim))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(norm(this.quote.text)))
        .child(div().id("quote-x").size(22).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer().text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); this.quote = null; this.saveSoon(cx); cx.notify(); })
          .child(svg("mods/chat/x.svg").size(12)))))
      .when(this.files.length > 0, (el) => el.child(div().flex().flex_wrap().gap(8).pt(2).children(this.files.map((f, i) => {
        const imgs = this.files.filter((x) => x.image).map((x) => x.path);
        const tile = f.image
          ? this.thumb(t, f.path).id(`file-${i}`).cursor_pointer()
            .on_click((_e, cx) => { cx.stop_propagation(); this.openImages(imgs, imgs.indexOf(f.path)); })
          // Not an image: a tile of the same size with its icon and a short name.
          : v_flex().id(`file-${i}`).size(THUMB).flex_none().px(4).gap(3).items_center().justify_center().rounded(8)
            .border_1().border_color(t.border).bg(t.surface)
            // A pasted text opens to read.
            .when(Boolean(f.text), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); this.openText(f); }))
            .child(svg("mods/chat/file.svg").size(16).flex_none().text_color(t.dim))
            .child(div().w_full().text_center().truncate().text_size(10.5).text_color(t.muted).child(f.name));
        return div().relative().flex_none().child(tile)
          .child(div().id(`file-x-${i}`).absolute().top(-6).right(-6).size(18).flex().items_center().justify_center().rounded(9).cursor_pointer()
            .bg(t.popover).border_1().border_color(t.border).text_color(t.muted).hover((s) => s.text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); attach.drop(f); this.files = this.files.filter((x) => x !== f); this.saveSoon(cx); cx.notify(); })
            .child(svg("mods/chat/x.svg").size(10)));
      }))));
  }

  // An image as a THUMB-sized square, cropped to fill it (attach.cover); a quiet square until its
  // size is known (needViews).
  thumb(t, path) {
    const v = this.views[path];
    const box = div().relative().size(THUMB).flex_none().rounded(8).overflow_hidden().bg(t.raised);
    const edge = div().absolute().inset_0().rounded(8).border_1().border_color(t.foreground + "1a");
    if (!v) return box.child(edge);
    const c = attach.cover(v.w, v.h, THUMB);
    return box.child(image(v.rel).absolute().left(c.left).top(c.top).w(c.w).h(c.h)).child(edge);
  }

  // Thumbnails under a message: each image whole, its shape kept, fitted in THUMB_ONE or
  // THUMB_MANY, never above its own size, all shrunk together when the row would pass the
  // column. A quiet box until its size is known. { boxes: [{ path, w, h }], h: the row's height }.
  fitThumbs(paths) {
    // core/chat-view.js: the web app's chat sizes them the same way.
    const { left, right } = this.edges();
    const fit = fitThumbs(paths.map((p) => this.views[p] ?? null), right - left);
    return { boxes: fit.boxes.map((b, i) => ({ ...b, path: paths[i] })), h: fit.h };
  }

  // One of those: the whole image, rounded, a faint edge drawn over it.
  shot(t, b) {
    const v = this.views[b.path];
    return div().relative().w(b.w).h(b.h).flex_none().rounded(8).overflow_hidden().bg(t.raised)
      .when(Boolean(v), (el) => el.child(image(v.rel).size_full()))
      .child(div().absolute().inset_0().rounded(8).border_1().border_color(t.foreground + "1a"));
  }

  // The images the chat shows, linked where image() can load them, with their sizes. Asked once each.
  needViews(paths, cx) {
    const want = [...new Set(paths)].filter((p) => p && !this.views[p] && !this.viewAsked.has(p));
    if (!want.length) return;
    for (const p of want) this.viewAsked.add(p);
    // Asked from render: start it right after.
    cx.timer.after(0, (cx) => go(cx, async (cx) => {
      Object.assign(this.views, await attach.viewable(want));
      cx.notify();
    }));
  }

  // The pane's size as the window reports it, kept at zoom 1 (the column's width, the rows' wrap).
  paneSize(size) {
    const w = unzoom(size.width), h = unzoom(size.height);
    // the plan popup doesn't follow its button: resized, it just closes
    const plan = shared(PLAN_OPEN);
    if (plan?.key === this.areaKey() && this.height && (Math.abs(w - this.width) > 1 || Math.abs(h - this.height) > 1)) closeOverlay(plan.overlay);
    if (Math.abs(w - this.width) > 1) this.width = w;
    this.height = h;
  }

  // A press on the chat: where in the pane at zoom 1 (x, y: what the hit tests compare with the layout), and as the
  // window said it (rx, ry: with pressWin, where the pane sits in the window, for what opens over it).
  notePress(e) {
    const x = e.local_position?.x, y = e.local_position?.y;
    this.press = { x: unzoom(x), y: unzoom(y), rx: x, ry: y, at: Date.now() };
  }

  // SHEP-192 (GitHub #916): a press in the chat that moves is a drag, which selects the text under it. The selection stays
  // until the next press in the chat, so refocus() leaves the keyboard where it is meanwhile (Ctrl+C copies it).
  noteDrag(at) {
    if (!this.pressing || this.pressMoved || !at || !this.pressWin) return;
    if (Math.hypot(at.x - this.pressWin.x, at.y - this.pressWin.y) > 3) this.pressMoved = true;
  }

  // Words of the conversation are selected: the last press was on it, and dragged over it or clicked twice (a selection
  // stays until the next press).
  get textSelected() { return Boolean(this.textDown) && (this.pressMoved || this.textDown.clicks > 1); }

  // This chat pane in the window ({ x, y, width, height }), from the press that opens something
  // over it (the viewers: images, text, artifacts); null before any press.
  paneArea() {
    const p = this.pressWin, local = this.press;
    if (!p || local?.rx === undefined) return null;
    const z = zoomOf();
    return { x: p.x - local.rx, y: p.y - (local.ry ?? 0), width: Math.round(this.width * z), height: Math.round((this.height ?? 700) * z) };
  }

  // Where this chat is and whether its box has the keyboard, for the search's artifacts (artview.js
  // chatArea()): its pane's, or "thread" for a task's chat in the Tasks panel. The area is noted
  // when the pointer's event bounds say it moved or resized (b), forgotten on a resize (null).
  areaKey() { return this.inner || this.thread ? "thread" : this.myPane(); }

  noteArea(b) {
    if (b && this.area && ["x", "y", "width", "height"].every((k) => Math.abs(this.area[k] - b[k]) < 1)) return;
    if (!b && !this.area) return;
    this.area = b ? { x: b.x, y: b.y, width: b.width, height: b.height } : null;
    noteChatArea(this.areaKey(), { area: this.area });
  }

  // A pasted text file in the viewer (mods/chat-image), over this chat pane.
  openText(f) {
    const a = this.paneArea();
    const at = a ? { x: a.x, y: a.y } : "pointer";
    const width = Math.round(this.width * zoomOf()), height = Math.round((this.height ?? 700) * zoomOf());
    openOverlay({ mod: "chat-image", kind: "popup", frame: "none", width, height, at, props: { textPath: f.path, title: f.name, width, height } });
  }

  // A video the agent showed, in the system's player: the window can't play one. Another machine's is there, not
  // here: the web app plays it.
  openVideo(path, cx) {
    if (!path) { toast({ title: "It's on another machine", body: "Open this chat in the web app to see it.", level: "info" }); return; }
    openFilePath(path, cx, this.linkSource());
  }

  // What an artifact's card shows of it: its key pictures (linked for image(): needViews) and its first lines, from its
  // recipe on this machine (core/recipe.js preview, as the web app's card). Read once per version; null until then,
  // and for another machine's (its card stays the title and Open).
  peekOf(id, version) {
    return this.machine || !id || !version ? null : this.peeks?.get(`${id}:${version}`) ?? null;
  }

  // Read for the latest cards in these rows that have no preview yet (asked once each; from render, so right after).
  needPeeks(rows, cx) {
    if (this.machine) return;
    this.peeks ??= new Map();
    const want = rows.filter((r) => r.kind === "artifact" && r.art && !r.line && !r.pending && !this.peeks.has(`${r.art}:${r.version}`));
    if (!want.length) return;
    for (const r of want) this.peeks.set(`${r.art}:${r.version}`, null);
    cx.timer.after(0, (cx) => go(cx, async (cx) => {
      for (const r of want) {
        const dir = `${(await dirsReady()).artifacts}/files/${r.art}/v${r.version}`;
        try {
          const p = preview(JSON.parse(await readTextFile(`${dir}/recipe.json`)));
          const text = p.lines.join(" · ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`#>]+/g, "").trim();
          this.peeks.set(`${r.art}:${r.version}`, { paths: p.images.map((src) => `${dir}/${src}`), text: text.length > 200 ? `${text.slice(0, 199)}…` : text });
        } catch {}
      }
      cx.notify();
    }));
  }

  // The viewer (mods/chat-image) on these images, from the i-th.
  openImages(paths, i) {
    const all = paths.map((p) => this.views[p] ? { ...this.views[p], name: p.split("/").pop(), path: p } : null);
    const images = all.filter(Boolean);
    if (!images.length) return;
    this.showImages(images, images.indexOf(all[i] ?? images[0]));
  }

  showImages(images, i) {
    // Over this chat pane, at its size (a popup's root needs its size spelled out).
    const a = this.paneArea();
    const at = a ? { x: a.x, y: a.y } : "pointer";
    const width = Math.round(this.width * zoomOf()), height = Math.round((this.height ?? 700) * zoomOf());
    openOverlay({ mod: "chat-image", kind: "popup", frame: "none", width, height, at,
      props: { images, index: Math.max(0, Math.min(images.length - 1, i)), width, height } });
  }

  // The box's height. A hidden copy of the words at the box's width (composer()) says how many
  // rows they take; the textarea gets one row more than that, the spare one tucked under the
  // toolbar, so its words never overflow it: no scrollbar and no nudge while they fit (8
  // rows). Past 8 it shows 8 and scrolls, with its bar. A taller box shortens the list above
  // it, so the list goes back to its end the same frame when it was following the newest.
  sizeBox() {
    const rows = this.lineH && this.textH ? Math.max(1, Math.round(this.textH / this.lineH)) : 1;
    const want = Math.min(rows, 8);
    const spare = Boolean(this.lineH) && rows <= 8;
    const key = `${want}|${spare}`;
    if (key === this.boxKey) return;
    this.boxKey = key;
    this.boxRows = want;
    this.boxSpare = spare;
    this.box.set_rows(spare ? want + 1 : want);
    if (this.pinned) this.stick = true;
  }

  // The desktop's own file picker (attach.pick(): xdg-desktop-portal's, or macOS's own): the chosen files join
  // the message as tiles, as a drop or a paste makes them.
  pickFiles(cx) {
    const moved = this.watchBox();
    cx.spawn(async (cx) => {
      const { code, paths: list, why } = await attach.pick();
      // said beside the + button (#1225), not at the pane's edge
      this.pickError = code !== 0 ? `Couldn't open the file picker${why ? `: ${why}` : "."}` : null;
      if (!list.length) { cx.notify(); return; }
      this.attachFiles(attach.paths(list), cx);
      this.saveSoon(cx);
      this.takeBox(cx, undefined, moved);
      cx.notify();
    });
  }

  // The composer's round buttons: one size and shape, so Send, Call, End call, the mic and Mute
  // never change size or move; only the icon and fill change.
  //   fill: "solid" (Send), "call" (Call), "danger" (End call), "on" (muted), "quiet" (Mute), "ghost", "off"
  round(id, icon, t, fill, fn) {
    const el = div().id(id).size(ROUND).flex_none().flex().items_center().justify_center().rounded(ROUND / 2)
      .when(fill === "solid", (el) => el.bg(t.solid).text_color(t.solid_foreground))
      .when(fill === "call" || fill === "on", (el) => el.bg(t.foreground).text_color(t.background))
      .when(fill === "danger", (el) => el.bg(t.blocked).text_color("#ffffff"))
      .when(fill === "quiet", (el) => el.bg(t.raised).text_color(t.foreground))
      .when(fill === "rec", (el) => el.bg(t.blocked + "22").text_color(t.blocked))
      .when(fill === "off", (el) => el.bg(t.raised).text_color(t.dim))
      .when(fill === "ghost", (el) => el.text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .child(icon === "spinner" ? svg("mods/workspace-chrome/spinner.svg").size(14).spin(900) : svg(icon).size(14));
    if (!fn) return el;
    return el.cursor_pointer().when(fill !== "ghost", (el) => el.hover((s) => s.opacity(0.85)))
      .on_click((_e, cx) => { cx.stop_propagation(); fn(cx); cx.notify(); });
  }

  // The bottom row's left part, the same in a call and out of it: what the agent runs on (opens the picker; not during a call).
  pickParts(t, open) {
    const c = this.current();
    // Sized to its words, never cut: a narrow chat drops "· 1M" first.
    const model = String(c?.label ?? agent.modelName(c?.model) ?? "");
    // (up to 400 only the model: its level and speed stay in the menu)
    const bare = (this.width ?? 600) <= 400;
    const pick = [(this.width ?? 600) < 460 ? model.replace(/\s*·?\s*1M$/, "") : model, ...(bare ? [] : [agent.levelName(c?.effort), agent.speedName(c?.fast)])].filter(Boolean).join(" · ") || agent.NAMES[this.kind] || "Agent";
    // a switch on its way says what comes (after the turn, while it waits for one)
    const next = this.switching ?? this.switchWait?.pick;
    const coming = next ? [agent.modelName(next.model), ...(bare ? [] : [agent.levelName(next.effort), agent.speedName(next.fast)])].filter(Boolean).join(" · ") : null;
    return [
      h_flex().id("chat-agent-pick").h(ROUND).pl(8).pr(5).gap(4).flex_none().items_center().rounded(6)
        .text_size(12).font_medium().text_color(t.muted)
        .when(open, (el) => el.cursor_pointer().hover((x) => x.bg(t.hover).text_color(t.foreground))
          .on_mouse_down("left", (e) => { this.pickAt = e.position; })
          .on_click((_e, cx) => { cx.stop_propagation(); this.openPicker(this.pickAt, cx); }))
        .child(div().flex_none().whitespace_nowrap().child(coming ? `${pick} → ${coming}${this.switching ? "" : " after this turn"}` : pick))
        .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none()),
    ].filter(Boolean);
  }

  // How full the context window is, as a small ring by the model button (the web app's: web/plugins/chat/meters.tsx
  // ContextRing); a press shows the percent and the tokens (no hover tooltips, SHEP-25). Pictures per 5%, as lib/dot.js's pies.
  ringPart(t) {
    const c = this.current();
    const fill = contextFill(c);
    if (!fill || (this.width ?? 600) < 360) return [];
    const color = fill.level === "over" ? t.blocked : fill.level === "busy" ? t.working : t.muted;
    const step = Math.round(fill.pct / 5) * 5;
    return [h_flex().id("chat-context").h(ROUND).px(3).gap(4).flex_none().items_center().rounded(6).cursor_pointer()
      .hover((x) => x.bg(t.hover)).accessibility_label(fill.words)
      .on_click((_e, cx) => { cx.stop_propagation(); this.ringSaid = !this.ringSaid; cx.notify(); })
      .child(svg(`mods/chat/ring/${step}.svg`).size(16).flex_none().text_color(color))
      .when(Boolean(this.ringSaid), (el) => el.child(div().text_size(11).text_color(color).child(fill.said)))];
  }

  // The plan pill (SF-122, SF-203), as the web app's (web/plugins/chat/meters.tsx PlanPill): a ring and the limit closest
  // to its end, or the words that say tasks are paused or the plan is used up (core/machines.js planMeter), from the
  // sidebar's reads (shared "machines.stats"). A press opens its popup over the box (mods/chat-models/plan-popup.js).
  planNow() {
    const all = shared("machines.stats");
    return planMeter(all && typeof all === "object" ? all[this.machine ?? ""] : null, this.kind);
  }

  planPart(t) {
    const m = this.planNow();
    if (!m || (this.width ?? 600) < 360) return [];
    const { pill } = m;
    const color = pill.strong ? t.foreground : t.muted;
    const open = shared(PLAN_OPEN)?.key === this.areaKey();
    return [h_flex().id("chat-plan").h(ROUND).px(7).gap(4).flex_none().items_center().rounded(ROUND / 2).bg(t.hover).cursor_pointer()
      .border_1().border_color(open ? t.muted : t.hover)
      .accessibility_label(planMeterWords(m))
      // To Herdr a press here is a press beside the popup: it may be gone already by the click, which must not open it again.
      .on_mouse_down("left", () => { this.planPress = this.planUp(); })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        const up = this.planPress ?? this.planUp();
        this.planPress = null;
        const at = shared(PLAN_OPEN);
        // (cleared here too: a popup gone without its close() must not leave the pill only closing)
        if (at) { setShared(PLAN_OPEN, null); closeOverlay(at.overlay); }
        else if (!up) this.openPlanPopup();
        cx.notify();
      })
      .child(svg(`mods/chat/ring/${pill.icon}.svg`).size(16).flex_none().text_color(color))
      .child(div().flex_none().whitespace_nowrap().text_size(11).font_medium().text_color(color)
        .child((this.width ?? 600) < 480 ? pill.narrow : pill.text))];
  }

  planUp() {
    return Boolean(shared(PLAN_OPEN)) || Date.now() - (shared(PLAN_CLOSED)?.at ?? 0) < 300;
  }

  // Above the message box, right edges together, so it moves nothing and covers no typed word. The overlay is taller than
  // the card, which sits at its bottom (the window wants the height beforehand); a press on the rest closes it.
  openPlanPopup() {
    const b = this.composerAt;
    const width = Math.min(PLAN_WIDTH, Math.floor(b?.width ?? PLAN_WIDTH));
    const height = b ? Math.max(120, Math.min(PLAN_HEIGHT, Math.floor(b.y - 16))) : PLAN_HEIGHT;
    const right = b ? b.x + b.width : 0;
    openOverlay({ mod: "chat-models", kind: "popup", frame: "none", width, height,
      at: b ? { x: Math.max(8, right - width), y: Math.max(8, b.y - 8 - height) } : "pointer",
      props: { view: "plan", key: this.areaKey(), machine: this.machine ?? null, cli: this.kind, width, height,
        machineAt: b ? { x: Math.max(8, right - 320), y: Math.max(8, b.y - 8 - 480) } : "pointer" } });
  }

  // The live row a call and dictation share, 44 px, all on its midline: a round button on each
  // end, the wave across all the room there is, a word and the time.
  liveRow(t, id, left, word, dot, since, right, note = null) {
    const secs = Math.max(0, Math.floor((Date.now() - since) / 1000));
    return h_flex().id(id).w_full().h(44).flex_none().px(8).gap(12).items_center()
      .child(left)
      .child(this.wave(t, id))
      .child(h_flex().flex_none().gap(6).items_center()
        .when(dot, (el) => el.child(div().size(8).flex_none().rounded(4).bg(t.blocked)))
        .child(div().text_size(12.5).font_medium().text_color(t.foreground).child(word))
        // Digits of one width, so the time doesn't jiggle.
        .child(div().font_family(settings().font_family ?? "JetBrains Mono").text_size(12).text_color(t.dim)
          .child(elapsed(secs))))
      .when(Boolean(note), (el) => el.child(note))
      .child(right);
  }

  // The level wave: bars across the whole width (as many as fit, measured), the newest level
  // coming in on the right and moving left; a calm flat line while it's quiet.
  wave(t, id) {
    const n = Math.max(8, Math.floor(((this.waveW ?? 300) + WAVE_GAP) / (WAVE_BAR + WAVE_GAP)));
    const lv = (this.levels ?? []).slice(-n);
    const bars = [...Array(n - lv.length).fill(0), ...lv];
    // Quiet is one thin faint line across, behind the bars.
    return h_flex().id(`${id}-wave`).relative().flex_1().min_w(0).h(28).gap(WAVE_GAP).items_center().overflow_hidden()
      .on_size_change((size, cx) => { const w = unzoom(size.width); if (Math.abs((this.waveW ?? 0) - w) > 2) { this.waveW = w; cx.notify(); } })
      .child(div().absolute().left(0).right(0).top(13.5).h(1).bg(t.dim).opacity(0.3))
      .children(bars.map((v) => v < 0.04
        ? div().w(WAVE_BAR).h(1).flex_none()
        : div().w(WAVE_BAR).h(2 + Math.round(Math.min(1, v) * 26)).flex_none().rounded(2).bg(t.foreground)));
  }

  // The level loop for the wave, ten times a second while `on()` holds.
  async followLevels(cx, read, on) {
    this.levels = [];
    while (on()) {
      this.levels = [...this.levels, await read()].slice(-400);
      cx.notify();
      await cx.sleep(100);
    }
    this.levels = [];
  }

  // In a call the box is the call: Mute, the wave, what the call is doing and for how long, the
  // red X hangs up. M mutes while it has the keyboard.
  callComposer(t) {
    const c = this.call;
    const word = c.muted && c.phase !== "speaking" ? "Muted"
      : { connecting: "Connecting", listening: "Listening", thinking: "Thinking", speaking: "Speaking" }[c.phase] ?? "Connecting";
    return div().flex_none().w_full().max_w(COLUMN + 28).mx_auto().px(14).pt(8).child(div().id("chat-call-box").w_full()
      .rounded(10).border_1().border_color(t.input).bg(t.background)
      .track_focus(this.callFocus)
      .on_key_down((e, cx) => {
        const m = e.modifiers ?? {};
        if (e.key === "m" && !m.control && !m.alt && !m.platform) { cx.stop_propagation(); this.callMute(cx); }
      })
      .child(this.liveRow(t, "chat-call",
        this.round("call-mute", `mods/chat/${c.muted ? "mic-off" : "mic"}.svg`, t, c.muted ? "on" : "quiet", (cx) => this.callMute(cx)),
        word, false, c.started,
        this.round("call-x", "mods/chat/phone-x.svg", t, "danger", (cx) => cx.spawn(async (cx) => { await this.hangup(); cx.notify(); })))));
  }

  // The model button before the first message (loadChoice): the same menu, choosing what it starts on.
  freshPick(t, cx) {
    // A pick lands in this.choice.sel just after a render (settings.js applyReply), which then
    // redraws: a changed one is kept per slot here.
    const c = this.choice, all = c.space ? shared(CHOICE_KEY) : null, told = c.space ? all?.[c.space] ?? null : null;
    // A pick made elsewhere for this space since (the web app's model menu): this chat follows it.
    if (told?.at && told.at !== c.toldAt) {
      c.toldAt = told.at;
      const st = choiceOf(all, c.space);
      if (st && c.data?.menus?.[st.agent] && !sameChoice(st, c.sel)) c.sel = { ...st };
    }
    const now = JSON.stringify(c.sel);
    const changed = c.saved !== undefined && now !== c.saved;
    if (changed && this.slot) try { localStorage.setItem(`choice:${this.slot}`, now); } catch {}
    // This chat's pick goes where the web app's model button and a start from there read it.
    if (c.space && cx && (changed || c.tell) && !sameChoice(c.sel, told)) {
      const at = Date.now(), space = c.space, sel = { ...c.sel };
      c.toldAt = at;
      cx.timer.after(0, () => setShared(CHOICE_KEY, withChoice(shared(CHOICE_KEY), space, sel, at)));
    }
    c.tell = false;
    c.saved = now;
    return choices.modelButton(t, this.choice, {}, cx);
  }

  composer(t, st, cx = null) {
    if (this.call) return this.callComposer(t);
    // A thread whose worker ended: read-only now.
    if (this.thread && this.ended) return div().flex_none().w_full().max_w(COLUMN + 28).mx_auto().px(14).pt(8)
      .child(h_flex().w_full().h(36).px(12).gap(8).items_center().rounded(10).border_1().border_color(t.border)
        .text_size(12.5).text_color(t.dim).child(div().size(6).flex_none().rounded(3).bg(t.dim)).child(div().flex_1().child(WORDS.ended))
        .when(Boolean(this.taskKey), (el) => el.child(this.button("chat-resume", this.resuming ? WORDS.resuming : "Resume",null, "primary", t, (cx) => this.resumeTask(cx)))));
    if (this.extra && this.ended) return div().flex_none().w_full().max_w(COLUMN + 28).mx_auto().px(14).pt(8)
      .child(h_flex().w_full().h(36).px(12).gap(8).items_center().rounded(10).border_1().border_color(t.border)
        .text_size(12.5).text_color(t.dim).child(div().size(6).flex_none().rounded(3).bg(t.dim)).child(div().flex_1().child(`${WORDS.agentEnded}.`)));
    // An open card, or the agent's own dialog in its terminal, doesn't lock the box: words
    // written there answer it ("Reply instead…").
    const ready = this.phase === "ready" || this.phase === "fresh";
    const empty = !this.box.value().trim() && !this.files.length;
    const can = ready && !empty;
    const list = this.focused || this.paneFocused ? this.suggestions() : [];
    const ghost = ready && !list.length ? this.ghost() : null;
    const rec = this.dict.state;
    const recallable = !list.length && (!this.box.value() || this.recall >= 0);
    const take = (fn) => (_e, cx) => { fn(cx); cx.stop_propagation(); cx.notify(); };
    const sel = Math.min(this.slashSel, Math.max(0, list.length - 1));
    return div().flex_none().w_full().max_w(COLUMN + 28).mx_auto().px(14).pt(8).child(v_flex().id("chat-composer").w_full().rounded(10).border_1()
      // Esc stops a working agent while the box is empty and nothing is open over it.
      .key_context([list.length ? "chat_slash" : recallable ? "chat_recall" : "chat_composer", ghost ? "chat_suggest" : null,
        rec !== "idle" && !list.length ? "chat_rec" : null,
        st === "working" && rec === "idle" && !list.length && !this.box.value().trim() && !this.quote ? "chat_stop" : null].filter(Boolean).join(" "))
      .on_action("chat_stop", take((cx) => this.stop(cx)))
      .on_action("chat_rec_send", take((cx) => this.enter(cx, false)))
      .on_action("chat_rec_hold", take((cx) => this.enter(cx, true)))
      .on_action("chat_rec_cancel", take((cx) => this.cancelDictation(cx)))
      .on_action("chat_slash_up", take(() => { this.slashSel = (sel + list.length - 1) % list.length; }))
      .on_action("chat_slash_down", take(() => { this.slashSel = (sel + 1) % list.length; }))
      .on_action("chat_slash_take", take((cx) => this.pick(list[sel], cx)))
      .on_action("chat_slash_close", take(() => { this.slashOff = this.box.value().replace(/\n+$/, ""); }))
      .on_action("chat_suggest_take", take((cx) => this.takeGhost(cx)))
      .on_action("chat_recall_up", take(() => this.recallStep(1)))
      .on_action("chat_recall_down", take(() => this.recallStep(-1)))
      .on_key_down((e, cx) => {
        const k = e.key, m = e.modifiers ?? {};
        // The "/" list: Up and Down choose, Tab or Enter takes one, Escape closes it.
        if (list.length) {
          const sel = Math.min(this.slashSel, list.length - 1);
          if (k === "down" || k === "up") { this.slashSel = (sel + (k === "down" ? 1 : list.length - 1)) % list.length; cx.stop_propagation(); cx.notify(); return; }
          if (k === "tab") { cx.stop_propagation(); this.pick(list[sel], cx); return; }
          if (k === "escape") { this.slashOff = this.box.value().replace(/\n+$/, ""); cx.stop_propagation(); cx.notify(); return; }
        }
        // While a recording runs or is written down: Esc drops it, Enter sends it (before a question card's keys).
        if (this.dict.state !== "idle" && (k === "escape" || (k === "enter" && !m.shift && !this.dict.retrying))) {
          cx.stop_propagation();
          if (k === "escape") this.cancelDictation(cx); else this.enter(cx, Boolean(m.control || m.platform));
          cx.notify();
          return;
        }
        if (k === "tab" && !m.shift && ghost && this.takeGhost(cx)) { cx.stop_propagation(); cx.notify(); return; }
        // A question card's keys while the box is empty (askKey()): digits, arrows, Enter, Esc.
        if (this.askKey(e, cx)) return;
        // Up in an empty box: earlier messages; Down: back again.
        if ((k === "up" && (!this.box.value() || this.recall >= 0)) || (k === "down" && this.recall >= 0)) {
          if (this.recallStep(k === "up" ? 1 : -1)) { cx.stop_propagation(); cx.notify(); }
          return;
        }
        if (k === "escape" && this.quote) { this.quote = null; this.saveSoon(cx); cx.stop_propagation(); cx.notify(); return; }
        // Enter sends, before the textarea makes it a new line; Shift+Enter stays a new line.
        if (k !== "enter" || m.shift) return;
        cx.stop_propagation();
        this.enter(cx, Boolean(m.control || m.platform));
      })
      .on_drop((e, cx) => { this.attachFiles(attach.paths(e.paths ?? []), cx); this.saveSoon(cx); this.box.focus(); cx.notify(); })
      // Where the box is in the window, for a typed /model's picker (modelCommand()).
      .on_mouse_move((e) => { if (e.bounds) this.composerAt = e.bounds; })
      // With the keyboard here the same thin line is a little stronger, no colour; the caret says the keyboard is here.
      .border_color(this.focused ? t.foreground + "42" : t.input).bg(t.background)
      .child(this.slashList(t, list) ?? div())
      .child((rec === "idle" && addonOn("voice") && this.dictFlow?.draw(t)) || div())
      .child(this.tiles(t) ?? div())
      // The padding is around the textarea, not on it: its own height is then exactly its rows
      // (auto-grow, 1 to 8), so it never overflows itself by the padding, which showed a
      // scrollbar in an empty box and made it scroll a few pixels on each new line.
      .child(div().relative().w_full().min_h(TEXT_ROW).px(12).pt(9).pb(4)
        // Measured, unseen: a line's height, and the words' height at the box's width (sizeBox()).
        .child(div().id("chat-line-h").absolute().top(0).left(0).opacity(0).text_size(13).child("Xg")
          .on_size_change((size, cx) => { if (Math.abs((this.lineH ?? 0) - size.height) > 0.1) { this.lineH = size.height; this.sizeBox(); cx.notify(); } }))
        .child(div().absolute().top(0).left(12).right(12).h(0).overflow_hidden().opacity(0)
          .child(div().id("chat-text-h").w_full().text_size(13)
            .child(/\n$/.test(this.box.value()) || !this.box.value() ? `${this.box.value()} ` : this.box.value())
            .on_size_change((size, cx) => { if (Math.abs((this.textH ?? 0) - size.height) > 0.1) { this.textH = size.height; this.sizeBox(); cx.notify(); } })))
        .child(Textarea.new(this.box).w_full().text_size(13).text_color(t.foreground)
          .when(Boolean(this.boxSpare && this.lineH), (el) => el.mb(-this.lineH)))
        .when(!this.box.value().trim() && !ghost, (el) => el.child(div().absolute().top(9).left(12).text_size(13).text_color(t.dim)
          .child(this.asks.length || st === "blocked" ? WORDS.replyInstead : this.placeholder())))
        // The suggested next message, greyed out where the placeholder is, with the key that sends it.
        .when(Boolean(ghost), (el) => el.child(h_flex().absolute().top(9).left(12).right(12).gap(8).text_size(13).text_color(t.dim)
          .child(div().min_w(0).truncate().italic().child(ghost.text))
          .child(div().flex_none().text_size(11.5).opacity(0.7).child("Ctrl+Enter")))))
      // While recording: the recording row. Else one row, on the right: what the agent runs on
      // (opens the picker), dictation, Send (or Call). Send never turns into Stop: while the
      // agent works it still sends (or queues) and calls; Stop is on the working line above.
      .when(rec !== "idle", (el) => el.child(this.recordingRow(t)))
      .when(rec === "idle", (el) => el.child(h_flex().h(36).pl(6).pr(6).gap(4).items_center()
        // Attach on the left, as ChatGPT and Claude have it: the desktop's file picker.
        .child(this.round("chat-attach", "mods/chat/plus.svg", t, "ghost", (cx) => this.pickFiles(cx)))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(this.dict.error || this.pickError ? t.blocked : t.muted).child(rec === "idle" ? this.dict.error ?? this.pickError ?? this.dictFlow?.said ?? "" : ""))
        .children(this.addr ? this.planPart(t) : [])
        .children(this.addr ? this.ringPart(t) : [])
        .when(Boolean(this.addr), (el) => el.children(this.pickParts(t, true)))
        .when(!this.addr && this.phase === "fresh" && Boolean(this.choice?.sel) && Boolean(cx), (el) => el.child(this.freshPick(t, cx)))
        .when(addonOn("voice"), (el) => el.child(this.round("chat-mic", "mods/chat/mic.svg", t, "ghost", (cx) => this.toggleDictation(cx))))
        // Always Send (SHEP-108): quiet with nothing to send, filled once there is. A call is with
        // Skepr itself, from the top of the sidebar (SHEP-105), never from a chat's box.
        .child(this.round("chat-send", "mods/chat/send.svg", t, can ? "solid" : "off", can ? (cx) => this.send(cx) : null)))));
  }

  // ---- alerts ---------------------------------------------------------------------------------

  // While its terminal is parked behind this chat, Herdr doesn't see the agent: no sound, no
  // toast. So this does what Herdr does: a sound when it needs the person, or finished while
  // they weren't looking, and a toast unless they're looking; and looking marks done as seen.
  alerts(cx) {
    const k = terminals().find((x) => x.address === this.addr);
    // An Assistant's chat on screen is read (unread.js): its space's row in the sidebar goes back to normal.
    // One more tab of it: when the person looks at that one, as the agent's own place isn't on screen then.
    const here = this.looking();
    if (!this.thread && unread(k) && (onScreen(k) || (this.extra && here))) markRead(k);
    const st = k?.status ?? null;
    const mine = this.place();
    const parked = Boolean(k) && !panes().some((p) => p.terminal === this.addr);
    if ((parked || this.extra) && here && !this.thread && st === "done") {
      const seen = shared("chat.seen") ?? {};
      if (seen[this.addr] !== k.turn) setShared("chat.seen", { ...seen, [this.addr]: k.turn });
    }
    const before = this.lastStatus;
    this.lastStatus = st;
    // One of the copies speaks for all, and not while any of them is looked at.
    if (!parked || before === undefined || before === st || !mine || (!this.thread && !this.speaks())) return;
    const looking = this.lookedAt();
    if (st !== "blocked" && !(st === "done" && !looking)) return;
    // An Assistant follows its space's Notify (notify.js): a new reply only on All, nothing on Off.
    if (assistant(k) && !notifies(k, st === "done" ? "message" : "need")) return;
    if (settings()?.sounds?.enabled !== false) playSound(st);
    if (looking) return;
    const tab = panes().find((p) => p.pane === mine)?.tab;
    toast({
      title: `${toastWho(k)} · ${st === "blocked" ? "Needs you" : "Finished"}`,
      body: (st === "blocked" ? this.asking() : null) ?? k.title ?? "",
      level: st === "blocked" ? "alert" : "success",
      action: this.noticeAction(tab),
    });
  }

  // This chat's own pane: the agent's core label herdr.chat (set by the pane-chat switch).
  // ---- artifacts (mods/artifacts) -----------------------------------------------------------

  // Which artifact each publish in the conversation made: the first version this agent
  // published from a few seconds before the call to five minutes after, not already taken.
  // Map item id -> { id, title, version (its latest), v (this publish's), latest }.
  resolveArts(items) {
    // core/chat-view.js: the web app's chat finds them the same way.
    return resolveArtifacts(items, this.arts, String(this.addr ?? "").split("/").pop());
  }

  // Every artifact on the agent's machine (~/.herdr/artifacts, one registry per folder): read
  // when the conversation has a publish, again every few seconds while one isn't listed yet.
  // A folder under a hidden one has a dot slug (~/.config/x: .config-x.json), so dot files
  // count too; locks end in .lock, temp files have no .json.
  loadArts(cx) {
    if (Date.now() - (this.artsAt ?? 0) < 3000) return;
    const n = (this.artsOnce ??= new Once(45000)).take();
    if (!n) return;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", SH + 'cd "$SHEP_ARTIFACTS" 2>/dev/null || exit 0; for f in *.json .*.json; do [ -f "$f" ] && cat "$f" && printf "\\n\\036\\n"; done; true'], this.machine ? { on: this.machine } : {});
        const arts = [];
        for (const part of r.stdout.split("\x1e")) { try { arts.push(...(JSON.parse(part).artifacts ?? [])); } catch {} }
        if (this.artsOnce.fresh(n)) this.arts = arts;
      } catch {}
      this.artsAt = Date.now();
      this.artsOnce.done(n);
      cx.notify();
    });
  }

  // An artifact over this chat pane, exactly like an opened image: the image viewer's shell (the
  // person's decision; the search opens the same, artview.js). A "Published X v2" line opens v2; the
  // card, the latest.
  openArtifact(row) {
    // in the task's dialog, a modal over it
    const dialog = this.inner && openDialog();
    openViewer({ id: row.art, title: row.title, version: row.line && row.v ? row.v : row.version, latest: row.version, machine: this.machine ?? null, ...(dialog ? { modal: true } : {}) }, dialog ? null : this.paneArea());
  }

  myPane() {
    if (!this.addr && this.role) return this.slotPane();
    // A thread's pane is the one its opener recorded for this worker (openThread()).
    if (this.thread) return threadOf(this.addr);
    if (this.extra) return this.copyPane();
    return this.homePane();
  }

  // Where this copy is. A mod isn't told its own pane, so one more tab finds it: once drawn, it is the chat pane of the
  // tab on screen that no agent, thread or other copy has; and the focused one, once its box has the keyboard.
  copyPane() {
    if (this.pane && !panes().some((p) => p.pane === this.pane && p.mod === "chat")) this.pane = null;
    return this.pane;
  }

  // The chat panes that may be a copy's: no agent, slot or thread has them.
  loosePanes() {
    const taken = new Set([...terminals().filter((k) => k.state === "live").map(chatPane), ...Object.values(shared("coordinator.slots") ?? {}).map((r) => r?.pane), ...Object.keys(threads())]);
    return panes().filter((p) => p.mod === "chat" && !taken.has(p.pane));
  }

  // From draw().
  findPane(now = Date.now()) {
    const tab = focused()?.tab;
    this.drawnAt = now;
    this.drawnTab = tab ?? this.drawnTab;
    if (this.copyPane() || !tab) return;
    const others = this.drafts.chats().filter((c) => c !== this && c.extra && c.pane);
    // one that took its pane while hidden, by mistake, isn't drawn while this one is
    const held = (p) => others.some((c) => c.pane === p.pane && (c.sure || Math.abs(now - (c.drawnAt ?? 0)) < 1500));
    const free = this.loosePanes().filter((p) => p.tab === tab && !held(p));
    if (free.length === 1) this.takePane(free[0].pane);
  }

  takePane(pane, sure = false) {
    for (const c of this.drafts.chats()) if (c !== this && c.pane === pane) { c.pane = null; c.sure = false; }
    this.pane = pane;
    this.sure = sure;
  }

  // The keyboard is in this copy's box: the focused pane is its own. (Asked a moment after the box got it: Herdr
  // settles pane focus late.)
  claimFocused() {
    const f = focused()?.pane;
    if (!this.focused || this.closed || (this.sure && this.pane === f)) return;
    if (this.loosePanes().some((p) => p.pane === f)) this.takePane(f, true);
  }

  // The person looks at this very copy; at any copy of the conversation.
  looking() {
    const mine = this.myPane();
    return Boolean(mine) && focused()?.pane === mine && Boolean(window()?.active);
  }
  lookedAt() { return this.looking() || this.peers().some((c) => c.looking()); }

  // One more tab nobody sees rests: no program, no file read, until it is drawn on screen again. Never the one that
  // speaks for the conversation, nor one in the middle of something.
  resting() {
    if (!this.extra || this.closed || this.speaks()) return false;
    if (this.call || this.swapping || this.restarting || this.switching || this.pending.some((p) => !p.failed && !p.late) || this.dict.state !== "idle") return false;
    // (a first look for the agent is let finish; one that can't be reached is not looked for again and again)
    if (this.phase === "finding" && Math.abs(Date.now() - this.findingAt) < 10000) return false;
    // (its pane not known yet: the tab it was last drawn in, if it ever was)
    const tab = focused()?.tab, pane = this.copyPane();
    const at = pane ? panes().find((x) => x.pane === pane)?.tab : this.drawnTab;
    return window()?.visible === false || Boolean(tab && at !== tab);
  }

  // Where its loops wait meanwhile.
  async rest(cx) {
    while (this.resting()) {
      this.asleep = true;
      this.watching?.next.cancel?.();
      this.watching = null;
      this.bed ??= {};
      this.bed.wake ??= new Promise((done) => { this.bed.up = done; });
      await within(cx, 30000, this.bed.wake);
    }
    if (this.asleep) this.wakeUp();
  }

  // Everything may have moved on meanwhile: looked for and read again at once.
  wakeUp() {
    // another copy told of what changed meanwhile
    if (this.asleep) this.lastStatus = terminals().find((x) => x.address === this.addr)?.status ?? null;
    this.asleep = false;
    this.wrote = true;
    this.newLog = true;
    this.bed?.up?.();
    this.bed = null;
    this.ring();
  }

  // Where its notices lead: the agent's own chat pane, else this one's.
  place() { return (this.thread ? null : this.homePane()) ?? this.myPane(); }

  // The agent's own chat pane, which its restart needs, whichever copy asks.
  homePane() {
    const c = chatPane(terminals().find((x) => x.address === this.addr));
    if (c && panes().some((p) => p.pane === c && p.mod === "chat")) this.lastPane = c;
    return c || (this.swapping ? this.lastPane : null);
  }

  // One copy of Herdr's live lists for the whole render (live.js): a render past Herdr's 50 ms
  // is stopped, and the chat then shows "This view could not be re-rendered".
  // The message box gets the keyboard back when its pane does (opened, clicked, gone to), or after a notice; from
  // render, the focus itself from a timer right after.
  refocus(paneFocused, showsBox, cx) {
    // Focus moves only outside render: from a timer callback right after it.
    // Never while a dialog over it holds the keyboard (New space's field, #752): Herdr counts this pane focused under it.
    // Never over a text selection (GitHub #916, SHEP-192): a drag over the messages selects them, and the box taking the
    // keyboard then made Ctrl+C copy nothing. The timers check again when they fire: a drag can start after they're set.
    // Never from under a window open over the chat (SF-179, takeKeys): a redraw is not the person asking for the box.
    const dialog = dialogHolds(shared(KEY_HOLDER));
    const take = (cx) => this.takeBox(cx, () => !this.pressMoved && !dialogHolds(shared(KEY_HOLDER)) && !this.cardKeys());
    if (paneFocused && showsBox && !dialog && !this.pressMoved && (!this.wasFocused || !this.hadBox)) {
      cx.timer.after(0, take);
      cx.timer.after(600, take);
    }
    // The pane focused again (a command, a click on its header) can leave the box without the
    // keyboard: give it back, unless the person just pressed something inside the chat.
    // Not while the keyboard is somewhere else in the window that isn't a pane (#633): a task's chat, the list or its
    // search in the Tasks panel (shared "keyboard.holder", keyHolder()); Herdr still counts this pane as focused then.
    // Never while a card's own box has it (a question's Other…, a secret's masked box: GitHub #1224): each key redraws.
    else if (paneFocused && showsBox && !this.call && !this.pressMoved && this.focused === false && Date.now() - (this.press?.at ?? 0) > 1500
      && !this.cardKeys()
      && !keysElsewhere(liveHolder(shared(KEY_HOLDER)), this.areaKey())
      && Date.now() - (this.refocusAt ?? 0) > 1000) {
      this.refocusAt = Date.now();
      cx.timer.after(0, take);
    }
  }

  // The plan popup of this chat closed: typing goes on in the box at once, unless the person went elsewhere.
  planGone(paneFocused, showsBox, cx) {
    const gone = shared(PLAN_CLOSED);
    if (!gone || gone.key !== this.areaKey() || gone.at === this.planGoneAt || Date.now() - gone.at > 3000) return;
    this.planGoneAt = gone.at;
    if (!paneFocused || !showsBox || this.call) return;
    cx.timer.after(0, (cx) => {
      // a redraw while the popup was open may have left a wait behind, which would answer only at its next turn
      dropWait(this.box);
      this.takeBox(cx, () => !this.pressMoved && !this.cardKeys() && !dialogHolds(shared(KEY_HOLDER))
        && !keysElsewhere(liveHolder(shared(KEY_HOLDER)), this.areaKey()));
    });
  }

  // The keyboard into the message box without the person asking for it (keyholder.js takeKeys): never from under an
  // open window, and not after a press in the chat meanwhile. (gave: a focus the person didn't make says nothing about
  // which pane is this copy's, claimFocused().)
  takeBox(cx, still = () => true, moved = this.watchBox()) {
    takeKeys(cx, this.box, () => { if (still()) { this.gave = Date.now(); this.box.focus(); } }, moved);
  }

  // Where the person is now, a press in the chat included (keyholder.js watch()).
  watchBox() { return watch(() => this.press?.at); }

  // The one questions card the chat's keys can answer: the only one waiting here (this agent's own, Codex's, or a task
  // worker's in an Assistant's chat); with several, a press on one gives it the keys (cards.js pressed()).
  askCard() {
    const all = [
      ...this.asks.filter((a) => a.words?.kind === "questions").map((ask) => ({ owner: this.cards, ask })),
      ...(this.codexAsk?.words?.kind === "questions" ? [{ owner: this.codexCards, ask: this.codexAsk }] : []),
      ...(this.wasks ?? []).filter((a) => !a.secret && a.words?.kind === "questions").map((ask) => ({ owner: this.workerCards, ask })),
    ];
    return all.length === 1 ? all[0] : null;
  }

  // A key typed in the message box that is meant for the question card (SHEP-50): 1-9 pick, Up/Down move, Enter sends,
  // Esc leaves the box for the card. Only with nothing typed or attached, so typing is never taken; the folder-trust
  // dialog and other cards that aren't questions take no keys (cards.js key()).
  askKey(e, cx) {
    if (this.box.value() !== "" || this.files.length || this.call) return false;
    // Esc clears a quoted reply first (the composer's own rule)
    if (e.key === "escape" && this.quote) return false;
    const c = this.askCard();
    return Boolean(c) && c.owner.key(c.ask, e, cx, true);
  }

  // Where each waiting card stands in the list (from render), and how much of it has been on screen: the main key allows
  // nothing that wasn't read (core/turn.js SeenWhole).
  placeCards(rows, sizes) {
    const cards = new Map();
    let y = 0;
    rows.forEach((r, i) => {
      if (r.kind === "cardstrip") {
        const c = cards.get(r.blk) ?? { top: y, bottom: y, folded: false, seen: this.cardPlaces?.get(r.blk)?.seen ?? new SeenWhole() };
        c.bottom = y + sizes[i];
        // folded to its first lines, or not measured yet
        if ((r.s.kind === "detail" && r.s.clip != null) || !this.heights.has(this.key(r))) c.folded = true;
        cards.set(r.blk, c);
      }
      y += sizes[i];
    });
    this.cardPlaces = cards;
  }

  cardWhole(id) {
    const c = this.cardPlaces?.get(id);
    if (!c || c.folded) return false;
    const from = this.scroll.offset()?.y;
    return c.seen.at(id, { top: c.top, bottom: c.bottom, from, to: from + this.scroll.viewport_size()?.height });
  }

  seeCards() {
    for (const id of this.cardPlaces?.keys() ?? []) this.cardWhole(id);
  }

  // Whether a card's own box (Other…, a secret's) has the keyboard.
  cardKeys() {
    return [this.cards, this.workerCards, this.codexCards, this.secretCards].some((c) => c?.holdsKeys?.());
  }

  // A copy in a tab the window doesn't show (another space or tab) isn't drawn, so the wasFocused of its last draw
  // stayed true and coming back to it never counted as the pane newly focused: its box stayed without the keyboard
  // whenever another area held it (#1059). Forgotten while hidden (the 1 s timer runs for hidden copies too), so the
  // first draw back puts the keyboard in the box. A task's chat in the Tasks panel has no tab of its own: left alone.
  forgetHidden(ps = panes(), tab = focused()?.tab) {
    if (this.away || this.thread || this.inner || !tab) return;
    const mine = this.myPane();
    const p = mine && ps.find((x) => x.pane === mine);
    // (away: its first draw back reads the draft again too)
    if (p?.tab && p.tab !== tab) { this.wasFocused = false; this.away = true; }
  }

  // From draw(): what the other copies did while this one wasn't drawn. The draft another wrote; and, back on screen or
  // looked at again, what another window did (its files, read once each time).
  catchUp(mine, cx) {
    const f = focused(), front = Boolean(window()?.active) && Boolean(mine) && f?.pane === mine;
    const shown = this.away && (!mine || !f?.tab || panes().find((p) => p.pane === mine)?.tab === f.tab);
    if (this.asleep && !this.resting()) this.wakeUp();
    if (this.talk && this.had.rev !== this.talk.rev) cx.timer.after(0, (cx) => { this.syncDraft(); cx.notify(); });
    if (shown || (front && !this.wasFront)) cx.timer.after(0, (cx) => this.reread(cx));
    if (shown) this.away = false;
    this.wasFront = front;
  }

  render(cx) {
    return inRender(() => this.draw(cx));
  }

  draw(cx) {
    if (this.host) return this.host.render(cx);
    // The pane getting focus (opened, clicked, gone to) puts the keyboard in the message box.
    if (this.extra) this.findPane();
    if (this.leads && this.leadNow() !== this.leadSeen) cx.timer.after(0, (cx) => go(cx, async (cx) => this.followLead(cx)));
    // A lead this window can't name: no box, no draft, nothing another mod asks for goes anywhere.
    if (this.leads && !this.addr) {
      const t = theme(), at = leadPlaces(), unknown = at && !at.leads?.[this.leads] && !this.madeHere();
      return v_flex().id("chat").size_full().bg(t.background).text_color(t.foreground).text_size(13)
        .child(unknown ? this.notice(t, WORDS.leadUnknown, WORDS.leadUnknownBody) : this.notice(t, WORDS.opening, null));
    }
    const mine = this.myPane();
    this.catchUp(mine, cx);
    const paneFocused = Boolean(mine && focused()?.pane === mine);
    // Herdr settles pane focus a moment later, so ask again after it (as the help mod does).
    // The box also comes back after a notice (opening, restarting): it gets the keyboard then too.
    const showsBox = Boolean(this.addr) && this.phase === "ready" && !(this.extra && this.ended);
    this.refocus(paneFocused, showsBox, cx);
    this.planGone(paneFocused, showsBox, cx);
    this.wasFocused = paneFocused;
    this.hadBox = showsBox;
    this.paneFocused = paneFocused;
    // The sidebar's Skepr row (mods/spaces-chat voiceRow, SHEP-105) starts, mutes and ends the call it runs here
    // through shared "chat.callreq" = { pane, at, action: "start" | "mute" | "end" } (none: start or end).
    const req = shared("chat.callreq");
    if (req && req.pane === mine && req.at !== this.callReqAt && Date.now() - req.at < 5000 && firstTo("call", req.at)) {
      this.callReqAt = req.at;
      if (req.action === "mute") { if (this.call) cx.timer.after(0, (cx) => { this.callMute(cx); }); }
      else if (req.action === "end" ? this.call : req.action === "start" ? !this.call : true) cx.timer.after(0, (cx) => { this.toggleCall(cx); cx.notify(); });
    }
    // The model picker's Restart (mods/chat-models): shared "chat.restartreq" = { pane, at, pick }.
    const rr = shared("chat.restartreq"), pk = this.pickKey();
    if (rr && pk && rr.pane === pk && rr.at !== this.restartReqAt && Date.now() - rr.at < 5000 && firstTo("restart", rr.at)) {
      this.restartReqAt = rr.at;
      cx.timer.after(0, (cx) => { this.applyPick(rr.pick, cx); cx.notify(); });
    }
    // The header's Terminal on a chat with no agent yet (pane-chat): start it, then show its
    // terminal. Shared "chat.startreq" = { pane, at }.
    const stq = shared("chat.startreq");
    if (stq && stq.pane === mine && stq.at !== this.startReqAt && Date.now() - stq.at < 5000 && this.phase === "fresh" && firstTo("start", stq.at)) {
      this.startReqAt = stq.at;
      cx.timer.after(0, (cx) => { this.startAgent(null, cx, true); });
    }
    // Another mod sending a message as if typed here: shared "chat.sendreq" = { pane, at, text }.
    const sq = shared("chat.sendreq");
    if (sq && sq.pane === mine && sq.at !== this.sendReqAt && Date.now() - sq.at < 5000 && String(sq.text ?? "").trim() && firstTo("send", sq.at)) {
      this.sendReqAt = sq.at;
      cx.timer.after(0, (cx) => go(cx, async (cx) => {
        // another window's copy of this chat may see it too
        if (this.talk && !(await this.talk.claim(`q${sq.at}`, (drop) => cx.timer.after(10000, drop)))) return;
        this.deliver({ id: newId("m"), text: String(sq.text).trim(), files: [], quote: null }, cx); this.pinned = true; this.stick = true; cx.notify();
      }));
    }
    // Words put in the box for the person to send (the Inbox's "Merge HAT-1"): shared
    // "chat.prefillreq" = { pane, at, text }. What they had typed stays, below.
    const pq = shared("chat.prefillreq");
    if (pq && pq.pane === mine && pq.at !== this.prefillReqAt && Date.now() - pq.at < 10000 && String(pq.text ?? "").trim() && firstTo("prefill", pq.at)) {
      this.prefillReqAt = pq.at;
      cx.timer.after(0, (cx) => {
        const had = this.box.value().trim();
        this.box.set_value(had && !had.startsWith(pq.text) ? `${pq.text}\n\n${had}` : had || String(pq.text));
        this.takeBox(cx);
      });
    }
    // The emoji row's pick (mods/chat-react): shared "chat.reactreq" = { pane, at, target, text, emoji }.
    // A thread asked for (the Tasks panel, the Inbox): shared "chat.threadreq" = { terminal,
    // task, title, space, at }; the coordinator chat in that space opens it.
    const tq = shared("chat.threadreq");
    if (tq && tq.at !== this.threadReqAt && Date.now() - tq.at < 5000 && this.role === "coordinator" && mine) {
      const tab = panes().find((p) => p.pane === mine)?.tab;
      const space = spaces().find((x) => x.tabs.some((t) => t.id === tab))?.id;
      // A worker runs as its coordinator's hc child, with no space of its own: its parent's chat
      // takes it; one whose parent shows no chat goes to the coordinator of the space asked.
      const parent = terminals().find((k) => k.address === tq.terminal)?.parent ?? null;
      const pc = parent && chatPane(terminals().find((k) => k.address === parent));
      const parentChat = Boolean(pc) && panes().some((p) => p.pane === pc && p.mod === "chat");
      if (parent === this.addr || (!parentChat && (!tq.space || tq.space === space))) {
        this.threadReqAt = tq.at;
        setShared("chat.threadack", tq.at);
        cx.timer.after(0, () => this.openThread(tq));
      }
    }
    const rq = shared("chat.reactreq");
    if (rq && rq.pane === mine && rq.at !== this.reactReqAt && Date.now() - rq.at < 5000 && firstTo("react", rq.at)) {
      this.reactReqAt = rq.at;
      cx.timer.after(0, (cx) => { this.toggleReaction(rq.target, rq.text, rq.emoji, cx); });
    }
    // In a call, the call takes the keyboard when the pane does.
    if (this.call && paneFocused && !this.callHadFocus) cx.timer.after(0, (cx) => takeKeys(cx, this.callFocus, () => { if (this.call) this.callFocus.focus(); }));
    this.callHadFocus = Boolean(this.call && paneFocused);
    this.alerts(cx);
    const t = theme();
    const st = this.status() ?? null;
    if (st === "working" && this.lastWorking !== "working") this.workingSince = Date.now();
    if (st !== "working") this.stopping = false;
    this.lastWorking = st;
    const root = v_flex().id("chat").size_full().bg(t.background).text_color(t.foreground).text_size(this.thread ? TEXT.body : 13)
      .on_size_change((size, cx) => {
        this.paneSize(size);
        if (this.pinned) this.stick = true;
        this.noteArea(null);
        cx.notify();
      })
      .on_mouse_move((e) => { if (e.bounds) this.noteArea(e.bounds); this.noteDrag(e.position); })
      // Where a press was, for the action buttons under messages (rows can't take handlers). A new press ends any selection.
      .on_mouse_down("left", (e) => { this.notePress(e); holdKeys(this.areaKey()); this.pressWin = e.position; this.keepIcons = null; this.pressing = true; this.pressMoved = false; this.textDown = this.bodyDown && Date.now() - this.bodyDown.at < 100 ? this.bodyDown : null; if (e.bounds) this.noteArea(e.bounds); })
      .on_mouse_up("left", () => { this.pressing = false; })
      // Files dropped anywhere on the chat go with the next message.
      .on_drop((e, cx) => { this.attachFiles(attach.paths(e.paths ?? []), cx); this.saveSoon(cx); this.box.focus(); cx.notify(); });
    // The contexts Ctrl+Shift+Space and Ctrl+C are bound to (init()).
    root.key_context(addonOn("calls") ? "chat_view chat_call" : "chat_view")
      .on_action("chat_quit", (_e, cx) => this.quitKey(cx))
      // The key let go: a held Ctrl+C is one press.
      .on_key_up((e) => { if (e.key === "c") this.twice.up(); });
    if (addonOn("calls")) root.on_action("chat_call", (_e, cx) => { this.toggleCall(cx); cx.stop_propagation(); cx.notify(); });

    // Starting (or the new agent's log not there yet): the person's message shows at once.
    const starting = (this.phase === "starting" || (this.phase === "finding" && this.role && !this.path)) && this.pending.length > 0;
    if (this.phase === "fresh") {
      return root.child(this.fresh(t)).child(this.composer(t, null, cx)).child(div().flex_none().h(12));
    }
    if (!this.addr && !starting) return root.child(this.notice(t, WORDS.noAgent, WORDS.noAgentBody, [
      this.button("chat-close", "Close", null, "secondary", t, () => this.closeSelf())]));
    // A thread whose worker ended before its conversation was read: the same quiet words.
    if (this.phase === "ended" && this.thread) return root.child(this.notice(t, WORDS.taskEnded, null, [
      ...(this.taskKey ? [this.button("chat-resume", this.resuming ? WORDS.resuming : "Resume",null, "primary", t, (cx) => this.resumeTask(cx))] : []),
      this.button("chat-close", this.inner ? "Back to tasks" : "Close", null, "secondary", t, () => this.closeSelf())]));
    if (this.phase === "ended" && !this.swapping && this.endedAssistant) return root.child(this.notice(t, WORDS.assistantEnded, WORDS.assistantEndedBody, [
      this.button("chat-restart-assistant", this.restarting ? WORDS.restarting : "Restart Assistant", null, "primary", t, (cx) => this.restartAssistant(cx)),
      this.role
        ? this.button("chat-new-assistant", "Start a new one", null, "secondary", t, (cx) => { this.startFresh(); cx.notify(); })
        : this.button("chat-close", "Close chat", null, "secondary", t, () => this.closeSelf())]));
    if (this.phase === "ended" && !this.swapping) return root.child(this.notice(t, WORDS.agentEnded, null, [
      this.button("chat-close", "Close chat", null, "secondary", t, () => this.closeSelf())]));
    // a Codex on its shared server; while it restarts, whatever its terminal is meanwhile
    if (!this.conv && (this.phase === "daemon" || this.hereNow()?.step || this.hereNow()?.error)) return root.child(this.codexNotice(t));
    const open = this.button("chat-open-terminal", WORDS.openTerminal,"mods/workspace-chrome/terminal.svg", "primary", t, () => this.toTerminal());
    if (this.phase === "unsupported") return root.child(this.notice(t, WORDS.unsupported, WORDS.unsupportedBody, [open]));
    if (this.phase === "none") return root.child(this.notice(t, WORDS.notFound, WORDS.notFoundBody, [open]));
    if ((this.phase === "finding" && !starting) || this.phase === "ended") return root.child(this.notice(t, this.swapping ? WORDS.restarting : WORDS.opening, null));

    this.sizeBox();
    // An Assistant's chat: its tasks' workers' asks, before the rows (their live rows say so).
    this.wasks = this.workerAsks(cx);
    this.dropKeyed(cx);
    // Secrets asked for: this agent's, and its workers' (shown with their asks); another machine's
    // agents using one are answered from here (secrets.js serveRemote()).
    this.sasks = this.addr ? this.secretCards.items(this.addr) : [];
    this.secretCards.prepare([...this.sasks, ...this.wasks.filter((a) => a.secret).map((a) => a.secret)], cx);
    secrets.serveRemote(terminals());
    if (this.focusSecret) {
      const ask = this.sasks.find((a) => !a.kept) ?? this.wasks.find((a) => a.secret)?.secret;
      if (Date.now() - this.focusSecret > 5000) this.focusSecret = null;
      else if (ask && this.secretCards.ready(ask)) { this.focusSecret = null; cx.timer.after(0, (cx) => takeKeys(cx, this.secretCards, () => this.secretCards.focus(ask))); }
    }
    const rows = this.rows();
    this.readLinksSoon(cx);
    // First-seen times this render found (seenAt()), shared once it's done; the newest 60 kept.
    if (this.seenNew && !this.seenFlush) {
      this.seenFlush = true;
      cx.timer.after(0, () => {
        const all = { ...(shared("chat.cardseen") ?? {}), ...this.seenNew };
        this.seenNew = null; this.seenFlush = false;
        setShared("chat.cardseen", Object.fromEntries(Object.entries(all).sort((a, b) => b[1] - a[1]).slice(0, 60)));
      });
    }
    // A publish the registry doesn't list yet: read it again in a few seconds.
    if (rows.some((r) => r.kind === "artifact" && r.pending) || (this.conv?.items ?? []).some((x) => x.kind === "artifact") && !this.arts) {
      this.loadArts(cx);
      if (!this.artsTick) { this.artsTick = true; cx.timer.after(3500, (cx) => { this.artsTick = false; cx.notify(); }); }
    }
    // Find: the current match's row comes into view once per step.
    const found = this.finding ? this.findMatches(rows) : [];
    const current = found.length ? this.findRow(found) : null;
    if (this.findJump && current) { this.findJump = false; this.pinned = false; this.scroll.scroll_to_item(current.index, "center"); }
    const lit = new Set(found.map((m) => m.id));
    this.needViews([...this.files.filter((f) => f.image).map((f) => f.path), ...rows.flatMap((r) => (r.kind === "imgs" ? r.paths : r.kind === "artifact" && r.peek ? r.peek.paths : []))], cx);
    this.needPeeks(rows, cx);
    this.needDiagrams(rows, cx);
    // What sits under the list (an ask card, the working line) changes its height: stay on the newest.
    const below = `${this.asks.length}|${this.sasks.map((a) => a.name + (a.kept ? "+" : "")).join(",")}|${this.wasks.map((a) => a.id).join(",")}|${[this.addr, ...this.workerTasks().keys()].map((a) => openCard(a)?.id ?? "").join("")}|${st}|${this.focused}|${this.queue.length}|${Boolean(this.call)}|${this.files.length}|${Boolean(this.quote)}`;
    if (below !== this.below) { this.below = below; if (this.pinned) this.stick = true; }
    if (Math.abs(this.heightsFor - this.width) > 1 || (this.heightsZoom ?? 1) !== zoomOf()) {
      this.heights.clear(); this.measuredAt.clear(); this.heightsFor = this.width; this.heightsZoom = zoomOf(); this.measureGen++;
    }
    const keys = rows.map((x) => this.key(x));
    // Every size a real number of pixels: one NaN, zero or runaway height leaves the list blank.
    const sizes = rows.map((x, i) => {
      const h = this.heights.get(keys[i]) ?? this.guess(x);
      return Number.isFinite(h) && h > 0 ? Math.min(h, 40000) : 60;
    });
    this.follow_bottom(rows);
    this.placeCards(rows, sizes);
    // the place is known only once this frame is drawn: a card that is whole by then says so in the next one
    const wholes = () => [...this.cardPlaces.keys()].map((id) => this.cardWhole(id)).join();
    if (this.cardPlaces.size) cx.timer.after(60, (cx) => { const w = wholes(); if (w !== this.wholesWere) { this.wholesWere = w; cx.notify(); } });
    // Following the newest, the list sits at its end: the scroll position is exactly that.
    if (this.pinned && this.listH) this.scrollTop = Math.max(0, sizes.reduce((a, b) => a + b, 0) - (this.listH - 8));
    const body = rows.length === 0
      ? this.notice(t, "No messages", "Write to the agent below.")
      : v_flex().relative().flex_1().min_h(0).pt(8)
        .id("chat-body")
        .on_size_change((size, cx) => {
          const was = this.listH, h = unzoom(size.height);
          this.listH = h;
          if (was && Math.abs(was - h) > 0.5 && this.pinned) { this.stick = true; cx.notify(); }
        })
        // How far down the list a press was, for the action bands (rows take no handlers).
        .on_mouse_down("left", (e) => { this.bodyPress = unzoom(e.local_position?.y); this.bodyDown = unzoom(e.local_position?.x) < this.width - SCROLLBAR ? { at: Date.now(), clicks: e.click_count } : null; })
        // Rows' hover styles show on a redraw: one per 6 px the pointer moves down or up.
        .on_mouse_move((e, cx) => {
          const b = Math.floor(unzoom(e.local_position?.y ?? 0) / 6);
          if (b !== this.hoverBand) { this.hoverBand = b; cx.notify(); }
        })
        .on_hover((hovered, cx) => { if (!hovered) { this.hoverBand = null; cx.notify(); } })
        .on_scroll_wheel((e, cx) => {
          const y = e.delta?.y ?? 0;
          // Where the list is scrolled to, as near as known (the list doesn't say): wheel moves it.
          this.scrollTop = Math.max(0, (this.scrollTop ?? 0) - y);
          // Scrolling up to read stops following the newest; back at the bottom follows again.
          if (y > 0 && this.pinned) { this.pinned = false; cx.notify(); }
          if (y < 0 && !this.pinned && this.range && this.range.end >= rows.length) { this.pinned = true; cx.notify(); }
          if (y > 0 && (this.range?.start ?? 9) <= 1) this.loadEarlier(cx);
          if (this.cardPlaces?.size) cx.notify();
        })
        .child(v_virtual_list("chat-rows", rows.length, sizes, (i) => rows[i].id, (range) => {
          this.range = range;
          this.seeCards();
          if (rows.length && !(range.end > range.start)) this.blank = true;
          // The first row on screen bounds the scroll position: keep the estimate inside it.
          const top = sizes.slice(0, range.start).reduce((a, b) => a + b, 0);
          if ((this.scrollTop ?? 0) < top || (this.scrollTop ?? 0) >= top + (sizes[range.start] ?? 0)) this.scrollTop = top;
          return rows.slice(range.start, range.end).map((x, j) => {
            const flash = this.flash && (x.id === this.flash.id || String(x.id).startsWith(`${this.flash.id}:`));
            return div().relative().w_full().h(sizes[range.start + j]).when((!x.bar && !x.under) || x.kind === "band", (el) => el.overflow_hidden())
              // Find: rows with matches tinted, the current one more.
              .when(lit.has(x.id), (el) => el.child(div().absolute().inset_0().rounded(10).bg(t.accent + (current?.id === x.id ? "38" : "14"))))
              // Ids carry the width's generation, as the measurer's do: a reply's words keep the
              // width they were first laid out at, so after a resize (a restart's first narrow
              // frames) they'd stay narrow and tall, spilling under the next row.
              .child(this.row(x, t, `v${this.measureGen}-`))
              .when(Boolean(flash), (el) => el.child(div().id(`flash-${x.id}`).absolute().inset_0().rounded(10).bg(t.accent + "26")
                .opacity(this.flash.on ? 1 : 0).transition("opacity", { duration: 1100, easing: "ease-out" })));
          });
        })
          .track_scroll(this.scroll).size_full()
          .on_item_click((key, cx) => this.clickRow(key, rows, cx, sizes)))
        .child(Scrollbar.vertical("chat-rows").absolute().inset_0())
        .child(this.measurer(rows, keys, t))
        // Cards' controls measured (strips.js hit()), and where question cards' keys come in.
        .child(strips.measure(t, rows.filter((r) => r.kind === "cardstrip").map((r) => r.s), this.cardW, (cx) => cx.notify(), unzoom)
          .child(div().id("mw-accept").flex_none().on_size_change((size, cx) => { const w = unzoom(size.width); if (this.cardW.get("accept") !== w) { this.cardW.set("accept", w); cx.notify(); } })
            .child(this.acceptButton(false))))
        .child(this.cards.sink("own")).child(this.workerCards.sink("worker")).child(this.codexCards.sink("codex"))
        .when(!this.pinned, (el) => {
          // Scrolled up: a card waiting below what's shown is pointed to; else the newest.
          const below = rows.map((r, i) => (r.kind === "cardstrip" && r.first && i >= (this.range?.end ?? rows.length) ? i : -1)).filter((i) => i >= 0);
          const label = questionsBelow(below.length);
          return el.child(h_flex().absolute().bottom(10).left(0).right(0).justify_center()
            .child(h_flex().id("chat-latest").h(26).px(10).gap(5).items_center().rounded(13).cursor_pointer()
              .bg(t.popover).border_1().border_color(t.border).shadow_md().text_size(12).text_color(t.muted)
              .hover((s) => s.text_color(t.foreground))
              .on_click((_e, cx) => {
                if (below.length) this.scroll.scroll_to_item(below[0], "center");
                else { this.pinned = true; this.stick = true; }
                cx.notify();
              })
              .when(below.length > 0, (el) => el.child(div().size(6).flex_none().rounded(3).bg(red())))
              .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none()).child(label)));
        });
    return root
      .when(this.finding, (el) => el.child(this.findBar(t, rows)))
      .when(Boolean(this.twin), (el) => el.child(this.twinBar(t)))
      .child(body)
      .when(Boolean(this.error), (el) => el.child(div().flex_none().px(18).py(4).text_size(12).text_color(t.blocked).truncate().child(this.error)))
      .child(this.statusLine(t, st) ?? div())
      .child(this.callBar(t) ?? div())
      .child(this.queued(t) ?? div())
      .child(this.background(t, st, cx) ?? div())
      .child(this.quitLine(t) ?? div())
      .child(this.composer(t, st))
      .child(div().flex_none().h(12));
  }

  // Rows not measured yet, drawn once out of sight at the list's width; their heights go to
  // the list, which then places every row exactly. Those near what is shown go first.
  measurer(rows, keys, t) {
    const near = this.anchor && Date.now() < this.anchor.until
      ? Math.max(0, rows.findIndex((r) => r.id === this.anchor.id))
      : this.range ? this.range.start : rows.length - 1;
    // Rows never measured, nearest first; and, measured again, the rows on screen and those
    // measured in the last few seconds: markdown can lay out a moment after its first frame (a
    // long message first measures as one line), so a height is never taken once and kept.
    const now = Date.now();
    const lo = Math.max(0, (this.range?.start ?? rows.length) - 2), hi = Math.min(rows.length, (this.range?.end ?? 0) + 2);
    const fresh = rows.map((_, i) => i).filter((i) => !this.heights.has(keys[i]))
      .sort((a, b) => Math.abs(a - near) - Math.abs(b - near)).slice(0, 30);
    const again = rows.map((_, i) => i).filter((i) => this.heights.has(keys[i]) && ((i >= lo && i < hi) || now - (this.measuredAt.get(keys[i]) ?? 0) < 4000));
    const order = [...new Set([...fresh, ...again])].slice(0, 60);
    return div().absolute().top(0).left(0).w(this.width).h(0).overflow_hidden().opacity(0)
      .child(v_flex().w_full().children(order.map((i) => div().id(`m${this.measureGen}-${keys[i]}`).flex_none().w_full()
        .on_size_change((size, cx) => {
          if (!this.measuredAt.has(keys[i])) this.measuredAt.set(keys[i], Date.now());
          const h = unzoom(size.height);
          if (this.heights.get(keys[i]) === h) return;
          this.heights.set(keys[i], h);
          if (this.pinned) this.stick = true;
          if (this.anchor && Date.now() < this.anchor.until) this.reanchor = true;
          cx.notify();
        })
        // Its words' ids carry the width's generation too, as the list's rows do: kept from an older width, a
        // reply measured at the wrap it first had there (shorter or taller than drawn: the next row over it, #775).
        .child(this.row(rows[i], t, `m${this.measureGen}-`)))));
  }
}

guardStart(Chat);
