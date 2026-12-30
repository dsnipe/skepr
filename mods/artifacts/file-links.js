// All native Markdown and card links use this click handler. No remote command or shell is
// involved. The file opener lives in the always-installed chat mod, including for recipes.
import { div } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import { appHome, exec, home, theme } from "herdr";
import { literal, namedPath, readLink } from "./core/file-links.js";

function notice(message, path) {
  window.open_dialog(() => {
    const t = theme();
    const button = (label, action) => div().id(`file-link-${label}`).px(10).py(7).rounded(6)
      .border_1().border_color(t.border).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { action(cx); window.close_dialog(); }).child(label);
    return v_flex().w(420).max_w_full().p(16).gap(12).rounded(10).bg(t.popover).text_color(t.foreground)
      .child(div().child(`${message} ${path}`))
      .child(h_flex().gap(8).justify_end().child(button("Copy path", (cx) => cx.write_to_clipboard(path)))
        .child(button("Close", () => {})));
  });
}

export function clickLink(url, cx, source) {
  cx.stop_propagation();
  const link = readLink(url);
  if (!link) return;
  if (link.kind === "web") { cx.open_url(link.url); return; }
  openFilePath(link.path, cx, source);
}

// Media previews already resolved their paths. Do not decode or strip a filename a second time.
export function openFilePath(file, cx, { folder, machine } = {}) {
  cx.stop_propagation();
  const path = namedPath(file, folder);
  if (machine) { notice(`This file is on ${machine}.`, path); return; }
  cx.spawn(async () => {
    let result;
    try {
      const args = [`${appHome()}/mods/chat/open-file-link.py`, file, folder || ""];
      const r = await exec("python3", args, { timeout: 20000 });
      if (r.code === 0) result = JSON.parse(r.stdout);
    } catch {}
    if (result?.status === "ok") return;
    const fallback = path.startsWith("~/") ? `${home()}/${path.slice(2)}` : path;
    notice(result?.status === "missing" ? "File not found." : "Could not open this file.", result?.path ?? fallback);
  });
}

export function linkedMarkdown(id, text, source) {
  return TextView.markdown(id, text).selectable(true).on_link_click((url, cx) => clickLink(url, cx, source));
}

// Some cards render literal text to preserve their spacing. Only use TextView there when
// there's a Markdown destination to click.
export function linkedWords(id, text, source) {
  return /\]\(/.test(text) ? linkedMarkdown(id, literal(text), source) : text || " ";
}

// Lazy rows may use the native default (Herdr's HTTP(S)-only URL opening),
// but may not register the script callback. Preserve literal card spacing.
export function rowWords(id, text) {
  return /\]\(/.test(text) ? TextView.markdown(id, literal(text)).selectable(true) : text || " ";
}

// Opened by a list-level click, outside lazy layout. Let the native Markdown
// parser identify the actual destination, then use the same safe opener as
// the other file links. A message may contain several links or reference links.
export function fileLinksDialog(text, source, rawHtml = true) {
  window.open_dialog(() => {
    const t = theme();
    return v_flex().w(560).max_w_full().p(16).gap(12).rounded(10).bg(t.popover).text_color(t.foreground)
      .child(div().font_semibold().child("File links"))
      .child(div().text_size(12).text_color(t.muted).child("Choose a link to open its file."))
      .child(div().id("file-links-words").w_full().max_h(400).overflow_y_scrollbar()
        .child(linkedMarkdown("file-links-text", text, source).raw_html(rawHtml)))
      .child(h_flex().justify_end().child(div().id("file-links-close").px(10).py(7).rounded(6).border_1().border_color(t.border)
        .cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => window.close_dialog()).child("Close")));
  });
}
