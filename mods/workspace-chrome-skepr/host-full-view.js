// What a view shows in place of itself when Herdr's window is out of host tasks (lib/host-full.js, SF-234). Apart from
// that file, which lib/repeat.js and lib/dirs.js need without any UI library.
// Shared: the source is lib/host-full-view.js; bin/sync-shared copies it into each mod in lib/COPIES.

import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { theme } from "herdr";
import { TITLE, BODY, hostFull } from "./host-full.js";

const box = () => {
  const t = theme();
  return v_flex().id("host-full-view").size_full().min_w(0).p(12).gap(4).overflow_hidden()
    .child(div().font_semibold().text_color(t.foreground).child(TITLE))
    .child(div().text_color(t.muted).child(BODY));
};

// A view that can't start shows the words, not Herdr's "did not load": call once, after the class.
export function guardStart(View) {
  const { init, render } = View.prototype;
  if (init) View.prototype.init = function (...a) {
    try { return init.apply(this, a); }
    catch (e) { if (!hostFull(e)) throw e; this.hostFull = true; }
  };
  View.prototype.render = function (...a) {
    if (this.hostFull) return box();
    try { return render.apply(this, a); }
    catch (e) { if (!hostFull(e)) throw e; return box(); }
  };
  return View;
}
