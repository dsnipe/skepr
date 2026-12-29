// Skepr was updated while Herdr's window stayed open (SF-282): the window keeps the code each changed mod had before, for
// as long as it runs, so a restart is good advice, at a time that suits the person. `skepr install` leaves the time it
// changed mods in a file; the toasts mod asks here whether this window has started since.
// Used by mods/toasts only. Shared: the source is lib/restart-advice.js; bin/sync-shared copies it into each mod in lib/COPIES.

import { appHome, readTextFile, shared, setShared } from "herdr";

export const ADVICE = "restart.advice";    // shared: { at, closed? }, the install the card is about
export const ADVICE_TITLE = "Restart Herdr when it suits you";
export const ADVICE_BODY = "Skepr was updated, and this window still holds the old version in memory beside the new one. Your agents keep running.";

// Herdr's engine for mods, which holds that memory, keeps globalThis when it loads a mod anew and begins a new one when
// it is replaced or the window restarts.
const STARTED = (globalThis.skeprStarted ??= Date.now());

const mark = () => `${appHome()}/data/skepr/restart.json`;

// Before the first drawing: one that a restart has answered isn't shown again while the file is read.
export const dropAdvice = (started = STARTED) => { if (shared(ADVICE) && !(shared(ADVICE).at > started)) setShared(ADVICE, null); };

export async function readAdvice(started = STARTED) {
  const text = await readTextFile(mark()).catch(() => null);
  let at = 0;
  try { at = Number(JSON.parse(text ?? "null")?.at) || 0; } catch {}
  const was = shared(ADVICE);
  if (at <= started) { if (was) setShared(ADVICE, null); }
  else if (was?.at !== at) setShared(ADVICE, { at });
}

export const closeAdvice = () => setShared(ADVICE, { ...shared(ADVICE), closed: true });
