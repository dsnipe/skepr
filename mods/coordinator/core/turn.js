// The person's turn from the keyboard (SF-269): the key that presses the main button of the card or window that holds the
// keyboard, when a press of it counts, and which wait the next-wait key opens. Pure: the window's side is lib/main-key.js.
// Shared core: the source is core/turn.js; bin/sync-shared copies it into the mods in lib/COPIES.

// Cmd+Enter on macOS, Ctrl+Enter elsewhere, and nothing else held.
export function isMainKey(e, mac) {
  const m = e?.modifiers ?? {};
  return e?.key === "enter" && !m.shift && !m.alt && (mac ? Boolean(m.platform) && !m.control : Boolean(m.control) && !m.platform);
}

// The key as a button shows it.
export const mainKeyText = (mac) => (mac ? "⌘⏎" : "Ctrl+⏎");

// A card must have been on screen this long before a press can be meant for it: one that comes up or changes under the
// person's hands never takes the press that was on its way to another.
export const SETTLE = 500;
// After a press that ran, no other counts for this long, anywhere: the second tap of a double press, or a key still held,
// lands on the next card or in the message box.
export const QUIET = 600;
// Presses closer than this are one held key: not every system says so itself (is_held).
export const REPEAT = 150;

// The guard of one view's main button. seen(id): from render, what the button is about now (null: no button to press).
// press(e, id, now, ran): why this press doesn't count ("held", "spent", "other", "soon"), or null when it does.
// ran: when a main button last ran in any card, or a held key was last heard (lib/main-key.js keeps it for all mods).
export class MainKey {
  constructor() {
    this.id = null;
    this.at = 0;
    this.last = -Infinity;
  }

  seen(id, now = Date.now()) {
    if (id === this.id) return;
    this.id = id;
    this.at = now;
  }

  press(e, id, now = Date.now(), ran = 0) {
    const repeats = now - this.last < REPEAT;
    this.last = now;
    if (e?.is_held || repeats) return "held";
    if (now - ran < QUIET) return "spent";
    if (id === null || id === undefined || id !== this.id) return "other";
    if (now - this.at < SETTLE) return "soon";
    return null;
  }
}

// Whether all of a card has been on screen: read from its top down with nothing passed over, and its end in view now. A jump
// to the end (a scrollbar, the chat's "newest" pill) leaves the middle unread. One per view; at(): from render and after a
// scroll, with the card's edges and the view's, in one measure. Another card starts over.
export class SeenWhole {
  constructor() {
    this.id = null;
    this.down = 0;     // how far below its top it has been seen without a gap
    this.height = 0;
    this.whole = false;
  }

  at(id, { top, bottom, from, to }) {
    const height = bottom - top;
    if (id !== this.id) { this.id = id; this.down = 0; this.height = 0; this.whole = false; }
    // not laid out yet
    if (!(height > 0) || !(to > from)) return false;
    // laid out shorter (a wider window): what was unread stays unread
    if (height < this.height) this.down = Math.max(0, this.down - (this.height - height));
    this.height = height;
    if (from - top <= this.down + 1) this.down = Math.max(this.down, Math.min(height, to - top));
    // its end, with the buttons, is in view now
    this.whole = this.down >= height - 1 && bottom <= to + 1 && bottom > from;
    return this.whole;
  }
}

// The line a key scrolls a long request to, so that no line is ever passed over unseen: Down and Up one line, Space and the
// page keys as many as fit less one. heights: each line's; from, to: what shows of them.
// null: not a scrolling key, or already there.
export function scrollLine(heights, { from, to }, key) {
  let y = 0;
  const lines = heights.map((h) => ({ top: y, bottom: (y += h) }));
  const down = lines.findIndex((l) => l.bottom > to + 1);
  const up = lines.findLastIndex((l) => l.top < from - 1);
  const room = to - from;
  if (key === "down") return down < 0 ? null : down;
  if (key === "up") return up < 0 ? null : up;
  if (key === "pagedown" || key === "space") {
    if (down < 0) return null;
    const last = lines.findLastIndex((l) => l.bottom <= lines[down].top + room - lines[down].bottom + lines[down].top);
    return Math.max(down, last);
  }
  if (key === "pageup") {
    if (up < 0) return null;
    const first = lines.findIndex((l) => l.top >= lines[up].bottom - room + lines[up].bottom - lines[up].top);
    return Math.min(up, first < 0 ? up : first);
  }
  return null;
}

// The wait the next-wait key opens. keys: what waits now, in the list's order; was: the last one opened,
// { key, order (the keys then), at }. Pressed again it goes on from there, round to the first; one answered since goes to
// what stood after it. After a while it starts at the first again. null: nothing waits.
export const TURN_KEPT = 60000;
export function nextTurn(keys, was = null, now = Date.now()) {
  if (!keys.length) return null;
  if (!was || now - was.at > TURN_KEPT) return keys[0];
  const i = keys.indexOf(was.key);
  if (i >= 0) return keys[(i + 1) % keys.length];
  const order = was.order ?? [], j = order.indexOf(was.key);
  return order.slice(j + 1).find((k) => keys.includes(k)) ?? keys[0];
}

export const NOTHING_WAITS = "Nothing waits on you";
