import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import { planRows, meterWords, windowWords, whyWords, freshWords, healthReadWords, noHealthWords, noPlanWords, cliTitle, readOld,
  healthMeters, healthWords, ALERT, QUEUE_ABOUT, meterSub, healthErrorWords, span, nextRead, OLD, planMeter, planMeterWords, updatedWords, atWords, hhmm, FRESH, GONE, NEAR } from "./machines.js";

const NOW = Date.UTC(2026, 10, 4, 12, 0);
const health = { cpu: 6, cpu_used: 12, cpu_soon: false, load: 0.5, cores: 8, memory: 40, mem_used: 8 * 2 ** 30, mem_total: 32 * 2 ** 30, disk: 22, disks: [{ path: "/", pct: 22, free_gb: 300 }] };

test("a machine's meter says its health, then each plan's least left", () => {
  const s = { health, limits: { claude: { state: "ok", at: NOW, windows: [{ name: "5-hour", used: 30, resets_at: NOW + 3600e3 }, { name: "Weekly", used: 81 }] } } };
  expect(meterWords(s)).toBe("CPU 12% (queue 0.1×) · Memory 40% · Disk 22% · Claude Code 19% left");
});

const cpu = (h, hold) => healthMeters({ health: { ...health, ...h }, hold })[0];
test("CPU is the processor's share in use, never over 100; the queue is beside it in words (SF-199)", () => {
  const m = cpu({ cpu: 1147, cpu_used: 97, load: 91.7 });
  expect(m).toMatchObject({ pct: 97, words: "97%", queue: "11×", level: "busy", about: QUEUE_ABOUT });
  expect(meterSub(m)).toBe("Queue: 92 programs want to run, 8 can · 11× · New tasks wait");
  expect(cpu({ cpu_used: 1147 })).toMatchObject({ pct: 100, words: "100%" });
  expect(meterSub(cpu({ load: 1 }))).toBe("Queue: 1 program wants to run, 8 can · 0.1×");
});

test("a CPU that isn't known says so: the first read, one that can't be read, an older machine that sends only the load", () => {
  expect(cpu({ cpu_used: null, cpu_soon: true })).toMatchObject({ pct: null, words: "Not read yet" });
  expect(cpu({ cpu_used: null, cpu_soon: false })).toMatchObject({ pct: null, words: "Unknown" });
  const old = { health: { cpu: 1147, load: 91.7, cores: 8, memory: 40, mem_used: 1, mem_total: 2, disk: 22, disks: [] } };
  expect(healthMeters(old)[0]).toMatchObject({ pct: null, words: "Unknown", level: "busy", detail: "Queue: 92 programs want to run, 8 can · 11×" });
  expect(healthWords(old)).toBe("CPU unknown (queue 11×) · Memory 40%");
  // not even the load: nothing made up
  expect(healthMeters({ health: { cpu: 12 } })[0]).toMatchObject({ pct: null, level: "ok", detail: "" });
});

test("the CPU's colour is the queue's: amber over the person's own limit, red only past 15 times the cores", () => {
  const at = (times, limit) => cpu({ load: times * 8 }, { start_load: limit }).level;
  expect([at(0.9, 1), at(1.6, 1), at(9, 1), at(15, 1), at(15.1, 1)]).toEqual(["ok", "busy", "busy", "busy", "over"]);
  expect([at(6, 6), at(6.1, 6), at(9, null), at(16, null)]).toEqual(["ok", "busy", "ok", "over"]);
  expect(meterSub(cpu({ load: 130 }))).toEndWith("16× · Very slow now · New tasks wait");
  expect(meterSub(cpu({ load: 130 }, { start_load: null }))).toEndWith("16× · Very slow now");
  // the same level as the Home Assistant's alert
  const py = readFileSync(new URL("../mods/tasks/bin/herdr_task/machine.py", import.meta.url), "utf8");
  expect(py).toContain(`ALERT = {"load": ${ALERT.load}, "memory": ${ALERT.memory}, "disk": ${ALERT.disk}}`);
});

test("an agent with no usage source says so; one with a source is never listed twice", () => {
  const rows = planRows({ limits: {}, agents: [{ key: "pi", name: "Pi" }, { key: "claude", name: "Claude Code" }] });
  expect(rows).toEqual([{ cli: "pi", name: "Pi", none: true }]);
});

test("the details' words, as the window's popup says them", () => {
  expect(freshWords(NOW - 5000, false, NOW)).toBe("Updated just now");
  expect(freshWords(NOW - 5 * 60e3, false, NOW)).toBe("Updated 5m ago");
  expect(freshWords(NOW, true, NOW)).toBe("Updating…");
  expect(healthReadWords({ error: "x" }, NOW)).toBe("Couldn't read it now");
  expect(healthReadWords({ at: NOW - 120e3 }, NOW)).toBe("Read 2m ago");
  expect(noHealthWords({ error: "timed out" })).toBe("Couldn't read it: timed out");
  expect(noPlanWords({ limitsAt: 1 })).toBe("No agent CLIs here.");
  expect(noPlanWords({})).toBe("Reading plan usage…");
  expect(whyWords({ state: "signed-out" })).toBe("Not signed in on this machine.");
  expect(whyWords({ state: "no-plan" })).toBe("No plan limits: not signed in to a subscription.");
  expect(cliTitle({ name: "Codex", read: { plan: "pro" } })).toBe("Codex · Pro");
  expect(readOld({ at: NOW - 20 * 60e3 }, NOW)).toBe(true);
  expect(meterSub({ detail: "10 of 11 GB", level: "over", waits: true })).toBe("10 of 11 GB · Over its alert limit");
  expect(healthErrorWords("No answer")).toBe("Couldn't read its health: No answer");
  expect(span(3 * 3600e3 + 10 * 60e3)).toBe("3h 10m");
});

test("a plan window: its numbers and refill, or that it refilled since", () => {
  const w = windowWords({ name: "Weekly", used: 81.4, resets: "Nov 9" }, NOW);
  expect(w).toEqual({ name: "Weekly", pct: 19, level: "busy", words: "19% left · 81% used", refill: "Refills Nov 9" });
  expect(windowWords({ name: "5-hour", used: 10 }, NOW).refill).toBe("No refill time reported");
  expect(windowWords({ name: "5-hour", used: 10, resets_at: NOW - 1 }, NOW).dead).toMatch(/^5-hour: refilled .+, not read since\.$/);
});

// ---- the plan pill and its popup (SF-122, SF-203) --------------------------------------------------------------------
// Local times, whatever zone the machine is in: a Friday afternoon, and refills at 15:10 today and Monday 09:00.
const DAY24 = 24 * 3600e3;
const NOON = new Date(2026, 11, 25, 12, 0).getTime(), MIN = 60000, HOUR = 3600e3;
const AT_1510 = new Date(2026, 11, 25, 15, 10).getTime(), MONDAY = new Date(2026, 11, 28, 9, 0).getTime();
const five = (used, age = 2 * MIN, resets_at = AT_1510) => ({ name: "5-hour", used, resets_at, at: NOON - age });
const week = (used, age = 2 * MIN, resets_at = MONDAY) => ({ name: "Weekly", used, resets_at, at: NOON - age });
const readOf = (windows, x = {}) => ({ state: "ok", at: NOON - 2 * MIN, pause_at: 90, windows, ...x });
const meter = (windows, x = {}, cli = "claude") => planMeter({ limits: { [cli]: readOf(windows, x) } }, cli, NOON);
const pill = (...windows) => meter(windows).pill;

test("the pill: a ring and the limit closest to its end; the percent only from 80, bright", () => {
  expect(NEAR).toBe(80);
  expect(pill(five(10), week(34))).toMatchObject({ kind: "limit", text: "7d", strong: false, icon: "35", clock: false });
  expect(pill(five(52), week(40))).toMatchObject({ text: "5h", icon: "50", strong: false });
  expect(pill(five(79.6), week(40))).toMatchObject({ text: "5h 80%", strong: true });
  expect(pill(five(82), week(46))).toMatchObject({ text: "5h 82%", narrow: "5h 82%", icon: "80", strong: true });
  expect(pill(five(30), week(88))).toMatchObject({ text: "7d 88%", strong: true });
  expect(pill(five(0), week(0)).text).toBe("5h");
  // ties: the sooner refill, then 5-hour
  expect(pill(week(75), five(75)).text).toBe("5h");
  expect(pill(five(75, 0, NOON + 9 * HOUR), week(75, 0, NOON + HOUR)).text).toBe("7d");
});

test("paused and used up: the words, the sign and the order when several apply", () => {
  expect(pill(five(92), week(51))).toEqual({ kind: "paused", icon: "pause", ring: null, clock: false, strong: true, text: "Tasks paused until 15:10", narrow: "Until 15:10" });
  expect(pill(five(90), week(95)).text).toBe("Tasks paused until 15:10"); // the pause before a higher 7d
  expect(pill(five(89.9), week(51)).text).toBe("5h 89%"); // not paused: never said as 90
  expect(pill(five(100), week(55))).toMatchObject({ kind: "used", icon: "100", text: "Used up until 15:10", narrow: "Until 15:10" });
  expect(pill(five(99.6), week(55)).kind).toBe("paused");
  expect(pill(five(30), week(100))).toMatchObject({ kind: "used", text: "Used up until Monday", narrow: "Until Monday" });
  expect(pill(five(100), week(100)).text).toBe("Used up until Monday"); // 7d first
  expect(pill(five(95), week(100)).text).toBe("Used up until Monday");
  // only 5h pauses tasks
  expect(pill(five(10), week(95)).kind).toBe("limit");
});

test("the pause is at the read's own number, the task pause's (machine.py PAUSE_AT), not a second one", async () => {
  expect(meter([five(85)], { pause_at: 85 }).pill.kind).toBe("paused");
  expect(meter([five(92)], { pause_at: 95 }).pill.text).toBe("5h 92%");
  expect(meter([five(92)], { pause_at: undefined }).pill.kind).toBe("limit");
  const py = await Bun.file(new URL("../mods/tasks/bin/herdr_task/machine.py", import.meta.url)).text();
  expect(py).toContain('"pause_at": PAUSE_AT');
});

test("old numbers: a clock over 15 min, over a day Plan; the pause and used-up words stay until the refill", () => {
  expect([FRESH, GONE]).toEqual([15 * MIN, 24 * HOUR]);
  expect(pill(five(41, FRESH))).toMatchObject({ clock: false, icon: "40" });
  expect(pill(five(41, 35 * MIN))).toMatchObject({ clock: true, icon: "clock-40", text: "5h" });
  expect(pill(five(82, 35 * MIN))).toMatchObject({ clock: true, text: "5h 82%", strong: true });
  expect(pill(week(34, GONE))).toEqual({ kind: "plan", icon: "plan", ring: null, clock: true, strong: false, text: "Plan", narrow: "Plan" });
  expect(pill(five(92, 40 * MIN))).toMatchObject({ kind: "paused", clock: false });
  expect(pill(week(100, 2 * GONE)).text).toBe("Used up until Monday");
  // a number from over a day ago loses to any newer one
  expect(pill(five(10, 2 * MIN), week(70, 2 * GONE)).text).toBe("5h");
  // a 40 minutes old 82% is still the closest to its end
  expect(pill(five(20), week(82, 40 * MIN)).text).toBe("7d 82%");
});

test("after a refill with no new number: the other limit; both refilled: the clock and Plan", () => {
  const gone = NOON - HOUR;
  expect(pill(five(95, 2 * HOUR, gone), week(34)).text).toBe("7d");
  expect(pill(five(95, 2 * HOUR, gone), week(100, 2 * HOUR, gone)).text).toBe("Plan");
  expect(meter([five(95, 2 * DAY24, gone), week(60, 2 * DAY24, gone)]).popup)
    .toEqual({ title: "Claude limits", limits: [], note: "Both limits have refilled. A new number comes when Claude replies in Skepr.", updated: "Updated 2 days ago" });
  expect(meter([five(95, 2 * HOUR, gone)]).popup.note).toBe("The limit has refilled. A new number comes when Claude replies in Skepr.");
});

test("never read, a failed read, an errored machine: no pill", () => {
  expect(planMeter(undefined, "claude", NOON)).toBeNull();
  expect(planMeter({ limits: {} }, "claude", NOON)).toBeNull();
  expect(planMeter({ limits: { claude: { state: "unknown", why: "x" } } }, "claude", NOON)).toBeNull();
  expect(meter([five(50)], { failed: "timeout" })).toBeNull();
  expect(planMeter({ error: "No answer", limits: { claude: readOf([five(50)]) } }, "claude", NOON)).toBeNull();
  expect(meter([])).toBeNull();
  expect(meter([{ name: "5-hour", used: NaN, at: NOON }, { name: "Weekly", used: "10", at: NOON }])).toBeNull();
  expect(meter([{ name: "Weekly", used: 10, at: 0 }], { at: 0 })).toBeNull();
  // and back once a read works again (nextRead)
  const failed = nextRead(readOf([five(50)]), { state: "unknown", why: "x" });
  expect(meter(failed.windows, failed)).toBeNull();
});

test("the popup: both limits, when each refills, the mark at 90 on 5h, and how old", () => {
  const m = meter([five(52), week(40)]);
  expect(m.popup).toEqual({ title: "Claude limits", note: "", updated: "Updated 2 min ago", limits: [
    { short: "5h", used: 52, strong: false, mark: 90, says: "52% used", sub: "Refills today at 15:10 · tasks pause at 90%", updated: "" },
    { short: "7d", used: 40, strong: false, mark: null, says: "40% used", sub: "Refills Monday 09:00", updated: "" },
  ] });
  expect(planMeterWords(m)).toBe("Claude limits: 5h; 5h 52% used, Refills today at 15:10 · tasks pause at 90%; 7d 40% used, Refills Monday 09:00");
  expect(meter([five(52)], {}, "codex").popup.title).toBe("Codex limits");
});

test("the popup's sentence in each state", () => {
  const note = (...w) => meter(w).popup.note;
  expect(note(five(82), week(46))).toBe("At 90% tasks pause until 15:10.");
  expect(meter([five(82), week(46)]).popup.limits[0].sub).toBe("Refills today at 15:10"); // said once
  expect(note(five(30), week(88))).toBe("Claude may stop answering at 100%.");
  expect(note(five(92), week(51))).toBe("Tasks are paused and go on by themselves at 15:10. This chat still works.");
  expect(meter([five(92)]).popup.limits[0].mark).toBeNull();
  expect(note(five(100), week(55))).toBe("Claude may not answer until 15:10. Tasks go on by themselves then.");
  expect(note(five(30), week(100))).toBe("Claude may not answer until Monday 09:00.");
  expect(note(five(41, 35 * MIN), week(34, 35 * MIN))).toBe("It can be higher now.");
  expect(note(five(82, 35 * MIN), week(46, 35 * MIN))).toBe("It can be higher now. At 90% tasks pause until 15:10.");
  expect(note(five(92, 40 * MIN))).toBe("Tasks are paused and go on by themselves at 15:10. This chat still works.");
  expect(note(five(0), week(0))).toBe("Both limits have just refilled.");
  expect(note(five(52), week(40))).toBe("");
  expect(meter([week(34, 2 * DAY24)]).popup).toEqual({ title: "Claude limits", limits: [], note: "No number for 2 days. A new one comes when Claude replies in Skepr.", updated: "Updated 2 days ago" });
  expect(meter([five(100)], {}, "codex").popup.note).toStartWith("Codex may not answer");
});

test("the popup: a limit with no number, and ages shown at each limit only when they differ", () => {
  expect(meter([week(34)]).popup.limits[0]).toMatchObject({ short: "5h", used: null, says: "No number yet", mark: null, sub: "" });
  expect(meter([five(95, 2 * HOUR, NOON - HOUR), week(34)]).popup.limits[0].says).toBe("Refilled at 11:00, not read since");
  expect(meter([five(95, 2 * DAY24, NOON - DAY24), week(100, 2 * DAY24)]).popup.limits[0].says).toBe("Refilled, not read since");
  const m = meter([five(20, 2 * MIN), week(30, 40 * MIN)]);
  expect(m.popup.limits.map((l) => l.updated)).toEqual(["Updated 2 min ago", "Updated 40 min ago"]);
  expect(m.popup.updated).toBe("");
});

test("times: across midnight, later days, and in the reader's own time zone", () => {
  const night = new Date(2026, 11, 25, 23, 50).getTime(), after = new Date(2026, 11, 26, 0, 40).getTime();
  const read = readOf([{ name: "5-hour", used: 92, resets_at: after, at: night }], { at: night });
  const m = planMeter({ limits: { claude: read } }, "claude", night);
  expect(m.pill.text).toBe("Tasks paused until 00:40");
  expect(m.popup.limits[0].sub).toStartWith("Refills Saturday 00:40");
  // past midnight it is today's
  expect(planMeter({ limits: { claude: read } }, "claude", night + 20 * MIN).popup.limits[0].sub).toStartWith("Refills today at 00:40");
  expect(atWords(new Date(2027, 0, 4, 9, 0).getTime(), NOON)).toBe("4 Jan 09:00");
  const zone = process.env.TZ;
  try {
    const utc = Date.UTC(2026, 11, 25, 20, 30);
    process.env.TZ = "Asia/Tokyo";
    expect(hhmm(utc)).toBe("05:30");
    expect(atWords(utc, Date.UTC(2026, 11, 25, 12, 0))).toBe("Saturday 05:30");
    process.env.TZ = "America/New_York";
    expect(hhmm(utc)).toBe("15:30");
    expect(atWords(utc, Date.UTC(2026, 11, 25, 12, 0))).toBe("today at 15:30");
  } finally {
    if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});

test("Updated from the reading's own time", () => {
  const at = (age) => ({ at: NOON - age });
  expect(updatedWords(at(30e3), NOON)).toBe("Updated just now");
  expect(updatedWords(at(35 * MIN), NOON)).toBe("Updated 35 min ago");
  expect(updatedWords(at(3 * HOUR), NOON)).toBe("Updated 3 h ago");
  expect(updatedWords(at(26 * HOUR), NOON)).toBe("Updated 1 day ago");
  expect(updatedWords(at(50 * HOUR), NOON)).toBe("Updated 2 days ago");
});
