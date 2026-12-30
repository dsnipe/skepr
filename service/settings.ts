// Skepr settings for the web app: ~/.config/skepr/settings.json as the window's settings show it (core/settings.js: the
// same words and choices), as 2.1's settings sections, and a change from the web written back to the same file,
// keeping everything else in it. The window's settings read the file when they open; herdr-task reads it each time.
// Levels as the window's scopes: Everywhere ("everywhere"), a space ("spaces"[its id], with its repo folder, which is
// how herdr-task finds it), and for the Machines page each machine ("machines"[its name, "local" here]).
import { existsSync, readFileSync, renameSync, statSync, watch, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { HOME, settingsFile, where, writableSettings } from "./paths.ts";
import * as C from "../core/settings.js";
import { SH } from "../core/paths.js";
import * as M from "../core/machines.js";
import * as HC from "../core/host.js";
import * as APc from "../core/autopilot.js";
import type { SettingRow, SettingSection } from "../web/shared/types.ts";

const { TASK_ROWS, DEFAULTS, wordFor, valueFor, ROLES: CORE_ROLES, NOTES: CORE_NOTES, ABOUT, BACKUP, REACTIONS, SUGGESTIONS, FEEDBACK, COMEBACK, upgradeReactions, BASE, BRANCH, branchPattern, FLAGS, flagWords, MACHINES, OLD_NAMES, OVERLOAD, SECTIONS, reactionsNow,
  WEB, modelLabel, roleSel, otherCli, otherCliWords, backupProblem, homeAbout, webState, REMOTE, STRIP, fromWord, LOADING_AGENTS, RESET, machineLabel, LOAD_STEPS, loadWord, loadValue } = C as any;
const AP = APc as any;
/** Autopilot as Everywhere has it now (herdr-task's view: what Settings keeps, else what it kept before, else the
 *  defaults): its schedule's words, events, heartbeat words and what wakes it in plain words */
export type PilotEverywhere = { every: string | null; events: string[]; words: string; trigger?: string };
const { HOLD } = M as any;
const TEMPLATES = join(HOME, ".config", "herdr-core", "templates");
// herdr-task's check of each machine's CLIs (installed, signed in), and its home round (each machine's home space)
const CLI_CHECK = where()["cli-check"];
const HOME_ROUND = join(where().tasks, ".home.json");
const LOCAL = "local";
const { SERVE } = HC as any;
/** Settings › Phone & web's Served from, as the service tells it (service/main.ts serveNow) */
export type Serve = { rows: { name: string; here: boolean; state: string; os: string | null; serves: boolean; label: string }[]; host: string | null; reachable: boolean; moving: string | null; error: string | null };
const title = (id: string) => SECTIONS.find((s: any) => s.id === id).title as string;
const readJson = (f: string) => { try { return JSON.parse(readFileSync(f, "utf8")) ?? {}; } catch { return {}; } };

/** Remote access as the service has it (service/access.ts Remote) */
export type RemoteNow = { mode: "tailscale" | "cloudflare" | "off"; host?: string; team?: string; aud?: string; email?: string };

/** A space Settings can scope to: its id (machine/id for another machine's), name, machine, and repo folder. */
export type Scope = { id: string; name: string; machine: string | null; folder?: string | null };

export const ROLES: { id: string; title: string; about: string; file: string; told: string }[] = CORE_ROLES;
const NOTES: { id: string; field: string; mono?: boolean; title: string; about: string; example: string }[] = CORE_NOTES;
// Machines: when new tasks wait (memory and disk in percent; the queue for the processor in × cores: core/settings.js LOAD_STEPS), and how task agents run
const LIMIT_STEPS: Record<string, { min: number; max: number; step: number }> = {
  start_memory: { min: 10, max: 100, step: 5 },
  start_disk: { min: 10, max: 100, step: 5 },
};
const LIMITS = MACHINES.limits.map((l: any) => ({ ...l, label: l.title, ...LIMIT_STEPS[l.field] })) as { field: string; label: string; about: string; min: number; max: number; step: number }[];
// a stepper's choices in words, low to high (the window's − and + step through them)
const range = (lo: number, hi: number, by: number, word: (n: number) => string) => Array.from({ length: Math.floor((hi - lo) / by) + 1 }, (_, i) => word(lo + i * by));
const CAPS = [0, 1, 2, 4, 8, 16, 32];
const FIELDS = ["start_memory", "start_disk", "start_load", "overload", "low_priority", "worker_memory"];
const MACHINE_DEFAULTS: Record<string, unknown> = { ...HOLD, overload: DEFAULTS.tasks.overload, low_priority: true, worker_memory: 0 };
// the overload limit is kept among a layer's tasks (tasks.overload, where it always was), the others in its "machine"
const partOf = (f: string) => (f === "overload" ? "tasks" : "machine");
const inLayer = (layer: any, f: string) => { const v = layer?.[partOf(f)]?.[f]; return f === "overload" ? v ?? undefined : v; };
// what a machine's layer holds besides its own rows: what it set for all its spaces before (the old machine scope)
const oldOf = (layer: any): string[] => Object.entries(layer ?? {}).filter(([k]) => !["machine", "home"].includes(k))
  .flatMap(([k, v]: [string, any]) => (["tasks", "automations"].includes(k) && v && typeof v === "object" ? Object.keys(v).filter((f) => f !== "overload").map((f) => (k === "automations" ? k : f)) : [k]));
const ON = (v: unknown) => (v ? "on" : "off");
// a row whose value isn't the default: folded, it is named beside Advanced (service/settings-pages.ts)
const differs = (yes: boolean): Partial<SettingRow> => (yes ? { changed: true } : {});

// the window's push to other machines (mods/skepr-settings): each gets Everywhere, its machine's and its spaces'
// (by their ids there), marked so it knows which machine it is; a file there without the mark is that machine's own
// (its settings file wherever that machine keeps it: Skepr's folders, or ~/.herdr on an older one: core/paths.js SH)
export const PUSH = `${SH}f="$SHEP_SETTINGS"; mkdir -p "$(dirname "$f")" || exit 1
if [ -f "$f" ] && ! grep -q '"pushed_from"' "$f"; then echo own; exit 0; fi
if [ -f "$f" ] && [ "$(cat "$f")" = "$1" ]; then exit 0; fi
umask 077; printf '%s\\n' "$1" > "$f.tmp" && mv "$f.tmp" "$f"`;
/** What one other machine is sent. */
export function pushBody(file: any, m: string) {
  const spaces = Object.fromEntries(Object.entries(file.spaces ?? {}).filter(([id]) => id.startsWith(`${m}/`)).map(([id, v]) => [id.split("/").pop(), v]));
  return JSON.stringify({ version: 1, pushed_from: "herdr-app", here: m, everywhere: file.everywhere ?? {}, machines: file.machines?.[m] ? { [m]: file.machines[m] } : {}, spaces, ...(file.planner ? { planner: file.planner } : {}) }, null, 2);
}

/** Writes the whole file as the window does (version 1), then tells whoever pushes it to other machines. */
/** The file as it is: {} only when there is none yet. Unreadable (half-written, hand-broken) refuses, so a change
 *  never writes a file with everything else gone. */
export function readSettings(): any {
  let text: string;
  try { text = readFileSync(settingsFile(), "utf8"); } catch (e: any) { if (e?.code === "ENOENT") return {}; throw new Error("The settings file can't be read now. Try again."); }
  // SHEP-42's assistant.reactions comes back as agents.reactions, so a change writes it there
  try { const f = JSON.parse(text); if (f && typeof f === "object" && !Array.isArray(f)) return upgradeReactions(f); } catch {}
  throw new Error(`The settings file can't be read now (${settingsFile()} isn't valid JSON).`);
}
/** The fields under a row that opens others (Review, Steps around a task, Extra CLI flags). */
export const GROUPED: Record<string, string[]> = { "tasks.review": ["review_rounds", "must_fix"], "tasks.steps": NOTES.map((n) => n.field), "tasks.flags": FLAGS.rows.map(([cli]: string[]) => `${cli}_flags`) };
const SAFE = (k: string) => !["__proto__", "constructor", "prototype"].includes(k);

export function writeSettings(next: any) {
  next.version = 1;
  const file = writableSettings();
  writeFileSync(`${file}.web-tmp`, JSON.stringify(next, null, 2) + "\n");
  renameSync(`${file}.web-tmp`, file);
  for (const fn of written) fn(next);
}
const written = new Set<(file: any) => void>();
export const onWritten = (fn: (file: any) => void) => written.add(fn);

export class Settings {
  private file: any = {};
  private host = LOCAL;
  private machineNames: string[] = [];
  private listeners = new Set<() => void>();

  on(fn: () => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  /** Reads the file and follows its changes; returns what stops that. checkEvery: the slow check's time (0: off). */
  start(checkEvery = 1000) {
    this.read();
    // the file by the name it has now (SHEP-263: this still waited for "skepr.json", its name before SHEP-141, so a
    // change made in the window's Settings never reached the service: an Assistant started from the web ran on what
    // Settings said when the service started). A writer renames a temporary file onto it, so any name that starts
    // with the file's counts, and one the watcher can't name too.
    const file = settingsFile();
    const watcher = existsSync(dirname(file)) ? watch(dirname(file), (_e, name) => { if (!name || String(name).startsWith(basename(file))) this.read(); }) : null;
    // The watcher alone misses changes (SF-139): on macOS it isn't listening yet when watch() returns, and any later
    // watch() in this process deafens it for a moment too, with nothing told afterwards. So look at the file's time
    // as well.
    const check = checkEvery ? setInterval(() => this.fresh(), checkEvery) : null;
    check?.unref();
    return () => { watcher?.close(); if (check) clearInterval(check); };
  }

  /** The file changed since it was read (its time or size): read again. Asked before a start reads a role, so one
   *  never runs on settings a missed watch event left stale. */
  private stamp = "";
  private fresh() {
    let now = "";
    try { const st = statSync(settingsFile()); now = `${st.mtimeMs}:${st.size}`; } catch {}
    if (now !== this.stamp) this.read();
  }

  private read() {
    let next: any = {};
    try { const st = statSync(settingsFile()); this.stamp = `${st.mtimeMs}:${st.size}`; } catch { this.stamp = ""; }
    try { next = upgradeReactions(JSON.parse(readFileSync(settingsFile(), "utf8")) ?? {}); } catch {}
    if (JSON.stringify(next) === JSON.stringify(this.file)) return;
    this.file = next;
    for (const fn of this.listeners) fn();
  }

  private layer(scope: string | null) { return scope ? this.file.spaces?.[scope] : this.file.everywhere; }
  /** A field as a scope sees it, as the window's chain: its own, else what its machine set for its spaces before
   *  (the old machine scope), else Everywhere's, else the default; whether the scope sets it; and what it follows. */
  private pick(scope: string | null, section: string, field: string | null) {
    const at = (l: any) => { const v = field ? l?.[section]?.[field] : l?.[section]; return v === null ? undefined : v; };
    const m = scope ? (scope.includes("/") ? scope.split("/")[0] : LOCAL) : null;
    const own = scope ? at(this.layer(scope)) : undefined, mach = m ? at(this.file.machines?.[m]) : undefined, every = at(this.file.everywhere);
    const dflt = field ? DEFAULTS[section]?.[field] ?? null : null;
    const parent = mach ?? every ?? dflt;
    return { value: scope ? own ?? parent : every ?? dflt, own: own !== undefined, parent, level: mach !== undefined ? "machine" : "everywhere", machine: m };
  }

  /** The agent a role runs in a space (null: Everywhere's), as the window's chat starts it (lib/coordinator.js
   *  skeprFor): { agent, model, effort, fast, perm }, or null when none is set (the template's own command). */
  role(scope: string | null, role: string): any {
    this.fresh();
    const v = this.pick(scope, role, null).value;
    return v && typeof v === "object" && v.agent ? v : null;
  }

  /** What the agents offer (core/settings.js choicesFrom: menus, permission defaults, what an unset role runs), set by
   *  the service from each CLI's own settings; null until read. */
  choices: any = null;
  /** The branch a space's folder has checked out (Base branch's empty box says it), by space id; fetchBranch reads one. */
  branches: Record<string, string> = {};
  fetchBranch: ((s: Scope) => Promise<string>) | null = null;
  private asked = new Set<string>();

  /** The rows of every page at every level: Agents and Tasks (Everywhere and each space), Machines (all and each machine),
   *  Phone & web. Rows only: service/settings-pages.ts puts them on the pages, in the window's order.
   *  web: what the service last said of the web app (web.json: on, link, why, its QR picture's SVG). */
  sections(web: { on: boolean; link: string | null; why: string | null; qr?: string | null; serve?: Serve; remote?: RemoteNow } | string | null, spaces: Scope[] = [], machines: string[] = [], host = LOCAL,
    pilot: { everywhere: PilotEverywhere; trigger?: (space: string) => string | undefined } | null = null): SettingSection[] {
    this.host = host;
    this.scopes = spaces;
    this.machineNames = machines;
    // herdr-task's CLI check and home round, read again at most every 10 s (the snapshot is built often)
    if (Date.now() - this.readAt > 10_000) {
      this.readAt = Date.now();
      this.checks = readJson(CLI_CHECK)?.machines ?? {};
      this.homes = readJson(HOME_ROUND)?.machines ?? {};
    }
    const out: SettingSection[] = [];
    for (const s of [null, ...spaces]) out.push(this.agents(s), this.tasks(s), ...(pilot ? [this.pilot(s, pilot.everywhere, pilot.trigger)] : []));
    // Machines, as the window's page: the limits for every machine, then each machine's block
    out.push({ name: title("machines"), level: "all", rows: [null, LOCAL, ...machines].flatMap((m) => this.machines(m)) });
    out.push(this.web(typeof web === "string" ? { on: true, link: web, why: null } : web ?? { on: true, link: null, why: "Tailscale isn't running here" }));
    return out;
  }
  private checks: Record<string, any> = {};
  private readAt = 0;
  private homes: Record<string, any> | null = null;

  /** Phone & web, as the window's page: the web app's switch and state, its link (Copy, and its QR code to open it on a
   *  phone), then where it is served from and how it is reached. */
  private web(w: { on: boolean; link: string | null; why: string | null; qr?: string | null; serve?: Serve; remote?: RemoteNow }): SettingSection {
    const rows: SettingRow[] = [{ label: WEB.title, key: "addon.web", value: ON(w.on), options: ["on", "off"], hint: webState(!w.on, true, w),
      sure: { title: WEB.ask, about: WEB.askAbout, verb: WEB.verb, keep: WEB.keep } }];
    if (w.on && w.link && !w.why) rows.push({ label: WEB.link, key: "web.link", value: "", hint: w.link, copy: w.link, fixed: true, ...(w.qr ? { qr: w.qr } : {}) });
    // Served from (core/host.js): the machine serving it now, and every connected one to move it to
    const sv = w.serve;
    if (w.on && sv?.rows.length) {
      const now = sv.rows.find((r) => r.serves) ?? sv.rows[0];
      rows.push({ label: SERVE.title, key: "web.serve", value: now.label, hint: SERVE.about, disabled: !!sv.moving,
        options: sv.rows.filter((r) => r.serves || r.state === "connected").map((r) => r.label), ...(sv.error ? { warn: SERVE.failed(sv.error) } : {}) });
    }
    // how it is reached from outside: this machine's setting, so only while it serves (screens/RemoteAccess.tsx asks first)
    const r = w.remote;
    if (w.on && r && !sv?.host) rows.push({ label: REMOTE.title, key: "web.remote", value: REMOTE.word(r.mode), hint: REMOTE.about,
      options: REMOTE.modes.map(([, word]: string[]) => word), remote: { mode: r.mode, host: r.host ?? "", team: r.team ?? "", aud: r.aud ?? "", email: r.email ?? "" } });
    return { name: title("web"), global: true, rows };
  }

  /** Under a row, as the window's: in a space "Set for this space · Reset" where it is; on Everywhere the spaces
   *  that use their own (section, field: where the row's value is kept). */
  private follows(scope: Scope | null, p: { own: boolean; parent: unknown; level?: string; machine?: string | null }, word: (v: any) => string, section?: string, field?: string | null): Partial<SettingRow> {
    if (!scope) {
      if (!section) return {};
      const others = this.scopes.filter((sc) => { const l = this.file.spaces?.[sc.id]; const v = field ? l?.[section]?.[field] : l?.[section]; return v !== undefined && v !== null; })
        .map((sc) => ({ id: sc.id, name: sc.name }));
      return others.length ? { others } : {};
    }
    // where a reset goes back to: Everywhere's, or the machine's a value set before still comes from
    return p.own ? { inherits: { value: word(p.parent), from: fromWord(p.level, p.machine) } } : {};
  }
  private scopes: Scope[] = [];

  private agents(s: Scope | null): SettingSection {
    const scope = s?.id ?? null;
    const worker = this.pick(scope, "worker", null).value?.agent ?? "claude";
    const menus = this.choices?.menus;
    const rows: SettingRow[] = ROLES.map((r) => {
      const p = this.pick(scope, r.id, null);
      // as the window's model button: what it runs, "Opus 5.5 · 1M · High"; an unset Reviewer says "Other CLI (Codex)"
      const button = (v: any) => {
        if (!this.choices) return LOADING_AGENTS;
        const { sel, unset } = roleSel(r.id, v ?? null, this.choices, worker);
        return unset && r.id === "reviewer" && sel ? otherCliWords(otherCli(worker)) : sel ? modelLabel(menus, sel) : LOADING_AGENTS;
      };
      const { sel, unset } = roleSel(r.id, p.value ?? null, this.choices, worker);
      // on Everywhere its row has "Instructions" too (the same for every space), and a set Reviewer "Use other CLI"
      return { label: r.title, key: `role.${r.id}`, value: button(p.value), hint: r.about,
        agent: { role: r.id, pick: p.value ?? null, sel, unset, other: !s && r.id === "reviewer" && !unset },
        ...(s ? {} : { file: r.file }), ...this.follows(s, p, button, r.id, null) } as SettingRow;
    });
    // Backup: the other CLI takes over a task once when its agent can't go on (on: unset or a CLI; off: "off"); a
    // machine where the other CLI can't is one more line under it
    const b = this.pick(scope, "backup", "agent");
    const on = b.value !== "off";
    const other = b.value && b.value !== "off" ? b.value : otherCli(worker), about = BACKUP.about(other, otherCli(other));
    const problem = on ? backupProblem(this.checks, s ? b.machine : null, other) : "";
    rows.push({ label: BACKUP.title, key: "backup.agent", value: ON(on), options: ["on", "off"], hint: problem ? `${about}\n${problem}` : about,
      ...this.follows(s, b, (v) => ON(v !== "off"), "backup", "agent") });
    // Emoji reactions: the agents' (herdr-task's reactions.py) and, for every space, yours (the "reactions" add-on) in one row
    // (service/main.ts sets both); set differently before, it reads as on and says who reacts. A space's own is its agents'
    const re = this.pick(scope, "agents", "reactions");
    const off = this.file.everywhere?.off, now = reactionsNow(re.value !== false, !(Array.isArray(off) && off.includes("reactions")));
    rows.push({ label: REACTIONS.title, key: "agents.reactions", value: ON(s ? re.value !== false : now.on), options: ["on", "off"], hint: s ? REACTIONS.space : now.about,
      ...this.follows(s, re, (v) => ON(v !== false), "agents", "reactions") });
    // Suggest my next message: the agent's guess at what you'd say next, greyed out in the box (SHEP-186; the agents' side is herdr-task's settings)
    const sg = this.pick(scope, "agents", "suggestions");
    rows.push({ label: SUGGESTIONS.title, key: "agents.suggestions", value: ON(sg.value !== false), options: ["on", "off"], hint: SUGGESTIONS.about,
      ...this.follows(s, sg, (v) => ON(v !== false), "agents", "suggestions") });
    // Report problems with Skepr: agents offer once to file a problem in Skepr itself, only on your yes (herdr-task's feedback.py)
    const fb = this.pick(scope, "agents", "feedback");
    rows.push({ label: FEEDBACK.title, key: "agents.feedback", value: ON(fb.value !== false), options: ["on", "off"], hint: FEEDBACK.about,
      ...this.follows(s, fb, (v) => ON(v !== false), "agents", "feedback") });
    if (!s) {
      // the person's own sessions after a restart (herdr-task's comeback.py): Everywhere's only
      const back = this.pick(null, "agents", "comeback");
      rows.push({ label: COMEBACK.title, key: "agents.comeback", value: ON(back.value !== false), options: ["on", "off"], hint: COMEBACK.about });
    }
    return { name: title("agents"), level: scope ?? "all", rows };
  }

  private tasks(s: Scope | null): SettingSection {
    const scope = s?.id ?? null;
    // Must fix shows only while there is a review
    const rounds = Number(this.pick(scope, "tasks", "review_rounds").value) || 0;
    const rows: SettingRow[] = TASK_ROWS.filter(([, field]: any) => field !== "must_fix" || rounds > 0).map(([section, field, label, choices]: any) => {
      const p = this.pick(scope, section, field);
      const words = (v: any) => wordFor(choices, v);
      const key = `${section}.${field}`;
      return Array.isArray(choices)
        ? { label, key, value: words(p.value), options: choices.map(([, w]: any) => w), hint: ABOUT[key], ...differs(p.value !== DEFAULTS[section]?.[field]), ...this.follows(s, p, words, section, field) }
        // a count: the window's − and + (Tasks at once)
        : { label, key, value: String(p.value), steps: range(choices.min, choices.max, 1, String), hint: ABOUT[key], ...this.follows(s, p, String, section, field) };
    });
    // Base branch, a space's only (as the window's): its box, empty for the branch the folder has checked out
    if (s) {
      const p = this.pick(scope, "tasks", "base");
      if (!(s.id in this.branches) && !this.asked.has(s.id) && this.fetchBranch) {
        this.asked.add(s.id);
        void this.fetchBranch(s).then((b) => { this.branches[s.id] = b; for (const fn of this.listeners) fn(); }).catch(() => {});
      }
      const at = rows.findIndex((r) => r.key === "automations.enabled");
      rows.splice(at, 0, { label: BASE.title, key: "tasks.base", value: String(p.value ?? "").trim(), text: true, hint: BASE.about,
        placeholder: BASE.empty(this.branches[s.id] ?? ""), ...this.follows(s, p, (v) => v || BASE.follows, "tasks", "base") });
    }
    // Branch names (#570): Everywhere's or a space's own pattern for new task branches; empty: task/{n}-{slug}
    {
      const p = this.pick(scope, "tasks", "branch");
      const at = rows.findIndex((r) => r.key === "automations.enabled");
      rows.splice(at, 0, { label: BRANCH.title, key: "tasks.branch", value: String(p.value ?? "").trim(), text: true, hint: BRANCH.about,
        placeholder: BRANCH.pattern, ...differs(Boolean(String(p.value ?? "").trim())), ...this.follows(s, p, (v) => v || BRANCH.pattern, "tasks", "branch") });
    }
    // Extra flags (#1222), one box per CLI: Everywhere's or a space's own; a list (none: [] says "none")
    for (const [cli, label] of FLAGS.rows) {
      const p = this.pick(scope, "tasks", `${cli}_flags`);
      const words = (v: any) => (Array.isArray(v) ? (v.length ? flagWords(v) : FLAGS.none) : "");
      const at = rows.findIndex((r) => r.key === "automations.enabled");
      rows.splice(at, 0, { label, key: `tasks.${cli}_flags`, value: words(p.value), text: true, hint: FLAGS.about(label.replace(/ flags$/, "")),
        placeholder: FLAGS.example[cli], ...differs(Array.isArray(p.value) && p.value.length > 0), ...this.follows(s, p, (v) => words(v) || FLAGS.none, "tasks", `${cli}_flags`) });
    }
    for (const n of NOTES) {
      const p = this.pick(scope, "tasks", n.field);
      rows.push({ label: n.title, key: `tasks.${n.field}`, value: p.value ?? "", multiline: true, ...(n.mono ? { mono: true } : {}), hint: n.about, placeholder: n.example, ...this.follows(s, p, (v) => v ?? "", "tasks", n.field) });
    }
    return { name: title("tasks"), level: scope ?? "all", rows };
  }

  /** Autopilot, as the window's page (autopilot-section.js): the heartbeat, the schedule and the events, Everywhere's
   *  or a space's own (Skepr settings' "autopilot"); what a space doesn't set is Everywhere's (e: herdr-task's view
   *  of it, unless the file says newer). A space switches it on in its Assistant's header. */
  private pilot(s: Scope | null, e: PilotEverywhere, trigger?: (space: string) => string | undefined): SettingSection {
    const every = AP.levelOf(this.file), own = s ? AP.levelOf(this.file, s.id) : {};
    const parent: Record<string, any> = { heartbeat: AP.currentBeat(every.heartbeat ?? e.words ?? ""), every: every.every ?? e.every ?? "", events: every.events ?? e.events ?? [],
      direction: every.direction ?? "" };
    if (typeof own.heartbeat === "string") own.heartbeat = AP.currentBeat(own.heartbeat);
    const pick = (f: string) => ({ value: f in own ? own[f] : parent[f], own: f in own, parent: parent[f], level: "everywhere", machine: null });
    const others = (f: string) => (s ? {} : (() => {
      const list = this.scopes.filter((sc) => f in AP.levelOf(this.file, sc.id)).map((sc) => ({ id: sc.id, name: sc.name }));
      return list.length ? { others: list } : {};
    })());
    const under = (f: string, word: (v: any) => string) => (s ? this.follows(s, pick(f), word) : others(f));
    const preset = (v: string) => AP.PRESETS.find(([x]: string[]) => x === String(v ?? "").trim().toLowerCase())?.[1];
    const everyWord = (v: string) => (String(v ?? "").trim() ? preset(v) ?? String(v).trim() : "Off");
    const events = (v: string[]) => AP.eventsIn(v).join(",");
    const ev = pick("events").value as string[], ew = String(pick("every").value ?? "");
    // what wakes it, in words: herdr-task's for a level it knows, else its pick's and events' names
    const named = AP.EVENTS.filter(([x]: string[]) => AP.eventsIn(ev).includes(x)).map(([, l]: string[]) => l).join(", ");
    const words = (s ? trigger?.(s.id) : e.trigger) ?? ([ew.trim() ? everyWord(ew) : "", named ? `On ${named}` : ""].filter(Boolean).join(" · ") || "Only Run now");
    const R = AP.ROWS;
    const rows: SettingRow[] = [
      // a space's Direction: the one line it steers toward (Everywhere has none to give: it works out its own)
      ...(s ? [{ label: R.direction.label, key: "autopilot.direction", value: String(pick("direction").value ?? ""), text: true, hint: R.direction.about,
        placeholder: AP.DIRECTION_PLACEHOLDER } as SettingRow] : []),
      { label: R.heartbeat.label, key: "autopilot.heartbeat", value: String(pick("heartbeat").value ?? ""), doc: true, hint: R.heartbeat.about,
        ...under("heartbeat", (v) => String(v ?? "")) } as SettingRow,
      { label: R.every.label, key: "autopilot.every", value: ew, text: true, hint: R.every.about,
        trigger: { words, next: [], presets: AP.PRESETS.map(([value, label]: string[]) => ({ label, value })) }, ...under("every", everyWord) } as SettingRow,
      { label: R.events.label, key: "autopilot.events", value: events(ev), multi: AP.EVENTS.map(([value, label]: string[]) => ({ value, label })),
        hint: R.events.about, ...under("events", events) } as SettingRow,
    ];
    return { name: title("autopilot"), level: s?.id ?? "all", about: AP.ABOUT, rows } as SettingSection;
  }

  /** Machines: what holds new tasks on a busy machine and how task agents run, for every machine (null); or one machine's
   *  block: its Home Assistant, its Limits (the same rows, its own or as every machine), and what it set for its spaces before. */
  private machines(m: string | null): SettingRow[] {
    const every = this.file.everywhere ?? {}, layer = m ? this.file.machines?.[m] ?? {} : every;
    const base = (f: string) => { const v = m ? inLayer(every, f) : undefined; return v === undefined ? MACHINE_DEFAULTS[f] : v; };
    const mine = (f: string) => inLayer(layer, f) !== undefined;
    const val = (f: string) => (mine(f) ? inLayer(layer, f) : base(f));
    // as the window's: on a machine "Set for this machine · Reset" where it is; for all machines how many use their own
    const ownCount = (f: string) => Object.values(this.file.machines ?? {}).filter((x: any) => inLayer(x, f) !== undefined).length;
    const facts = (f: string, word: (v: any) => string): Partial<SettingRow> => ({ ...differs(JSON.stringify(val(f)) !== JSON.stringify(MACHINE_DEFAULTS[f])),
      ...(!m ? (ownCount(f) ? { machinesOwn: ownCount(f) } : {}) : mine(f) ? { inherits: { value: word(base(f)), from: "every machine" } } : {}) });
    // a machine's own rows say which machine (key@machine)
    const at = m ? `@${m}` : "";
    const hold = every.machine?.hold !== false;
    // while nothing is held for a busy machine, what counts as busy holds nothing: greyed
    const held = hold ? {} : { disabled: true };
    // the window's steppers: "Off", "80%" or "6× cores", − and + stepping through the choices (from the default when off)
    const rows: SettingRow[] = LIMITS.map((l) => {
      const load = l.field === "start_load", now = val(l.field);
      const word = load ? loadWord : (v: any) => (v == null ? "Off" : `${Math.round(Number(v))}%`);
      // a kept queue limit between two steps is one of them, so − and + go on from it
      const steps = load ? [...new Set<number>([...LOAD_STEPS, ...(now == null ? [] : [Number(now)])])].sort((a, b) => a - b).map((n) => loadWord(n) as string) : range(l.min, l.max, l.step, (n) => `${n}%`);
      return { label: l.label, key: `machine.${l.field}${at}`, value: word(now), hint: l.about, steps,
        stepFrom: word(HOLD[l.field]), ...held, ...facts(l.field, word) };
    });
    const over = (v: any) => (Number(v) ? `${Number(v)}× cores` : "Off");
    const levels = OVERLOAD.map(([, w]: any) => w as string), nowOver = over(val("overload"));
    rows.push({ label: MACHINES.overload.title, key: `machine.overload${at}`, value: nowOver, options: levels.includes(nowOver) ? levels : [...levels, nowOver],
      hint: MACHINES.overload.about, ...held, ...facts("overload", over) });
    rows.push({ label: MACHINES.low.title, key: `machine.low_priority${at}`, value: ON(val("low_priority") !== false), options: ["on", "off"],
      hint: MACHINES.low.about, ...facts("low_priority", (v) => ON(v !== false)) });
    const gb = (v: any) => (Number(v) ? `${Number(v)} GB` : "Off");
    rows.push({ label: MACHINES.cap.title, key: `machine.worker_memory${at}`, value: gb(val("worker_memory")), steps: CAPS.map(gb),
      hint: MACHINES.cap.about, ...facts("worker_memory", gb) });
    if (!m) return [{ label: MACHINES.hold.title, key: "machine.hold", value: ON(hold), options: ["on", "off"], hint: MACHINES.hold.about }, ...rows];

    // Home Assistant: its line says what herdr-task's home round last found; a machine without a home space has
    // Make home space beside the switch
    const group = machineLabel(m);
    const home = typeof layer.home === "boolean" ? layer.home : m === LOCAL;
    const st = this.homes?.[m];
    const missing = home && !st?.space && !st?.error && this.homes !== null;
    const own = FIELDS.filter(mine).length;
    const old = [...new Set(oldOf(layer).map((x) => OLD_NAMES[x] ?? x))];
    return [
      { label: MACHINES.home.title, key: `machine.home${at}`, value: ON(home), options: ["on", "off"], group, details: m,
        hint: homeAbout(home, st), ...(missing ? { extra: { label: MACHINES.home.make, key: `machine.makehome${at}` } } : {}) },
      { label: MACHINES.own.title, key: `machine.limits${at}`, value: own ? MACHINES.own.some(own) : MACHINES.own.same, group, parts: rows },
      // what a machine set for all its spaces before (the old machine scope): it still applies there, until Reset
      ...(old.length ? [{ label: MACHINES.old.title, key: `machine.old${at}`, value: "", button: RESET, group, hint: MACHINES.old.about(old) } as SettingRow] : []),
    ];
  }

  /** The instructions file every agent of a role is told first. */
  template(role: string, text?: string) {
    const r = ROLES.find((x) => x.id === role);
    if (!r) throw new Error("Not a role.");
    const file = join(TEMPLATES, r.file);
    if (text === undefined) { try { return readFileSync(file, "utf8"); } catch { return ""; } }
    writeFileSync(`${file}.web-tmp`, text);
    renameSync(`${file}.web-tmp`, file);
    return text;
  }

  /** A row changed on the web, at a level ("all", a space's id, "m:<machine>"): its new words, written as the value
   *  the file keeps. null: back to what it follows. scope: the space's name, machine and repo folder (herdr-task
   *  finds a space's settings by its folder). */
  set(key: string, word: string | null, level = "all", scope?: Scope | null) {
    // a machine's own row on the Machines page: machine.<field>@<machine>
    const atMachine = /^(machine\.[a-z_]+)@([\w.-]+)$/.exec(key);
    if (atMachine) { key = atMachine[1]; level = `m:${atMachine[2]}`; }
    const file = readSettings();
    const next = structuredClone(file);
    const machine = level.startsWith("m:") ? (level.slice(2) === this.host ? LOCAL : level.slice(2)) : null;
    const space = level !== "all" && !machine ? level : null;
    // only a machine there is (this computer, or one connected), and keys that are plain names
    if (machine !== null && (!SAFE(machine) || (machine !== LOCAL && !this.machineNames.includes(machine)))) throw new Error("That machine isn't connected.");
    if (space && (!SAFE(space) || !scope)) throw new Error("That space isn't here any more.");
    if (space && !scope) throw new Error("That space isn't here any more.");
    // the object this level holds its values in
    const target = () => {
      if (!space) return (next.everywhere ??= {});
      const own = ((next.spaces ??= {})[space] ??= {});
      if (scope?.folder) own.folder = scope.folder;
      own.name = scope?.name ?? own.name;
      if (scope?.machine) own.machine = scope.machine;
      return own;
    };
    const put = (section: string, field: string | null, value: unknown) => {
      const t = target();
      if (field === null) { if (value === null) delete t[section]; else t[section] = value; return; }
      if (value === null) { if (t[section]) { delete t[section][field]; if (!Object.keys(t[section]).length) delete t[section]; } return; }
      t[section] = { ...(t[section] ?? {}), [field]: value };
    };

    // the overload limit is the machines' (kept as tasks.overload); a page from before that still sends the old key
    if (key === "tasks.overload") {
      if (space) throw new Error("That limit is set for every space at once now, on Machines.");
      key = "machine.overload";
    }
    const [section, field] = key.split(".");
    const task = TASK_ROWS.find(([s, f]: any) => `${s}.${f}` === key);
    if (machine !== null || key.startsWith("machine.")) {
      if (!key.startsWith("machine.")) throw new Error("That setting can't be changed here.");
      const layer = machine ? ((next.machines ??= {})[machine] ??= {}) : (next.everywhere ??= {});
      if (field === "old") {
        // Reset of what a machine set for all its spaces before: only its own rows and Home Assistant stay
        if (!machine) throw new Error("That is set per machine.");
        const overload = layer.tasks?.overload;
        for (const k of Object.keys(layer)) if (!["machine", "home"].includes(k)) delete layer[k];
        if (overload != null) layer.tasks = { overload };
      } else if (field === "hold") {
        // one switch for every machine; on is the default, so only off is kept
        if (machine) throw new Error("That is set for every machine at once.");
        if (word !== null && word !== "on" && word !== "off") throw new Error("Not one of its choices.");
        const m = { ...(layer.machine ?? {}) };
        if (word === "off") m.hold = false; else delete m.hold;
        if (Object.keys(m).length) layer.machine = m; else delete layer.machine;
      } else if (field === "home") {
        if (!machine) throw new Error("Home Assistant is set per machine.");
        const on = word === "on";
        if (on === (machine === LOCAL)) delete layer.home; else layer.home = on;
      } else {
        const l = LIMITS.find((x) => x.field === field);
        let v: unknown;
        if (word === null) v = undefined;
        else if (field === "start_load") v = loadValue(word);
        else if (l) v = /^off$/i.test(word) || word === "" ? null : Math.max(l.min, Math.min(l.max, Number.parseFloat(word)));
        else if (field === "overload") v = /^off$/i.test(word) ? 0 : /^\d+(\.\d+)?× cores$/.test(word) ? Number.parseFloat(word) : NaN;
        else if (field === "low_priority") v = word === "on";
        else if (field === "worker_memory") { const n = word === "Off" ? 0 : parseInt(word, 10); v = CAPS.includes(n) ? n : NaN; }
        else throw new Error("That setting can't be changed here.");
        if (typeof v === "number" && !Number.isFinite(v)) throw new Error("Not one of its choices.");
        const part = partOf(field), m = { ...(layer[part] ?? {}) };
        if (v === undefined) delete m[field]; else m[field] = v;
        if (Object.keys(m).length) layer[part] = m; else delete layer[part];
      }
      if (machine && !Object.keys(layer).length) delete next.machines[machine];
    } else if (task) {
      const [, , , choices] = task;
      let value = word === null ? null : valueFor(choices, word);
      if (value === undefined || (typeof value === "number" && !Number.isFinite(value))) throw new Error("Not one of its choices.");
      if (!Array.isArray(choices) && value !== null) value = Math.max(choices.min, Math.min(choices.max, Math.round(value)));
      put(section, field, value);
    } else if (word === null && key in GROUPED) {
      // Reset of a row that opens others: each goes back
      for (const f of GROUPED[key]) put("tasks", f, null);
    } else if (key === "tasks.base") {
      // a space's own (the service checked the branch is there first); empty: back to the folder's branch
      if (!space) throw new Error("A base branch is set per space.");
      put("tasks", "base", word?.trim() ? word.trim() : null);
    } else if (key === "tasks.claude_flags" || key === "tasks.codex_flags") {
      // herdr-task's own list (service/main.ts asked `herdr-task flags` first); null: back to the level above
      let v: unknown = null;
      if (word !== null && word.trim()) {
        try { v = JSON.parse(word); } catch { throw new Error("Not a list of flags."); }
        if (!Array.isArray(v) || v.some((x) => typeof x !== "string" || !x.startsWith("-"))) throw new Error("Not a list of flags.");
      }
      put("tasks", field, v);
    } else if (key === "tasks.branch") {
      // a pattern herdr-task can fill in (core/settings.js branchPattern); empty: back to the level above
      const v = word?.trim() ?? "";
      const why = branchPattern(v);
      if (why) throw new Error(why);
      put("tasks", "branch", v || null);
    } else if (section === "tasks" && NOTES.some((n) => n.field === field)) {
      put("tasks", field, word === null ? null : word.slice(0, 8000));
    } else if (section === "role" && ROLES.some((r) => r.id === field)) {
      // a role's agent: { agent, model, effort, fast } as the window's model button keeps it
      let v: any = null;
      if (word !== null) {
        try { v = JSON.parse(word); } catch { throw new Error("Not an agent."); }
        const ok = (x: unknown) => x == null || (typeof x === "string" && /^[\w.\[\]-]{1,60}$/.test(x));
        // SF-125: pi and opencode run the tasks' workers and (pi only) reviewers, never an Assistant (herdr-task's argv_for
        // builds their command; the window's pickers don't offer them, a settings file or this API does).
        const others = field === "worker" ? ["pi", "opencode"] : field === "reviewer" ? ["pi"] : [];
        const okModel = (x: unknown) => ok(x) || (others.includes(v?.agent) && typeof x === "string" && /^[\w.\[\]\/:#-]{1,80}$/.test(x));
        if (![ "claude", "codex", ...others].includes(v?.agent) || !okModel(v.model) || !ok(v.effort)) throw new Error(others.length ? "Pick Claude Code, Codex, pi or opencode." : "Pick Claude Code or Codex.");
        // its permission mode, as the window's Permissions pick (one of the CLI's modes; none: the CLI's own default)
        const PERM: Record<string, string[]> = { claude: ["manual", "auto", "acceptEdits", "plan", "bypassPermissions"], codex: ["read-only", "auto", "full"], pi: ["full"], opencode: ["manual", "auto"] };
        if (v.perm != null && !PERM[v.agent].includes(v.perm)) throw new Error("Not one of its permission modes.");
        v = { agent: v.agent, model: v.model ?? null, effort: v.effort ?? null, fast: v.fast === "ultrafast" && v.agent === "codex" ? "ultrafast" : !!v.fast, perm: v.perm ?? null };
      }
      put(field, null, v);
    } else if (section === "autopilot" && AP.FIELDS.includes(field)) {
      // Autopilot, Everywhere's or a space's own: a schedule's words (checked by herdr-task first: service/autopilot.ts),
      // "" for none; events by their names; the heartbeat's words
      let v: unknown = null;
      if (word !== null && field === "every") v = word.trim().slice(0, 200);
      else if (word !== null && field === "events") {
        const on = word.split(",").map((x) => x.trim()).filter(Boolean);
        if (on.some((x) => !AP.EVENTS.some(([e]: string[]) => e === x))) throw new Error("Not an event Autopilot knows.");
        v = AP.eventsIn(on);
      } else if (word !== null && field === "direction") v = AP.directionOf(word) || null;
      else if (word !== null) v = word.slice(0, 8000);
      put("autopilot", field, v);
    } else if (key === "agents.reactions" || key === "assistant.reactions") {
      // on or off (assistant.reactions: its key before it was for every agent); the same as what this level would
      // inherit unsets it, so it follows again (as the window's)
      if (word !== null && word !== "on" && word !== "off") throw new Error("Not one of its choices.");
      const parent = space ? file.everywhere?.agents?.reactions ?? DEFAULTS.agents.reactions : DEFAULTS.agents.reactions;
      put("agents", "reactions", word === null || (word === "on") === parent ? null : word === "on");
    } else if (key === "agents.suggestions") {
      // on or off; the same as what this level would inherit unsets it, so it follows again (as Reactions)
      if (word !== null && word !== "on" && word !== "off") throw new Error("Not one of its choices.");
      const parent = space ? file.everywhere?.agents?.suggestions ?? DEFAULTS.agents.suggestions : DEFAULTS.agents.suggestions;
      put("agents", "suggestions", word === null || (word === "on") === parent ? null : word === "on");
    } else if (key === "agents.feedback") {
      // on or off; the same as what this level would inherit unsets it, so it follows again (as Reactions)
      if (word !== null && word !== "on" && word !== "off") throw new Error("Not one of its choices.");
      const parent = space ? file.everywhere?.agents?.feedback ?? DEFAULTS.agents.feedback : DEFAULTS.agents.feedback;
      put("agents", "feedback", word === null || (word === "on") === parent ? null : word === "on");
    } else if (key === "agents.comeback") {
      // Everywhere's only: on (its default) unsets it
      if (space) throw new Error(COMEBACK.everywhere);
      if (word !== null && word !== "on" && word !== "off") throw new Error("Not one of its choices.");
      put("agents", "comeback", word === "off" ? false : null);
    } else if (key === "updates.notify") {
      // Tell me about new versions (SF-305): every machine's, on unless false
      if (word !== "on" && word !== "off") throw new Error("Not one of its choices.");
      put("updates", "notify", word === "off" ? false : null);
    } else if (key === "updates.later") {
      put("updates", "later", word);
    } else if (key === "backup.agent") {
      // off is "off"; on follows what it would get anyway when that is on, else names the other CLI (as the window's)
      const parent = space ? file.everywhere?.backup?.agent ?? null : null;
      const worker = (space ? file.spaces?.[space]?.worker?.agent : null) ?? file.everywhere?.worker?.agent ?? "claude";
      put("backup", "agent", word === null ? null : word === "off" ? "off" : parent === "off" ? (worker === "codex" ? "claude" : "codex") : null);
    } else throw new Error("That setting can't be changed here.");

    writeSettings(next);
    this.read();
  }
}
