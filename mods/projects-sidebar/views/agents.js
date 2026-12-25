// Adapted from better-sidebar in munza/herdr-mods (Apache-2.0, ../LICENSE), then changed: see NOTICE.
// Adapted from Herdr's shipped agents mod, with grouping by main space and by
// name prefix. Agents in grouped or priority views; parents take their most urgent sub-agent's place.
// A viewed done agent stays in Done until left.

import { div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  agents,
  terminals,
  panes,
  focused,
  spaces,
  run,
  theme,
  shared,
  setShared,
  setAgentOrder,
  window,
  layout,
  notify,
  openOverlay,
} from "herdr";
import { findNode } from "./find-node.js";
import { pinTagText } from "../project-groups.js";
import { detachedByTab, detachedStatus, tabSessions } from "../project-header.js";
import { calm } from "../look.js";
import { stateMark } from "../state-mark.js";
import { SAYS, groupWord, itemWord, sessionWord, waits } from "../core/session-state.js";
import { LEADS, ROLE, ownerOf, roleFirst, roleOf, whoIs } from "../core/roles.js";
import { whoName } from "../who-name.js";
import { TEXT, Icon, IconButton, GroupHeader, Menu, MenuLabel, MenuOption } from "./ui.js";

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const sidebarWidth = () => findNode(layout(), "sidebar")?.size?.px ?? Infinity;
const narrow = () => sidebarWidth() < 160;
// Calm look: narrower than this a row says only what waits or is ready, so "working" doesn't take the name's room.
export const SLIM = 230;
// The heights of a session's row under its space in the Calm look: one line, and two ("question" or "error" with little room).
const LINE = 26, TWO_LINES = 42;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = findNode(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  run("layout.resize", {
    id: "sidebar",
    px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44,
  });
}

const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

function lead(tab, all = panes()) {
  const mine = all.filter((p) => p.tab === tab.id && p.terminal);
  return mine.find((p) => p.program?.agent) ?? mine.find((p) => p.focused) ?? mine[0];
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  const telling =
    live &&
    live !== prog &&
    !/^[~/]|^[A-Za-z]:\\/.test(live) &&
    !live.includes("@") &&
    live.toLowerCase() !== l?.program?.key;
  return tab.name === prog && telling ? live : tab.name;
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
// The group of the task workers that no space takes.
const ORPHANS = { id: "orphans", label: "Other task workers" };
// A task's worker (not its reviewer or helper): counted, and listed even when its parent is not.
const HELPERS = ["reviewer", "helper"];
const isWorker = (k) => Boolean(k.labels?.["herdr.task"]) && !HELPERS.includes(k.labels["herdr.role"]);
// Live child agents by parent, built once per render.
function byParent(agentTerms) {
  const kids = new Map();
  for (const k of agentTerms) {
    if (!k.parent) continue;
    if (!kids.has(k.parent)) kids.set(k.parent, []);
    kids.get(k.parent).push(k);
  }
  return kids;
}
// k's parent as an address: another machine's terminal can name its parent on that machine ("t5" for "vm/t5", as in
// core/chat-view.js parentAddr). A task's terminal always means that: its parent is on its own machine, also once gone.
// Another child means it while the list has that terminal, else one of this computer (herdr.d.ts: those are bare).
function parentOf(k, known) {
  const m = k.address.includes("/") ? k.address.split("/")[0] : null;
  if (!m || !k.parent || k.parent.includes("/")) return k.parent;
  const there = `${m}/${k.parent}`;
  return k.labels?.["herdr.task"] || known.has(there) ? there : k.parent;
}
// The state of a session without a pane, in the words of an agents() entry.
function paneless(k, seen) {
  const status = detachedStatus(k, seen) ?? "idle";
  return status === "error" ? "blocked" : status;
}
// Show a detached session where it is: its space and tab; a worker without a tab is peeked at.
function openEntry(a) {
  if (a.pane) return void run("pane.focus", { pane: a.pane });
  if (!a.tab) return void run("terminal.peek", { terminal: a.address });
  run("space.select", { id: a.space });
  run("tab.select", { id: a.tab });
}
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
  { id: "parent", label: "Grouped by main space", icon: "git-branch" },
  { id: "prefix", label: "Grouped by prefix", icon: "tag" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const CALM_SECTION = { ...SECTION, 3: "Ready" }; // the Calm look's word for it (core/session-state.js)
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

// PR-12, INS-4 and PLAT-work, also after a folder such as feature/INS-4: capitals
// need nothing more, while lower case needs a number so my-mods is no prefix.
const PREFIX = /(?:^|\/)(?:([A-Z][A-Z0-9]*)-\S|([A-Za-z][A-Za-z0-9]*)-\d)/;
export function namePrefix(...names) {
  for (const name of names) {
    const match = PREFIX.exec(name ?? "");
    if (match) return (match[1] ?? match[2]).toUpperCase();
  }
  return null;
}

// The main space of each space, as the spaces block publishes it (none until it has).
const spaceParents = () => shared("projects-sidebar.space-parents") ?? {};

// How `sort` gathers agents: a group's key and heading. Null keeps priority's sections.
function grouping(sort, tabName) {
  const bySpace = (a) => (a.space ? { id: `sp-${a.space}`, label: a.space_name || "" } : ORPHANS);
  if (sort === "grouped") return bySpace;
  if (sort === "parent") {
    const parents = spaceParents();
    return (a) => {
      const parent = parents[a.space];
      return parent ? { id: `repo-${parent.key}`, label: parent.label } : bySpace(a);
    };
  }
  if (sort === "prefix")
    return (a) => {
      const prefix = namePrefix(a.space_name, tabName(a));
      return prefix
        ? { id: `prefix-${prefix}`, label: `${prefix}-` }
        : { id: "prefix-none", label: "No prefix" };
    };
  return null;
}

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint
    ? svg(p.icon).size(size).flex_none().text_color(color)
    : image(p.icon).w(size).h(size).flex_none();
}

// What a row calls an agent: its tab's title, or failing that its own.
function agentLabel() {
  const tabs = spaces().flatMap((s) => s.tabs);
  return (a) => {
    const tab = tabs.find((candidate) => candidate.id === a.tab);
    return tab ? title(tab, lead(tab)) : a.title || a.program?.name || "";
  };
}

// Same group next to each other, so the list reads, and next-agent keys move, in order.
function gatherGroups(list, groupOf, sortId) {
  const gathered = new Map();
  for (const a of list) {
    const { id } = groupOf(a);
    gathered.set(id, [...(gathered.get(id) ?? []), a]);
  }
  const ids = [...gathered.keys()];
  // The workers no space takes come last.
  ids.sort((x, y) => (x === ORPHANS.id) - (y === ORPHANS.id));
  if (sortId === "prefix")
    ids.sort((x, y) => (x === "prefix-none") - (y === "prefix-none") || x.localeCompare(y));
  return ids.flatMap((id) => gathered.get(id));
}

export class Agents {
  init(_props, cx) {
    this.sortOpen = false;
    this.sortFocus = cx.focus_handle();
    this.folded = new Set();
    // Each agent's last state and when it changed (ms), kept across restarts.
    this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}");
    this.pins = JSON.parse(localStorage.getItem("pins") ?? "[]");
    cx.timer.every(30000, (cx) => cx.notify());
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed))
      if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  setPins(pins) {
    this.pins = pins;
    localStorage.setItem("pins", JSON.stringify(pins));
  }

  // Drops pins of agents that ended. Only for machines the list has heard from:
  // right after a start, or while a machine connects, its agents aren't listed yet.
  prunePins(all) {
    const machine = (addr) => (addr.includes("/") ? addr.split("/")[0] : "");
    const heard = new Set(all.map((k) => machine(k.address)));
    const live = new Set(all.filter((k) => k.state === "live").map((k) => k.address));
    const kept = this.pins.filter((p) => !heard.has(machine(p)) || live.has(p));
    if (kept.length !== this.pins.length) this.setPins(kept);
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  // Looking at a done agent makes it idle; it stays with Done until you leave
  // it rather than drop away under you. Any other change moves it at once.
  hold(list) {
    const cur = list.find((a) => a.focused);
    const same = cur && cur.address === this.held?.address;
    // Arriving, or any change but done turning idle, sets what it was.
    if (!same || cur.status !== "idle")
      this.held = cur ? { address: cur.address, rank: RANK[cur.status] ?? 0 } : null;
  }

  rank(a) {
    const sawDone =
      a.address === this.held?.address && this.held.rank === RANK.done && a.status === "idle";
    return sawDone ? RANK.done : this.rankOf(a.address, a.status);
  }

  // How long a row has said its word, or null: a question a card holds came later than the state Herdr's word is stamped by.
  wordSince(address, status, now) {
    const at = this.changed[address]?.at;
    return at && this.rankOf(address, status) === (RANK[status] ?? 0) ? duration(now - at) : null;
  }

  // Calm look: a session whose question a card holds says "question" while Herdr calls it working: it stands with what waits.
  rankOf(address, status) {
    const tone = this.calm ? this.says(address, status)?.tone : null;
    return tone === "red" ? RANK.blocked : tone === "green" ? RANK.done : (RANK[status] ?? 0);
  }

  // Sort menu for the lists view's tab bar.
  sortMenu() {
    return this.renderSortMenu(sortOf());
  }

  sortOptions() {
    const on = sortOf().id;
    return SORTS.map((s) =>
      MenuOption({
        id: `sort-${s.id}`,
        icon: s.icon,
        label: s.label,
        selected: s.id === on,
        onClick: (cx) => {
          setShared("agents.sort", s.id);
          this.sortOpen = false;
          cx.notify();
        },
      }),
    );
  }

  renderSortMenu(sort) {
    return Menu({
      id: "ag-sort-menu",
      open: this.sortOpen,
      focus: this.sortFocus,
      onOpenChange: (open, cx) => {
        this.sortOpen = open;
        cx.notify();
      },
      trigger: IconButton({
        id: "ag-sort",
        icon: sort.icon,
        label: `Sort agents: ${sort.label}`,
        iconSize: 14,
        muted: true,
      }),
      children: [MenuLabel("Sort agents"), ...this.sortOptions()],
    });
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it. `index` is byParent().
  tree(index, addr, lead = []) {
    const kids = index.get(addr) ?? [];
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(index, k.address, [...lead, last ? "" : "│"]),
      ];
    });
  }

  subRow(t, s, shown, compact) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    const say = this.calm ? this.says(k.address, st) : null;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(39)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .when(Boolean(this.calm), (el) => this.trackHover(el, k.address))
      .on_click(() => this.peek(k.address))
      .children(
        s.lines.map((l) =>
          div()
            .self_start()
            .mt(-4)
            .w(9)
            .h(17)
            .mr(4)
            .flex_none()
            .when(Boolean(l), (el) => el.border_l(1.5).border_color(t.input))
            .when(l === "└" || l === "├", (el) => el.border_b(1.5).rounded_bl(6)),
        ),
      )
      .when(Boolean(pic) && !this.calm, (el) => el.child(div().mr(8).child(pic)))
      .when(Boolean(this.calm), (el) =>
        el.child(whoName(`who-${k.address}`, this.who(k.address, k.name, k.labels?.["herdr.task"] || k.template || k.program?.name || k.address), { strong: on || waits(say), lit: on }).flex_1()))
      .when(!this.calm, (el) => el.child(
        div()
          .flex_1()
          .truncate()
          .text_color(on || waits(say) ? t.foreground : t.muted)
          .child(k.name || k.labels?.["herdr.task"] || k.template || k.program?.name || k.address),
      ))
      .child(this.calm ? this.calmEnd(t, { address: k.address, pic, say, lit: on, stacked: false }) : this.status(t, { status: st }, compact));
  }

  // compact: a ! for blocked where a header already says "Needs you".
  status(t, a, compact = false) {
    const color = t[a.status] ?? t.dim;
    if (a.status === "working")
      return Icon("spinner").size(12).mx(1).flex_none().text_color(t.working).spin(900);
    if (a.status === "blocked" && compact)
      return div()
        .size(14)
        .flex_none()
        .rounded(4)
        .bg(t.blocked + "26")
        .text_size(TEXT.avatar)
        .font_bold()
        .text_color(t.blocked)
        .flex()
        .items_center()
        .justify_center()
        .child("!");
    if (a.status === "blocked")
      return div()
        .flex_none()
        .px(6)
        .h(18)
        .rounded(5)
        .bg(t.blocked + "26")
        .text_size(TEXT.avatar)
        .font_semibold()
        .text_color(t.blocked)
        .flex()
        .items_center()
        .child("Needs you");
    // Idle: a ring; done: a dot.
    if (a.status === "idle")
      return div()
        .size(7)
        .mx(3)
        .flex_none()
        .rounded(4)
        .border(1.5)
        .border_color(t.idle ?? t.dim);
    return div()
      .size(7)
      .mx(3)
      .flex_none()
      .rounded(4)
      .bg(a.status === "done" ? color : t.dim + "00");
  }

  // opts, from the lists view: `view` already read, `heading: false` under its tabs.
  render(opts = {}) {
    const t = theme();
    const view = opts.view ?? this.readView();
    // Herdr's next-agent keys walk agents(); a session without a pane is not one.
    setAgentOrder(view.list.filter((a) => a.pane).map((a) => a.address));
    const rows = view.collapsed
      ? view.list.flatMap((a, i) => this.agentWithSubs(a, i, view, t))
      : view.groups.flatMap((group, index) => this.groupRows(group, index, view, t));

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      // Under the lists view's tabs, the tab bar's space divides it instead.
      .when(opts.heading !== false, (el) => el.border_t(1).border_color(t.border))
      .text_size(TEXT.body)
      .when(!view.collapsed && opts.heading !== false, (el) => el.child(this.heading(view.sort, t)))
      .when(view.list.length === 0 && !view.collapsed, (el) => el.child(this.emptyMessage(t)))
      .child(
        v_flex()
          .id("ag-list")
          .flex_1()
          .min_h(0)
          .px(view.collapsed ? 0 : 8)
          .overflow_y_scrollbar()
          .mode("always")
          .children(rows),
      )
      .when(view.collapsed, (el) => el.child(this.expandRow(t)));
  }

  // ── What to show ──────────────────────────────────────────────────────────

  // Everything one render needs: the agents in order, in their groups.
  readView() {
    const sort = sortOf();
    const all = terminals();
    const now = Date.now();
    this.look(all);
    const { paneAgents, entries, index } = this.sessions(all);
    this.listed = new Map(paneAgents.map((a) => [a.address, a.status]));
    this.track(entries, now);
    this.hold(entries);
    this.prunePins(all);

    const byPriority = sort.id === "priority";
    const urgency = this.urgencies(entries, index);
    const ordered = byPriority ? this.byUrgency(entries, urgency) : entries;
    const pinned = this.pins.map((p) => ordered.find((a) => a.address === p)).filter(Boolean);
    const unpinned = ordered.filter((a) => !this.pins.includes(a.address));

    const label = agentLabel();
    const groupOf = grouping(sort.id, label);
    const rest = groupOf ? gatherGroups(unpinned, groupOf, sort.id) : unpinned;
    const list = [...pinned, ...rest];
    // The badge: every listed session, and the task workers under them.
    const workers = entries.reduce((n, a) => n + this.tree(index, a.address).filter((s) => isWorker(s.t)).length, 0);
    return {
      sort,
      count: entries.length + workers,
      index,
      now,
      byPriority,
      collapsed: narrow(),
      shown: focused()?.agent,
      list,
      label,
      groups: this.makeGroups(pinned, rest, groupOf, byPriority, urgency),
    };
  }

  // Calm look (look.js): asked once a draw, with each session's own record, which alone knows an error.
  look(all) {
    this.calm = calm();
    this.leads = null;
    this.records = new Map(all.map((k) => [k.address, k]));
    if (!this.calm) return;
    this.slim = sidebarWidth() < SLIM;
    this.asks = shared("inbox.asks");
    // What each task's worker is waited on for, by address (lib/inbox.js reads the tasks): herdr-task ask, ready to accept, stopped.
    // Its session is idle by then and says nothing. "asks": a session that asks, or one at Claude's folder question, which has no
    // state yet.
    this.tasks = new Map();
    for (const x of shared("inbox.tasks") ?? [])
      for (const address of x.live ?? []) if (roleOf(this.records.get(address)) === ROLE.worker) this.tasks.set(address, x.kind === "asks" ? { ...SAYS.question, unless: true } : itemWord(x));
  }

  // What a session says (core/session-state.js), or null.
  says(address, status) {
    return this.taskSays(address, status) ?? this.ownWord(address, status);
  }

  ownWord(address, status) {
    return sessionWord(status, this.records?.get(address), { asks: this.asks });
  }

  // What a worker's task says for it, or null: its own question or error goes first, and one at work again isn't ready, nor still asking.
  taskSays(address, status) {
    const say = this.tasks?.get(address);
    if (!say) return null;
    const own = this.ownWord(address, status);
    return waits(own) || (own && (say.unless || !waits(say))) ? null : say;
  }

  // Calm look: who leads a project (leadsOf: views/lists.js, the one view that knows; an Agents block alone reads what a lists view
  // told, if one did), and which session each tab is named for. An Assistant's chat with none yet has its tab's name itself (null).
  // Without that look the leads are only told on, and kept from a role of the person's own (named).
  roles(entries, data) {
    this.topics = shared("tabbar.topics") !== false;
    this.led = this.leadsOf ? this.leadsOf(data) : new Set(shared(LEADS) ?? []);
    if (!this.calm) return;
    this.leads = this.led;
    const byTab = new Map();
    for (const a of entries) if (a.tab) byTab.set(a.tab, [...(byTab.get(a.tab) ?? []), this.records.get(a.address) ?? a]);
    this.owners = new Map([...byTab].map(([tab, list]) => [tab, ownerOf(list).address]));
    for (const s of Object.values(data.slots ?? {}))
      if (byTab.has(s?.tab) && data.panes.some((p) => p.pane === s.pane && p.tab === s.tab) && !byTab.get(s.tab).some((k) => roleOf(k)?.startsWith(ROLE.assistant))) this.owners.set(s.tab, null);
  }

  // Calm look: a session's role alone, or null.
  role(address) {
    return roleOf(this.records.get(address), { lead: this.leads.has(address) });
  }

  // Calm look, a space's team (the Spaces list): the workers and reviewers of tasks that have no tab of their own there, as
  // { kid: record, st: state }. They stand where the Agents tab has them: under a session of the space (own: the addresses of its
  // rows), or, when their parent isn't listed, by the space their task is of. Any other sub-agent stays in the Agents tab alone.
  team(space, own, view) {
    const under = (address) => this.tree(view.index, address).map((s) => ({ kid: s.t, st: kidStatus(s.t, this.listed) }));
    if (this.lostOf !== view.list) {
      this.lostOf = view.list;
      this.lost = new Map();
      // By address: the list may be sorted by urgency, and rows here stay put.
      for (const a of [...view.list].sort((x, y) => x.address.localeCompare(y.address, "en", { numeric: true }))) if (!a.pane && !a.tab && a.space && !this.pins.includes(a.address)) this.lost.set(a.space, [...(this.lost.get(a.space) ?? []), a]);
    }
    const lost = (this.lost.get(space) ?? []).flatMap((a) => [{ kid: this.records.get(a.address), st: a.status }, ...under(a.address)]);
    return [...own.flatMap(under), ...lost].filter((x) => [ROLE.worker, ROLE.reviewer].includes(this.role(x.kid?.address)));
  }

  // Who one of those is.
  kidWho(k) {
    return this.who(k.address, k.name, k.labels?.["herdr.task"] || k.address);
  }

  // Calm look: a session's role and what it is on (core/roles.js). name: its tab's.
  who(address, name, program, tab = null) {
    return whoIs(this.records.get(address) ?? null, { lead: this.leads.has(address), name: tab && this.owners.has(tab) && this.owners.get(tab) !== address ? null : name, program, topics: this.topics });
  }

  // The switch off: the row's name as ever, with the role the person gave in front (SF-186).
  named(address, name, program) {
    return roleFirst(name, this.records.get(address) ?? null, { lead: this.led?.has(address), name, program, topics: this.topics });
  }

  // A session's right-click menu: its tab's, as the tab bar opens it (mods/menu-tasks). A row without a tab has none.
  tabMenu(row, tab, space) {
    return row.when(Boolean(tab), (el) => el.on_mouse_down("right", (_e, cx) => {
      cx.stop_propagation();
      openOverlay({ mod: "menu-tasks", kind: "popup", width: 236, height: 207, props: { tab: "tab", target: { id: tab, space } } });
    }));
  }

  // What the list is of: the sessions of the Spaces list (agents in a pane and the detached ones tied to an open tab, in space and
  // tab order), then the task workers whose parent is not listed; and the index of everyone's live child agents.
  sessions(all) {
    const paneAgents = agents();
    const allPanes = panes();
    const detached = detachedByTab(all, allPanes);
    const paneAt = new Map(allPanes.map((p, i) => [p.pane, i]));
    const byTab = new Map();
    for (const a of paneAgents) {
      if (!byTab.has(a.tab)) byTab.set(a.tab, []);
      byTab.get(a.tab).push(a);
    }
    const addresses = new Set(all.map((k) => k.address));
    const live = all
      .filter((k) => k.program?.agent && k.state === "live")
      .map((k) => (k.parent ? { ...k, parent: parentOf(k, addresses) } : k));
    const inPane = new Set(paneAgents.map((a) => a.address));
    const at = focused()?.tab;
    const seen = shared("chat.seen");
    const known = spaces();
    const entries = [];
    for (const space of known)
      for (const tab of space.tabs) {
        for (const { a, term } of tabSessions(tab, byTab.get(tab.id) ?? [], paneAt, detached)) {
          byTab.delete(tab.id);
          if (a) entries.push(a);
          else if (term.state === "live" && !inPane.has(term.address))
            entries.push(this.entry(term, space, tab, paneless(term, seen), at === tab.id));
        }
      }
    // An agent whose tab the spaces don't list (yet) is still an agent.
    entries.push(...[...byTab.values()].flat());

    const top = new Set(entries.map((a) => a.address));
    const index = byParent(live.filter((k) => !top.has(k.address)));
    const under = new Set(entries.flatMap((a) => this.tree(index, a.address).map((s) => s.t.address)));
    const lost = live.filter((k) => !top.has(k.address) && !under.has(k.address) && k.labels?.["herdr.task"]);
    const lostAt = new Set(lost.map((k) => k.address));
    const spaceOf = new Map(known.map((s) => [s.id, s]));
    for (const k of lost) {
      if (lostAt.has(k.parent)) continue; // shown under its lost parent
      // Another machine's space ids carry its name, as its tab ids do.
      const id = k.labels["herdr.task.space"];
      const space = spaceOf.get(k.address.includes("/") ? `${k.address.split("/")[0]}/${id}` : id);
      entries.push(this.entry(k, space, null, paneless(k, seen), false));
    }
    this.roles(entries, { spaces: known, agents: paneAgents, terminals: all, panes: allPanes, slots: shared("coordinator.slots"), tab: at, seen });
    return { paneAgents, entries, index };
  }

  // A terminal without a pane, in the shape of an agents() entry.
  entry(k, space, tab, status, isFocused) {
    return {
      address: k.address,
      pane: null,
      space: space?.id ?? null,
      space_name: space?.name ?? "",
      tab: tab?.id ?? null,
      tab_name: tab?.name ?? (k.name || k.labels?.["herdr.task"] || k.address),
      program: k.program,
      status,
      seq: 0,
      focused: isFocused,
    };
  }

  // An agent's urgency is its own or its most urgent sub-agent's.
  urgencies(list, index) {
    const kids = (a) =>
      this.tree(index, a.address).map((s) => this.rankOf(s.t.address, kidStatus(s.t, this.listed)));
    return new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...kids(a))]));
  }

  byUrgency(list, urgency) {
    const rankOf = (a) => urgency.get(a.address);
    return [...list].sort(
      (x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq,
    );
  }

  // Groups in list order: spaces (grouped) or priority sections. Agents of a
  // space are next to each other in agents(), so neighbours make a group.
  makeGroups(pinned, rest, groupOf, byPriority, urgency) {
    const groups = pinned.length
      ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }]
      : [];
    for (const a of rest) {
      const rank = urgency.get(a.address) || RANK.idle;
      const group = groupOf ? groupOf(a) : { id: `sec-${rank}`, label: (this.calm ? CALM_SECTION : SECTION)[rank] };
      if (groups.at(-1)?.id === group.id) groups.at(-1).members.push(a);
      else
        groups.push({ ...group, status: byPriority ? SECTION_STATUS[rank] : null, members: [a] });
    }
    return groups;
  }

  toggleFold(id, cx) {
    if (!this.folded.delete(id)) this.folded.add(id);
    cx.notify();
  }

  // ── Drawing ───────────────────────────────────────────────────────────────

  heading(sort, t) {
    return h_flex()
      .px(16)
      .h(41)
      .pt(14)
      .pb(5)
      .flex_none()
      .items_center()
      .justify_between()
      .child(div().text_size(TEXT.label).font_medium().text_color(t.dim).child("Agents"))
      .child(this.renderSortMenu(sort));
  }

  emptyMessage(t) {
    return div()
      .px(12)
      .text_size(TEXT.small)
      .text_color(t.dim)
      .child(
        "No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.",
      );
  }

  // Under the compact rail, the way back to the full sidebar.
  expandRow(t) {
    return h_flex()
      .h(28)
      .items_center()
      .justify_center()
      .child(
        div()
          .id("collapse")
          .text_size(TEXT.body)
          .text_color(t.dim)
          .hover((s) => s.text_color(t.foreground))
          .on_click(toggleSidebar)
          .child("»"),
      );
  }

  groupRows(group, index, view, t) {
    const members = this.folded.has(group.id)
      ? []
      : group.members.flatMap((a, i) => this.agentWithSubs(a, i, view, t));
    return [this.groupHeader(group, index, view, t), ...members];
  }

  // Folded, a group's header also says its most urgent state.
  groupHeader(group, index, view, t) {
    const folded = this.folded.has(group.id);
    const top = group.members.reduce(
      (most, a) => ((RANK[a.status] ?? 0) > (RANK[most] ?? 0) ? a.status : most),
      null,
    );
    const showTop = folded && !view.byPriority && top && top !== "idle";
    return GroupHeader({
      id: group.id,
      label: group.label,
      count: group.members.length,
      labelColor: this.calm ? undefined : t[group.status],
      folded,
      divided: index > 0,
      action: this.calm ? this.calmGroup(group, folded && !view.byPriority) : showTop ? this.status(t, { status: top }, true) : null,
      onClick: (cx) => this.toggleFold(group.id, cx),
    });
  }

  // Calm look: what a folded group's sessions say together.
  calmGroup(group, shown) {
    const say = shown ? groupWord(group.members.map((a) => this.says(a.address, a.status))) : null;
    return say ? stateMark(`group-state-${group.id}`, say) : null;
  }

  // Calm look: a row under the pointer (the same field agentRow keeps).
  trackHover(el, address) {
    return el.on_hover((on, cx) => {
      if (on) this.hovered = address;
      else if (this.hovered === address) this.hovered = null;
      cx.notify();
    });
  }

  // Calm look with little room: a question or an error stands on a line of its own under the name, which keeps the row's width.
  twoLines(say) {
    return Boolean(this.calm && this.slim && waits(say));
  }

  rowHeight(say) {
    return this.twoLines(say) ? TWO_LINES : LINE;
  }

  // Its word; since: how long it has been so, in the tooltip.
  word(address, say, lit, since) {
    return stateMark(`state-${address}`, say, { lit }).when(Boolean(since), (m) => m.tooltip(`${say.word} for ${since}`));
  }

  // A row's parts, side by side in the row, or over its word.
  parts(row, list, { address, say, lit, since }) {
    if (!this.twoLines(say)) return row.children(list);
    return row.child(v_flex().id(`two-${address}`).flex_1().min_w(0).gap(1)
      .child(h_flex().gap(9).items_center().min_w(0).children(list))
      .child(this.word(address, say, lit, since)));
  }

  // Calm look: a row's right end. Its word, unless it has a line of its own; the program's icon and the address only under the
  // pointer, before the word, so neither the word nor the start of the name moves. since: how long it has been so, in the word's tooltip.
  // stacked: the row is drawn by parts(), which gives the word that line; a sub-agent's row has one line and keeps it here.
  calmEnd(t, { address, pic, say, lit = false, pin = null, since = null, stacked = true }) {
    const over = this.hovered === address;
    const word = say && !(this.slim && say.tone === "quiet") && !(stacked && this.twoLines(say)) ? say : null;
    return h_flex()
      .flex_none()
      .items_center()
      .gap(4)
      .when(over && Boolean(pin), (el) => el.child(pin))
      .when(over && Boolean(pic), (el) => el.child(div().id(`icon-${address}`).flex_none().child(pic)))
      .when(over, (el) => el.child(this.addressChip(address, t).text_color(lit ? t.foreground : t.muted)))
      .when(Boolean(word), (el) => el.child(this.word(address, word, lit, since)));
  }

  // Calm look, under a space: a worker or a reviewer with no tab (team()). A click peeks at it, as in the Agents tab. bare: in the
  // opened list of Workers, where the role is said already.
  kidRow({ kid, st }, view, t, { bare = false } = {}) {
    const lit = kid.address === view.shown;
    const say = this.says(kid.address, st);
    const row = h_flex()
      .id(`kid-${kid.address}`)
      .px(8)
      .flex_none()
      .rounded(8)
      .items_center()
      .gap(9)
      .when(lit, (el) => el.bg(t.selected))
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => this.peek(kid.address));
    return this.parts(this.trackHover(row, kid.address), [
      whoName(`who-${kid.address}`, this.bare(this.kidWho(kid), bare), { strong: lit || waits(say), lit }).flex_1(),
      this.calmEnd(t, { address: kid.address, pic: icon(kid.program, 14, t.foreground), say, lit }),
    ], { address: kid.address, say, lit });
  }

  // Without the role, in a list whose heading says it; the role stays when there is nothing else to say.
  bare(who, on = true) {
    return on && who.on ? { role: null, on: who.on } : who;
  }

  // Calm look: several workers of a space in one row, "Workers > 4 tasks"; a click opens and closes them. say: what the ones not
  // shown under it say together, or null.
  workersRow(id, n, open, say, t, toggle) {
    const word = say && !(this.slim && say.tone === "quiet") ? say : null;
    return h_flex()
      .id(`workers-${id}`)
      .px(8)
      .flex_none()
      .rounded(8)
      .items_center()
      .gap(7)
      .text_color(t.muted)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(open ? "Close" : "Open")
      .on_click((_e, cx) => toggle(cx))
      .child(div().flex_none().font_medium().child("Workers"))
      .child(Icon(`chevron-${open ? "down" : "right"}`, 11))
      .child(div().flex_1().min_w(0).truncate().child(`${n} tasks`))
      .when(Boolean(word), (el) => el.child(stateMark(`workers-state-${id}`, word)));
  }

  agentWithSubs(a, i, view, t) {
    if (view.collapsed) return [this.railRow(a, i, t)];
    // Under its space (the Spaces list) a session is one row: its sub-agents aren't listed there.
    if (view.nested) return [this.agentRow(a, [], view, t)];
    const subs = this.tree(view.index, a.address);
    const row = this.agentRow(a, subs, view, t);
    if (this.folded.has(a.address)) return [row];
    return [row, ...subs.map((s) => this.subRow(t, s, view.shown, view.byPriority))];
  }

  railRow(a, i, t) {
    return h_flex()
      .id(`ag-${a.address}`)
      .h(26)
      .px(8)
      .flex_none()
      .items_center()
      .gap(4)
      .hover((s) => s.bg(t.hover))
      .on_click(() => openEntry(a))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .whitespace_nowrap()
          .text_right()
          .text_color(t.muted)
          .child(String(i + 1)),
      )
      .child(
        h_flex()
          .w(14)
          .flex_none()
          .items_center()
          .justify_center()
          .when(!this.calm, (el) => el.child(this.status(t, a, true)))
          .when(Boolean(this.calm && this.says(a.address, a.status)), (el) => el.child(stateMark(`state-${a.address}`, this.says(a.address, a.status), { short: true }))),
      );
  }

  agentRow(a, subs, view, t) {
    const pic = icon(a.program, this.calm ? 14 : 16, t.foreground);
    const hovered = this.hovered === a.address;
    const when = this.since(a);
    const say = this.calm ? this.says(a.address, a.status) : null;
    const since = this.calm ? this.wordSince(a.address, a.status, view.now) : null;
    const row = this.tabMenu(h_flex(), a.tab, a.space)
      .id(`ag-${a.address}`)
      .px(8)
      .h(this.twoLines(say) ? TWO_LINES : 30)
      .flex_none()
      .rounded(8)
      .items_center()
      .gap(9)
      .when(a.focused, (el) => el.bg(t.selected))
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_hover((on, cx) => {
        if (on) this.hovered = a.address;
        else if (hovered) this.hovered = null;
        cx.notify();
      })
      .on_click(() => openEntry(a));
    if (this.calm)
      return this.parts(row, [
        this.agentName(a, view, t, say),
        ...(subs.length > 0 ? [this.foldButton(a, subs, t)] : []),
        this.calmEnd(t, { address: a.address, pic, say, lit: a.focused, pin: hovered ? this.pinButton(a, t) : null, since }),
      ], { address: a.address, say, lit: a.focused, since });
    return row
      .when(Boolean(pic), (el) => el.child(this.agentIcon(a, pic, subs)))
      .child(this.agentName(a, view, t, say))
      .when(subs.length > 0, (el) => el.child(this.foldButton(a, subs, t)))
      // Time, status and ID sit together at the right edge, a few px apart.
      .child(
        h_flex()
          .flex_none()
          .items_center()
          .gap(4)
          .when(hovered, (el) => el.child(this.pinButton(a, t)))
          .when(!hovered && Boolean(when), (el) =>
            el.child(div().flex_none().text_size(TEXT.caption).text_color(t.dim).child(duration(view.now - when))),
          )
          // Under its space a session that needs you is tinted red already: the status is the compact one.
          .child(this.statusCell(t, a, view.nested || (view.byPriority && !this.pins.includes(a.address))))
          .child(this.addressChip(a.address, t)),
      );
  }

  // The status mark in a column of its own, so the marks line up row under row.
  statusCell(t, a, compact) {
    return h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a, compact));
  }

  // A tab with no agent, under its space in the lists view: its program and its name.
  // bare: in the opened list of Workers (kidRow).
  tabRow(w, tab, lit, t, program = null, address = null, status = null, bare = false) {
    const l = lead(tab);
    // The tab's title, as Herdr's tab bar shows it.
    const name = tab.name;
    const prog = (program ?? l?.program)?.name;
    // A mod's pane runs no program, but the mod may publish an icon, as Better Tabs reads it.
    const modIcon = shared("mod-icons")?.[panes().find((p) => p.tab === tab.id && p.mod)?.mod];
    const say = this.calm && address ? this.says(address, status) : null;
    const pic =
      icon(program ?? l?.program, this.calm ? 14 : 16, t.dim) ?? (modIcon ? svg(modIcon).size(16).flex_none().text_color(t.dim) : null);
    const since = say ? this.wordSince(address, status, Date.now()) : null;
    const row = this.tabMenu(h_flex(), tab.id, w.id)
      .id(`tab-${tab.id}`)
      .px(8)
      .h(this.twoLines(say) ? TWO_LINES : 30)
      .flex_none()
      .rounded(8)
      .items_center()
      .gap(9)
      .when(lit, (el) => el.bg(t.selected))
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        run("space.select", { id: w.id });
        run("tab.select", { id: tab.id });
      });
    if (this.calm && address)
      return this.parts(this.trackHover(row, address), [
        h_flex().flex_1().min_w(0).gap(5).items_center().child(whoName(`who-${address}`, this.bare(this.who(address, name, prog, tab.id), bare), { strong: lit || waits(say), lit })),
        this.calmEnd(t, { address, pic, say, lit, since }),
      ], { address, say, lit, since });
    return row
      .when(!this.calm, (el) => el.child(pic ?? div().w(16).flex_none()))
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(5)
          .items_center()
          .child(div().min_w(0).truncate().text_color(lit ? t.foreground : t.muted).child(address ? this.named(address, name, prog) : name))
          .when(!address && Boolean(prog) && prog !== name, (el) => el.child(this.programName(prog, t))),
      )
      .when(Boolean(address), (el) =>
        el.child(
          h_flex().flex_none().items_center().gap(4).child(this.statusCell(t, { status: status ?? "idle" }, true)).child(this.addressChip(address, t)),
        ),
      );
  }

  // The terminal's address (`t51`, `vps/t51` on another machine): a click copies it in full, to point another agent at
  // it, without picking the row (after herdr-terminal-ids).
  addressChip(address, t) {
    return div()
      .id(`addr-${address}`)
      .flex_none()
      .min_w(30)
      .max_w(80)
      .truncate()
      .text_right()
      .px(4)
      .rounded(4)
      .text_size(TEXT.caption)
      .text_color(t.accent)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        cx.write_to_clipboard(address);
        notify({ title: "Address copied", body: address, timeout: 1600 });
      })
      .child(address);
  }

  // The program, quietly after a row's name under its space.
  programName(prog, t) {
    return div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(t.dim).child(prog);
  }

  // With sub-agents, clicking the icon folds them.
  agentIcon(a, pic, subs) {
    return div()
      .id(`agent-fold-${a.address}`)
      .when(subs.length > 0, (el) =>
        el.on_click((_e, cx) => {
          cx.stop_propagation();
          this.toggleFold(a.address, cx);
        }),
      )
      .child(pic);
  }

  // The tab's title, then quietly its space; nested under its space's row, its program.
  agentName(a, view, t, say = null) {
    const label = view.label(a);
    const namesSpace = !view.nested;
    // A row is its tab's title, as Herdr's tab bar shows it; the icon says which agent.
    const name = a.tab_name || label;
    const prog = a.program?.name;
    const idle = this.calm ? !a.focused && !waits(say) : a.status === "idle" && !a.focused;
    const shown = this.calm ? name : this.named(a.address, name, prog);
    return h_flex()
      .flex_1()
      .min_w(0)
      .gap(5)
      .items_center()
      .when(Boolean(this.calm), (el) => el.child(whoName(`who-${a.address}`, this.bare(this.who(a.address, name, prog, a.tab), Boolean(view.bare)), { strong: !idle, lit: a.focused }).max_w(namesSpace ? 180 : 260)))
      .when(!this.calm, (el) => el.child(
        div()
          .min_w(0)
          // a role in front gets the room for it
          .max_w((namesSpace ? 140 : 200) + (shown === name ? 0 : 60))
          .truncate()
          .text_color(idle ? t.muted : t.foreground)
          .child(shown),
      ))
      // A pinned session of a project's space: the project, as a tag (the lists view gives `pinTag`).
      .when(Boolean(view.pinTag?.(a)), (el) => {
        const tag = view.pinTag(a);
        return el.child(
          div()
            .id(`pin-tag-${a.address}`)
            .flex_none()
            .max_w(120)
            .truncate()
            .whitespace_nowrap()
            .text_size(TEXT.caption)
            .text_color(t.dim)
            .tooltip(`Project ${tag.title}`)
            .child(pinTagText(tag)),
        );
      })
      // The space, quietly after the name.
      .when(namesSpace && Boolean(a.space_name), (el) =>
        el.child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(t.dim).child(a.space_name)),
      );
  }

  // The fold chevron; folded, the count too, colored by the most urgent one.
  foldButton(a, subs, t) {
    const statuses = subs.map((s) => kidStatus(s.t, this.listed));
    const top = statuses.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
    const open = !this.folded.has(a.address);
    const say = this.calm && !open ? groupWord(subs.map((s) => this.says(s.t.address, kidStatus(s.t, this.listed)))) : null;
    return div()
      .id(`fold-${a.address}`)
      .h(18)
      .px(3)
      .gap(3)
      .flex()
      .items_center()
      .rounded(4)
      .text_size(TEXT.caption)
      .text_color(this.calm ? t.muted : open ? t.dim : (t[top] ?? t.dim))
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.toggleFold(a.address, cx);
      })
      .child(Icon(`chevron-${open ? "down" : "right"}`, 11))
      .when(!open, (el) => el.child(String(subs.length)))
      // what waits among the folded ones: its dot, beside the row's own word
      .when(Boolean(say) && say?.tone !== "quiet", (el) => el.child(stateMark(`fold-state-${a.address}`, say, { short: true })));
  }

  pinButton(a, t) {
    const pinned = this.pins.includes(a.address);
    return div()
      .id(`pin-${a.address}`)
      .flex_none()
      .p(2)
      .rounded(4)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(pinned ? "Unpin" : "Pin to the top")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.setPins(pinned ? this.pins.filter((p) => p !== a.address) : [...this.pins, a.address]);
        // The row moves away from under the pointer, and no hover-out comes.
        this.hovered = null;
        cx.notify();
      })
      .child(Icon(pinned ? "pin-off" : "pin", 13));
  }
}
