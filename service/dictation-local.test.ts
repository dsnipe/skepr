// Dictation on this computer in the window (docs/dictation.md): the recorder with every way out watched, the mic's card
// (asks before a download, then records), a recording that fails kept to be tried again, and ElevenLabs left as it was.
// Stand-ins for herdr, the recorder's mic and `skepr dictation`; synthetic audio only (silence).
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeHerdr } from "./fake-herdr.ts";
import { fakeGpuiBase, fakeGpuiKit, built, byId, handler } from "./fake-gpui.ts";

const ROOT = join(import.meta.dir, "..");
let settings: any = {}, execs: string[][] = [], answers: any = {}, platform = "macos", downloaded: string | null = "{}";
mock.module("herdr", () => fakeHerdr({
  home: () => "/h", appHome: () => "/app", window: () => ({ platform }), theme: () => ({}),
  readTextFile: async (path: string) => (path.endsWith("settings.json") ? JSON.stringify(settings)
    : path.endsWith("installed.json") ? downloaded
    : path.endsWith("progress.json") ? answers.progress?.() ?? null : null),
  writeTextFile: async (path: string, text: string) => { if (path.endsWith("settings.json")) settings = JSON.parse(text); },
  exec: async (cmd: string, args: string[]) => {
    const script = args[1] ?? "";
    execs.push([cmd, ...args]);
    const out = (stdout: unknown) => ({ code: 0, stdout: typeof stdout === "string" ? stdout : JSON.stringify(stdout), stderr: "" });
    if (args.includes("status")) return out(answers.status(args));
    if (script.includes("dictation recognise")) return out(answers.recognise());
    if (script.includes('bun "$1" "$2"')) return out({ text: "from ElevenLabs" });
    return out("");
  },
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());

const { Dictation } = await import("../mods/chat/dictate.js");
const { DictationFlow } = await import("../mods/chat/dictate-flow.js");

const STATUS = (kind: "ready" | "download" | "unavailable") => () => ({ folder: "/h/data/dictation", on_disk: 0,
  ready: kind === "ready", download: kind === "download" ? 39_000_000 : 0,
  files: [{ name: "skepr-asr", state: kind === "unavailable" ? "unpublished" : kind === "ready" ? "ok" : "missing", bytes: 1 }] });
const ran = (what: string) => execs.filter((e) => e.join(" ").includes(what)).length;
const recordedWith = () => execs.filter((e) => e[2]?.includes('bun "$3"')).map((e) => e.at(-1));
const removed = (file: string) => execs.some((e) => e[0] === "rm" && e.includes(file));
const cx = () => {
  const jobs: Promise<unknown>[] = [];
  const c: any = { notify() {}, stop_propagation() {}, sleep: () => Promise.resolve(), spawn(f: (c: any) => unknown) { jobs.push(Promise.resolve(f(c))); } };
  return { c, done: async () => { for (let i = 0; i < 20; i++) await Promise.all(jobs); } };
};
// the chat's part: record() starts a recording as main.js does
const chat = (key = "t1") => {
  const view: any = { dict: new Dictation(key), inserted: [] as string[],
    record: async (_cx: any, langs: string[] | null) => { await view.dict.start(langs); },
    insert: (t: string) => view.inserted.push(t), openSettings: () => {} };
  view.flow = new DictationFlow(view);
  return view;
};
const press = (view: any, id: string, c: any) => {
  built.length = 0;
  view.flow.draw({});
  handler(byId(id)!, "on_click")!({ stop_propagation() {} }, c);
};

beforeEach(() => {
  execs = [];
  platform = "macos";
  downloaded = "{}";
  settings = { everywhere: { dictation: { engine: "local", langs: ["en", "ru"] } } };
  answers = { status: STATUS("ready"), recognise: () => ({ text: "Merge the pull request.", lang: "en", ms: 200 }), progress: null };
});

describe("dictation on this computer", () => {
  test("records without ElevenLabs and writes it down with skepr", async () => {
    const view = chat(), t = cx();
    await view.flow.mic(t.c);
    expect(view.dict.state).toBe("recording");
    expect(recordedWith()).toEqual(["local"]);
    expect(await view.dict.stop()).toBe("Merge the pull request.");
    expect(ran("dictation recognise")).toBe(1);
    expect(ran("transcribe.ts")).toBe(0);
    expect(execs.some((e) => e.includes("en,ru"))).toBe(true);
  });

  test("asks before it downloads, then records once it is there", async () => {
    answers.status = STATUS("download");
    const view = chat(), t = cx();
    await view.flow.mic(t.c);
    expect(view.flow.card).toMatchObject({ kind: "ask", bytes: 39_000_000 });
    expect(view.dict.state).toBe("idle");
    expect(ran("dictation download")).toBe(0);
    answers.progress = () => { answers.status = STATUS("ready"); return JSON.stringify({ state: "done", beat: Date.now() + 1000, done: 1, total: 1 }); };
    press(view, "dict-download", t.c);
    await t.done();
    expect(ran("dictation download")).toBe(1);
    expect(view.flow.card).toBeNull();
    await view.flow.mic(t.c);
    expect(view.dict.state).toBe("recording");
  });

  test("with no language picked it asks, and downloads nothing until Download is pressed", async () => {
    settings = { everywhere: { dictation: { engine: "local" } } };
    answers.status = STATUS("download");
    const view = chat(), t = cx();
    await view.flow.mic(t.c);
    expect(view.flow.card).toMatchObject({ kind: "ask", langs: [] });
    built.length = 0;
    view.flow.draw({});
    expect(byId("dict-download")).toBeUndefined();
    press(view, "dict-lang-ru", t.c);
    await t.done();
    expect(view.flow.card.bytes).toBe(39_000_000);
    expect(ran("dictation download")).toBe(0);
    answers.progress = () => JSON.stringify({ state: "failed", why: "the server couldn't be reached", beat: Date.now() + 1000 });
    press(view, "dict-download", t.c);
    await t.done();
    expect(settings.everywhere.dictation.langs).toEqual(["ru"]);
    expect(view.flow.card).toMatchObject({ kind: "failed", why: "the server couldn't be reached" });
  });

  test("says so before asking for languages when no helper can be downloaded", async () => {
    settings = {};
    answers.status = STATUS("unavailable");
    const view = chat(), t = cx();
    await view.flow.mic(t.c);
    expect(view.flow.card).toEqual({ kind: "unavailable" });
  });

  test("the yes is kept as this computer, so a key added later sends nothing out", async () => {
    settings = { everywhere: { dictation: { langs: ["en"] } } };
    answers.status = STATUS("download");
    answers.progress = () => { answers.status = STATUS("ready"); return JSON.stringify({ state: "done", beat: Date.now() + 1000, done: 1, total: 1 }); };
    const view = chat(), t = cx();
    view.flow.card = { kind: "ask", langs: ["en"], bytes: 1 };
    press(view, "dict-download", t.c);
    await t.done();
    expect(settings.everywhere.dictation.engine).toBe("local");
  });

  test("after Remove in Settings the next press asks again", async () => {
    const view = chat(), t = cx();
    await view.flow.mic(t.c);
    await view.dict.stop();
    downloaded = null;
    answers.status = STATUS("download");
    await view.flow.mic(t.c);
    expect(view.flow.card).toMatchObject({ kind: "ask" });
    expect(view.dict.state).toBe("idle");
  });

  test("Try again stays on this computer after ElevenLabs was picked", async () => {
    answers.recognise = () => ({ nothing: true, why: "no-words", lang: "en", ms: 1 });
    const view = chat(), t = cx();
    await view.flow.mic(t.c);
    await view.dict.stop();
    view.flow.stopped(t.c);
    settings.everywhere.dictation.engine = "elevenlabs";
    press(view, "dict-retry", t.c);
    await t.done();
    expect(ran("dictation recognise")).toBe(2);
    expect(ran("transcribe.ts")).toBe(0);
  });

  test("Not now and Close leave a kept recording; only Discard drops it", async () => {
    answers.recognise = () => ({ nothing: true, why: "no-words", lang: "en", ms: 1 });
    const view = chat(), t = cx();
    await view.flow.mic(t.c);
    await view.dict.stop();
    view.flow.stopped(t.c);
    // another language was picked: Try again asks to download it first
    answers.status = STATUS("download");
    downloaded = null;
    press(view, "dict-retry", t.c);
    await t.done();
    expect(view.flow.card.kind).toBe("ask");
    press(view, "dict-later", t.c);
    expect(view.flow.card.kind).toBe("nothing");
    answers.progress = () => JSON.stringify({ state: "failed", why: "it stopped", beat: Date.now() + 1000 });
    press(view, "dict-retry", t.c);
    await t.done();
    press(view, "dict-download", t.c);
    await t.done();
    expect(view.flow.card.kind).toBe("failed");
    press(view, "dict-close", t.c);
    expect(view.flow.card.kind).toBe("nothing");
    expect(view.dict.kept).not.toBeNull();
  });

  test("says so when no helper can be downloaded", async () => {
    answers.status = STATUS("unavailable");
    const view = chat(), t = cx();
    await view.flow.mic(t.c);
    expect(view.flow.card).toEqual({ kind: "unavailable" });
    expect(view.dict.state).toBe("idle");
    expect(ran("dictation download")).toBe(0);
  });

  for (const [kind, answer] of [["nothing", { nothing: true, why: "silence" }], ["broken", { error: "the helper failed (exit 9)" }]] as const) {
    test("keeps a recording it can't write down (" + kind + "), and tries it again", async () => {
      answers.recognise = () => answer;
      const view = chat("k-" + kind), t = cx();
      await view.flow.mic(t.c);
      expect(await view.dict.stop()).toBe("");
      view.flow.stopped(t.c);
      expect(view.flow.card.kind).toBe(kind);
      const file = view.dict.kept.file;
      expect(removed(file)).toBe(false);
      answers.recognise = () => ({ text: "Second try." });
      press(view, "dict-retry", t.c);
      await t.done();
      expect(view.inserted).toEqual(["Second try."]);
      expect(view.flow.card).toBeNull();
      expect(removed(file)).toBe(true);
    });
  }

  test("Discard drops the kept recording", async () => {
    answers.recognise = () => ({ nothing: true });
    const view = chat(), t = cx();
    await view.flow.mic(t.c);
    await view.dict.stop();
    view.flow.stopped(t.c);
    const file = view.dict.kept.file;
    press(view, "dict-discard", t.c);
    expect(view.dict.kept).toBeNull();
    expect(removed(file)).toBe(true);
  });

  test("elsewhere than a Mac's window, ElevenLabs as before", async () => {
    platform = "linux";
    const view = chat(), t = cx();
    await view.flow.mic(t.c);
    expect(view.dict.state).toBe("recording");
    expect(recordedWith()).toEqual([""]);
    expect(await view.dict.stop()).toBe("from ElevenLabs");
    expect(ran(" dictation ")).toBe(0);
  });
});

// record.ts itself, run as the window runs it, with fetch, WebSocket, Bun.connect and programs that talk to other
// machines watched; its microphone is a stand-in that plays silence.
describe("the recorder on this computer", () => {
  const record = async (mode: string) => {
    const dir = mkdtempSync(join(tmpdir(), "shep-dict-"));
    const log = join(dir, "net.log"), app = join(dir, "app"), bin = join(dir, "bin");
    mkdirSync(join(app, "secrets"), { recursive: true });
    mkdirSync(bin);
    // a key is there, so a recorder that wanted ElevenLabs would use it
    writeFileSync(join(app, "secrets", "elevenlabs.env"), "ELEVENLABS_API_KEY=not-a-real-key\n");
    const stub = (name: string, body: string) => { writeFileSync(join(bin, name), "#!/bin/sh\n" + body + "\n"); chmodSync(join(bin, name), 0o755); };
    stub("pw-record", "while :; do head -c 3200 /dev/zero; sleep 0.05; done");
    for (const name of ["curl", "hc", "ssh", "herdr-secret"]) stub(name, "echo " + name + " >> '" + log + "'; exit 1");
    const trip = join(dir, "tripwire.ts");
    writeFileSync(trip, [
      'import { appendFileSync } from "node:fs";',
      "const caught = (what) => { appendFileSync(" + JSON.stringify(log) + ', what + "\\n"); throw new Error("no network in this test"); };',
      'globalThis.fetch = () => caught("fetch");',
      'globalThis.WebSocket = class { constructor() { caught("WebSocket"); } };',
      'Bun.connect = () => caught("connect");',
    ].join("\n"));
    const out = join(dir, "a.wav"), level = join(dir, "level");
    const p = Bun.spawn([process.execPath, "--preload", trip, join(ROOT, "mods/chat/record.ts"), out, level, mode],
      { env: { PATH: bin + ":/usr/bin:/bin", HOME: dir, HERDR_APP_HOME: app }, stdout: "ignore", stderr: "pipe" });
    // stopped once it records (the level file) and, when it wants ElevenLabs, once the watch saw that: a fixed wait
    // stopped a recorder still starting on a busy machine
    const there = () => existsSync(level) && (mode === "local" || existsSync(log));
    for (let i = 0; i < 400 && !there() && p.exitCode === null; i++) await Bun.sleep(25);
    await Bun.sleep(700); // and no shorter than before for a late network call to show
    p.kill("SIGINT");
    await p.exited;
    const result = { wav: existsSync(out) ? readFileSync(out).length : 0, net: existsSync(log) ? readFileSync(log, "utf8") : "" };
    rmSync(dir, { recursive: true, force: true });
    return result;
  };

  test("touches no network", async () => {
    const r = await record("local");
    expect(r.wav).toBeGreaterThan(44);
    expect(r.net).toBe("");
  }, 20000);

  test("the watch catches a recorder that wants ElevenLabs", async () => {
    expect((await record("")).net).toContain("WebSocket");
  }, 20000);
});
