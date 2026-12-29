// Step 7 of the speed plan: the service reads a list again only once its file changed, one read for a bunch of events,
// and asks herdr-task for Autopilot only after what it reads changed. Real shell and python on a scratch data folder;
// herdr-core and herdr-task are stand-ins.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Model, oneAtATime } from "./model.ts";
import { LAYOUT } from "../core/paths.js";
import { READ_LISTS, taskLists } from "../core/tasklists.js";

const BIG = "a long brief ".repeat(400);
const before = { ...process.env };
let root = "", tasks = "", sent: string[] = [];

const list = (slug: string, title: string) => ({ version: 1, folder: `/x/${slug}`, name: slug, slug, next: 3,
  tasks: [{ id: 1, title, prompt: BIG, details: BIG, state: "todo" }, { id: 2, title: "Second\nline", state: "done", goal: "ship" }] });
const put = (name: string, value: unknown) => writeFileSync(join(tasks, name), typeof value === "string" ? value : JSON.stringify(value, null, 2));
const calls = () => { try { return readFileSync(join(root, "calls"), "utf8").trim().split("\n").filter(Boolean); } catch { return []; } };

function model() {
  const hub = {
    terminals: new Map(), on() {},
    async call(method: string, p: any) {
      if (method !== "machine.exec") throw new Error(`unexpected ${method}`);
      const child = Bun.spawn(p.argv, { env: process.env as any, stdout: "pipe", stderr: "pipe" });
      const out = await new Response(child.stdout).text();
      sent.push(out);
      return { code: await child.exited, stdout: Buffer.from(out).toString("base64"), stderr: "" };
    },
  };
  return new Model(hub as any, { put() {} } as any) as any;
}
const listsOf = (m: any) => m.lists.get(null).map(({ machine, prefix, ...l }: any) => l);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "shep-reads-"));
  tasks = join(root, "data", "tasks");
  mkdirSync(tasks, { recursive: true });
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "data", "LAYOUT"), String(LAYOUT));
  writeFileSync(join(root, "bin", "herdr-task"), `#!/bin/sh\necho "$*" >> "${root}/calls"\n[ -e "${root}/broken" ] && exit 1\necho '{"everywhere":{},"spaces":[{"space":"sp1","on":true}]}'\n`);
  chmodSync(join(root, "bin", "herdr-task"), 0o755);
  process.env.SKEPR_HOME = root;
  process.env.PATH = `${join(root, "bin")}:${before.PATH}`;
  process.env.HERDR_TASK_SETTINGS = join(root, "settings.json");
  process.env.HERDR_AUTOPILOT_HOME = join(root, "heartbeats");
  writeFileSync(join(root, "settings.json"), JSON.stringify({ everywhere: { experiments: ["autopilot"] } }));
  sent = [];
});
afterEach(() => {
  for (const k of ["SKEPR_HOME", "PATH", "HERDR_TASK_SETTINGS", "HERDR_AUTOPILOT_HOME"]) {
    if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k];
  }
  rmSync(root, { recursive: true, force: true });
});

test("the lists are the same as a plain read of the files, and an unchanged one isn't sent again", async () => {
  put("x-a.json", list("x-a", "Задача"));
  put(".x-b.json", list(".x-b", "Hidden folder"));
  put(".news.json", [1, 2]);
  const plain = Bun.spawnSync(["sh", "-c", READ_LISTS], { env: process.env as any }).stdout.toString("utf8");
  const m = model();
  let told = 0;
  m.onLists = () => told++;
  await m.readLists(null);
  expect(listsOf(m)).toEqual(taskLists(plain));
  const first = sent.at(-1)!;
  await m.readLists(null);
  expect(sent.at(-1)!).not.toContain("a long brief");
  expect(sent.at(-1)!.length).toBeLessThan(first.length / 10);
  expect(listsOf(m)).toEqual(taskLists(plain));
  expect(told).toBe(1);
});

test("a changed list is sent again, the others aren't; a damaged and a lost one are still said", async () => {
  put("x-a.json", list("x-a", "Old"));
  put("x-b.json", list("x-b", "Other"));
  const m = model();
  let told = 0;
  m.onLists = () => told++;
  await m.readLists(null);
  put("x-a.json", list("x-a", "New"));
  utimesSync(join(tasks, "x-a.json"), new Date(), new Date(Date.now() + 5000));
  await m.readLists(null);
  expect(told).toBe(2);
  expect(sent.at(-1)!).not.toContain('"Other"');
  expect(listsOf(m).map((l: any) => l.tasks[0].title)).toEqual(["New", "Other"]);
  put("x-b.json", "{ not json");
  await m.readLists(null);
  expect(m.problems.get(null).join("\n")).toContain("x-b.json is damaged");
  expect(listsOf(m).map((l: any) => l.slug)).toEqual(["x-a"]);
  rmSync(join(tasks, "x-b.json"));
  mkdirSync(join(tasks, ".copies", "x-b.json"), { recursive: true });
  await m.readLists(null);
  expect(m.problems.get(null).join("\n")).toContain("x-b.json is lost");
});

test("an archive that vanished is said although its list didn't change", async () => {
  put("x-a.json", { ...list("x-a", "Kept"), archive: { rev: "1" } });
  put("x-a.json.archive", '{"rev":"1",\n"folder":"/x/x-a","tasks":[{"id":3,"title":"Old one","state":"done","archived":true}]}');
  const m = model();
  await m.readLists(null);
  expect(listsOf(m)[0].tasks.map((t: any) => t.id)).toEqual([1, 2, 3]);
  await m.readLists(null);
  expect(listsOf(m)[0].tasks.map((t: any) => t.id)).toEqual([1, 2, 3]);
  rmSync(join(tasks, "x-a.json.archive"));
  await m.readLists(null);
  expect(m.problems.get(null).join("\n")).toContain("x-a.json.archive is lost");
});

test("a bunch of events reads once more at most, and the last change is in it", async () => {
  put("x-a.json", list("x-a", "Old"));
  const m = model();
  const first = m.readLists(null);
  put("x-a.json", list("x-a", "Newer title"));
  const rest = [m.readLists(null), m.readLists(null), m.readLists(null), m.readLists(null)];
  await Promise.all([first, ...rest]);
  expect(sent.length).toBe(2);
  expect(listsOf(m)[0].tasks[0].title).toBe("Newer title");
});

test("Autopilot is asked only after its file, the settings, the heartbeat or this machine's spaces changed", async () => {
  put(".autopilot.json", { spaces: {} });
  const m = model();
  await m.readAutopilot();
  await m.readAutopilot();
  await m.readAutopilot();
  expect(calls().length).toBe(1);
  expect(m.pilotKnown("sp1")).toEqual({ space: "sp1", on: true });
  put(".autopilot.json", { spaces: { sp1: { on: true } } });
  await m.readAutopilot();
  expect(calls().length).toBe(2);
  put("x-a.json", list("x-a", "A list change is not Autopilot's"));
  await m.readAutopilot();
  expect(calls().length).toBe(2);
  writeFileSync(join(root, "settings.json"), '{"everywhere":{"experiments":["autopilot"],"autopilot":{}}}');
  await m.readAutopilot();
  expect(calls().length).toBe(3);
  mkdirSync(join(root, "heartbeats"));
  writeFileSync(join(root, "heartbeats", "everywhere.md"), "look around");
  await m.readAutopilot();
  expect(calls().length).toBe(4);
  m.docs.set(null, { spaces: [{ id: "sp9", name: "shop-site", folder: "/x/shop" }] });
  await m.readAutopilot();
  expect(calls().length).toBe(5);
  await m.readAutopilot(true);
  expect(calls().length).toBe(6);
});

test("a slow machine's lists don't delay this computer's Autopilot", async () => {
  put(".autopilot.json", { spaces: {} });
  const m = model();
  const call = m.hub.call.bind(m.hub);
  m.hub.call = (method: string, p: any) => method === "machine.list" ? Promise.resolve({ machines: [{ name: "vm", state: "connected" }] })
    : method === "doc.get" ? Promise.resolve({ value: {} })
    : p.on === "vm" ? new Promise(() => {}) : call(method, p);
  void m.refresh();
  for (let i = 0; i < 200 && !calls().length; i++) await Bun.sleep(10);
  expect(calls().length).toBe(1);
});

test("past a hung read the next calls go to the new one, and the hung one's end starts nothing", async () => {
  const gates: (() => void)[] = [];
  const read = oneAtATime(() => new Promise<void>((done) => { gates.push(done); }), 30);
  const hung = read();
  const queued = read();
  await Bun.sleep(50);
  const fresh = read();
  expect(gates.length).toBe(2);
  let after = false;
  const later = read().then(() => { after = true; });
  gates[1]();                       // the fresh read ends: the one queued behind it starts
  await fresh;
  await Bun.sleep(5);
  expect([gates.length, after]).toEqual([3, false]);
  gates[2]();
  await later;
  gates[0]();                       // the hung one, at last
  await Promise.all([hung, queued]);
  expect(gates.length).toBe(3);
});

test("an Autopilot read that failed is tried again, and one long unchanged is read again after a while", async () => {
  writeFileSync(join(root, "broken"), "");
  const m = model();
  await m.readAutopilot();
  const failed = calls().length;
  rmSync(join(root, "broken"));
  await m.readAutopilot();
  expect(calls().length).toBe(failed + 1);
  await m.readAutopilot();
  expect(calls().length).toBe(failed + 1);
  m.pilotReadAt -= 6 * 60_000;
  await m.readAutopilot();
  expect(calls().length).toBe(failed + 2);
});

test("Autopilot is an experiment: off, herdr-task isn't asked and no space has one; on again, it is asked at once", async () => {
  put(".autopilot.json", { spaces: { sp1: { on: true } } });
  const m = model();
  await m.readAutopilot();
  expect(m.pilotKnown("sp1")).toMatchObject({ on: true });
  writeFileSync(join(root, "settings.json"), '{"everywhere":{}}');
  await m.readAutopilot(true);
  expect([calls().length, m.pilotKnown("sp1"), m.pilotOn()]).toEqual([1, null, false]);
  writeFileSync(join(root, "settings.json"), '{"everywhere":{"experiments":["autopilot"]}}');
  await m.readAutopilot();
  expect([calls().length, m.pilotKnown("sp1")?.on]).toEqual([2, true]);
});

test("New task's gone folders: each space's folder is looked at, a machine's first and only one too (SF-284)", async () => {
  const m = model();
  m.soon = () => {};
  m.docs.set(null, { spaces: [{ id: "sp1", name: "Shop", folder: join(root, "renamed"), tabs: [] }] });
  await m.readGone(null);
  expect(m.gone.get(null)).toEqual([`:${join(root, "renamed")}`]);
  m.docs.set(null, { spaces: [{ id: "sp1", name: "Shop", folder: join(root, "renamed"), tabs: [] }, { id: "sp2", name: "Docs", folder: root, tabs: [] }] });
  await m.readGone(null);
  expect(m.gone.get(null)).toEqual([`:${join(root, "renamed")}`]);
});
