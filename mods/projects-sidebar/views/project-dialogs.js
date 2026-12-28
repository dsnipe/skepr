// The dialogs of the project menu (docs/projects/sidebar-contract.md sections 11 and 12): Rename, Add space, Remove space, New project, and the plan
// card they lead to. Each is this mod opened again with props { view, … } (main.js). They only choose names: nothing here runs hp or writes a
// file. The plan card (views/project-menu.js) shows hp's own plan, and only its button changes a project (Q-41, Q-42).
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { agents, appHome, checking, closeOverlay, openOverlay, panes, props, readTextFile, run, setShared, shared, spaces, terminals, theme } from "herdr";
import { MOD } from "../project-menu.js";
import { checkName, checkNew, filterChoices, leadChoices, spaceChoices } from "../project-pick.js";
import { Icon, TEXT } from "./ui.js";

const close = () => closeOverlay(props().overlay);

// ── Openers: what the menu, the icon and the dialogs call ────────────────────────────────────────────────────────────────────────────────

const dialog = (width, height, view, more = {}) => openOverlay({ mod: MOD, kind: "dialog", modal: true, width, height, ...more, props: view });
export const openRename = (title) => dialog(380, 190, { view: "project-rename", project: title });
export const openPick = (mode, { project, title, machine }) => dialog(420, 420, { view: "project-pick", mode, project, title, machine: machine ?? null });
// now: { bound, session }, who leads as the sidebar knows it (leadChoices)
export const openLeadPick = ({ project, title, machine, now }) => dialog(460, 460, { view: "project-lead", project, title, machine: machine ?? null, ...(now ? { now } : {}) });
export const openNewProject = (machine) => dialog(460, 480, { view: "project-new", machine: machine ?? null });
// New space: the New space dialog (mods/newspace) asks where, then makes the space. The tab bar (tabs-tasks)
// opens it: it knows how tall to make it. `machine` null: this computer.
export function newSpace(machine) {
  setShared("newspace.on", { machine: machine ?? null, at: Date.now() });
  run("tabs-tasks.newspace-on");
}
// The plan card of a change: action, and for a change that names things the project and args that hpWrite takes. The overlay is as tall as the
// card may get; the card draws its own frame in it, as tall as what it says (SB-74).
export function openPlan(action, { changed = false, project, args } = {}) {
  dialog(520, action === "delete" ? 500 : 380, { view: "project-plan", action, changed, ...(project === undefined ? {} : { project }), ...(args === undefined ? {} : { args }) }, { frame: "none" });
}

// danger: the red button of a change that removes something (Delete project, U5): the theme's own "blocked" colour, white text.
export const button = (id, label, t, primary, onClick, danger = false) =>
  h_flex()
    .id(id)
    .h(32)
    .px(14)
    .items_center()
    .rounded(8)
    .border_1()
    .border_color(danger ? (t.blocked ?? t.ansi1) : primary ? t.solid : t.input)
    .bg(danger ? (t.blocked ?? t.ansi1) : primary ? t.solid : t.raised)
    .text_color(danger ? "#ffffff" : primary ? t.solid_foreground : t.foreground)
    .cursor_pointer()
    .hover((s) => s.opacity(0.88))
    .on_click(onClick)
    .child(label);

// ── The shared frame: a title, a body, a row of buttons; Esc closes ──────────────────────────────────────────────────────────────────────

class Dialog {
  init(_given, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.error = "";
    this.cx = cx;
  }

  // A text input that keeps the keyboard: asked for again after a moment, because the menu that opened the dialog is still closing.
  field(placeholder, value, onSubmit, cx) {
    const input = InputState.new({ placeholder, value });
    input.on("submit", (_e, cx) => {
      onSubmit(cx);
      cx.notify();
    });
    input.on("change", (_e, cx) => {
      this.changed(cx);
      if (this.error) this.error = "";
      cx.notify();
    });
    const focus = () => {
      input.focus();
      if (value) input.set_selected_range({ start: 0, end: value.length });
    };
    focus();
    cx.timer.after(120, focus);
    cx.timer.after(300, focus);
    return input;
  }

  changed() {}

  // Keys of the frame; return true when the key was used.
  key(e) {
    if (e.key !== "escape") return false;
    close();
    return true;
  }

  draw(t, title, body, buttons) {
    return v_flex()
      .id("project-dialog")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (!this.key(e, cx)) return;
        cx.stop_propagation();
        cx.notify();
      })
      .size_full()
      .min_h(0)
      .p(18)
      .gap(10)
      .bg(t.popover)
      .text_size(TEXT.body)
      .text_color(t.foreground)
      .child(div().flex_none().text_size(15).font_semibold().child(title))
      .children(body)
      .child(h_flex().flex_none().gap(8).justify_end().children(buttons));
  }

  // The text field's frame, as Herdr's own prompt draws it.
  frame(t, input) {
    return Input.new(input).h(36).flex_none().px(10).rounded(9).border_1().border_color(t.input).bg(t.background).text_size(12.8).text_color(t.foreground);
  }

  problem(t) {
    return this.error ? [div().id("dialog-error").flex_none().text_color(t.blocked ?? t.ansi1).child(this.error)] : [];
  }

  buttons(t, label, onGo) {
    return [button("card-close", "Cancel", t, false, close), button("dialog-go", label, t, true, () => onGo(this.cx))];
  }
}

// ── Rename ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export class RenameDialog extends Dialog {
  init(given, cx) {
    super.init(given, cx);
    this.input = this.field("Project name", props().project ?? "", (cx) => this.go(cx), cx);
  }

  go(cx) {
    const { name, problem } = checkName(this.input.value(), props().project);
    this.error = problem ?? "";
    if (problem) return cx?.notify();
    close();
    openPlan("rename", { project: props().project, args: { title: name } });
  }

  render() {
    const t = theme();
    const body = [div().flex_none().text_size(TEXT.label).text_color(t.dim).child("New name"), this.frame(t, this.input), ...this.problem(t), div().flex_1()];
    return this.draw(t, `Rename ${props().project}`, body, this.buttons(t, "Continue", (cx) => this.go(cx)));
  }
}

// ── The pickers: a list of spaces by name ────────────────────────────────────────────────────────────────────────────────────────────

// What a picker offers now: reads projects.json (every failure is "could not be read") and the window's spaces.
function readText() {
  return readTextFile(`${appHome().replace(/\/[^/]+\/?$/, "")}/herdr-projects/projects.json`).catch(() => "");
}

class Picker extends Dialog {
  // mode: "new" | "add" | "remove"; project: its slug, for add and remove.
  load(mode, cx) {
    this.mode = mode;
    this.text = undefined; // not read yet
    this.at = 0;
    if (checking()) return;
    cx.spawn(async (cx) => {
      this.text = await readText();
      cx.notify();
    });
  }

  choices() {
    const { project, machine } = props();
    return spaceChoices({ mode: this.mode, project, spaces: spaces(), projectsText: this.text, machine });
  }

  // One row of a list: its name, then why it moves or cannot be taken. lit: the row the keys are on; on: a space already chosen.
  row(t, id, r, { lit = false, on = false, onClick }) {
    return h_flex()
      .id(id)
      .h(30)
      .flex_none()
      .px(8)
      .gap(8)
      .items_center()
      .rounded(6)
      .text_color(r.pickable ? t.foreground : t.dim)
      .when(lit || on, (el) => el.bg(t.selected))
      .when(r.pickable, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(onClick))
      .when(on, (el) => el.child(Icon("check", 13)))
      .child(div().flex_1().min_w(0).truncate().child(r.closed ? `${r.name} (closed)` : r.label ?? r.name))
      .when(Boolean(r.note), (el) => el.child(div().flex_none().text_size(TEXT.caption).text_color(t.dim).child(r.note)));
  }

  list(t, rows, empty) {
    const shown = this.text === undefined ? [div().flex_none().text_color(t.dim).child("Reading…")] : rows;
    return v_flex()
      .id("picker-list")
      .flex_1()
      .min_h(0)
      .gap(2)
      .overflow_y_scrollbar()
      .children(shown.length ? shown : [div().flex_none().text_color(t.dim).child(empty)]);
  }
}

export class PickDialog extends Picker {
  init(given, cx) {
    super.init(given, cx);
    this.filter = this.field("Filter spaces", "", () => this.take(this.lit()), cx);
    this.load(props().mode, cx);
  }

  changed() {
    this.at = 0;
  }

  // The rows the filter leaves, and which of them the keys can stop at.
  rows() {
    const { rows, empty } = this.choices();
    const shown = filterChoices(rows, this.filter.value());
    return { shown, empty: rows.length ? "No space matches" : empty ?? "Nothing to choose", pickable: shown.filter((r) => r.pickable) };
  }

  lit() {
    const { pickable } = this.rows();
    return pickable[Math.min(this.at, pickable.length - 1)];
  }

  take(row) {
    if (!row?.pickable) return;
    const { mode, title } = props();
    close();
    openPlan(mode, { project: title, args: { space: row.name } });
  }

  key(e) {
    const { pickable } = this.rows();
    if (e.key === "down" && pickable.length) this.at = (this.at + 1) % pickable.length;
    else if (e.key === "up" && pickable.length) this.at = (this.at + pickable.length - 1) % pickable.length;
    else return super.key(e);
    return true;
  }

  render() {
    const t = theme();
    const { mode, title } = props();
    const { shown, empty } = this.rows();
    const lit = this.lit();
    const rows = shown.map((r) => this.row(t, `pick-${r.id}`, r, { lit: r.id === lit?.id, onClick: () => this.take(r) }));
    const head = mode === "add" ? `Add a space to ${title}` : `Remove a space from ${title}`;
    return this.draw(t, head, [this.frame(t, this.filter), this.list(t, rows, empty)], [button("card-close", "Cancel", t, false, close)]);
  }
}

// ── Make lead… ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

// The project's spaces, each Assistant followed by its named tabs (docs/projects/sidebar-contract.md section 15); a click goes to the plan card with the
// names of the choice and who led before. It offers what `hp project lead` takes and says why a row cannot be taken.
export class LeadDialog extends Picker {
  init(given, cx) {
    super.init(given, cx);
    this.filter = this.field("Filter", "", () => this.take(this.lit()), cx);
    this.load("lead", cx);
  }

  changed() {
    this.at = 0;
  }

  choices() {
    const { project, machine, now } = props();
    const data = { agents: agents(), terminals: terminals(), panes: panes(), slots: shared("coordinator.slots") };
    return leadChoices({ project, spaces: spaces(), projectsText: this.text, machine, data, topics: shared("tabbar.topics") !== false, ...now });
  }

  rows() {
    const { rows, empty, current } = this.choices();
    const shown = filterChoices(rows, this.filter.value());
    return { shown, current, empty: rows.length ? "No space matches" : empty ?? "Nothing to choose", pickable: shown.filter((r) => r.pickable) };
  }

  lit() {
    const { pickable } = this.rows();
    return pickable[Math.min(this.at, pickable.length - 1)];
  }

  take(row) {
    if (!row?.pickable) return;
    const { title } = props();
    const args = row.kind === "none" ? { kind: "none" } : row.kind === "session" ? { kind: "session", terminal: row.terminal, space: row.space, tab: row.tab } : row.kind === "tab" ? { kind: "tab", space: row.space, tab: row.tab } : { kind: "space", space: row.space };
    close();
    openPlan("lead", { project: title, args });
  }

  key(e) {
    const { pickable } = this.rows();
    if (e.key === "down" && pickable.length) this.at = (this.at + 1) % pickable.length;
    else if (e.key === "up" && pickable.length) this.at = (this.at + pickable.length - 1) % pickable.length;
    else return super.key(e);
    return true;
  }

  render() {
    const t = theme();
    const { shown, empty } = this.rows();
    const lit = this.lit();
    const rows = shown.map((r) => this.row(t, `lead-${r.id}`, r, { lit: r.id === lit?.id, onClick: () => this.take(r) }));
    const { title, now } = props();
    const lost = now?.bound && !now.session ? [div().id("lead-lost").flex_none().text_size(TEXT.label).text_color(t.dim).child("The lead's session is closed, so the project has no lead. Choose who leads now.")] : [];
    return this.draw(t, `Make a lead for ${title}`, [...lost, this.frame(t, this.filter), this.list(t, rows, empty)], [button("card-close", "Cancel", t, false, close)]);
  }
}

// ── New project ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export class NewProjectDialog extends Picker {
  init(given, cx) {
    super.init(given, cx);
    this.chosen = new Set();
    this.input = this.field("Project name", "", (cx) => this.go(cx), cx);
    this.load("new", cx);
  }

  go(cx) {
    const names = this.choices().rows.filter((r) => this.chosen.has(r.id) && r.pickable).map((r) => r.name);
    const { name, problem } = checkNew(this.input.value(), names);
    this.error = problem ?? "";
    if (problem) return cx?.notify();
    close();
    openPlan("new", { project: name, args: { spaces: names } });
  }

  render() {
    const t = theme();
    const { rows, empty } = this.choices();
    const list = this.list(
      t,
      rows.map((r) =>
        this.row(t, `new-space-${r.id}`, r, {
          on: this.chosen.has(r.id),
          onClick: (_e, cx) => {
            if (!this.chosen.delete(r.id)) this.chosen.add(r.id);
            this.error = "";
            cx.notify();
          },
        }),
      ),
      empty,
    );
    const body = [
      div().flex_none().text_size(TEXT.label).text_color(t.dim).child("Name"),
      this.frame(t, this.input),
      div().flex_none().text_size(TEXT.label).text_color(t.dim).child(`Spaces (${this.chosen.size} chosen)`),
      list,
      ...this.problem(t),
      div().flex_none().text_size(TEXT.caption).text_color(t.dim).child("The new project has no lead. A lead can be named later."),
    ];
    return this.draw(t, "New project", body, this.buttons(t, "Continue", (cx) => this.go(cx)));
  }
}
