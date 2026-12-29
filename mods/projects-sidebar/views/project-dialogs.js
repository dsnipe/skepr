// The dialogs of the project menu (docs/projects/sidebar-contract.md sections 11 and 12): Rename, Add a space, Remove space, New project, and the plan
// card they lead to. Each is this mod opened again with props { view, … } (main.js). They only choose names: nothing here runs hp or writes a
// file. The plan card (views/project-menu.js) shows hp's own plan, and only its button changes a project (Q-41, Q-42).
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { agents, appHome, checking, closeOverlay, home, machines, openOverlay, panes, props, readTextFile, run, setShared, shared, spaces, terminals, theme } from "herdr";
import { MOD } from "../project-menu.js";
import { checkName, checkNew, filterChoices, leadChoices, leadOf, projectNamed, spaceChoices, takenFrom, withAway } from "../project-pick.js";
import { machineStates } from "./machine-states.js";
import { Folder } from "./new-folder.js";
import { request } from "./project-menu.js";
import { Icon, TEXT } from "./ui.js";

const close = () => closeOverlay(props().overlay);

// ── Openers: what the menus and the dialogs call ────────────────────────────────────────────────────────────────────────────────

const dialog = (width, height, view, more = {}) => openOverlay({ mod: MOD, kind: "dialog", modal: true, width, height, ...more, props: view });
export const openRename = (title) => dialog(380, 190, { view: "project-rename", project: title });
export const openPick = (mode, { project, title, machine }) => dialog(420, 420, { view: mode === "add" ? "project-add" : "project-pick", mode, project, title, machine: machine ?? null });
// now: { bound, session }, who leads as the sidebar knows it (leadChoices)
export const openLeadPick = ({ project, title, machine, now }) => dialog(460, 460, { view: "project-lead", project, title, machine: machine ?? null, ...(now ? { now } : {}) });
// preselect: the id of a space that stands ticked (a space's menu, "New project…").
export const openNewProject = (machine, preselect = null) => dialog(460, 520, { view: "project-new", machine: machine ?? null, ...(preselect ? { preselect } : {}) });
// New space: the New space dialog (mods/newspace) asks where, then makes the space. The tab bar (tabs-tasks)
// opens it: it knows how tall to make it. `machine` null: this computer.
export function newSpace(machine) {
  setShared("newspace.on", { machine: machine ?? null, at: Date.now() });
  run("tabs-tasks.newspace-on");
}
// The plan card of a change: action, and for a change that names things the project and args that hpWrite takes. The overlay is as tall as the
// card may get; the card draws its own frame in it, as tall as what it says (SB-74).
export function openPlan(action, { changed = false, project, args } = {}) {
  dialog(520, action === "delete" ? 500 : ["add", "remove", "new"].includes(action) ? 560 : 380, { view: "project-plan", action, changed, ...(project === undefined ? {} : { project }), ...(args === undefined ? {} : { args }) }, { frame: "none" });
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

  // Only the narrow rail asks here (elsewhere the name is written in the heading): a new name applies at once, with Undo.
  go(cx) {
    const { project } = props();
    const { name, problem } = checkName(this.input.value(), project);
    this.error = problem ?? "";
    if (problem) return cx?.notify();
    close();
    request({ action: "rename", project, args: { title: name } });
  }

  render() {
    const t = theme();
    const body = [div().flex_none().text_size(TEXT.label).text_color(t.dim).child("New name"), this.frame(t, this.input), ...this.problem(t), div().flex_1()];
    return this.draw(t, `Rename ${props().project}`, body, this.buttons(t, "Rename", (cx) => this.go(cx)));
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
      .when(Boolean(r.machine), (el) => el.child(div().flex_none().px(6).rounded(5).border_1().border_color(t.border).text_size(TEXT.caption).text_color(t.dim).child(r.machine)))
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

  // Which machines can be asked now, for the dialogs that offer every machine's spaces.
  watchMachines(cx) {
    this.states = {}; // { machine: hc's word }, from `hc machine ls`
    if (checking()) return;
    cx.spawn(async (cx) => {
      this.states = await machineStates();
      cx.notify();
    });
  }

  // { machine: "asleep" } of the machines whose spaces cannot be taken now.
  away() {
    const out = {};
    for (const [name, state] of Object.entries(this.states)) if (state !== "connected") out[name] = state.replace(/_/g, " ");
    for (const m of machines()) if (m.name && !out[m.name] && m.layout === "unavailable") out[m.name] = "asleep";
    return out;
  }

  // projects.json as it is at the press of a button: it may have changed since the dialog opened. A file that was there and cannot be read
  // now leaves lost: the card asks then. Only then `then` runs, and only when the line under the list is still what the person read.
  fresh(then) {
    this.done = true; // a second press before the dialog is gone does nothing
    const was = this.view();
    this.cx.spawn(async (cx) => {
      const text = await readText();
      const lost = text === "" && this.text !== "";
      if (!lost) this.text = text;
      const now = this.view();
      const ticked = (v) => String(v.chosen.map((r) => r.id));
      if (now.taken?.slug !== was.taken?.slug || ticked(now) !== ticked(was) || String(now.from.emptied) !== String(was.from.emptied) || now.lead !== was.lead) {
        this.done = false;
        return cx.notify();
      }
      then(now, lost);
    });
  }

  tick(t, on, pickable) {
    return h_flex()
      .size(16)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(4)
      .border_1()
      .border_color(on ? t.solid : t.input)
      .when(on, (el) => el.bg(t.solid).text_color(t.solid_foreground).child(Icon("check", 11)))
      .when(!pickable, (el) => el.opacity(0.5));
  }

  // One space: a tick box, its name, its machine, and at the right why it moves or cannot be taken, else its folder.
  spaceRow(t, r, on, lit = false) {
    const tag = r.machine ? (r.away ? `${r.machine} · ${r.away}` : r.machine) : null;
    return h_flex()
      .id(`new-space-${r.id}`)
      .h(32)
      .flex_none()
      .px(8)
      .gap(10)
      .items_center()
      .rounded(8)
      .text_color(r.pickable ? t.foreground : t.dim)
      .when(on || lit, (el) => el.bg(t.selected))
      .when(r.pickable, (el) =>
        el
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => {
            if (!this.chosen.delete(r.id)) this.chosen.add(r.id);
            this.error = "";
            cx.notify();
          }),
      )
      .child(this.tick(t, on, r.pickable))
      .child(div().min_w(0).truncate().child(r.name))
      .when(Boolean(tag), (el) => el.child(div().flex_none().px(6).rounded(5).border_1().border_color(t.border).text_size(TEXT.caption).text_color(t.dim).child(tag)))
      .child(div().flex_1())
      .child(div().min_w(0).truncate().text_size(TEXT.label).text_color(t.dim).child(r.ref && r.ref !== r.name ? [r.note, tilde(r.folder, r.machine)].filter(Boolean).join(" · ") : r.note ?? tilde(r.folder, r.machine)));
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
    const { title } = props();
    close();
    request({ action: "remove", project: title, args: { space: row.ref, names: [row.name] }, ifAsked: true });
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
    const { title } = props();
    const { shown, empty } = this.rows();
    const lit = this.lit();
    const rows = shown.map((r) => this.row(t, `pick-${r.id}`, r, { lit: r.id === lit?.id, onClick: () => this.take(r) }));
    const head = `Remove a space from ${title}`;
    return this.draw(t, head, [this.frame(t, this.filter), this.list(t, rows, empty)], [button("card-close", "Cancel", t, false, close)]);
  }
}

// ── Add a space… ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

// The project menu's "Add a space…" (SB-76): tick any of the spaces the project doesn't hold, of any machine. It says here what a
// lead and an emptied project mean; where either is concerned (hp says so) the plan card asks before anything is written.
export class AddDialog extends Picker {
  init(given, cx) {
    super.init(given, cx);
    this.chosen = new Set();
    this.at = 0;
    this.load("add", cx);
    this.watchMachines(cx);
  }

  project() {
    return props().project;
  }

  view() {
    const { machine, project } = props();
    const { rows: all, empty } = this.choices();
    const rows = withAway(all, this.away());
    const chosen = rows.filter((r) => this.chosen.has(r.id) && r.pickable);
    return { rows, empty, taken: null, chosen, from: takenFrom(this.text, chosen.map((r) => r.key), machine, project), lead: Boolean(leadOf(this.text, project)) };
  }

  toggle(row) {
    if (!row?.pickable) return;
    if (!this.chosen.delete(row.id)) this.chosen.add(row.id);
  }

  go() {
    if (this.text === undefined || this.done || !this.view().chosen.length) return;
    this.fresh((now, lost) => {
      if (!now.chosen.length) return void (this.done = false);
      const args = { spaces: now.chosen.map((r) => r.ref), names: now.chosen.map((r) => r.name) };
      this.apply("add", props().title, args, lost || now.lead || now.from.ask); // a lead, of either project: the card asks
    });
  }

  apply(action, project, args, ask) {
    close();
    if (ask) openPlan(action, { project, args });
    else request({ action, project, args, ifAsked: true }); // hp has the last word: the runner shows the card when it says to ask
  }

  key(e, cx) {
    const pickable = this.view().rows.filter((r) => r.pickable);
    if (e.key === "down" && pickable.length) this.at = (this.at + 1) % pickable.length;
    else if (e.key === "up" && pickable.length) this.at = (this.at + pickable.length - 1) % pickable.length;
    else if (e.key === "space") this.toggle(pickable[this.at]);
    else if (e.key === "enter") this.go(cx);
    else return super.key(e);
    return true;
  }

  // What changes, said above the buttons: a lead's messages and news, a project that goes.
  said(chosen, from) {
    const { title } = props();
    const lead = Boolean(leadOf(this.text, this.project()));
    const one = chosen.length < 2;
    return [
      lead ? `${title} has a lead. Between spaces, ${one ? "its Assistant" : "their Assistants"} will write to the lead, and the lead hears the news of ${one ? "its" : "their"} tasks.` : null,
      from.emptied.length ? emptiedSaid(from.emptied) : null,
    ].filter(Boolean);
  }

  render() {
    const t = theme();
    const { title } = props();
    const { rows, empty, chosen, from } = this.view();
    const lit = rows.filter((r) => r.pickable)[this.at];
    const list = this.list(
      t,
      rows.map((r) => this.spaceRow(t, r, this.chosen.has(r.id) && r.pickable, r.id === lit?.id)),
      empty ?? "There are no other spaces",
    );
    const said = this.said(chosen, from);
    const add = button("dialog-go", "Add", t, true, () => this.go());
    if (!chosen.length) add.opacity(0.5).cursor_default();
    const body = [
      list,
      ...(said.length ? [div().flex_none().h(1).bg(t.border), ...said.map((text, i) => div().id(`dialog-said-${i}`).flex_none().text_size(TEXT.label).text_color(t.muted).child(text))] : []),
    ];
    return this.draw(t, `Add to ${title}`, body, [button("card-close", "Cancel", t, false, close), add]);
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

// A folder as the list shows it: "" is the home, and a home path starts with "~". null: the window did not say.
function tilde(folder, machine) {
  if (folder === null) return "";
  if (folder === "") return "~";
  if (machine) return folder.replace(/^\/(home|Users)\/[^/]+(?=\/|$)/, "~");
  let own = null;
  try {
    own = home();
  } catch {
    /* unknown: the path as it is */
  }
  return own && (folder === own || folder.startsWith(`${own}/`)) ? `~${folder.slice(own.length)}` : folder;
}

// What is said before the button when a project loses its last space (PC-36).
const emptiedSaid = (gone) => `${listed(gone)} ${gone.length === 1 ? "has no other space, so it is deleted. Undo brings it back." : "have no other space, so they are deleted. Undo brings them back."}`;

// "Project A", "Project A and Project C"
const listed = (names) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// A name and at least one space, of any machine (docs/projects/sidebar-contract.md section 12). "Create project" writes at once, with Undo on
// its toast: what would happen is said above the button. It goes to the plan card first only when a
// lead is concerned or the window cannot tell (this computer's name unknown, projects.json gone at the press); a project that
// goes with its last space is only said under the list. "Add a folder…" (views/new-folder.js) makes a space for a folder.
const ROW_STEP = 34; // a space's row (32) and the gap under it

export class NewProjectDialog extends Picker {
  init(given, cx) {
    super.init(given, cx);
    this.chosen = new Set(props().preselect ? [props().preselect] : []);
    this.input = this.field("Project name", "", (cx) => this.go(cx), cx);
    this.folder = new Folder(this);
    this.load("new", cx);
    this.watchMachines(cx);
  }

  // What the dialog stands on now: { rows, empty, taken: the project that has the name, chosen: the rows ticked, from: takenFrom() }.
  view() {
    const { machine } = props();
    const { rows: all, empty } = this.choices();
    const taken = projectNamed(this.text, this.input.value(), machine);
    // Under a taken name the dialog offers that project what it does not hold yet.
    const rows = withAway(all, this.away()).filter((r) => !taken || !taken.spaces.has(r.key));
    // A typed folder with a space open on it takes that space; another ready folder gets a space of its own.
    const space = this.folder.openSpace();
    const chosen = rows.filter((r) => (this.chosen.has(r.id) || r.id === space?.id) && r.pickable);
    const made = this.folder.ready() && !space;
    // What was typed and cannot be taken holds "Create project" back, and says why: it is never left out in silence.
    const its = space && withAway(all, this.away()).find((r) => r.id === space.id);
    const held = Boolean(its?.key) && Boolean(taken?.spaces.has(its.key)); // the project with the name has it already
    const stuck = space && !held && !its?.pickable ? { name: space.name, why: its?.away ?? its?.note ?? "" } : null;
    const blocked = this.folder.text !== "" && !made && (!space || Boolean(stuck));
    const from = takenFrom(this.text, chosen.map((r) => r.key), machine, taken?.slug);
    return { rows, empty, taken, chosen, from, made, blocked, stuck, folder: made ? this.folder.key() : "" };
  }

  // The folder field was typed in.
  changed() {
    if (this.folder?.input) this.folder.check(this.cx);
  }

  // With a folder of its own: it is made, then the tab bar makes its space (mods/newspace's way, coordinator.js), and the
  // sidebar writes the project once that space is there.
  // chosen: the other rows. They go by id: the new space may be named like one of them, and only then does it show which
  // words hp needs for each.
  withFolder(action, project, chosen, ask) {
    const args = { spaces: chosen.map((r) => r.ref), ids: chosen.map((r) => r.id) };
    this.cx.spawn(async (cx) => {
      const made = await this.folder.make();
      if (!made) {
        this.done = false;
        return cx.notify();
      }
      close();
      setShared("newspace.createreq", { folder: made.folder, machine: made.machine, icon: null, at: Date.now(), then: { action, project, args, ask } });
    });
  }

  // Writes at once, or through the plan card when a lead is concerned.
  apply(action, project, args, ask) {
    close();
    if (ask) openPlan(action, { project, args });
    else request(action === "new" ? { action, project, args, direct: true } : { action, project, args, ifAsked: true }); // Create: said under the list; Add: hp says whether to ask
  }

  go(cx) {
    if (this.text === undefined || this.done) return;
    const { taken, chosen, made, blocked } = this.view();
    if (blocked) this.folder.check(this.cx); // looked at again: rights, or a machine, may be back
    if (taken || blocked) return; // said under the field already
    const { problem } = checkNew(this.input.value(), [...chosen.map((r) => r.ref), ...(made ? ["its folder"] : [])]);
    this.error = problem ?? "";
    if (problem) return cx?.notify();
    this.fresh((now, lost) => {
      const names = now.chosen.map((r) => r.ref);
      const { name } = checkNew(this.input.value(), now.made ? [...names, "its folder"] : names);
      if (name && now.made) this.withFolder("new", name, now.chosen, lost || now.from.ask);
      else if (name) this.apply("new", name, { spaces: names }, lost || now.from.ask);
      else this.done = false;
    });
  }

  // "Add these spaces to it": the chosen ones go to the project that has the name.
  addTo() {
    const { taken, chosen, made, blocked } = this.view();
    if (!taken || (!chosen.length && !made) || blocked || this.done) return;
    this.fresh((now, lost) => {
      const ask = lost || now.taken?.lead || now.from.ask;
      if (now.taken && now.made) this.withFolder("add", now.taken.title, now.chosen, ask);
      else if (now.taken && now.chosen.length) this.apply("add", now.taken.title, { spaces: now.chosen.map((r) => r.ref), names: now.chosen.map((r) => r.name) }, ask);
      else this.done = false;
    });
  }

  render() {
    const t = theme();
    const { rows, empty, taken, chosen, from, made, blocked, stuck } = this.view();
    const red = t.blocked ?? t.ansi1;
    const count = chosen.length + (made ? 1 : 0);
    // The spaces scroll; the folder's row or field stands under them, always in sight. With no space to tick only the folder is
    // offered. A scrolling box needs a definite height or all the room that is left: as tall as its rows while they fit.
    const fits = rows.length * ROW_STEP <= (this.folder.input ? 100 : 200);
    const list =
      this.text !== undefined && rows.length === 0
        ? null
        : this.list(t, rows.map((r) => this.spaceRow(t, r, chosen.includes(r))), empty).when(fits && this.text !== undefined, (el) => el.flex_none().h(rows.length * ROW_STEP - 2));
    const folder = this.folder.draw(t, (t, input) => this.frame(t, input), stuck);
    const name = this.frame(t, this.input).when(Boolean(taken), (el) => el.border_color(red));
    const clash = taken
      ? [
          h_flex()
            .flex_none()
            .gap(8)
            .items_start()
            .child(div().id("dialog-taken").flex_1().min_w(0).text_color(red).child(`There is already a ${taken.title}.`))
            .when(count > 0, (el) =>
              el.child(
                div()
                  .id("dialog-add-to")
                  .flex_none()
                  .font_semibold()
                  .text_color(t.accent)
                  .cursor_pointer()
                  .on_click(() => this.addTo())
                  .child("Add these spaces to it"),
              ),
            ),
        ]
      : [];
    const gone = from.emptied;
    // The window picks a lead among this computer's spaces only.
    const away = count > 0 && chosen.every((r) => r.machine) && (!made || Boolean(this.folder.machine));
    const said = gone.length
      ? emptiedSaid(gone)
      : away
        ? "No lead, automatic colour. A lead can be picked once it has a space on this computer."
        : "No lead, automatic colour. Change both later in its menu.";
    const body = [
      div().flex_none().text_size(TEXT.label).text_color(t.dim).child("Name"),
      name,
      ...clash,
      ...this.problem(t),
      h_flex()
        .flex_none()
        .mt(6)
        .justify_between()
        .text_size(TEXT.label)
        .text_color(t.dim)
        .child("What belongs in it")
        .child(count ? `${count} chosen` : "none chosen"),
      ...(list ? [list] : []),
      ...folder,
      ...(list && !fits ? [] : [div().flex_1()]),
      div().flex_none().h(1).bg(t.border),
      div().id("dialog-said").flex_none().text_size(TEXT.label).text_color(gone.length ? t.foreground : t.dim).child(said),
    ];
    const create = button("dialog-go", "Create project", t, true, () => this.go(this.cx));
    if (taken || blocked || !count) create.opacity(0.5).cursor_default();
    return this.draw(t, "New project", body, [button("card-close", "Cancel", t, false, close), create]);
  }
}
