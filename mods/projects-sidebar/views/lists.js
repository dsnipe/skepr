// Adapted from better-sidebar in munza/herdr-mods (Apache-2.0, ../LICENSE), then changed: see NOTICE.
// Spaces and agents in one block. Combined (the default): tabs for Spaces, with
// each space's tabs and agents under it, and Agents. With `combined: false` in the settings: the
// two lists one above the other, as two blocks of this mod would draw them.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, focused, theme, setAgentOrder, terminals, panes, shared } from "herdr";
import { Spaces } from "./spaces.js";
import { Agents } from "./agents.js";
import { TEXT, Badge, Rail } from "./ui.js";
import { calm } from "../look.js";
import { groupWord } from "../core/session-state.js";
import { ROLE } from "../core/roles.js";
import { detachedByTab, detachedStatus, tabSessions } from "../project-header.js";

const TABS = ["spaces", "agents"];

export class Lists {
  init(props, cx) {
    this.spaces = new Spaces();
    this.spaces.init(props, cx);
    this.agents = new Agents();
    this.agents.init(props, cx);
    this.agents.leadsOf = (data) => this.spaces.leadSessions(data);
    const saved = localStorage.getItem("lists.tab");
    this.tab = TABS.includes(saved) ? saved : "spaces";
  }

  pick(tab, cx) {
    this.tab = tab;
    localStorage.setItem("lists.tab", tab);
    cx.notify();
  }

  render() {
    const t = theme();
    const collapsed = this.spaces.collapsed();
    this.spaces.calm = calm(); // Calm look (look.js), asked once a draw
    const root = v_flex()
      .id("better-sidebar-lists")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .text_size(TEXT.body)
      .on_size_change((size, cx) => this.spaces.resized(size, cx));
    this.spaces.under = null;
    this.spaces.quiet = null;
    this.spaces.above = null;
    this.spaces.tabRowShown = null;
    this.spaces.leadRowShown = null;
    this.spaces.pinnedLead = null;
    this.spaces.pinnedSessions = null;
    this.spaces.pinCache = null;
    this.spaces.scopeCache = null;
    this.spaces.waitsCache = null;
    this.spaces.hiddenWaiting = null;
    this.spaces.passed = null;
    // The rail has no room for tabs: both lists, as numbers.
    if (!this.spaces.settings.combined || collapsed)
      return root
        .child(
          v_flex()
            .flex_1()
            .min_h(0)
            .child(this.spaces.header(t, collapsed))
            .when(!collapsed, (el) => {
              const strip = this.spaces.scopeStrip(t);
              return strip ? el.child(strip) : el;
            })
            .child(this.spaces.body(t, collapsed)),
        )
        .child(v_flex().flex_1().min_h(0).child(this.agents.render()));

    const view = this.agents.readView();
    root.child(this.tabBar(t, view));
    if (this.tab !== "spaces") return root.child(this.agents.render({ view, heading: false }));

    // Spaces, each with its tabs and agents beneath in tab order, so rows don't move as
    // their state changes; next-agent keys follow that order.
    const nested = { ...view, sort: { id: "grouped" }, byPriority: false, nested: true };
    const order = [];
    const all = agents();
    // Pinned agents go above every space, in the Agents tab's Pinned group.
    const pinned = view.groups.find((g) => g.id === "pinned");
    const pins = pinned?.members.map((a) => a.address) ?? [];
    // The next-agent keys walk agents() only; a pinned detached session has no place there.
    order.push(...pins.filter((p) => all.some((a) => a.address === p)));
    // A pinned session of a project's space carries the project as a tag; its space row inside the project says it is pinned above.
    this.spaces.pinnedSessions = (pinned?.members ?? []).map((a) => ({ address: a.address, space: a.space }));
    const tagged = { ...view, pinTag: (a) => this.spaces.pinInfo().tags[a.address] ?? null };
    this.spaces.above = () => (pinned ? this.agents.groupRows(pinned, 0, tagged, t) : []);
    // A session that waits for an answer from you: a red bar and a tint over the row, so it stands out in the list.
    const need = t.blocked ?? t.ansi1; // not in the Calm look: the row's word says it
    const tint = (c, a) => (/^#[0-9a-f]{6}$/i.test(c ?? "") ? c + Math.round(a * 255).toString(16).padStart(2, "0") : c);
    // calm: { say: the row's, step: px more to the right }
    const nest = (lines, row, asks = false, { say = null, step = 0 } = {}) => {
      // The Calm look has no lines: a session's row is indented, its background is as wide as the list; a worktree's one step more.
      if (this.agents.calm)
        return h_flex()
          .children(lines.length > 1 ? [div().w(14).flex_none()] : [])
          .child(row.h(this.agents.rowHeight(say)).pl(22 + step).flex_1().min_w(0));
      return h_flex()
        .children(lines.map((l) => Rail(l)))
        .child(
          h_flex()
            .flex_1()
            .min_w(0)
            .rounded(8)
            .when(asks, (el) => el.bg(tint(need, 0.07)).border_l(2).border_color(tint(need, 0.6)))
            .child(row.flex_1().min_w(0)),
        );
    };
    // A space's agents hang from its line; a main space's worktrees come after them,
    // so its line carries on, and a worktree's own agents sit one step further in.
    // Every tab shows: a tab with agents as its agents, any other as itself.
    const shownTab = focused()?.tab;
    // Only AI sessions show. A tab counts when an agent runs in one of its panes, or a detached agent (an Assistant's
    // chat tab) is tied to it; a tab holding only terminals is left out. The rule is project-header.js's, as in the Agents tab.
    const detached = detachedByTab(terminals(), panes());
    const hasAgents = (tab) => all.some((a) => a.tab === tab.id);
    const plain = (tab) => !hasAgents(tab);
    // A space's sessions in the order its tabs are in the tab bar, so rows stay put as their state changes.
    const statusOf = (x) => (x.kid ? x.st : x.a ? x.a.status : detachedStatus(x.term, shared("chat.seen"))) ?? "idle";
    // An Assistant's (coordinator's) tab, which the tab bar puts first (tabs-tasks/coordinator.js isCoordinatorTab).
    const slots = Object.values(shared("coordinator.slots") ?? {});
    const isCoord = (k) => k?.state === "live" && (k.labels?.["herdr.role"] === "coordinator" || k.template === "assistant" || k.template === "coordinator");
    const coordTab = (tab) =>
      Boolean((detached.has(tab.id) && isCoord(detached.get(tab.id))) || all.some((a) => a.tab === tab.id && isCoord(terms.get(a.address)))
        || slots.some((s) => s.tab === tab.id && panes().some((p) => p.pane === s.pane && p.tab === tab.id)));
    const terms = new Map(terminals().map((k) => [k.address, k]));
    const paneAt = new Map(panes().map((p, i) => [p.pane, i]));
    // Asked several times a row: worked out once a draw.
    const once = (work) => {
      const kept = new Map();
      return (w) => {
        if (!kept.has(w.id)) kept.set(w.id, work(w));
        return kept.get(w.id);
      };
    };
    const itemsOf = once((w) =>
      [...w.tabs]
        .sort((a, b) => coordTab(b) - coordTab(a))
        .flatMap((tab) =>
          tabSessions(tab, all.filter((a) => a.tab === tab.id), paneAt, detached)
            // A pinned one has its row above every space.
            .filter((x) => !pins.includes((x.a ?? x.term).address))
            .map((x) => (x.a ? x : { tab, term: x.term })),
        ));
    // The sessions with a row of their own: all but the tab lead's, when the project's header is its row (project-header.js).
    // With the Calm look the lead has its own too, and so have the workers and reviewers of tasks with no tab (Agents.team), after
    // the space's tabs; several workers stand together, where the first of them is.
    const addressOf = (x) => (x.a ?? x.term ?? x.kid).address;
    const isWorker = (x) => this.agents.role(addressOf(x)) === ROLE.worker;
    const teamOf = once((w) => {
      const own = itemsOf(w);
      const items = [...own, ...this.agents.team(w.id, own.map(addressOf), nested)];
      const workers = items.filter(isWorker);
      const at = items.findIndex(isWorker);
      return workers.length > 1 ? [...items.slice(0, at), ...workers, ...items.slice(at).filter((x) => !isWorker(x))] : items;
    });
    const rowsOf = (w) => (this.agents.calm ? teamOf(w) : itemsOf(w).filter((x) => !this.spaces.headLeads.get(w.id)?.hide.includes(addressOf(x))));
    // That header takes the lead's place in the order of the next-agent keys.
    this.spaces.leadRowShown = (address) => {
      if (all.some((a) => a.address === address)) order.push(address);
    };
    this.spaces.pinnedLead = (address) => pins.includes(address);
    // For a closed space: how many sessions it holds, and how many need you or have finished.
    this.spaces.summary = once((w) => {
      const items = rowsOf(w);
      const count = (st) => items.filter((x) => statusOf(x) === st).length;
      const says = this.agents.calm ? items.map((x) => ({ address: addressOf(x), say: this.agents.says(addressOf(x), statusOf(x)), task: Boolean(this.agents.taskSays(addressOf(x), statusOf(x))) })) : [];
      return { total: items.length, blocked: count("blocked"), done: count("done"), working: count("working"), says };
    });
    // Calm look, a space on one line. Who speaks there: the session whose word (groupWord's) the line shows, its first one when
    // there is no word, none when the word counts several ("2 waiting"). Its role, else what it is on.
    this.spaces.speaker = (w, word) => {
      const x = rowsOf(w)[word ? this.spaces.summary(w).says.findIndex((s) => s.say === word) : 0];
      if (!x) return null;
      const address = addressOf(x);
      const { role, on } = x.kid ? this.agents.kidWho(x.kid) : x.a ? this.agents.who(address, x.a.tab_name || view.label(x.a), x.a.program?.name, x.a.tab) : this.agents.who(address, x.tab.name, x.term.program?.name, x.tab.id);
      return { name: role ?? on, since: this.agents.wordSince(address, statusOf(x), view.now), lead: Boolean(this.agents.leads?.has(address)) };
    };
    this.spaces.leadListed = (w) => rowsOf(w).some((x) => this.agents.leads?.has(addressOf(x)));
    // Its sessions keep their place in the walk of the next-agent keys.
    this.spaces.passed = (w) => {
      order.push(...rowsOf(w).filter((x) => x.a).map((x) => x.a.address));
    };
    // The tab a session row stands for: the row's own tab, or the tab of its agent.
    const tabOf = (w, x) => x.tab ?? w.tabs.find((tab) => tab.id === x.a?.tab);
    // Does the lead tab of a project (by name) have a row of its own under this space? If not, the space row carries the icon.
    this.spaces.tabRowShown = (w) => itemsOf(w).some((x) => this.spaces.leadTabIcon(w, tabOf(w, x) ?? {}) !== undefined);
    // The Calm look's rows. Several workers are one row, "Workers > 4 tasks", that opens to all of them. Closed, whoever waits on the
    // person or is ready still shows under it, and the one the person is in.
    const litOf = (x) => (x.kid ? x.kid.address === view.shown : x.a ? x.a.focused : x.tab.id === shownTab);
    const sayOf = (x) => this.agents.says(addressOf(x), statusOf(x));
    const calmRows = (w, items, before) => {
      const lines = [...before, ""];
      const workers = items.filter(isWorker);
      const one = (x, bare) => {
        const row = x.kid ? this.agents.kidRow(x, nested, t, { bare })
          : x.a ? this.agents.agentRow(x.a, [], { ...nested, bare }, t)
          : this.agents.tabRow(w, x.tab, litOf(x), t, x.term.program, x.term.address, statusOf(x), bare);
        const mark = this.spaces.leadTabIcon(w, tabOf(w, x) ?? {});
        if (mark !== undefined && !this.agents.leads.has(addressOf(x))) row.child(div().flex_none().child(mark)); // the lead's own row says "Lead"
        return nest(lines, row, false, { say: sayOf(x), step: bare ? 14 : 0 });
      };
      if (workers.length < 2) return items.map((x) => one(x, false));
      const open = this.spaces.workersOpen.has(w.id);
      const stays = (x) => open || litOf(x) || ["red", "green"].includes(sayOf(x)?.tone);
      const head = nest(lines, this.agents.workersRow(w.id, workers.length, open, groupWord(workers.filter((x) => !stays(x)).map(sayOf)), t, (cx) => this.spaces.toggleWorkers(w.id, cx)));
      return items.flatMap((x) => (!isWorker(x) ? [one(x, false)] : [...(x === workers[0] ? [head] : []), ...(stays(x) ? [one(x, true)] : [])]));
    };
    this.spaces.under = ({ w, tree, kids }) => {
      const items = rowsOf(w);
      order.push(...items.filter((x) => x.a).map((x) => x.a.address));
      const before = tree ? [tree.startsWith("└") ? "" : "│"] : [];
      if (this.agents.calm) return calmRows(w, items, before);
      return items.flatMap((x, i) => {
        const last = i === items.length - 1 && !kids;
        const [row, ...subs] = x.a
          ? this.agents.agentWithSubs(x.a, i, nested, t)
          : [this.agents.tabRow(w, x.tab, x.tab.id === shownTab, t, x.term.program, x.term.address, statusOf(x))];
        const asks = statusOf(x) === "blocked";
        // The project lead's tab: its row carries the project's icon (projects.json, sidebar contract section 8).
        const mark = this.spaces.leadTabIcon(w, tabOf(w, x) ?? {});
        if (mark !== undefined) row.child(div().flex_none().child(mark));
        // Its row under the space as well as the header (the setting show_lead_tab_in_space): dimmed.
        if (this.spaces.headLeads.get(w.id)?.dim.includes(addressOf(x))) row.opacity(0.55);
        return [nest([...before, last ? "└" : "├"], row, asks), ...subs.map((s) => nest([...before, last ? "" : "│"], s))];
      });
    };
    // The project scope (SB-52): a waiting session of a
    // space the scope folds away stays in the next-agent keys' walk (the person's answer to question 7.3 of doc 49).
    this.spaces.hiddenWaiting = (w) => {
      for (const x of itemsOf(w)) if (x.a && statusOf(x) === "blocked" && !order.includes(x.a.address)) order.push(x.a.address);
    };
    // One row lit: a space whose focused agent or tab shows beneath it leaves it to that row.
    this.spaces.quiet = (w) =>
      all.some((a) => a.space === w.id && a.focused) || w.tabs.some((tab) => tab.id === shownTab && detached.has(tab.id) && plain(tab));
    const strip = this.spaces.scopeStrip(t);
    if (strip) root.child(strip);
    const body = this.spaces.body(t, false);
    setAgentOrder(order);
    return root.child(body);
  }

  // Tabs side by side from the left, the picked one filled.
  tabBar(t, view) {
    const tab = (id, label, count) =>
      h_flex()
        .id(`lists-tab-${id}`)
        .px(10)
        .h(24)
        .gap(5)
        .justify_center()
        .items_center()
        .rounded(6)
        .cursor_pointer()
        .text_size(TEXT.label)
        .font_medium()
        .text_color(this.tab === id ? t.foreground : t.dim)
        .when(this.tab === id, (el) => el.bg(t.selected))
        .when(this.tab !== id, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_click((_e, cx) => this.pick(id, cx))
        .child(label)
        // The count badge the group headers use.
        .when(count !== null, (el) => el.child(Badge(count)));
    return h_flex()
      .px(8)
      .pt(6)
      .pb(6)
      .mb(4)
      .border_b(1)
      .border_color(t.border)
      .flex_none()
      .gap(6)
      .items_center()
      .child(
        h_flex()
          .flex_1()
          .gap(2)
          .child(tab("spaces", "Spaces", null))
          .child(tab("agents", "Agents", view.count)),
      )
      .child(this.tab === "spaces" ? this.spaces.newButtons(false) : this.agents.sortMenu());
  }
}
