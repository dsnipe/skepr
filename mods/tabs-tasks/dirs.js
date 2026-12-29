// Where Skepr keeps its data on this computer, for the window's mods (core/paths.js; the move:
// mods/tasks/bin/herdr_task/layout.py): ~/.local/share/skepr/tasks, ~/.config/skepr/settings.json, ... once
// this computer's data moved there, else where it was. A mod has no environment of its own, so the first use asks a
// shell once (SKEPR_HOME, XDG_*, the LAYOUT files); until it answers, dirs() gives Skepr's usual folders, which is right but
// for a custom place, a rollback, or the minute in which an install is taking over from before.
//   dirs().tasks, dirs().settings, dirs().artifacts, ...     now (sync)
//   await dirsReady()                                          the answer, then dirs() is exact
// On another machine: put SH (core/paths.js) first in the script and use $SHEP_TASKS, $SHEP_SETTINGS, ...
// Shared: the source is lib/dirs.js; bin/sync-shared copies it into each mod in lib/COPIES.

import { home, exec } from "herdr";
import { pathsFrom, SH_PRINT } from "./core/paths.js";
import { hostFull, isOutOfMemory } from "./host-full.js";

let known = null;
let asking = null;
let at = 0;
let askedAt = 0; // while a question is out: when it went
const ANSWER_LIMIT = 35000; // longer than an exec's 30 s

const fallback = () => {
  const h = home();
  return pathsFrom(h, { config: `${h}/.config/skepr`, data: `${h}/.local/share/skepr`, state: `${h}/.local/state/skepr` }, true);
};

/** Asks this computer's shell once (again after `again`, e.g. once the data moved, or when no answer came: Herdr can
    cut the question off, and everything that waits for it would wait for ever). */
export function dirsReady(again = false) {
  if (again || (askedAt && Math.abs(Date.now() - askedAt) > ANSWER_LIMIT)) asking = null;
  if (asking) return asking;
  const mine = askedAt = Date.now();
  let question;
  // Out of host tasks (lib/host-full.js): asked as a module loads, a refusal here would fail the whole mod.
  try { question = exec("sh", ["-c", SH_PRINT]); }
  catch (e) { askedAt = 0; if (!hostFull(e) || isOutOfMemory(e)) throw e; return Promise.resolve(known ?? fallback()); }
  asking = question.then((r) => {
    if (askedAt === mine) askedAt = 0;
    const j = JSON.parse(String(r?.stdout ?? "").trim().split("\n").pop() || "null");
    at = Date.now();
    if (j?.home && j.data) known = pathsFrom(j.home, { config: j.config, data: j.data, state: j.state, templates: j.templates || undefined }, !!j.on);
    return dirs();
  }).catch(() => { if (askedAt === mine) askedAt = 0; return dirs(); });
  return asking;
}

dirsReady();   // asked at once, so the window's first writes already go to the exact place

/** This computer's paths now: exact once dirsReady() answered, else Skepr's usual folders. */
export function dirs() {
  if (!known) dirsReady(); // the question under way, or a new one when its answer never came
  // asked again every 10 s, so a move (or a rollback) while the window runs is followed; until then the old paths
  // lead to the same data, and what it wrote at the new ones just after a rollback is taken back (layout.heal_back)
  else if (known && Date.now() - at > 10_000) { at = Date.now(); dirsReady(true); }
  return known ?? fallback();
}
