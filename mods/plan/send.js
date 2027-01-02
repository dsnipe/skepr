// "Add to plan" (SF-324), over the Plan's rows: the title, text and labels that would go, where, under which account and
// who can read it there, as `herdr-task plan --preview` says them: after redaction, never before it. The words can be
// changed here. Send gives herdr-task exactly what is on screen (--shown); when that no longer holds, or redaction
// changes what was typed, nothing goes and the new words are shown. The web's is web/plugins/plan/send.tsx.
import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { sendWords, REDACTED } from "./core/plan-view.js";
import { button, TEXT, H, RADIUS, red, amber, green } from "./ui.js";
import { errorText } from "./host-full.js";

export class SendCard {
  // row: the Plan's; cli(machine, args): herdr-task's JSON answer; done(cx, sent): it closed.
  constructor(row, { cli, done }, cx) {
    Object.assign(this, { row, cli, done });
    this.preview = null;
    this.why = "";
    this.error = "";
    this.busy = false;
    this.focus = null;
    this.text = { title: "", text: "" };
    this.boxes = { title: InputState.new({ placeholder: "The card's title" }), text: TextareaState.new({ placeholder: "What it is about, in a sentence or two" }) };
    this.boxes.text.set_auto_grow(3, 10);
    for (const [k, box] of Object.entries(this.boxes)) {
      box.on("change", (_e, cx) => { this.text[k] = String(box.value() ?? ""); this.error = ""; cx.notify(); });
      box.on("focus", (_e, cx) => { this.focus = k; cx.notify(); });
      box.on("blur", (_e, cx) => { if (this.focus === k) this.focus = null; cx.notify(); });
    }
    this.boxes.text.on("submit", (e, cx) => { if (e?.secondary) this.send(cx); });
    this.run(cx, [`--preview`], (out) => this.show(out));
  }

  show(preview) {
    this.preview = preview;
    this.why = preview.why ?? (preview.redacted ? REDACTED : "");
    for (const k of ["title", "text"]) { this.text[k] = preview[k]; this.boxes[k].set_value(preview[k]); }
  }

  run(cx, args, then) {
    this.busy = true;
    cx.spawn(async (cx) => {
      try { then(await this.cli(this.row.list.machine ?? null, ["plan", this.row.ref, ...args, "--folder", this.row.list.folder]), cx); }
      catch (e) { this.error = errorText(e); }
      this.busy = false;
      cx.notify();
    });
  }

  send(cx) {
    if (this.busy || !this.preview) return;
    if (!this.text.title.trim()) { this.error = "Give the card a title."; cx.notify(); return; }
    this.error = "";
    this.run(cx, [`--title=${this.text.title}`, `--text=${this.text.text}`, `--shown=${JSON.stringify(this.preview.shown)}`], (out, cx) => {
      if (out.again) this.show(out.again);
      else this.done(cx, true);
    });
    cx.notify();
  }

  field(k, t, make) {
    return make.new(this.boxes[k]).w_full().px(10).rounded(RADIUS.control).border_1().border_color(this.focus === k ? t.accent : t.input)
      .bg(t.background).text_size(TEXT.body).text_color(t.foreground);
  }

  render(t) {
    const label = (text) => div().text_size(TEXT.label).text_color(t.muted).child(text);
    const p = this.preview, w = p && sendWords(p);
    const list = (title, colour, lines) => v_flex().flex_1().min_w(0).p(12).gap(4).rounded(RADIUS.card).bg(t.surface)
      .child(div().text_size(TEXT.label).font_semibold().text_color(colour).child(title))
      .children(lines.map((x) => div().text_size(TEXT.label).child(x)));
    const body = !p ? [div().py(24).text_center().text_color(this.error ? red() : t.dim).child(this.error || "Reading what would be sent…")] : [
      v_flex().id("plan-send-place").flex_none().p(12).gap(2).rounded(RADIUS.card).border_1().border_color(w.open ? amber() : t.border).bg(t.surface)
        .child(div().font_semibold().text_color(w.open ? amber() : t.foreground).child(w.who))
        .child(div().text_size(TEXT.label).child(w.where)),
      v_flex().flex_none().gap(6).child(label("Title")).child(this.field("title", t, Input).h(H.lg)),
      v_flex().flex_none().gap(6).child(label(w.textLabel)).child(this.field("text", t, Textarea).py(8).line_height("19px")),
      ...(this.why ? [div().id("plan-send-why").flex_none().text_size(TEXT.label).text_color(amber()).child(this.why)] : []),
      h_flex().flex_none().gap(10).items_stretch().child(list("Goes out", green(), w.goes)).child(list("Stays here", t.dim, w.stays)),
      ...(this.error ? [div().id("plan-send-error").flex_none().text_size(TEXT.label).text_color(red()).child(this.error)] : []),
    ];
    return v_flex().id("plan-send").flex_1().min_h(0)
      .child(v_flex().id("plan-send-body").flex_1().min_h(0).overflow_y_scrollbar().px(18).py(14).gap(14)
        .child(v_flex().flex_none().gap(2).child(div().text_size(TEXT.title).font_semibold().child(w?.title ?? "Add to plan"))
          .child(div().truncate().text_size(TEXT.label).text_color(t.dim).child(`${this.row.ref} · ${this.row.title}`)))
        .children(body))
      .child(h_flex().flex_none().h(56).px(18).gap(8).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT.label).text_color(t.dim).child(this.busy && p ? "Sending…" : w?.note ?? ""))
        .child(button("plan-send-cancel", "Cancel", { kind: "plain", size: "lg", onClick: (_e, cx) => this.done(cx, false) }))
        .when(Boolean(p), (el) => el.child(button("plan-send-go", w.button, { kind: "primary", size: "lg", disabled: this.busy,
          onClick: (_e, cx) => this.send(cx) }))));
  }
}
