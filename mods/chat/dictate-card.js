// The card over the box for dictation on this computer (docs/dictation.md): the first press asks before anything is
// downloaded, then the download's progress, and what went wrong with a way on. Plain state in, a press out.
//   card: { kind: "ask"|"loading"|"failed"|"unavailable"|"nothing"|"broken", ... }
//   press(name, value)   "download", "lang" (a code), "later", "hide", "retry", "repair", "settings", "close", "discard"

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { languageRows, languageName, megabytes, downloadFailed, PICK_LANGUAGES, PRIVATE, UNAVAILABLE, COMMON } from "./core/dictation.js";

export function dictationCard(t, card, press) {
  const button = (id, label, main = false) => h_flex().id(id).h(28).flex_none().px(10).items_center().justify_center().rounded(7)
    .text_size(12.5).font_medium().cursor_pointer()
    .when(main, (el) => el.bg(t.solid).text_color(t.solid_foreground))
    .when(!main, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
    .on_click((_e, cx) => { cx.stop_propagation(); press(id.replace("dict-", ""), undefined, cx); cx.notify(); })
    .child(label);
  const title = (words) => div().text_size(13).font_medium().text_color(t.foreground).child(words);
  const line = (words) => div().text_size(12).line_height("17px").text_color(t.muted).child(words);
  const box = (...kids) => v_flex().id("chat-dictation-card").w_full().gap(8).p(12).border_b(1).border_color(t.border).children(kids.filter(Boolean));
  const row = (...kids) => h_flex().gap(6).items_center().justify_end().children(kids.filter(Boolean));

  if (card.kind === "ask") {
    const size = card.bytes ? `Download ${megabytes(card.bytes)}` : "Download";
    const ready = card.langs.length > 0 && !card.busy;
    const chips = h_flex().gap(6).flex_wrap().children(languageRows(card.langs, false).slice(0, Math.max(COMMON, card.langs.length + 6))
      .map(([code, name]) => {
        const on = card.langs.includes(code);
        return h_flex().id(`dict-lang-${code}`).h(26).px(9).gap(5).items_center().rounded(13).border_1().cursor_pointer()
          .border_color(on ? t.foreground : t.input).text_size(12).text_color(on ? t.foreground : t.muted)
          .on_click((_e, cx) => { cx.stop_propagation(); press("lang", code, cx); cx.notify(); })
          .child(on ? "✓" : "").child(name);
      }));
    return box(
      title("Dictation on this computer"),
      line(`${PRIVATE} It needs a one-time download first. ${PICK_LANGUAGES}`),
      chips,
      line(card.langs.length ? `${size.replace("Download", "To download:")} for ${card.langs.map(languageName).join(", ")}.` : "More languages are in Settings > Dictation."),
      row(button("dict-later", "Not now"), ready ? button("dict-download", size, true)
        : h_flex().h(28).px(10).items_center().rounded(7).bg(t.raised).text_size(12.5).text_color(t.dim).child(card.busy ? "Checking…" : "Download")),
    );
  }
  if (card.kind === "loading") {
    return box(
      title("Downloading dictation…"),
      div().w_full().h(4).rounded(2).bg(t.hover).child(div().h(4).rounded(2).bg(t.foreground).w(`${Math.max(2, card.pc)}%`)),
      row(div().flex_1().text_size(12).text_color(t.muted).child(`${card.pc}% of ${megabytes(card.bytes)}`), button("dict-hide", "Hide")),
    );
  }
  if (card.kind === "failed") {
    return box(title(downloadFailed(card.why)), line("Nothing else changed: what was there stays."),
      row(button("dict-close", "Close"), button("dict-download", "Try again", true)));
  }
  if (card.kind === "unavailable") {
    return box(title("Dictation on this computer isn't available yet"), line(UNAVAILABLE),
      row(button("dict-close", "Close"), button("dict-settings", "Open Settings", true)));
  }
  if (card.kind === "broken") {
    return box(title(card.why), line([card.detail, "Your recording is kept."].filter(Boolean).join(" ")),
      row(button("dict-discard", "Discard"), button("dict-repair", "Repair"), button("dict-retry", "Try again", true)));
  }
  return box(title(card.why), line("Your recording is kept."),
    row(button("dict-discard", "Discard"), button("dict-settings", "Open Settings"), button("dict-retry", "Try again", true)));
}
