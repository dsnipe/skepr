// Herdr's window out of host tasks (SF-234, lib/host-full.js): a view that can't start says so in plain words, one
// notice stands for the whole window however many calls are refused, and nothing on that way starts a host task.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";
import { hostTasks } from "./host-tasks";

const RAW = "cx.spawn exceeded the per-runtime outstanding host task limit of 1024";
const TITLE = "Herdr's window needs a restart", BODY = "It has run out of room for background work. Your agents keep running.";
const WORDS = TITLE + ". " + BODY;
const theme = new Proxy({}, { get: () => "#222328" }) as any;
const TOASTS_LAYOUT = { floating: [{ content: { mod: "toasts" } }] };

let kept: Record<string, any> = {}, sets: string[] = [], notes: any[] = [], ran: string[] = [], layoutNow: any = TOASTS_LAYOUT;
let host = hostTasks({ limit: 0 }), given: any = {};
mock.module("herdr", () => fakeHerdr({
  ...Object.fromEntries(["exec", "hc", "readTextFile", "writeTextFile", "watchFolder", "nextCommand", "knownAgents"].map((n) => [n, (...a: any[]) => (host.herdr as any)[n](...a)])),
  settings: () => ({ zoom: 1, dark: true }), theme: () => theme, shared: (k: string) => kept[k], setShared: (k: string, v: unknown) => { sets.push(k); kept[k] = v; },
  layout: () => layoutNow, notify: (n: unknown) => { notes.push(n); return "n1"; }, run: (name: string) => { ran.push(name); },
  props: () => given, panes: () => [], keys: () => [], layouts: () => [], commands: () => [], machines: () => [], focused: () => null, updates: () => ({}), home: () => "/nonexistent-home", appHome: () => "/nonexistent-app", spaces: () => [], agents: () => [], terminals: () => [],
  window: () => ({ platform: "macos", active: true, visible: true }), placement: () => null,
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
(globalThis as any).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const text = (e: any): string => (typeof e === "string" ? e : (e?.kids ?? []).map(text).join(" "));
const load = async (path: string) => import("../mods/" + path);
const quiet = async (f: () => unknown) => {
  const error = console.error, said: string[] = [];
  console.error = (...a: unknown[]) => { said.push(a.join(" ")); };
  try { await f(); } finally { console.error = error; }
  return said;
};

beforeEach(() => {
  for (const k of Object.keys(require.cache)) if (/\/(mods|lib)\//.test(k)) delete require.cache[k];
  kept = {}; sets = []; notes = []; ran = []; layoutNow = TOASTS_LAYOUT; given = {}; built.length = 0;
  host = hostTasks({ limit: 0 });
});
afterEach(() => host.end());

describe("a view that can't start", () => {
  test("the Accept card says it in plain words instead of failing", async () => {
    given = { ref: "PA-1", folder: "/x" };
    const { default: Card } = await load("accept-card/main.js");
    let view: any;
    await quiet(() => { view = host.open(new Card()); });
    expect(view.errors).toEqual([]);
    const drawn = view.view.render(view.cx);
    expect(text(drawn)).toContain(TITLE);
    expect(text(drawn)).toContain(BODY);
    expect(kept["host.full"]).toBeTruthy();
  });

  test("another error still stops the view, as before", async () => {
    const { guardStart } = await load("accept-card/host-full-view.js");
    class Broken { init() { throw new TypeError("nothing to read"); } render() { return "drawn"; } }
    guardStart(Broken);
    expect(() => new Broken().init()).toThrow("nothing to read");
    expect(kept["host.full"]).toBeUndefined();
  });
});

// every mod that draws something, opened in a window with no room left at all
const MODS = readdirSync(join(import.meta.dir, "..", "mods")).filter((m) => existsSync(join(import.meta.dir, "..", "mods", m, "main.js")));

describe("opened in a full window, no mod fails to start", () => {
  for (const m of MODS) test(m, async () => {
    given = m === "accept-card" ? { ref: "PA-1", folder: "/x" } : {};
    let view: any;
    await quiet(async () => {
      const { default: View } = await load(m + "/main.js");
      view = host.open(new View());
    });
    expect(view.errors).toEqual([]);
  });
});

describe("one notice for the whole window", () => {
  test("many refusals in several mods raise it once, with no toast and no notify beside it", async () => {
    const a = await load("tasks/host-full.js"), b = await load("chat/host-full.js"), ui = await load("chat/ui.js");
    const said = await quiet(() => {
      for (let i = 0; i < 20; i++) { a.hostFull(new RangeError(RAW)); b.hostFull(RAW); ui.toast({ title: "Autopilot didn't wake", body: ui.plainError(new Error(RAW)), level: "error" }); }
    });
    expect(sets).toEqual(["host.full"]);
    expect(notes).toEqual([]);
    expect(said.filter((s) => s.includes(RAW)).length).toBeLessThanOrEqual(3); // the raw words, once per copy of the module
  });

  test("any number is recognised, other errors are shown as before", async () => {
    const a = await load("tasks/host-full.js"), ui = await load("tasks/ui.js");
    expect(a.isHostFull("x exceeded the per-runtime outstanding host task limit of 4096")).toBe(true);
    for (const other of ["herdr-task: no such task", "hc took longer than 30 s and was stopped", "too many connections: limit of 1024"]) {
      expect(a.isHostFull(other)).toBe(false);
      expect(a.errorText(new Error(other))).toBe(other);
    }
    expect(ui.plainError(new Error("herdr-task: no such task"))).toBe("No such task.");
    await quiet(() => expect(ui.plainError(new Error(RAW))).toBe(WORDS));
    ui.toast({ title: "It didn't switch", body: "No such task." });
    expect(kept.toasts.map((t: any) => t.body)).toEqual(["No such task."]);
  });

  test("closed by the person, it stays closed; a failed action then says it in a toast", async () => {
    const ui = await load("tasks/ui.js");
    kept["host.full"] = { at: 1, closed: true };
    await quiet(() => ui.toast({ title: "It didn't switch", body: RAW }));
    expect(kept["host.full"]).toEqual({ at: 1, closed: true });
    expect(kept.toasts.map((t: any) => t.body)).toEqual([WORDS]);
  });

  test("a layout without the toasts mod gets one notification", async () => {
    layoutNow = {};
    const a = await load("tasks/host-full.js");
    await quiet(() => { for (let i = 0; i < 20; i++) a.hostFull(RAW); });
    expect(notes).toEqual([{ title: TITLE, body: BODY, level: "error" }]);
  });

  test("the way it is said starts no host task", async () => {
    const a = await load("tasks/host-full.js");
    await quiet(() => { a.hostFull(RAW); a.errorText(RAW); });
    expect(host.refused).toEqual([]);
    expect(host.held()).toBe(0);
  });

  test("background work that is refused raises it", async () => {
    const { go } = await load("tasks/repeat.js");
    const view = host.open({ init() {} });
    await quiet(() => expect(() => go(view.cx, () => {})).toThrow("outstanding host task limit"));
    expect(kept["host.full"]).toBeTruthy();
  });
});

describe("out of memory", () => {
  const MEMORY = "It has run out of memory. Your agents keep running.";
  beforeEach(() => { delete (globalThis as any).skeprSpare; });
  const oom = () => Object.assign(new Error("out of memory"), { name: "InternalError" });

  test("a drawing that fails says it in plain words, also when the engine had no room for the error", async () => {
    const { guardStart } = await load("accept-card/host-full-view.js");
    for (const thrown of [oom(), null]) {
      kept = {};
      class Heavy { render() { throw thrown; } }
      guardStart(Heavy);
      let el: any;
      await quiet(() => { el = new Heavy().render(); });
      expect(text(el)).toContain(MEMORY);
      expect(kept["host.full"].memory).toBe(true);
    }
  });

  test("a little memory is kept back for saying it, and let go first", async () => {
    const a = await load("tasks/host-full.js");
    expect((globalThis as any).skeprSpare.byteLength).toBe(256 * 1024);
    await quiet(() => a.hostFull(oom()));
    expect((globalThis as any).skeprSpare).toBeNull();
    delete (globalThis as any).skeprSpare;
  });

  test("a start that fails is still Herdr's to see: it then gives the mods a new engine", async () => {
    const { guardStart } = await load("accept-card/host-full-view.js");
    class Heavy { init() { throw oom(); } render() { return "drawn"; } }
    guardStart(Heavy);
    await quiet(() => expect(() => new Heavy().init()).toThrow("out of memory"));
    expect(kept["host.full"].memory).toBe(true);
  });

  test("a failed action says it; a command's own words about memory stay as they are", async () => {
    const ui = await load("tasks/ui.js"), a = await load("tasks/host-full.js");
    await quiet(() => {
      expect(ui.plainError(oom())).toBe(TITLE + ". " + MEMORY);
      expect(a.errorText("InternalError: out of memory")).toBe(TITLE + ". " + MEMORY);
    });
    expect(ui.toast({ title: "It didn't switch", body: TITLE + ". " + MEMORY })).toBe(""); // the card says it
    expect(a.isOutOfMemory("fatal: Out of memory, malloc failed (tried to allocate 12 bytes)")).toBe(false);
  });

  test("when there is no room to say it either, the first error stays the one that counts", async () => {
    const a = await load("tasks/host-full.js");
    Object.defineProperty(kept, "host.full", { get() { throw oom(); }, configurable: true });
    await quiet(() => expect(a.hostFull(oom())).toBe(true));
  });
});

describe("the card", () => {
  const drawn = async () => {
    const { default: Toasts } = await load("toasts/main.js");
    host = hostTasks();
    const view = host.open(new Toasts());
    kept["host.full"] = { at: Date.now() };
    built.length = 0;
    return { view, el: view.view.render(view.cx) };
  };

  test("shows the words, restarts Herdr on its button, and closes on the X", async () => {
    const { el } = await drawn();
    expect(text(el)).toContain(TITLE);
    expect(text(el)).toContain(BODY);
    expect(text(el)).toContain("Copy anything you typed");
    handler(byId("toast-host-full-restart")!, "on_click")!({}, {});
    expect(ran).toEqual(["app.restart"]);
    handler(byId("toast-host-full-x")!, "on_click")!({}, { notify() {} });
    expect(kept["host.full"].closed).toBe(true);
  });

  test("the update's card is gone from the first drawing after the restart it asked for", async () => {
    const { default: Toasts } = await load("toasts/main.js");
    host = hostTasks();
    const drawnWith = (at: number, closed = false) => { kept["restart.advice"] = { at, ...(closed ? { closed } : {}) }; const v = host.open(new Toasts()); return text(v.view.render(v.cx)); };
    const started = (globalThis as any).skeprStarted;
    expect(drawnWith(started - 1)).toBe("");
    expect(kept["restart.advice"]).toBeNull();
    expect(drawnWith(started + 1)).toContain("Skepr was updated"); // only this mod loaded anew: still true
    expect(drawnWith(started + 1, true)).toBe("");
  });

  test("says memory when it was memory", async () => {
    const { view } = await drawn();
    kept["host.full"] = { at: Date.now(), memory: true };
    expect(text(view.view.render(view.cx))).toContain("It has run out of memory.");
  });

  test("after an update it advises a restart, calmly, and gives way to a full window's", async () => {
    const { view } = await drawn();
    kept["restart.advice"] = { at: 5 };
    expect(text(view.view.render(view.cx))).not.toContain("Skepr was updated");
    kept["host.full"] = null;
    built.length = 0;
    const el = view.view.render(view.cx);
    expect(text(el)).toContain("Restart Herdr when it suits you");
    expect(text(el)).toContain("Your agents keep running.");
    handler(byId("toast-restart-restart")!, "on_click")!({}, {});
    expect(ran).toEqual(["app.restart"]);
    handler(byId("toast-restart-x")!, "on_click")!({}, { notify() {} });
    expect(kept["restart.advice"]).toEqual({ at: 5, closed: true });
    expect(text(view.view.render(view.cx))).toBe("");
  });

  test("is gone when the window starts again", async () => {
    kept["host.full"] = { at: 1 };
    const { default: Toasts } = await load("toasts/main.js");
    host = hostTasks();
    host.open(new Toasts());
    expect(kept["host.full"]).toBeNull();
  });
});
