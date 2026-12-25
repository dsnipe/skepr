// The parts of a Calm look row in the left panel, drawn the same by mods/projects-sidebar and mods/spaces-chat: the word at its
// right end (on a second line when there is little room), the program's icon and the address under the pointer, a space's arrow.
// Shared: the source is lib/session-row.js; bin/sync-shared copies it into each mod in lib/COPIES.
// Edit lib/session-row.js, never a mod's copy, then run bin/sync-shared.
import { div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { notify, openOverlay, run, shared, theme } from "herdr";
import { stateMark } from "./state-mark.js";
import { waits } from "./core/session-state.js";

// Narrower than this a row says only what waits or is ready, so "working" doesn't take the name's room.
export const SLIM = 230;
// The heights of a session's row under its space: one line, and two ("question" or "error" with little room).
export const LINE = 26, TWO_LINES = 42;
const SMALL = 11; // the address's text

// With little room a question or an error stands on a line of its own under the name, which keeps the row's width.
export const twoLines = (slim, say) => Boolean(slim && waits(say));
export const rowHeight = (slim, say) => (twoLines(slim, say) ? TWO_LINES : LINE);

// Its word. tell(mark, say): what the caller adds to it (the panel with projects: how long it has been so, in a tooltip; the
// plain panel has no tooltips).
export function wordMark(address, say, lit, tell = null) {
  const mark = stateMark(`state-${address}`, say, { lit });
  return tell ? tell(mark, say) : mark;
}

// A row's parts, side by side in the row, or over its word.
export function rowParts(row, list, { address, say, lit, tell, slim }) {
  if (!twoLines(slim, say)) return row.children(list);
  return row.child(v_flex().id(`two-${address}`).flex_1().min_w(0).gap(1)
    .child(h_flex().gap(9).items_center().min_w(0).children(list))
    .child(wordMark(address, say, lit, tell)));
}

// A row's right end. Its word, unless it has a line of its own; the program's icon and the address only under the pointer
// (over), before the word, so neither the word nor the start of the name moves. stacked: the row is drawn by rowParts(), which
// gives the word that line; a row of one line keeps it here.
export function rowEnd({ address, pic, say, lit = false, pin = null, tell = null, stacked = true, slim, over }) {
  const word = say && !(slim && say.tone === "quiet") && !(stacked && twoLines(slim, say)) ? say : null;
  return h_flex()
    .flex_none()
    .items_center()
    .gap(4)
    .when(over && Boolean(pin), (el) => el.child(pin))
    .when(over && Boolean(pic), (el) => el.child(div().id(`icon-${address}`).flex_none().child(pic)))
    .when(over, (el) => el.child(addressChip(address).text_color(lit ? theme().foreground : theme().muted)))
    .when(Boolean(word), (el) => el.child(wordMark(address, word, lit, tell)));
}

// The terminal's address (`t51`, `vps/t51` on another machine): a click copies it in full, to point another agent at
// it, without picking the row (after herdr-terminal-ids).
export function addressChip(address) {
  const t = theme();
  return div()
    .id(`addr-${address}`)
    .flex_none()
    .min_w(30)
    .max_w(80)
    .truncate()
    .text_right()
    .px(4)
    .rounded(4)
    .text_size(SMALL)
    .text_color(t.accent)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => {
      cx.stop_propagation();
      cx.write_to_clipboard(address);
      notify({ title: "Address copied", body: address, timeout: 1600 });
    })
    .child(address);
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
export function programIcon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint
    ? svg(p.icon).size(size).flex_none().text_color(color)
    : image(p.icon).w(size).h(size).flex_none();
}

// A session's right-click menu: its tab's, as the tab bar opens it (mods/menu-tasks), about this session (its address) where the
// tab has several. A row without a tab has none.
export function tabMenu(row, tab, space, session = null) {
  return row.when(Boolean(tab), (el) => el.on_mouse_down("right", (_e, cx) => {
    cx.stop_propagation();
    openOverlay({ mod: "menu-tasks", kind: "popup", width: 236, height: 239, props: { tab: "tab", target: { id: tab, space, ...(session ? { terminal: session } : {}) } } });
  }));
}

// The word for workers and reviewers that have no row: a click opens the first of them that says it (their terminal, as in the
// Agents tab). from: the entries the word is of ({ address, say, who }; spokenBy() picks one). The press is the word's own (pressed() ends what the
// row would start: a fold, a drag); a release goes on to the row or heading, so a drag that ends over the word ends as anywhere.
export const spokenBy = (say, from) => from.find((x) => x.say.kind === say.kind) ?? from.find((x) => x.say.tone === say.tone);
export function openHidden(mark, say, from, pressed) {
  const first = spokenBy(say, from);
  return mark
    .cursor_pointer()
    .on_mouse_down("left", (_e, cx) => {
      cx.stop_propagation();
      pressed();
    })
    .on_click((_e, cx) => {
      cx.stop_propagation();
      if (first.open) first.open(); // an entry that stands for no session says where it goes itself
      else run("terminal.peek", { terminal: first.address });
    });
}

// The arrow of a space that isn't the open one: it alone opens and closes the sessions there; the row still selects the space.
export function spaceArrow(id, open, { chevron, pressed, toggle }) {
  const t = theme();
  return div()
    .id(`space-arrow-${id}`)
    .flex_none()
    .p(3)
    .rounded(4)
    .text_color(t.muted)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", (_e, cx) => {
      cx.stop_propagation();
      pressed();
    })
    .on_click((_e, cx) => {
      cx.stop_propagation();
      toggle(cx);
    })
    .child(chevron);
}
