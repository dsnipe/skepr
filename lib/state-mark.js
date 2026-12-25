// Draws what core/session-state.js says of a session, for the Calm look: a small dot in the state's colour and its word in the
// text's own; work is the grey word alone. The left panel, the tabs and the pane header all draw it here.
// Shared: the source is lib/state-mark.js; bin/sync-shared copies it into each mod in lib/COPIES.
// Edit lib/state-mark.js, never a mod's copy, then run bin/sync-shared.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { settings, theme } from "herdr";
import { toneHex } from "./core/session-state.js";

// say: sessionWord()'s or groupWord()'s, never null. opts:
//   ring     work is a small grey ring instead of its word (a tab)
//   short    no word at all: the dot, or the ring (the narrow rail)
//   capital  "Question": where it stands alone, as in a pane's header
//   lit      on a selected row, whose background is stronger
//   grey     work's grey, where the place has its own (a dimmed pane's header)
export function stateMark(id, say, { size = 12, ring = false, short = false, capital = false, lit = false, grey = null } = {}) {
  const t = theme();
  const quiet = say.tone === "quiet";
  const soft = grey ?? t.muted;
  const el = h_flex().id(id).flex_none().gap(6).items_center().whitespace_nowrap().text_size(size)
    .text_color(quiet && !lit ? soft : t.foreground);
  if (quiet && (ring || short)) return el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(soft).spin(900));
  return el.when(!quiet, (e) => e.child(div().size(7).flex_none().rounded_full().bg(toneHex(say.tone, settings()?.dark !== false))))
    .when(!short, (e) => e.child(capital ? say.word[0].toUpperCase() + say.word.slice(1) : say.word));
}
