// The window's way to its service (lib/local.js, lib/bridge.js; GitHub #635): the port comes from service.json, and
// nothing is sent until the service there answers its id, so another app holding the port gets no token or state.
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeHerdr } from "./fake-herdr";

const HOME = mkdtempSync(join(tmpdir(), "skepr-local-"));
const DATA = join(HOME, ".local", "state", "skepr", "service");
const shared = new Map<string, unknown>([["notify", { on: true }]]);
let calm = false; // Calm look, an option of the window's layout (lib/look.js)
mock.module("herdr", () => fakeHerdr({
  home: () => HOME,
  // the shell lib/dirs.js asks for Skepr's folders: no answer, so the usual ones
  exec: async () => ({ code: 1, stdout: "", stderr: "" }),
  readTextFile: async (p: string) => Bun.file(p).text(),
  layoutOptions: () => ({ calm_look: calm }),
  shared: (k: string) => shared.get(k),
  setShared: (k: string, v: unknown) => shared.set(k, v),
}));
const { localService, serviceFile } = await import("../mods/tabs-tasks/local.js");
const { startBridge } = await import("../mods/tabs-tasks/bridge.js");

const seen: { app: string; path: string; auth: string | null }[] = [];
// Skepr's service on a port of its own choosing, and another app that answers health too
let doc: Record<string, unknown> = {}, posts: [string, unknown][] = [], refuse = false;
const ours = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
  const u = new URL(req.url);
  seen.push({ app: "ours", path: u.pathname, auth: req.headers.get("authorization") });
  if (u.pathname === "/api/health") return Response.json({ ok: true, app: "skepr", id: "id-1", jobs: true });
  if (u.pathname === "/api/state") {
    if (req.method === "GET") return Response.json({ value: doc });
    const b: any = await req.json();
    if (refuse) return new Response("no", { status: 500 });
    posts.push([b.key, b.value]);
    return Response.json({ ok: true });
  }
  return new Response("no", { status: 404 });
} });
const other = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
  const u = new URL(req.url);
  seen.push({ app: "other", path: u.pathname, auth: req.headers.get("authorization") });
  return Response.json(u.pathname === "/api/state" ? { value: {} } : { ok: true, jobs: true });
} });
const cx: any = { sleep: (ms: number) => Bun.sleep(ms),
  timer: { after: (ms: number, f: () => void) => { const t = setTimeout(f, ms); return { cancel: () => clearTimeout(t) }; } } };
const say = (port: number | undefined, id = "id-1") => writeFileSync(join(DATA, "service.json"), JSON.stringify({ port, id }));

beforeAll(() => { mkdirSync(DATA, { recursive: true }); writeFileSync(join(DATA, "token"), "secret-token\n"); });
afterAll(() => { ours.stop(true); other.stop(true); rmSync(HOME, { recursive: true, force: true }); });

describe("lib/local.js", () => {
  test("never started here: no service", async () => {
    expect(await serviceFile()).toBeNull();
    expect(await localService(cx)).toBeNull();
  });
  test("the port service.json names, wherever it is", async () => {
    say(ours.port);
    expect(await localService(cx)).toMatchObject({ base: `http://127.0.0.1:${ours.port}`, health: { jobs: true } });
  });
  test("another app on that port is not the service", async () => {
    say(other.port);
    expect(await localService(cx)).toBeNull();
  });
  test("a service.json left from an older start (another id) is not trusted", async () => {
    say(ours.port, "id-0");
    expect(await localService(cx)).toBeNull();
  });
});

describe("lib/bridge.js", () => {
  // the web writes these into the service's document; the window only sees what the bridge carries
  test("the look switches and Goals are kept in step", async () => {
    const { KEYS } = await import("../mods/tabs-tasks/bridge.js");
    for (const key of ["tasks.filters", "tasks.place", "tasks.goals"]) expect(KEYS).toContain(key);
  });

  test("another app on the port gets neither the token nor the shared state; the service does", async () => {
    say(other.port);
    seen.length = 0;
    let tick: (() => Promise<void>) | null = null;
    // a turn gives nothing to wait for (lib/repeat.js): it is over once no request has been under way for 100 ms
    const real = globalThis.fetch;
    let asked = 0;
    globalThis.fetch = ((...a: Parameters<typeof fetch>) => { asked++; return real(...a).finally(() => { asked--; }); }) as typeof fetch;
    const quiet = async () => { for (let n = 0; n < 5; n = asked ? 0 : n + 1) await Bun.sleep(20); };
    startBridge({ timer: { every: (_ms: number, f: (c: any) => void) => { tick = async () => { f(cx); await quiet(); }; } } } as any);
    await tick!();
    expect(seen.filter((x) => x.app === "other").map((x) => x.path)).toEqual(["/api/health"]);
    expect(seen.some((x) => x.auth)).toBe(false);
    say(ours.port);
    seen.length = 0;
    await tick!();
    expect(seen.filter((x) => x.app === "ours" && x.path === "/api/state").length).toBeGreaterThan(0);
    expect(seen.filter((x) => x.path === "/api/state").every((x) => x.auth === "Bearer secret-token")).toBe(true);
    expect(seen.some((x) => x.app === "other")).toBe(false);

    // Calm look goes to the service once a change, and nothing goes while it was never on (the bridge starts once a
    // process, so this uses the same one)
    const told = async () => { posts = []; await tick!(); return posts.filter(([k]) => k === "look.calm").map(([, v]) => v); };
    expect(await told()).toEqual([]);
    calm = true;
    refuse = true;
    expect(await told()).toEqual([]);
    refuse = false;
    expect(await told()).toEqual([true]);   // tried again until the service took it
    doc = { "look.calm": false };           // another window's word: the two never write over each other in turn
    expect(await told()).toEqual([]);
    calm = false;
    expect(await told()).toEqual([]);       // the document says so already
    calm = true;
    expect(await told()).toEqual([true]);
    calm = false;
    doc = { "look.calm": true };
    expect(await told()).toEqual([false]);
  });
});
