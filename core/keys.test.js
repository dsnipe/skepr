import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { grouped, keyText, keyFound, keyFor, panelKeys, flatKeys, WEB_KEYS, NAMES } from "./keys.js";

// keys.json as the install puts it on one system (bin/skepr our_keys): what every system gets, and its own over that
const file = JSON.parse(readFileSync(new URL("../keys.json", import.meta.url), "utf8"));
const on = (system) => {
  const { macos, linux, ...all } = structuredClone(file);
  for (const [section, map] of Object.entries({ macos, linux }[system])) all[section] = { ...all[section], ...map };
  return all;
};
const repoKeys = on("linux");

test("the chat's Ctrl+C is in the window's key list, on a Mac too", () => {
  const keys = (mac) => panelKeys(() => true, mac).find((g) => g.group === "In a chat").rows[0].keys;
  expect(keys(false)).toEqual(["Ctrl+C"]);
  expect(keys(true)).toEqual(["⌃C"]);
});

test("keys as people read them, as the window's Keybinds shows them", () => {
  expect(keyText("ctrl-shift-k")).toBe("Ctrl+Shift+K");
  expect(keyText("alt-left")).toBe("Alt+Left");
  expect(keyText("ctrl--")).toBe("Ctrl+-");
  expect(keyText("alt-escape")).toBe("Alt+Esc");
  expect(keyText("ctrl-shift-k", true)).toBe("⌃⇧K");
});

test("Skepr's keys.json grouped: the layout's own key replaces the global one, Alt+1–9 folds, Chat is its own group", () => {
  const g = grouped(flatKeys(repoKeys), { layout: "skepr" });
  expect(g.map((x) => x.group)).toEqual(["Tabs", "Spaces", "Panes", "Terminal", "Chat", "App"]);
  const row = (group, name) => g.find((x) => x.group === group)?.rows.find((r) => r.name === name);
  expect(row("Tabs", "Show tab 1–9").keys).toEqual(["Alt+1–9"]);
  expect(row("Tabs", "Close tab").keys).toEqual(["Ctrl+Shift+W"]);
  expect(row("App", "Jump to a session, space, task or artifact").keys).toEqual(["Ctrl+Shift+K"]);
  expect(row("App", "Open the next thing that waits on you").keys).toEqual(["Ctrl+Shift+Y"]);
  expect(row("App", "Keybinds").keys).toEqual(["Ctrl+Shift+/", "Ctrl+Shift+?"]);
  expect(row("Chat", "Find in the chat").keys).toEqual(["Ctrl+F"]);
});

const chatSource = readFileSync(new URL("../mods/chat/main.js", import.meta.url), "utf8");

test("the web's keys are the window's: each one bound the same in Skepr's keys.json or Herdr's defaults, every one named", () => {
  // (Ctrl+K is the web app's own: a browser has no terminal that needs it)
  const herdr = { "ctrl-k": "mod.open:jump", "alt-]": "tab.next", "alt-[": "tab.prev", "ctrl-shift-b": "layout.toggle:sidebar", "ctrl-,": "app.settings" };
  for (const [section, map] of Object.entries(WEB_KEYS))
    for (const [k, action] of Object.entries(map)) {
      // the call's key is in no keys.json: the chat binds it itself, only while Voice calls are on
      // (with its other keys, at init: the app refuses bind_keys while drawing)
      if (action === "chat.call") { expect([k, chatSource.includes(`keys.push({ keystroke: "${k}", action: "chat_call", context: "chat_call" });\n      try { cx.bind_keys(keys); }`), repoKeys[section]?.[k]]).toEqual([k, true, undefined]); continue; }
      expect(repoKeys[section]?.[k] ?? (section === "global" ? herdr[k] : undefined)).toBe(action);
      if (!action.startsWith("tab.select:")) expect(NAMES[action.split(":")[0]]).toBeDefined();
    }
  const g = grouped(flatKeys(WEB_KEYS), { layout: "skepr" });
  expect(g.map((x) => x.group)).toEqual(["Tabs", "Spaces", "Chat", "App"]);
  expect(g[0].rows.map((r) => r.name)).toEqual(["Show tab 1–9", "Previous tab", "Next tab"]);
  expect(g[0].rows[1].keys).toEqual(["Alt+Left", "Alt+["]);
});

test("each system has its own keys, never both: on the Mac search is on Cmd+K and Ctrl+K is the terminal's", () => {
  const mac = on("macos"), linux = on("linux");
  expect(mac.global["cmd-k"]).toBe("mod.open:jump");
  expect(mac.global["cmd-y"]).toBe("tabs-tasks.next-wait");
  expect(Object.keys(linux.global).filter((k) => k.startsWith("cmd-"))).toEqual([]);
  for (const all of [mac, linux]) {
    expect(all.global["ctrl-k"]).toBeUndefined();
    for (const action of ["mod.open:jump", "tabs-tasks.next-wait"]) expect(Object.values(all.global).filter((a) => a === action).length).toBe(1);
  }
  const row = grouped(flatKeys(mac), { layout: "skepr", mac: true }).flatMap((g) => g.rows).find((r) => r.name === "Jump to a session, space, task or artifact");
  expect(row.keys).toEqual(["⌘K"]);
});

test("the main key is listed as each system has it", () => {
  const keys = (mac) => panelKeys(() => true, mac).find((g) => g.group === "On a card or a dialog").rows[0].keys;
  expect(keys(true)).toEqual(["⌘Enter"]);
  expect(keys(false)).toEqual(["Ctrl+Enter"]);
});

test("the filter: every word in the group, name or keys", () => {
  const r = { name: "Next tab", keys: ["Alt+Right"] };
  expect(keyFound("tabs alt", "Tabs", r)).toBe(true);
  expect(keyFound("space", "Tabs", r)).toBe(false);
  expect(keyFound("", "Tabs", r)).toBe(true);
});

test("the project scope's keys (SB-52) are named in the Spaces group, not while the Projects add-on is off", () => {
  const g = grouped(flatKeys(repoKeys), { layout: "skepr" });
  const spaces = g.find((x) => x.group === "Spaces")?.rows ?? [];
  expect(spaces.find((r) => r.name === "Show every project")?.keys).toEqual(["Ctrl+Alt+0"]);
  expect(spaces.some((r) => r.name.startsWith("Show only project"))).toBe(true);
  const plain = grouped(flatKeys(repoKeys), { layout: "skepr", projects: false }).flatMap((x) => x.rows);
  expect(plain.some((r) => /project/i.test(r.name))).toBe(false);
});

test("the walks of the left list have their own names: leads and Assistants in the skepr layout, every session global", () => {
  const rows = grouped(flatKeys(repoKeys), { layout: "skepr" }).find((g) => g.group === "Spaces").rows;
  const keys = (name) => rows.find((r) => r.name === name)?.keys;
  expect([keys("Next lead or Assistant"), keys("Previous lead or Assistant")]).toEqual([["Alt+Down"], ["Alt+Up"]]);
  expect([keys("Next session"), keys("Previous session")]).toEqual([["Alt+Shift+Down"], ["Alt+Shift+Up"]]);
  expect([repoKeys["layout:skepr"]["alt-down"], repoKeys["layout:skepr"]["alt-up"]]).toEqual(["tabs-tasks.space-next", "tabs-tasks.space-prev"]);
});

test("the Agents tab's filter has a name and the Agents group once the person gives it a key; none is shipped", () => {
  const list = flatKeys(repoKeys);
  expect(list.some((k) => k.action === "projects-sidebar.agents-filter")).toBe(false);
  const own = [...list, { section: "global", keys: "alt-a", action: "projects-sidebar.agents-filter" }];
  const rows = (more) => grouped(own, { layout: "skepr", ...more }).find((g) => g.group === "Agents")?.rows ?? [];
  expect(rows().find((r) => r.name === "Show only the agents that wait, are ready or work")?.keys).toEqual(["Alt+A"]);
  expect(rows({ projects: false }).some((r) => r.keys.includes("Alt+A"))).toBe(false);
});

test("a menu row's key: the shown layout's own replaces the global one of the same stroke", () => {
  const list = flatKeys({ global: { f2: "tab.rename", "shift-f2": "space.rename", "cmd-n": "space.new" }, "layout:skepr": { f2: "tabs-tasks.rename-tab" }, "layout:main": { "shift-f2": "x.y" } });
  expect(keyFor(list, "skepr", ["tab.rename", "tabs-tasks.rename-tab"])).toBe("f2");
  expect(keyFor(list, "skepr", ["tab.rename"])).toBeNull();
  expect(keyFor(list, "skepr", ["space.rename"])).toBe("shift-f2");
  expect(keyFor(list, "main", ["space.rename"])).toBeNull();
});

test("the panels' own letters are listed, an add-on's only while it is on", () => {
  const all = panelKeys();
  const tasks = all.find((g) => g.group === "In the Tasks list").rows;
  expect(tasks.map((r) => [r.name, ...r.keys])).toEqual([["Search", "F"], ["Plan", "P"], ["New task", "N"], ["Open the row that waits for you", "Enter"]]);
  const off = panelKeys((id) => id !== "calls" && id !== "artifacts").map((g) => g.group);
  expect(all.map((g) => g.group).filter((g) => !off.includes(g))).toEqual(["In the Artifacts list", "In a voice call"]);
  expect(all.find((g) => g.group === "In a voice call").rows.map((r) => [r.name, ...r.keys])).toEqual([["Start or end a call, from a chat", "Ctrl+Shift+Space"], ["Mute or unmute", "M"]]);
});
