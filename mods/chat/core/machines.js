// Machine health as the person reads it (CPU, memory, disk, each ok, busy or over), a machine's start limits, and a
// failed read keeping the last good numbers: the rules the window's sidebar (lib/machines.js) and the web app share.
// The numbers come from mods/tasks/bin/herdr_task/machine.py, run on each machine.
// Shared core: the source is core/machines.js; bin/sync-shared copies it into the mods in lib/COPIES.

export const HOLD = { start_load: 1, start_memory: 80, start_disk: 90 };
// Past these a meter is red (as machine.py's ALERT). load: × cores. An ordinary working morning on 8 cores ran at 4 to
// 20 × (median 9) and work slowed down past 15 (SF-130), so red starts there and says something.
export const ALERT = { load: 15, memory: 90, disk: 90 };
// A machine's start limits: Everywhere's, then its own (as herdr-task's machine_limits). Settings
// keys machines by name, "local" for this computer.
export const settingsKey = (machine) => machine ?? "local";
export function holdOf(cfg, machine) {
  return { ...HOLD, ...(cfg?.everywhere?.machine ?? {}), ...(cfg?.machines?.[settingsKey(machine)]?.machine ?? {}) };
}

// A read that didn't work keeps the last good numbers, marked as failed: never a guess.
export function nextRead(prev, fresh) {
  if (fresh.state === "unknown" && prev?.state === "ok") return { ...prev, failed: fresh.why };
  return fresh;
}

const num = (x) => typeof x === "number" && Number.isFinite(x);
// The queue for the processor (the 1-minute load average) in times the cores: "0.4×", "9.4×", "36×".
export const timesOf = (load, cores) => { const per = load / (cores || 1); return `${per >= 9.95 ? Math.round(per) : Math.round(per * 10) / 10}×`; };
export function queueWords(h) {
  const n = Math.round(h.load);
  return `Queue: ${n} ${n === 1 ? "program wants" : "programs want"} to run, ${h.cores} can · ${timesOf(h.load, h.cores)}`;
}
// What a press on that line explains.
export const QUEUE_ABOUT = "Programs running or waiting for their turn on the processor, averaged over the last minute. At 1× each has a core to itself; at 10×, ten share one and everything is slower. New tasks wait by this number, not by the CPU percent.";

// Each meter: name, pct (0 to 100; null: not known), words (its number, or why there is none), level, detail (the line
// under it), waits (new tasks wait because of it), and for CPU its queue ("11×") and about. CPU is the share of the
// processor in use; its level is the queue's, which is what slows a machine and what the limits are set on (SF-199).
// A machine with an older Skepr sends only the load over its cores (`cpu`, over 100 at times): its CPU is unknown.
export function healthMeters(s) {
  const h = s?.health;
  if (!h) return [];
  const hold = { ...HOLD, ...(s.hold ?? {}) };
  const lv = (v, start, alert) => (v > alert ? "over" : start !== null && start !== undefined && v > start ? "busy" : "ok");
  const gb = (b) => `${Math.round(b / 2 ** 30)} GB`;
  const over = (v, start) => start !== null && start !== undefined && v > start;
  const used = num(h.cpu_used) ? Math.max(0, Math.min(100, Math.round(h.cpu_used))) : null;
  const queue = num(h.load) && num(h.cores);
  const start = hold.start_load === null ? null : hold.start_load * h.cores;
  return [
    { name: "CPU", pct: used, words: used !== null ? `${used}%` : h.cpu_soon ? "Not read yet" : "Unknown",
      level: queue ? lv(h.load, start, ALERT.load * h.cores) : "ok", waits: queue && over(h.load, start),
      detail: queue ? queueWords(h) : "", ...(queue ? { queue: timesOf(h.load, h.cores), about: QUEUE_ABOUT } : {}) },
    { name: "Memory", pct: h.memory, words: `${h.memory}%`, level: lv(h.memory, hold.start_memory, ALERT.memory), waits: over(h.memory, hold.start_memory), detail: `${gb(h.mem_used)} of ${gb(h.mem_total)}` },
    ...(h.disks?.length ? [{ name: "Disk", pct: h.disk, words: `${h.disk}%`, level: lv(h.disk, hold.start_disk, ALERT.disk), waits: over(h.disk, hold.start_disk),
      detail: h.disks.map((d) => `${d.path} ${d.pct}% · ${d.free_gb} GB free`).join(" · ") }] : []),
  ];
}

// ---- what the numbers say: the machine details' words (the window's popup and Settings > Machines, the web's popup) --

// ok: quiet; busy: over its start limit (new tasks wait); over: past its alert limit.
const RANK = { ok: 0, busy: 1, over: 2 };
export const worst = (levels) => levels.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), "ok");
export const healthLevel = (s) => worst(healthMeters(s).map((m) => m.level));
// "CPU 12% (queue 0.4×) · Memory 40% · Disk 22%"
export const healthWords = (s) => healthMeters(s).map((m) => `${m.name} ${m.words.toLowerCase()}${m.queue ? ` (queue ${m.queue})` : ""}`).join(" · ");
// A meter's line under its bar: its numbers, and what its level means.
export const meterSub = (m) => [m.detail, m.level === "over" ? (m.queue ? "Very slow now" : "Over its alert limit") : "", m.waits && (m.queue || m.level === "busy") ? "New tasks wait" : ""].filter(Boolean).join(" · ");

// The CLIs with a usage source; any other installed agent says "No usage info".
export const READS = { claude: "Claude Code", codex: "Codex", elevenlabs: "ElevenLabs" };
// A number older than this says how old it is.
export const OLD = 15 * 60000;
export const leftOf = (w) => Math.max(0, Math.round(100 - w.used));
export const liveWindow = (w, now) => !w.resets_at || w.resets_at > now;
// Plan left: amber at a quarter, red at a tenth (Skepr's).
export const planLevelOf = (pct) => (pct <= 10 ? "over" : pct <= 25 ? "busy" : "ok");

// Each installed agent CLI: { cli, name, read, pct (least left now), level }. One without a
// usage source: { cli, name, none: true }.
export function planRows(s, now = Date.now()) {
  if (!s) return [];
  const rows = Object.entries(s.limits ?? {}).map(([cli, read]) => {
    const windows = read.state === "ok" ? (read.windows ?? []).filter((w) => liveWindow(w, now)) : [];
    const pct = windows.length ? Math.min(...windows.map(leftOf)) : null;
    return { cli, name: READS[cli] ?? cli, read, pct, level: pct === null ? "ok" : planLevelOf(pct) };
  });
  for (const a of s.agents ?? []) {
    if (!(a.key in READS) && !rows.some((r) => r.cli === a.key)) rows.push({ cli: a.key, name: a.name, none: true });
  }
  return rows;
}
export const planLevel = (s) => worst(planRows(s).filter((r) => typeof r.pct === "number").map((r) => r.level));
// The meter's words (the web's label for it): its health, then each plan's least left.
export const meterWords = (s) => [healthWords(s), ...planRows(s).filter((r) => typeof r.pct === "number").map((r) => `${r.name} ${r.pct}% left`)].join(" · ");

// The plan pill in a chat's box (SF-122, the designer's variant B): one period, the one closest to its limit, among
// the CLI's fresh windows, and both fresh windows for its detail. Percent of plan, never money.
// Only fresh numbers count: a read that worked, wasn't marked failed, the machine didn't error, and each window's
// own "at" (or the read's) is at most OLD ago. A window with no number is left out; null when none is fresh, so the
// pill hides. The shown period is the highest used share (raw, before rounding), ties to the nearest known refill
// (resets_at), then 5-hour. Its level is from the raw share too: ok under 75% used, busy from 75%, over from 90%
// (planLevelOf, on the share left, reads the same). The displayed share is rounded and clamped like windowWords.
const SHORT = { "5-hour": "5h", Weekly: "7d" };
const ORDER = { "5-hour": 0, Weekly: 1 };
export const planUseLevel = (used) => (used >= 90 ? "over" : used >= 75 ? "busy" : "ok");
const finite = (x) => typeof x === "number" && Number.isFinite(x);
// SF-128, by the age of a window's own reading (never of the poll): up to FRESH (inclusive) it is "fresh", as
// before; over FRESH up to GONE it is "stale" (the number stays, in grey, no amber or red: a stale 90% is not a live
// alarm); from GONE it is "old" (no number, just the word "Plan"). A window whose period has refilled is dropped at once.
// The meter's state is its best window's; its shown period comes from the windows of that state only. null (the pill
// hides) with no reading ever, a failed read, an errored machine, or nothing usable left.
export const FRESH = OLD;
export const GONE = 24 * 3600e3;
export const ageState = (age) => (age <= FRESH ? "fresh" : age < GONE ? "stale" : "old");
const STATE_RANK = { fresh: 0, stale: 1, old: 2 };
export function planMeter(s, cli, now = Date.now()) {
  const read = s?.limits?.[cli];
  if (s?.error || read?.state !== "ok" || read.failed) return null;
  const live = (Array.isArray(read.windows) ? read.windows : []).filter((w) => SHORT[w?.name] && finite(w.used) && liveWindow(w, now)).map((w) => {
    const at = finite(w.at) ? w.at : read.at;
    const shown = Math.min(100, Math.max(0, Math.round(w.used)));
    return { w, at, used: shown, state: ageState(now - at), raw: planUseLevel(w.used) };
  }).filter((x) => finite(x.at) && x.at > 0);
  if (!live.length) return null;
  const state = live.map((x) => x.state).sort((a, b) => STATE_RANK[a] - STATE_RANK[b])[0];
  // a stale or old window never carries a level
  const lv = (x) => (x.state === "fresh" ? x.raw : "ok");
  const when = (x) => (finite(x.w.resets_at) ? x.w.resets_at : Infinity);
  const usable = live.filter((x) => x.state !== "old");
  const pool = state === "old" ? live : usable.filter((x) => x.state === state);
  const top = [...pool].sort((a, b) => {
    if (b.w.used !== a.w.used) return b.w.used - a.w.used;
    const ra = when(a), rb = when(b);
    if (ra !== rb) return ra < rb ? -1 : 1;
    return ORDER[a.w.name] - ORDER[b.w.name];
  })[0];
  const windows = [...pool].sort((a, b) => ORDER[a.w.name] - ORDER[b.w.name]).map((x) => ({
    name: x.w.name, short: SHORT[x.w.name], used: x.used, level: lv(x), state: x.state, at: x.at,
    words: x.state === "old" ? "" : `${x.used}% used`, refill: windowWords(x.w, now).refill }));
  // the shown period's own reading time; the details list only windows of the same age state
  const at = top.at;
  const level = state === "fresh" ? top.raw : "ok";
  return { cli, state, level, shown: state === "old" ? null : { name: top.w.name, short: SHORT[top.w.name], used: top.used, level },
    windows, at, age: ago(at, now), updated: updatedWords({ at }, now) };
}
// The pill's words for assistive tech.
export const planMeterWords = (m) => m.state === "old"
  ? `Plan usage: no recent number, ${m.updated.toLowerCase()}`
  : `Plan usage${m.state === "stale" ? `, ${m.updated.toLowerCase()}` : ""}: ${m.windows.map((w) => `${w.name} ${w.used}% used, ${w.refill}`).join("; ")}`;
// The detail's line, from the reading's own time: "Updated 35 min ago".
export function updatedWords(m, now = Date.now()) {
  const d = now - m.at;
  if (d < 60000) return "Updated just now";
  const mins = Math.round(d / 60000);
  if (mins < 60) return `Updated ${mins} min ago`;
  const h = Math.floor(mins / 60);
  return h < 24 ? `Updated ${h} h ago` : `Updated ${Math.floor(h / 24)} d ago`;
}
// What the window draws in the pill: the ring picture (mods/chat/ring/<icon>.svg), its tone ("dim" is grey), and the
// words after it ({short, pct}, or {word: "Plan"} from 24 h).
export function planLook(m) {
  if (m.state === "old") return { icon: "clock", tone: "dim", word: "Plan" };
  const step = Math.round(m.shown.used / 5) * 5;
  return m.state === "stale" ? { icon: `clock-${step}`, tone: "dim", short: m.shown.short, pct: `${m.shown.used}%` }
    : { icon: `${step}`, tone: m.level, short: m.shown.short, pct: `${m.shown.used}%` };
}
export const readWords = (m) => m.updated;
export const planFeed = (cli) => `Updates when ${READS[cli] === "Codex" ? "Codex" : "Claude"} replies in Skepr.`;

// 2m, 3h 10m, 5d 4h
export function span(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  return h % 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${Math.floor(h / 24)}d`;
}
export const ago = (at, now) => (now - at < 60000 ? "just now" : `${span(now - at)} ago`);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// "Mon 3:05pm", in this clock's time.
export function when(at) {
  const d = new Date(at);
  const hh = d.getHours(), mm = String(d.getMinutes()).padStart(2, "0");
  return `${DAYS[d.getDay()]} ${hh % 12 || 12}:${mm}${hh < 12 ? "am" : "pm"}`;
}

// The details' header: how fresh its numbers are.
export const freshWords = (at, reading, now = Date.now()) =>
  reading ? "Updating…" : at ? (now - at < 60000 ? "Updated just now" : `Updated ${span(now - at)} ago`) : "";
// Beside the Health heading.
export const healthReadWords = (s, now = Date.now()) => (s.error ? "Couldn't read it now" : s.at ? `Read ${ago(s.at, now)}` : "");
// Under it, while there are no meters.
export const noHealthWords = (s) => (s.error ? `Couldn't read it: ${s.error}` : "Reading…");
// The plan block, while there are no CLIs.
export const noPlanWords = (s) => (s.limitsAt ? "No agent CLIs here." : "Reading plan usage…");
// A CLI's heading: its name and plan ("Claude Code · Max").
export const cliTitle = (r) => r.name + (r.read?.plan ? ` · ${r.read.plan[0].toUpperCase()}${r.read.plan.slice(1)}` : "");
// A read older than OLD, or one that failed since, shows amber.
export const readOld = (read, now = Date.now()) => now - read.at > OLD || Boolean(read.failed);
// One window of a plan: dead (refilled since it was read) says so; else its numbers and when it refills.
export function windowWords(w, now = Date.now()) {
  if (!liveWindow(w, now)) return { dead: `${w.name}: refilled ${when(w.resets_at)}, not read since.` };
  const pct = leftOf(w);
  const refill = w.resets_at ? `Refills ${when(w.resets_at)} · in ${span(w.resets_at - now)}` : w.resets ? `Refills ${w.resets}` : "No refill time reported";
  return { name: w.name, pct, level: planLevelOf(pct), words: `${pct}% left · ${Math.round(w.used)}% used`, refill };
}
export const failedWords = (read) => `Last read failed: ${read.failed}`;
// A CLI with no numbers: why.
export const whyWords = (read) =>
  read.state === "signed-out" ? "Not signed in on this machine." : read.state === "no-access" ? read.why ?? "" : read.state === "no-plan" ? "No plan limits: not signed in to a subscription." : `Unknown. ${read.why ?? ""}`;
export const NO_USAGE = "No usage info.";
export const READING_MACHINE = "Reading this machine…";
// A machine header's red dot: its health couldn't be read.
export const healthErrorWords = (error) => `Couldn't read its health: ${error}`;
