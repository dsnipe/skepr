// Settings: Skepr's settings window (the sidebar foot's Settings; lib/ui.js openSettings): General, Agents, Tasks,
// Autopilot (while its experiment is on), Machines, Phone & web and Secrets. Herdr's own settings are a link under the
// pages. Props: { space?: that space's own settings, section? }.
// Two levels (docs/settings.md): Every space, the default, and one space's own. A picker over the pages says whose these are
// and changes it; "Space settings…" in a space's sidebar menu opens the window on that space, which has only the pages it can
// set. There only a row set for it says so ("Set for this space · Reset"); for every space, a row some spaces set their own of
// says so in one dim line that lists them. A page's rows, their order and what is folded under Advanced: core/settings.js PAGES.
// Machine-only settings are rows under Machines; values
// a machine set for everything before (the old machine scope) still apply and show there, with Reset.
// Writes ~/.config/skepr/settings.json at once, no Save step (coordinator.js documents the shape;
// herdr-task reads it too). Other machines get their share pushed (pushRemotes) for their
// herdr-task. Agents use the chat's own model button (settings.js and agent.js from lib/).
// The window draws its own frame (frame: "none"), most of Herdr's height, at most 900.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, TextareaState, Textarea, InputState, Input } from "gpui-base";
import { props, theme, machines, home, exec, readTextFile, writeTextFile, closeOverlay, openOverlay, shared, setShared, run, updates } from "herdr";
import { spaces, inRender } from "./live.js";
import { SKEPR_FILE, SKEPR_DEFAULTS, LOCAL_MACHINE, skeprFor, skeprLayers, machineOfSpace } from "./coordinator.js";
import * as models from "./settings.js";
import { addonRow, stripRow, switchRow, usageRow } from "./layout.js";
import { flip, manifest, on as addonOn } from "./addons.js";
import { note } from "./usage.js";
import { keptDue, secretsInit, secretsSection } from "./secrets-section.js";
import { baseDue, baseInit, baseRow } from "./base-branch.js";
import { branchInit, branchRow } from "./branch-names.js";
import { feedbackRow } from "./feedback.js";
import { releaseDue, releaseInit, releaseRows } from "./release-rows.js";
import { dictationDue, dictationInit, dictationSection } from "./dictation-section.js";
import { autopilotInit, autopilotSection, autopilotFlush } from "./autopilot-section.js";
import { spaceName } from "./core/spaces.js";
import { NOTIFY, NOTIFY_DEFAULT, notifyMachine, notifyMachineOwn, notifyOf, notifyOwn, notifyEverywhere,
  setNotifyEverywhere, setNotifyMachine, setNotify } from "./notify.js";
import { machinesSection } from "./machines-section.js";
import { flagsInit, flagsRows } from "./flags.js";
import { TEXT, RADIUS, H, button, link, toggleSwitch, segmented, menuRow } from "./ui.js";
import { webDue, webSection } from "./web-section.js";
import { SH } from "./core/paths.js";
import { every, go } from "./repeat.js";
import { dirs } from "./dirs.js";
import { guardStart } from "./host-full-view.js";
// Every page's, row's and button's words, and the rows' choices: core/settings.js, shared with the web app.
// herdr-task's merge policy (MERGE): "ask" waits for the person's Accept (which merges), the others merge without it.
// NOTES: the command run in each new worktree before its agent (tasks.setup: herdr-task runs it in the agent's
// terminal), then what a task's agent is told to do first and last (tasks.start_notes / finish_notes): herdr-task
// puts those into its starting prompt; then the command Herdr runs once a task is done (tasks.accept_command,
// after_accept.py).
import { SECTIONS, PAGES, groupKeys, pagesOf, pageId, ADVANCED, foldWords, ROLES, NOTES, MERGE, MERGE_REBASE, MUST_FIX, ROUNDS, ARCHIVE, ABOUT, BACKUP, REACTIONS, reactionsNow, SUGGESTIONS, COMEBACK,
  upgradeReactions, NOTIFY_TITLE, NOTIFY_ABOUT, TITLE, SPACE_TITLE, EVERYWHERE, PICKER, HERDR_SETTINGS, CHANGED_HERE, RESET, EDIT_INSTRUCTIONS, USE_OTHER_CLI, LOADING_AGENTS, SAVED,
  spacesOwn, otherCliWords, backupProblem, notifyMachineAbout, machineLabel, TASK_ROWS, REVIEW, STEPS, FLAGS, BRANCH, reviewWords, stepsWords, flagsWords, wordFor, DEFAULTS } from "./core/settings.js";

const I = (name) => `mods/skepr-settings/${name}.svg`;
// A page's title, and a Tasks row's (by its key, section.field).
const page = (id) => SECTIONS.find((s) => s.id === id).title;
const rowTitle = (key) => TASK_ROWS.find(([s, f]) => `${s}.${f}` === key)[2];
const TEMPLATES = () => dirs().templates;   // where herdr-core reads them ($XDG_CONFIG_HOME's when set: #1182)
const CLI_CHECK = () => dirs()["cli-check"];
const tilde = (p) => (p && p.startsWith(home() + "/") ? "~" + p.slice(home().length) : p ?? "");
const machineKeys = () => [LOCAL_MACHINE, ...machines().filter((m) => m.name && !m.temporary).map((m) => m.name)];
const spaceById = (id) => spaces().find((s) => s.id === id);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// A short choice's options, with a value set before that isn't one of them kept in its place.
const withValue = (opts, v, words) => (opts.some(([k]) => k === v) ? opts : [...opts, [v, words(v)]].sort((a, b) => a[0] - b[0]));
const daysWord = (d) => plural(d, "day", "days");
const roundsWord = (n) => plural(n, "round", "rounds");
// A pushed copy's mark: a machine whose file lacks it keeps its own settings, and is left alone.
// Its settings file wherever that machine keeps it (its Skepr folders, or ~/.herdr on an older one: core/paths.js SH).
const PUSH = `${SH}f="$SHEP_SETTINGS"; mkdir -p "$(dirname "$f")" || exit 1
if [ -f "$f" ] && ! grep -q '"pushed_from"' "$f"; then echo own; exit 0; fi
if [ -f "$f" ] && [ "$(cat "$f")" = "$1" ]; then exit 0; fi
umask 077; printf '%s\n' "$1" > "$f.tmp" && mv "$f.tmp" "$f"`;

export default class SkeprSettings extends View {
  init(_props, cx) {
    const p = props() ?? {};
    // null: Everywhere; else the space whose own settings these are.
    this.scope = p.space && spaceById(p.space) ? p.space : null;
    const want = pageId(p.section, this.scope); // older openers still name pages that moved
    this.section = this.shows(want) ? want : this.first();
    // Usage log (lib/usage.js): Settings opened, and each page shown.
    note("view", { view: "settings", section: this.section, ...(this.scope ? { space: this.scope } : {}) });
    this.listOpen = null; // the row whose "N spaces set their own" list is open
    // What is open on the page: a row's own rows ("review", "steps", "flags"), Advanced ("fold-tasks").
    this.opened = {};
    // The picker over the pages: open or not, and its Find box (shown once there are many spaces).
    this.levelOpen = false;
    this.levelFind = InputState.new({ placeholder: PICKER.find });
    this.levelFind.on("change", (_e, cx) => cx.notify());
    this.kept = {}; // machine -> true: it keeps its own settings file, so pushes skip it
    this.cfg = {};
    this.raw = null;
    this.data = null; // the agents on offer (settings.js loadChoices)
    this.roles = {}; // role -> { sel, data, saved }: the model buttons' state for this scope
    this.folders = {}; // space id -> its task folder (repo root)
    this.handle = cx.focus_handle();
    this.handle.focus();
    // Secrets: its boxes and list (secrets-section.js); a space's settings add for that space.
    this.sec = secretsInit(cx);
    this.secFor();
    // Tasks > Base branch, a space's (base-branch.js).
    this.boxSaves = new Set();
    this.bb = baseInit(this);
    // Tasks > Branch names, Everywhere's or a space's (branch-names.js).
    this.bn = branchInit(this);
    // What these pages ask while they are drawn comes after that draw. Herdr redraws a mod for its own notify() and for
    // shared keys it read, not for another mod's changes, so the answer is looked for here.
    every(cx, 1000, (cx) => {
      if (this.section === "web" ? webDue() : this.section === "secrets" ? keptDue() : this.section === "general" ? releaseDue(this) : this.section === "dictation" ? dictationDue(this) : baseDue(this)) cx.notify();
    });
    // Settings › Dictation (dictation-section.js).
    dictationInit(this, cx);
    // Settings › General's version and Update (release-rows.js).
    releaseInit(this, cx);
    // Autopilot: one setting for every space, kept by herdr-task (autopilot-section.js).
    this.ap = autopilotInit(this, cx);
    // Tasks > Extra CLI flags (flags.js).
    this.fl = flagsInit(this);
    // The add-ons' words and what each needs (lib/addons.json, layout.js).
    this.addons = null;
    go(cx, async (cx) => { this.addons = await manifest(); cx.notify(); });
    // The notes' text boxes (and Before the agent starts' command): saved a moment after typing stops, on leaving the box, and on
    // close; "Saved" shows dim for a moment after.
    this.notes = {};
    for (const n of NOTES) {
      // No built-in placeholder: it draws in the text's color. noteRow() draws the example, dim.
      const note = (this.notes[n.id] = { box: TextareaState.new({ placeholder: "" }), saved: "", gen: 0, savedAt: 0 });
      note.box.set_auto_grow(3, 10);
      note.box.on("change", (_e, cx) => {
        const gen = ++note.gen;
        cx.notify(); // the example shows only while the box is empty
        cx.timer.after(500, (cx) => { if (gen === note.gen) this.saveNotes(cx); });
      });
      note.box.on("focus", (_e, cx) => { this.noteFocus = n.id; cx.notify(); });
      note.box.on("blur", (_e, cx) => { this.noteFocus = null; this.saveNotes(cx); });
    }
    cx.spawn(async (cx) => {
      await this.load();
      try { this.data = await models.loadChoices(null); } catch { this.data = null; }
      this.resetRoles();
      this.resetNotes();
      if (this.scope) await this.folderOf(this.scope);
      cx.notify();
      await this.pushRemotes();
      cx.notify();
    });
  }

  // The pages this scope has, and whether one shows in it.
  pages(scope = this.scope) { return pagesOf(scope, addonOn("autopilot")); }
  shows(id, scope = this.scope) { return this.pages(scope).some((s) => s.id === id); }
  first(scope = this.scope) { return this.pages(scope)[0].id; }

  async load() {
    this.raw = await readTextFile(SKEPR_FILE()).catch(() => null);
    try { this.cfg = this.raw ? JSON.parse(this.raw) : {}; } catch { this.cfg = {}; }
    // SHEP-42's assistant.reactions read as agents.reactions: the next change writes it there
    upgradeReactions(this.cfg);
    // Each machine's CLIs, installed and signed in: herdr-task's scheduler checks every 15 minutes.
    try { this.clis = JSON.parse((await readTextFile(CLI_CHECK())) ?? "{}")?.machines ?? {}; } catch { this.clis = {}; }
  }

  // Changes the file as an agent would: read, change, write only if nobody changed it meanwhile.
  change(edit, cx) {
    cx.spawn(async (cx) => { await this.apply(edit); cx.notify(); });
  }

  // Other machines' herdr-task read their own ~/.config/skepr/settings.json: each gets Everywhere, its
  // machine's and its spaces' (by their ids there), marked so it knows which machine it is.
  // A file there without the mark is that machine's own (its own Herdr window): left alone.
  // Unreachable machines are skipped; the next change or opening catches them up.
  // One push at a time: changes made meanwhile go out in one more push after it.
  pushRemotes() {
    if (this.pushing) { this.pushAgain = true; return this.pushing; }
    this.pushing = Promise.all(machineKeys().filter((m) => m !== LOCAL_MACHINE).map(async (m) => {
      const spacesThere = Object.fromEntries(Object.entries(this.cfg.spaces ?? {})
        .filter(([id]) => machineOfSpace(id) === m).map(([id, v]) => [id.split("/").pop(), v]));
      const body = JSON.stringify({ version: 1, pushed_from: "herdr-app", here: m, everywhere: this.cfg.everywhere ?? {},
        machines: this.cfg.machines?.[m] ? { [m]: this.cfg.machines[m] } : {}, spaces: spacesThere,
        // The planner link (herdr-task planner): the machine it names needs it, and "new tasks go to the plan" is each
        // machine's own to read. No secrets: those are in that machine's Keychain.
        ...(this.cfg.planner ? { planner: this.cfg.planner } : {}) }, null, 2);
      const r = await exec("sh", ["-c", PUSH, "sh", body], { on: m }).catch(() => null);
      if (r?.code === 0) this.kept[m] = r.stdout.trim() === "own";
    })).finally(() => {
      this.pushing = null;
      if (this.pushAgain) { this.pushAgain = false; this.pushRemotes(); }
    });
    return this.pushing;
  }

  // One change at a time: two at once (boxes left together) would read the same file, and the later write lose the first.
  apply(edit) {
    const p = (this.applying ?? Promise.resolve()).then(() => this.applyNow(edit));
    this.applying = p.catch(() => {});
    return p;
  }

  async applyNow(edit) {
    for (let i = 0; i < 3; i++) {
      await this.load();
      const next = JSON.parse(JSON.stringify(this.cfg));
      next.version = 1;
      edit(next);
      try {
        await writeTextFile(SKEPR_FILE(), JSON.stringify(next, null, 2) + "\n", this.raw);
        this.cfg = next;
        this.pushRemotes();
        return true;
      } catch {}
    }
    return false;
  }

  // The object a scope writes to: everywhere, or the space's entry (with its folder, name and
  // machine).
  target(next, scope = this.scope) {
    if (!scope) return (next.everywhere ??= {});
    const s = spaceById(scope);
    next.spaces ??= {};
    const own = (next.spaces[scope] ??= {});
    own.folder = this.folders[scope] ?? s?.folder ?? own.folder;
    own.name = s?.name ?? own.name;
    if (s?.machine) own.machine = s.machine;
    return own;
  }

  // The object a scope holds now, if any (for Reset).
  layerOf(cfg, scope = this.scope) {
    return scope ? cfg.spaces?.[scope] : cfg.everywhere;
  }

  drop(own, key, field) {
    if (!own) return;
    if (!field) delete own[key];
    else if (own[key] && typeof own[key] === "object") { delete own[key][field]; if (!Object.keys(own[key]).length) delete own[key]; }
  }

  // As Skepr's: setting what this scope would inherit anyway unsets it, so it follows again.
  // Autopilot's Everywhere is always written: what it inherits is this machine's from before, and
  // another machine's may differ.
  set(key, field, value, cx) {
    const follows = !(key === "autopilot" && !this.scope) && JSON.stringify(value) === JSON.stringify(this.inherited(key, field).value);
    this.change((next) => {
      if (follows) return this.drop(this.layerOf(next), key, field);
      const tg = this.target(next);
      if (field) tg[key] = { ...(tg[key] ?? {}), [field]: value };
      else tg[key] = value;
    }, cx);
  }

  // As set, for a value typed in a box, into the scope it was typed for (the window may show another by now); undefined
  // resets it. Resolves once it is in the file.
  put(key, field, value, scope) {
    const follows = value === undefined || JSON.stringify(value) === JSON.stringify(this.chain(key, field, scope).slice(1).find((x) => x.value !== undefined)?.value);
    return this.apply((next) => {
      if (follows) return this.drop(this.layerOf(next, scope), key, field);
      const tg = this.target(next, scope);
      tg[key] = { ...(tg[key] ?? {}), [field]: value };
    });
  }

  // The boxes still typed in (branch names, base branch, CLI flags), saved where each belongs as they are left.
  saveBoxes() {
    for (const b of [this.bn, this.bb, ...Object.values(this.fl)]) if (b.focus) { b.focus = false; b.save(); }
  }

  // A box's save under way: the window waits for it before it closes.
  track(saving) {
    const p = saving.catch(() => {}).finally(() => this.boxSaves.delete(p));
    this.boxSaves.add(p);
    return p;
  }

  // Reset: this scope's own value goes, and what it inherits applies again.
  reset(key, field, cx) {
    cx.spawn(async (cx) => {
      await this.apply((next) => { for (const f of Array.isArray(field) ? field : [field]) this.drop(this.layerOf(next), key, f); });
      if (!field) this.resetRoles();
      if (key === "tasks" && Array.isArray(field)) this.resetNotes();
      cx.notify();
    });
  }

  valueIn(obj, key, field) {
    const o = obj?.[key];
    if (!field) return o ?? undefined;
    return o && typeof o === "object" && o[field] != null ? o[field] : undefined;
  }

  // Where a scope's value comes from, most specific first, ending with the default:
  // [{ level, key, value }] (value undefined: that layer sets none). A space reads its own, then
  // its machine's (only values set before machine scope went), then Everywhere's.
  chain(key, field, scope = this.scope) {
    const out = skeprLayers(this.cfg, scope).map((l) => ({ level: l.level, key: l.key, value: this.valueIn(l.obj, key, field) }));
    // Autopilot's default: what Everywhere had before Settings kept it (autopilot-section.js)
    const dflt = key === "autopilot" ? this.ap?.base?.[field] ?? null : field ? SKEPR_DEFAULTS[key]?.[field] ?? null : null;
    out.push({ level: "default", key: null, value: dflt });
    return out;
  }

  // What a setting would be without this scope's own value.
  inherited(key, field) {
    return this.chain(key, field).slice(1).find((x) => x.value !== undefined);
  }

  scopeName(scope = this.scope) {
    if (!scope) return EVERYWHERE;
    // As the sidebar calls it (core/spaces.js): never "~".
    const s = spaceById(scope);
    return s ? spaceName(s, { home: home(), named: Boolean(s.named) }) : this.cfg.spaces?.[scope]?.name ?? "This space";
  }

  // The spaces that set their own value for a setting: [{ id, name }].
  ownSpaces(key, field) {
    return Object.entries(this.cfg.spaces ?? {}).filter(([, v]) => this.valueIn(v, key, field) !== undefined)
      .map(([id, v]) => ({ id, name: spaceById(id) ? this.scopeName(id) : v?.name ?? id }));
  }

  // A row's scope facts (scopeLine() draws them): in a space, whether it's set there; for every space, which spaces set
  // their own. field: one, or several (a row that opens the rows of each).
  scoped(key, field, reset = null) {
    const fields = Array.isArray(field) ? field : [field];
    const id = `${key}-${fields.join("-") || "all"}`;
    if (!this.scope) {
      const seen = new Map(fields.flatMap((f) => this.ownSpaces(key, f)).map((o) => [o.id, o]));
      return { id, others: [...seen.values()] };
    }
    return { id, mine: fields.some((f) => this.isOwn(key, f)), reset: reset ?? ((cx) => this.reset(key, field, cx)) };
  }

  isOwn(key, field) {
    return Boolean(this.scope) && this.valueIn(this.layerOf(this.cfg), key, field) !== undefined;
  }

  // Into a space's own settings (null: every space's). A page it doesn't have goes to its first.
  pickScope(id, cx) {
    const saving = Promise.all([this.flushNotes(), autopilotFlush(this)]);
    this.saveBoxes(); // on their own: checking one can take seconds, and the page doesn't wait for it
    this.scope = id;
    this.listOpen = null;
    this.levelOpen = false;
    this.section = pageId(this.section, id);
    if (!this.shows(this.section)) this.section = this.first();
    this.secFor();
    this.handle.focus();
    cx.spawn(async (cx) => { await saving; if (id) await this.folderOf(id); await this.load(); this.resetRoles(); this.resetNotes(); cx.notify(); });
  }

  // Secrets' Add is for the space whose settings these are, else Everywhere.
  secFor() {
    this.sec.scope = this.scope ? { scope: "space", machine: null, space: this.scope } : { scope: "everywhere", machine: null, space: null };
  }

  // A space's task folder (its repo root), on its own machine.
  async folderOf(id) {
    const s = spaceById(id);
    if (!s || this.folders[id]) return;
    const r = await exec("git", ["-C", s.folder || home(), "rev-parse", "--show-toplevel"], { on: s.machine ?? null }).catch(() => null);
    this.folders[id] = r?.code === 0 ? r.stdout.trim() : s.folder;
  }

  // The CLI a worker runs here, and the other one (an unset Reviewer and Backup use it).
  otherCli() {
    const worker = skeprFor(this.cfg, this.scope).worker?.agent ?? "claude";
    return worker === "codex" ? "claude" : "codex";
  }

  // The model buttons start from what applies in this scope. An unset role shows what runs: the
  // CLI's own defaults, and for the Reviewer the other CLI's (its button says "Other CLI").
  resetRoles() {
    const eff = skeprFor(this.cfg, this.scope);
    for (const r of ROLES) {
      let sel = eff[r.id] ?? null;
      const unset = !sel;
      if (!sel && r.id === "reviewer" && this.data?.menus?.[this.otherCli()]) {
        const o = this.otherCli();
        sel = { agent: o, model: this.data.menus[o].models[0]?.id ?? null, effort: null, fast: false, perm: this.data.permDefault?.[o] ?? null };
      }
      sel ??= this.data?.defaults ?? null;
      this.roles[r.id] = { ...(this.roles[r.id] ?? {}), sel: sel ? { ...sel } : null, data: this.data, saved: JSON.stringify(sel), unset };
    }
  }

  // A model button's choice changed (it changes coord.sel itself): write it to this scope.
  saveRoles(cx) {
    for (const r of ROLES) {
      const c = this.roles[r.id];
      if (!c?.sel) continue;
      const now = JSON.stringify(c.sel);
      if (now === c.saved) continue;
      c.saved = now;
      c.unset = false;
      this.set(r.id, null, { ...c.sel }, cx);
    }
  }

  // The notes' boxes show what applies in this scope.
  resetNotes() {
    const k = skeprFor(this.cfg, this.scope).tasks;
    for (const n of NOTES) {
      const note = this.notes[n.id];
      note.saved = k[n.field] ?? "";
      note.box.set_value(note.saved);
    }
  }

  // Writes the notes changed since they were saved to `scope` (taken when called). Resolves with
  // the notes it wrote, when the last write is in the file.
  flushNotes(scope = this.scope) {
    const changed = NOTES.filter((n) => this.notes[n.id].box.value() !== this.notes[n.id].saved);
    if (!changed.length) return (this.writing ?? Promise.resolve()).then(() => []);
    const values = Object.fromEntries(changed.map((n) => [n.field, (this.notes[n.id].saved = this.notes[n.id].box.value())]));
    this.writing = this.apply((next) => { const tg = this.target(next, scope); tg.tasks = { ...(tg.tasks ?? {}), ...values }; });
    return this.writing.then((ok) => (ok ? changed.map((n) => n.id) : []));
  }

  // Saves the notes, then "Saved" beside each one written, for two seconds.
  saveNotes(cx) {
    cx.spawn(async (cx) => {
      const ids = await this.flushNotes();
      const at = Date.now();
      for (const id of ids) this.notes[id].savedAt = at;
      cx.notify();
      if (ids.length) cx.timer.after(2100, (cx) => cx.notify());
    });
  }

  resetNote(id, cx) {
    cx.spawn(async (cx) => {
      await this.apply((next) => this.drop(this.layerOf(next), "tasks", NOTES.find((n) => n.id === id).field));
      this.resetNotes();
      cx.notify();
    });
  }

  // Escape, a click beside the window, and Herdr's own close: a note or a box typed in a moment ago is still saved. The
  // window goes once it is: a closed one's calls are never answered.
  close() { return this.leave(); }

  // then: what comes right after it has closed.
  leave(then) {
    if (this.leaving) return this.leaving;
    const overlay = props().overlay;
    this.sec?.value.set_value("");
    this.saveBoxes();
    const saved = async () => {
      await Promise.all([this.flushNotes(), autopilotFlush(this)]);
      while (this.boxSaves.size) await Promise.all(this.boxSaves);
    };
    return (this.leaving = saved().finally(() => { this.leaving = null; closeOverlay(overlay); then?.(); }));
  }

  // A text file in an editor over this window (mods/coordinator's instructions view); this
  // window and the layout stay as they are.
  edit(f) {
    openOverlay({ mod: "coordinator", kind: "dialog", width: 760, height: 0.8, props: { view: "instructions", file: f.file, role: f.id, title: f.title } });
  }

  // Pieces --------------------------------------------------------------------

  title(t, text) {
    return div().pb(6).pr(32).text_size(TEXT.title).font_semibold().text_color(t.foreground).child(text);
  }

  // A small dim heading over a group of rows, in sentence case.
  heading(t, text) {
    return div().pt(22).pb(2).text_size(TEXT.label).font_medium().text_color(t.dim).child(text);
  }

  // One setting: its name and one line on the left, the control on the right, the scope line
  // (scoped(), or `under` as given) under the words, and `below` (a text box) under all of it.
  row(t, title, about, control, sc = null, below = null, under = null) {
    const line = under ?? (sc ? this.scopeLine(t, sc) : null);
    return v_flex().w_full().gap(10).py(12).border_b(1).border_color(t.border)
      .child(h_flex().w_full().gap(16).items_center()
        .child(v_flex().flex_1().min_w(0).gap(3)
          .child(div().text_size(TEXT.body).font_medium().text_color(t.foreground).child(title))
          .when(Boolean(about), (el) => el.child(typeof about === "string"
            ? div().text_size(TEXT.label).line_height("17px").text_color(t.dim).child(about) : about))
          .when(Boolean(line), (el) => el.child(line)))
        .when(Boolean(control), (el) => el.child(div().flex_none().child(control))))
      .when(Boolean(below), (el) => el.child(below));
  }

  // In a space: "Set for this space · Reset" where it is. For every space: "2 spaces set their own", which opens the list of
  // them (each opens its settings). Else nothing.
  scopeLine(t, sc) {
    const line = h_flex().gap(6).items_center().text_size(TEXT.label);
    if (this.scope) {
      return sc.mine
        ? line.child(div().text_color(t.accent).child(CHANGED_HERE)).child(div().text_color(t.dim).child("·"))
          .child(div().child(link(`reset-${sc.id}`, RESET, (_e, cx) => sc.reset(cx))))
        : null;
    }
    if (!sc.others?.length) return null;
    const open = this.listOpen === sc.id;
    const n = sc.others.length;
    return v_flex().gap(4)
      .child(line.child(link(`own-${sc.id}`, spacesOwn(n),
        () => { this.listOpen = open ? null : sc.id; })))
      .when(open, (el) => el.child(h_flex().flex_wrap().gap(12).children(sc.others.map((o) => spaceById(o.id)
        ? link(`own-${sc.id}-${o.id}`, o.name, (_e, cx) => this.pickScope(o.id, cx))
        : div().text_size(TEXT.label).text_color(t.dim).child(o.name)))));
  }

  // A row that is a button with its value in short; pressed, it opens its own rows under it.
  opens(t, id, title, about, words, sc, rows) {
    const open = Boolean(this.opened[id]);
    const control = h_flex().id(`open-${id}`).h(H.sm).pl(8).pr(6).gap(6).items_center().rounded(RADIUS.control).border_1().border_color(t.input).bg(t.background)
      .cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); this.opened[id] = !open; cx.notify(); })
      .child(div().max_w(260).truncate().text_size(TEXT.label).text_color(t.foreground).child(words))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim));
    return this.row(t, title, about, control, sc, open ? v_flex().w_full().pl(14).border_l(2).border_color(t.border).children(rows()) : null);
  }

  // A page: its title, its groups of rows (core/settings.js PAGES says which, in which order), and at the end the rare ones
  // folded under Advanced. rows: each row's element (or several) by key; changed: the titles of the folded ones that aren't
  // the default. between: what stands after the folded rows (Machines' own blocks).
  grouped(t, id, rows, changed = [], between = []) {
    const p = PAGES[id], of = (keys) => keys.flatMap((k) => rows[k] ?? []);
    const el = v_flex().child(this.title(t, page(id)));
    for (const g of p.groups) {
      const list = of(groupKeys(g, this.scope));
      if (list.length) el.when(Boolean(g.title), (x) => x.child(this.heading(t, g.title))).children(list);
    }
    if (p.advanced) {
      const open = Boolean(this.opened[`fold-${id}`]);
      el.child(h_flex().id(`fold-${id}`).w_full().mt(14).h(38).px(10).gap(8).items_center().rounded(RADIUS.card).bg(t.raised).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { cx.stop_propagation(); this.opened[`fold-${id}`] = !open; cx.notify(); })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.muted))
        .child(div().flex_none().text_size(TEXT.body).font_medium().text_color(t.foreground).child(ADVANCED))
        .child(div().flex_1().min_w(0).flex().justify_end().child(div().truncate().text_size(TEXT.label).text_color(changed.length ? t.accent : t.dim).child(foldWords(id, changed)))));
      if (open) el.children(of(p.advanced));
    }
    return el.children(between);
  }

  stepper(t, id, value, onMinus, onPlus) {
    const b = (k, label, f) => div().id(`${id}-${k}`).w(H.sm).h_full().flex().items_center().justify_center().cursor_pointer()
      .text_size(TEXT.body).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(f).child(label);
    return h_flex().h(H.sm).items_center().rounded(RADIUS.control).border_1().border_color(t.input).bg(t.background).overflow_hidden()
      .child(b("minus", "−", onMinus))
      .child(div().min_w(48).px(6).text_size(TEXT.label).text_color(t.foreground).flex().justify_center().whitespace_nowrap().child(String(value)))
      .child(b("plus", "+", onPlus));
  }

  // Sections -------------------------------------------------------------

  // General: what reaches you, the left panel and tabs, the features and what is kept (layout.js); one for every space.
  general(t, cx) {
    return this.grouped(t, "general", { ...this.notifyRows(t), "projects.strip": stripRow(this, t, cx), "window.topics": switchRow(this, t, "topics"),
      ...Object.fromEntries(["projects", "artifacts", "voice", "calls", "browser", "autopilot", "insights"].map((id) => [`addon.${id}`, addonRow(this, t, id) ?? []])),
      "addon.usage": usageRow(this, t) ?? [], "agents.feedback": feedbackRow(this, t), ...releaseRows(this, t) });
  }

  // Messages from Assistants (notify.js): what reaches you from a space's Assistant. A space's own is set in its settings or
  // its sidebar menu.
  notifyRows(t) {
    const sc = this.scope;
    const st = shared("notify") ?? {};
    const value = sc ? notifyOf(sc) : notifyEverywhere();
    const pick = (v) => (sc ? setNotify(sc, v) : setNotifyEverywhere(v));
    const facts = sc
      ? { id: "notify", mine: notifyOwn(sc), reset: (cx) => { setNotify(sc, null); cx.notify(); } }
      : { id: "notify", others: Object.entries(st.spaces ?? {}).filter(([, v]) => NOTIFY.includes(v))
          .map(([id]) => ({ id, name: spaceById(id)?.name ?? id })) };
    // Machines that set their own before machine scope went: still applied, shown with Reset.
    const ownMachines = sc ? [] : Object.entries(st.machines ?? {}).filter(([, v]) => NOTIFY.includes(v));
    return { notify: this.row(t, NOTIFY_TITLE, NOTIFY_ABOUT, segmented("notify", NOTIFY.map((v) => [v, v]), value, (v) => pick(v)), facts),
      "notify.machine@": ownMachines.map(([key, v]) => this.row(t, machineLabel(key), notifyMachineAbout(v),
        button(`notify-reset-${key}`, RESET, { kind: "plain", onClick: () => setNotifyMachine(key, null) }))) };
  }

  agents(t, cx) {
    this.saveRoles(cx);
    return this.grouped(t, "agents", { ...Object.fromEntries(ROLES.map((r) => [`role.${r.id}`, this.roleRow(t, r, cx)])), "backup.agent": this.backupRow(t),
      "window.assistant": this.scope ? [] : switchRow(this, t, "assistant"), "agents.reactions": this.reactionsRow(t),
      "agents.suggestions": this.suggestionsRow(t), "agents.comeback": this.comebackRow(t) ?? [], "agents.feedback": feedbackRow(this, t) });
  }

  // A role: its model button and, for every space, "Instructions" (the same for all of them).
  // An unset Reviewer's button says what runs: "Other CLI (Codex)".
  roleRow(t, r, cx) {
    const c = this.roles[r.id];
    const label = r.id === "reviewer" && c?.unset ? otherCliWords(this.otherCli()) : undefined;
    const control = h_flex().gap(8).items_center()
      .child(c?.sel ? models.modelButton(t, c, { label }, cx) : div().text_size(TEXT.label).text_color(t.dim).child(LOADING_AGENTS))
      .when(!this.scope && r.id === "reviewer" && c && !c.unset,
        (el) => el.child(button("reviewer-other", USE_OTHER_CLI, { kind: "plain", onClick: (_e, cx) => this.reset("reviewer", null, cx) })))
      .when(!this.scope, (el) => el.child(button(`edit-${r.id}`, EDIT_INSTRUCTIONS,
        { onClick: () => this.edit({ id: r.id, title: r.told, file: `${TEMPLATES()}/${r.file}` }) })));
    return this.row(t, r.title, r.about, control, this.scoped(r.id, null));
  }

  // Emoji reactions, one row over the agents' (herdr-task's reactions.py) and yours (the "reactions" add-on: the smiley
  // button): both are set at once; the two set differently before read as on, and the line says who reacts. A space's own is
  // its agents' alone.
  reactionsRow(t) {
    const agents = skeprFor(this.cfg, this.scope).agents.reactions !== false;
    if (this.scope) {
      return this.row(t, REACTIONS.title, REACTIONS.space,
        toggleSwitch("reactions", agents, (next, _e, cx) => this.set("agents", "reactions", next, cx)), this.scoped("agents", "reactions"));
    }
    const now = reactionsNow(agents, addonOn("reactions"));
    return this.row(t, REACTIONS.title, now.about, toggleSwitch("reactions", now.on, (next, _e, cx) => {
      const keep = flip("reactions", next);
      this.change((cfg) => {
        const all = (cfg.everywhere ??= {});
        keep(all);
        if (next) this.drop(all, "agents", "reactions"); // on is the default
        else all.agents = { ...(all.agents ?? {}), reactions: false };
      }, cx);
    }), this.scoped("agents", "reactions"));
  }

  // Suggest my next message (SHEP-186): an agent's guess at what you'd say next, greyed out in the box.
  suggestionsRow(t) {
    const on = skeprFor(this.cfg, this.scope).agents.suggestions !== false;
    return this.row(t, SUGGESTIONS.title, SUGGESTIONS.about,
      toggleSwitch("suggestions", on, (next, _e, cx) => this.set("agents", "suggestions", next, cx)), this.scoped("agents", "suggestions"));
  }

  // Your own sessions after a restart (herdr-task's comeback.py): one for every space, so on Everywhere only.
  comebackRow(t) {
    if (this.scope) return null;
    const on = skeprFor(this.cfg, null).agents.comeback !== false;
    return this.row(t, COMEBACK.title, COMEBACK.about,
      toggleSwitch("comeback", on, (next, _e, cx) => this.set("agents", "comeback", next, cx)), this.scoped("agents", "comeback"));
  }

  // Backup (herdr-task's takeover.py): the other CLI takes over a task, once, when its agent
  // can't go on. One switch: on is unset (the other CLI), off is "off". A value set before to a
  // named CLI still applies, and shows as on. A machine where the other CLI can't is one dim line.
  backupRow(t) {
    const chain = this.chain("backup", "agent");
    const value = chain.find((x) => x.value !== undefined)?.value ?? null;
    const on = value !== "off";
    const other = value && value !== "off" ? value : this.otherCli();
    // The machines this scope reaches (the check names this computer ""): all of them for Everywhere.
    const m = this.scope ? machineOfSpace(this.scope) : null;
    const problem = on ? backupProblem(this.clis, m, other) : "";
    const about = BACKUP.about(other, other === "codex" ? "claude" : "codex");
    // Turning it on follows what it would get anyway when that is on, else names the other CLI.
    const flip = (_next, _e, cx) => {
      if (on) return this.set("backup", "agent", "off", cx);
      const inh = this.inherited("backup", "agent").value;
      this.set("backup", "agent", inh !== "off" ? inh : this.otherCli(), cx);
    };
    return this.row(t, BACKUP.title, problem ? v_flex().gap(2)
      .child(div().text_size(TEXT.label).line_height("17px").text_color(t.dim).child(about))
      .child(div().text_size(TEXT.label).line_height("17px").text_color(t.dim).child(problem)) : about,
      toggleSwitch("backup", on, flip), this.scoped("backup", "agent"));
  }

  tasks(t) {
    const k = skeprFor(this.cfg, this.scope).tasks;
    const step = (field, d, lo, hi) => (_e, cx) => this.set("tasks", field, Math.max(lo, Math.min(hi, (k[field] ?? 0) + d)), cx);
    const rounds = Math.max(0, parseInt(k.review_rounds, 10) || 0);
    // Archive done tasks after, in days ("off" and 0: never).
    const days = Math.max(0, parseInt(k.archive_after, 10) || 0);
    const autoOn = skeprFor(this.cfg, this.scope).automations.enabled !== false;
    const line = (key, control) => this.row(t, rowTitle(key), ABOUT[key], control, this.scoped(...key.split(".")));
    const flags = flagsRows(this, t);
    const rows = {
      // Review: how many times, and what of the findings is fixed; the second only while there is a review
      "tasks.review": this.opens(t, "review", REVIEW, ABOUT["tasks.review"], reviewWords(wordFor(withValue(ROUNDS, rounds, roundsWord), rounds), wordFor(MUST_FIX, k.must_fix)),
        this.scoped("tasks", ["review_rounds", "must_fix"]), () => [
          line("tasks.review_rounds", segmented("rounds", withValue(ROUNDS, rounds, roundsWord), rounds, (v, _e, cx) => this.set("tasks", "review_rounds", v, cx))),
          ...(rounds > 0 ? [line("tasks.must_fix", segmented("mustfix", MUST_FIX, k.must_fix, (v, _e, cx) => this.set("tasks", "must_fix", v, cx)))] : []),
        ]),
      // As Skepr's task agents: one artifact of real proof the Accept card links to. Only a
      // line in each brief's Settings block (herdr-task's Proof line); a task may turn it off.
      "tasks.proof": line("tasks.proof", toggleSwitch("proof", k.proof !== false, (next, _e, cx) => this.set("tasks", "proof", next, cx))),
      "tasks.merge": line("tasks.merge", segmented("merge", MERGE, k.merge, (v, _e, cx) => this.set("tasks", "merge", v, cx))),
      "tasks.max_running": line("tasks.max_running", this.stepper(t, "running", k.max_running, step("max_running", -1, 1, 10), step("max_running", 1, 1, 10))),
      // Per repo (a space's scope is its repo): off, its tasks work in the folder itself, as in a
      // folder without git, and the Assistant queues tasks that touch the same files.
      "tasks.worktrees": line("tasks.worktrees", toggleSwitch("worktrees", k.worktrees !== false, (next, _e, cx) => this.set("tasks", "worktrees", next, cx))),
      "automations.enabled": line("automations.enabled", toggleSwitch("auto", autoOn, (next, _e, cx) => this.set("automations", "enabled", next, cx))),
      "tasks.steps": this.opens(t, "steps", STEPS, ABOUT["tasks.steps"], stepsWords(NOTES.map((n) => k[n.field])),
        this.scoped("tasks", NOTES.map((n) => n.field)), () => NOTES.map((n) => this.noteRow(t, n))),
      "tasks.base": baseRow(this, t) ?? [],
      "tasks.merge_rebase": line("tasks.merge_rebase", segmented("mergerebase", MERGE_REBASE, k.merge_rebase ?? "light", (v, _e, cx) => this.set("tasks", "merge_rebase", v, cx))),
      "tasks.branch": branchRow(this, t) ?? [],
      // Done tasks archive themselves after this many days (herdr-task's tick): out of every list
      // and count, still kept. 0 is Off.
      "tasks.archive_after": line("tasks.archive_after", segmented("archive", withValue(ARCHIVE, days, daysWord), days, (v, _e, cx) => this.set("tasks", "archive_after", v, cx))),
      "tasks.flags": this.opens(t, "flags", FLAGS.title, ABOUT["tasks.flags"], flagsWords(flags.claude.words, flags.codex.words),
        this.scoped("tasks", ["claude_flags", "codex_flags"]), () => [flags.claude.row(), flags.codex.row()]),
    };
    const D = DEFAULTS.tasks, differs = (field, on) => on || this.isOwn("tasks", field);
    const changed = [
      differs("merge_rebase", (k.merge_rebase ?? D.merge_rebase) !== D.merge_rebase) && rowTitle("tasks.merge_rebase"),
      differs("branch", Boolean(String(k.branch ?? "").trim())) && BRANCH.title,
      differs("archive_after", days !== D.archive_after) && rowTitle("tasks.archive_after"),
      (differs("claude_flags", Boolean(k.claude_flags?.length)) || differs("codex_flags", Boolean(k.codex_flags?.length))) && FLAGS.title,
    ].filter(Boolean);
    return this.grouped(t, "tasks", rows, changed);
  }

  // A note: its title and what it's for, then the text box under them, as wide as the page.
  noteRow(t, n) {
    const note = this.notes[n.id];
    const sc = this.scoped("tasks", n.field, (cx) => this.resetNote(n.id, cx));
    const saved = Date.now() - note.savedAt < 2000;
    // A command (Before the agent starts) in monospace, as the heartbeat's box.
    const mono = (el) => (n.mono ? el.font_family("JetBrains Mono") : el);
    const box = div().relative().w_full()
      .child(mono(Textarea.new(note.box).w_full().px(10).py(8).rounded(RADIUS.control).border(1)
        .border_color(this.noteFocus === n.id ? t.accent : t.input).bg(t.background)
        .text_size(TEXT.body).line_height("19px").text_color(t.foreground)))
      .when(!note.box.value(), (el) => el.child(mono(div().absolute().top(9).left(11).right(11)
        .text_size(TEXT.body).line_height("19px").text_color(t.dim)).child(n.example)));
    return this.row(t, n.title, n.about, saved ? div().text_size(TEXT.label).text_color(t.dim).child(SAVED) : null, sc, box);
  }

  // Over the pages: whose settings these are. Pressed, it opens the list (levelMenu).
  levelPicker(t) {
    return v_flex().id("level-pick").w_full().px(10).py(8).gap(2).rounded(RADIUS.card).border_1().border_color(this.levelOpen ? t.accent : t.input).bg(t.background)
      .cursor_pointer().hover((st) => st.bg(t.hover))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.levelOpen = !this.levelOpen;
        if (this.levelOpen) { this.levelFind.set_value(""); if (this.levelSpaces().length > 8) this.levelFind.focus(); }
        cx.notify();
      })
      .child(div().text_size(TEXT.id).text_color(t.dim).child(this.scope ? SPACE_TITLE : TITLE))
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT.body).font_semibold().text_color(t.foreground).child(this.scopeName()))
        .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none().text_color(t.dim)));
  }

  // Every space the picker offers, by machine (this computer's first): [{ id, name, machine }].
  levelSpaces() {
    return spaces().map((s) => ({ id: s.id, name: this.scopeName(s.id), machine: machineOfSpace(s.id) }))
      .sort((a, b) => (b.machine === LOCAL_MACHINE) - (a.machine === LOCAL_MACHINE) || a.machine.localeCompare(b.machine));
  }

  // The picker's list: Every space, then the spaces under their machine's name (a Find box
  // over them once there are many); each says how many settings it sets its own of.
  levelMenu(t) {
    const all = this.levelSpaces();
    const q = this.levelFind.value().trim().toLowerCase();
    const shown = q ? all.filter((s) => s.name.toLowerCase().includes(q)) : all;
    const own = (id) => {
      const l = this.cfg.spaces?.[id] ?? {};
      return ["coordinator", "worker", "reviewer"].filter((k) => l[k] != null).length + (notifyOwn(id) ? 1 : 0) - (l.tasks?.overload != null ? 1 : 0)
        + ["tasks", "automations", "backup", ...(addonOn("autopilot") ? ["autopilot"] : []), "agents"].reduce((n, k) => n + Object.keys(l[k] ?? {}).length, 0);
    };
    const pick = (id) => (_e, cx) => this.pickScope(id, cx);
    const machinesHere = [...new Set(shown.map((s) => s.machine))];
    return v_flex().id("level-menu").absolute().top(66).left(10).w(280).max_h(400).overflow_y_scroll().p(5).gap(1)
      .rounded(RADIUS.card).bg(t.popover).border_1().border_color(t.border).shadow_md()
      .on_click((_e, cx) => cx.stop_propagation())
      .when(all.length > 8, (el) => el.child(div().mb(4).h(H.lg).px(9).flex().items_center().rounded(RADIUS.control)
        .border_1().border_color(t.input).bg(t.background)
        .child(Input.new(this.levelFind).w_full().text_size(TEXT.body).text_color(t.foreground))))
      .child(menuRow("level-all", EVERYWHERE, { icon: I("globe"), check: !this.scope, onClick: pick(null) }))
      .children(machinesHere.flatMap((m) => [
        div().px(8).pt(8).pb(3).text_size(TEXT.id).font_medium().text_color(t.dim).child(machineLabel(m)),
        ...shown.filter((s) => s.machine === m).map((s) => {
          const n = own(s.id);
          return menuRow(`level-${s.id}`, s.name, { icon: I("hash"), hint: n ? PICKER.own(n) : null, check: this.scope === s.id, onClick: pick(s.id) });
        }),
      ]))
      .when(!shown.length, (el) => el.child(div().px(8).py(8).text_size(TEXT.label).text_color(t.dim).child(PICKER.none)));
  }

  // One copy of Herdr's live lists for the whole render (live.js): past ~50 ms Herdr stops it.
  render(cx) {
    return inRender(() => this.draw(cx));
  }

  draw(cx) {
    const t = theme();
    if (!this.shows(this.section)) this.section = this.first(); // its experiment was turned off while it was open
    const navRow = (id, title, icon, on, onClick) => h_flex().id(`sh-s-${id}`).h(30).gap(10).px(10).flex_none()
      .items_center().rounded(RADIUS.card).bg(on ? t.raised : "#00000000")
      .when(!on, (el) => el.cursor_pointer().hover((st) => st.bg(t.hover)))
      .on_click(onClick)
      .child(svg(icon).size(15).text_color(on ? t.accent : t.dim))
      .child(div().flex_1().text_size(TEXT.body).text_color(on ? t.foreground : t.muted).child(title));
    // Herdr's own settings, with its update dot (as the sidebar foot's Settings): this window closes for them.
    const app = updates()?.app ?? {};
    const herdr = h_flex().id("herdr-settings").h(30).gap(10).px(10).flex_none().items_center().rounded(RADIUS.card).cursor_pointer().hover((st) => st.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); this.leave(() => run("app.settings")); })
      .child(svg(I("external-link")).size(15).flex_none().text_color(t.dim))
      .child(div().text_size(TEXT.body).text_color(t.muted).child(HERDR_SETTINGS))
      .when(Boolean(app.ready || app.available), (el) => el.child(div().id("herdr-update-dot").size(6).flex_none().rounded_full().bg(t.accent)));
    const nav = v_flex().flex_none().w(200).h_full().p(10).gap(2).border_r(1).border_color(t.border)
      .child(div().pb(8).child(this.levelPicker(t)))
      .children(this.pages().map((s) => navRow(s.id, s.title, I(s.icon), s.id === this.section, (_e, cx) => {
        this.section = s.id;
        note("view", { view: "settings", section: s.id });
        this.listOpen = null;
        this.levelOpen = false;
        this.handle.focus();
        cx.notify();
      })))
      .child(div().flex_1())
      .child(herdr);
    const body = this.section === "general" ? this.general(t, cx)
      : this.section === "agents" ? this.agents(t, cx)
      : this.section === "tasks" ? this.tasks(t)
      : this.section === "secrets" ? secretsSection(this, t)
      : this.section === "web" ? webSection(this, t)
      : this.section === "dictation" ? dictationSection(this, t)
      : this.section === "notify" ? this.grouped(t, "notify", this.notifyRows(t))
      : this.section === "autopilot" ? autopilotSection(this, t, cx)
      : machinesSection(this, t, cx);
    const card = h_flex().id("skepr-settings").relative().track_focus(this.handle).w_full().h_full().max_h(900).min_h(0).items_start()
      .rounded(12).border_1().border_color(t.border).bg(t.popover).shadow_lg().overflow_hidden()
      // A click inside stays inside: only one beside the window closes it.
      .on_click((_e, cx) => { cx.stop_propagation(); if (this.levelOpen) { this.levelOpen = false; cx.notify(); } })
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        if (this.levelOpen) { this.levelOpen = false; cx.stop_propagation(); cx.notify(); }
        else if (this.sec?.open) { this.sec.open = false; cx.stop_propagation(); cx.notify(); }
        else this.close();
      })
      .child(nav)
      .child(div().relative().flex_1().min_w(0).h_full()
        .child(div().id("sh-body").size_full().overflow_y_scroll()
          .child(div().px(28).py(22).child(body)))
        .child(Scrollbar.vertical("sh-body").absolute().inset_0())
        .child(div().id("sh-close").absolute().top(14).right(16).size(26).flex().items_center().justify_center().rounded(RADIUS.control).cursor_pointer().bg(t.popover).hover((st) => st.bg(t.hover))
          .accessibility_label("Close").on_click((_e, cx) => { cx.stop_propagation(); this.close(); }).child(svg("mods/workspace-chrome/x.svg").size(14).text_color(t.muted))))
      // The picker's list is drawn last, over the pages and the page (over.js says why).
      .when(this.levelOpen, (el) => el.child(this.levelMenu(t)));
    return div().id("sh-root").size_full().flex().items_center().justify_center().on_click(() => this.close()).child(card);
  }
}

guardStart(SkeprSettings);
