import { describe, expect, test } from "bun:test";
import { cardOf, compare, keptOf, newerOf, updateOf } from "./release.js";

const release = { current: "0.1.0", newer: { version: "0.1.1", notes: ["• A fix"] } };
const now = 1_000_000_000_000;

describe("the card", () => {
  test("says what is new", () => {
    expect(cardOf({ release, now })).toEqual({ kind: "new", version: "0.1.1", title: "Skepr 0.1.1 is out", lines: ["• A fix"], more: "" });
    expect(cardOf({ release, others: true, now }).more).toContain("other machines");
  });
  test("none without a newer release, or with the switch off", () => {
    expect(cardOf({ release: { current: "0.1.1", newer: release.newer }, now })).toBeNull();
    expect(cardOf({ release: { current: "0.1.0", newer: null }, now })).toBeNull();
    expect(cardOf({ release, notify: false, now })).toBeNull();
    expect(cardOf({ release: null, now })).toBeNull();
  });
  test("Later hides that version and older, not the next", () => {
    expect(cardOf({ release, later: "0.1.1", now })).toBeNull();
    expect(cardOf({ release: { ...release, newer: { version: "0.2.0", notes: [] } }, later: "0.1.1", now }).version).toBe("0.2.0");
  });
  test("an update under way, done and failed", () => {
    const u = { version: "0.1.1", at: now, beat: now, step: "files: 3 written" };
    expect(cardOf({ release, update: { ...u, state: "running" }, now }).title).toBe("Updating to 0.1.1…");
    expect(cardOf({ release, update: { ...u, state: "done" }, now }).title).toBe("Updated to 0.1.1");
    const failed = cardOf({ release, update: { ...u, state: "failed", why: "no network" }, now });
    expect(failed.lines).toEqual(["no network"]);
    expect(failed.more).toContain("skepr update");
    expect(cardOf({ release: { current: "0.1.1" }, update: { ...u, state: "failed" }, now })).toBeNull();
    // the switch being off hides news, not what a press started
    expect(cardOf({ release, notify: false, update: { ...u, state: "running" }, now }).kind).toBe("running");
  });
  test("installed with problems says so, and names doctor", () => {
    const card = cardOf({ release: { current: "0.1.1" }, update: { state: "done", version: "0.1.1", at: now, why: "it doesn't answer" }, now });
    expect([card.kind, card.lines, card.command]).toEqual(["failed", ["it doesn't answer"], "skepr doctor"]);
  });
  test("a release after an ended update takes its place", () => {
    const next = { current: "0.1.1", newer: { version: "0.1.2", notes: [] } };
    for (const state of ["done", "failed"]) expect(cardOf({ release: next, update: { state, version: "0.1.1", at: now }, now }).title).toBe("Skepr 0.1.2 is out");
  });
  test("an ended card is over once something newer is installed, or known and put off", () => {
    const u = { state: "done", version: "0.1.1", at: now, why: "it doesn't answer" };
    expect(cardOf({ release: { current: "0.1.2" }, update: u, now })).toBeNull();
    expect(cardOf({ release: { current: "0.1.1", newer: { version: "0.1.2", notes: [] } }, later: "0.1.2", update: u, now })).toBeNull();
  });
  test("a job that went silent counts as failed", () => {
    expect(updateOf({ state: "running", version: "0.1.1", beat: now - 120_000 }, now).state).toBe("failed");
  });
  test("odd files give no card", () => {
    expect(newerOf({ current: "0.1.0", newer: { version: "<img>", notes: [] } })).toBeNull();
    expect(newerOf({ current: "0.1.0", newer: { version: "0.1.1", notes: [{ a: 1 }, "x"] } }).notes).toEqual(["x"]);
    expect(updateOf({ state: "odd", version: "0.1.1" }, now)).toBeNull();
    expect(compare("0.10.0", "0.9.9")).toBe(1);
    expect(keptOf({})).toEqual({ notify: true, later: null });
    expect(keptOf({ everywhere: { updates: { notify: false, later: "0.1.1" } } })).toEqual({ notify: false, later: "0.1.1" });
  });
});
