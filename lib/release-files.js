// The window's side of "a new release is out" (SF-305): reads the two files bin/skepr writes (core/release.js says what
// they hold) and the settings, and runs `skepr release` for a button.
// Shared: the source is lib/release-files.js; bin/sync-shared copies it into each mod in lib/COPIES.

import { appHome, exec, home, readTextFile } from "herdr";
import { dirs } from "./dirs.js";
import { RELEASE_FILE, UPDATE_FILE, keptOf } from "./core/release.js";

const json = async (path) => {
  try { return JSON.parse((await readTextFile(path)) ?? "null"); } catch { return null; }
};

/** { release, update, notify, later, version: the installed one } */
export async function readRelease() {
  const [release, update, settings] = await Promise.all([json(`${home()}/${RELEASE_FILE}`), json(`${home()}/${UPDATE_FILE}`), json(dirs().settings)]);
  let version = release?.current;
  if (!version) {
    const rec = await json(`${appHome()}/data/skepr/installed.json`);
    version = rec?.release || rec?.version || "";
  }
  return { release, update, version, ...keptOf(settings) };
}

/** `skepr release …`: null when it worked, else why not, in words. */
export async function releaseRun(...args) {
  const r = await exec(`${home()}/.local/bin/skepr`, ["release", ...args]).catch((e) => ({ code: 1, stderr: e?.message ?? String(e) }));
  if (r?.code === 0) return null;
  return String(r?.stderr ?? "").trim().split("\n").pop()?.replace(/^skepr: /, "") || "skepr didn't run";
}
