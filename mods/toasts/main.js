// Changed from the Herdr app's toast mod (Apache-2.0, LICENSE-herdr): see NOTICE.
// Our toasts (a clone of Herdr's shipped toast, which only Herdr's notify() reaches): a float over
// the work area, bottom right ({ "floating": [{ "content": { "mod": "toasts" }, "edge": "bottom",
// "align": "end" }] } in the layout). Mods post with toast() from ui.js, which keeps them in
// shared "toasts" (newest last); this draws the last three. Each: a dot (red for an alert or an
// error, amber a warning, the accent otherwise), its title on one line, its body
// wrapped to at most 3 lines, a button when its action has a label, and an X on hover. A click runs its action
// (going to the agent) and closes it. Each goes after its timeout; never while the pointer is on them.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { machines, placement, run, shared, setShared, theme } from "herdr";
import { note } from "./usage.js";
import { TOASTS, TEXT, RADIUS, red, amber } from "./ui.js";
// How many, how wide, how long and in which color: core/toasts.js, shared with the web app's toasts.
import { every, go } from "./repeat.js";
import { HOST_FULL, TITLE, BODY, NO_MEMORY, hostFull, isOutOfMemory } from "./host-full.js";
import { ADVICE, ADVICE_TITLE, ADVICE_BODY, readAdvice, dropAdvice, closeAdvice } from "./restart-advice.js";
import { readRelease, releaseRun } from "./release-files.js";
import { cardOf, BY_HAND, UPDATE, LATER, CLOSE, COPY } from "./core/release.js";
import { SHOWN, WIDTH, LINES, BODY_MAX, tone, clip, unexpired } from "./core/toasts.js";

const LINE = 18;    // the body's line height: LINES (3) lines at most

// The card about a newer release, as last read: shared, so the view draws it and a press changes it at once.
const RELEASE = "release.card";
// lines of what is new, and characters of each, in the window's narrow card
const NEW_LINES = 8, NEW_CHARS = 100;

async function readCard(error = null) {
  const r = await readRelease();
  const card = cardOf({ ...r, others: machines().some((m) => m.name && !m.temporary) });
  const next = card ? { ...card, ...(error ? { error } : {}) } : null;
  const was = shared(RELEASE);
  // an error stays while the card it is about does
  if (next && !error && was?.error && was.kind === next.kind && was.version === next.version) next.error = was.error;
  if (JSON.stringify(was ?? null) !== JSON.stringify(next)) setShared(RELEASE, next);
}

const color = (level, t) => ({ red: red(), amber: amber() }[tone(level)] ?? t.accent);

export default class Toasts extends View {
  init(_props, cx) {
    this.hovered = null;
    // The window has just started (or this mod was saved anew): it has room again until the next refusal.
    if (shared(HOST_FULL)) setShared(HOST_FULL, null);
    dropAdvice();
    // Usage log (lib/usage.js): each error toast shown, once (its kind only, never its words).
    this.seen = new Set();
    // Expiry: once a second, and only writes when one goes.
    try { every(cx, 1000, () => {
      const list = shared(TOASTS) ?? [];
      for (const n of list) if (n.level === "error" && !this.seen.has(n.id)) { this.seen.add(n.id); note("error", { type: "toast" }); }
      for (const id of this.seen) if (!list.some((n) => n.id === id)) this.seen.delete(id);
      if (placement()?.hovered) return;
      const left = unexpired(list);
      if (left.length !== list.length) setShared(TOASTS, left);
    });
    every(cx, 20000, () => readAdvice());
    every(cx, 3000, () => readCard());
    go(cx, () => readCard()); } catch (e) { if (!hostFull(e) || isOutOfMemory(e)) throw e; }
  }

  dismiss(id) {
    setShared(TOASTS, (shared(TOASTS) ?? []).filter((n) => n.id !== id));
  }

  press(cx, ...args) {
    go(cx, async () => { await readCard(await releaseRun(...args)); });
  }

  // A newer release (core/release.js): its words and buttons, in the place of the restart card.
  release(card, advice, t) {
    const small = (id, label, onClick) => div().id(id).px(10).py(3).rounded(RADIUS.control).border(1).border_color(t.border)
      .cursor_pointer().text_size(TEXT.label).text_color(t.foreground).hover((s) => s.bg(t.hover)).on_click(onClick).child(label);
    const text = (words, c) => div().pl(18).min_w(0).line_height(`${LINE}px`).text_size(TEXT.label).text_color(c).child(words);
    // an update that ran may have changed mods, whether or not doctor liked what it left
    const restart = advice && (card.kind === "done" || Boolean(card.command));
    const buttons = card.kind === "new"
      ? [small("release-update", UPDATE, (_e, cx) => this.press(cx, "update")), small("release-later", LATER, (_e, cx) => this.press(cx, "later", card.version))]
      : card.kind === "running" ? [] : [
        // the update changed mods under this window: the same card says the restart, and has its button
        ...(restart ? [small("release-restart", "Restart Herdr", () => run("app.restart"))] : []),
        ...(card.kind === "failed" ? [small("release-copy", COPY, (_e, cx) => cx.write_to_clipboard(card.command ?? BY_HAND))] : []),
        small("release-close", CLOSE, (_e, cx) => { if (restart) closeAdvice(); this.press(cx, "close"); }),
      ];
    return v_flex().id("toast-release").w_full().px(12).py(10).gap(6).rounded(RADIUS.card)
      .child(h_flex().w_full().gap(10).items_start()
        .child(div().size(8).mt(5).flex_none().rounded(4).bg(color(card.kind === "failed" ? "error" : "info", t)))
        .child(div().flex_1().min_w(0).text_size(TEXT.body).font_semibold().text_color(t.foreground).child(card.title)))
      .when(card.lines.length > 0, (el) => el.child(v_flex().w_full().max_h(LINE * NEW_LINES * 2).overflow_hidden()
        .children(card.lines.slice(0, NEW_LINES).map((line) => text(clip(line, NEW_CHARS), t.muted)))))
      .when(Boolean(card.more), (el) => el.child(text(card.more, t.dim)))
      .when(restart, (el) => el.child(text(ADVICE_BODY, t.dim)))
      .when(Boolean(card.error), (el) => el.child(text(card.error, red())))
      .when(buttons.length > 0, (el) => el.child(h_flex().pl(18).gap(8).children(buttons)));
  }

  item(n, first, t) {
    const on = this.hovered === n.id;
    const act = n.action?.name;
    const go = (cx) => { cx.stop_propagation(); run(n.action.name, n.action.args ?? {}); this.dismiss(n.id); };
    return h_flex().id(`toast-${n.id}`).w_full().pl(12).pr(6).py(10).gap(10).items_start().rounded(RADIUS.card)
      .when(!first, (el) => el.border_t(1).border_color(t.border).rounded(0))
      .on_hover((h, cx) => { this.hovered = h ? n.id : this.hovered === n.id ? null : this.hovered; cx.notify(); })
      .when(Boolean(act), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => go(cx)))
      .child(div().size(8).mt(5).flex_none().rounded(4).bg(color(n.level, t)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().min_w(0).truncate().text_size(TEXT.body).font_semibold().text_color(t.foreground).child(String(n.title ?? "")))
        .when(Boolean(n.body), (el) => el.child(div().max_h(LINE * LINES).overflow_hidden().line_height(`${LINE}px`)
          .text_size(TEXT.label).text_color(t.muted).child(clip(String(n.body), BODY_MAX)))))
      // An action with a label of its own has a button that says it (a project's Undo); the whole toast runs it too.
      .when(Boolean(act && n.action.label), (el) => el.child(div().id(`toast-action-${n.id}`).flex_none().px(10).py(3)
        .rounded(RADIUS.control).border(1).border_color(t.border).cursor_pointer().text_size(TEXT.label).text_color(t.foreground)
        .hover((s) => s.bg(t.hover)).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => go(cx)).child(String(n.action.label))))
      // The X's place is always kept, so nothing moves when it shows.
      .child(div().id(`toast-x-${n.id}`).size(20).flex_none().flex().items_center().justify_center().rounded(RADIUS.control)
        .when(on, (el) => el.cursor_pointer().text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { cx.stop_propagation(); this.dismiss(n.id); cx.notify(); })
          .child(svg("mods/workspace-chrome/x.svg").size(14))));
  }

  // Out of host tasks or memory (lib/host-full.js), or Skepr updated under an open window (lib/restart-advice.js): one
  // card that stays until the window restarts or the person closes it.
  restart(id, { level, title, body, more, close }, t) {
    return v_flex().id(id).w_full().px(12).py(10).gap(6).rounded(RADIUS.card)
      .child(h_flex().w_full().gap(10).items_start()
        .child(div().size(8).mt(5).flex_none().rounded(4).bg(color(level, t)))
        .child(div().flex_1().min_w(0).text_size(TEXT.body).font_semibold().text_color(t.foreground).child(title))
        .child(div().id(`${id}-x`).size(20).flex_none().flex().items_center().justify_center().rounded(RADIUS.control)
          .cursor_pointer().text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { close(); cx.notify(); })
          .child(svg("mods/workspace-chrome/x.svg").size(14))))
      .child(div().pl(18).line_height(`${LINE}px`).text_size(TEXT.label).text_color(t.muted).child(body))
      .when(Boolean(more), (el) => el.child(div().pl(18).text_size(TEXT.label).text_color(t.dim).child(more)))
      .child(h_flex().pl(18).child(div().id(`${id}-restart`).px(10).py(3).rounded(RADIUS.control).border(1).border_color(t.border)
        .cursor_pointer().text_size(TEXT.label).text_color(t.foreground).hover((s) => s.bg(t.hover))
        .on_click(() => run("app.restart"))
        .child("Restart Herdr")));
  }

  render() {
    const list = (shared(TOASTS) ?? []).slice(-SHOWN);
    const full = shared(HOST_FULL), isFull = Boolean(full && !full.closed), advice = shared(ADVICE);
    const release = shared(RELEASE), advised = Boolean(advice && !advice.closed);
    // one card at a time: the full window first, then an update's own words, then the restart, then news of a release
    const news = release && !isFull && (release.kind !== "new" || !advised) ? release : null;
    // the same button cures both, so one card at a time
    const up = isFull || advised || Boolean(news);
    if (!list.length && !up) return div();
    const t = theme();
    return v_flex().id("toasts").w(WIDTH)
      .when(isFull, (el) => el.child(this.restart("toast-host-full", { level: "error", title: TITLE, body: full.memory ? NO_MEMORY : BODY,
        // drafts are saved by a timer, which a full window refuses
        more: "Copy anything you typed and didn't send first.", close: () => setShared(HOST_FULL, { ...shared(HOST_FULL), closed: true }) }, t)))
      .when(Boolean(news), (el) => el.child(this.release(news, advised, t)))
      .when(advised && !isFull && !news, (el) => el.child(this.restart("toast-restart", { level: "info", title: ADVICE_TITLE, body: ADVICE_BODY, close: closeAdvice }, t)))
      .children(list.map((n, i) => this.item(n, i === 0 && !up, t)));
  }
}
