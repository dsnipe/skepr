// Changed from the Herdr app's workspace-chrome mod (Apache-2.0, LICENSE-herdr): see NOTICE.
import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, run, props, window, shared, setShared, settings, updates, layout } from "herdr";
import { openSettings, red } from "./ui.js";
import { on as addonOn } from "./addons.js";

// SHEP-135: the voice call on (mods/chat's shared "chat.calls", its heartbeat in the last 45 s), as spaces-chat's liveCall
function liveCall() {
  for (const [pane, c] of Object.entries(shared("chat.calls") ?? {})) if (Date.now() - (c?.beat ?? 0) < 45000) return { pane, ...c };
  return null;
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// A footer icon: 14 px as Lucide's; Skepr's own mark at the 16 px it is drawn for (docs/brand.md), in the same room.
const mark = (name) => { const el = svg(`mods/workspace-chrome-skepr/${name}.svg`).flex_none(); return name === "skepr" ? el.size(16).mx(-1) : el.size(14); };

// SF-193: Skepr's mark in the window's corner, in its own two colours: the cut drawn for 20 px, one for each theme.
const logo = () => image(`mods/workspace-chrome-skepr/skepr-on-${settings()?.dark === false ? "light" : "dark"}.svg`).size(20).flex_none();

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const sidebarWidth = () => find(layout(), "sidebar")?.size?.px ?? Infinity;
const narrow = () => sidebarWidth() < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

export default class WorkspaceChrome extends View {
  button(id, label, action) {
    const t = theme();
    return div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer().text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(label);
  }
  // SHEP-135: on a call the voice button turns into the call's Mute and End, held in one outlined capsule (as the web's
  // brand row and phone bar): its buttons the row's size and as far apart as Search and the toggle, the ring drawn in
  // the margin. Asked of the chat running the call through shared "chat.callreq" (mods/chat).
  callControls(t, call) {
    const req = (action) => setShared("chat.callreq", { pane: call.pane, at: Date.now(), action });
    const round = (id, bg, fg, icon, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(13).cursor_pointer()
      .bg(bg).text_color(fg)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => req(action)).child(svg(icon).size(14));
    return h_flex().id("voice-call").mx(-2).p(2).gap(4).flex_none().items_center().rounded(15).border_1().border_color(t.border)
      .child(call.muted ? round("voice-mute", t.foreground, t.background, "mods/workspace-chrome-skepr/mic-off.svg", "mute")
        : round("voice-mute", "#00000000", t.muted, "mods/workspace-chrome-skepr/mic.svg", "mute").hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .child(round("voice-end", red(), "#ffffff", "mods/workspace-chrome-skepr/phone-x.svg", "end").hover((s) => s.opacity(0.85)));
  }

  render() {
    const t = theme();
    const collapsed = narrow();
    const call = !collapsed && addonOn("voice") ? liveCall() : null;
    // SF-29: with props.row (the layout skepr-projects, a 36 px block) the
    // footer is one row: Settings with its update dot on the left, Skepr and Add machine as icons with tooltips on the
    // right; on the rail only the gear fits. The dot: Herdr's update check has one staged for a restart, or one to
    // download (its notify mode never stages one). Without row (the layout skepr) the three rows below, unchanged.
    if (props()?.footer && props()?.row) {
      const app = updates()?.app ?? {};
      const waiting = Boolean(app.ready || app.available);
      const icon = (id, name, label, action) => div().id(id).size(28).flex_none().flex().items_center().justify_center().rounded(8)
        .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .accessibility_label(label).tooltip(label).on_click(action).child(mark(name));
      const settings = h_flex().id("settings").h(28).px(8).gap(9).flex_none().items_center().rounded(8)
        .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .accessibility_label(waiting ? "Settings, an update is waiting" : "Settings")
        .on_click(() => run("app.settings")).child(svg("mods/workspace-chrome-skepr/settings.svg").size(14))
        .when(!collapsed, el => el.child("Settings"))
        .when(collapsed, el => el.tooltip(waiting ? "Settings: an update is waiting" : "Settings"))
        .when(waiting, el => el.child(div().id("update-dot").size(6).flex_none().rounded_full().bg(t.accent)));
      return h_flex().size_full().bg(t.chrome).border_t(1).border_color(t.border).px(8).gap(2).items_center().text_size(13)
        .when(collapsed, el => el.justify_center())
        .child(settings)
        .when(!collapsed, el => el.child(div().flex_1())
          .child(icon("skepr", "skepr", "Skepr", () => openSettings()))
          .child(icon("machine", "plus", "Add machine", () => run("mod.open", { name: "machine-add-chat" }))));
    }
    if (props()?.footer) {
      const row = (id, icon, label, action) => h_flex().id(id).h(28).px(8).gap(9).items_center().rounded(8)
        .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .on_click(action).child(mark(icon))
        .when(!collapsed, el => el.child(label));
      return v_flex().size_full().bg(t.chrome).border_t(1).border_color(t.border).px(8).pt(4).pb(8).text_size(13)
        // Herdr's own settings, as shipped (with its update dot), then Skepr's
        // (mods/skepr-settings) under Skepr's mark.
        .child(row("settings", "settings", "Settings", () => run("app.settings"))
          .when(Boolean(updates().app.ready), el => el.child(div().size(6).rounded_full().bg(t.accent))))
        .child(row("skepr", "skepr", "Skepr", () => openSettings()))
        .child(row("machine", "plus", "Add machine", () => run("mod.open", { name: "machine-add-chat" })));
    }
    const lights = window()?.platform === "macos" && !window()?.fullscreen;
    // SF-193: the rail shows the mark alone, and a click on it unfolds the sidebar. On macOS the traffic lights fill the
    // row there; the agents list's » unfolds it.
    if (collapsed) return h_flex().size_full().bg(t.chrome).items_center().justify_center()
      .when(!lights, el => el.child(this.button("sidebar-toggle", logo(), toggleSidebar).accessibility_label("Skepr, open the sidebar")));
    // What doesn't fit goes, one at a time, so nothing is cut off: the name first; a call's Mute and End never go. Widths
    // in px with the gap before each; the name is 38 in the window's font.
    const left = lights ? 76 : 14;
    const room = sidebarWidth() - left - 10;
    const has = { mark: 20, name: 46, voice: call ? 62 : addonOn("voice") ? 30 : 0, search: 30, fold: 30 };
    for (const part of call ? ["name", "search", "mark", "fold"] : ["name", "voice", "search"])
      if (Object.values(has).reduce((a, b) => a + b, 0) > room) has[part] = 0;
    return h_flex().size_full().bg(t.chrome).pl(left).pr(10).gap(4).items_center().text_size(13.5)
      .child(h_flex().id("skepr-brand").flex_1().gap(8).items_center().when(has.mark > 0, el => el.child(logo()))
        .when(has.name > 0, el => el.child(div().font_semibold().text_color(t.foreground).child("Skepr"))))
      // SHEP-135: the voice call, beside Search: mods/spaces-chat starts it (shared "voice.startreq"); on a call, its
      // Mute and End in their place
      .when(Boolean(call), el => el.child(this.callControls(t, call)))
      .when(has.voice > 0 && !call, el => el.child(this.button("voice", svg("mods/workspace-chrome-skepr/audio-lines.svg").size(15), () => setShared("voice.startreq", { at: Date.now() }))))
      .when(has.search > 0, el => el.child(this.button("search", svg("mods/workspace-chrome-skepr/search.svg").size(15), () => run("mod.open", { name: "jump" }))))
      .when(has.fold > 0, el => el.child(this.button("sidebar-toggle", svg("mods/workspace-chrome-skepr/sidebar.svg").size(15), toggleSidebar)));
  }
}
