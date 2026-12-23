// The tab bar's width per side panel (mods/tabs-tasks/widths.js, SF-20): switching panels puts back each one's own
// width, kept across restarts and layout switches, and the old my-tabs widths come in once. No window runs here:
// herdr is a stand-in (fake-herdr.ts), the store a Map, the old file a string.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";

const store = new Map<string, string>();
const resizes: { id: string; px: number }[] = [];
const files: Record<string, string> = {};
let layoutNow: string | null = "shepherdr-projects";
const reads: string[] = [];
const writes: string[] = [];
mock.module("herdr", () => fakeHerdr({
  appHome: () => "/stand-in-app",
  shared: (k: string) => (k === "layout" ? layoutNow : undefined),
  run: (cmd: string, args: { id: string; px: number }) => { if (cmd === "layout.resize") resizes.push(args); },
  readTextFile: async (p: string) => { reads.push(p); if (!(p in files)) throw new Error("No such file"); return files[p]; },
  writeTextFile: async (p: string) => { writes.push(p); },
}));
const localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
};

const { PanelWidths, OLD_STORE } = await import("../mods/tabs-tasks/widths.js");
const OLD = `/stand-in-app/${OLD_STORE}`;

// The layout as the window would have it: the panel's width and the one it shows.
let px = 336, shown: string | null = "tasks";
const look = (w: any, at = Date.now()) => w.sync({ id: "panel", size: { px }, hidden: shown === null, min: 200, max: 1200 }, { id: "panel-body", active: shown ?? "files" }, at);
const saved = () => JSON.parse(store.get("panelWidths") ?? "{}");
/** a start of the window (or of the mod, after a layout switch): the store as it is, the import's go */
async function start() { const w = new PanelWidths(); await w.importOld(); return w; }
/** the window doing the asked resize */
const land = () => { const r = resizes.at(-1); if (r) px = r.px; };

beforeEach(() => {
  (globalThis as any).localStorage = localStorage;
  store.clear(); resizes.length = 0; reads.length = 0; writes.length = 0;
  for (const k of Object.keys(files)) delete files[k];
  px = 336; shown = "tasks"; layoutNow = "shepherdr-projects";
});

describe("a width per side panel", () => {
  test("switching panels gives each its own width back", async () => {
    const w = await start();
    look(w);                                  // Tasks at the width the window has: Tasks' own
    expect(saved()).toEqual({ tasks: 336 });
    shown = "files"; look(w);                 // Files never sized: keeps the width, which becomes its own
    px = 416; look(w);                        // dragged wider on Files
    expect(saved()).toEqual({ tasks: 336, files: 416 });
    shown = "changes"; look(w); px = 510; look(w);
    shown = "tasks"; look(w);                 // back to Tasks: its 336 is asked for
    expect(resizes.at(-1)).toEqual({ id: "panel", px: 336 });
    land(); look(w);
    shown = "changes"; look(w); expect(resizes.at(-1)).toEqual({ id: "panel", px: 510 }); land(); look(w);
    shown = "files"; look(w); expect(resizes.at(-1)).toEqual({ id: "panel", px: 416 }); land(); look(w);
    expect(saved()).toEqual({ tasks: 336, files: 416, changes: 510 });
  });

  test("the width before the asked resize lands is not taken as a drag", async () => {
    const w = await start();
    look(w); shown = "files"; px = 500; look(w);           // files: 500 (it took the width it was shown at, then a drag)
    expect(saved().files).toBe(500);
    const t = Date.now();
    shown = "tasks"; look(w, t);                           // asks 336, the panel is still 500
    look(w, t + 300); look(w, t + 600);
    expect(saved().tasks).toBe(336);
    land(); look(w, t + 700);
    px = 380; look(w, t + 2000);                          // a real drag afterwards counts
    expect(saved()).toEqual({ tasks: 380, files: 500 });
  });

  test("remembered across a restart and a layout switch", async () => {
    let w = await start();
    look(w); shown = "files"; look(w); px = 420; look(w);
    shown = "tasks"; look(w); land(); look(w);
    // restart: Herdr starts the layout at the width it saved for it (layouts/.state), here 285
    px = 285; shown = "files";
    w = await start(); look(w);
    expect(resizes.at(-1)).toEqual({ id: "panel", px: 420 });
    land(); look(w);
    // another layout, its own saved 342, Tasks shown: the same memory
    px = 342; shown = "tasks";
    w = await start(); look(w);
    expect(resizes.at(-1)).toEqual({ id: "panel", px: 336 });
    expect(saved()).toEqual({ tasks: 336, files: 420 });
  });

  test("a layout switch while the mod runs: the new layout's saved width is not taken as a drag", async () => {
    const w = await start();
    look(w); shown = "files"; look(w); px = 420; look(w);
    shown = "tasks"; look(w); land(); look(w);
    expect(saved()).toEqual({ tasks: 336, files: 420 });
    // the same mod, another layout: Herdr draws it at that layout's own saved 285, Tasks shown
    layoutNow = "shepherdr"; px = 285; look(w);
    expect(resizes.at(-1)).toEqual({ id: "panel", px: 336 });
    land(); look(w);
    shown = "files"; look(w); expect(resizes.at(-1)).toEqual({ id: "panel", px: 420 });
    expect(saved()).toEqual({ tasks: 336, files: 420 });
  });

  test("a width put back that the window can't give is kept, not replaced by the one it got", async () => {
    store.set("panelWidths", JSON.stringify({ changes: 900, tasks: 336 }));
    const w = await start();
    look(w);
    const t = Date.now();
    shown = "changes"; look(w, t);                          // asks 900; the window only gives 700
    px = 700; look(w, t + 500); look(w, t + 1500); look(w, t + 3000);
    expect(saved().changes).toBe(900);
    px = 650; look(w, t + 4000);                            // the person drags it: that counts
    expect(saved().changes).toBe(650);
  });

  test("a hidden panel asks and records nothing; widths stay within the panel's min and max", async () => {
    store.set("panelWidths", JSON.stringify({ files: 5000, tasks: 50 }));
    const w = await start();
    shown = null; look(w);
    expect(resizes).toEqual([]);
    shown = "files"; look(w); expect(resizes.at(-1)).toEqual({ id: "panel", px: 1200 });
    land(); look(w);
    shown = "tasks"; look(w); expect(resizes.at(-1)).toEqual({ id: "panel", px: 200 });
  });

  test("nothing is recorded before the import has had its say", () => {
    const w = new PanelWidths();
    look(w);
    expect(store.has("panelWidths")).toBe(false);
  });
});

describe("the old my-tabs widths, imported once", () => {
  const old = { panels: JSON.stringify({ sp1: "tasks" }), panelWidths: JSON.stringify({ review: 848, tasks: 336, files: 416, changes: 510, artifacts: 371 }) };

  test("they come back, the old file only read", async () => {
    files[OLD] = JSON.stringify(old);
    const before = files[OLD];
    px = 285; shown = "changes";
    const w = await start(); look(w);
    expect(resizes.at(-1)).toEqual({ id: "panel", px: 510 });
    expect(saved()).toEqual({ review: 848, tasks: 336, files: 416, changes: 510, artifacts: 371 });
    expect(JSON.parse(store.get("panelWidthsFrom")!).file).toBe("data/my-tabs/store.json");
    expect(files[OLD]).toBe(before);
    expect(writes).toEqual([]);
    // review isn't a panel here: it is kept, and never asked for since no button shows it
    land(); look(w); shown = "tasks"; look(w); land(); look(w);
    expect(resizes.map(r => r.px)).toEqual([510, 336]);
  });

  test("only once: a later start doesn't read it again, and later widths stay", async () => {
    files[OLD] = JSON.stringify(old);
    let w = await start(); look(w);
    px = 400; look(w);
    expect(saved().tasks).toBe(400);
    reads.length = 0;
    w = await start();
    expect(reads).toEqual([]);
    expect(saved().tasks).toBe(400);
  });

  test("widths already sized here win over the old ones", async () => {
    store.set("panelWidths", JSON.stringify({ tasks: 300 }));
    files[OLD] = JSON.stringify(old);
    await start();
    expect(saved().tasks).toBe(300);
    expect(saved().files).toBe(416);
  });

  test("no old file: nothing imported, no mark (a later start looks again)", async () => {
    const w = await start(); look(w);
    expect(store.has("panelWidthsFrom")).toBe(false);
    expect(saved()).toEqual({ tasks: 336 });
    expect(reads).toEqual([OLD]);
  });

  test("an old store holding the map as an object, not text, imports too", async () => {
    files[OLD] = JSON.stringify({ panelWidths: { tasks: 336, files: 416 } });
    await start();
    expect(saved()).toEqual({ tasks: 336, files: 416 });
  });

  test("an old file without usable widths imports nothing and is marked", async () => {
    files[OLD] = JSON.stringify({ panels: "{}", panelWidths: JSON.stringify({ tasks: "wide", files: -3, x: null }) });
    await start();
    expect(store.has("panelWidths")).toBe(true);
    expect(saved()).toEqual({});
    expect(JSON.parse(store.get("panelWidthsFrom")!).panels).toEqual([]);
  });
});
