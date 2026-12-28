// The tab bar's background work outlives its view (SF-237): Herdr keeps an unchanged mod's module when it makes the
// view anew, and the old view's timers end with it, so a "started" flag in the module left the new view with nothing
// running (the red number on Tasks then stayed for good). The inbox, the web bridge and the service watch run in
// exactly one view at a time, whichever way the view comes and goes. Time and Herdr are host-tasks.ts's.
import { afterEach, beforeEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { hostTasks, type Answer } from "./host-tasks";
import { SH_PRINT } from "../core/paths.js";

const HOME = "/nonexistent-home", APP = "/nonexistent-app";
const AGENT = { address: "t1", state: "live", status: "working", program: { key: "claude" }, labels: { "herdr.task": "PA-1" }, turn: 1 };
let kept: Record<string, unknown> = {};
let terminals: any[] = [AGENT];
let host = hostTasks();
let calls: string[] = [];
let slow = false; // task reads take a minute
const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
const answer = (api: string, args: any[]): Answer => {
  const text = JSON.stringify(args);
  // held: the program that serves a secret, and the diagrams' folder, never answer
  const held = api !== "exec" ? "" : args[0] === "mkdir" ? "mkdir" : args[1]?.[0] === "serve" ? "serve" : "";
  if (held) { calls.push(held); return { after: 1e12 }; }
  const value = () => {
    if (api === "exec" && args[1]?.[0] === "where") return ok('{"here":true}');
    if (api === "readTextFile") return String(args[0]).endsWith("service.json") ? '{"port":1,"id":"id-1"}' : String(args[0]).endsWith("/token") ? "token" : null;
    if (api === "fetch") return { ok: true, json: async () => (String(args[0]).endsWith("health") ? { id: "id-1", jobs: false } : { value: {} }) };
    if (api !== "exec") return ok();
    if (args[1]?.[1] === SH_PRINT) return ok(JSON.stringify({ home: HOME, config: HOME + "/c", data: HOME + "/d", state: HOME + "/s", on: true }));
    if (args[0] === "python3") return ok("0 0\n[]");
    if (text.includes('"auto","list"')) return ok("[]");
    return ok();
  };
  calls.push(api === "fetch" ? "fetch " + String(args[0]).replace(/^.*\/api\//, "") : api !== "exec" ? api
    : args[0] === "python3" ? "list" : text.includes("touch --") ? "flags" : text.includes("tick") ? "tick" : "exec");
  if (slow && args[0] === "python3") return { after: 60_000, value: value() };
  return api === "watchFolder" ? "never" : { after: 40, value: value() };
};
const pass = (n: string) => (...a: any[]) => (host.herdr as any)[n](...a);
mock.module("herdr", () => fakeHerdr({
  ...Object.fromEntries(["exec", "hc", "readTextFile", "writeTextFile", "watchFolder", "nextCommand", "knownAgents"].map((n) => [n, pass(n)])),
  settings: () => ({}), theme: () => ({}), shared: (k: string) => kept[k], setShared: (k: string, v: unknown) => { kept[k] = v; },
  agents: () => [], terminals: () => terminals, spaces: () => [], machines: () => [], panes: () => [], props: () => undefined,
  focused: () => ({}), layout: () => ({}), home: () => HOME, appHome: () => APP,
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());

// The module as Herdr has it: kept while the mod's code is the same, fresh after an edit.
const fresh = () => { for (const k of Object.keys(require.cache)) if (/\/(mods|lib)\//.test(k)) delete require.cache[k]; };
const realFetch = globalThis.fetch;
beforeEach(() => {
  host.end();
  fresh();
  kept = {}; calls = []; slow = false; terminals = [AGENT];
  host = hostTasks({ answer, limit: 1e6 });
  globalThis.fetch = ((url: string) => host.call("fetch")(url)) as any;
});
afterEach(() => { host.end(); globalThis.fetch = realFetch; });

// What each engine does, counted over ten minutes.
const ENGINES: [string, () => Promise<(cx: any) => void>, string[]][] = [
  ["the inbox (lib/inbox.js)", async () => (await import("../mods/tabs-tasks/inbox.js")).startInbox, ["list", "flags"]],
  ["the web bridge (lib/bridge.js)", async () => (await import("../mods/tabs-tasks/bridge.js")).startBridge, ["fetch state"]],
  ["the service watch (lib/service.js)", async () => (await import("../mods/tabs-tasks/service.js")).watchService, ["fetch health"]],
];
const view = (start: (cx: any) => void) => host.open({ init: (_g: unknown, cx: any) => start(cx) });
async function rate(what: string[]) {
  await host.advance(30_000); // the change settles
  calls = [];
  await host.advance(600_000);
  return what.map((w) => calls.filter((c) => c === w).length);
}
const close = (a: number[], b: number[]) => a.forEach((n, i) => { expect(n).toBeGreaterThan(b[i]! * 0.9); expect(n).toBeLessThan(b[i]! * 1.1); });

for (const [name, load, what] of ENGINES) describe(name, () => {
  const one = async () => {
    const v = view(await load());
    const n = await rate(what);
    for (const x of n) expect(x).toBeGreaterThan(20);
    return { v, n };
  };
  test("the view closed and made anew, the module kept: it runs again, once", async () => {
    const { v, n } = await one();
    host.close(v);
    view(await load());
    close(await rate(what), n);
  });
  test("the mod loaded anew: it runs again, once", async () => {
    const { v, n } = await one();
    fresh();
    view(await load()); // Herdr makes the new one, then lets the old one go
    host.close(v);
    close(await rate(what), n);
  });
  test("two views at once do it once, and either can go", async () => {
    const { v, n } = await one();
    const second = view(await load());
    close(await rate(what), n);
    host.close(v);
    close(await rate(what), n);
    host.close(second);
    view(await load());
    close(await rate(what), n);
  });
});

test("a view closed while a task read is under way: the next one reads within two minutes", async () => {
  slow = true;
  const { startInbox } = await import("../mods/tabs-tasks/inbox.js");
  const v = view(startInbox);
  await host.advance(5000);
  host.close(v);
  slow = false;
  view(startInbox);
  calls = [];
  await host.advance(120_000);
  expect(calls.filter((c) => c === "list").length).toBeGreaterThan(0);
});

// A question a closed view asked never ends: it is asked again after its limit, not before.
describe("asked again after a limit", () => {
  const later = (ms: number) => setSystemTime(new Date(Date.now() + ms));

  // The chat's own loop (mods/chat main.js needDiagrams): it waits, and nothing else calls settle().
  test("a chat waiting on a closed chat's diagram run draws again", async () => {
    const D: any = await import("../mods/chat/diagrams.js");
    const { within } = await import("../mods/chat/repeat.js");
    const runs = () => calls.filter((c) => c === "mkdir").length;
    D.want(["graph TD; a-->c"], "dark|#000000");
    void D.settle(); // the closed chat's: never ends
    view((cx) => cx.spawn(async (cx: any) => { while (await within(cx, 5000, D.settle(), true)) {} }));
    await host.advance(320_000);
    expect(runs()).toBe(1);
    await host.advance(20_000);
    expect(runs()).toBe(2);
  });

  test("another machine's wait for a secret (lib/secrets.js)", async () => {
    const { serveRemote } = await import("../mods/tabs-tasks/secrets.js");
    const t = [{ address: "vm-demo/t9", labels: { "herdr.secret.want": "w1" } }];
    const served = () => calls.filter((c) => c === "serve").length;
    serveRemote(t); // asks which machine keeps them
    await host.advance(100);
    serveRemote(t);
    expect(served()).toBe(1);
    later(30_000);
    serveRemote(t);
    expect(served()).toBe(1);
    later(40_000);
    serveRemote(t);
    expect(served()).toBe(2);
  });

  test("the chat's diagrams (mods/chat/diagrams.js)", async () => {
    const D: any = await import("../mods/chat/diagrams.js");
    const runs = () => calls.filter((c) => c === "mkdir").length;
    D.want(["graph TD; a-->b"], "dark|#000000");
    void D.settle();
    expect(runs()).toBe(1);
    later(300_000); // a whole batch may still be drawing
    void D.settle();
    expect(runs()).toBe(1);
    later(60_000);
    void D.settle();
    expect(runs()).toBe(2);
  });
});

test("tick.js: a view closed in the two seconds before its tick doesn't stop ticks on change (mods/tabs-tasks)", async () => {
  const { tickOnChange } = await import("../mods/tabs-tasks/tick.js");
  // a view that draws once: what it starts is its own, and goes when it closes
  const draws = (status: string) => { terminals = [{ ...AGENT, status }]; return view(tickOnChange); };
  draws("working");
  const a = draws("idle");
  host.close(a);
  await host.advance(10_000);
  calls = [];
  draws("done");
  await host.advance(3000);
  expect(calls.filter((c) => c === "tick").length).toBeGreaterThan(0);
});
