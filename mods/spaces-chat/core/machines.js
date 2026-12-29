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
// Off under "Hold new tasks when a machine is busy" (everywhere.machine.hold), no limit holds a task, so none is named busy.
export function holdOf(cfg, machine) {
  if (cfg?.everywhere?.machine?.hold === false) return { start_load: null, start_memory: null, start_disk: null };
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
export const QUEUE_ABOUT = "Programs running or waiting for the processor, on average over the last minute. At 10×, ten share each core, so everything is slower. New tasks wait by this, not by the CPU percent.";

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

// ---- the plan-limit pill in a chat's box and its popup (SF-122, SF-203) ------------------------
// Both drawn from planMeter(): the window's (mods/chat planPart, mods/chat-models/plan-popup.js) and the web app's
// (web/plugins/chat/meters.tsx). Percent of plan, never money. No yellow or red: colour means "waits for you", so what
// matters is said by brightness (strong), words and the pause sign.
//
// The pill says one thing, the first that applies: 7d used up, 5h used up, tasks paused (5h at or past the read's
// pause_at, machine.py's PAUSE_AT: the number the task pause itself uses), else the limit closest to its end ("5h",
// from NEAR percent "5h 82%"). The pause and used-up words stay until the refill time however old the number is.
// Else the age of the window's own reading counts: over FRESH a clock in the ring, from GONE "Plan". A window past its
// refill time has no number. null (no pill): never read, a failed read, an errored machine.
const SHORT = { "5-hour": "5h", Weekly: "7d" };
const ORDER = { "5-hour": 0, Weekly: 1 };
export const NEAR = 80;
export const FRESH = OLD;
export const GONE = 24 * 3600e3;
const finite = (x) => typeof x === "number" && Number.isFinite(x);

// Refill times in this clock's own time, 24-hour.
export const hhmm = (at) => { const d = new Date(at); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const dayStart = (at) => new Date(at).setHours(0, 0, 0, 0);
const daysTo = (at, now) => Math.round((dayStart(at) - dayStart(now)) / 86400e3);
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayName = (at, now) => (daysTo(at, now) < 7 ? WEEKDAYS[new Date(at).getDay()] : `${new Date(at).getDate()} ${MONTHS[new Date(at).getMonth()]}`);
// "today at 15:10", "Monday 09:00"
export const atWords = (at, now) => (daysTo(at, now) === 0 ? `today at ${hhmm(at)}` : `${dayName(at, now)} ${hhmm(at)}`);
// "Used up until 15:10" (the 5-hour window, or today), "Used up until Monday"
const untilWords = (name, at, now) => (name === "5-hour" || daysTo(at, now) === 0 ? hhmm(at) : dayName(at, now));

// The popup's line, from a reading's own time: "Updated 35 min ago".
export function updatedWords(m, now = Date.now()) {
  const d = now - m.at;
  if (d < 60000) return "Updated just now";
  const mins = Math.round(d / 60000);
  if (mins < 60) return `Updated ${mins} min ago`;
  const h = Math.floor(mins / 60);
  return h < 24 ? `Updated ${h} h ago` : `Updated ${days(d)} ago`;
}
const days = (ms) => { const n = Math.max(1, Math.floor(ms / 86400e3)); return n === 1 ? "1 day" : `${n} days`; };

// One window of a read: its number while it is live, or that it has refilled since.
function planWindow(w, read, now) {
  const at = finite(w.at) ? w.at : read.at;
  if (!finite(at) || at <= 0) return null;
  const resets = finite(w.resets_at) && w.resets_at > 0 ? w.resets_at : null;
  const x = { name: w.name, short: SHORT[w.name], at, resets, raw: w.used, live: resets === null || resets > now };
  // a rounded number never says more than is true: 89.6 is not at the pause, 99.6 is not used up
  const pauseAt = w.name === "5-hour" && finite(read.pause_at) ? read.pause_at : null;
  let used = Math.min(100, Math.max(0, Math.round(w.used)));
  if (w.used < 100) used = Math.min(used, 99);
  if (pauseAt !== null && w.used < pauseAt) used = Math.min(used, Math.ceil(pauseAt) - 1);
  const age = now - at;
  // with no refill time there is nothing to wait for: a day-old number then says nothing any more
  const holds = x.live && (resets !== null || age < GONE);
  return { ...x, used, pauseAt, stale: age > FRESH, old: age >= GONE,
    usedUp: holds && w.used >= 100, paused: x.live && resets !== null && pauseAt !== null && w.used >= pauseAt };
}

export function planMeter(s, cli, now = Date.now()) {
  const read = s?.limits?.[cli];
  if (s?.error || read?.state !== "ok" || read.failed) return null;
  const all = (Array.isArray(read.windows) ? read.windows : []).filter((w) => SHORT[w?.name] && finite(w.used))
    .map((w) => planWindow(w, read, now)).filter(Boolean).sort((a, b) => ORDER[a.name] - ORDER[b.name]);
  if (!all.length) return null;
  const five = all.find((w) => w.name === "5-hour"), week = all.find((w) => w.name === "Weekly");
  const known = all.filter((w) => w.live && !w.old);
  const closest = [...known].sort((a, b) => b.raw - a.raw || (a.resets ?? Infinity) - (b.resets ?? Infinity) || ORDER[a.name] - ORDER[b.name])[0];
  const out = week?.usedUp ? { kind: "used", w: week } : five?.usedUp ? { kind: "used", w: five }
    : five?.paused ? { kind: "paused", w: five } : closest ? { kind: "limit", w: closest } : { kind: "plan", w: null };
  const pill = planPill(out, now);
  const who = cli === "codex" ? "Codex" : "Claude";
  return { cli, pill, popup: planPopup(out, all, who, now) };
}

// { kind, icon (mods/chat/ring/<icon>.svg), ring (percent filled), clock, strong (bright), text, narrow (in a narrow chat) }
function planPill({ kind, w }, now) {
  if (kind === "plan") return { kind, icon: "plan", ring: null, clock: true, strong: false, text: "Plan", narrow: "Plan" };
  if (kind === "paused") {
    const until = hhmm(w.resets);
    return { kind, icon: "pause", ring: null, clock: false, strong: true, text: `Tasks paused until ${until}`, narrow: `Until ${until}` };
  }
  if (kind === "used") {
    const until = w.resets === null ? "" : untilWords(w.name, w.resets, now);
    return { kind, icon: "100", ring: 100, clock: false, strong: true,
      text: until ? `Used up until ${until}` : "Used up", narrow: until ? `Until ${until}` : "Used up" };
  }
  const near = w.used >= NEAR;
  const text = near ? `${w.short} ${w.used}%` : w.short;
  const step = Math.round(w.used / 5) * 5;
  return { kind, icon: w.stale ? `clock-${step}` : `${step}`, ring: w.used, clock: w.stale, strong: near, text, narrow: text };
}

// { title, limits: [{ short, used (null: no number), strong, mark (percent, or null), says, sub, updated }], note, updated }
function planPopup({ kind, w: top }, all, who, now) {
  const title = `${who} limits`;
  const newest = Math.max(...all.map((w) => w.at));
  const comes = `when ${who} replies in Skepr.`;
  if (kind === "plan") {
    const note = all.every((w) => !w.live)
      ? `${all.length > 1 ? "Both limits have" : "The limit has"} refilled. A new number comes ${comes}`
      : `No number for ${days(now - newest)}. A new one comes ${comes}`;
    return { title, limits: [], note, updated: updatedWords({ at: newest }, now) };
  }
  const five = all.find((w) => w.name === "5-hour");
  const pauseAt = five?.pauseAt ?? null;
  const notes = [];
  if (kind === "used") {
    const until = top.resets === null ? "" : ` until ${top.name === "5-hour" || daysTo(top.resets, now) === 0 ? hhmm(top.resets) : `${dayName(top.resets, now)} ${hhmm(top.resets)}`}`;
    notes.push(`${who} may not answer${until}.`);
    if (top.paused) notes.push("Tasks go on by themselves then.");
  } else if (kind === "paused") {
    notes.push(`Tasks are paused and go on by themselves at ${hhmm(top.resets)}. This chat still works.`);
  } else {
    if (top.stale) notes.push("It can be higher now.");
    if (top.used >= NEAR && top.name === "5-hour" && pauseAt !== null && top.resets !== null) notes.push(`At ${pauseAt}% tasks pause until ${hhmm(top.resets)}.`);
    else if (top.used >= NEAR) notes.push(`${who} may stop answering at 100%.`);
    else if (!top.stale && all.length > 1 && all.every((w) => w.live && w.used === 0)) notes.push("Both limits have just refilled.");
  }
  const saidPause = notes.some((n) => n.startsWith("At "));
  // each limit says its own age only when the two differ
  const ages = new Set(all.filter((w) => w.live).map((w) => updatedWords(w, now)));
  const limits = Object.keys(SHORT).map((name) => {
    const w = all.find((x) => x.name === name);
    if (!w || !w.live) {
      const says = !w ? "No number yet" : daysTo(w.resets, now) === 0 ? `Refilled at ${hhmm(w.resets)}, not read since` : "Refilled, not read since";
      return { short: SHORT[name], used: null, strong: false, mark: null, says, sub: "", updated: "" };
    }
    const mark = w.pauseAt !== null && w.raw < w.pauseAt ? w.pauseAt : null;
    const sub = [w.resets === null ? "No refill time reported" : `Refills ${atWords(w.resets, now)}`,
      mark !== null && !saidPause ? `tasks pause at ${mark}%` : ""].filter(Boolean).join(" · ");
    return { short: w.short, used: w.used, strong: w.used >= NEAR, mark, says: `${w.used}% used`, sub,
      updated: ages.size > 1 ? updatedWords(w, now) : "" };
  });
  return { title, limits, note: notes.join(" "), updated: ages.size > 1 ? "" : updatedWords({ at: top.at }, now) };
}
// The window's popup (mods/chat-models/plan-popup.js) as its pill's mod (mods/chat) knows it: which box's is open
// ({ overlay, key }) and which one closed last ({ key, at }), and its size.
export const PLAN_OPEN = "chat.plan", PLAN_CLOSED = "chat.planclosed";
export const PLAN_WIDTH = 300, PLAN_HEIGHT = 400;
// The pill's words for assistive tech: what it shows, then each limit.
export const planMeterWords = (m) => [`${m.popup.title}: ${m.pill.text}`,
  ...m.popup.limits.map((l) => `${l.short} ${l.says}${l.sub ? `, ${l.sub}` : ""}`)].join("; ");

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
