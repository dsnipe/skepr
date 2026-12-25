import { expect, test } from "bun:test";
import { cleanName, decide, givenName, tabName, topicOf } from "./tab-names.js";

const at = (tab, session, o = {}) => ({ tab, session, tabAt: 0, since: 0, sid: "s1", ...o });

test("decide", () => {
  expect(decide(null, at("API", null))).toEqual({ to: "session", name: "API" });
  expect(decide(null, at(null, "DNS"))).toEqual({ to: "tab", name: "DNS" });
  expect(decide(null, at("API", "DNS"))).toBeNull();
  expect(decide(at("API", "API"), at("Web", "API"))).toEqual({ to: "session", name: "Web" });
  expect(decide(at("API", "API"), at("API", "DNS"))).toEqual({ to: "tab", name: "DNS" });
  expect(decide(at("API", "API"), at("Web", "DNS", { tabAt: 5, since: 9 }))).toEqual({ to: "tab", name: "DNS" });
  expect(decide(at("API", "API"), at("Web", "DNS", { tabAt: 9, since: 5 }))).toEqual({ to: "session", name: "Web" });
  expect(decide(at("API", "API"), at(null, "API"))).toBeNull();
  expect(decide(at("API", "API"), at("API", null, { sid: "s2" }))).toEqual({ to: "session", name: "API" });
  // the person renamed the new session before it was looked at: their /rename wins
  expect(decide(at("API", "API"), at("API", "DNS", { sid: "s2", tabAt: 3, since: 5 }))).toEqual({ to: "tab", name: "DNS" });
  // an older named session resumed in a named tab, or in a new one, gets the tab's newer name
  expect(decide(at("API", "API"), at("API", "Old", { sid: "s2", tabAt: 100, since: 1 }))).toEqual({ to: "session", name: "API" });
  expect(decide(null, at("Deploy", "Old", { tabAt: 100, since: 1 }))).toEqual({ to: "session", name: "Deploy" });
  expect(decide(null, at("Deploy", "DNS", { tabAt: 1, since: 100 }))).toEqual({ to: "tab", name: "DNS" });
  // a resumed session names a tab nobody named
  expect(decide(at(null, null), at(null, "Deploy", { sid: "s2", tabAt: 100, since: 1 }))).toEqual({ to: "tab", name: "Deploy" });
  // a cleared tab name doesn't come back with a new session
  expect(decide(at(null, "API"), at(null, "API", { sid: "s2" }))).toBeNull();
});

test("names", () => {
  for (const none of ["", null, "Claude Code", "Codex", "tb7c13", "tb12"]) expect(givenName(none)).toBeNull();
  expect(givenName("Deployer")).toBe("Deployer");
  expect(givenName("tbd")).toBe("tbd");
  expect(cleanName(" a\n b ")).toBe("a b");
  // control characters never reach a terminal
  expect(cleanName("a" + String.fromCharCode(27) + "[2Jb" + String.fromCharCode(7))).toBe("a [2Jb");
  expect(cleanName("x".repeat(200))).toHaveLength(80);
});

test("topics", () => {
  const t = (o = {}) => ({ title: "Fix DNS", status: { app: "claude-code" }, labels: {}, ...o });
  expect(topicOf(t())).toBe("Fix DNS");
  expect(topicOf(t({ status: "idle", report: { app: "claude-code" } }))).toBe("Fix DNS");
  expect(topicOf(t({ status: { app: "codex" } }))).toBeNull();
  expect(topicOf(t({ title: "Claude Code" }))).toBeNull();
  expect(topicOf(t({ title: "" }))).toBeNull();
  expect(topicOf(t({ labels: { "herdr.role": "coordinator" } }))).toBeNull();
  expect(topicOf(t({ labels: { "herdr.task": "x" } }))).toBeNull();
  expect(topicOf(null)).toBeNull();
  expect(tabName("Claude Code", "Claude Code", "Fix DNS")).toBe("Fix DNS");
  expect(tabName("Deployer", "Claude Code", "Fix DNS")).toBe("Deployer");
  expect(tabName("tb3", "Claude Code")).toBe("Claude Code");
  expect(tabName("")).toBe("Terminal");
});
