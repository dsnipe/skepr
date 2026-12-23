// SF-104: the window's + menu (mods/new-menu-tasks) starts Codex without its shared background server, by key and click.
import { expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { byId, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";

import { launchArgv } from "../core/agents.js";

const ran: [string, any][] = [];
const agents = [{ key: "codex", name: "Codex", run: ["codex"], installed: true }, { key: "claude", name: "Claude Code", run: ["claude"], installed: true }];
mock.module("herdr", () => fakeHerdr({
  spaces: () => [{ id: "sp1", active: true, tabs: [] }], panes: () => [], terminals: () => [], agents: () => [], machines: () => [], keys: () => [],
  window: () => ({}), theme: () => new Proxy({}, { get: () => "#000" }), props: () => ({ overlay: "o" }),
  exec: async () => ({ code: 0, stdout: "", stderr: "" }), knownAgents: async () => agents, run: (name: string, args: any) => { ran.push([name, args]); }, closeOverlay: () => {},
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({}));
const { default: NewMenu } = await import("../mods/new-menu-tasks/main.js");

test("a Codex tab from the + menu starts with --no-daemon, a Claude one feeding the meters", async () => {
  const menu: any = new NewMenu();
  let load: any;
  menu.init({}, { focus_handle: () => ({ focus() {} }), spawn: (f: any) => { load = f; } });
  await load({ notify() {} });
  const root = menu.draw();
  const press = handler(root, "on_key_down")!;
  for (const key of ["1", "2"]) press({ key, modifiers: {} });
  handler(byId("codex")!, "on_click")!();
  expect(ran.map(([n, a]) => [n, a.argv])).toEqual([
    ["tab.new", ["codex", "--no-daemon"]], ["tab.new", launchArgv(["claude"])], ["tab.new", ["codex", "--no-daemon"]]]);
});
