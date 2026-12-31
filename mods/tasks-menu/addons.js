// Add-ons (Skepr 3.0.0, everything is a plugin): each feature can be switched off in Skepr
// settings (General, most of them). lib/addons.json names each one, what it is made of and what it needs; an
// add-on without "switch" is always on. The off list lives in two places that say the same:
// shared "addons.off" (what the window's mods read, so a flip shows at once) and "everywhere.off"
// in ~/.config/skepr/settings.json (written by the settings window, pushed to other machines with the
// rest of Everywhere; herdr-task reads it for its background work: autopilot, browsers, the sync
// to other machines).
// Shared: the source is lib/addons.js; bin/sync-shared copies it into each mod in lib/COPIES.
// Edit lib/addons.js, never a mod's copy, then run bin/sync-shared.
// An experiment (EXPERIMENTS; "experiment" in lib/addons.json) is the other way round: off until it is turned on
// (`skepr experiments on insights`), so the ones on are kept: shared "addons.experiments", "everywhere.experiments".
// While off it is shown nowhere, Skepr settings included (offered()).
//   on("voice")                  false only when the person switched it off; an experiment: true only when they turned it on
//   await manifest()             lib/addons.json, as installed (appHome()/lib)
//   offered(m)                   the add-ons Settings has a switch for now
//   flip("voice", false)         flipped in shared state; returns what writes it into the settings file's "everywhere"

import { shared, setShared, appHome, readTextFile } from "herdr";

// The ids marked "experiment" in lib/addons.json (test_repo.py checks they agree): on() can't wait for a file, and must not
// take one for a feature that is on.
export const EXPERIMENTS = ["autopilot", "calls", "insights"];

const list = (key) => (Array.isArray(shared(key)) ? shared(key) : []);

// The usage log's add-on had the id "insights" before there were experiments: an off of that time still holds for it, unless it was
// turned on since as an experiment (service/window.ts and herdr_task/base.py say the same).
const offBefore = (id) => id === "usage" && list("addons.off").includes("insights") && !list("addons.experiments").includes("usage");

export const on = (id) => (EXPERIMENTS.includes(id) ? list("addons.experiments").includes(id) : !list("addons.off").includes(id) && !offBefore(id));

export const offered = (m) => (m?.addons ?? []).filter((a) => a.switch && (!a.experiment || on(a.id)));

let cached = null, askedAt = 0; // while the read is out: when it went
export function manifest() {
  // (a read a closed view began never ends: made again after a minute)
  if (cached && !(askedAt && Math.abs(Date.now() - askedAt) > 60000)) return cached;
  askedAt = Date.now();
  cached = readTextFile(`${appHome()}/lib/addons.json`).then((s) => JSON.parse(s ?? "null")).catch(() => null)
    .finally(() => { askedAt = 0; });
  return cached;
}

// What stops a flip: turning `id` on needs its needs on first; turning it off waits until the on
// add-ons that need it are off. The ids in the way, [] when none.
export function blockers(m, id, next) {
  const all = m?.addons ?? [];
  if (next) return (all.find((a) => a.id === id)?.needs ?? []).filter((n) => !on(n));
  return all.filter((a) => on(a.id) && (a.needs ?? []).includes(id)).map((a) => a.id);
}

export function flip(id, next) {
  const field = EXPERIMENTS.includes(id) ? "experiments" : "off", key = `addons.${field}`;
  // the usage log goes off under both its ids: a linked machine with an older Skepr knows only "insights"
  const its = id === "usage" ? ["insights", "usage"] : [id];
  const ids = next === (field === "experiments") ? [...new Set([...list(key), ...its])] : list(key).filter((x) => !its.includes(x));
  setShared(key, ids);
  return (everywhere) => { if (ids.length) everywhere[field] = ids; else delete everywhere[field]; };
}
