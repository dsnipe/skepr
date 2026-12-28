// Adapted from better-sidebar in munza/herdr-mods (Apache-2.0, ../LICENSE), then changed: see NOTICE.
// Spaces and agents in one block. Combined (the default): tabs for Spaces, with
// each space's tabs and agents under it, and Agents. With `combined: false` in the settings: the
// two lists one above the other, as two blocks of this mod would draw them.
import { div } from "gpui-kit";
import { ROLE } from "../core/roles.js";
import { v_flex, h_flex } from "gpui-base";
import { focused, theme, setAgentOrder, shared } from "herdr";
import { agents, inRender, panes, terminals } from "../live.js";
import { Spaces } from "./spaces.js";
import { Agents } from "./agents.js";
import { TEXT, leadMarkOf } from "./ui.js";
import { detachedByTab, detachedStatus, tabSessions } from "../project-header.js";

const TABS = ["spaces", "agents"];

export class Lists {
  init(props, cx) {
    this.spaces = new Spaces();
    this.spaces.init(props, cx);
    this.agents = new Agents();
    this.agents.init(props, cx);
    this.agents.leadsOf = (data) => this.spaces.leadSessions(data);
    // What the order "By project" needs of the Spaces list (agents.js byProject).
    this.agents.place = (entries) => {
      const sp = this.spaces, pins = this.agents.pins;
      sp.pinnedSessions = entries.filter((a) => pins.includes(a.address)).map((a) => ({ address: a.address, space: a.space }));
      return {
        items: sp.outline(),
        scope: sp.scopeOn() ? sp.scope() : null,
        // also when its machine is folded in Spaces: nothing is folded with it here
        lead: sp.leadOpenIn(sp.heads())?.address,
        pinTag: (a) => this.pinTag(a),
        closed: (address, task) => sp.feed.closed(address, task),
      };
    };
    this.agents.openSpace = (id) => this.spaces.openSpace(id);
    this.agents.spaceMenu = (w) => this.spaces.menu(w);
    // This sidebar stays, so it takes the answers of a quiet row's menu (SF-221): the question's, and "Pin to the top".
    this.agents.canEnd = true;
    this.spaces.otherCommand = (name, cx) => {
      if (name === "agents-filter") this.nextFilter(cx);
      else if (name === "end") this.agents.endAsked(cx);
      else if (name === "pin") this.agents.pinAsked(cx);
      else return false;
      return true;
    };
    const saved = localStorage.getItem("lists.tab");
    this.tab = TABS.includes(saved) ? saved : "spaces";
  }

  pick(tab, cx) {
    this.tab = tab;
    localStorage.setItem("lists.tab", tab);
    cx.notify();
  }

  // The project of a pinned session, as its row's tag.
  pinTag(a) {
    const tag = this.spaces.pinInfo().tags[a.address];
    return tag ? { ...tag, own: this.spaces.ownIcon(tag.project) } : null;
  }

  // The command projects-sidebar.agents-filter: from the Spaces tab it opens Agents with what waits, there it takes the next filter.
  nextFilter(cx) {
    if (this.tab !== "agents") {
      this.agents.filter = null;
      this.pick("agents", cx);
    }
    this.agents.stepFilter(cx);
  }

  render() {
    return inRender(() => this.draw());
  }

  draw() {
    const t = theme();
    const collapsed = this.spaces.collapsed();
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
    this.spaces.summary = null;
    this.spaces.speaker = null;
    this.spaces.leadListed = null;
    this.spaces.now = {};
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

    root.child(this.tabBar(t));
    if (this.tab !== "spaces") {
      const view = this.agents.readView();
      const strip = view.plan ? this.spaces.scopeStrip(t) : null;
      if (strip) root.child(strip);
      return root.child(this.agents.render({ view, heading: false }));
    }
    const view = this.agents.readView({ rows: false });

    // Spaces, each with its tabs and agents beneath in tab order, so rows don't move as
    // their state changes; next-agent keys follow that order.
    const nested = { ...view, nested: true };
    const order = [];
    const all = agents();
    // Pinned agents go above every space, in the Agents tab's Pinned group.
    const pinned = view.groups.find((g) => g.id === "pinned");
    const pins = pinned?.members.map((a) => a.address) ?? [];
    // The next-agent keys walk agents() only; a pinned detached session has no place there.
    order.push(...pins.filter((p) => all.some((a) => a.address === p)));
    // A pinned session of a project's space carries the project as a tag; its space row inside the project says it is pinned above.
    this.spaces.pinnedSessions = (pinned?.members ?? []).map((a) => ({ address: a.address, space: a.space }));
    // A pinned lead that is open leaves the light to its project's heading.
    const tagged = { ...view, aboveSpaces: true, unlit: this.spaces.leadShown()?.address, pinTag: (a) => this.pinTag(a) };
    // No worker or reviewer of a task under a pinned session either (the Agents tab has them).
    tagged.index = new Map([...view.index].map(([parent, kids]) => [parent, kids.filter((k) => ![ROLE.worker, ROLE.reviewer].includes(this.agents.role(k.address)))]));
    this.spaces.above = () => (pinned ? this.agents.groupRows(pinned, 0, tagged, t) : []);
    // A session's row is indented, its background is as wide as the list; a worktree's one step more. say: the row's.
    const nest = (row, tree, say) =>
      h_flex()
        .children(tree ? [div().w(14).flex_none()] : [])
        .child(row.h(this.agents.rowHeight(say)).pl(22).flex_1().min_w(0));
    const shownTab = focused()?.tab;
    // Only AI sessions show. A tab counts when an agent runs in one of its panes, or a detached agent (an Assistant's
    // chat tab) is tied to it; a tab holding only terminals is left out. The rule is project-header.js's, as in the Agents tab.
    const detached = detachedByTab(terminals(), panes());
    // A space's sessions in the order its tabs are in the tab bar, so rows stay put as their state changes.
    const statusOf = (x) => (x.kid ? x.st : x.a ? x.a.status : detachedStatus(x.term, shared("chat.seen"))) ?? "idle";
    // An Assistant's (coordinator's) tab, which the tab bar puts first (tabs-tasks/coordinator.js isCoordinatorTab).
    const slots = Object.values(shared("coordinator.slots") ?? {});
    const isCoord = (k) => k?.state === "live" && (k.labels?.["herdr.role"] === "coordinator" || k.template === "assistant" || k.template === "coordinator");
    const coordTab = (tab) =>
      Boolean(detached.get(tab.id)?.some(isCoord) || all.some((a) => a.tab === tab.id && isCoord(terms.get(a.address)))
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
    const aside = this.spaces.leadsAside().filter((l) => !pins.includes(l.address));
    const itemsOf = once((w) =>
      [...w.tabs]
        .sort((a, b) => coordTab(b) - coordTab(a))
        .flatMap((tab) =>
          tabSessions(tab, all.filter((a) => a.tab === tab.id), paneAt, detached)
            // A pinned one has its row above every space; a lead's is its project's heading.
            .filter((x) => !pins.includes((x.a ?? x.term).address) && !aside.some((l) => l.address === (x.a ?? x.term).address))
            .map((x) => (x.a ? x : { ...x, tab })),
        ));
    const addressOf = (x) => (x.a ?? x.term ?? x.kid).address;
    // The workers and reviewers of tasks with no tab have no row here (the Agents tab lists them), but what they say is counted
    // with the space's: Agents.team, under its rows, under the sessions of it pinned above and under the lead that lives there.
    const hiddenOf = once((w) => this.agents.team(w.id, [...itemsOf(w).map(addressOf), ...[...this.spaces.pinnedSessions, ...aside].filter((p) => p.space === w.id).map((p) => p.address)], nested));
    // The project's heading takes the lead's place in the order of the next-agent keys.
    this.spaces.leadRowShown = (address) => {
      if (all.some((a) => a.address === address)) order.push(address);
    };
    this.spaces.pinnedLead = (address) => pins.includes(address);
    // A space's sessions: how many have a row (total), and what they say: those of the rows, in their order, then those of the workers
    // and reviewers with no row (hidden), who are not in the total.
    this.spaces.summary = once((w) => {
      const items = itemsOf(w);
      const said = (x) => ({ address: addressOf(x), say: this.agents.says(addressOf(x), statusOf(x)), task: Boolean(this.agents.taskSays(addressOf(x), statusOf(x))) });
      const hidden = (x) => {
        const { role, on } = this.agents.kidWho(x.kid);
        return { ...said(x), hidden: true, who: [role, on].filter(Boolean).join(" ") };
      };
      return { total: items.length, says: [...items.map(said), ...hiddenOf(w).map(hidden)] };
    });
    // A space on one line. Who speaks there: the session whose word (groupWord's) the line shows, its first one when
    // there is no word, none when the word counts several ("2 waiting") or is a worker's or reviewer's with no row. Its role,
    // else what it is on.
    this.spaces.speaker = (w, word) => {
      const x = itemsOf(w)[word ? this.spaces.summary(w).says.findIndex((s) => s.say === word) : 0];
      if (!x) return null;
      const address = addressOf(x);
      const { role, on } = x.a ? this.agents.who(address, x.a.tab_name || view.label(x.a), x.a.program?.name, x.a.tab) : this.agents.who(address, x.tab.name, x.term.program?.name, x.tab.id);
      return { name: role ?? on, since: this.agents.wordSince(address, statusOf(x), view.now), lead: Boolean(this.agents.leads?.has(address)) };
    };
    this.spaces.leadListed = (w) => itemsOf(w).some((x) => this.agents.leads?.has(addressOf(x)));
    // Its sessions keep their place in the walk of the next-agent keys.
    this.spaces.passed = (w) => {
      order.push(...itemsOf(w).filter((x) => x.a).map((x) => x.a.address));
    };
    // The tab a session row stands for: the row's own tab, or the tab of its agent.
    const tabOf = (w, x) => x.tab ?? w.tabs.find((tab) => tab.id === x.a?.tab);
    // A session behind a chat is lit with its tab; beside others there, with its chat's pane.
    const litTerm = (x) => x.tab.id === shownTab && (!x.pane || panes().some((p) => p.pane === x.pane && p.focused));
    // Does a lead no heading stands for (the narrow rail) have a row under this space? If not, the space row carries the icon.
    this.spaces.tabRowShown = (w) => itemsOf(w).some((x) => this.spaces.leadTabIcon(w, tabOf(w, x) ?? {}, addressOf(x)) !== undefined);
    // The space's own sessions, a row each.
    // step: under a space of a project, the rows stand right of its line, and the strip there acts as its row.
    const sessionRows = (w, items, tree, step) =>
      items.map((x) => {
        const strip = step ? this.spaces.strip(x.a ? `strip-ag-${x.a.address}` : `strip-tab-${x.tab.id}-${x.term.address}`) : null;
        const row = x.a ? this.agents.agentRow(x.a, [], { ...nested, strip }, t) : this.agents.tabRow(w, x.tab, litTerm(x), t, x.term.program, x.term.address, statusOf(x), x.pane, strip);
        const mark = this.spaces.leadTabIcon(w, tabOf(w, x) ?? {}, addressOf(x));
        if (mark !== undefined && !this.agents.leads.has(addressOf(x))) row.child(div().flex_none().child(leadMarkOf(mark, t.muted))); // the lead's own row says "Lead"
        const line = nest(row, tree, this.agents.says(addressOf(x), statusOf(x)));
        return strip ? this.spaces.stepped(strip, line) : line;
      });
    this.spaces.under = ({ w, tree, step }) => {
      const items = itemsOf(w);
      order.push(...items.filter((x) => x.a).map((x) => x.a.address));
      return sessionRows(w, items, tree, step);
    };
    // The project scope (SB-52): a waiting session of a
    // space the scope folds away stays in the next-agent keys' walk (the person's answer to question 7.3 of doc 49).
    this.spaces.hiddenWaiting = (w) => {
      for (const x of itemsOf(w)) if (x.a && statusOf(x) === "blocked" && !order.includes(x.a.address)) order.push(x.a.address);
    };
    // One row lit: a space whose focused agent or tab shows beneath it leaves it to that row.
    this.spaces.quiet = (w) =>
      all.some((a) => a.space === w.id && a.focused) || itemsOf(w).some((x) => x.term && litTerm(x));
    const strip = this.spaces.scopeStrip(t);
    if (strip) root.child(strip);
    const body = this.spaces.body(t, false);
    setAgentOrder(order);
    return root.child(body);
  }

  // Tabs side by side from the left, the picked one filled.
  tabBar(t) {
    const tab = (id, label) =>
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
        .child(label);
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
          .child(tab("spaces", "Spaces"))
          .child(tab("agents", "Agents")),
      )
      .child(this.tab === "spaces" ? this.spaces.newButtons(false) : this.agents.sortMenu());
  }
}
