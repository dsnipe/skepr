// The plain sidebar with the Calm look on (Settings › Look): under the space you are in, its sessions; every other space is one
// line that says what waits there and who asks, with an arrow where it has more than one session. States are words, and each
// session says its role. The same as the panel with projects (mods/projects-sidebar), from the same code: core/session-list.js,
// core/session-state.js, core/roles.js, session-row.js, state-mark.js and who-name.js. There is no Agents tab here, so what the
// inbox holds for a space and no session says (a stopped task, one ready to accept) is said on the space's line.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { focused, run, shared, theme } from "herdr";
import { terminals, agents, panes } from "./live.js";
import { items, ready, tabOf, showInbox } from "./inbox.js";
import { SAYS, groupWord, itemWord, sessionWord, waits } from "./core/session-state.js";
import { detachedByTab, detachedStatus, family, kidStatus, paneless, tabOwners, tabSessions, taskOver, taskSpace, taskWords, under } from "./core/session-list.js";
import { LEADS, ROLE, leads, roleOf, whoIs } from "./core/roles.js";
import { SLIM, openHidden, programIcon, rowEnd, rowHeight, rowParts, spaceArrow, tabMenu } from "./session-row.js";
import { stateMark } from "./state-mark.js";
import { whoName } from "./who-name.js";

const isAssistant = (k) => k?.state === "live" && (k.labels?.["herdr.role"] === "coordinator" || k.template === "assistant" || k.template === "coordinator");
const read = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
};
const keep = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* It still holds for this session. */
  }
};

export class Calm {
  constructor() {
    this.opened = new Set(read("spaces.opened", [])); // the spaces whose arrow opened them
    this.hovered = null; // the session row under the pointer
  }

  // Everything a draw asks, worked out once. spaces: the window's; width: the sidebar's, in px.
  look(spaces, width) {
    this.slim = width < SLIM;
    this.order = [];
    const all = terminals(), allPanes = panes(), listed = agents();
    const records = new Map(all.map((k) => [k.address, k]));
    const seen = shared("chat.seen");
    const asks = shared("inbox.asks");
    const tasks = taskWords(shared("inbox.tasks"), records);
    const detached = detachedByTab(all, allPanes);
    const paneAt = new Map(allPanes.map((p, i) => [p.pane, i]));
    const byTab = new Map();
    for (const a of listed) byTab.set(a.tab, [...(byTab.get(a.tab) ?? []), a]);
    const own = (address, status) => sessionWord(status, records.get(address), { asks });
    const say = (address, status) => taskOver(tasks.get(address), own(address, status)) ?? own(address, status);
    // An Assistant's tab is first, as in the tab bar.
    const slots = Object.values(shared("coordinator.slots") ?? {});
    const coordTab = (tab) => Boolean(detached.get(tab.id)?.some(isAssistant)
      || (byTab.get(tab.id) ?? []).some((a) => isAssistant(records.get(a.address)))
      || slots.some((s) => s.tab === tab.id && allPanes.some((p) => p.pane === s.pane && p.tab === tab.id)));
    const rows = new Map(spaces.map((w) => [w.id, [...(w.tabs ?? [])]
      .sort((a, b) => coordTab(b) - coordTab(a))
      .flatMap((tab) => tabSessions(tab, byTab.get(tab.id) ?? [], paneAt, detached).map(({ a, term, pane }) => {
        const address = (a ?? term).address;
        const status = a ? a.status : detachedStatus(term, seen) ?? "idle";
        return { tab, a, term, pane, address, status, say: say(address, status) };
      }))]));
    const entries = [...rows.values()].flat();
    this.owners = tabOwners(entries.map((x) => ({ address: x.address, tab: x.tab.id })), records, shared("coordinator.slots"), allPanes);
    this.records = records;
    this.leads = shared(LEADS);
    this.topics = shared("tabbar.topics") !== false;

    // The workers and reviewers of tasks with no tab have no row (the Tasks panel has their tasks); what they say is counted.
    const { index, lost } = family(all, new Set([...entries.map((x) => x.address), ...listed.map((a) => a.address)]));
    const statuses = new Map(listed.map((a) => [a.address, a.status]));
    const lostAt = new Map();
    for (const k of [...lost].sort((a, b) => a.address.localeCompare(b.address, "en", { numeric: true })))
      lostAt.set(taskSpace(k), [...(lostAt.get(taskSpace(k)) ?? []), k]);
    const kidsOf = (address) => under(index, address).map((s) => ({ k: s.t, st: kidStatus(s.t, statuses) }));
    const hidden = new Map(spaces.map((w) => [w.id, [
      ...rows.get(w.id).flatMap((x) => kidsOf(x.address)),
      ...(lostAt.get(w.id) ?? []).flatMap((k) => [{ k, st: paneless(k, seen) }, ...kidsOf(k.address)]),
    ].filter(({ k }) => [ROLE.worker, ROLE.reviewer].includes(roleOf(k))).map(({ k, st }) => {
      const { role, on } = this.who(k.address, k.name, k.labels?.["herdr.task"] || k.address);
      return { address: k.address, say: say(k.address, st), who: [role, on].filter(Boolean).join(" ") };
    })]));

    this.spaces = new Map(spaces.map((w) => {
      const shown = rows.get(w.id);
      const others = hidden.get(w.id);
      return [w.id, { rows: shown, hidden: others, says: [...shown, ...others].map((x) => x.say) }];
    }));
    this.addInbox(spaces, records);
  }

  // What the inbox holds for a space (the red and green counts of the window without this look) and no session there says:
  // its word joins the space's.
  addInbox(spaces, records) {
    const spaceOf = new Map(spaces.flatMap((w) => (w.tabs ?? []).map((tab) => [tab.id, w.id])));
    const taken = new Set();
    // Words aren't counts: Settings' "Red counts" and "Green counts" off leave them, here as on the rows.
    for (const item of [...items(), ...ready()]) {
      const at = this.spaces.get(spaceOf.get(tabOf(item)));
      if (!at) continue;
      const word = itemWord(item, records.get(item.terminal)) ?? SAYS.question;
      const of = [item.terminal, ...(item.live ?? [])].filter(Boolean);
      // A session of it says as much itself; and a worker at work again, or asking, isn't ready (core/session-list.js taskOver).
      if ([...at.rows, ...at.hidden].some((x) => of.includes(x.address) && x.say && (item.kind === "merge" || x.say.tone === word.tone))) continue;
      const one = `${word.tone} ${of[0] ?? item.key ?? `${item.folder}:${item.ref}`}`;
      if (taken.has(one)) continue;
      taken.add(one);
      at.hidden.push({ say: word, who: [item.ref, item.title].filter(Boolean).join(" ") || "Tasks", address: item.terminal, open: item.terminal && records.has(item.terminal) ? null : showInbox });
      at.says.push(word);
    }
  }

  // Who a session is (core/roles.js): name is its tab's, only for the session the tab is named for.
  who(address, name, program, tab = null) {
    return whoIs(this.records.get(address) ?? null, { lead: leads(this.leads, { address }), name: tab && this.owners.has(tab) && this.owners.get(tab) !== address ? null : name, program, topics: this.topics });
  }

  // Only another space with more than one session has an arrow; the open one always lists its own.
  hasArrow(w) {
    return !w.active && (this.spaces.get(w.id)?.rows.length ?? 0) > 1;
  }

  listed(w) {
    return Boolean(w.active) || (this.opened.has(w.id) && this.hasArrow(w));
  }

  // Is one of the rows under this space the lit one? Then the space's own row isn't.
  quiet(w) {
    return this.listed(w) && (this.spaces.get(w.id)?.rows ?? []).some((x) => this.lit(x));
  }

  lit(x) {
    // pane: its chat's, when others are in its tab (core/session-list.js)
    return x.a ? Boolean(x.a.focused) : x.tab.id === focused()?.tab && (!x.pane || x.pane === focused().pane);
  }

  // What several spaces say together: a folded heading's word.
  group(list) {
    return groupWord(list.flatMap((w) => this.spaces.get(w.id)?.says ?? []));
  }

  // The space's line: its name and arrow, for one line also who speaks there, and at the right what it says. parts: what the
  // window draws around them ({ before, name(strong), after }). pressed(): a press on a button starts no drag.
  title(w, parts, pressed) {
    const t = theme();
    const at = this.spaces.get(w.id) ?? { rows: [], hidden: [], says: [] };
    const listed = this.listed(w);
    const word = groupWord(at.says);
    // Listed, its rows say their own: the word here is what has none.
    const others = listed ? at.hidden.filter((x) => x.say && x.say.tone !== "quiet") : [];
    let say = listed ? groupWord(others.map((x) => x.say)) : word;
    if (say?.tone === "quiet" && this.slim) say = null; // little room: "working" gives its room to the name
    const speaker = listed ? null : at.rows[word ? at.says.findIndex((s) => s === word) : 0];
    const who = speaker && !(say && this.slim) ? this.who(speaker.address, speaker.a ? speaker.a.tab_name : speaker.tab.name, (speaker.a ?? speaker.term).program?.name, speaker.tab.id) : null;
    const strong = w.active || Boolean(word && word.tone !== "quiet");
    return h_flex()
      .gap(7)
      .items_center()
      .children(parts.before)
      .child(parts.name(strong))
      .when(this.hasArrow(w), (el) => el.child(spaceArrow(w.id, listed, {
        chevron: svg(`mods/workspace-chrome/chevron-${listed ? "down" : "right"}.svg`).size(11).flex_none(),
        pressed,
        toggle: (cx) => {
          if (listed) this.opened.delete(w.id);
          else this.opened.add(w.id);
          keep("spaces.opened", [...this.opened]);
          cx.notify();
        },
      })))
      // with little room this is cut first, the space's name last
      .when(Boolean(who && (who.role ?? who.on)), (el) => el.child(div().id(`space-who-${w.id}`).flex_shrink(1000).min_w(0).truncate().text_color(t.muted).child(who.role ?? who.on)))
      .child(div().flex_1().min_w(0)) // pushes what follows to the right
      .children(parts.after)
      .when(Boolean(say), (el) => {
        const mark = stateMark(`space-state-${w.id}`, say);
        return el.child(listed ? openHidden(mark, say, others, pressed) : mark);
      });
  }

  // The rows under a listed space. step: a worktree's rows stand one step further in. over(cx): a drag passes over them.
  sessions(w, { step = false, over = null } = {}) {
    if (!this.listed(w)) return [];
    const t = theme();
    return (this.spaces.get(w.id)?.rows ?? []).map((x) => {
      const { a, term, tab, pane, address, say } = x;
      const program = (a ?? term).program;
      const who = this.who(address, a ? a.tab_name : tab.name, program?.name, tab.id);
      const lit = this.lit(x);
      const row = tabMenu(h_flex(), tab.id, w.id, address)
        .id(`ag-${address}`)
        .ml(step ? 14 : 0)
        .pl(22)
        .pr(8)
        .h(rowHeight(this.slim, say))
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(9)
        .cursor_pointer()
        .when(lit, (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover))
        .on_hover((on, cx) => {
          if (on) this.hovered = address;
          else if (this.hovered === address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => {
          if (a?.pane || pane) return void run("pane.focus", { pane: a?.pane ?? pane });
          run("space.select", { id: w.id });
          run("tab.select", { id: tab.id });
        });
      if (over) row.on_mouse_move((_e, cx) => over(cx));
      return rowParts(row, [
        h_flex().flex_1().min_w(0).items_center().child(whoName(`who-${address}`, who, { strong: lit || waits(say), lit })),
        rowEnd({ address, pic: programIcon(program, 14, t.foreground), say, lit, slim: this.slim, over: this.hovered === address }),
      ], { address, say, lit, slim: this.slim });
    });
  }
}
