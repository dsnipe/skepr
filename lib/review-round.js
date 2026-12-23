// "One more round" in the window: the Tasks card's button and yes (mods/tasks) and the button on a worker's question in
// its Assistant's chat (mods/chat) both add the round here. herdr-task's review-more on the task's machine and folder:
// it adds the round, clears the question and tells the worker, with no Assistant in between. Resolves with its JSON,
// rejects with its words. Shared: the source is lib/review-round.js; bin/sync-shared copies it into each mod in lib/COPIES.
import { exec, appHome } from "herdr";
import { detach, settle } from "./core/pending.js";

export async function addRound({ machine, ref, folder }) {
  const run = (args) => exec(`${appHome()}/mods/tasks/bin/herdr-task`, args);
  // still running there after a slow or dropped link: its real result, followed (core/pending.js)
  const r = await settle(run, await run(detach([...(machine ? ["--on", machine] : []), "review-more", "--json", "--folder", folder, ref])));
  let out = null;
  try { out = JSON.parse(r.stdout || "null"); } catch {}
  if (r.code !== 0 || !out || out.error) throw new Error(out?.error || r.stderr?.trim().split("\n").pop() || "herdr-task refused it.");
  return out;
}
