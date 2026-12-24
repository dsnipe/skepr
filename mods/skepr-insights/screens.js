// How the drill-downs look (SF-111). Each takes the panel (`ui`: press(), swatch(), bar colour), its view from
// detail.js, the width class (size) and the colours (c). Rectangles, text and bars only; no tooltips.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { TEXT, RADIUS } from "./ui.js";
import { colourHex } from "./project-colour.js";

const line = (c) => div().w_full().h(1).flex_none().bg(c.border);
const muted = (c, text) => div().text_size(TEXT.label).text_color(c.muted).child(text);
const heading = (c, text, right = null) => h_flex().w_full().flex_none().items_center().gap(8)
  .child(div().flex_1().min_w(0).truncate().text_size(TEXT.title).font_semibold().child(text))
  .when(Boolean(right), (el) => el.child(right));

const link = (ui, c, id, text, act) => ui.press(div(), id, act).flex_none().px(2).py(4).rounded(RADIUS.control)
  .text_size(TEXT.label).text_color(c.accent).font_medium().focus((s) => s.bg(c.selected)).child(text);

const showLink = (ui, c, show, id = "insights-show", text = "Show in Tasks ›") =>
  link(ui, c, id, text, (cx) => ui.openTasks(show, cx));

// The panel's width less the body's sides: what a fixed-width bar track is cut from.
const inner = (ui, size) => ui.width - 2 * size.pad - 2;

const track = (c, width, part, colour, id) => div().w(width).h(8).flex_none().rounded(4).bg(c.surface)
  .when(Boolean(id), (el) => el.id(id))
  .child(div().w(Math.round(width * Math.max(0, Math.min(1, part ?? 0)))).h(8).rounded(4).bg(colour));

const title = (c, text, sub) => v_flex().w_full().flex_none().gap(2)
  .child(div().text_size(22).font_semibold().child(text))
  .child(muted(c, sub));

const colour = (ui, c, p) => colourHex(p.slug ?? p.name, c.dark, ui.projectsText) ?? c.muted;

const example = (ui, c, e, i, last) => ui.press(h_flex(), `insights-example-${i}`, (cx) => ui.openTasks(e.show, cx)).w_full().flex_none().py(8).gap(10).items_center()
  .when(!last, (el) => el.border_b(1).border_color(c.border)).focus((s) => s.bg(c.selected))
  .accessibility_label(`${e.title}, ${e.sub}, ${e.value}. Show in Tasks`)
  .child(v_flex().flex_1().min_w(0).gap(1)
    .child(div().truncate().text_size(TEXT.body).font_medium().child(e.title))
    .child(div().truncate().text_size(TEXT.label).text_color(c.muted).child(e.sub)))
  .child(div().flex_none().text_size(TEXT.label).text_color(c.muted).child(e.value))
  .child(svg("mods/skepr-insights/forward.svg").size(12).flex_none().text_color(c.dim));

export function projectScreen(ui, view, size, c) {
  const out = v_flex().id("insights-project-detail").w_full().flex_none().gap(14).pt(14);
  const barW = Math.max(40, inner(ui, size) - 100 - 48 - 2 * 10);
  const head = h_flex().w_full().items_center().gap(8)
    .child(ui.swatch(view, c))
    .child(div().flex_1().min_w(0).truncate().text_size(22).font_semibold().child(view.name))
    .when(!size.narrow, (el) => el.child(showLink(ui, c, view.show)));
  const card = v_flex().id("insights-per-task").w_full().px(12).py(10).gap(4).rounded(8).bg(c.surface)
    .child(muted(c, "Fresh tokens per task"))
    .child(h_flex().w_full().items_center().gap(12)
      .child(div().flex_none().text_size(22).font_semibold().child(view.perTask))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.label).text_color(c.muted).child(view.avg ?? "No overall average"))
      .child(div().flex_none().text_size(20).font_semibold().text_color(view.hot ? c.warn : c.foreground).child(view.ratioText)));
  return out
    .child(v_flex().w_full().gap(2).child(head).child(muted(c, view.sub)))
    .child(card)
    .child(v_flex().w_full().gap(10).children(view.shares.map((s) => h_flex().w_full().gap(10).items_center()
      .accessibility_label(`${view.name} ${s.label}: ${s.text}`)
      .child(div().w(100).flex_none().truncate().child(s.label))
      .child(track(c, barW, s.part, s.id === "tasks" ? c.muted : colour(ui, c, view)))
      .child(div().w(48).flex_none().flex().justify_end().font_semibold().child(s.text)))))
    .child(line(c))
    .child(v_flex().id("insights-breakdown").w_full().gap(6)
      .child(heading(c, "Token breakdown", muted(c, "Per ended task")))
      .children(view.breakdown.map((r) => v_flex().w_full().gap(6)
        .when(Boolean(r.rule), (el) => el.child(line(c)))
        .child(h_flex().w_full().gap(8)
          .child(div().flex_1().min_w(0).text_color(r.strong ? c.foreground : c.muted).when(r.strong, (el) => el.font_semibold()).child(r.label))
          .child(div().flex_none().when(r.strong, (el) => el.font_semibold()).child(r.value))))))
    .child(v_flex().w_full().gap(2).children(view.notes.map((n) => muted(c, n))))
    .when(size.narrow, (el) => el.child(h_flex().w_full().child(showLink(ui, c, view.show))));
}

export function reviewsScreen(ui, view, size, c, pick) {
  const H = 120, barW = size.narrow ? 14 : 28;
  const bar = (part, fill) => v_flex().h(H).justify_end().child(div().w(barW).h(Math.max(part > 0 ? 2 : 0, Math.round(H * part))).rounded(3).bg(fill));
  const legend = (fill, text) => h_flex().gap(6).items_center()
    .child(div().size(8).rounded(2).bg(fill)).child(div().text_size(TEXT.label).text_color(c.muted).child(text));
  const chart = h_flex().id("insights-rounds").w_full().flex_none().gap(size.narrow ? 2 : 6).children(view.bins.map((b) => {
    const on = view.group === b.i;
    return ui.press(v_flex(), `insights-bin-${b.i}`, (cx) => pick(on ? null : b.i, cx)).flex_1().min_w(0).items_center().gap(4).py(6).rounded(RADIUS.control)
      .when(on, (el) => el.bg(c.selected)).focus((s) => s.bg(c.selected)).aria_selected(on).accessibility_label(b.say)
      .child(h_flex().gap(size.narrow ? 2 : 8).text_size(size.narrow ? 11 : TEXT.label)
        .child(div().text_color(c.muted).child(b.prev)).child(div().text_color(c.accent).child(b.cur)))
      .child(h_flex().gap(size.narrow ? 3 : 10).items_end().child(bar(b.prevPart, c.muted)).child(bar(b.curPart, c.accent)))
      .child(div().w_full().h(1).bg(c.border))
      .child(div().text_size(TEXT.body).font_semibold().when(on, (el) => el.text_color(c.accent)).child(b.label));
  }));
  return v_flex().id("insights-reviews").w_full().flex_none().gap(12).pt(14)
    .child(title(c, view.title, view.sub))
    .child(h_flex().w_full().gap(16).flex_wrap()
      .child(legend(c.muted, `Previous · ${view.ended.prev} ended`))
      .child(legend(c.accent, `Current · ${view.ended.cur} ended`)))
    .child(chart)
    .child(h_flex().w_full().items_center().gap(8)
      .child(div().flex_1().text_size(TEXT.label).text_color(c.muted).child("Review rounds"))
      .child(view.group === null ? muted(c, "Select a group to see tasks")
        : link(ui, c, "insights-clear", "Clear selection", (cx) => pick(null, cx))))
    .child(div().id("insights-rounds-text").w_full().px(12).py(10).rounded(8).bg(c.surface).child(view.text))
    .child(heading(c, view.listTitle, showLink(ui, c, view.show)))
    .child(v_flex().w_full().children(view.examples.map((e, i) => example(ui, c, e, i, i === view.examples.length - 1))));
}

export function waitsScreen(ui, view, size, c) {
  const countW = 56, medW = 78;
  const barW = Math.max(40, inner(ui, size) - 88 - 48 - 2 * 10);
  return v_flex().id("insights-waits").w_full().flex_none().gap(12).pt(14)
    .child(title(c, view.title, view.sub))
    .child(v_flex().w_full()
      .child(h_flex().w_full().gap(8).text_size(TEXT.label).text_color(c.muted).pb(4)
        .child(div().flex_1().child("Ready at"))
        .child(div().w(countW).flex_none().flex().justify_end().child("Tasks"))
        .child(div().w(medW).flex_none().flex().justify_end().child(size.narrow ? "Median" : "Median wait")))
      .children(view.parts.map((p) => h_flex().id(`insights-wait-${p.id}`).w_full().gap(8).py(10).items_center().border_b(1).border_color(c.border)
        .child(h_flex().flex_1().min_w(0).gap(10)
          .child(div().w(62).flex_none().font_semibold().child(p.label))
          .when(!size.narrow, (el) => el.child(muted(c, p.hours))))
        .child(div().w(countW).flex_none().flex().justify_end().text_color(c.muted).child(p.n))
        .child(div().w(medW).flex_none().flex().justify_end().font_semibold().child(p.median)))))
    .when(Boolean(view.day), (el) => el.child(v_flex().id("insights-daytime").w_full().gap(8)
      .child(heading(c, size.narrow ? "Daytime wait" : "Daytime wait · 08:00 – 20:00"))
      .child(muted(c, view.day.text))
      .children(view.day.bars.map((b) => h_flex().w_full().gap(10).items_center()
        .child(div().w(88).flex_none().truncate().text_size(TEXT.label).child(b.label))
        .child(track(c, barW, b.part, c.accent))
        .child(div().w(48).flex_none().flex().justify_end().font_semibold().child(b.n))))))
    .child(line(c))
    .child(heading(c, "Night waits", view.night ? showLink(ui, c, view.show, "insights-show", `Show ${view.night} in Tasks ›`) : null))
    .child(v_flex().w_full().gap(2).children(view.notes.map((n) => muted(c, n))));
}

export function metricsScreen(ui, view, size, c) {
  return v_flex().id("insights-metrics").w_full().flex_none().pt(14).gap(2)
    .child(title(c, view.title, view.sub))
    .children(view.items.map((x, i) => v_flex().id(`insights-metric-${x.id}`).w_full().py(8).gap(2)
      .when(i < view.items.length - 1, (el) => el.border_b(1).border_color(c.border))
      .child(div().text_size(TEXT.body).font_semibold().child(x.title))
      .child(div().w_full().text_size(TEXT.label).text_color(c.muted).child(x.text))));
}

export function coverageScreen(ui, view, size, c) {
  const pair = (id, left, right, short) => h_flex().id(id).w_full().py(8).gap(10).items_center().border_b(1).border_color(c.border)
    .child(left)
    .child(div().flex_none().text_color(short ? c.warn : c.muted).when(short, (el) => el.font_semibold()).child(right));
  return v_flex().id("insights-coverage").w_full().flex_none().pt(14).gap(12)
    .child(title(c, view.title, view.sub))
    .child(v_flex().w_full().children(view.rows.map((r) => pair(`insights-coverage-${r.key}`,
      h_flex().flex_1().min_w(0).gap(8).items_center().child(ui.swatch(r, c)).child(div().min_w(0).truncate().child(r.name)), r.text, r.short))))
    .child(v_flex().w_full().gap(10).children(view.notes.map((n) => v_flex().w_full().gap(2)
      .child(div().text_size(TEXT.body).font_semibold().child(n.title))
      .child(div().w_full().text_size(TEXT.label).text_color(c.muted).child(n.text)))))
    .child(v_flex().w_full()
      .child(heading(c, "Machines"))
      .children(view.machines.map((m, i) => pair(`insights-machine-${i}`, div().flex_1().min_w(0).truncate().child(m.name), m.text, m.short))));
}

// open(screen, project, from): the topic's screen; "home" goes back to the first one.
export function statsScreen(ui, view, size, c, open) {
  const row = (t) => {
    const id = `insights-topic-${t.id}`;
    const el = t.to ? ui.press(h_flex(), id, (cx) => open(cx, t.to, t.project, id)).focus((s) => s.bg(c.selected)) : h_flex().id(id).opacity(0.45);
    return el.w_full().py(8).gap(10).items_center().border_b(1).border_color(c.border)
      .accessibility_label(`${t.title}: ${t.sub}, ${t.value}`)
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().truncate().text_size(TEXT.body).font_medium().child(t.title))
        .child(div().truncate().text_size(TEXT.label).text_color(c.muted).child(t.sub)))
      .child(div().flex_none().text_size(TEXT.label).text_color(t.to ? c.accent : c.muted).child(t.value))
      .child(svg("mods/skepr-insights/forward.svg").size(12).flex_none().text_color(c.dim));
  };
  const foot = (to, text) => link(ui, c, `insights-stats-${to}`, text, (cx) => open(cx, to, "", `insights-stats-${to}`));
  return v_flex().id("insights-stats").w_full().flex_none().pt(14).gap(8)
    .child(title(c, view.title, view.sub))
    .child(v_flex().w_full().children(view.topics.map(row)))
    .child(h_flex().w_full().items_center().child(foot("metrics", "Metric definitions")).child(div().flex_1()).child(foot("coverage", "Coverage ›")));
}

export function missedScreen(ui, view, size, c) {
  const nameW = 100, textW = 66;
  const barW = Math.max(40, inner(ui, size) - nameW - textW - 12 - 3 * 10);
  return v_flex().id("insights-missed").w_full().flex_none().gap(12).pt(14)
    .child(title(c, view.title, view.sub))
    .when(view.rows.length > 0, (el) => el.child(v_flex().w_full()
      .children(view.rows.map((r) => ui.press(h_flex(), `insights-missed-${r.key}`, (cx) => ui.openTasks(r.show, cx)).w_full().h(36).gap(10).items_center()
        .focus((s) => s.bg(c.selected)).accessibility_label(`${r.name}: ${r.text} closed before Ready. Show in Tasks`)
        .child(h_flex().w(nameW).flex_none().gap(8).items_center().child(ui.swatch(r, c)).child(div().min_w(0).truncate().font_medium().child(r.name)))
        .child(track(c, barW, r.part, colour(ui, c, r)))
        .child(div().w(textW).flex_none().flex().justify_end().text_size(TEXT.label).text_color(c.muted).child(r.text))
        .child(svg("mods/skepr-insights/forward.svg").size(12).flex_none().text_color(c.dim))))
      .child(muted(c, "Share of all tasks that missed Ready"))))
    .when(view.examples.length > 0, (el) => el.child(line(c))
      .child(heading(c, "Task examples"))
      .child(v_flex().w_full().children(view.examples.map((e, i) => example(ui, c, e, i, i === view.examples.length - 1))))
      .child(h_flex().w_full().justify_end().child(showLink(ui, c, view.show, "insights-show", `Show ${view.count} in Tasks ›`))));
}
