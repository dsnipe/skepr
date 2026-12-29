// The new-task form (SF-67), opened by Tasks and the Plan (lib/new-task-open.js) as a dialog. Title, an optional brief
// (empty: the title is the brief), where (project and folder, from the lists herdr-task keeps on every machine),
// priority, after, goal and when: Next (herdr-task add --queue) or For later (without). One switch
// sends it to the folder's Assistant instead, as the person, to write the brief and add it. Adding runs herdr-task on
// the folder's machine; a refusal shows here, keeping what was typed. The rules are lib/task-new.js's, the web's too.
// Enter in the title and Cmd/Ctrl+Enter in the brief add; Esc cancels.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { machines, exec, appHome, theme, props, closeOverlay, shared, setShared, settings } from "herdr";
import { spaces, terminals } from "./live.js";
import { on as addonOn } from "./addons.js";
import { sendAsPerson } from "./core/person.js";
import { assistantOf } from "./core/spaces.js";
import { detach, settle } from "./core/pending.js";
import { addArgs, addedAnyway, assistantMessage, choices, chosen, folderKey, goalNames, openTasks, preset, PRIORITIES, spaceFor, splitAfter, whenWords } from "./task-new.js";
import { go } from "./repeat.js";
import { button, segmented, toggleSwitch, TEXT, H, RADIUS, red } from "./ui.js";
import { errorText } from "./host-full.js";
import { guardStart } from "./host-full-view.js";

const CLI = () => `${appHome()}/mods/tasks/bin/herdr-task`;
const PRIORITY_WORDS = [["", "None"], ["low", "Low"], ["medium", "Medium"], ["high", "High"], ["urgent", "Urgent"]];
const WHEN = [[false, "Next"], [true, "For later"]];
const ROWS = 8; // a list in the form shows this many, then scrolls

// herdr-task, here or (--on) on a machine, its JSON answer; rejects with its own words.
async function cli(machine, args) {
  const r = await settle((a) => exec(CLI(), a), await exec(CLI(), detach([...(machine ? ["--on", machine] : []), ...args])));
  let out = null;
  try { out = JSON.parse(r.stdout || "null"); } catch {}
  if (r.code !== 0 || !out || out.error) throw new Error(out?.error || r.stderr?.trim().split("\n").pop() || "herdr-task failed");
  return out;
}

export default class NewTask extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.later = Boolean(p.later);
    this.priority = "";
    this.after = [];        // the ids picked from the list; typed ones are in the box
    this.ask = false;       // the Assistant writes the brief
    this.open = null;       // the list unfolded: "project", "folder" or "after"
    this.pick = null;       // { key, folder } once the person picked, else the preset
    this.gone = new Set();  // spaces' folders that are no more (folderKey)
    this.byMachine = new Map(); // "" or a machine's name -> its lists
    this.reading = true;
    this.readError = "";
    this.error = "";
    this.busy = false;
    this.done = null;       // "sent", or the ref of a task added though it couldn't be queued
    this.projectsText = "";
    this.text = { title: "", brief: "", after: "", goal: "" };
    this.boxes = {
      title: InputState.new({ placeholder: "What should be done" }),
      brief: TextareaState.new({ placeholder: "Brief (optional): what the worker needs to know" }),
      after: InputState.new({ placeholder: "or type an id, like WEB-2" }),
      goal: InputState.new({ placeholder: "A short name (optional)" }),
    };
    this.boxes.brief.set_auto_grow(3, 10);
    this.focus = null;
    for (const [k, box] of Object.entries(this.boxes)) {
      box.on("change", (_e, cx) => { this.text[k] = String(box.value() ?? ""); this.error = ""; cx.notify(); });
      box.on("focus", (_e, cx) => { this.focus = k; cx.notify(); });
      box.on("blur", (_e, cx) => { if (this.focus === k) this.focus = null; cx.notify(); });
    }
    this.boxes.title.on("submit", (_e, cx) => this.submit(cx));
    this.boxes.brief.on("submit", (e, cx) => { if (e?.secondary) this.submit(cx); });
    this.boxes.title.focus();
    cx.timer.after(300, () => this.boxes.title.focus());
    this.handle = cx.focus_handle();
    go(cx, async (cx) => this.load(cx));
  }

  // The folders and their open tasks: this computer's lists, then each machine's as it answers.
  load(cx) {
    const names = machines().filter((m) => m.name && m.layout !== "unavailable").map((m) => m.name);
    cx.spawn(async (cx) => {
      let text = "";
      try { text = (await exec("sh", ["-c", 'cat "$1" 2>/dev/null || true', "sh", `${appHome().replace(/\/[^/]+\/?$/, "")}/herdr-projects/projects.json`])).stdout; } catch {}
      this.projectsText = text;
      cx.notify();
    });
    const read = async (machine) => {
      try {
        const groups = await cli(machine, ["list", "--all", "--json"]);
        this.byMachine.set(machine ?? "", groups.map((g) => ({ ...g, machine })));
      } catch (e) {
        if (!machine) this.readError = errorText(e);
      }
      if (!machine) this.reading = false;
      cx.notify();
    };
    // the spaces whose folder is no more (renamed since): the form offers their tasks' folder instead (SF-284)
    for (const m of [null, ...names]) cx.spawn(async (cx) => {
      const folders = spaces().filter((s) => (s.machine ?? null) === m && s.folder).map((s) => s.folder);
      if (!folders.length) return;
      try {
        const r = await exec("sh", ["-c", 'for d in "$@"; do [ -d "$d" ] || printf "%s\\n" "$d"; done', "sh", ...folders], m ? { on: m } : undefined);
        for (const folder of (r.stdout ?? "").split("\n").filter(Boolean)) this.gone.add(folderKey({ machine: m, folder }));
        cx.notify();
      } catch {}
    });
    for (const m of names) cx.spawn(async () => read(m));
    return read(null);
  }

  lists() {
    return [...this.byMachine.values()].flat();
  }

  // The space in front, as { machine, folder }, or null.
  here() {
    const s = spaces().find((x) => x.active);
    return s ? { id: s.id, machine: s.machine ?? null, folder: s.folder } : null;
  }

  // The projects and the folder picked: { projects, project, folder } (the last two null with no folder yet).
  where() {
    const p = props()?.preset ?? {};
    const here = this.here();
    // the space in front, or the folder asked for, is offered even with no list yet
    const extra = p.folder ? { machine: p.machine ?? null, folder: p.folder } : here;
    const projects = choices(this.lists(), { spaces: spaces(), text: this.projectsText, addon: addonOn("projects"), dark: settings()?.dark !== false, extra, asked: p.key, gone: this.gone });
    const pick = chosen(projects, this.pick) ? this.pick : preset(projects, p, here);
    return { projects, project: projects.find((c) => c.key === pick?.key) ?? null, folder: chosen(projects, pick) };
  }

  afterList() {
    return [...new Set([...this.after, ...splitAfter(this.text.after)])];
  }

  // The folder's Assistant, or null: its live coordinator's terminal.
  assistant(folder) {
    const s = folder && spaceFor(spaces(), folder);
    return s ? assistantOf(s, terminals()) : null;
  }

  fields(folder) {
    return { folder: folder.folder, space: folder.space, title: this.text.title, brief: this.text.brief, priority: this.priority,
      after: this.afterList(), goal: this.text.goal, later: this.later };
  }

  submit(cx) {
    if (this.busy || this.done) return;
    const { folder } = this.where();
    const title = this.text.title.trim();
    if (!title) { this.error = "Give it a title."; this.boxes.title.focus(); cx.notify(); return; }
    if (!folder) { this.error = this.reading ? "Still reading the task lists." : "Choose a project to add it to."; cx.notify(); return; }
    const k = this.ask ? this.assistant(folder) : null;
    if (this.ask && !k) { this.error = "No Assistant is running in that folder's space."; cx.notify(); return; }
    const fields = this.fields(folder);
    this.busy = true;
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (k) {
          const sent = await sendAsPerson({ hc: (args) => exec("hc", args), exec }, k.address, assistantMessage(fields));
          if (sent.code !== 0) throw new Error("It didn't go through: open the Assistant's chat.");
          exec("hc", ["label", k.address, `herdr.said=${Date.now()}`]).catch(() => {});
          this.done = "sent";
        } else {
          const out = await cli(folder.machine, addArgs(fields));
          this.added(folder, out.ref, fields.later);
          this.close_();
        }
      } catch (e) {
        const why = errorText(e);
        const ref = addedAnyway(why);
        if (ref) { this.done = ref; this.added(folder, ref, fields.later); }
        this.error = why;
      }
      this.busy = false;
      cx.notify();
    });
  }

  added(folder, ref, later) {
    setShared("tasks.added", { machine: folder.machine ?? null, folder: folder.folder, ref: ref ?? null, later, at: Date.now() });
  }

  close_() {
    closeOverlay(props().overlay);
  }

  label(text, t) {
    return div().w(72).flex_none().h(H.sm).flex().items_center().text_size(TEXT.label).text_color(t.dim).child(text);
  }

  row(name, t, ...children) {
    return h_flex().flex_none().gap(8).items_start().child(this.label(name, t)).child(v_flex().flex_1().min_w(0).gap(4).children(children));
  }

  field(box, t, make = Input) {
    const focused = this.focus === box;
    return make.new(this.boxes[box]).w_full().px(10).rounded(RADIUS.control).border_1().border_color(focused ? t.accent : t.input)
      .bg(t.background).text_size(TEXT.body).text_color(t.foreground);
  }

  // A button that unfolds a list under it: the project, the folder, the open tasks.
  opener(id, text, t, colour = null) {
    return h_flex().id(`new-${id}`).h(H.sm).max_w(380).flex_none().pl(8).pr(6).gap(6).items_center().rounded(RADIUS.control)
      .border_1().border_color(t.input).bg(t.background).cursor_pointer().text_size(TEXT.label).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.open = this.open === id ? null : id; cx.notify(); })
      .when(Boolean(colour), (el) => el.child(div().size(9).flex_none().rounded(2).bg(colour)))
      .child(div().min_w(0).truncate().child(text))
      .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none().text_color(t.dim));
  }

  options(id, items, t) {
    return v_flex().id(`new-${id}-list`).flex_none().p(4).gap(1).rounded(RADIUS.card).border_1().border_color(t.border).bg(t.popover)
      .max_h(ROWS * 28 + 8).overflow_y_scrollbar()
      .children(items.map((x) => h_flex().id(`new-${id}-${x.key}`).h(28).flex_none().px(8).gap(8).items_center().rounded(RADIUS.control).cursor_pointer()
        .hover((s) => s.bg(t.hover)).when(x.on, (el) => el.bg(t.selected))
        .on_click((_e, cx) => { x.pick(); cx.notify(); })
        .when(Boolean(x.colour), (el) => el.child(div().size(9).flex_none().rounded(2).bg(x.colour)))
        .child(div().flex_1().min_w(0).truncate().child(x.label))
        .when(Boolean(x.hint), (el) => el.child(div().flex_none().text_size(TEXT.label).text_color(t.dim).child(x.hint)))));
  }

  projectList(t, projects, at) {
    return this.options("project", projects.map((c) => ({ key: c.key, label: c.label, colour: c.colour, on: c.key === at,
      pick: () => { this.pick = { key: c.key, folder: c.folders[0].key }; this.after = []; this.open = null; } })), t);
  }

  where_(t, { projects, project, folder }) {
    const note = (text) => div().h(H.sm).flex().items_center().text_size(TEXT.label).text_color(t.dim).child(text);
    if (!folder) {
      if (this.reading || !projects.length) return this.row("Where", t, note(this.reading ? "Reading the task lists…" : this.readError || "No folder with a task list yet."));
      // the project asked for has no folder read: never another project's, the person picks
      const parts = [h_flex().child(this.opener("project", "Choose a project", t)), note("That project's folders aren't read yet (its machine may be off).")];
      if (this.open === "project") parts.push(this.projectList(t, projects, null));
      return this.row("Where", t, ...parts);
    }
    const many = project.folders.length > 1;
    const machine = (f) => (f.machine ? `on ${f.machine}` : "");
    const parts = [h_flex().gap(8).flex_wrap().child(this.opener("project", project.label, t, project.colour))
      .when(many, (el) => el.child(this.opener("folder", [folder.name, machine(folder)].filter(Boolean).join(" "), t))),
      div().text_size(TEXT.label).text_color(t.dim).truncate().child([folder.folder, machine(folder)].filter(Boolean).join(" "))];
    if (this.open === "project") parts.push(this.projectList(t, projects, project.key));
    if (this.open === "folder") parts.push(this.options("folder", project.folders.map((f) => ({ key: f.key, label: f.folder, hint: machine(f), on: f.key === folder.key,
      pick: () => { this.pick = { key: project.key, folder: f.key }; this.after = []; this.open = null; } })), t));
    return this.row("Where", t, ...parts);
  }

  afterRow(t, folder) {
    const open = openTasks(folder?.list);
    const picked = h_flex().gap(4).flex_wrap().items_center()
      .children(this.after.map((ref) => h_flex().id(`new-after-chip-${ref}`).h(H.sm).flex_none().pl(8).pr(4).gap(4).items_center().rounded(RADIUS.control)
        .bg(t.selected).text_size(TEXT.label).cursor_pointer().on_click((_e, cx) => { this.after = this.after.filter((x) => x !== ref); cx.notify(); })
        .child(ref).child(svg("mods/workspace-chrome/x.svg").size(12).flex_none().text_color(t.dim))))
      .when(open.length > 0, (el) => el.child(this.opener("after", "Pick a task", t)))
      .child(div().flex_1().min_w(140).child(this.field("after", t).h(H.sm)));
    const parts = [picked];
    if (this.open === "after") parts.push(this.options("after", open.map((x) => ({ key: x.ref, label: x.title, hint: x.ref, on: this.after.includes(x.ref),
      pick: () => { this.after = this.after.includes(x.ref) ? this.after.filter((y) => y !== x.ref) : [...this.after, x.ref]; } })), t));
    return this.row("After", t, ...parts);
  }

  check(t, folder) {
    const none = folder && !this.assistant(folder);
    return h_flex().flex_none().gap(8).items_center()
      .child(toggleSwitch("new-ask", this.ask, (on) => { this.ask = on; this.error = ""; }, { disabled: Boolean(none) && !this.ask }))
      .child(div().min_w(0).text_color(none ? t.dim : t.foreground).child("Ask the Assistant to write the brief"))
      .when(Boolean(none), (el) => el.child(div().text_size(TEXT.label).text_color(t.dim).child("No Assistant there")));
  }

  render() {
    const t = theme();
    const where = this.where();
    const folder = where.folder;
    const goals = goalNames(folder?.list);
    const will = !this.later && !this.ask && folder ? whenWords(this.lists(), folder.list, { after: this.afterList(), priority: this.priority }) : "";
    const body = v_flex().id("new-task-body").flex_1().min_h(0).overflow_y_scrollbar().px(18).py(12).gap(12)
      .child(this.field("title", t).h(H.lg))
      .child(this.field("brief", t, Textarea).py(8).line_height("19px"))
      .child(this.where_(t, where))
      .child(this.row("Priority", t, segmented("new-priority", PRIORITY_WORDS, this.priority, (v) => { this.priority = v; })))
      .child(this.afterRow(t, folder))
      .child(this.row("Goal", t, this.field("goal", t).h(H.sm),
        h_flex().gap(4).flex_wrap().children(goals.slice(0, 6).map((g) => button(`new-goal-${g}`, g, { size: "sm", kind: "plain",
          onClick: () => { this.text.goal = g; this.boxes.goal.set_value(g); } })))))
      .child(this.row("When", t, segmented("new-when", WHEN, this.later, (v) => { this.later = v; }),
        div().h(16).text_size(TEXT.label).text_color(t.dim).child(will)))
      .child(this.check(t, folder))
      .when(Boolean(this.error), (el) => el.child(div().flex_none().text_size(TEXT.label).text_color(red()).child(this.error)));
    const sent = this.done === "sent";
    const foot = h_flex().flex_none().h(56).px(18).gap(8).items_center().border_t(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.label).text_color(t.dim)
        .child(sent ? "Sent to the Assistant" : this.busy ? (this.ask ? "Sending…" : "Adding…") : ""))
      .child(button("new-cancel", this.done ? "Close" : "Cancel", { kind: "plain", size: "lg", onClick: () => this.close_() }))
      .when(!this.done, (el) => el.child(button("new-add", this.ask ? "Send" : "Add", { kind: "primary", size: "lg", disabled: this.busy,
        onClick: (_e, cx) => this.submit(cx) })));
    return v_flex().id("new-task").track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        cx.stop_propagation();
        if (this.open) { this.open = null; cx.notify(); }
        else this.close_();
      })
      .size_full().min_h(0).bg(t.popover).text_size(TEXT.body).text_color(t.foreground)
      .child(div().flex_none().px(18).pt(16).pb(4).text_size(TEXT.title).font_semibold().child("New task"))
      .child(body)
      .child(foot);
  }
}

guardStart(NewTask);
