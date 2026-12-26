// Move to tab… (SF-210): the tabs a session can go to, a popup beside the menu's row ({ view: "move", terminal, right }). The move itself is the
// tab bar's (lib/move.js).
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { closeOverlay, props, theme } from "herdr";
import { panes, terminals } from "./live.js";
import { TEXT, heading, menuRow } from "./ui.js";
import { MOVE_MENU, tabName } from "./core/menus.js";
import { askMove, placesFor } from "./move.js";

export class MoveMenu {
  init(_props, cx) {
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  rows() {
    const k = terminals().find((x) => x.address === props()?.terminal);
    return placesFor(k).map((tab) => ({ tab: tab.id, label: tabName(tab.name, panes().find((p) => p.tab === tab.id)?.program?.name, null) }));
  }

  choose(row) {
    const { overlay, terminal } = props();
    closeOverlay(overlay);
    if (row) askMove(terminal, row.tab);
  }

  draw() {
    const t = theme(), rows = this.rows();
    this.at = Math.max(0, Math.min(this.at, rows.length - 1));
    return v_flex().id("move-menu").track_focus(this.handle).w_full().h_full().min_h(0).overflow_y_scrollbar().p(5).bg(t.popover).text_size(TEXT.body)
      .on_key_down((e, cx) => {
        if (e.key === "down" && rows.length) this.at = (this.at + 1) % rows.length;
        else if (e.key === "up" && rows.length) this.at = (this.at + rows.length - 1) % rows.length;
        else if (e.key === "enter") this.choose(rows[this.at]);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .child(div().px(8).child(heading(MOVE_MENU.title)))
      .children(rows.map((row, i) => menuRow(`move-${i}`, row.label, { icon: null, onClick: () => this.choose(row) }).when(i === this.at, (el) => el.bg(t.selected))));
  }
}
