// SF-174: the window ends a service that hangs (lib/service.js), only Skepr's own, never in a loop, and never one that is
// only slow on an overloaded machine. The hung service here is a real process, looked at and ended by the real scripts.
import { afterAll, describe, expect, mock, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { patience, testLimit } from "../test/limit";
import { fakeHerdr } from "./fake-herdr";

const HOME = mkdtempSync(join(tmpdir(), "skepr-hung-"));
const DATA = join(HOME, ".local", "state", "skepr", "service");
const MAIN = join(HOME, ".local", "share", "skepr", "service", "main.ts");
const HANG = join(HOME, "hang");
let cpu: string[] = []; // CPU times the look reports instead of the real ones, one a look
let load = "0.1"; // what the look says the load is (this machine's real one is not the test's business)
const exec = async (cmd: string, args: string[]) => {
  // lib/dirs.js asks for Skepr's folders: no answer, so the usual ones under HOME. The start by systemd or launchd is
  // cut out of every script: it would start the real service of this computer.
  if (args[1].includes("SKEPR_HOME")) return { code: 1, stdout: "", stderr: "" };
  const script = args[1].replace(/systemctl --user start skepr\.service[^\n]*true/g, "true");
  const p = Bun.spawnSync([cmd, "-c", script, ...args.slice(2)]);
  let stdout = p.stdout.toString();
  if (stdout.split("\n").length > 4) stdout = stdout.split("\n").map((l, i) => (i === 1 && cpu.length ? cpu.shift()! : i === 3 ? load : i === 4 ? "8" : l)).join("\n");
  return { code: p.exitCode, stdout, stderr: p.stderr.toString() };
};
mock.module("herdr", () => fakeHerdr({ home: () => HOME, exec, readTextFile: async (p: string) => Bun.file(p).text() }));
const { check, hangs } = await import("../mods/tabs-tasks/service.js");

mkdirSync(DATA, { recursive: true });
mkdirSync(join(MAIN, ".."), { recursive: true });
// answers health until the file is there, then its one thread hangs: blocked (asleep) or in a loop (spinning)
writeFileSync(MAIN, `
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const s = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch() {
  if (existsSync("${HANG}")) {
    if (readFileSync("${HANG}", "utf8") === "spin") for (;;) {}
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  }
  return Response.json({ ok: true, id: "id-1", jobs: true });
} });
writeFileSync("${DATA}/service.json", JSON.stringify({ port: s.port, id: "id-1", pid: process.pid }));
`);
const cx: any = { sleep: (ms: number) => Bun.sleep((ms / 10) * patience),
  timer: { after: (ms: number, f: () => void) => { const t = setTimeout(f, (ms / 10) * patience); return { cancel: () => clearTimeout(t) }; } } };
const procs: ReturnType<typeof Bun.spawn>[] = [];
afterAll(() => { for (const p of procs) p.kill(9); rmSync(HOME, { recursive: true, force: true }); });

async function start(path = MAIN) {
  rmSync(HANG, { force: true });
  rmSync(join(DATA, "service.json"), { force: true });
  const p = Bun.spawn([process.execPath, path], { stdout: "ignore", stderr: "ignore" });
  procs.push(p);
  while (!existsSync(join(DATA, "service.json"))) await Bun.sleep(20);
  return p;
}
const gone = (p: ReturnType<typeof Bun.spawn>) => Promise.race([p.exited.then(() => true), Bun.sleep(300).then(() => false)]);
const fresh = () => { rmSync(join(DATA, "hung-restarts"), { force: true }); };
const looks = async (n: number) => { for (let i = 0; i < n; i++) await check(cx); };

describe("hangs or only slow", () => {
  const at = { misses: 3, state: "S", still: 2, load: 1, cores: 8 };
  test("never before the third miss", () => expect(hangs({ ...at, misses: 2 })).toBe(false));
  test("a machine with time to spare: three misses are enough", () => expect(hangs({ ...at, state: "R", still: 0 })).toBe(true));
  test("overloaded: one that waits its turn or got CPU is only slow", () => {
    const busy = { ...at, load: 100 };
    for (const more of [{ state: "R" }, { still: 1 }, { state: "D" }, { state: "U" }]) expect(hangs({ ...busy, ...more })).toBe(false);
  });
  test("overloaded: one asleep or stopped that used no CPU for three looks hangs", () => {
    for (const state of ["S", "T", "I"]) expect(hangs({ ...at, load: 100, state })).toBe(true);
  });
});

describe("a real hung service", () => {
  test("is ended after the third miss, not before", async () => {
    fresh(); load = "0.1";
    const p = await start();
    await looks(1);
    writeFileSync(HANG, "block");
    await looks(2);
    expect(await gone(p)).toBe(false);
    await looks(1);
    expect(await gone(p)).toBe(true);
    expect(readFileSync(join(DATA, "service.log"), "utf8")).toContain("did not answer");
  }, testLimit(60_000));

  test("is not ended twice in a row (no loop)", async () => {
    load = "0.1";
    const p = await start();
    writeFileSync(HANG, "block");
    await looks(4);
    expect(await gone(p)).toBe(false);
    p.kill(9);
  }, testLimit(60_000));

  test("that is busy on an overloaded machine is left alone; blocked, it is ended", async () => {
    fresh(); load = "100";
    const p = await start();
    writeFileSync(HANG, "spin");
    await looks(4);
    expect(await gone(p)).toBe(false);
    p.kill(9);
    await p.exited;
    const q = await start();
    writeFileSync(HANG, "block");
    await check(cx);
    await Bun.sleep(500); // the request is in: its thread sleeps now
    await looks(3);
    expect(await gone(q)).toBe(true);
  }, testLimit(90_000));

  test("overloaded: CPU used after the first miss doesn't keep it alive for ever", async () => {
    fresh(); load = "100"; cpu = ["1", "2", "2", "2"];
    const p = await start();
    writeFileSync(HANG, "block");
    await check(cx);
    await Bun.sleep(500);
    await looks(2);
    expect(await gone(p)).toBe(false); // it has been still for one look only
    await looks(1);
    expect(await gone(p)).toBe(true);
    cpu = [];
  }, testLimit(60_000));

  test("another program under that pid is never touched", async () => {
    fresh(); load = "0.1";
    const other = join(HOME, "other.ts");
    writeFileSync(other, readFileSync(MAIN, "utf8"));
    const p = await start(other);
    writeFileSync(HANG, "block");
    await looks(4);
    expect(await gone(p)).toBe(false);
    p.kill(9);
  }, testLimit(60_000));
});
