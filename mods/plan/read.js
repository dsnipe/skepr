// An outsider's card (SF-325), over the Plan's rows: who wrote it, its whole text with what its own page hides, what
// changed since it was read, and the person's own words on what to do. Confirm gives herdr-task the version on screen;
// when its author changed it meanwhile, the new one is shown. It starts nothing. The web's is web/plugins/plan/read.tsx.
import { div } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea } from "gpui-base";
import { readWords, readLines, NO_TODO } from "./core/plan-view.js";
import { button, TEXT, RADIUS, red, amber, green } from "./ui.js";
import { errorText } from "./host-full.js";

const CODE = "JetBrains Mono";

export class ReadCard {
  // row: the Plan's; cli(machine, args): herdr-task's JSON answer; done(cx, confirmed): it closed.
  constructor(row, { cli, done }, cx) {
    Object.assign(this, { row, cli, done, card: null, why: "", error: "", busy: false, focus: false, todo: "" });
    this.box = TextareaState.new({ placeholder: "What the agent should do about it" });
    this.box.set_auto_grow(3, 8);
    this.box.on("change", (_e, cx) => { this.todo = String(this.box.value() ?? ""); this.error = ""; cx.notify(); });
    this.box.on("focus", (_e, cx) => { this.focus = true; cx.notify(); });
    this.box.on("blur", (_e, cx) => { this.focus = false; cx.notify(); });
    this.box.on("submit", (e, cx) => { if (e?.secondary) this.confirm(cx); });
    this.run(cx, [], (out) => { this.show(out); this.box.set_value(out.todo ?? ""); });
  }

  show(card) {
    this.card = card;
    this.why = card.again ?? "";
  }

  run(cx, args, then) {
    this.busy = true;
    cx.spawn(async (cx) => {
      try { then(await this.cli(this.row.list.machine ?? null, ["plan", this.row.ref, "--read", ...args, "--folder", this.row.list.folder]), cx); }
      catch (e) { this.error = errorText(e); }
      this.busy = false;
      cx.notify();
    });
  }

  confirm(cx) {
    if (this.busy || !this.card) return;
    if (!this.todo.trim()) { this.error = NO_TODO; cx.notify(); return; }
    this.error = "";
    this.run(cx, [`--shown=${this.card.rev}`, `--todo=${this.todo}`], (out, cx) => {
      if (out.again) this.show(out); // the words typed stay
      else this.done(cx, true);
    });
    cx.notify();
  }

  // A text as it was written: no markdown, no link, no picture.
  lines(pieces, t) {
    const part = (p) => div().min_w(0).when(p.kind !== "text", (el) => el.px(3).rounded(3).bg(t.hover).text_color(amber())).child(p.text);
    return readLines(pieces).map((line) => (line.length > 1 ? h_flex().flex_wrap().items_start().children(line.map(part)) : line.length ? h_flex().items_start().child(part(line[0])) : div().h(19)));
  }

  render(t) {
    const label = (text) => div().flex_none().text_size(TEXT.label).text_color(t.muted).child(text);
    const c = this.card, w = c && readWords(c);
    const text = (id) => v_flex().id(id).flex_none().p(12).gap(0).rounded(RADIUS.card).bg(t.surface).font_family(CODE).text_size(TEXT.code).line_height("19px");
    const change = (x) => h_flex().items_start().gap(8).child(div().flex_none().text_color(x.kind === "gone" ? red() : green()).child(x.kind === "gone" ? "−" : "+"))
      .child(v_flex().flex_1().min_w(0).children(this.lines(x.pieces, t)));
    const body = !c ? [div().py(24).text_center().text_color(this.error ? red() : t.dim).child(this.error || "Reading the card…")] : [
      v_flex().id("plan-read-who").flex_none().p(12).gap(2).rounded(RADIUS.card).border_1().border_color(amber()).bg(t.surface)
        .child(div().font_semibold().text_color(amber()).child(w.who))
        .child(div().text_size(TEXT.label).child(w.where))
        .child(div().text_size(TEXT.label).text_color(c.hidden ? amber() : t.dim).child(w.hidden)),
      ...(this.why ? [div().id("plan-read-why").flex_none().text_size(TEXT.label).text_color(amber()).child(this.why)] : []),
      ...(c.changes?.length ? [v_flex().flex_none().gap(6).child(label(w.changed)).child(text("plan-read-changes").children(c.changes.map(change)))] : []),
      v_flex().flex_none().gap(6).child(label(w.all)).child(text("plan-read-text")
        .child(v_flex().pb(8).font_semibold().children(this.lines(c.title, t)))
        .children(this.lines(c.text, t))
        .when(Boolean(c.left_out), (el) => el.child(div().pt(8).text_color(amber()).child(c.left_out)))),
      v_flex().flex_none().gap(6).child(label(w.todo)).child(Textarea.new(this.box).w_full().px(10).py(8).line_height("19px").rounded(RADIUS.control).border_1()
        .border_color(this.focus ? t.accent : t.input).bg(t.background).text_size(TEXT.body).text_color(t.foreground)),
      ...(this.error ? [div().id("plan-read-error").flex_none().text_size(TEXT.label).text_color(red()).child(this.error)] : []),
    ];
    return v_flex().id("plan-read").flex_1().min_h(0)
      .child(v_flex().id("plan-read-body").flex_1().min_h(0).overflow_y_scrollbar().px(18).py(14).gap(14)
        .child(v_flex().flex_none().gap(2).child(div().text_size(TEXT.title).font_semibold().child(w?.title ?? "Read the card"))
          .child(div().truncate().text_size(TEXT.label).text_color(t.dim).child(`${this.row.ref} · ${this.row.title}`)))
        .children(body))
      .child(h_flex().flex_none().h(56).px(18).gap(8).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().min_w(0).text_size(TEXT.label).text_color(t.dim).child(this.busy && c ? "Saving…" : w?.note ?? ""))
        .child(button("plan-read-cancel", "Cancel", { kind: "plain", size: "lg", onClick: (_e, cx) => this.done(cx, false) }))
        .when(Boolean(c), (el) => el.child(button("plan-read-go", w.button, { kind: "primary", size: "lg", disabled: this.busy, onClick: (_e, cx) => this.confirm(cx) }))));
  }
}
