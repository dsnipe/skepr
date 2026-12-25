import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import { planRows, meterWords, windowWords, whyWords, freshWords, healthReadWords, noHealthWords, noPlanWords, cliTitle, readOld,
  healthMeters, healthWords, ALERT, QUEUE_ABOUT, meterSub, healthErrorWords, span, nextRead, OLD, planMeter, planMeterWords, planUseLevel, readWords, planLook, updatedWords, FRESH, GONE } from "./machines.js";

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

test("a chat's plan pill: its CLI's fresh windows, the highest used share, levels from raw shares (SF-122)", () => {
  const s = { limits: { claude: { state: "ok", at: NOW, windows: [
    { name: "Weekly", used: 78, resets_at: NOW + 2 * 3600e3 },
    { name: "5-hour", used: 92.4, resets_at: NOW + 3600e3 },
    { name: "3-day", used: 5 },
  ] } } };
  const m = planMeter(s, "claude", NOW);
  expect(m.cli).toBe("claude");
  expect(m.level).toBe("over");
  expect(m.shown).toEqual({ name: "5-hour", short: "5h", used: 92, level: "over" });
  // fixed order: 5-hour first, then Weekly, each with its own level, even if the read listed them otherwise
  expect(m.windows.map((x) => [x.name, x.short, x.used, x.level])).toEqual([["5-hour", "5h", 92, "over"], ["Weekly", "7d", 78, "busy"]]);
  expect(m.windows[0].words).toBe("92% used");
  expect(m.windows[0].refill).toMatch(/^Refills .+ · in 1h$/);
  expect(m.windows[1].refill).toMatch(/^Refills .+ · in 2h$/);
  expect(m.at).toBe(NOW);
  expect(m.age).toBe("just now");
  expect(readWords(m, NOW)).toBe("Updated just now");
  expect(m.state).toBe("fresh");
  expect(planMeterWords(m)).toMatch(/^Plan usage: 5-hour 92% used, Refills .+; Weekly 78% used, Refills .+$/);
  expect(planMeter(s, "codex", NOW)).toBeNull();
  expect(planMeter(null, "claude", NOW)).toBeNull();
});

test("the level compares the raw share before rounding; the pill shows the rounded, clamped one", () => {
  expect(planUseLevel(74.9)).toBe("ok");
  expect(planUseLevel(75)).toBe("busy");
  expect(planUseLevel(89.9)).toBe("busy");
  expect(planUseLevel(90)).toBe("over");
  const w = (used) => planMeter({ limits: { claude: { state: "ok", at: NOW, windows: [{ name: "Weekly", used, at: NOW }] } } }, "claude", NOW);
  expect(w(74.9)).toMatchObject({ level: "ok", shown: { used: 75, level: "ok" } });
  expect(w(89.6)).toMatchObject({ level: "busy", shown: { used: 90, level: "busy" } });
  expect(w(100.4).shown.used).toBe(100);
});

test("the shown period is the highest raw share; ties go to the nearest known refill, then 5-hour", () => {
  const s = (a, b) => ({ limits: { claude: { state: "ok", at: NOW, windows: [a, b] } } });
  const w = (name, used, resets_at) => ({ name, used, resets_at, at: NOW });
  expect(planMeter(s(w("5-hour", 38, NOW + 3600e3), w("Weekly", 61, NOW + 9 * 3600e3)), "claude", NOW).shown)
    .toEqual({ name: "Weekly", short: "7d", used: 61, level: "ok" });
  // same used: the sooner refill wins even if it is Weekly
  expect(planMeter(s(w("5-hour", 75, NOW + 9 * 3600e3), w("Weekly", 75, NOW + 3600e3)), "claude", NOW).shown.short).toBe("7d");
  // no known refill on one: the known one wins
  expect(planMeter(s(w("5-hour", 75), w("Weekly", 75, NOW + 3600e3)), "claude", NOW).shown.short).toBe("7d");
  // neither known, or equal: 5-hour
  expect(planMeter(s(w("Weekly", 75), w("5-hour", 75)), "claude", NOW).shown.short).toBe("5h");
  expect(planMeter(s(w("Weekly", 75, NOW + 3600e3), w("5-hour", 75, NOW + 3600e3)), "claude", NOW).shown.short).toBe("5h");
  // raw shares decide before rounding
  expect(planMeter(s(w("5-hour", 61.2, NOW + 3600e3), w("Weekly", 61.1, NOW + 7200e3)), "claude", NOW).shown.name).toBe("5-hour");
});

test("only fresh, successful, complete readings show: stale, failed, errored, missing or refilled windows are left out", () => {
  const read = (windows, extra = {}) => ({ limits: { claude: { state: "ok", at: NOW, windows, ...extra } } });
  // exactly OLD is still fresh; one ms past it is not
  expect(planMeter(read([{ name: "Weekly", used: 10, at: NOW - OLD }]), "claude", NOW)).not.toBeNull();
  expect(planMeter(read([{ name: "Weekly", used: 10, at: NOW - OLD - 1 }]), "claude", NOW).state).toBe("stale");
  // a stale window is left out of the fresh meter, even when the other one is fresh
  const m = planMeter(read([
    { name: "5-hour", used: 10, at: NOW - 2 * 60000 },
    { name: "Weekly", used: 20, at: NOW - OLD - 1 },
  ]), "claude", NOW);
  expect(m.shown.short).toBe("5h");
  expect(m.windows.map((x) => [x.short, x.state, x.level])).toEqual([["5h", "fresh", "ok"]]);
  expect(m.at).toBe(NOW - 2 * 60000);
  expect(readWords(m, NOW)).toBe("Updated 2 min ago");
  // read.at is the fallback when a window has no at (Codex writes it on the read)
  const codex = { limits: { codex: { state: "ok", at: NOW - 3 * 60000, windows: [
    { name: "Weekly", used: 54 }, { name: "5-hour", used: 100 },
  ] } } };
  expect(planMeter(codex, "codex", NOW)).toMatchObject({ cli: "codex", level: "over", age: "3m ago",
    shown: { short: "5h", used: 100, level: "over" }, at: NOW - 3 * 60000 });
  // missing read.at with no window at: no numbers
  expect(planMeter(read([{ name: "Weekly", used: 10, at: 0 }]), "claude", NOW)).toBeNull();
  expect(planMeter(read([{ name: "Weekly", used: NaN, at: NOW }, { name: "5-hour", used: null, at: NOW }]), "claude", NOW)).toBeNull();
  expect(planMeter(read([{ name: "Weekly", used: 10, at: NOW }, { name: "5-hour", used: "10", at: NOW }]), "claude", NOW).windows.map((x) => x.short)).toEqual(["7d"]);
  // a window that has refilled since is out
  expect(planMeter(read([{ name: "5-hour", used: 92, at: NOW, resets_at: NOW - 1 }]), "claude", NOW)).toBeNull();
  // why the read failed / no numbers at all
  expect(planMeter({ limits: { claude: { state: "unknown", why: "x" } } }, "claude", NOW)).toBeNull();
  expect(planMeter(read([{ name: "Weekly", used: 10, at: NOW }], { failed: "timeout" }), "claude", NOW)).toBeNull();
  expect(planMeter({ error: "No answer", limits: { claude: { state: "ok", at: NOW, windows: [{ name: "Weekly", used: 10, at: NOW }] } } }, "claude", NOW)).toBeNull();
  expect(planMeter({ limits: { claude: { state: "ok", at: NOW } } }, "claude", NOW)).toBeNull();
});

test("a failed read hides the pill; a later successful one brings it back (nextRead)", () => {
  const read = (used, at) => ({ state: "ok", at, windows: [{ name: "Weekly", used, at }] });
  const prev = read(10, NOW);
  expect(planMeter({ limits: { claude: prev } }, "claude", NOW + 60000)).not.toBeNull();
  const failed = nextRead(prev, { state: "unknown", why: "x" });
  expect(failed.failed).toBe("x");
  expect(planMeter({ limits: { claude: failed } }, "claude", NOW + 60000)).toBeNull();
  expect(planMeter({ limits: { claude: failed } }, "claude", NOW + OLD + 1)).toBeNull(); // failed stays hidden at any age
  expect(planMeter({ limits: { claude: nextRead(failed, read(19, NOW + 2 * 60000)) } }, "claude", NOW + 2 * 60000))
    .toMatchObject({ shown: { used: 19 } });
  // past OLD on its own it is stale, not gone
  expect(planMeter({ limits: { claude: prev } }, "claude", NOW + OLD + 1).state).toBe("stale");
});

describe_ages();
function describe_ages() {
  const one = (name, used, age, extra = {}) => ({ name, used, at: NOW - age, ...extra });
  const meter = (windows, x = {}) => planMeter({ limits: { claude: { state: "ok", at: NOW - 1e3, windows, ...x } } }, "claude", NOW);
  test("age bands: 15 min inclusive is fresh, over it grey, from 24 h only the word Plan (SF-128)", () => {
    expect(FRESH).toBe(15 * 60000);
    expect(GONE).toBe(24 * 3600e3);
    expect(meter([one("5-hour", 95, FRESH)])).toMatchObject({ state: "fresh", level: "over", shown: { used: 95, level: "over" } });
    const m16 = meter([one("5-hour", 95, 16 * 60000)]);
    expect(m16).toMatchObject({ state: "stale", level: "ok", shown: { used: 95, level: "ok" } });
    expect(m16.windows[0].level).toBe("ok");
    expect(meter([one("5-hour", 80, 23 * 3600e3)])).toMatchObject({ state: "stale", level: "ok", shown: { used: 80 } });
    const gone = meter([one("5-hour", 95, GONE)]);
    expect(gone).toMatchObject({ state: "old", shown: null, level: "ok" });
    expect(gone.windows[0].words).toBe("");
    expect(planMeterWords(gone)).toMatch(/^Plan usage: no recent number, updated 1 d ago$/);
  });
  test("a stale reading is never amber or red, in the pill or its details", () => {
    const m = meter([one("5-hour", 95, 40 * 60000), one("Weekly", 80, 40 * 60000)]);
    expect([m.level, m.shown.level, ...m.windows.map((w) => w.level)]).toEqual(["ok", "ok", "ok", "ok"]);
    expect(updatedWords(m, NOW)).toBe("Updated 40 min ago");
    expect(planMeterWords(m)).toMatch(/^Plan usage, updated 40 min ago: 5-hour 95% used/);
  });
  test("a refilled period is dropped alone; the other stays if usable; both refilled hides", () => {
    const m = meter([one("5-hour", 90, 3600e3, { resets_at: NOW - 1 }), one("Weekly", 78, 3600e3, { resets_at: NOW + 3 * 3600e3 })]);
    expect(m).toMatchObject({ state: "stale", shown: { short: "7d", used: 78 } });
    expect(m.windows.map((w) => w.short)).toEqual(["7d"]);
    expect(meter([one("5-hour", 90, 60000, { resets_at: NOW - 1 }), one("Weekly", 78, 60000, { resets_at: NOW - 5 })])).toBeNull();
    // a fresh 7d beside a stale 5h: the fresh one leads and is coloured
    expect(meter([one("5-hour", 99, 3600e3), one("Weekly", 76, 60000)])).toMatchObject({ state: "fresh", shown: { short: "7d", level: "busy" } });
  });
  test("Updated is the shown window's own time; rows of another age state are left out (review)", () => {
    const m = meter([one("5-hour", 95, 14 * 60000), one("Weekly", 10, 30 * 60000)]);
    expect(m.state).toBe("fresh");
    expect(m.windows.map((w) => w.short)).toEqual(["5h"]);
    expect(updatedWords(m, NOW)).toBe("Updated 14 min ago");
    expect(m.updated).toBe("Updated 14 min ago");
    expect(planMeterWords(m)).not.toMatch(/Weekly/);
  });
  test("no reading, unknown place, errored machine: hidden at any age", () => {
    expect(meter([])).toBeNull();
    expect(planMeter(undefined, "claude", NOW)).toBeNull();
    expect(planMeter({ limits: {} }, "claude", NOW)).toBeNull();
    expect(meter([one("5-hour", 50, 3600e3)], { failed: "x" })).toBeNull();
  });
  test("the details' words: Updated from the reading's own time", () => {
    const at = (age) => ({ at: NOW - age });
    expect(updatedWords(at(30e3), NOW)).toBe("Updated just now");
    expect(updatedWords(at(35 * 60000), NOW)).toBe("Updated 35 min ago");
    expect(updatedWords(at(3 * 3600e3), NOW)).toBe("Updated 3 h ago");
    expect(updatedWords(at(26 * 3600e3), NOW)).toBe("Updated 1 d ago");
  });
}

test("the window's pill look by age (SF-128)", () => {
  const m = (age, used = 95) => planMeter({ limits: { claude: { state: "ok", at: NOW - age, windows: [{ name: "5-hour", used, at: NOW - age }] } } }, "claude", NOW);
  expect(planLook(m(60000))).toEqual({ icon: "95", tone: "over", short: "5h", pct: "95%" });
  expect(planLook(m(35 * 60000))).toEqual({ icon: "clock-95", tone: "dim", short: "5h", pct: "95%" });
  expect(planLook(m(26 * 3600e3))).toEqual({ icon: "clock", tone: "dim", word: "Plan" });
});
