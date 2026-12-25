// Skepr's mark in the window's own two colours, and its place on the collapsed panel of a normal Mac window (SF-190): the three
// window buttons fill the top row there (mods/workspace-chrome-skepr shows the mark everywhere else), so it stands in the list's
// first row, left of the +, right under them. A click opens the panel. Both list panels draw it: projects-sidebar, spaces-chat.
// Shared: the source is lib/rail-mark.js; bin/sync-shared copies it into each mod in lib/COPIES.
// Edit lib/rail-mark.js, never a mod's copy, then run bin/sync-shared.
import { div, image } from "gpui-kit";
import { run, settings, shared, theme, window } from "herdr";

// The cut drawn for 20 px, one for each theme.
export const logo = () => image(`mods/workspace-chrome-skepr/skepr-on-${settings()?.dark === false ? "light" : "dark"}.svg`).size(20).flex_none();

const ROOM = 74; // px: the collapsed panel is 76 there; dragged narrower, the + has no room beside it

// width: the panel's, in px. null where the mark has its place in the top row, or no room.
export function railMark(width) {
  const w = window();
  if (w?.platform !== "macos" || w?.fullscreen || !(width >= ROOM)) return null;
  const t = theme();
  return div().id("rail-mark").size(26).ml(-3).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
    .hover((s) => s.bg(t.hover)).accessibility_label("Skepr, open the sidebar").tooltip("Open the sidebar")
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click(() => run("layout.resize", { id: "sidebar", px: shared("sidebar.width") ?? 268 }))
    .child(logo());
}
