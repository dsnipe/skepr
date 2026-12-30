import { expect, test } from "bun:test";
import { spaceMenu, addMenu, machineMenu, sectionMenu, taskMenu, machineLabel, tabMenu, quietMenu, appMenu, assistantRow, agentChoices, agentHint, tabName, endAgent, NEW_MENU, SWITCH_AGENT } from "./menus.js";

const words = (list) => list.map((x) => (x.sep ? "—" : x.label));

test("a space's menu is the window's: Notify, Mark as read when unread, Pin, Rename, Space settings, worktrees, Close", () => {
  expect(words(spaceMenu())).toEqual(["Notify", "—", "Pin", "Rename…", "Space settings…", "—", "Close…"]);
  expect(words(spaceMenu({ unread: true, pinned: true, git: "linked" }))).toEqual(
    ["Notify", "—", "Mark as read", "Unpin", "Rename…", "Space settings…", "—", "New worktree", "Open worktree", "Remove worktree", "—", "Close…"]);
  expect(words(spaceMenu({ git: "main" }))).not.toContain("Remove worktree");
  // Notify's quiet note under its choices, the same in the window's menu and the web's
  expect(spaceMenu()[0].note).toBe("Tasks alert either way.");
  // a space with no Assistant's tab yet (any machine) offers to start one, first after Notify
  expect(words(spaceMenu({ assistant: false })).slice(0, 4)).toEqual(["Notify", "—", "Start Assistant", "Pin"]);});

test("a space of no project is offered to become one, first (the list with projects)", () => {
  expect(words(spaceMenu({ project: true })).slice(0, 3)).toEqual(["Make it a project", "—", "Notify"]);
  expect(words(spaceMenu())).not.toContain("Make it a project");
  expect(words(spaceMenu({ project: true, others: true })).slice(0, 3)).toEqual(["Make it a project", "Add to a project", "—"]);
  expect(words(spaceMenu({ member: "Project A" })).slice(0, 3)).toEqual(["Take out of Project A", "Move to a project", "—"]);
  expect(spaceMenu({ member: "Project A" }).find((it) => it.id === "join").submenu).toBe(true);
});

test("the sidebar's other menus and a task row's", () => {
  expect(words(addMenu())).toEqual(["New space", "New section"]);
  expect(words(machineMenu())).toEqual(["Rename…"]);
  expect(words(sectionMenu())).toEqual(["Rename…", "Delete"]);
  expect(words(taskMenu())).toEqual(["Pin"]);
  expect(words(taskMenu({ pinned: true }))).toEqual(["Unpin"]);
  // SF-291: its browser can be watched from the menu only while it runs
  expect(words(taskMenu({ browser: true }))).toEqual(["Pin", "Watch its browser"]);
  // SHEP-38: a task not started yet starts later; a scheduled one is rescheduled, started now or unscheduled
  const later = (m) => m.map((x) => x.sep ? "—" : x.heading ? `# ${x.heading}` : x.label);
  expect(later(taskMenu({ status: "todo" }))).toEqual(["# Start later", "In 1 hour", "In 3 hours", "Tomorrow 9:00", "Monday 9:00", "Other time…", "—", "Pin", "Mark done…"]);
  expect(later(taskMenu({ status: "scheduled", pinned: true }))).toEqual(["# Reschedule", "In 1 hour", "In 3 hours", "Tomorrow 9:00", "Monday 9:00", "Other time…", "—", "Start now", "Unschedule", "—", "Unpin", "Mark done…"]);
  expect(later(taskMenu({ status: "working" }))).toEqual(["Pin", "Mark done…"]);
  // #1157: done by hand on any task not done yet; the web's only (the window's menus leave it out)
  expect(later(taskMenu({ status: "done" }))).toEqual(["Pin"]);
  expect(taskMenu({ status: "ready" }).find((x) => x.id === "done")).toMatchObject({ web: true });
  expect(machineLabel(null)).toBe("This computer");
  expect(machineLabel("vm", "Build box")).toBe("Build box");
});

test("a tab's menu (the tab bar's): Rename…, Edit instructions… on an Assistant's, Switch agent, Restart, then Close tab", () => {
  expect(words(tabMenu())).toEqual(["Rename…", "—", "Close tab"]);
  expect(words(tabMenu({ assistant: true, switchable: true, restartable: true }))).toEqual(
    ["Rename…", "Edit instructions…", "Switch agent", "Restart", "—", "Close tab"]);
  // SF-186: Role… first, only where the person may give one
  // Copy link: for a tab with an agent's session
  expect(words(tabMenu({ role: true, link: true, restartable: true }))).toEqual(["Role…", "Rename…", "Copy link", "Restart", "—", "Close tab"]);
  expect(words(tabMenu({ role: true, switchable: true }))).toEqual(["Role…", "Rename…", "Switch agent", "—", "Close tab"]);
  // SF-210: a session with another tab to go to
  expect(words(tabMenu({ role: true, movable: true, link: true }))).toEqual(["Role…", "Rename…", "Move to tab…", "Copy link", "—", "Close tab"]);
  expect(words(tabMenu({ role: true, movable: true, restartable: true }))).toEqual(["Role…", "Rename…", "Move to tab…", "Restart", "—", "Close tab"]);
  expect(SWITCH_AGENT).toEqual({ title: "Switch agent", loading: "Checking installed agents…", current: "Current" });
});

test("the + menu's words: the Assistant's row, the agents it offers, and a tab's name", () => {
  expect(assistantRow({ open: true })).toEqual({ label: "Show Assistant", hint: "", enabled: true });
  expect(assistantRow()).toEqual({ label: "Assistant", hint: "C", enabled: true });
  // another machine's space starts its Assistant there, as here (SHEP-8)
  expect(assistantRow({ remote: true })).toEqual({ label: "Assistant", hint: "C", enabled: true });
  const list = agentChoices([{ key: "a", installed: false }, { key: "b", installed: true }, { key: "c", installed: false }, { key: "d", installed: false }]);
  expect(list.map((a) => a.key)).toEqual(["b", "a", "c"]);
  expect(list.map(agentHint)).toEqual(["1", "Not installed", "Not installed"]);
  expect(NEW_MENU.agents).toBe("Start an agent");
  expect(tabName("tb3", "Claude Code")).toBe("Claude Code");
  expect(tabName("", null)).toBe("Terminal");
  expect(tabName("Build")).toBe("Build");
  expect(endAgent("Codex")).toEqual({ ask: "End Codex?", tip: "End Codex", cancel: "Cancel", verb: "End agent" });
});

test("the app menu: New space, Keybinds, then the window's themes", () => {
  expect(words(appMenu())).toEqual(["New space", "—", "Keybinds", "—", "Theme: Graphite", "Theme: Ink", "Theme: Moss", "Theme: Atom One Dark"]);
});

test("a quiet session's menus: End session… takes Close tab's place; without a tab, the small one", () => {
  expect(words(tabMenu({ link: true, end: true }))).toEqual(["Rename…", "Copy link", "—", "End session…"]);
  expect(words(tabMenu({ link: true }))).toEqual(["Rename…", "Copy link", "—", "Close tab"]);
  expect(words(quietMenu())).toEqual(["Open", "Pin to the top", "Copy link", "—", "End session…"]);
});
