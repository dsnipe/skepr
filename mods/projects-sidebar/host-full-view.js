// What a view shows in place of itself when Herdr's window is out of host tasks or memory (lib/host-full.js, SF-234). Apart from
// that file, which lib/repeat.js and lib/dirs.js need without any UI library.
// Shared: the source is lib/host-full-view.js; bin/sync-shared copies it into each mod in lib/COPIES.

import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { theme } from "herdr";
import { TITLE, BODY, NO_MEMORY, hostFull, isOutOfMemory } from "./host-full.js";

const box = (memory = false) => {
  const t = theme();
  return v_flex().id("host-full-view").size_full().min_w(0).p(12).gap(4).overflow_hidden()
    .child(div().font_semibold().text_color(t.foreground).child(TITLE))
    .child(div().text_color(t.muted).child(memory ? NO_MEMORY : BODY));
};

// A view that can't start shows the words, not Herdr's "did not load": call once, after the class. Out of memory at the
// start is thrown on: Herdr then loads every mod into a new engine, which it doesn't for a drawing that failed.
// QuickJS throws null when it has no room even for the error.
export function guardStart(View) {
  const { init, render } = View.prototype;
  if (init) View.prototype.init = function (...a) {
    try { return init.apply(this, a); }
    catch (e) { if (!hostFull(e ?? "out of memory") || isOutOfMemory(e ?? "out of memory")) throw e; this.hostFull = true; }
  };
  View.prototype.render = function (...a) {
    if (this.hostFull) return box();
    try { return render.apply(this, a); }
    catch (e) { const why = e ?? "out of memory"; if (!hostFull(why)) throw e; return box(isOutOfMemory(why)); }
  };
  return View;
}
