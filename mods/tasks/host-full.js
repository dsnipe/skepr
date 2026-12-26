// Herdr's window has run out of host tasks (SF-234). Past 1024 unfinished ones every cx.spawn and every async call of
// every mod is refused, and only a restart of the window helps. Said once for the whole window, as a card the toasts
// mod draws (shared "host.full"), and in the same words wherever a view would show the raw error. Nothing here starts a
// host task: shared, setShared, layout, notify and run answer at once, and are not counted.
// Shared: the source is lib/host-full.js; bin/sync-shared copies it into each mod in lib/COPIES.

import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { layout, notify, shared, setShared, theme } from "herdr";

export const HOST_FULL = "host.full";
export const TITLE = "Herdr's window needs a restart";
export const BODY = "It has run out of room for background work. Your agents keep running.";
export const WORDS = `${TITLE}. ${BODY}`;

export const isHostFull = (e) => /outstanding host task limit of \d+/i.test(String(e?.message ?? e ?? ""));

const LOADED = Date.now();
const hasCard = (n) => Boolean(n && typeof n === "object")
  && (n.content?.mod === "toasts" || [...(n.children ?? []), ...(n.floating ?? [])].some(hasCard));

let logged = false;

// True when `e` is that refusal: then the window has been told. The raw words go to the log, for a bug report.
export function hostFull(e) {
  if (!isHostFull(e)) return false;
  if (!logged) { logged = true; console.error(`Herdr's window is out of host tasks: ${e?.stack ?? e?.message ?? e}`); }
  const said = shared(HOST_FULL), card = hasCard(layout());
  // Without the toasts mod nothing clears the mark when the window starts: one from before this run doesn't count.
  if (said && (card || said.at >= LOADED)) return true;
  setShared(HOST_FULL, { at: Date.now() });
  if (!card) notify({ title: TITLE, body: BODY, level: "error" });
  return true;
}

// An error as a view shows it: the short words for that refusal, else as it was.
export const errorText = (e) => (hostFull(e) ? WORDS : String(e?.message ?? e));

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
