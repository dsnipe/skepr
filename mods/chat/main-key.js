// The main key in the window (SF-269): Cmd+Enter (Ctrl+Enter on Linux) presses the main button of the card or window that
// holds the keyboard. core/turn.js says when a press counts; here it is heard, and the last one that ran is kept for every
// mod (shared "keys.main"), so a key still held or pressed twice does nothing in the next card, nor in the message box.
// Shared: the source is lib/main-key.js; bin/sync-shared copies it into each mod in lib/COPIES.
import { shared, setShared, window } from "herdr";
import { isMainKey, mainKeyText, MainKey, QUIET } from "./core/turn.js";

const RAN = "keys.main";
const mac = () => window()?.platform === "macos";

export const isMain = (e) => isMainKey(e, mac());
export const mainText = () => mainKeyText(mac());

// Written at most five times a second: every write redraws every mod.
function mark(now, always = false) {
  if (always || now - (shared(RAN) ?? 0) > 200) setShared(RAN, now);
}

// One view's main button. seen(id) in render; press(e, id, run) from its key handler: runs when the press counts.
// true when it ran.
export class MainButton {
  constructor() { this.guard = new MainKey(); }

  seen(id) { this.guard.seen(id); }

  press(e, id, run, now = Date.now()) {
    const why = this.guard.press(e, id, now, shared(RAN) ?? 0);
    if (why === "held") mark(now);
    if (why) return false;
    mark(now, true);
    run();
    return true;
  }
}

// Nothing pressed or held just now: the keyboard may go back to a terminal or a box.
export const mainQuiet = (now = Date.now()) => now - (shared(RAN) ?? 0) >= QUIET;

// For the message box, whose own Cmd+Enter means something else: a press that still belongs to a card's button.
export function mainSpent(now = Date.now()) {
  if (mainQuiet(now)) return false;
  mark(now);
  return true;
}
