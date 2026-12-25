// Draws who a session is (core/roles.js whoIs) in the Calm look: the role, bolder, then in grey what it is on. The left panel's
// rows and the tabs; a pane's header has the same two words around its chip (mods/pane-chat).
// Shared: the source is lib/who-name.js; bin/sync-shared copies it into each mod in lib/COPIES.
// Edit lib/who-name.js, never a mod's copy, then run bin/sync-shared.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme } from "herdr";

// The grey on a selected row or tab, whose background is stronger: the text's own colour let through (muted is under 4.5 : 1 there).
export const LIT = "c0";

// strong: it is selected or waits on the person, so its first word is in the text's colour. lit: it is selected.
// With no room what it is on is cut first, the role last.
export function whoName(id, { role, on }, { strong = false, lit = false } = {}) {
  const t = theme();
  const first = strong ? t.foreground : t.muted;
  return h_flex().id(id).min_w(0).gap(7).items_center()
    .when(Boolean(role), (el) => el.child(div().flex_shrink(1).min_w(0).truncate().font_medium().text_color(first).child(role ?? "")))
    .when(Boolean(on), (el) => el.child(div().flex_shrink(1000).min_w(0).truncate().text_color(!role ? first : lit ? t.foreground + LIT : t.muted).child(on ?? "")));
}
