// The project menu (docs/projects/sidebar-contract.md section 11): the popup on a project's header, the status card, the plan card and the runner
// that stays. Pure half: ../project-menu.js. It changes projects only by running `hp project` (Q-42): never a file.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, checking, closeOverlay, exec, nextCommand, openOverlay, props, run, settings, setShared, shared, spaces, theme } from "herdr";
import { BOX, MADE, MENU, MOD, NOT_YET, atOnce, colourItems, freshJobs, hpCall, hpNext, hpStatus, hpWrite, menuHeight, menuItems, newItems, planCard, resultToast, samePlan, spaceWord, statusCard, toMake, undos } from "../project-menu.js";
import { COLOURS, projectColour } from "../project-colour.js";
import { showLeadHere } from "../lead-tab.js";
import { Icon, TEXT } from "./ui.js";
import { toast } from "../ui.js";
import { button, newSpace, openLeadPick, openNewProject, openPick, openPlan, openRename } from "./project-dialogs.js";

const CHANGE_MS = 10000; // a change or its plan
const STATUS_MS = 60000; // hp status asks herdr-task once per folder
const close = () => closeOverlay(props().overlay);
const UNDOS = "projects-sidebar.undos"; // shared: { token: the project's id } of the toasts whose Undo button may still be clicked

// Runs hp; every failure is an answer (code -1), never an exception.
async function hp(argv, timeout) {
  try {
    if (!argv) throw new Error("this is not something the menu may run");
    const [command, args] = hpCall(appHome(), argv);
    return await exec(command, args, { timeout });
  } catch (e) {
    return { code: -1, stdout: "", stderr: String(e?.message ?? e) };
  }
}

// The lead of a project: its pinned tab in the space on screen when that is one of the project's own, else where the lead lives (open:
// headerModel's), as the agent rows do (agentRow, tabRow).
export function openLead(project, open) {
  if (showLeadHere(project) || !open) return;
  const { pane, space, tab } = open;
  if (pane) return run("pane.focus", { pane });
  run("space.select", { id: space });
  if (tab) run("tab.select", { id: tab });
}

// The menu of one project, at the pointer. project: { project, title, status, open }.
export function openProjectMenu(project) {
  openOverlay({ mod: MOD, kind: "popup", width: MENU.WIDTH, height: menuHeight(menuItems(project)), props: { view: "project-menu", ...project } });
}
// "Colour…" (SB-56): the eight swatches and Automatic, a popup of its own at the pointer. colour: the name picked now, or null.
const openColour = ({ project, title, colour }) =>
  openOverlay({ mod: MOD, kind: "popup", width: MENU.WIDTH, height: menuHeight(colourItems(project, colour)), props: { view: "project-colour", project, title, colour: colour ?? null } });
const openStatus = (title) => openOverlay({ mod: MOD, kind: "dialog", width: 620, height: 420, props: { view: "project-status", title } });

// The "+" menu (SB-73), at the pointer: New space, New project, and a deleted project's Undo.
export function openNewMenu({ machine, deleted }) {
  openOverlay({ mod: MOD, kind: "popup", width: MENU.WIDTH, height: menuHeight(newItems(deleted)), props: { view: "project-new-menu", machine: machine ?? null, deleted } });
}

// What `hp project undo --next` says now (undos()); hp that cannot answer: no Undo line.
export const readNext = async () => undos(await hp(hpNext(), CHANGE_MS));

// A toast's button runs a command of this mod by name, with no arguments: the name carries a token, and the project is kept under it.
// made: the toast of "Make it a project", whose Undo takes it back without a card.
function withUndo(n, made = false) {
  const project = n.action?.project;
  if (!project) return n;
  const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  setShared(UNDOS, Object.fromEntries([...Object.entries(shared(UNDOS) ?? {}).slice(-9), [token, made ? { made: project } : project]]));
  return { ...n, action: { name: `${MOD}.undo-${token}`, label: n.action.label } };
}

// A popup's own work is cut off when it closes, so it asks the sidebar that stays (MenuRunner).
export function request(job) {
  const now = Date.now();
  setShared(BOX, [...freshJobs(shared(BOX), now), { ...job, at: now }]);
  run(`${MOD}.menu`);
}

// ── The runner, in the sidebar's own copy ───────────────────────────────────────────────────────────────────────────────────────────────

const NOT_SHOWN = "The new space didn't show up in time. It stays open: add it from its menu.";

export class MenuRunner {
  // onWritten(cx): after a change, so that the sidebar reads projects.json again at once. onOther(name, cx): any other command of the
  // mod (the project scope's keys, "scope-0".."scope-9"). list: the sidebar's list, { text(): projects.json's, name(slug, given, cx):
  // write the project's name in its heading (given: { title, made }) }.
  constructor(onWritten, onOther = null, list = null) {
    this.onWritten = onWritten;
    this.onOther = onOther;
    this.list = list;
    this.jobs = [];
    this.busy = false;
  }

  start(cx) {
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        const name = await nextCommand();
        this.guarded(`the menu's command ${name}`, () => this.command(name, cx));
      }
    });
  }

  // Nothing that fails stops the listening, nor the next request.
  async guarded(what, work) {
    try {
      await work();
    } catch (e) {
      console.warn(`projects-sidebar: ${what} failed: ${e?.message ?? e}`);
    }
  }

  command(name, cx) {
    if (name.startsWith("undo-")) {
      const kept = shared(UNDOS)?.[name.slice(5)];
      if (kept?.made) return void this.takeBackMake(kept.made, cx);
      if (kept) openPlan("undo", { project: kept }); // a toast's Undo: the plan first, as for every undo
      return;
    }
    if (name !== "menu") return this.onOther?.(name, cx);
    const asked = freshJobs(shared(BOX), Date.now());
    if (!shared(BOX)?.length) return; // taken by another copy of the sidebar
    setShared(BOX, []);
    this.jobs.push(...asked);
    this.drain(cx);
  }

  // The Undo of "Make it a project": at once while the making (with its name) is still the last change of the project, else the card,
  // which says what would go back.
  takeBackMake(project, cx) {
    this.jobs.push({ action: "undo", project, made: true });
    this.drain(cx);
  }

  // One at a time, in order.
  drain(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      while (this.jobs.length) {
        const job = this.jobs.shift();
        await this.guarded(`the change ${job.action}`, () => this.one(job, cx));
      }
      this.busy = false;
    });
  }

  // What does not apply at once is written only as the plan the person has seen on the card.
  // direct: the New project dialog said what happens before its button, and nothing in it needs a card.
  async one(job, cx) {
    const { action, project, args, shown, direct, made, ifAsked } = job;
    if (job.space !== undefined) return this.withSpace(job, cx);
    if (action === "name") return this.list?.name(project, {}, cx);
    if (action === "newwith") return openNewProject(null, args.id);
    if (action === "join" || action === "takeout") {
      // New space's Project (SF-250): the space may not show yet
      if (!(await this.wordOf(args.id, cx))) return void toast({ title: `Nothing was changed in ${project}`, body: NOT_SHOWN, level: "error", timeout: 12000 });
      return this.place(action === "join" ? "add" : "remove", project, args.id, cx);
    }
    if (ifAsked) return this.decide(action, project, args, cx);
    if (made) {
      if ((await readNext())?.next[project] !== MADE) return openPlan("undo", { project });
    } else if (!atOnce(action) && !direct) {
      const now = planCard(action, await hp(hpWrite(action, project, "plan", args), CHANGE_MS));
      if (!samePlan(shown, now)) return openPlan(action, { changed: true, project: project ?? undefined, args });
    }
    if (action === "make") return this.make(args.space, cx);
    const result = await hp(hpWrite(action, project, "write", args), CHANGE_MS);
    this.onWritten(cx); // first: a toast that cannot be shown must not hide the change
    const n = resultToast(action, project, result, args, direct === true);
    if (args?.naming === true && n.level === "success") return; // the name typed right after the making: that toast is still up
    toast(withUndo(n)); // Skepr's own toast: no green dot (SB-70)
  }

  // A space just made shows in the window's list, and gets its name, a moment later (another machine: longer): the words
  // hp finds it by, waited for up to 15 s. null: it did not show up.
  async wordOf(id, cx) {
    for (let i = 0; ; i += 1) {
      const word = spaceWord(spaces(), id, this.list?.core());
      // { wait } (this computer's name not known) is not the space's fault: said at once, as for any space
      if (word) return word;
      if (i === 60) return null;
      await cx.sleep(250);
    }
  }

  // New project's "Add a folder…" (SF-250): the tab bar made the space, and now the project takes it with the others. ask: a
  // lead is concerned, so the card asks first. Should the space not show up, it stays open and nothing is written.
  async withSpace({ action, project, args, space, ask }, cx) {
    const title = action === "new" ? `${project} wasn't made` : `Nothing was added to ${project}`;
    const made = await this.wordOf(space, cx);
    if (made?.wait) return void toast(NOT_YET);
    if (!made) return void toast({ title, body: NOT_SHOWN, level: "error", timeout: 12000 });
    // Worded now, with the new space among the window's: a name the two share is given by id.
    const words = [...(args?.ids ?? []).map((id) => spaceWord(spaces(), id, this.list?.core())), made];
    if (words.some((w) => w?.wait)) return void toast(NOT_YET);
    if (words.includes(null)) return void toast({ title, body: "A space you ticked is gone. The new space stays open: add it from its menu.", level: "error", timeout: 12000 });
    const named = { spaces: words.map((w) => w.word), names: words.map((w) => w.name), folder: true };
    if (ask) return openPlan(action, { project, args: named });
    if (action === "add") return this.decide(action, project, named, cx);
    return this.one({ action, project, args: named, direct: true }, cx);
  }

  // "Add to a project", "Move to a project" and "Take out" of a space's menu (SF-248): hp's plan says whether a lead or a
  // project's last space is concerned (SB-76). Then the card asks; else it is written at once, with Undo on its toast.
  async place(action, project, id, cx) {
    const word = spaceWord(spaces(), id, this.list?.core());
    if (!word) return;
    if (word.wait) return void toast(NOT_YET);
    return this.decide(action, project, { space: word.word, names: [word.name] }, cx);
  }

  async decide(action, project, args, cx) {
    const card = planCard(action, await hp(hpWrite(action, project, "plan", args), CHANGE_MS));
    // nothing to apply without a question: hp's own words, on the card
    if (card.ask !== false || !card.apply) return openPlan(action, { project, args });
    const result = await hp(hpWrite(action, project, "write", args), CHANGE_MS);
    this.onWritten(cx);
    toast(withUndo(resultToast(action, project, result, args, true)));
  }

  // "Make it a project" (SF-247): no card and nothing to pick. The project takes the space's name, then it is written in the list.
  async make(id, cx) {
    const to = toMake(spaces(), this.list?.text(), id, this.list?.core());
    if (!to) return;
    if (to.wait) return void toast(NOT_YET);
    const result = await hp(hpWrite("make", to.title, "write", { space: to.space }), CHANGE_MS);
    this.onWritten(cx);
    const n = resultToast("make", to.title, result);
    toast(withUndo(n, true));
    const slug = n.action?.project;
    if (slug) this.list?.name(slug, { title: to.title, made: true }, cx);
  }
}

// ── The overlays: this mod opened again with props { view, … } (main.js) ─────────────────────────────────────────────────────────────

// A popup of entries, walked with the arrows. A subclass has id, items() and choose(id).
class Entries {
  init(_given, cx) {
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  render() {
    const t = theme();
    const items = this.items();
    const entries = items.filter((it) => !it.sep);
    return v_flex()
      .id(this.id)
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % entries.length;
        else if (e.key === "up") this.at = (this.at + entries.length - 1) % entries.length;
        else if (e.key === "enter") return this.choose(entries[this.at].id);
        else if (e.key === "escape") return close();
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .size_full()
      .min_h(0)
      .p(MENU.PAD)
      .bg(t.popover)
      .text_size(TEXT.menu)
      .text_color(t.foreground)
      .children(
        items.map((it, i) =>
          it.sep
            ? v_flex().id(`menu-sep-${i}`).h(MENU.SEP).flex_none().justify_center().child(div().h(1).bg(t.border))
            : h_flex()
                .id(`menu-${it.id}`)
                .h(MENU.ROW)
                .flex_none()
                .px(8)
                .items_center()
                .rounded(6)
                .cursor_pointer()
                .when(entries[this.at] === it, (el) => el.bg(t.selected))
                .when(Boolean(it.disabled), (el) => el.text_color(t.dim))
                .when(it.id === "delete", (el) => el.text_color(t.blocked ?? t.ansi1)) // the red of a refusal: this entry removes something
                .hover((s) => s.bg(t.hover))
                .on_click(() => this.choose(it.id))
                .child(div().flex_1().min_w(0).truncate().child(it.label))
                .when(Boolean(it.hint), (el) => el.child(div().flex_none().text_size(TEXT.caption).text_color(t.dim).child(it.hint))),
        ),
      );
  }
}

export class ProjectMenu extends Entries {
  id = "project-menu";

  items() {
    return menuItems(props());
  }

  choose(id) {
    const { project, title, open, machine, lead, now, colour, rail } = props();
    close();
    if (id === "open") openLead(project, open);
    else if (id === "status") openStatus(title);
    else if (id === "rename" && rail) openRename(title);
    else if (id === "rename") request({ action: "name", project });
    else if (id === "colour") openColour({ project, title, colour });
    else if (id === "add" || id === "remove") openPick(id, { project, title, machine });
    else if (id === "lead" && typeof lead?.disabled === "string") toast({ title: `${lead.label} is not available`, body: lead.disabled, level: "info", timeout: 8000 }); // the reason, not an empty dialog
    else if (id === "lead") openLeadPick({ project, title, machine, ...(now ? { now } : {}) });
    else if (id === "new") openNewProject(machine);
    else if (id === "repair") openPlan("repair", { project: title });
    else if (id === "delete") openPlan("delete", { project: title });
    else if (id === "undo") openPlan("undo", { project });
    else if (atOnce(id)) request({ action: id, project: title });
  }
}

export class NewMenu extends Entries {
  id = "project-new-menu";

  items() {
    return newItems(props().deleted);
  }

  choose(id) {
    const { machine, deleted } = props();
    close();
    if (id === "space") newSpace(null);
    else if (id === "new") openNewProject(machine);
    else openPlan("undo", { project: deleted.id });
  }
}

// The colours of "Colour…" (SB-56): a click or Enter applies at once (`hp project set <project> color …`, through the sidebar that stays),
// with Undo on the toast, like Pause. The one in force is marked and does nothing.
export class ColourMenu {
  init(_given, cx) {
    const { project, colour } = props();
    this.at = Math.max(0, colourItems(project, colour).filter((it) => !it.sep).findIndex((it) => it.current));
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  choose(it) {
    const { title } = props();
    close();
    if (!it.current) request({ action: "colour", project: title, args: { colour: it.id === "auto" ? null : it.id } });
  }

  render() {
    const t = theme();
    const dark = settings()?.dark !== false;
    const { project, colour } = props();
    const items = colourItems(project, colour);
    const entries = items.filter((it) => !it.sep);
    const hex = (name) => {
      const c = COLOURS.find((x) => x.name === name);
      return c ? (dark ? c.dark : c.light) : t.dim;
    };
    return v_flex()
      .id("project-colour")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % entries.length;
        else if (e.key === "up") this.at = (this.at + entries.length - 1) % entries.length;
        else if (e.key === "enter") return this.choose(entries[this.at]);
        else if (e.key === "escape") return close();
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .size_full()
      .min_h(0)
      .p(MENU.PAD)
      .bg(t.popover)
      .text_size(TEXT.menu)
      .text_color(t.foreground)
      .children(
        items.map((it, i) =>
          it.sep
            ? v_flex().id(`colour-sep-${i}`).h(MENU.SEP).flex_none().justify_center().child(div().h(1).bg(t.border))
            : h_flex()
                .id(`colour-${it.id}`)
                .h(MENU.ROW)
                .flex_none()
                .px(8)
                .gap(8)
                .items_center()
                .rounded(6)
                .cursor_pointer()
                .when(entries[this.at] === it, (el) => el.bg(t.selected))
                .hover((s) => s.bg(t.hover))
                .on_click(() => this.choose(it))
                .child(div().id(`colour-swatch-${it.id}`).size(12).flex_none().rounded(3).bg(hex(it.colour)))
                .child(div().flex_1().min_w(0).truncate().child(it.label))
                .when(it.current, (el) => el.child(div().id(`colour-current-${it.id}`).flex_none().text_color(t.dim).child("✓"))),
        ),
      );
  }
}

// A card that asks hp while it is open: Esc and its button close it.
class Card {
  init(_given, cx) {
    this.cx = cx;
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.card = null;
    if (checking()) return;
    cx.spawn(async (cx) => {
      this.card = await this.ask();
      cx.notify();
    });
  }

  enter() {}

  arrow() {}

  // body: elements; buttons: the row under them.
  draw(t, title, body, buttons) {
    return this.sized(v_flex(), t)
      .id("project-card")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") close();
        else if (e.key === "enter") this.enter();
        else if (e.key === "up" || e.key === "down") this.arrow(e.key === "up" ? -1 : 1, cx);
        else return;
        cx.stop_propagation();
      })
      .p(18)
      .gap(10)
      .bg(t.popover)
      .text_size(TEXT.body)
      .text_color(t.foreground)
      .child(div().flex_none().text_size(15).font_semibold().child(title))
      .children(body)
      .child(h_flex().flex_none().gap(8).justify_end().children(buttons));
  }

  // The card fills its overlay, which has Herdr's own frame.
  sized(el) {
    return el.size_full().min_h(0);
  }

  // Lines as a program printed them.
  printed(t, lines) {
    return v_flex()
      .id("project-card-lines")
      .flex_1()
      .min_h(0)
      .overflow_y_scrollbar()
      .font_family(settings().font_family ?? "JetBrains Mono")
      .text_size(TEXT.small)
      .text_color(t.muted)
      .children(lines.map((l) => div().flex_none().child(l || " ")));
  }

  failed(t, why) {
    return div().id("project-card-error").flex_1().min_h(0).child(why);
  }

  reading(t) {
    return div().flex_1().min_h(0).text_color(t.dim).child("Reading…");
  }
}

// What `hp status <project>` prints.
export class StatusCard extends Card {
  async ask() {
    const { title } = props();
    return statusCard(title, await hp(hpStatus(title), STATUS_MS));
  }

  render() {
    const t = theme();
    const card = this.card;
    const body = !card ? this.reading(t) : card.error ? this.failed(t, card.error) : this.printed(t, card.lines);
    return this.draw(t, card?.title ?? `Status of ${props().title}`, [body], [button("card-close", "Close", t, true, close)]);
  }
}

// The plan of a change, before it is written (Q-41, SB-69): hp's words for it (a question, rows, one dim line), "Details" for the file,
// then Cancel or the change. No state colour: red only on the button that removes something.
export class PlanCard extends Card {
  async ask() {
    const { action, project } = props();
    this.args ??= props().args;
    const plan = async () => planCard(action, await hp(hpWrite(action, project, "plan", this.args), CHANGE_MS));
    const card = await plan();
    // the lead's space leaves and nobody has said who leads next: "nobody" stands in the field until another is picked
    if (!card.next || card.apply || this.args?.next) return card;
    this.args = { ...this.args, next: { kind: "none" } };
    return plan();
  }

  // Another next lead: hp's card for that choice.
  lead(choice, cx) {
    this.choosing = false;
    this.args = { ...this.args, next: choice.kind === "space" ? { kind: "space", space: choice.space } : { kind: "none" } };
    this.busy = true;
    this.cx.spawn(async (cx) => {
      this.card = await this.ask();
      this.busy = false;
      cx.notify();
    });
    cx.notify();
  }

  // Up and Down pick who leads next, without opening the list.
  arrow(step, cx) {
    const next = this.card?.next;
    if (!next || this.busy) return;
    const at = next.choices.findIndex((c) => c.kind === (next.picked?.kind ?? "none") && (c.kind !== "space" || c.space === next.picked.space));
    this.lead(next.choices[(Math.max(at, 0) + step + next.choices.length) % next.choices.length], cx);
  }

  // Enter presses the button of every card but a red one: a delete is a click on its button, never a key (Q-51).
  enter() {
    if (!this.card?.danger) this.press();
  }

  // The overlay has no frame and is as tall as the card may get: the card draws its own, as tall as what it says, in its middle. With Details
  // open it takes the whole height, so that the file's lines have room.
  sized(el, t) {
    return el.w_full().flex_none().max_h_full().overflow_hidden().rounded(10).border_1().border_color(t.border).shadow_lg().when(Boolean(this.open), (e) => e.h_full());
  }

  draw(...args) {
    return v_flex().size_full().justify_center().child(super.draw(...args));
  }

  press() {
    if (this.card?.apply && !this.applied && !this.busy) this.apply();
  }

  apply() {
    this.applied = true;
    const { action, project } = props();
    const args = this.args ?? props().args;
    close();
    request({ action, project: project ?? null, ...(args === undefined ? {} : { args }), shown: this.card });
  }

  // One row: its word, then what it says.
  row(t, [label, text], i) {
    return h_flex()
      .id(`card-row-${i}`)
      .flex_none()
      .gap(8)
      .items_start()
      .child(div().flex_none().w(72).font_semibold().child(label))
      .child(div().flex_1().min_w(0).text_color(t.muted).child(text));
  }

  // "Who leads after that?": the choice now, and under it the others once it is open.
  nextLead(t, next) {
    const same = (c) => c.kind === (next.picked?.kind ?? "none") && (c.kind !== "space" || c.space === next.picked.space);
    const now = next.choices.find(same) ?? next.choices[0];
    const line = (id, label, onClick, lit = false) =>
      h_flex().id(id).h(30).flex_none().px(10).gap(8).items_center().cursor_pointer().when(lit, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
        .on_click(onClick)
        .child(div().flex_1().min_w(0).truncate().child(label));
    const toggle = (_e, cx) => {
      this.choosing = !this.choosing;
      cx.notify();
    };
    return [
      div().id("card-question").flex_none().text_color(t.muted).child(next.question),
      v_flex().flex_none().rounded(8).border_1().border_color(t.input).bg(t.background)
        .child(line("card-next", now.label, toggle).h(34).child(Icon(this.choosing ? "chevron-up" : "chevron-down", 13)))
        .children(this.choosing ? next.choices.map((c, i) => line(`card-next-${i}`, c.label, (_e, cx) => this.lead(c, cx), c === now)) : []),
    ];
  }

  // The two lists "Now" and "After" (SB-77): each project's colour and name over its spaces, the ones that change place lit.
  lists(t, lists) {
    const dark = settings()?.dark !== false;
    const colour = (slug, picked) => {
      const c = COLOURS.find((x) => x.name === picked) ?? projectColour(slug);
      return c ? (dark ? c.dark : c.light) : t.dim;
    };
    const side = (id, title, rows) =>
      v_flex().id(`card-${id}`).flex_1().min_w(0).p(8).gap(3).rounded(8).border_1().border_color(t.border).bg(t.background)
        .child(div().flex_none().px(4).text_size(TEXT.label).text_color(t.dim).child(title))
        .children(rows.map((r, i) => (r.project
          ? h_flex().id(`card-${id}-${i}`).flex_none().px(4).gap(7).items_center()
              .child(div().flex_none().size(8).rounded(2).bg(colour(r.project, r.color)))
              .child(div().min_w(0).truncate().font_semibold().child(r.title))
          : h_flex().id(`card-${id}-${i}`).flex_none().pl(r.loose ? 4 : 19).pr(4).gap(8).items_center()
              .child(div().min_w(0).truncate().text_color(r.moving ? t.foreground : t.muted).child(r.space))
              .when(Boolean(r.loose), (el) => el.child(div().flex_none().text_color(t.foreground).child("in No project"))))));
    return h_flex().id("card-lists").flex_none().gap(10).items_start().child(side("now", "Now", lists.now)).child(side("after", "After", lists.after));
  }

  toggle(t) {
    return h_flex()
      .id("card-details")
      .flex_1()
      .items_center()
      .gap(4)
      .text_size(TEXT.label)
      .text_color(t.dim)
      .cursor_pointer()
      .on_click((_e, cx) => {
        this.open = !this.open;
        cx.notify();
      })
      .child("Details")
      .child(Icon(this.open ? "chevron-down" : "chevron-right", 12));
  }

  render() {
    const t = theme();
    const card = this.card;
    if (!card) return this.draw(t, planCard(props().action, null).title, [this.reading(t)], [button("card-close", "Cancel", t, false, close)]);
    if (card.error) return this.draw(t, card.title, [this.failed(t, card.error)], [button("card-close", "Close", t, true, close)]);
    const body = [
      ...(props().changed ? [div().flex_none().text_color(t.dim).child("The plan changed while the card was open: look again")] : []),
      ...(card.next ? this.nextLead(t, card.next) : []),
      ...(card.lists ? [this.lists(t, card.lists)] : []),
      ...card.rows.map((r, i) => this.row(t, r, i)),
      ...(card.note ? [div().id("card-note").flex_none().text_color(t.dim).child(card.note)] : []),
      ...(this.open ? [this.printed(t, card.details)] : []),
    ];
    const toggle = card.details.length ? [this.toggle(t)] : [];
    if (!card.apply) return this.draw(t, card.title, body, [...toggle, button("card-close", "Close", t, true, close)]);
    const danger = card.danger === true;
    return this.draw(t, card.title, body, [...toggle, button("card-close", "Cancel", t, danger, close), button("card-apply", card.apply, t, true, () => this.press(), danger)]);
  }
}
