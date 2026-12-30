// What only the person decides (SF-289: "skepr_person" in a Codex request's file) isn't sent back to Codex when the agent's
// terminal comes on screen (lib/inbox.js readAsks, here through a mod's copy), and stays among the waiting asks. Its real
// shell lines run on a throwaway folder.
import { afterAll, expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

const app = mkdtempSync(join(tmpdir(), "inbox-persons-"));
const dir = join(app, "data", "chat-asks");
for (const d of ["req", "ans", "open"]) mkdirSync(join(dir, d), { recursive: true });
afterAll(() => rmSync(app, { recursive: true, force: true }));
const id = (terminal: string) => `${terminal}.1.${process.pid}`;   // this process: a hook that lives
const ask = (terminal: string, req: object) => writeFileSync(join(dir, "req", `${id(terminal)}.json`), JSON.stringify(req));

const shown: Record<string, any> = {}, sentBack: string[] = [];
mock.module("herdr", () => fakeHerdr({
  agents: () => [], terminals: () => [], spaces: () => [], machines: () => [], props: () => undefined,
  panes: () => ["t1", "t2", "t3"].map((t) => ({ pane: `p-${t}`, tab: "tab1", terminal: t })), focused: () => ({ tab: "tab1" }),
  appHome: () => app, home: () => app, settings: () => ({ sounds: { enabled: false } }), layout: () => ({}),
  shared: (k: string) => shown[k], setShared: (k: string, v: any) => { shown[k] = v; },
  watchFolder: () => new Promise(() => {}), readTextFile: async () => null,
  writeTextFile: async (path: string, text: string) => { if (path.includes("/ans/")) sentBack.push(`${path.split("/").pop()}:${text}`); },
  exec: async (cmd: string, args: string[]) => {
    if (cmd !== "sh" || args[3] !== dir) return { code: 0, stdout: "", stderr: "" };
    const r = Bun.spawnSync([cmd, ...args]);
    return { code: r.exitCode, stdout: r.stdout.toString(), stderr: "" };
  },
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({}));
const { startInbox } = await import("../mods/workspace-status-chat/inbox.js");
const cx: any = { spawn: (f: any) => void f(cx), sleep: () => new Promise(() => {}), timer: { every: () => {}, after: () => {} } };

test("with its terminal on screen, an ordinary Codex ask goes back and the person's own stays", async () => {
  ask("t1", { turn_id: "a", tool_input: { command: "npm install" } });
  ask("t2", { skepr_person: true, turn_id: "a", tool_input: { command: "herdr-task accept SHOP-2" } });
  ask("t3", { tool_name: "Bash" });   // Claude's: its terminal shows its own prompt, nothing is sent
  startInbox(cx);
  for (let i = 0; i < 100 && !shown["inbox.asks"]; i++) await new Promise((r) => setTimeout(r, 20));
  expect(sentBack).toEqual([`${id("t1")}.json:`]);
  expect(shown["inbox.asks"]).toEqual([{ id: id("t2"), terminal: "t2" }]);
});
