// SF-268: Skepr's entries in Herdr's command palette (mods/tabs-tasks mod.json "palette") and what they do
// (mods/tabs-tasks/palette.js). The palette itself is Herdr's: it takes a mod's own command with no arguments, or mod.open.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fakeHerdr } from "./fake-herdr";
import { STATUS, ORDER, GROUP_BY } from "../core/tasks.js";

let kept: Record<string, any> = {}, ran: any[] = [], opened: any[] = [], closed: string[] = [];
mock.module("herdr", () => fakeHerdr({
  shared: (k: string) => kept[k], setShared: (k: string, v: any) => { kept[k] = v; },
  run: (...a: unknown[]) => { ran.push(a); }, openOverlay: (s: unknown) => { opened.push(s); }, closeOverlay: (id: string) => { closed.push(id); },
  layout: () => ({}), terminals: () => [],
}));
const { tasksCommand, barCommand } = await import("../mods/tabs-tasks/palette.js");

const root = new URL("..", import.meta.url).pathname;
const palettes = readdirSync(`${root}mods`).filter((m) => existsSync(`${root}mods/${m}/mod.json`))
  .flatMap((mod) => (JSON.parse(readFileSync(`${root}mods/${mod}/mod.json`, "utf8")).palette ?? []).map((p: any) => ({ ...p, mod })));
const titled = (t: string) => palettes.find((p) => p.title === t);
const main = readFileSync(`${root}mods/tabs-tasks/main.js`, "utf8");

beforeEach(() => { kept = {}; ran = []; opened = []; closed = []; });

describe("the palette's entries", () => {
  test("found by name as the buttons call them", () => {
    for (const t of ["Tasks", "Search", "Search tasks", "New task…", "Plan", "New space…", "Assistant", "Skepr settings", "Keybinds",
      "Show tasks: All statuses"]) expect(titled(t), t).toBeTruthy();
    for (const k of ORDER.filter((k: string) => k !== "todo"))
      expect(titled(`Show tasks: ${k === "automations" ? "Automations" : (STATUS as any)[k]}`)?.command).toBe(`tabs-tasks.tasks-show-${k}`);
    expect(GROUP_BY.map((k: string) => `tabs-tasks.tasks-group-${k}`)).toEqual(palettes.filter((p) => p.title.startsWith("Group tasks by")).map((p) => p.command));
  });

  test("Herdr takes each one: a mod's own command with no arguments, or mod.open of a mod that is there", () => {
    for (const p of palettes) {
      if (p.command === "mod.open") expect(existsSync(`${root}mods/${p.args.name}/main.js`), p.title).toBe(true);
      else expect([p.command.split(".")[0], p.args], p.title).toEqual([p.mod, undefined]);
    }
    expect(new Set(palettes.map((p) => p.title)).size).toBe(palettes.length);
  });

  test("none belongs to an add-on that can be off: the palette reads mod.json either way", () => {
    const off = JSON.parse(readFileSync(`${root}lib/addons.json`, "utf8")).addons.filter((a: any) => a.switch);
    const theirs = new Set(off.flatMap((a: any) => a.mods ?? []));
    for (const p of palettes) {
      expect(theirs.has(p.mod) || theirs.has(p.args?.name), p.title).toBe(false);
      expect(`${p.title} ${p.words}`).not.toMatch(/insights|autopilot|artifact|voice|call|project|add machine/i);
    }
  });

  test("the tab bar, which is always shown, does every command of its own", () => {
    for (const p of palettes.filter((p) => p.command.startsWith("tabs-tasks."))) {
      const c = p.command.slice("tabs-tasks.".length);
      // the older ones and the next-wait key's the tab bar's loop does itself; the rest are in palette.js, tested below
      const done = tasksCommand(c) || ["assistant", "settings"].includes(c) || (["plan", "newspace", "next-wait"].includes(c) && main.includes(`c === "${c}"`));
      expect(done, p.command).toBe(true);
    }
    // and its loop hands them over
    expect(main).toContain("tasksCommand(c)");
    expect(main).toContain("barCommand(c,");
  });
});

describe("what they do to the Tasks panel", () => {
  const shown = [["layout.select", { stack: "tasks", child: "tasks-list" }], ["layout.select", { stack: "panel-body", child: "tasks" }], ["layout.show", { id: "panel" }]];

  test("Tasks shows the panel on its list, over nothing: the Plan's dialog goes", () => {
    kept["plan.shown"] = "o7";
    expect(tasksCommand("tasks")).toBe(true);
    expect(ran).toEqual(shown);
    expect([kept["plan.shown"], closed]).toEqual([null, ["o7"]]);
  });

  test("a filter, Group by and Search show it and ask as its own menus do", () => {
    tasksCommand("tasks-show-needs");
    expect(ran).toEqual(shown);
    expect([kept["tasks.view"], kept["tasks.filterreq"].key]).toEqual(["list", "needs"]);
    tasksCommand("tasks-group-space");
    expect([kept["tasks.group"], kept["tasks.filterreq"].key]).toEqual(["space", "all"]);
    tasksCommand("tasks-search");
    expect(kept["tasks.menureq"].key).toBe("search");
  });

  test("New task opens the form, for the project Tasks shows, and leaves the panel as it is", () => {
    kept["tasks.scope"] = "p:shop::goal::launch";
    tasksCommand("tasks-new");
    expect(opened.map((o) => [o.mod, o.props.preset])).toEqual([["task-new", { key: "p:shop" }]]);
    expect(ran).toEqual([]);
  });

  test("Skepr settings and Assistant: the Assistant tab there is shown, and one is made only where there is none", () => {
    const made: string[] = [];
    let has: any = { id: "tb9" };
    const bar = { spaces: () => [{ id: "sp1" }, { id: "sp2", active: true }], coordinatorTab: () => has,
      openCoordinator: (s: any) => made.push(s.id), openSettings: () => made.push("settings") };
    barCommand("assistant", bar);
    expect([ran, made]).toEqual([[["tab.select", { id: "tb9" }]], []]);
    has = null;
    barCommand("assistant", bar);
    barCommand("settings", bar);
    expect(made).toEqual(["sp2", "settings"]);
  });

  test("any other command is left to the tab bar", () => expect([tasksCommand("plan"), ran]).toEqual([false, []]));
});
