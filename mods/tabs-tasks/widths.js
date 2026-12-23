// The side panel keeps a width per panel (Files, Changes, Tasks, Artifacts): dragged wider on Changes or narrower on
// Tasks, each is remembered for that panel, and switching panels puts back the width that one had. A panel not sized
// yet keeps the width the panel has when it is first shown, and that becomes its own.
//
// Where it is kept: this mod's localStorage ("panelWidths", in APP/data/tabs-tasks/store.json), one memory for every
// layout that uses tabs-tasks, so a layout switch keeps it. Herdr itself keeps the panel's last width per layout (in
// APP/layouts/.state/<layout>.json, nodes.panel.size.px): that is only what a window starts with; the shown panel's
// own width here wins over it on the first look after a start or a layout switch.
//
// One-time import: the my-tabs mod (a copy of tabs-tasks some people ran before) kept the same map under the same key in
// APP/data/my-tabs/store.json. While this mod has no "panelWidthsFrom" mark yet, that file is read (never written) and
// its widths fill in the panels that have none here; the mark is set once a file was there to read.

import { run, readTextFile, appHome, shared } from "herdr";

const KEY = "panelWidths";
const IMPORTED = "panelWidthsFrom";
/** The old my-tabs store, under Herdr's app home. */
export const OLD_STORE = "data/my-tabs/store.json";

/** A stored map, only the panels with a usable width (a positive number), rounded. */
export function cleanWidths(v) {
  const out = {};
  if (v && typeof v === "object" && !Array.isArray(v))
    for (const [k, px] of Object.entries(v)) if (typeof px === "number" && Number.isFinite(px) && px > 0) out[k] = Math.round(px);
  return out;
}

function load() {
  try { return cleanWidths(JSON.parse(localStorage.getItem(KEY) ?? "{}")); } catch { return {}; }
}

export class PanelWidths {
  constructor() {
    this.widths = load();
    // undefined: not looked yet since this start; null: no panel shown
    this.shown = undefined;
    this.restore = null;
    // a width put back that the window didn't give (too narrow for it): not taken as a drag
    this.hold = null;
    // the layout last seen (shared "layout"): another one is a fresh first look
    this.layout = undefined;
    // nothing is recorded until the one-time import has had its say
    this.ready = false;
  }

  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.widths)); } catch {}
  }

  /** The old my-tabs widths, once (see the top of this file). Never throws; sets ready. */
  async importOld() {
    try {
      if (localStorage.getItem(IMPORTED)) return;
      const text = await readTextFile(`${appHome()}/${OLD_STORE}`).catch(() => null);
      if (text == null) return;
      let old = {};
      // localStorage keeps strings (the map as JSON text); a plain object is taken too
      try { const v = JSON.parse(text)?.[KEY] ?? {}; old = cleanWidths(typeof v === "string" ? JSON.parse(v) : v); } catch {}
      // this mod's own widths win: a panel sized here keeps its size
      this.widths = { ...old, ...this.widths };
      this.save();
      localStorage.setItem(IMPORTED, JSON.stringify({ file: OLD_STORE, panels: Object.keys(old) }));
    } catch {} finally { this.ready = true; }
  }

  /** Called on every draw and every 700 ms (a drag of the divider doesn't redraw the bar): the layout's "panel" and
   *  "panel-body" nodes. Switching to another panel resizes to that panel's width; a width that changed otherwise
   *  (a drag) is that panel's new width. The pending resize is not mistaken for a drag. */
  sync(panel, body, now = Date.now()) {
    if (!this.ready) return;
    // A layout switch: Herdr shows the new layout at the width it saved for it (layouts/.state), which isn't a drag.
    const layout = shared("layout") ?? null;
    if (layout !== this.layout) { this.layout = layout; this.shown = undefined; this.restore = null; this.hold = null; }
    const px = panel?.size?.px, id = panel?.hidden ? null : body?.active ?? null;
    if (!id || typeof px !== "number") { this.shown = null; this.restore = null; return; }
    if (id !== this.shown) {
      this.shown = id; this.hold = null;
      if (id in this.widths) {
        const want = Math.round(Math.max(panel.min ?? 0, Math.min(panel.max ?? Infinity, this.widths[id])));
        if (Math.abs(want - px) > 1) { this.restore = { px: want, until: now + 1000 }; run("layout.resize", { id: "panel", px: want }); return; }
      }
    }
    if (this.restore) {
      if (Math.abs(px - this.restore.px) > 1 && now < this.restore.until) return;
      // timed out short of it: the panel's own width stays, until the person drags this one
      if (Math.abs(px - this.restore.px) > 1) this.hold = Math.round(px);
      this.restore = null;
    }
    if (this.hold !== null) {
      if (Math.abs(px - this.hold) <= 1) return;
      this.hold = null;
    }
    if (Math.abs((this.widths[id] ?? -10) - px) > 1) {
      this.widths[id] = Math.round(px);
      this.save();
    }
  }
}
