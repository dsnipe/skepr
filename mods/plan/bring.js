// "Bring in issues…" (SF-326), over the Plan's rows: a repository's open issues that aren't here yet, as `herdr-task planner
// import <project> --dry-run` lists them, newest first, each with its author (amber when that isn't somebody known to have
// a say in the project). The picked ones become To dos (--issue), none of them starts. The web's is web/plugins/plan/bring.tsx.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { BRING, bringButton, byWords, foundIssues, pickedWords } from "./core/plan-view.js";
import { button, TEXT, H, RADIUS, red, amber } from "./ui.js";
import { errorText } from "./host-full.js";

const ID_FONT = "JetBrains Mono";

export class BringCard {
  // from: core/plan-view.js picksOf(); cli(machine, args): herdr-task's JSON answer; done(cx, brought): it closed.
  constructor(from, { cli, done }, cx) {
    Object.assign(this, { from, cli, done, at: from[0], list: null, error: "", failed: [], busy: false, focus: false, q: "", picked: new Set(), n: 0 });
    this.box = InputState.new({ placeholder: BRING.find });
    this.box.on("change", (_e, cx) => { this.q = String(this.box.value() ?? ""); cx.notify(); });
    this.box.on("focus", (_e, cx) => { this.focus = true; cx.notify(); });
    this.box.on("blur", (_e, cx) => { this.focus = false; cx.notify(); });
    this.read(cx);
  }

  // One answer at a time: another repository picked meanwhile makes the one on its way count for nothing.
  run(cx, args, then) {
    const n = ++this.n;
    this.busy = true;
    cx.spawn(async (cx) => {
      let out = null, error = "";
      try { out = await this.cli(this.at.machine, ["planner", "import", this.at.project, ...args]); } catch (e) { error = errorText(e); }
      if (n !== this.n) return;
      this.busy = false;
      this.error = error;
      if (out) then(out, cx);
      cx.notify();
    });
  }

  read(cx) {
    this.run(cx, ["--dry-run"], (out) => {
      this.list = out;
      this.picked = new Set([...this.picked].filter((k) => out.issues.some((i) => i.key === k)));
    });
  }

  choose(project, cx) {
    Object.assign(this, { at: project, list: null, error: "", failed: [], picked: new Set() });
    this.read(cx);
    cx.notify();
  }

  toggle(key, cx) {
    if (!this.picked.delete(key)) this.picked.add(key);
    cx.notify();
  }

  // What came in closes it; one that couldn't is said here, and the list is read again.
  bring(cx) {
    if (this.busy || !this.picked.size) return;
    this.error = "";
    this.run(cx, [...this.picked].map((k) => `--issue=${k}`), (out, cx) => {
      if (!out.failed?.length) return this.done(cx, true);
      this.failed = out.failed;
      this.picked = new Set();
      this.read(cx);
    });
    cx.notify();
  }

  line(i, t) {
    const on = this.picked.has(i.key), by = byWords(i);
    return h_flex().id(`plan-bring-${i.key}`).h(34).flex_none().px(8).gap(10).items_center().rounded(RADIUS.card).cursor_pointer()
      .hover((s) => s.bg(t.hover)).when(on, (el) => el.bg(t.selected))
      .on_click((_e, cx) => this.toggle(i.key, cx))
      .child(h_flex().size(16).flex_none().items_center().justify_center().rounded(4).border_1().border_color(on ? t.solid : t.input).when(on, (el) => el.bg(t.solid)
        .child(svg("mods/chat-image/check.svg").size(12).text_color(t.solid_foreground))))
      .child(div().w(48).flex_none().truncate().font_family(ID_FONT).text_size(TEXT.id).text_color(t.dim).child(i.key))
      .child(div().flex_1().min_w(0).truncate().child(i.words))
      .when(Boolean(i.column), (el) => el.child(div().flex_none().text_size(TEXT.label).text_color(t.dim).child(i.column)))
      .child(div().flex_none().max_w(220).truncate().text_size(TEXT.label).text_color(by.tone === "warn" ? amber() : t.muted).child(by.text));
  }

  render(t) {
    const d = this.list, all = d?.issues ?? [], shown = foundIssues(all, this.q), picked = all.filter((i) => this.picked.has(i.key));
    const quiet = (text) => div().py(24).text_center().text_color(t.dim).child(text);
    const warn = (id, text) => div().id(id).flex_none().px(8).text_size(TEXT.label).text_color(amber()).child(text);
    const rows = !d ? [this.error ? div().py(24).text_center().text_color(red()).child(this.error) : quiet(BRING.reading)]
      : !all.length ? [quiet(BRING.none)] : shown.length ? shown.map((i) => this.line(i, t)) : [quiet(BRING.noMatch)];
    return v_flex().id("plan-bring").flex_1().min_h(0)
      .child(v_flex().flex_none().px(18).pt(14).gap(10)
        .child(v_flex().flex_none().gap(2).child(div().text_size(TEXT.title).font_semibold().child(BRING.title))
          .child(div().text_size(TEXT.label).text_color(t.dim).child(`${this.at.name} · ${this.at.service}`)))
        .when(this.from.length > 1, (el) => el.child(h_flex().flex_wrap().gap(6).children(this.from.map((p) =>
          button(`plan-bring-from-${p.project}`, p.name, { kind: p.project === this.at.project ? "primary" : "secondary", onClick: (_e, cx) => this.choose(p, cx) })))))
        .when(all.length > 0, (el) => el.child(Input.new(this.box).w_full().h(H.lg).px(10).rounded(RADIUS.control).border_1()
          .border_color(this.focus ? t.accent : t.input).bg(t.background).text_size(TEXT.body).text_color(t.foreground))))
      .child(v_flex().id("plan-bring-body").flex_1().min_h(0).overflow_y_scrollbar().px(10).py(10).gap(1)
        .children((d?.notes ?? []).map((x, i) => warn(`plan-bring-note-${i}`, x)))
        .children(this.failed.map((x, i) => warn(`plan-bring-failed-${i}`, `Not brought in: ${x}`)))
        .children(rows)
        .when(Boolean(d?.cut?.length), (el) => el.child(div().flex_none().px(8).py(6).text_size(TEXT.label).text_color(t.dim).child(BRING.cut))))
      .child(h_flex().flex_none().min_h(56).px(18).py(8).gap(8).items_center().border_t(1).border_color(t.border)
        .child(div().id("plan-bring-said").flex_1().min_w(0).text_size(TEXT.label).text_color(d && this.error ? red() : pickedWords(picked) ? amber() : t.dim)
          .child((d && this.error) || (this.busy && d ? "Bringing them in…" : pickedWords(picked) || BRING.note)))
        .child(button("plan-bring-cancel", "Cancel", { kind: "plain", size: "lg", onClick: (_e, cx) => this.done(cx, false) }))
        .child(button("plan-bring-go", bringButton(picked.length), { kind: "primary", size: "lg", disabled: this.busy || !picked.length, onClick: (_e, cx) => this.bring(cx) })));
  }
}
