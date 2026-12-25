// What a tab is called, and which way a name the person gave goes: between a tab and its Claude Code session.
// Pure: no imports, no file, no clock.
// Shared core: the source is core/tab-names.js; bin/sync-shared copies it into the mods in lib/COPIES.

export const MAX_NAME = 80;

// One line, no control characters (it may be typed into a terminal), at most MAX_NAME characters.
export const cleanName = (s) =>
  [...String(s ?? "").replace(/[\s\p{Cc}]+/gu, " ").trim()].slice(0, MAX_NAME).join("").trim();

// A name a person gave, or null: none, Herdr's own tab id, or the program's name the + menu gives a new tab.
export function givenName(raw) {
  const name = cleanName(raw);
  return !name || /^tb(?=[a-f]*\d)[0-9a-f]+$/.test(name) || name === "Claude Code" || name === "Codex" ? null : name;
}

// The topic of a Claude Code terminal (its title), or null. A window's record has a string status and report.app;
// the service's has status.app. A task's agent, an Assistant, a reviewer or a helper has none.
export function topicOf(terminal) {
  const app = terminal?.status?.app ?? terminal?.report?.app ?? terminal?.agent ?? (terminal?.program?.key === "claude" ? "claude-code" : null);
  if (app !== "claude-code" || terminal.labels?.["herdr.role"] || terminal.labels?.["herdr.task"]) return null;
  const title = cleanName(terminal.title);
  return !title || title === "Claude Code" ? null : title;
}

// The name a tab shows.
export const tabName = (name, program = null, topic = null) => givenName(name) ?? topic ?? program ?? "Terminal";

// Where a given name goes now: { to: "tab" | "session", name }, or null. was, now: { tab (the tab's given name or
// null), tabAt (when that name was first seen), session (the session's given name or null), since (when it was given),
// sid (the session's id) }. was: what was seen the last time, null: never.
export function decide(was, now) {
  const toSession = () => (now.tab && now.tab !== now.session ? { to: "session", name: now.tab } : null);
  const toTab = () => (now.session && now.session !== now.tab ? { to: "tab", name: now.session } : null);
  // both named: the later one (the same moment: left as they are)
  if (!was) return now.tab && now.session ? (now.tabAt === now.since ? null : now.tabAt > now.since ? toSession() : toTab()) : toSession() ?? toTab();
  // another session's name (a resumed one's old name) is news only when it was given after the tab's
  const renamed = now.session && now.session !== was.session && (now.sid === was.sid || !now.tab || now.since > now.tabAt);
  // a new session in a named tab gets the tab's name, unless the person has just named the session
  if (now.sid !== was.sid && now.tab && !renamed) return toSession();
  const tabbed = now.tab && now.tab !== was.tab;
  if (tabbed && renamed) return now.tabAt > now.since ? toSession() : toTab(); // the last one wins
  return tabbed ? toSession() : renamed ? toTab() : null;
}
