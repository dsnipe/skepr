// The "a new release is out" card (SF-305): what it says, in the window and on the web. bin/skepr asks for releases and
// runs the update (skepr release), and keeps both in two files beside the service; this only reads what they hold.
// release.json: { at, current, newer: { version, notes: [] } | null }. update.json: { state, version, at, beat, step, why }.
// The notes came from the network: they are plain text here and are drawn as text, never as markup.
// Shared core: the source is core/release.js; bin/sync-shared copies it into the mods in lib/COPIES. Edit it here, never
// a copy.

export const RELEASE_FILE = ".local/share/skepr/release.json";
export const UPDATE_FILE = ".local/share/skepr/update.json";
export const BY_HAND = "skepr update";
export const CHECK = "skepr doctor";
export const UPDATE = "Update", LATER = "Later", CLOSE = "Close", COPY = "Copy command";
export const OUT = (v) => `Skepr ${v} is out`;
export const OTHERS = "Your other machines with their own Skepr update separately.";
export const KEEP_RUNNING = "Your agents keep running.";
export const STOPPED = "The update stopped half way.";
export const SETTING = { title: "Tell me about new versions", about: "A card when a release is out. Off: nothing asks GitHub." };
export const VERSION_TITLE = "Version";

// the job beats every 5 s (bin/skepr run_update)
const BEAT_LOST_MS = 60_000;
// an update that ended isn't news for ever
const DONE_MS = 7 * 24 * 3600_000;

/** -1, 0, 1 as a is older than, the same as, or newer than b (x.y.z; anything else counts as 0.0.0). */
export function compare(a, b) {
  const t = (v) => String(v ?? "").split(".").map((x) => Number.parseInt(x, 10) || 0);
  const x = t(a), y = t(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0) ? -1 : 1;
  return 0;
}

const version = (v) => (typeof v === "string" && /^\d+\.\d+\.\d+$/.test(v) ? v : null);
const words = (v) => (typeof v === "string" ? v : "");

/** The release that is out and installable now, or null. */
export function newerOf(release) {
  const v = version(release?.newer?.version);
  return v && compare(v, release?.current) > 0 ? { version: v, notes: (Array.isArray(release.newer.notes) ? release.newer.notes : []).filter((x) => typeof x === "string") } : null;
}

/** The update under way or ended, as it is now: a job that went silent ended badly. */
export function updateOf(update, now = Date.now()) {
  const v = version(update?.version);
  if (!v || !["running", "done", "failed"].includes(update.state)) return null;
  const lost = update.state === "running" && Math.abs(now - (update.beat || 0)) > BEAT_LOST_MS;
  return { state: lost ? "failed" : update.state, version: v, step: words(update.step), why: lost ? STOPPED : words(update.why), at: update.at || 0 };
}

/** The card about an update that ended, or null. */
function endedCard(u, { release, others, now }) {
  // over once something newer is installed or known: what is left to say is about that
  const above = [release?.current, newerOf(release)?.version].some((v) => u && v && compare(v, u.version) > 0);
  if (above) return null;
  if (u?.state === "done" && u.why)
    return { kind: "failed", version: u.version, title: `Skepr ${u.version} installed, with problems`, lines: [u.why], more: `To see them, run: ${CHECK}`, command: CHECK };
  if (u?.state === "done" && now - u.at < DONE_MS) return { kind: "done", version: u.version, title: `Updated to ${u.version}`, lines: [], more: others ? OTHERS : "" };
  // a failed one that was installed by hand since is over
  if (u?.state === "failed" && !(release?.current && compare(release.current, u.version) >= 0))
    return { kind: "failed", version: u.version, title: `Skepr ${u.version} didn't install`, lines: [u.why].filter(Boolean), more: `To update by hand, run: ${BY_HAND}` };
  return null;
}

/** The card, or null. release, update: the two files; later: the version Settings keeps as dismissed; notify: the
 *  switch; others: there are other machines. -> { kind: "new" | "running" | "done" | "failed", version, title, lines, more, command? } */
export function cardOf({ release = null, update = null, later = null, notify = true, others = false, now = Date.now() } = {}) {
  const u = updateOf(update, now);
  if (u?.state === "running") return { kind: "running", version: u.version, title: `Updating to ${u.version}…`, lines: [u.step].filter(Boolean), more: KEEP_RUNNING };
  const n = newerOf(release);
  const news = notify && n && !(version(later) && compare(n.version, later) <= 0)
    ? { kind: "new", version: n.version, title: OUT(n.version), lines: n.notes, more: others ? OTHERS : "" } : null;
  // a release after the one an ended update was about is newer news than how that went
  return news && u && compare(news.version, u.version) > 0 ? news : endedCard(u, { release, others, now }) ?? news;
}

/** What Settings keeps about it (Everywhere's "updates"): { notify, later }. */
export const keptOf = (settings) => ({ notify: settings?.everywhere?.updates?.notify !== false, later: settings?.everywhere?.updates?.later ?? null });
