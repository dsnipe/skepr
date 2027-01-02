// Tasks: named pieces of work with a prompt, one list per folder (the repo root in git, worktrees
// included). Each folder's list is ~/.herdr/tasks/<slug>.json on the machine the folder is on,
// changed only through the herdr-task CLI (bin/herdr-task), which coordinators and agents use.
// This panel only shows them: it reads those files, and a click opens the task in this panel
// (drill in: its chat). A running task's agents carry the label herdr.task=<key>; its status is
// theirs, read live.
// Every list on every machine: this computer's, and each connected machine's (read now and then).
// Grouped For you, by space or by status (shared "tasks.group", from the header's ⋯: mods/tasks-menu;
// core/tasks.js groupBy). For you (the default, SHEP-98, as Skepr's): what needs the person on
// top (everything that needs them, inbox.js, then Ready, flat, each row saying its space), Pinned,
// then each space's other work in status order under its name (a click opens the space), Done
// hidden behind its count at the end. The machine is never a group: a space's heading says it only
// when two machines have a space of that name.
// "Needs you" lists everything that needs the person (inbox.js), here or not.
// This space (the filter row's first chip, remembered by this panel): only the shown space's tasks, automations and
// Needs you (core/tasks.js inSpace); it follows the space picked. The tab bar's counts still cover every space.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { machines, exec, readTextFile, watchFolder, appHome, home, run, theme, window, nextCommand, shared, setShared, openOverlay, closeOverlay, settings } from "herdr";
import { holdKeys, dropKeys, takeKeys, watch } from "./keyholder.js";
import { spaces, panes, agents, terminals, inRender } from "./live.js";
// What needs the person, from every space and machine (lib/inbox.js, shared; the tab
// bar runs its engine): agents asking or waiting, task problems, failed automations, merges.
import { items as needs, ASKS, toAgent, peekTerminal, reasonOf, reqReason, REASONS, fit, tabOf } from "./inbox.js";
// What waits on the person in three sections and how long (core/waits.js), and how loaded each project is (SF-36).
import { liveFrame, liveAgents, placeTask, waitsRows, homeOf, justAnswered, ANSWERED_MS } from "./waits-list.js";
import { sectionOf, inSections, kindOfNeeds, waitText, waited, headLine, cardSays, boardSays, WORDS_KINDS, roundAnswer, withRule, asksRound } from "./core/waits.js";
import { unblocks, buckets, bucketOf, scopeOf, lastAnswer, scopeHint, lineShows } from "./panel-summary.js";
import { on as addonOn } from "./addons.js";
// The project view (SF-40): running tasks, then the queue in order (core/project-view.js).
import { usualTime, USUAL_DAYS, workingTime, working, queueRows, queueWords, doneToday } from "./core/project-view.js";
// Tasks v5 (SF-87): the overview's rows, the strip's rings and the pinned Waits on you row.
import { FOLD, foldPolicy, ringPolicy, stripCells, stripRings, rowRings, ringSizes, ringOf, rowSlots, rowWords, overviewNext, shortLabels, waitsAge, prefixOf } from "./core/project-view.js";
import { words, howAnswered, rowLine, allow } from "./core/asks.js";
// A wait answered right in its row (SF-37): the chat's own cards and their delivery (lib/cards.js, strips.js, ask-answer.js).
import { linkedWords } from "./file-links.js";
import { AskCards, linkCtl } from "./cards.js";
import { strip, ctlEl, detailLines } from "./strips.js";
import { isMain, mainText, mainQuiet, MainButton } from "./main-key.js";
import { nextTurn, scrollLine, SeenWhole, NOTHING_WAITS } from "./core/turn.js";
import { openPlan } from "./plan-open.js";
import { openTaskDialog, closeTaskDialog } from "./task-dialog.js";
import { openNewTask } from "./new-task-open.js";
import { sendAsPerson } from "./core/person.js";
import { addRound } from "./review-round.js";
import { answerAsk, answerRemote, listRemote } from "./ask-answer.js";
import { taskDot, ownProgress } from "./dot.js";
import { taskMenu } from "./core/menus.js";
import { machinesInOrder, machineOrderOf, chatPane } from "./core/spaces.js";
// The rules for a task's status, order and words: shared with the web app (core/tasks.js).
import { RANK, STATUS, RANK_OF, ORDER, GROUP_BY, groupBy, groupNow, machineOf, machineName, refOf, taskKey, autoPrefix, place, checksStuck, CHECKS_STUCK,
  queueReason, reportOf as report, secondLine, leftOf, order, matches, day, startsAt, ago, capital, short, autoWhere, fromLine, inSpace, spaceOfTask, holdingItems, afterIds, tasksById, priorityOf, priorityBars, spaceColour, readyIn,
  goalKey, goalsShow, goalWords, goalScope, splitScope, quietWords } from "./core/tasks.js";
// A project's goals (SF-62), with the planner's numbers.
import { goalsOf, byGoal, openWords } from "./core/plan-view.js";
import { colourHex } from "./project-colour.js";
import { READ_PANEL, panelArgs, panelLists, onMachine } from "./core/tasklists.js";
import { SH } from "./core/paths.js";
import { detach, settle } from "./core/pending.js";
import { dirs } from "./dirs.js";
import { Once } from "./once.js";
import { TEXT, H, RADIUS, red, workAmber, button, countBadge, toast, dropToast, NOTHING_TOAST } from "./ui.js";
// SF-185: whose a waiting row is (core/roles.js), and the dots' colours (core/session-state.js).
import { LEADS, leads, whoIs } from "./core/roles.js";
import { every, go, within } from "./repeat.js";
import { toneHex } from "./core/session-state.js";
import { errorText } from "./host-full.js";
import { guardStart } from "./host-full-view.js";

const CLI = () => `${appHome()}/mods/tasks/bin/herdr-task`;
// A list read that hasn't ended by then (hung, or cut off by Herdr) no longer stops the next: longer than an exec's 30 s.
const LIST_LIMIT = 45000;
// SF-294: a long part draws PAGE rows, all parts together ALL, and each "Show N more" adds PAGE to its part. SF-124: after a cut-off render, for
// LEAN_FOR, a part draws at most LEAN_ROWS and all parts together LEAN_ALL, halved by each further cut.
const PAGE = 30, ALL = 150, LEAN_ROWS = 12, LEAN_ALL = 48, LEAN_FOR = 30000;
// never behind "N more": a task that needs the person, is ready, or is being worked on or merged
const NEVER_CUT = new Set(["needs", "ready", "merging", "working"]);
const USUAL_WEEK = USUAL_DAYS * 86400000; // the window core/project-view.js's usualTime reads
const DONE_SHOWN = 5; // Done rows a group shows before "Show N more"
const NOTHING_NOW = "Nothing running or queued. Later work is in Plan.";
// The row of a question nothing holds a card for any more: its agent waits in its own terminal (SF-36, T6).
const IN_TERMINAL = "Answer in the terminal";
// The states whose place() comes from the task alone: no agent, helper or clock changes it.
const STILL = new Set(["todo", "queued", "scheduled", "done"]);
const byDone = order("done");
// What names each space and says where it is: what was kept by space is made again when it changes.
const spacesSig = () => spaces().map((s) => `${s.id}\n${s.name}\n${s.folder}\n${s.machine}`).join("\n");
// The kinds a Waits on you > Answer row answers in place; an answered row stays out this long, until its agent moves on.
const ANSWERABLE = new Set(["question", "permission", "plan", "reply", "review", "terminal", "board"]);
// Task ids in monospace, small and dim at the start of a row's second line (Herdr ships JetBrains Mono).
const ID_FONT = "JetBrains Mono", ID_SIZE = TEXT.id;
// Every list in ~/.local/share/skepr/tasks on a machine is read with READ_PANEL and kept by panelLists (one
// rule with herdr-task's: tasklists.js).
// Pinned tasks, as Pinned spaces (mods/spaces-chat): a view choice, never a change to the task.
// Shared "tasks.pinned" = ["<machine, empty here>:<folder>#<id>"] (shared.json: survives
// restarts); the task chat's header (mods/chat/panel.js) and a row's right-click menu
// (mods/tasks-menu) pin with the same keys.
const PINS = "tasks.pinned";
// Tasks v5 (SF-87): the view shown, shared "tasks.view" = "overview" (the projects, the default) or "list" (the tasks), beside
// "tasks.scope" so every window and machine shows the same; a picked project is always the list.
const VIEW = "tasks.view";
// Focus targets for the strip's rings, made once (gpui: never in a render); a ring past these takes no keyboard focus.
const RING_FOCUS = 24;
const pinnedKeys = () => { const v = shared(PINS); return Array.isArray(v) ? v : []; };

// The space a list's folder is (a space on its machine working there), and its place in the
// sidebar's order: the list goes by that space's name, else its folder's.
// spaces() is read once a render (render() fills this), not once a row.
let spaceAt = null;
// the machines in the sidebar's order (shared "spaces-chat".machineOrder, SHEP-153): "" this computer, else names
const machineRank = () => {
  const keys = machinesInOrder([null, ...machines().map((m) => m.name).filter(Boolean)], machineOrderOf(shared("spaces-chat")));
  return (m) => { const i = keys.indexOf(m ?? ""); return i < 0 ? keys.length : i; };
};

function spaceOf(list, space = null) {
  // each space's place: its machine's in the sidebar's order, then Herdr's among its machine's
  // A task's own space (space: its id) comes before the folder's (core/tasks.js spaceOfTask, SF-284).
  if (!spaceAt) {
    const all = spaces(), rank = machineRank(), n = all.length + 1;
    spaceAt = { all, info: new Map(all.map((s, j) => [s, { id: s.id, name: s.name, at: rank(s.machine) * n + j, active: Boolean(s.active) }])), found: new Map() };
  }
  const k = `${list.machine ?? ""}\n${list.folder}\n${space ?? ""}`;
  let found = spaceAt.found.get(k);
  if (!found) spaceAt.found.set(k, (found = spaceAt.info.get(spaceOfTask(spaceAt.all, { machine: list.machine ?? null, folder: list.folder, space })) ?? { name: list.name, at: Infinity }));
  return found;
}
const placeName = (list, space) => spaceOf(list, space).name;

// herdr-task, here or (through its --on) on the machine that holds the folder. Resolves with its
// JSON output; rejects with its error.
async function cli(machine, [command, ...args], folder) {
  // still running there after a slow or dropped link: its real result, followed (core/pending.js)
  const r = await settle((a) => exec(CLI(), a), await exec(CLI(), detach([...(machine ? ["--on", machine] : []), command, "--json", "--folder", folder, ...args])));
  let out = null;
  try { out = JSON.parse(r.stdout || "null"); } catch {}
  if (r.code !== 0 || !out || out.error) throw new Error(out?.error || r.stderr?.trim() || "herdr-task failed");
  return out;
}

export { GROUP_BY };


export default class Tasks extends View {
  init(_props, cx) {
    this.lists = [];       // [{ folder, name, kind, slug, prefix, machine, tasks }]: every machine's
    this.byMachine = new Map(); // "" (this computer) or a machine's name -> its lists, as read
    this.raw = new Map();       // the same -> what was read last, to skip unchanged reads
    this.files = new Map();     // the same -> its files as read (READ_PANEL sends only the changed ones again)
    this.warns = new Map();     // the same -> words when its lists came near what Herdr passes back (#1175)
    this.reads = new Map();     // a machine -> { once (one read at a time, once.js), again: a change came meanwhile }
    this.projectsOnce = new Once(45000);
    this.ready = false;         // this computer's lists were read once
    this.error = null;          // why this computer's lists couldn't be read
    // Folded headings and groups showing all their Done rows, by group key: remembered.
    const saved = (k) => { try { const v = JSON.parse(localStorage.getItem(k) ?? "[]"); return new Set(Array.isArray(v) ? v : []); } catch { return new Set(); } };
    this.shutKeys = saved("shut");
    // What was opened stays opened across restarts (SF-39): the row answered in place (a project's view is the scope).
    const word = (k) => { try { return localStorage.getItem(k) || null; } catch { return null; } };
    this.keptOpen = word("open"); // opened again once its row is there (restoreOpen)
    this.searchOpen = false; // the search field shows only on demand (F, the command, the scope menu)
    this.scope = ""; // the scope menu's pick, when it still names something (core: panel-summary.js scopeOf)
    this.unblocked = new Map(); // "<machine>:<ref>" -> how many tasks its wait holds up
    // The filter row's choice: "all" (grouped) or one status, flat.
    try { this.filter = localStorage.getItem("filter") ?? "all"; } catch { this.filter = "all"; }
    // This space: on or off, remembered (off at first: every space's, as before).
    try { this.here = localStorage.getItem("here") === "1"; } catch { this.here = false; }
    // (a filter or a menu's ask made just before the panel came up counts: the palette shows it and asks at once)
    const askedBefore = (key) => { const at = shared(key)?.at ?? 0; return Date.now() - at < 5000 ? 0 : at; };
    this.filterAt = askedBefore("tasks.filterreq");
    this.searchAt = shared("tasks.searchreq")?.at ?? 0;
    this.pick = null;       // Insights' "Show in Tasks" (SF-111): { label, refs, was } while its tasks alone show
    this.pickAt = 0;
    this.addedAt = shared("tasks.added")?.at ?? 0; // the new-task form's (SF-67): only what is added from now on
    this.added = null;        // { machine, folder, ref }: the task just added, shown selected
    this.showAdded = false;   // still to be shown: its list hasn't been read with it yet
    this.hoveredLine = null;  // the summary line under the pointer, which shows its "+"
    this.menuAt = askedBefore("tasks.menureq");
    if (shared("tasks.menuopen")) setShared("tasks.menuopen", null); // left over if the app quit with More open
    this.allDone = saved("alldone");
    this.extra = new Map(); // a part's key -> rows "Show N more" added to it
    // A cut-off render (render()) is followed by a lean one at once: nothing else may redraw the panel for a while. A
    // timer never runs during a render, so `rendering` still true here says one was cut off. It gives up after a few.
    every(cx, 1000, (cx) => { if (this.rendering && (this.cuts ?? 0) < 4) cx.notify(); });
    // Waits on you is open unless the person closed it, by scope ("" every project; a project's key; a goal's),
    // remembered (SF-88).
    this.waitsClosed = saved("waitsclosed");
    // The ring fold between the two views (SF-88): what the last render drew, the fold under way, and what it reads.
    this.lastGeo = null;
    this.foldWanted = false;
    this.motion = null;
    this.foldSeq = 0;
    this.reqH = 0; // the opened requests' height, which the strip and the rows sit under
    this.reduceMotion = false;
    this.readMotion(cx);
    every(cx, 15000, (cx) => this.readMotion(cx));
    this.reqScroll = ScrollHandle.new();
    this.stripScroll = ScrollHandle.new();
    this.lastScope = null; // the scope as last drawn: a new pick shows the list
    this.liveKeys = []; // the strip's projects, in order
    // The scroll area's position: a fold is skipped when it is scrolled, and the incoming view starts at its top.
    this.scroll = ScrollHandle.new();
    // The header's two view buttons and the strip's rings take the keyboard where a pick leaves it.
    this.viewFocus = { overview: cx.focus_handle(), list: cx.focus_handle() };
    this.ringFocus = Array.from({ length: RING_FOCUS }, () => cx.focus_handle());
    this.asks = new Map(); // an ask's id -> its words (asks.js), its request and reason, read from the hook's request
    this.reading = new Set();
    this.openKey = null; // the Waits on you row open in place (SF-37): an inbox item's key, or a task's
    this.selKey = null; // where Enter opens: the last row opened, or the next after one answered
    this.answerable = []; // the Answer rows on screen, in order: [{ key, spec }]
    this.answered = new Map(); // a row's key and its task -> { at: when answered here, of: since when that wait was }
    this.remoteAsks = new Map(); // another machine's agent's address -> its held ask, read when its row opens
    this.replyTexts = new Map(); // a reply row's key -> its agent's last message
    this.replyBoxes = new Map(); // a reply row's key -> { box, busy, error }
    this.cardFocus = cx.focus_handle();
    this.cards = new AskCards({
      reply: (ask, text, cx) => this.replyAsk(ask, text, cx),
      whole: (ask) => this.askWhole(ask),
      toTerminal: (ask) => { this.openKey = null; this.toTerminal(ask.terminal); },
      chatAbout: (ask) => this.toWorker(ask.terminal),
    }, this.cardFocus);
    bindSearchKeys(cx, "tasks_reply");
    // How much of the open permission or plan has been on screen (askWhole()): its row among the requests, and its own text.
    this.askSeen = null;      // { id, card, detail (SeenWhole), read, scroll, lines (heights) }
    this.partHs = [];         // the requests' heights as drawn, headings too
    this.openPart = -1;       // which of them is open
    // The next-wait key (Cmd+Y): takeTurn().
    this.turnAt = 0;
    this.turnWant = 0;
    this.turn = null;         // { key, order, at (core/turn.js nextTurn), row, back (the pane the keyboard goes back to), overlay, dialog, giving }
    this.projectsText = ""; // ~/.config/herdr-projects/projects.json as last read (SF-36: the folded line's load per project)
    this.view = null; this.via = null; this.viewAt = 0; // `planner view`, read only while goals show (wantView)
    this.prefixes = new Map(); // another folder's list (not loaded here): "<machine> <slug>" -> its prefix (null: none found)
    // A toast asks for Needs you (shared "tasks.show"): only asks made from now on.
    this.shownAt = shared("tasks.show")?.at ?? 0;
    // The search field (Skepr's "Filter tasks"): filters as you type, Done and archived tasks
    // too. Esc clears it; F gets to it while the list holds the keyboard.
    this.query = InputState.new({ placeholder: "Filter tasks" });
    this.query.on("change", (_e, cx) => cx.notify());
    // Its search or list taking the keyboard: the Assistant chat beside it leaves it here (keyholder.js, #633).
    this.query.on("focus", (_e, cx) => { this.searching = true; holdKeys("tasks"); cx.notify(); });
    this.query.on("blur", (_e, cx) => { this.searching = false; cx.notify(); });
    this.listFocus = cx.focus_handle();
    bindSearchKeys(cx, "tasks_search");
    // The Archived view (the "Archived" row at the bottom): this list's archived tasks instead.
    this.archivedOpen = false;
    // Keys: tasks.you, tasks.space, tasks.status group the list that way (tasks.machine and
    // tasks.machine-space, of old: For you);
    // tasks.filter-<status>; tasks.search goes to the search field.
    // At most 5 s per wait (one pending nextCommand), so a reload's old build ends at its next
    // cx use instead of staying in memory.
    cx.spawn(async (cx) => {
      let cmd = null;
      for (;;) {
        cmd ??= nextCommand();
        const c = await within(cx, 5000, cmd);
        if (c === undefined) continue;
        cmd = null;
        if (c === "search") this.openSearch();
        // pane.go landed on this panel (mod.json "focusable"): the list takes the keyboard (F: the search field).
        else if (c === "focus") { holdKeys("tasks"); takeKeys(cx, this.listFocus, () => this.listFocus.focus()); }
        else if (GROUP_BY.includes(c) || ["folder", "machine", "machine-space"].includes(c)) setShared("tasks.group", groupBy(c));
        // tasks.filter-all, tasks.filter-needs, ...: the filter row's chip.
        else if (c.startsWith("filter-") && (c === "filter-all" || ORDER.includes(c.slice(7)))) {
          this.pickFilter(c.slice(7));
        }
        cx.notify();
      }
    });
    // This computer's lists, read again whenever ~/.local/share/skepr/tasks changes; every other machine's
    // (their files can't be watched) now and then.
    go(cx, async (cx) => this.load(cx, null));
    this.watch(cx);
    this.loadRemote(cx);
    every(cx, 10000, (cx) => this.loadRemote(cx));
    // The watch can end or fail (see watch()): this computer's lists are read again every 10 s anyway.
    every(cx, 10000, (cx) => this.load(cx, null));
    // Times like "4m" and "2h ago" move on by the minute.
    every(cx, 60000, (cx) => cx.notify());
    this.readProjects(cx);
    every(cx, 15000, (cx) => this.readProjects(cx));
  }

  // The Projects add-on's file (what projects-sidebar reads: lead-icons.js readLeads), read now and then; an unreadable or
  // missing one is "no projects": the folded line counts per space then.
  readProjects(cx) {
    const n = this.projectsOnce.take();
    if (!n) return;
    return go(cx, async (cx) => {
      let text = "";
      try { text = (await readTextFile(`${appHome().replace(/\/[^/]+\/?$/, "")}/herdr-projects/projects.json`)) ?? ""; } catch { text = ""; }
      this.projectsOnce.done(n);
      if (!this.projectsOnce.fresh(n)) return;
      if (typeof text === "string" && text !== this.projectsText) { this.projectsText = text; cx.notify(); }
    });
  }

  // macOS's Reduce motion: on, a change of view settles at once (the app has no setting a mod can read).
  readMotion(cx) {
    if (window()?.platform !== "macos") return;
    return go(cx, async () => {
      try { this.reduceMotion = String((await exec("defaults", ["read", "com.apple.universalaccess", "reduceMotion"])).stdout ?? "").trim() === "1"; }
      catch { this.reduceMotion = false; }
    });
  }

  // ~/.local/share/skepr/tasks here changes: read again. One watch for the panel's life.
  watch(cx) {
    if (this.watching) return;
    this.watching = true;
    // A failed watch is tried again after 5 s (it used to end here for good: no live updates until the panel reopened).
    cx.spawn(async (cx) => {
      let w = null;
      for (;;) {
        // At most 5 s per wait, as the commands above.
        w ??= watchFolder(dirs().tasks).then(() => true, () => false);
        const got = await within(cx, 5000, w, "wait");
        if (got === "wait") continue;
        w = null;
        if (got) go(cx, async (cx) => this.load(cx, null)); // on its own: a read cut off mustn't end this loop
        else await cx.sleep(5000);
      }
    });
  }

  // Every connected machine's lists (not one Herdr can't reach now: its last lists stay). A machine
  // no longer in machines() takes its lists with it.
  loadRemote(cx) {
    const ms = machines().map((m) => m.name).filter(Boolean);
    for (const m of [...this.byMachine.keys()]) if (m && !ms.includes(m)) { this.byMachine.delete(m); this.raw.delete(m); this.files.delete(m); this.warns.delete(m); this.merge(); cx.notify(); }
    for (const m of machines()) if (m.name && m.layout !== "unavailable") go(cx, async (cx) => this.load(cx, m.name));
  }

  // One machine's lists (null: this computer's).
  async load(cx, machine = null) {
    const k = machine ?? "";
    let r = this.reads.get(k);
    if (!r) this.reads.set(k, (r = { once: new Once(LIST_LIMIT), again: false }));
    const n = r.once.take();
    if (!n) { r.again = true; return; }
    r.again = false;
    let text;
    try { text = (await exec("sh", ["-c", READ_PANEL, ...panelArgs(this.files.get(k))], { on: machine ?? undefined })).stdout; }
    catch (e) {
      // Another machine out of reach keeps its last lists, quietly.
      if (!machine && r.once.fresh(n)) { this.error = `Couldn't read the task lists: ${errorText(e)}`; this.ready = true; cx.notify(); }
      return;
    } finally {
      r.once.done(n);
      if (r.again) { r.again = false; go(cx, async (cx) => this.load(cx, machine)); }
    }
    if (!r.once.fresh(n)) return; // a later read has answered
    if (!machine) { this.ready = true; this.error = null; }
    if (this.raw.get(k) === text) { cx.notify(); return; }
    const read = panelLists(text, this.files.get(k));
    this.raw.set(k, text); // after: a parse that is cut off must be tried again, not taken as read
    this.files.set(k, read.files);
    if (read.warn) this.warns.set(k, machine ? onMachine(read.warn, machine, machineName(machine)) : read.warn); else this.warns.delete(k);
    this.byMachine.set(k, read.lists
      .map((d) => ({ ...d, machine, prefix: d.prefix || autoPrefix(d.folder), tasks: Array.isArray(d.tasks) ? d.tasks : [] })));
    this.merge();
    cx.notify();
  }

  // Every machine's lists as one, the machines in the sidebar's order (this computer first until dragged).
  merge() {
    const rank = machineRank();
    this.lists = [...this.byMachine.entries()].sort(([a], [b]) => rank(a || null) - rank(b || null)).flatMap(([, ls]) => ls);
  }

  // What placing asks of the window, once a render (SF-40): the terminals by task label, the agents by address.
  liveNow() {
    const f = this.frame ?? {};
    return (f.live ??= liveFrame({ terminals: (f.terminals ??= terminals()), agents: agents(), machines: this.machineList() }));
  }

  // Where one of a task's agents shows: its own pane, else the chat pane it's parked behind (mods/chat).
  whereAgent() {
    const f = this.frame ?? {};
    return (k, a, m) => {
      const tab = k.labels?.["herdr.tab"];
      const pane = (f.panes ??= panes()).find((p) => p.terminal === k.address)?.pane ?? chatPane(k);
      return { program: a?.program ?? k.program, tab: tab && m ? `${m}/${tab}` : tab, pane };
    };
  }

  // A task's agents now (waits-list.js).
  live(list, task) {
    return liveAgents(list, task, this.liveNow(), this.whereAgent());
  }

  // Herdr's machines, once a render: each call copies the list, and every task asks (SF-40).
  machineList() {
    return this.frame ? (this.frame.machines ??= machines()) : machines();
  }

  // What the lists alone say, kept until they are read again (SF-300: a load makes new lists, a list's tasks never change
  // in place). A render follows every change of a terminal, and most tasks are done or archived: placing them all again
  // each time was what Herdr cut off. order: every task not archived, a task whose place nothing live changes (STILL)
  // placed already; shelf: the archived ones, the latest first, and by ref (refs) and by task label (labels).
  kept() {
    if (this.keptMemo?.lists === this.lists) return this.keptMemo;
    const orderAll = [], shelf = [], refs = new Map(), labels = new Map(), counted = new Set();
    for (const list of this.lists) for (const task of list.tasks) {
      if (!STILL.has(task.state)) { orderAll.push({ list, task }); continue; }
      const p = this.place(list, task);
      p.kept = true; // lives as long as the lists: its entry may be kept (entry())
      refs.set(`${list.machine ?? ""}:${list.folder}:${refOf(list, task)}`, p);
      if (task.archived && task.state === "done") {
        const label = `${list.slug}#${task.id}`;
        shelf.push(p);
        if (!labels.has(label)) labels.set(label, []);
        labels.get(label).push(p);
        continue;
      }
      // a done task counts for nothing in a project's numbers, only that its space has tasks: one a space says that
      if (task.state === "done") {
        const where = `${list.machine ?? ""}:${list.folder}:${task.space ?? ""}`;
        if (counted.has(where)) p.again = true; else counted.add(where);
      }
      orderAll.push(p);
    }
    shelf.sort((a, b) => (b.task.archived ?? 0) - (a.task.archived ?? 0));
    // the done ones among the others, the latest first, so a render only sees that they are in order
    const done = orderAll.filter((p) => p.section === "done").sort(byDone);
    let next = 0;
    const order = orderAll.map((p) => (p.section === "done" ? done[next++] : p));
    return (this.keptMemo = { lists: this.lists, order, shelf, refs, labels, goalsOn: goalsShow(this.lists.flatMap((l) => l.tasks)) });
  }

  // The archived tasks that match, kept while the tasks and what narrows them stay (name: which narrowing).
  narrowed(name, items, sig, fits) {
    const memo = (this.narrowMemo ??= {}), k = memo[name];
    if (k && k.items === items && k.sig === sig) return k.out;
    const out = items.filter(fits);
    memo[name] = { items, sig, out };
    return out;
  }

  // Every loaded task found by what names it, kept until the lists change: a wait's row asks by ref, by agent or by key,
  // and scanning the lists for each made a render's work grow with waits times tasks (SF-40).
  index() {
    if (this.indexMemo?.lists === this.lists) return this.indexMemo.ix;
    const at = (machine, folder) => `${machine ?? ""}:${folder}`;
    const ix = { lists: new Map(), refs: new Map(), slugs: new Map(), keys: new Map(), listOfTask: new Map() };
    for (const list of this.lists) {
      if (!ix.lists.has(at(list.machine, list.folder))) ix.lists.set(at(list.machine, list.folder), list);
      for (const task of list.tasks) {
        ix.refs.set(`${at(list.machine, list.folder)}:${refOf(list, task)}`, task);
        ix.slugs.set(`${list.machine ?? ""}:${list.slug}#${task.id}`, task);
        ix.keys.set(taskKey(list, task), task);
        ix.listOfTask.set(task, list);
      }
    }
    this.indexMemo = { lists: this.lists, ix };
    return ix;
  }

  // A task's status (its section), why it needs the person, and its live agents (waits-list.js).
  place(list, task) {
    return placeTask(list, task, this.liveNow(), this.whereAgent());
  }

  // Why a queued task waits (core/tasks.js): the tasks it comes after, else the folder is full.
  // Once a render for a list's running tasks and its tasks by number: every queued row asks (SF-40).
  queueReason(list, task) {
    const made = this.frame ? (this.frame.running ??= new Map()) : null;
    let running = made?.get(list);
    if (running === undefined) {
      running = list.tasks.filter((x) => x.state === "running" && this.live(list, x).length).length;
      made?.set(list, running);
    }
    return queueReason(list, task, running, this.byNumber(list));
  }

  // Herdr cuts off a render that takes too long ("interrupted"): one render reads terminals(),
  // agents(), panes() and each space's coordinator tab once (this.frame, live.js), not once per row.
  // SF-124: Herdr stops a render that runs too long, and a stopped render runs no `finally`, so `rendering` still true at
  // the next render says the last one was cut off. Then every view draws lean for a while: at most
  // LEAN_ROWS rows a part (LEAN_ALL in all) and "N more" under them, never the error again.
  render(cx) {
    this.frame = {};
    const at = Date.now();
    if (this.rendering) {
      this.cuts = at < (this.leanUntil ?? 0) ? this.cuts + 1 : 1;
      this.leanUntil = at + LEAN_FOR;
      this.extra.clear(); // what was opened may be why it was cut off: not drawn again by itself
    }
    this.rendering = true;
    try {
      const out = inRender(() => this.draw(cx));
      if (!this.lean()) this.cuts = 0;
      return out;
    }
    finally { this.frame = null; this.rendering = false; }
  }

  // The usual time of a project (SF-73): the median of its last done tasks. Only the Done ones of the last week are read from
  // the archived tasks (not an entry each), and the answer is kept until the lists change (SF-124).
  usualOf(scoped, shelved) {
    const week = Date.now() - USUAL_WEEK, minute = Math.floor(Date.now() / 60000);
    // the archived ones are read once a minute, or when they are others
    if (this.recent?.of !== shelved || this.recent.minute !== minute) {
      const gone = shelved.filter(({ task: x }) => x.state === "done" && (x.done_at ?? 0) > week);
      let sum = 0;
      for (const { task: x } of gone) sum += (x.done_at || 0) + (x.started || 0) + (x.first_ready_at || 0) + (x.ready_at || 0);
      this.recent = { of: shelved, minute, gone, sum };
    }
    const { gone } = this.recent;
    let sum = this.recent.sum;
    for (const e of scoped) if (e.state === "done") sum += (e.doneAt || 0) + (e.startedAt || 0) + (e.firstReadyAt || 0) + (e.readyAt || 0);
    const key = `${scoped.length}:${shelved.length}:${gone.length}:${sum}:${minute}`;
    if (this.usualMemo?.key === key) return this.usualMemo.value;
    const value = usualTime([...scoped, ...gone.map(({ task: x }) => ({ state: x.state, startedAt: x.started ?? 0, firstReadyAt: x.first_ready_at ?? 0, readyAt: x.ready_at ?? 0, doneAt: x.done_at ?? 0 }))]);
    this.usualMemo = { key, value };
    this.usualRuns = (this.usualRuns ?? 0) + 1;
    return value;
  }

  lean() { return Date.now() < (this.leanUntil ?? 0); }

  // The items of a part that are drawn, and how many wait behind "N more". of(item): its placed task, if it is one.
  slice(key, items, of = (p) => p) {
    const lean = this.lean();
    // what "Show N more" added is over the limit for all parts
    const first = Math.min(lean ? LEAN_ROWS : PAGE, this.left), cap = first + (lean ? 0 : this.extra.get(key) ?? 0);
    const shown = [];
    let used = 0, cut = 0;
    for (const x of items) {
      const p = of(x);
      // the task just added shows selected, however far down its list
      if (p && (NEVER_CUT.has(p.section) || this.isAdded(p.list.machine, p.list.folder, refOf(p.list, p.task)))) shown.push(x);
      else if (used < cap) { used++; shown.push(x); }
      else cut++;
    }
    this.left -= Math.min(used, first);
    return { shown, cut };
  }

  // A part's rows, only the drawn ones made, and its "Show N more" (or "Show less").
  part(key, items, draw, t, of) {
    const { shown, cut } = this.slice(key, items, of);
    const rows = shown.map(draw);
    const more = this.moreLine(key, t, { cut, less: this.extra.has(key) && items.length > PAGE });
    if (more) rows.push(more);
    return rows;
  }

  // Under a part's rows: cut (rows past its cap), hidden (Done rows past the newest few); less: it was opened.
  moreLine(key, t, { cut, hidden = 0, less = false }) {
    if (cut && this.lean()) return h_flex().flex_none().h(24).px(8).items_center().text_size(TEXT.label).text_color(t.dim).child(`${cut + hidden} more, shown in full again shortly`);
    const rest = cut + hidden;
    if (!rest && !less) return null;
    const link = (id, words, go) => h_flex().id(id).h(28).px(8).items_center().rounded(RADIUS.card).cursor_pointer()
      .text_size(TEXT.label).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        go();
        try { localStorage.setItem("alldone", JSON.stringify([...this.allDone])); } catch {}
        cx.notify();
      })
      .child(words);
    return h_flex().flex_none().pl(24).gap(8)
      .when(rest > 0, (el) => el.child(link(`more-${key}`, `Show ${rest} more`, () => {
        if (cut) this.extra.set(key, (this.extra.get(key) ?? 0) + PAGE);
        if (hidden) this.allDone.add(key);
      })))
      .when(less, (el) => el.child(link(`less-${key}`, "Show less", () => { this.extra.delete(key); this.allDone.delete(key); })));
  }

  draw(cx) {
    spaceAt = null;
    // rows left for all parts together
    this.left = this.lean() ? LEAN_ALL >> Math.min((this.cuts || 1) - 1, 3) : ALL;
    const t = theme();
    // A toast's "needs you" (inbox.js showInbox): Needs you opens.
    const show = shared("tasks.show");
    if (show?.at && show.at !== this.shownAt) { this.shownAt = show.at; this.setScope(""); this.setWaitsOpen("", true); }
    // The next-wait key (lib/next-wait.js), pressed a moment ago: this panel may have been closed until then.
    const tq = shared("tasks.turn");
    if (tq?.at && tq.at !== this.turnAt) { this.turnAt = tq.at; if (Date.now() - tq.at < 10000) this.turnAsked(tq); }
    // The scope menu's Group by… and Search (mods/tasks-menu): the menu is a popup of its own.
    const mq = shared("tasks.menureq");
    if (mq?.at && mq.at !== this.menuAt) {
      this.menuAt = mq.at;
      if (mq.key === "search") this.openSearch();
      else if (mq.key === "new") cx.timer.after(0, () => this.newTask());
      else if (mq.key === "group") cx.timer.after(0, () => this.groupMenu(groupNow(shared)));
      // a row menu's Watch its browser: the task's dialog on it
      else if (mq.key === "browser" && mq.watch) cx.timer.after(0, () => void openTaskDialog({ terminal: mq.watch.terminal, task: mq.ref, title: mq.watch.title,
        key: { machine: null, folder: mq.folder, slug: mq.watch.slug, id: mq.watch.id } }, "browser"));
    }
    // A pick from the filter row's More (mods/tasks-menu).
    const fq = shared("tasks.filterreq");
    // Asked for by name (the palette), its chip stays even with nothing in it, as a picked chip does while searching.
    if (fq?.at && fq.at !== this.filterAt) { this.filterAt = fq.at; this.pickFilter(fq.key); this.asked = fq.key; this.archivedOpen = false; this.pick = null; }
    // The Plan's and a voice call's way to a task: the list, searched for it, all statuses.
    const sq = shared("tasks.searchreq");
    if (sq?.at && sq.at !== this.searchAt) { this.searchAt = sq.at; this.setScope(""); this.pickFilter("all"); this.archivedOpen = false; this.query.set_value(String(sq.q ?? "")); this.jumpQ = String(sq.q ?? ""); }
    // The Plan's "open in Tasks" (shared "tasks.scope" set with it): all spaces, or another project's list is empty.
    const pq = shared("tasks.scopereq");
    if (pq?.at && pq.at !== this.scopeAt) {
      this.scopeAt = pq.at;
      // all of that project's list: no search, every status, not Only this space
      if (Date.now() - pq.at < 5000) {
        this.pickFilter("all"); this.archivedOpen = false; this.query.set_value(""); this.jumpQ = "";
        if (this.here) { this.here = false; try { localStorage.setItem("here", "0"); } catch {} }
        // A click on a project's number in the sidebar (SF-160): its Waits on you, open, whatever was closed before.
        if (pq.waits) { this.searchOpen = false; this.setWaitsOpen(pq.waits, true); }
      }
    }
    // The new-task form added a task (SF-67): a Next one is shown selected in its project's view, once its list has it.
    const ad = shared("tasks.added");
    if (ad?.at && ad.at !== this.addedAt) {
      this.addedAt = ad.at;
      if (!ad.later && ad.ref) {
        this.added = { machine: ad.machine ?? null, folder: ad.folder, ref: ad.ref };
        this.showAdded = true;
        go(cx, async (cx) => this.load(cx, ad.machine ?? null));
      }
    }
    // Insights' "Show in Tasks" (SF-111): exactly those tasks, until the person picks, filters or searches something.
    const want = shared("tasks.pickreq");
    if (want?.at && want.at !== this.pickAt) {
      this.pickAt = want.at;
      if (Date.now() - want.at < 10000) {
        this.pickFilter("all"); this.archivedOpen = false; this.query.set_value(""); this.jumpQ = ""; this.searchOpen = false; this.setScope("");
        this.pick = { label: String(want.label ?? ""), refs: want.refs ?? [], was: this.pickState() };
        this.scroll.scroll_to_item(0); // the pick's anchor, the list's first child
      }
    }
    if (this.pick && this.pick.was !== this.pickState()) this.pick = null;
    const asRead = this.kept();
    this.goalsOn = asRead.goalsOn;
    this.wantView(cx);
    // This space: the shown space's only; not for a jump (the Plan, a call) while its words are still in the search field.
    const here = this.here && !this.turnWant && !this.turnHeld() && !(this.jumpQ && this.query.value() === this.jumpQ) ? spaces().find((s) => s.active) ?? null : null;
    // (near: the ones placed now, found by ref; the others are in the lists' own refs)
    const refKey = (p) => `${p.list.machine ?? ""}:${p.list.folder}:${refOf(p.list, p.task)}`;
    const near = new Map();
    let placed = asRead.order.map((x) => {
      if (x.live) return x;
      const p = this.place(x.list, x.task);
      near.set(refKey(p), p);
      return p;
    });
    // Archived tasks (herdr-task: Done ones archive themselves after a while) leave every list and
    // count: only the Archived view and a search show them, the latest archived first. One whose agent is at it again is
    // back (shelved()): only those with a terminal of their own are asked.
    const back = new Set();
    for (const label of this.liveNow().byTask.keys()) for (const p of asRead.labels.get(label) ?? []) if (!this.shelved(p)) back.add(p);
    let archived = back.size ? asRead.shelf.filter((p) => !back.has(p)) : asRead.shelf;
    placed.push(...back);
    const picks = this.pick ? this.picksOf([...placed, ...archived]) : null; // before This space: a picked task shows anyway
    // Each task's status as its list says it now, archived ones too: a Needs-you item the list has moved past is stale.
    for (const p of back) near.set(refKey(p), p);
    const all = placed.slice(); // before This space
    const truth = { get: (k) => near.get(k) ?? asRead.refs.get(k) };
    // what names a space and where it is, for the archived ones kept narrowed
    const spacesNow = here || shared("tasks.scope") ? spacesSig() : "";
    if (here) {
      const fits = (p) => inSpace(here, { machine: p.list.machine ?? null, folder: p.list.folder, space: p.task.space }, spaces());
      placed = placed.filter(fits);
      archived = this.narrowed("here", archived, `${here.id}\n${spacesNow}`, fits);
    }
    this.prunePins(placed, cx);
    // The scope menu (SF-39): a project's (a space's, with none) tasks only, waits and summary included.
    const entries = placed.map((p) => this.entry(p));
    // what the projects' numbers are counted from: not every done task (p.again)
    const tally = entries.filter((_, i) => !placed[i].again);
    this.lastPlaced = placed;
    const text = this.projectsText, addon = addonOn("projects");
    this.unblocked = unblocks(entries);
    // and the spaces in no project that fold into "No project" (SF-41), from every task
    const picked = splitScope(shared("tasks.scope"));
    const { scope, fold: loose } = scopeOf(picked.bucket, tally, text, addon);
    this.scope = scope;
    this.loose = loose;
    // (core/plan-view.js asks with a list's name: the task's own space names it, SF-284)
    const bucket = (e) => bucketOf(e.space != null && e.machine !== undefined ? { ...e, name: placeName(e, e.space) } : e, text, addon, loose);
    this.lastBucket = bucket;
    // The goals of each project (SF-62), and the one picked, while goals show.
    const goals = this.goalsOn ? this.goalsMemo(bucket, loose, text, addon) : [];
    let goalFilter = this.goalsOn && scope ? picked.goal : "";
    const goal = goals.find((g) => g.bucket === scope && g.key === goalFilter) ?? null;
    if (goalFilter && !goal && this.view) goalFilter = ""; // gone since it was picked
    const inGoal = (e) => !goalFilter || e.goal === goalFilter;
    const wanted = (e) => (!scope || bucket(e) === scope) && inGoal(e);
    // No scope and no goal picked: every task is in, so no entry is made for it (an archived one costs a render nothing, SF-73).
    const inScope = scope || goalFilter ? (p) => wanted(this.entry(p)) : () => true;
    const everywhere = placed; // the scope menu counts every project, whatever the scope
    if (this.showAdded) {
      const p = everywhere.find((x) => this.isAdded(x.list.machine, x.list.folder, refOf(x.list, x.task)));
      if (p) {
        this.showAdded = false;
        const key = bucket(this.entry(p));
        cx.timer.after(0, () => { this.archivedOpen = false; this.query.set_value(""); this.jumpQ = ""; this.pickFilter("all"); this.setScope(key); });
      }
    }
    placed = placed.filter(inScope);
    const scoped = scope ? entries.filter(wanted) : entries;
    this.pruneAnswered();
    // Needs you: asks, stuck agents, problems, failed automations (a task ready to merge is in Ready).
    // a row answered here leaves at once, not when the list hears of it (SF-37)
    // each task once (waits-list.js, the sidebar's count too)
    const holding = holdingItems(needs(), truth).filter((x) => !this.justAnswered(x.key, x.at));
    // (of the archived tasks, only those an item names)
    const named = holding.map((x) => x.ref && x.folder && `${x.machine ?? ""}:${x.folder}:${x.ref}`).filter((k) => k && !near.has(k)).map((k) => asRead.refs.get(k)).filter((p) => p && p.task.archived);
    let inbox = waitsRows({ placed: [...all, ...named], inbox: holding, terminals: this.liveNow().terminals }).items;
    if (here) inbox = inbox.filter((x) => this.needHere(here, x));
    const waiting = inbox; // every project's, for the scope menu's "2 wait"
    if (scope) inbox = inbox.filter((x) => wanted(this.needEntry(x, truth)));
    this.readAsks(inbox, cx);
    this.readPrefixes(inbox, cx);
    // What the search field holds: only what matches it shows, in its group, every Done one too.
    const q = this.query.value().trim();
    if (q) {
      placed = placed.filter((p) => this.found(p, q));
      inbox = inbox.filter((x) => this.needFound(x, q));
    }
    // an archived task is placed by a light entry: its space, folder and goal, nothing else made (SF-73)
    const shelfIn = scope || goalFilter ? (p) => wanted({ space: p.task.space ?? null, folder: p.list.folder, name: placeName(p.list, p.task.space), goal: goalKey(p.task.goal) }) : () => true;
    const inShelf = scope || goalFilter
      ? this.narrowed("scope", archived, [scope, goalFilter, text, addon, loose ? [...loose].sort().join() : "", spacesNow].join("\n"), shelfIn) : archived;
    const found = q ? inShelf.filter((p) => this.found(p, q)) : inShelf;
    // Pinned (the person's pins, shared "tasks.pinned"): at the top of the grouped list, and in no
    // other group there, Needs you included (its item for a pinned task shows as that task's row).
    const pinSet = this.pins();
    const isPin = (p) => pinSet.has(taskKey(p.list, p.task));
    const pinned = placed.filter(isPin);
    const pinNamed = new Set(pinned.map((p) => `${p.list.machine ?? ""}:${p.list.folder}:${refOf(p.list, p.task)}`));
    const pinLive = new Set(pinned.flatMap((p) => p.live.map((a) => a.address)));
    const pinNeed = (x) => pinNamed.has(`${x.machine ?? ""}:${x.folder}:${x.ref}`) || Boolean(x.terminal && pinLive.has(x.terminal));
    // In the sidebar's order: each list as its space, a list no space works in after its machine's
    // spaces, by name.
    const lists = [...this.lists].sort((a, b) => spaceOf(a).at - spaceOf(b).at || this.lists.indexOf(a) - this.lists.indexOf(b));
    // More than one machine has tasks: automations' rows say theirs.
    const multi = new Set(this.lists.filter((l) => l.tasks.length || l.automations?.length).map((l) => l.machine ?? "")).size > 1;
    this.multi = multi;
    // Group by (the ⋯ menu): For you until another is chosen (core/tasks.js groupNow).
    const by = groupNow(shared);
    this.names = { machine: false, space: true };

    // Needs you: everything that needs the person (inbox.js), from every space and machine. A task
    // in it isn't shown again further down.
    const rows = waitsRows({ placed, inbox, terminals: this.liveNow().terminals, answered: (p) => this.justAnswered(taskKey(p.list, p.task), p.task.needs_since) });
    const inNeeds = rows.covered;
    // A task Herdr saw go wrong that the list hasn't caught up with yet shows as itself.
    const extra = [...rows.extra].sort(order("needs"));
    placed = placed.filter((p) => p.section !== "needs" && !inNeeds(p));
    const sorted = (ps) => [...ps].sort((a, b) => RANK_OF[a.section] - RANK_OF[b.section] || order(a.section)(a, b));
    // To do is committed to nothing: Plan's (SF-59). Only a pinned one stays in the list; a search lists the rest last.
    const later = sorted(placed.filter((p) => p.section === "todo" && !isPin(p)));
    const laterSet = new Set(later);
    placed = placed.filter((p) => !laterSet.has(p));

    const needList = [...inbox.map((x) => ({ x, row: this.needRow(x, t), pin: pinNeed(x), ...this.waitOf(x) })),
      ...extra.map((p) => ({ p, row: this.row(p, t), pin: isPin(p), kind: kindOfNeeds(p.needs, p.why), since: p.task.needs_since ?? p.task.attention_at ?? 0 }))].filter((n) => n.row);
    const needRows = needList.map((n) => n.row);
    // Each status's tasks, in its order (Done newest first), and the automations.
    const tasksOf = {};
    for (const s of ORDER.slice(1, -1)) {
      const ps = placed.filter((p) => p.section === s);
      // (the done ones come in order from kept(), unless what is shown was put together otherwise)
      tasksOf[s] = s === "done" && ps.every((p, i) => !i || byDone(ps[i - 1], p) <= 0) ? ps : sorted(ps);
    }
    const autos = lists.flatMap((l) => (l.automations ?? []).filter((a) => !q || matches(q, a.title, placeName(l, a.space), l.name, l.machine))
      .filter((a) => !here || inSpace(here, { machine: l.machine ?? null, folder: l.folder, space: a.space }, spaces()))
      .filter((a) => !goalFilter && (!scope || bucket({ space: a.space ?? null, folder: l.folder, name: placeName(l, a.space) }) === scope))
      .map((a) => [l, a]));
    // The filter row: All, then a chip for each status that holds something now.
    const count = (k) => (k === "needs" ? needRows.length : k === "automations" ? autos.length : tasksOf[k].length);
    // A chip picked stays picked while searching, even with nothing matching (its list says so).
    const keep = (Boolean(q) || this.asked === this.filter) && ORDER.includes(this.filter);
    // no To do chip: the list shows no To do but the pinned (SF-59)
    const chips = ORDER.filter((k) => k !== "todo" && (count(k) || (keep && k === this.filter)));
    const filter = chips.includes(this.filter) ? this.filter : "all";
    // What rows say of where they are: their space, never their machine (SHEP-98: a quiet detail);
    // by space, nothing (the headings say it). For you's space rows sit under their heading (bare).
    this.names = filter === "all" && by === "space" ? { machine: false, space: false } : { machine: false, space: true };
    // Rows are made only when drawn (part(), group()).
    const taskRow = (p) => this.row(p, t);
    const autoDraw = ([l, a]) => this.autoRow(l, a, placed, t), autoOf = () => null;
    let autoRows = autos; // [] once a view has shown them, or shows none
    // Searching, every group shows whole and open (folded or not).
    const open = Boolean(q);
    const note = (text) => div().px(18).py(28).text_center().text_size(TEXT.label).text_color(t.dim).child(text);
    // Tasks v5 (SF-87): two views, one at a time. The overview: a row per project at work, then the Next line. The list:
    // the strip of rings, then Working, Next and Done today (grouped For you), or the groups by status or space. A picked
    // project, a search, a status filter or the Archived view is always the list (core: viewOf).
    const view = this.pick || this.archivedOpen || q || this.searchOpen || filter !== "all" ? "list" : this.viewOf(picked.bucket);
    this.shown = view;
    // A project picked anywhere (the header's menu, the Plan, a new task) is its list, and the keyboard goes to its ring.
    const kept = shared("tasks.scope") ?? "";
    if (kept !== this.lastScope) {
      const was = this.lastScope;
      this.lastScope = kept;
      if (kept && was !== null && shared(VIEW) !== "list") { this.foldWanted = true; cx.timer.after(0, () => this.setView("list")); }
    }
    // The projects at work, every one whatever is picked (their rings never move), with what waits on the person in each.
    const stray = everywhere.filter((p) => p.section === "needs" && !inNeeds(p) && !this.justAnswered(taskKey(p.list, p.task), p.task.needs_since));
    const live = this.liveBuckets(entries, tally, waiting, stray, truth, bucket, text, addon, loose);
    // The picked project's last task done or gone (it was at work, now isn't): every project again, still the list, and
    // the pinned rows stay where they are.
    if (scope && this.liveKeys.includes(scope) && !live.some((b) => b.key === scope)) cx.timer.after(0, () => { if ((splitScope(shared("tasks.scope")).bucket) === scope) this.setScope(""); });
    this.liveKeys = live.map((b) => b.key);
    const sizes = ringSizes((this.width ?? 360) - 2);
    // What waits on the person: the pinned row's count, and its rows (open unless closed, or searching) right under it.
    const waits = this.waitsOnYou(needList, tasksOf.ready, truth, t, cx);
    const wkey = goalFilter ? goalScope(scope, goalFilter) : scope;
    const expanded = waits.items.length > 0 && (open || !this.waitsClosed.has(wkey));
    const requests = expanded ? this.requestsBox(waits.parts(), t) : null;
    // Something new waits: the next-wait key's "Nothing waits on you" is no longer so (this panel knows before the tab bar).
    const had = this.lastWaits && new Set(this.lastWaits.map((x) => this.turnKey(x)));
    if (had && waits.items.some((x) => !had.has(this.turnKey(x)))) cx.timer.after(0, () => dropToast(NOTHING_TOAST));
    this.lastWaits = waits.items;
    if (this.turnWant) this.takeTurn(waits.items, cx);
    if (!expanded) { this.answerable = []; this.reqH = 0; this.askSeen = null; this.pruneOpen(cx); }
    const body = [];
    let hidden = false; // the list grouped For you shows Automations and Archived itself
    if (this.pick) { hidden = true; autoRows = []; this.names = { machine: true, space: true }; body.push(this.pickView(picks, t)); }
    else if (this.archivedOpen) { this.names = { machine: true, space: true }; body.push(this.archivedView(found, q, t)); }
    else if (filter !== "all") {
      const rows = filter === "needs" ? needRows : filter === "automations" ? this.part("automations", autos, autoDraw, t, autoOf)
        : this.part(`filter-${filter}`, tasksOf[filter], taskRow, t);
      const what = filter === "needs" ? "tasks that need you" : filter === "automations" ? "automations" : `${STATUS[filter]} tasks`;
      // (empty and not searched: a status asked for by name, or its last task gone)
      if (rows.length) body.push(v_flex().flex_none().gap(1).children(rows));
      else if (q) body.push(note(`No ${what} match “${q}”.`));
      else if (this.ready) body.push(note(`No ${what}.`));
    }
    else if (view === "overview") { body.push(...this.overview(live, entries, sizes, t, note)); hidden = true; autoRows = []; }
    else if (!q && by === "you") {
      const inPlaced = new Set(placed);
      body.push(...this.listView({ entries, scoped, everywhere, shelved: found, needList, ready: tasksOf.ready, truth, scope, goal: goalFilter ? goal : null,
        pinned: pinned.filter((p) => inPlaced.has(p) && p.section !== "ready"), sorted, autos, autoDraw, autoOf, live, waitsShown: waits.items.length }, t, cx, note));
      hidden = true; autoRows = [];
    } else {
      const rest = placed.filter((p) => !isPin(p) && p.section !== "ready");
      // Pinned first, in status order (Done ones too). Needs you and Ready are the pinned row's.
      const placedSet = new Set(placed);
      const pins = pinned.filter((p) => placedSet.has(p) && p.section !== "ready");
      if (pins.length) body.push(this.group("pinned", "Pinned", sorted(pins), t, { open }));
      if (by === "you") {
        // Searching: what matches, by the summary's buckets, then Done.
        const all = buckets(scoped, text, { dark: settings()?.dark !== false, on: addon, fold: loose });
        body.push(...this.restWork(all, rest.filter((p) => p.section !== "done"), lists, bucket, sorted, open, t));
        const done = tasksOf.done.filter((p) => !isPin(p));
        if (done.length) body.push(this.group("done", STATUS.done, done, t, { open, done: done.length }));
      } else if (by === "status") {
        for (const s of ORDER.slice(1, -1)) {
          if (s === "ready") continue;
          const ps = tasksOf[s].filter((p) => !isPin(p));
          // A group shows only when it holds something.
          if (ps.length) body.push(this.group(s, STATUS[s], ps, t, { open, done: s === "done" ? ps.length : 0 }));
        }
      } else {
        // A space's group: its tasks in status order, the machine quiet after its name when two machines have a
        // space of that name.
        // By the task's space (SF-284): two spaces of one folder are two groups, one space's tasks of two folders one.
        // Its key is its folder's list, as before spaces were kept, so what was opened or folded stays so.
        const groups = new Map();
        for (const l of lists) {
          for (const p of rest) {
            if (p.list !== l) continue;
            const sp = spaceOf(l, p.task.space), m = l.machine ?? "", id = sp.id ? `${m}#${sp.id}` : `${m}:${l.folder}`;
            if (!groups.has(id)) groups.set(id, { l, sp, ps: [] });
            const g = groups.get(id);
            if (sp.id && spaceOf(l).id === sp.id) g.l = l;
            g.ps.push(p);
          }
        }
        const all = [...groups.values()].sort((a, b) => a.sp.at - b.sp.at);
        for (const { l, sp, ps: mine } of all) {
          const ps = sorted(mine), own = !sp.id || spaceOf(l).id === sp.id ? "" : `:${sp.id}`;
          const twin = all.some((o) => o.sp.name === sp.name && (o.l.machine ?? null) !== (l.machine ?? null));
          body.push(this.group(`folder:${l.machine ?? ""}:${l.folder}${own}`, sp.name, ps, t, { open, note: twin ? machineName(l.machine) : null, done: ps.filter((p) => p.section === "done").length }));
        }
      }
    }
    if (view === "list" && !hidden) {
      // Automations: their own group, last.
      if (autoRows.length) body.push(this.group("automations", "Automations", autoRows, t, { open, draw: autoDraw, of: autoOf }));
      // Nothing at all to show (not even a wait): say so once (never "yet"), and where later work went.
      const onlyLater = later.length > 0 && !placed.length && !needList.length && !autos.length;
      if (filter === "all" && (!body.length || onlyLater) && !waits.items.length && this.ready && !q) body.push(note(later.length ? NOTHING_NOW : here ? `Nothing in ${here.name}.` : this.emptyLine()));
      // Searching, To do matches go last (made before the archived rows, which say their machine and space).
      const planned = q && later.length ? this.group("later", "Later · in Plan", later, t, { open }) : null;
      // Searching, the archived tasks that match come last, as a group; else a row opens them.
      if (q && found.length) { this.names = { machine: true, space: true }; body.push(this.group("archived", "Archived", found, t, { open })); }
      else if (!q && found.length) body.push(this.archivedLink(found.length, t));
      if (planned) body.push(planned);
      if (q && !body.length && !requests && this.ready) body.push(note(`No tasks match “${q}”.`));
    }

    const stripScope = picked.bucket && this.liveKeys.includes(scope) ? scope : "";
    const searching = Boolean(this.searchOpen || this.searching || q);
    const filterShown = !this.archivedOpen && (this.searchOpen || this.searching || Boolean(q) || this.here || filter !== "all");
    // searching, the requests are inside the scroll area: nothing sits between the Waits row and the strip
    this.foldStep(view, this.ringGeo(view, live, sizes, searching ? 0 : this.reqH, filterShown), cx);
    const fold = this.motion;

    return v_flex().id("tasks").relative().size_full().min_h(0).on_size_change((size, cx) => {
      const z = settings()?.zoom || 1, w = size.width / z, h = size.height / z;
      if (w !== this.width || h !== this.height) { this.width = w; this.height = h; cx.notify(); }
    }).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13)
      // the panel is a part of the window's one sheet, no card of its own
      // The panel's keys, wherever in it the keyboard is (the list, a view button, a ring); the search field keeps its own.
      .on_key_down((e, cx) => this.onKey(e, cx, view))
      .child(this.header(scope, tally, waiting.map((x) => this.needEntry(x, truth)), scoped, t, goals, goalFilter, by, view))
      // Waits on you: always right under the header, in both views and every scope, outside the scroll area (SF-87); its
      // rows right under it, the strip or the projects below them (SF-88).
      .child(this.waitsBar(waits.items, wkey, expanded, t, lastAnswer(scoped)))
      // Searching, they are results: in the scroll area, so the field under them stays where it is.
      .when(Boolean(requests) && !searching, (el) => el.child(requests))
      .when(view === "list", (el) => el.child(this.foldIn(div().id(`task-strip-in-${this.foldSeq}`).flex_none()
        .child(this.strip(live, stripScope, sizes, t)), view)))
      .child(this.askSink())
      .when(searching, (el) => el.child(this.searchField(t)))
      // The status chips leave the default view with the search field (SF-39); a filter or This space that is on keeps them.
      .when(filterShown, (el) => el.child(this.filterRow(chips, count, filter, t, here)))
      // A press in the list gives it the keyboard: F then goes to the search field.
      .child(v_flex().id("task-list").flex_1().min_h(0).overflow_y_scrollbar().p(6).gap(6)
        .track_scroll(this.scroll)
        .track_focus(this.listFocus)
        .on_mouse_down("left", () => { this.endTurn(); holdKeys("tasks"); this.listFocus.focus(); })
        // what a pick scrolls to: the top, however tall what follows is
        .when(Boolean(this.pick), (el) => el.child(div().flex_none()))
        .when(Boolean(this.error), (el) => el.child(h_flex().m(6).p(10).gap(8).items_start().rounded(RADIUS.card).bg(t.surface).border_1().border_color(t.border)
          .child(div().size(8).mt(5).flex_none().rounded(4).bg(red()))
          .child(div().flex_1().text_size(TEXT.label).text_color(t.muted).child(this.error))))
        .children([...this.warns.values()].map((w) => h_flex().m(6).p(10).gap(8).items_start().rounded(RADIUS.card).bg(t.surface).border_1().border_color(t.border)
          .child(div().size(8).mt(5).flex_none().rounded(4).bg(t.dim))
          .child(div().flex_1().text_size(TEXT.label).text_color(t.muted).child(w))))
        .when(!this.ready && !this.error, (el) => el.child(div().px(18).py(28).text_center().text_size(TEXT.label).text_color(t.dim).child("Reading tasks…")))
        .when(Boolean(requests) && searching, (el) => el.child(requests))
        .child(this.foldIn(v_flex().id(`task-body-${this.foldSeq}`).flex_none().gap(6).children(body), view)))
      // Over everything while the views change: the rings on their way (SF-88).
      .when(Boolean(fold), (el) => el.child(this.foldLayer(fold, t)));
  }

  // The opened requests, right under the Waits row (SF-88): as tall as they are up to about half the room, then they
  // scroll, so the strip and the list keep their place on screen.
  requestsBox(parts, t) {
    // a permission or a plan gets more: all of it must be read before its key works
    const most = Math.max(120, Math.round(((this.height ?? 700) - 99 - 50) * (this.askSeen && this.openKey ? 0.8 : 0.55)));
    this.askRoom = Math.max(72, most - ASK_REST);
    this.partHs.length = parts.length;
    const part = (el, i) => v_flex().id(`request-${i}`).flex_none().w_full()
      .on_size_change((size, cx) => { const h = size.height / (settings()?.zoom || 1); if (h !== this.partHs[i]) { this.partHs[i] = h; if (this.askSeen) cx.notify(); } }).child(el);
    return div().id("task-requests-box").flex_none().border_b(1).border_color(t.border)
      .on_size_change((size, cx) => { const h = size.height / (settings()?.zoom || 1); if (h !== this.reqH) { this.reqH = h; cx.notify(); } })
      .on_mouse_down("left", () => { this.endTurn(); holdKeys("tasks"); this.listFocus.focus(); })
      .child(v_flex().id("task-requests").max_h(most).overflow_y_scroll().track_scroll(this.reqScroll).p(6).gap(1)
        .on_scroll_wheel((_e, cx) => { if (this.askSeen) cx.timer.after(16, (cx) => cx.notify()); })
        .children(parts.map(part)));
  }

  // Where this view draws each project's ring, for the fold (SF-88). rings null: not known here (an error above the rows).
  ringGeo(view, live, sizes, under, filterShown) {
    const size = view === "list" ? sizes.strip : sizes.row;
    let at = null;
    if (view === "list") {
      const labels = shortLabels(live.map((b) => ({ key: b.key, label: b.label, prefix: b.prefix })), sizes.short);
      const { cells, scrolls } = stripCells((this.width ?? 360) - 2, size, live.map((b) => labels.get(b.key)));
      at = stripRings(cells, size, under, scrolls ? this.stripScroll.offset?.()?.x ?? 0 : 0);
    } else if (!this.error && !this.warns.size) at = rowRings(live.length, size, under + (filterShown ? 6 + H.sm : 0));
    return { view, rings: at && this.ready ? new Map(live.map((b, i) => [b.key, { ...at[i], ...ringOf(b) }])) : null };
  }

  // Each render: a change of view asked for here (foldWanted) starts the fold from the rings' places as last drawn to the
  // new ones; anything else (a project picked inside the list, a count, a refresh, another window's switch) does not.
  // Skipped with Reduce motion on or the list scrolled; a change during a fold settles. The new view starts at the top.
  foldStep(view, geo, cx) {
    const wanted = this.foldWanted, was = this.lastGeo;
    this.foldWanted = false;
    this.lastGeo = geo;
    const changed = Boolean(was) && was.view !== view;
    if (this.motion && (changed || this.motion.width !== this.width)) { this.motion = null; return; }
    if (!changed) return;
    // the handle still holds the outgoing view's place; a scrolled one is dropped, so the incoming view starts at its top
    const scrolled = (this.scroll.offset?.()?.y ?? 0) > 1;
    if (scrolled) { this.scroll.release?.(); this.scroll = ScrollHandle.new(); }
    if (!wanted || scrolled || this.reduceMotion || !was.rings || !geo.rings) return;
    const rings = [...geo.rings].filter(([k]) => was.rings.has(k)).map(([key, to]) => ({ key, from: was.rings.get(key), to }));
    if (!rings.length) return;
    const fold = this.motion = { seq: ++this.foldSeq, view, rings, go: false, width: this.width };
    // first drawn where the rings were and the words unseen; a frame later the targets, which gpui moves to natively
    cx.timer.after(20, (cx) => { if (this.motion === fold) { fold.go = true; cx.notify(); } });
    cx.timer.after(20 + FOLD.ms + 30, (cx) => { if (this.motion === fold) { this.motion = null; cx.notify(); } });
  }

  // An incoming view's words during the fold: unseen and a few px off, then faded and slid into place after a delay.
  foldIn(el, view) {
    const f = this.motion;
    if (!f) return el;
    return el.relative().opacity(f.go ? 1 : 0).top(f.go ? 0 : FOLD[view].dy)
      .transition("opacity", foldPolicy(view)).transition("top", foldPolicy(view));
  }

  // The moving rings: the same track and arc as the rows' and the strip's, over the words, no clipping and no handlers.
  foldLayer(fold, t) {
    return div().id(`task-fold-${fold.seq}`).absolute().top(0).left(0).children(fold.rings.map((ring) => {
      // where it goes is as this render draws it: the requests' height may be known only after the first frame
      const { key, from } = ring, to = this.lastGeo.rings?.get(key) ?? ring.to;
      const at = fold.go ? to : from;
      return div().id(`fold-ring-${key}`).absolute().left(at.x).top(at.y).w(at.s).h(at.s)
        .transition("left", ringPolicy).transition("top", ringPolicy).transition("width", ringPolicy).transition("height", ringPolicy)
        .children(this.ringLayers(to, t));
    }));
  }

  // The panel's keys (SF-87: on the panel, so a view button or a ring holding the keyboard hears them too). Esc goes back a
  // step: an open row, the search, the Archived view, then the list to the overview.
  onKey(e, cx, view) {
    if (this.searching) return; // the search field's own: its Esc clears it (tasks_search_clear)
    const k = e.keystroke;
    // not while a row is open: its boxes are inside the list, and an "f" typed in one is the person's
    if (k === "f" && !this.openKey) { cx.stop_propagation(); this.openSearch(); cx.notify(); }
    else if (k === "p" && !this.openKey) { cx.stop_propagation(); openPlan(); }
    else if (k === "n" && !this.openKey) { cx.stop_propagation(); this.newTask(); }
    else if (k === "escape" && this.openKey) { cx.stop_propagation(); this.closeOpen(cx); cx.notify(); }
    else if (k === "escape" && (this.searchOpen || this.query.value())) {
      cx.stop_propagation();
      if (this.query.value()) { this.query.set_value(""); this.jumpQ = ""; } else this.searchOpen = false;
      cx.notify();
    }
    else if (k === "escape" && this.pick) { cx.stop_propagation(); this.pick = null; cx.notify(); }
    else if (k === "escape" && this.archivedOpen) { cx.stop_propagation(); this.archivedOpen = false; cx.notify(); }
    // and from the list back to the overview of every project (SF-87; SF-40's project view went back the same way)
    else if (k === "escape" && view === "list") { cx.stop_propagation(); this.toOverview(); this.viewFocus.overview.focus(); cx.notify(); }
    // Enter opens the selected Answer row (else the first) in place
    else if (k === "enter" && !this.openKey && this.answerable.length) {
      cx.stop_propagation();
      const a = this.answerable.find((y) => y.key === this.selKey) ?? this.answerable[0];
      this.toggleOpen(a.key, a.spec, cx);
      cx.notify();
    }
  }

  // The filter row: All statuses (not the header's All, which is folders), a chip for each status that wants a look (Needs you, Working, Ready) as
  // far as the panel's width allows, and the rest (and any that don't fit) behind More, a menu.
  // It never wraps and never scrolls. Widths are estimated: about 7px a character at 12px.
  filterRow(chips, count, filter, t, here) {
    const label = (k) => (k === "automations" ? "Automations" : STATUS[k]);
    const est = (text, n) => 16 + text.length * 7 + (n > 0 ? 5 + String(n).length * 7 : 0) + 2;
    const MORE = 62;
    let room = (this.width ?? 360) - 12 - est("This space", 0) - 2 - est("All statuses", 0);
    const shown = [];
    const primary = ["needs", "working", "ready"].filter((k) => chips.includes(k));
    const others = chips.length > primary.length;
    for (const [i, k] of primary.entries()) {
      const w = est(label(k), count(k));
      // Room for More too, unless this is the last chip and nothing else goes in it.
      if (w + (others || i < primary.length - 1 ? MORE : 0) > room) break;
      shown.push(k);
      room -= w;
    }
    const inMore = chips.filter((k) => !shown.includes(k));
    const picked = inMore.includes(filter) ? filter : null;
    const items = inMore.map((k) => ({ key: k, label: label(k), count: count(k) }));
    return h_flex().id("task-filter").flex_none().px(6).pt(6).gap(2).overflow_hidden()
      .child(this.hereChip(here, t))
      .child(this.chip("all", "All statuses", 0, filter, t))
      .children(shown.map((k) => this.chip(k, label(k), count(k), filter, t)))
      .when(inMore.length > 0, (el) => el.child(this.moreChip(picked, picked ? label(picked) : "More", picked ? count(picked) : 0, items, filter, t)));
  }

  // The More chip: a chip like the others with a chevron. Its menu (mods/tasks-menu) opens under it, left edges
  // lined up; while it's open (shared "tasks.menuopen", kept by the menu) the chip sits on the hover background.
  moreChip(picked, text, n, items, filter, t) {
    const open = Boolean(shared("tasks.menuopen"));
    const lit = picked ? t.selected : open ? t.hover : t.background;
    return h_flex().id("chip-more").h(H.sm).pl(8).pr(6).gap(4).flex_none().items_center().rounded(RADIUS.control).cursor_pointer().text_size(TEXT.label)
      .bg(lit).text_color(picked || open ? t.foreground : t.muted)
      .hover((s) => s.bg(picked ? t.selected : t.hover).text_color(t.foreground))
      .on_mouse_down("left", (e) => { this.moreAt = e.bounds; })
      .on_click((_e, cx) => {
        const b = this.moreAt;
        openOverlay({ mod: "tasks-menu", kind: "popup", width: 168, height: 8 + items.length * 32,
          at: b ? { x: b.x, y: b.y + b.height + 4 } : "pointer", props: { menu: "filter", items, current: filter } });
      })
      .child(text)
      .when(n > 0, (el) => el.child(div().text_color(t.dim).child(String(n))))
      .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none().text_color(open ? t.muted : t.dim));
  }

  // A filter chip: a status and how many hold it; the chosen one sits on a soft background.
  chip(key, label, n, filter, t) {
    const on = key === filter;
    return h_flex().id(`chip-${key}`).h(H.sm).px(8).gap(5).flex_none().items_center().rounded(RADIUS.control).cursor_pointer().text_size(TEXT.label)
      .bg(on ? t.selected : t.background).text_color(on ? t.foreground : t.muted)
      .hover((s) => s.bg(on ? t.selected : t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { this.pickFilter(key); cx.notify(); })
      .child(label)
      .when(n > 0, (el) => el.child(div().text_color(t.dim).child(String(n))));
  }

  // This space: a toggle before the status chips (they pick one status; this narrows to the shown space whatever the
  // status). On, it sits on the soft background, as a picked chip.
  hereChip(here, t) {
    const on = this.here;
    return h_flex().id("chip-here").h(H.sm).px(8).gap(5).flex_none().items_center().rounded(RADIUS.control).cursor_pointer().text_size(TEXT.label)
      .bg(on ? t.selected : t.background).text_color(on ? t.foreground : t.muted)
      .hover((s) => s.bg(on ? t.selected : t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        this.here = !this.here;
        this.jumpQ = null;
        try { localStorage.setItem("here", this.here ? "1" : "0"); } catch {}
        cx.notify();
      })
      .child("This space");
  }

  // A Needs-you item of the shown space: its task's list or space (core/tasks.js inSpace), else the tab its agent is in
  // (inbox.js tabOf, as the tab bar counts it) is one of the space's.
  needHere(space, x) {
    if (x.folder && inSpace(space, { machine: x.machine ?? null, folder: x.folder, space: x.space }, spaces())) return true;
    const tab = tabOf(x);
    return Boolean(tab) && (space.tabs ?? []).some((tb) => tb.id === tab);
  }

  pickFilter(key) {
    this.filter = key;
    this.asked = null;
    try { localStorage.setItem("filter", key); } catch {}
  }

  // SF-71: a row whose checks don't start on GitHub opens the pull request's checks page, in the person's browser.
  checksButton(key, url) {
    return this.rowButton(`checks-${key}`, "Open checks", theme(), () => {
      const os = window()?.platform;
      (os === "macos" ? exec("open", [url]) : os === "windows" ? exec("cmd", ["/c", "start", "", url]) : exec("xdg-open", [url])).catch(() => {});
    });
  }

  // A stuck row's buttons: Review while its task is Ready (accepting it is still the person's call), and Open checks.
  stuckActions(key, stuck, p, t) {
    const review = stuck.ready && p ? this.acceptButton(p, t) : null;
    const checks = stuck.url ? this.checksButton(key, stuck.url) : null;
    return review && checks ? h_flex().flex_none().gap(6).child(review).child(checks) : review ?? checks;
  }

  // A row's second line (row()): Needs you and Merging, why; Working, what its agent says it's
  // doing (or a provider retry's line); Queued, what it waits for; Ready, when it got there (its
  // summary is the Accept card's, never this line's).
  statusLine(p, w = reportOf(p.task, p.section, p.live)) {
    return secondLine(p, w, p.section === "queued" ? this.queueReason(p.list, p.task) : null);
  }

  // SF-52: a working agent with no tool call for 3 minutes or more says so first ("Quiet 3 m · Writing tests")
  liveLine(p, line) {
    const quiet = p.section === "working" ? quietWords(p.task) : null;
    return quiet ? (line ? `${quiet} · ${line}` : quiet) : line;
  }

  // Archived (herdr-task's archive_pass), unless its agent works or asks again: someone wrote to
  // it, and it's back (herdr-task's next tick makes that stick).
  shelved(p) {
    if (!p.task.archived || p.task.state !== "done") return false;
    return !this.live(p.list, p.task).some((a) => a.status === "working" || a.status === "blocked");
  }

  // A task the search finds: by its id, title, status line or summary (and its pull request's
  // number), or where it is: its space, folder and machine.
  found(p, q) {
    return matches(q, refOf(p.list, p.task), p.task.title, this.statusLine(p), p.task.summary, p.task.pr?.number ? `#${p.task.pr.number}` : null,
      placeName(p.list, p.task.space), p.list.name, machineName(p.list.machine));
  }

  // A Needs-you item the search finds: its task's id and title (or the agent's name) and why, or
  // where it is: its folder or space, and machine.
  needFound(x, q) {
    const ref = x.ref ?? (x.terminal ? this.taskRef(x.terminal) : null);
    const title = x.title ?? (x.terminal ? this.taskTitle(x.terminal) ?? agentName(x.terminal) : null);
    const space = x.terminal ? agents().find((a) => a.address === x.terminal)?.space_name : null;
    return matches(q, ref, title, reasonOf(x), x.kind === "ask" ? this.asks.get(x.id)?.reason : null,
      x.name, space, machineName(x.machine ?? machineOf(x.terminal)));
  }

  // The search field, as Skepr's FilterBox: a magnifier, the box, and at its end F (its key)
  // while empty, or an X that clears it.
  searchField(t) {
    const q = this.query.value();
    return div().flex_none().px(6).pt(6)
      .child(h_flex().id("task-search").h(30).pl(9).pr(4).gap(7).items_center().rounded(8).border_1()
        .border_color(this.searching ? t.accent : t.input).bg(t.background)
        .key_context("tasks_search")
        .on_action("tasks_search_clear", (_e, cx) => { cx.stop_propagation(); this.clearSearch(cx); })
        .child(svg("mods/workspace-chrome/search.svg").size(14).flex_none().text_color(t.dim))
        .child(Input.new(this.query).flex_1().min_w(0).text_size(13).text_color(t.foreground))
        .when(Boolean(q), (el) => el.child(h_flex().id("task-search-x").size(H.sm - 2).flex_none().items_center().justify_center().rounded(RADIUS.control)
          .cursor_pointer().text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); this.query.set_value(""); cx.notify(); })
          .child(svg("mods/workspace-chrome/x.svg").size(13).flex_none())))
        .when(!q && !this.searching, (el) => el.child(searchKey(t))));
  }

  // Esc: clears the field; with nothing in it, the field goes and the keyboard goes back to the list.
  clearSearch(cx) {
    if (this.query.value()) this.query.set_value("");
    else { this.searchOpen = false; this.searching = false; this.listFocus.focus(); }
    cx.notify();
  }

  // The search field, shown and holding the keyboard (F, tasks.search, the scope menu).
  openSearch() {
    this.searchOpen = true;
    this.query.focus();
  }

  setScope(key) {
    if ((shared("tasks.scope") ?? "") !== key) setShared("tasks.scope", key);
  }

  // The goals of every project, made again only when what they come from changed (SF-73): it walks every task, archived ones
  // too, and a list's tasks never change in place (a load makes new lists).
  goalsMemo(bucket, loose, text, addon) {
    const where = [...spaces().map((s) => `${s.id}\n${s.name}`), ...this.lists.map((l) => spaceOf(l).name)].join("\n");
    const sig = [text, addon, loose ? [...loose].sort().join("\n") : null, where];
    const k = this.goalsMade;
    // After a cut-off render (SF-127): the last goals again, even when stale, rather than making them in this render too.
    if (k && this.lean()) return k.goals;
    if (k && k.lists === this.lists && k.view === this.view && k.via === this.via && k.sig.every((v, i) => v === sig[i])) return k.goals;
    const goals = goalsOf({ lists: this.lists.map((l) => ({ ...l, name: spaceOf(l).name, space: spaceOf(l).id })), view: this.view, via: this.via, bucket });
    this.goalsRuns = (this.goalsRuns ?? 0) + 1;
    this.goalsMade = { lists: this.lists, view: this.view, via: this.via, sig, goals };
    return goals;
  }

  // A task as panel-summary.js counts it, made once a render: it is asked for every task, several times over (SF-40).
  entry(p) {
    const made = this.frame ? (p.kept ? this.stillEntries() : (this.frame.entries ??= new Map())) : null;
    let e = made?.get(p);
    if (!e) made?.set(p, (e = this.makeEntry(p)));
    return e;
  }

  // The entries of the tasks nothing live changes (kept()), kept with the lists (kept()): made again only when the day or
  // what names and colours a space changed. A closed Done group then costs a render no entry at all (SF-300).
  stillEntries() {
    if (this.frame.still) return this.frame.still;
    const asRead = this.kept();
    this.isToday(1); // the day's two ends
    const sig = [this.frame.day[0], spacesSig(), JSON.stringify(this.colours())].join("\n");
    if (asRead.entrySig !== sig) { asRead.entrySig = sig; asRead.entries = new Map(); }
    return (this.frame.still = asRead.entries);
  }

  // The spaces' colours, once a render: each shared() is a copy from Herdr, and every task's entry asks.
  colours() {
    if (!this.frame) return shared("space.colors");
    return (this.frame.colours ??= shared("space.colors") ?? {});
  }

  // A list's tasks by their number, made once for a list as read.
  byNumber(list) {
    const made = (this.numbers ??= new WeakMap());
    if (!made.has(list)) made.set(list, tasksById(list));
    return made.get(list);
  }

  // Whether a time is today. The day's two ends are found once a render, not two dates made for every done task.
  isToday(at) {
    if (!at) return false;
    let day = this.frame?.day;
    if (!day) {
      const from = new Date(); from.setHours(0, 0, 0, 0);
      const to = new Date(from); to.setDate(to.getDate() + 1);
      day = [from.getTime(), to.getTime()];
      if (this.frame) this.frame.day = day;
    }
    const ms = at < 1e12 ? at * 1000 : at;
    return ms >= day[0] && ms < day[1];
  }

  makeEntry(p) {
    const { list, task } = p, m = list.machine ?? "";
    const own = spaceOf(list, task.space);
    return { id: `${m}:${refOf(list, task)}`, list: `${m}:${list.folder}`, space: task.space ?? null, folder: list.folder, name: own.name,
      colour: spaceColour(this.colours()?.[own.id]),
      state: task.state, priority: priorityOf(task.priority), holds: task.state === "running" && p.live.length > 0, held: task.held ?? null, after: task.state === "done" ? [] : afterIds(list, task, list.machine, this.byNumber(list)), slots: list.slots ?? null,
      goal: goalKey(task.goal), doneToday: task.state === "done" && this.isToday(task.done_at), answeredAt: task.answered_at ?? 0, merging: p.section === "merging", readyIn: readyIn(p),
      position: task.position ?? 0, queuedAt: task.queued_at ?? 0, startsAt: task.scheduled_for ?? 0, startedAt: task.started ?? 0, reopenedAt: task.reopened_at ?? 0,
      firstReadyAt: task.first_ready_at ?? 0, readyAt: task.ready_at ?? 0, doneAt: task.done_at ?? 0 };
  }

  // A Needs-you item as an entry: its task's, else (an agent or automation with none) where it is.
  needEntry(x, truth) {
    const task = x.terminal ? this.taskOfTerminal(x.terminal) : null;
    const at = homeOf(x, { truth, lists: this.lists,
      byTerminal: () => { const list = task && this.index().listOfTask.get(task); return list ? { list, task, live: [] } : null; },
      spaceAt: (item) => { const tab = tabOf(item); return tab ? spaces().find((s) => (s.tabs ?? []).some((tb) => tb.id === tab)) : null; } });
    if (at.p) return this.entry(at.p);
    if (at.home) return { id: x.key, space: at.space, folder: at.folder, name: placeName(at.home, at.space) };
    return { id: x.key, space: at.space, folder: at.folder, name: x.name ?? at.sp?.name ?? null };
  }

  // The header's scope menu button: "All projects" ("All spaces" with none), else the picked one.
  scopeButton(scope, entries, waits, t, goals = [], goalFilter = "") {
    const text = this.projectsText, on = addonOn("projects");
    const fold = this.loose;
    const all = buckets(entries, text, { dark: settings()?.dark !== false, on, fold });
    const count = new Map();
    for (const e of waits) { const k = bucketOf(e, text, on, fold); count.set(k, (count.get(k) ?? 0) + 1); }
    // one being merged, in checks or back at work waits on nobody
    for (const e of entries) if (e.state === "ready" && e.readyIn === "ready") { const k = bucketOf(e, text, on, fold); count.set(k, (count.get(k) ?? 0) + 1); }
    const everything = all.some((b) => b.key.startsWith("p:")) ? "All projects" : "All spaces";
    const total = [...count.values()].reduce((n, x) => n + x, 0);
    // under a project with goals: "All of <project>", then its goals with what is open in each
    const items = [{ key: "", label: everything, hint: total ? scopeHint({ running: 0 }, total) : "" }, ...all.flatMap((b) => {
      const mine = goals.filter((g) => g.bucket === b.key && g.live).sort(byGoal);
      return [{ key: b.key, label: mine.length ? `All of ${b.label}` : b.label, colour: b.colour, hint: scopeHint(b, count.get(b.key) ?? 0) },
        ...mine.map((g) => ({ key: goalScope(b.key, g.key), label: g.name, colour: colourHex(g.key, settings()?.dark !== false, "") ?? t.border,
          hint: g.open ? String(g.open) : goalWords(g), indent: true }))];
    })];
    const current = goalFilter ? goalScope(scope, goalFilter) : scope;
    const label = goals.find((g) => goalScope(g.bucket, g.key) === current)?.name ?? all.find((b) => b.key === scope)?.label ?? everything;
    this.scopeLabel = label;
    return h_flex().id("task-scope").h(H.sm).min_w(0).max_w(200).pl(8).pr(6).gap(4).items_center().rounded(RADIUS.control).cursor_pointer()
      .text_size(TEXT.label).text_color(scope ? t.foreground : t.muted).when(Boolean(scope), (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(() => openOverlay({ mod: "tasks-menu", kind: "popup", at: "pointer", width: 272, height: Math.min(640, 8 + items.length * 32 + 4 + 2 * 32),
        props: { menu: "scope", items, current } }))
      .child(div().min_w(0).truncate().child(label))
      .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none().text_color(t.dim));
  }

  // The header's Plan button (SF-57): how many To do tasks this scope holds, in the plan or not (SF-59: they show there,
  // not in the list), counted from the entries draw() has. Lit while the Plan dialog is open (shared "plan.shown", its
  // overlay id, written by mods/plan). A click then only closes it: to Herdr a click here is a click beside the dialog,
  // so the dialog may be gone already on the press or before the click, and that click must not open it again. Narrow, the word goes first, then the number; the
  // scope button keeps its label. Widths are estimated as filterRow's: about 7px a character at 12px. "Plan · P" is its
  // accessibility label: the window shows no hover tooltips (SHEP-25).
  planUp() {
    return Boolean(shared("plan.shown")) || Date.now() - (shared("plan.closed")?.at ?? 0) < 300;
  }

  planButton(scoped, t) {
    const n = scoped.filter((e) => e.state === "todo").length;
    const open = Boolean(shared("plan.shown"));
    const em = (s) => s.length * 7;
    // what's left after the header's padding, border, "Tasks", ⋯, the two view buttons and gaps (188), and the whole scope
    // button (SF-87)
    const room = (this.width ?? 360) - 188 - Math.min(200, 30 + em(this.scopeLabel));
    const num = n > 0 ? 4 + em(String(n)) : 0;
    const word = room >= 30 + 4 + em("Plan") + num; // 8 + the 14 icon + 8 = 30
    const count = n > 0 && (word || room >= 30 + num);
    return h_flex().id("task-plan").h(H.sm).flex_none().px(word || count ? 8 : 5).gap(4).items_center().justify_center().rounded(RADIUS.control).cursor_pointer()
      .accessibility_label("Plan · P").text_size(TEXT.label).text_color(open ? t.foreground : t.muted).when(open, (el) => el.bg(t.selected))
      .hover((s) => s.bg(open ? t.selected : t.hover).text_color(t.foreground))
      .on_mouse_down("left", () => { this.planPress = this.planUp(); })
      .on_click((_e, cx) => {
        const up = this.planPress ?? this.planUp();
        this.planPress = null;
        const at = shared("plan.shown");
        if (at) { setShared("plan.shown", null); closeOverlay(at); } else if (!up) openPlan();
        cx.notify();
      })
      .child(svg("mods/tasks/plan.svg").size(14).flex_none())
      .when(word, (el) => el.child("Plan"))
      .when(count, (el) => el.child(div().text_color(t.dim).child(String(n))));
  }

  groupMenu(current) {
    // a 28 heading, then 32 rows (ui.js menuRow)
    openOverlay({ mod: "tasks-menu", kind: "popup", at: "pointer", width: 200, height: 8 + 28 + 3 * 32 + 4 + 3 * 32, props: { menu: "group", current } });
  }

  // At the very bottom of the list, once it has archived tasks: "Archived", how many, and a
  // chevron; it opens them (Skepr's ArchivedLink). A button that opens a view, not a task.
  archivedLink(n, t) {
    return div().flex_none().pt(6).border_t(1).border_color(t.border)
      .child(h_flex().id("task-archived").h(32).px(8).gap(10).items_center().rounded(RADIUS.card).cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.archivedOpen = true; cx.notify(); })
        .child(h_flex().w(14).h(14).flex_none().items_center().justify_center()
          .child(svg("mods/workspace-chrome/archive.svg").size(14).flex_none().text_color(t.dim)))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child("Archived"))
        .child(div().flex_none().text_size(TEXT.label).text_color(t.dim).child(String(n)))
        .child(svg("mods/workspace-chrome/chevron-right.svg").size(12).flex_none().text_color(t.dim)));
  }

  // What Insights picked: the tasks of its refs, in its order, among every list's.
  picksOf(placed) {
    const byRef = new Map(placed.map((p) => [`${p.list.machine ?? ""}:${p.list.folder}:${refOf(p.list, p.task)}`, p]));
    return this.pick.refs.map((r) => byRef.get(`${r.machine ?? ""}:${r.folder}:${r.ref}`)).filter(Boolean);
  }

  // Everything that would narrow or widen the list: a change to any leaves what Insights picked.
  pickState() {
    return [shared("tasks.scope") ?? "", this.filter, this.query.value(), this.archivedOpen, this.searchOpen, this.here].join("\n");
  }

  pickView(ps, t) {
    const all = this.pick.refs.length;
    const note = (text) => div().px(8).py(8).text_size(TEXT.label).text_color(t.dim).child(text);
    return v_flex().id("task-picked").flex_none().gap(1)
      .child(h_flex().h(30).pl(2).pr(8).gap(6).items_center().text_size(TEXT.label)
        .child(h_flex().id("task-picked-back").size(H.sm).flex_none().items_center().justify_center().rounded(RADIUS.control).cursor_pointer()
          .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).accessibility_label("Show all tasks")
          .on_click((_e, cx) => { this.pick = null; cx.notify(); })
          .child(svg("mods/workspace-chrome/x.svg").size(13).flex_none()))
        .child(div().flex_1().min_w(0).truncate().font_medium().text_color(t.dim).child(`From Insights · ${this.pick.label}`))
        .child(div().flex_none().text_color(t.dim).child(ps.length < all ? `${ps.length} of ${all}` : String(ps.length))))
      .children(this.part("picked", ps, (p) => this.row(p, t), t))
      .when(ps.length < all, (el) => el.child(note(`${all - ps.length} of them ${all - ps.length === 1 ? "isn't" : "aren't"} in this panel: deleted, or on a machine that isn't connected.`)));
  }

  // The Archived view: back to the tasks, its heading and count, then the archived tasks, the
  // latest archived first (the search narrows them too).
  archivedView(ps, q, t) {
    const note = (text) => div().px(8).py(8).text_size(TEXT.label).text_color(t.dim).child(text);
    return v_flex().flex_none().gap(1)
      .child(h_flex().h(30).pl(2).pr(8).gap(6).items_center().text_size(TEXT.label)
        .child(h_flex().id("task-archived-back").size(H.sm).flex_none().items_center().justify_center().rounded(RADIUS.control).cursor_pointer()
          .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { this.archivedOpen = false; cx.notify(); })
          .child(svg("mods/workspace-chrome/chevron-left.svg").size(14).flex_none()))
        .child(div().flex_1().min_w(0).truncate().font_medium().text_color(t.dim).child("Archived"))
        .child(div().flex_none().text_color(t.dim).child(ps.length ? String(ps.length) : "")))
      .children(this.part("archive-view", ps, (p) => this.row(p, t), t))
      .when(!ps.length, (el) => el.child(note(q ? `No archived tasks match “${q}”.` : "No archived tasks. Done tasks come here on their own.")))
      .child(note("Archived tasks keep their chat and summary. Search finds them too."));
  }

  // The list's line when it shows nothing at all: how tasks come, unless there are some (all
  // archived, say).
  emptyLine() {
    return this.lists.some((l) => l.tasks.length) ? "Nothing to do." : "No tasks on any machine. Ask an Assistant to plan some.";
  }

  // Folded headings ("<group key>"), remembered.
  shut(key) { return this.shutKeys.has(key); }
  fold(key, shut) {
    if (shut) this.shutKeys.add(key); else this.shutKeys.delete(key);
    try { localStorage.setItem("shut", JSON.stringify([...this.shutKeys])); } catch {}
  }

  // A group: a heading that folds it (a chevron, its label and count; no icon: icons go on rows
  // only), then its rows. Done rows past the newest few wait behind "Show N more".
  // open (searching): every row shows, folded or not, and the heading is just a heading.
  // note: quiet after the label (by space, the machine when two machines have a space of that
  // name). top: For you's heading, a step above the others (its label brighter and larger: the
  // list's first thing to read). onFold: what a click on the heading does instead of folding it
  // (For you's opened Done goes back to its count).
  group(key, label, items, t, { done = 0, open = false, note = null, top = false, count = items.length, onFold = null, plain = false, draw = (p) => this.row(p, t), of } = {}) {
    const shut = !open && !onFold && this.shut(key);
    const all = open || this.allDone.has(key);
    const hidden = !all && done > DONE_SHOWN ? done - DONE_SHOWN : 0;
    // a folded group makes no rows
    const rows = [];
    let more = null;
    if (!shut) {
      const base = hidden ? items.slice(0, items.length - hidden) : items;
      const { shown, cut } = this.slice(key, base, of);
      rows.push(...shown.map(draw));
      more = this.moreLine(key, t, { cut, hidden, less: (this.extra.has(key) && base.length > PAGE) || (!open && all && done > DONE_SHOWN) });
    }
    return v_flex().flex_none().gap(1)
      // a step of room over each group, so groups read as sections (as the web's)
      .pt(6)
      // As Skepr's: the whole heading is the button; the chevron in the rows' icon column
      // (brighter on hover), the label small, its count right by it ("Ready 2"), not across the panel.
      .child(h_flex().id(`head-${key}`).h(28).px(8).gap(12).items_center().rounded(RADIUS.card).text_size(TEXT.label)
        .when(!open, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
          .on_hover((on, cx) => { this.hoverHead = on ? key : this.hoverHead === key ? null : this.hoverHead; cx.notify(); })
          .on_click((_e, cx) => { if (onFold) onFold(); else this.fold(key, !shut); cx.notify(); }))
        .child(h_flex().w(14).h(14).flex_none().items_center().justify_center()
          .child(svg(`mods/workspace-chrome/chevron-${shut ? "right" : "down"}.svg`).size(12).flex_none()
            .text_color(this.hoverHead === key ? t.foreground : t.dim)))
        .child(h_flex().id(`head-${key}-label`).flex_1().min_w(0).gap(6).items_center()
          .child(div().min_w(0).truncate().when(top, (el) => el.text_size(TEXT.body).font_semibold().text_color(t.foreground))
            .when(!top, (el) => el.font_medium().text_color(t.muted)).child(label))
          .when(Boolean(note), (el) => el.child(div().flex_none().text_color(t.dim).child(plain ? note : `· ${note}`)))
          .when(Boolean(count), (el) => el.child(div().flex_none().text_color(t.dim).child(String(count))))))
      .when(!shut, (el) => el.children(rows).when(Boolean(more), (el) => el.child(more)));
  }

  // The work under the summary's dim line, by the summary's buckets (SF-47). A heading shows only where it tells rows
  // apart: a bucket's (its summary line's words) when there are two or more, and inside one a space's when its rows come
  // from two or more (the machine after it only when two machines have a space of that name). Searching, there is no
  // summary and the rows say nothing of where they are: the bucket's heading shows even alone.
  restWork(all, work, lists, bucket, sorted, searching, t) {
    const by = new Map(), machines = new Map(); // bucket -> space (by its id, else folder) -> { list, ps }; a space's name -> its machines
    const at = new Map(lists.map((l, i) => [l, i]));
    for (const p of [...work].sort((a, b) => at.get(a.list) - at.get(b.list))) {
      const key = bucket(this.entry(p)), name = placeName(p.list, p.task.space), space = `${p.list.machine ?? ""}:${spaceOf(p.list, p.task.space).id ?? p.list.folder}`;
      if (!by.has(key)) by.set(key, new Map());
      if (!by.get(key).has(space)) by.get(key).set(space, { list: p.list, of: p.task.space, name, ps: [] });
      by.get(key).get(space).ps.push(p);
      if (!machines.has(name)) machines.set(name, new Set());
      machines.get(name).add(p.list.machine ?? null);
    }
    const shown = all.filter((b) => by.has(b.key));
    return shown.map((b) => {
      const spaces = [...by.get(b.key).values()];
      const rows = (s) => this.part(`rest-${b.key}-${s.list.machine ?? ""}:${s.list.folder}:${s.of ?? ""}`, sorted(s.ps), (p) => this.row(p, t, true), t);
      const inside = () => (spaces.length < 2 ? rows(spaces[0])
        : spaces.map((s) => this.spaceGroup(s.list, rows(s), t, machines.get(s.name).size > 1 ? machineName(s.list.machine) : null, s.of, s.ps.length)));
      if (shown.length < 2 && !searching) return v_flex().flex_none().gap(1).pt(6).children(inside());
      return this.bucketGroup(b, spaces.reduce((n, s) => n + s.ps.length, 0), spaceOf(spaces[0].list, spaces[0].of), inside, t);
    });
  }

  // A bucket's heading over its work: its colour (a space's emoji or #), its name and count; a click opens its view, as
  // its summary line does.
  bucketGroup(b, count, sp, inside, t) {
    const icon = b.key.startsWith("s:") ? shared("spaces-chat")?.icons?.[sp.id] ?? "#" : null;
    return v_flex().flex_none().gap(1).pt(6)
      .child(h_flex().id(`head-bucket-${b.key}`).h(28).px(8).gap(12).items_center().rounded(RADIUS.card).text_size(TEXT.label)
        .cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.setScope(b.key); cx.notify(); })
        .child(h_flex().w(14).h(14).flex_none().items_center().justify_center()
          .when(Boolean(b.colour), (el) => el.child(div().size(10).rounded(2).bg(b.colour)))
          .when(!b.colour && Boolean(icon), (el) => el.child(div().text_size(icon === "#" ? TEXT.label : 12).text_color(t.dim).child(icon))))
        .child(h_flex().flex_1().min_w(0).gap(6).items_center()
          .child(div().min_w(0).truncate().font_semibold().text_color(t.foreground).child(b.label))
          .child(div().flex_none().text_color(t.dim).child(String(count)))))
      .children(inside());
  }

  // For you: a space's name over its other work (Skepr's SpaceHeading): its emoji (else #) where
  // the rows' dots are, its name, its machine quieter (note), its count. A click opens the space
  // (its chat); a list no space works in is just its name.
  spaceGroup(list, rows, t, note, space, count) {
    const sp = spaceOf(list, space);
    const icon = shared("spaces-chat")?.icons?.[sp.id] ?? null;
    const key = `space-${list.machine ?? ""}:${list.folder}:${sp.id ?? ""}`;
    return v_flex().flex_none().gap(1).pt(6)
      .child(h_flex().id(`head-${key}`).h(28).px(8).gap(12).items_center().rounded(RADIUS.card).text_size(TEXT.label)
        .when(Boolean(sp.id), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click(() => run("space.select", { id: sp.id })))
        .child(h_flex().w(14).h(14).flex_none().items_center().justify_center()
          .child(div().text_size(icon ? 12 : TEXT.label).text_color(t.dim).child(icon ?? "#")))
        .child(h_flex().flex_1().min_w(0).gap(6).items_center()
          .child(div().min_w(0).truncate().font_medium().text_color(t.muted).child(sp.name))
          .when(Boolean(note), (el) => el.child(div().flex_none().text_color(t.dim).child(`· ${note}`)))
          .child(div().flex_none().text_color(t.dim).child(String(count)))))
      .children(rows);
  }

  // The quiet label of a section inside Waits on you: "Answer 3".
  sectionHead(id, label, n, t) {
    return h_flex().id(`section-${id}`).flex_none().mt(2).h(24).px(8).gap(12).items_center().text_size(TEXT.label)
      .child(h_flex().w(14).h(14).flex_none())
      .child(div().font_medium().text_color(t.dim).child(`${label} ${n}`));
  }

  // ---- Tasks v5 (SF-87): two views, Waits on you pinned, the projects' rings --------------------------------------------

  // The view shown: a picked project is always the list; else the shared choice, the overview at first.
  viewOf(scope) { return scope || shared(VIEW) === "list" ? "list" : "overview"; }
  setView(v) { if ((shared(VIEW) ?? "overview") !== v) setShared(VIEW, v); }

  // Layers or Esc: the overview of every project, with nothing narrowing it.
  toOverview() {
    this.pick = null;
    this.foldWanted = true;
    this.setScope("");
    this.setView("overview");
    this.archivedOpen = false;
    this.searchOpen = false;
    if (this.filter !== "all") this.pickFilter("all");
    if (this.query.value()) this.query.set_value("");
    this.jumpQ = "";
  }

  // The checklist or the Next line: the list of every project's tasks (a project picked stays picked).
  toList() { this.pick = null; this.foldWanted = true; this.setView("list"); }

  // A project's overview row (or a pick that names one): its list, and the keyboard on its ring once that is drawn.
  openProject(key) {
    this.foldWanted = true;
    this.setScope(key);
    this.setView("list");
    this.focusRing(key);
  }

  // A ring picks its project; picked again, every project, still in the list. The keyboard stays on the ring.
  pickRing(key) {
    this.setScope(splitScope(shared("tasks.scope")).bucket === key ? "" : key);
    this.setView("list");
    this.focusRing(key);
  }

  focusRing(key) {
    const i = this.liveKeys.indexOf(key);
    if (i >= 0 && i < this.ringFocus.length) this.ringFocus[i].focus();
  }

  // Waits on you opened or closed for a scope; a close is remembered. Opened, its rows show from the first.
  setWaitsOpen(key, on) {
    if (on) this.waitsClosed.delete(key); else this.waitsClosed.add(key);
    try { localStorage.setItem("waitsclosed", JSON.stringify([...this.waitsClosed])); } catch {}
    if (on) this.reqScroll.scroll_to_item(0);
  }

  // The projects at work, in the summary's order (panel-summary.js buckets): those with a line's work, or something
  // waiting on the person. Each with how many of its waits are to answer (answer) and its tasks' usual prefix.
  // What waits in each counts as the pinned row does: Needs you's items and the tasks whose own state needs the person
  // (stray), "to answer" for the Answer section's kinds, "stuck" for the rest; ready tasks are the buckets' own.
  liveBuckets(entries, tally, waiting, stray, truth, bucket, text, addon, loose) {
    const answer = new Map(), stuck = new Map(), mine = new Map();
    const count = (k, kind) => { const m = sectionOf(kind) === "answer" ? answer : stuck; m.set(k, (m.get(k) ?? 0) + 1); };
    for (const x of waiting) count(bucket(this.needEntry(x, truth)), this.waitOf(x).kind);
    for (const p of stray) count(bucket(this.entry(p)), kindOfNeeds(p.needs, p.why));
    const shown = buckets(tally, text, { dark: settings()?.dark !== false, on: addon, fold: loose })
      .filter((b) => lineShows(b) || answer.get(b.key) || stuck.get(b.key));
    // the tasks' usual prefix is read from every one, only where something is at work
    if (shown.length) for (const e of entries) { const k = bucket(e); if (!mine.has(k)) mine.set(k, []); mine.get(k).push(e); }
    return shown
      .map((b) => ({ ...b, answer: answer.get(b.key) ?? 0, stuck: stuck.get(b.key) ?? 0, prefix: prefixOf(mine.get(b.key) ?? []) }));
  }

  // A project's ring: the dim track (dashed while its slots are not known), and the arc of slots taken from twelve
  // o'clock. Pictures (mods/tasks/ring/), as dot.js's pies: one per 5%.
  // The amber of work (ui.js workAmber) while anything runs in it, full or not (a full one is closed);
  // nothing running, grey. With its slots not known, the dashed ring itself says which.
  // While the views change, the fold's own rings stand for it.
  ringEl(b, size, t) {
    return div().relative().size(size).flex_none().when(Boolean(this.motion), (el) => el.opacity(0)).children(this.ringLayers(ringOf(b), t));
  }

  ringLayers(r, t) {
    const layer = (path, colour) => svg(path).absolute().top(0).left(0).size_full().text_color(colour);
    return [layer(`mods/tasks/ring/${r.tone === "unknown" ? "unknown" : "track"}.svg`, r.tone !== "unknown" ? t.border : r.taken ? workAmber() : t.dim),
      ...(r.step > 0 ? [layer(`mods/tasks/ring/${r.step}.svg`, workAmber())] : [])];
  }

  // A ring's accessible name (no hover tooltip, SHEP-25; picked, the header says its name): the project's full name, its slots and its queue.
  ringName(b) {
    const r = ringOf(b);
    const load = r.total ? `${r.taken} of ${r.total} ${r.total === 1 ? "slot" : "slots"} taken` : `${r.taken} running, slots not set`;
    const queue = b.full ? `full, ${b.waiting} waiting for a slot` : b.next ? `${b.next} next` : "";
    return [b.label, load, queue].filter(Boolean).join(", ");
  }

  // The header (SF-87): "Tasks", the project menu, then Plan, ⋯ (Group by, New task, Plan) and the two view buttons.
  header(scope, entries, waits, scoped, t, goals, goalFilter, by, view) {
    return h_flex().id("task-head").h(53).flex_none().pl(16).pr(8).gap(6).items_center().border_b(1).border_color(t.border)
      .child(div().flex_none().text_size(TEXT.title).font_semibold().child("Tasks"))
      .child(this.scopeButton(scope, entries, waits, t, goals, goalFilter))
      .child(div().flex_1())
      .child(this.planButton(scoped, t))
      .child(h_flex().id("task-more").size(H.sm).flex_none().items_center().justify_center().rounded(RADIUS.control).cursor_pointer().text_color(t.muted)
        .accessibility_label("More")
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        // Its menu (mods/tasks-menu): a 28 heading, then 32 rows (ui.js menuRow).
        .on_click(() => this.groupMenu(by))
        .child(svg("mods/tasks/more.svg").size(14).flex_none()))
      .child(this.viewSwitch(view, t));
  }

  // Two buttons, one view each: layers the projects' overview, the checklist the task list. The shown one sits on a quiet
  // filled background and says it is the selected one.
  viewSwitch(view, t) {
    const button = (v, icon, label) => {
      const on = view === v;
      return h_flex().id(`task-view-${v}`).size(28).flex_none().items_center().justify_center().rounded(RADIUS.control).cursor_pointer()
        .track_focus(this.viewFocus[v]).role("radio_button").aria_selected(on).accessibility_label(label)
        .text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected))
        .hover((s) => s.bg(on ? t.selected : t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { if (v === "overview") this.toOverview(); else this.toList(); this.viewFocus[v].focus(); cx.notify(); })
        .child(svg(`mods/tasks/v5/${icon}.svg`).size(19).flex_none());
    };
    return h_flex().id("task-views").flex_none().p(2).gap(2).rounded(RADIUS.control + 2).border_1().border_color(t.border)
      .accessibility_label("View")
      .child(button("overview", "projects", "Projects overview"))
      .child(button("list", "tasks", "Task list"));
  }

  // Waits on you (SF-87): one line under the header, always there and always 46 tall, so nothing under it moves. With
  // something waiting: a red count for questions and errors, a green one for ready work (SF-185), how long the oldest has waited (it gives way first when narrow) and a
  // chevron that opens or closes its rows right under it. Nothing: the muted check and 0, nothing to open.
  waitsBar(items, key, open, t, lastAt) {
    const n = items.length;
    const ready = items.filter((x) => x.kind === "ready").length;
    const counts = [n - ready && `${n - ready} to answer`, ready && `${ready} ready`].filter(Boolean).join(", ");
    // what's left for the age after the insets (8 + 8 each side), the mark, the label, the count, the chevron and gaps
    const room = (this.width ?? 360) - 2 - 32 - 16 - 8 * 4 - 12 * 8 - String(n).length * 8 - 14;
    const quiet = !n && lastAt > 0 ? `last answer ${waited(Date.now() - lastAt)} ago` : "";
    const age = n ? waitsAge(items.map((x) => x.since), room) : quiet.length * 7 <= room ? quiet : "";
    return div().id("task-waits-band").flex_none().px(8)
      .child(h_flex().id("task-waits").h(46).px(8).gap(8).items_center().border_b(1).border_color(t.border)
        .accessibility_label(n ? `Waits on you: ${counts}${age ? `, ${age}` : ""}` : "Nothing waits on you")
        .when(open, (el) => el.bg(t.hover))
        .when(n > 0, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { this.setWaitsOpen(key, !open); cx.notify(); }))
        .when(!n, (el) => el.child(svg("mods/tasks/v5/check.svg").size(16).flex_none().text_color(t.dim)))
        .child(div().flex_none().whitespace_nowrap().text_size(TEXT.body).font_semibold().text_color(n ? t.foreground : t.muted).child("Waits on you"))
        .child(n ? countBadge(n - ready, ready, { red: waitColour("red"), green: waitColour("green"), whole: true })
          : div().flex_none().text_size(13).text_color(t.muted).child("0"))
        .when(Boolean(age), (el) => el.child(div().min_w(0).truncate().text_size(13).text_color(t.muted).child(`· ${age}`)))
        .child(div().flex_1())
        .when(n > 0, (el) => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(14).flex_none().text_color(t.dim))));
  }

  // The list's strip (SF-87): a small ring and a short name per project at work, in the overview's order, fixed under Waits
  // on you. A ring picks its project (the header's menu says so too); picked again, every project. More than fit scroll
  // sideways inside the strip, never the panel.
  strip(live, picked, sizes, t) {
    const labels = shortLabels(live.map((b) => ({ key: b.key, label: b.label, prefix: b.prefix })), sizes.short);
    const { scrolls, cells } = stripCells((this.width ?? 360) - 2, sizes.strip, live.map((b) => labels.get(b.key)));
    return h_flex().id("task-strip").h(50).flex_none().mx(8).pt(4).gap(2).items_center().border_b(1).border_color(t.border)
      .when(scrolls, (el) => el.overflow_x_scroll().track_scroll(this.stripScroll))
      .when(!live.length, (el) => el.px(8).text_size(TEXT.label).text_color(t.dim).child("No project at work"))
      .children(live.map((b, i) => {
        const on = picked === b.key, name = this.ringName(b);
        return h_flex().id(`ring-${b.key}`).h(36).w(cells[i].w).flex_none().pl(cells[i].pad).pr(4).gap(6).items_center().rounded(RADIUS.card).cursor_pointer()
          .when(i < this.ringFocus.length, (el) => el.track_focus(this.ringFocus[i]))
          .role("radio_button").aria_selected(on).accessibility_label(name)
          .when(on, (el) => el.bg(t.selected))
          .hover((s) => s.bg(on ? t.selected : t.hover))
          .on_click((_e, cx) => { this.pickRing(b.key); cx.notify(); })
          .child(this.ringEl(b, sizes.strip, t))
          .child(div().min_w(0).max_w(120).truncate().text_size(13).text_color(on ? t.foreground : t.muted).when(on, (el) => el.font_medium())
            .child(labels.get(b.key)));
      }));
  }

  // The overview (SF-87): a row per project at work, then one Next line that opens the list. Nothing else.
  overview(live, entries, sizes, t, note) {
    const out = [];
    if (live.length) out.push(v_flex().id("task-projects").flex_none().gap(1).children(live.map((b) => this.projectLine(b, sizes.row, t))));
    else if (this.ready) out.push(note(entries.some((e) => e.state === "todo") ? NOTHING_NOW : this.emptyLine()));
    if (this.ready) out.push(this.nextLineEl(entries, t));
    return out;
  }

  // A project's row: its ring, its name over what is going on in it, its slots taken of its slots, a chevron; a click opens
  // its list. A long name gives way; the slots and the chevron never do.
  projectLine(b, size, t) {
    const slots = rowSlots(b), words = rowWords(b, { answer: b.answer, stuck: b.stuck, nextAt: b.soonest ? day(b.soonest) : "" });
    // What waits on the person in its colour (ready green, the rest red), a full project's queue grey
    const tone = (w) => (w.tone === "accent" ? waitColour(w.text.endsWith("to review") ? "green" : "red") : w.tone === "red" ? waitColour("red") : t.muted);
    return h_flex().id(`line-${b.key}`).h(59).px(8).gap(12).items_center().rounded(RADIUS.card).cursor_pointer()
      .accessibility_label(this.ringName(b))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.openProject(b.key); cx.notify(); })
      .on_hover((over, cx) => { this.hoveredLine = over ? b.key : this.hoveredLine === b.key ? null : this.hoveredLine; cx.notify(); })
      .child(this.ringEl(b, size, t))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().min_w(0).truncate().text_size(TEXT.body).font_semibold().text_color(t.foreground).child(b.label))
        .when(words.length > 0, (el) => el.child(h_flex().min_w(0).gap(4).overflow_hidden().text_size(TEXT.label)
          // the second part gives way first
          .children(words.flatMap((w, j) => [...(j ? [div().flex_none().text_color(t.dim).child("·")] : []),
            div().min_w(0).truncate().flex_shrink(j ? 1000 : 1).text_color(tone(w)).child(w.text)])))))
      .child(h_flex().flex_none().gap(4).items_center().text_size(13)
        .child(div().font_semibold().text_color(t.foreground).child(slots.count))
        .child(div().text_color(t.muted).child(slots.word)))
      // the chevron's place, 20 wide: under the pointer it is a "+" that adds a task here (SF-67), so nothing moves
      .child(this.hoveredLine === b.key ? this.addButton(`line-add-${b.key}`, () => this.newTask({ key: b.key, ...this.folderOfLine(b.key) }), t)
        : h_flex().size(20).flex_none().items_center().justify_center().child(svg("mods/tasks/v5/chevron-right.svg").size(14).flex_none().text_color(t.dim)));
  }

  // "Next 3 · 1 blocked · 4 done today": the list of every project.
  nextLineEl(entries, t) {
    const [first, ...rest] = overviewNext(entries).split(" · ");
    return h_flex().id("task-next-line").flex_none().mt(6).h(48).px(8).gap(8).items_center().rounded(RADIUS.card).cursor_pointer()
      .border_t(1).border_color(t.border).hover((s) => s.bg(t.hover))
      .accessibility_label(`Task list: ${overviewNext(entries)}`)
      .on_click((_e, cx) => { this.toList(); this.viewFocus.list.focus(); cx.notify(); })
      .child(div().flex_none().text_size(TEXT.body).font_semibold().text_color(t.foreground).child(first))
      .when(rest.length > 0, (el) => el.child(div().min_w(0).truncate().text_size(13).text_color(t.muted).child(`· ${rest.join(" · ")}`)))
      .child(div().flex_1())
      .child(svg("mods/tasks/v5/chevron-right.svg").size(14).flex_none().text_color(t.dim));
  }

  // The task list grouped For you (SF-87; SF-40's project view for every project): Pinned, Working with each task's time,
  // Next in the order it will start (a held one under what holds it), Done today folded, then Automations and Archived.
  // What waits on the person is the pinned row's, never here too. With every project shown, rows say their project.
  listView({ entries, scoped, everywhere, shelved, needList, ready, truth, scope, goal = null, pinned, sorted, autos, autoDraw, autoOf, live, waitsShown }, t, cx, note) {
    const byId = new Map(everywhere.map((p) => [this.entry(p).id, p]));
    // only what the usual time reads of the archived Done ones, not an entry each (SF-73)
    const usual = this.usualOf(scoped, shelved);
    const waiting = new Set([...needList.map((n) => (n.x ? this.needEntry(n.x, truth).id : this.entry(n.p).id)), ...ready.map((p) => this.entry(p).id)]);
    const pinIds = new Set(pinned.map((p) => this.entry(p).id));
    const mine = scoped.filter((e) => !pinIds.has(e.id));
    const labels = new Map(live.map((b) => [b.key, b.label]));
    const where = scope ? () => null : (p) => labels.get(this.lastBucket(this.entry(p))) ?? null;
    const out = [];
    // a goal picked (SF-62): its name and how far it is, where SF-40's project header said them
    if (goal) out.push(h_flex().id("task-goal-line").flex_none().h(28).px(8).gap(12).items_center().text_size(TEXT.label)
      .child(h_flex().w(14).h(14).flex_none())
      .child(div().flex_1().min_w(0).truncate().font_medium().text_color(t.foreground).child(goal.name))
      .child(div().flex_none().text_color(t.dim).child(goalWords(goal))));
    if (pinned.length) out.push(this.group("pinned", "Pinned", sorted(pinned), t, {}));
    const run = working(mine, waiting).map((e) => [e, byId.get(e.id)]).filter(([, p]) => p);
    if (run.length) out.push(this.projectPart("working", "Working", String(run.length), run.map(([e, p]) => this.runningRow(p, e, usual, t, where(p))), t));
    const queue = queueRows(mine, waiting);
    const queued = queue.filter((r) => byId.has(r.entry.id));
    const next = this.part("next", queued, (r) => { const p = byId.get(r.entry.id); return this.queuedRow(p, r, queueWords(r, queue, entries, waiting, usual), t, where(p)); },
      t, (r) => byId.get(r.entry.id));
    const blocked = queue.filter((r) => r.kind === "blocked").length;
    if (next.length) out.push(this.projectPart("next", "Next", [`${queue.length - blocked} in order`, blocked ? `${blocked} blocked` : ""].filter(Boolean).join(" · "), next, t));
    const done = doneToday(mine).map((e) => byId.get(e.id)).filter(Boolean);
    if (done.length) {
      const key = `project-done:${scope}`, open = this.shut(key);
      out.push(v_flex().id("task-project-done").flex_none().gap(1).mt(6).pt(6).border_t(1).border_color(t.border)
        .child(h_flex().id("task-project-done-line").h(32).px(8).gap(12).items_center().rounded(RADIUS.card).cursor_pointer()
          .text_size(TEXT.label).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { this.fold(key, !open); cx.notify(); })
          .child(h_flex().w(14).h(14).flex_none())
          .child(div().flex_1().child(`Done today ${done.length}`))
          .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim)))
        .when(open, (el) => el.children(this.part("today", done, (p) => this.row(p, t, Boolean(scope)), t))));
    }
    if (autos.length) out.push(this.group("automations", "Automations", autos, t, { draw: autoDraw, of: autoOf }));
    if (!run.length && !next.length && !done.length && !pinned.length && !waitsShown && this.ready)
      out.push(note(goal && !goal.total ? "No tasks yet" : NOTHING_NOW));
    if (shelved.length) out.push(this.archivedLink(shelved.length, t));
    // a goal that is a planner's: its page
    if (goal?.url) out.push(h_flex().flex_none().justify_center().py(4)
      .child(button("task-goal-open", openWords(goal), { onClick: (_e, cx) => cx.open_url(goal.url) })));
    return out;
  }

  // The new-task form (SF-67, mods/task-new). preset: { key, machine, folder }; none: the scope, else the space in front.
  newTask(preset = { key: this.scope }) {
    openNewTask({ preset, later: false, from: "tasks" });
  }

  // A line's or a project view's folder where the form can't tell it from the key: "No project", a fold of several.
  folderOfLine(key) {
    if (key !== "none") return {};
    const p = this.lastPlaced?.find((x) => this.lastBucket(this.entry(x)) === key);
    return p ? { machine: p.list.machine ?? null, folder: p.list.folder } : {};
  }

  addButton(id, go, t) {
    return h_flex().id(id).size(20).flex_none().items_center().justify_center().rounded(RADIUS.control).cursor_pointer().text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); go(); cx.notify(); })
      .child(svg("mods/tasks/plus.svg").size(14).flex_none());
  }

  isAdded(machine, folder, ref) {
    const a = this.added;
    return Boolean(a) && a.ref === ref && a.folder === folder && a.machine === (machine ?? null);
  }

  // Waits on you, as its rows (SF-36, SF-37): everything that needs the person and what is ready, in three sections, oldest
  // first. parts(): the sections' headings and rows; the Answer rows answer in place, so which they are is set there,
  // before any is drawn.
  waitsOnYou(needList, ready, truth, t, cx) {
    const items = [...needList.map((n, i) => ({ key: `n${i}`, kind: n.kind, since: n.since, unblocks: this.unblocked.get(n.x ? this.needEntry(n.x, truth).id : this.entry(n.p).id) ?? 0, n })),
      ...ready.map((p) => ({ key: `r${refOf(p.list, p.task)}`, kind: "ready", since: p.task.ready_at ?? 0, unblocks: this.unblocked.get(this.entry(p).id) ?? 0, p, draw: () => this.row(p, t) }))];
    const parts = () => {
      const sections = inSections(items);
      this.answerable = sections.filter((s) => s.id === "answer").flatMap((s) => s.items.map((x) => x.n && this.answerSpec(x.n)).filter(Boolean));
      this.restoreOpen(cx);
      this.pruneOpen(cx);
      const keys = sections.flatMap((s) => [null, ...s.items.map((x) => (x.n ? this.answerSpec(x.n)?.key ?? null : null))]);
      this.openPart = this.openKey ? keys.indexOf(this.openKey) : -1;
      this.seeAsk();
      return sections.flatMap((s) => [this.sectionHead(s.id, s.label, s.items.length, t),
        ...s.items.map((x) => (x.n ? this.waitRow(x.n, t) : x.draw()))]);
    };
    return { items, parts };
  }

  // A heading in the project view, "Working 3" or "Next in order", over its rows.
  projectPart(id, label, note, rows, t) {
    return v_flex().id(`project-${id}`).flex_none().gap(1).pt(6)
      .child(h_flex().h(28).px(8).gap(12).items_center()
        .child(h_flex().w(14).h(14).flex_none())
        .child(h_flex().flex_1().min_w(0).gap(6).items_center()
          .child(div().font_semibold().text_color(t.foreground).child(label))
          .child(div().text_size(TEXT.label).text_color(t.dim).child(note))))
      .children(rows);
  }

  // A running task: its time at the row's end, with the usual time once it runs much longer.
  // Its second line and the time left under its pie, as any task row's (SF-94).
  runningRow(p, e, usual, t, where = null) {
    const time = workingTime(e, usual);
    const w = reportOf(p.task, p.section, p.live);
    return this.projectRow(p, t, { id: "run", glyph: this.glyph(p, w), sub: this.liveLine(p, this.statusLine(p, w)), left: leftOf(p, w), meta: time.text || null, metaColor: time.late ? t.muted : null, where });
  }

  // A queued task: the same mark as in every other list (SF-208; blocked while another task holds it, a calendar with its time
  // when scheduled), and what holds it or when it starts.
  queuedRow(p, r, words, t, where = null) {
    const scheduled = r.kind === "scheduled";
    const glyph = r.kind === "blocked" ? statusIcon("blocked", r.urgent ? waitColour("red") : t.dim)
      : taskDot(scheduled ? "scheduled" : "queued");
    const when = scheduled && r.entry.startsAt ? day(r.entry.startsAt) : "";
    // at the end what it waits for in a word (SF-87): queued, blocked, or its start time
    const meta = r.kind === "blocked" ? "Blocked" : scheduled ? null : "Queued";
    return this.projectRow(p, t, { id: "next", glyph, note: [when, words].filter(Boolean).join(" · ") || null,
      noteColor: r.urgent ? waitColour("red") : null, meta, metaColor: r.kind === "blocked" ? t.muted : null, where });
  }

  // A row of the project view: as any row (a click opens the task, a right click its menu), its second line the id and a
  // short note, or a working one's status line.
  projectRow(p, t, { id, glyph, sub = null, left = null, meta = null, metaColor = null, note = null, noteColor = null, where = null }) {
    const { list, task, section } = p;
    const key = taskKey(list, task);
    return this.line(`${id}-${key}`, { go: this.target(p), glyph, ref: refOf(list, task), title: task.title, sub, left, meta, metaColor, note, noteColor, where, priority: priorityOf(task.priority),
      pin: { key, on: this.pins().has(key), status: section, machine: list.machine ?? null, folder: list.folder, ref: refOf(list, task),
        sub: section === "scheduled" ? startsAt(task.scheduled_for) : null } }, t);
  }

  // A row's status mark: the design kit's (v5/, SF-102) where it has one, else Skepr's task dot (dot.js). A Working
  // row with a % done keeps dot.js's pie, which shows it; the kit's working mark is for one with none.
  glyph(p, w) {
    if (p.section === "needs") return needDot();
    if (p.section === "ready") return waitDot("green");
    if (p.section === "done") return statusIcon("check", theme().dim);
    if (p.section === "working" && !Number.isFinite(w?.done)) return statusIcon("working", workAmber());
    return taskDot(p.section, { pct: w?.done });
  }

  // An automation (herdr-task auto), by its name (no id), and on the right when it runs next
  // ("Didn't start" in red). A click opens its last task.
  autoRow(list, a, placed, t, bare = false) {
    const last = list.tasks.find((x) => `${list.prefix}-${x.id}` === a.last_task);
    const p = last && (placed.find((q) => q.task === last) ?? this.place(list, last));
    const go = p ? this.target(p) : null;
    const err = a.last_error?.message;
    // Why it won't run as planned goes on the second line, as every reason does; when it runs next stays on the right.
    // One set off by another folder's task events (--from) says by what and where, unless something is wrong.
    const src = a.from?.folder ? { machine: a.from.machine ?? list.machine ?? null, folder: a.from.folder } : null;
    const from = src ? fromLine(a.on, `${machineName(src.machine)} · ${spaceOf(src).name ?? String(src.folder).split("/").filter(Boolean).pop()}`) : null;
    // A --from source down for a while says so in its own words ("Can't reach vm-b since 23:03").
    const sub = err ? (a.last_error.kind === "from" ? err : "Didn't start") : a.paused ? "Paused" : from;
    const when = !err && !a.paused && a.next_run ? day(a.next_run) : null;
    // Where it is: its machine (with more than one) and space whatever the grouping, as the Automations group sits
    // under no machine or space heading.
    const where = bare ? null : autoWhere(machineName(list.machine), placeName(list, a.space), this.multi);
    return this.line(`auto-${list.machine ?? ""}:${list.folder}#${a.id}`, {
      go, glyph: svg("mods/tasks/repeat.svg").size(14).flex_none().text_color(err ? waitColour("red") : t.dim),
      ref: null, title: a.title, dim: a.paused, sub, meta: when, where,
    }, t);
  }

  // A "Needs you" item: which task (or agent) on its first line, and on the second why, in at
  // most 40 characters (inbox.js reasonOf: a standard reason or its own question, cut to fit).
  needRow(x, t, opt = null) {
    // Where it is: a task's folder, an agent's space (and its machine, when not this computer).
    const at = this.whereOf(x.machine ?? machineOf(x.terminal), x.name ?? (x.terminal ? agents().find((a) => a.address === x.terminal)?.space_name : null), true);
    // How long it has waited and what kind (SF-36), at the row's end.
    const w = this.waitOf(x);
    const priority = priorityOf((x.ref && x.folder ? this.taskOfRef(x.machine ?? null, x.folder, x.ref) : x.terminal ? this.taskOfTerminal(x.terminal) : null)?.priority);
    // Opened in place (SF-37): a click opens the card under it instead; a permission the row can show whole has its Allow.
    const allowable = opt?.spec.type === "card" ? this.allowButton(opt, t) : null;
    // Whose it is, from its agent or else its task's
    const whose = (address, ref) => this.whoRow(address ?? this.sessionOfRef(x, ref), ref);
    const go = this.goOf(x);
    const v = (glyph, title, go, ref = x.ref, sub = reasonOf(x), more = {}) => this.line(`need-${x.key}`, { glyph, ref, title, who: whose(x.terminal, ref),
      go: opt ? (cx) => this.toggleOpen(opt.key, opt.spec, cx) : go, where: at, sub: allowable ? allowable.line : sub, long: Boolean(allowable),
      warn: more.warn, detail: more.detail, action: allowable?.button ?? more.action, selected: Boolean(opt) && this.selKey === opt.key, meta: waitText(w.kind, w.since),
      unblocks: this.unblocked.get(`${x.machine ?? machineOf(x.terminal) ?? ""}:${ref}`), priority }, t);
    // An agent's item: its task's title when it works on one, else its name.
    const who = (address) => this.taskTitle(address) ?? agentName(address);
    switch (x.kind) {
      case "ask": {
        const w = this.asks.get(x.id);
        return v(needDot(), who(x.terminal), go, this.taskRef(x.terminal), w?.reason ?? reasonOf(x));
      }
      // No card holds it (its hook is gone: it was answered nowhere, or waited past the hook's time, or Codex asked in its own
      // prompt): it waits only in the agent's terminal, so the row says so and opens the terminal (SF-36 T6).
      case "blocked": return v(needDot(), who(x.terminal), go, this.taskRef(x.terminal), IN_TERMINAL,
        { action: this.terminalButton(x.key, x.terminal, t) });
      case "provider": return v(needDot(), who(x.terminal), go, this.taskRef(x.terminal));
      // A task's own item: the task opens, as its row anywhere does.
      case "check": {
        const list = this.lists.find((l) => (l.machine ?? null) === (x.machine ?? null) && l.folder === x.folder);
        const task = x.ref && x.folder ? this.taskOfRef(x.machine ?? null, x.folder, x.ref) : null;
        const stuck = checksStuck({ attention: x.attention, pr: x.pr, state: task?.state });
        return stuck ? v(needDot(), x.title ?? x.ref, go, x.ref, CHECKS_STUCK,
          { warn: true, detail: stuck.detail, action: this.stuckActions(x.key, stuck, list && task ? { list, task } : null, t) })
          : v(needDot(), x.title ?? x.ref, go);
      }
      case "waiting":
      case "stopped": return v(needDot(), x.title ?? x.ref, go);
      // An automation goes by its name, with no id.
      case "auto": return v(svg("mods/tasks/repeat.svg").size(14).flex_none().text_color(waitColour("red")),
        x.title ?? x.ref, go, null, x.error?.kind === "fire" ? "Didn't run" : x.error?.kind === "from" ? x.error.message : "Didn't start its task");
    }
    return null;
  }

  // Where a click on a Needs-you item that isn't answered in place goes, and the next-wait key: its agent, its terminal, its task.
  goOf(x) {
    if (x.kind === "blocked") return () => this.toTerminal(x.terminal);
    if (x.kind === "ask" || x.kind === "provider") return () => this.toWorker(x.terminal);
    if (x.kind === "auto") return () => { this.setScope(""); this.setView("list"); this.fold("automations", false); };
    return () => this.openNeed(x);
  }

  // What a Needs-you item waits for and since when (SF-36): { kind (core/waits.js), since (ms, 0: not known) }. Its own time where it
  // has one (an ask's id), else when its task entered Needs you (herdr-task keeps needs_since), else when the item was first seen.
  waitOf(x) {
    const task = x.ref && x.folder ? this.taskOfRef(x.machine ?? null, x.folder, x.ref) : x.terminal ? this.taskOfTerminal(x.terminal) : null;
    const since = (x.kind === "ask" ? x.at : task?.needs_since) || x.at || 0;
    let kind = "stalled";
    if (x.kind === "ask") { const k = this.asks.get(x.id)?.kind; kind = k === "plan" ? "plan" : k === "permission" ? "permission" : "question"; }
    else if (x.kind === "blocked") kind = "terminal";
    else if (x.kind === "check") kind = "attention";
    else if (x.kind === "stopped") kind = "stopped";
    else if (x.kind === "provider") kind = "provider";
    else if (x.kind === "waiting") kind = kindOfNeeds(x.needs ?? "reply", x.why);
    else if (x.kind === "auto") kind = "failed";
    return { kind, since };
  }

  // The session of the task a Needs-you item is about, when the item names none.
  sessionOfRef(x, ref) {
    const task = ref && x.folder ? this.taskOfRef(x.machine ?? null, x.folder, ref) : null;
    const list = task && this.index().listOfTask.get(task);
    return list ? this.sessionOf(this.live(list, task)) : null;
  }

  // A task by its list's machine and folder and its id ("SHEP-4"), or null.
  taskOfRef(machine, folder, ref) {
    return this.index().refs.get(`${machine ?? ""}:${folder}:${ref}`) ?? null;
  }

  // The task an agent works on (its herdr.task label), when its list is loaded.
  taskOfTerminal(address) {
    const key = terminals().find((k) => k.address === address)?.labels?.["herdr.task"];
    const [slug, id] = String(key ?? "").split("#");
    return (key && this.index().slugs.get(`${machineOf(address) ?? ""}:${slug}#${id}`)) || null;
  }

  // To an agent's terminal: a task worker has no pane, so its raw screen opens in the Tasks panel's task view (peekTerminal);
  // any other agent goes where it is (toAgent).
  toTerminal(address) {
    const k = terminals().find((y) => y.address === address);
    if (!k?.labels?.["herdr.task"]) return toAgent(address);
    peekTerminal(address, this.taskRef(address), this.taskTitle(address));
  }

  // A task's Needs-you item (check, waiting, stopped): the task itself opens, as its row in any
  // group would; its list not read yet, its live agent's chat.
  openNeed(x) {
    const list = this.lists.find((l) => (l.machine ?? null) === (x.machine ?? null) && l.folder === x.folder);
    const task = list?.tasks.find((y) => refOf(list, y) === x.ref);
    const go = task ? this.target(this.place(list, task)) : null;
    if (go) go();
    else if (x.live?.[0]) this.toWorker(x.live[0], x);
  }

  // To an agent: a task's worker (a reviewer too) opens in the task's dialog; any other
  // agent (an Assistant asking) goes to its chat (inbox.js).
  toWorker(address, x = null) {
    const k = terminals().find((y) => y.address === address);
    const m = machineOf(address);
    if (k?.labels?.["herdr.task"]) {
      const [slug, id] = k.labels["herdr.task"].split("#");
      const list = this.listOf(slug, m);
      const task = list?.tasks.find((y) => String(y.id) === id);
      return openThread({ terminal: address, task: x?.ref ?? this.taskRef(address), title: x?.title ?? task?.title ?? "",
        key: list ? { machine: m, folder: list.folder, worktree: task?.worktree, slug, id: Number(id) } : null });
    }
    toAgent(address);
  }

  // The task an agent works on (its herdr.task label), as its id, when its list is loaded.
  taskRef(address) {
    const key = terminals().find((k) => k.address === address)?.labels?.["herdr.task"];
    const [slug, id] = String(key ?? "").split("#");
    const list = key && this.listOf(slug, machineOf(address));
    if (list) return refOf(list, { id });
    // Another folder's task: its list's prefix (readPrefixes).
    const pre = key && id ? this.prefixes.get(`${machineOf(address) ?? ""} ${slug}`) : null;
    return pre ? `${pre}-${id}` : null;
  }

  // The prefix of each list an agent's task (its herdr.task label) is in, when that list isn't
  // loaded here (another folder's, without All): read once from its file, so its row has its id.
  readPrefixes(list, cx) {
    for (const it of list) {
      const key = it.terminal && terminals().find((k) => k.address === it.terminal)?.labels?.["herdr.task"];
      const slug = String(key ?? "").split("#")[0];
      const m = machineOf(it.terminal), at = `${m ?? ""} ${slug}`;
      if (!slug || this.prefixes.has(at) || this.listOf(slug, m)) continue;
      this.prefixes.set(at, null);
      cx.spawn(async (cx) => {
        const text = m ? (await exec("sh", ["-c", SH + 'cat "$SHEP_TASKS/$1.json"', "sh", slug], { on: m }).catch(() => null))?.stdout ?? null
          : await readTextFile(`${dirs().tasks}/${slug}.json`).catch(() => null);
        let d = null;
        try { d = JSON.parse(text || "null"); } catch {}
        if (d?.folder) { this.prefixes.set(at, d.prefix || autoPrefix(d.folder)); cx.notify(); }
      });
    }
  }

  // A machine's list, by its slug (the herdr.task label's first part).
  listOf(slug, machine) {
    return this.lists.find((l) => l.slug === slug && (l.machine ?? null) === (machine ?? null)) ?? null;
  }

  // What a row says of where it is, on its right, as far as its group doesn't say it already
  // (this.names, set by render()): its machine (not this computer) and its space or folder.
  // need: a Needs you row: its space, whatever the grouping. Never the machine (SHEP-98).
  whereOf(machine, name, need = false) {
    const n = need ? { machine: false, space: true } : this.names ?? { machine: false, space: true };
    return [n.machine ? machine : null, n.space ? name : null].filter(Boolean).join(" · ") || null;
  }

  // The title of the task an agent works on (its herdr.task label), when its list is loaded.
  taskTitle(address) {
    const key = terminals().find((k) => k.address === address)?.labels?.["herdr.task"];
    const [slug, id] = String(key ?? "").split("#");
    return this.taskOfTerminal(address)?.title || null;
  }

  // Reads what each ask asks, once (the hook's request file; the chat shows the same card).
  readAsks(list, cx) {
    for (const it of list) {
      if (it.kind !== "ask" || this.asks.has(it.id) || this.reading.has(it.id)) continue;
      this.reading.add(it.id);
      cx.spawn(async (cx) => {
        const text = await readTextFile(`${ASKS()}/req/${it.id}.json`).catch(() => null);
        let req = null;
        try { req = JSON.parse(text ?? ""); } catch {}
        this.asks.set(it.id, req ? { ...words(req), reason: reqReason(req), req } : null);
        this.reading.delete(it.id);
        cx.notify();
      });
    }
    for (const id of [...this.asks.keys()]) if (!list.some((x) => x.id === id)) this.asks.delete(id);
  }

  // ---- a wait answered in its row (SF-37) ---------------------------------------------------------

  // How an Answer row answers in place: { key, spec }, null when a click does what it always did (a question whose
  // card closed opens the terminal). spec: { type: "card" (a hook ask held here), "remote" (maybe held on its machine,
  // read when opened), "reply" (a quiet agent), terminal, askId, taskKey, machine, folder, ref }.
  answerSpec(n) {
    if (!ANSWERABLE.has(n.kind)) return null;
    const { x, p } = n;
    if (n.kind === "board") return this.boardSpec(n);
    if (x) {
      const task = x.ref && x.folder ? { key: `${x.machine ?? ""}:${x.folder}:${x.ref}` } : null;
      const terminal = x.terminal ?? x.live?.[0] ?? null;
      const spec = x.kind === "ask" ? { type: "card", askId: x.id, terminal }
        : x.kind === "blocked" && machineOf(terminal) ? { type: "remote", terminal }
        : x.kind === "waiting" && WORDS_KINDS.includes(n.kind) && terminal ? { type: "reply", kind: n.kind, why: x.why, terminal, machine: x.machine ?? null, folder: x.folder, ref: x.ref }
        : null;
      const taskKeyed = spec && (this.taskKeyOf(spec.terminal) ?? (task ? this.taskKeyOfRef(x) : null));
      return spec && { key: x.key, spec: { ...spec, taskKey: taskKeyed, of: x.at, since: this.sinceOf(taskKeyed) } };
    }
    const worker = p.live.find((a) => a.role !== "reviewer" && a.status === "blocked") ?? p.live.find((a) => a.role !== "reviewer") ?? p.live[0];
    if (!worker) return null;
    const key = `t:${taskKey(p.list, p.task)}`;
    const since = p.task.needs_since;
    const base = { terminal: worker.address, of: since, since, taskKey: taskKey(p.list, p.task), machine: p.list.machine ?? null, folder: p.list.folder, ref: refOf(p.list, p.task) };
    // a question with no card of its own (herdr-task ask) is a reply too; one held on a card is the card's
    if (n.kind === "reply" || n.kind === "review" || (n.kind === "question" && p.needs === "question")) return { key, spec: { type: "reply", kind: n.kind, why: p.why, ...base } };
    return machineOf(worker.address) ? { key, spec: { type: "remote", ...base } } : null;
  }

  // What the planner board asks of a task (task.planner.ask): answered in its row, whether or not an agent runs.
  boardSpec({ x, p }) {
    const task = x ? this.taskOfRef(x.machine ?? null, x.folder, x.ref) : p.task;
    const ask = task?.planner?.ask;
    if (!ask) return null;
    const list = x ? this.index().listOfTask.get(task) : p.list;
    const key = `t:${taskKey(list, task)}`;
    return { key: x?.key ?? key, spec: { type: "board", ask, terminal: x?.terminal ?? p?.live.find((a) => a.role !== "reviewer")?.address ?? null,
      of: ask.at, since: task.needs_since, taskKey: taskKey(list, task), machine: list.machine ?? null, folder: list.folder, worktree: task.worktree, ref: refOf(list, task) } };
  }

  sinceOf(key) {
    return key ? this.index().keys.get(key)?.needs_since : undefined;
  }

  // answered here just now, and still that wait: a new one of the same agent shows at once
  justAnswered(key, of) {
    return justAnswered(this.answered.get(key), of);
  }

  taskKeyOfRef(x) {
    const task = this.taskOfRef(x.machine ?? null, x.folder, x.ref);
    return task ? taskKey(this.index().listOfTask.get(task), task) : null;
  }

  taskKeyOf(address) {
    const task = address ? this.taskOfTerminal(address) : null;
    const [slug] = String(terminals().find((k) => k.address === address)?.labels?.["herdr.task"] ?? "").split("#");
    const list = task && this.listOf(slug, machineOf(address));
    return list ? taskKey(list, task) : null;
  }

  // An Answer row, its card open under it when it is the one open.
  waitRow(n, t) {
    const a = this.answerSpec(n);
    if (!a) return n.row;
    const open = this.openKey === a.key;
    const row = n.x ? this.needRow(n.x, t, a) : this.row(n.p, t, false, a);
    if (!open) return row;
    return v_flex().id(`open-${a.key}`).flex_none().gap(4).rounded(RADIUS.card).bg(t.hover).child(row).child(this.openCard(a, t));
  }

  toggleOpen(key, spec, cx) {
    if (this.openKey === key) return this.closeOpen(cx);
    this.openRow(key, spec, cx);
  }

  // later: not straight from a press in this panel (the next-wait key): the keyboard comes once nothing lies over the window.
  openRow(key, spec, cx, later = false) {
    this.openKey = this.selKey = key;
    this.keepOpen(key);
    holdKeys("tasks");
    const moved = later ? watch(() => `${this.openKey}|${this.searching}`) : null;
    if (spec.type === "card") this.focusCard(this.askFor(spec), cx, moved);
    else if (spec.type === "remote") this.loadRemoteAsk(spec, cx);
    else if (spec.type === "board") this.openBoard(key, spec, cx, true, moved);
    else this.openReply(key, spec, cx, true, moved);
  }

  // The keyboard onto a handle or a box of the open row, now or (moved) once it may.
  give(cx, target, moved) {
    if (moved) takeKeys(cx, target, () => target.focus(), moved);
    else target.focus();
  }

  // ---- the next-wait key (SF-269): Cmd+Y opens the next thing that waits, whichever space it is in ----------------

  // Asked: the whole list, whatever was picked or searched; what it opens is chosen once the list is drawn (takeTurn()).
  turnAsked(tq) {
    const back = tq.tasks ? (this.turnHeld() ? this.turn.back : null) : tq.pane;
    this.turn = { ...(this.turn ?? {}), back, giving: false };
    this.turnWant = tq.at;
    this.query.set_value("");
    this.jumpQ = "";
    this.searchOpen = false;
    this.setScope("");
    this.setWaitsOpen("", true);
  }

  // The keyboard is in a row the key opened, on its way from another pane.
  turnHeld() {
    const u = this.turn;
    return Boolean(u?.back && (u.giving || (u.row && u.row === this.openKey)));
  }

  // A press of the person's in the panel: they work here now, the keyboard stays.
  endTurn() { if (this.turn) { this.turn.back = null; this.turn.giving = false; } }

  turnKey(x) {
    if (x.p) return `r:${x.p.list.machine ?? ""}:${x.p.list.folder}:${refOf(x.p.list, x.p.task)}`;
    return x.n.x ? `n:${x.n.x.key}` : `t:${taskKey(x.n.p.list, x.n.p.task)}`;
  }

  takeTurn(items, cx) {
    const now = Date.now();
    // in the order the rows stand in, less what is being accepted
    const order = inSections(items).flatMap((s) => s.items).map((x) => ({ x, key: this.turnKey(x) }))
      .filter((y) => !(y.x.p && accepting(y.key.slice(2))));
    // the lists or what is asked may still be on their way: a moment
    if ((!this.ready || this.reading.size || !order.length) && now - this.turnWant < 2500) { cx.timer.after(200, (cx) => cx.notify()); return; }
    this.turnWant = 0;
    const keys = order.map((y) => y.key), key = nextTurn(keys, this.turn?.key ? this.turn : null, now);
    const x = order.find((y) => y.key === key)?.x ?? null;
    cx.timer.after(0, (cx) => { this.openTurn(x, key, keys, cx); cx.notify(); });
  }

  openTurn(x, key, keys, cx) {
    const was = this.turn ?? {};
    // what the press before opened makes room (not a card whose accept runs: closing it would stop that)
    if (was.overlay && !accepting(String(was.key).slice(2))) { try { closeOverlay(was.overlay); } catch {} }
    if (was.dialog) closeTaskDialog();
    this.turn = { ...was, overlay: null, dialog: false, row: null, key: x ? key : null, order: keys, at: Date.now() };
    const a = x?.n ? this.answerSpec(x.n) : null;
    if (a) {
      this.turn.row = a.key;
      this.openRow(a.key, a.spec, cx, true);
      const at = inSectionsIndex(this.lastWaits, (y) => y.n && this.turnKey(y) === key);
      const show = () => { if (at >= 0) this.reqScroll.scroll_to_item(at); };
      show();
      cx.timer.after(120, (cx) => { show(); cx.notify(); }); // its card is open by then
      return;
    }
    // everything else opens over the window: the keyboard goes back first, so that closing it leaves it where it was
    const held = Boolean(was.back && was.row && was.row === this.openKey);
    if (this.openKey) { this.keepOpen(null); this.openKey = null; this.cards.keyed = null; }
    if (held) { dropKeys("tasks"); run("pane.focus", { pane: was.back }); }
    if (!x) { toast({ key: NOTHING_TOAST, title: NOTHING_WAITS, level: "info" }); return; }
    dropToast(NOTHING_TOAST);
    const u = this.turn;
    cx.timer.after(held ? 60 : 0, (cx) => {
      if (this.turn !== u) return;
      if (x.p) u.overlay = this.accept(x.p);
      else {
        const before = shared("tasks.dialog")?.id ?? null;
        (x.n.x ? this.goOf(x.n.x) : this.target(x.n.p))();
        const now = shared("tasks.dialog")?.id ?? null;
        u.dialog = Boolean(now) && now !== before;
      }
      cx.notify();
    });
  }

  // Answered or closed with Esc: the keyboard back where the key took it from, once the main key is let go (a held one would
  // go on in a terminal), unless the person moved on.
  giveBack(cx, moved) {
    const u = this.turn, at = watch(() => `${this.openKey}|${this.searching}|${this.turnAt}`);
    u.giving = true;
    cx.timer.after(0, (cx) => this.goBack(u, at, moved, cx));
  }

  // giveBack()'s wait (a method: a function made there that names itself would stay in memory, service/window-memory.test.ts).
  goBack(u, at, moved, cx) {
    if (this.turn !== u || !u.giving || at() || moved?.()) { if (this.turn === u && !this.turnWant) u.giving = false; return; }
    if (!mainQuiet()) { cx.timer.after(100, (cx) => this.goBack(u, at, moved, cx)); return; }
    u.giving = false;
    dropKeys("tasks");
    run("pane.focus", { pane: u.back });
  }

  // ---- all of what is asked, on screen --------------------------------------------------------------

  // From each draw: the open permission or plan's own record, made anew for another one.
  seeAsk() {
    const ask = this.openKey ? this.cards.keyed : null;
    const kind = ask?.words.kind;
    if (!ask || (kind !== "permission" && kind !== "plan")) { this.askSeen = null; return; }
    if (this.askSeen?.id !== ask.id)
      this.askSeen = { id: ask.id, card: new SeenWhole(), detail: new SeenWhole(), read: false, scroll: ScrollHandle.new(), lines: [], count: ask.words.detail ? detailLines(ask.words.detail.split("\n"), ["plan", "question"].includes(ask.words.kind)).length : 0 };
    this.askWhole(ask);
  }

  // Its text read to the end, and its row with the buttons on screen.
  askWhole(ask) {
    const a = this.askSeen, i = this.openPart;
    if (!a || a.id !== ask.id || i < 0 || !this.openKey) return false;
    if (!a.read) {
      const v = this.askView();
      a.read = !a.count || Boolean(v) && a.detail.at(a.id, { top: 0, bottom: a.scroll.content_size()?.height, from: v.from, to: v.to });
    }
    const top = this.partHs.slice(0, i).reduce((y, h) => y + h + 1, 6), from = this.reqScroll.offset()?.y;
    return a.card.at(a.id, { top, bottom: top + this.partHs[i], from, to: from + this.reqScroll.viewport_size()?.height }) && a.read;
  }

  // What shows of its text; null before it was laid out.
  askView() {
    const a = this.askSeen, h = a?.scroll.viewport_size()?.height;
    if (!h || a.lines.filter(Boolean).length < a.count) return null;
    const from = a.scroll.offset()?.y ?? 0;
    return { from, to: from + h };
  }

  // Up, Down, Space and the page keys move through it.
  scrollAsk(e, cx) {
    const m = e.modifiers ?? {}, a = this.askSeen, v = this.askView();
    if (!v || m.control || m.alt || m.platform || !/^(up|down|pageup|pagedown|space)$/.test(e.key)) return false;
    // its 6 px above and below aren't lines
    const i = scrollLine(a.lines, { from: v.from - 6, to: v.to - 6 }, e.key);
    if (i !== null) a.scroll.scroll_to_item(i);
    // where it stands is known once that is drawn
    cx.timer.after(30, (cx) => cx.notify());
    return true;
  }

  // The main key in a reply or a board card: only its main button, once per question (lib/main-key.js).
  mainPress(e, key, run) {
    const r = this.replyBoxes.get(key);
    if (r && !r.busy) this.mainOf(r).press(e, r.about, run);
  }

  mainOf(r) { return (r.main ??= new MainButton()); }

  // What a reply card's main button is: Send, or One more round while a review's box is empty.
  replyMain(key, spec) {
    const r = this.replyBoxes.get(key);
    if (!r || r.busy) return null;
    return r.box.value().trim() ? "send" : spec.kind === "review" ? "round" : null;
  }

  keepOpen(key) {
    this.keptOpen = null;
    try { localStorage.setItem("open", key ?? ""); } catch {}
  }

  // The row left open last time, open again once it is there; the keyboard stays where it is.
  restoreOpen(cx) {
    const a = this.keptOpen && !this.openKey ? this.answerable.find((y) => y.key === this.keptOpen) : null;
    if (!a || (a.spec.type === "card" && !this.askFor(a.spec))) return;
    this.keptOpen = null;
    this.openKey = this.selKey = a.key;
    if (a.spec.type === "card") this.cards.keyed = this.askFor(a.spec);
    else if (a.spec.type === "remote") this.loadRemoteAsk(a.spec, cx, false);
    else if (a.spec.type === "board") this.openBoard(a.key, a.spec, cx, false);
    else this.openReply(a.key, a.spec, cx, false);
  }

  // `moved` (keyholder.js watch(), from the press): closed by an answer that came back later, not by that press itself.
  // Opened by the next-wait key: the keyboard goes back where it was.
  closeOpen(cx, moved) {
    const back = cx && this.turnHeld();
    this.keepOpen(null);
    this.openKey = null;
    this.cards.keyed = null;
    if (back) { this.giveBack(cx, moved); return; }
    if (moved) takeKeys(cx, this.listFocus, () => this.listFocus.focus(), moved);
    else this.listFocus.focus();
  }

  // The card's keys (1-9, arrows, Tab; a permission's or a plan's to scroll it; the main key) come in here; Esc closes the row
  // (it never dismisses the ask).
  askSink() {
    return div().id("task-ask-keys").absolute().size(0).track_focus(this.cardFocus).on_key_down((e, cx) => {
      if (e.key === "escape") { cx.stop_propagation(); this.closeOpen(cx); cx.notify(); return; }
      if (this.openKey && this.cards.keyed) {
        if (this.askSeen && this.scrollAsk(e, cx)) cx.stop_propagation();
        else this.cards.key(this.cards.keyed, e, cx);
      } else if (isMain(e)) {
        cx.stop_propagation();
        const spec = this.replyBoxes.get(this.openKey)?.spec;
        // none open: a key still held after its card went is heard, and does nothing (giveBack())
        const main = spec?.type === "board" ? this.boardMain(spec.ask) : null;
        if (main) this.mainPress(e, this.openKey, () => this.boardAnswer(this.openKey, spec, cx, main));
        else this.cards.main.press(e, null, () => {});
        cx.notify();
      }
    });
  }

  // `moved` (keyholder.js watch()): the ask came in later (another machine's), so not straight from the person's press.
  focusCard(ask, cx, moved = null) {
    if (!ask) return;
    this.cards.keyed = ask;
    cx.timer.after(0, (cx) => { this.give(cx, this.cardFocus, moved); cx.notify(); });
  }

  // The ask a card row holds: this machine's (read by readAsks), or another's (read when its row opened).
  askFor(spec) {
    if (spec.type === "remote") return this.remoteAsks.get(spec.terminal) ?? null;
    const w = this.asks.get(spec.askId);
    return w?.req ? { id: spec.askId, req: w.req, words: w, terminal: spec.terminal } : null;
  }

  loadRemoteAsk(spec, cx, focus = true) {
    const [machine, local] = [machineOf(spec.terminal), spec.terminal.split("/").pop()];
    const moved = watch(() => `${this.openKey}|${this.searching}`);  // another row, or typing in the search field
    cx.spawn(async (cx) => {
      const found = await listRemote(machine, local);
      const ask = found ? { id: found.id, req: found.req, words: words(found.req), terminal: spec.terminal, machine } : false;
      this.remoteAsks.set(spec.terminal, ask);
      if (ask && focus) this.focusCard(ask, cx, moved);
      else if (ask) this.cards.keyed = ask;
      cx.notify();
    });
  }

  // A quiet agent, a question (herdr-task ask) or a review round: its words (herdr-task's waits, SF-36, SF-61) and a box for the reply.
  openReply(key, spec, cx, focus = true, moved = null) {
    let r = this.replyBoxes.get(key);
    if (!r) {
      r = { box: InputState.new({ placeholder: "Your reply to the worker…" }), busy: false, error: null };
      r.box.on("change", (_e, cx) => cx.notify());
      r.box.on("submit", (e, cx) => {
        if (!e?.secondary) this.sendReply(key, spec, cx);
        else this.mainPress(e, key, () => { if (this.replyMain(key, spec) === "round") this.moreRound(key, spec, cx); else this.sendReply(key, spec, cx); });
        cx.notify();
      });
      this.watchBox(r);
      this.replyBoxes.set(key, r);
    }
    if (focus) cx.timer.after(0, (cx) => this.give(cx, r.box, moved));
    cx.spawn(async (cx) => {
      let read = null;
      try {
        const out = await cli(spec.machine, ["show", spec.ref], spec.folder);
        read = { wait: out.waits?.[0] ?? null, why: out.why ?? "" };
      } catch {}
      this.replyTexts.set(key, read ?? this.replyTexts.get(key) ?? { wait: null, why: "" });
      cx.notify();
    });
  }

  // Whether a box has the keyboard: its card shows it.
  watchBox(r) {
    r.box.on("focus", (_e, cx) => { r.on = true; cx.notify(); });
    r.box.on("blur", (_e, cx) => { r.on = false; cx.notify(); });
  }

  // A board row's card: its box takes what to change, for a send-back with no comment on the card.
  openBoard(key, spec, cx, focus = true, moved = null) {
    let r = this.replyBoxes.get(key);
    if (!r) {
      r = { box: InputState.new({ placeholder: "What to change…" }), busy: false, error: null };
      r.box.on("change", (_e, cx) => cx.notify());
      r.box.on("submit", (e, cx) => {
        const send = () => { const note = r.box.value().trim(); if (note) this.boardAnswer(key, r.spec, cx, "--confirm", note); };
        if (e?.secondary) this.mainPress(e, key, send); else send();
        cx.notify();
      });
      this.watchBox(r);
      this.replyBoxes.set(key, r);
    }
    r.spec = spec;
    if (focus) cx.timer.after(0, (cx) => this.give(cx, spec.ask.kind === "sendback" ? r.box : this.cardFocus, moved));
  }

  // What Enter answers a board question with, as herdr-task plan takes it; null: nothing to press.
  boardMain(ask) {
    const says = boardSays(ask);
    return says.buttons ? `--answer=${says.buttons[0].id}` : says.yes ? "--confirm" : null;
  }

  // The yes, the no or one of the question's own answers, by herdr-task plan on the task's machine and folder.
  boardAnswer(key, spec, cx, how, note = null) {
    const r = this.replyBoxes.get(key);
    if (!r || r.busy) return;
    r.busy = true;
    r.error = null;
    const moved = watch(() => this.searching);  // or typing in the search field since
    cx.spawn(async (cx) => {
      try {
        await cli(spec.machine, ["plan", spec.ref, how, ...(note ? [`--note=${note}`] : []), ...(spec.ask.at ? [`--asked=${spec.ask.at}`] : [])], spec.folder);
        this.finish(key, spec, cx, moved);
      } catch (e) {
        r.error = errorText(e);
      }
      r.busy = false;
      cx.notify();
    });
  }

  boardCard(key, spec, box, t) {
    const r = this.replyBoxes.get(key);
    if (r) { r.about = JSON.stringify([key, spec.ask]); this.mainOf(r).seen(r.about); }
    const on = Boolean(r && (r.on || this.cardFocus.is_focused?.())), hint = on ? mainText() : null;
    if (r) r.spec = spec;  // Enter answers the question now shown, as the buttons do
    const says = boardSays(spec.ask);
    const terminal = terminals().find((x) => x.address === spec.terminal);
    const source = { machine: spec.machine ?? machineOf(spec.terminal), folder: terminal?.foreground?.cwd ?? terminal?.cwd ?? spec.worktree ?? spec.folder };
    const press = (fn, cx) => { fn(cx); cx.notify(); };
    const button = (id, label, look, disabled, fn) => ctlEl(t, { id: `tk-board-${id}-${key}`, label, look, disabled, fn, hint: look === "primary" ? hint : null }, "", press);
    return box().px(12).py(8).gap(8).rounded(RADIUS.card).border_1().border_color(on ? t.accent : t.border).bg(t.surface).key_context("tasks_reply")
      .on_action("tasks_reply_clear", (_e, cx) => { cx.stop_propagation(); this.closeOpen(cx); cx.notify(); })
      .child(div().text_size(TEXT.label).text_color(t.foreground).child(linkedWords(`board-${key}`, says.text, source)))
      .when(says.note && Boolean(r), (el) => el.child(div().h(32).px(8).flex().items_center().rounded(RADIUS.control).border_1().border_color(t.input).bg(t.background)
        .child(Input.new(r.box).w_full().text_size(TEXT.body).text_color(t.foreground))))
      .when(Boolean(r?.error), (el) => el.child(div().text_size(TEXT.label).text_color(red()).child(r.error)))
      .child(h_flex().gap(12).items_center().flex_wrap()
        .children((says.buttons ?? []).map((b, i) => button(b.id, b.label, i ? "secondary" : "primary", !r || r.busy, (cx) => this.boardAnswer(key, spec, cx, `--answer=${b.id}`))))
        .when(Boolean(says.yes) && !says.buttons, (el) => el.child(button("yes", says.yes, "primary", !r || r.busy, (cx) => this.boardAnswer(key, spec, cx, "--confirm"))))
        .when(says.note, (el) => el.child(button("send", "Send back", "primary", !r || r.busy || !r.box.value().trim(),
          (cx) => this.boardAnswer(key, spec, cx, "--confirm", r.box.value().trim()))))
        .when(!says.buttons, (el) => el.child(button("no", says.no, "secondary", !r || r.busy, (cx) => this.boardAnswer(key, spec, cx, "--keep"))))
        .when(Boolean(spec.terminal), (el) => el.child(button("chat", "Open chat", "secondary", false, () => this.toWorker(spec.terminal)))));
  }

  // words: the suggested answer's chip; else what's in the box.
  sendReply(key, spec, cx, words = null) {
    const r = this.replyBoxes.get(key);
    let text = words ?? r?.box.value().trim();
    if (!text || r.busy) return;
    // a review card: a yes adds the round itself (herdr-task review-more), anything else goes with the rule (SF-75)
    if (spec.kind === "review" && !this.replyTexts.get(key)?.wait) { r.error = "It could not read what it asked yet: try again in a moment, or use One more round."; return; }
    if (spec.kind === "review" && asksRound(this.replyTexts.get(key)?.wait)) {
      if (roundAnswer(text, words) === "round") return this.moreRound(key, spec, cx);
      text = withRule(text);
    }
    r.busy = true;
    r.error = null;
    const moved = watch(() => this.searching);  // or typing in the search field since
    cx.spawn(async (cx) => {
      // as the person, with no caller: another machine would call a plain hc send another agent's words (core/person.js)
      const sent = await sendAsPerson({ hc: (args) => exec("hc", args), exec }, spec.terminal, text).catch((e) => ({ code: 1, stderr: String(e) }));
      r.busy = false;
      if (sent.code !== 0) r.error = "It didn't go through: open its chat.";
      else {
        // the person wrote to it: Autopilot waits while they chat (herdr.said, as core/send.js markSaid)
        exec("hc", ["label", spec.terminal, `herdr.said=${Date.now()}`]).catch(() => {});
        r.box.set_value("");
        this.finish(key, spec, cx, moved);
      }
      cx.notify();
    });
  }

  // Out of review rounds: herdr-task's own review-more, on the task's machine and folder.
  moreRound(key, spec, cx) {
    const r = this.replyBoxes.get(key);
    if (!r || r.busy) return;
    r.busy = true;
    r.error = null;
    const moved = watch(() => this.searching);  // or typing in the search field since
    cx.spawn(async (cx) => {
      try {
        await addRound(spec);
        this.finish(key, spec, cx, moved);
      } catch (e) {
        r.error = errorText(e);
      }
      r.busy = false;
      cx.notify();
    });
  }

  // A card's answer: delivered as the chat delivers it, saying "in Tasks"; "Answer in terminal" decides nothing.
  replyAsk(ask, text, cx) {
    const how = howAnswered(ask, text, "in Tasks");
    const dir = ASKS();
    cx.spawn(async () => (ask.machine ? answerRemote(ask.machine, ask.id, text, how) : answerAsk(dir, ask.id, text, how)));
    const a = this.answerable.find((y) => y.key === this.openKey);
    if (how && a) this.finish(a.key, a.spec, cx);
    else this.closeOpen(cx);
  }

  // Answered: the row leaves, and the selection moves to the next one.
  finish(key, spec, cx, moved) {
    const at = this.answerable.findIndex((y) => y.key === key);
    const next = [...this.answerable.slice(at + 1), ...this.answerable.slice(0, Math.max(0, at))].find((y) => y.key !== key && !this.justAnswered(y.key, y.spec.of));
    this.answered.set(key, { at: Date.now(), of: spec.of });
    if (spec.taskKey) this.answered.set(spec.taskKey, { at: Date.now(), of: spec.since });
    setShared("tasks.answered", Object.fromEntries(this.answered)); // the sidebar's number drops with the row
    this.remoteAsks.delete(spec.terminal);
    this.selKey = next?.key ?? null;
    if (this.openKey === key) this.closeOpen(cx, moved);
    // still waiting after all: the row comes back by itself
    cx.timer.after(ANSWERED_MS + 100, (cx) => cx.notify());
    cx.notify();
  }

  pruneAnswered() {
    for (const [k, a] of this.answered) if (Date.now() - a.at >= ANSWERED_MS) this.answered.delete(k);
  }

  // Forgets what belonged to rows no longer there.
  pruneOpen(cx) {
    const keys = new Set(this.answerable.map((y) => y.key));
    if (this.openKey && !keys.has(this.openKey)) {
      // answered somewhere else: a keyboard the next-wait key brought here goes back
      const held = this.turnHeld();
      this.openKey = null;
      if (held && !this.turn.giving) this.giveBack(cx);
    }
    for (const [k, r] of this.replyBoxes) if (!keys.has(k)) { r.box.release(); this.replyBoxes.delete(k); this.replyTexts.delete(k); }
    this.cards.keep(this.answerable.filter((y) => y.spec.type === "card").map((y) => y.spec.askId)
      .concat([...this.remoteAsks.values()].filter(Boolean).map((a) => a.id)));
  }

  // The row's Allow, for a permission it can show whole (core/asks.js rowLine): { line, button }, else null.
  allowButton(opt, t) {
    const ask = this.askFor(opt.spec);
    const line = ask && ask.words.kind === "permission" && !ask.words.cut ? rowLine(ask.req) : null;
    if (!line) return null;
    return { line, button: this.rowButton(`allow-${opt.key}`, "Allow", t, (cx) => {
      const at = this.answerable.find((y) => y.key === opt.key);
      cx.spawn(async () => answerAsk(ASKS(), ask.id, allow(), howAnswered(ask, allow(), "in Tasks")));
      this.finish(opt.key, at?.spec ?? opt.spec, cx);
    }, true) };
  }

  terminalButton(key, terminal, t) {
    return this.rowButton(`terminal-${key}`, "Terminal", t, () => this.toTerminal(terminal));
  }

  rowButton(id, label, t, fn, primary = false) {
    return h_flex().id(id).h(24).px(10).flex_none().items_center().rounded(12).whitespace_nowrap()
      .text_size(TEXT.label).font_medium().cursor_pointer()
      .when(primary, (el) => el.bg(t.accent).text_color(t.background).hover((s) => s.opacity(0.88)))
      .when(!primary, (el) => el.bg(t.hover).text_color(t.foreground).hover((s) => s.bg(t.selected)))
      .on_click((_e, cx) => { cx.stop_propagation(); fn(cx); cx.notify(); })
      .child(label);
  }

  // What opens under a row: the chat's own card (question, permission, plan) or the reply box.
  openCard({ key, spec }, t) {
    const box = () => v_flex().flex_none().mx(8).mb(8).on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); holdKeys("tasks"); });
    const note = (text) => box().px(12).py(8).gap(8).rounded(RADIUS.card).border_1().border_color(t.border).bg(t.surface)
      .child(div().text_size(TEXT.label).text_color(t.muted).child(text))
      .child(h_flex().gap(12).child(ctlEl(t, { id: `tk-term-${key}`, label: IN_TERMINAL, look: "secondary", fn: () => this.toTerminal(spec.terminal) }, "", (fn, cx) => { fn(cx); cx.notify(); })));
    if (spec.type === "reply") return this.replyCard(key, spec, box, t);
    if (spec.type === "board") return this.boardCard(key, spec, box, t);
    const ask = this.askFor(spec);
    if (!ask) return note(spec.type === "remote" && this.remoteAsks.get(spec.terminal) === undefined ? "Reading what it asks…" : "No card holds its question: it waits in its terminal.");
    const open = linkCtl(`tasks-open-${ask.id}`, "Open chat", () => this.toWorker(spec.terminal));
    const terminal = terminals().find((x) => x.address === spec.terminal);
    const source = { machine: machineOf(spec.terminal), folder: terminal?.foreground?.cwd ?? terminal?.cwd };
    const strips = this.cards.strips(ask, { source, who: this.taskRef(spec.terminal) ?? "Claude", links: [open], ...(this.askSeen?.id === ask.id && ask.words.detail ? { scroll: this.askScrolls() } : {}) });
    // one card takes the keys (the sink); a press on it hands them over
    const press = (fn, cx) => { this.cards.keyed = ask; this.cardFocus.focus(); fn(cx); cx.notify(); };
    return box().children(strips.map((s, i) => strip(t, s, i === 0, i === strips.length - 1, "tk-", press, this.cards.lit(ask))));
  }

  askScrolls() {
    const a = this.askSeen;
    return { handle: a.scroll, room: this.askRoom ?? 200, on: (cx) => cx.timer.after(16, (cx) => cx.notify()),
      line: (i, height, cx) => { const h = height / (settings()?.zoom || 1); if (a.lines[i] !== h) { a.lines[i] = h; if (i === a.count - 1) cx.notify(); } } };
  }

  replyCard(key, spec, box, t) {
    const r = this.replyBoxes.get(key);
    const read = this.replyTexts.get(key);
    const press = (fn, cx) => { fn(cx); cx.notify(); };
    const says = cardSays(spec.ref, spec.kind, read?.wait, read?.why || spec.why);
    const text = read === undefined && !says.head ? "Reading what it said…" : says.text;
    const review = spec.kind === "review";
    // the main key answers the question now shown, never one that came in its place
    if (r) { r.about = JSON.stringify([key, spec.of ?? null, read?.wait ?? null]); this.mainOf(r).seen(r.about); }
    const on = Boolean(r?.on), main = on ? this.replyMain(key, spec) : null;
    const terminal = terminals().find((x) => x.address === spec.terminal);
    const source = { machine: spec.machine ?? machineOf(spec.terminal), folder: terminal?.foreground?.cwd ?? terminal?.cwd ?? spec.folder };
    const line = (words, color) => div().text_size(TEXT.label).text_color(color).child(words);
    return box().px(12).py(8).gap(8).rounded(RADIUS.card).border_1().border_color(on ? t.accent : t.border).bg(t.surface).key_context("tasks_reply")
      .on_action("tasks_reply_clear", (_e, cx) => { cx.stop_propagation(); this.closeOpen(cx); cx.notify(); })
      .when(Boolean(says.head), (el) => el.child(line(says.head, t.foreground)))
      .when(Boolean(says.findings), (el) => el.child(div().text_size(TEXT.label).text_color(t.muted).child(linkedWords(`findings-${key}`, says.findings, source))))
      .when(Boolean(says.rule), (el) => el.child(line(says.rule, t.muted)))
      .when(Boolean(text), (el) => el.child(div().id(`said-${key}`).max_h(180).overflow_y_scrollbar().px(8).py(6).rounded(RADIUS.control).bg(t.background)
        .text_size(TEXT.label).text_color(t.muted).children(text.split("\n").map((l, i) => div().min_w(0).child(linkedWords(`reply-${key}-${i}`, l, source))))))
      .when(Boolean(says.from), (el) => el.child(line(says.from, t.muted)))
      .when(Boolean(says.whole), (el) => el.child(div().text_size(TEXT.label).text_color(t.foreground).child(linkedWords(`whole-${key}`, says.whole, source))))
      .when(Boolean(says.chip), (el) => el.child(h_flex().child(ctlEl(t, { id: `tk-suggest-${key}`, label: says.chip, look: "secondary", disabled: !r || r.busy, fn: (cx) => this.sendReply(key, spec, cx, says.suggest) }, "", press))))
      .when(Boolean(r), (el) => el.child(div().h(32).px(8).flex().items_center().rounded(RADIUS.control).border_1().border_color(t.input).bg(t.background)
        .child(Input.new(r.box).w_full().text_size(TEXT.body).text_color(t.foreground))))
      .when(Boolean(r?.error), (el) => el.child(div().text_size(TEXT.label).text_color(red()).child(r.error)))
      .child(h_flex().gap(12).items_center()
        .when(review, (el) => el.child(ctlEl(t, { id: `tk-round-${key}`, label: "One more round", look: "primary", hint: main === "round" ? mainText() : null, disabled: !r || r.busy, fn: (cx) => this.moreRound(key, spec, cx) }, "", press)))
        .child(ctlEl(t, { id: `tk-send-${key}`, label: r?.busy ? "Sending…" : "Send", look: review ? "secondary" : "primary", hint: main === "send" ? mainText() : null, disabled: !r || r.busy || !r.box.value().trim(), fn: (cx) => this.sendReply(key, spec, cx) }, "", press))
        .when(Boolean(read?.wait?.browser) && !spec.machine && addonOn("browser"), (el) => el.child(ctlEl(t, { id: `tk-browser-${key}`, label: "Open browser", look: "secondary",
          fn: () => void openTaskDialog({ terminal: spec.terminal, task: spec.ref, title: null }, "browser") }, "", press)))
        .child(ctlEl(t, { id: `tk-chat-${key}`, label: "Open chat", look: "secondary", fn: () => this.toWorker(spec.terminal) }, "", press)));
  }

  // Where a click on a task goes: always into it, in its own dialog (never a tab, a
  // peek or the Assistant's box). Its worker while one runs (the one asking first; a reviewer
  // alone too); else its last agent's conversation, read from that agent's own log, with Resume
  // (mods/chat); a task that never started says why it waits.
  target(p) {
    const { list, task } = p;
    const m = list.machine ?? null;
    const key = { machine: m, folder: list.folder, worktree: task.worktree, slug: list.slug, id: task.id };
    const open = (terminal, more = {}) => () => openThread({ terminal, task: refOf(list, task), title: task.title, key, ...more });
    const worker = p.live.find((x) => x.role !== "reviewer" && x.status === "blocked") ?? p.live.find((x) => x.role !== "reviewer") ?? p.live[0];
    if (worker) return open(worker.address);
    const last = task.agents?.[task.agents.length - 1];
    if (last?.address) return open(m ? `${m}/${last.address}` : last.address, { log: last.log ? { path: last.log, kind: last.agent ?? null } : null });
    // said when clicked: why it waits reads its whole list, too much to do for every row drawn (SF-40)
    return () => open(null, { note: p.section === "queued" ? capital(this.queueReason(list, task)) : "This task hasn't started." })();
  }

  // bare: under For you's space heading, which says where it is.
  row(p, t, bare = false, opt = null) {
    const { list, task, live, section } = p;
    const shown = this.frame ? (this.frame.agents ??= new Map(agents().map((a) => [a.address, a]))) : new Map(agents().map((a) => [a.address, a]));
    const focused = live.some((a) => shown.get(a.address)?.focused);
    // The second line, as Skepr's: Working, what its agent says it's doing (herdr-task status),
    // its time left short under the glyph, or a provider retry's line while Herdr waits; Needs you,
    // why; Queued, what it waits for ("after HERD-3"); Merging, why it waits. The id leads it.
    const w = reportOf(task, section, live);
    // What it waits on you for (SF-36): its kind in a word and how long, at the row's end; a Ready row's "Ready 2h ago" is that.
    const wait = section === "needs" ? { kind: kindOfNeeds(p.needs, p.why), since: task.needs_since ?? task.attention_at ?? 0 }
      : section === "ready" ? { kind: "ready", since: task.ready_at ?? 0 } : null;
    const who = wait ? this.whoRow(this.sessionOf(live), refOf(list, task)) : null;
    // a Ready row says its age at the end; the planner link's note keeps its line
    const line = section === "ready" && wait.since && !task.plan_note ? null : this.statusLine(p, w);
    const sub = this.liveLine(p, line);
    // Scheduled (SHEP-38): its time until it starts under its calendar ("6h"), where a working row's time left goes, in grey.
    const left = leftOf(p, w);
    // only while that is what it needs the person for: a question it asks comes first
    const stuck = section === "needs" && p.needs === "attention" ? checksStuck(task) : null;
    // Pin / Unpin in its right-click menu (not an archived task's: archived ones drop out of Pinned).
    const key = taskKey(list, task);
    return this.line(`task-${key}`, {
      go: opt ? (cx) => this.toggleOpen(opt.key, opt.spec, cx) : this.target(p), ref: refOf(list, task),
      // held by another task: the kit's blocked mark, as in the project view (SF-59); its second line says after what
      glyph: section === "queued" && this.entry(p).after.length ? statusIcon("blocked", t.dim) : this.glyph(p, w), title: task.title, sub, left, leftColor: section === "scheduled" ? t.dim : null,
      dim: section === "done", selected: focused || (Boolean(opt) && this.selKey === opt.key), // a waiting row says whose it is and its space, however the list is grouped (SF-185)
      where: who ? this.whereOf(list.machine, placeName(list, task.space), true) : bare ? null : this.whereOf(list.machine, placeName(list, task.space)), who,
      meta: wait ? waitText(wait.kind, wait.since) : null,
      warn: Boolean(stuck), detail: stuck?.detail,
      action: section === "ready" ? this.acceptButton(p, t) : stuck ? this.stuckActions(key, stuck, p, t) : null,
      unblocks: wait ? this.unblocked.get(`${list.machine ?? ""}:${refOf(list, task)}`) : null,
      priority: priorityOf(task.priority),
      pin: this.shelved(p) ? null : { key, on: this.pins().has(key), status: section, machine: list.machine ?? null, folder: list.folder,
        ref: refOf(list, task), sub: section === "scheduled" ? sub : null,
        // its browser can be watched: on this machine, its agent running (SF-291: the menu asks whether it runs)
        watch: !list.machine && live.length ? { label: `${list.slug}#${task.id}`, terminal: this.sessionOf(live), title: task.title, slug: list.slug, id: task.id } : null },
    }, t);
  }

  // Whose a waiting row is, { role, on } as the panel, the tabs and the pane headers say it (SF-184). address:
  // its session's (none, or gone: no role, no words). A task's session is often named for the task ("web-4-fix"): the
  // row has the id and the title, so that says nothing more.
  whoRow(address, ref = null) {
    if (!address) return {};
    const records = this.frame ? (this.frame.records ??= new Map(terminals().map((k) => [k.address, k]))) : null;
    const k = records ? records.get(address) : terminals().find((x) => x.address === address);
    if (!k) return {};
    const who = whoIs(k, { lead: leads(shared(LEADS), k), name: k.name ?? null, topics: shared("tabbar.topics") !== false });
    if (!who.role) return {};
    const on = who.on?.toLowerCase(), id = ref?.toLowerCase();
    // nor does its label ("slug#3"), which a worker with no name of its own would be on
    const label = k.labels?.["herdr.task"]?.toLowerCase();
    return on && (on === label || (id && (on === id || on.startsWith(`${id}-`)))) ? { role: who.role } : who;
  }

  // The session a task's row speaks of: its worker, else whatever else of it is live.
  sessionOf(live) {
    return (live.find((a) => a.role !== "reviewer") ?? live[0])?.address ?? null;
  }

  // What the planner knows of goals (their numbers, the empty ones), read at most once a minute and only while goals
  // show: here, else from the machine that runs the link.
  wantView(cx) {
    if (!this.goalsOn || Date.now() - this.viewAt < 60000) return;
    this.viewAt = Date.now();
    go(cx, async (cx) => this.readView(cx));
  }

  async readView(cx) {
    const ask = async (machine) => {
      const args = [...(machine ? ["--on", machine] : []), "planner", "view", "--json"];
      const r = await settle((a) => exec(CLI(), a), await exec(CLI(), detach(args)));
      return JSON.parse(r.stdout || "null");
    };
    try {
      let view = await ask(null), via = null;
      if (view?.configured && !view.runs_here && view.machine && view.machine !== "local") { via = view.machine; view = await ask(via); }
      if (!view || view.error) return;
      this.view = view;
      this.via = via;
      cx.notify();
    } catch {} // no planner to ask: goals are the tasks' own names
  }

  // The person's pinned tasks (shared "tasks.pinned": task keys), once a render.
  pins() {
    if (!this.frame) return new Set(pinnedKeys());
    return (this.frame.pins ??= new Set(pinnedKeys()));
  }

  // A pinned task that's archived or deleted drops out, once its list is read (a list not read yet,
  // on a machine out of reach or caught mid-write, keeps its pins).
  prunePins(placed, cx) {
    const pins = pinnedKeys();
    if (!pins.length) return;
    const have = new Set(placed.map((p) => taskKey(p.list, p.task)));
    const read = new Set(this.lists.map((l) => `${l.machine ?? ""}:${l.folder}`));
    const gone = new Set(pins.filter((k) => !have.has(k) && read.has(k.slice(0, k.lastIndexOf("#")))));
    if (gone.size) cx.timer.after(0, () => setShared(PINS, pinnedKeys().filter((k) => !gone.has(k))));
  }

  // The row's right-click menu (mods/tasks-menu): Pin / Unpin, at the pointer. Rows show no pin of
  // their own: a pinned task sits in the Pinned group.
  // A task not started yet also starts later (SHEP-38): a few times, and a scheduled one Start now and Unschedule
  // (core/menus.js taskMenu; the web's Other time… types any time, here the Assistant does).
  rowMenu(pin) {
    if (!pin.watch || !addonOn("browser")) return this.openRowMenu(pin, false);
    exec(`${appHome()}/bin/herdr-browser`, ["--own", "--task", pin.watch.label, "--running"])
      .then((r) => this.openRowMenu(pin, r.code === 0))
      .catch(() => this.openRowMenu(pin, false));
  }

  openRowMenu(pin, browser) {
    const items = taskMenu({ pinned: pin.on, status: pin.status, browser }).filter((x) => !x.typed && !x.web);
    // As tasks-menu draws it: a section per line or heading, 4 apart; a heading 28, a row 32.
    let height = 8, first = true;
    for (const x of items) {
      if ((x.sep || x.heading) && !first) height += 4;
      height += x.sep ? 0 : x.heading ? 28 : 32;
      first = false;
    }
    openOverlay({ mod: "tasks-menu", kind: "popup", at: "pointer", width: 220, height, props: { menu: "row", key: pin.key, on: pin.on,
      status: pin.status, machine: pin.machine, folder: pin.folder, ref: pin.ref, sub: pin.sub, ...(browser ? { watch: pin.watch } : {}) } });
  }

  // Ready = "looks done, your call": Review (opens the Accept card) is the person's one action here, at the row's end. It merges first when there is something to merge (herdr-task accept follows the merge
  // settings), else it's done. "Accepting…" while the Accept card's accept runs (shared
  // "tasks.accepting", accepting()).
  acceptButton(p, t) {
    const key = `${p.list.machine ?? ""}:${p.list.folder}:${refOf(p.list, p.task)}`;
    const busy = accepting(key);
    // Soft, as the chat header's Review: there is one per Ready row, so never the solid look.
    return h_flex().id(`accept-${key}`).h(24).px(10).flex_none().items_center().rounded(12).whitespace_nowrap()
      .text_size(TEXT.label).font_medium().text_color(t.foreground).bg(t.hover)
      .when(busy, (el) => el.opacity(0.6))
      .when(!busy, (el) => el.cursor_pointer().hover((s) => s.bg(t.selected))
        .on_click((_e, cx) => { cx.stop_propagation(); this.accept(p); cx.notify(); }))
      .child(busy ? "Accepting…" : "Review");
  }

  // Accept shows what you approve first: the Accept card (mods/accept-card) runs herdr-task
  // accept from its own Accept; the list reads the change as it reads any.
  accept(p, _cx) {
    return openOverlay({ mod: "accept-card", kind: "dialog", modal: true, width: 640, height: 640,
      props: { ref: refOf(p.list, p.task), folder: p.list.folder, machine: p.list.machine ?? null, title: p.task.title } });
  }

  // One row (as Skepr's web Tasks list), three parts with one job each:
  // - the glyph, level with the title, and under it, level with the second line, the time left
  //   ("2h", "<1m": short, in grey, centred on the glyph; wider than it, it overflows
  //   evenly, so the column and the titles never move);
  // - the text: the title owns the first line, cut only at its own end; under it one quiet line read
  //   left to right, never pushed apart: the task's id (dim, monospace), what it says now (why it
  //   needs you or what its agent does: at most 40 characters, cut at a word), then where it is after
  //   a dot (it gives way first);
  // - the end, centred on the row: the one thing to act on or watch: Review or an automation's next
  //   run (`meta`).
  // A row with nothing under its title is one line. Nothing shows on hover: no tooltips (SHEP-25).
  // `pin`: { key, on }: Pin / Unpin in the row's right-click menu.
  // `unblocks`: how many tasks this wait holds up, after the id (SF-39). A goal is read inside the task (its dialog's head), not
  // on its row (SF-185).
  line(id, { go, glyph, ref, title, sub, left, leftColor, dim, selected, meta, metaColor, where, action, pin, long, unblocks: held, priority, note, noteColor, warn, detail, who = null }, t) {
    // Every second line is at most 40 characters (herdr-task cuts an agent's own; this catches the
    // derived ones: a long queue, a check's message).
    const said = sub ? capital(sub) : null;
    // long: a permission's whole command, which its Allow must show: wrapped under the row, never cut
    const shown = said && !long ? fit(said) : null;
    const two = Boolean(ref) || Boolean(shown) || Boolean(where) || Boolean(long) || Boolean(note) || Boolean(who);
    // A waiting row (who): the second line is whose it is; the state word, its age and what it says go on a line
    // of their own, so none of them takes room from a name.
    const metaEl = meta && !who ? div().flex_none().whitespace_nowrap().text_size(TEXT.label).text_color(metaColor ?? t.dim).child(meta) : null;
    // A Ready row's Review sits after how long it has waited (SF-36).
    // Under a detail the buttons get a line of their own (SF-71: two of them would cut the status line short).
    const below = detail ? action : null;
    const act = detail ? null : action;
    const end = act && metaEl ? h_flex().flex_none().gap(8).items_center().child(metaEl).child(act) : act ?? metaEl;
    const row = h_flex().id(id).relative().flex_none().px(8).gap(12).items_center().rounded(RADIUS.card)
      .when(Boolean(selected) || Boolean(pin && this.isAdded(pin.machine, pin.folder, pin.ref)), (el) => el.bg(t.selected))
      .when(Boolean(pin), (el) => el.on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.rowMenu(pin); }))
      .when(Boolean(go), (el) => el.cursor_pointer().hover((s) => s.bg(selected ? t.selected : t.hover)).on_click((_e, cx) => { this.added = null; go(cx); cx.notify(); }));
    const mark = h_flex().w(14).h(20).flex_none().items_center().justify_center().child(glyph);
    const head = div().id(`${id}-title`).min_w(0).truncate().text_color(dim ? t.muted : t.foreground).child(title);
    if (!two) return row.h(32).child(mark).child(head.flex_1()).when(Boolean(end), (el) => el.child(end));
    // The words keep their room: where it is takes only what is left after them, and gives way first.
    // Who and where after the id, a dot between. The space gives way first, then what it is on; the role stays.
    const spaced = who?.on && where?.split(" · ").includes(who.on) ? null : who?.on;
    const parts = who ? [who.role && { key: "role", text: who.role, keep: true }, spaced && { key: "on", text: spaced, shrink: 1 },
      where && { key: "where", text: where, shrink: 1000 }].filter(Boolean) : [];
    const second = h_flex().h(16).min_w(0).gap(6).items_center().text_size(TEXT.label)
      .when(Boolean(priority), (el) => el.child(priorityMark(priority, t)))
      .when(Boolean(ref), (el) => el.child(div().flex_none().font_family(ID_FONT).text_size(ID_SIZE).text_color(who ? t.muted : t.dim).child(ref)))
      .when(Boolean(held), (el) => el.child(div().flex_none().text_color(t.muted).child(`unblocks ${held}`)))
      .when(Boolean(note), (el) => el.child(div().id(`${id}-note`).flex_shrink_1().min_w(0).truncate().text_color(noteColor ?? t.dim).child(`· ${note}`)))
      .when(Boolean(shown) && !who, (el) => el.child(div().id(`${id}-sub`).flex_shrink_1().min_w(0).truncate().text_color(warn ? red() : t.muted).child(shown)))
      .when(Boolean(where) && !who, (el) => el.child(div().flex_shrink(1000).min_w(0).truncate().text_color(t.dim)
        .child(ref || shown ? `· ${where}` : where)))
      .children(parts.map((p, i) => {
        const word = div().id(`${id}-${p.key}`).text_color(t.muted).when(p.keep, (el) => el.font_medium()).child(ref || i ? `· ${p.text}` : p.text);
        return p.keep ? word.flex_none() : word.flex_shrink(p.shrink).min_w(0).truncate();
      }));
    // a waiting row's third line: its state word and age first, so they survive the cut (a permission's whole command is
    // on a line of its own, below)
    const said3 = who ? [meta, long ? null : shown].filter(Boolean).join(" · ") : null;
    // The time left as tall as the second line (16), 2 under the glyph as the line is under the title.
    return row.py(8)
      .child(v_flex().w(14).flex_none().self_start().gap(2).child(mark)
        .when(Boolean(left), (el) => el.child(h_flex().w(14).h(16).items_center().justify_center().whitespace_nowrap()
          .font_family(ID_FONT).text_size(ID_SIZE).font_semibold().text_color(leftColor ?? t.muted).child(left))))
      .child(v_flex().flex_1().min_w(0).gap(2).child(h_flex().h(20).min_w(0).items_center().child(head.flex_1())).child(second)
        .when(Boolean(said3), (el) => el.child(div().id(`${id}-sub`).min_w(0).truncate().text_size(TEXT.label).text_color(warn ? waitColour("red") : t.muted).child(said3)))
        .when(Boolean(long), (el) => el.child(div().id(`${id}-long`).min_w(0).text_size(TEXT.label).text_color(t.muted).child(said)))
        .when(Boolean(detail), (el) => el.child(div().id(`${id}-detail`).min_w(0).text_size(TEXT.label).text_color(t.muted).child(detail)))
        .when(Boolean(below), (el) => el.child(h_flex().id(`${id}-actions`).min_w(0).pt(4).child(below))))
      .when(Boolean(end), (el) => el.child(end));
  }

}

// A row's priority (SF-42), before its id: 1 to 3 of 3 bars, urgent a filled grey square (red is for what waits on the person).
const priorityMark = (p, t) => p === "urgent"
  ? h_flex().w(11).h(11).flex_none().items_center().justify_center().rounded(3).bg(t.muted).text_color(t.background).text_size(9).font_semibold().child("!")
  : h_flex().h(10).flex_none().items_end().gap(1).children([1, 2, 3].map((n) => div().w(3).h(1 + n * 3).flex_none().rounded(1)
      .bg(n <= priorityBars(p) ? t.muted : t.border)));

const searchKey = (t) => h_flex().h(18).px(5).mr(3).flex_none().items_center().rounded(4).border_1().border_color(t.border)
  .font_family(ID_FONT).text_size(TEXT.id).text_color(t.dim).child("F");

// Esc in a search field (key context `context`) clears it: the "<context>_clear" action.
const boundSearch = new Set();
function bindSearchKeys(cx, context) {
  if (boundSearch.has(context)) return;
  boundSearch.add(context);
  try { cx.bind_keys([{ keystroke: "escape", action: `${context}_clear`, context: `${context} > Input` }]); } catch {}
}

// An agent's name: the one it was given (hc --name), else its program's.
function agentName(address) {
  const k = terminals().find((x) => x.address === address);
  return k?.name || k?.program?.name || "Agent";
}

// A click opens the task in its own dialog (SF-78, task-dialog.js; where Herdr opens none, this panel's task view).
// Never a side chat. want: { terminal (its agent, live or its last one; null: never started), task (its id), title,
// key ({ machine, folder, slug, id }), log ({ path, kind }: an ended agent's own log), note (why one never started
// waits) }, shared as "tasks.thread".
const openThread = ({ terminal = null, task = null, title = null, key = null, log = null, note = null }) =>
  void openTaskDialog({ terminal, task, title, key, log, note });

// What an open permission's row holds besides its text: the row, the card's head, title and buttons.
const ASK_REST = 200;

// Where a wait stands among the requests as drawn, each section's heading before its rows.
function inSectionsIndex(items, is) {
  return inSections(items ?? []).flatMap((s) => [null, ...s.items]).findIndex((x) => x && is(x));
}

// The Accept card's accept under way (shared "tasks.accepting" = { "<machine>:<folder>:<ref>": at },
// mods/accept-card): its row says "Accepting…". One older than 10 minutes was left by a quit.
function accepting(key) {
  const at = shared("tasks.accepting")?.[key];
  return typeof at === "number" && Date.now() - at < 600000;
}

// Colour is only for what waits on the person, red (a question, an error) or green (ready), in the session words' own two
// colours; work, blocks and times are grey (SF-185).
const waitColour = (tone) => toneHex(tone, settings()?.dark !== false);

// Needs you's mark, whatever is needed: Skepr's red dot. What is needed shows in the row's words only.
// The kit's dot, 8px, in the 14px box every mark has.
const waitDot = (tone) => div().size(14).flex_none().flex().items_center().justify_center()
  .child(svg("mods/tasks/v5/dot.svg").size(8).flex_none().text_color(waitColour(tone)));
const needDot = () => waitDot("red");

// A status icon of the design kit (v5/), 16px.
const statusIcon = (name, colour) => svg(`mods/tasks/v5/${name}.svg`).size(16).flex_none().text_color(colour);

// What a task's agent last said (core/tasks.js reportOf), with the progress its own terminal reports.
export function reportOf(task, section, live = []) {
  return report(task, section, ownProgress(live.map((a) => a.address)));
}

guardStart(Tasks);
