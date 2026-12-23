// SF-133: every open Assistant chat and the waiting list share one `herdr-task list --all` per machine. Real programs:
// the shared reader's script and a fake herdr-task that logs each run; the chat's loadSpaceTasks() is taken as written
// from mods/chat/main.js, the waiting list is a copy of lib/inbox.js (another mod, so another module instance).
import { afterAll, describe, expect, mock, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

const home = mkdtempSync(join(tmpdir(), "list-all-"));
const cli = join(home, "mods/tasks/bin/herdr-task");
mkdirSync(join(home, "mods/tasks/bin"), { recursive: true });
// Each run is a line in calls; "fail-<machine>" makes it fail, "hold-<machine>" makes it wait for the file to go.
writeFileSync(cli, `#!/bin/sh
m=here; [ "$1" = "--on" ] && { m=$2; shift 2; }
[ "$1" = "auto" ] && { echo '[]'; exit 0; }
echo "$m" >> "${home}/calls"
v=$(cat "${home}/title-$m" 2>/dev/null || echo "$m")
while [ -f "${home}/hold-$m" ]; do sleep 0.05; done
[ -f "${home}/fail-$m" ] && exit 1
printf '[{"folder":"/w","name":"shop","tasks":[{"id":1,"ref":"S-1","title":"%s","state":"ready","status":"ready"}]}]' "$v"
`);
chmodSync(cli, 0o755);
afterAll(() => rmSync(home, { recursive: true, force: true }));

let remote = "";
let shown: Record<string, any> = {};
const exec = async (cmd: string, args: string[] = []) => {
  if (cmd === "sh") return { code: 0, stdout: args[1]?.includes('"$SHEP_TASKS/.remote"') ? remote : "", stderr: "" };
  const p = Bun.spawn([cmd === "herdr-task" ? cli : cmd, ...args], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, stdout, stderr };
};
mock.module("herdr", () => fakeHerdr({
  exec, appHome: () => home, home: () => home, shared: (k: string) => shown[k], setShared: (k: string, v: any) => { shown[k] = v; },
  agents: () => [], panes: () => [], terminals: () => [], spaces: () => [], machines: () => [], settings: () => ({}), layout: () => ({}),
  watchFolder: () => new Promise(() => {}), readTextFile: async () => null, writeTextFile: async () => {},
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase({}));

const reader: any = await import("../mods/chat/list-all.js").catch(() => ({}));
const { startInbox } = await import("../mods/tabs-tasks/inbox.js");

const src = readFileSync(join(import.meta.dir, "../mods/chat/main.js"), "utf8");
const method = (name: string) => src.match(new RegExp(`\\n  (?:async )?${name}\\([^\\n]*\\{\\n.*?\\n  \\}\\n`, "s"))?.[0] ?? src.match(new RegExp(`\\n  ${name}\\([^\\n]*\\{\\n.*?\\n  \\}\\n`, "s"))![0];
const chatOn = (machine: string | null): any => Object.assign(
  new Function("exec", "readAll", "appHome", `return { ${method("loadSpaceTasks")}, ${method("taskSig")} };`)(exec, reader.readAll, () => home),
  { machine });

const calls = () => (existsSync(join(home, "calls")) ? readFileSync(join(home, "calls"), "utf8").split("\n").filter(Boolean) : []);
const reset = () => rmSync(join(home, "calls"), { force: true });
const file = (name: string, text = "") => writeFileSync(join(home, name), text);
const titles = (c: any) => (c.spaceTasks ?? []).map((t: any) => t.title);
const inboxMachines = () => (shown["inbox.tasks"] ?? []).map((t: any) => t.machine ?? "here");

const timers: Record<number, (cx: any) => void> = {};
const cx: any = { spawn: (f: any) => void f(cx), sleep: () => new Promise(() => {}), timer: { every: (ms: number, f: any) => { timers[ms] = f; }, after: () => {} } };
const until = async (f: () => boolean, ms = 8000) => { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error("timed out"); await Bun.sleep(20); } };

describe("one read of all tasks for the chats and the waiting list", () => {
  test("two chats and the waiting list give one call; two machines give one each", async () => {
    remote = "vm\n";
    reset();
    file("hold-here"); file("hold-vm"); // all ask while the read runs
    const [a, b, v] = [chatOn(null), chatOn(null), chatOn("vm")];
    const asked = [a.loadSpaceTasks(), b.loadSpaceTasks(), v.loadSpaceTasks()];
    startInbox(cx);
    await Bun.sleep(400);
    rmSync(join(home, "hold-here")); rmSync(join(home, "hold-vm"));
    await Promise.all(asked);
    await until(() => inboxMachines().length === 2);
    expect(calls().sort()).toEqual(["here", "vm"]);
    expect(titles(a)).toEqual(["here"]);
    expect(titles(b)).toEqual(["here"]);
    expect(titles(v)).toEqual(["vm"]); // its own machine's, never this one's
    // again at once: still in the window, so nothing runs
    await a.loadSpaceTasks(); await v.loadSpaceTasks();
    timers[20000](cx);
    await Bun.sleep(300);
    expect(calls().length).toBe(2);
  });

  test("a failed read keeps the last good list, and another machine is not affected", async () => {
    const [bad, good] = [chatOn("flaky"), chatOn("steady")];
    await bad.loadSpaceTasks();
    file("fail-flaky");
    reset();
    await bad.loadSpaceTasks(Date.now());
    await good.loadSpaceTasks(Date.now());
    expect(titles(bad)).toEqual(["flaky"]);
    expect(titles(good)).toEqual(["steady"]);
    expect(calls()).toEqual(["flaky", "steady"]);
    await bad.loadSpaceTasks(); // not retried at every tick
    expect(calls().length).toBe(2);
  });

  test("a read that failed slowly is not tried again at once, in this mod or another", async () => {
    const other: any = await import("../mods/plan/list-all.js");
    file("fail-hung"); file("hold-hung");
    reset();
    const first = reader.readAll("hung", { maxAge: 500 });
    await until(() => calls().length === 1);
    await Bun.sleep(900); // longer than the age wanted
    rmSync(join(home, "hold-hung"));
    expect(await first).toBeNull();
    await reader.readAll("hung", { maxAge: 500 });
    await other.readAll("hung", { maxAge: 500 });
    expect(calls()).toEqual(["hung"]);
  });

  test("a list is read again once it is old", async () => {
    file("title-aging", "one");
    reset();
    await reader.readAll("aging", { maxAge: 300 });
    file("title-aging", "two");
    expect((await reader.readAll("aging", { maxAge: 300 }))[0].tasks[0].title).toBe("one");
    await Bun.sleep(2100); // past the age, and past the pause after a read ends
    expect((await reader.readAll("aging", { maxAge: 300 }))[0].tasks[0].title).toBe("two");
    expect(calls()).toEqual(["aging", "aging"]);
  });

  test("a read after an action never gets one that started before it", async () => {
    const [first, second] = [chatOn("acted"), chatOn("acted")];
    file("title-acted", "before");
    file("hold-acted");
    reset();
    const early = first.loadSpaceTasks();
    await until(() => calls().length === 1);
    file("title-acted", "after"); // the action, while that read runs
    const late = second.loadSpaceTasks(Date.now());
    await Bun.sleep(200);
    rmSync(join(home, "hold-acted"));
    await Promise.all([early, late]);
    expect(titles(second)).toEqual(["after"]);
    expect(calls().length).toBe(2);
  });

  test("two mods' copies of the reader share one read (their memory is separate)", async () => {
    const other: any = await import("../mods/tasks/list-all.js");
    expect(other.readAll).not.toBe(reader.readAll);
    reset();
    file("hold-mods");
    const both = [reader.readAll("mods"), other.readAll("mods")];
    await until(() => calls().length === 1);
    rmSync(join(home, "hold-mods"));
    const [x, y] = await Promise.all(both);
    expect(x).toEqual(y);
    expect(calls()).toEqual(["mods"]);
  });
});
