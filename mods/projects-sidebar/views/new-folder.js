// New project's "Add a folder…" (SF-250; docs/projects/sidebar-contract.md section 12): the folder a space is made for. The
// Machine choice is New space's (mods/newspace): shown with two or more reachable machines, in the sidebar's order. The
// folder is looked at, and made, on that machine. Nothing is written before "Create project".
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, Popup } from "gpui-base";
import { exec, focused, home, machines, shared, spaces } from "herdr";
import * as N from "../core/newspace.js";
import { machineOrderOf, machinesInOrder } from "../core/spaces.js";
import { Icon, TEXT } from "./ui.js";

const W = N.WORDS;

// The machines a space can be made on (null: this computer), as New space lists them.
function reachableMachines() {
  const list = [{ key: null, on: true }, ...machines().filter((m) => m.name).map((m) => ({ key: m.name, on: m.layout === "ready" }))];
  const keys = machinesInOrder(list.map((m) => m.key), machineOrderOf(shared("spaces-chat")));
  return N.reachable(keys.map((k) => list.find((m) => (m.key ?? "") === k)));
}
const lookOf = (m) => {
  const l = shared("spaces-chat")?.machines?.[m ?? ""] ?? {};
  return { name: l.name || (m ?? "This computer"), icon: l.icon ?? null };
};
const lastLine = (text) => String(text ?? "").trim().split("\n").pop();

export class Folder {
  // dialog: the New project dialog, whose field() makes the input.
  constructor(dialog) {
    this.dialog = dialog;
    this.input = null; // null until "Add a folder…"
    this.homes = new Map(); // machine -> its home; null: not reachable
    this.states = new Map(); // "<machine>\n<path>" -> FOLDER_STATE's word
    this.repos = new Map(); // the same -> inside a git repo
    this.makeRepo = true;
    this.failed = ""; // what mkdir or git said on Create
  }

  // (the dialog's own context: a click's has no timers)
  open(cx) {
    const keys = reachableMachines();
    const shown = spaces().find((s) => s.active);
    this.machine = N.startMachine(keys, undefined, shown ? shown.machine ?? null : null) ?? null;
    this.input = this.dialog.field(W.placeholder, "", (cx) => this.dialog.go(cx), this.dialog.cx);
    this.check(this.dialog.cx);
    cx.notify();
  }

  get home() {
    return this.machine ? this.homes.get(this.machine) : home();
  }

  get text() {
    return this.input ? this.input.value().trim() : "";
  }

  // The folder the field names, absolute, or null.
  path() {
    const at = this.home;
    return this.text && at ? N.pathOf(this.text, at) : null;
  }

  key(path = this.path()) {
    return `${this.machine ?? ""}\n${path}`;
  }

  on() {
    return this.machine ? { on: this.machine } : {};
  }

  // "none" (nothing typed), "unreachable", "checking", "relative", or FOLDER_STATE's word.
  state() {
    if (!this.text) return "none";
    if (this.home === null) return "unreachable";
    if (this.home === undefined) return "checking";
    if (this.path() === null) return "relative";
    return this.states.get(this.key()) ?? "checking";
  }

  ready() {
    return ["dir", "missing"].includes(this.state());
  }

  // The open space that is on this folder already: it is taken instead of a second one.
  openSpace() {
    if (this.state() !== "dir") return null;
    const path = this.path();
    return spaces().find((s) => (s.machine ?? null) === this.machine && s.folder === path) ?? null;
  }

  async findHome(machine) {
    if (!machine || this.homes.get(machine)) return;
    const r = await exec("sh", ["-c", 'printf %s "$HOME"'], { on: machine }).catch(() => null);
    this.homes.set(machine, r?.code === 0 && r.stdout.startsWith("/") ? r.stdout : null);
  }

  // Looks at the folder, and for one that is there whether it is in a git repo. fresh: again, though looked at before.
  async look(fresh = false) {
    const machine = this.machine;
    await this.findHome(machine);
    if (machine !== this.machine) return;
    const path = this.path();
    if (path === null) return;
    const key = this.key(path);
    const on = this.on();
    if (fresh || !this.states.has(key)) {
      const r = await exec("sh", ["-c", N.FOLDER_STATE, "x", path], on).catch(() => null);
      const word = r?.code === 0 ? r.stdout.trim() : null;
      if (N.FOLDER_STATES.includes(word)) this.states.set(key, word);
      else this.states.set(key, "unreachable");
    }
    if (this.states.get(key) === "dir" && (fresh || !this.repos.has(key))) {
      const r = await exec("git", ["rev-parse", "--is-inside-work-tree"], { ...on, cwd: path }).catch(() => null);
      // No git to ask there: nothing offered.
      this.repos.set(key, r ? r.code === 0 && r.stdout.trim() === "true" : null);
    }
  }

  check(cx) {
    this.failed = "";
    cx.spawn(async (cx) => {
      await this.look(true);
      cx.notify();
    });
  }

  // Makes the folder and its repo where they are wanted: { folder, machine }, or null (why is said under the field).
  async make() {
    const machine = this.machine;
    await this.look(true);
    if (machine !== this.machine || !this.ready()) return null;
    const folder = this.path();
    const missing = this.state() === "missing";
    try {
      if (missing) {
        const r = await exec("mkdir", ["-p", "--", folder], this.on());
        if (r.code !== 0) throw new Error(lastLine(r.stderr) || W.cantMake(folder));
      }
      if (missing || (this.makeRepo && N.offersRepo(folder, this.repos.get(this.key(folder)), this.home))) {
        for (const args of N.NEW_REPO) {
          const r = await exec("git", args, { ...this.on(), cwd: folder });
          if (r.code !== 0) throw new Error(W.cantRepo(lastLine(r.stderr)));
        }
      }
    } catch (e) {
      this.failed = String(e?.message ?? e);
      this.states.delete(this.key(folder)); // it may be there now
      return null;
    }
    return { folder, machine };
  }

  // The one line under the field: { text, bad }.
  // stuck: { name, why } of the open space on this folder that cannot be taken.
  note(stuck) {
    if (this.failed) return { text: this.failed, bad: true };
    const state = this.state();
    const said = { none: "", checking: W.loading, relative: W.fullPath, missing: W.missingRepo }[state];
    if (said !== undefined) return { text: said, bad: false };
    if (state === "unreachable") return { text: W.unreachable(lookOf(this.machine).name), bad: true };
    if (state !== "dir") return { text: state === "denied" ? W.denied : state === "closed" ? W.closed : W.blocked, bad: true };
    if (stuck) return { text: W.openStuck(stuck.name, stuck.why), bad: true };
    const open = this.openSpace();
    if (open) return { text: W.openAlready(open.name), bad: false };
    return { text: this.repos.get(this.key()) === true ? W.isRepo : "", bad: false };
  }

  offersRepo() {
    return this.state() === "dir" && !this.openSpace() && N.offersRepo(this.path(), this.repos.get(this.key()), this.home);
  }

  machineChoice(t, keys) {
    const iconOf = (m, look) =>
      look.icon ? div().w(14).flex_none().flex().justify_center().text_size(12).child(look.icon)
        : Icon(m ? "server" : "monitor", 14).text_color(t.muted);
    const field = h_flex().id("folder-machine").w_full().h(32).px(10).gap(8).items_center().rounded(8).border_1()
      .border_color(this.listOpen ? t.accent : t.input).bg(t.background).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        this.listOpen = !this.listOpen;
        cx.notify();
      })
      .child(iconOf(this.machine, lookOf(this.machine)))
      .child(div().flex_1().min_w(0).truncate().child(lookOf(this.machine).name))
      .child(Icon("chevron-down", 12).text_color(t.muted));
    return Popup.new("folder-machine-list", field).w_full().anchor("top_left")
      .when(Boolean(this.listOpen), (el) =>
        el.content(v_flex().id("folder-machine-rows").w(424).mt(4).p(4).rounded(8).border_1().border_color(t.border).bg(t.popover).shadow_lg()
          .children(keys.map((m, i) =>
            h_flex().id(`folder-machine-${i}`).h(31).flex_none().px(9).gap(10).rounded(6).items_center().cursor_pointer().hover((s) => s.bg(t.hover))
              .on_mouse_down("left", (_e, cx) => {
                cx.stop_propagation();
                this.listOpen = false;
                this.machine = m;
                this.makeRepo = true;
                this.check(this.dialog.cx);
                this.input.focus();
                cx.notify();
              })
              .child(iconOf(m, lookOf(m)))
              .child(div().flex_1().min_w(0).truncate().child(lookOf(m).name))
              .child(div().size(14).flex_none().when(m === this.machine, (el) => el.child(Icon("check", 14))))))));
  }

  // The row that opens the field, or the Machine choice, the field and its line. frame(t, input): the dialog's own field look.
  draw(t, frame, stuck) {
    if (!this.input) {
      return [
        h_flex().id("add-folder").h(32).flex_none().px(8).gap(10).items_center().rounded(8).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.open(cx))
          .child(h_flex().size(16).flex_none().items_center().justify_center().child(Icon("plus", 14)))
          .child(div().child(W.addFolder))
          .child(div().flex_1())
          .child(div().text_size(TEXT.label).text_color(t.dim).child(W.addFolderWhy)),
      ];
    }
    const keys = reachableMachines();
    const red = t.blocked ?? t.ansi1;
    const { text, bad } = this.note(stuck);
    const out = [];
    if (N.choosesMachine(keys)) {
      out.push(div().flex_none().text_size(TEXT.label).text_color(t.dim).child(W.machine), this.machineChoice(t, keys));
    }
    out.push(frame(t, this.input).when(bad, (el) => el.border_color(red)));
    if (text) out.push(div().id("folder-note").flex_none().text_size(TEXT.label).text_color(bad ? red : t.dim).child(text));
    if (this.offersRepo()) {
      const on = this.makeRepo;
      out.push(
        h_flex().id("folder-repo").flex_none().gap(8).items_center().cursor_pointer()
          .on_click((_e, cx) => {
            this.makeRepo = !this.makeRepo;
            cx.notify();
          })
          .child(h_flex().size(14).flex_none().items_center().justify_center().border_1().rounded(3)
            .border_color(on ? t.accent : t.input).bg(on ? t.accent : t.background)
            .when(on, (el) => el.child(Icon("check", 10).text_color(t.background))))
          .child(div().flex_none().child(W.makeRepo))
          .child(div().min_w(0).truncate().text_color(t.dim).child(W.makeRepoWhy)),
      );
    }
    return out;
  }
}
