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
import { groupWord, sessionWord, waits } from "../core/session-state.js";
import { LEADS, ROLE, roleFirst, roleOf, whoIs } from "../core/roles.js";
import { whoName } from "../who-name.js";
import { TEXT, Icon, IconButton, GroupHeader, Menu, MenuLabel, MenuOption } from "./ui.js";
import { duration, family, kidStatus, paneless, stamp, tabOwners, taskOver, taskSpace, taskWords, under } from "../core/session-list.js";
import { every } from "../repeat.js";
import { LINE, SLIM, TWO_LINES, addressChip, programIcon as icon, rowEnd, rowParts, tabMenu, twoLines } from "../session-row.js";

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const sidebarWidth = () => findNode(layout(), "sidebar")?.size?.px ?? Infinity;
const narrow = () => sidebarWidth() < 160;
export { SLIM };
// How long a row has said its word, in the word's tooltip.
const howLong = (since) => (since ? (mark, say) => mark.tooltip(`${say.word} for ${since}`) : null);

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
// Show a detached session where it is: its space and tab; a worker without a tab is peeked at.
function openEntry(a) {
  if (a.pane || a.chat) return void run("pane.focus", { pane: a.pane ?? a.chat });
  if (!a.tab) return void run("terminal.peek", { terminal: a.address });
  run("space.select", { id: a.space });
  run("tab.select", { id: a.tab });
}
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
    every(cx, 30000, (cx) => cx.notify());
  }

  // Stamps agents whose state changed (core/session-list.js stamp).
  track(list, now) {
    if (stamp(this.changed, list, now)) localStorage.setItem("changed", JSON.stringify(this.changed));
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
    const workers = entries.reduce((n, a) => n + under(index, a.address).filter((s) => isWorker(s.t)).length, 0);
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
    // What each task's worker is waited on for, by address (lib/inbox.js reads the tasks).
    this.tasks = taskWords(shared("inbox.tasks"), this.records);
  }

  // What a session says (core/session-state.js), or null.
  says(address, status) {
    return this.taskSays(address, status) ?? this.ownWord(address, status);
  }

  ownWord(address, status) {
    return sessionWord(status, this.records?.get(address), { asks: this.asks });
  }

  // What a worker's task says for it, or null (core/session-list.js taskOver).
  taskSays(address, status) {
    const say = this.tasks?.get(address);
    return say ? taskOver(say, this.ownWord(address, status)) : null;
  }

  // Calm look: who leads a project (leadsOf: views/lists.js, the one view that knows; an Agents block alone reads what a lists view
  // told, if one did), and which session each tab is named for. An Assistant's chat with none yet has its tab's name itself (null).
  // Without that look the leads are only told on, and kept from a role of the person's own (named).
  roles(entries, data) {
    this.topics = shared("tabbar.topics") !== false;
    this.led = this.leadsOf ? this.leadsOf(data) : new Set(shared(LEADS) ?? []);
    if (!this.calm) return;
    this.leads = this.led;
    this.owners = tabOwners(entries, this.records, data.slots, data.panes);
  }

  // Calm look: a session's role alone, or null.
  role(address) {
    return roleOf(this.records.get(address), { lead: this.leads.has(address) });
  }

  // Calm look, a space's team: the workers and reviewers of tasks that have no tab of their own there, as { kid: record,
  // st: state }. The Spaces list draws no row for them and counts what they say (lists.js). They are found where the Agents tab
  // has them: under a session of the space (own: their addresses), or, when their parent isn't listed, by the space their task is of.
  team(space, own, view) {
    const kidsOf = (address) => under(view.index, address).map((s) => ({ kid: s.t, st: kidStatus(s.t, this.listed) }));
    if (this.lostOf !== view.list) {
      this.lostOf = view.list;
      this.lost = new Map();
      // By address: the list may be sorted by urgency, and rows here stay put.
      for (const a of [...view.list].sort((x, y) => x.address.localeCompare(y.address, "en", { numeric: true }))) if (!a.pane && !a.tab && a.space && !this.pins.includes(a.address)) this.lost.set(a.space, [...(this.lost.get(a.space) ?? []), a]);
    }
    const lost = (this.lost.get(space) ?? []).flatMap((a) => [{ kid: this.records.get(a.address), st: a.status }, ...kidsOf(a.address)]);
    return [...own.flatMap(kidsOf), ...lost].filter((x) => [ROLE.worker, ROLE.reviewer].includes(this.role(x.kid?.address)));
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

  tabMenu(row, tab, space, session) {
    return tabMenu(row, tab, space, session);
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
    const inPane = new Set(paneAgents.map((a) => a.address));
    const at = focused()?.tab;
    const seen = shared("chat.seen");
    const known = spaces();
    const entries = [];
    for (const space of known)
      for (const tab of space.tabs) {
        for (const { a, term, pane } of tabSessions(tab, byTab.get(tab.id) ?? [], paneAt, detached)) {
          byTab.delete(tab.id);
          if (a) entries.push(a);
          else if (term.state === "live" && !inPane.has(term.address))
            entries.push(this.entry(term, space, tab, paneless(term, seen), at === tab.id && (!pane || allPanes.some((p) => p.pane === pane && p.focused)), pane));
        }
      }
    // An agent whose tab the spaces don't list (yet) is still an agent.
    entries.push(...[...byTab.values()].flat());

    const { index, lost } = family(all, new Set(entries.map((a) => a.address)));
    const spaceOf = new Map(known.map((s) => [s.id, s]));
    for (const k of lost) {
      const space = spaceOf.get(taskSpace(k));
      entries.push(this.entry(k, space, null, paneless(k, seen), false));
    }
    this.roles(entries, { spaces: known, agents: paneAgents, terminals: all, panes: allPanes, slots: shared("coordinator.slots"), tab: at, seen });
    return { paneAgents, entries, index };
  }

  // A terminal without a pane, in the shape of an agents() entry.
  // chat: its chat's pane, when others are in its tab.
  entry(k, space, tab, status, isFocused, chat = null) {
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
      ...(chat ? { chat } : {}),
    };
  }

  // An agent's urgency is its own or its most urgent sub-agent's.
  urgencies(list, index) {
    const kids = (a) =>
      under(index, a.address).map((s) => this.rankOf(s.t.address, kidStatus(s.t, this.listed)));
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

  // Calm look with little room: a question or an error stands on a line of its own (session-row.js).
  twoLines(say) {
    return Boolean(this.calm) && twoLines(this.slim, say);
  }

  rowHeight(say) {
    return this.twoLines(say) ? TWO_LINES : LINE;
  }

  parts(row, list, { address, say, lit, since }) {
    return rowParts(row, list, { address, say, lit, tell: howLong(since), slim: Boolean(this.calm) && this.slim });
  }

  calmEnd(t, { address, pic, say, lit = false, pin = null, since = null, stacked = true }) {
    return rowEnd({ address, pic, say, lit, pin, tell: howLong(since), stacked, slim: this.slim, over: this.hovered === address });
  }

  agentWithSubs(a, i, view, t) {
    if (view.collapsed) return [this.railRow(a, i, t)];
    // Under its space (the Spaces list) a session is one row: its sub-agents aren't listed there.
    if (view.nested) return [this.agentRow(a, [], view, t)];
    const subs = under(view.index, a.address);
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
    const row = this.tabMenu(h_flex(), a.tab, a.space, a.address)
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
    // Under a project's space, the strip left of the row does what the row does (lists.js, calmRows).
    if (view.strip) this.tabMenu(view.strip, a.tab, a.space, a.address).cursor_pointer().on_click(() => openEntry(a));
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
          .child(addressChip(a.address)),
      );
  }

  // The status mark in a column of its own, so the marks line up row under row.
  statusCell(t, a, compact) {
    return h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a, compact));
  }

  // A tab with no agent, under its space in the lists view: its program and its name.
  // chat: the pane of its session's chat, when others are in the tab: a click opens that one.
  // strip: the space left of the row under a project's space, which does what the row does.
  tabRow(w, tab, lit, t, program = null, address = null, status = null, chat = null, strip = null) {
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
    const open = () => {
      if (chat) return run("pane.focus", { pane: chat });
      run("space.select", { id: w.id });
      run("tab.select", { id: tab.id });
    };
    const row = this.tabMenu(h_flex(), tab.id, w.id, address)
      .id(chat ? `tab-${tab.id}-${address}` : `tab-${tab.id}`)
      .px(8)
      .h(this.twoLines(say) ? TWO_LINES : 30)
      .flex_none()
      .rounded(8)
      .items_center()
      .gap(9)
      .when(lit, (el) => el.bg(t.selected))
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(open);
    if (strip) this.tabMenu(strip, tab.id, w.id, address).cursor_pointer().on_click(open);
    if (this.calm && address)
      return this.parts(this.trackHover(row, address), [
        h_flex().flex_1().min_w(0).gap(5).items_center().child(whoName(`who-${address}`, this.who(address, name, prog, tab.id), { strong: lit || waits(say), lit })),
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
          h_flex().flex_none().items_center().gap(4).child(this.statusCell(t, { status: status ?? "idle" }, true)).child(addressChip(address)),
        ),
      );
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
      .when(Boolean(this.calm), (el) => el.child(whoName(`who-${a.address}`, this.who(a.address, name, prog, a.tab), { strong: !idle, lit: a.focused }).max_w(namesSpace ? 180 : 260)))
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
