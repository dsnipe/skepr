// A task's chat, head and foot, in its dialog (SF-78, task-dialog.js; never a side chat), and the same inside the
// Tasks panel where Herdr opens no dialog.
// The layout's "tasks" stack holds the list ("tasks-list", mod tasks) and this view
// ("tasks-thread", a column): a header ("tasks-thread-head", mod chat with props { panel: true,
// head: true }: ‹ Tasks back to the list, the task, its worker's status, Accept and the main
// chat's Chat / Terminal switch) over a stack ("tasks-thread-body") of the worker's chat
// ("tasks-thread-chat", mod chat with props { panel: true }: a nested Chat made again for each
// worker) and its raw terminal ("tasks-thread-term", a layout terminal block). A task worker has
// no pane or tab, and none is made: the terminal block shows it where it runs.
// Which worker: shared "tasks.thread" = { terminal, task, title, at } (openTaskThread()). The
// Tasks list sends every task this way, with { key: { machine, folder, slug, id } } too: an
// ended task's last agent (its chat read from { log: { path, kind } }, with Resume) or, never
// started (terminal null), a { note } saying why it waits (mods/tasks target()).
// A Ready task (its worker said ready) gets Accept in the header, as its row in the list does:
// the person's one action on tasks (herdr-task accept: merges first when there's something to
// merge, else done). The task's record is read from its list file (its herdr.task label).
// Beside the chat and terminal the body stack holds the task's Brief (this mod, props { brief: true }), Pull request (mods/task-pr), its
// Artifacts (mods/task-artifacts) and its Browser (mods/task-browser: a live viewer in a terminal
// block of its own), picked in the header's second row, as Skepr's
// task side panel. All are one switcher (only one shows at a time), the main chat's header switch
// (ui.js segmented); Pull request only once the task has one. They show the task the header
// publishes (shared "tasks.thread.where", from its record: lib/taskwhere.js).

// In the dialog the same copies of this mod draw its head, chat and foot (props().dialog), and the panel's copies stay
// empty.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { shared, setShared, run, theme, exec, appHome, home, readTextFile, writeTextFile, notify, layout, openOverlay, closeOverlay } from "herdr";
import { openDialog, openTaskDialog, showTab, closeTaskDialog, dialogClosed, focusTerminal, unstarted, live as terminalLive } from "./task-dialog.js";
import { terminals, agents } from "./live.js";
import { taskDot, ownProgress, estimated } from "./dot.js";
import { afterIds, busyAgain, onIt, readyWait, quietWords, turnWords, goalName, goalTag, STATUS, titleLine } from "./core/tasks.js";
import { button, segmented, TEXT, RADIUS, toast, plainError } from "./ui.js";
import { on as addonOn } from "./addons.js";
import { artifactCli, openViewer } from "./artview.js";
import { literal } from "./core/chat-view.js";
import { linkedMarkdown } from "./file-links.js";
import { briefView, NO_BRIEF } from "./core/task-brief.js";
import { GREP, publishedIds, taskArtifacts } from "./core/task-artifacts.js";
import { SH } from "./core/paths.js";
import { dirs } from "./dirs.js";
import { Once } from "./once.js";
import { every, go } from "./repeat.js";

// The task header's shared left edge, and task ids in the Tasks list's monospace (mods/tasks).
const EDGE = 12, ID_FONT = "JetBrains Mono";

export const STACK = "tasks", LIST = "tasks-list", THREAD = "tasks-thread";
export const BODY = "tasks-thread-body", CHAT = "tasks-thread-chat", TERM = "tasks-thread-term";
export const PR = "tasks-thread-pr";
export const BROWSER = "tasks-thread-browser";
// The task's Artifacts (mods/task-artifacts, SHEP-60): what its agent and its helpers made.
export const ARTIFACTS = "tasks-thread-artifacts";
// The task's brief as written, with its facts (SF-292, core/task-brief.js).
export const BRIEF = "tasks-thread-brief";
// How often it is read again while it shows (a herdr-task show).
const BRIEF_EVERY = 15000;
// Past this a brief scrolls by itself, drawing only what shows, and its facts stay under it.
const LONG_BRIEF = 8000;
// How often its artifacts are looked for again while it shows (a python start and a grep of its logs).
const ARTS_EVERY = 15000;

// A task's goal beside its title (SF-62).
const goalChip = (id, goal, t) => div().id(id).flex_none().h(18).px(7).flex().items_center().rounded(9).bg(t.selected)
  .text_size(11).text_color(t.muted).child(goalTag(goal));

function find(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const c of node.children ?? []) { const hit = find(c, id); if (hit) return hit; }
  return null;
}

// The chat shown inside, for its cleanup: a nested view gets no close() of its own.
export const inner = { chat: null };

// Which task a "tasks.thread" names: its agent's terminal, else its key (one never started).
const wantId = (w) => (w ? w.terminal ?? (w.key ? `${w.key.machine ?? ""}:${w.key.slug}#${w.key.id}` : null) : null);

export function openTaskThread(terminal, task, title) {
  openTaskDialog({ terminal, task: task ?? null, title: title ?? null });
}

export const backToTasks = () => { closeTaskDialog(); run("layout.select", { stack: STACK, child: LIST }); };

// Chat / Terminal: which the view shows now (the body stack's child).
export const terminalShown = () => find(layout(), BODY)?.active === TERM;
export const showWorkerChat = () => run("layout.select", { stack: BODY, child: CHAT });
// A task's browser, where its agent asks for the person (the chat's "Open browser"): in the open dialog or the panel's
// task view when that shows this task, else its dialog opened on it. It has no tab (SF-291): the head leads back.
export function openTaskBrowser(terminal, task = null, title = null) {
  const shownTask = shared("tasks.thread")?.terminal === terminal;
  if (openDialog() && shownTask) return void showTab("browser");
  if (shownTask && !shared("tasks.thread")?.dialog && find(layout(), THREAD)) return void run("layout.select", { stack: BODY, child: BROWSER });
  openTaskDialog({ terminal, task, title }, "browser");
}
// Asks the header for the worker's terminal (the chat's own "Open terminal", a slash menu): it
// has the timers the swap waits on. Shared "tasks.thread.termreq" = { terminal, at }.
export function requestWorkerTerminal(terminal) {
  if (openDialog() && shared("tasks.thread")?.terminal === terminal) return void showTab("term");
  setShared("tasks.thread.termreq", { terminal, at: Date.now() });
}

// The terminal block shows the worker: an edit of that one block in the layout's file (a mod
// can't draw a terminal, and a layout block can show any core terminal without giving it a pane;
// not layout.set, as the Artifacts sidebar explains). Only if the file is unchanged since it was
// read; else read again. Then Herdr reads the file (under a second): wait for the block.
async function pointTerm(addr, cx) {
  const path = `${appHome()}/layouts/${shared("layout")}.json`;
  for (let i = 0; ; i++) {
    const text = await readTextFile(path);
    const tree = JSON.parse(text ?? "null"), body = find(tree, BODY);
    if (!body) throw new Error("This layout has no task terminal.");
    const node = { id: TERM, type: "block", content: { terminal: addr } };
    const at = body.children.findIndex((c) => c.id === TERM);
    if (at < 0) body.children.push(node); else body.children[at] = node;
    try { await writeTextFile(path, JSON.stringify(tree, null, 2), text); break; }
    catch (e) { if (i >= 2) throw e; }
  }
  for (let i = 0; i < 30 && find(layout(), TERM)?.content?.terminal !== addr; i++) await new Promise((r) => cx.timer.after(100, () => r()));
  if (find(layout(), TERM)?.content?.terminal !== addr) throw new Error("Herdr didn't load the layout with this terminal.");
}

export class PanelHost {
  // Two copies: the header (head: true) and the body, which holds the nested chat; in the task's dialog also a foot.
  constructor(Chat, p) {
    this.Chat = Chat;
    this.head = p?.head === true;
    this.foot = p?.foot === true;
    this.brief = p?.brief === true;
    this.shownBrief = null; // the brief copy's: { view } or { error }
    this.dialog = p?.dialog === true;
    this.overlay = p?.overlay ?? null;
    this.termReqAt = shared("tasks.thread.termreq")?.at ?? null;
    this.restartReqAt = shared("chat.restartreq")?.at ?? null;
    this.busy = false;     // the header's swap to the terminal, under way
    this.cur = null;
    this.entity = null;
    this.swapping = false;
    this.rec = null;       // the shown worker's task record (its list file's entry), or null
    this.accepting = false;
    this.ticks = 0;
  }

  // The worker's task: { machine, slug, id } from its herdr.task label ("<slug>#<id>"), or null.
  taskOf(addr) {
    const key = terminals().find((k) => k.address === addr)?.labels?.["herdr.task"];
    const [slug, id] = String(key ?? "").split("#");
    return key && slug && id ? { machine: addr.includes("/") ? addr.split("/")[0] : null, slug, id: Number(id) } : null;
  }

  // The task's record from its list file, or null.
  async readRec(addr, cur) {
    // A terminal gone from the core has no labels left: the task's key, as the list sent it.
    let k = (addr && this.taskOf(addr)) || cur?.key || null;
    // A chip in a chat knows its task's folder, not its list's file: herdr-task says which.
    if (k && !k.slug && k.folder) {
      const out = await exec("herdr-task", [...(k.machine ? ["--on", k.machine] : []), "where", "--json", "--folder", k.folder]).catch(() => null);
      let slug = null;
      try { slug = JSON.parse(out?.stdout || "null")?.slug ?? null; } catch {}
      k = slug ? { ...k, slug } : null;
    }
    let rec = null;
    if (k) {
      const text = k.machine
        ? (await exec("sh", ["-c", SH + 'cat "$SHEP_TASKS/$1.json"', "sh", k.slug], { on: k.machine }).catch(() => null))?.stdout
        : await readTextFile(`${dirs().tasks}/${k.slug}.json`).catch(() => null);
      try {
        const d = JSON.parse(text || "null");
        const t = d?.tasks?.find((x) => x.id === k.id);
        // waitsFor: it is queued behind another task (the blocked mark)
        rec = t ? { ...t, waitsFor: afterIds(d, t, k.machine).length > 0, title: titleLine(t.title), folder: d.folder, machine: k.machine, ref: d.prefix ? `${d.prefix}-${t.id}` : String(t.id) } : null;
      } catch {}
    }
    return rec;
  }

  // Reads its task's record again (cheap: one small file; another machine's less often).
  async loadTask(addr, cx) {
    const cur = this.cur;
    const rec = await this.readRec(addr, cur);
    if (this.cur !== cur) return;
    // Where the task's side views look (taskwhere.js): its worktree, else its list's folder.
    if (this.head) {
      const w = rec ? { terminal: addr, ref: rec.ref, folder: rec.worktree || rec.folder || null, machine: rec.machine ?? null,
        branch: rec.branch ?? null, base: rec.base ?? null, start: rec.start ?? null, pr: rec.pr ?? null } : null;
      if (JSON.stringify(w) !== JSON.stringify(shared("tasks.thread.where") ?? null)) setShared("tasks.thread.where", w);
    }
    if (JSON.stringify(rec) !== JSON.stringify(this.rec)) { this.rec = rec; cx.notify(); }
    if (this.head && rec && (this.dialog || find(layout(), ARTIFACTS)) && addonOn("artifacts")) this.loadArts(rec, addr, cx);
  }

  // Its artifacts (core/task-artifacts.js, as the web's Artifacts tab finds them): its folder's list (herdr-artifact,
  // on its machine), and what its agents' chat logs say they published (grep there), for shared
  // "tasks.thread.artifacts" = { terminal, ref, machine, list: [{ id, title, v, at, proof }] }: the header counts
  // them, mods/task-artifacts lists them. Again every ARTS_EVERY while the task shows; at once for another task.
  async loadArts(rec, addr, cx) {
    const key = `${rec.machine ?? ""}|${rec.folder}|${rec.ref}`;
    if (this.artsKey === key && Date.now() - this.artsAt < ARTS_EVERY) return;
    const n = (this.artsOnce ??= new Once(2 * 60000)).take();
    if (!n) return;
    try {
      const on = rec.machine ?? null;
      const out = await artifactCli(on, ["list", "--folder", rec.folder]).catch(() => null);
      const arts = Array.isArray(out?.artifacts) ? out.artifacts : [];
      const logs = (Array.isArray(rec.agents) ? rec.agents : []).map((a) => a.log).filter((x) => typeof x === "string");
      const said = logs.length ? await exec("grep", ["-ohE", GREP, ...logs], on ? { on } : {}).catch(() => null) : null;
      const ids = taskArtifacts(arts, { ref: rec.ref, folder: rec.folder, machine: null, agents: rec.agents, proof: rec.proof?.id ?? null }, publishedIds(said?.stdout));
      const list = ids.map((id) => arts.find((a) => a.id === id)).map((a) => ({ id: a.id, title: a.title, v: a.version, at: a.at, proof: a.id === rec.proof?.id }));
      if (!this.artsOnce.fresh(n)) return; // a later read has answered
      const v = { terminal: addr ?? null, ref: rec.ref, machine: on, list };
      if (this.cur?.terminal === v.terminal && JSON.stringify(v) !== JSON.stringify(shared("tasks.thread.artifacts") ?? null)) setShared("tasks.thread.artifacts", v);
      this.artsKey = key;
      this.artsAt = Date.now();
    } finally {
      this.artsOnce.done(n);
    }
    cx.notify();
  }

  // Ready and nothing in the way (as the list's Ready group): not asking, no problem, not already merging, not
  // back at work.
  acceptable(st, addr) {
    const r = this.rec;
    return Boolean(r && r.state === "ready" && !r.attention && st !== "blocked" && !readyWait(r, [addr]))
      && !this.again(st, addr);
  }

  // Its worker took up work again since it said ready (core/tasks.js busyAgain()): Working, no Accept.
  again(st, addr, known) {
    const r = this.rec, k = known !== undefined ? known : addr ? terminals().find((x) => x.address === addr) : null;
    return Boolean(r && k) && busyAgain(r, [{ address: addr, status: st, turn: k.turn, role: k.labels?.["herdr.role"] ?? "worker" }]);
  }

  // Accept shows what you approve first: the Accept card (mods/accept-card) runs herdr-task
  // accept from its own Accept; the header reads the task again on its timer.
  accept(_cx) {
    const r = this.rec;
    openOverlay({ mod: "accept-card", kind: "dialog", modal: true, width: 640, height: 640,
      props: { ref: r.ref, folder: r.folder, machine: r.machine ?? null, title: r.title } });
  }

  // Another worker asked for: the old chat is closed and released, a new one made for it.
  async swap(want, cx) {
    const old = this.entity, oldChat = inner.chat;
    this.entity = null;
    inner.chat = null;
    if (old) {
      try { await oldChat?.close(cx); } catch {}
      old.release();
    }
    this.cur = want;
    this.rec = null;
    this.loadTask(want?.terminal, cx);
    if (want?.terminal) this.entity = cx.new(this.Chat, { inner: true, thread: true, terminal: want.terminal, task: want.task, title: want.title,
      log: want.log ?? null, key: want.key ?? null, detaches: this.dialog });
    this.swapping = false;
    cx.notify();
  }

  async close(cx) {
    if (this.head && this.dialog) dialogClosed(this.overlay);
    if (!this.head && !this.foot && !this.brief) await inner.chat?.close(cx);
  }

  // The task's status dot, by the Tasks list's rules (mods/tasks place()): its record, then its
  // worker's own status. Nothing (an empty spot the dot's size) until its record is read.
  dot(st, addr, known) {
    const r = this.rec;
    if (!r) return div();
    const k = known !== undefined ? known : addr ? terminals().find((x) => x.address === addr) : null;
    const live = k?.state === "live";
    const last = r.agents?.[r.agents.length - 1];
    const starting = !last?.ended && Date.now() - Math.max(0, ...[r.started, last?.at].filter((x) => typeof x === "number")) < 90000;
    // A problem (failing checks) its worker is on (core/tasks.js onIt()): Working; nobody on it: Needs you.
    const fixing = r.attention && onIt(r, live ? [{ address: addr, status: st, turn: k?.turn, role: k?.labels?.["herdr.role"] ?? "worker" }] : []);
    const s = ["todo", "queued", "scheduled", "done"].includes(r.state) ? r.state
      : (r.attention && !fixing) || st === "blocked" || r.retry?.over ? "needs"
      : fixing ? "working"
      : r.state === "ready" && !this.again(st, addr, k) ? (readyWait(r, live ? [addr] : []) ? "working" : "ready")
      : st === "working" || r.retry || starting ? "working" : "needs";
    return taskDot(s === "queued" && r.waitsFor ? "blocked" : s, { pct: ownProgress([addr])?.pct ?? r.progress?.done, halo: true });
  }

  status(addr) {
    const a = agents().find((x) => x.address === addr);
    if (a) return a.status;
    const k = terminals().find((x) => x.address === addr);
    return ["working", "blocked", "done", "idle"].includes(k?.status) ? k.status : null;
  }

  // Chat → Terminal: the body stack shows the worker's terminal block, pointed at it first, and
  // the keyboard goes to it (typing reaches the worker, as in the main chat's Terminal).
  toTerminal(addr, cx) {
    if (this.busy) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (find(layout(), TERM)?.content?.terminal !== addr) await pointTerm(addr, cx);
        // A worker that ended (also while the layout loaded, SF-123) has no terminal to focus: its chat stays to read, no "no such pane" error.
        if (!terminalLive(addr)) showWorkerChat();
        else { run("layout.select", { stack: BODY, child: TERM }); focusTerminal(addr); }
      } catch (e) {
        toast({ title: "Terminal didn't open", body: plainError(e), level: "error" });
      }
      this.busy = false;
      cx.notify();
    });
  }

  // In place of the switcher while the task's browser shows (no tab of its own, SF-291): the way back to its chat.
  awayRow(t, back) {
    return h_flex().id("thread-away").h(28).gap(8).items_center()
      .child(h_flex().id("thread-away-back").h(26).pl(4).pr(10).gap(2).flex_none().items_center().rounded(13).cursor_pointer()
        .text_size(TEXT.label).text_color(t.foreground).bg(t.hover).hover((s) => s.bg(t.selected))
        .on_click((_e, cx) => { cx.stop_propagation(); back(cx); })
        .child(svg("mods/workspace-chrome/chevron-left.svg").size(14).flex_none())
        .child("Chat"))
      .child(div().flex_none().text_size(TEXT.label).text_color(t.dim).child("Browser"));
  }

  // Chat | Terminal | Pull request | Artifacts: the main chat's header switch
  // (ui.js segmented, as mods/pane-chat). segs: { key, label, on, dead (can't open now), fn }.
  switcher(t, segs) {
    return segmented("thread-mode", segs.map((x) => [x.key, x.label, { disabled: x.dead }]),
      segs.find((x) => x.on)?.key ?? null, (v, _e, cx) => segs.find((x) => x.key === v)?.fn(cx));
  }

  render(cx) {
    if (this.foot) return this.renderFoot();
    // The Tasks panel's own copies, while the task is in its dialog: nothing to show, no chat of their own. One sent
    // here instead (lib/task-dialog.js: the dialog didn't open) is drawn there, as is one from an older copy of a mod
    // (no flag); restarting the window after an update leaves only the new ones.
    if (!this.dialog && shared("tasks.thread")?.dialog) {
      if (this.entity && !this.swapping) { this.swapping = true; cx.timer.after(0, (cx) => go(cx, async (cx) => this.swap(null, cx))); }
      // Left inside a task when the dialog opened (an update): back to the list, or the panel would be blank.
      if (this.head && find(layout(), STACK)?.active === THREAD) cx.timer.after(0, () => run("layout.select", { stack: STACK, child: LIST }));
      return div();
    }
    if (this.brief) return this.renderBrief(cx);
    return !this.head ? this.renderBody(cx) : this.dialog ? this.renderDialogHead(cx) : this.renderHead(cx);
  }

  // The Brief tab (SF-292): read when it shows, by itself, so no list carries briefs.
  renderBrief(cx) {
    const want = shared("tasks.thread") ?? null;
    if (wantId(want) !== wantId(this.cur)) {
      this.cur = want;
      this.shownBrief = null;
      cx.timer.after(0, (cx) => go(cx, async (cx) => this.loadBrief(cx)));
    }
    if (!this.briefPolling) {
      this.briefPolling = true;
      every(cx, BRIEF_EVERY, (cx) => (this.cur ? go(cx, async (cx) => this.loadBrief(cx)) : null));
    }
    const t = theme();
    const root = v_flex().id("task-brief").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(TEXT.body);
    const v = this.shownBrief?.view;
    if (!v) return root.items_center().justify_center().px(18).text_size(TEXT.label).text_color(t.dim)
      .child(this.shownBrief?.error ?? (want ? "Reading the brief…" : "Pick a task to see its brief."));
    const changed = v.changed ? div().id("task-brief-changed").flex_none().text_size(TEXT.label).text_color(t.muted).child(v.changed) : null;
    const long = v.brief.length > LONG_BRIEF;
    const text = v.brief ? linkedMarkdown("task-brief-text", literal(v.brief), this.shownBrief)
      : div().id("task-brief-none").text_color(t.dim).child(NO_BRIEF);
    const facts = v_flex().id("task-brief-facts").w_full().gap(4).text_size(TEXT.label).text_color(t.muted)
      .children(v.facts.map((f) => this.briefFact(t, f, cx)));
    if (!long) return root.child(v_flex().id("task-brief-scroll").flex_1().min_h(0).overflow_y_scroll().p(EDGE).gap(14)
      .when(Boolean(changed), (el) => el.child(changed))
      .child(div().w_full().flex_none().child(text))
      .child(div().w_full().flex_none().pt(10).border_t(1).border_color(t.border).child(facts)));
    return root
      .when(Boolean(changed), (el) => el.child(div().flex_none().px(EDGE).pt(EDGE).child(changed)))
      .child(div().flex_1().min_h(0).p(EDGE).child(text.scrollable(true)))
      .child(v_flex().id("task-brief-under").flex_none().max_h(180).overflow_y_scroll().px(EDGE).py(10).border_t(1).border_color(t.border).child(facts));
  }

  // One quiet line under the brief; the pull request and the proof open.
  briefFact(t, f) {
    const line = div().id(`task-brief-${f.key}`).w_full().min_w(0).child(f.text);
    if (!f.url && !f.artifact) return line;
    const machine = this.shownBrief?.machine ?? null;
    return line.cursor_pointer().text_color(t.accent).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (f.url) return void cx.open_url(f.url);
        cx.spawn(async () => openViewer({ id: f.artifact, title: f.text.replace(/^Proof: /, ""), machine, modal: true }));
      });
  }

  // `herdr-task show` on the task's own machine, so a task elsewhere reads the same; a read that fails says why.
  async loadBrief(cx) {
    const cur = this.cur, addr = cur?.terminal ?? null;
    const n = (this.briefOnce ??= new Once(2 * 60000)).take();
    if (!n) return;
    let next = null;
    try {
      const rec = await this.readRec(addr, cur);
      const machine = rec?.machine ?? cur?.key?.machine ?? (addr?.includes("/") ? addr.split("/")[0] : null);
      const ref = rec?.ref ?? cur?.task, folder = rec?.folder ?? cur?.key?.folder;
      const out = ref && folder
        ? await exec("herdr-task", [...(machine ? ["--on", machine] : []), "show", String(ref), "--folder", folder, "--json"]).catch((e) => ({ code: 1, stderr: String(e?.message ?? e) }))
        : null;
      let shown = null;
      try { shown = JSON.parse(out?.stdout || "null"); } catch {}
      if (shown && out.code === 0 && !shown.error) next = { view: briefView(shown), machine, folder: shown.worktree || rec?.worktree || folder };
      else next = { error: `Couldn't read the brief${machine ? ` on ${machine}` : ""}: ${shown?.error || out?.stderr?.trim().split("\n").pop() || "its task wasn't found"}` };
    } finally {
      this.briefOnce.done(n);
    }
    // Read for a task no longer shown: the one shown now is read instead (its own read found this one running).
    if (this.cur !== cur) return this.loadBrief(cx);
    // A failed read keeps what was read before.
    if (next.error && this.shownBrief?.view) return;
    if (JSON.stringify(next) === JSON.stringify(this.shownBrief)) return;
    this.shownBrief = next;
    cx.notify();
  }

  // Under a terminal in the dialog (the worker's, or its browser's): Esc is the terminal's, so this says how to close.
  renderFoot() {
    const t = theme();
    return h_flex().id("task-dialog-foot").size_full().px(EDGE).items_center().bg(t.background).border_t(1).border_color(t.border)
      .text_size(TEXT.label).text_color(t.dim)
      .child(div().min_w(0).truncate().child("Esc goes to the terminal. To close: ✕, or click outside."));
  }

  // Looks again at the shown task's record, every 3 s while one shows (12 s on another machine); in the dialog, a
  // running Browser viewer is kept wanted (it ends by itself once nobody touches its .view file).
  watch(cx) {
    if (this.polling) return;
    this.polling = true;
    every(cx, 3000, (cx) => {
      const addr = this.cur?.terminal, key = this.cur?.key;
      const remote = addr ? addr.includes("/") : Boolean(key?.machine);
      return (addr || key) && (!remote || ++this.ticks % 4 === 0) ? go(cx, async (cx) => this.loadTask(addr, cx)) : null;
    });
    // apart from the read, which may take long: the viewer ends after 15 s without this
    every(cx, 3000, (cx) => {
      const addr = this.cur?.terminal;
      // Its minutes left count down: a redraw every 30 s while it reports some.
      if (this.rec?.progress && (this.redraws = (this.redraws ?? 0) + 1) % 10 === 0) cx.notify();
      const d = this.dialog ? openDialog() : null;
      if (d?.view && addr) {
        const label = terminals().find((k) => k.address === addr)?.labels?.["herdr.task"];
        const name = String(label ?? "").replace(/[^A-Za-z0-9_-]/g, "-").replace(/-+/g, "-").replace(/^-/, "").replace(/-$/, "");
        if (name) exec("touch", [`${dirs().browser}/${name}.view`]).catch(() => {});
      }
    });
  }

  // Which task shows changed: its record is read again.
  follow(want, cx) {
    if (wantId(want) === wantId(this.cur)) return;
    this.cur = want;
    this.rec = null;
    cx.timer.after(0, (cx) => go(cx, async (cx) => this.loadTask(want?.terminal, cx)));
  }

  // The dialog's head (SF-78): the task's dot, id, title and goal with the X, what it says now, then the tabs. No Accept:
  // Review opens from the task's row.
  renderDialogHead(cx) {
    const want = shared("tasks.thread") ?? null;
    this.follow(want, cx);
    this.watch(cx);
    const t = theme();
    const addr = want?.terminal ?? null;
    // Herdr's list is copied by each call: asked for once here, and by the dot's progress.
    const k = addr ? terminals().find((x) => x.address === addr) : null;
    const live = k?.state === "live";
    const st = k && ["working", "blocked", "done", "idle"].includes(k.status) ? k.status : null;
    const d = openDialog();
    const tab = d?.tab ?? "chat";
    // Another agent took over (a restart, Resume) while the Terminal shows: the dialog follows it.
    if (tab === "term" && d.terminal !== addr && live) cx.timer.after(0, () => showTab("term"));
    // Its agent ended under the Terminal: back to its chat, which stays to read.
    if (tab === "term" && !live) cx.timer.after(0, () => showTab("chat", null, false));
    const hasPr = Boolean(this.rec?.pr) || (addr && shared("tasks.thread.pr")?.terminal === addr);
    if (tab === "pr" && !hasPr && this.rec) cx.timer.after(0, () => showTab("chat"));
    const to = (key) => () => showTab(key);
    const segs = [
      { key: "chat", label: "Chat", on: tab === "chat", fn: to("chat") },
      // only a task has a brief (SF-292): a session opened here isn't one
      ...(this.isTask(want) ? [{ key: "brief", label: "Brief", on: tab === "brief", fn: to("brief") }] : []),
      { key: "term", label: "Terminal", on: tab === "term", dead: !live, fn: to("term") },
      ...(hasPr ? [{ key: "pr", label: "Pull request", on: tab === "pr", fn: to("pr") }] : []),
      ...(addonOn("artifacts") ? [{ key: "artifacts", label: this.artsLabel(want), on: tab === "artifacts", fn: to("artifacts") }] : []),
    ];
    const r = this.rec;
    const title = titleLine(want?.title) || r?.title || "";   // the id beside it stands in for none
    const goal = goalName(r?.goal);
    const says = this.reportLine(st, t, k) ?? (r ? div().text_size(TEXT.label).text_color(t.dim).child(r.archived ? "Archived" : STATUS[r.state === "running" ? "working" : r.state] ?? "") : null);
    const id = want?.task ?? r?.ref ?? null;
    return v_flex().id("task-dialog-head").size_full().pt(12).pb(10).gap(10).bg(t.background).text_color(t.foreground).border_b(1).border_color(t.border)
      .child(v_flex().flex_none().px(EDGE).gap(2)
        .child(h_flex().h(24).min_w(0).gap(8).items_center()
          .child(h_flex().w(16).flex_none().items_center().justify_center().child(this.dot(st, addr, k)))
          .when(Boolean(id), (el) => el.child(div().flex_none().font_family(ID_FONT).text_size(TEXT.label).text_color(t.dim).child(String(id))))
          .child(div().id("task-dialog-title").flex_1().min_w(0).truncate().text_size(TEXT.title).font_medium().child(title))
          .when(Boolean(goal), (el) => el.child(goalChip("task-dialog-goal", goal, t)))
          .child(div().id("task-dialog-close").flex_none().size(24).flex().items_center().justify_center().rounded(RADIUS.control).cursor_pointer()
            .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); if (!closeTaskDialog() && this.overlay) closeOverlay(this.overlay); })
            .child(svg("mods/chat/x.svg").size(14).flex_none())))
        .child(h_flex().h(16).pl(24).min_w(0).items_center()
          .child(div().flex_1().min_w(0).when(Boolean(says), (el) => el.child(says)))))
      .child(h_flex().id("task-dialog-tabs").flex_none().px(EDGE).overflow_x_scroll()
        .child(tab === "browser" ? this.awayRow(t, () => showTab("chat", null, false)) : this.switcher(t, segs)));
  }

  // The body: the worker's chat (its terminal is the layout's own block beside it).
  renderBody(cx) {
    const want = shared("tasks.thread") ?? null;
    if (wantId(want) !== wantId(this.cur) && !this.swapping) {
      this.swapping = true;
      cx.timer.after(0, (cx) => go(cx, async (cx) => this.swap(want, cx)));
    }
    // The model picker's Restart (shared "chat.restartreq"): a nested view isn't drawn again
    // when shared state changes, so the chat is asked to; it checks whether it's for it.
    const rr = shared("chat.restartreq");
    if (this.entity && rr?.at && rr.at !== this.restartReqAt) {
      this.restartReqAt = rr.at;
      const e = this.entity;
      cx.timer.after(0, (cx) => cx.notify(e));
    }
    const t = theme();
    return this.entity
      ? v_flex().id("task-thread").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(TEXT.body).child(this.entity)
      : v_flex().id("task-thread").size_full().items_center().justify_center().px(18).bg(t.background).text_size(TEXT.label).text_color(t.dim)
        .child(want?.note ?? (want ? "Opening…" : "Pick a task to see its chat."));
  }

  // The worker's report (herdr-task status) or a provider retry's line, under the title (as its
  // Tasks row): the words give way first, so the minutes never get cut off. While it waits on the
  // person it's frozen, its % at the end instead.
  reportLine(st, t) {
    const r = this.rec, addr = this.cur?.terminal;
    // SF-52: not at work, the summary of its agent's last turn ("4 m 10 s, 12 tools, 1 error") in place of a report
    const last = r && r.state !== "running" && st !== "working" && !r.archived ? turnWords(r.turn) : null;
    if (!r || r.state !== "running") return last ? h_flex().id("thread-report").w_full().min_w(0).items_center().text_size(TEXT.label).text_color(t.dim)
      .child(div().min_w(0).truncate().child(last)) : null;
    let text = null, end = null, paused = false;
    if (r.retry && r.retry.address === addr && !r.retry.over && st !== "blocked") {
      text = r.retry.due > Date.now() ? `${r.retry.reason} · Retry in ${Math.max(1, Math.ceil((r.retry.due - Date.now()) / 60000))}m` : `${r.retry.reason} · Retrying`;
    } else if (r.progress?.text) {
      const p = r.progress;
      text = p.text;
      paused = st !== "working";
      if (paused) end = typeof p.done === "number" ? `${p.done}%` : null;
      else if (estimated(p)) {
        const rem = Math.max(0, p.left - ((p.paused_at ?? Date.now()) - (p.at ?? Date.now())));
        const n = rem < 60000 ? 0 : Math.ceil(rem / 60000);
        end = n < 1 ? "<1 min" : n < 60 ? `~${n} min` : `~${Math.round(n / 60)} h`;
      }
    }
    // SF-52: working with no tool call for 3 minutes or more: "Quiet 3 m", first among the quiet words at the end
    const quiet = st === "working" ? quietWords(r) : null;
    if (!text && quiet) return h_flex().id("thread-report").w_full().min_w(0).items_center().text_size(TEXT.label).text_color(t.muted)
      .child(div().min_w(0).truncate().child(quiet));
    if (!text) return null;
    if (quiet) end = end ? `${quiet} · ${end}` : quiet;
    return h_flex().id("thread-report").w_full().min_w(0).gap(4).items_center().text_size(TEXT.label).text_color(paused ? t.dim : t.muted)
      .child(div().min_w(0).truncate().child(text))
      .when(Boolean(end), (el) => el.child(div().flex_none().text_color(t.dim).child(`· ${end}`)));
  }

  renderHead(cx) {
    const want = shared("tasks.thread") ?? null;
    if (wantId(want) !== wantId(this.cur)) {
      this.cur = want;
      this.rec = null;
      // another task: its chat, or its brief when it hasn't started (also a layout saved on the Browser: it had a tab once)
      const active = find(layout(), BODY)?.active;
      if (want && unstarted(want) && find(layout(), BRIEF)) cx.timer.after(0, () => run("layout.select", { stack: BODY, child: BRIEF }));
      else if (active === BROWSER || active === BRIEF) cx.timer.after(0, () => showWorkerChat());
      cx.timer.after(0, (cx) => go(cx, async (cx) => this.loadTask(want?.terminal, cx)));
    }
    this.watch(cx);
    const t = theme();
    const addr = want?.terminal ?? null;
    const k = addr ? terminals().find((x) => x.address === addr) : null;
    const st = addr ? this.status(addr) : null;
    const live = k?.state === "live";
    const term = terminalShown();
    // The worker ended (or none shows) while its terminal was up: back to its chat, which stays to read.
    if (term && !live && !this.busy) cx.timer.after(0, () => showWorkerChat());
    // The chat's own way to the terminal (requestWorkerTerminal()).
    const rq = shared("tasks.thread.termreq");
    if (rq && rq.at !== this.termReqAt && rq.terminal === addr && live && Date.now() - rq.at < 5000) {
      this.termReqAt = rq.at;
      cx.timer.after(0, (cx) => this.toTerminal(addr, cx));
    }
    // The second row, one switcher: Chat, Terminal (dim when the worker has ended), then the task's own views.
    const shownNow = this.busy ? TERM : find(layout(), BODY)?.active ?? CHAT;
    const pick = (child) => () => run("layout.select", { stack: BODY, child });
    const hasPr = Boolean(this.rec?.pr) || (addr && shared("tasks.thread.pr")?.terminal === addr);
    // Pull request only once the task has one; shown while it lost it, back to its chat.
    if (shownNow === PR && !hasPr && this.rec) cx.timer.after(0, () => showWorkerChat());
    const segs = [
      { key: "chat", label: "Chat", on: shownNow === CHAT, fn: () => showWorkerChat() },
      ...(find(layout(), BRIEF) && this.isTask(want) ? [{ key: "brief", label: "Brief", on: shownNow === BRIEF, fn: pick(BRIEF) }] : []),
      { key: "term", label: "Terminal", on: shownNow === TERM, dead: !live, fn: (cx) => this.toTerminal(addr, cx) },
      // No Files or Changes (SHEP-143): the space's side panels show those; a task's changes are its pull request's.
      ...(hasPr ? [{ key: "pr", label: "Pull request", on: shownNow === PR, fn: pick(PR) }] : []),
      // What its agent made (mods/task-artifacts): always there, counted once it has some.
      ...(find(layout(), ARTIFACTS) && addonOn("artifacts") ? [{ key: "artifacts", label: this.artsLabel(want), on: shownNow === ARTIFACTS, fn: pick(ARTIFACTS) }] : []),
    ];
    // Three rows on one left edge (EDGE): a slim bar (‹ Tasks; base, Accept), the task (its
    // dot, id and title, and under them what its agent is doing), then the switcher.
    // Their height is the "tasks-thread-head" block's size in layouts/skepr.json (127): keep them in step.
    return v_flex().id("thread-head-rows").size_full().pt(8).pb(12).gap(12).bg(t.background).border_b(1).border_color(t.border)
      .child(v_flex().flex_none().gap(8)
        .child(this.barRow(t, st, addr))
        .child(this.taskBlock(t, { want, st, addr })))
      .child(h_flex().id("thread-views").flex_none().px(EDGE).overflow_x_scroll()
        // The task's own browser, watched live (mods/task-browser): no tab, so the way back
        .child(shownNow === BROWSER ? this.awayRow(t, () => showWorkerChat()) : this.switcher(t, segs)));
  }

  // Whether what shows is a task: its key or id as the list sent it, else its agent's herdr.task label.
  isTask(want) {
    return Boolean(want?.key || want?.task || (want?.terminal && this.taskOf(want.terminal)));
  }

  // "Artifacts", with how many once the shown task has some ("Artifacts 3").
  artsLabel(want) {
    const a = shared("tasks.thread.artifacts");
    const n = a && a.terminal === (want?.terminal ?? null) && (want?.terminal || a.ref === want?.task) ? a.list.length : 0;
    return n ? `Artifacts ${n}` : "Artifacts";
  }

  // The slim bar: ‹ Tasks back to the list on the left (its chevron on the shared edge, its hover
  // reaching past it), and on the right the task's base and Accept
  // (no Pin: the task's row menu pins it, SHEP-62).
  barRow(t, st, addr) {
    return h_flex().id("thread-bar").h(24).flex_none().pl(EDGE - 6).pr(EDGE).gap(4).items_center()
      .child(h_flex().id("thread-back").h(24).pl(2).pr(8).gap(2).flex_none().items_center().rounded(RADIUS.control).cursor_pointer()
        .text_size(TEXT.label).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); backToTasks(); })
        .child(svg("mods/workspace-chrome/chevron-left.svg").size(14).flex_none())
        .child("Tasks"))
      .child(div().flex_1())
      // A task's own base (herdr-task add --base), where it merges into; the folder's default isn't shown.
      .when(Boolean(this.rec?.base_set && this.rec?.base), (el) => el.child(div().id("thread-base").flex_none().max_w(160).truncate().pr(4)
        .text_size(TEXT.label).text_color(t.muted).child(`→ ${this.rec.base}`)))
      // Review: the header's one primary button, opens the Accept card (its Accept merges first when there's something to merge).
      .when(this.acceptable(st, addr), (el) => el.child(button("thread-accept", this.accepting ? "Accepting…" : "Review",
        { kind: "primary", disabled: this.accepting, onClick: (_e, cx) => this.accept(cx) })));
  }

  // The task: its status dot (as its Tasks row, Needs you with its halo) beside the title line,
  // the id (the list's monospace) and title; under them what its agent says it's doing, with the
  // minutes left ("Fixing the two failing tests · ~6 min"), on the title's left edge. No agent
  // logo or name: the chat input's model button says which agent it is. Both lines always keep
  // their height, so nothing jumps as reports come and go.
  taskBlock(t, { want, st, addr }) {
    const report = this.reportLine(st, t);
    const title = titleLine(want?.title) || this.rec?.title || "";
    // The Tasks rows leave the goal's label out (SF-185), so it is read here, as in the dialog's head
    const goal = goalName(this.rec?.goal);
    return h_flex().id("thread-task").flex_none().px(EDGE).gap(8).items_start().text_color(t.foreground)
      .child(h_flex().w(16).h(22).flex_none().items_center().justify_center().child(this.dot(st, addr)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().h(22).min_w(0).gap(8).items_center()
          .when(Boolean(want?.task), (el) => el.child(div().flex_none().font_family(ID_FONT).text_size(TEXT.label).text_color(t.dim).child(want.task)))
          .child(div().id("thread-title").flex_1().min_w(0).truncate().text_size(TEXT.title).font_medium().child(title))
          .when(Boolean(goal), (el) => el.child(goalChip("thread-goal", goal, t))))
        .child(h_flex().h(16).min_w(0).items_center()
          .child(div().flex_1().min_w(0).when(Boolean(report), (el) => el.child(report)))));
  }
}
