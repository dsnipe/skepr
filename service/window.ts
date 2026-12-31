// The window's own switches and the add-ons', on Settings' pages in the web app (service/settings-pages.ts puts each where the
// window has it): shared keys the window reads (lib/bridge.js brings a change made here to it), and lib/addons.json's switches. An add-on's off is kept where the window keeps it:
// Everywhere's "off" in ~/.config/skepr/settings.json (herdr-task, other machines) and shared "addons.off" (the window's
// mods). An experiment (docs/experiments.md) is off until it is in "experiments" there and in shared "addons.experiments",
// and has a row only while on. The web app leaves an off add-on's plugins out (lib/addons.json's "web") and its pages with them.
import { readFileSync } from "node:fs";
import { readSettings, writeSettings } from "./settings.ts";
import { dirname, join } from "node:path";
import { HOME, appHome } from "./paths.ts";
import type { SettingRow, SettingSection } from "../web/shared/types.ts";
// the switches' words and an add-on's line: core/settings.js, the window's own (mods/skepr-settings/layout.js)
import * as C from "../core/settings.js";

const { SWITCHES: CORE_SWITCHES, STRIP, INSIGHTS, addonAbout } = C as any;
// the repo's lib/addons.json, installed beside the service
const MANIFEST = join(import.meta.dir, "..", "lib", "addons.json");

export const SWITCHES: { id: string; title: string; about: string; key: string }[] = CORE_SWITCHES;

type Addon = { id: string; title: string; row?: string; about: string; switch?: boolean; experiment?: boolean; needs?: string[]; web?: string[] };
let manifest: Addon[] | null = null;
export function addons(): Addon[] {
  try { manifest ??= JSON.parse(readFileSync(MANIFEST, "utf8")).addons ?? []; } catch { manifest = []; }
  return manifest!;
}

function readFile(): any { try { return readSettings(); } catch { return {}; } }
// the ids marked "experiment" there, for when it can't be read: they are off then, never on (test_repo.py checks they agree)
export const EXPERIMENTS = ["autopilot", "calls", "insights"];
type Kept = "off" | "experiments";
const fieldOf = (a: Addon): Kept => (a.experiment ? "experiments" : "off");
const kept = (e: any, field: Kept): string[] => (Array.isArray(e?.[field]) ? e[field] : []);
/** What is switched off in the file. The usage log's add-on had the id "insights" before there were experiments: an off of that
 *  time still holds for it, unless it was turned on since as an experiment (lib/addons.js and herdr_task/base.py say the same). */
const switchedOff = (e: any): string[] => {
  const off = kept(e, "off");
  return off.includes("insights") && !off.includes("usage") && !kept(e, "experiments").includes("usage") ? [...off, "usage"] : off;
};
/** The add-ons that are off: those switched off (Everywhere's "off"), and each experiment not turned on ("experiments"). */
export function offList(): string[] {
  const e = readFile()?.everywhere;
  return [...switchedOff(e).filter((id) => !EXPERIMENTS.includes(id)), ...EXPERIMENTS.filter((id) => !kept(e, "experiments").includes(id))];
}
/** Whether the usage log is written (service/usage.ts): never while the settings can't be read, since it may be off there. */
export function usageOn(): boolean {
  try { return !switchedOff(readSettings()?.everywhere).includes("usage"); } catch { return false; }
}
/** The web app's plugins left out now. */
export const offPlugins = () => addons().filter((a) => offList().includes(a.id)).flatMap((a) => a.web ?? []);

const names = (ids: string[]): string[] => ids.map((id) => addons().find((a) => a.id === id)?.title ?? id);
/** What stops a flip: on needs its needs on; off waits for the on add-ons that need it. */
function blockers(id: string, next: boolean, off: string[]) {
  if (next) return (addons().find((a) => a.id === id)?.needs ?? []).filter((n) => off.includes(n));
  return addons().filter((a) => !off.includes(a.id) && (a.needs ?? []).includes(id)).map((a) => a.id);
}

/** The left panel's own file on this machine, for the strip of projects until its switch was used (mods/projects-sidebar/strip.js). */
function stripFile(): boolean {
  try { return JSON.parse(readFileSync(join(dirname(appHome()), "herdr-projects", "sidebar.json"), "utf8"))?.project_scope === true; } catch { return false; }
}

/** Every switch's row, by key (value: a shared key's, on unless false). The Web add-on's and Reactions' are rows of
 *  service/settings.ts, which say more than on or off. */
export function switchRows(value: (key: string) => unknown): SettingSection {
  const off = offList();
  const rows: SettingRow[] = SWITCHES.map((s) => ({ label: s.title, key: `window.${s.id}`, value: value(s.key) === false ? "off" : "on", options: ["on", "off"], hint: s.about }));
  const strip = value(STRIP.key), noProjects = off.includes("projects");
  rows.push({ label: STRIP.title, key: STRIP.key, value: (typeof strip === "boolean" ? strip : stripFile()) ? "on" : "off", options: ["on", "off"],
    hint: noProjects ? STRIP.off : STRIP.about, ...(noProjects ? { disabled: true } : {}) });
  for (const a of addons().filter((x) => x.switch && !["web", "reactions"].includes(x.id) && !(x.experiment && off.includes(x.id)))) {
    const now = !off.includes(a.id), stop = blockers(a.id, !now, off);
    // one that others need, or that needs one that's off: its switch shows, greyed, and its line says which
    rows.push({ label: a.row ?? a.title, key: `addon.${a.id}`, value: now ? "on" : "off", options: ["on", "off"], hint: addonAbout(a.about, now, names(stop), a.experiment ? a.id : null),
      ...(stop.length ? { disabled: true } : {}),
      // the usage log's Delete…, in its row; it asks first (service/usage.ts deleteAll)
      ...(a.id === "usage" ? { also: { key: "insights.delete", label: INSIGHTS.button, title: INSIGHTS.ask, about: INSIGHTS.about, verb: INSIGHTS.verb, keep: INSIGHTS.keep, done: INSIGHTS.done } } : {}) });
  }
  return { name: "Switches", global: true, rows };
}

/** A switch flipped on the web. setShared: the service's shared document (the bridge brings it to the window). */
export async function setWindow(key: string, word: string | null, setShared: (k: string, v: unknown) => Promise<unknown>) {
  const on = word !== "off";
  const sw = SWITCHES.find((s) => `window.${s.id}` === key);
  if (sw) { await setShared(sw.key, on); return; }
  if (key === STRIP.key) { await setShared(STRIP.key, on); return; }
  const a = addons().find((x) => x.switch && `addon.${x.id}` === key);
  if (!a) throw new Error("That setting can't be changed here.");
  if (blockers(a.id, on, offList()).length) throw new Error(on ? "Turn on what it needs first." : "Turn off what needs it first.");
  const file = readSettings(), field = fieldOf(a);
  const e = (file.everywhere ??= {}), had = kept(e, field);
  // the usage log goes off under both its ids: a linked machine with an older Skepr knows only "insights" (lib/addons.js)
  const its = a.id === "usage" ? ["insights", "usage"] : [a.id];
  const list = on === (field === "experiments") ? [...new Set([...had, ...its])] : had.filter((x) => !its.includes(x));
  if (list.length) e[field] = list; else delete e[field];
  writeSettings(file);
  await setShared(`addons.${field}`, list);
}
