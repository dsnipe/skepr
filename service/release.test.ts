// SF-305: a new release is out. The service asks bin/skepr, never decides itself; the window's card (mods/toasts) draws
// what the two files say, as text, and its buttons run `skepr release`. The question, the daily limit and the update
// itself are test/test_release_card.py's.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, fakeGpuiBase, fakeGpuiKit, handler } from "./fake-gpui";
import { hostTasks } from "./host-tasks";
import { firstDelay, FIRST_MIN_MS, FIRST_SPREAD_MS, Releases } from "./release.ts";

const theme = new Proxy({}, { get: () => "#222328" }) as any;
let kept: Record<string, any> = {}, files: Record<string, unknown> = {}, ran: string[][] = [], commands: string[] = [], copied: string[] = [], others: any[] = [], fail = "";
let host = hostTasks({ limit: 0 });
mock.module("herdr", () => fakeHerdr({
  home: () => "/h", appHome: () => "/h/.config/herdr-app", theme: () => theme, settings: () => ({ zoom: 1, dark: true }),
  shared: (k: string) => kept[k], setShared: (k: string, v: unknown) => { kept[k] = v; }, machines: () => others, placement: () => null,
  run: (name: string) => { commands.push(name); },
  readTextFile: async (path: string) => { const end = Object.keys(files).find((k) => path.endsWith(k)); return end ? JSON.stringify(files[end]) : null; },
  exec: async (cmd: string, args: string[] = []) => {
    if (!cmd.endsWith("/bin/skepr")) return { code: 1, stdout: "", stderr: "" };
    ran.push(args);
    if (fail) return { code: 1, stdout: "", stderr: `skepr: ${fail}\n` };
    if (args[1] === "later") files["skepr/settings.json"] = { everywhere: { updates: { later: args[2] } } };
    return { code: 0, stdout: "", stderr: "" };
  },
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());

const text = (e: any): string => (typeof e === "string" ? e : (e?.kids ?? []).map(text).join(" "));
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };
// the clock host-tasks.ts starts each window at
const NOW = Date.UTC(2026, 0, 5, 22);
const release = { current: "0.1.0", newer: { version: "0.1.1", notes: ["• A fix", "<img src=x> [run](javascript:alert(1))"] } };

async function toasts() {
  const { default: Toasts } = await import("../mods/toasts/main.js" as string);
  host = hostTasks();
  const view = host.open(new Toasts());
  await settle();
  const draw = () => { built.length = 0; return view.view.render(view.cx); };
  const press = async (id: string) => {
    draw();
    handler(byId(id)!, "on_click")!({}, { notify() {}, stop_propagation() {}, write_to_clipboard: (t: string) => copied.push(t), spawn: view.cx.spawn });
    await settle();
    return text(draw());
  };
  return { view, draw, press };
}

beforeEach(() => {
  kept = {}; files = { "skepr/release.json": release }; ran = []; commands = []; copied = []; others = []; fail = "";
});

describe("the window's card", () => {
  test("says the release and what is new as words, with Update and Later", async () => {
    const t = await toasts();
    const words = text(t.draw());
    expect(words).toContain("Skepr 0.1.1 is out");
    expect(words).toContain("• A fix");
    // text from the network is only ever a text child: no link and no press but the card's two buttons
    expect(words).toContain("javascript:alert(1)");
    expect(built.filter((e) => handler(e, "on_click")).length).toBe(2);
    expect(words).not.toContain("other machines");
    host.end();
  });

  test("says so for other machines only where there are some", async () => {
    others = [{ name: "vm-demo" }];
    expect(text((await toasts()).draw())).toContain("Your other machines");
    host.end();
  });

  test("none with the switch off", async () => {
    files["skepr/settings.json"] = { everywhere: { updates: { notify: false } } };
    expect(text((await toasts()).draw())).toBe("");
    host.end();
  });

  test("Update runs skepr's own update; Later hides that version", async () => {
    const t = await toasts();
    await t.press("release-update");
    expect(ran).toEqual([["release", "update"]]);
    expect(await t.press("release-later")).toBe("");
    expect(ran[1]).toEqual(["release", "later", "0.1.1"]);
    host.end();
  });

  test("a press that fails says why in the card", async () => {
    fail = "no newer release is known";
    const t = await toasts();
    expect(await t.press("release-update")).toContain("no newer release is known");
    host.end();
  });

  test("under way: progress and no button; failed: the command to copy; done: a restart when mods changed", async () => {
    files["skepr/update.json"] = { state: "running", version: "0.1.1", beat: NOW, step: "files: 3 written" };
    let t = await toasts();
    expect(text(t.draw())).toContain("Updating to 0.1.1");
    expect(text(t.draw())).toContain("files: 3 written");
    expect(built.filter((e) => handler(e, "on_click")).length).toBe(0);
    host.end();
    files["skepr/update.json"] = { state: "failed", version: "0.1.1", why: "no network" };
    kept = {};
    t = await toasts();
    expect(text(t.draw())).toContain("didn't install");
    await t.press("release-copy");
    expect(copied).toEqual(["skepr update"]);
    host.end();
    files["skepr/update.json"] = { state: "done", version: "0.1.1", at: NOW };
    files["skepr/release.json"] = { current: "0.1.1", newer: null };
    files["data/skepr/restart.json"] = { at: Date.now() + 60_000_000_000 };
    kept = {};
    t = await toasts();
    const { readAdvice } = await import("../mods/toasts/restart-advice.js" as string);
    await readAdvice();
    expect(text(t.draw())).toContain("Updated to 0.1.1");
    expect(text(t.draw())).not.toContain("Restart Herdr when it suits you");
    await t.press("release-restart");
    expect(commands).toEqual(["app.restart"]);
    host.end();
  });

  test("drawn well within Herdr's time for a drawing", async () => {
    files["skepr/release.json"] = { current: "0.1.0", newer: { version: "0.1.1", notes: Array(9).fill("x".repeat(200)) } };
    const t = await toasts();
    const from = performance.now();
    for (let i = 0; i < 100; i++) t.draw();
    expect((performance.now() - from) / 100).toBeLessThan(50);
    host.end();
  });
});

describe("the service", () => {
  const home = () => mkdtempSync(join(tmpdir(), "shep-release-"));
  const put = (root: string, rel: string, value: unknown) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), JSON.stringify(value)); };

  test("asks some minutes after its start, each machine at its own moment", () => {
    expect(firstDelay(0)).toBe(FIRST_MIN_MS);
    expect(firstDelay(0.999999)).toBeLessThan(FIRST_MIN_MS + FIRST_SPREAD_MS);
    expect(firstDelay(0.5)).not.toBe(firstDelay(0.6));
  });

  test("Settings' rows and the pages' card come from the two files", () => {
    const at = home();
    put(at, ".local/share/skepr/release.json", release);
    const r = new Releases(() => "skepr", "0.0.0", at);
    expect(r.info(false).version).toBe("0.1.0");
    expect(r.info(false).card?.title).toBe("Skepr 0.1.1 is out");
    expect(r.rows()).toMatchObject([{ key: "updates.update", button: "Update", hint: "0.1.0. Skepr 0.1.1 is out." }, { key: "updates.notify", value: "on" }]);
  });

  test("runs skepr release and gives its refusal back", async () => {
    const at = home(), cli = join(at, "skepr");
    writeFileSync(cli, `#!/bin/sh\necho "$@" >> "${at}/asked"\n[ "$2" = update ] && { echo "skepr: no newer release is known" >&2; exit 1; }\nexit 0\n`);
    chmodSync(cli, 0o755);
    const r = new Releases(() => cli, "0.1.0", at);
    expect(await r.run(["close"])).toBeNull();
    expect(await r.run(["update"])).toBe("no newer release is known");
    expect(readFileSync(join(at, "asked"), "utf8")).toBe("release close\nrelease update\n");
  });
});

describe("Settings on the web", () => {
  test("the switch and Later are Everywhere's, and leave the rest alone", async () => {
    const at = join(mkdtempSync(join(tmpdir(), "shep-release-settings-")), "settings.json");
    writeFileSync(at, JSON.stringify({ version: 1, everywhere: { agents: { reactions: false } } }));
    const was = process.env.HERDR_TASK_SETTINGS;
    process.env.HERDR_TASK_SETTINGS = at;
    try {
      const { Settings } = await import("./settings.ts");
      const s = new Settings();
      s.set("updates.notify", "off");
      s.set("updates.later", "0.1.1");
      expect(JSON.parse(readFileSync(at, "utf8")).everywhere).toEqual({ agents: { reactions: false }, updates: { notify: false, later: "0.1.1" } });
      s.set("updates.notify", "on");
      expect(JSON.parse(readFileSync(at, "utf8")).everywhere.updates).toEqual({ later: "0.1.1" });
    } finally { process.env.HERDR_TASK_SETTINGS = was; }
  });
});
