// Settings > Machines (HERD-40), as Skepr's Machine settings and its health and plan-limits
// views. Machine-only settings live here as rows (there is no machine scope any more):
// - For every machine: one switch over what holds new tasks on a busy machine ("hold" in "machine" in Everywhere's layer of
//   ~/.config/skepr/settings.json, on unless false; herdr-task's settings.holds), the memory one worker may use, and the
//   "machines" add-on (layout.js). Folded under Advanced: what counts as busy (start_memory, start_disk, start_load: the queue
//   for the processor over 1 minute, × cores; and over 5 minutes, which is kept as tasks.overload, SF-137) and low_priority.
// - Then each machine: its health and what is left of each agent CLI's plan (machines.js), its
//   Home Assistant, and Limits: the same rows, its own (machines[key].machine, machines[key].tasks.overload) or as every machine.
// Values a machine set for all its spaces before (agents, tasks: the old machine scope) still
// apply there (herdr-task's settings_for and coordinator.js read them); they show on that
// machine with Reset, and nothing new is written there.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { machines, home, readTextFile, setShared, shared } from "herdr";
import { machinesInOrder, machineOrderOf } from "./core/spaces.js";
import { HOLD, machineDetails, pollNow } from "./machines.js";
import { LOCAL_MACHINE } from "./coordinator.js";
import { TEXT, button, link, segmented, toggleSwitch } from "./ui.js";
import { addonRow } from "./layout.js";
import { dirsReady } from "./dirs.js";
// The rows' words, a machine block's and Home Assistant's lines: core/settings.js, shared with the web app.
import { go } from "./repeat.js";
import { MACHINES, OLD_NAMES, OVERLOAD, SET_FOR_MACHINE, RESET, machinesOwn, homeAbout, machineLabel, loadStep, loadWord } from "./core/settings.js";

const pct = (v) => (v == null ? "Off" : `${v}%`);
const words = (field) => MACHINES.limits.find((l) => l.field === field);
const LIMITS = [
  { ...words("start_memory"), step: 5, lo: 10, hi: 100, fmt: pct },
  { ...words("start_disk"), step: 5, lo: 10, hi: 100, fmt: pct },
  { ...words("start_load"), next: loadStep, fmt: loadWord },
];
const CAPS = [0, 1, 2, 4, 8, 16, 32];
const BASE = { ...HOLD, overload: 25, low_priority: true, worker_memory: 0 };
const FIELDS = [...LIMITS.map((l) => l.field), "overload", "low_priority", "worker_memory"];
// The overload limit is kept among a layer's tasks (tasks.overload, where it always was), the others in its "machine".
const partOf = (field) => (field === "overload" ? "tasks" : "machine");
const inLayer = (layer, field) => { const v = layer?.[partOf(field)]?.[field]; return field === "overload" ? v ?? undefined : v; };
export const holdOn = (cfg) => cfg?.everywhere?.machine?.hold !== false;

const toMachine = (key) => (key === LOCAL_MACHINE ? null : key); // machines.js: null is this computer
const label = machineLabel;
// in the sidebar's order (shared "spaces-chat".machineOrder, SHEP-153), as the web app's Settings
const keysNow = () => machinesInOrder([null, ...machines().filter((m) => m.name && !m.temporary).map((m) => m.name)], machineOrderOf(shared("spaces-chat")))
  .map((k) => k || LOCAL_MACHINE);

// Reads plan limits older than a minute the first time the section shows.
function askOnce(view, cx) {
  if (view._machinesAsked) return;
  view._machinesAsked = true;
  go(cx, async (cx) => { await pollNow({ limitsOlder: 60000 }); cx.notify(); });
}

// Home Assistant (HERD-51), as Skepr's home spaces: a machine's home space (its ~) has an
// Assistant that also looks after the machine; this computer's keeps every machine's overview.
// Per machine in ~/.config/skepr/settings.json machines[key].home; unset, on for this computer only.
// What herdr-task's home round last found (~/.local/share/skepr/tasks/.home.json) says how each is now.
export const homeOn = (cfg, key) => {
  const v = cfg?.machines?.[key]?.home;
  return typeof v === "boolean" ? v : key === LOCAL_MACHINE;
};
function readHome(view, cx) {
  if (view._homeAt && Date.now() - view._homeAt < 15000) return;
  view._homeAt = Date.now();
  cx.spawn(async (cx) => {
    try { view._home = JSON.parse((await readTextFile(`${(await dirsReady()).tasks}/.home.json`)) ?? "{}") ?? {}; } catch { view._home = {}; }
    cx.notify();
  });
}
function homeRow(view, t, k) {
  const on = homeOn(view.cfg, k), st = view._home?.machines?.[k];
  const make = () => setShared("home.makereq", { machine: toMachine(k), at: Date.now() });
  const set = (_next, _e, cx) => {
    view.change((next) => {
      const layer = ((next.machines ??= {})[k] ??= {});
      // Kept only where it differs from the default (on for this computer only).
      if (!on === (k === LOCAL_MACHINE)) delete layer.home;
      else layer.home = !on;
      if (!Object.keys(layer).length) delete next.machines[k];
    }, cx);
    if (!on) make();
    view._homeAt = 0;
  };
  const about = homeAbout(on, st);
  const missing = on && !st?.space && !st?.error && view._home;
  return view.row(t, MACHINES.home.title, about, h_flex().gap(10).items_center()
    .when(Boolean(missing), (el) => el.child(button(`home-make-${k}`, MACHINES.home.make, { onClick: () => make() })))
    .child(toggleSwitch(`home-${k}`, on, set)));
}

// Writes one machine setting: for all machines (key null) or one machine's own; undefined drops it.
function write(view, key, field, value, cx) {
  view.change((next) => {
    const layer = key ? ((next.machines ??= {})[key] ??= {}) : (next.everywhere ??= {});
    const part = partOf(field), m = { ...(layer[part] ?? {}) };
    if (value === undefined) delete m[field];
    else m[field] = value;
    if (Object.keys(m).length) layer[part] = m;
    else delete layer[part];
    if (key && !Object.keys(layer).length) delete next.machines[key];
  }, cx);
}

// The limits' rows by key ("machine.start_memory" …), for all machines (key null) or one machine's own, and the titles of
// those that aren't the default. Under each: on all machines, how many set their own; on a machine, "Set for this machine ·
// Reset" where it is. While nothing is held for a busy machine, what counts as busy is greyed: it holds nothing.
function limitRows(view, t, key) {
  const every = view.cfg.everywhere ?? {}, own = key ? view.cfg.machines?.[key] ?? {} : every;
  const base = (f) => { const v = key ? inLayer(every, f) : undefined; return v === undefined ? BASE[f] : v; };
  const mine = (f) => inLayer(own, f) !== undefined;
  const valueOf = (f) => (mine(f) ? inLayer(own, f) : base(f));
  const id = (f) => `${key ?? "all"}-${f}`;
  const off = !holdOn(view.cfg);
  const line = (f) => {
    const row = h_flex().gap(6).items_center().text_size(TEXT.label);
    if (key) {
      return !mine(f) ? null
        : row.child(div().text_color(t.accent).child(SET_FOR_MACHINE)).child(div().text_color(t.dim).child("·"))
          .child(link(`ml-reset-${id(f)}`, RESET, (_e, cx) => write(view, key, f, undefined, cx)));
    }
    const n = Object.values(view.cfg.machines ?? {}).filter((m) => inLayer(m, f) !== undefined).length;
    return n ? row.child(div().text_color(t.dim).child(machinesOwn(n))) : null;
  };
  // Set to what it would be anyway: it follows (all machines, or the default) again.
  const put = (f, v, cx) => write(view, key, f, JSON.stringify(v) === JSON.stringify(base(f)) ? undefined : v, cx);
  const rows = {}, changed = [];
  const add = (f, title, about, control, held = false) => {
    rows[`machine.${f}`] = view.row(t, title, about, held && off ? div().opacity(0.5).child(control) : control, null, null, line(f));
    if (JSON.stringify(valueOf(f)) !== JSON.stringify(BASE[f])) changed.push(title);
  };
  for (const l of LIMITS) {
    const v = valueOf(l.field);
    const next = l.next ?? ((from, by) => Math.max(l.lo, Math.min(l.hi, from + by * l.step)));
    const step = (by) => (_e, cx) => { if (!off) put(l.field, next(v ?? HOLD[l.field], by), cx); };
    add(l.field, l.title, l.about, view.stepper(t, `ml-${id(l.field)}`, l.fmt(v), step(-1), step(1)), true);
  }
  const over = Number(valueOf("overload")) || 0;
  const levels = OVERLOAD.some(([v]) => v === over) ? OVERLOAD : [...OVERLOAD, [over, `${over}× cores`]].sort((a, b) => a[0] - b[0]);
  add("overload", MACHINES.overload.title, MACHINES.overload.about,
    segmented(`ml-${id("overload")}`, levels, over, (v, _e, cx) => put("overload", v, cx), { disabled: off }));
  add("low_priority", MACHINES.low.title, MACHINES.low.about,
    toggleSwitch(`ml-${id("low")}`, valueOf("low_priority") !== false, (next, _e, cx) => put("low_priority", next, cx)));
  const folded = [...changed];
  const cap = Number(valueOf("worker_memory")) || 0;
  const capStep = (d) => (_e, cx) => put("worker_memory", CAPS[Math.max(0, Math.min(CAPS.length - 1, CAPS.findIndex((c) => c >= cap) + d))], cx);
  add("worker_memory", MACHINES.cap.title, MACHINES.cap.about, view.stepper(t, `ml-${id("cap")}`, cap ? `${cap} GB` : "Off", capStep(-1), capStep(1)));
  return { rows, changed: folded, own: FIELDS.filter(mine).length };
}

// The switch over them all (core/settings.js MACHINES.hold): on is the default, so only off is kept.
const holdRow = (view, t) => view.row(t, MACHINES.hold.title, MACHINES.hold.about,
  toggleSwitch("machine-hold", holdOn(view.cfg), (next, _e, cx) => write(view, null, "hold", next ? undefined : false, cx)));

// What a machine set for all its spaces before: its layer without its own rows, its Home Assistant and its overload limit.
const ownKeys = ["machine", "home"];
const oldOf = (layer) => Object.entries(layer).filter(([key]) => !ownKeys.includes(key))
  .flatMap(([key, v]) => (["tasks", "automations"].includes(key) && v && typeof v === "object"
    ? Object.keys(v).filter((f) => f !== "overload").map((f) => (key === "automations" ? key : f)) : [key]));

// One machine: its health and plans, its Home Assistant, its own limits, and what it set before.
function machineBlock(view, t, k) {
  const oldNames = [...new Set(oldOf(view.cfg.machines?.[k] ?? {}).map((x) => OLD_NAMES[x] ?? x))];
  const dropOld = (_e, cx) => view.change((next) => {
    const l = next.machines?.[k];
    if (!l) return;
    const overload = l.tasks?.overload;
    for (const key of Object.keys(l)) if (!ownKeys.includes(key)) delete l[key];
    if (overload != null) l.tasks = { overload };
    if (!Object.keys(l).length) delete next.machines[k];
  }, cx);
  const limits = limitRows(view, t, k);
  return v_flex().id(`mach-${k}`)
    .child(div().pt(26).pb(10).text_size(TEXT.body).font_semibold().text_color(t.foreground).child(label(k)))
    .child(div().pb(12).border_b(1).border_color(t.border).child(machineDetails(t, toMachine(k))))
    .child(homeRow(view, t, k))
    .child(view.opens(t, `limits-${k}`, MACHINES.own.title, MACHINES.own.about, limits.own ? MACHINES.own.some(limits.own) : MACHINES.own.same, null,
      () => FIELDS.map((f) => limits.rows[`machine.${f}`])))
    .when(oldNames.length > 0, (el) => el.child(view.row(t, MACHINES.old.title, MACHINES.old.about(oldNames),
      button(`ml-old-${k}`, RESET, { onClick: dropOld }))));
}

export function machinesSection(view, t, cx) {
  readHome(view, cx);
  askOnce(view, cx);
  const all = limitRows(view, t, null);
  return view.grouped(t, "machines", { ...all.rows, "machine.hold": holdRow(view, t), "addon.machines": addonRow(view, t, "machines") ?? [] },
    all.changed, keysNow().map((k) => machineBlock(view, t, k)));
}
