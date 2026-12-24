// How Compare and Pipeline look (SF-141), from compare.js's views. Like screens.js: the panel (`ui`: press(),
// swatch(), openTasks()), the width class (size) and the colours (c). Rectangles and text only.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { TEXT, RADIUS } from "./ui.js";

const muted = (c, text) => div().text_size(TEXT.label).text_color(c.muted).child(text);
const line = (c) => div().w_full().h(1).flex_none().bg(c.border);
const link = (ui, c, id, text, act) => ui.press(div(), id, act).flex_none().px(2).py(4).rounded(RADIUS.control)
  .text_size(TEXT.label).text_color(c.accent).font_medium().focus((s) => s.bg(c.selected)).child(text);
const widths = (size) => (size.compact ? [70, 70, 48] : size.narrow ? [76, 76, 54] : [112, 112, 76]);

export const empty = (c, title, sub) => v_flex().id("insights-compare-empty").w_full().flex_none().items_center().gap(8).pt(60).px(8)
  .child(div().text_size(TEXT.title).font_semibold().text_center().child(title))
  .child(div().text_color(c.muted).text_center().child(sub));

// The three comparisons, and Metrics beside them.
export function modes(ui, c, size, current, choose, metrics) {
  const one = (id, label) => ui.press(h_flex(), `insights-compare-${id}`, (cx) => choose(id, cx)).h(28).px(size.compact ? 7 : size.narrow ? 9 : 16)
    .items_center().flex_none().whitespace_nowrap().rounded(RADIUS.control).focus((s) => s.bg(c.selected))
    .when(current === id, (el) => el.bg(c.selected).font_medium()).text_color(current === id ? c.foreground : c.muted)
    .aria_selected(current === id).child(label);
  return h_flex().id("insights-compare-modes").w_full().flex_none().items_center().gap(8).pt(12)
    .child(h_flex().flex_none().p(2).gap(2).rounded(8).bg(c.surface).child(one("projects", "Projects")).child(one("models", "Models")).child(one("change", "Before & after")))
    .child(div().flex_1())
    .when(!size.narrow, (el) => el.child(link(ui, c, "insights-compare-metrics", "Metrics", metrics)));
}

// The rows a picker opens under itself: in the flow, so nothing has to be placed over the panel.
export function choices(ui, c, id, items, current, choose) {
  return v_flex().id(id).w_full().flex_none().max_h(240).overflow_y_scrollbar().p(4).rounded(8).bg(c.raised).border_1().border_color(c.border)
    .children(items.map((x) => ui.press(h_flex(), `${id}-${x.key}`, (cx) => choose(x, cx)).h(30).w_full().flex_none().px(8).gap(8).items_center()
      .rounded(RADIUS.control).hover((s) => s.bg(c.hover)).focus((s) => s.bg(c.selected)).when(current === x.key, (el) => el.bg(c.selected))
      .when(Boolean(x.swatch), (el) => el.child(ui.swatch(x.swatch, c)))
      .child(div().flex_1().min_w(0).truncate().child(x.name))
      .when(Boolean(x.side), (el) => el.child(muted(c, x.side)))));
}

const picker = (ui, c, id, side, open, right) => ui.press(v_flex(), id, open).flex_1().min_w(0).gap(2).rounded(RADIUS.control)
  .when(right, (el) => el.items_end()).focus((s) => s.bg(c.selected)).accessibility_label(`${side.name}, ${side.sub}. Change`)
  .child(h_flex().max_w_full().gap(6).items_center()
    .when(Boolean(side.swatch), (el) => el.child(ui.swatch(side.swatch, c)))
    .child(div().min_w(0).truncate().text_size(TEXT.title).font_semibold().child(side.name))
    .child(svg("mods/skepr-insights/down.svg").size(12).flex_none().text_color(c.muted)))
  .child(muted(c, side.sub));

export const versus = (ui, c, left, right, open) => h_flex().w_full().flex_none().gap(8).items_start()
  .child(picker(ui, c, "insights-left", left, (cx) => open("left", cx), false))
  .child(div().flex_none().text_color(c.muted).child("vs."))
  .child(picker(ui, c, "insights-right", right, (cx) => open("right", cx), true));

// A metric, two sides and what separates them.
export function table(c, size, heads, rows, id = "insights-table") {
  const [a, b, g] = widths(size);
  const cell = (width, text) => div().w(width).flex_none().flex().justify_end().child(text);
  return v_flex().id(id).w_full().flex_none()
    .child(h_flex().w_full().gap(6).py(8).px(6).rounded(RADIUS.control).bg(c.surface).text_size(TEXT.label).text_color(c.muted)
      .child(div().flex_1().min_w(0).truncate().child("Metric"))
      .child(cell(a, div().max_w_full().truncate().child(heads[0])))
      .child(cell(b, div().max_w_full().truncate().child(heads[1])))
      .child(cell(g, heads[2])))
    .children(rows.map((r, i) => h_flex().id(`${id}-${r.id}`).w_full().gap(6).py(8).px(6).items_center()
      .when(i < rows.length - 1, (el) => el.border_b(1).border_color(c.border))
      .text_size(r.id === "period" ? TEXT.label : 13).when(Boolean(r.faint), (el) => el.text_color(c.muted))
      .accessibility_label(`${r.label}: ${heads[0]} ${r.a}, ${heads[1]} ${r.b}${r.gap ? `, ${heads[2]} ${r.gap}` : ""}`)
      .child(div().flex_1().min_w(0).child(r.label))
      .child(cell(a, div().when(Boolean(r.strong), (el) => el.font_semibold()).child(r.a)))
      .child(cell(b, div().when(Boolean(r.strong), (el) => el.font_semibold()).child(r.b)))
      .child(cell(g, div().text_color(r.tone === "better" ? c.good : r.tone === "worse" ? c.warn : c.muted)
        .when(Boolean(r.tone), (el) => el.font_semibold()).child(r.gap)))));
}

export const notes = (c, list) => v_flex().w_full().flex_none().gap(3).children(list.map((n) => muted(c, n)));

const inspect = (ui, c, sides, act) => h_flex().w_full().flex_none().items_center().gap(8)
  .child(link(ui, c, "insights-inspect-left", `Inspect ${sides[0].name} ›`, (cx) => act(sides[0], "insights-inspect-left", cx)))
  .child(div().flex_1())
  .child(link(ui, c, "insights-inspect-right", `Inspect ${sides[1].name} ›`, (cx) => act(sides[1], "insights-inspect-right", cx)));

// open(side, cx): that side's picker; see(side, from, cx): its detail; menu: the open picker's rows.
export function projectsView(ui, view, size, c, { open, see, menu }) {
  const side = (s) => ({ ...s, swatch: s });
  return v_flex().id("insights-compare-projects-view").w_full().flex_none().gap(12).pt(14)
    .child(versus(ui, c, side(view.left), side(view.right), open))
    .when(Boolean(menu), (el) => el.child(menu))
    .child(table(c, size, [view.left.name, view.right.name, "Gap"], view.rows))
    .child(v_flex().w_full().gap(3)
      .child(div().id("insights-compare-note").font_semibold().when(Boolean(view.note.warn), (el) => el.text_color(c.warn)).child(view.note.title))
      .child(muted(c, view.note.sub))
      .child(muted(c, view.foot)))
    .child(inspect(ui, c, [view.left, view.right], see));
}

// The switch and which projects are in the comparison.
function filter(ui, view, c, flip) {
  const on = view.shared;
  return v_flex().w_full().flex_none().gap(6).pt(8).border_t(1).border_color(c.border)
    .child(h_flex().w_full().gap(10).items_center()
      .child(ui.press(h_flex(), "insights-shared", flip).gap(10).items_center().rounded(RADIUS.control).focus((s) => s.bg(c.selected))
        .role("switch").aria_selected(on).accessibility_label(`Shared projects only, ${on ? "on" : "off"}`)
        .child(h_flex().w(32).h(18).p(2).flex_none().rounded(9).bg(on ? c.accent : c.surface).when(on, (el) => el.justify_end())
          .child(div().size(14).rounded(7).bg(c.background)))
        .child(div().font_medium().child("Shared projects only")))
      .child(div().flex_1())
      .child(muted(c, view.count)))
    .child(h_flex().w_full().flex_wrap().gap(10).children(view.included.map((p) => h_flex().gap(5).items_center()
      .child(ui.swatch(p, c)).child(muted(c, p.name)))))
    .when(Boolean(view.excluded), (el) => el.child(muted(c, view.excluded)));
}

export function modelsView(ui, view, size, c, { open, see, menu, flip }) {
  const out = v_flex().id("insights-compare-models-view").w_full().flex_none().gap(12).pt(14)
    .child(versus(ui, c, view.a, view.b, open))
    .when(Boolean(menu), (el) => el.child(menu))
    .child(filter(ui, view, c, flip));
  if (view.none) {
    return out.child(v_flex().id("insights-no-shared").w_full().gap(8).items_center().pt(30)
      .child(div().font_semibold().child(view.none.title))
      .child(div().text_color(c.muted).text_center().child(view.none.text))
      .child(link(ui, c, "insights-all-projects", view.none.action, flip)))
      .when(Boolean(view.left), (el) => el.child(muted(c, view.left)));
  }
  return out
    .child(table(c, size, [view.a.name, view.b.name, "Gap"], view.rows))
    .child(v_flex().w_full().gap(3)
      .when(Boolean(view.title), (el) => el.child(div().id("insights-compare-note").font_semibold().child(view.title)))
      .children(view.notes.map((n) => muted(c, n))))
    .child(inspect(ui, c, [view.a, view.b], see));
}

export function modelScreen(ui, view, size, c, back) {
  const col = (width, text) => div().w(width).flex_none().flex().justify_end().child(text);
  return v_flex().id("insights-model").w_full().flex_none().gap(10).pt(14)
    .child(h_flex().w_full().items_center().gap(8)
      .child(div().flex_1().min_w(0).truncate().text_size(22).font_semibold().child(view.name))
      .child(muted(c, view.ended)))
    .child(muted(c, view.sub))
    .child(v_flex().w_full()
      .child(h_flex().w_full().gap(8).text_size(TEXT.label).text_color(c.muted).pb(4)
        .child(div().flex_1().child("Project")).child(col(56, "Ended")).child(col(100, "Reached Ready")))
      .children(view.projects.map((p) => h_flex().id(`insights-model-${p.name}`).w_full().gap(8).py(8).items_center().border_b(1).border_color(c.border)
        .child(h_flex().flex_1().min_w(0).gap(8).items_center().child(ui.swatch(p, c)).child(div().min_w(0).truncate().font_medium().child(p.name)))
        .child(col(56, p.ended)).child(col(100, p.ready)))))
    .child(div().pt(8).font_semibold().child("Task medians"))
    .child(v_flex().w_full().gap(8).children(view.medians.map(([label, value]) => h_flex().w_full().gap(8)
      .child(div().flex_1().child(label)).child(div().flex_none().font_semibold().child(value)))))
    .child(muted(c, view.note))
    .child(h_flex().w_full().items_center()
      .child(link(ui, c, "insights-to-compare", "‹ Back to comparison", back))
      .child(div().flex_1())
      .child(link(ui, c, "insights-show", "Show in Tasks ›", (cx) => ui.openTasks(view.show, cx))));
}

// view: compare.change's, or null while nothing is picked or read. picker: the merged task's row (its list opens
// under it), stepper: the day arrows.
export function changeView(ui, view, size, c, { open, menu, stepper, state, links }) {
  const out = v_flex().id("insights-compare-change-view").w_full().flex_none().gap(12).pt(14)
    .child(ui.press(h_flex(), "insights-change-task", open).w_full().gap(8).items_center().rounded(RADIUS.control).focus((s) => s.bg(c.selected))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().text_size(TEXT.title).font_semibold().child(view?.title ?? "Pick a merged task or a date"))
        .child(muted(c, view?.sub ?? "Compare the days before it with the days from it on")))
      .child(svg("mods/skepr-insights/down.svg").size(14).flex_none().text_color(c.muted)))
    .when(Boolean(menu), (el) => el.child(menu))
    .when(Boolean(stepper), (el) => el.child(stepper));
  if (state) return out.child(state);
  if (!view) return out;
  if (view.none) {
    return out.child(v_flex().id("insights-change-none").w_full().gap(6).items_center().pt(30)
      .child(div().font_semibold().child(view.none.title))
      .child(div().text_color(c.muted).text_center().child(view.none.text)));
  }
  return out
    .child(div().flex().justify_end().w_full().child(muted(c, view.days)))
    .child(table(c, size, ["Before", "After", "Change"], view.rows))
    .child(notes(c, view.notes))
    .child(h_flex().w_full().items_center().children(links));
}

export function stepper(ui, c, label, move) {
  const arrow = (id, text, by, say) => ui.press(h_flex(), id, (cx) => move(by, cx)).h(28).px(10).items_center().rounded(RADIUS.control)
    .bg(c.surface).focus((s) => s.bg(c.selected)).accessibility_label(say).child(text);
  return h_flex().id("insights-date").w_full().flex_none().gap(8).items_center()
    .child(muted(c, "Date"))
    .child(div().flex_1())
    .child(arrow("insights-week-back", "«", -7, "A week earlier"))
    .child(arrow("insights-day-back", "‹", -1, "A day earlier"))
    .child(div().id("insights-date-now").w(64).flex().justify_center().font_medium().child(label))
    .child(arrow("insights-day-on", "›", 1, "A day later"))
    .child(arrow("insights-week-on", "»", 7, "A week later"));
}

export function pipelineScreen(ui, view, size, c, change) {
  const barW = Math.max(40, ui.width - 2 * size.pad - 2 - 92 - 48 - 40 - 3 * 8);
  return v_flex().id("insights-pipeline").w_full().flex_none().gap(12).pt(14)
    .child(muted(c, view.name))
    .child(v_flex().w_full().gap(2).child(div().text_size(20).font_semibold().child(view.title)).child(muted(c, view.sub)))
    .child(h_flex().w_full().child(div().flex_1().font_semibold().child("Over the period")).child(muted(c, "Runs")))
    .child(v_flex().w_full().gap(10).children(view.bars.map((b) => h_flex().id(`insights-run-${b.id}`).w_full().gap(8).items_center()
      .accessibility_label(`${b.label}: ${b.value}, ${b.n} runs`)
      .child(div().w(92).flex_none().truncate().text_size(TEXT.label).child(b.label))
      .child(div().w(barW).h(8).flex_none().rounded(4).bg(c.surface).child(div().w(Math.round(barW * b.part)).h(8).rounded(4).bg(c.accent)))
      .child(div().w(48).flex_none().flex().justify_end().font_semibold().child(b.value))
      .child(div().w(40).flex_none().flex().justify_end().text_color(c.muted).child(b.n)))))
    .when(view.partial, (el) => el.child(muted(c, "* a shorter run of days")))
    .child(line(c))
    .child(h_flex().w_full().items_center().child(div().flex_1().font_semibold().child("Median by stage")).child(muted(c, view.period)))
    .child(v_flex().w_full().gap(8).children(view.stages.map((s) => h_flex().id(`insights-stage-${s.id}`).w_full().gap(8)
      .child(div().flex_1().min_w(0).truncate().child(s.label))
      .child(muted(c, s.n))
      .child(div().w(56).flex_none().flex().justify_end().font_semibold().child(s.value)))))
    .child(muted(c, "Each stage uses its own recorded times."))
    .child(h_flex().w_full().justify_end().child(link(ui, c, "insights-to-change", "Before & after ›", change)));
}
