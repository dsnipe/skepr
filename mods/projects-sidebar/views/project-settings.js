// Project settings (SF-251, docs/projects/sidebar-contract.md section 11a): everything of one project on one page: its name, colour,
// spaces, lead, the news to the lead, and Delete project…. Every edit is written at once by `hp project` (through the sidebar that stays,
// Q-42), with Undo on its toast; where a lead or a last space is concerned the plan card asks first, as from the menu. The page reads
// projects.json again while it is open, so it shows what is written, and closes when the project is gone.
// Roles (HP-123) will stand under Lead; nothing is drawn for them yet.
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { agents, checking, closeOverlay, panes, props, readTextFile, shared, spaces, terminals, theme, settings } from "herdr";
import { NEWS_OFF, NEWS_ON, colourItems, projectStatus, takenName, titlesOf } from "../project-menu.js";
import { COLOURS, pickedColour } from "../project-colour.js";
import { checkName, leadEntry, leadNow, spaceChoices } from "../project-pick.js";
import { dirs } from "../dirs.js";
import { parseLead, leadKey, readRoot } from "../lead-icons.js";
import { toggleSwitch, toast } from "../ui.js";
import { Icon, TEXT } from "./ui.js";
import { button, openAdd, openLeadPick, openPlan, readText, tilde } from "./project-dialogs.js";
import { REFUSED, request } from "./project-menu.js";

const READ_MS = 300;
const close = () => closeOverlay(props().overlay);

// Who leads, as the field says it, from the file: "shop-site's Assistant", "tab Main in shop-site", or null.
export function leadWords(projectsText, project, list, machine) {
  try {
    const root = readRoot(projectsText);
    const lead = parseLead(root.projects[project].lead, root.machine, machine);
    if (!lead) return null;
    const name = list.find((s) => leadKey(s.id, machine) === lead.space)?.name ?? root.names?.[lead.space] ?? lead.space.slice(lead.space.indexOf("/") + 1);
    return lead.tab === null ? `${name}'s Assistant` : `tab ${lead.tab} in ${name}`;
  } catch {
    return null;
  }
}

export class ProjectSettings {
  init(_given, cx) {
    this.cx = cx;
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.text = undefined; // projects.json: not read yet
    this.error = "";
    this.renamed = null; // { from, to }: a name sent to hp that the file does not show yet
    this.shut = false;
    this.kept = null; // .leads.json: which session each lead is
    this.leadSaid = undefined; // what leadNow() last said, to draw again when a lead's session is closed or picked
    this.input = InputState.new({ placeholder: "Project name", value: props().title ?? "" });
    this.shown = props().title ?? ""; // the name the field was last set to
    this.input.on("submit", (_e, cx) => {
      this.rename();
      cx.notify();
    });
    this.input.on("focus", () => { this.typing = true; });
    this.input.on("blur", (_e, cx) => {
      this.typing = false;
      if (!this.shut) this.rename();
      cx.notify();
    });
    this.input.on("change", (_e, cx) => {
      this.error = "";
      cx.notify();
    });
    if (checking()) return;
    cx.spawn(async (cx) => {
      while (!this.shut) {
        await this.read(cx);
        await cx.sleep(READ_MS);
      }
    });
  }

  async read(cx) {
    const [text, kept] = await Promise.all([readText(), readTextFile(`${dirs().tasks}/.leads.json`).catch(() => null)]);
    const refused = shared(REFUSED);
    this.kept = kept;
    if (!this.shut && this.renamed && refused?.to === this.renamed.to && refused.at >= this.renamed.at) {
      this.renamed = null; // hp did not write it: the project still has the file's name
      this.input.set_value(this.title());
      this.shown = this.title();
      cx.notify();
    }
    const same = text === this.text || (text === "" && this.text); // gone for a moment, as during a write: what was known stays
    if (!same) this.text = text;
    const said = JSON.stringify(this.leadNow());
    if (this.shut || (same && said === this.leadSaid)) return;
    this.leadSaid = said;
    if (text !== "" && this.isGone()) return this.shutting();
    const title = this.title();
    if (title !== this.shown && !this.typing) {
      this.input.set_value(title);
      this.shown = title;
    }
    cx.notify();
  }

  // The project was deleted, or went with its last space: there is nothing left to set.
  isGone() {
    try {
      return !Object.hasOwn(readRoot(this.text).projects, props().project);
    } catch {
      return false;
    }
  }

  shutting() {
    this.shut = true;
    close();
  }

  // The project's title now: the file's, or the one just sent while the file still has the old one.
  title() {
    const written = titlesOf(this.text)[props().project] ?? props().title;
    if (this.renamed && written !== this.renamed.from) this.renamed = null;
    return this.renamed?.to ?? written;
  }

  // The field's name, when it is a new one that can be taken. false: it cannot, and why is said under the field.
  rename() {
    const title = this.title();
    const typed = this.input.value();
    this.error = "";
    const same = typed.trim().normalize("NFC");
    // Nothing typed since the field was filled: a name changed elsewhere meanwhile is not undone by leaving the field
    if (same === this.shown && same !== title) {
      this.input.set_value(title);
      this.shown = title;
      return true;
    }
    if (same === title) return true;
    const { name, problem } = checkName(typed, title);
    this.error = problem ?? takenName(name, props().project, this.text) ?? "";
    if (this.error) return false;
    request({ action: "rename", project: title, args: { title: name } });
    this.renamed = { from: titlesOf(this.text)[props().project] ?? props().title, to: name, at: Date.now() };
    this.shown = name;
    return true;
  }

  done() {
    if (this.rename()) this.shutting();
    else this.cx.notify?.();
  }

  colour(name) {
    const now = pickedColour(this.text, props().project) ?? null;
    if (name !== now) request({ action: "colour", project: this.title(), args: { colour: name } });
  }

  takeOut(row) {
    request({ action: "remove", project: this.title(), args: { space: row.ref, names: [row.name] }, ifAsked: true }); // the card asks where it must
  }

  news(on) {
    request({ action: on ? "resume" : "pause", project: this.title() });
  }

  heading(t, words) {
    return div().flex_none().mt(4).text_size(TEXT.label).text_color(t.dim).child(words);
  }

  swatches(t) {
    const dark = settings()?.dark !== false;
    const items = colourItems(props().project, pickedColour(this.text, props().project)).filter((it) => !it.sep);
    const [auto, ...named] = items;
    return h_flex()
      .id("settings-colour")
      .flex_none()
      .gap(6)
      .items_center()
      .child(div().flex_none().w(64).text_size(TEXT.label).text_color(t.dim).child("Colour"))
      .children(named.map((it) => {
        const c = COLOURS.find((x) => x.name === it.colour);
        const on = it.current || (auto.current && it.colour === auto.colour);
        return h_flex()
          .id(`settings-colour-${it.id}`)
          .size(24)
          .flex_none()
          .items_center()
          .justify_center()
          .rounded(8)
          .border_1()
          .border_color(on ? t.foreground : "#00000000")
          .cursor_pointer()
          .accessibility_label(it.label)
          .on_click(() => this.colour(it.id))
          .child(div().size(14).rounded(4).bg(dark ? c.dark : c.light));
      }))
      .child(div().flex_1())
      .child(
        div().id("settings-colour-auto").flex_none().text_size(TEXT.label).text_color(auto.current ? t.foreground : t.dim)
          .cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click(() => this.colour(null)).child(auto.current ? "✓ Automatic" : "Automatic"),
      );
  }

  spacesList(t) {
    const { project, machine } = props();
    const { rows, empty } = spaceChoices({ mode: "remove", project, spaces: spaces(), projectsText: this.text, machine });
    const title = this.title();
    const list = rows.map((r) =>
      h_flex()
        .id(`settings-space-${r.id}`)
        .h(32)
        .flex_none()
        .px(10)
        .gap(10)
        .items_center()
        .rounded(8)
        .bg(t.background)
        .child(div().flex_none().max_w(180).truncate().font_medium().child(r.closed ? `${r.name} (closed)` : r.name))
        .when(Boolean(r.machine), (el) => el.child(div().flex_none().px(6).rounded(5).border_1().border_color(t.border).text_size(TEXT.caption).text_color(t.dim).child(r.machine)))
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT.label).text_color(t.dim).child(r.folder === undefined ? "" : tilde(r.folder, r.machine)))
        .child(
          div().id(`settings-takeout-${r.id}`).flex_none().text_size(TEXT.label).text_color(r.pickable ? t.muted : t.dim)
            .when(r.pickable, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click(() => this.takeOut(r)))
            .child(r.pickable ? "Take out" : r.note ?? ""),
        ),
    );
    return [
      this.heading(t, "Spaces"),
      v_flex().id("settings-spaces").flex_none().max_h(204).gap(2).overflow_y_scrollbar()
        .children(list.length ? list : [div().flex_none().text_color(t.dim).child(empty ?? "No spaces")]),
      h_flex().id("settings-add").h(30).flex_none().px(10).gap(8).items_center().rounded(8).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click(() => openAdd({ project, title, machine }))
        .child(Icon("plus", 14))
        .child("Add a space…"),
    ];
  }

  frame(t) {
    return Input.new(this.input).h(36).flex_none().px(10).rounded(9).border_1().border_color(this.error ? (t.blocked ?? t.ansi1) : t.input).bg(t.background).text_size(12.8).text_color(t.foreground);
  }

  // Who leads now, from the files and the window: the page stays open while the lead is changed, undone or closed.
  leadNow() {
    const { project, machine } = props();
    const data = { agents: agents(), terminals: terminals(), panes: panes(), slots: shared("coordinator.slots") };
    return leadNow({ project, machine, spaces: spaces(), projectsText: this.text, keptText: this.kept, data });
  }

  // { words: who leads or null, open(): the picker, or why it cannot be had }
  lead() {
    const { project, machine } = props();
    const now = this.leadNow();
    const words = now && !now.session ? null : leadWords(this.text, project, spaces(), machine); // a lead whose session is closed is none
    const entry = leadEntry({ project, spaces: spaces(), projectsText: this.text, machine, ...now });
    const open = () => {
      if (entry.disabled) return toast({ title: "The lead cannot be changed here", body: entry.disabled, level: "info", timeout: 8000 });
      openLeadPick({ project, title: this.title(), machine, ...(now ? { now } : {}) });
    };
    return { words, open };
  }

  leadRows(t) {
    const { words, open } = this.lead();
    const paused = projectStatus(this.text, props().project) === "paused";
    const field = h_flex()
      .id("settings-lead")
      .h(34)
      .flex_1()
      .min_w(0)
      .px(10)
      .gap(8)
      .items_center()
      .rounded(9)
      .border_1()
      .border_color(t.input)
      .bg(t.background)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(open)
      .child(div().flex_1().min_w(0).truncate().text_color(words ? t.foreground : t.dim).child(words ?? "No lead"))
      .child(Icon("chevron-down", 13));
    const rows = [h_flex().flex_none().gap(8).items_center().child(div().flex_none().w(88).child("Lead")).child(field)];
    if (!words) return rows;
    return [
      ...rows,
      v_flex()
        .id("settings-news")
        .flex_none()
        .gap(2)
        .child(h_flex().items_center().justify_between().child("News to the lead").child(toggleSwitch("settings-news-switch", !paused, (on) => this.news(on))))
        .child(div().id("settings-news-said").text_size(TEXT.label).text_color(paused ? t.foreground : t.dim).child(paused ? NEWS_OFF : NEWS_ON)),
    ];
  }

  render() {
    const t = theme();
    const red = t.blocked ?? t.ansi1;
    const rule = () => div().flex_none().my(4).h(1).bg(t.border);
    const body = this.text === undefined
      ? [div().flex_none().text_color(t.dim).child("Reading…")]
      : [
          this.heading(t, "Name"),
          this.frame(t),
          ...(this.error ? [div().id("settings-error").flex_none().text_size(TEXT.label).text_color(red).child(this.error)] : []),
          this.swatches(t),
          ...this.spacesList(t),
          rule(),
          ...this.leadRows(t),
          rule(),
        ];
    const foot = h_flex()
      .flex_none()
      .items_center()
      .justify_between()
      .child(
        h_flex().id("settings-delete").gap(8).items_center().text_color(red).cursor_pointer().hover((s) => s.opacity(0.8))
          .on_click(() => openPlan("delete", { project: this.title() }))
          .child(Icon("trash-2", 14))
          .child("Delete project…"),
      )
      .child(button("settings-done", "Done", t, true, () => this.done()));
    const card = v_flex()
      .id("project-settings")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        this.shutting();
        cx.stop_propagation();
      })
      .w_full()
      .flex_none()
      .max_h_full()
      .overflow_hidden()
      .rounded(12)
      .border_1()
      .border_color(t.border)
      .shadow_lg()
      .p(18)
      .gap(8)
      .bg(t.popover)
      .text_size(TEXT.body)
      .text_color(t.foreground)
      .child(div().flex_none().text_size(15).font_semibold().child("Project settings"))
      .children(body)
      .child(foot);
    return v_flex().size_full().justify_center().child(card);
  }
}
