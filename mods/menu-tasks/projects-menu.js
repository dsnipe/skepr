// "Add to a project" and "Move to a project" of a space's menu (SF-248): the projects it can go to, a popup beside the menu's row
// ({ view: "projects", space, to: [{ title, colour }] }). The change itself is the Projects sidebar's (views/project-menu.js):
// a popup's work ends when it closes, so the job is left for the panel that stays.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { closeOverlay, props, run, setShared, shared, theme } from "herdr";
import { TEXT, menuRow } from "./ui.js";

export function askSidebar(action, project, args) {
  setShared("projects-sidebar.menu", [...(shared("projects-sidebar.menu") ?? []), { action, ...(project ? { project } : {}), args, at: Date.now() }]);
  run("projects-sidebar.menu");
}

const NEW = { label: "New project…", new: true };

export class ProjectsMenu {
  init(_given, cx) {
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  rows() {
    return [...(props()?.to ?? []).map((p) => ({ label: p.title, colour: p.colour })), NEW];
  }

  choose(row) {
    const { overlay, space } = props();
    closeOverlay(overlay);
    if (!row) return;
    if (row.new) askSidebar("newwith", null, { id: space });
    else askSidebar("join", row.label, { id: space });
  }

  draw() {
    const t = theme(), rows = this.rows();
    this.at = Math.max(0, Math.min(this.at, rows.length - 1));
    return v_flex().id("projects-menu").track_focus(this.handle).w_full().h_full().min_h(0).overflow_y_scrollbar().p(5).bg(t.popover).text_size(TEXT.body)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % rows.length;
        else if (e.key === "up") this.at = (this.at + rows.length - 1) % rows.length;
        else if (e.key === "enter") this.choose(rows[this.at]);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .children(rows.map((row, i) => v_flex()
        .when(Boolean(row.new) && i > 0, (el) => el.child(div().mx(8).my(4).h(1).bg(t.border)))
        .child(menuRow(`to-${i}`, row.label, { swatch: row.colour ?? null, onClick: () => this.choose(row) }).when(i === this.at, (el) => el.bg(t.selected)))));
  }
}
