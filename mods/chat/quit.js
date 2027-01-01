// Ctrl+C twice closes the chat, as it ends Claude Code or Codex in a terminal. Only the decisions, no window: when the key
// is someone else's, and which press closes (main.js quitKey()).

// How long the second press has, and for that long the line stays.
export const TWICE = 2000;
// Closer than this is the system repeating a held key (X11 may send a release with each repeat).
const REPEAT = 50;

// Whether Ctrl+C is not the chat's to count. It then goes on to whoever copies or handles it.
// mac: Cmd+C copies there, so a selection doesn't hold Ctrl+C back. find: the find field has the keyboard. slash: the
// "/" (@, #) list shows. dictating: recording, writing it down, or its card is open. card: typing in a card's own box.
// boxSelected, textSelected: words selected in the message box, in the conversation.
export const notOurs = ({ mac, find, slash, dictating, card, boxSelected, textSelected }) =>
  Boolean(find || slash || dictating || card || (!mac && (boxSelected || textSelected)));

// One press arms, a second within TWICE closes. A held key is one press: the next counts only after the key went up.
export class Twice {
  constructor() { this.armed = null; this.up_ = true; this.heard = -Infinity; }

  // "held" (the same press still), "first" (armed: show the line) or "second" (close).
  press(now) {
    const since = now - this.heard;
    this.heard = now;
    // (a release that never came, say the window lost the keyboard, stops counting after TWICE)
    if (since < REPEAT || (!this.up_ && since < TWICE)) return "held";
    this.up_ = false;
    if (this.armed !== null && now - this.armed <= TWICE) { this.armed = null; return "second"; }
    this.armed = now;
    return "first";
  }

  up() { this.up_ = true; }

  clear() { this.armed = null; }
}
