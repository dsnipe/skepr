// Role… (SF-186): a role of the person's own for a session ("Designer"), from its tab's menu. Two overlays of this mod, by props().view:
//   "role"      popup: No role, the roles used before (the session's own with a check), New role…, What it is for… ({ terminal, right })
//   "role-new"  dialog: a role's name and, if the person likes, what it is for ({ terminal }; edit: true: only what its role is for)
// The role is a label on the session's terminal (core/roles.js OWN), so neither a new name nor a new topic touches it; herdr-task
// tells the session (mods/tasks/bin/herdr_task/who.py). The roles used before, with what each is for, are Everywhere's
// "own_roles" in Skepr's settings, the last one given first.
import { div } from "gpui-kit";
import { v_flex, InputState, Input } from "gpui-base";
import { props, closeOverlay, openOverlay, theme, hc, shared, readTextFile, writeTextFile } from "herdr";
import { terminals } from "./live.js";
import { TEXT, H, RADIUS, menuRow, heading, dialogFooter, toast, plainError } from "./ui.js";
import { ROLE_MENU, ROLE_DIALOG } from "./core/menus.js";
import { LEADS, OWN, OWN_ABOUT, builtInRole, cleanAbout, cleanRole, isBuiltIn, leads, ownRole } from "./core/roles.js";
import { go } from "./repeat.js";
import { SKEPR_FILE } from "./coordinator.js";

// How many roles the menu remembers.
export const KEPT = 10;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

// Whether the person may give this session a role: it runs, and has no role from Skepr itself.
export const mayHaveRole = (k) => Boolean(k) && k.state === "live" && !builtInRole(k, { lead: leads(shared(LEADS), k) });
const sessionOf = () => { const k = terminals().find((x) => x.address === props()?.terminal); return mayHaveRole(k) ? k : null; };

// The roles used before: [{ name, about }], what a settings file holds of them.
export const rolesIn = (cfg) => (Array.isArray(cfg?.everywhere?.own_roles) ? cfg.everywhere.own_roles : [])
  .map((r) => ({ name: cleanRole(r?.name), about: cleanAbout(r?.about) })).filter((r) => r.name && !isBuiltIn(r.name)).slice(0, KEPT);

const readRoles = async () => { try { return rolesIn(JSON.parse((await readTextFile(SKEPR_FILE())) ?? "{}")); } catch { return []; } };

// Puts a role first in the list, as the window's settings change the file: read, change, write only if nobody changed it meanwhile.
// A file that isn't there is made; one that can't be read stays as it is.
async function keepRole(role) {
  for (let i = 0; i < 3; i++) {
    const raw = await readTextFile(SKEPR_FILE());
    let cfg = null;
    try { cfg = JSON.parse(raw ?? "{}"); } catch {}
    if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) throw new Error("The settings file can't be read.");
    const list = [role, ...rolesIn(cfg).filter((r) => !same(r.name, role.name))].slice(0, KEPT)
      .map(({ name, about }) => (about ? { name, about } : { name }));
    if (JSON.stringify(list) === JSON.stringify(cfg.everywhere?.own_roles)) return;
    const next = { ...cfg, version: 1, everywhere: { ...cfg.everywhere, own_roles: list } };
    try { await writeTextFile(SKEPR_FILE(), JSON.stringify(next, null, 2) + "\n", raw); return; } catch (e) { if (i === 2) throw e; }
  }
}

const label = async (address, role) => {
  const r = await hc(["label", address, `${OWN}=${role?.name ?? ""}`, `${OWN_ABOUT}=${role?.about ?? ""}`]);
  if (r.code !== 0) throw new Error(r.stderr);
};

// Gives a session a role ({ name, about }), or takes it away (null). The label first: it is the role; then the list.
async function giveRole(k, role) {
  if (!k) return void toast({ title: "The role wasn't changed", body: "That session has ended, or Skepr gives it a role itself.", level: "error" });
  try {
    await label(k.address, role);
  } catch (e) {
    return void toast({ title: "The role wasn't changed", body: plainError(e), level: "error" });
  }
  if (!role) return;
  // The other sessions with this role hear the new words for it too.
  await Promise.all(terminals().filter((x) => x.address !== k.address && mayHaveRole(x) && same(ownRole(x) ?? "", role.name)
    && cleanAbout(x.labels?.[OWN_ABOUT]) !== role.about).map((x) => label(x.address, { name: ownRole(x), about: role.about }).catch(() => {})));
  await keepRole(role).catch((e) => toast({ title: `${role.name} isn't in the list of roles`, body: plainError(e), level: "warning" }));
}

export class RoleMenu {
  init(_props, cx) {
    this.at = 0;
    this.used = [];
    this.handle = cx.focus_handle();
    this.handle.focus();
    go(cx, async (cx) => { this.used = await readRoles(); cx.notify(); });
  }

  // The rows: { label, icon, check, role } or, with `open`, one that opens the dialog; line: a line over it.
  rows() {
    const k = sessionOf(), own = ownRole(k);
    const mine = own && { name: own, about: cleanAbout(k.labels?.[OWN_ABOUT]) };
    const list = this.used.map((r) => (mine && same(r.name, own) ? mine : r));
    if (mine && !list.includes(mine)) list.unshift(mine);
    return [
      { label: ROLE_MENU.none, check: !own, role: null },
      ...list.map((r, i) => ({ label: r.name, check: r === mine, role: r, line: i === 0 })),
      { label: ROLE_MENU.add, icon: "mods/workspace-chrome/plus.svg", open: {}, line: true },
      ...(mine ? [{ label: ROLE_MENU.edit, icon: "mods/workspace-chrome/square-pen.svg", open: { edit: true } }] : []),
    ];
  }

  choose(row, cx) {
    if (!row || this.busy) return;
    const { overlay, terminal } = props();
    if (row.open) {
      closeOverlay(overlay);
      openOverlay({ mod: "menu-tasks", kind: "dialog", width: 400, height: row.open.edit ? 206 : 268, props: { view: "role-new", terminal, ...row.open } });
      return;
    }
    if (row.check) return void closeOverlay(overlay);
    // The popup goes once it is done: work begun in an overlay ends with it.
    this.busy = true;
    const k = sessionOf();
    cx.spawn(async () => { try { await giveRole(k, row.role); } finally { closeOverlay(overlay); } });
  }

  draw() {
    const t = theme(), rows = this.rows();
    this.at = Math.min(this.at, rows.length - 1);
    return v_flex().id("role-menu").track_focus(this.handle).w_full().min_h(0).p(5).bg(t.popover).text_size(TEXT.body)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % rows.length;
        else if (e.key === "up") this.at = (this.at + rows.length - 1) % rows.length;
        else if (e.key === "enter") this.choose(rows[this.at], cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .child(div().px(8).child(heading(ROLE_MENU.title)))
      .children(rows.map((row, i) => v_flex()
        .when(Boolean(row.line), (el) => el.child(div().mx(8).my(4).h(1).bg(t.border)))
        .child(menuRow(`role-${i}`, row.label, { icon: row.icon ?? null, check: row.check ?? null, onClick: (_e, cx) => this.choose(row, cx) })
          .when(i === this.at, (el) => el.bg(t.selected)))));
  }
}

export class RoleDialog {
  init(_props, cx) {
    this.edit = props()?.edit === true;
    this.handle = cx.focus_handle();
    this.error = "";
    const k = sessionOf();
    this.role = ownRole(k);
    this.used = [];
    const loaded = readRoles().then((r) => { this.used = r; });
    this.loaded = loaded;
    this.name = this.edit ? null : this.field(ROLE_DIALOG.nameHint, "", cx);
    this.about = this.field(ROLE_DIALOG.aboutHint, this.edit ? cleanAbout(k?.labels?.[OWN_ABOUT]) : "", cx);
    const first = this.name ?? this.about;
    first.focus();
    cx.timer.after(300, () => first.focus());
  }

  field(placeholder, value, cx) {
    const input = InputState.new({ placeholder, value });
    input.on("submit", (_e, cx) => this.save(cx));
    input.on("change", (_e, cx) => { this.error = ""; cx.notify(); });
    input.on("focus", (_e, cx) => { this.on = input; cx.notify(); });
    input.on("blur", (_e, cx) => { if (this.on === input) this.on = null; cx.notify(); });
    return input;
  }

  close() { this.name?.release(); this.about.release(); }

  save(cx) {
    if (this.busy) return;
    const name = this.edit ? this.role : cleanRole(this.name.value()), about = cleanAbout(this.about.value());
    this.error = !name ? ROLE_DIALOG.empty : isBuiltIn(name) ? ROLE_DIALOG.builtIn : "";
    if (this.error) return void cx.notify();
    this.busy = true;
    const { overlay } = props(), k = sessionOf();
    cx.spawn(async () => {
      try {
        await this.loaded;
        // A role used before keeps what it is for, unless the person wrote it anew.
        const known = this.used.find((r) => same(r.name, name));
        await giveRole(k, { name: known?.name ?? name, about: about || (this.edit ? "" : known?.about ?? "") });
      } finally { closeOverlay(overlay); }
    });
  }

  draw() {
    const t = theme(), p = props() ?? {};
    const words = (s, top) => div().pt(top).pb(4).text_size(TEXT.label).text_color(t.muted).child(s);
    const box = (input) => Input.new(input).h(H.lg).px(10).rounded(RADIUS.control).border_1().border_color(this.on === input ? t.accent : t.input)
      .bg(t.background).text_size(TEXT.body).text_color(t.foreground);
    return v_flex().id("role-dialog").track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") closeOverlay(p.overlay);
        else if (e.key === "tab" && this.name) (this.on === this.name ? this.about : this.name).focus();
        else return;
        cx.stop_propagation();
      })
      .size_full().min_h(0).p(18).bg(t.popover).text_size(TEXT.body).text_color(t.foreground)
      .child(div().text_size(TEXT.title).font_semibold().truncate().child(this.edit ? ROLE_DIALOG.editTitle(this.role ?? "") : ROLE_DIALOG.title))
      .when(Boolean(this.name), (el) => el.child(words(ROLE_DIALOG.name, 16)).child(box(this.name)))
      .child(words(ROLE_DIALOG.about, this.name ? 12 : 16)).child(box(this.about))
      // On a line of its own: beside the buttons there is no room for it.
      .child(div().id("role-error").flex_1().min_h(12).pt(8).text_size(TEXT.label).text_color(t.foreground).child(this.error))
      .child(dialogFooter({ onCancel: () => closeOverlay(p.overlay),
        primary: { id: "role-save", label: this.edit ? ROLE_DIALOG.editSave : ROLE_DIALOG.save, disabled: Boolean(this.busy), onClick: (_e, cx) => this.save(cx) } }));
  }
}
