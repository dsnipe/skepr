// All native Markdown and card links use this click handler. No remote command or shell is
// involved. The file opener lives in the always-installed chat mod, including for recipes.
import { TextView } from "gpui-base";
import { appHome, exec, home, notify, openOverlay } from "herdr";
import { fileTargets, literal, namedPath, readLink } from "./core/file-links.js";

// Herdr draws a window for a mod only as an overlay: gpui's own window.open_dialog() shows nothing there (SF-301).
function show(props, height, what, detail) {
  try { if (!openOverlay({ mod: "file-links", kind: "dialog", width: 560, height, props })) throw new Error("Herdr opened no window"); }
  catch (e) { notify({ title: what, body: detail ? `${detail} (${e})` : String(e), level: "error" }); }
}

const notice = (message, path) => show({ message, path }, 170, message, path);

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

// A press on a "File links…" line, outside lazy layout. One file is opened at once; several are listed in a window,
// where the native Markdown parser identifies the actual destination for the same safe opener.
export function openFileLinks(text, cx, source, rawHtml = true) {
  const [first, second] = fileTargets(text, rawHtml);
  if (first !== undefined && second === undefined) openFilePath(first, cx, source);
  else show({ text, source, rawHtml }, 480, "Could not show the file links.");
}
