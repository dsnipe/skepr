// The window's side of dictation on this computer (docs/dictation.md): the settings it reads, whether there is an
// ElevenLabs key, and the `skepr dictation` commands (status, download, remove) with the download's progress.
// core/dictation.js says what they mean. Nothing here sends sound or text anywhere.
// Shared: the source is lib/dictation-window.js; bin/sync-shared copies it into each mod in lib/COPIES.

import { appHome, exec, home, readTextFile, window as hostWindow, writeTextFile } from "herdr";
import { dirs } from "./dirs.js";
import * as secrets from "./secrets.js";
import { dictationOf, engineFor, statusKind, withDictation, localHere } from "./core/dictation.js";

// What a Mac app opened from the Dock lacks on its PATH, after the PATH it has.
const PATHS = 'PATH="$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin"; export PATH; ';
export const skeprBin = () => `${home()}/.local/bin/skepr`;
export const platform = () => hostWindow()?.platform ?? "";

export async function readSettings() {
  try { return dictationOf(JSON.parse((await readTextFile(dirs().settings)) ?? "{}")); } catch { return dictationOf({}); }
}

/** Changes dictation's settings (core withDictation), over whatever else was written meanwhile. */
export async function saveSettings(patch) {
  for (let i = 0; i < 3; i++) {
    const raw = await readTextFile(dirs().settings).catch(() => null);
    let file = {};
    try { file = JSON.parse(raw ?? "{}"); } catch { throw new Error("The settings file can't be read."); }
    try {
      await writeTextFile(dirs().settings, JSON.stringify(withDictation(file, patch), null, 2) + "\n", raw ?? undefined);
      return;
    } catch (e) { if (i === 2) throw e; }
  }
}

// An ElevenLabs key: the old file here, or one kept for every space (Settings > Secrets), here or on the machine that
// keeps them. A list that can't be read may hold one, so it counts: nothing changes for who had a key.
let keyed = false;
export async function hasElevenKey() {
  if (keyed) return true;
  const file = await exec("sh", ["-c", 'grep -q "^[[:space:]]*\\(export[[:space:]]*\\)\\{0,1\\}ELEVENLABS_API_KEY=." "$1" 2>/dev/null && echo yes', "x", `${appHome()}/secrets/elevenlabs.env`]).catch(() => null);
  if (file?.stdout?.trim() === "yes") return (keyed = true);
  const list = await secrets.entries().catch(() => null);
  if (!list) return true; // asked again next time: the machine that keeps them may be back
  keyed = list.some((e) => e.name === "ELEVENLABS_API_KEY" && e.scope === "everywhere");
  return keyed;
}
/** Forgets a found key, so Settings reads it again. */
export const forgetKey = () => { keyed = false; };

/** What is picked and which engine does it: { engine, picked, langs, words }. */
export async function readChoice() {
  const s = await readSettings();
  const on = platform();
  const engine = engineFor({ engine: s.engine, hasKey: localHere(on) && !s.engine ? await hasElevenKey() : true, platform: on });
  return { engine, picked: s.engine, langs: s.langs, words: s.words };
}

const last = (s) => String(s ?? "").trim().split("\n").pop() ?? "";
async function skepr(...args) {
  const r = await exec("sh", ["-c", PATHS + 'exec "$0" "$@"', skeprBin(), "dictation", ...args]);
  let out = null;
  try { out = JSON.parse(last(r.stdout)); } catch {}
  if (!out) throw new Error(last(r.stderr).replace(/^skepr: /, "") || "skepr didn't run");
  if (out.error) throw new Error(out.error);
  return out;
}

/** `skepr dictation status --json` for these languages, with its kind (core statusKind); none picked: what is there. */
export async function status(langs) {
  const out = await skepr("status", "--json", ...(langs.length ? ["--langs", langs.join(",")] : []));
  return { ...out, kind: langs.length ? statusKind(out) : "unknown" };
}

/** The record of what is downloaded, as text; null when nothing is. */
export const installed = async (folder) => (await readTextFile(`${folder}/installed.json`).catch(() => null)) ?? null;

export const remove = async () => {
  const r = await exec("sh", ["-c", PATHS + 'exec "$0" dictation remove', skeprBin()]);
  if (r.code !== 0) throw new Error(last(r.stderr).replace(/^skepr: /, "") || "They weren't removed.");
};

/** Starts the download, apart from the window (it goes on if the window reloads): progress.json says how it goes. */
export async function startDownload(langs) {
  const r = await exec("sh", ["-c", PATHS + 'nohup "$0" dictation download --langs "$1" --json </dev/null >/dev/null 2>&1 &', skeprBin(), langs.join(",")]);
  if (r.code !== 0) throw new Error("The download didn't start.");
}

/** A download's progress since `since` (ms): { state: "starting"|"running"|"done"|"failed", pc, why }. No word for
 *  QUIET means it stopped. */
export const QUIET = 45000;
export async function progress(folder, since, now = Date.now()) {
  let p = null;
  try { p = JSON.parse((await readTextFile(`${folder}/progress.json`)) ?? "null"); } catch {}
  if (!p || !(p.beat >= since)) return now - since > QUIET ? { state: "failed", pc: 0, why: "it didn't start" } : { state: "starting", pc: 0, why: "" };
  if (p.state === "running" && now - p.beat > QUIET) return { state: "failed", pc: 0, why: "it stopped" };
  return { state: p.state, pc: p.total ? Math.min(99, Math.floor((100 * p.done) / p.total)) : 0, why: p.why ?? "" };
}
