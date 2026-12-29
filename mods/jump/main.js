// Jump (Cmd+K on a Mac, Ctrl+Shift+K on Linux: keys.json): one box that finds a session, a space, a task, an artifact or a machine and
// goes there. Opened with mod.open:jump (again closes it), a popup at the top of the window.
// Type to filter: every word typed must be in the item somewhere, any case. Letters typed in the other keyboard layout
// find too. What is listed and in what order is core/search.js, the web app's too: with nothing typed the session the
// person was in before (so Enter goes back), leads and Assistants, the other sessions open in the left panel, tasks that
// need the person, tasks at work, queued ones, spaces, artifacts, machines. Typed: the same order, a row the words name
// whole on top, and done tasks folded into one line "Done · N" after the other tasks. Archived tasks are never listed.
// Tasks are found by id, title, status line, summary and where they ran; artifacts by title, the task that made them and
// their folder; spaces by name, folder and machine; sessions by role, name, space, project and machine (sessions.js; a
// task's own agents are not sessions here). ↑/↓ and Enter, or a click, go:
//   session   its own tab (sessions.js)
//   space     space.select
//   machine   its first space
//   task      its dialog (task-dialog.js): its worker's chat, else its last agent's conversation, else why
//             there is none
//   artifact  the viewer over the focused pane when it's a chat (or the task's chat in the Tasks
//             panel, when the keyboard was there), as a card there opens it (artview.js); else
//             (a terminal, or its place not known yet) the Artifacts sidebar, else the whole window
// It's the one switcher.
// Tasks and artifacts are read from every machine's ~/.local/share/skepr/tasks and ~/.local/share/skepr/artifacts once
// as it opens, as the Tasks and Artifacts panels read them.

import { div, svg } from "gpui-kit";
import { View } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, VirtualListScrollHandle, v_virtual_list, Scrollbar } from "gpui-base";
import { machines, exec, home, run, theme, props, closeOverlay, shared } from "herdr";
import { note } from "./usage.js";
import { spaces, terminals, agents, inRender } from "./live.js";
import { taskDot } from "./dot.js";
import { READ_PANEL, panelArgs, panelLists } from "./core/tasklists.js";
import { SH } from "./core/paths.js";
import { afterIds, tasksById, busyAgain, onIt, readyWait } from "./core/tasks.js";
// A space's name as the sidebar (and the web app) says it: never "~" (core/spaces.js).
import { spaceName } from "./core/spaces.js";
import { openViewer, showViewer, chatArea } from "./artview.js";
import { openTaskDialog } from "./task-dialog.js";
import { showInSidebar, hasSidebarView } from "./artifact-sidebar.js";
import { go } from "./repeat.js";
import { TEXT, RADIUS } from "./ui.js";
import { guardStart } from "./host-full-view.js";
import { search, haystack, arrange, listSessions } from "./core/search.js";
import { here, recent, visit } from "./recent.js";
import { sessions, goSession } from "./sessions.js";

const SHOWN = 8; // rows a group shows before "Show N more"
const ROW = 48, HEAD = 30, MORE = 32;
// A popup is as tall as what it holds: the list gets its own height, up to this.
const LIST_MAX = 420;
// Task ids in a monospace column (JetBrains Mono: 0.6 em a character), so titles line up.
const ID_FONT = "JetBrains Mono", ID_SIZE = TEXT.id, ID_CHAR = ID_SIZE * 0.6;
const STATUS = { needs: "Needs you", working: "Working", merging: "Merging", ready: "Ready", queued: "Queued", scheduled: "Scheduled", todo: "To do", done: "Done" };

// The Tasks panel's reads (tasklists.js: READ_PANEL, panelLists); every artifact registry the
// same way.
const READ_ARTS = SH + 'cd "$SHEP_ARTIFACTS" 2>/dev/null || exit 0; for f in *.json .*.json; do [ -f "$f" ] && cat "$f" && printf "\\n\\036\\n"; done; true';
// Each folder's git repo (its common .git folder), a line each: "<folder>\t<common dir>", for a space's name.
const READ_REPOS = 'for f in "$@"; do r=$(git -C "$f" rev-parse --path-format=absolute --git-common-dir 2>/dev/null); printf "%s\\t%s\\n" "$f" "$r"; done; true';
// The repo's name from its common .git folder (as the service's model.ts and the sidebar name it).
const repoName = (common) => (common ? (common.endsWith("/.git") ? common.slice(0, -5) : common.replace(/\.git$/, "")).split("/").filter(Boolean).pop() ?? null : null);

// herdr-task's auto_prefix, for a list from before prefixes (as mods/tasks/main.js).
function autoPrefix(folder) {
  const name = String(folder ?? "").split("/").filter(Boolean).pop() ?? "";
  const ws = name.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[^A-Za-z]+/).filter(Boolean);
  let p = ws.length > 1 ? ws.map((w) => w[0]).join("").slice(0, 5) : (ws[0] ?? "").slice(0, 4);
  if (p.length < 2) p = ws.join("").length >= 2 ? ws.join("").slice(0, 2) : "TASK";
  return p.toUpperCase();
}

const machineOf = (address) => (address?.includes("/") ? address.split("/")[0] : null);
const machineName = (m) => m ?? "This computer";
// `h`: home(), read once by the caller.
const tilde = (p, h) => (h && p && (p === h || p.startsWith(h + "/")) ? `~${p.slice(h.length)}` : p);
const capital = (s) => (s && /^[a-z](?![A-Z])/.test(s) ? s[0].toUpperCase() + s.slice(1) : s);

// "now", "5m ago", "3h ago", "2d ago", else the date.
function ago(at) {
  if (!at) return null;
  const m = Math.floor((Date.now() - at) / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m ago`;
  if (m < 1440) return `${Math.floor(m / 60)}h ago`;
  if (m < 10080) return `${Math.floor(m / 1440)}d ago`;
  return new Date(at).toLocaleDateString();
}

export default class Jump extends View {
  init(_props, cx) {
    note("feature", { type: "jump" });
    this.openedAt = Date.now(); // a chat's box letting go of the keyboard about now had it (chatArea())
    // where the person is as it opens: the session before it is the first row
    this.here = here();
    visit(this.here);
    this.recent = recent();
    this.lists = new Map(); // "" (this computer) or a machine -> its task lists
    this.listFiles = new Map(); // the same -> its lists' files as read (READ_PANEL sends only changed ones again)
    this.arts = new Map();  // the same -> its artifacts, each with { machine, folder }
    this.repos = new Map(); // "<machine>|<folder>" -> its git repo's name (null: not a repo)
    this.loading = new Set();
    this.more = new Set();  // groups showing every row
    this.opened = false;    // whether "Done · N" shows its rows
    this.ver = 0;           // bumped when lists, artifacts or repos are read: the index of their words is old
    this.kept = null;       // rows drawn once more as they are (↑/↓ only moves the selection)
    this.sel = null;        // the selected row's key
    this.input = InputState.new({ placeholder: "Search sessions, spaces, tasks, artifacts" });
    this.input.on("change", (_e, cx) => { this.sel = null; this.kept = null; this.more.clear(); this.opened = false; this.scroll.scroll_to_item(0, "top"); cx.notify(); });
    this.input.on("submit", (_e, cx) => this.go(this.current, cx));
    this.scroll = VirtualListScrollHandle.new();
    this.input.focus();
    cx.timer.after(0, () => this.input.focus());
    cx.timer.after(600, () => this.input.focus());
    for (const m of [null, ...machines().filter((x) => x.name && x.layout !== "unavailable").map((x) => x.name)]) {
      go(cx, async (cx) => this.read(cx, m));
    }
  }

  close() { this.input.release(); this.scroll.release(); }

  // One machine's task lists and artifacts (null: this computer's).
  async read(cx, machine) {
    const k = machine ?? "", on = machine ? { on: machine } : {};
    this.loading.add(k);
    try {
      const folders = [...new Set(spaces().filter((s) => (s.machine ?? null) === machine && s.folder).map((s) => s.folder))];
      const [lists, arts, repos] = await Promise.all([exec("sh", ["-c", READ_PANEL, ...panelArgs(this.listFiles.get(k))], on), exec("sh", ["-c", READ_ARTS], on),
        folders.length ? exec("sh", ["-c", READ_REPOS, "repos", ...folders], on).catch(() => null) : null]);
      for (const line of (repos?.stdout ?? "").split("\n")) {
        const [f, common] = line.split("\t");
        if (f) this.repos.set(`${k}|${f}`, repoName(common));
      }
      const read = panelLists(lists.stdout, this.listFiles.get(k));
      this.listFiles.set(k, read.files);
      this.lists.set(k, read.lists
        .map((d) => ({ ...d, machine, prefix: d.prefix || autoPrefix(d.folder), tasks: Array.isArray(d.tasks) ? d.tasks : [] })));
      const found = [];
      for (const part of arts.stdout.split("\x1e")) {
        try { const reg = JSON.parse(part); for (const a of reg.artifacts ?? []) found.push({ ...a, machine, regFolder: reg.folder, regName: reg.name }); } catch {}
      }
      this.arts.set(k, found);
    } catch {
      // A machine out of reach: its items just aren't listed.
    }
    this.loading.delete(k);
    this.ver++;
    this.kept = null;
    cx.notify();
  }

  // What a space is called, as the sidebar says it: its own name, else its repo's or its folder's, "Home" at home.
  nameOf(s, h) {
    const repo = this.repos.get(`${s.machine ?? ""}|${s.folder}`) ?? null;
    return spaceName(s, { repo, home: s.machine ? null : h, named: Boolean(s.named) });
  }

  // Every task's live agents, by "<machine>|<list>#<id>": terminals labelled with its key, on its folder's machine.
  liveAgents() {
    const shown = new Map(agents().map((a) => [a.address, a]));
    const found = new Map();
    for (const k of terminals()) {
      if (k.state !== "live" || !k.labels?.["herdr.task"] || k.program?.key === "shell" || k.program?.shell) continue;
      const key = `${machineOf(k.address) ?? ""}|${k.labels["herdr.task"]}`;
      if (!found.has(key)) found.set(key, []);
      found.get(key).push({ address: k.address, status: shown.get(k.address)?.status ?? k.status, turn: k.turn, role: k.labels?.["herdr.role"] ?? "worker" });
    }
    return found;
  }

  // A task's status as the Tasks panel names it, in short (its full rules: tasks/main.js place()).
  status(task, live) {
    const st = task.state;
    if (["todo", "queued", "scheduled", "done"].includes(st)) return st;
    // A problem (failing checks) its agent is on (core/tasks.js onIt()): Working; nobody on it: Needs you.
    const fixing = task.attention && onIt(task, live);
    if ((task.attention && !fixing) || live.some((a) => a.status === "blocked")) return "needs";
    if (fixing) return "working";
    // Back at work after it said ready (core/tasks.js busyAgain()): Working.
    if (st === "ready" && !busyAgain(task, live)) return readyWait(task, live) ? "working" : "ready";
    if (live.some((a) => a.status === "working")) return "working";
    const last = task.agents?.[task.agents.length - 1];
    const started = Math.max(0, ...[task.started, last?.at].filter((x) => typeof x === "number"));
    if (!last?.ended && Date.now() - started < 90000) return "working";
    return "needs";
  }

  // The tasks and artifacts with the words each is found by, newest first: made again only when what they were made
  // from changes (a read, a space's name or folder, a machine), never for a key. ctx: build()'s.
  index({ h, remote, sps, spaceAt, nameOf }) {
    const made = JSON.stringify([this.ver, h, remote, sps.map((s) => [s.id, s.name, s.folder, s.machine, s.named])]);
    if (this.indexed?.made === made) return this.indexed;
    const tasks = [], arts = [];
    for (const [, lists] of this.lists) for (const list of lists) {
      const byId = tasksById(list);
      const space = spaceAt(list.machine, list.folder);
      const spaceText = space ? nameOf(space) : null;
      for (const task of list.tasks) {
        if (task.archived) continue;
        const ref = `${list.prefix}-${task.id}`;
        const hay = haystack(ref, task.title, task.progress?.text, task.summary, task.waits, task.attention, spaceText, list.name, machineName(list.machine));
        const at = Math.max(0, ...[task.done_at, task.ready_at, task.progress?.at, task.started, task.created].filter((x) => typeof x === "number"));
        tasks.push({ list, task, byId, ref, hay, at, place: [spaceText ?? list.name, remote ? machineName(list.machine) : null].filter(Boolean).join(" · ") });
      }
    }
    for (const [, found] of this.arts) for (const a of found) {
      const space = spaceAt(a.machine, a.folder ?? a.regFolder);
      const place = space ? nameOf(space) : a.regName ?? tilde(a.folder, h);
      arts.push({ a, place, at: a.at ?? 0, hay: haystack(a.title, a.id, a.task, place, tilde(a.folder, h), remote ? machineName(a.machine) : null) });
    }
    const newest = (a, b) => b.at - a.at;
    return (this.indexed = { made, tasks: tasks.sort(newest), arts: arts.sort(newest) });
  }

  // What matches, by group, in each group's order (core/search.js arrange()); a row is made (make()) only when it shows.
  build(q) {
    const find = q ? search(q) : null; // the query is read once, not once a row
    const h = home(), sps = spaces(), ms = machines();
    const remote = ms.some((m) => m.name);
    // the first space working in a folder on a machine
    const at_ = new Map();
    for (const s of sps) { const k = `${s.machine ?? ""}|${s.folder}`; if (!at_.has(k)) at_.set(k, s); }
    const spaceAt = (machine, folder) => at_.get(`${machine ?? ""}|${folder}`) ?? null;
    const named = new Map();
    const nameOf = (s) => { if (!named.has(s.id)) named.set(s.id, this.nameOf(s, h)); return named.get(s.id); };
    const { tasks, arts } = this.index({ h, remote, sps, spaceAt, nameOf });
    const icons = shared("spaces-chat")?.icons ?? {};
    const items = this.sessionItems(q, remote, nameOf, icons);

    // Spaces with no news keep the sidebar's order (a stable sort).
    for (const s of sps) {
      const name = nameOf(s);
      const at = Math.max(0, ...s.tabs.map((t) => t.changed_at ?? 0));
      items.push({ group: "space", hay: haystack(name, s.folder, tilde(s.folder, h), machineName(s.machine)), names: [name], at,
        make: () => ({ kind: "space", key: `s:${s.id}`, id: s.id, icon: icons[s.id] ?? "#", label: name,
          sub: [remote ? machineName(s.machine) : null, tilde(s.folder, h) || "~"].filter(Boolean).join(" · "), at, active: s.active, status: s.status }) });
    }
    // A task at work or waiting is grouped by its status, worked out once for those that match; the rest by their state.
    let alive = null;
    for (const x of tasks) {
      const state = x.task.state;
      let group = state === "done" ? "done" : ["todo", "queued", "scheduled"].includes(state) ? "queued" : null;
      let live = [], status = group ? state : null;
      if (!group) {
        if (find && !find.has(x.hay) && !find.exact([x.ref])) continue;
        live = (alive ??= this.liveAgents()).get(`${x.list.machine ?? ""}|${x.list.slug}#${x.task.id}`) ?? [];
        status = this.status(x.task, live);
        group = status === "needs" || status === "ready" ? "need" : "work";
      }
      items.push({ group, hay: x.hay, names: [x.ref], at: x.at, make: () => this.taskRow(x, live, status) });
    }
    for (const x of arts) items.push({ group: "artifact", hay: x.hay, at: x.at, make: () => this.artifactRow(x, h, remote) });
    for (const m of remote ? ms : []) items.push({ group: "machine", hay: haystack(machineName(m.name)), make: () => {
      const n = sps.filter((s) => (s.machine ?? null) === (m.name ?? null)).length;
      return { kind: "machine", key: `m:${m.name ?? ""}`, name: m.name, label: machineName(m.name),
        sub: [`${n} space${n === 1 ? "" : "s"}`, m.layout === "unavailable" ? "Offline" : null].filter(Boolean).join(" · "), at: 0 };
    } });
    return arrange(items, { q, find });
  }

  // A task's row: what it says and whether it waits on another are worked out here, so only for the rows shown.
  taskRow({ list, task, byId, ref, place, at }, live, status) {
    const line = status === "working" ? task.progress?.text : status === "needs" ? task.waits ?? task.attention : task.summary;
    return { kind: "task", key: `t:${list.machine ?? ""}:${list.slug}#${task.id}`, ref, label: task.title, live, status,
      pct: task.progress?.done, held: status === "queued" && afterIds(list, task, list.machine, byId).length > 0,
      at_: { machine: list.machine ?? null, folder: list.folder, slug: list.slug, id: task.id }, last: task.agents?.[task.agents.length - 1] ?? null,
      sub: [STATUS[status], line && capital(String(line).split("\n")[0]), place].filter(Boolean).join(" · "), at };
  }

  artifactRow({ a, place, at }, h, remote) {
    return { kind: "artifact", key: `a:${a.machine ?? ""}:${a.id}`, art: a, label: a.title || a.id,
      sub: [a.task, place, remote ? machineName(a.machine) : null, `v${a.version ?? 1}`, ago(a.at)].filter(Boolean).join(" · "), at };
  }

  // The sessions core/search.js lists, each with its row: the quiet line has what its name doesn't say.
  sessionItems(q, remote, nameOf, icons) {
    const all = sessions({ nameOf, machineName });
    return listSessions(all, { q, recent: this.recent, here: this.here }).map((r) => ({ group: r.group, order: r.order, visited: r.visited,
      hay: haystack(...r.fields), names: r.names, make: () => ({ ...r, icon: icons[r.spaceId] ?? "#",
        sub: [r.group === "previous" ? "Previous" : null, r.on && !r.name.includes(r.on) ? r.on : null,
          // a lead is named by its project: the space it sits in, unless named the same
          r.project && !r.name.includes(r.space ?? "") && r.space !== r.project ? r.space : null, remote ? machineName(r.machine) : null].filter(Boolean).join(" · ") }) }));
  }

  // The list as drawn: each group's heading (with how many match), its rows, and "Show N more"; done tasks are one line
  // "Done · N" that opens in place. What Herdr knows is asked once for the lot, not once an item (inRender()).
  rows(q) {
    return inRender(() => {
      const rows = [];
      for (const g of this.build(q)) {
        const { group, label, count } = g;
        if (group === "done") {
          rows.push({ kind: "fold", key: "fold:done", label, count, open: this.opened });
          if (!this.opened) continue;
        } else if (label) rows.push({ kind: "head", key: `h:${group}`, label, count });
        const shown = this.more.has(group) ? g.items : g.items.slice(0, SHOWN);
        for (const x of shown) rows.push(x.make());
        if (count > shown.length) rows.push({ kind: "more", key: `more:${group}`, group, count: count - shown.length });
      }
      return rows;
    });
  }

  go(r, cx) {
    if (!r) return;
    if (r.kind === "fold" || r.kind === "more") {
      if (r.kind === "fold") this.opened = !this.opened;
      else this.more.add(r.group);
      // "Done" stays selected, so Enter again folds it
      this.sel = r.kind === "fold" ? r.key : null;
      this.kept = null;
      cx?.notify();
      return;
    }
    closeOverlay(props().overlay);
    if (r.kind === "session") goSession(r);
    else if (r.kind === "space") run("space.select", { id: r.id });
    else if (r.kind === "machine") {
      const s = spaces().find((x) => (x.machine ?? null) === (r.name ?? null));
      if (s) run("space.select", { id: s.id });
      else run("app.settings", { section: "machines" });
    } else if (r.kind === "task") this.openTask(r);
    else if (r.kind === "artifact") this.openArtifact(r.art);
  }

  // Its own dialog (SF-78): its worker (a worker asking first), else its last agent's conversation, else why there
  // is none.
  openTask(r) {
    const workers = r.live.filter((a) => a.role !== "reviewer");
    const w = workers.find((a) => a.status === "blocked") ?? workers[0] ?? r.live[0];
    const m = r.at_.machine, a = r.last?.address;
    const terminal = w?.address ?? (a ? (m && !String(a).includes("/") ? `${m}/${a}` : a) : null);
    return openTaskDialog({ terminal, task: r.ref, title: r.label, key: r.at_,
      log: !w && r.last?.log ? { path: r.last.log, kind: r.last.agent ?? null } : null, note: terminal ? null : "This task hasn't started." });
  }

  // Over the chat the keyboard was in, as its card opens it; else in the Artifacts sidebar.
  openArtifact(a) {
    const area = chatArea(this.openedAt);
    const show = area || !hasSidebarView() ? showViewer : (v) => showInSidebar(v) || showViewer(v);
    openViewer({ id: a.id, title: a.title, version: a.version, machine: a.machine ?? null }, area, show);
  }

  mark(r, t) {
    // The Tasks panel's mark (SF-208), blocked behind another task too
    if (r.kind === "task") return taskDot(r.held ? "blocked" : r.status, { pct: r.pct });
    if (r.kind === "artifact") return svg("mods/artifacts/artifacts.svg").size(14).flex_none().text_color(t.muted);
    if (r.kind === "machine") return svg("mods/workspace-chrome/server.svg").size(14).flex_none().text_color(t.muted);
    return div().w(14).flex_none().text_center().text_size(r.icon === "#" ? 15 : 13).text_color(t.muted).child(r.icon);
  }

  row(r, on, t) {
    if (r.kind === "head") {
      return h_flex().w_full().h(HEAD).px(14).pt(10).gap(6).items_center().text_size(TEXT.label).font_medium().text_color(t.dim)
        .child(r.label).child(div().text_color(t.dim).child(String(r.count)));
    }
    if (r.kind === "more" || r.kind === "fold") {
      const fold = r.kind === "fold";
      return h_flex().w_full().h(MORE).px(6).child(
        h_flex().flex_1().h_full().px(8).items_center().rounded(RADIUS.card).text_size(TEXT.label).text_color(fold ? t.dim : t.accent).cursor_pointer()
          .when(fold, (el) => el.font_medium())
          .when(on, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover))
          .child(fold ? `${r.label} · ${r.count} ${r.open ? "▾" : "▸"}` : `Show ${r.count} more`));
    }
    return h_flex().w_full().h(ROW).px(6).child(
      h_flex().flex_1().min_w(0).h_full().px(8).gap(10).items_center().rounded(RADIUS.card).cursor_pointer()
        .when(on, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover))
        .child(this.mark(r, t))
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(h_flex().min_w(0).gap(8).items_center()
            .when(r.kind === "task", (el) => el.child(div().flex_none().w(this.idWidth).font_family(ID_FONT).text_size(ID_SIZE).text_color(t.dim).child(r.ref)))
            // a session in a project: the project quieter, and cut first; its space and role never
            .child(r.project
              ? h_flex().flex_1().min_w(0).text_size(TEXT.body)
                .child(div().min_w(0).truncate().text_color(t.dim).child(r.project))
                .child(div().flex_none().text_color(t.dim).child(r.sep))
                .child(div().flex_none().max_w_full().truncate().text_color(t.foreground).child(r.name))
              : div().flex_1().min_w(0).truncate().text_size(TEXT.body).text_color(t.foreground).when(Boolean(r.active), (d) => d.font_semibold()).child(r.label)))
          .when(Boolean(r.sub), (el) => el.child(div().min_w(0).truncate().text_size(TEXT.label).text_color(t.dim).child(r.sub)))));
  }

  // One copy of Herdr's live lists for the whole render (live.js): past ~50 ms Herdr stops it.
  render(cx) {
    return inRender(() => this.draw(cx));
  }

  draw(cx) {
    const t = theme();
    const q = this.input.value().trim();
    // ↑/↓ draws the rows it moved over again, without making them anew
    const rows = this.kept ?? this.rows(q);
    this.kept = null;
    this.drawn = rows;
    this.idWidth = Math.ceil(Math.max(0, ...rows.map((r) => r.ref?.length ?? 0)) * ID_CHAR) + 1;
    const pickable = rows.filter((r) => r.kind !== "head");
    const at = Math.max(0, pickable.findIndex((r) => r.key === this.sel));
    const cur = (this.current = pickable[at] ?? null);
    const move = (d, cx) => {
      if (!pickable.length) return;
      const next = pickable[Math.max(0, Math.min(pickable.length - 1, at + d))];
      this.sel = next.key;
      this.kept = rows;
      const i = rows.indexOf(next);
      // The group's heading stays in view over its first row.
      this.scroll.scroll_to_item(rows[i - 1]?.kind === "head" && d < 0 ? i - 1 : i);
      cx.notify();
    };
    const loading = this.loading.size > 0;
    const empty = !rows.length
      ? v_flex().h(120).items_center().justify_center().gap(4).text_size(13).text_color(t.dim)
        .child(loading ? "Reading tasks and artifacts…" : q ? "Nothing found. Try fewer words." : "Nothing here.")
      : null;
    const sizes = rows.map((r) => (r.kind === "head" ? HEAD : r.kind === "more" || r.kind === "fold" ? MORE : ROW));
    const listH = Math.min(LIST_MAX, sizes.reduce((a, b) => a + b, 0));
    return v_flex().id("jump").w_full().bg(t.popover).text_size(13)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); return; }
        if (e.key === "down" || (e.key === "n" && e.modifiers.control)) move(1, cx);
        else if (e.key === "up" || (e.key === "p" && e.modifiers.control)) move(-1, cx);
        else return;
        cx.stop_propagation();
      })
      .child(h_flex().h(48).flex_none().px(16).gap(10).items_center().border_b(1).border_color(t.border)
        .child(svg("mods/workspace-chrome/search.svg").size(15).flex_none().text_color(t.dim))
        .child(Input.new(this.input).flex_1().h_full().text_size(14).text_color(t.foreground)))
      .child(empty ?? div().relative().h(listH + 8).py(4)
        .child(v_virtual_list("jump-list", rows.length, sizes,
          (i) => rows[i].key, (range) => rows.slice(range.start, range.end).map((r) => this.row(r, r === cur, t)))
          .track_scroll(this.scroll).size_full()
          // Rows take no handlers: the list says which one was pressed.
          .on_item_click((key, cx) => this.go(this.drawn.find((r) => r.key === key && r.kind !== "head"), cx)))
        .child(Scrollbar.vertical("jump-list").absolute().inset_0()));
  }
}

guardStart(Jump);
