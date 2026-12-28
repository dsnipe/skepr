// Adapted from better-sidebar in munza/herdr-mods (Apache-2.0, ../LICENSE), then changed: see NOTICE.
// Adapted from Herdr's shipped agents mod. Agents by project, the default, or by state (agents-view.js, agents-rows.js). By state
// the row under the pointer and the one on screen stay where they are until the person leaves them.

import { div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  focused,
  run,
  theme,
  shared,
  setShared,
  setAgentOrder,
  window,
  layout,
  notify,
  openOverlay,
  exec,
  hc,
} from "herdr";
import { agents, inRender, panes, spaces, terminals } from "../live.js";
import { findNode } from "./find-node.js";
import { ASKED_FOR, END_BOX, PIN_BOX, endPlan, endQuestion, planKey, refusal } from "../end-session.js";
import { onlyLeadView } from "../lead-tab.js";
import { STATE_QUIET, agentRows, endable, readFolds, endables, saidFor, stampWords, stateRows, under as endingWith, writeFolds } from "../agents-view.js";
import { countsLine, drawRows } from "./agents-rows.js";
import { pinTagText, pinTagTitle } from "../project-groups.js";
import { leadSign } from "../lead-sign.js";
import { detachedByTab, detachedStatus, tabSessions } from "../project-header.js";
import { stateMark } from "../state-mark.js";
import { groupWord, sessionWord, waits } from "../core/session-state.js";
import { LEADS, ROLE, roleOf, whoIs } from "../core/roles.js";
import { whoName } from "../who-name.js";
import { TEXT, Icon, IconButton, GroupHeader, Menu, MenuLabel, MenuOption } from "./ui.js";
import { byParent, duration, family, liveAgents, kidStatus, paneless, tabOwners, taskOver, taskSpace, taskWords, under } from "../core/session-list.js";
import { every } from "../repeat.js";
import { LINE, SLIM, TWO_LINES, programIcon as icon, rowEnd, rowParts, tabMenu, twoLines } from "../session-row.js";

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
// Show a detached session where it is: its space and tab; a worker without a tab is peeked at.
function openEntry(a) {
  if (a.pane || a.chat) return void run("pane.focus", { pane: a.pane ?? a.chat });
  if (!a.tab) return void run("terminal.peek", { terminal: a.address });
  run("space.select", { id: a.space });
  run("tab.select", { id: a.tab });
}
const SORTS = [
  { id: "project", label: "By project" },
  { id: "priority", label: "By state" },
];
// "grouped", "parent" and "prefix" are orders of before SF-220: the kept value stays until the person picks.
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];

// The pinned rows above the spaces fold apart from those of the Agents tab.
const foldId = (view, id) => (view.aboveSpaces ? `spaces:${id}` : id);

// What a row calls an agent: its tab's title, or failing that its own.
function agentLabel() {
  const tabs = spaces().flatMap((s) => s.tabs);
  return (a) => {
    const tab = tabs.find((candidate) => candidate.id === a.tab);
    return tab ? title(tab, lead(tab)) : a.title || a.program?.name || "";
  };
}

export class Agents {
  init(_props, cx) {
    this.sortOpen = false;
    this.sortFocus = cx.focus_handle();
    this.folded = readFolds(localStorage.getItem("agents.folded"));
    // By project: what the counts line shows alone (agents-view.js FILTERS), and whether "Everything else" is open for the moment.
    this.filter = null;
    this.elseOpen = false;
    this.scope = null;
    // By state: where the last draw put each row (null: none to hold to), and whether Quiet was closed while it stood open by itself.
    this.places = null;
    this.quietShut = false;
    // Each agent's last word and since when (stampWords), kept across restarts, and the agents seen since this start.
    this.met = new Set();
    this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}");
    this.pins = JSON.parse(localStorage.getItem("pins") ?? "[]");
    every(cx, 30000, (cx) => cx.notify());
  }

  // Stamps what each session says now (agents-view.js stampWords).
  track(nodes, now) {
    const said = [];
    const add = (n) => {
      said.push({ address: n.address, word: n.say?.kind ?? "idle", turn: n.record?.turn ?? 0, ...this.source(n) });
      n.kids.forEach(add);
    };
    nodes.forEach(add);
    if (stampWords(this.changed, said, this.met, now)) localStorage.setItem("changed", JSON.stringify(this.changed));
    const put = (n) => {
      n.stamp = this.changed[n.address];
      n.kids.forEach(put);
    };
    nodes.forEach(put);
  }

  // When a session's word began, by what it comes from: a card's question by its id (as inbox.js), a task's word by the task, else
  // Herdr's own state.
  source({ address, record, tasked }) {
    if (tasked) return { source: this.taskAt.get(address) ?? null };
    const ask = this.asks?.find?.((a) => a?.terminal === address);
    if (ask) return { source: Number(String(ask.id ?? "").split(".")[1]) * 1000 || null };
    return { source: typeof record?.status_ms === "number" ? record.status_ms : null, own: true };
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

  // How long a row has said its word, or null when nobody knows.
  wordSince(address, _status, now) {
    return saidFor(this.changed[address], now);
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
        icon: s.id === "project" ? "layers" : "clock",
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
        icon: "sort",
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
  subRow(t, s, shown) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    const say = this.says(k.address, st);
    return this.trackHover(this.tabMenu(h_flex(), null, null, k.address), k.address)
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
      .child(whoName(`who-${k.address}`, this.who(k.address, k.name, k.labels?.["herdr.task"] || k.template || k.program?.name || "Agent"), { strong: on || waits(say), lit: on }).flex_1())
      .child(this.rowEnd({ address: k.address, pic, say, lit: on, stacked: false }));
  }

  // opts, from the lists view: `view` already read, `heading: false` under its tabs.
  render(opts = {}) {
    return inRender(() => this.draw(opts));
  }

  draw(opts) {
    const t = theme();
    const view = opts.view ?? this.readView();
    // Herdr's next-agent keys walk agents(); a session without a pane is not one.
    setAgentOrder(view.list.filter((a) => a.pane).map((a) => a.address));
    const planned = Boolean(view.plan) && !view.collapsed;
    // By state the headings count; the line only says when nobody is at work.
    const counts = planned && (!view.byState || view.plan.nobody) ? countsLine(this, view, t) : null;
    const rows = view.collapsed
      ? view.list.flatMap((a, i) => this.agentWithSubs(a, i, view, t))
      : planned ? drawRows(this, view, t) : [];

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      // Under the lists view's tabs, the tab bar's space divides it instead.
      .when(opts.heading !== false, (el) => el.border_t(1).border_color(t.border))
      .text_size(TEXT.body)
      .when(!view.collapsed && opts.heading !== false, (el) => el.child(this.heading(view.sort, t)))
      .when(view.list.length === 0 && !view.collapsed, (el) => el.child(this.emptyMessage(t)))
      .when(Boolean(counts), (el) => el.child(counts))
      .child(
        v_flex()
          .id("ag-list")
          .flex_1()
          .min_h(0)
          .px(view.collapsed ? 0 : 8)
          .when(planned, (el) => el.pb(14))
          .overflow_y_scrollbar()
          .mode("always")
          .children(rows),
      )
      .when(view.collapsed, (el) => el.child(this.expandRow(t)));
  }

  // ── What to show ──────────────────────────────────────────────────────────

  // Everything one render needs: the agents in order, in their groups. rows: false: only the Spaces list is drawn, which needs the
  // sessions and the pinned ones.
  // check: nothing is drawn, the sessions as they are now are wanted (`nodes`, `entries`).
  readView({ rows = true, check = false } = {}) {
    const sort = sortOf();
    const all = terminals();
    const now = Date.now();
    this.look(all);
    const { paneAgents, entries, index, whole } = this.sessions(all);
    this.listed = new Map(paneAgents.map((a) => [a.address, a.status]));
    // a check takes the same place as a draw: the lead on screen is part of who may be ended
    const place = rows || check ? this.place?.(entries) ?? {} : {};
    const nodes = this.nodes(entries, index, place.lead ?? null, whole);
    this.track(nodes, now);
    this.prunePins(all);

    const byState = sort.id === "priority";
    const pinned = this.pins.map((p) => entries.find((a) => a.address === p)).filter(Boolean);
    const rest = entries.filter((a) => !this.pins.includes(a.address));
    const view = {
      sort,
      index,
      now,
      byState,
      collapsed: narrow(),
      shown: focused()?.agent,
      list: [...pinned, ...rest],
      label: agentLabel(),
      groups: pinned.length ? [{ id: "pinned", label: "Pinned", members: pinned }] : [],
    };
    // Nothing is held once the list wasn't drawn.
    if (!check && (!rows || !byState)) this.places = null;
    if (!rows) return check ? { ...view, nodes, entries } : view;
    view.ends = byState ? null : endables(nodes, this.pins, now);
    return byState ? this.byState(view, nodes, place) : this.byProject(view, nodes, place);
  }

  // The order "By state": as byProject(), with sessions in place of spaces' teams.
  byState(view, nodes, { items, scope = null, pinTag }) {
    if (scope !== this.scope) {
      this.elseOpen = false;
      this.places = null;
    }
    this.scope = scope;
    const shown = [];
    const walk = (n) => {
      if (n.shown) shown.push(n.address);
      n.kids.forEach(walk);
    };
    nodes.forEach(walk);
    const plan = stateRows({ items: items ?? this.spacesAlone(), nodes, pins: this.pins, scope, elseOpen: this.elseOpen, folded: this.folded,
      quietShut: this.quietShut, held: new Set([this.hovered, ...shown]), places: this.places ?? new Map(), now: view.now });
    this.places = plan.places;
    if (!plan.nobody) this.quietShut = false;
    this.filter = null;
    return this.planned(view, plan, { pinTag });
  }

  spacesAlone() {
    return spaces().map((w) => ({ project: null, group: false, machine: w.machine ?? null, spaces: [w] }));
  }

  // The view with what agents-view.js says there is to draw, and the list in its order (a sub-agent has no entry there).
  planned(view, plan, more) {
    const byAddress = new Map(view.list.map((a) => [a.address, a]));
    return { ...view, ...more, plan, list: plan.order.map((address) => byAddress.get(address)).filter(Boolean) };
  }

  // The order "By project": `plan`, what agents-view.js says there is to draw, and the list in its order.
  // place, from the lists view: { items, scope, lead, pinTag, closed }; without one every space stands by itself.
  byProject(view, nodes, { items, scope = null, pinTag, closed }) {
    if (scope !== this.scope) this.elseOpen = false;
    this.scope = scope;
    const plan = agentRows({ items: items ?? this.spacesAlone(),
      nodes, pins: this.pins, scope, elseOpen: this.elseOpen, filter: this.filter, step: this.stepping === true, folded: this.folded, now: view.now });
    this.stepping = false;
    this.filter = plan.filter;
    return this.planned(view, plan, { pinTag, closed });
  }

  // Every session with what it says and its live sub-agents under it, once a draw. lead: the session of the lead that is open in a
  // pinned tab of its own (views/spaces.js leadShown): its row is the lit one.
  nodes(entries, index, lead, whole) {
    const shown = focused()?.agent;
    const node = (address, status, entry, kid) => {
      const record = this.records.get(address) ?? kid ?? null;
      const role = this.role(address);
      return {
        address, entry, kid, record, status,
        space: entry?.space ?? null, tab: entry?.tab ?? null,
        role: role?.startsWith(ROLE.assistant) ? "assistant" : this.leads.has(address) ? "lead" : null,
        tasked: Boolean(this.taskSays(address, status)),
        say: this.says(address, status),
        shown: Boolean(entry?.focused) || address === shown || address === lead,
        kids: (index.get(address) ?? []).map((k) => node(k.address, kidStatus(k, this.listed), null, k)),
        down: under(whole, address).map((s) => s.t.address),
      };
    };
    return entries.map((a) => node(a.address, a.status, a, null));
  }

  nodeWho({ address, entry, kid }) {
    if (entry) return this.who(address, entry.tab_name || entry.title, entry.program?.name, entry.tab);
    return this.who(address, kid.name, kid.labels?.["herdr.task"] || kid.template || kid.program?.name || "Agent");
  }

  taskOf(address) {
    return this.records.get(address)?.labels?.["herdr.task"] ?? null;
  }

  openNode({ address, entry }) {
    if (entry) openEntry(entry);
    else this.peek(address);
  }

  // Quiet, opened or closed: kept when opened; closed while it stands open by itself, it stays closed until somebody is at work.
  toggleStateQuiet(open, cx) {
    if (open) {
      this.folded.delete(STATE_QUIET);
      this.quietShut = true;
    } else {
      this.folded.add(STATE_QUIET);
      this.quietShut = false;
    }
    localStorage.setItem("agents.folded", writeFolds(this.folded));
    cx.notify();
  }

  // ── End session… ────────────────────────────────────────────────────────

  // Who may be ended is one rule, agents-view.js endable(), over the nodes as nodes() made them: a row offers it (view.ends, taken
  // before agentRows() changes them); the press and the answered question look again, both through checkNow() and refusal().

  // The right button of a row in "Quiet for a day or more" (SF-221): the tab's menu with "End session…" in Close tab's place, or
  // without a tab the small one. canEnd: a sidebar that stays takes the answer (views/lists.js); else the row's usual menu.
  quietMenu(node, view) {
    // only when it and everything that would end with it may: nothing pinned, at work or waiting under it
    if (!this.canEnd || !view.ends.has(node.address)) return null;
    return (row) => row.on_mouse_down("right", (_e, cx) => {
      cx.stop_propagation();
      const end = this.askFor(node);
      if (!end) return cx.notify(); // no longer: the row is drawn again without it
      const { address, entry } = node;
      const props = entry?.tab ? { tab: "tab", target: { id: entry.tab, space: entry.space, terminal: address, end } } : { tab: "session", target: { terminal: address, end } };
      openOverlay({ mod: "menu-tasks", kind: "popup", width: 236, height: 271, props });
    });
  }

  // What the menu needs to ask: the question's words, and what would be done, to be compared when it is answered. By the very look
  // end() takes again (checkNow, refusal): null when it may not be ended now.
  askFor({ address }) {
    const now = this.checkNow(address);
    if (refusal({ ...now, changed: false })) return null;
    const name = this.nodeName(now.node);
    return { ...endQuestion(now.plan, name, endingWith(now.node).length - 1), plan: planKey(now.plan), name };
  }

  nodeName(node) {
    const { role, on } = this.nodeWho(node);
    return on ?? role ?? node.address;
  }

  planFor(node, list) {
    const ps = panes();
    return endPlan({ address: node.address, tab: node.entry?.tab ?? null, space: node.entry?.space ?? null },
      { record: node.record, panes: ps, spaces: spaces(), listed: list, onlyView: (tab) => onlyLeadView(tab, ps) });
  }

  // The command projects-sidebar.end: the question was answered. Everything is looked at again first.
  endAsked(cx) {
    const asked = shared(END_BOX);
    if (!asked?.address) return; // taken by another copy of the sidebar, or never asked
    setShared(END_BOX, null);
    cx.spawn(async (cx) => {
      try {
        await this.end(asked, cx);
      } catch (e) {
        notify({ title: `Couldn't end “${asked.name}”`, body: String(e?.message ?? e), level: "error" });
      }
      cx.notify();
    });
  }

  // The session as it is now: its node, whether it may still be ended, what ending it would do.
  checkNow(address) {
    return inRender(() => {
      const now = Date.now();
      const view = this.readView({ rows: false, check: true });
      const at = new Map();
      const add = (n) => { at.set(n.address, n); n.kids.forEach(add); };
      view.nodes.forEach(add);
      const node = at.get(address) ?? null;
      const below = node ? endingWith(node).map((a) => at.get(a)).filter(Boolean) : [];
      const quiet = Boolean(endable(view.nodes, address, this.pins, now));
      return { node, below, quiet, live: this.records.get(address)?.state === "live", plan: node ? this.planFor(node, view.entries) : null };
    });
  }

  async end({ address, at, plan, name }, cx) {
    const kept = (why) => notify({ title: `Didn't end “${name}”`, body: why, level: "warning" });
    const age = Date.now() - at;
    if (!(age >= 0 && age <= ASKED_FOR)) return kept("The question was too old. Ask again.");
    const now = this.checkNow(address);
    const why = refusal({ ...now, changed: Boolean(now.plan) && planKey(now.plan) !== plan });
    if (why) return kept(why);
    const done = await this.ran(() => hc(["kill", address]));
    if (done.error) return notify({ title: `Couldn't end “${name}”`, body: done.error, level: "error" });
    await this.tidy(address, now.plan, name);
  }

  // A program's exit as { error } (null when it went well).
  async ran(call) {
    try {
      const r = await call();
      return { error: r?.code ? String(r.stderr || r.stdout || `exit ${r.code}`).trim().split("\n").pop() : null };
    } catch (e) {
      return { error: String(e?.message ?? e) };
    }
  }

  // The ended session's tab, pane or space goes too, looked at again after the kill. What was opened meanwhile stays: beside it in
  // the tab, only its own pane goes; another tab in the space, only its tab goes. A space nobody asked about is never closed.
  async tidy(address, plan, name) {
    if (plan.kind === "kill") return;
    const open = inRender(() => {
      const at = spaces().find((s) => s.tabs.some((t) => t.id === plan.tab));
      if (!at) return null;
      const all = panes();
      const ps = all.filter((p) => p.tab === plan.tab);
      const own = ps.filter((p) => plan.panes.includes(p.pane)).map((p) => p.pane);
      const others = ps.length > own.length || agents().some((a) => a.tab === plan.tab && a.address !== address);
      return { own, others, last: !at.tabs.some((t) => t.id !== plan.tab && !onlyLeadView(t.id, all)) };
    });
    if (!open) return;
    const app = (command, flag, id, more = []) => this.ran(() => exec("herdr-app", ["do", command, flag, id, ...more]));
    let failed = null;
    const whole = !open.others && plan.kind !== "pane";
    if (!open.others && open.last && plan.kind !== "space") failed = "It is the last tab of its space now.";
    else if (!whole) {
      for (const pane of open.own) failed = (await app("pane.close", "--pane", pane)).error ?? failed;
    } else if (plan.kind === "space" && open.last) failed = (await app("space.close", "--id", plan.space, ["--confirmed", "true"])).error;
    else failed = (await app("tab.close", "--id", plan.tab, ["--confirmed", "true"])).error;
    if (failed) notify({ title: `“${name}” ended, but its ${plan.kind === "space" && !open.last ? "tab" : plan.kind} stayed open`, body: failed, level: "warning" });
  }

  // The command projects-sidebar.pin: "Pin to the top" of the small menu.
  pinAsked(cx) {
    const address = shared(PIN_BOX);
    if (!address) return;
    setShared(PIN_BOX, null);
    if (!this.pins.includes(address)) this.setPins([...this.pins, address]);
    cx.notify();
  }

  // How long a quiet session has been so.
  quietFor(node, now) {
    return duration(now - node.stamp.at);
  }

  setFilter(filter, cx) {
    this.filter = filter;
    cx.notify();
  }

  // The next filter (the command projects-sidebar.agents-filter): taken at the next draw, which counts. By state has none.
  stepFilter(cx) {
    this.stepping = sortOf().id === "project";
    cx.notify();
  }

  toggleElse(cx) {
    this.elseOpen = !this.elseOpen;
    cx.notify();
  }

  // A space with no Assistant: the lists view opens it as a press on its row in Spaces does.
  openSpace(id) {
    run("space.select", { id });
  }

  spaceMenu(space) {
    openOverlay({ mod: "menu-tasks", kind: "popup", width: 210, height: 260, props: { tab: "space", target: { id: space.id } } });
  }

  // What the rows' words need, once a draw: each session's own record (which alone knows an error), the cards' questions.
  look(all) {
    this.records = new Map(all.map((k) => [k.address, k]));
    this.slim = sidebarWidth() < SLIM;
    this.asks = shared("inbox.asks");
    // What each task's worker is waited on for, by address (lib/inbox.js reads the tasks).
    this.tasks = taskWords(shared("inbox.tasks"), this.records);
    this.taskAt = new Map((shared("inbox.tasks") ?? []).flatMap((x) => (x.live ?? []).map((address) => [address, x.at])));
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

  // Who leads a project (leadsOf: views/lists.js, the one view that knows; an Agents block alone reads what a lists view
  // told, if one did), and which session each tab is named for. An Assistant's chat with none yet has its tab's name itself (null).
  roles(entries, data) {
    this.topics = shared("tabbar.topics") !== false;
    this.leads = this.leadsOf ? this.leadsOf(data) : new Set(shared(LEADS) ?? []);
    this.owners = tabOwners(entries, this.records, data.slots, data.panes);
  }

  // A session's role alone, or null.
  role(address) {
    return roleOf(this.records.get(address), { lead: this.leads.has(address) });
  }

  // A space's team: the workers and reviewers of tasks that have no tab of their own there, as { kid: record,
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
    return this.who(k.address, k.name, k.labels?.["herdr.task"] || k.program?.name || "Agent");
  }

  // A session's role and what it is on (core/roles.js). name: its tab's.
  who(address, name, program, tab = null) {
    return whoIs(this.records.get(address) ?? null, { lead: this.leads.has(address), name: tab && this.owners.has(tab) && this.owners.get(tab) !== address ? null : name, program, topics: this.topics });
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
    // whole: every live agent's children, those with a row of their own too: what ends with a session.
    return { paneAgents, entries, index, whole: byParent(liveAgents(all)) };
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

  toggleFold(id, cx) {
    if (!this.folded.delete(id)) this.folded.add(id);
    localStorage.setItem("agents.folded", writeFolds(this.folded));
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
    const members = this.folded.has(foldId(view, group.id))
      ? []
      : group.members.flatMap((a, i) => this.agentWithSubs(a, i, view, t));
    return [this.groupHeader(group, index, view), ...members];
  }

  groupHeader(group, index, view) {
    const folded = this.folded.has(foldId(view, group.id));
    return GroupHeader({
      id: group.id,
      label: group.label,
      count: group.members.length,
      folded,
      divided: index > 0,
      action: this.groupState(group, folded),
      onClick: (cx) => this.toggleFold(foldId(view, group.id), cx),
    });
  }

  // What a folded group's sessions say together.
  groupState(group, shown) {
    const say = shown ? groupWord(group.members.map((a) => this.says(a.address, a.status))) : null;
    return say ? stateMark(`group-state-${group.id}`, say) : null;
  }

  // A row under the pointer (the same field agentRow keeps).
  trackHover(el, address) {
    return el.on_hover((on, cx) => {
      if (on) this.hovered = address;
      else if (this.hovered === address) this.hovered = null;
      cx.notify();
    });
  }

  // With little room a question or an error stands on a line of its own (session-row.js).
  twoLines(say) {
    return twoLines(this.slim, say);
  }

  rowHeight(say) {
    return this.twoLines(say) ? TWO_LINES : LINE;
  }

  parts(row, list, { address, say, lit, since }) {
    return rowParts(row, list, { address, say, lit, tell: howLong(since), slim: this.slim });
  }

  rowEnd({ address, pic, say, lit = false, pin = null, since = null, stacked = true }) {
    return rowEnd({ address, pic, say, lit, pin, tell: howLong(since), stacked, slim: this.slim, over: this.hovered === address });
  }

  agentWithSubs(a, i, view, t) {
    if (view.collapsed) return [this.railRow(a, i, t)];
    // Under its space (the Spaces list) a session is one row: its sub-agents aren't listed there.
    if (view.nested) return [this.agentRow(a, [], view, t)];
    const subs = under(view.index, a.address);
    const row = this.agentRow(a, subs, view, t);
    if (this.folded.has(foldId(view, a.address))) return [row];
    return [row, ...subs.map((s) => this.subRow(t, s, view.shown))];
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
          .when(Boolean(this.says(a.address, a.status)), (el) => el.child(stateMark(`state-${a.address}`, this.says(a.address, a.status), { short: true }))),
      );
  }

  agentRow(session, subs, view, t) {
    // unlit: the session whose light another row has (lists.js)
    const a = session.address === view.unlit ? { ...session, focused: false } : session;
    const pic = icon(a.program, 14, t.foreground);
    const hovered = this.hovered === a.address;
    const say = this.says(a.address, a.status);
    const since = this.wordSince(a.address, a.status, view.now);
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
    // Under a project's space, the strip left of the row does what the row does (lists.js, sessionRows).
    if (view.strip) this.tabMenu(view.strip, a.tab, a.space, a.address).cursor_pointer().on_click(() => openEntry(a));
    return this.parts(row, [
      this.agentName(a, view, t, say),
      ...(subs.length > 0 ? [this.foldButton(a, subs, view, t)] : []),
      this.rowEnd({ address: a.address, pic, say, lit: a.focused, pin: hovered ? this.pinButton(a, t) : null, since }),
    ], { address: a.address, say, lit: a.focused, since });
  }

  // A session behind a chat, under its space in the lists view: its tab's name, its program.
  // chat: the pane of its session's chat, when others are in the tab: a click opens that one.
  // strip: the space left of the row under a project's space, which does what the row does.
  tabRow(w, tab, lit, t, program, address, status = null, chat = null, strip = null) {
    const l = lead(tab);
    // The tab's title, as Herdr's tab bar shows it.
    const name = tab.name;
    const prog = (program ?? l?.program)?.name;
    // A mod's pane runs no program, but the mod may publish an icon, as Better Tabs reads it.
    const modIcon = shared("mod-icons")?.[panes().find((p) => p.tab === tab.id && p.mod)?.mod];
    const say = this.says(address, status);
    const pic =
      icon(program ?? l?.program, 14, t.dim) ?? (modIcon ? svg(modIcon).size(16).flex_none().text_color(t.dim) : null);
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
    return this.parts(this.trackHover(row, address), [
      h_flex().flex_1().min_w(0).gap(5).items_center().child(whoName(`who-${address}`, this.who(address, name, prog, tab.id), { strong: lit || waits(say), lit })),
      this.rowEnd({ address, pic, say, lit, since }),
    ], { address, say, lit, since });
  }

  // Who the session is, then quietly its space; nested under its space's row, not that.
  agentName(a, view, t, say = null) {
    const label = view.label(a);
    const namesSpace = !view.nested;
    // A row is its tab's title, as Herdr's tab bar shows it; the icon says which agent.
    const name = a.tab_name || label;
    const prog = a.program?.name;
    return h_flex()
      .flex_1()
      .min_w(0)
      .gap(5)
      .items_center()
      .child(whoName(`who-${a.address}`, this.who(a.address, name, prog, a.tab), { strong: a.focused || waits(say), lit: a.focused }).max_w(namesSpace ? 180 : 260))
      // A pinned session of a project's space: the project, as a tag (the lists view gives `pinTag`).
      .when(Boolean(view.pinTag?.(a)), (el) => {
        const tag = view.pinTag(a);
        return el.child(
          h_flex()
            .id(`pin-tag-${a.address}`)
            .flex_none()
            .max_w(120)
            .gap(4)
            .items_center()
            .text_size(TEXT.caption)
            .text_color(t.dim)
            .tooltip(`Project ${tag.title}`)
            .when(!tag.own, (el) => el.child(leadSign(12)))
            .child(div().min_w(0).truncate().whitespace_nowrap().child(tag.own ? pinTagText(tag) : pinTagTitle(tag))),
        );
      })
      // The space, quietly after the name.
      .when(namesSpace && Boolean(a.space_name), (el) =>
        el.child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(t.dim).child(a.space_name)),
      );
  }

  // The fold chevron; folded, the count too.
  foldButton(a, subs, view, t) {
    const open = !this.folded.has(foldId(view, a.address));
    const say = open ? null : groupWord(subs.map((s) => this.says(s.t.address, kidStatus(s.t, this.listed))));
    return div()
      .id(`fold-${a.address}`)
      .h(18)
      .px(3)
      .gap(3)
      .flex()
      .items_center()
      .rounded(4)
      .text_size(TEXT.caption)
      .text_color(t.muted)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.toggleFold(foldId(view, a.address), cx);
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
