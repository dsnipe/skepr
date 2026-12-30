// The window of the file links (lib/file-links.js), opened as a dialog: gpui's own dialogs aren't drawn for a mod.
// props { text, source, rawHtml, overlay }: the words of a message with several file links, to press one; or
// { message, path, overlay }: a file that was not opened here (another machine, not found), with Copy path.

import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, theme } from "herdr";
import { linkedMarkdown } from "./file-links.js";
import { guardStart } from "./host-full-view.js";

export default class FileLinks extends View {
  render() {
    const t = theme(), p = props() ?? {};
    const button = (id, label, action) => div().id(id).px(10).py(7).rounded(6).border_1().border_color(t.border)
      .cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { action(cx); closeOverlay(props().overlay); }).child(label);
    const box = v_flex().size_full().min_h(0).p(16).gap(12).bg(t.popover).text_color(t.foreground);
    if (p.message) return box
      .child(div().id("file-link-words").flex_1().min_h(0).overflow_y_scrollbar().child(`${p.message} ${p.path}`))
      .child(h_flex().gap(8).justify_end().child(button("file-link-Copy path", "Copy path", (cx) => cx.write_to_clipboard(p.path)))
        .child(button("file-link-Close", "Close", () => {})));
    return box
      .child(div().font_semibold().child("File links"))
      .child(div().text_size(12).text_color(t.muted).child("Choose a link to open its file."))
      .child(div().id("file-links-words").w_full().flex_1().min_h(0).overflow_y_scrollbar()
        .child(linkedMarkdown("file-links-text", p.text ?? "", p.source).raw_html(p.rawHtml !== false)))
      .child(h_flex().justify_end().child(button("file-links-close", "Close", () => {})));
  }
}

guardStart(FileLinks);
