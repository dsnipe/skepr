// The settings window (SF-263): six pages for every space, the ones a space can set for a space, one picker over them, the rare
// rows folded; every setting is reachable and keeps its key in the settings file. The window's own code, drawn with the
// stand-ins (fake-settings.ts).
import { beforeEach, describe, expect, test } from "bun:test";
import { API, SITE, addonOn, cx, open, reset, settled, words, world } from "./fake-settings";
import * as Core from "../core/settings.js";
const C: any = Core;

beforeEach(() => reset());
const text = (e: any) => words(e).join("\n");
const nav = (w: any) => C.SECTIONS.map((s: any) => s.id).filter((id: string) => w.at(`sh-s-${id}`));

describe("the pages", () => {
  test("seven for every space; Autopilot's only while its experiment is on", async () => {
    expect(nav(await open())).toEqual(["general", "agents", "tasks", "dictation", "machines", "web", "secrets"]);
    world.shared["addons.experiments"] = ["autopilot"];
    expect(nav(await open())).toEqual(["general", "agents", "tasks", "autopilot", "dictation", "machines", "web", "secrets"]);
  });

  test("a space has only what it can set", async () => {
    expect(nav(await open(undefined, SITE))).toEqual(["agents", "tasks", "notify", "secrets"]);
  });

  test("a page's name from before opens the one its rows are on now", async () => {
    for (const [was, now, space] of [["window", "general", null], ["notify", "general", null], ["web", "web", null], ["notify", "notify", SITE], ["window", "agents", SITE], ["machines", "agents", SITE], ["tasks", "tasks", SITE]] as const)
      expect([was, (await open(was, space)).view.section]).toEqual([was, now]);
  });

  test("Herdr's own settings: a link under the pages, with its update dot", async () => {
    let w = await open();
    expect(w.at("herdr-update-dot")).toBeUndefined();
    world.updates = { app: { available: "1.2.3" } };
    w = await open();
    expect(w.at("herdr-update-dot")).toBeDefined();
    await w.press("herdr-settings");
    expect(world.ran).toContainEqual(["app.settings"]);
  });
});

describe("every row", () => {
  // what each page shows once all it folds is open
  const all = async (id: string, space: string | null = null) => {
    const w = await open(id, space);
    for (const k of ["review", "steps", "flags", `fold-${id}`]) w.view.opened[k] = true;
    return text(w.draw());
  };
  const shown = (page: string, titles: string[]) => { for (const t of titles) expect(page).toContain(t); };

  test("is on its page", async () => {
    const tasks = Object.fromEntries(C.TASK_ROWS.map(([s, f, title]: string[]) => [`${s}.${f}`, title]));
    shown(await all("general"), [C.NOTIFY_TITLE, C.STRIP.title, "Name tabs by topic", C.INSIGHTS.button]);
    shown(await all("agents"), [...C.ROLES.map((r: any) => r.title), C.BACKUP.title, C.REACTIONS.title, C.SUGGESTIONS.title, C.COMEBACK.title]);
    world.cfg = { everywhere: { tasks: { review_rounds: 2 } } }; // Must fix shows only with a review
    shown(await all("tasks"), [...Object.values(tasks) as string[], ...C.NOTES.map((n: any) => n.title), C.BRANCH.title, ...C.FLAGS.rows.map(([, t]: string[]) => t)]);
    shown(await all("machines"), [C.MACHINES.hold.title, ...C.MACHINES.limits.map((l: any) => l.title), C.MACHINES.overload.title, C.MACHINES.low.title, C.MACHINES.cap.title, C.MACHINES.home.title, "vm-demo"]);
    shown(await all("secrets"), [C.SECRETS.add, C.SECRETS.keptOn]);
    shown(await all("tasks", SITE), [C.BASE.title]);
    expect(await all("tasks")).not.toContain(C.BASE.title);
    expect(await all("tasks")).not.toContain(C.MACHINES.overload.title);
  });

  test("each add-on with a switch has one place", async () => {
    const m = await Bun.file(new URL("../lib/addons.json", import.meta.url)).json();
    world.shared["addons.experiments"] = ["autopilot", "calls", "insights"];
    const seen: string[] = [];
    for (const id of ["general", "agents", "machines", "web"]) {
      const w = await open(id);
      for (const a of m.addons) if (w.at(`addon-${a.id}`)) seen.push(a.id);
    }
    // reactions' is in Emoji reactions, with the agents'
    expect([...seen, "reactions"].sort()).toEqual(m.addons.filter((a: any) => a.switch).map((a: any) => a.id).sort());
  });
});

// SF-305
describe("General's Updates", () => {
  test("the installed version, Update only with a newer release, and the switch that writes the file", async () => {
    world.files["skepr/release.json"] = { current: "0.1.0", newer: null };
    let w = await open("general");
    expect(text(w.root)).toContain("Tell me about new versions");
    expect(text(w.root)).toContain("0.1.0");
    expect(w.at("release-update")).toBeUndefined();
    world.files["skepr/release.json"] = { current: "0.1.0", newer: { version: "0.1.1", notes: [] } };
    w = await open("general");
    expect(text(w.root)).toContain("Skepr 0.1.1 is out");
    expect(w.at("release-update")).toBeDefined();
    await w.press("release-notify");
    expect(world.cfg.everywhere.updates.notify).toBe(false);
  });
});

describe("Advanced", () => {
  test("folded, its line names what is in there; a changed one is named instead, in the accent", async () => {
    let w = await open("tasks");
    expect(text(w.root)).toContain(C.PAGES.tasks.folded);
    expect(text(w.root)).not.toContain(C.BRANCH.title);
    world.cfg = { everywhere: { tasks: { archive_after: 1, claude_flags: ["--chrome"] } } };
    w = await open("tasks");
    expect(text(w.root)).toContain(C.foldWords("tasks", ["Archive done tasks after", C.FLAGS.title]));
    expect(text(await w.press("fold-tasks"))).toContain(C.BRANCH.title);
  });
  test("on Machines too, the long overload among them", async () => {
    world.cfg = { everywhere: { tasks: { overload: 35 } } };
    expect(text((await open("machines")).root)).toContain(C.foldWords("machines", [C.MACHINES.overload.title]));
  });
});

describe("one space's own", () => {
  test("only what is set there says so, and Reset takes it back", async () => {
    world.cfg = { everywhere: { tasks: { merge: "auto" } }, spaces: { [SITE]: { folder: "/h/dev/shop-site", tasks: { max_running: 5 } } } };
    const w = await open("tasks", SITE);
    expect(words(w.root).filter((x) => x === C.CHANGED_HERE)).toHaveLength(1);
    await w.press("reset-tasks-max_running");
    expect(world.cfg.spaces[SITE].tasks).toBeUndefined();
    expect(words(w.draw())).not.toContain(C.CHANGED_HERE);
  });
  test("a row that opens others: set in any of them, reset in all", async () => {
    world.cfg = { spaces: { [SITE]: { tasks: { must_fix: "blockers", start_notes: "Read README first." } } } };
    const w = await open("tasks", SITE);
    await w.press("reset-tasks-review_rounds-must_fix");
    expect(world.cfg.spaces[SITE].tasks).toEqual({ start_notes: "Read README first." });
  });
  test("for every space: which set their own, and a press opens that space", async () => {
    world.cfg = { spaces: { [SITE]: { tasks: { max_running: 5 } } } };
    const w = await open("tasks");
    expect(text(w.root)).toContain(C.spacesOwn(1));
    await w.press("own-tasks-max_running");
    await w.press(`own-tasks-max_running-${SITE}`);
    expect([w.view.scope, w.view.section]).toEqual([SITE, "tasks"]);
  });
  test("the picker says whose they are and how many each space has", async () => {
    world.cfg = { spaces: { [SITE]: { tasks: { max_running: 5, overload: 50 }, worker: { agent: "codex" } } } };
    const w = await open("general");
    const list = text(await w.press("level-pick"));
    // the old overload limit counts for nothing in a space now
    expect(list).toContain(C.PICKER.own(2));
    // in Herdr's own order
    expect(list.indexOf("shop-site")).toBeLessThan(list.indexOf("shop-api"));
    const there = text(await w.press(`level-${SITE}`));
    expect(there).toContain(C.SPACE_TITLE);
    expect(w.view.section).toBe("agents");
    await w.press("level-pick");
    await w.press("level-all");
    expect(w.view.scope).toBeNull();
  });
});

describe("a box typed in", () => {
  const type = (b: any, words: string) => { b.focus = true; b.box.set_value(words); };
  test("belongs to the space it was typed for, also when another is picked before it is checked", async () => {
    world.cfg = {};
    const w = await open("tasks", SITE);
    w.view.opened["fold-tasks"] = w.view.opened.flags = true;
    w.draw();
    type(w.view.bn, "work/{n}");
    type(w.view.fl.claude, "--chrome");
    type(w.view.bb, "develop");
    w.view.pickScope(API, cx);
    w.draw();
    w.view.bn.box.on_.blur({}, cx); // the box loses the focus only now
    await settled();
    expect(world.cfg.spaces[SITE].tasks).toEqual({ branch: "work/{n}", claude_flags: ["--chrome"], base: "develop" });
    expect(world.cfg.spaces[API]?.tasks).toBeUndefined();
  });

  test("is saved before Settings closes", async () => {
    world.cfg = {};
    const w = await open("tasks", SITE);
    w.view.opened["fold-tasks"] = w.view.opened.flags = true;
    w.draw();
    type(w.view.fl.codex, "--search");
    world.ran.length = 0;
    const closing = w.view.close();
    expect(world.ran).toEqual([]);
    await closing;
    expect(world.ran).toEqual([["close"]]);
    expect(world.cfg.spaces[SITE].tasks).toEqual({ codex_flags: ["--search"] });
  });

  test("a save already under way is waited for too, and a second Escape closes no sooner", async () => {
    world.cfg = {};
    const w = await open("tasks", SITE);
    w.view.opened["fold-tasks"] = true;
    w.draw();
    type(w.view.bb, "develop");
    world.ran.length = 0;
    w.view.bb.box.on_.blur({}, cx);
    const closing = Promise.all([w.view.close(), w.view.close()]);
    await Promise.resolve();
    expect(world.ran).toEqual([]);
    await closing;
    expect(world.ran).toEqual([["close"]]);
    expect(world.cfg.spaces[SITE].tasks).toEqual({ base: "develop" });
  });
});

describe("values kept where they were", () => {
  test("Machines: the switch over what holds tasks, and the long overload among the tasks' settings", async () => {
    const w = await open("machines");
    await w.press("machine-hold");
    expect(world.cfg.everywhere.machine).toEqual({ hold: false });
    await w.press("machine-hold");
    expect(world.cfg.everywhere.machine).toBeUndefined();
    w.view.opened["fold-machines"] = true;
    await w.press("ml-all-overload-35");
    expect(world.cfg.everywhere.tasks).toEqual({ overload: 35 });
    w.view.opened["limits-vm-demo"] = true;
    await w.press("ml-vm-demo-overload-15");
    expect(world.cfg.machines["vm-demo"].tasks).toEqual({ overload: 15 });
    expect(text(w.draw())).toContain(C.MACHINES.own.some(1));
  });
  test("Emoji reactions: one switch over the agents' and yours; set differently before, it is on and says who", async () => {
    const w = await open("agents");
    await w.press("reactions");
    expect([world.cfg.everywhere.agents, addonOn("reactions")]).toEqual([{ reactions: false }, false]);
    await w.press("reactions");
    expect([world.cfg.everywhere.agents, addonOn("reactions")]).toEqual([undefined, true]);
    world.cfg = { everywhere: { agents: { reactions: false } } };
    const said = text((await open("agents")).root);
    expect(said).toContain(C.reactionsNow(false, true).about);
    expect(C.reactionsNow(false, true)).toMatchObject({ on: true });
    expect(C.reactionsNow(true, false)).toMatchObject({ on: true });
    expect(C.reactionsNow(false, false)).toMatchObject({ on: false });
  });
  test("Suggest my next message, and the strip of projects", async () => {
    const w = await open("agents");
    await w.press("suggestions");
    expect(world.cfg.everywhere.agents).toEqual({ suggestions: false });
    world.files["herdr-projects/sidebar.json"] = { project_scope: true };
    const g = await open("general");
    await g.press("projects-strip");
    expect(world.shared["projects.strip"]).toBe(false);
    await settled();
  });
  test("Delete usage is a button in the usage log's row, and asks first", async () => {
    const w = await open("general");
    expect(text(w.root)).not.toContain(C.INSIGHTS.ask);
    expect(text(await w.press("insights-ask"))).toContain(C.INSIGHTS.ask);
    expect(text(await w.press("insights-keep"))).not.toContain(C.INSIGHTS.ask);
  });
});
