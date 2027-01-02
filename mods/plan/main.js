// The Plan window (SF-44): what the plan gives Skepr to do, in a dialog over the work (lib/plan-open.js:
// P in Tasks, Tasks' ••• menu, Ctrl+Shift+P, the command palette). Each project's progress this week and what is later:
// every To do (Start, or Queue when a Start would wait). With a planner: From the plan and Only here (with "Add to
// plan"). With goals (SF-62) Later is one list grouped by goal. What runs is in Tasks. The board itself stays in the planner ("Open the board"). The rows are
// core/plan-view.js's, from every machine's task lists (read as Tasks reads them), `herdr-task list --all` (what a Start
// would wait for) and `herdr-task planner view` (goals, due dates, blockers, the link's health).
// It opens on the space the person is in (its project, else its own line) and follows a space switch, until the person
// picks a scope in the menu (shared "plan.scope", cleared each time it opens).
// Esc, ✕ or a click beside it closes it. Remembered: the open row, the open goal, the long lists open.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { machines, exec, watchFolder, appHome, theme, shared, setShared, openOverlay, closeOverlay, props, layout, run, settings } from "herdr";
import { spaces, terminals, agents, inRender } from "./live.js";
import { READ_PANEL, panelArgs, panelLists } from "./core/tasklists.js";
import { readAll } from "./list-all.js";
import { autoPrefix, machineName, machineOf, RANK, spaceColour, goalWords, spaceOfTask } from "./core/tasks.js";
import { planRows, startEnd, progressWords, doneWords, goalCountWords, openWords, boardUrl, linkHealth, picksOf, BRING, dayWords, FIRST, GOAL_FIRST } from "./core/plan-view.js";
import { bucketOf, buckets, currentScope, menuOrder, scopeOf } from "./panel-summary.js";
import { colourHex } from "./project-colour.js";
import { on as addonOn } from "./addons.js";
import { detach, settle } from "./core/pending.js";
import { dirs } from "./dirs.js";
import { Once } from "./once.js";
import { openNewTask } from "./new-task-open.js";
import { every, go, within } from "./repeat.js";
import { TEXT, H, RADIUS, red, amber, green, onStatus, button, toast } from "./ui.js";
import { errorText } from "./host-full.js";
import { guardStart } from "./host-full-view.js";
import { SendCard } from "./send.js";
import { ReadCard } from "./read.js";
import { BringCard } from "./bring.js";

// A list read that hasn't ended by then no longer stops the next: longer than an exec's 30 s.
const LIST_LIMIT = 45000;
const WAITS_LIMIT = 75000; // `list --all` is given 60 s (list-all.js)
const CLI = () => `${appHome()}/mods/tasks/bin/herdr-task`;
const ID_FONT = "JetBrains Mono";
const EVERY = 10000; // the lists (other machines' too) and the plan are read again this often
// A task agent's helper (its reviewer), never one of its agents (mods/tasks).
const helper = (k) => ["reviewer", "helper"].includes(k.labels?.["herdr.role"]) && !!k.parent;

// herdr-task, here or (--on) on a machine, its JSON answer; rejects with its own words.
async function cli(machine, args) {
  const r = await settle((a) => exec(CLI(), a), await exec(CLI(), detach([...(machine ? ["--on", machine] : []), ...args, "--json"])));
  let out = null;
  try { out = JSON.parse(r.stdout || "null"); } catch {}
  if (r.code !== 0 || !out || out.error) throw new Error(out?.error || r.stderr?.trim() || "herdr-task failed");
  return out;
}

export default class Plan extends View {
  init(_props, cx) {
    this.byMachine = new Map(); // "" (this computer) or a machine's name -> its lists
    this.raw = new Map();
    this.files = new Map();
    this.reading = new Map();    // a machine being read now -> { done (its promise), again (asked meanwhile), at, n }
    this.readSeq = 0;
    this.readPut = new Map();    // a machine -> the number of the read that gave its lists
    this.viewOnce = new Once(2 * 60000);
    this.view = null;           // `planner view`'s answer
    this.via = null;            // the machine it came from (null: this one)
    this.viewError = null;
    this.ready = false;
    this.busy = new Map();      // a row's id -> "Starting…" / "Queueing…"
    this.sending = null;        // in the rows' place: "Add to plan"'s card before it goes (send.js), an outsider's being read (read.js), or the issues to bring in (bring.js)
    this.projectsText = "";
    this.waits = new Map();     // "" or a machine's name -> { row id: start_waits }, its To do's
    this.waitsReading = new Map(); // a machine read now -> { done, again }
    this.scopeAt = null;          // the scope button's bounds, where its menu opens
    this.addedAt = shared("tasks.added")?.at ?? 0; // the new-task form's (SF-67): only what is added from now on
    this.added = null;            // { machine, folder, ref }: the To do just added, lit in Later
    setShared("plan.scope", null); // the pick lasts as long as the window: opened again, the current space's
    try { this.open = localStorage.getItem("open") || null; } catch { this.open = null; }
    try { this.goal = localStorage.getItem("goal") || null; } catch { this.goal = null; } // the goal opened in place
    try { this.more = JSON.parse(localStorage.getItem("more") || "{}") || {}; } catch { this.more = {}; } // part or "g:<goal>" -> open
    this.handle = cx.focus_handle();
    // Tasks' Plan button (SF-57) is lit while this names the open Plan, and closes it by it.
    this.overlay = props()?.overlay ?? null;
    // no `dialog`: a floating Plan kept from before SF-77. Closing a kept window ends it for good.
    if (this.overlay && !props().dialog) { cx.timer.after(0, () => closeOverlay(this.overlay)); return; }
    if (this.overlay) setShared("plan.shown", this.overlay);
    cx.timer.after(0, () => this.handle.focus());
    go(cx, async (cx) => this.refresh(cx));
    // not waited for: each machine's read has its own guard (load()), so a slow one doesn't hold up the rest
    every(cx, EVERY, (cx) => { go(cx, async (cx) => this.refresh(cx)); });
    this.watch(cx);
  }

  // However it closed (✕, Esc, a click beside it, Tasks' button). "plan.closed" tells Tasks' button that the click
  // which closed it must not open it again.
  close() {
    if (this.overlay) setShared("plan.closed", { at: Date.now() });
    if (this.overlay && shared("plan.shown") === this.overlay) setShared("plan.shown", null);
  }

  watch(cx) {
    cx.spawn(async (cx) => {
      let w = null;
      for (;;) {
        // at most 5 s a wait, so a reload's old build ends at its next cx use
        w ??= watchFolder(dirs().tasks).then(() => true, () => false);
        const got = await within(cx, 5000, w, "wait");
        if (got === "wait") continue;
        w = null;
        if (got) go(cx, async (cx) => this.load(cx, null)); // on its own: a read cut off mustn't end this loop
        else await cx.sleep(5000);
      }
    });
  }

  async refresh(cx) {
    const names = machines().filter((m) => m.name && m.layout !== "unavailable").map((m) => m.name);
    for (const m of [...this.byMachine.keys()]) if (m && !names.includes(m)) { this.byMachine.delete(m); this.raw.delete(m); this.files.delete(m); this.waits.delete(m); }
    const loads = names.map((m) => this.load(cx, m));
    go(cx, async (cx) => this.readView(cx));
    await this.load(cx, null);
    go(cx, async (cx) => this.readWaits(cx));
    for (const l of loads) go(cx, async (cx) => { await l; await this.readWaits(cx); });
  }

  // What a Start would wait for (list --json's start_waits), for each machine that has a To do.
  readWaits(cx) {
    const todo = [...this.byMachine].filter(([, lists]) => lists.some((l) => l.tasks.some((t) => t.state === "todo" && !t.archived)));
    return Promise.all(todo.map(([k]) => this.readWaitsOf(cx, k)));
  }

  // One machine's, one read at a time, so a slow one holds back nothing else. `again` (a press): read once more after the
  // one under way, which began before it. The 10 s tick doesn't ask that, or a read longer than it would never end.
  readWaitsOf(cx, k, again = false) {
    const now = this.waitsReading.get(k);
    // one that hasn't ended after WAITS_LIMIT (hung, or cut off by Herdr) is not waited for again
    if (now && Math.abs(Date.now() - now.at) < WAITS_LIMIT) { if (again) { now.again = true; now.after = Date.now(); } return now.done; }
    const read = { again: false, after: again ? Date.now() : 0, at: Date.now() };
    this.waitsReading.set(k, read);
    read.done = (async () => {
      try {
        do {
          read.again = false;
          read.at = Date.now();
          const groups = await readAll(k || null, { after: read.after }); // shared with the chats and the inbox
          if (groups) { // an older or unreachable herdr-task gives none: the rows go by their --after
            const waits = {};
            for (const g of groups) for (const t of g.tasks ?? []) if ("start_waits" in t) waits[`${k}:${g.folder}#${t.id}`] = t.start_waits;
            this.waits.set(k, waits);
            cx.notify();
          }
        } while (read.again && this.waitsReading.get(k) === read);
      } finally { if (this.waitsReading.get(k) === read) this.waitsReading.delete(k); }
    })();
    return read.done;
  }

  // One machine's lists (null: this computer's). Asked while a read is under way, it is read once more after, and
  // every asker waits for that: a button's row never goes back to what it was before the press.
  async load(cx, machine) {
    const k = machine ?? "";
    let now = this.reading.get(k);
    // one that hasn't ended after LIST_LIMIT (hung, or cut off by Herdr) is not waited for again
    if (now && Math.abs(Date.now() - now.at) < LIST_LIMIT) now.again = true;
    else {
      const mine = (now = { again: false, at: Date.now(), n: ++this.readSeq });
      this.reading.set(k, mine);
      mine.done = (async () => {
        do {
          mine.again = false;
          mine.at = Date.now();
          await this.read(machine, mine.n);
        } while (mine.again && this.reading.get(k) === mine);
        if (this.reading.get(k) === mine) this.reading.delete(k);
      })();
    }
    await now.done;
    cx.notify();
  }

  // As the Tasks panel reads them.
  async read(machine, n) {
    const k = machine ?? "";
    const late = () => n < (this.readPut.get(k) ?? 0); // a later read has answered
    try {
      const text = (await exec("sh", ["-c", READ_PANEL, ...panelArgs(this.files.get(k))], { on: machine ?? undefined })).stdout;
      if (late()) return;
      this.readPut.set(k, n);
      if (this.raw.get(k) !== text) {
        const read = panelLists(text, this.files.get(k));
        this.raw.set(k, text); // after: a parse that is cut off must be tried again, not taken as read
        this.files.set(k, read.files);
        this.byMachine.set(k, read.lists.map((d) => ({ ...d, machine, prefix: d.prefix || autoPrefix(d.folder), tasks: Array.isArray(d.tasks) ? d.tasks : [] })));
      }
    } catch (e) {
      if (late()) return;
      if (!machine) this.viewError = `Couldn't read the task lists: ${errorText(e)}`;
    }
    if (!machine) this.ready = true;
  }

  // What the planner link knows: read here, else from the machine that runs the link.
  async readView(cx) {
    const n = this.viewOnce.take();
    if (!n) return;
    try {
      let view = await cli(null, ["planner", "view"]), via = null;
      if (view.configured && !view.runs_here && view.machine && view.machine !== "local") {
        via = view.machine;
        view = await cli(via, ["planner", "view"]);
      }
      if (!this.viewOnce.fresh(n)) return;
      this.view = view;
      this.via = via;
      this.viewError = null;
    } catch (e) {
      if (!this.viewOnce.fresh(n)) return;
      this.viewError = errorText(e);
    } finally {
      this.viewOnce.done(n);
    }
    go(cx, async (cx) => this.readProjects(cx));
  }

  async readProjects(cx) {
    let text = "";
    try { text = (await exec("sh", ["-c", 'cat "$1" 2>/dev/null || true', "sh", `${appHome().replace(/\/[^/]+\/?$/, "")}/herdr-projects/projects.json`])).stdout; } catch {}
    this.projectsText = text;
    cx.notify();
  }

  lists() {
    return [...this.byMachine.values()].flat();
  }

  // The space working in a list's folder (the first of them, as Tasks and the web name it), else just the folder's name.
  // A task's own space (space: its id) comes before its folder's (core/tasks.js spaceOfTask, SF-284).
  spaceOf(list, space = null) {
    const made = (this.frame.spaces ??= { all: spaces(), found: new Map() });
    const k = `${list.machine ?? ""}\n${list.folder}\n${space ?? ""}`;
    if (!made.found.has(k)) made.found.set(k, spaceOfTask(made.all, { machine: list.machine ?? null, folder: list.folder, space }) ?? { name: list.name });
    return made.found.get(k);
  }

  // A task's status as Tasks says it (core/tasks.js place), its live agents read from Herdr.
  // A task's live terminals (its herdr.task label), on the folder's machine; as Tasks counts them.
  labelled(list, task) {
    const key = `${list.slug}#${task.id}`, m = list.machine ?? null, f = this.frame;
    return (f.terminals ??= terminals()).filter((k) => k.state === "live" && k.labels?.["herdr.task"] === key && machineOf(k.address) === m);
  }

  status(k) {
    const shown = this.frame.agents ??= new Map(agents().map((a) => [a.address, a]));
    return shown.get(k.address)?.status ?? (RANK[k.status] ? k.status : null);
  }

  liveOf(list, task) {
    return this.labelled(list, task).filter((k) => k.program?.key !== "shell" && !k.program?.shell && !helper(k))
      .map((k) => ({ address: k.address, role: k.labels?.["herdr.role"] ?? "worker", turn: k.turn, status: this.status(k),
        ...(typeof k.status_ms === "number" ? { since: k.status_ms } : {}) }));
  }

  // The selected space as the lists' entries are: its own name once tasks are its own, else its folder's.
  here(entries) {
    const s = spaces().find((x) => x.active);
    if (!s) return null;
    const mine = entries.some((e) => e.space != null && this.spaceOf({ machine: s.machine, folder: e.folder, name: e.name }, e.space).id === s.id);
    return { space: s.id, folder: s.folder, name: mine ? s.name : this.spaceOf({ machine: s.machine, folder: s.folder, name: s.name }).name };
  }

  render(cx) {
    this.frame = {};
    try { return inRender(() => this.draw(cx)); } finally { this.frame = null; }
  }

  draw(cx) {
    const t = theme();
    const addon = addonOn("projects"), text = this.projectsText;
    const lists = [], entries = [];
    for (const l of this.lists()) {
      const list = { ...l, name: this.spaceOf(l).name };
      lists.push(list);
      // what Tasks' scope menu counts: every task not archived (core: panel-summary.js)
      for (const x of l.tasks) if (!x.archived) {
        const own = this.spaceOf(l, x.space);
        entries.push({ list: `${l.machine ?? ""}:${l.folder}`, folder: l.folder, space: x.space ?? null, name: own.name,
          colour: spaceColour(shared("space.colors")?.[own.id]), state: x.state, holds: x.state === "running" && this.liveOf(list, x).length > 0, slots: l.slots ?? null });
      }
    }
    // and the spaces in no project that fold into "No project", as in Tasks
    const current = currentScope(this.here(entries), entries, text, addon);
    const picked = shared("plan.scope"); // "" is the person's "All projects"
    const { scope, fold } = scopeOf(typeof picked === "string" ? picked : current, entries, text, addon);
    // what it shows, its default too, for what is opened from it (lib/insights-open.js)
    if (shared("plan.showing") !== scope) cx.timer.after(0, () => setShared("plan.showing", scope));
    // (core/plan-view.js asks with a list's name: the task's own space names it)
    const bucket = (e) => bucketOf(e.space != null && e.machine !== undefined ? { ...e, name: this.spaceOf(e, e.space).name } : e, text, addon, fold);
    const projects = buckets(entries, text, { dark: settings()?.dark !== false, on: addon, fold });
    const colours = new Map(projects.map((b) => [b.key, b.colour]));
    this.colour = (key) => (colours.has(key) ? colours.get(key) ?? t.border
      : colourHex(key.slice(key.indexOf(":") + 1), settings()?.dark !== false, text) ?? t.border);
    const waits = Object.assign({}, ...this.waits.values());
    const { rows, groups, progress } = planRows({ lists, view: this.view, via: this.via, waits, bucket, scope });
    this.showAddedRow(cx, { rows, groups, lists, scope });
    const board = boardUrl(this.view, scope, lists, bucket, this.via);
    const configured = this.view?.configured;
    const body = [], sending = this.sending;
    if (configured !== undefined && !sending) {
      if (progress.length) body.push(this.progressCards(progress, projects, t));
      const later = "by priority · Start runs it now, Queue once its turn comes";
      const from = picksOf(this.view, scope, lists, bucket, this.via);
      const add = h_flex().flex_none().gap(2).when(from.length > 0, (el) => el.child(this.headAction("plan-bring-open", "mods/plan/bring.svg", BRING.button, (cx) => this.startBring(from, cx), t)))
        .child(this.addLater(scope, t));
      if (groups) body.push(this.goalList(groups, later, t, add));
      else if (configured) {
        body.push(this.part("plan", "From the plan", later, rows.plan, t, "Nothing in the plan waits to be started.", add));
        if (rows.here.length) body.push(this.part("here", "Only here", "tasks not in the plan", rows.here, t));
      } else body.push(this.part("later", "Later", later, rows.later, t, "Nothing for later.", add));
    }
    const health = linkHealth(this.view, this.viewError);
    return v_flex().id("plan").track_focus(this.handle).size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => { if (e.keystroke === "escape") { cx.stop_propagation(); if (this.sending) this.sent(cx, false); else this.close_(); } })
      .child(h_flex().id("plan-head").h(48).flex_none().pl(16).pr(8).gap(12).items_center().border_b(1).border_color(t.border)
        .child(div().flex_none().text_size(TEXT.title).font_semibold().child("Plan"))
        .when(!sending, (el) => el.child(this.scopeButton(scope, current, projects, t)))
        .child(div().flex_1())
        .when(Boolean(board) && !sending, (el) => el.child(h_flex().id("plan-board").h(H.sm).px(8).gap(6).flex_none().items_center().rounded(RADIUS.control)
          .cursor_pointer().text_size(TEXT.label).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => cx.open_url(board))
          .child("Open the board").child(svg("mods/chat-image/external-link.svg").size(12).flex_none())))
        .child(h_flex().id("plan-close").size(H.sm).flex_none().items_center().justify_center().rounded(RADIUS.control).cursor_pointer().text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => this.close_())
          .child(svg("mods/workspace-chrome/x.svg").size(14).flex_none())))
      .when(Boolean(sending), (el) => el.child(sending.render(t)))
      .when(!sending, (el) => el.child(v_flex().id("plan-body").flex_1().min_h(0).overflow_y_scrollbar().p(10).gap(14)
        .children(this.ready && this.view ? body : [div().px(8).py(24).text_center().text_color(t.dim).child(this.viewError ?? "Reading the plan…")]))
      .child(h_flex().id("plan-foot").min_h(36).flex_none().px(16).py(6).gap(8).items_center().border_t(1).border_color(t.border).text_size(TEXT.label)
        .child(div().size(7).flex_none().rounded(4).bg({ ok: green(), warn: amber(), bad: red(), none: t.dim }[health.tone]))
        .child(div().flex_1().min_w(0).when(health.tone !== "bad", (el) => el.truncate()).text_color(health.tone === "bad" ? red() : t.dim).child(health.text))
        .child(div().flex_none().text_color(t.dim).child("Esc or click outside to close"))));
  }

  // "Add to plan" pressed: its words are read first (send.js). Sent, the row says so once its list is read again.
  startSend(r, cx, Card = SendCard) {
    if (this.sending || this.busy.has(r.id)) return;
    const card = new Card(r, { cli, done: (cx, sent) => this.sent(cx, sent, card) }, cx);
    this.sending = card;
    cx.notify();
  }

  // "Bring in issues…" pressed: the picker in the rows' place (bring.js). Brought in, every list is read again.
  startBring(from, cx) {
    if (this.sending) return;
    const card = new BringCard(from, { cli, done: (cx, brought) => this.sent(cx, brought, card) }, cx);
    this.sending = card;
    cx.notify();
  }

  // (a card cancelled while it was on its way answers late: it closes nothing that was opened since)
  sent(cx, sent, card = this.sending) {
    const r = card.row;
    if (this.sending === card) { this.sending = null; this.handle.focus(); }
    cx.notify();
    if (sent) go(cx, async (cx) => (r ? this.load(cx, r.list.machine ?? null) : this.refresh(cx)));
  }

  close_() {
    closeOverlay(props().overlay);
  }

  // "+ New for later" at the Later heading (SF-67): the new-task form, For later already on, the scope its project.
  addLater(scope, t) {
    return this.headAction("plan-new", "mods/tasks/plus.svg", "New for later", () => openNewTask({ preset: { key: scope }, later: true, from: "plan" }), t);
  }

  headAction(id, icon, words, press, t) {
    return h_flex().id(id).h(20).flex_none().px(6).gap(4).items_center().rounded(RADIUS.control).cursor_pointer()
      .text_size(TEXT.label).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => press(cx))
      .child(svg(icon).size(12).flex_none())
      .child(words);
  }

  // The To do the form just added: its list read again, then its part unfolded and its row lit (and every project shown,
  // if the scope picked leaves it out).
  showAddedRow(cx, { rows, groups, lists, scope }) {
    const a = shared("tasks.added");
    if (a?.at && a.at !== this.addedAt) {
      this.addedAt = a.at;
      if (a.later && a.ref) {
        this.added = { machine: a.machine ?? null, folder: a.folder, ref: a.ref, unfold: true, at: Date.now() };
        go(cx, async (cx) => this.load(cx, a.machine ?? null));
      }
    }
    const want = this.added;
    if (!want?.unfold) return;
    const is = (r) => r.ref === want.ref && r.list.folder === want.folder && (r.list.machine ?? null) === want.machine;
    const parts = groups ? groups.map((g) => [`g:${g.key}`, g.rows, GOAL_FIRST]) : Object.entries(rows).map(([id, list]) => [id, list, FIRST]);
    for (const [part, list, first] of parts) {
      const at = list.findIndex(is);
      if (at < 0) continue;
      want.unfold = false;
      if (at >= first && !this.more[part]) this.more = { ...this.more, [part]: true };
      return;
    }
    // read with it and not shown: the scope picked leaves it out
    if (scope && lists.some((l) => l.folder === want.folder && (l.machine ?? null) === want.machine && l.tasks.some((x) => `${l.prefix}-${x.id}` === want.ref))) {
      cx.timer.after(0, () => setShared("plan.scope", ""));
    }
  }

  isAdded(r) {
    const a = this.added;
    return Boolean(a) && r.ref === a.ref && r.list.folder === a.folder && (r.list.machine ?? null) === a.machine;
  }

  // The menu opens under the button, in the window's coordinates: a press in this window doesn't move the pointer a
  // popup opens at (it stays at the last click in the main view).
  scopeButton(scope, current, projects, t) {
    const everything = projects.some((b) => b.key.startsWith("p:")) ? "All projects" : "All spaces";
    const items = [{ key: "", label: everything }, ...menuOrder(projects, current)
      .map((b) => ({ key: b.key, label: b.label, colour: b.colour, hint: b.key === current ? "· this space" : "" }))];
    const label = projects.find((b) => b.key === scope)?.label ?? everything;
    return h_flex().id("plan-scope").h(H.sm).min_w(0).max_w(220).pl(8).pr(6).gap(4).items_center().rounded(RADIUS.control).cursor_pointer()
      .text_color(scope ? t.foreground : t.muted).when(Boolean(scope), (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (e) => { this.scopeAt = e.bounds ?? null; })
      // the Tasks panel's scope menu (mods/tasks-menu), writing the Plan's own pick
      .on_click(() => {
        const at = this.scopeAt;
        openOverlay({ mod: "tasks-menu", kind: "popup", at: at ? { x: at.x, y: at.y + at.height + 4 } : "pointer", width: 260, height: 8 + items.length * 32,
          props: { menu: "plan-scope", items, current: scope } });
      })
      .child(div().min_w(0).truncate().child(label))
      .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none().text_color(t.dim));
  }

  // One card per project, in the scope menu's order and colours: done this week of what there is, a bar and the counts.
  progressCards(progress, projects, t) {
    const order = new Map(projects.map((b, i) => [b.key, i]));
    const at = (p) => order.get(p.key) ?? projects.length;
    const card = (p, i) => {
      const name = projects.find((b) => b.key === p.key)?.label ?? (p.key === "none" ? "No project" : p.key.slice(2));
      const part = (n, colour) => div().h(6).flex_grow(0).flex_basis(`${(100 * n) / p.total}%`).bg(colour);
      return v_flex().id(`plan-progress-${i}`).flex_none().p(12).gap(8).rounded(RADIUS.card).bg(t.surface)
        .child(h_flex().gap(8).items_center().min_w(0).child(this.square(p.key)).child(div().flex_1().min_w(0).truncate().font_semibold().child(name))
          .child(div().flex_none().text_size(TEXT.label).text_color(t.muted).child(doneWords(p))))
        .child(h_flex().h(6).w_full().rounded(3).overflow_hidden().bg(t.border)
          .child(part(p.done, green())).child(part(p.working, amber())).child(part(p.queued, t.dim)))
        .child(h_flex().gap(8).items_center().text_size(TEXT.label).text_color(t.dim)
          .child(div().flex_1().min_w(0).truncate().child(progressWords(p)))
          .child(div().id(`plan-tasks-${i}`).flex_none().cursor_pointer().hover((s) => s.text_color(t.foreground))
            .on_click(() => this.openInTasks(p.key)).child("open in Tasks ›")));
    };
    return v_flex().id("plan-progress").flex_none().gap(6).px(2)
      .child(this.heading("Progress", "this week", t))
      .children([...progress].sort((a, b) => at(a) - at(b)).map(card));
  }

  heading(title, note, t, action = null) {
    return h_flex().px(8).h(24).gap(8).items_center().min_w(0)
      .child(div().flex_none().font_semibold().text_color(t.muted).child(title))
      .child(div().min_w(0).truncate().text_size(TEXT.label).text_color(t.dim).child(note))
      .when(Boolean(action), (el) => el.child(div().flex_1()).child(action));
  }

  square(bucket) {
    return div().size(9).flex_none().rounded(2).bg(this.colour(bucket));
  }

  // A long list shows its first 12 until "N more" opens it (remembered).
  part(id, title, note, rows, t, empty = null, action = null) {
    const shown = this.more[id] ? rows : rows.slice(0, FIRST);
    return v_flex().id(`plan-${id}`).flex_none().gap(1)
      .child(this.heading(title, note, t, action))
      .children(shown.map((r) => this.row(id, r, t)))
      .when(rows.length > FIRST, (el) => el.child(this.moreLine(id, Boolean(this.more[id]), rows.length - FIRST, t)))
      .when(!rows.length && Boolean(empty), (el) => el.child(div().px(8).py(4).text_size(TEXT.label).text_color(t.dim).child(empty)));
  }

  // Later grouped by goal: every live goal is a row (SF-85); the finished ones fold into one line; "No goal" last.
  goalList(groups, note, t, action = null) {
    const live = groups.filter((g) => g.key && !g.finished), finished = groups.filter((g) => g.finished), none = groups.filter((g) => !g.key);
    const foldOpen = Boolean(this.more.finished);
    return v_flex().id("plan-later").flex_none().gap(6)
      .child(this.heading("Later", `grouped by goal, ${note}`, t, action))
      .children(live.map((g) => this.goalSection(g, t)))
      .when(finished.length > 0, (el) => el.child(this.moreLine("finished", foldOpen, finished.length, t, `${finished.length} finished goal${finished.length === 1 ? "" : "s"} ›`, "Show less")))
      .when(finished.length > 0 && foldOpen, (el) => el.children(finished.map((g) => this.goalSection(g, t))))
      .children(none.map((g) => this.goalSection(g, t)));
  }

  // A goal: its row (square, name, how far, a stacked bar, the counts, the target, a chevron), then its To do; opened:
  // At work (read-only: a click shows it in Tasks), Later (Start / Queue), and the done ones folded last. "No goal" has a count
  // and doesn't open.
  goalSection(g, t) {
    const part = `g:${g.key}`, open = Boolean(g.key) && this.goal === g.key, more = Boolean(this.more[part]);
    const hidden = g.rows.length - GOAL_FIRST;
    const colour = g.key ? colourHex(g.key, settings()?.dark !== false, "") ?? t.border : t.border;
    const c = g.counts ?? {}, b = g.bar ?? { done: 0, working: 0, queued: 0, size: 1 };
    const bar = (n, bg) => div().h(4).flex_grow(0).flex_basis(`${(100 * n) / b.size}%`).bg(bg);
    const head = h_flex().id(`plan-goal-${g.key}`).h(32).px(8).gap(8).items_center().min_w(0).rounded(RADIUS.card)
      .child(div().size(9).flex_none().rounded(2).bg(colour))
      .child(div().min_w(0).truncate().font_semibold().text_color(g.key ? t.foreground : t.dim).child(g.name))
      .child(div().flex_none().text_size(TEXT.label).text_color(t.dim).child(g.key ? goalWords(g) : String(g.rows.length)))
      .when(Boolean(g.key), (el) => el.child(h_flex().h(4).w(96).flex_none().rounded(2).overflow_hidden().bg(t.border)
        .child(bar(b.done, green())).child(bar(b.working, amber())).child(bar(b.queued, t.dim))))
      .when(Boolean(g.key), (el) => el.child(div().min_w(0).truncate().text_size(TEXT.label).text_color(t.dim).child(goalCountWords(c))))
      .when(Boolean(g.key && g.target), (el) => el.child(div().flex_none().text_size(TEXT.label).text_color(t.dim).child(`by ${dayWords(g.target)}`)))
      .when(Boolean(g.key), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.openGoal(open ? null : g.key); cx.notify(); })
        .child(div().flex_1())
        .child(svg(open ? "mods/workspace-chrome/chevron-down.svg" : "mods/workspace-chrome/chevron-right.svg").size(12).flex_none().text_color(t.dim)));
    const sub = (id, title, n) => div().id(`plan-sub-${id}-${g.key}`).px(8).h(22).flex().items_center().text_size(TEXT.label).font_semibold().text_color(t.dim).child(`${title}${n == null ? "" : ` · ${n}`}`);
    const doneOpen = Boolean(this.more[`d:${g.key}`]);
    const shut = open ? [] : (more ? g.rows : g.rows.slice(0, GOAL_FIRST)).map((r) => this.row(part, r, t));
    return v_flex().id(`plan-section-${g.key}`).flex_none().gap(1)
      .child(head)
      .children(shut)
      .when(!open && hidden > 0, (el) => el.child(this.moreLine(part, more, hidden, t)))
      .when(open && g.atWork.length > 0, (el) => el.child(sub("work", "At work")).children(g.atWork.map((r) => this.row(part, r, t))))
      .when(open && g.rows.length > 0, (el) => el.child(sub("later", "Later")).children(g.rows.map((r) => this.row(part, r, t))))
      .when(open && g.doneRows.length > 0, (el) => el.child(this.moreLine(`d:${g.key}`, doneOpen, g.doneRows.length, t, `${g.doneRows.length} done ›`, "Hide done")))
      .when(open && doneOpen, (el) => el.children(g.doneRows.map((r) => this.row(part, r, t))))
      .when(open && Boolean(g.url), (el) => el.child(h_flex().px(8).py(4)
        .child(button(`plan-initiative-${g.key}`, openWords(g), { onClick: (_e, cx) => cx.open_url(g.url) }))));
  }

  openGoal(key) {
    this.goal = key;
    try { localStorage.setItem("goal", key ?? ""); } catch {}
  }

  // "N more" under a long list, or "Show less": remembered.
  moreLine(id, open, hidden, t, closedWords = null, openWords = "Show less") {
    return div().id(`plan-more-${id}`).px(8).h(28).flex().items_center().rounded(RADIUS.card).cursor_pointer()
      .text_size(TEXT.label).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { this.more = { ...this.more, [id]: !this.more[id] }; try { localStorage.setItem("more", JSON.stringify(this.more)); } catch {} cx.notify(); })
      .child(open ? openWords : closedWords ?? `${hidden} more`);
  }

  mark(p, t) {
    const at = h_flex().w(14).h(14).flex_none().items_center().justify_center();
    if (p === "urgent") return at.child(h_flex().w(13).h(13).items_center().justify_center().rounded(3).bg(red()).text_color(onStatus())
      .text_size(10).font_semibold().child("!"));
    const bars = { high: 3, medium: 2, low: 1 }[p];
    return bars ? at.child(h_flex().h(10).items_end().gap(1).children([1, 2, 3].map((n) => div().w(3).h(1 + n * 3).flex_none().rounded(1)
      .bg(n <= bars ? t.muted : t.border)))) : at;
  }

  // The words and buttons at a row's end.
  end(r, t) {
    // a long reason ("disk is 96% full (biggest: …)") is cut, never the button after it
    const words = (text) => (text ? div().flex_none().max_w(220).truncate().text_size(TEXT.label).text_color(t.dim).child(text) : null);
    const busy = this.busy.get(r.id);
    const act = (label, args, doing) => button(`plan-act-${r.id}`, label, { onClick: (_e, cx) => this.act(r, args, doing, cx) });
    const from = r.colleague ? words("from your colleague") : null;
    if (busy) return [from, words(busy)];
    const add = r.add ? (r.pending ? words("adding…") : button(`plan-add-${r.id}`, "Add to plan", { onClick: (_e, cx) => this.startSend(r, cx) })) : null;
    const end = startEnd(r);
    if (end.button === "Read") return [from, words(end.words), add, button(`plan-read-${r.id}`, "Read", { onClick: (_e, cx) => this.startSend(r, cx, ReadCard) })];
    if (r.section === "scheduled") return [from, words(`starts ${new Date(r.task.scheduled_for).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}`), add];
    return [from, words(end.words), add, end.button ? act(end.button, ["start", r.ref], end.button === "Queue" ? "Queueing…" : "Starting…") : null];
  }

  row(part, r, t) {
    const open = this.open === r.id;
    const line = h_flex().id(`plan-row-${r.id}`).h(34).px(8).gap(10).items_center().rounded(RADIUS.card).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.open = open ? null : r.id; try { localStorage.setItem("open", this.open ?? ""); } catch {} cx.notify(); })
      .when(this.isAdded(r), (el) => el.bg(t.selected))
      .child(this.mark(r.priority, t))
      .child(div().w(62).flex_none().truncate().font_family(ID_FONT).text_size(TEXT.id).text_color(t.dim).child(r.label))
      .child(this.square(r.bucket))
      .child(div().flex_1().min_w(0).truncate().child(r.title))
      .children(this.end(r, t).filter(Boolean));
    if (!open) return line;
    return v_flex().id(`plan-open-${r.id}`).flex_none().rounded(RADIUS.card).bg(t.surface).child(line).child(this.details(r, t));
  }

  details(r, t) {
    const said = r.task.waits ?? r.task.progress?.text ?? r.task.summary;
    const facts = [r.ref === r.label ? null : r.ref, r.list.name, r.list.machine ? machineName(r.list.machine) : null,
      r.due ? `due ${dayWords(r.due)}` : null].filter(Boolean).join(" · ");
    return v_flex().id(`plan-details-${r.id}`).px(32).pb(8).gap(6)
      .child(div().text_size(TEXT.label).text_color(t.dim).child(facts))
      .when(Boolean(r.gone), (el) => el.child(div().text_size(TEXT.label).text_color(amber()).child(r.gone?.text)))
      .when(typeof said === "string" && Boolean(said), (el) => el.child(div().text_size(TEXT.label).text_color(t.muted).child(said)))
      .child(h_flex().gap(8)
        .child(button(`plan-task-${r.id}`, "Show in Tasks", { onClick: () => this.showTask(r) }))
        .when(r.outsider?.read === "yes" && ["todo", "scheduled"].includes(r.section), (el) => el.child(button(`plan-reread-${r.id}`, "Read the card again", { onClick: (_e, cx) => this.startSend(r, cx, ReadCard) })))
        .when(Boolean(r.gone?.url), (el) => el.child(button(`plan-moved-${r.id}`, `Open ${r.gone?.key}`, { onClick: (_e, cx) => cx.open_url(r.gone.url) })))
        .when(Boolean(r.url) && !r.gone, (el) => el.child(button(`plan-issue-${r.id}`, "Open the issue", { onClick: (_e, cx) => cx.open_url(r.url) }))));
  }

  // The Tasks list, searched for it (as the search does for a task). The Plan closes first: Tasks is behind its dim.
  showTask(r) {
    this.close_();
    setShared("tasks.searchreq", { q: r.ref, at: Date.now() });
    this.showTasks();
  }

  // Tasks, scoped to a progress card's project.
  openInTasks(key) {
    this.close_();
    setShared("tasks.scope", key);
    setShared("tasks.scopereq", { at: Date.now() }); // Only this space off: it could leave that project's list empty
    this.showTasks();
  }

  showTasks() {
    const has = (n, id) => Boolean(n && typeof n === "object") && (n.id === id || (n.children ?? []).some((c) => has(c, id)));
    if (has(layout(), "panel-body")) run("layout.select", { stack: "panel-body", child: "tasks" });
    if (has(layout(), "tasks-list")) run("layout.select", { stack: "tasks", child: "tasks-list" });
    if (has(layout(), "panel")) run("layout.show", { id: "panel" });
  }

  // Start (or Queue): herdr-task on the task's machine; the lists show what became of it.
  act(r, args, doing, cx) {
    if (this.busy.has(r.id)) return;
    this.busy.set(r.id, doing);
    cx.spawn(async (cx) => {
      try {
        await cli(r.list.machine ?? null, [...args, "--folder", r.list.folder]);
      } catch (e) {
        toast({ level: "error", title: `Couldn't start ${r.ref}`, body: String(e?.message ?? e) });
      }
      // (a read that never ends mustn't leave the row on "Starting…")
      await within(cx, LIST_LIMIT, this.load(cx, r.list.machine ?? null));
      this.busy.delete(r.id);
      cx.notify();
      await this.readWaitsOf(cx, r.list.machine ?? "", true);
    });
  }
}

guardStart(Plan);
