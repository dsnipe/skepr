// The web app's new-task form, the service's side (SF-67): task-lists reads herdr-task's lists here and on the machines with
// a space; task-add runs one herdr-task add on the folder's machine. herdr-task is a stand-in script (SHEPHERDR_HERDR_TASK).
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIR = mkdtempSync(join(tmpdir(), "shep-newtask-"));
process.env.HERDR_APP_HOME = DIR;
const { act } = await import("./actions.ts");

const file = (name: string) => join(DIR, name);
const script = (name: string, body: string) => { writeFileSync(file(name), `#!/bin/sh\n${body}\n`); chmodSync(file(name), 0o755); return file(name); };
const say = (name: string, value: unknown) => writeFileSync(file(name), typeof value === "string" ? value : JSON.stringify(value));
const fake = script("herdr-task", `
echo "$*" >> '${file("log")}'
case "$*" in
  "list --all --json") cat '${file("here.json")}' ;;
  "--on vm list --all --json") cat '${file("there.json")}' ;;
  *) cat '${file("act.json")}'; grep -q '"error"' '${file("act.json")}' && exit 1 ; exit 0 ;;
esac`);
const fakeHc = script("hc", `cat '${file("machines.json")}'`);
const ran = () => (existsSync(file("log")) ? readFileSync(file("log"), "utf8").split("\n").filter(Boolean) : []);
const was = process.env.SHEPHERDR_HERDR_TASK, wasHc = process.env.SHEPHERDR_HC;
afterAll(() => {
  if (was === undefined) delete process.env.SHEPHERDR_HERDR_TASK;
  else process.env.SHEPHERDR_HERDR_TASK = was;
  if (wasHc === undefined) delete process.env.SHEPHERDR_HC;
  else process.env.SHEPHERDR_HC = wasHc;
  rmSync(DIR, { recursive: true, force: true });
});

const group = (folder: string, more = {}) => ({ folder, name: "shop", prefix: "WEB", new_start: { full: false, hold: null },
  tasks: [{ ref: "WEB-1", title: "Cart", state: "todo", brief: "a long brief the form doesn't read", priority: "high" }], ...more });
const compat = { allSpaces: () => [{ id: "sp1", folder: "/w/shop", machine: null }, { id: "vm/sp2", folder: "/w/api", machine: "vm" }] } as any;
const go = (type: string, more: Record<string, unknown> = {}) => act({} as any, { type, ...more }, compat) as Promise<any>;
const add = (more: Record<string, unknown> = {}) => go("task-add", { folder: "/w/shop", machine: null, space: "sp1", title: "Fix the cart", ...more });

beforeEach(() => {
  process.env.SHEPHERDR_HERDR_TASK = fake;
  process.env.SHEPHERDR_HC = fakeHc;
  say("machines.json", { machines: [{ name: "vm", state: "connected" }] });
  rmSync(file("log"), { force: true });
  say("here.json", [group("/w/shop")]);
  say("there.json", [group("/w/api", { name: "api" })]);
  say("act.json", { ref: "WEB-2" });
});

describe("task-lists", () => {
  test("reads this machine and each machine with a space, keeping only what the form reads", async () => {
    const r = await go("task-lists");
    expect(r.ok).toBe(true);
    expect(r.error).toBeNull();
    expect(r.lists.map((l: any) => [l.machine, l.folder, l.prefix, l.new_start.full])).toEqual([[null, "/w/shop", "WEB", false], ["vm", "/w/api", "WEB", false]]);
    expect(r.lists[0].tasks[0]).toMatchObject({ ref: "WEB-1", title: "Cart", priority: "high" });
    expect(r.lists[0].tasks[0].brief).toBeUndefined();
    expect(ran().sort()).toEqual(["--on vm list --all --json", "list --all --json"]);
  });

  test("a machine out of reach isn't asked: it would hold the form for half a minute", async () => {
    say("machines.json", { machines: [{ name: "vm", state: "unreachable" }] });
    const r = await go("task-lists");
    expect(r.lists.map((l: any) => l.folder)).toEqual(["/w/shop"]);
    expect(ran()).toEqual(["list --all --json"]);
  });

  test("an unreadable list here says why; a machine that doesn't answer is left out", async () => {
    say("here.json", "not json");
    say("there.json", "not json");
    const r = await go("task-lists");
    expect(r.lists).toEqual([]);
    expect(r.error).toBe("herdr-task list failed.");
  });
});

describe("task-add", () => {
  test("Next queues it; For later doesn't; brief, priority, after and goal go along", async () => {
    expect(await add()).toEqual({ ok: true, ref: "WEB-2" });
    expect(await add({ later: true, brief: "do it", priority: "high", after: ["WEB-1", "vm-b:HAT-12"], goal: "Checkout" })).toEqual({ ok: true, ref: "WEB-2" });
    expect(ran()).toEqual([
      "add --json --folder /w/shop --space=sp1 --queue -- Fix the cart",
      "add --json --folder /w/shop --space=sp1 --prompt=do it --priority=high --goal=Checkout --after=WEB-1,vm-b:HAT-12 -- Fix the cart",
    ]);
  });

  test("a folder on another machine is added there", async () => {
    await add({ folder: "/w/api", machine: "vm", space: "sp2" });
    expect(ran()).toEqual(["--on vm add --json --folder /w/api --space=sp2 --queue -- Fix the cart"]);
  });

  test("a refusal comes back in words; added but not queued gives the ref, so it isn't added again", async () => {
    say("act.json", { error: "no such task WEB-9" });
    expect(await add({ after: ["WEB-9"] })).toEqual({ ok: false, error: "no such task WEB-9", ref: null });
    say("act.json", { error: "WEB-3 was added, but couldn't be queued: no agent" });
    expect(await add()).toEqual({ ok: false, error: "WEB-3 was added, but couldn't be queued: no agent", ref: "WEB-3" });
  });

  test("nothing else gets through: a bad folder, machine, priority or after is refused before anything runs", async () => {
    for (const bad of [{ folder: "shop" }, { machine: "vm; rm -rf /" }, { priority: "asap" }, { space: "a b" }])
      await expect(add(bad)).rejects.toThrow();
    // a mistyped id is named, so the person can fix it; it never reaches herdr-task
    expect(await add({ after: ["WEB2x"] })).toEqual({ ok: false, error: '"WEB2x" isn\'t a task id (like WEB-2).' });
    expect(await add({ after: ["--on=x"] })).toMatchObject({ ok: false });
    expect(await add({ title: "  " })).toEqual({ ok: false, error: "Give it a title." });
    expect(ran()).toEqual([]);
  });
});
