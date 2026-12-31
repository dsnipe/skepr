// Settings > Dictation (mods/skepr-settings/dictation-section.js), drawn with the stand-ins (fake-settings.ts).
import { beforeEach, describe, expect, test } from "bun:test";
import { open, reset, settled, words, world } from "./fake-settings";

const { dictationDue } = await import("../mods/skepr-settings/dictation-section.js");

const STATUS = (over: object = {}) => ({ folder: "/h/data/dictation", on_disk: 0, ready: false, download: 39_000_000, files: [{ name: "skepr-asr", state: "missing", bytes: 1 }], ...over });
const text = (e: any) => words(e).join("\n");
const page = async () => {
  const w = await open("dictation");
  dictationDue(w.view);
  await settled();
  dictationDue(w.view);
  return { w, shown: () => text(w.draw()) };
};
const saved = () => world.cfg.everywhere?.dictation;

beforeEach(() => { reset(); world.dictation = STATUS(); });

describe("Settings > Dictation", () => {
  test("without a key it is this computer: nothing picked until the person picks", async () => {
    const { w, shown } = await page();
    expect(shown()).toContain("Which languages do you speak? None is guessed.");
    expect(w.at("dic-download")).toBeUndefined();
    await w.press("dic-lang-ru");
    await w.press("dic-lang-en");
    expect(saved().langs).toEqual(["ru", "en"]);
    dictationDue(w.view);
    await settled();
    expect(shown()).toContain("To download: 39 MB.");
    expect(w.at("dic-download")).toBeDefined();
  });

  test("says so before languages are picked when nothing can be downloaded", async () => {
    world.dictation = STATUS({ files: [{ name: "skepr-asr", state: "unpublished", bytes: 0 }] });
    const { shown } = await page();
    expect(shown()).toContain("no helper is published for this computer");
  });

  // the stand-in's skepr refuses both commands
  test("a download that fails says so, and the yes is kept as this computer", async () => {
    world.cfg = { everywhere: { dictation: { langs: ["en"] } } };
    const { w, shown } = await page();
    await w.press("dic-download");
    await settled();
    expect(shown()).toContain("The download didn't start.");
    expect(saved().engine).toBe("local");
  });

  test("a Remove that fails says so", async () => {
    world.cfg = { everywhere: { dictation: { engine: "local", langs: ["en"] } } };
    world.dictation = STATUS({ ready: true, download: 0, on_disk: 47_000_000 });
    const { w, shown } = await page();
    await w.press("dic-remove");
    await settled();
    expect(shown()).toContain("They weren't removed.");
  });

  test("shows what is downloaded, and Remove", async () => {
    world.cfg = { everywhere: { dictation: { engine: "local", langs: ["en"] } } };
    world.dictation = STATUS({ ready: true, download: 0, on_disk: 47_000_000, files: [{ name: "skepr-asr", state: "ok", bytes: 1 }] });
    const { w, shown } = await page();
    expect(shown()).toContain("Ready. Downloaded: 47 MB.");
    expect(w.at("dic-remove")).toBeDefined();
  });

  test("says when the helper can't be downloaded", async () => {
    world.cfg = { everywhere: { dictation: { engine: "local", langs: ["en"] } } };
    world.dictation = STATUS({ files: [{ name: "skepr-asr", state: "unpublished", bytes: 0 }] });
    const { shown } = await page();
    expect(shown()).toContain("no helper is published for this computer");
  });

  test("own words are kept with the settings, without repeats", async () => {
    const { w, shown } = await page();
    for (const word of ["  Zorptool ", "zorptool", "Project  A"]) {
      w.view.dic.box.set_value(word);
      await w.press("dic-add");
    }
    expect(saved().words).toEqual(["Zorptool", "Project A"]);
    expect(shown()).toContain("copied to your linked machines");
    await w.press("dic-word-x-0");
    expect(saved().words).toEqual(["Project A"]);
  });

  test("ElevenLabs shows no languages or files", async () => {
    world.cfg = { everywhere: { dictation: { engine: "elevenlabs" } } };
    const { w, shown } = await page();
    expect(shown()).toContain("ElevenLabs key");
    expect(w.at("dic-lang-en")).toBeUndefined();
  });
});
