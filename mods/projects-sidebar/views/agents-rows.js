// The Agents tab in its two orders, "By project" (SF-220) and "By state" (SF-221): draws the rows agents-view.js gives, and the
// counts line above them.
// `list` is the Agents view (views/agents.js), which knows each session's words and names and keeps the folds and the filter.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { FILTERS, longFor, saidFor } from "../agents-view.js";
import { ROLE } from "../core/roles.js";
import { waits } from "../core/session-state.js";
import { stateMark } from "../state-mark.js";
import { LIT, whoName } from "../who-name.js";
import { LINE, TWO_LINES, programIcon, rowParts } from "../session-row.js";
import { Icon, TEXT } from "./ui.js";

const HEAD = 30; // a heading's height
const STEP = 14; // each level stands so far right of the one above
const SMALL = 12;

const news = (say) => Boolean(say) && say.tone !== "quiet";

// The grey of a row: brighter on a selected or hovered one, whose ground is stronger.
const grey = (t, on) => (on ? t.foreground + LIT : t.muted);

// "3 waiting · 2 ready · 10 working": a click shows only those, a second one all.
export function countsLine(list, view, t) {
  const { counts, filter, total } = view.plan;
  if (!total) return null;
  const words = { red: "waiting", green: "ready", quiet: "working" };
  const line = h_flex().id("agents-counts").h(26).px(8).gap(list.slim ? 0 : 2).flex_none().overflow_hidden().items_center().text_size(SMALL).whitespace_nowrap();
  const shown = FILTERS.filter((tone) => counts[tone]);
  if (!shown.length) return line.child(div().px(8).text_color(t.muted).child("Nobody is at work"));
  return line.children(shown.map((tone) => {
    const on = filter === tone, word = `${counts[tone]} ${words[tone]}`;
    return h_flex().id(`agents-count-${words[tone]}`).h(22).px(list.slim ? 3 : 7).items_center().rounded(6).flex_none().cursor_pointer()
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .tooltip(on ? "Show all" : `Show only what is ${words[tone]}`)
      .on_click((_e, cx) => list.setFilter(on ? null : tone, cx))
      // work has no dot, as everywhere
      .child(stateMark(`agents-count-word-${words[tone]}`, { kind: words[tone], word, tone }, { grey: grey(t, on) }));
  }));
}

export const drawRows = (list, view, t) => view.plan.rows.map((row) => DRAW[row.kind](list, row, view, t).when(row.gap > 0, (el) => el.mt(row.gap)));

const DRAW = { project: projectRow, space: spaceRow, session: sessionRow, section: sectionRow, quiet: quietRow, else: elseRow, state: stateRow };

// ---- parts -----------------------------------------------------------------------------------------------------------------------

const square = (id, colour) => div().id(id).flex_none().size(8).rounded(2).bg(colour);
const fill = () => div().flex_1().min_w(0);
const count = (n, t) => div().flex_none().text_color(t.muted).child(String(n));

// The arrow of a row that folds: drawn when folded, or under the pointer. With it, folded: how many are in it and what they say (a dot
// alone beside the row's own word, or with little room).
function fold(list, row, id, over, { short = false }, t) {
  if (!row.folded && !over) return [];
  const arrow = div().id(`agents-fold-${id}`).flex_none().p(3).rounded(4).text_color(t.muted).cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => {
      cx.stop_propagation();
      list.toggleFold(id, cx);
    })
    .child(Icon(`chevron-${row.folded ? "right" : "down"}`, 11));
  if (!row.folded) return [arrow];
  // work alone, beside the row's own word, needs no mark of its own
  return [arrow, count(row.count, t), ...(row.say && !(short && row.say.tone === "quiet") ? [stateMark(`agents-fold-state-${id}`, row.say, { short: short || row.say.tone === "quiet" })] : [])];
}

// A session's right end: its word and, from half an hour on, for how long; under the pointer the program's icon and the pin before it.
// Narrow, work is a small ring, and a question or an error stands on a line of its own (rowParts).
function tell(node, view, on, t, always = false) {
  const long = longFor(node.stamp, view.now), said = saidFor(node.stamp, view.now);
  return (mark, say) => mark
    .when(Boolean(said), (el) => el.tooltip(`${say.word} for ${said}`))
    .when(Boolean(long) && (!always || say.tone !== "green"), (el) => el.child(div().id(`long-${node.address}`).flex_none().text_color(grey(t, on)).child(long)));
}
function end(list, node, view, on, over, t) {
  const { say, address, entry } = node;
  const pic = over ? programIcon(node.record?.program ?? entry?.program, 14, t.foreground) : null;
  const here = say && !list.twoLines(say) ? say : null;
  if (!here && !over) return [];
  // narrow, a ready row has no time: its name needs the room
  return [h_flex().flex_none().items_center().gap(4)
    // a row without a tab is pinned from its menu: the button is how it is unpinned
    .when(over && (Boolean(entry) || list.pins.includes(address)), (el) => el.child(list.pinButton(node, t)))
    .when(Boolean(pic), (el) => el.child(div().id(`icon-${address}`).flex_none().child(pic)))
    .when(Boolean(here), (el) => el.child(tell(node, view, on, t, list.slim)(stateMark(`state-${address}`, here, { ring: list.slim, grey: grey(t, on) }), here)))];
}

// What every session's row has: what a click and the right button do, its ground. menu(row): another right button than the tab's.
function rowShell(list, node, t, { height, depth = 0, menu = null }) {
  const { address, entry } = node;
  const row = menu ? menu(h_flex()) : list.tabMenu(h_flex(), entry?.tab ?? null, entry?.space ?? null, address);
  return list.trackHover(row, address)
    .id(entry ? `ag-${address}` : `sub-${address}`)
    .pl(8 + STEP * depth).pr(8).h(height).flex_none().rounded(8).gap(7).items_center().cursor_pointer()
    .when(node.shown, (el) => el.bg(t.selected))
    .when(!node.shown, (el) => el.hover((s) => s.bg(t.hover)))
    .on_click(() => list.openNode(node));
}

// The row of one session: its height, its parts.
function sessionShell(list, node, view, depth, parts, t, menu = null) {
  const { address, say } = node, over = list.hovered === address;
  const row = rowShell(list, node, t, { height: list.twoLines(say) ? TWO_LINES : LINE, depth, menu });
  return rowParts(row, [...parts, ...end(list, node, view, node.shown || over, over, t)],
    { address, say, lit: false, tell: tell(node, view, node.shown || over, t), slim: list.slim });
}

// ---- the rows --------------------------------------------------------------------------------------------------------------------

// Under a filter the headings only name what is below them: nothing folds.
function projectRow(list, row, view, t) {
  const { project, title, colour } = row.item, id = `p:${project}`, key = `project ${row.id}`;
  return list.trackHover(h_flex(), key)
    .id(`agents-project-${row.id}`)
    .h(HEAD).px(8).gap(7).flex_none().items_center().rounded(8)
    .tooltip(title)
    .when(!view.plan.filter, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => list.toggleFold(id, cx)))
    .child(square(`agents-square-${row.id}`, colour))
    .child(div().min_w(0).truncate().font_semibold().text_color(t.foreground).child(title))
    .children(view.plan.filter ? [] : fold(list, row, id, list.hovered === key, {}, t));
}

// A space stands for its Assistant's session; without one it is the space's name, and a click selects the space.
function spaceRow(list, row, view, t) {
  const { space, node } = row, over = list.hovered === (node?.address ?? `space ${space.id}`), on = Boolean(node?.shown) || over;
  const role = node ? list.nodeWho(node).role : null;
  const strong = Boolean(node?.shown) || news(node?.say);
  const parts = [
    ...(row.square ? [square(`agents-square-${space.id}`, row.square)] : []),
    h_flex().flex_1().min_w(0).gap(7).items_center()
      .child(div().id(`agents-space-name-${space.id}`).flex_shrink(1).min_w(0).truncate().text_color(strong ? t.foreground : t.muted).child(space.name))
      // with less room the machine is cut first, then the role
      .when(Boolean(space.machine) && !list.slim, (el) => el.child(div().id(`agents-machine-${space.id}`).flex_shrink(1000000).min_w(0).truncate().text_size(TEXT.caption).text_color(grey(t, on)).child(space.machine)))
      .when(Boolean(role), (el) => el.child(div().id(`agents-role-${space.id}`).flex_shrink(1000).min_w(0).truncate().text_color(grey(t, on)).child(role ?? "")))
      .children(row.fold ? fold(list, row, row.fold, over, { short: Boolean(node?.say) || (list.slim && news(row.say)) }, t) : []),
  ];
  if (node) return sessionShell(list, node, view, 0, parts, t);
  return list.trackHover(h_flex(), `space ${space.id}`)
    .id(`agents-space-${space.id}`)
    .h(LINE).px(8).gap(7).flex_none().items_center().rounded(8).cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_click(() => list.openSpace(space.id))
    .on_mouse_down("right", () => list.spaceMenu(space))
    .children(parts);
}

const name = (list, node, who, on) => whoName(`who-${node.address}`, who, { strong: node.shown || news(node.say), lit: on });

function sessionRow(list, row, view, t) {
  const { node, parent } = row, over = list.hovered === node.address, on = node.shown || over;
  if (row.pinned && node.entry) {
    const parts = [list.agentName({ ...node.entry, focused: node.shown }, view, t, news(node.say) ? node.say : null), ...(row.fold ? fold(list, row, row.fold, over, { short: true }, t) : [])];
    return sessionShell(list, node, view, 0, parts, t);
  }
  const who = list.nodeWho(node);
  // Under its worker a reviewer needs no more than its role: the worker's row says what they are on.
  const same = who.role === ROLE.reviewer && parent && list.taskOf(parent.address) === list.taskOf(node.address);
  return sessionShell(list, node, view, row.depth, [name(list, node, same ? { role: who.role, on: null } : who, on).flex_1()], t);
}

function quietRow(list, { node, space }, view, t) {
  const on = node.shown || list.hovered === node.address;
  const place = view.closed?.(node.address, list.taskOf(node.address)) ? "task closed" : space?.name ?? "";
  return sessionShell(list, node, view, 1, [
    h_flex().flex_1().min_w(0).gap(7).items_center()
      .child(name(list, node, list.nodeWho(node), on).flex_shrink(1))
      .when(Boolean(place), (el) => el.child(div().id(`agents-place-${node.address}`).flex_shrink(1000).min_w(0).truncate().text_size(TEXT.caption).text_color(grey(t, on)).child(place))),
    div().id(`long-${node.address}`).flex_none().text_size(SMALL).text_color(grey(t, on)).child(list.quietFor(node, view.now)),
  ], t, list.quietMenu(node, view));
}

// "By state": the project's square, who it is, its space, how long. A question or an error stands on a second line with the time and
// the space. Little room: the space is left out beside a name that says what the session is on.
function stateRow(list, row, view, t) {
  const { node, space, colour } = row, { address, say } = node, over = list.hovered === address, on = node.shown || over;
  let who = list.nodeWho(node);
  // A reviewer says what its worker is on, when that is its own task.
  if (who.role === ROLE.reviewer && node.under && list.taskOf(node.under.address) === list.taskOf(address)) who = { role: who.role, on: list.nodeWho(node.under).on };
  const two = waits(say);
  const long = saidFor(node.stamp, view.now);
  const mark = colour ? square(`agents-square-${address}`, colour) : div().flex_none().size(8);
  const place = () => div().id(`agents-place-${address}`).flex_shrink(1000).min_w(0).truncate().text_size(TEXT.caption).text_color(grey(t, on)).child(space?.name ?? node.entry?.space_name ?? "");
  const time = () => div().id(`long-${address}`).flex_none().text_size(SMALL).text_color(grey(t, on))
    .when(Boolean(say), (el) => el.tooltip(`${say?.word} for ${long}`))
    .child(long ?? "");
  const pic = over ? programIcon(node.record?.program ?? node.entry?.program, 14, t.foreground) : null;
  const tools = over ? [h_flex().flex_none().items_center().gap(4)
    .when(Boolean(node.entry) || list.pins.includes(address), (el) => el.child(list.pinButton(node, t)))
    .when(Boolean(pic), (el) => el.child(div().id(`icon-${address}`).flex_none().child(pic)))] : [];
  const top = [
    name(list, node, who, on).flex_shrink(1),
    ...(!two && (!list.slim || !who.on) ? [place()] : []),
    fill(),
    ...tools,
    ...(!two && long ? [time()] : []),
  ];
  const shell = rowShell(list, node, t, { height: two ? TWO_LINES : LINE });
  if (!two) return shell.children([mark, ...top]);
  return shell.child(mark.self_start().mt(9)).child(v_flex().flex_1().min_w(0).gap(1)
    .child(h_flex().gap(7).items_center().min_w(0).children(top))
    .child(h_flex().gap(7).items_center().min_w(0).text_size(SMALL)
      .child(stateMark(`state-${address}`, say, { grey: grey(t, on) }))
      .children(long ? [time()] : [])
      .child(place())));
}

function heading(list, { id, label, n, open, onClick, say }, t) {
  return h_flex().id(id).h(HEAD).px(8).gap(7).flex_none().items_center().rounded(8).text_size(SMALL).text_color(t.muted)
    .when(Boolean(onClick), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => onClick(cx)))
    .child(div().min_w(0).truncate().font_medium().child(label))
    .child(count(n, t))
    .when(Boolean(onClick), (el) => el.child(Icon(`chevron-${open ? "down" : "right"}`, 11)))
    .child(fill())
    .when(Boolean(say), (el) => el.child(stateMark(`${id}-state`, say, { ring: list.slim })));
}

function sectionRow(list, row, view, t) {
  return heading(list, { id: `agents-section-${row.id}`, label: row.label, n: row.count, open: !row.folded, say: row.say,
    onClick: view.plan.filter ? null : (cx) => (row.quiet ? list.toggleStateQuiet(!row.folded, cx) : list.toggleFold(row.id.startsWith("quiet") ? "open:quiet" : row.id, cx)) }, t);
}

function elseRow(list, row, _view, t) {
  return heading(list, { id: "agents-else", label: "Everything else", n: row.count, open: row.open, say: row.say, onClick: (cx) => list.toggleElse(cx) }, t);
}
